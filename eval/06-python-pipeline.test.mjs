import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');

describe('Python CSV import pipeline (csv_import.py)', () => {
  it('handles Unicode minus, accounting parens, NaN/Inf/bool, broker aliases, BOM & Total rows', () => {
    const py = `
import json, math, os, tempfile
from csv_import import parse_num, map_headers, parse_holdings_csv

assert parse_num("₹1,250.50") == 1250.5
assert parse_num("\\u22121,250.50") == -1250.5
assert parse_num("(420.25)") == -420.25
assert parse_num("nan", 0.0) == 0.0
assert parse_num("inf", 0.0) == 0.0
assert parse_num(float("nan"), 7.0) == 7.0
assert parse_num(True, 0.0) == 0.0
assert parse_num("--", -1.0) == -1.0

csv_body = "\\ufeffSymbol,Exchange,Qty.,Avg. cost,LTP\\n" \\
           "TCS-EQ,NSE,10,\\"₹3,200\\",\\"₹3,600\\"\\n" \\
           "NASDAQ:NVDA,,0.5,$120,$140\\n" \\
           "Total,,10.5,0,0\\n" \\
           ",,,,\\n"

with tempfile.NamedTemporaryFile("w", suffix=".csv", delete=False, encoding="utf-8") as tf:
    tf.write(csv_body)
    p = tf.name
try:
    rows = parse_holdings_csv(p, {}, {})
    assert len(rows) == 2, f"Expected 2 rows, got {len(rows)}: {rows}"
    syms = {r["sym"]: r for r in rows}
    assert "TCS" in syms and syms["TCS"]["exch"] == "NSE" and syms["TCS"]["avg"] == 3200.0
    assert "NVDA" in syms and syms["NVDA"]["exch"] == "NASDAQ" and syms["NVDA"]["qty"] == 0.5 and syms["NVDA"]["market"] == "US"
finally:
    os.unlink(p)

# Empty / invalid CSV must raise ValueError cleanly
with tempfile.NamedTemporaryFile("w", suffix=".csv", delete=False, encoding="utf-8") as tf:
    tf.write("foo,bar\\n1,2\\n")
    p2 = tf.name
try:
    try:
        parse_holdings_csv(p2, {}, {})
        raise AssertionError("Expected ValueError for invalid header")
    except ValueError:
        pass
finally:
    os.unlink(p2)

print("PY_CSV_OK")
`;
    const out = execFileSync('python3', ['-c', py], { cwd: ROOT, encoding: 'utf8' });
    assert.ok(out.includes('PY_CSV_OK'));
  });

  it('guards metrics.py indicators against flat prices, zero window, empty candles, and numeric 0', () => {
    const py = `
from metrics import parse_num, sma, ema_series, wilder_smooth, rsi14, atr14, macd_hist, swing_levels, pct_ret

assert parse_num(0) == 0.0
assert parse_num(True) is None
assert parse_num("−12.5%") == -12.5
assert parse_num("Negative") is None
assert sma([1, 2, 3], 0) is None
assert sma([1, 2], 5) is None
assert ema_series([1, 2], 0) == []
assert wilder_smooth([1, 2, 3], 0) == []
assert rsi14([100.0] * 20) == 50.0  # flat series must be neutral 50, not overbought 100
assert rsi14([float(100 + i) for i in range(20)]) == 100.0
assert rsi14([100.0] * 10) is None
assert atr14([]) == 0
assert macd_hist([100.0] * 10) == (None, None)
assert swing_levels([], 100.0, 2.0) == ([], [], 100.0, 100.0)
assert pct_ret([0.0, 100.0], 1) is None

# compute_extra: empty candles, None volumes, and flat-price MFI must be neutral 50.0
from metrics import compute_extra
empty_ex, empty_ser = compute_extra([])
assert empty_ex["emaBias"] == "N/A" and empty_ser == []
flat_candles = [
    {"date": f"2026-01-{i+1:02d}", "open": 100.0, "high": 100.0, "low": 100.0, "close": 100.0, "volume": 1000 if i % 2 == 0 else None}
    for i in range(25)
]
ex, ser = compute_extra(flat_candles)
assert len(ser) == 25
assert ex["mfi"] == 50.0  # flat typical price must not report MFI 100
assert ex["bbPctB"] == 50.0
assert ex["cci"] == 0.0
assert ex["willR"] == -50.0
assert ex["roc14"] == 0.0
assert ex["hv20"] == 0.0
assert ex["dcPos"] == 50.0
assert ex["ichimokuBias"] == "N/A"  # only 25 bars (< 52)

# 90-bar rising OHLCV series tests all 10 new technical indicators cleanly
rising = [
    {
        "date": f"2026-{(i // 28) + 1:02d}-{(i % 28) + 1:02d}",
        "open": 100.0 + i * 1.1,
        "high": 102.0 + i * 1.15,
        "low": 99.0 + i * 1.05,
        "close": 101.5 + i * 1.12,
        "volume": 50000 + i * 500,
    }
    for i in range(90)
]
ex_up, _ = compute_extra(rising)
assert ex_up["roc14"] is not None and ex_up["roc14"] > 0
assert ex_up["stochRsi"] is not None and 0.0 <= ex_up["stochRsi"] <= 100.0
assert ex_up["uo"] is not None and 50.0 <= ex_up["uo"] <= 100.0
assert ex_up["psar"] is not None and ex_up["psarDir"] == "Bullish"
assert ex_up["ichimokuBias"] == "Above Cloud" and ex_up["ichimokuTenkan"] > ex_up["ichimokuKijun"]
assert ex_up["kcUp"] > ex_up["kcLo"] and isinstance(ex_up["kcSqueeze"], bool)
assert ex_up["dcUp"] > ex_up["dcLo"] and ex_up["dcPos"] >= 90.0
assert ex_up["aroonUp"] == 100.0 and ex_up["aroonOsc"] > 50.0
assert ex_up["hv20"] is not None and ex_up["hv20"] >= 0.0
assert ex_up["cmf20"] is not None and -1.0 <= ex_up["cmf20"] <= 1.0 and ex_up["cmf20"] > 0

# Zero-volume 90-bar series: cmf20 gracefully returns None while price-based indicators still compute
no_vol = [{**c, "volume": 0} for c in rising]
ex_nv, _ = compute_extra(no_vol)
assert ex_nv["cmf20"] is None
assert ex_nv["ichimokuBias"] == "Above Cloud" and ex_nv["roc14"] > 0 and ex_nv["psarDir"] == "Bullish"

# score_stock: negative P/E & negative P/B must NOT earn max valuation; partial/None dict must not crash
from metrics import score_stock
_, _, _, _, sub_neg, _ = score_stock({"sym": "LOSSCO", "tier": "C"}, {"t_score": 15}, {"pe": "-12.5x", "pb": "-3.5x", "roe": None})
assert sub_neg["valuation"] <= 1, f"Negative PE/PB got valuation {sub_neg['valuation']}"
_, _, _, _, sub_val, _ = score_stock({"sym": "VALCO", "tier": "A"}, {"t_score": 25}, {"pe": "12x", "pb": "1.5x"})
assert sub_val["valuation"] == 15
_, _, tot_empty, _, _, _ = score_stock({"sym": "NEWCO", "tier": "B"}, {"t_score": 20}, {})
assert 0 <= tot_empty <= 100
print("PY_METRICS_OK")
`;
    const out = execFileSync('python3', ['-c', py], { cwd: ROOT, encoding: 'utf8' });
    assert.ok(out.includes('PY_METRICS_OK'));
  });

  it('guards sync_user_portfolio.py against bad FX, non-numeric rows, and None volumes', () => {
    const py = `
from sync_user_portfolio import normalize_raw_holdings, compute_tech_from_candles

# Negative FX rate, None item, non-numeric qty, and USD->INR conversion
rows = normalize_raw_holdings([
    None,
    {"tradingsymbol": "BADQTY", "quantity": "N/A", "average_price": 100},
    {"tradingsymbol": "NVDA", "exchange": "NASDAQ", "market": "US", "currency": "USD", "quantity": 2, "average_price": 100, "last_price": 120, "usd_inr": -86},
], {}, usd_inr=86.0)
assert len(rows) == 1
assert rows[0]["sym"] == "NVDA"
assert rows[0]["usdInr"] == 86.0  # negative FX rejected
assert rows[0]["avg"] == 8600.0 and rows[0]["avgUsd"] == 100.0

# None volume inside candles must not crash compute_tech_from_candles
candles = [
    {"date": f"2026-01-{i+1:02d}", "open": 100.0, "high": 102.0, "low": 99.0, "close": 101.0, "volume": None}
    for i in range(25)
]
tech, ser = compute_tech_from_candles(candles, 101.0, "A")
assert len(ser) == 25 and tech["bars"] == 25
print("PY_SYNC_OK")
`;
    const out = execFileSync('python3', ['-c', py], { cwd: ROOT, encoding: 'utf8' });
    assert.ok(out.includes('PY_SYNC_OK'));
  });

  it('guards db.py against NaN/Inf/None floats, corrupt JSON, and null instrument names', () => {
    const py = `
import sqlite3
import db as py_db

conn = sqlite3.connect(":memory:")
conn.row_factory = sqlite3.Row
conn.executescript(py_db.SCHEMA_SQL)

# Save portfolio with NaN/Inf/None/bool values and verify clean round-trip
py_db.save_portfolio(conn, "u_eval", {
    "asOf": "2026-12-19",
    "cash": float("nan"),
    "summary": {"count": 2},
    "holdings": [
        {"sym": "TCS", "qty": 10.0, "avg": float("inf"), "ltp": 3500, "avgUsd": float("nan")},
        {"sym": "NVDA", "market": "US", "exch": "NASDAQ", "qty": 0.25, "avg": 8600, "ltp": 10000, "avgUsd": 100.0},
    ],
})
port = py_db.load_portfolio(conn, "u_eval")
assert port["cash"] == 0.0
by_s = {h["sym"]: h for h in port["holdings"]}
assert by_s["TCS"]["qty"] == 10 and isinstance(by_s["TCS"]["qty"], int)
assert by_s["TCS"]["avg"] == 0.0 and by_s["TCS"]["avgUsd"] is None
assert by_s["NVDA"]["qty"] == 0.25

# Corrupt JSON & None qty in row_to_holding must not crash
fake_row = {
    "sym": "BAD", "market": "IN", "exch": "NSE", "currency": "INR", "token": 0, "isin": "",
    "name": "Bad", "sector": "Other", "tier": "B", "is_psu": 0, "is_loser": 0, "is_stub": 0,
    "qty": None, "avg": 0, "ltp": 0, "close": 0, "avg_usd": None, "ltp_usd": None,
    "inv": 0, "cur": 0, "pnl": 0, "pnl_pct": 0, "day_chg": 0, "day_pct": 0, "wt": 0,
    "brokers_json": "{broken", "fund_score": None, "tech_score": None, "score": None,
    "signal": "Hold", "signal_reason": "", "score_breakdown_json": "bad",
    "fundamentals_json": "bad", "tech_json": "bad",
}
parsed = py_db.row_to_holding(fake_row)
assert parsed["qty"] == 0 and parsed["brokers"] == [] and parsed["tech"] == {}

# Instrument index handles empty/missing names without AttributeError
conn.execute("INSERT INTO instruments (sym, exch, name, token, sym_u, name_u) VALUES (?, ?, ?, ?, ?, ?)", ("XYZ", "NSE", "", 1, "XYZ", ""))
by_sym, by_name = py_db.load_instrument_index(conn)
assert "XYZ" in by_sym
print("PY_DB_OK")
`;
    const out = execFileSync('python3', ['-c', py], { cwd: ROOT, encoding: 'utf8' });
    assert.ok(out.includes('PY_DB_OK'));
  });

  it('guards update_live_prices.py, save_ipos.py, and save_corporate_actions.py against TBA/zero/bad quotes', () => {
    const py = `
import json, os, tempfile
from update_live_prices import parse_kite_ohlc, parse_ind_us
from save_ipos import build_ipo_row
from save_corporate_actions import build_ca_row

# Kite OHLC: reject 0, negative, NaN/N/A LTP; tolerate bad close string
with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False, encoding="utf-8") as tf:
    json.dump({"data": {
        "NSE:TCS": {"last_price": 3500.5, "ohlc": {"close": "N/A"}},
        "NSE:ZERO": {"last_price": 0, "ohlc": {"close": 100}},
        "NSE:NEG": {"last_price": -50, "ohlc": {"close": 100}},
        "NSE:BAD": {"last_price": "N/A", "ohlc": None},
    }}, tf)
    p1 = tf.name
try:
    q = parse_kite_ohlc(p1)
    assert list(q.keys()) == ["TCS"] and q["TCS"]["ltp"] == 3500.5 and q["TCS"]["close"] is None
finally:
    os.unlink(p1)

# INDMoney US: reject 0 / bad live_price
with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False, encoding="utf-8") as tf:
    json.dump({
        "NVDA": {"entity_stats": {"live_price": 135.2, "prev_close": 130.0}},
        "ZERO": {"entity_stats": {"live_price": 0, "prev_close": 10}},
        "BROKEN": {"entity_stats": None},
    }, tf)
    p2 = tf.name
try:
    u = parse_ind_us(p2)
    assert list(u.keys()) == ["NVDA"] and u["NVDA"]["ltp_usd"] == 135.2 and u["NVDA"]["close_usd"] == 130.0
finally:
    os.unlink(p2)

# save_ipos & save_corporate_actions: TBA strings, non-dict items, and numeric extraction
assert build_ipo_row("not-a-dict") is None
row = build_ipo_row({"id": "ipo1", "name": "Test Co", "lotSize": "TBA", "priceLow": "TBA", "priceHigh": "₹240", "strengths": "not-list"})
assert row is not None and row[13] is None and row[10] is None and row[11] == 240.0 and row[30] == "[]"
row2 = build_ipo_row({"id": "ipo2", "name": "Test Co 2", "lotSize": "30 shares"})
assert row2[13] == 30

assert build_ca_row(None) is None
ca1 = build_ca_row({"id": "c1", "sym": "tcs", "amountPerShare": "TBA"})
ca2 = build_ca_row({"id": "c2", "sym": "itc", "amountPerShare": "₹7.50"})
assert ca1[7] is None and ca2[7] == 7.5

# save_ipos CLI against an isolated temp DB: non-ISO closeDate must survive while old ISO closed IPO is pruned
import subprocess, sys
with tempfile.TemporaryDirectory() as td:
    tmp_db = os.path.join(td, "test.db")
    tmp_json = os.path.join(td, "ipos.json")
    with open(tmp_json, "w", encoding="utf-8") as f:
        json.dump({"items": [
            {"id": "non_iso", "name": "Future Non-ISO Co", "status": "upcoming", "closeDate": "05 Jan 2027"},
            {"id": "old_iso", "name": "Old Closed Co", "status": "closed", "closeDate": "2020-01-01"},
        ]}, f)
    r = subprocess.run([sys.executable, "save_ipos.py", "--file", tmp_json, "--db", tmp_db], capture_output=True, text=True, check=True)
    out_j = json.loads(r.stdout.strip().splitlines()[-1])
    assert out_j["total"] == 1, f"Expected 1 surviving IPO, got {out_j}"

# Wave 4 Python edge cases: malformed candles, negative CSV prices, non-finite FX, corrupt enrichment_cache
import metrics, csv_import, sync_user_portfolio, db as pydb

bad_candles = [
    None,
    {"date": "2026-01-01", "open": None, "high": None, "low": None, "close": 100.0, "volume": -50},
    {"date": "2026-01-02", "open": 101, "high": 105, "low": 99, "close": float("nan"), "volume": 100},
    {"date": "2026-01-03", "open": 102, "high": 106, "low": 100, "close": 104.0, "volume": float("nan")},
]
extra, ser = metrics.compute_extra(bad_candles)
assert len(ser) == 2 and extra["pivot"] is not None

with tempfile.NamedTemporaryFile("w", suffix=".csv", delete=False, encoding="utf-8") as tf:
    tf.write("Symbol,Qty,T1 Qty,Avg. cost,LTP\\n--BAD,-5,10,-200,-150\\nM&M,5,-3,2500,3000\\n")
    p_csv = tf.name
try:
    rows = csv_import.parse_holdings_csv(p_csv, {}, {})
    by_s = {r["sym"]: r for r in rows}
    assert "BAD" in by_s and by_s["BAD"]["qty"] == 10 and by_s["BAD"]["avg"] == 0.0 and by_s["BAD"]["ltp"] == 0.0
    assert "M&M" in by_s and by_s["M&M"]["qty"] == 5
finally:
    os.unlink(p_csv)

norm = sync_user_portfolio.normalize_raw_holdings(
    [{"sym": "--NVDA", "exch": "NASDAQ", "qty": 2, "avg": 100, "ltp": 120, "currency": "INR", "avg_usd": "N/A"}],
    {},
    usd_inr=float("inf"),
)
assert len(norm) == 1 and norm[0]["sym"] == "NVDA" and norm[0]["usdInr"] == 86.0

with tempfile.TemporaryDirectory() as td:
    tmp_db = os.path.join(td, "sync.db")
    conn = pydb.get_conn(tmp_db)
    try:
        pydb.ensure_user(conn, "eval_py_user")
        conn.execute("INSERT INTO enrichment_cache (cache_key, data_json) VALUES (?, ?)", ("IN:TCS", "{broken-json"))
        conn.execute("UPDATE users SET prices_status_json = ? WHERE sub = ?", ("{broken", "eval_py_user"))
        conn.commit()
        port = sync_user_portfolio.rebuild_user_portfolio(conn, "eval_py_user", {})
        assert port["summary"]["count"] == 0
        from update_live_prices import update_profile_status
        update_profile_status(conn, "eval_py_user", {"state": "ready"})
    finally:
        conn.close()

# Wave 6 Python edge cases: save_watchlist_item.py malformed candles + US exchange cache key, save_ipos.py applyUrl & subscription guards
row_bad_url = build_ipo_row({"id": "ipo_js", "name": "XSS Co", "applyUrl": "javascript:alert(1)", "subscription": "not-a-dict"})
assert row_bad_url is not None and row_bad_url[24] is None and row_bad_url[32] is None
row_http_url = build_ipo_row({"id": "ipo_http", "name": "Http Co", "applyUrl": "http://example.com"})
assert row_http_url is not None and row_http_url[32] is None
row_untrusted_url = build_ipo_row({"id": "ipo_untrusted", "name": "Untrusted Co", "applyUrl": "https://example.com/ipo"})
assert row_untrusted_url is not None and not row_untrusted_url[32], f"M1: untrusted IPO host must be rejected, got {row_untrusted_url[32]!r}"
row_good_url = build_ipo_row({"id": "ipo_ok", "name": "Ok Co", "applyUrl": "https://kite.zerodha.com/ipo", "subscription": {"total": 2.5}})
assert row_good_url is not None and row_good_url[32] == "https://kite.zerodha.com/ipo" and '"total"' in row_good_url[24]

with tempfile.TemporaryDirectory() as td:
    tmp_db = os.path.join(td, "wl.db")
    cfile = os.path.join(td, "candles.json")
    with open(cfile, "w", encoding="utf-8") as f:
        json.dump([
            None,
            {"date": "2026-01-01", "open": None, "high": None, "low": None, "close": 120.0, "volume": -50},
            {"date": "2026-01-02", "open": 121, "high": 126, "low": 119, "close": 125.0, "volume": 1000},
        ], f)
    subprocess.run([
        sys.executable, "save_watchlist_item.py",
        "--sym", "testus", "--exch", "nasdaq", "--token", "0", "--name", "Test US Inc",
        "--ltp", "125.5", "--prev-close", "120.0", "--candles-file", cfile,
        "--fund-json", '{"pe": 25}', "--user-sub", "eval_wl_user", "--db", tmp_db,
    ], capture_output=True, text=True, check=True)
    conn = pydb.get_conn(tmp_db)
    try:
        wl_row = conn.execute("SELECT exch, data_json FROM watchlist_items WHERE sub = ? AND sym = ?", ("eval_wl_user", "TESTUS")).fetchone()
        assert wl_row is not None and wl_row["exch"] == "NASDAQ"
        wl_data = json.loads(wl_row["data_json"])
        assert wl_data["exch"] == "NASDAQ" and wl_data["market"] == "US" and wl_data["currency"] == "USD"
        # Security (#50): non-admin user must NOT write to global enrichment_cache
        cache_non_admin_us = conn.execute("SELECT cache_key FROM enrichment_cache WHERE cache_key = ?", ("US:TESTUS",)).fetchone()
        cache_non_admin_in = conn.execute("SELECT cache_key FROM enrichment_cache WHERE cache_key = ?", ("IN:TESTUS",)).fetchone()
        assert cache_non_admin_us is None and cache_non_admin_in is None, "Non-admin user must be blocked from writing global enrichment_cache"
    finally:
        conn.close()

    # Authoritative admin_local writes US:TESTUS to global enrichment_cache cleanly (and respects --no-shared-cache)
    subprocess.run([
        sys.executable, "save_watchlist_item.py",
        "--sym", "testus", "--exch", "nasdaq", "--token", "0", "--name", "Test US Inc",
        "--ltp", "125.5", "--prev-close", "120.0", "--candles-file", cfile,
        "--fund-json", '{"pe": 25}', "--user-sub", "admin_local", "--db", tmp_db,
    ], capture_output=True, text=True, check=True)
    subprocess.run([
        sys.executable, "save_watchlist_item.py",
        "--sym", "testus2", "--exch", "nasdaq", "--token", "0", "--name", "Test US Two",
        "--ltp", "125.5", "--prev-close", "120.0", "--candles-file", cfile,
        "--fund-json", '{"pe": 25}', "--user-sub", "admin_local", "--no-shared-cache", "--db", tmp_db,
    ], capture_output=True, text=True, check=True)
    conn = pydb.get_conn(tmp_db)
    try:
        cache_us = conn.execute("SELECT cache_key FROM enrichment_cache WHERE cache_key = ?", ("US:TESTUS",)).fetchone()
        cache_in = conn.execute("SELECT cache_key FROM enrichment_cache WHERE cache_key = ?", ("IN:TESTUS",)).fetchone()
        cache_optout = conn.execute("SELECT cache_key FROM enrichment_cache WHERE cache_key = ?", ("US:TESTUS2",)).fetchone()
        assert cache_us is not None and cache_in is None, "admin_local US watchlist item must cache under US:<sym>, not IN:<sym>"
        assert cache_optout is None, "--no-shared-cache must block enrichment_cache writes even for admin_local"
    finally:
        conn.close()

# Wave 8 Python edge cases: _safe_json container type guard, comma parse_num, Rs. prefix & .US/NMS CSV, None candle date
assert pydb._safe_json("[]", {}) == {} and pydb._safe_json("{}", []) == []
assert metrics.parse_num("1,250.5") == 1250.5
assert csv_import.parse_num("Rs. 3,420.50") == 3420.5
with tempfile.NamedTemporaryFile("w", suffix=".csv", delete=False, encoding="utf-8") as tf:
    tf.write("Symbol,Exchange,Qty,Avg. cost,LTP\\nAAPL.US,,2,Rs. 150,160\\nNMS:NVDA,,1,120,130\\n")
    p_us_csv = tf.name
try:
    rows = csv_import.parse_holdings_csv(p_us_csv, {}, {})
    by_s = {r["sym"]: r for r in rows}
    assert "AAPL" in by_s and by_s["AAPL"]["market"] == "US" and by_s["AAPL"]["avg"] == 150.0
    assert "NVDA" in by_s and by_s["NVDA"]["market"] == "US" and by_s["NVDA"]["exch"] == "NMS"
finally:
    os.unlink(p_us_csv)
tech_none_dt, _ = sync_user_portfolio.compute_tech_from_candles(
    [{"date": None, "open": 100, "high": 105, "low": 98, "close": 102, "volume": 100}], 102, "A"
)
assert tech_none_dt["firstDate"] == ""

# Wave 9 Python edge cases: NMS/NYQ & empty-string fallback in normalize_raw_holdings, None scoreBreakdown, save_ipos open transition + status whitelist + space URL, save_corporate_actions blank id/negative amt, pct_ret <= 0
norm_w9 = sync_user_portfolio.normalize_raw_holdings([
    {"tradingsymbol": "NVDA", "exchange": "NMS", "quantity": "", "qty": 3, "average_price": "", "avg": 120, "last_price": "", "ltp": 130},
], {}, usd_inr=86.0)
assert len(norm_w9) == 1 and norm_w9[0]["market"] == "US" and norm_w9[0]["exch"] == "NMS" and norm_w9[0]["qty"] == 3.0 and norm_w9[0]["ltpUsd"] == 130.0
assert metrics.pct_ret([0, 100], 1) is None and metrics.pct_ret([-50, 100], 1) is None
assert build_ca_row({"id": "   ", "sym": "TCS"}) is None
assert build_ca_row({"id": "ca1", "sym": "   "}) is None
ca_neg = build_ca_row({"id": "ca2", "sym": "TCS", "amountPerShare": -10})
assert ca_neg is not None and ca_neg[7] is None
ipo_bogus = build_ipo_row({"id": "ipo_b", "name": "Bogus", "status": "hacked", "applyUrl": "https://example.com/has space"})
assert ipo_bogus is not None and ipo_bogus[7] == "upcoming" and ipo_bogus[32] is None

with tempfile.TemporaryDirectory() as td:
    tmp_db = os.path.join(td, "w9.db")
    conn = pydb.get_conn(tmp_db)
    try:
        pydb.ensure_user(conn, "eval_w9_user")
        pydb.save_portfolio(conn, "eval_w9_user", {
            "asOf": "2026-12-19", "cash": 0, "summary": {}, "sectors": [],
            "holdings": [{"sym": "TCS", "exch": "NSE", "market": "IN", "qty": 1, "avg": 100, "ltp": 110, "close": 105, "inv": 100, "cur": 110, "pnl": 10, "scoreBreakdown": None, "tech": {"bars": 10}, "signalReason": "Enriched"}],
        })
        conn.execute(
            """INSERT INTO broker_holdings (sub, broker_id, market, sym, name, exch, token, isin, currency, qty, avg, ltp, close, pnl)
               VALUES ('eval_w9_user', 'zerodha', 'IN', 'TCS', 'TCS', 'NSE', 0, '', 'INR', 1, 100, 110, 105, 10)"""
        )
        conn.commit()
        port_w9 = sync_user_portfolio.rebuild_user_portfolio(conn, "eval_w9_user", {}, fund_map={"TCS": None})
        assert port_w9["summary"]["count"] == 1
    finally:
        conn.close()

    # save_ipos.py auto-transitions 'upcoming' IPO with today's openDate to 'open'
    from datetime import datetime, timezone, timedelta
    today_ist = (datetime.now(timezone.utc) + timedelta(hours=5, minutes=30)).strftime("%Y-%m-%d")
    ipo_json = os.path.join(td, "ipos.json")
    with open(ipo_json, "w", encoding="utf-8") as f:
        json.dump({"items": [{"id": "w9_open", "name": "W9 Live IPO", "status": "upcoming", "openDate": today_ist, "closeDate": today_ist}]}, f)
    subprocess.run([sys.executable, "save_ipos.py", "--file", ipo_json, "--db", tmp_db], capture_output=True, text=True, check=True)
    conn = pydb.get_conn(tmp_db)
    try:
        st = conn.execute("SELECT status FROM ipos WHERE id = 'w9_open'").fetchone()["status"]
        assert st == "open", f"Expected 'open', got {st}"
    finally:
        conn.close()

    # Wave 10: update_live_prices.py survives summary=None and detects NMS holdings as US
    w10_db = os.path.join(td, "w10_live.db")
    conn = pydb.get_conn(w10_db)
    try:
        pydb.ensure_user(conn, "eval_w10_live")
        pydb.save_portfolio(conn, "eval_w10_live", {
            "asOf": "2026-12-19", "cash": 0, "summary": {}, "sectors": [],
            "holdings": [{"sym": "NVDA", "exch": "NMS", "market": "", "qty": 2, "avg": 8600, "ltp": 8600, "close": 8600, "inv": 17200, "cur": 17200, "pnl": 0, "dayChg": 0}],
        })
        conn.execute("UPDATE user_portfolios SET summary_json = 'null' WHERE sub = 'eval_w10_live'")
        conn.commit()
    finally:
        conn.close()
    q_file = os.path.join(td, "q_w10.json")
    with open(q_file, "w", encoding="utf-8") as f:
        json.dump({"NVDA": {"ltp_usd": 125.0, "close_usd": 120.0}}, f)
    r_w10 = subprocess.run(
        [sys.executable, "update_live_prices.py", "--user-sub", "eval_w10_live", "--db", w10_db, "--quotes-file", q_file, "--usd-inr", "86"],
        capture_output=True, text=True, check=True,
    )
    out_w10 = json.loads(r_w10.stdout.strip().splitlines()[-1])
    assert out_w10["ok"] is True and out_w10["updatedCount"] == 1
    conn = pydb.get_conn(w10_db)
    try:
        p_w10 = pydb.load_portfolio(conn, "eval_w10_live")
        assert p_w10["summary"]["usCount"] == 1 and p_w10["summary"]["inCount"] == 0
        assert p_w10["holdings"][0]["market"] == "US" and p_w10["holdings"][0]["currency"] == "USD"
        assert p_w10["holdings"][0]["ltpUsd"] == 125.0 and p_w10["holdings"][0]["ltp"] == 10750.0
    finally:
        conn.close()

    # Wave 11: csv_import imports cleanly even when executed from a different cwd (/tmp)
    proj_root = os.path.abspath(".")
    r_cwd = subprocess.run(
        [sys.executable, "-c", f"import importlib.util; spec = importlib.util.spec_from_file_location('ci', {os.path.join(proj_root, 'csv_import.py')!r}); mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(mod); assert 'NMS' in mod.US_EXCHANGES"],
        cwd=td, capture_output=True, text=True, check=True,
    )
    assert r_cwd.returncode == 0

    # Nifty 50/100/500 sync & unified live price refresh (isolated temp DB, zero network)
    import sync_nifty_indices as sni
    fdict = sni.build_fund_dict(
        {"name": "Reliance Industries Ltd.", "sector": "Oil & Gas", "in_nifty50": True, "in_nifty100": True},
        {
            "pe": 22.5, "pb": 2.4, "roe": 16.8, "roce": 18.2, "de": 0.45,
            "divYield": 1.15, "opm": 21.3, "promoter": 50.3, "revGrowth": 12.4, "patGrowth": 15.1, "mcapCr": 1850000,
        },
        "A",
    )
    assert fdict["pe"] == "22.5x" and fdict["roe"] == "16.8%" and fdict["mcap"].endswith("L Cr")
    fdict_nan = sni.build_fund_dict(
        {"name": "Bad Co", "sector": "Other"},
        {"pe": float("nan"), "pb": float("inf")},
        "B",
    )
    assert fdict_nan["pe"] == "N/A" and fdict_nan["pb"] == "N/A"

    nifty_db = os.path.join(td, "nifty_test.db")
    conn = pydb.get_conn(nifty_db)
    try:
        pydb.ensure_user(conn, "admin_local")
        pydb.ensure_user(conn, "eval_nifty_u")
        pydb.save_portfolio(conn, "admin_local", {
            "asOf": "2026-12-19", "cash": 0, "summary": {}, "sectors": [],
            "holdings": [{"sym": "RELIANCE", "exch": "NSE", "market": "IN", "qty": 5, "avg": 1400, "ltp": 1450, "close": 1440, "inv": 7000, "cur": 7250, "pnl": 250, "dayChg": 50}],
        })
        pydb.save_portfolio(conn, "eval_nifty_u", {
            "asOf": "2026-12-19", "cash": 0, "summary": {}, "sectors": [],
            "holdings": [{"sym": "RELIANCE", "exch": "NSE", "market": "IN", "qty": 5, "avg": 1400, "ltp": 1450, "close": 1440, "inv": 7000, "cur": 7250, "pnl": 250, "dayChg": 50}],
        })
        conn.execute(
            """INSERT INTO index_stocks (
                sym, name, isin, exch, sector, in_nifty50, in_nifty100, in_nifty500,
                ltp, close, day_chg, day_pct, mcap_cr, score, signal,
                fundamentals_json, tech_json, updated_at, prices_updated_at
            ) VALUES (?, ?, ?, 'NSE', ?, 1, 1, 1, 1450, 1440, 10, 0.69, 1900000, 75, 'Buy', '{}', '{}', '2026-12-19T00:00:00Z', '2026-12-19T00:00:00Z')""",
            ("RELIANCE", "Reliance Industries Ltd.", "INE002A01018", "Oil Gas & Consumable Fuels"),
        )
        conn.commit()
    finally:
        conn.close()

    kite_file = os.path.join(td, "kite_ohlc.json")
    with open(kite_file, "w", encoding="utf-8") as f:
        json.dump({"data": {"NSE:RELIANCE": {"last_price": 1515.0, "ohlc": {"close": 1500.0}}}}, f)
    # Non-admin run must update its own holding without mutating shared index_stocks
    r_nonadm = subprocess.run(
        [sys.executable, "update_live_prices.py", "--user-sub", "eval_nifty_u", "--db", nifty_db, "--kite-ohlc-file", kite_file, "--skip-nifty"],
        capture_output=True, text=True, check=True,
    )
    out_nonadm = json.loads(r_nonadm.stdout.strip().splitlines()[-1])
    assert out_nonadm["ok"] is True and out_nonadm["updatedCount"] == 1 and out_nonadm["niftyUpdatedCount"] == 0, f"Non-admin run must not mutate shared index_stocks: {out_nonadm}"
    # Admin run propagates official Kite OHLC to shared index_stocks as well
    r_unif = subprocess.run(
        [sys.executable, "update_live_prices.py", "--user-sub", "admin_local", "--db", nifty_db, "--kite-ohlc-file", kite_file, "--skip-nifty"],
        capture_output=True, text=True, check=True,
    )
    out_unif = json.loads(r_unif.stdout.strip().splitlines()[-1])
    assert out_unif["ok"] is True and out_unif["updatedCount"] == 1 and out_unif["niftyUpdatedCount"] == 1, f"Unexpected unified result: {out_unif}"
    conn = pydb.get_conn(nifty_db)
    try:
        idx_row = conn.execute("SELECT ltp, close, day_chg, day_pct FROM index_stocks WHERE sym = 'RELIANCE'").fetchone()
        assert idx_row["ltp"] == 1515.0 and idx_row["close"] == 1500.0 and idx_row["day_chg"] == 15.0 and idx_row["day_pct"] == 1.0
        port_row = pydb.load_portfolio(conn, "eval_nifty_u")["holdings"][0]
        assert port_row["ltp"] == 1515.0 and port_row["dayPct"] == 1.0

        # Wave 12: watchlist dayPct updates even when quote omits close; extreme pr1d <= -95 is guarded in refresh_prices_fast
        conn.execute(
            "INSERT INTO watchlist_items (sub, sym, exch, position, status, added_at, updated_at, data_json) VALUES (?, ?, 'NSE', 0, 'ready', '2026-12-19T00:00:00Z', '2026-12-19T00:00:00Z', ?)",
            ("eval_nifty_u", "TCS", json.dumps({"sym": "TCS", "exch": "NSE", "market": "IN", "ltp": 3500.0, "close": 3400.0, "dayPct": 2.94, "status": "ready"})),
        )
        conn.commit()
    finally:
        conn.close()

    no_close_file = os.path.join(td, "kite_no_close.json")
    with open(no_close_file, "w", encoding="utf-8") as f:
        json.dump({"data": {"NSE:TCS": {"last_price": 3570.0, "ohlc": {}}}}, f)
    subprocess.run(
        [sys.executable, "update_live_prices.py", "--user-sub", "eval_nifty_u", "--db", nifty_db, "--kite-ohlc-file", no_close_file, "--skip-nifty"],
        capture_output=True, text=True, check=True,
    )
    conn = pydb.get_conn(nifty_db)
    try:
        wl_d = json.loads(conn.execute("SELECT data_json FROM watchlist_items WHERE sub = 'eval_nifty_u' AND sym = 'TCS'").fetchone()["data_json"])
        assert wl_d["ltp"] == 3570.0 and wl_d["dayPct"] == 5.0, f"Expected recomputed dayPct 5.0, got {wl_d}"

        # Wave 15: save_watchlist_item.py handles prev_close=0 cleanly (falls back close to ltp) and UTF-8 fund JSON
        wl_c = os.path.join(td, "wl_c.json")
        with open(wl_c, "w", encoding="utf-8") as f:
            json.dump([{"date": "2026-12-18", "open": 100, "high": 105, "low": 98, "close": 102, "volume": 500}], f)
        wl_f = os.path.join(td, "wl_f.json")
        with open(wl_f, "w", encoding="utf-8") as f:
            json.dump({"pe": "18.5x", "mcap": "₹1.2L Cr"}, f)
        subprocess.run([
            sys.executable, "save_watchlist_item.py",
            "--sym", "UTFTEST", "--exch", "NSE", "--token", "0", "--name", "UTF Test",
            "--ltp", "102", "--prev-close", "0", "--candles-file", wl_c,
            "--fund-json", f"@{wl_f}", "--user-sub", "eval_nifty_u", "--db", nifty_db,
        ], capture_output=True, text=True, check=True)
        ut = json.loads(conn.execute("SELECT data_json FROM watchlist_items WHERE sub = 'eval_nifty_u' AND sym = 'UTFTEST'").fetchone()["data_json"])
        assert ut["close"] == 102.0 and ut["fundamentals"]["mcap"] == "₹1.2L Cr"
    finally:
        conn.close()

    # US Nasdaq 100 / S&P 500 pipeline (sync_us_indices.py, zero network)
    import sync_us_indices as sui
    uf = sui.build_us_fund_dict(
        {"name": "NVIDIA Corp.", "sector": "Technology", "in_nasdaq100": True, "in_sp500": True},
        {"pe": 42.5, "pb": 32.0, "roe": 88.2, "de": 0.15, "divYield": 0.03, "opm": 62.1, "revGrowth": 74.0, "patGrowth": 85.0},
        3_400_000_000_000,
        "A",
    )
    assert uf["pe"] == "42.5x" and uf["roe"] == "88.2%" and uf["mcap"].endswith("T")
    uf_nan = sui.build_us_fund_dict({"name": "Bad US Co", "sector": "Other"}, {"pe": float("nan")}, None, "B")
    assert uf_nan["pe"] == "N/A" and uf_nan["mcap"] == "N/A"

    us_db = os.path.join(td, "us_idx_test.db")
    conn = pydb.get_conn(us_db)
    try:
        conn.execute(
            """INSERT INTO us_index_stocks (
                sym, name, exch, sector, industry, in_nasdaq100, in_sp500,
                ltp_usd, close_usd, day_chg_usd, day_pct, mcap_usd, score, signal,
                fundamentals_json, tech_json, updated_at, prices_updated_at
            ) VALUES ('NVDA', 'NVIDIA', 'NASDAQ', 'Technology', 'Semis', 1, 1, 130.0, 125.0, 5.0, 4.0, 3200000000000, 85, 'Strong Buy', '{}', '{}', '2026-12-19T00:00:00Z', '2026-12-19T00:00:00Z')"""
        )
        conn.commit()
        upd_us = sui.refresh_us_prices_fast(conn, us_quotes={"NVDA": {"ltp_usd": 140.0, "close_usd": 135.0}}, fetch_remote=False)
        assert upd_us["ok"] is True and upd_us["updatedCount"] == 1
        row_u = conn.execute("SELECT ltp_usd, close_usd, day_chg_usd FROM us_index_stocks WHERE sym = 'NVDA'").fetchone()
        assert row_u["ltp_usd"] == 140.0 and row_u["close_usd"] == 135.0 and row_u["day_chg_usd"] == 5.0

        # Wave 18: corrupted upstream pct (-99% / +999%) without close_usd must not divide by near-zero or poison close_usd
        upd_corrupt = sui.refresh_us_prices_fast(conn, us_quotes={"NVDA": {"ltp_usd": 142.0, "pct": -99.5}}, fetch_remote=False)
        assert upd_corrupt["ok"] is True and upd_corrupt["updatedCount"] == 1
        row_u2 = conn.execute("SELECT ltp_usd, close_usd, day_chg_usd, day_pct FROM us_index_stocks WHERE sym = 'NVDA'").fetchone()
        assert row_u2["ltp_usd"] == 142.0 and row_u2["close_usd"] == 135.0 and row_u2["day_chg_usd"] == 7.0
    finally:
        conn.close()

    # Outbound HTTPS host allowlist & traversal guards (zero network)
    for mod in (sui, sni):
        assert mod._is_allowed_url("http://api.nasdaq.com/x") is False
        assert mod._is_allowed_url("https://127.0.0.1/admin") is False
        assert mod._is_allowed_url("https://evil.example/data") is False
        assert mod._is_allowed_url("https://api.nasdaq.com:8443/x") is False
        assert mod._is_allowed_url("https://user@api.nasdaq.com/x") is False
        assert mod._download_bounded("https://127.0.0.1/secret", 1024) == (0, None)
    assert sui._is_allowed_url("https://api.nasdaq.com/api/quote/NDX/info") is True
    assert sni._is_allowed_url("https://nsearchives.nseindia.com/content/cm/test.zip") is True
    assert sui._fetch_stock_detail("..BAD", "2025-01-01") == ("..BAD", [], {})

    # Wave 32: save_watchlist_item.py tolerates non-numeric / NaN volume values in candles
    wl_db = os.path.join(td, "wl_vol_test.db")
    wl_candles = os.path.join(td, "wl_candles.json")
    with open(wl_candles, "w", encoding="utf-8") as cf:
        json.dump([
            {"date": f"2026-01-{d:02d}", "open": 100+d, "high": 105+d, "low": 98+d, "close": 102+d, "volume": "N/A" if d % 2 == 0 else 1000}
            for d in range(1, 25)
        ], cf)
    r_wl = subprocess.run([
        sys.executable, "save_watchlist_item.py",
        "--sym", "VOLTEST", "--exch", "NSE", "--token", "12345", "--name", "Vol Test Ltd",
        "--ltp", "126", "--prev-close", "124", "--candles-file", wl_candles,
        "--fund-json", '{"pe":"20x","roe":"18%"}', "--user-sub", "eval_wl_user", "--db", wl_db,
    ], capture_output=True, text=True, check=True)
    assert "VOLTEST" in r_wl.stdout or r_wl.returncode == 0

    # Wave 36: sync_us_indices.fetch_us_screener tolerates HTTP 200 HTML/non-JSON maintenance page without crashing
    orig_dl = sui._download_bounded
    try:
        sui._download_bounded = lambda *a, **kw: (200, b"<html>Maintenance</html>")
        assert sui.fetch_us_screener() == {}
        sui._download_bounded = lambda *a, **kw: (200, b"[1, 2, 3]")
        assert sui.fetch_us_screener() == {}
    finally:
        sui._download_bounded = orig_dl

# Wave 41: negative numeric D/E scoring, swing_levels/pct_ret guards, Wilder PSAR reversal clamp, Donchian bounds, penny-stock BB
f_neg_de, _, _, _, sub_neg_de, _ = metrics.score_stock(
    {"sym": "INSOLV", "tier": "B"},
    {"t_score": 20},
    {"de": "-1.5", "pe": "20", "roe": "15%"},
)
assert sub_neg_de["balanceSheet"] == 0, f"Negative numeric D/E must score 0, got {sub_neg_de}"
f_partial, t_partial, tot_partial, sig_partial, _, _ = metrics.score_stock({}, {}, {})
assert 0 <= tot_partial <= 100 and t_partial == 0
assert metrics.swing_levels([{"high": 10, "low": 9, "close": 9.5}], None, None) == ([], [], None, None)
assert metrics.pct_ret([100, 110], 0) is None and metrics.pct_ret([100, 110], -2) is None

# Donchian dcPos strictly within [0, 100] even with sub-cent fractional high/low rounding
frac_candles = [
    {"date": f"2026-01-{i+1:02d}", "open": 100.001, "high": 100.004 + (i * 0.0001), "low": 99.996, "close": 100.004 + (i * 0.0001), "volume": 1000}
    for i in range(25)
]
ex_frac, _ = metrics.compute_extra(frac_candles)
assert 0.0 <= ex_frac["dcPos"] <= 100.0, f"dcPos must stay within [0, 100], got {ex_frac['dcPos']}"
assert ex_frac["bbPctB"] is not None

# Wilder PSAR reversal bar clamp: sudden drop reverses bull->bear with SAR >= current/prior highs
rev_candles = [
    {"date": "2026-01-01", "open": 100, "high": 102, "low": 99, "close": 101, "volume": 1000},
    {"date": "2026-01-02", "open": 101, "high": 104, "low": 100, "close": 103, "volume": 1000},
    {"date": "2026-01-03", "open": 103, "high": 106, "low": 102, "close": 105, "volume": 1000},
    {"date": "2026-01-04", "open": 105, "high": 108, "low": 104, "close": 107, "volume": 1000},
    {"date": "2026-01-05", "open": 109, "high": 115, "low": 95, "close": 96, "volume": 1000},
]
ex_psar, _ = metrics.compute_extra(rev_candles)
assert ex_psar["psarDir"] == "Bearish" and ex_psar["psar"] >= 115.0, f"Reversal bearish PSAR must clamp >= reversal bar high 115, got {ex_psar}"

# Wave 45: index_sync_common guards non-string URLs and non-positive max_bytes / negative max_redirects
import index_sync_common as isc
assert isc.is_allowed_url(None, {"api.nasdaq.com"}) is False
assert isc.is_allowed_url(12345, {"api.nasdaq.com"}) is False
assert isc.is_allowed_url("", {"api.nasdaq.com"}) is False
assert isc.download_bounded("https://api.nasdaq.com/x", {"api.nasdaq.com"}, {}, 0) == (0, None)
assert isc.download_bounded("https://api.nasdaq.com/x", {"api.nasdaq.com"}, {}, -10) == (0, None)
assert isc.download_bounded("https://api.nasdaq.com/x", {"api.nasdaq.com"}, {}, 1024, max_redirects=-1) == (0, None)

# Wave 56: opt_float rejects TBA/N/A prose numbers, portfolio_enrichment guards None/0/NaN ltp
assert isc.opt_float("TBA 2026") is None
assert isc.opt_float("N/A (FY26)") is None
assert isc.opt_float("Pending 2027") is None
assert isc.opt_float("₹1,250.50") == 1250.5
assert isc.opt_float("(42.5)") == -42.5
import math as _m, portfolio_enrichment as pe
dt_nan = pe.default_tech(float("nan"))
assert dt_nan["hi52"] == 0.0 and dt_nan["pivot"] == 0.0
dt_none = pe.default_tech(None)
assert dt_none["hi52"] == 0.0
c_sample = [{"date": f"2026-01-{i+1:02d}", "open": 100+i, "high": 103+i, "low": 98+i, "close": 101+i, "volume": 1000} for i in range(25)]
t_none, _ = pe.compute_tech_from_candles(c_sample, None, "B")
t_zero, _ = pe.compute_tech_from_candles(c_sample, 0, "B")
t_nan, _ = pe.compute_tech_from_candles(c_sample, float("nan"), "B")
for t_res in (t_none, t_zero, t_nan):
    assert _m.isfinite(t_res["s1"]) and _m.isfinite(t_res["sl"]) and t_res["hi52"] > 0

# Wave 56 Pass 5: opt_float currency+parens & word-boundary prose guard, download_bounded bool/NaN guard, save_watchlist_item 0-LTP & 1-candle edge cases
assert isc.opt_float("₹(120.50)") == -120.5, f"Expected -120.5, got {isc.opt_float('₹(120.50)')}"
assert isc.opt_float("$(50)") == -50.0
assert isc.opt_float("12.5 (Finance)") == 12.5, "Word 'Finance' must not trigger substring 'nan' rejection"
assert isc.download_bounded("https://api.nasdaq.com/x", {"api.nasdaq.com"}, {}, True) == (0, None)
assert isc.download_bounded("https://api.nasdaq.com/x", {"api.nasdaq.com"}, {}, float("nan")) == (0, None)
assert isc.download_bounded("https://api.nasdaq.com/x", {"api.nasdaq.com"}, {}, 1024, max_redirects=True) == (0, None)

with tempfile.TemporaryDirectory() as td5:
    db5 = os.path.join(td5, "wl5.db")
    cf5 = os.path.join(td5, "c5.json")
    with open(cf5, "w", encoding="utf-8") as f5:
        json.dump([{"date": "2026-01-01", "open": 100, "high": 105, "low": 98, "close": 102, "volume": 100}], f5)
    subprocess.run([
        sys.executable, "save_watchlist_item.py",
        "--sym", "ONEBAR", "--exch", "NSE", "--token", "0", "--name", "One Bar Ltd",
        "--ltp", "0", "--prev-close", "100", "--candles-file", cf5,
        "--fund-json", '{}', "--user-sub", "eval_w56_p5", "--db", db5,
    ], capture_output=True, text=True, check=True)
    # 0 LTP with empty candles must produce dayPct=0.0 (not -100.0), and 1 candle must produce ret1Y=None
    cf5_empty = os.path.join(td5, "c5_empty.json")
    with open(cf5_empty, "w", encoding="utf-8") as f5e:
        json.dump([], f5e)
    subprocess.run([
        sys.executable, "save_watchlist_item.py",
        "--sym", "ZEROBAR", "--exch", "NSE", "--token", "0", "--name", "Zero Bar Ltd",
        "--ltp", "0", "--prev-close", "100", "--candles-file", cf5_empty,
        "--fund-json", '{}', "--user-sub", "eval_w56_p5", "--db", db5,
    ], capture_output=True, text=True, check=True)
    c5 = pydb.get_conn(db5)
    try:
        r_one = json.loads(c5.execute("SELECT data_json FROM watchlist_items WHERE sub = ? AND sym = ?", ("eval_w56_p5", "ONEBAR")).fetchone()["data_json"])
        r_zero = json.loads(c5.execute("SELECT data_json FROM watchlist_items WHERE sub = ? AND sym = ?", ("eval_w56_p5", "ZEROBAR")).fetchone()["data_json"])
        assert r_one["tech"]["ret1Y"] is None, f"1-bar watchlist must have ret1Y=None, got {r_one['tech']['ret1Y']}"
        assert r_zero["dayPct"] == 0.0, f"0-LTP watchlist must have dayPct=0.0, got {r_zero['dayPct']}"
    finally:
        c5.close()

# Wave 56 Pass 7: metrics.py parse_num prose/parens + sma/ema_series/wilder_smooth/rsi14/macd_hist/pct_ret dirty-array guards
assert metrics.parse_num("TBA 2026") is None
assert metrics.parse_num("Pending FY26") is None
assert metrics.parse_num("(12.5%)") == -12.5
assert metrics.parse_num("₹24.5x") == 24.5
dirty_vals = [float("nan"), float("inf"), None, True, False, "bad", 100.0, 110.0]
assert metrics.sma(dirty_vals, 2) == 105.0
assert metrics.sma(dirty_vals, True) is None
assert metrics.pct_ret(dirty_vals, 1) == 10.0
assert metrics.pct_ret(dirty_vals, True) is None
assert metrics.ema_series(dirty_vals, 2) == [100.0, 100.0 * (1 / 3) + 110.0 * (2 / 3)]
assert metrics.rsi14(dirty_vals) is None
assert metrics.macd_hist(dirty_vals) == (None, None)

# Wave 57 Pass 1: index_sync_pipeline non-dict JSON guards & save_watchlist_item malformed fund-json + empty candles with positive LTP
import index_sync_pipeline as isp
assert isp.parse_us_financials_json(b"null", 1e9) == {}
assert isp.parse_us_financials_json(b"[1, 2, 3]", 1e9) == {}
assert isp.parse_us_financials_json(b"<html>err</html>", 1e9) == {}
with tempfile.TemporaryDirectory() as td57:
    db57 = os.path.join(td57, "wl57.db")
    cf57 = os.path.join(td57, "empty57.json")
    with open(cf57, "w", encoding="utf-8") as f57:
        json.dump([{"date": "2026-01-01", "close": "bad"}], f57)
    subprocess.run([
        sys.executable, "save_watchlist_item.py",
        "--sym", "EMPTYOK", "--exch", "NSE", "--token", "0", "--name", "Empty Candles Ltd",
        "--ltp", "250.0", "--prev-close", "240.0", "--candles-file", cf57,
        "--fund-json", "not-valid-json", "--user-sub", "eval_w57", "--db", db57,
    ], capture_output=True, text=True, check=True)
    c57 = pydb.get_conn(db57)
    try:
        r57 = json.loads(c57.execute("SELECT data_json FROM watchlist_items WHERE sub = ? AND sym = ?", ("eval_w57", "EMPTYOK")).fetchone()["data_json"])
        assert r57["ltp"] == 250.0 and r57["tech"]["hi52"] == 250.0 and r57["tech"]["lo52"] == 250.0
    finally:
        c57.close()

# Pass-2 edge cases: portfolio_rebuild.aggregate_broker_items, nifty_sync_store & us_sync_store
import portfolio_rebuild as pr
import nifty_sync_store as nss
import us_sync_store as uss

agg_items = pr.aggregate_broker_items([
    {"market": "US", "sym": "AAPL", "qty": 10, "avg": 8600.0, "ltp": 9000.0, "close": 8900.0, "avgUsd": None, "ltpUsd": None, "usdInr": 86.0},
    {"market": "US", "sym": "AAPL", "qty": 10, "avg": 17200.0, "ltp": 9000.0, "close": 8900.0, "avgUsd": 200.0, "ltpUsd": 105.0, "usdInr": 86.0},
    {"market": "IN", "sym": "BADNUM", "qty": -5, "avg": "nan", "ltp": None, "close": -10},
])
by_sym_agg = {x["sym"]: x for x in agg_items}
assert abs(by_sym_agg["AAPL"]["avgUsd"] - 150.0) < 0.01, f"Expected weighted avgUsd 150.0, got {by_sym_agg['AAPL']['avgUsd']}"
assert by_sym_agg["BADNUM"]["qty"] == 0.0 and by_sym_agg["BADNUM"]["ltp"] == 0.0

with tempfile.TemporaryDirectory() as td58:
    db58 = os.path.join(td58, "idx58.db")
    c58 = pydb.get_conn(db58)
    try:
        res_in = nss.persist_nifty_full_sync(
            c58,
            {"TESTIN": {"name": "Test IN", "isin": "INE001", "sector": "IT", "in_nifty50": 1, "in_nifty100": 1, "in_nifty500": 1}},
            {},
            {},
            {},
            {"TESTIN": {"close": None, "prev": None, "open": None, "high": None, "low": None, "volume": None}},
            "2026-12-20",
        )
        assert res_in["totalStocks"] == 1
        upd_in = nss.apply_nifty_price_updates(
            c58,
            {"TESTIN": {"lastPrice": 120.0, "pr1d": 2.0}},
            {"NIFTY50": {"last_value": 25000.0}, "NIFTY100": {"last_value": 0}},
        )
        assert upd_in["updatedCount"] == 1 and upd_in["benchmarksUpdated"] == 1

        res_us = uss.persist_us_full_sync(
            c58,
            {"TESTUS": {"name": "Test US", "exch": "NASDAQ", "sector": "Tech", "industry": "Software", "in_nasdaq100": 1, "in_sp500": 1}},
            {"TESTUS": {"ltp": 10.0, "chg": 25.0, "pct": 1.0}},
            {},
            {"TESTUS": ([{"date": "2026-12-18", "close": None}], {})},
        )
        assert res_us["totalStocks"] == 1
        row_us = c58.execute("SELECT ltp_usd, close_usd, day_chg_usd FROM us_index_stocks WHERE sym = 'TESTUS'").fetchone()
        assert row_us["close_usd"] == 10.0 and row_us["day_chg_usd"] == 0.0

        upd_us = uss.apply_us_price_updates(
            c58,
            {"TESTUS": {"ltp": 12.0, "chg": 50.0, "pct": 1.0}},
            {"NASDAQ100": {"last_value": 21000.0}, "SP500": {"last_value": -1}},
            us_quotes={"TESTUS": {"ltp_usd": 12.0, "close_usd": -5.0}},
        )
        assert upd_us["updatedCount"] == 1 and upd_us["benchmarksUpdated"] == 1
        row_us2 = c58.execute("SELECT close_usd, day_chg_usd, day_pct FROM us_index_stocks WHERE sym = 'TESTUS'").fetchone()
        assert row_us2["close_usd"] == 10.0 and abs(row_us2["day_chg_usd"] - 2.0) < 0.001
    finally:
        c58.close()

# Security audit regressions: bounded load_json and control-char applyUrl rejection
with tempfile.TemporaryDirectory() as td_sec:
    big_p = os.path.join(td_sec, "big.json")
    with open(big_p, "w", encoding="utf-8") as f:
        f.write('{"a": "' + ("x" * 200) + '"}')
    try:
        isc.load_json(big_p, {}, max_bytes=64)
        raise AssertionError("Expected ValueError for JSON exceeding max_bytes")
    except ValueError:
        pass
    assert isc.load_json(big_p, {}, max_bytes=1024)["a"].startswith("xxx")

row_ctrl_url = build_ipo_row({"id": "ipo_ctrl", "name": "Ctrl Co", "applyUrl": "https://example.com/\\x00evil"})
assert row_ctrl_url is not None and row_ctrl_url[32] is None

with tempfile.TemporaryDirectory() as td_fx:
    fx_db = os.path.join(td_fx, "fx.db")
    cfx = pydb.get_conn(fx_db)
    try:
        assert pydb.get_saved_usd_inr(cfx, 86.0) == 86.0
        cfx.execute("INSERT OR REPLACE INTO meta (key, value) VALUES ('fx_usd_inr_json', ?)", (json.dumps({"rate": 87.45}),))
        cfx.commit()
        assert pydb.get_saved_usd_inr(cfx, 86.0) == 87.45
        cfx.execute("INSERT OR REPLACE INTO meta (key, value) VALUES ('fx_usd_inr_json', ?)", (json.dumps({"rate": 5.0}),))
        cfx.commit()
        assert pydb.get_saved_usd_inr(cfx, 86.0) == 86.0
    finally:
        cfx.close()

# Indicator accuracy Python regressions: split jump detection, live LTP tech sync, bank detection with de=0, real US ROCE (never copied from ROE), strict Ichimoku >=78
import yahoo_market_data as ymd
import index_sync_pipeline as isp_chk
from portfolio_enrichment import sync_tech_with_live_ltp
from metrics import compute_extra as ce_chk, score_stock as ss_chk

assert ymd.has_unadjusted_split_jump([
    {"date": "2026-11-26", "open": 1820, "high": 1850, "low": 1800, "close": 1814},
    {"date": "2026-11-27", "open": 1830, "high": 1840, "low": 1805, "close": 1813.9},
    {"date": "2026-11-30", "open": 911, "high": 950.5, "low": 898, "close": 950.5},
]) is True
adj_bars = ymd.adjust_unadjusted_splits([
    {"date": "2026-11-26", "open": 1820, "high": 1850, "low": 1800, "close": 1814, "volume": 1000},
    {"date": "2026-11-27", "open": 1830, "high": 1840, "low": 1805, "close": 1813.9, "volume": 1500},
    {"date": "2026-11-30", "open": 911, "high": 950.5, "low": 898, "close": 950.5, "volume": 5000},
])
assert abs(adj_bars[1]["close"] - 906.95) < 0.05 and adj_bars[1]["volume"] == 3000.0 and adj_bars[2]["close"] == 950.5
assert ymd.has_unadjusted_split_jump(adj_bars) is False
assert ymd.has_unadjusted_split_jump([
    {"date": "2026-11-26", "open": 100, "high": 102, "low": 99, "close": 101},
    {"date": "2026-11-27", "open": 101, "high": 104, "low": 100, "close": 103},
    {"date": "2026-11-30", "open": 103, "high": 106, "low": 102, "close": 105},
]) is False

synced_t = sync_tech_with_live_ltp({"hi52": 268.2, "lo52": 180.0, "fromHi": -9.7, "fromLo": 34.0, "sl": 240.0, "atr": 10.0, "s20": 245.0, "s50": 230.0, "s200": 220.0}, 277.63)
assert synced_t["hi52"] == 277.63 and synced_t["fromHi"] == 0.0 and synced_t["trend"] == "Strong Up"

us_f = isp_chk.build_us_fund_dict({"name": "Test Corp", "sector": "Tech", "in_nasdaq100": 1, "in_sp500": 1}, {"pe": 25.0, "roe": 45.0}, 1e11)
assert us_f["roe"] == "45.0%" and us_f["roce"] == "N/A", f"US ROCE must not copy ROE when missing: {us_f}"
us_f2 = isp_chk.build_us_fund_dict({"name": "Test Corp", "sector": "Tech", "in_nasdaq100": 1, "in_sp500": 1}, {"pe": 25.0, "roe": 45.0, "roce": 31.2, "npm": 28.4}, 1e11)
assert us_f2["roce"] == "31.2%" and us_f2["npm"] == "28.4%"

in_bank = isp_chk.build_nifty_fund_dict({"sym": "HDFCBANK", "name": "HDFC Bank Ltd", "sector": "Financial Services", "in_nifty50": 1}, {"pe": 17.6, "pb": 2.2, "roe": 13.3, "roce": 5.6, "de": 0.0, "npm": 15.3}, "A")
assert in_bank["de"] == "Bank" and in_bank["roce"].endswith("%*") and in_bank["npm"] == "15.3%"
_, _, _, _, b_sub, _ = ss_chk({"sym": "HDFCBANK", "name": "HDFC Bank Ltd", "sector": "Financial Services", "tier": "A"}, {"t_score": 25}, in_bank)
assert b_sub["profitability"] >= 10, f"Bank profitability should be scored via ROE, got {b_sub}"

bars60 = [{"date": f"2026-01-{(i % 28) + 1:02d}", "open": 100 + i, "high": 102 + i, "low": 99 + i, "close": 101 + i, "volume": 1000} for i in range(60)]
ex60, _ = ce_chk(bars60)
assert ex60["ichimokuBias"] == "N/A" and ex60["ichimokuTenkan"] is not None, "Ichimoku bias requires >=78 bars for 26-period shifted cloud"

# Pass 2 indicator & signal regressions: governance _cap_total F+T==Total, ETF F+T==Total, 1-bar REIT/IPO bounds, loss-maker NPM guard
f_m, t_m, tot_m, sig_m, sub_m, _ = ss_chk({"sym": "MISHTANN", "tier": "C"}, {"t_score": 2}, {"pe": "4x", "pb": "0.5x", "roe": "25%", "de": "0.1"})
assert tot_m == 18 and sig_m == "Strong Sell" and f_m + t_m == tot_m and sum(sub_m.values()) == f_m, f"MISHTANN cap mismatch: {f_m}+{t_m}!={tot_m}, {sub_m}"
f_m2, t_m2, tot_m2, sig_m2, sub_m2, _ = ss_chk({"sym": "MISHTANN", "tier": "C"}, {"t_score": 30}, {"pe": "4x", "pb": "0.5x", "roe": "25%", "de": "0.1"})
assert tot_m2 == 18 and f_m2 == 0 and t_m2 == 18 and sum(sub_m2.values()) == 0, f"MISHTANN high-tech cap must clamp t_score: {f_m2}+{t_m2}={tot_m2}"
f_at, t_at, tot_at, sig_at, sub_at, rsn_at = ss_chk({"sym": "ASIANTILES", "tier": "C"}, {"t_score": 25}, {"pe": "24.6x", "pb": "0.8x", "roe": "3.2%", "de": "0.3"})
assert sig_at == "Sell" and tot_at <= 40 and f_at + t_at == tot_at and "24.6x" in rsn_at and "3.2%" in rsn_at
f_etf, t_etf, tot_etf, sig_etf, _, _ = ss_chk({"sym": "GOLDBEES", "tier": "D"}, {"t_score": 9}, {"pe": "ETF"})
assert f_etf == 30 and t_etf == 9 and tot_etf == 39 and sig_etf == "Hold", f"GOLDBEES ETF must satisfy 30+t==total and Hold floor: {f_etf}+{t_etf}={tot_etf} {sig_etf}"

one_bar_t, _ = pe.compute_tech_from_candles([{"date": "2026-12-21", "open": 324.21, "high": 324.21, "low": 324.21, "close": 324.21, "volume": 1000}], 316.41, "B")
assert one_bar_t["lo52"] <= 316.41 <= one_bar_t["hi52"], f"1-bar lo52/hi52 must bracket LTP: {one_bar_t}"
assert one_bar_t["sl"] < one_bar_t["s1"] < 316.41 < one_bar_t["r1"], f"1-bar levels must satisfy sl < s1 < ltp < r1: {one_bar_t}"

loss_f = isp_chk.build_nifty_fund_dict({"sym": "LOSSCO", "name": "Loss Co", "sector": "Telecom", "in_nifty500": 1}, {"pe": -12.5, "pb": -1917777.1, "roe": -18.0, "npm": 33.2}, "C")
assert loss_f["pe"] == "Neg (loss)" and loss_f["pb"] == "Neg" and loss_f["npm"] == "N/A", f"Loss-maker P/E, negative P/B, and stale NPM must be cleaned: {loss_f}"
brk_f = isp_chk.build_us_fund_dict({"name": "Berkshire", "sector": "Financials", "in_nasdaq100": 0, "in_sp500": 1}, {"pe": 14.2, "pb": 0.001, "roe": 12.0}, 1e12)
assert brk_f["pb"] == "N/A", f"Sub-0.05x distorted P/B (BRK.B Class A/B mismatch) must map to N/A: {brk_f}"

# Live-LTP directional sync (psarDir, stDir, dcLo/dcUp) and 20:1 intraday ex-split guard (BOSCHLTD scenario)
sync_dir = sync_tech_with_live_ltp({"superTrend": 100.0, "stDir": "Bullish", "psar": 102.0, "psarDir": "Bullish", "dcUp": 110.0, "dcLo": 98.0, "dcPos": 50.0, "ema9": 100.0, "ema21": 100.0, "emaBias": "Bullish"}, 95.0)
assert sync_dir["stDir"] == "Bearish" and sync_dir["psarDir"] == "Bearish" and sync_dir["dcLo"] == 95.0 and sync_dir["dcPos"] == 0.0 and sync_dir["emaBias"] == "Neutral", f"Live LTP directional sync failed: {sync_dir}"

sync_split = sync_tech_with_live_ltp({"s20": 55040.0, "s50": 50530.0, "s200": 42700.0, "hi52": 59350.0, "lo52": 40000.0, "superTrend": 54340.0, "stDir": "Bullish", "dcUp": 59350.0, "dcLo": 48440.0}, 2736.75, old_close=54735.0, new_prev_close=2830.0)
assert 2500.0 < sync_split["s50"] < 2750.0 and 2900.0 < sync_split["hi52"] < 3200.0 and sync_split["dcLo"] < 2600.0, f"Ex-split guard failed to scale technical levels: {sync_split}"

# Market-scoped refresh_portfolio_indicators.py (US-only skips IN holdings without touching network when no US holdings exist)
import refresh_portfolio_indicators as rpi
with tempfile.TemporaryDirectory() as td_rpi:
    rpi_db = os.path.join(td_rpi, "rpi.db")
    c_rpi = pydb.get_conn(rpi_db)
    try:
        pydb.ensure_user(c_rpi, "eval_rpi_u")
        pydb.save_portfolio(c_rpi, "eval_rpi_u", {
            "asOf": "2026-12-22", "cash": 0, "summary": {}, "sectors": [],
            "holdings": [{"sym": "TCS", "exch": "NSE", "market": "IN", "qty": 5, "avg": 3400, "ltp": 3500, "close": 3480, "inv": 17000, "cur": 17500, "pnl": 500, "score": 72, "signal": "Buy", "fundamentals": {"pe": "25.0x"}, "tech": {"rsi": 55}}],
        })
        res_us_only = rpi.refresh_user_holdings(c_rpi, "eval_rpi_u", market="US")
        assert res_us_only["ok"] is True and res_us_only["market"] == "US" and res_us_only["techUpdated"] == 0 and res_us_only["fundUpdated"] == 0
        p_after = pydb.load_portfolio(c_rpi, "eval_rpi_u")
        assert p_after["holdings"][0]["score"] == 72 and p_after["holdings"][0]["fundamentals"]["pe"] == "25.0x"
        # Non-admin --no-shared-cache & --max-symbols flags must leave enrichment_cache untouched
        res_nocache = rpi.refresh_user_holdings(c_rpi, "eval_rpi_u", market="US", write_shared_cache=False, max_symbols=1)
        assert res_nocache["ok"] is True
        assert c_rpi.execute("SELECT COUNT(*) FROM enrichment_cache").fetchone()[0] == 0
    finally:
        c_rpi.close()

# yahoo_market_data bounded session helper must reject non-allowlisted hosts, plain HTTP, non-443 ports & userinfo
import yahoo_market_data as ymd_chk
import requests as _req_chk
_s_chk = _req_chk.Session()
assert ymd_chk._session_get_bounded(_s_chk, "https://evil.example/v8/chart", 1024, timeout=3) == (0, b"")
assert ymd_chk._session_get_bounded(_s_chk, "http://query2.finance.yahoo.com/v1/test/getcrumb", 1024, timeout=3) == (0, b"")
assert ymd_chk._session_get_bounded(_s_chk, "https://127.0.0.1/admin", 1024, timeout=3) == (0, b"")
assert ymd_chk._session_get_bounded(_s_chk, "https://query2.finance.yahoo.com:8443/v1/test/getcrumb", 1024, timeout=3) == (0, b"")
assert ymd_chk._session_get_bounded(_s_chk, "https://user:pass@query2.finance.yahoo.com/v1/test/getcrumb", 1024, timeout=3) == (0, b"")
assert ymd_chk._session_get_bounded(_s_chk, "https://fc.yahoo.com:99999/badport", 1024, timeout=3) == (0, b"")
assert ymd_chk._session_get_bounded(_s_chk, "https://fc.yahoo.com:abc/badport", 1024, timeout=3) == (0, b"")
assert ymd_chk._session_get_bounded(_s_chk, "https://@fc.yahoo.com/emptyuser", 1024, timeout=3) == (0, b"")

# Full Screener.in TTM parser, freshness guard, bank Total-Income margin, live-LTP return/Ichimoku/WillR sync, and US bank/neg-equity fallbacks
import screener_fundamentals as scf_chk
stale_html = '''
  <span class="name">Stock P/E</span><span class="number">10.0</span>
  <section id="profit-loss"><table class="data-table"><thead><tr><th></th><th>Mar 2009</th><th>Mar 2010</th><th>Mar 2011</th></tr></thead>
  <tbody><tr><td>Sales +</td><td>100</td><td>120</td><td>130</td></tr></tbody></table></section>
'''
assert scf_chk._parse_screener_html(stale_html, sym="TTML", current_year=2026).get("_stale") is True

# Standalone-only /consolidated/ shell with blank top ratios & (S) columns (BAJAJHFL/IRFC/NETWEB scenario) must be rejected so standalone URL runs
cons_shell_html = '''
  <span class="name">Stock P/E</span><span class="number"></span>
  <span class="name">Book Value</span><span class="number"></span>
  <span class="name">ROE</span><span class="number"></span>
  <span class="name">ROCE</span><span class="number"></span>
  <section id="profit-loss"><table class="data-table"><thead><tr><th></th><th>Mar 2024 (S)</th><th>Mar 2025 (S)</th><th>Mar 2026 (S)</th></tr></thead>
  <tbody><tr><td>Sales +</td><td>1000</td><td>1200</td><td>1400</td></tr><tr><td>Net Profit +</td><td>200</td><td>250</td><td>300</td></tr></tbody></table></section>
'''
assert scf_chk._parse_screener_html(cons_shell_html, sym="BAJAJHFL", current_year=2026, is_consolidated=True).get("_stale") is True
assert scf_chk._parse_screener_html(cons_shell_html, sym="BAJAJHFL", current_year=2026, is_consolidated=False) == {}

bank_html = '''
  <span class="name">Market Cap</span><span class="number">13,00,000</span>
  <span class="name">Current Price</span><span class="number">860</span>
  <span class="name">Stock P/E</span><span class="number">16.6</span>
  <span class="name">Book Value</span><span class="number">390</span>
  <span class="name">Dividend Yield</span><span class="number">1.52</span>
  <span class="name">ROCE</span><span class="number">7.02</span>
  <span class="name">ROE</span><span class="number">13.6</span>
  <section id="profit-loss">
    <table class="data-table"><thead><tr><th></th><th>Mar 2025</th><th>Mar 2026</th><th>TTM</th></tr></thead>
    <tbody>
      <tr><td>Revenue +</td><td>340,000</td><td>350,000</td><td>360,000</td></tr>
      <tr><td>Financing Profit</td><td>-30,000</td><td>-35,000</td><td>-36,000</td></tr>
      <tr><td>Financing Margin %</td><td>-9%</td><td>-10%</td><td>-10%</td></tr>
      <tr><td>Other Income +</td><td>130,000</td><td>140,000</td><td>146,000</td></tr>
      <tr><td>Net Profit +</td><td>75,000</td><td>80,000</td><td>83,685</td></tr>
    </tbody></table>
    <table class="ranges-table"><tr><th>Compounded Sales Growth</th></tr><tr><td>TTM:</td><td>4%</td></tr></table>
    <table class="ranges-table"><tr><th>Compounded Profit Growth</th></tr><tr><td>TTM:</td><td>11%</td></tr></table>
  </section>
  <section id="shareholding"><table class="data-table"><thead><tr><th></th><th>Sep 2026</th></tr></thead>
    <tbody><tr><td>FIIs</td><td>45.0%</td></tr><tr><td>DIIs</td><td>35.0%</td></tr><tr><td>Public</td><td>20.0%</td></tr></tbody></table></section>
'''
b_parsed = scf_chk._parse_screener_html(bank_html, sym="HDFCBANK", name="HDFC Bank Ltd", current_year=2026)
assert b_parsed["pe"] == 16.6 and abs(b_parsed["pb"] - 2.21) < 0.02 and b_parsed["promoter"] == 0.0
assert abs(b_parsed["opm"] - 21.7) < 0.2 and abs(b_parsed["npm"] - 16.5) < 0.2, f"Bank Total Income margins failed: {b_parsed}"
assert b_parsed["revGrowth"] == 4.0 and b_parsed["patGrowth"] == 11.0

# Screener TTM must overwrite stale hardcoded integer patGrowth & default divYield to 0.00%
merged_in = rpi._merge_in_fundamentals(
    "GROWW", "Billionbrains Garage Ventures", "Financials", "B",
    {"pe": "70.2x", "opm": "17.1%", "patGrowth": "+65%", "revGrowth": "+18.6%"},
    {"pe": 70.2, "opm": 17.1, "divYield": None}, {},
    {"_hasScreener": True, "pe": 55.5, "pb": 12.99, "roe": 28.8, "roce": 37.3, "opm": 63.0, "npm": 47.0, "divYield": 0.0, "revGrowth": 55.0, "patGrowth": 41.0, "de": 0.01, "promoter": 27.1},
)
assert merged_in["pe"] == "55.5x" and merged_in["opm"] == "63.0%" and merged_in["npm"] == "47.0%" and merged_in["patGrowth"] == "+41.0%" and merged_in["divYield"] == "0.00%"

# Nifty 500 defaults missing divYield to 0.00% and accepts Screener override cleanly
nf_zero_dy = isp_chk.build_nifty_fund_dict({"sym": "ZOMATO", "name": "Eternal Ltd", "sector": "Consumer", "in_nifty50": 1}, {"pe": 80.0, "pb": 6.0, "roe": 8.0, "divYield": None}, "A")
assert nf_zero_dy["divYield"] == "0.00%", f"Nifty 500 non-dividend stock must default to 0.00%: {nf_zero_dy}"

# US bank & negative-equity & loss-maker formatting
us_bank = isp_chk.build_us_fund_dict({"name": "JPMorgan Chase & Co.", "sector": "Financials", "industry": "Diversified Banks", "in_sp500": 1}, {"pe": 12.8, "roe": 18.0, "roce": 6.2}, 6e11)
assert us_bank["de"] == "Bank" and us_bank["roce"] == "6.2%*" and us_bank["divYield"] == "0.00%"
us_negeq = isp_chk.build_us_fund_dict({"name": "AbbVie Inc.", "sector": "Health Care", "in_sp500": 1}, {"pe": 49.5, "pb": -1.0, "roeNegEq": True, "deNegEq": True}, 3e11)
assert us_negeq["pb"] == "Neg" and us_negeq["roe"] == "Neg. Eq." and us_negeq["de"] == "Neg. Eq."
us_loss = isp_chk.build_us_fund_dict({"name": "Loss Tech", "sector": "Tech", "in_nasdaq100": 1}, {"pe": -1.0, "roe": -9.6, "npm": -20.1, "patLoss": True}, 1e11)
assert us_loss["pe"] == "Neg (loss)" and us_loss["patGrowth"] == "Loss"

# Live-LTP resync must update roc14, ret1M/3M/6M/1Y, willR, and ichimokuBias from stored anchors and survive ex-split scaling
bars85 = [{"date": f"2026-{(i // 28) + 1:02d}-{(i % 28) + 1:02d}", "open": 100 + i * 0.5, "high": 102 + i * 0.5, "low": 99 + i * 0.5, "close": 100 + i * 0.5, "volume": 10000} for i in range(85)]
t_live, _ = pe.compute_tech_from_candles(bars85, 160.0, "A")
assert t_live["refC14"] == bars85[-15]["close"] and t_live["refC1M"] == bars85[-22]["close"] and t_live["refC3M"] == bars85[-64]["close"]
exp_r1m = round((160.0 - bars85[-22]["close"]) / bars85[-22]["close"] * 100.0, 1)
assert t_live["ret1M"] == exp_r1m, f"compute_tech_from_candles must sync ret1M to live LTP: {t_live['ret1M']} != {exp_r1m}"
t_moved = sync_tech_with_live_ltp(t_live, 80.0)
exp_r1m_moved = round((80.0 - bars85[-22]["close"]) / bars85[-22]["close"] * 100.0, 1)
assert t_moved["ret1M"] == exp_r1m_moved and t_moved["ichimokuBias"] == "Below Cloud" and t_moved["willR"] == -100.0, f"Live LTP return/ichimoku/willR sync failed: {t_moved}"
t_split2 = sync_tech_with_live_ltp(t_live, 71.0, old_close=142.0, new_prev_close=71.0)
assert abs(t_split2["refC1M"] - round(t_live["refC1M"] * 0.5, 2)) < 0.05, f"Split guard must rescale refC1M: {t_split2}"

# E2E Edge-Case Pass 1 Python regressions:
# 1. fmt_ratio normalizes -0.0 to 0.0 (fixes BAGMANE -0.0%)
assert isc.fmt_ratio(-0.001, "%") == "0.0%", f"fmt_ratio must not output -0.0%: {isc.fmt_ratio(-0.001, '%')}"
assert isc.fmt_ratio(-0.0, "%") == "0.0%"

# 2. screener_fundamentals: per-<li> #top-ratios isolation, (12.5)/en-dash, aligned P&L/BS columns, empty-P&L consolidated shell, search false-positive guard
li_blank_pe = '''
  <ul id="top-ratios">
    <li><span class="name">Market Cap</span><span class="value">₹ <span class="number">5,000</span> Cr.</span></li>
    <li><span class="name">Stock P/E</span><span class="value"><span class="number"></span></span></li>
    <li><span class="name">Book Value</span><span class="value">₹ <span class="number">42.5</span></span></li>
    <li><span class="name">Current Price</span><span class="value">₹ <span class="number">85.0</span></span></li>
    <li><span class="name">ROE</span><span class="value"><span class="number">(12.5)</span> %</span></li>
  </ul>
  <section id="profit-loss"><table class="data-table"><thead><tr><th></th><th>Mar 2025</th><th>Mar 2026</th><th>TTM</th></tr></thead>
    <tbody>
      <tr><td>Sales +</td><td>1,000</td><td>1,200</td><td>1,300</td></tr>
      <tr><td>Operating Profit</td><td>200</td><td>240</td><td>–</td></tr>
      <tr><td>Net Profit +</td><td>100</td><td>120</td><td>130</td></tr>
    </tbody></table></section>
'''
parsed_li = scf_chk._parse_screener_html(li_blank_pe, sym="BLANKPE", current_year=2026)
assert "pe" not in parsed_li, f"Blank Stock P/E <li> must NOT steal adjacent Book Value: {parsed_li}"
assert parsed_li["roe"] == -12.5 and parsed_li["pb"] == 2.0, f"Parenthesized ROE / PB parsing failed: {parsed_li}"
assert abs(parsed_li["opm"] - 20.0) < 0.1, f"Aligned P&L col must pair Mar 2026 OpProfit(240)/Sales(1200)=20%, not mix TTM Sales(1300): {parsed_li}"

empty_pl_cons = '''
  <ul id="top-ratios"><li><span class="name">Stock P/E</span><span class="number">20.0</span></li></ul>
  <section id="profit-loss"><table class="data-table"><thead><tr><th></th><th>Mar 2025</th><th>Mar 2026</th></tr></thead>
    <tbody><tr><td>Sales +</td><td></td><td></td></tr><tr><td>Net Profit +</td><td></td><td></td></tr></tbody></table></section>
'''
assert scf_chk._parse_screener_html(empty_pl_cons, sym="EMPTYCONS", current_year=2026, is_consolidated=True).get("_stale") is True

# 3. sync_tech_with_live_ltp keeps s1 < px < r1 on intraday breakdown (IREDA scenario) and recomputes t_score/techSub
ireda_tech = {
    "s1": 117.42, "s2": 110.0, "r1": 135.0, "r2": 145.0, "sl": 114.0, "atr": 4.2,
    "hi52": 215.0, "lo52": 115.0, "s20": 122.0, "s50": 128.0, "s200": 150.0,
    "rsi": 34.0, "macdHist": -1.5, "stDir": "Bearish", "ret1M": -8.0, "ret3M": -15.0, "ret6M": -25.0, "ret1Y": -40.0,
    "refC1M": 130.0, "refC3M": 140.0, "refC6M": 160.0, "refC1Y": 200.0,
    "t_score": 25, "techSub": {"trend": 14, "rsi": 3, "macd": 0, "returns": 4, "supertrend": 0},
}
ireda_sync = sync_tech_with_live_ltp(ireda_tech, 116.83)
assert ireda_sync["s1"] < 116.83 < ireda_sync["r1"], f"Intraday breakdown must preserve s1 < ltp < r1: {ireda_sync}"
assert ireda_sync["sl"] < ireda_sync["s1"], f"Stop-loss must stay strictly below s1: {ireda_sync}"
assert ireda_sync["t_score"] < 25 and ireda_sync["techSub"]["trend"] == 0, f"t_score/techSub must recompute on live LTP: {ireda_sync}"

# Penny stock support floor must never invert s1 >= ltp
penny_t, _ = pe.compute_tech_from_candles([{"date": "2026-12-22", "open": 0.04, "high": 0.045, "low": 0.035, "close": 0.04, "volume": 10000}], 0.04, "C")
assert 0 < penny_t["sl"] < penny_t["s1"] < 0.04 < penny_t["r1"], f"Penny stock levels inverted: {penny_t}"

# 4. portfolio_rebuild cross-market isolation (IN:HAL vs US:HAL must not contaminate each other)
with tempfile.TemporaryDirectory() as td_p1:
    p1_db = os.path.join(td_p1, "p1.db")
    c_p1 = pydb.get_conn(p1_db)
    try:
        pydb.ensure_user(c_p1, "eval_hal_u")
        c_p1.execute("INSERT INTO enrichment_cache (cache_key, data_json) VALUES (?, ?)", ("IN:HAL", json.dumps({"tier": "A", "sector": "Defence & Aerospace", "fundamentals": {"pe": "30.0x", "summary": "Hindustan Aeronautics defence", "bull": "Strong order book"}})))
        c_p1.execute("INSERT INTO enrichment_cache (cache_key, data_json) VALUES (?, ?)", ("US:HAL", json.dumps({"tier": "B", "sector": "US Energy", "fundamentals": {"pe": "12.0x", "summary": "Halliburton oilfield services", "bull": "Strong FCF"}})))
        c_p1.execute(
            """INSERT INTO broker_holdings (sub, broker_id, market, sym, name, exch, token, isin, currency, qty, avg, ltp, close, pnl)
               VALUES ('eval_hal_u', 'zerodha', 'IN', 'HAL', 'Hindustan Aeronautics', 'NSE', 0, '', 'INR', 5, 4000, 4200, 4150, 1000),
                      ('eval_hal_u', 'indmoney', 'US', 'HAL', 'Halliburton Co', 'NYSE', 0, '', 'USD', 10, 2500, 2600, 2550, 1000)"""
        )
        c_p1.commit()
        port_hal = sync_user_portfolio.rebuild_user_portfolio(c_p1, "eval_hal_u", {})
        by_mkt = {h["market"]: h for h in port_hal["holdings"]}
        assert by_mkt["IN"]["fundamentals"]["pe"] == "30.0x" and by_mkt["US"]["fundamentals"]["pe"] == "12.0x", f"Cross-market HAL contamination: {by_mkt}"

        # 5. update_live_prices rescales US INR tech & charts on FX change and recomputes signalCounts
        pydb.save_portfolio(c_p1, "eval_hal_u", {
            "asOf": "2026-12-22", "cash": 0, "summary": {"usdInr": 80.0}, "sectors": [],
            "holdings": [{
                "sym": "NVDA", "exch": "NASDAQ", "market": "US", "currency": "USD", "tier": "A",
                "qty": 2, "avg": 8000.0, "avgUsd": 100.0, "ltp": 8000.0, "ltpUsd": 100.0, "close": 8000.0,
                "inv": 16000.0, "cur": 16000.0, "pnl": 0.0, "dayChg": 0.0, "score": 60, "signal": "Buy",
                "fundamentals": {"pe": "30.0x", "roe": "40.0%"},
                "tech": {"s1": 7200.0, "r1": 8800.0, "sl": 6800.0, "s20": 7800.0, "s50": 7500.0, "s200": 7000.0, "hi52": 9000.0, "lo52": 6000.0, "t_score": 25},
            }],
        })
        c_p1.execute("INSERT OR REPLACE INTO user_charts (sub, sym, series_json) VALUES (?, ?, ?)", ("eval_hal_u", "NVDA", json.dumps([["2026-12-20", 8000.0]])))
        c_p1.commit()
    finally:
        c_p1.close()

    q_fx = os.path.join(td_p1, "q_fx.json")
    with open(q_fx, "w", encoding="utf-8") as fq:
        json.dump({"NVDA": {"ltp_usd": 100.0, "close_usd": 100.0}}, fq)
    subprocess.run(
        [sys.executable, "update_live_prices.py", "--user-sub", "eval_hal_u", "--db", p1_db, "--quotes-file", q_fx, "--usd-inr", "100"],
        capture_output=True, text=True, check=True,
    )
    c_p1 = pydb.get_conn(p1_db)
    try:
        p_fx = pydb.load_portfolio(c_p1, "eval_hal_u")
        nv = p_fx["holdings"][0]
        assert abs(nv["tech"]["s50"] - 9375.0) < 1.0, f"US INR tech s50 must rescale with FX (80->100): {nv['tech']}"
        ch_nv = json.loads(c_p1.execute("SELECT series_json FROM user_charts WHERE sub = 'eval_hal_u' AND sym = 'NVDA'").fetchone()["series_json"])
        assert abs(ch_nv[0][1] - 10000.0) < 1.0, f"US user_charts must rescale with FX (80->100): {ch_nv}"
        assert sum(p_fx["summary"]["signalCounts"].values()) == 1
    finally:
        c_p1.close()

    # Pass 2 regression: unquoted US holding revalues cleanly when update_live_prices runs with a newer FX rate
    q_empty = os.path.join(td_p1, "q_empty.json")
    with open(q_empty, "w", encoding="utf-8") as fq:
        json.dump({}, fq)
    subprocess.run(
        [sys.executable, "update_live_prices.py", "--user-sub", "eval_hal_u", "--db", p1_db, "--quotes-file", q_empty, "--usd-inr", "110"],
        capture_output=True, text=True, check=True,
    )
    c_p1 = pydb.get_conn(p1_db)
    try:
        p_fx2 = pydb.load_portfolio(c_p1, "eval_hal_u")
        nv2 = p_fx2["holdings"][0]
        assert abs(nv2["ltp"] - 11000.0) < 1.0 and p_fx2["summary"]["usdInr"] == 110.0, f"Unquoted US holding must stay aligned with summary.usdInr: {nv2}"
    finally:
        c_p1.close()

    # Pass 3 regression A: duplicate stale US watchlist item must NOT double-scale held US user_charts['NVDA']
    c_p1 = pydb.get_conn(p1_db)
    try:
        c_p1.execute("INSERT OR REPLACE INTO user_charts (sub, sym, series_json) VALUES (?, ?, ?)", ("eval_hal_u", "NVDA", json.dumps([["2026-12-20", 11000.0]])))
        c_p1.execute(
            """INSERT OR REPLACE INTO watchlist_items (sub, sym, market, exch, position, status, added_at, updated_at, data_json)
               VALUES ('eval_hal_u', 'NVDA', 'US', 'NASDAQ', 0, 'ready', '2026-12-23T00:00:00Z', '2026-12-23T00:00:00Z', ?)""",
            (json.dumps({"sym": "NVDA", "market": "US", "exch": "NASDAQ", "ltp": 8000.0, "ltpUsd": 100.0, "close": 8000.0, "status": "ready"}),),
        )
        c_p1.commit()
    finally:
        c_p1.close()
    subprocess.run(
        [sys.executable, "update_live_prices.py", "--user-sub", "eval_hal_u", "--db", p1_db, "--quotes-file", q_empty, "--usd-inr", "110"],
        capture_output=True, text=True, check=True,
    )
    c_p1 = pydb.get_conn(p1_db)
    try:
        ch_nv_nodbl = json.loads(c_p1.execute("SELECT series_json FROM user_charts WHERE sub = 'eval_hal_u' AND sym = 'NVDA'").fetchone()["series_json"])
        assert abs(ch_nv_nodbl[0][1] - 11000.0) < 1.0, f"Stale duplicate US watchlist item double-scaled held NVDA chart: {ch_nv_nodbl}"
    finally:
        c_p1.close()

    # Pass 3 regression B: watchlist-only dual-market save_watchlist_item.py (IN:HAL then US:HAL, 0 holdings) + FX protection
    wl_p3_db = os.path.join(td_p1, "wl_p3.db")
    c_in_file = os.path.join(td_p1, "hal_in_c.json")
    c_us_file = os.path.join(td_p1, "hal_us_c.json")
    with open(c_in_file, "w", encoding="utf-8") as f:
        json.dump([{"date": "2026-12-20", "open": 4100, "high": 4150, "low": 4050, "close": 4100, "volume": 1000}], f)
    with open(c_us_file, "w", encoding="utf-8") as f:
        json.dump([{"date": "2026-12-20", "open": 30, "high": 31, "low": 29, "close": 30, "volume": 1000}], f)
    subprocess.run([
        sys.executable, "save_watchlist_item.py",
        "--sym", "HAL", "--exch", "NSE", "--token", "0", "--name", "Hindustan Aeronautics",
        "--ltp", "4100", "--prev-close", "4080", "--candles-file", c_in_file,
        "--fund-json", "{}", "--user-sub", "eval_wl_dual", "--db", wl_p3_db,
    ], capture_output=True, text=True, check=True)
    subprocess.run([
        sys.executable, "save_watchlist_item.py",
        "--sym", "HAL", "--exch", "NYSE", "--token", "0", "--name", "Halliburton Co",
        "--ltp", "30", "--prev-close", "29.5", "--candles-file", c_us_file,
        "--fund-json", "{}", "--user-sub", "eval_wl_dual", "--db", wl_p3_db,
    ], capture_output=True, text=True, check=True)
    c_w3 = pydb.get_conn(wl_p3_db)
    try:
        ch_in_w3 = json.loads(c_w3.execute("SELECT series_json FROM user_charts WHERE sub = 'eval_wl_dual' AND sym = 'HAL'").fetchone()["series_json"])
        ch_us_w3 = json.loads(c_w3.execute("SELECT series_json FROM user_charts WHERE sub = 'eval_wl_dual' AND sym = 'HAL.US'").fetchone()["series_json"])
        assert ch_in_w3[0][1] == 4100.0, f"US:HAL watchlist save clobbered bare IN:HAL chart: {ch_in_w3}"
        assert ch_us_w3[0][1] > 1000.0 and ch_us_w3[0][1] != 4100.0, f"US:HAL watchlist save must write HAL.US chart: {ch_us_w3}"
        # Seed US:HAL at FX 80 (ltp=2400, chart=2400) and run update_live_prices at FX 100 -> HAL stays 4100, HAL.US scales to 3000
        c_w3.execute("UPDATE user_charts SET series_json = ? WHERE sub = 'eval_wl_dual' AND sym = 'HAL.US'", (json.dumps([["2026-12-20", 2400.0]]),))
        c_w3.execute(
            "UPDATE watchlist_items SET data_json = ? WHERE sub = 'eval_wl_dual' AND sym = 'HAL' AND market = 'US'",
            (json.dumps({"sym": "HAL", "market": "US", "exch": "NYSE", "ltp": 2400.0, "ltpUsd": 30.0, "close": 2400.0, "status": "ready"}),),
        )
        c_w3.commit()
    finally:
        c_w3.close()
    subprocess.run(
        [sys.executable, "update_live_prices.py", "--user-sub", "eval_wl_dual", "--db", wl_p3_db, "--quotes-file", q_empty, "--usd-inr", "100"],
        capture_output=True, text=True, check=True,
    )
    c_w3 = pydb.get_conn(wl_p3_db)
    try:
        ch_in_after = json.loads(c_w3.execute("SELECT series_json FROM user_charts WHERE sub = 'eval_wl_dual' AND sym = 'HAL'").fetchone()["series_json"])
        ch_us_after = json.loads(c_w3.execute("SELECT series_json FROM user_charts WHERE sub = 'eval_wl_dual' AND sym = 'HAL.US'").fetchone()["series_json"])
        assert ch_in_after[0][1] == 4100.0, f"Watchlist-only IN:HAL bare chart must NOT be FX-scaled: {ch_in_after}"
        assert abs(ch_us_after[0][1] - 3000.0) < 1.0, f"Watchlist-only US:HAL.US chart must FX-scale 2400->3000: {ch_us_after}"
    finally:
        c_w3.close()
    # Also test live US quote branch + FX change (100->110) on watchlist-only dual-market user
    q_hal_us = os.path.join(td_p1, "q_hal_us.json")
    with open(q_hal_us, "w", encoding="utf-8") as fq:
        json.dump({"HAL": {"ltp_usd": 31.0, "close_usd": 30.0}}, fq)
    subprocess.run(
        [sys.executable, "update_live_prices.py", "--user-sub", "eval_wl_dual", "--db", wl_p3_db, "--quotes-file", q_hal_us, "--usd-inr", "110"],
        capture_output=True, text=True, check=True,
    )
    c_w3 = pydb.get_conn(wl_p3_db)
    try:
        ch_in_after2 = json.loads(c_w3.execute("SELECT series_json FROM user_charts WHERE sub = 'eval_wl_dual' AND sym = 'HAL'").fetchone()["series_json"])
        ch_us_after2 = json.loads(c_w3.execute("SELECT series_json FROM user_charts WHERE sub = 'eval_wl_dual' AND sym = 'HAL.US'").fetchone()["series_json"])
        assert ch_in_after2[0][1] == 4100.0, f"Live US quote + FX change must NOT rescale bare IN:HAL watchlist chart: {ch_in_after2}"
        assert abs(ch_us_after2[0][1] - 3300.0) < 1.0, f"Live US quote + FX change must rescale US:HAL.US 3000->3300: {ch_us_after2}"
    finally:
        c_w3.close()

    # Pass 4 regression A: IN:HAL refreshing (status='pending_fetch') STILL protects bare IN chart during update_live_prices
    c_w3 = pydb.get_conn(wl_p3_db)
    try:
        c_w3.execute("UPDATE watchlist_items SET status = 'pending_fetch' WHERE sub = 'eval_wl_dual' AND sym = 'HAL' AND market = 'IN'")
        c_w3.commit()
    finally:
        c_w3.close()
    subprocess.run(
        [sys.executable, "update_live_prices.py", "--user-sub", "eval_wl_dual", "--db", wl_p3_db, "--quotes-file", q_empty, "--usd-inr", "121"],
        capture_output=True, text=True, check=True,
    )
    c_w3 = pydb.get_conn(wl_p3_db)
    try:
        ch_in_pend = json.loads(c_w3.execute("SELECT series_json FROM user_charts WHERE sub = 'eval_wl_dual' AND sym = 'HAL'").fetchone()["series_json"])
        ch_us_pend = json.loads(c_w3.execute("SELECT series_json FROM user_charts WHERE sub = 'eval_wl_dual' AND sym = 'HAL.US'").fetchone()["series_json"])
        assert ch_in_pend[0][1] == 4100.0, f"pending_fetch IN:HAL bare chart must NOT be rescaled by FX: {ch_in_pend}"
        assert abs(ch_us_pend[0][1] - 3630.0) < 1.0, f"US:HAL.US must rescale 3300->3630 while IN:HAL is pending_fetch: {ch_us_pend}"

        # Pass 4 regression B: migrating IN:HAL to HAL.IN deletes orphaned bare HAL (market='IN') so US never hijacks it
        c_w3.execute("DELETE FROM user_charts WHERE sub = 'eval_wl_dual' AND sym = 'HAL.US'")
        c_w3.commit()
    finally:
        c_w3.close()
    subprocess.run([
        sys.executable, "save_watchlist_item.py",
        "--sym", "HAL", "--exch", "NSE", "--token", "0", "--name", "Hindustan Aeronautics",
        "--ltp", "4150", "--prev-close", "4100", "--candles-file", c_in_file,
        "--fund-json", "{}", "--user-sub", "eval_wl_dual", "--db", wl_p3_db,
    ], capture_output=True, text=True, check=True)
    c_w3 = pydb.get_conn(wl_p3_db)
    try:
        assert c_w3.execute("SELECT 1 FROM user_charts WHERE sub = 'eval_wl_dual' AND sym = 'HAL'").fetchone() is None, "Writing HAL.IN must delete orphaned bare IN HAL chart"
        assert c_w3.execute("SELECT market FROM user_charts WHERE sub = 'eval_wl_dual' AND sym = 'HAL.IN'").fetchone()["market"] == "IN"
    finally:
        c_w3.close()

    # Pass 4 regression C: disconnecting Indian broker promotes HAL.US -> HAL (market='US') and eliminates zombie HAL.US
    c_p1 = pydb.get_conn(p1_db)
    try:
        c_p1.execute("DELETE FROM watchlist_items WHERE sub = 'eval_hal_u'")
        c_p1.execute("DELETE FROM user_charts WHERE sub = 'eval_hal_u'")
        c_p1.execute("INSERT INTO user_charts (sub, sym, market, series_json) VALUES ('eval_hal_u', 'HAL', 'IN', ?)", (json.dumps([["2026-12-20", 4100.0]]),))
        c_p1.execute("INSERT INTO user_charts (sub, sym, market, series_json) VALUES ('eval_hal_u', 'HAL.US', 'US', ?)", (json.dumps([["2026-12-20", 2600.0]]),))
        # Simulate Zerodha disconnect: only INDmoney US:HAL remains in broker_holdings
        c_p1.execute("DELETE FROM broker_holdings WHERE sub = 'eval_hal_u' AND market = 'IN'")
        c_p1.commit()
        port_after_disc = sync_user_portfolio.rebuild_user_portfolio(c_p1, "eval_hal_u", {})
        assert len(port_after_disc["holdings"]) == 1 and port_after_disc["holdings"][0]["sym"] == "HAL" and port_after_disc["holdings"][0]["market"] == "US"
        assert c_p1.execute("SELECT 1 FROM user_charts WHERE sub = 'eval_hal_u' AND sym = 'HAL.US'").fetchone() is None, "Broker disconnect must delete zombie HAL.US"
        prom_row = c_p1.execute("SELECT market, series_json FROM user_charts WHERE sub = 'eval_hal_u' AND sym = 'HAL'").fetchone()
        assert prom_row is not None and prom_row["market"] == "US" and json.loads(prom_row["series_json"])[0][1] == 2600.0, f"Broker disconnect must promote US HAL.US -> HAL: {dict(prom_row or {})}"

        # Pass 5 regression A: syncing IN:HAL while holding bare US:HAL relocates US chart to HAL.US instead of destroying it
        c_p1.execute(
            "INSERT OR REPLACE INTO enrichment_cache (cache_key, data_json) VALUES ('IN:HAL', ?)",
            (json.dumps({"tier": "A", "sector": "Defence", "fundamentals": {"pe": "30.0x", "summary": "HAL IN", "bull": "Orders"}, "series": [["2026-12-20", 4100.0]]}),),
        )
        c_p1.execute(
            """INSERT INTO broker_holdings (sub, broker_id, market, sym, name, exch, token, isin, currency, qty, avg, ltp, close, pnl)
               VALUES ('eval_hal_u', 'zerodha', 'IN', 'HAL', 'Hindustan Aeronautics', 'NSE', 0, '', 'INR', 5, 4000, 4100, 4050, 500)"""
        )
        c_p1.commit()
        port_sync_in = sync_user_portfolio.rebuild_user_portfolio(c_p1, "eval_hal_u", {})
        assert len(port_sync_in["holdings"]) == 2
        in_row_5a = c_p1.execute("SELECT market, series_json FROM user_charts WHERE sub = 'eval_hal_u' AND sym = 'HAL'").fetchone()
        us_row_5a = c_p1.execute("SELECT market, series_json FROM user_charts WHERE sub = 'eval_hal_u' AND sym = 'HAL.US'").fetchone()
        assert in_row_5a["market"] == "IN" and json.loads(in_row_5a["series_json"])[0][1] == 4100.0
        assert us_row_5a is not None and us_row_5a["market"] == "US" and json.loads(us_row_5a["series_json"])[0][1] == 2600.0, f"Syncing IN:HAL destroyed US:HAL chart: {us_row_5a}"

        # Pass 5 regression B: disconnecting Zerodha while ALSO watching IN:HAL relocates IN->HAL.IN and promotes HAL.US->HAL
        c_p1.execute(
            """INSERT OR REPLACE INTO watchlist_items (sub, sym, market, exch, position, status, added_at, updated_at, data_json)
               VALUES ('eval_hal_u', 'HAL', 'IN', 'NSE', 0, 'ready', '2026-12-23T00:00:00Z', '2026-12-23T00:00:00Z', ?)""",
            (json.dumps({"sym": "HAL", "market": "IN", "exch": "NSE", "ltp": 4100.0, "status": "ready"}),),
        )
        c_p1.execute("DELETE FROM broker_holdings WHERE sub = 'eval_hal_u' AND market = 'IN'")
        c_p1.commit()
        sync_user_portfolio.rebuild_user_portfolio(c_p1, "eval_hal_u", {})
        bare_5b = c_p1.execute("SELECT market, series_json FROM user_charts WHERE sub = 'eval_hal_u' AND sym = 'HAL'").fetchone()
        in_tag_5b = c_p1.execute("SELECT market, series_json FROM user_charts WHERE sub = 'eval_hal_u' AND sym = 'HAL.IN'").fetchone()
        assert bare_5b["market"] == "US" and json.loads(bare_5b["series_json"])[0][1] == 2600.0
        assert in_tag_5b is not None and in_tag_5b["market"] == "IN" and json.loads(in_tag_5b["series_json"])[0][1] == 4100.0
        assert c_p1.execute("SELECT 1 FROM user_charts WHERE sub = 'eval_hal_u' AND sym = 'HAL.US'").fetchone() is None

        # Pass 5 regression C: save_watchlist_item.py for held IN:HAL while watching US:HAL writes bare HAL (no HAL.IN shadow)
        c_p1.execute("DELETE FROM broker_holdings WHERE sub = 'eval_hal_u'")
        c_p1.execute(
            """INSERT INTO broker_holdings (sub, broker_id, market, sym, name, exch, token, isin, currency, qty, avg, ltp, close, pnl)
               VALUES ('eval_hal_u', 'zerodha', 'IN', 'HAL', 'Hindustan Aeronautics', 'NSE', 0, '', 'INR', 5, 4000, 4100, 4050, 500)"""
        )
        c_p1.execute(
            """INSERT OR REPLACE INTO watchlist_items (sub, sym, market, exch, position, status, added_at, updated_at, data_json)
               VALUES ('eval_hal_u', 'HAL', 'US', 'NYSE', 1, 'ready', '2026-12-23T00:00:00Z', '2026-12-23T00:00:00Z', ?)""",
            (json.dumps({"sym": "HAL", "market": "US", "exch": "NYSE", "ltp": 2600.0, "ltpUsd": 30.0, "status": "ready"}),),
        )
        c_p1.commit()
        sync_user_portfolio.rebuild_user_portfolio(c_p1, "eval_hal_u", {})
        c_p1.commit()
    finally:
        c_p1.close()
    subprocess.run([
        sys.executable, "save_watchlist_item.py",
        "--sym", "HAL", "--exch", "NSE", "--token", "0", "--name", "Hindustan Aeronautics",
        "--ltp", "4200", "--prev-close", "4100", "--candles-file", c_in_file,
        "--fund-json", "{}", "--user-sub", "eval_hal_u", "--db", p1_db,
    ], capture_output=True, text=True, check=True)
    c_p1 = pydb.get_conn(p1_db)
    try:
        assert c_p1.execute("SELECT 1 FROM user_charts WHERE sub = 'eval_hal_u' AND sym = 'HAL.IN'").fetchone() is None, "Held IN:HAL must not create shadowing HAL.IN row"
        assert c_p1.execute("SELECT market FROM user_charts WHERE sub = 'eval_hal_u' AND sym = 'HAL'").fetchone()["market"] == "IN"

        # Pass 5 regression D: update_live_prices.py scales market='US' bare chart even when un-charted IN:HAL watchlist item exists
        c_p1.execute("DELETE FROM holdings WHERE sub = 'eval_hal_u'")
        c_p1.execute("DELETE FROM user_portfolios WHERE sub = 'eval_hal_u'")
        c_p1.execute("DELETE FROM user_charts WHERE sub = 'eval_hal_u'")
        c_p1.execute("DELETE FROM watchlist_items WHERE sub = 'eval_hal_u'")
        c_p1.execute(
            """INSERT INTO watchlist_items (sub, sym, market, exch, position, status, added_at, updated_at, data_json) VALUES
               ('eval_hal_u', 'HAL', 'US', 'NYSE', 0, 'ready', '2026-12-23T00:00:00Z', '2026-12-23T00:00:00Z', ?),
               ('eval_hal_u', 'HAL', 'IN', 'NSE', 1, 'ready', '2026-12-23T00:00:00Z', '2026-12-23T00:00:00Z', ?)""",
            (
                json.dumps({"sym": "HAL", "market": "US", "exch": "NYSE", "ltp": 2580.0, "ltpUsd": 30.0, "close": 2580.0, "status": "ready"}),
                json.dumps({"sym": "HAL", "market": "IN", "exch": "NSE", "ltp": 4100.0, "close": 4050.0, "status": "ready"}),
            ),
        )
        c_p1.execute("INSERT INTO user_charts (sub, sym, market, series_json) VALUES ('eval_hal_u', 'HAL', 'US', ?)", (json.dumps([["2026-12-20", 2580.0]]),))
        c_p1.commit()
    finally:
        c_p1.close()
    subprocess.run(
        [sys.executable, "update_live_prices.py", "--user-sub", "eval_hal_u", "--db", p1_db, "--quotes-file", q_empty, "--usd-inr", "90"],
        capture_output=True, text=True, check=True,
    )
    c_p1 = pydb.get_conn(p1_db)
    try:
        ch_5d = json.loads(c_p1.execute("SELECT series_json FROM user_charts WHERE sub = 'eval_hal_u' AND sym = 'HAL'").fetchone()["series_json"])
        assert abs(ch_5d[0][1] - 2700.0) < 1.0, f"market='US' bare chart must FX-rescale 2580->2700 with un-charted IN peer: {ch_5d}"

        # Pass 6 regression: watchlist-only untagged bare HAL deleted once both HAL.IN and HAL.US exist; verified HAL.IN promotes over untagged bare HAL when IN holding syncs
        c_p1.execute("DELETE FROM user_charts WHERE sub = 'eval_hal_u'")
        c_p1.execute("INSERT INTO user_charts (sub, sym, market, series_json) VALUES ('eval_hal_u', 'HAL', '', ?)", (json.dumps([["2025-01-01", 2500.0]]),))
        c_p1.execute("INSERT INTO user_charts (sub, sym, market, series_json) VALUES ('eval_hal_u', 'HAL.IN', 'IN', ?)", (json.dumps([["2026-12-20", 4500.0]]),))
        c_p1.execute("INSERT INTO user_charts (sub, sym, market, series_json) VALUES ('eval_hal_u', 'HAL.US', 'US', ?)", (json.dumps([["2026-12-20", 2600.0]]),))
        pydb.reconcile_user_charts(c_p1, "eval_hal_u")
        assert c_p1.execute("SELECT 1 FROM user_charts WHERE sub = 'eval_hal_u' AND sym = 'HAL'").fetchone() is None, "Untagged bare HAL must be deleted once both HAL.IN and HAL.US exist"
        # Now re-insert untagged bare HAL + hold IN:HAL -> verified HAL.IN (4500) must promote over untagged HAL (2500)
        c_p1.execute("INSERT INTO user_charts (sub, sym, market, series_json) VALUES ('eval_hal_u', 'HAL', '', ?)", (json.dumps([["2025-01-01", 2500.0]]),))
        c_p1.execute("DELETE FROM broker_holdings WHERE sub = 'eval_hal_u'")
        c_p1.execute(
            """INSERT INTO broker_holdings (sub, broker_id, market, sym, name, exch, token, isin, currency, qty, avg, ltp, close, pnl)
               VALUES ('eval_hal_u', 'zerodha', 'IN', 'HAL', 'Hindustan Aeronautics', 'NSE', 0, '', 'INR', 5, 4000, 4500, 4450, 2500)"""
        )
        c_p1.commit()
        sync_user_portfolio.rebuild_user_portfolio(c_p1, "eval_hal_u", {})
        c_p1.commit()
        p6_row = c_p1.execute("SELECT market, series_json FROM user_charts WHERE sub = 'eval_hal_u' AND sym = 'HAL'").fetchone()
        assert p6_row["market"] == "IN" and json.loads(p6_row["series_json"])[0][1] == 4500.0, f"Verified HAL.IN must promote over untagged bare HAL: {dict(p6_row)}"

        # Pass 7 regression: untagged dual-watchlist bare HAL (US) + verified HAL.IN -> buying IN:HAL relocates bare HAL -> HAL.US before promoting HAL.IN -> HAL
        c_p1.execute("DELETE FROM user_charts WHERE sub = 'eval_hal_u'")
        c_p1.execute("INSERT INTO user_charts (sub, sym, market, series_json) VALUES ('eval_hal_u', 'HAL', '', ?)", (json.dumps([["2026-12-20", 2600.0]]),))
        c_p1.execute("INSERT INTO user_charts (sub, sym, market, series_json) VALUES ('eval_hal_u', 'HAL.IN', 'IN', ?)", (json.dumps([["2026-12-20", 4500.0]]),))
        pydb.reconcile_user_charts(c_p1, "eval_hal_u")
        p7_in = c_p1.execute("SELECT market, series_json FROM user_charts WHERE sub = 'eval_hal_u' AND sym = 'HAL'").fetchone()
        p7_us = c_p1.execute("SELECT market, series_json FROM user_charts WHERE sub = 'eval_hal_u' AND sym = 'HAL.US'").fetchone()
        assert p7_in is not None and p7_in["market"] == "IN" and json.loads(p7_in["series_json"])[0][1] == 4500.0, f"Verified HAL.IN must promote to bare HAL: {dict(p7_in or {})}"
        assert p7_us is not None and p7_us["market"] == "US" and json.loads(p7_us["series_json"])[0][1] == 2600.0, f"Untagged bare HAL must relocate to HAL.US instead of being discarded: {dict(p7_us or {})}"
    finally:
        c_p1.close()

# 7. Indicator & Signal Validation regressions:
# 7a. Negative P/E ('Negative' vs 'Neg (loss)') scores identically (0 valuation pts on P/E)
f_neg1, _, _, _, sb_neg1, _ = metrics.score_stock({"sym": "LOSS1", "tier": "B"}, {"t_score": 20}, {"pe": "Negative", "pb": "2.0x"})
f_neg2, _, _, _, sb_neg2, _ = metrics.score_stock({"sym": "LOSS2", "tier": "B"}, {"t_score": 20}, {"pe": "Neg (loss)", "pb": "2.0x"})
assert sb_neg1["valuation"] == sb_neg2["valuation"] == 5, f"Negative and Neg (loss) must both score 0 on P/E (+5 from P/B<=2): {sb_neg1} vs {sb_neg2}"

# 7b. Insolvent negative net worth never gets promoter governance bonus; US widely-held/insider parity; US banks vs pure Asset Managers/payment networks
_, _, _, _, sb_nw, _ = metrics.score_stock({"sym": "INSOLV2", "tier": "C"}, {"t_score": 10}, {"pe": "Negative", "pb": "Negative", "de": "High (neg. NW)", "promoter": "75.0%"})
assert sb_nw["balanceSheet"] == 0, f"Negative net worth must score 0 on balanceSheet even with 75% promoter: {sb_nw}"
_, _, _, _, sb_nvda, _ = metrics.score_stock({"sym": "NVDA", "name": "NVIDIA Corp", "sector": "Technology", "tier": "A"}, {"t_score": 20}, {"pe": "35x", "pb": "25x", "roe": "80%", "roce": "70%", "opm": "60%", "de": "0.15", "promoter": "Insider ~4%"})
assert sb_nvda["balanceSheet"] == 10, f"Low-debt US blue-chip with SEC institutional governance must earn 10/10 balanceSheet: {sb_nvda}"
_, _, _, _, sb_pnc, _ = metrics.score_stock({"sym": "PNC", "name": "PNC Financial Services", "sector": "Financials", "tier": "A"}, {"t_score": 20}, {"pe": "11x", "pb": "1.4x", "roe": "13.1%", "roce": "7.0%*", "opm": "39%", "de": "1.45", "promoter": "Insider ~0%"})
assert sb_pnc["balanceSheet"] == 8 and sb_pnc["profitability"] == 11, f"US bank PNC must be scored as financial: {sb_pnc}"
f_blk = isp.build_us_fund_dict({"sym": "BLK", "name": "BlackRock", "sector": "Financials", "industry": "Asset Management & Custody Banks", "in_sp500": 1, "in_nasdaq100": 0}, {"pe": 22.0, "pb": 3.5, "roe": 11.6, "roce": 14.3, "opm": 38.0, "de": 0.22}, 150e9, tier="A")
assert f_blk["roce"] == "14.3%", f"Pure Asset Manager BlackRock must NOT have starred bank ROCE: {f_blk}"

# 7c. Short-history IPO (<200 bars) must NOT emit a fake ret1Y; rounded RSI boundary matches techSub.momentum; live sl >= px guard
short_bars = [{"date": f"2026-11-{i+1:02d}", "open": 100+i, "high": 102+i, "low": 99+i, "close": 101+i, "volume": 1000} for i in range(25)]
t_short, _ = pe.compute_tech_from_candles(short_bars, 125.0, "B")
assert t_short["ret1Y"] is None and t_short["refC1Y"] is None, f"25-bar IPO must not report ret1Y: {t_short['ret1Y']}"
t_sl_guard = pe.sync_tech_with_live_ltp({"s1": 80.0, "s2": 70.0, "sl": 88.0, "atr": 2.0, "hi52": 100.0, "lo52": 75.0}, 85.0)
assert t_sl_guard["sl"] < 85.0 and t_sl_guard["slPct"] < 0, f"sync_tech_with_live_ltp must keep sl < px when s1 < px <= sl: {t_sl_guard}"

# 8. E2E Pass 8 regressions: startup backfill NOT EXISTS guard, portfolio_rebuild orig_existing_charts & user_state migration on SYM <-> SYM.US flip
with tempfile.TemporaryDirectory() as td8:
    db8 = os.path.join(td8, "p8.db")
    c8 = pydb.get_conn(db8)
    try:
        pydb.ensure_user(c8, "u8")
        # 8a. Startup backfill must NOT stamp untagged bare HAL as IN when HAL.IN exists
        c8.execute("INSERT INTO user_portfolios (sub, as_of, cash, summary_json, sectors_json) VALUES ('u8','2026-12-23',0,'{}','[]')")
        c8.execute("INSERT INTO holdings (sub, sym, market, exch, currency, name, qty, avg, ltp, close, inv, cur, pnl, pnl_pct, day_chg, day_pct, wt, is_loser, is_stub, is_psu, sector, tier, brokers_json, fundamentals_json, tech_json) VALUES ('u8','HAL','IN','NSE','INR','HAL',1,4000,4200,4100,4000,4200,200,5,100,2.4,100,0,0,1,'Defence','A','[]','{}','{}')")
        c8.execute("INSERT INTO watchlist_items (sub, sym, market, exch, position, status, added_at, updated_at, data_json) VALUES ('u8','HAL','US','NYSE',0,'ready','2026-12-23','2026-12-23','{}')")
        c8.execute("INSERT INTO user_charts (sub, sym, market, series_json) VALUES ('u8','HAL','', ?)", (json.dumps([["2026-12-20", 2600.0]]),))
        c8.execute("INSERT INTO user_charts (sub, sym, market, series_json) VALUES ('u8','HAL.IN','', ?)", (json.dumps([["2026-12-20", 4200.0]]),))
        c8.commit()
    finally:
        c8.close()
    # Re-open triggers startup backfill
    c8 = pydb.get_conn(db8)
    try:
        assert c8.execute("SELECT market FROM user_charts WHERE sub='u8' AND sym='HAL.IN'").fetchone()["market"] == "IN"
        assert c8.execute("SELECT market FROM user_charts WHERE sub='u8' AND sym='HAL'").fetchone()["market"] != "IN", "Startup backfill must not stamp bare HAL as IN when HAL.IN exists"
        pydb.reconcile_user_charts(c8, "u8")
        assert json.loads(c8.execute("SELECT series_json FROM user_charts WHERE sub='u8' AND sym='HAL'").fetchone()["series_json"])[0][1] == 4200.0
        assert json.loads(c8.execute("SELECT series_json FROM user_charts WHERE sub='u8' AND sym='HAL.US'").fetchone()["series_json"])[0][1] == 2600.0

        # 8b & 8c. Holding only bare US:HAL (live FX=100 chart 3000.0, customSL=2322, note='US thesis'), stale cache US:HAL=2580.0
        c8.execute("DELETE FROM holdings WHERE sub='u8'")
        c8.execute("DELETE FROM watchlist_items WHERE sub='u8'")
        c8.execute("DELETE FROM user_charts WHERE sub='u8'")
        c8.execute("INSERT INTO broker_holdings (sub, broker_id, market, sym, name, exch, token, isin, currency, qty, avg, ltp, close, pnl, avg_usd, ltp_usd, usd_inr) VALUES ('u8','indmoney','US','HAL','Halliburton','NYSE',0,'','USD',10,2800,3000,2950,2000,28,30,100)")
        c8.execute("INSERT INTO user_brokers (sub, broker_id, label, connected, status, cash, usd_inr) VALUES ('u8','indmoney','INDmoney',1,'ready',0,100)")
        c8.execute("INSERT INTO user_brokers (sub, broker_id, label, connected, status, cash) VALUES ('u8','zerodha','Zerodha',1,'ready',0)")
        c8.execute("INSERT INTO user_charts (sub, sym, market, series_json) VALUES ('u8','HAL','US', ?)", (json.dumps([["2026-12-20", 3000.0]]),))
        c8.execute("INSERT OR REPLACE INTO user_state (sub, custom_sls_json, notes_json, ipo_stubs_json) VALUES ('u8', ?, ?, ?)", (json.dumps({"HAL": 2322}), json.dumps({"HAL": "US thesis"}), json.dumps(["HAL"])))
        c8.execute("INSERT OR REPLACE INTO enrichment_cache (cache_key, data_json) VALUES ('US:HAL', ?)", (json.dumps({"series": [["2026-12-20", 2580.0]]}),))
        c8.execute("INSERT OR REPLACE INTO enrichment_cache (cache_key, data_json) VALUES ('IN:HAL', ?)", (json.dumps({"series": [["2026-12-20", 4200.0]]}),))
        c8.commit()
        sync_user_portfolio.rebuild_user_portfolio(c8, "u8", {})
        c8.commit()
        # Now buy IN:HAL -> US:HAL becomes HAL.US, preserving live 3000.0 chart AND migrating customSL/note/stub to HAL.US!
        c8.execute("INSERT INTO broker_holdings (sub, broker_id, market, sym, name, exch, token, isin, currency, qty, avg, ltp, close, pnl) VALUES ('u8','zerodha','IN','HAL','Hindustan Aeronautics','NSE',0,'','INR',5,4000,4200,4100,1000)")
        c8.commit()
        sync_user_portfolio.rebuild_user_portfolio(c8, "u8", {})
        c8.commit()
        us_ch = json.loads(c8.execute("SELECT series_json FROM user_charts WHERE sub='u8' AND sym='HAL.US'").fetchone()["series_json"])
        assert us_ch[0][1] == 3000.0, f"Relocated HAL.US must keep live FX=100 chart 3000.0 instead of stale cache 2580.0: {us_ch}"
        st8 = c8.execute("SELECT custom_sls_json, notes_json, ipo_stubs_json FROM user_state WHERE sub='u8'").fetchone()
        sls8, notes8, stubs8 = json.loads(st8["custom_sls_json"]), json.loads(st8["notes_json"]), json.loads(st8["ipo_stubs_json"])
        assert "HAL" not in sls8 and sls8.get("HAL.US") == 2322, f"US customSL must migrate HAL->HAL.US on IN buy: {sls8}"
        assert "HAL" not in notes8 and notes8.get("HAL.US") == "US thesis", f"US note must migrate HAL->HAL.US on IN buy: {notes8}"
        assert "HAL" not in stubs8 and "HAL.US" in stubs8, f"US stub must migrate HAL->HAL.US on IN buy: {stubs8}"
        # Now set IN:HAL customSL=3950 & note='IN defence', then disconnect Zerodha -> US:HAL returns to bare HAL with 2322 (never 3950!)
        sls8["HAL"] = 3950
        notes8["HAL"] = "IN defence"
        c8.execute("UPDATE user_state SET custom_sls_json=?, notes_json=? WHERE sub='u8'", (json.dumps(sls8), json.dumps(notes8)))
        c8.execute("DELETE FROM broker_holdings WHERE sub='u8' AND market='IN'")
        c8.commit()
        sync_user_portfolio.rebuild_user_portfolio(c8, "u8", {})
        c8.commit()
        st8b = c8.execute("SELECT custom_sls_json, notes_json FROM user_state WHERE sub='u8'").fetchone()
        sls8b, notes8b = json.loads(st8b["custom_sls_json"]), json.loads(st8b["notes_json"])
        assert sls8b.get("HAL") == 2322 and "HAL.US" not in sls8b, f"Disconnecting IN:HAL must promote US SL 2322 to HAL and drop IN SL 3950: {sls8b}"
        assert notes8b.get("HAL") == "US thesis" and "HAL.US" not in notes8b, f"Disconnecting IN:HAL must promote US note to HAL and drop IN note: {notes8b}"
    finally:
        c8.close()

# 9. Indicator & Signal Audit Round 2 regressions:
# 9a. Sub-0.05 P/B (BRK.B) formats as N/A (not Neg) and keeps solvent balanceSheet=9
f_brk = isp.build_us_fund_dict(
    {"sym": "BRK.B", "name": "Berkshire Hathaway", "sector": "Financials", "in_sp500": 1},
    {"pe": 16.2, "pb": 0.0, "roe": 10.6, "roce": 12.0, "opm": 26.6, "de": 0.17, "promoter": "Insider ~0%"},
    1.24e12, tier="A",
)
assert f_brk["pb"] == "N/A", f"0.0 P/B must format as N/A, not Neg: {f_brk}"
_, _, _, _, sb_brk, _ = metrics.score_stock({"sym": "BRK.B", "name": "Berkshire Hathaway", "sector": "Financials", "tier": "A"}, {"t_score": 20}, f_brk)
assert sb_brk["balanceSheet"] == 9, f"BRK.B with D/E=0.17 and pb=N/A must score balanceSheet=9: {sb_brk}"

# 9b. build_nifty_fund_dict respects sc.patLoss & sc.deNeg and never labels banks or neg-D/E as "low leverage"
f_ploss = isp.build_nifty_fund_dict(
    {"sym": "LOSSCO", "name": "Loss Co", "sector": "Auto", "in_nifty500": 1},
    {"pe": -10.0, "pb": 2.0, "roe": -20.0, "patGrowth": 45.0, "de": -1.5}, "B",
    sc_row={"_hasScreener": True, "peBlank": True, "patLoss": True, "deNeg": True, "roe": -20.0},
)
assert f_ploss["patGrowth"] == "Loss" and "low leverage" not in f_ploss["bull"].lower(), f"patLoss/deNeg guard failed: {f_ploss}"
f_bnk_bull = isp.build_nifty_fund_dict(
    {"sym": "INDUSINDBK", "name": "IndusInd Bank Ltd.", "sector": "Financial Services", "in_nifty50": 1},
    {"de": 0.0, "pe": 15.0, "roe": 16.0}, "A",
)
assert "low leverage" not in f_bnk_bull["bull"].lower(), f"Banks must not be described as low leverage: {f_bnk_bull['bull']}"

# 9c. _cap_total never exceeds cap_max even when multiple sub-scores round up simultaneously
_, _, tot_mish, _, sb_mish, _ = metrics.score_stock(
    {"sym": "MISHTANN", "tier": "C"}, {"t_score": 15},
    {"pe": "90", "pb": "7", "roe": "10", "revGrowth": "1", "patGrowth": "1", "de": "2.0", "divYield": "0.5"},
)
assert tot_mish <= 18 and sum(sb_mish.values()) + 15 == tot_mish, f"MISHTANN cap exceeded 18: tot={tot_mish}, sb={sb_mish}"

# 9d. "Inst. ~78%" gets governance parity in parse_num & score_stock
assert metrics.parse_num("Inst. ~78%") == 78.0
_, _, _, _, sb_inst, _ = metrics.score_stock(
    {"sym": "USCO", "name": "US Corp", "sector": "Technology", "tier": "A"},
    {"t_score": 20},
    {"pe": "20x", "pb": "3x", "roe": "20%", "de": "0.10", "promoter": "Inst. ~78%"},
)
assert sb_inst["balanceSheet"] == 10, f"Inst. ~78% must receive +2 governance parity: {sb_inst}"

# 9e. Exact SMA50 == SMA200 tie produces cross="Neutral" (not "Death")
ex_flat_cross, _ = metrics.compute_extra([{"date": f"2026-01-{(i%28)+1:02d}", "open": 100, "high": 100, "low": 100, "close": 100, "volume": 1000} for i in range(200)])
assert ex_flat_cross["cross"] == "Neutral", f"Flat SMA50==SMA200 must yield Neutral cross, got {ex_flat_cross['cross']}"

# 10. Final Audit Round 3 regressions:
# 10a. _cap_total never exceeds pillar maxima (e.g. income <= 5) when diff > 0
_, _, tot_m2, _, sb_m2, _ = metrics.score_stock(
    {"sym": "MISHTANN", "tier": "C", "sector": "Consumer", "name": "Mishtann Foods"},
    {"t_score": 4},
    {"pe": "75x", "pb": "12x", "roe": "9%", "roce": "N/A", "opm": "N/A", "revGrowth": "+10%", "patGrowth": "N/A", "de": "2.0", "promoter": "25%", "divYield": "4.5%"},
)
assert tot_m2 == 18 and sb_m2["income"] <= 5 and sum(sb_m2.values()) == 14, f"_cap_total exceeded income pillar max 5: tot={tot_m2}, sb={sb_m2}"

# 10b. _merge_us_fundamentals clears stale 0.00x P/B & 0.0% ROCE when live yf_row omits them
import refresh_portfolio_indicators as rpi_m
m_brk = rpi_m._merge_us_fundamentals(
    "BRK.B", "Berkshire Hathaway", "Financials", "A",
    {"pe": "16.2x", "pb": "0.00x", "roe": "10.6%", "roce": "0.0%", "de": "0.17", "opm": "26.6%"},
    {"pe": 16.2, "roe": 10.6, "de": 0.17, "opm": 26.6, "mcap": 1.24e12},
)
assert m_brk["pb"] == "N/A" and m_brk["roce"] == "N/A", f"Stale 0.00x P/B or 0.0% ROCE not cleared: {m_brk}"

# 10c. Two-step disconnect IN:HAL -> [] -> connect US:HAL never bleeds IN customSL/note/ipoStub onto US:HAL
with tempfile.TemporaryDirectory() as td10:
    db10 = os.path.join(td10, "p10.db")
    c10 = pydb.get_conn(db10)
    try:
        pydb.ensure_user(c10, "u10")
        c10.execute("INSERT INTO user_brokers (sub, broker_id, label, connected, status, cash) VALUES ('u10','zerodha','Zerodha',1,'ready',0)")
        c10.execute("INSERT INTO user_brokers (sub, broker_id, label, connected, status, cash, usd_inr) VALUES ('u10','indmoney','INDmoney',1,'ready',0,86)")
        c10.execute("INSERT INTO broker_holdings (sub, broker_id, market, sym, name, exch, token, isin, currency, qty, avg, ltp, close, pnl) VALUES ('u10','zerodha','IN','HAL','Hindustan Aeronautics','NSE',0,'','INR',5,4000,4800,4750,4000)")
        c10.execute("INSERT OR REPLACE INTO user_state (sub, custom_sls_json, notes_json, ipo_stubs_json) VALUES ('u10', ?, ?, ?)", (json.dumps({"HAL": 4500}), json.dumps({"HAL": "IN defence"}), json.dumps(["HAL"])))
        c10.commit()
        sync_user_portfolio.rebuild_user_portfolio(c10, "u10", {})
        c10.commit()
        # Step 1: disconnect Zerodha -> []
        c10.execute("DELETE FROM broker_holdings WHERE sub='u10' AND market='IN'")
        c10.commit()
        sync_user_portfolio.rebuild_user_portfolio(c10, "u10", {})
        c10.commit()
        # Step 2: connect INDmoney US:HAL -> must NOT inherit IN customSL=4500, note='IN defence', or ipoStub
        c10.execute("INSERT INTO broker_holdings (sub, broker_id, market, sym, name, exch, token, isin, currency, qty, avg, ltp, close, pnl, avg_usd, ltp_usd, usd_inr) VALUES ('u10','indmoney','US','HAL','Halliburton','NYSE',0,'','USD',10,2400,2580,2550,1800,28,30,86)")
        c10.commit()
        sync_user_portfolio.rebuild_user_portfolio(c10, "u10", {})
        c10.commit()
        st10 = c10.execute("SELECT custom_sls_json, notes_json, ipo_stubs_json FROM user_state WHERE sub='u10'").fetchone()
        sls10, notes10, stubs10 = json.loads(st10["custom_sls_json"]), json.loads(st10["notes_json"]), json.loads(st10["ipo_stubs_json"])
        assert "HAL" not in sls10 and sls10.get("HAL.IN") == 4500, f"Two-step disconnect->US buy leaked IN customSL: {sls10}"
        assert "HAL" not in notes10 and notes10.get("HAL.IN") == "IN defence", f"Two-step disconnect->US buy leaked IN note: {notes10}"
        assert "HAL" not in stubs10, f"Two-step disconnect->US buy leaked IN ipoStub: {stubs10}"
    finally:
        c10.close()

# 6. sync_us_indices._fill_missing_yahoo_benchmarks fills missing SP500 via Yahoo fallback
orig_v7 = ymd.fetch_yahoo_v7_quotes
try:
    ymd.fetch_yahoo_v7_quotes = lambda syms, *a, **kw: {
        "^GSPC": {"ltp": 6050.0, "prev_close": 6000.0, "day_chg": 50.0, "day_pct": 0.83},
    }
    filled = sui._fill_missing_yahoo_benchmarks(
        {"NASDAQ100": {"code": "NASDAQ100", "name": "Nasdaq 100", "last_value": 21100.0, "prev_close": 20900.0, "points_change": 200.0, "pct_change": 0.96}},
        yahoo_sess=object(),
        yahoo_crumb="testcrumb",
    )
    assert filled["NASDAQ100"]["last_value"] == 21100.0 and filled["SP500"]["last_value"] == 6050.0, f"SP500 benchmark fallback failed: {filled}"
finally:
    ymd.fetch_yahoo_v7_quotes = orig_v7

print("PY_SCRIPTS_OK")
`;
    const out = execFileSync('python3', ['-c', py], { cwd: ROOT, encoding: 'utf8' });
    assert.ok(out.includes('PY_SCRIPTS_OK'));
  });

  it('enforces Consolidated Security Audit Python hardening (H2, H3, H4, M1, M15, L2, L9, L10)', () => {
    const py = `
import json, math, os, socket, subprocess, sys, tempfile
import db as pydb
import csv_import
import index_sync_common as isc
import portfolio_enrichment as pe
import refresh_portfolio_indicators as rpi
import save_ipos
import save_watchlist_item as swi
import screener_fundamentals as sf
import sync_user_portfolio as sup

# 1. M1: save_ipos hostname allowlist & string-only strengths/risks
for bad_u in [
    "https://example.com/ipo",
    "https://kite.zerodha.com.evil.com/ipo",
    "https://kite.zerodha.com:8443/ipo",
    "https://user@kite.zerodha.com/ipo",
]:
    r_bad = save_ipos.build_ipo_row({"id": "b1", "name": "Bad", "applyUrl": bad_u})
    assert r_bad is not None and r_bad[32] is None, f"M1: expected rejected applyUrl {bad_u}, got {r_bad[32]}"

for ok_u in [
    "https://kite.zerodha.com/ipo/123",
    "https://zerodha.com/ipo",
    "https://www.nseindia.com/market-data/all-upcoming-issues-ipo",
    "https://www.bseindia.com/markets/PublicIssues/IPOIssues_new.aspx",
]:
    r_ok = save_ipos.build_ipo_row({"id": "ok1", "name": "Good", "applyUrl": ok_u})
    assert r_ok is not None and r_ok[32] == ok_u, f"M1: expected accepted applyUrl {ok_u}, got {r_ok[32]}"

r_sr = save_ipos.build_ipo_row({
    "id": "sr1", "name": "List Co",
    "strengths": ["Strong\\nmoat", {"bad": 1}, 123, None, "x" * 400] + [f"S{i}" for i in range(25)],
    "risks": [["nested"], False, "Margin\\x00risk"],
})
s_list = json.loads(r_sr[30])
r_list = json.loads(r_sr[31])
assert len(s_list) == 20 and all(isinstance(x, str) and len(x) <= 300 for x in s_list), f"M1 strengths cap failed: {s_list}"
assert s_list[0] == "Strong moat" and r_list == ["Margin risk"], f"M1 control-char sanitize failed: {s_list[0]!r}, {r_list!r}"

# 2. M15: open_regular_nofollow rejects symlinks across readers
with tempfile.TemporaryDirectory() as td:
    real_f = os.path.join(td, "real.json")
    link_f = os.path.join(td, "link.json")
    with open(real_f, "w", encoding="utf-8") as f:
        json.dump({"ok": True}, f)
    os.symlink(real_f, link_f)
    with isc.open_regular_nofollow(real_f, "r") as f:
        assert json.load(f)["ok"] is True
    for fn in [
        lambda: isc.open_regular_nofollow(link_f, "r"),
        lambda: isc.load_json(link_f, {}),
        lambda: csv_import.parse_holdings_csv(link_f, {}, {}),
        lambda: swi.load_meta_file(link_f),
        lambda: swi.load_candles_file(link_f),
    ]:
        blocked = False
        try:
            fn()
        except (OSError, ValueError, SystemExit):
            blocked = True
        assert blocked, "M15: symlink must be rejected by open_regular_nofollow readers"

# 3. H2 & H3: joint holdings + watchlist max_symbols cap, non-admin/no-user-propagation isolation, and 52W stretch guard
base_candles = [
    {"date": f"2026-01-{(i % 28) + 1:02d}", "open": 100.0, "high": 105.0, "low": 95.0, "close": 100.0, "volume": 10000}
    for i in range(30)
]
t_untrusted, _ = pe.compute_tech_from_candles(base_candles, 999999.0, "A", trusted_live=False)
assert t_untrusted["hi52"] == 105.0 and t_untrusted["lo52"] == 95.0, f"H2: untrusted extreme LTP stretched 52W range: {t_untrusted['hi52']}/{t_untrusted['lo52']}"
t_sync_guard = pe.sync_tech_with_live_ltp({"hi52": 105.0, "lo52": 95.0, "s1": 96.0, "r1": 104.0}, 999999.0, allow_52w_stretch=False)
assert t_sync_guard["hi52"] == 105.0 and t_sync_guard["lo52"] == 95.0, f"H2: sync_tech_with_live_ltp stretched 52W range: {t_sync_guard}"

with tempfile.TemporaryDirectory() as td:
    db_h2 = os.path.join(td, "h2.db")
    conn = pydb.get_conn(db_h2)
    try:
        pydb.ensure_user(conn, "non_admin_u")
        pydb.save_portfolio(conn, "non_admin_u", {
            "asOf": "2026-12-23", "cash": 0, "summary": {"count": 3}, "sectors": [],
            "holdings": [
                {"sym": "H1", "name": "H1", "exch": "NSE", "market": "IN", "qty": 1, "avg": 100, "ltp": 999999, "close": 100, "inv": 100, "cur": 999999, "pnl": 0, "pnlPct": 0, "tier": "A"},
                {"sym": "H2", "name": "H2", "exch": "NSE", "market": "IN", "qty": 1, "avg": 100, "ltp": 100, "close": 100, "inv": 100, "cur": 100, "pnl": 0, "pnlPct": 0, "tier": "A"},
                {"sym": "H3", "name": "H3", "exch": "NSE", "market": "IN", "qty": 1, "avg": 100, "ltp": 100, "close": 100, "inv": 100, "cur": 100, "pnl": 0, "pnlPct": 0, "tier": "A"},
            ],
        })
        for idx in range(1, 6):
            w_sym = f"W{idx}"
            conn.execute(
                "INSERT INTO watchlist_items (sub, sym, market, exch, position, status, added_at, updated_at, data_json) VALUES (?, ?, 'IN', 'NSE', ?, 'ready', '2026-12-23', '2026-12-23', ?)",
                ("non_admin_u", w_sym, idx, json.dumps({"sym": w_sym, "market": "IN", "exch": "NSE", "ltp": 100, "status": "ready"})),
            )
        conn.execute(
            "INSERT INTO index_stocks (sym, name, exch, sector, in_nifty50, in_nifty100, in_nifty500, ltp, tech_json, fundamentals_json) VALUES ('H1', 'H1 Co', 'NSE', 'IT', 1, 1, 1, 100.0, ?, ?)",
            (json.dumps({"hi52": 110.0, "lo52": 90.0, "pivot": 100.0}), json.dumps({"pe": "20x"})),
        )
        conn.commit()
        col = rpi._collect_user_symbols(conn, "non_admin_u", market="ALL", max_symbols=4)
        total_capped = len(col["scoped_keys"]) + len(col["wl_scoped_keys"])
        assert total_capped == 4, f"H3: max_symbols=4 must cap holdings+watchlist jointly at 4, got {total_capped}"

        # Non-admin run with --no-user-propagation / shared_feeds must NEVER mutate index_stocks or enrichment_cache
        res_h2 = rpi.refresh_user_holdings(
            conn, "non_admin_u", market="IN", write_shared_cache=True, max_symbols=4,
            allow_user_propagation=False,
            shared_feeds={"has_tt": True, "tt_map": {}, "has_bhav": True, "bhav_candles": {}},
            prefer_local_index=True,
        )
        assert res_h2["indexStocksSynced"] == 0, f"H2: non-admin/no-user-propagation must not sync index_stocks: {res_h2}"
        idx_t = json.loads(conn.execute("SELECT tech_json FROM index_stocks WHERE sym = 'H1'").fetchone()["tech_json"])
        assert idx_t["hi52"] == 110.0 and idx_t["lo52"] == 90.0, f"H2: global index_stocks was mutated: {idx_t}"
        ec_cnt = conn.execute("SELECT count(*) AS n FROM enrichment_cache").fetchone()["n"]
        assert ec_cnt == 0, f"H2: enrichment_cache must not be written by non-admin run, got {ec_cnt}"
    finally:
        conn.close()

# 4. H4 & L2: --meta-file in save_watchlist_item.py and sync_user_portfolio.py + UPDATE-only _handle_disconnect
with tempfile.TemporaryDirectory() as td:
    db_h4 = os.path.join(td, "h4.db")
    cfile = os.path.join(td, "c.json")
    mfile = os.path.join(td, "meta.json")
    ffile = os.path.join(td, "fund.json")
    with open(cfile, "w", encoding="utf-8") as f:
        json.dump(base_candles, f)
    with open(mfile, "w", encoding="utf-8") as f:
        json.dump({
            "sym": "METAOK", "exch": "NSE", "token": 123,
            "name": "Meta $(id) 'Quoted' Co", "sector": "IT & Cloud", "tier": "A",
            "ltp": 102.0, "prevClose": 100.0,
            "user_sub": "attacker_override", "db": "/tmp/evil.db",
        }, f)
    with open(ffile, "w", encoding="utf-8") as f:
        json.dump({"pe": "21x", "roe": "19%"}, f)
    subprocess.run([
        sys.executable, "save_watchlist_item.py",
        "--user-sub", "eval_h4_u", "--db", db_h4,
        "--candles-file", cfile, "--meta-file", mfile, "--fund-json", f"@{ffile}",
    ], capture_output=True, text=True, check=True)
    conn = pydb.get_conn(db_h4)
    try:
        wl_r = conn.execute("SELECT sub, sym, data_json FROM watchlist_items WHERE sym = 'METAOK'").fetchone()
        assert wl_r is not None and wl_r["sub"] == "eval_h4_u", "H4: --meta-file must not override --user-sub"
        wl_j = json.loads(wl_r["data_json"])
        assert wl_j["name"] == "Meta $(id) 'Quoted' Co" and wl_j["fundamentals"]["pe"] == "21x"

        # sync_user_portfolio.py --meta-file needs_login (HTTPS accepted) + error
        login_meta = os.path.join(td, "login_meta.json")
        with open(login_meta, "w", encoding="utf-8") as f:
            json.dump({"login_url": "https://kite.zerodha.com/connect/login?v=3"}, f)
        subprocess.run([
            sys.executable, "sync_user_portfolio.py",
            "--user-sub", "eval_h4_u", "--db", db_h4, "--broker", "zerodha",
            "--status", "needs_login", "--meta-file", login_meta,
        ], capture_output=True, text=True, check=True)
        zb = conn.execute("SELECT status, login_url FROM user_brokers WHERE sub = 'eval_h4_u' AND broker_id = 'zerodha'").fetchone()
        assert zb is not None and zb["status"] == "needs_login" and zb["login_url"] == "https://kite.zerodha.com/connect/login?v=3"

        # L2: disconnect unknown broker must UPDATE-only (never insert new row)
        subprocess.run([
            sys.executable, "sync_user_portfolio.py",
            "--user-sub", "eval_h4_u", "--db", db_h4,
            "--action", "disconnect", "--broker", "ghost_broker_42",
        ], capture_output=True, text=True, check=True)
        ghost = conn.execute("SELECT count(*) AS n FROM user_brokers WHERE sub = 'eval_h4_u' AND broker_id = 'ghost_broker_42'").fetchone()["n"]
        assert ghost == 0, f"L2: disconnect must never insert unknown broker row, got {ghost}"
    finally:
        conn.close()

# 5. L9: CSV 1e12 finite cap & safe_json_dumps(allow_nan=False)
assert csv_import.parse_num("1e200") == 0.0
assert csv_import.parse_num(float("inf")) == 0.0
assert csv_import.parse_num(float("nan")) == 0.0
assert csv_import.parse_num("1e12") == 1e12
assert csv_import.parse_num("1.01e12") == 0.0
dumped = pydb.safe_json_dumps({"inf": float("inf"), "ninf": float("-inf"), "nan": float("nan"), "ok": 42})
def _forbid_const(c):
    raise ValueError(f"Non-standard JSON token: {c}")
parsed_strict = json.loads(dumped, parse_constant=_forbid_const)
assert parsed_strict["ok"] == 42 and parsed_strict["inf"] is None and parsed_strict["nan"] is None

# 6. L10: validate_public_host blocks private/loopback/link-local/CGNAT/IPv6-mapped & DNS-rebound targets; Screener rejects %2e/%2f
for blocked_h in ["127.0.0.1", "10.0.0.1", "169.254.169.254", "100.64.0.1", "::1", "::ffff:127.0.0.1", "fc00::1", "localhost"]:
    assert isc.validate_public_host(blocked_h) is False, f"L10: expected blocked host {blocked_h}"
for pub_ip in ["8.8.8.8", "1.1.1.1"]:
    assert isc.validate_public_host(pub_ip) is True, f"L10: expected public IP {pub_ip}"

orig_gai = socket.getaddrinfo
try:
    socket.getaddrinfo = lambda host, port, *a, **kw: [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("169.254.169.254", 443))]
    assert isc.validate_public_host("evil-rebind.example.com") is False, "L10: hostname resolving to link-local IP must be rejected"
    socket.getaddrinfo = lambda host, port, *a, **kw: [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("93.184.216.34", 443))]
    assert isc.validate_public_host("public.example.com") is True
finally:
    socket.getaddrinfo = orig_gai

assert sf._is_safe_screener_company_url("/company/TCS/consolidated/") is True
assert sf._is_safe_screener_company_url("/company/M%26M/consolidated/") is True
for bad_slug in [
    "/company/%2e%2e/consolidated/",
    "/company/%2E%2E/",
    "/company/TCS%2fadmin/",
    "/company/A%5cB/",
    "/company/A%00B/",
    "/company/A%252eB/",
]:
    assert sf._is_safe_screener_company_url(bad_slug) is False, f"L10: Screener slug must reject {bad_slug}"

print("PY_SEC_OK")
`;
    const out = execFileSync('python3', ['-c', py], { cwd: ROOT, encoding: 'utf8' });
    assert.ok(out.includes('PY_SEC_OK'));
  });

  it('enforces Screener TTM reconciliation, US GAAP loss P/E guard, demerger candle back-adjustment, and rounded SMA cross parity', () => {
    const py = `
import json, sys
sys.path.insert(0, ".")
import metrics
import screener_fundamentals as sf
import yahoo_market_data as ymd
import refresh_portfolio_indicators as rpi
import index_sync_pipeline as isp

# 1. Screener FY ROE/ROCE vs TTM ROE/ROCE reconciliation (HINDPETRO pattern)
html_hp = """
<ul id="top-ratios">
  <li><span class="name">Market Cap</span><span class="number">83,251</span></li>
  <li><span class="name">Current Price</span><span class="number">391</span></li>
  <li><span class="name">Stock P/E</span><span class="number">57.9</span></li>
  <li><span class="name">Book Value</span><span class="number">248</span></li>
  <li><span class="name">Dividend Yield</span><span class="number">6.20</span></li>
  <li><span class="name">ROCE</span><span class="number">22.2</span></li>
  <li><span class="name">ROE</span><span class="number">30.9</span></li>
</ul>
<section id="profit-loss"><table class="data-table">
  <tr><th></th><th>Mar 2025</th><th>Mar 2026</th><th>TTM</th></tr>
  <tr><td>Sales +</td><td>434,106</td><td>441,771</td><td>505,082</td></tr>
  <tr><td>Operating Profit</td><td>16,448</td><td>30,645</td><td>9,135</td></tr>
  <tr><td>OPM %</td><td>3.8%</td><td>7%</td><td>1.8%</td></tr>
  <tr><td>Other Income</td><td>2,072</td><td>3,736</td><td>4,221</td></tr>
  <tr><td>Depreciation</td><td>6,000</td><td>6,500</td><td>7,800</td></tr>
  <tr><td>Net Profit</td><td>6,736</td><td>18,047</td><td>1,437</td></tr>
  <tr><td>EPS in Rs</td><td>31.66</td><td>84.81</td><td>6.75</td></tr>
</table></section>
<section id="balance-sheet"><table class="data-table">
  <tr><th></th><th>Mar 2026</th><th>Sep 2026</th></tr>
  <tr><td>Equity Capital</td><td>2,128</td><td>2,128</td></tr>
  <tr><td>Reserves</td><td>63,428</td><td>50,560</td></tr>
  <tr><td>Borrowings</td><td>55,964</td><td>73,872</td></tr>
</table></section>
"""
p_hp = sf._parse_screener_html(html_hp, sym="HINDPETRO", name="HPCL", is_consolidated=True)
assert p_hp["pe"] == 57.9 and p_hp["roe"] == 2.7, f"Expected TTM ROE 2.7%, got {p_hp}"
assert p_hp["roce"] < 5.0, f"Expected TTM ROCE <5% instead of stale FY 22.2%, got {p_hp}"

# 2. Screener ex-exceptional positive Stock P/E contradicting GAAP TTM loss (TMPV / ARKADE pattern)
html_loss = """
<ul id="top-ratios">
  <li><span class="name">Market Cap</span><span class="number">2,104</span></li>
  <li><span class="name">Current Price</span><span class="number">113</span></li>
  <li><span class="name">Stock P/E</span><span class="number">13.4</span></li>
  <li><span class="name">Book Value</span><span class="number">49.9</span></li>
  <li><span class="name">ROE</span><span class="number">20.3</span></li>
  <li><span class="name">ROCE</span><span class="number">18.9</span></li>
</ul>
<section id="profit-loss"><table class="data-table">
  <tr><th></th><th>Mar 2025</th><th>Mar 2026</th><th>TTM</th></tr>
  <tr><td>Sales +</td><td>683</td><td>816</td><td>685</td></tr>
  <tr><td>Operating Profit</td><td>206</td><td>189</td><td>154</td></tr>
  <tr><td>OPM %</td><td>30%</td><td>23%</td><td>22%</td></tr>
  <tr><td>Other Income</td><td>12</td><td>-170</td><td>-173</td></tr>
  <tr><td>Net Profit</td><td>157</td><td>5</td><td>-25</td></tr>
  <tr><td>EPS in Rs</td><td>8.45</td><td>0.29</td><td>-1.36</td></tr>
</table>
<table class="ranges-table"><tr><th colspan="2">Compounded Profit Growth</th></tr><tr><td>TTM:</td><td>-1%</td></tr></table>
</section>
<section id="balance-sheet"><table class="data-table">
  <tr><th></th><th>Mar 2026</th><th>Sep 2026</th></tr>
  <tr><td>Equity Capital</td><td>186</td><td>186</td></tr>
  <tr><td>Reserves</td><td>696</td><td>741</td></tr>
  <tr><td>Borrowings</td><td>99</td><td>58</td></tr>
</table></section>
"""
p_loss = sf._parse_screener_html(html_loss, sym="ARKADE", name="Arkade", is_consolidated=True)
assert "pe" not in p_loss and p_loss.get("peBlank") is True, f"TTM loss must not keep positive P/E: {p_loss}"
assert p_loss["roe"] == -2.7 and p_loss.get("patLoss") is True, f"TTM loss must reconcile ROE & patLoss: {p_loss}"

# 3. Screener one-off Other Income distortion guard (KIRIINDUS pattern)
html_oneoff = """
<ul id="top-ratios">
  <li><span class="name">Market Cap</span><span class="number">3,097</span></li>
  <li><span class="name">Current Price</span><span class="number">475</span></li>
  <li><span class="name">Stock P/E</span><span class="number">4.07</span></li>
  <li><span class="name">Book Value</span><span class="number">1,043</span></li>
  <li><span class="name">ROE</span><span class="number">-9.09</span></li>
</ul>
<section id="profit-loss"><table class="data-table">
  <tr><th></th><th>Mar 2026</th><th>TTM</th></tr>
  <tr><td>Sales +</td><td>840</td><td>1,035</td></tr>
  <tr><td>Operating Profit</td><td>-99</td><td>-180</td></tr>
  <tr><td>OPM %</td><td>-12%</td><td>-17%</td></tr>
  <tr><td>Other Income</td><td>6,124</td><td>6,292</td></tr>
  <tr><td>Net Profit</td><td>5,567</td><td>5,805</td></tr>
</table></section>
"""
p_one = sf._parse_screener_html(html_oneoff, sym="KIRIINDUS", name="Kiri", is_consolidated=True)
assert p_one.get("peDistorted") is True and "npm" not in p_one, f"One-off asset sale must flag peDistorted and omit absurd NPM: {p_one}"
m_one = rpi._merge_in_fundamentals("KIRIINDUS", "Kiri", "Chemicals", "B", {}, {"npm": 560.9}, {}, p_one)
assert m_one["pe"] == "4.1x*" and m_one["npm"] == "N/A", f"Expected distorted PE 4.1x* and NPM N/A, got {m_one}"

# 4. Screener 4-quarter TTM turnaround when annual P&L lacks TTM (E2E pattern)
html_q = """
<ul id="top-ratios">
  <li><span class="name">Market Cap</span><span class="number">9,120</span></li>
  <li><span class="name">Current Price</span><span class="number">444</span></li>
  <li><span class="name">Stock P/E</span><span class="number">129</span></li>
  <li><span class="name">Book Value</span><span class="number">87.8</span></li>
  <li><span class="name">ROE</span><span class="number">-0.92</span></li>
</ul>
<section id="quarters"><table class="data-table">
  <tr><th></th><th>Dec 2025</th><th>Mar 2026</th><th>Jun 2026</th><th>Sep 2026</th></tr>
  <tr><td>Sales +</td><td>50</td><td>96</td><td>157</td><td>224</td></tr>
  <tr><td>Operating Profit</td><td>20</td><td>60</td><td>110</td><td>160</td></tr>
  <tr><td>Net Profit</td><td>-13</td><td>6</td><td>44</td><td>73</td></tr>
</table></section>
<section id="profit-loss"><table class="data-table">
  <tr><th></th><th>Mar 2025</th><th>Mar 2026</th></tr>
  <tr><td>Sales +</td><td>164</td><td>246</td></tr>
  <tr><td>Operating Profit</td><td>97</td><td>126</td></tr>
  <tr><td>Net Profit</td><td>47</td><td>-16</td></tr>
</table></section>
<section id="balance-sheet"><table class="data-table">
  <tr><th></th><th>Mar 2026</th><th>Sep 2026</th></tr>
  <tr><td>Equity Capital</td><td>21</td><td>21</td></tr>
  <tr><td>Reserves</td><td>1,664</td><td>1,784</td></tr>
  <tr><td>Borrowings</td><td>159</td><td>497</td></tr>
</table></section>
"""
p_q = sf._parse_screener_html(html_q, sym="E2E", name="E2E Networks", is_consolidated=True)
assert p_q["roe"] > 5.0 and p_q["npm"] > 15.0 and 75.0 <= p_q["pe"] <= 90.0, f"4Q TTM turnaround must reconcile ROE/NPM/PE: {p_q}"

# 5. Yahoo GAAP loss P/E guard (SPCX pattern) & dual-class positive Net Income P/E recovery (RKT pattern)
orig_get = ymd._session_get_bounded
try:
    spcx_payload = {
        "quoteSummary": {"result": [{
            "summaryDetail": {"trailingPE": {"raw": 678.26}, "marketCap": {"raw": 2.1e12}},
            "defaultKeyStatistics": {"trailingEps": {"raw": 0.23}, "priceToBook": {"raw": 11.98}, "bookValue": {"raw": 13.0}, "netIncomeToCommon": {"raw": -3.4e9}, "sharesOutstanding": {"raw": 8.2e9}},
            "financialData": {"currentPrice": {"raw": 156.0}, "operatingMargins": {"raw": 0.018}, "profitMargins": {"raw": -0.086}, "debtToEquity": {"raw": 22.1}, "totalRevenue": {"raw": 32e9}, "totalDebt": {"raw": 39e9}},
        }]}
    }
    ymd._session_get_bounded = lambda *a, **kw: (200, json.dumps(spcx_payload).encode("utf-8"))
    yf_spcx = ymd.fetch_yahoo_fundamentals("SPCX", object(), "crumb")
    assert yf_spcx["pe"] == -1.0 and yf_spcx.get("patLoss") is True, f"SPCX GAAP loss must set pe=-1.0: {yf_spcx}"
    m_spcx = rpi._merge_us_fundamentals("SPCX", "SpaceX", "US", "B", {"pe": "653.7x"}, yf_spcx)
    assert m_spcx["pe"] == "Negative", f"SPCX merged PE must be Negative, got {m_spcx}"

    rkt_payload = {
        "quoteSummary": {"result": [{
            "summaryDetail": {"marketCap": {"raw": 43.5e9}},
            "defaultKeyStatistics": {"trailingEps": {"raw": -0.03}, "priceToBook": {"raw": 1.79}, "bookValue": {"raw": 8.57}, "netIncomeToCommon": {"raw": 1.304e9}, "sharesOutstanding": {"raw": 1.91e9}},
            "financialData": {"currentPrice": {"raw": 15.33}, "returnOnEquity": {"raw": 0.0786}, "operatingMargins": {"raw": 0.282}, "profitMargins": {"raw": 0.1102}, "totalRevenue": {"raw": 11.8e9}, "totalDebt": {"raw": 30.3e9}},
        }]}
    }
    ymd._session_get_bounded = lambda *a, **kw: (200, json.dumps(rkt_payload).encode("utf-8"))
    yf_rkt = ymd.fetch_yahoo_fundamentals("RKT", object(), "crumb")
    assert 30.0 <= yf_rkt["pe"] <= 36.0 and not yf_rkt.get("patLoss"), f"RKT profitable GAAP net income must recover PE and not flag patLoss: {yf_rkt}"
finally:
    ymd._session_get_bounded = orig_get

# 6. metrics_indicators.py rounded SMA 50/200 cross equality -> Neutral (not Death/Golden)
c_eq = [{"date": f"2026-01-{(i % 28)+1:02d}", "open": 71.11, "high": 71.2, "low": 71.0, "close": 71.11 + (0.001 if i < 150 else -0.001), "volume": 1000} for i in range(205)]
ex_eq, _ = metrics.compute_extra(c_eq)
assert ex_eq["cross"] == "Neutral", f"Rounded-equal s50/s200 (71.11 vs 71.11) must produce Neutral cross, got {ex_eq['cross']}"

# 7. _fetch_best_in_yahoo_candles back-adjusts unadjusted demerger jumps (HEGAM pattern)
orig_yc = ymd.fetch_yahoo_candles
try:
    demerger_bars = [
        {"date": f"2026-08-{i+1:02d}", "open": 720.0, "high": 730.0, "low": 710.0, "close": 728.0, "volume": 1000}
        for i in range(10)
    ] + [
        {"date": f"2026-09-{i+7:02d}", "open": 260.0, "high": 275.0, "low": 255.0, "close": 272.0, "volume": 2000}
        for i in range(10)
    ]
    ymd.fetch_yahoo_candles = lambda *a, **kw: (demerger_bars, {})
    rescued = rpi._fetch_best_in_yahoo_candles("HEGAM", [], None, "")
    assert not ymd.has_unadjusted_split_jump(rescued), "Rescued Yahoo demerger candles must be back-adjusted"
    assert rescued[0]["close"] < 300.0 and rescued[-1]["close"] == 272.0
finally:
    ymd.fetch_yahoo_candles = orig_yc

# 8. Annual-only GAAP Net Loss clears ex-exceptional P/E and stale positive FY ROE (VEDPOWER pattern)
html_ann_loss = """
<ul id="top-ratios">
  <li><span class="name">Market Cap</span><span class="number">12,498</span></li>
  <li><span class="name">Current Price</span><span class="number">32.0</span></li>
  <li><span class="name">Stock P/E</span><span class="number">34.2</span></li>
  <li><span class="name">Book Value</span><span class="number">22.0</span></li>
  <li><span class="name">ROE</span><span class="number">22.0</span></li>
</ul>
<section id="profit-loss"><table class="data-table">
  <tr><th></th><th>Mar 2025</th><th>Mar 2026</th></tr>
  <tr><td>Sales +</td><td>5,241</td><td>8,799</td></tr>
  <tr><td>Operating Profit</td><td>1,072</td><td>1,558</td></tr>
  <tr><td>Net Profit</td><td>32</td><td>-1,686</td></tr>
  <tr><td>EPS in Rs</td><td>0.10</td><td>-5.26</td></tr>
</table></section>
<section id="balance-sheet"><table class="data-table">
  <tr><th></th><th>Mar 2025</th><th>Mar 2026</th></tr>
  <tr><td>Equity Capital</td><td>320</td><td>320</td></tr>
  <tr><td>Reserves</td><td>5,000</td><td>3,335</td></tr>
  <tr><td>Borrowings</td><td>6,250</td><td>6,250</td></tr>
</table></section>
"""
p_al = sf._parse_screener_html(html_ann_loss, sym="VEDPOWER", name="Vedanta Power", is_consolidated=True)
assert p_al.get("peBlank") is True and "pe" not in p_al and p_al["roe"] < 0, f"Annual GAAP loss must clear PE and flip stale ROE: {p_al}"

# 9. 4Q TTM recovers missing Top P/E when annual stub is zero (BAGMANE REIT pattern)
html_reit = """
<ul id="top-ratios">
  <li><span class="name">Market Cap</span><span class="number">36,791</span></li>
  <li><span class="name">Current Price</span><span class="number">108</span></li>
  <li><span class="name">Stock P/E</span><span class="number"></span></li>
  <li><span class="name">Book Value</span><span class="number">99.6</span></li>
  <li><span class="name">ROE</span><span class="number">-0.02</span></li>
</ul>
<section id="quarters"><table class="data-table">
  <tr><th></th><th>Jun 2025</th><th>Mar 2026</th><th>Jun 2026</th><th>Sep 2026</th></tr>
  <tr><td>Sales +</td><td>623</td><td>0</td><td>437</td><td>765</td></tr>
  <tr><td>Operating Profit</td><td>519</td><td>0</td><td>364</td><td>646</td></tr>
  <tr><td>Net Profit</td><td>254</td><td>0</td><td>59</td><td>400</td></tr>
</table></section>
<section id="profit-loss"><table class="data-table">
  <tr><th></th><th>Mar 2025</th><th>Mar 2026</th></tr>
  <tr><td>Sales +</td><td>2,370</td><td>0.00</td></tr>
  <tr><td>Operating Profit</td><td>1,886</td><td>-0.26</td></tr>
  <tr><td>Net Profit</td><td>897</td><td>-0.26</td></tr>
</table></section>
"""
p_reit = sf._parse_screener_html(html_reit, sym="BAGMANE", name="Bagmane REIT", is_consolidated=True)
assert 45.0 <= p_reit.get("pe", 0) <= 58.0 and not p_reit.get("peBlank"), f"4Q TTM positive NP must recover PE: {p_reit}"

# 10. build_us_fund_dict masks discontinued-ops positive NPM when PE is negative and OPM is negative (NBIS pattern)
import index_sync_pipeline as isp
nbis_f = isp.build_us_fund_dict(
    {"sym": "NBIS", "name": "Nebius", "sector": "Tech", "industry": "Software", "in_nasdaq100": 1, "in_sp500": 0},
    {"pe": -1.0, "pb": 2.23, "roe": 1.5, "opm": -18.7, "npm": 5.7, "patLoss": True},
    27e9,
)
assert nbis_f["pe"] == "Neg (loss)" and nbis_f["npm"] == "N/A", f"Operating-loss NBIS must blank discontinued-ops NPM: {nbis_f}"

# 11. Pass 1 ETL & Indicator math regressions
import yahoo_market_data as ymd
import metrics as mt
import portfolio_enrichment as pe_mod
import refresh_portfolio_indicators as rpi

# 11a. Yahoo benchmark index symbols (^NDX, ^GSPC) normalize cleanly when suffix="" while .NS rejects ^
assert ymd._normalize_yahoo_sym("^NDX", "") == "^NDX"
assert ymd._normalize_yahoo_sym("^GSPC", "") == "^GSPC"
assert ymd._normalize_yahoo_sym("^NDX", ".NS") == ""

# 11b. Yahoo negative equity blocks bogus positive ROE & ROCE, and ADR currency mismatch blocks cross-currency PB/PE
neg_eq_payload = {"quoteSummary": {"result": [{
    "summaryDetail": {"currency": "USD", "marketCap": {"raw": 10e9}, "trailingPE": {"raw": 15.0}},
    "defaultKeyStatistics": {"sharesOutstanding": {"raw": 1e8}, "bookValue": {"raw": -5.0}, "netIncomeToCommon": {"raw": 5e8}},
    "financialData": {"financialCurrency": "USD", "currentPrice": {"raw": 100.0}, "totalRevenue": {"raw": 4e9}, "totalDebt": {"raw": 3e9}, "operatingMargins": {"raw": 0.2}, "returnOnEquity": {"raw": 1.8}},
}]}}
orig_sget = ymd._session_get_bounded
try:
    ymd._session_get_bounded = lambda *a, **k: (200, json.dumps(neg_eq_payload).encode("utf-8"))
    neg_out = ymd.fetch_yahoo_fundamentals("NEGEQ", suffix="", sess=object(), crumb="c")
    assert neg_out.get("roeNegEq") is True and "roe" not in neg_out, f"Neg equity must suppress Yahoo ROE: {neg_out}"
    assert "roce" not in neg_out, f"Neg equity must suppress derived ROCE: {neg_out}"

    adr_payload = {"quoteSummary": {"result": [{
        "summaryDetail": {"currency": "USD", "marketCap": {"raw": 50e9}},
        "defaultKeyStatistics": {"sharesOutstanding": {"raw": 1e9}, "bookValue": {"raw": 5000.0}, "netIncomeToCommon": {"raw": 2e12}},
        "financialData": {"financialCurrency": "JPY", "currentPrice": {"raw": 50.0}, "totalRevenue": {"raw": 10e12}, "operatingMargins": {"raw": 0.12}, "returnOnEquity": {"raw": 0.14}, "profitMargins": {"raw": 0.09}},
    }]}}
    ymd._session_get_bounded = lambda *a, **k: (200, json.dumps(adr_payload).encode("utf-8"))
    adr_out = ymd.fetch_yahoo_fundamentals("TM", suffix="", sess=object(), crumb="c")
    assert "pb" not in adr_out and "pe" not in adr_out, f"Cross-currency JPY/USD ADR must skip price/bvps & mcap/net_inc: {adr_out}"
finally:
    ymd._session_get_bounded = orig_sget

# 11c. Screener 429 rate-limit must NOT fall through to _resolve_screener_search_urls
orig_dl = sf.isc.download_bounded
orig_search = sf._resolve_screener_search_urls
orig_sleep = sf.time.sleep
search_called = []
try:
    sf.time.sleep = lambda _s: None
    sf.isc.download_bounded = lambda *a, **k: (429, b"")
    sf._resolve_screener_search_urls = lambda *a, **k: (search_called.append(1) or [])
    res_429 = sf.fetch_screener_fundamentals("RELIANCE", name="Reliance Industries")
    assert res_429 == {} and len(search_called) == 0, f"Screener 429 must not call search fallback: {search_called}"
finally:
    sf.isc.download_bounded = orig_dl
    sf._resolve_screener_search_urls = orig_search
    sf.time.sleep = orig_sleep

# 11d. NBFC with Financing Profit row skips bogus ttm_roce, and aligned 4Q TTM resets stale annual eps_v
html_nbfc = """
<ul id="top-ratios">
  <li><span class="name">Market Cap</span><span class="number">25,000</span></li>
  <li><span class="name">Current Price</span><span class="number">500</span></li>
  <li><span class="name">Stock P/E</span><span class="number">18.0</span></li>
  <li><span class="name">Book Value</span><span class="number">200</span></li>
  <li><span class="name">ROE</span><span class="number">14.0</span></li>
</ul>
<section id="profit-loss"><table class="data-table">
  <tr><th></th><th>Mar 2025</th><th>TTM</th></tr>
  <tr><td>Revenue</td><td>4,000</td><td>4,500</td></tr>
  <tr><td>Financing Profit</td><td>1,400</td><td>1,600</td></tr>
  <tr><td>Financing Margin %</td><td>35%</td><td>36%</td></tr>
  <tr><td>Net Profit</td><td>1,000</td><td>1,200</td></tr>
</table></section>
<section id="balance-sheet"><table class="data-table">
  <tr><th></th><th>Mar 2025</th></tr>
  <tr><td>Equity Capital</td><td>100</td></tr>
  <tr><td>Reserves</td><td>8,000</td></tr>
  <tr><td>Borrowings</td><td>35,000</td></tr>
</table></section>
"""
p_nbfc = sf._parse_screener_html(html_nbfc, sym="CHOLAFIN", name="Cholamandalam Investment", is_consolidated=True)
assert "roce" not in p_nbfc, f"NBFC with Financing Profit must not get derived ttm_roce: {p_nbfc}"

# 11e. build_nifty_fund_dict invalidates loss-maker P/E BEFORE generating bull strengths
loss_n500 = isp.build_nifty_fund_dict(
    {"sym": "LOSSCO", "name": "Loss Corp", "sector": "Industrials", "in_nifty50": 0, "in_nifty100": 0, "in_nifty500": 1},
    {"pe": 12.0, "pb": 1.5, "roe": -12.0, "npm": -10.0, "opm": 2.0, "mcapCr": 5000},
    "B",
)
assert "reasonable valuation" not in loss_n500["bull"], f"Loss-maker P/E must not be praised in bull summary: {loss_n500['bull']}"
assert loss_n500["pe"] == "Neg (loss)"

# 11f. _merge_us_fundamentals resets stale ratios to N/A and tags US banks consistently
us_bank_f = rpi._merge_us_fundamentals("JPM", "JPMorgan Chase", "Banking", "A", {"pe": "99x", "opm": "55%", "roce": "40%"}, {"pe": 13.5, "roe": 16.0, "roce": 6.2})
assert us_bank_f["opm"] == "N/A" and us_bank_f["de"] == "Bank" and us_bank_f["roce"] == "6.2%*", f"US bank merge mismatch: {us_bank_f}"

# 11g. metrics.atr14 & swing_levels handle uncleaned candles with None/NaN cleanly, and bank list includes small finance banks
dirty_c = [{"date": "2026-12-01", "open": 100, "high": 105, "low": 98, "close": 102}, {"date": "2026-12-02", "open": None, "high": None, "low": None, "close": None}, {"date": "2026-12-03", "open": 102, "high": 108, "low": 100, "close": 106}]
assert mt.atr14(dirty_c) > 0
sup_d, res_d, lo_d, hi_d = mt.swing_levels(dirty_c, 104, 4.0)
assert lo_d == 98.0 and hi_d == 108.0

# 11h. sync_tech_with_live_ltp enforces 0.72 split ratio, 4-dec refC precision, and 15% max-SL cap
t_split = pe_mod.sync_tech_with_live_ltp({"s1": 95, "s2": 85, "sl": 90, "refC1M": 100.1234, "hi52": 120, "lo52": 80, "atr": 4}, 67.0, old_close=100.0, new_prev_close=66.67)
assert abs(t_split["hi52"] - 80.0) < 0.05 and abs(t_split["s1"] - 63.34) < 0.1 and t_split["refC1M"] == round(100.1234 * 0.6667, 4), f"0.72 split threshold / 4-dec failed: {t_split}"
t_slcap = pe_mod.sync_tech_with_live_ltp({"s1": 70, "s2": 60, "sl": 65, "atr": 4}, 100.0)
assert (100.0 - t_slcap["sl"]) / 100.0 <= 0.1501, f"sync_tech_with_live_ltp must cap SL distance at 15%: {t_slcap}"

print("PY_IND_FIX_OK")
`;
    const out = execFileSync('python3', ['-c', py], { cwd: ROOT, encoding: 'utf8' });
    assert.ok(out.includes('PY_IND_FIX_OK'));
  });

  it('Phase 2 Python ETL regressions: _sanitize_login_url, safe_json_dumps NaN/Inf in index stores, HAL+HAL.US dedup, parse_num parens/leading-dot, trend=0 preservation, and NBIS NPM parity', () => {
    const py = `
import json, os, tempfile
import db as pydb
import csv_import
import index_sync_common as isc
import nifty_sync_store as nss
import us_sync_store as uss
import sync_user_portfolio as sup
import portfolio_rebuild as pr
import portfolio_enrichment as pe
import refresh_portfolio_indicators as rpi

# 1. _sanitize_login_url rejects bad hosts, cross-broker hosts, non-443/malformed ports, and @ userinfo
assert sup._sanitize_login_url("https://kite.zerodha.com/connect/login?v=3", broker_id="zerodha") == "https://kite.zerodha.com/connect/login?v=3"
assert sup._sanitize_login_url("https://kite.zerodha.com:443/connect/login", broker_id="zerodha") == "https://kite.zerodha.com:443/connect/login"
for bad_url in (
    "http://kite.zerodha.com/connect/login",
    "https://evil.example/connect/login",
    "https://groww.in/login",
    "https://kite.zerodha.com:8443/connect/login",
    "https://kite.zerodha.com:99999/connect/login",
    "https://kite.zerodha.com@evil.example/login",
    "https://user:pass@kite.zerodha.com/login",
    "https://kite.zerodha.com/login with space",
):
    assert sup._sanitize_login_url(bad_url, broker_id="zerodha") is None, f"Expected rejected login URL: {bad_url}"
assert sup._sanitize_login_url("https://kite.zerodha.com/login", broker_id="unknown_broker") is None

# 2. db.safe_json_dumps sanitizes/rejects NaN/Inf across nifty_sync_store and us_sync_store
def _reject_nonfinite(tok):
    raise ValueError(f"Non-RFC8259 JSON token: {tok}")

raw_safe = pydb.safe_json_dumps({"nan": float("nan"), "inf": [float("inf"), -float("inf"), 1.5]})
assert "NaN" not in raw_safe and "Infinity" not in raw_safe
assert json.loads(raw_safe, parse_constant=_reject_nonfinite) == {"nan": None, "inf": [None, None, 1.5]}

with tempfile.TemporaryDirectory() as td:
    idx_db = os.path.join(td, "p2_idx.db")
    conn = pydb.get_conn(idx_db)
    try:
        nss.persist_nifty_full_sync(
            conn,
            {"NANTEST": {"name": "NaN Co", "isin": "INE000NAN001", "sector": "IT", "in_nifty50": 1, "in_nifty100": 1, "in_nifty500": 1}},
            {},
            {"NANTEST": {"lastPrice": 100.0, "pr1d": float("nan"), "pe": float("inf"), "mcapCr": float("nan")}},
            {"NANTEST": [{"date": "2026-12-20", "open": 100.0, "high": 102.0, "low": 99.0, "close": 101.0, "volume": float("nan")}]},
            {"NANTEST": {"close": 101.0, "prev": float("nan"), "open": float("inf"), "high": 102.0, "low": 99.0, "volume": float("nan")}},
            "2026-12-20",
        )
        in_row = conn.execute("SELECT score_breakdown_json, fundamentals_json, tech_json FROM index_stocks WHERE sym = 'NANTEST'").fetchone()
        assert in_row is not None
        for col in ("score_breakdown_json", "fundamentals_json", "tech_json"):
            json.loads(in_row[col], parse_constant=_reject_nonfinite)
        in_ch = conn.execute("SELECT series_json FROM index_charts WHERE sym = 'NANTEST'").fetchone()
        assert in_ch is not None
        json.loads(in_ch["series_json"], parse_constant=_reject_nonfinite)

        uss.persist_us_full_sync(
            conn,
            {"NANUS": {"name": "NaN US Co", "exch": "NASDAQ", "sector": "Technology", "industry": "Software", "in_nasdaq100": 1, "in_sp500": 1}},
            {"NANUS": {"ltp": 150.0, "chg": float("nan"), "pct": float("inf"), "mcap": float("nan"), "volume": float("inf")}},
            {},
            {"NANUS": ([{"date": "2026-12-20", "open": 148.0, "high": 152.0, "low": 147.0, "close": 150.0, "volume": float("nan")}], {"pe": float("nan"), "roe": float("inf")})},
        )
        us_row = conn.execute("SELECT score_breakdown_json, fundamentals_json, tech_json FROM us_index_stocks WHERE sym = 'NANUS'").fetchone()
        assert us_row is not None
        for col in ("score_breakdown_json", "fundamentals_json", "tech_json"):
            json.loads(us_row[col], parse_constant=_reject_nonfinite)
        us_ch = conn.execute("SELECT series_json FROM us_index_charts WHERE sym = 'NANUS'").fetchone()
        assert us_ch is not None
        json.loads(us_ch["series_json"], parse_constant=_reject_nonfinite)

        # 3. Colliding HAL (IN) + HAL.US (US) + bare HAL (US) deduplicate cleanly with zero SQLite UNIQUE crash
        pydb.ensure_user(conn, "eval_hal_user")
        conn.execute(
            """INSERT INTO broker_holdings (sub, broker_id, market, sym, name, exch, token, isin, currency, qty, avg, ltp, close, pnl)
               VALUES ('eval_hal_user', 'zerodha', 'IN', 'HAL', 'Hindustan Aeronautics', 'NSE', 0, '', 'INR', 10, 4000, 4500, 4450, 5000)"""
        )
        conn.execute(
            """INSERT INTO broker_holdings (sub, broker_id, market, sym, name, exch, token, isin, currency, qty, avg, ltp, close, pnl, avg_usd, ltp_usd, usd_inr)
               VALUES ('eval_hal_user', 'indmoney', 'US', 'HAL.US', 'Halliburton Co', 'NYSE', 0, '', 'USD', 2, 3010, 3182, 3150, 344, 35.0, 37.0, 86.0)"""
        )
        conn.execute(
            """INSERT INTO broker_holdings (sub, broker_id, market, sym, name, exch, token, isin, currency, qty, avg, ltp, close, pnl, avg_usd, ltp_usd, usd_inr)
               VALUES ('eval_hal_user', 'custom', 'US', 'HAL', 'Halliburton Co', 'NYSE', 0, '', 'USD', 3, 3096, 3225, 3150, 387, 36.0, 37.5, 86.0)"""
        )
        conn.commit()
        port_hal = pr.rebuild_user_portfolio(conn, "eval_hal_user", {})
        by_sym_hal = {h["sym"]: h for h in port_hal["holdings"]}
        assert set(by_sym_hal.keys()) == {"HAL", "HAL.US"}, f"Expected disambiguated HAL & HAL.US, got {by_sym_hal.keys()}"
        assert by_sym_hal["HAL"]["market"] == "IN" and by_sym_hal["HAL"]["qty"] == 10
        assert by_sym_hal["HAL.US"]["market"] == "US" and by_sym_hal["HAL.US"]["qty"] == 5

        # normalize_raw_holdings strips .US/.NS/.BO/-EQ while preserving -BE
        norm_suf = sup.normalize_raw_holdings([
            {"sym": "HAL.US", "exch": "NYSE", "qty": 1, "avg": 35, "ltp": 37},
            {"sym": "TCS.NS", "exch": "NSE", "qty": 1, "avg": 3500, "ltp": 3600},
            {"sym": "INFY-EQ", "exch": "NSE", "qty": 1, "avg": 1500, "ltp": 1600},
            {"sym": "MOREPENLAB-BE", "exch": "NSE", "qty": 1, "avg": 60, "ltp": 65},
        ], {}, usd_inr=86.0)
        assert [x["sym"] for x in norm_suf] == ["HAL", "TCS", "INFY", "MOREPENLAB-BE"]
    finally:
        conn.close()

# 4. parse_num & opt_float handle currency-before-parens, negative-inside-parens, and leading-dot decimals
assert csv_import.parse_num("₹(420.25)") == -420.25
assert csv_import.parse_num("(-420.25)") == -420.25
assert csv_import.parse_num("$(120.50)") == -120.5
assert csv_import.parse_num("Rs. (500)") == -500.0
assert csv_import.parse_num(".50") == 0.5
assert csv_import.parse_num("₹.50") == 0.5
assert isc.opt_float("₹(420.25)") == -420.25
assert isc.opt_float("(-420.25)") == -420.25
assert isc.opt_float(".50") == 0.5
assert isc.opt_float("₹.50") == 0.5

# 5. sync_tech_with_live_ltp preserves falsy trend=0 (and momentum=0, macd=0) instead of overwriting to 8/4
t_zero_sub = pe.sync_tech_with_live_ltp(
    {
        "s20": None, "s50": None, "s200": None,
        "hi52": 120.0, "lo52": 80.0, "s1": 90.0, "r1": 110.0, "sl": 88.0, "atr": 2.0,
        "techSub": {"trend": 0, "momentum": 0, "macd": 0, "returns": 0},
        "t_score": 0,
    },
    100.0,
)
assert t_zero_sub["techSub"]["trend"] == 0, f"trend=0 must not be overwritten to 8: {t_zero_sub['techSub']}"
assert t_zero_sub["techSub"]["momentum"] == 0 and t_zero_sub["techSub"]["macd"] == 0

# 6. NBIS US loss-maker NPM parity in refresh_portfolio_indicators._merge_us_fundamentals
nbis_merged = rpi._merge_us_fundamentals(
    "NBIS", "Nebius Group", "Technology", "B", {},
    {"pe": -1.0, "pb": 2.23, "roe": 1.5, "opm": -18.7, "npm": 5.7, "patLoss": True},
)
assert nbis_merged["pe"] == "Negative" and nbis_merged["npm"] == "N/A", f"NBIS loss-maker NPM parity failed: {nbis_merged}"

# 7. Loss-maker positive PAT growth suppression & distorted (*) P/E operating-loss growth guard
import index_sync_pipeline as isp
import metrics
in_loss_m = rpi._merge_in_fundamentals(
    "TTML", "Tata Teleservices", "Telecom", "C", {},
    {"pe": -15.0, "patGrowth": 72.0, "revGrowth": -1.0}, {}, {},
)
assert in_loss_m["pe"] == "Negative" and in_loss_m["patGrowth"] == "Loss", f"IN loss-maker must suppress +PAT growth: {in_loss_m}"
us_loss_m = rpi._merge_us_fundamentals(
    "LITE", "Lumentum", "Technology", "B", {},
    {"pe": -1.0, "pb": 12.5, "roe": -245.8, "npm": -175.8, "patGrowth": 6980.0},
)
assert us_loss_m["pe"] == "Negative" and us_loss_m["patGrowth"] == "Loss", f"US loss-maker must suppress +PAT growth: {us_loss_m}"
nifty_loss = isp.build_nifty_fund_dict(
    {"sym": "IDEA", "name": "Vodafone Idea", "sector": "Telecom", "in_nifty500": 1},
    {"pe": -5.0, "patGrowth": 12.0, "revGrowth": 3.0}, "B",
)
assert nifty_loss["pe"] == "Neg (loss)" and nifty_loss["patGrowth"] == "Loss" and "earnings growth" not in nifty_loss["bull"].lower()
us_idx_loss = isp.build_us_fund_dict(
    {"sym": "DOW", "name": "Dow Inc", "sector": "Materials", "in_sp500": 1},
    {"pe": -1.0, "patGrowth": 675.0, "revGrowth": 13.0}, 18e9, "B",
)
assert us_idx_loss["pe"] == "Neg (loss)" and us_idx_loss["patGrowth"] == "Loss"
etf_m = rpi._merge_in_fundamentals("GOLDBEES", "Gold ETF", "Commodity", "D", {"pe": "ETF"}, {}, {}, {})
assert etf_m["npm"] == "N/A", f"ETF must default missing npm to N/A: {etf_m}"

_, _, _, _, sb_loss_pg, _ = metrics.score_stock(
    {"sym": "LOSSG", "tier": "C"}, {"t_score": 10},
    {"pe": "Neg (loss)", "revGrowth": "-1.0%", "patGrowth": "+72.0%"},
)
assert sb_loss_pg["growth"] == 0, f"Loss-maker +PAT growth must score 0 growth pts, got {sb_loss_pg}"
_, _, _, _, sb_kiri_pg, _ = metrics.score_stock(
    {"sym": "KIRIINDUS", "tier": "B"}, {"t_score": 20},
    {"pe": "4.1x*", "pb": "0.45x", "roe": "-9.1%", "opm": "-17.0%", "revGrowth": "+30.0%", "patGrowth": "+524.0%"},
)
assert sb_kiri_pg["growth"] == 5, f"Distorted * P/E with op loss must cap growth to revenue-only (5/10), got {sb_kiri_pg}"

# 8. Phase A+B: Bad-Data Quarantine Circuit Breaker & Live DB Indicator Integrity Gate
import canonical_indicators as ci
import audit_indicators as ai

prev_good_f = {"pe": "18.5x", "pb": "2.40x", "roe": "19.2%", "roce": "22.1%", "opm": "24.5%", "npm": "16.0%", "revGrowth": "+14.0%", "patGrowth": "+18.0%", "de": "0.15"}
prev_good_t = {"bars": 250, "rsi": 56.0, "s50": 100.0, "s200": 90.0, "lastDate": "2026-12-24"}
wiped_f = {"pe": "N/A", "pb": "N/A", "roe": "N/A", "roce": "N/A", "opm": "N/A", "npm": "N/A", "revGrowth": "N/A", "patGrowth": "N/A", "de": "N/A"}
short_t = {"bars": 4, "rsi": None}
safe_f, safe_t, q_flags = ci.validate_candidate_update(prev_good_f, prev_good_t, wiped_f, short_t, tier="A")
assert "QUARANTINED_NA_WIPEOUT" in q_flags and safe_f["pe"] == "18.5x", f"Quarantine must block mass N/A wipeout: {q_flags}, {safe_f}"
assert "QUARANTINED_SHORT_SERIES" in q_flags and safe_t["bars"] == 250, f"Quarantine must block short OHLCV overwrite: {q_flags}, {safe_t}"

# Impossible physical bounds quarantine (OPM >100%, Div Yield >40%, Promoter >100%) while allowing valid 97.7% holding-co OPM
bad_bounds_f = dict(prev_good_f, opm="155.0%", divYield="85.0%", promoter="125.0%")
sb_f, _, sb_flags = ci.validate_candidate_update(prev_good_f, prev_good_t, bad_bounds_f, prev_good_t, tier="A")
assert "QUARANTINED_IMPOSSIBLE_BOUNDS" in sb_flags and sb_f["opm"] == "24.5%" and sb_f["divYield"] == "N/A", f"Impossible bounds not quarantined: {sb_flags}, {sb_f}"
valid_hld_f = dict(prev_good_f, opm="97.7%", divYield="15.3%")
vh_f, _, vh_flags = ci.validate_candidate_update(prev_good_f, prev_good_t, valid_hld_f, prev_good_t, tier="A")
assert "QUARANTINED_IMPOSSIBLE_BOUNDS" not in vh_flags and vh_f["opm"] == "97.7%", f"Valid 97.7% holding-co OPM falsely quarantined: {vh_flags}"

# Multi-ratio >=5x scale-jump quarantine without matching price move
scaled_f = dict(prev_good_f, pe="185.0x", pb="24.0x", roe="192.0%")
sj_f, _, sj_flags = ci.validate_candidate_update(prev_good_f, prev_good_t, scaled_f, prev_good_t, tier="A", prev_ltp=100.0, next_ltp=102.0)
assert "QUARANTINED_SCALE_JUMP" in sj_flags and sj_f["pe"] == "18.5x" and sj_f["pb"] == "2.40x", f"Multi-ratio scale jump not quarantined: {sj_flags}, {sj_f}"

# Verify audit_indicators catches injected corruption + unadjusted split cliff (Gate 7) while tolerating volatile biotech move
with tempfile.TemporaryDirectory() as td_aud:
    bad_db = os.path.join(td_aud, "bad_aud.db")
    bc = pydb.get_conn(bad_db)
    try:
        ci.upsert_canonical_records(bc, [{
            "market": "IN", "sym": "BADTEST", "exch": "NSE", "name": "Bad Test Ltd", "sector": "IT", "tier": "B",
            "ltp": 100.0, "close": 100.0, "fund_score": 20.0, "tech_score": 20.0, "score": 99.0, "signal": "Strong Buy",
            "score_breakdown": {"fundamental": {"valuation": 5}},
            "fundamentals": {"pe": "Neg (loss)", "pb": "1.0x", "patGrowth": "+80.0%"},
            "tech": {"bars": 50, "rsi": 50.0, "lastDate": "2026-12-24"},
        }])
        # Corrupt raw stored row directly to verify gate detection
        bc.execute("UPDATE market_instruments SET fundamentals_json = ?, score = 99 WHERE sym = 'BADTEST'", (json.dumps({"pe": "Neg (loss)", "patGrowth": "+80.0%", "opm": "140.0%"}),))
        # Inject an unadjusted 2:1 forward stock split cliff (1000 -> 500, low intraday range) into index_charts
        split_ser = [
            ["2026-12-18", 1000.0, 990.0, 1020.0, 960.0, 995.0, 1010.0, 990.0],
            ["2026-12-19", 1005.0, 992.0, 1020.0, 960.0, 1000.0, 1012.0, 998.0],
            ["2026-12-20", 1002.0, 994.0, 1020.0, 960.0, 1004.0, 1008.0, 996.0],
            ["2026-12-21", 501.0, 800.0, 900.0, 700.0, 500.0, 508.0, 496.0],
            ["2026-12-22", 505.0, 750.0, 900.0, 650.0, 502.0, 510.0, 499.0],
        ]
        # Inject a legitimate high-volatility biotech breakout (+177%, 54% intraday range) into us_index_charts -> must NOT false-fail
        biotech_ser = [
            ["2026-08-14", 63.3, 60.0, 65.0, 55.0, 62.9, 63.8, 60.8],
            ["2026-08-17", 64.5, 61.0, 65.0, 55.0, 64.8, 65.5, 62.9],
            ["2026-08-18", 63.0, 61.4, 65.4, 51.4, 63.0, 64.5, 62.1],
            ["2026-08-19", 174.4, 63.9, 115.2, 13.2, 116.0, 176.7, 114.5],
            ["2026-08-20", 133.3, 65.6, 127.1, 8.9, 150.1, 155.0, 128.6],
        ]
        bc.execute("INSERT INTO index_charts (sym, series_json) VALUES ('SPLITCLIFF', ?)", (json.dumps(split_ser),))
        bc.execute("INSERT INTO us_index_charts (sym, series_json) VALUES ('BIOTECHGAP', ?)", (json.dumps(biotech_ser),))
        bc.commit()
        bad_rep = ai.run_indicator_audit(bc)
        split_chk = next(c for c in bad_rep["checks"] if c["id"] == "chart_split_continuity")
        assert bad_rep["anomalyCount"] >= 4, f"Audit gate must catch score, accounting, bounds, and split cliff: {bad_rep}"
        assert split_chk["passed"] is False and split_chk["issueCount"] == 1 and "SPLITCLIFF" in split_chk["issues"][0], f"Gate 7 split detection failed: {split_chk}"
        assert bad_rep["flagCounts"].get("EXTREME_SESSION_MOVE", 0) == 1, f"Volatile biotech move should be logged as advisory, not split failure: {bad_rep['flagCounts']}"
    finally:
        bc.close()

# 9. Kite Connect official split-adjusted daily candles (--kite-daily-file) -> tech_source='kite' + exact cross-table parity
import subprocess as _sp, sys as _sys
help_out = _sp.run([_sys.executable, "refresh_portfolio_indicators.py", "--help"], capture_output=True, text=True, check=True).stdout
assert "--kite-daily-file" in help_out, "CLI must expose --kite-daily-file"

with tempfile.TemporaryDirectory() as td_kite:
    k_db = os.path.join(td_kite, "kite_daily.db")
    k_file = os.path.join(td_kite, "kite_daily.json")
    kc = pydb.get_conn(k_db)
    try:
        pydb.ensure_user(kc, "admin_local")
        kite_bars = [
            {
                "date": f"2026-{(i // 28) + 1:02d}-{(i % 28) + 1:02d}",
                "open": round(1000.0 + i * 2.0, 2),
                "high": round(1012.0 + i * 2.0, 2),
                "low": round(992.0 + i * 2.0, 2),
                "close": round(1005.0 + i * 2.0, 2),
                "volume": 250000 + i * 1000,
            }
            for i in range(60)
        ]
        last_close = kite_bars[-1]["close"]
        with open(k_file, "w", encoding="utf-8") as kf:
            json.dump({"KITETEST": kite_bars}, kf)
        loaded_k = rpi._load_kite_daily_file(k_file)
        assert "KITETEST" in loaded_k and len(loaded_k["KITETEST"]) == 60
        base_f = {"pe": "18.5x", "pb": "2.40x", "roe": "19.2%", "roce": "22.1%", "opm": "24.5%", "npm": "16.0%", "revGrowth": "+14.0%", "patGrowth": "+18.0%", "de": "0.15", "tier": "A"}
        pydb.save_portfolio(kc, "admin_local", {
            "asOf": kite_bars[-1]["date"], "cash": 0, "summary": {"count": 1}, "sectors": [],
            "holdings": [{
                "sym": "KITETEST", "name": "Kite Test Co", "exch": "NSE", "market": "IN",
                "qty": 5, "avg": 1000.0, "ltp": last_close, "close": last_close,
                "inv": 5000.0, "cur": 5 * last_close, "pnl": 0, "pnlPct": 0, "tier": "A", "sector": "IT",
                "fundamentals": base_f, "tech": {"bars": 10, "rsi": 40.0, "lastDate": "2026-01-05"},
            }],
        })
        kc.execute(
            "INSERT INTO index_stocks (sym, name, exch, sector, in_nifty50, in_nifty100, in_nifty500, ltp, tech_json, fundamentals_json) VALUES ('KITETEST', 'Kite Test Co', 'NSE', 'IT', 1, 1, 1, ?, ?, ?)",
            (last_close, json.dumps({"bars": 10, "rsi": 40.0, "lastDate": "2026-01-05"}), json.dumps(base_f)),
        )
        kc.commit()

        k_res = rpi.refresh_user_holdings(
            kc, "admin_local", market="IN", write_shared_cache=False,
            allow_user_propagation=False,
            shared_feeds={"has_tt": True, "tt_map": {}, "has_bhav": True, "bhav_candles": {}, "kite_daily_candles": loaded_k},
            prefer_local_index=True,
        )
        assert k_res["ok"] is True and k_res["kiteDailyUsed"] == 1, f"Expected kiteDailyUsed=1: {k_res}"

        mi = kc.execute("SELECT tech_source, score, tech_json FROM market_instruments WHERE market='IN' AND sym='KITETEST'").fetchone()
        idx_r = kc.execute("SELECT score, tech_json FROM index_stocks WHERE sym='KITETEST'").fetchone()
        h_r = kc.execute("SELECT score, tech_json FROM holdings WHERE sub='admin_local' AND sym='KITETEST'").fetchone()
        assert mi is not None and mi["tech_source"] == "kite", f"Expected canonical tech_source='kite', got {dict(mi) if mi else None}"
        assert json.loads(h_r["tech_json"]).get("techSource") == "kite" and json.loads(idx_r["tech_json"]).get("techSource") == "kite"
        assert h_r["score"] == idx_r["score"] == mi["score"], f"Kite 1D cross-table score drift: h={h_r['score']} idx={idx_r['score']} canon={mi['score']}"
        k_aud = ai.run_indicator_audit(kc)
        assert k_aud["status"] == "verified" and k_aud["anomalyCount"] == 0, f"Kite 1D audit failed: {k_aud['checks']}"
    finally:
        kc.close()

# 10. Wave F regressions: portfolio_indicator_feeds strict date dedup & -BE fallback, _scale_tech_to_usd full keys,
#     0% (Prof.) promoter preservation, <50-bar quarantine vs >=200 Kite history, excluded.ltp > 0 upsert guard, corrupt JSON audit detection
import portfolio_indicator_feeds as pif

with tempfile.TemporaryDirectory() as td_wf:
    kf_wf = os.path.join(td_wf, "kite_wf.json")
    raw_wf_bars = [
        {"date": f"2026-01-{(i % 28) + 1:02d}" if i < 28 else f"2026-02-{(i - 27):02d}", "open": 100 + i, "high": 105 + i, "low": 98 + i, "close": 102 + i, "volume": 1000}
        for i in range(30)
    ]
    raw_wf_bars.append({"date": "2026-01-01", "open": 100, "high": 108, "low": 99, "close": 107, "volume": 2500})  # duplicate date -> latest wins
    raw_wf_bars.append({"date": "bad-date", "open": 100, "high": 105, "low": 98, "close": 102, "volume": 1000})  # invalid date -> dropped
    with open(kf_wf, "w", encoding="utf-8") as fwf:
        json.dump({"DEMO-BE": raw_wf_bars}, fwf)
    loaded_wf = pif.load_kite_daily_file(kf_wf)
    assert "DEMO-BE" in loaded_wf and len(loaded_wf["DEMO-BE"]) == 30, f"Expected 30 deduplicated bars: {len(loaded_wf.get('DEMO-BE', []))}"
    assert loaded_wf["DEMO-BE"][0]["close"] == 107.0, "Duplicate date must keep latest bar"
    assert len(pif.get_kite_bars(loaded_wf, "DEMO")) == 30, "get_kite_bars must fall back symmetrically to -BE key"
    assert len(pif.get_kite_bars(loaded_wf, "DEMO-BE")) == 30

    scaled_usd = ci._scale_tech_to_usd({"s50": 8600.0, "ichiSpanTop": 8600.0, "hh14": 4300.0, "refC1M": 8600.0, "macd": -86.0, "rsi": 55.0}, 86.0)
    assert scaled_usd["ichiSpanTop"] == 100.0 and scaled_usd["hh14"] == 50.0 and scaled_usd["refC1M"] == 100.0 and scaled_usd["macd"] == -1.0 and scaled_usd["rsi"] == 55.0

    prof_f = {"pe": "18.0x", "pb": "2.1x", "roe": "16.0%", "promoter": "0% (Prof.)"}
    san_prof = ci.sanitize_fundamentals_invariants(prof_f, tier="A")
    assert san_prof["promoter"] == "0% (Prof.)", f"0% (Prof.) promoter string must be preserved: {san_prof}"

    # Short-series <50 bar overwrite vs 220-bar Kite history must be quarantined
    _, q_tech_wf, q_flags_wf = ci.validate_candidate_update(
        prev_good_f, {"bars": 220, "rsi": 55.0, "s50": 100.0, "techSource": "kite"},
        prev_good_f, {"bars": 35, "rsi": 42.0, "s50": 95.0, "techSource": "bhavcopy"},
        tier="A",
    )
    assert "QUARANTINED_SHORT_SERIES" in q_flags_wf and q_tech_wf["bars"] == 220

    # Upsert must preserve positive existing LTP when a 0-LTP record arrives, and audit_indicators catches corrupt JSON
    wf_db = os.path.join(td_wf, "wf.db")
    wfc = pydb.get_conn(wf_db)
    try:
        ci.upsert_canonical_records(wfc, [{
            "market": "IN", "sym": "LTPKEEP", "exch": "NSE", "name": "LTP Keep Ltd", "sector": "IT", "tier": "A",
            "ltp": 500.0, "close": 495.0, "fund_score": 35.0, "tech_score": 25.0, "score": 60.0, "signal": "Buy",
            "score_breakdown": {"fundamental": {"valuation": 10, "profitability": 15, "growth": 5, "balanceSheet": 5, "income": 0}},
            "fundamentals": prev_good_f, "tech": prev_good_t,
        }])
        ci.upsert_canonical_records(wfc, [{
            "market": "IN", "sym": "LTPKEEP", "exch": "NSE", "name": "LTP Keep Ltd", "sector": "IT", "tier": "A",
            "ltp": 0.0, "close": 0.0, "fund_score": 35.0, "tech_score": 25.0, "score": 60.0, "signal": "Buy",
            "score_breakdown": {"fundamental": {"valuation": 10, "profitability": 15, "growth": 5, "balanceSheet": 5, "income": 0}},
            "fundamentals": prev_good_f, "tech": prev_good_t,
        }])
        ltp_row = wfc.execute("SELECT ltp, close FROM market_instruments WHERE market='IN' AND sym='LTPKEEP'").fetchone()
        assert ltp_row["ltp"] == 500.0 and ltp_row["close"] == 495.0, f"0-LTP upsert must not wipe positive LTP: {dict(ltp_row)}"

        wfc.execute("UPDATE market_instruments SET fundamentals_json = '{corrupt-json' WHERE market='IN' AND sym='LTPKEEP'")
        wfc.commit()
        corrupt_rep = ai.run_indicator_audit(wfc)
        assert corrupt_rep["anomalyCount"] >= 1, f"Audit must detect corrupt fundamentals_json: {corrupt_rep}"
    finally:
        wfc.close()

    # 11. Pass 2 Python regressions: NaN/Inf scaler guards, score_breakdown rescore, same-bar-count backfill,
    #     lotSize=1e25 OverflowError guard, pe=0/patLoss NPM guard, quarantined short-series chart preservation, --status syncing
    import portfolio_enrichment as pe_p2
    import portfolio_indicator_merge as pim_p2
    assert pe_p2.scale_tech_prices({"s50": 100.0, "macd": -5.0}, float("nan"))["s50"] == 100.0
    assert pe_p2.scale_tech_prices({"s50": 100.0}, float("inf"))["s50"] == 100.0
    assert pe_p2.scale_series_prices([["2026-12-24", 100.0, 99.0]], float("nan"))[0][1] == 100.0
    assert ci._scale_tech_to_usd({"s50": 100.0}, float("nan"))["s50"] == 100.0

    import save_ipos as si_p2
    big_ipo_row = si_p2.build_ipo_row({"id": "ipo_big_p2", "name": "Huge Lot Co", "lotSize": "1e25"})
    assert big_ipo_row is not None and big_ipo_row[13] is None, f"1e25 lotSize must return None, not bigint overflow: {big_ipo_row}"

    us_zero_pe = pim_p2._merge_us_fundamentals("ZPE", "Zero PE Co", "Tech", "B", {}, {"pe": 0.0, "npm": 42.0, "roe": -10.0})
    assert us_zero_pe["pe"] == "Negative" and us_zero_pe["npm"] == "N/A", f"pe==0 must be treated as loss-maker: {us_zero_pe}"
    us_pat_loss = pim_p2._merge_us_fundamentals("PLOSS", "Pat Loss Co", "Tech", "B", {}, {"patLoss": True, "npm": 35.0, "roe": -5.0})
    assert us_pat_loss["pe"] == "Negative" and us_pat_loss["npm"] == "N/A", f"patLoss must guard stale positive NPM: {us_pat_loss}"

    p2_db = os.path.join(td_wf, "p2_reg.db")
    p2c = pydb.get_conn(p2_db)
    try:
        # Empty score_breakdown["fundamental"] must trigger rescore in upsert_canonical_records
        ci.upsert_canonical_records(p2c, [{
            "market": "IN", "sym": "EMPTYBD", "exch": "NSE", "name": "Empty BD Ltd", "sector": "IT", "tier": "A",
            "ltp": 500.0, "close": 495.0, "fund_score": 30.0, "tech_score": 20.0, "score": 50.0, "signal": "Hold",
            "score_breakdown": {"fundamental": {}, "technical": {}},
            "fundamentals": prev_good_f, "tech": prev_good_t,
        }])
        ebd_row = p2c.execute("SELECT score_breakdown_json FROM market_instruments WHERE market='IN' AND sym='EMPTYBD'").fetchone()
        assert bool(json.loads(ebd_row["score_breakdown_json"]).get("fundamental")), "upsert_canonical_records must populate empty fundamental breakdown"

        # Same-bar-count fresher canonical tech must propagate onto holdings during backfill
        pydb.ensure_user(p2c, "admin_local")
        p2c.execute(
            "INSERT INTO index_stocks (sym, name, exch, sector, in_nifty50, in_nifty100, in_nifty500, ltp, fund_score, tech_score, score, signal, score_breakdown_json, fundamentals_json, tech_json) VALUES ('SAMEBAR', 'Same Bar', 'NSE', 'IT', 1, 1, 1, 200, 35, 25, 60, 'Buy', ?, ?, ?)",
            (json.dumps({"fundamental": {"valuation": 10, "profitability": 15, "growth": 5, "balanceSheet": 5, "income": 0}}), json.dumps(prev_good_f), json.dumps({"bars": 250, "rsi": 62.5, "s50": 190.0, "lastDate": "2026-12-25"})),
        )
        pydb.save_portfolio(p2c, "admin_local", {
            "asOf": "2026-12-24", "cash": 0, "summary": {"count": 1}, "sectors": [],
            "holdings": [{
                "sym": "SAMEBAR", "name": "Same Bar", "exch": "NSE", "market": "IN", "qty": 10, "avg": 180, "ltp": 200, "close": 198,
                "inv": 1800, "cur": 2000, "pnl": 200, "pnlPct": 11.1, "tier": "A", "sector": "IT",
                "fundamentals": prev_good_f, "tech": {"bars": 250, "rsi": 48.0, "s50": 185.0, "lastDate": "2026-12-24"},
            }],
        })
        p2c.commit()
        ci.backfill_canonical_from_db(p2c)
        sb_h_tech = json.loads(p2c.execute("SELECT tech_json FROM holdings WHERE sub='admin_local' AND sym='SAMEBAR'").fetchone()["tech_json"])
        assert sb_h_tech["lastDate"] == "2026-12-25" and sb_h_tech["rsi"] == 62.5, f"Same-bar-count fresher canonical tech must update holding: {sb_h_tech}"

        # Quarantined short-series (<50 bars vs 250-bar existing holding) must preserve existing user_charts
        good_ser = [["2026-12-20", 200.0, 195.0, 205.0, 190.0, 198.0, 202.0, 197.0]] * 250
        p2c.execute("INSERT OR REPLACE INTO user_charts (sub, sym, market, series_json) VALUES ('admin_local', 'SAMEBAR', 'IN', ?)", (json.dumps(good_ser),))
        p2c.commit()
        short_kite = [{"date": f"2026-11-{(i % 28) + 1:02d}" if i < 28 else f"2026-12-{(i - 27):02d}", "open": 200, "high": 205, "low": 195, "close": 201, "volume": 5000} for i in range(30)]
        rpi.refresh_user_holdings(
            p2c, "admin_local", market="IN", write_shared_cache=False, allow_user_propagation=False,
            shared_feeds={"has_tt": True, "tt_map": {}, "has_bhav": True, "bhav_candles": {}, "kite_daily_candles": {"SAMEBAR": short_kite}},
            prefer_local_index=False,
        )
        preserved_ser = json.loads(p2c.execute("SELECT series_json FROM user_charts WHERE sub='admin_local' AND sym='SAMEBAR'").fetchone()["series_json"])
        assert len(preserved_ser) == 250, f"Quarantined short OHLCV must not clobber 250-bar user_charts, got {len(preserved_ser)}"
    finally:
        p2c.close()

    # sync_user_portfolio.py --status syncing must exit 0 and persist status='syncing'
    sync_db = os.path.join(td_wf, "sync_p2.db")
    _sp.run([_sys.executable, "sync_user_portfolio.py", "--user-sub", "eval_sync_p2", "--broker", "zerodha", "--status", "syncing", "--db", sync_db], capture_output=True, text=True, check=True)
    sc_conn = pydb.get_conn(sync_db)
    try:
        sb_r = sc_conn.execute("SELECT status FROM user_brokers WHERE sub='eval_sync_p2' AND broker_id='zerodha'").fetchone()
        assert sb_r is not None and sb_r["status"] == "syncing"
    finally:
        sc_conn.close()

    # 12. Pass 3 Python regressions: Kite non-index holding preservation, as_of_date quarantine guard,
    #     multi-user stub protection in backfill, Gate 2 index-vs-canonical parity, Gate 3/6 non-tier-D ETF, close_date=NULL IPO listing
    p3_db = os.path.join(td_wf, "p3_reg.db")
    p3c = pydb.get_conn(p3_db)
    try:
        pydb.ensure_user(p3c, "a_stub_user")
        pydb.ensure_user(p3c, "z_rich_user")
        pydb.save_portfolio(p3c, "a_stub_user", {
            "asOf": "2026-12-24", "cash": 0, "summary": {"count": 1}, "sectors": [],
            "holdings": [{
                "sym": "SMALLP3", "name": "Small P3 Ltd", "exch": "NSE", "market": "IN", "qty": 1, "avg": 100, "ltp": 110, "close": 108,
                "inv": 100, "cur": 110, "pnl": 10, "pnlPct": 10.0, "tier": "B", "sector": "IT",
                "fundamentals": {"pe": "N/A", "pb": "N/A"}, "tech": {"bars": 0},
            }],
        })
        kite_good_t = {"bars": 250, "rsi": 58.0, "s50": 105.0, "s200": 95.0, "adx": 24.0, "t_score": 28, "techSource": "kite", "lastDate": "2026-12-24"}
        pydb.save_portfolio(p3c, "z_rich_user", {
            "asOf": "2026-12-24", "cash": 0, "summary": {"count": 1}, "sectors": [],
            "holdings": [{
                "sym": "SMALLP3", "name": "Small P3 Ltd", "exch": "NSE", "market": "IN", "qty": 10, "avg": 100, "ltp": 110, "close": 108,
                "inv": 1000, "cur": 1100, "pnl": 100, "pnlPct": 10.0, "tier": "B", "sector": "IT",
                "fundamentals": prev_good_f, "tech": kite_good_t,
            }],
        })
        p3c.commit()
        ci.backfill_canonical_from_db(p3c)
        c_p3 = p3c.execute("SELECT tech_source, fundamentals_json, as_of_date FROM market_instruments WHERE market='IN' AND sym='SMALLP3'").fetchone()
        assert c_p3["tech_source"] == "kite" and json.loads(c_p3["fundamentals_json"])["pe"] == "18.5x", f"Stub user must not wipe enriched user in backfill: {dict(c_p3)}"

        # Quarantined/Kite-protected upsert must NOT overwrite as_of_date with rejected rec['as_of_date']
        ci.upsert_canonical_records(p3c, [{
            "market": "IN", "sym": "SMALLP3", "exch": "NSE", "name": "Small P3 Ltd", "sector": "IT", "tier": "B",
            "ltp": 110.0, "close": 108.0, "as_of_date": "2026-12-30", "tech_source": "bhavcopy", "fund_source": "screener",
            "fundamentals": prev_good_f, "tech": {"bars": 250, "rsi": 20.0, "s50": 100.0, "lastDate": "2026-12-30"},
        }])
        c_p3_after = p3c.execute("SELECT tech_source, as_of_date FROM market_instruments WHERE market='IN' AND sym='SMALLP3'").fetchone()
        assert c_p3_after["tech_source"] == "kite" and c_p3_after["as_of_date"] == "2026-12-24", f"Kite-protected canonical must preserve as_of_date: {dict(c_p3_after)}"

        # Refreshing z_rich_user with Bhavcopy when Kite is inactive must preserve Kite >=200-bar technicals
        bhav_250 = [{"date": f"2026-01-{(i % 28) + 1:02d}", "open": 100 + i * 0.1, "high": 102 + i * 0.1, "low": 99 + i * 0.1, "close": 101 + i * 0.1, "volume": 5000} for i in range(250)]
        rpi.refresh_user_holdings(
            p3c, "z_rich_user", market="IN", write_shared_cache=False, allow_user_propagation=False,
            shared_feeds={"has_tt": True, "tt_map": {}, "has_bhav": True, "bhav_candles": {"SMALLP3": bhav_250}, "kite_daily_candles": {}},
            prefer_local_index=False,
        )
        z_t = json.loads(p3c.execute("SELECT tech_json FROM holdings WHERE sub='z_rich_user' AND sym='SMALLP3'").fetchone()["tech_json"])
        assert z_t.get("techSource") == "kite", f"Non-index Kite holding must not downgrade to Bhavcopy: {z_t}"

        # Non-tier-D ETF (pe='ETF', tier='B') must pass Gate 3 and Gate 6
        etf_f_sc, etf_t_sc, etf_tot, etf_sig, etf_f_sub, etf_rsn = metrics.score_stock(
            {"sym": "QQQ", "market": "US", "tier": "B", "sector": "ETF", "name": "Invesco QQQ"},
            {"bars": 250, "rsi": 55.0, "t_score": 25, "lastDate": "2026-12-24"},
            {"pe": "ETF", "pb": "N/A", "roe": "N/A"},
        )
        ci.upsert_canonical_records(p3c, [{
            "market": "US", "sym": "QQQ", "exch": "NASDAQ", "name": "Invesco QQQ", "sector": "ETF", "tier": "B",
            "ltp": 520.0, "close": 518.0, "fund_score": etf_f_sc, "tech_score": etf_t_sc, "score": etf_tot,
            "signal": etf_sig, "signal_reason": etf_rsn,
            "score_breakdown": {"fundamental": etf_f_sub, "technical": {}},
            "fundamentals": {"pe": "ETF", "pb": "N/A", "roe": "N/A"},
            "tech": {"bars": 250, "rsi": 55.0, "t_score": 25, "lastDate": "2026-12-24"},
        }])
        p3_rep = ai.run_indicator_audit(p3c)
        g3_qqq = [x for x in p3_rep["checks"][2]["issues"] if "QQQ" in x]
        g6_qqq = [x for x in p3_rep["checks"][5]["issues"] if "QQQ" in x]
        assert not g3_qqq and not g6_qqq, f"Non-tier-D ETF with pe=ETF must pass Gate 3 & 6: {g3_qqq} {g6_qqq}"

        # save_ipos transition_and_prune_ipos must mark close_date IS NULL past-listing_date IPOs as 'listed'
        p3c.execute(
            "INSERT INTO ipos (id, name, market, status, open_date, close_date, listing_date) VALUES ('us_ipo_p3', 'US NullClose Co', 'US', 'open', '2026-12-01', NULL, '2026-12-10')"
        )
        si_p2.transition_and_prune_ipos(p3c, retention_days=60)
        p3c.commit()
        ipo_st = p3c.execute("SELECT status FROM ipos WHERE id='us_ipo_p3'").fetchone()["status"]
        assert ipo_st == "listed", f"close_date IS NULL IPO past listing_date must transition to listed, got {ipo_st}"

        # 13. Pass 4 Python regressions:
        # (a) non-tier-D ETF (pe='ETF') preserved by _merge_in_fundamentals / _merge_us_fundamentals & upsert_canonical_records
        import portfolio_indicator_merge as pim
        m_in_etf = pim._merge_in_fundamentals("ETF4", "ETF Four", "ETF", "B", {"pe": "ETF", "pb": "ETF"}, {"pe": 25.0}, {}, {"_hasScreener": True, "pe": 30.0})
        assert m_in_etf["pe"] == "ETF" and m_in_etf["npm"] == "N/A", f"_merge_in_fundamentals must preserve pe=ETF for non-tier-D ETF: {m_in_etf}"
        m_us_etf = pim._merge_us_fundamentals("QQQ4", "QQQ Four", "ETF", "B", {"pe": "ETF", "pb": "ETF"}, {"pe": 32.0, "pb": 8.0})
        assert m_us_etf["pe"] == "ETF" and m_us_etf["npm"] == "N/A", f"_merge_us_fundamentals must preserve pe=ETF for non-tier-D ETF: {m_us_etf}"

        # (b) backfill_canonical_from_db adopts same-bar-count updated t_score on holdings
        pydb.save_portfolio(p3c, "z_rich_user", {
            "asOf": "2026-12-24", "cash": 0, "summary": {"count": 1}, "sectors": [],
            "holdings": [{
                "sym": "TSCOREP4", "name": "TScore P4", "exch": "NSE", "market": "IN", "qty": 10, "avg": 100, "ltp": 110, "close": 108,
                "inv": 1000, "cur": 1100, "pnl": 100, "pnlPct": 10.0, "tier": "A", "sector": "IT",
                "fundamentals": prev_good_f, "tech": {"bars": 250, "rsi": 58.0, "t_score": 15, "lastDate": "2026-12-24"},
            }],
        })
        p3c.execute(
            "INSERT INTO index_stocks (sym, name, exch, sector, in_nifty50, in_nifty100, in_nifty500, ltp, fund_score, tech_score, score, signal, score_breakdown_json, fundamentals_json, tech_json) VALUES ('TSCOREP4', 'TScore P4', 'NSE', 'IT', 1, 1, 1, 110, 35, 31, 66, 'Buy', ?, ?, ?)",
            (json.dumps({"fundamental": {"valuation": 10, "profitability": 15, "growth": 5, "balanceSheet": 5, "income": 0}}), json.dumps(prev_good_f), json.dumps({"bars": 250, "rsi": 62.0, "t_score": 31, "lastDate": "2026-12-24"})),
        )
        p3c.commit()
        ci.backfill_canonical_from_db(p3c)
        ts_h = json.loads(p3c.execute("SELECT tech_json FROM holdings WHERE sub='z_rich_user' AND sym='TSCOREP4'").fetchone()["tech_json"])
        assert ts_h["t_score"] == 31, f"backfill_canonical_from_db must adopt same-bar updated t_score: {ts_h}"

        # (c) save_watchlist_item protects Kite >=200-bar enrichment_cache against Bhavcopy/short overwrite
        p3c.execute(
            "INSERT OR REPLACE INTO enrichment_cache (cache_key, data_json) VALUES ('IN:KITEWL4', ?)",
            (json.dumps({"fundamentals": prev_good_f, "tech": {"bars": 250, "rsi": 61.0, "techSource": "kite", "t_score": 28}}),),
        )
        p3c.commit()
        wl4_c = os.path.join(td_wf, "wl4_short.json")
        with open(wl4_c, "w", encoding="utf-8") as fw4:
            json.dump([{"date": f"2026-12-{d:02d}", "open": 100, "high": 102, "low": 99, "close": 101, "volume": 1000} for d in range(1, 20)], fw4)
        _sp.run([
            _sys.executable, "save_watchlist_item.py",
            "--sym", "KITEWL4", "--exch", "NSE", "--token", "0", "--name", "Kite WL4",
            "--ltp", "101", "--prev-close", "100", "--candles-file", wl4_c,
            "--fund-json", '{"pe":"18.5x"}', "--user-sub", "z_rich_user", "--db", p3_db,
        ], capture_output=True, text=True, check=True)
        ec_k4 = json.loads(p3c.execute("SELECT data_json FROM enrichment_cache WHERE cache_key='IN:KITEWL4'").fetchone()["data_json"])
        assert ec_k4["tech"].get("techSource") == "kite" and ec_k4["tech"].get("bars") == 250, f"save_watchlist_item must protect Kite >=200-bar enrichment_cache: {ec_k4}"

        # (d) portfolio_rebuild._load_candles_for_holding falls through empty {sym}.json to {token}.json
        cdir_p4 = os.path.join(td_wf, "candles_p4")
        os.makedirs(cdir_p4, exist_ok=True)
        with open(os.path.join(cdir_p4, "FALL4.json"), "w", encoding="utf-8") as f_empty:
            f_empty.write("[]")
        with open(os.path.join(cdir_p4, "987654.json"), "w", encoding="utf-8") as f_tok:
            json.dump([{"date": "2026-12-24", "open": 100, "high": 105, "low": 99, "close": 104, "volume": 2000}], f_tok)
        t_p4, ser_p4 = pr._load_candles_for_holding(cdir_p4, os.path.realpath(cdir_p4), "FALL4", {"token": 987654, "exch": "NSE"}, 104.0, "IN", "A")
        assert t_p4 is not None and ser_p4 and len(ser_p4) == 1 and ser_p4[0][1] == 104.0, f"_load_candles_for_holding must fall through empty sym.json to token.json: {t_p4} {ser_p4}"

        # 14. Pass 5 Python regressions:
        # (a) _sync_kite_official_to_index emits authoritative canonical record even when idx_sym == k_sym
        p3c.execute(
            "INSERT OR REPLACE INTO index_stocks (sym, name, exch, sector, in_nifty50, in_nifty100, in_nifty500, ltp, close, fund_score, tech_score, score, signal, score_breakdown_json, fundamentals_json, tech_json) VALUES ('KITEIDX5', 'Kite Idx 5', 'NSE', 'IT', 1, 1, 1, 500.0, 495.0, 35, 20, 55, 'Hold', ?, ?, ?)",
            (json.dumps({"fundamental": {"valuation": 10, "profitability": 15, "growth": 5, "balanceSheet": 5, "income": 0}}), json.dumps(prev_good_f), json.dumps({"bars": 220, "rsi": 50.0, "t_score": 20, "lastDate": "2026-12-23"})),
        )
        p3c.commit()
        k5_cnt, k5_extra = rpi._sync_kite_official_to_index(
            p3c,
            {"KITEIDX5": {"tech": {"bars": 240, "rsi": 60.0, "t_score": 28, "lastDate": "2026-12-24", "techSource": "kite"}, "series": [], "tier": "A", "sector": "IT"}},
            "2026-12-24T12:00:00Z",
        )
        assert k5_cnt == 1 and len(k5_extra) == 1 and k5_extra[0]["sym"] == "KITEIDX5", f"_sync_kite_official_to_index must emit canonical record for normal idx_sym==k_sym: {k5_extra}"

        # (b) validate_candidate_update quarantines recent-IPO 35..149 -> 0-bar OHLCV wipeout
        _, ipo_t5, ipo_q5 = ci.validate_candidate_update(prev_good_f, {"bars": 60, "rsi": 55.0}, prev_good_f, {"bars": 0, "rsi": None}, tier="B")
        assert ipo_t5["bars"] == 60 and "QUARANTINED_SHORT_SERIES" in ipo_q5, f"Recent IPO 60->0 bar wipeout must be quarantined: {ipo_t5} {ipo_q5}"

        # (c) upsert_canonical_records rescores mismatched signal band and stamps non-tier-D ETF with fund_source='etf'
        ci.upsert_canonical_records(p3c, [{
            "market": "IN", "sym": "SIGFIX5", "exch": "NSE", "name": "Sig Fix 5", "sector": "IT", "tier": "A",
            "ltp": 500.0, "close": 495.0, "fund_score": 45.0, "tech_score": 32.0, "score": 77.0, "signal": "Hold",
            "score_breakdown": {"fundamental": {"valuation": 15, "profitability": 15, "growth": 10, "balanceSheet": 5, "income": 0}},
            "fundamentals": prev_good_f, "tech": {"bars": 250, "rsi": 58.0, "t_score": 32, "lastDate": "2026-12-24"},
        }, {
            "market": "US", "sym": "VOO5", "exch": "ARCA", "name": "Vanguard S&P 500", "sector": "ETF", "tier": "B",
            "ltp": 540.0, "close": 538.0, "fund_source": "yahoo", "tech_source": "yahoo",
            "fundamentals": {"pe": "ETF", "pb": "ETF", "npm": "N/A"}, "tech": {"bars": 250, "rsi": 55.0, "t_score": 25, "lastDate": "2026-12-24"},
        }])
        sig5_r = p3c.execute("SELECT score, signal FROM market_instruments WHERE market='IN' AND sym='SIGFIX5'").fetchone()
        assert sig5_r["signal"] == ci.expected_signal(sig5_r["score"]), f"Mismatched signal band must be rescored: {dict(sig5_r)}"
        voo5_r = p3c.execute("SELECT fund_source FROM market_instruments WHERE market='US' AND sym='VOO5'").fetchone()
        assert voo5_r["fund_source"] == "etf", f"Non-tier-D ETF with pe=ETF must be stamped fund_source='etf', got {voo5_r['fund_source']}"

        # (d) save_watchlist_item preserves existing ready watchlist fundamentals & Kite >=200-bar tech on empty/short re-save
        p3c.execute(
            "INSERT OR REPLACE INTO watchlist_items (sub, sym, market, exch, position, status, added_at, updated_at, data_json) VALUES ('z_rich_user', 'WLPROT5', 'IN', 'NSE', 0, 'ready', '2026-12-20T00:00:00Z', '2026-12-20T00:00:00Z', ?)",
            (json.dumps({"sym": "WLPROT5", "market": "IN", "status": "ready", "fundamentals": prev_good_f, "tech": {"bars": 250, "rsi": 60.0, "t_score": 28, "techSource": "kite", "lastDate": "2026-12-24"}}),),
        )
        p3c.commit()
        _sp.run([
            _sys.executable, "save_watchlist_item.py",
            "--sym", "WLPROT5", "--exch", "NSE", "--token", "0", "--name", "WL Prot 5",
            "--ltp", "105", "--prev-close", "100", "--candles-file", wl4_c,
            "--fund-json", "{}", "--user-sub", "z_rich_user", "--db", p3_db,
        ], capture_output=True, text=True, check=True)
        wl5_r = json.loads(p3c.execute("SELECT data_json FROM watchlist_items WHERE sub='z_rich_user' AND sym='WLPROT5'").fetchone()["data_json"])
        assert wl5_r["fundamentals"]["pe"] == "18.5x" and wl5_r["tech"].get("techSource") == "kite" and wl5_r["tech"].get("bars") == 250, f"save_watchlist_item must preserve existing verified fund & Kite tech: {wl5_r}"

        # 15. Pass 6 Python regressions:
        # (a) Short Kite daily series (<200 bars) must NOT enter candles_map or downgrade a 240-bar Bhavcopy holding
        import portfolio_indicator_feeds as pif
        long_240 = [{"date": f"2026-{(i // 28) + 1:02d}-{(i % 28) + 1:02d}", "open": 500.0, "high": 510.0, "low": 495.0, "close": 500.0 + (i * 0.1), "volume": 10000} for i in range(240)]
        short_60 = long_240[-60:]
        feeds_p6 = {
            "has_tt": True, "tt_map": {}, "has_bhav": True, "bhav_candles": {"SMALLX6": long_240},
            "kite_daily_candles": {"SMALLX6": short_60}, "yahoo_init": True, "yahoo_sess": None, "yahoo_crumb": "",
            "v7_in": {"SMALLX6": None},
        }
        _, cmap_p6, _, _ = pif.fetch_refresh_feeds(
            True, ["SMALLX6"], [], False, [], [], set(), set(), 200, feeds_p6,
            fetch_yahoo_fn=lambda *a, **kw: ({}, []), fetch_screener_fn=lambda *a, **kw: {},
        )
        assert len(cmap_p6.get(("IN", "SMALLX6")) or []) == 240, f"Short 60-bar Kite series must not displace 240-bar Bhavcopy in candles_map: {len(cmap_p6.get(('IN', 'SMALLX6')) or [])}"

        # (b) --no-user-propagation: bare IN kite_used_syms must NOT leak into indexed US:HAL canonical record
        p3c.execute(
            "INSERT OR REPLACE INTO us_index_stocks (sym, name, exch, sector, in_nasdaq100, in_sp500, ltp_usd, close_usd, fund_score, tech_score, score, signal, score_breakdown_json, fundamentals_json, tech_json) VALUES ('HAL', 'Halliburton', 'NYSE', 'Energy', 0, 1, 30.0, 29.5, 35, 25, 60, 'Hold', '{}', ?, ?)",
            (json.dumps(prev_good_f), json.dumps({"bars": 250, "rsi": 50.0, "t_score": 25, "lastDate": "2026-12-24"})),
        )
        p3c.commit()
        canon_p6 = rpi._build_canonical_records_for_holdings(
            p3c,
            [{"sym": "HAL", "market": "US", "exch": "NYSE", "name": "Halliburton", "sector": "Energy", "tier": "B", "ltp": 3440.0, "ltpUsd": 40.0, "close": 3400.0, "fundamentals": prev_good_f, "tech": {"bars": 250, "rsi": 70.0, "t_score": 35}}],
            {("US", "HAL")}, {"HAL"}, {}, 86.0, "2026-12-24T12:00:00Z", False,
        )
        assert len(canon_p6) == 0, f"IN kite_used_syms must not leak into indexed US:HAL under write_shared_cache=False: {canon_p6}"

        # (c) save_watchlist_item protects held disambiguated HAL.US chart and skips writing Kite-rejected short series to enrichment_cache
        pydb.ensure_user(p3c, "admin_local")
        p3c.execute(
            "INSERT OR REPLACE INTO holdings (sub, sym, market, exch, currency, token, isin, name, sector, tier, qty, avg, ltp, close, inv, cur, pnl, pnl_pct, day_chg, day_pct, wt, fundamentals_json, tech_json) VALUES ('admin_local', 'HAL', 'IN', 'NSE', 'INR', 0, '', 'HAL India', 'Defence', 'A', 1, 4000, 4200, 4100, 4000, 4200, 200, 5, 100, 2.4, 50, '{}', '{}')"
        )
        p3c.execute(
            "INSERT OR REPLACE INTO holdings (sub, sym, market, exch, currency, token, isin, name, sector, tier, qty, avg, ltp, close, avg_usd, ltp_usd, inv, cur, pnl, pnl_pct, day_chg, day_pct, wt, fundamentals_json, tech_json) VALUES ('admin_local', 'HAL.US', 'US', 'NYSE', 'USD', 0, '', 'Halliburton', 'Energy', 'B', 1, 2500, 2600, 2550, 29, 30, 2500, 2600, 100, 4, 50, 2, 50, '{}', '{}')"
        )
        p3c.execute(
            "INSERT OR REPLACE INTO user_charts (sub, sym, market, series_json) VALUES ('admin_local', 'HAL.US', 'US', ?)",
            (json.dumps([[f"2026-01-{i+1:02d}", 2500 + i] for i in range(25)]),),
        )
        p3c.execute(
            "INSERT OR REPLACE INTO watchlist_items (sub, sym, market, exch, position, status, added_at, updated_at, data_json) VALUES ('admin_local', 'WLKITE6', 'IN', 'NSE', 0, 'ready', '2026-12-20T00:00:00Z', '2026-12-20T00:00:00Z', ?)",
            (json.dumps({"sym": "WLKITE6", "market": "IN", "status": "ready", "fundamentals": prev_good_f, "tech": {"bars": 250, "rsi": 60.0, "t_score": 28, "techSource": "kite", "lastDate": "2026-12-24"}}),),
        )
        p3c.execute("DELETE FROM enrichment_cache WHERE cache_key = 'IN:WLKITE6'")
        p3c.commit()
        _sp.run([
            _sys.executable, "save_watchlist_item.py",
            "--sym", "HAL", "--exch", "NYSE", "--token", "0", "--name", "Halliburton",
            "--ltp", "30", "--prev-close", "29.5", "--candles-file", wl4_c,
            "--fund-json", "{}", "--user-sub", "admin_local", "--db", p3_db,
        ], capture_output=True, text=True, check=True)
        hal_us_ser = json.loads(p3c.execute("SELECT series_json FROM user_charts WHERE sub='admin_local' AND sym='HAL.US'").fetchone()["series_json"])
        assert len(hal_us_ser) == 25, f"save_watchlist_item must not clobber held HAL.US chart: len={len(hal_us_ser)}"
        _sp.run([
            _sys.executable, "save_watchlist_item.py",
            "--sym", "WLKITE6", "--exch", "NSE", "--token", "0", "--name", "WL Kite 6",
            "--ltp", "105", "--prev-close", "100", "--candles-file", wl4_c,
            "--fund-json", "{}", "--user-sub", "admin_local", "--db", p3_db,
        ], capture_output=True, text=True, check=True)
        ec6 = p3c.execute("SELECT 1 FROM enrichment_cache WHERE cache_key = 'IN:WLKITE6'").fetchone()
        assert ec6 is None, "save_watchlist_item must not write Kite-rejected short series into global enrichment_cache"

        # 16. Pass 7 Python regressions:
        # (a) New holding (prev_bars=0) with 60-bar Kite series must prefer 240-bar Bhavcopy fallback in candles_map
        # (b) Watchlist Kite acceptance must NOT leak into holding_kite_used_syms to mislabel a Bhavcopy holding in market_instruments
        pydb.ensure_user(p3c, "p7_admin")
        p3c.execute("UPDATE users SET email = 'admin@meridian.local' WHERE sub = 'p7_admin'")
        p3c.execute(
            "INSERT OR REPLACE INTO user_portfolios (sub, as_of, cash, prices_updated_at, summary_json, sectors_json) VALUES ('p7_admin', '2026-12-24', 0, '2026-12-24T00:00:00Z', '{}', '[]')"
        )
        p3c.execute(
            "INSERT OR REPLACE INTO holdings (sub, sym, market, exch, currency, token, isin, name, sector, tier, qty, avg, ltp, close, inv, cur, pnl, pnl_pct, day_chg, day_pct, wt, fundamentals_json, tech_json) VALUES ('p7_admin', 'NEWBHAV7', 'IN', 'NSE', 'INR', 0, '', 'New Bhav 7', 'IT', 'B', 1, 500, 520, 515, 500, 520, 20, 4, 5, 1, 50, ?, '{}')",
            (json.dumps(prev_good_f),),
        )
        p3c.execute(
            "INSERT OR REPLACE INTO holdings (sub, sym, market, exch, currency, token, isin, name, sector, tier, qty, avg, ltp, close, inv, cur, pnl, pnl_pct, day_chg, day_pct, wt, fundamentals_json, tech_json) VALUES ('p7_admin', 'BHAVHLD7', 'IN', 'NSE', 'INR', 0, '', 'Bhav Hold 7', 'IT', 'B', 1, 500, 520, 515, 500, 520, 20, 4, 5, 1, 50, ?, ?)",
            (json.dumps(prev_good_f), json.dumps({"bars": 240, "rsi": 55.0, "t_score": 25, "techSource": "bhavcopy", "lastDate": "2026-12-24"})),
        )
        p3c.execute(
            "INSERT OR REPLACE INTO watchlist_items (sub, sym, market, exch, position, status, added_at, updated_at, data_json) VALUES ('p7_admin', 'BHAVHLD7', 'IN', 'NSE', 0, 'ready', '2026-12-20T00:00:00Z', '2026-12-20T00:00:00Z', ?)",
            (json.dumps({"sym": "BHAVHLD7", "market": "IN", "status": "ready", "ltp": 520.0, "fundamentals": prev_good_f, "tech": {"bars": 0}}),),
        )
        p3c.commit()
        feeds_p7 = {
            "has_tt": True, "tt_map": {}, "has_bhav": True,
            "bhav_candles": {"NEWBHAV7": long_240, "BHAVHLD7": []},
            "kite_daily_candles": {"NEWBHAV7": short_60, "BHAVHLD7": short_60},
            "yahoo_init": True, "yahoo_sess": None, "yahoo_crumb": "",
            "v7_in": {"NEWBHAV7": None, "BHAVHLD7": None},
            "sc_map": {"NEWBHAV7": {}, "BHAVHLD7": {}},
        }
        orig_y = pif.fetch_best_in_yahoo_candles
        try:
            pif.fetch_best_in_yahoo_candles = lambda *a, **kw: ({}, [])
            rpi.refresh_user_holdings(p3c, "p7_admin", market="IN", write_shared_cache=False, shared_feeds=feeds_p7)
        finally:
            pif.fetch_best_in_yahoo_candles = orig_y
        new_h7 = json.loads(p3c.execute("SELECT tech_json FROM holdings WHERE sub='p7_admin' AND sym='NEWBHAV7'").fetchone()["tech_json"])
        assert (new_h7.get("bars") or 0) == 240 and new_h7.get("techSource") != "kite", f"New holding must choose 240-bar Bhavcopy over 60-bar Kite: {new_h7}"
        bhav_mi7 = p3c.execute("SELECT tech_source FROM market_instruments WHERE market='IN' AND sym='BHAVHLD7'").fetchone()
        assert bhav_mi7 is None or bhav_mi7["tech_source"] != "kite", f"Watchlist Kite acceptance must NOT mislabel 240-bar Bhavcopy holding as tech_source='kite': {dict(bhav_mi7) if bhav_mi7 else None}"

        # 17. Pass 9 Python regressions:
        # (a) US brokerage (IBKR) is excluded from is_us_bank_stock via include_brok=True
        assert metrics.is_us_bank_stock("IBKR", "Interactive Brokers Group", "Investment Banking & Brokerage") is False, "Brokerage IBKR must not be classified as a bank"
        assert metrics.is_us_bank_stock("JPM", "JPMorgan Chase & Co.", "Banks - Diversified") is True, "JPM must still classify as US bank"

        # (b) Negative D/E typed status='negative' & formatted as 'High (neg. NW)' (IN) / 'Neg. Eq.' (US)
        assert ci._typed_entry("-2.40", "de")["status"] == "negative", "Negative D/E must stamp status='negative'"
        neg_in_f = isp.build_nifty_fund_dict({"sym": "NEGNW9", "name": "Neg NW Co", "sector": "IT"}, {"de": -2.4, "pe": 20.0}, "B")
        neg_us_f = isp.build_us_fund_dict({"sym": "NEGUS9", "name": "Neg US Co", "sector": "Tech"}, {"de": -1.8, "pe": 20.0}, 1e10)
        assert neg_in_f["de"] == "High (neg. NW)" and neg_us_f["de"] == "Neg. Eq.", f"Negative D/E formatting mismatch: IN={neg_in_f['de']} US={neg_us_f['de']}"

        # (c) update_live_prices holdings FX chart rescale protects bare IN 'HAL' chart and rescales 'HAL.US'
        pydb.ensure_user(p3c, "p9_fx_u")
        pydb.save_portfolio(p3c, "p9_fx_u", {
            "asOf": "2026-12-25", "cash": 0, "summary": {"usdInr": 80.0}, "sectors": [],
            "holdings": [
                {"sym": "HAL", "exch": "NSE", "market": "IN", "qty": 1, "avg": 4000, "ltp": 4200, "close": 4180, "inv": 4000, "cur": 4200, "pnl": 200},
                {"sym": "HAL.US", "exch": "NYSE", "market": "US", "qty": 1, "avg": 2400, "ltp": 2400, "close": 2400, "avgUsd": 30.0, "ltpUsd": 30.0, "inv": 2400, "cur": 2400, "pnl": 0},
            ],
        })
        p3c.execute("INSERT OR REPLACE INTO user_charts (sub, sym, market, series_json) VALUES ('p9_fx_u', 'HAL', '', ?)", (json.dumps([["2026-12-20", 4200.0]]),))
        p3c.execute("INSERT OR REPLACE INTO user_charts (sub, sym, market, series_json) VALUES ('p9_fx_u', 'HAL.US', 'US', ?)", (json.dumps([["2026-12-20", 2400.0]]),))
        p3c.commit()
        q9_file = os.path.join(td_wf, "q9_fx.json")
        with open(q9_file, "w", encoding="utf-8") as f9:
            json.dump({"HAL": {"ltp_usd": 30.0, "close_usd": 30.0}}, f9)
        _sp.run([_sys.executable, "update_live_prices.py", "--user-sub", "p9_fx_u", "--db", p3_db, "--quotes-file", q9_file, "--usd-inr", "100", "--skip-nifty"], capture_output=True, text=True, check=True)
        in_ch9 = json.loads(p3c.execute("SELECT series_json FROM user_charts WHERE sub='p9_fx_u' AND sym='HAL'").fetchone()["series_json"])
        us_ch9 = json.loads(p3c.execute("SELECT series_json FROM user_charts WHERE sub='p9_fx_u' AND sym='HAL.US'").fetchone()["series_json"])
        assert in_ch9[0][1] == 4200.0, f"Bare IN HAL chart must NOT be rescaled by US FX update: {in_ch9}"
        assert abs(us_ch9[0][1] - 3000.0) < 0.5, f"HAL.US chart must rescale from 80->100 FX (2400->3000): {us_ch9}"

        # (d) db.reconcile_user_charts deletes redundant bare market='US' row when IN active and HAL.US exists
        p3c.execute("INSERT OR REPLACE INTO user_charts (sub, sym, market, series_json) VALUES ('p9_fx_u', 'HAL', 'US', ?)", (json.dumps([["2026-12-20", 2400.0]]),))
        p3c.commit()
        pydb.reconcile_user_charts(p3c, "p9_fx_u")
        p3c.commit()
        rem_bare_us = p3c.execute("SELECT market FROM user_charts WHERE sub='p9_fx_u' AND sym='HAL'").fetchone()
        assert rem_bare_us is None, f"Redundant bare market='US' HAL chart must be deleted when IN holding is active & HAL.US exists: {rem_bare_us}"

        # (e) audit_indicators Gate 5 selects HAL.US chart over bare IN 'HAL' chart for US:HAL holding
        p3c.execute("INSERT OR REPLACE INTO user_charts (sub, sym, market, series_json) VALUES ('p9_fx_u', 'HAL', 'IN', ?)", (json.dumps([[f"2026-12-{d:02d}", 4200.0] for d in range(1, 26)]),))
        p3c.execute("INSERT OR REPLACE INTO user_charts (sub, sym, market, series_json) VALUES ('p9_fx_u', 'HAL.US', 'US', ?)", (json.dumps([[f"2026-12-{d:02d}", 3000.0] for d in range(1, 26)]),))
        p3c.execute("UPDATE holdings SET tech_json = ? WHERE sub='p9_fx_u' AND sym='HAL.US'", (json.dumps({"bars": 25, "lastDate": "2026-12-25"}),))
        p3c.commit()
        g5_rep = ai.run_indicator_audit(p3c)
        g5_issues = g5_rep["checks"][4].get("issues", [])
        assert not any("HAL.US" in str(a) for a in g5_issues), f"Gate 5 must pick HAL.US US chart instead of bare IN HAL chart: {g5_issues}"

        # 18. Pass 10 Python regressions:
        # (a) US brokerages (RJF, HOOD) excluded from is_us_bank_stock; custody bank BNY included
        assert metrics.is_us_bank_stock("RJF", "Raymond James Financial", "Investment Banking & Brokerage") is False
        assert metrics.is_us_bank_stock("HOOD", "Robinhood Markets", "Investment Banking & Brokerage") is False
        assert metrics.is_us_bank_stock("BNY", "The Bank of New York Mellon Corporation", "Asset Management & Custody Banks") is True
        assert metrics.is_us_bank_stock("BNY", "BNY Mellon", "Financials") is True

        # (b) _merge_in_fundamentals deep loss-maker stale positive P/E & operating-loss NPM parity with build_nifty_fund_dict
        lm_f10 = pim._merge_in_fundamentals("LOSS10", "Loss Co 10", "Tech", "C", {}, {"pe": 25.0, "roe": -18.0, "npm": -15.0, "patGrowth": 45.0}, {}, None)
        assert lm_f10["pe"] == "Negative" and lm_f10["patGrowth"] == "Loss", f"Deep loss-maker stale positive P/E must be invalidated: {lm_f10}"
        opl_f10 = pim._merge_in_fundamentals("OPL10", "OpLoss Co 10", "Tech", "C", {}, {"pe": -10.0, "opm": -8.0, "npm": 22.0, "roe": 2.0}, {}, None)
        assert opl_f10["npm"] == "N/A", f"Operating-loss stale positive NPM must be guarded: {opl_f10}"

        # (c) screener_fundamentals negative-equity clears stale positive ROE/ROCE
        import screener_fundamentals as scf
        neg_nw_html = """
        <html><body>
          <ul id="top-ratios">
            <li><span class="name">Market Cap</span><span class="number">1,200</span></li>
            <li><span class="name">Current Price</span><span class="number">120</span></li>
            <li><span class="name">Stock P/E</span><span class="number"></span></li>
            <li><span class="name">Book Value</span><span class="number">-15.0</span></li>
            <li><span class="name">ROE</span><span class="number">25.0</span></li>
            <li><span class="name">ROCE</span><span class="number">35.0</span></li>
          </ul>
          <section id="balance-sheet"><table class="data-table"><thead><tr><th></th><th>Mar 2026</th></tr></thead>
            <tbody><tr><td>Equity Capital</td><td>100</td></tr><tr><td>Reserves</td><td>-600</td></tr><tr><td>Borrowings</td><td>400</td></tr></tbody>
          </table></section>
        </body></html>
        """
        sc10 = scf._parse_screener_html(neg_nw_html, "NEGNW10")
        assert sc10.get("roeNegNW") is True and "roe" not in sc10 and "roce" not in sc10, f"Negative equity must suppress stale positive ROE/ROCE: {sc10}"

        # (d) update_live_prices quote loader suffix stripping + USD close fallback + _rescore_item pending-fund tech_score sync
        import update_live_prices as ulp
        q10_p = os.path.join(td_wf, "q10_gen.json")
        with open(q10_p, "w", encoding="utf-8") as fq10:
            json.dump({
                "AAPL.US": {"ltp_usd": 220.0, "close_usd": 215.0},
                "MSFT": {"ltp": 450.0, "close": 440.0, "currency": "USD"},
                "RELIANCE.NS": {"ltp": 1500.0, "close": 1480.0},
            }, fq10)
        in_q10, us_q10 = ulp.load_all_quotes(None, None, q10_p)
        assert us_q10.get("AAPL") == {"ltp_usd": 220.0, "close_usd": 215.0}, f"AAPL.US must strip to AAPL: {us_q10}"
        assert us_q10.get("MSFT") == {"ltp_usd": 450.0, "close_usd": 440.0}, f"MSFT USD must fall back close_usd to close: {us_q10}"
        assert in_q10.get("RELIANCE") == {"ltp": 1500.0, "close": 1480.0}, f"RELIANCE.NS must strip to RELIANCE: {in_q10}"

        pend_item10 = {
            "sym": "PEND10", "market": "IN", "exch": "NSE", "tier": "B", "sector": "IT", "name": "Pending 10",
            "fundScore": 5, "techScore": 31, "score": 36, "signal": "Sell",
            "fundamentals": {"bull": "Pending fundamental research"},
            "tech": {"bars": 210, "t_score": 11, "techSub": {"trend": 5, "momentum": 6}},
        }
        ulp._rescore_item(pend_item10)
        assert pend_item10["techScore"] == 11 and pend_item10["scoreBreakdown"]["technical"] == {"trend": 5, "momentum": 6}, f"_rescore_item must sync techScore on pending-fund stock: {pend_item10}"

        # (e) canonical_indicators rescores tech_score != tech.t_score & Gate 3 catches raw desync
        ci.upsert_canonical_records(p3c, [{
            "market": "IN", "sym": "TDESYNC10", "exch": "NSE", "name": "Tech Desync 10", "sector": "IT", "tier": "B",
            "ltp": 500.0, "close": 495.0, "fund_score": 35.0, "tech_score": 31.0, "score": 66.0, "signal": "Buy",
            "score_breakdown": {"fundamental": {"valuation": 10, "profitability": 10, "growth": 10, "balanceSheet": 5, "income": 0}, "technical": {"trend": 15, "momentum": 16}},
            "fundamentals": prev_good_f, "tech": {"bars": 250, "rsi": 35.0, "t_score": 11, "techSub": {"trend": 5, "momentum": 6}, "lastDate": "2026-12-24"},
        }])
        td10_r = p3c.execute("SELECT tech_score, score FROM market_instruments WHERE market='IN' AND sym='TDESYNC10'").fetchone()
        assert td10_r["tech_score"] == 11.0, f"upsert_canonical_records must fix tech_score desync vs tech.t_score: {dict(td10_r)}"

        # (f) load_kite_daily_file tolerates corrupt JSON without crashing
        bad_kd10 = os.path.join(td_wf, "bad_kd10.json")
        with open(bad_kd10, "w", encoding="utf-8") as fkd10:
            fkd10.write("{corrupt-json")
        assert pif.load_kite_daily_file(bad_kd10) == {}, "load_kite_daily_file must return {} on corrupt JSON"

        # (g) db.reconcile_user_charts deletes 3rd zombie untagged bare chart in !promote_to_bare state
        pydb.ensure_user(p3c, "p10_z_py")
        p3c.execute("INSERT INTO holdings (sub, sym, market, exch, currency, token, isin, name, sector, tier, qty, avg, ltp, close, inv, cur, pnl, pnl_pct, day_chg, day_pct, wt, fundamentals_json, tech_json) VALUES ('p10_z_py', 'HAL.US', 'US', 'NYSE', 'USD', 0, '', 'Halliburton', 'Energy', 'B', 1, 2500, 2600, 2550, 2500, 2600, 100, 4, 50, 2, 100, '{}', '{}')")
        p3c.execute("INSERT INTO watchlist_items (sub, sym, market, exch, position, status, added_at, updated_at, data_json) VALUES ('p10_z_py', 'HAL', 'IN', 'NSE', 0, 'ready', '2026-12-20T00:00:00Z', '2026-12-20T00:00:00Z', '{}')")
        p3c.execute("INSERT INTO user_charts (sub, sym, market, series_json) VALUES ('p10_z_py', 'HAL', '', ?)", (json.dumps([["2026-12-20", 100]]),))
        p3c.execute("INSERT INTO user_charts (sub, sym, market, series_json) VALUES ('p10_z_py', 'HAL.IN', 'IN', ?)", (json.dumps([["2026-12-20", 4200]]),))
        p3c.execute("INSERT INTO user_charts (sub, sym, market, series_json) VALUES ('p10_z_py', 'HAL.US', 'US', ?)", (json.dumps([["2026-12-20", 2600]]),))
        p3c.commit()
        pydb.reconcile_user_charts(p3c, "p10_z_py")
        p3c.commit()
        z_py_syms = [r["sym"] for r in p3c.execute("SELECT sym FROM user_charts WHERE sub='p10_z_py' ORDER BY sym").fetchall()]
        assert z_py_syms == ["HAL.IN", "HAL.US"], f"db.reconcile_user_charts must delete 3rd zombie bare HAL chart, got {z_py_syms}"

        # 19. Pass 11 Python regressions:
        # (a) db_schema.py / db.py creates idx_watchlist_sub_pos + 7 covering indexes and migrates colliding legacy trailing_stops cleanly
        idx_names11 = {r["name"] for r in p3c.execute("SELECT name FROM sqlite_master WHERE type='index'").fetchall()}
        for req_idx in (
            "idx_watchlist_sub_pos",
            "idx_intraday_tb_sub_date_desc",
            "idx_holdings_sub_loser_pnl",
            "idx_index_stocks_n50_mcap",
            "idx_index_stocks_n100_mcap",
            "idx_index_stocks_n500_mcap",
            "idx_us_index_stocks_n100_mcap",
            "idx_us_index_stocks_sp500_mcap",
        ):
            assert req_idx in idx_names11, f"db_schema.py missing required index {req_idx}"

        leg_ts_db = os.path.join(td_wf, "leg_ts_py11.db")
        import sqlite3 as _sq11
        lc11 = _sq11.connect(leg_ts_db)
        try:
            lc11.execute("""CREATE TABLE trailing_stops (
                id TEXT PRIMARY KEY, sub TEXT NOT NULL, sym TEXT NOT NULL,
                mode TEXT NOT NULL DEFAULT 'pct', param REAL NOT NULL DEFAULT 10,
                peak_price REAL NOT NULL DEFAULT 0, peak_date TEXT, active INTEGER NOT NULL DEFAULT 1,
                triggered_at TEXT, note TEXT, updated_at TEXT NOT NULL, created_at TEXT NOT NULL, UNIQUE(sub, sym)
            )""")
            lc11.execute("INSERT INTO trailing_stops VALUES ('ts1','u1','HAL.NS','pct',10,4100,NULL,1,NULL,NULL,'2026-12-20T00:00:00Z','2026-12-19T00:00:00Z')")
            lc11.execute("INSERT INTO trailing_stops VALUES ('ts2','u1','HAL','pct',8,4200,NULL,1,NULL,NULL,'2026-12-21T00:00:00Z','2026-12-19T00:00:00Z')")
            lc11.execute("INSERT INTO trailing_stops VALUES ('ts3','u1','HAL.US','pct',10,3000,NULL,1,NULL,NULL,'2026-12-22T00:00:00Z','2026-12-19T00:00:00Z')")
            lc11.commit()
        finally:
            lc11.close()
        mc11 = pydb.get_conn(leg_ts_db)
        try:
            ts_rows11 = [(r["id"], r["sym"], r["market"]) for r in mc11.execute("SELECT id, sym, market FROM trailing_stops WHERE sub='u1' ORDER BY market, sym").fetchall()]
            assert ts_rows11 == [("ts2", "HAL", "IN"), ("ts3", "HAL", "US")], f"db.py legacy trailing_stops dedup/backfill failed: {ts_rows11}"
        finally:
            mc11.close()

        # (b) Non-lender financial & IT misclassification guards + suffix stripping + Indian NBFC with default include_us=True
        assert metrics.is_nbfc_stock("OFSS", "Oracle Financial Services Software", "IT") is False
        assert metrics.is_nbfc_stock("AON", "Aon plc", "Financials") is False
        assert metrics.is_nbfc_stock("MET", "MetLife Inc.", "Financials") is False
        assert metrics.is_nbfc_stock("HOOD", "Robinhood Markets", "Financials") is False
        assert metrics.is_nbfc_stock("CPAY", "Corpay Inc.", "Financials") is False
        assert metrics.is_nbfc_stock("MCO", "Moody's Corporation", "Financials") is False
        assert metrics.is_nbfc_stock("FISV", "Fiserv Inc.", "Financials") is False
        assert metrics.is_nbfc_stock("FIVESTAR", "Five-Star Business Finance", "Financial Services") is True
        assert metrics.is_nbfc_stock("RECLTD", "REC Limited", "Banking & NBFC", de_val=3.8) is True
        assert metrics.is_in_bank_stock("SBIN.IN") is True
        assert metrics.is_in_bank_stock("HDFCBANK.NS") is True

        # (c) Negative equity unconditionally overrides stale positive D/E to 'Neg. Eq.' and patLoss emits pe='Neg (loss)'
        import sync_us_indices as sui
        uf_neg11 = sui.build_us_fund_dict(
            {"sym": "NEG11", "name": "Neg Eq US Corp", "sector": "Healthcare"},
            {"pe": 20.0, "pb": -4.2, "de": 1.8, "deNegEq": True, "roe": 45.0, "roeNegEq": True, "patLoss": True},
            50_000_000_000, "B",
        )
        assert uf_neg11["de"] == "Neg. Eq." and uf_neg11["roe"] == "Neg. Eq." and uf_neg11["pe"] == "Neg (loss)", f"build_us_fund_dict negative-equity/loss failed: {uf_neg11}"
        us_m11 = pim._merge_us_fundamentals("NEG11", "Neg Eq US Corp", "Healthcare", "B", {"de": "2.1x", "roe": "30%"}, {"pb": -3.0, "deNegEq": True, "roeNegEq": True})
        assert us_m11["de"] == "Neg. Eq." and us_m11["roe"] == "Neg. Eq.", f"_merge_us_fundamentals must clear stale positive de/roe on negative equity: {us_m11}"

        # (d) update_live_prices.load_all_quotes routes {"ltp": 1500, "ltp_usd": None} to in_quotes, NEVER us_quotes
        q11_p = os.path.join(td_wf, "q11_null_usd.json")
        with open(q11_p, "w", encoding="utf-8") as fq11:
            json.dump({
                "RELIANCE.IN": {"ltp": 1500.0, "ltp_usd": None, "close": 1480.0},
                "INFY": {"ltp": 1600.0, "ltp_usd": None, "currency": "INR"},
            }, fq11)
        in_q11, us_q11 = ulp.load_all_quotes(None, None, q11_p)
        assert "RELIANCE" in in_q11 and "RELIANCE" not in us_q11, f"RELIANCE.IN with ltp_usd:null must route to in_quotes: in={in_q11}, us={us_q11}"
        assert "INFY" in in_q11 and "INFY" not in us_q11, f"INFY with ltp_usd:null must route to in_quotes: in={in_q11}, us={us_q11}"

        # (e) canonical_indicators clears corrupt techSub summing != t_score, and backfill promotes authoritative Kite 1D holding technicals onto index_stocks
        ci.upsert_canonical_records(p3c, [{
            "market": "IN", "sym": "BADSUB11", "exch": "NSE", "name": "Bad Sub 11", "sector": "IT", "tier": "B",
            "ltp": 500.0, "close": 495.0, "fund_score": 35.0, "tech_score": 14.0, "score": 49.0, "signal": "Hold",
            "fundamentals": prev_good_f,
            "tech": {"bars": 250, "rsi": 48.0, "t_score": 14, "techSub": {"trend": 20, "momentum": 15}, "lastDate": "2026-12-24"},
        }])
        bs11_t = json.loads(p3c.execute("SELECT tech_json FROM market_instruments WHERE market='IN' AND sym='BADSUB11'").fetchone()["tech_json"])
        assert not bs11_t.get("techSub"), f"Corrupt techSub (20+15 != 14) must be cleared on upsert: {bs11_t}"

        pydb.ensure_user(p3c, "p11_kite_u")
        kite_tech11 = {"bars": 250, "rsi": 61.5, "t_score": 28, "techSub": {"trend": 16, "momentum": 12}, "lastDate": "2026-12-24", "techSource": "kite"}
        p3c.execute(
            """INSERT OR REPLACE INTO index_stocks (sym, name, exch, sector, in_nifty50, in_nifty100, in_nifty500, ltp, close, day_chg, day_pct, mcap_cr, score, signal, fundamentals_json, tech_json, updated_at, prices_updated_at)
               VALUES ('KITEIDX11', 'Kite Index 11', 'NSE', 'IT', 1, 1, 1, 1000.0, 990.0, 10.0, 1.01, 50000.0, 50, 'Hold', ?, ?, '2026-12-24T00:00:00Z', '2026-12-24T00:00:00Z')""",
            (json.dumps(prev_good_f), json.dumps({"bars": 250, "rsi": 42.0, "t_score": 12, "techSub": {"trend": 6, "momentum": 6}, "lastDate": "2026-12-24", "source": "NSE Bhavcopy"})),
        )
        # Non-admin holding must NOT poison shared index_stocks / market_instruments when an admin exists
        p3c.execute(
            """INSERT OR REPLACE INTO holdings (sub, sym, market, exch, currency, token, isin, name, sector, tier, qty, avg, ltp, close, inv, cur, pnl, pnl_pct, day_chg, day_pct, wt, fund_score, tech_score, score, signal, fundamentals_json, tech_json)
               VALUES ('p11_kite_u', 'KITEIDX11', 'IN', 'NSE', 'INR', 0, '', 'Kite Index 11', 'IT', 'B', 10, 900.0, 1000.0, 990.0, 9000.0, 10000.0, 1000.0, 11.11, 100.0, 1.01, 100.0, 35, 28, 63, 'Buy', ?, ?)""",
            (json.dumps(prev_good_f), json.dumps({**kite_tech11, "rsi": 99.9})),
        )
        p3c.commit()
        ci.backfill_canonical_from_db(p3c)
        idx_t11_na = json.loads(p3c.execute("SELECT tech_json FROM index_stocks WHERE sym='KITEIDX11'").fetchone()["tech_json"])
        assert idx_t11_na.get("rsi") == 42.0, f"Non-admin holding must NOT poison index_stocks via backfill: {idx_t11_na}"

        # Authoritative admin_local holding DOES promote Kite 1D holding technicals onto index_stocks & canonical
        p3c.execute(
            """INSERT OR REPLACE INTO holdings (sub, sym, market, exch, currency, token, isin, name, sector, tier, qty, avg, ltp, close, inv, cur, pnl, pnl_pct, day_chg, day_pct, wt, fund_score, tech_score, score, signal, fundamentals_json, tech_json)
               VALUES ('admin_local', 'KITEIDX11', 'IN', 'NSE', 'INR', 0, '', 'Kite Index 11', 'IT', 'B', 10, 900.0, 1000.0, 990.0, 9000.0, 10000.0, 1000.0, 11.11, 100.0, 1.01, 100.0, 35, 28, 63, 'Buy', ?, ?)""",
            (json.dumps(prev_good_f), json.dumps(kite_tech11)),
        )
        p3c.commit()
        ci.backfill_canonical_from_db(p3c)
        idx_t11 = json.loads(p3c.execute("SELECT tech_json FROM index_stocks WHERE sym='KITEIDX11'").fetchone()["tech_json"])
        can_t11 = json.loads(p3c.execute("SELECT tech_json FROM market_instruments WHERE market='IN' AND sym='KITEIDX11'").fetchone()["tech_json"])
        assert idx_t11.get("rsi") == 61.5 and can_t11.get("rsi") == 61.5, f"backfill must promote authoritative Kite 1D holding technicals onto index_stocks & canonical: idx={idx_t11}, can={can_t11}"

        # Security audit regressions: Screener ReDoS linear-time guard, save_watchlist_item @file/candlesFile block, missing holdings-file non-zero exit
        import time as _tsec
        import screener_fundamentals as _sfsec
        t0_redos = _tsec.monotonic()
        _sfsec._parse_top_ratios('<ul id="top-ratios"><li><span class="name">' + (" " * 5000) + 'x</li></ul>')
        assert (_tsec.monotonic() - t0_redos) < 0.25, "Screener _parse_top_ratios regressed into catastrophic backtracking"
        bad_meta = os.path.join(td_wf, "bad_meta_sec.json")
        with open(bad_meta, "w", encoding="utf-8") as fbm:
            json.dump({"sym": "SECWL", "exch": "NSE", "ltp": 100, "prevClose": 99, "fundamentals": "@/etc/hosts", "candles": [{"date": "2026-12-24", "open": 99, "high": 101, "low": 98, "close": 100, "volume": 1000}]}, fbm)
        bad_wl_res = _sp.run([_sys.executable, "save_watchlist_item.py", "--user-sub", "p11_kite_u", "--meta-file", bad_meta, "--db", p3_db], capture_output=True, text=True)
        assert bad_wl_res.returncode != 0, "save_watchlist_item must reject @file reference embedded inside --meta-file"
        miss_sync = _sp.run([_sys.executable, "sync_user_portfolio.py", "--user-sub", "p11_kite_u", "--status", "ready", "--holdings-file", os.path.join(td_wf, "does_not_exist.json"), "--db", p3_db], capture_output=True, text=True)
        assert miss_sync.returncode != 0, "sync_user_portfolio must fail non-zero on missing --holdings-file instead of wiping holdings"

        # 20. Pass 12 Python regressions:
        # (a) US negative-equity preserves US 'Neg. Eq.' labels in validate_candidate_update(market='US')
        sf_us12, _, _ = ci.validate_candidate_update(None, None, {"pb": "-25.0x", "de": "5.20", "roe": "150.0%"}, {}, tier="A", market="US")
        assert sf_us12["de"] == "Neg. Eq." and sf_us12["roe"] == "Neg. Eq.", f"US validate_candidate_update leaked non-US labels: {sf_us12}"

        # (b) _merge_us_fundamentals prioritizes patLoss over stale positive P/E and tags US NBFC ROCE with '*'
        us_loss12 = pim._merge_us_fundamentals("LOSSUS12", "Loss US Co", "Tech", "B", {}, {"pe": 20.0, "pb": 2.5, "roe": -15.0, "npm": -10.0, "patGrowth": 40.0, "patLoss": True})
        assert us_loss12["pe"] == "Negative" and us_loss12["patGrowth"] == "Loss", f"_merge_us_fundamentals patLoss guard failed: {us_loss12}"
        us_nbfc12 = sui.build_us_fund_dict({"sym": "AXP", "name": "American Express", "sector": "Financials"}, {"pe": 17.3, "pb": 5.7, "roe": 35.9, "roce": 14.7, "de": 1.68}, 200e9, "A")
        assert us_nbfc12["roce"] == "14.7%*", f"US NBFC AXP must tag ROCE with '*': {us_nbfc12}"
        us_nbfc_m12 = pim._merge_us_fundamentals("AXP", "American Express", "Financials", "A", {}, {"pe": 17.3, "pb": 5.7, "roe": 35.9, "roce": 14.7, "de": 1.68})
        assert us_nbfc_m12["roce"] == "14.7%*", f"_merge_us_fundamentals US NBFC AXP must tag ROCE with '*': {us_nbfc_m12}"

        # (c) is_in_bank_stock rejects non-lender financials, and symmetric Screener tiebreak catches pe<=0 with positive roe/npm
        assert metrics.is_in_bank_stock("OFSS", "Oracle Banking Software") is False
        import sync_nifty_indices as sni_m12
        assert sni_m12._needs_nifty_screener_tiebreak("ITI", {"pe": -5.0, "pb": 12.0, "roe": 16.6, "roce": 24.5, "opm": 8.0, "npm": 9.1, "de": 0.4, "revGrowth": 5.0, "patGrowth": -10.0}) is True

        # (d) screener_fundamentals nw < 0 clears stale positive pb and sets pbNeg=True
        neg_nw_pb_html = """
        <html><body>
          <ul id="top-ratios">
            <li><span class="name">Market Cap</span><span class="number">1,200</span></li>
            <li><span class="name">Current Price</span><span class="number">120</span></li>
            <li><span class="name">Stock P/E</span><span class="number"></span></li>
            <li><span class="name">Book Value</span><span class="number">15.0</span></li>
          </ul>
          <section id="balance-sheet"><table class="data-table"><thead><tr><th></th><th>Mar 2026</th></tr></thead>
            <tbody><tr><td>Equity Capital</td><td>100</td></tr><tr><td>Reserves</td><td>-600</td></tr><tr><td>Borrowings</td><td>400</td></tr></tbody>
          </table></section>
        </body></html>
        """
        sc12_pb = scf._parse_screener_html(neg_nw_pb_html, "NEGNWPB12")
        assert sc12_pb.get("pbNeg") is True and "pb" not in sc12_pb, f"Negative balance-sheet NW must clear stale positive pb: {sc12_pb}"

        # (e) update_live_prices does not leak INR close into USD close_usd on dual-currency quote rows
        q12_p = os.path.join(td_wf, "q12_dual_ccy.json")
        with open(q12_p, "w", encoding="utf-8") as fq12:
            json.dump({"AAPL": {"ltp": 17200.0, "close": 17000.0, "ltp_usd": 200.0}}, fq12)
        _, us_q12 = ulp.load_all_quotes(None, None, q12_p)
        assert us_q12.get("AAPL") == {"ltp_usd": 200.0, "close_usd": None}, f"Dual-currency quote row must NOT leak INR close into close_usd: {us_q12}"

        # (f) upsert_canonical_records normalizes contradictory score_breakdown summary totals
        ci.upsert_canonical_records(p3c, [{
            "market": "IN", "sym": "BDTOT12", "exch": "NSE", "name": "BD Tot 12", "sector": "IT", "tier": "B",
            "ltp": 500.0, "close": 495.0, "fund_score": 45.0, "tech_score": 25.0, "score": 70.0, "signal": "Buy",
            "score_breakdown": {"fundamental": {"valuation": 15, "profitability": 15, "growth": 10, "balanceSheet": 5, "income": 0}, "technical": {"trend": 15, "momentum": 10}, "fundScore": 10, "techScore": 5, "total": 15},
            "fundamentals": prev_good_f,
            "tech": {"bars": 250, "rsi": 55.0, "t_score": 25, "techSub": {"trend": 15, "momentum": 10}, "lastDate": "2026-12-24"},
        }])
        bd12_r = json.loads(p3c.execute("SELECT score_breakdown_json FROM market_instruments WHERE market='IN' AND sym='BDTOT12'").fetchone()["score_breakdown_json"])
        assert bd12_r.get("fundScore") == 45.0 and bd12_r.get("techScore") == 25.0 and bd12_r.get("total") == 70.0, f"score_breakdown summary totals must match canonical scores: {bd12_r}"

        # (g) audit_indicators Gate 4 catches negative-equity positive numeric ROE
        p3c.execute("UPDATE market_instruments SET fundamentals_json = ? WHERE market='IN' AND sym='BDTOT12'", (json.dumps({"pb": "Negative", "roe": "25.0%", "de": "High (neg. NW)"}),))
        p3c.commit()
        g4_rep12 = ai.run_indicator_audit(p3c)
        g4_issues12 = g4_rep12["checks"][3].get("issues", [])
        assert any("BDTOT12" in str(x) and "ROE" in str(x) for x in g4_issues12), f"Gate 4 must flag negative-equity positive ROE: {g4_issues12}"

        # Pass 13 Layer 3 regressions
        # (h) sanitize_fundamentals_invariants catches de='Neg. Eq.', pb='0.00x', Indian roe='Negative'
        s13_de = ci.sanitize_fundamentals_invariants({"pb": "N/A", "de": "Neg. Eq.", "roe": "120.0%"}, market="US")
        assert s13_de["roe"] == "Neg. Eq.", f"de='Neg. Eq.' must sanitize positive ROE: {s13_de}"
        s13_pb0 = ci.sanitize_fundamentals_invariants({"pb": "0.00x", "de": "2.50", "roe": "80.0%"}, market="IN")
        assert s13_pb0["de"] == "High (neg. NW)" and s13_pb0["roe"] == "Negative", f"pb=0 must sanitize positive de/roe: {s13_pb0}"
        # (i) build_us_fund_dict blocks positive patGrowth when pe=None, roe<0, npm<0 and sets is_neg_eq on de<0
        us13 = isp.build_us_fund_dict({"sym": "LOSS13", "name": "Loss13", "sector": "Tech", "in_nasdaq100": 1}, {"pe": None, "roe": -15.0, "npm": -8.0, "patGrowth": 35.0, "de": -2.5}, "B")
        assert us13["pe"] == "Neg (loss)" and us13["patGrowth"] == "Loss" and us13["roe"] == "Neg. Eq." and us13["de"] == "Neg. Eq.", f"US loss/neg-eq guard failed: {us13}"
        # (j) _merge_in_fundamentals clears stale High (neg. NW) de, opm, promoter when Screener omits them
        in13 = pim._merge_in_fundamentals("REC13", "Rec13", "IT", "B", {"de": "High (neg. NW)", "opm": "20%", "promoter": "50%"}, None, None, {"_hasScreener": True, "pe": 20.0, "pb": 2.5, "roe": 15.0})
        assert in13["de"] == "N/A" and in13["opm"] == "N/A" and in13["promoter"] == "N/A", f"Stale prev_fund fields must clear when Screener omits them: {in13}"
        # (k) metrics.build_score_breakdown clears mismatched technical pillar dict for GOV_CAPPED_SYMS
        bd13 = metrics.build_score_breakdown(0, 18, 18, {"valuation": 0}, {"t_score": 28, "techSub": {"trend": 16, "momentum": 12}})
        assert bd13["technical"] == {} and bd13["total"] == 18, f"Mismatched techSub must clear under cap: {bd13}"
        # (l) Gate 3 catches drifted scoreBreakdown.total & uncapped GOV_CAPPED_SYMS technical sum; Gate 4 catches ETF divYield > 40% & de='Neg. Eq.' + pos ROE
        p3c.execute("UPDATE market_instruments SET fundamentals_json = ? WHERE market='IN' AND sym='BDTOT12'", (json.dumps({"pb": "N/A", "de": "Neg. Eq.", "roe": "95.0%"}),))
        p3c.execute("UPDATE market_instruments SET score_breakdown_json = ? WHERE market='IN' AND sym='BDTOT12'", (json.dumps({"fundamental": {"valuation": 15, "profitability": 15, "growth": 10, "balanceSheet": 5, "income": 0}, "technical": {"trend": 15, "momentum": 10}, "fundScore": 1, "techScore": 1, "total": 2}),))
        ci.upsert_canonical_records(p3c, [{
            "market": "IN", "sym": "ETF13", "exch": "NSE", "name": "ETF 13", "sector": "ETF", "tier": "D",
            "ltp": 100.0, "close": 100.0, "fund_score": 30.0, "tech_score": 20.0, "score": 50.0, "signal": "Hold",
            "score_breakdown": {"fundamental": {"valuation": 0}, "technical": {"trend": 10, "momentum": 10}, "fundScore": 30, "techScore": 20, "total": 50},
            "fundamentals": {"pe": "ETF", "pb": "ETF", "npm": "N/A", "divYield": "85.0%"},
            "tech": {"bars": 250, "rsi": 50.0, "t_score": 20, "techSub": {"trend": 10, "momentum": 10}, "lastDate": "2026-12-24"},
        }])
        p3c.execute("UPDATE market_instruments SET fundamentals_json = ? WHERE market='IN' AND sym='ETF13'", (json.dumps({"pe": "ETF", "pb": "ETF", "npm": "N/A", "divYield": "85.0%"}),))
        p3c.commit()
        rep13 = ai.run_indicator_audit(p3c)
        assert any("BDTOT12" in str(x) and "scoreBreakdown.total" in str(x) for x in rep13["checks"][2].get("issues", [])), f"Gate 3 must catch drifted scoreBreakdown.total: {rep13['checks'][2]}"
        assert any("BDTOT12" in str(x) and "ROE" in str(x) for x in rep13["checks"][3].get("issues", [])), f"Gate 4 must catch de='Neg. Eq.' with positive ROE: {rep13['checks'][3]}"
        assert any("ETF13" in str(x) and "divYield" in str(x) for x in rep13["checks"][3].get("issues", [])), f"Gate 4 must catch ETF divYield > 40%: {rep13['checks'][3]}"
        # (m) Gate 1 does not false-positive on non-admin user's non-index holding when admin_local exists
        p3c.execute("INSERT OR IGNORE INTO users (sub, email, name, provider, created_at) VALUES ('admin_local', 'admin@local', 'Admin', 'admin', '2026-12-24T00:00:00Z')")
        p3c.execute("INSERT OR IGNORE INTO users (sub, email, name, provider, created_at) VALUES ('guest_user', 'guest@example.com', 'Guest', 'google', '2026-12-24T00:00:00Z')")
        p3c.execute("INSERT INTO holdings (sub, sym, exch, market, qty, avg, ltp, close, inv, cur, pnl, pnl_pct, day_chg, day_pct, wt, score, fund_score, tech_score, signal, fundamentals_json, tech_json, score_breakdown_json) VALUES ('admin_local', 'BDTOT12', 'NSE', 'IN', 1, 500, 500, 500, 500, 500, 0, 0, 0, 0, 100, 70, 45, 25, 'Buy', '{}', ?, '{}')", (json.dumps({"bars": 250}),))
        p3c.execute("INSERT INTO holdings (sub, sym, exch, market, qty, avg, ltp, close, inv, cur, pnl, pnl_pct, day_chg, day_pct, wt, score, fund_score, tech_score, signal, fundamentals_json, tech_json, score_breakdown_json) VALUES ('guest_user', 'SMALLCAP99', 'NSE', 'IN', 1, 100, 100, 100, 100, 100, 0, 0, 0, 0, 100, 50, 30, 20, 'Hold', '{}', ?, '{}')", (json.dumps({"bars": 0}),))
        p3c.commit()
        rep13_g1 = ai.run_indicator_audit(p3c)["checks"][0].get("issues", [])
        assert not any("SMALLCAP99" in str(x) for x in rep13_g1), f"Gate 1 must not false-positive on non-admin holding SMALLCAP99: {rep13_g1}"

        # Pass 14 Layer 3 regressions
        import portfolio_rebuild as pr14
        # (n) close=0 must fall back to ltp so dayChg is 0.0 (not 100% of cur), and stale enrichment_cache is sanitized
        rec14 = pr14._build_holding_record(
            {"sym": "TTML", "market": "IN", "currency": "INR", "name": "TTML", "exch": "NSE", "token": 0, "isin": "", "qty": 10, "cost": 1000, "costUsd": None, "ltp": 150, "ltpUsd": None, "close": 0, "sector": "Telecom", "brokers": ["Zerodha Kite"]},
            {}, {}, {"IN:TTML": {"tier": "C", "sector": "Telecom", "fundamentals": {"summary": "Cached", "bull": "Real", "pe": "Negative", "patGrowth": "+72.0%"}}}, {}, "", "", {}, set(), {}, {}
        )
        assert rec14["close"] == 150 and rec14["dayChg"] == 0.0 and rec14["dayPct"] == 0.0, f"close=0 must fall back to ltp: {rec14}"
        assert rec14["fundamentals"]["patGrowth"] == "Loss", f"Stale enrichment_cache patGrowth must be sanitized: {rec14['fundamentals']}"
        # (o) build_nifty_fund_dict invalidates stale positive P/E on negative-equity deep loss-maker
        nf14 = isp.build_nifty_fund_dict({"sym": "NEGLOSS14", "name": "NegLoss", "sector": "Other", "in_nifty500": 1}, {"pe": 12.0, "pb": -4.0, "roe": -80.0, "npm": -35.0, "patGrowth": 50.0}, "C")
        assert nf14["pe"] == "Neg (loss)" and nf14["patGrowth"] == "Loss", f"Negative-equity deep loss-maker must clear stale P/E: {nf14}"
        # (p) metrics.score_stock normalizes .IN suffix for GOV_CAPPED_SYMS and gives balanceSheet=0 for roe='Neg. Eq.'
        ms14 = metrics.score_stock({"sym": "MISHTANN.IN", "market": "IN", "tier": "B", "sector": "FMCG"}, {"t_score": 25}, {"pe": "12x", "pb": "2x", "roe": "25%"})
        assert ms14[2] <= 18 and ms14[3] == "Strong Sell", f"MISHTANN.IN must be capped <=18: {ms14}"
        bs14 = metrics.score_stock({"sym": "NEGR14", "market": "US", "tier": "B", "sector": "Tech"}, {"t_score": 20}, {"pe": "N/A", "pb": "N/A", "de": "N/A", "roe": "Neg. Eq."})
        assert bs14[4]["balanceSheet"] == 0, f"roe='Neg. Eq.' must score balanceSheet=0: {bs14}"
        # (q) db.load_admin_emails respects explicit ADMIN_EMAILS='' and _resolve_audit_admin_subs skips guest when admin exists with 0 holdings
        old_adm_env = os.environ.get("ADMIN_EMAILS")
        try:
            os.environ["ADMIN_EMAILS"] = ""
            assert pydb.load_admin_emails() == set(), "Explicit empty ADMIN_EMAILS must not read .env"
        finally:
            if old_adm_env is None:
                os.environ.pop("ADMIN_EMAILS", None)
            else:
                os.environ["ADMIN_EMAILS"] = old_adm_env
        p3c.execute("DELETE FROM holdings WHERE sub = 'admin_local'")
        p3c.commit()
        rep14_g1 = ai.run_indicator_audit(p3c)["checks"][0].get("issues", [])
        assert not any("SMALLCAP99" in str(x) for x in rep14_g1), f"Gate 1 must skip guest holdings when admin_local exists with 0 holdings: {rep14_g1}"

        # Pass 15 Layer 3 regressions
        import portfolio_indicator_merge as pim15
        import update_live_prices as ulp15
        import yahoo_market_data as ymd15
        # (r) _merge_in_fundamentals & _merge_us_fundamentals clear stale positive P/E on negative-equity deep loss-makers
        mf_in15 = pim15._merge_in_fundamentals("NEGL15", "NegL", "Other", "C", {}, {"pe": 12.0, "pb": -4.0, "roe": 25.0, "npm": -35.0, "patGrowth": 50.0}, None, {"_hasScreener": True, "pbNeg": True, "roeNegNW": True, "npm": -35.0})
        assert mf_in15["pe"] == "Negative", f"IN neg-eq loss-maker must clear stale P/E: {mf_in15}"
        assert mf_in15["patGrowth"] != "+50.0%", f"IN neg-eq loss-maker must suppress +50% PAT growth: {mf_in15}"
        mf_us15 = pim15._merge_us_fundamentals("NEGU15", "NegU", "US Equities", "C", {}, {"pe": None, "pb": -3.0, "roeNegEq": True, "npm": -20.0, "patGrowth": 35.0})
        assert mf_us15["pe"] == "Negative" and mf_us15["patGrowth"] != "+35.0%", f"US neg-eq loss-maker must mark P/E Negative: {mf_us15}"
        # (s) JETFREIGHT is NOT misclassified as ETF when name is JET FREIGHT LOGISTICS; sanitize_fundamentals_invariants triggers rescore
        jf15 = pr14._build_holding_record(
            {"sym": "JETFREIGHT", "market": "IN", "currency": "INR", "name": "JET FREIGHT LOGISTICS", "exch": "NSE", "token": 0, "isin": "", "qty": 10, "cost": 100, "costUsd": None, "ltp": 12, "ltpUsd": None, "close": 12, "sector": "Logistics", "brokers": ["Zerodha Kite"]},
            {}, {}, {}, {}, "", "", {}, set(), {}, {}
        )
        assert jf15["tier"] != "D" and jf15["fundamentals"]["pe"] != "ETF", f"JETFREIGHT must not be misclassified as ETF: {jf15}"
        rs15 = pr14._build_holding_record(
            {"sym": "RS15", "market": "IN", "currency": "INR", "name": "RS15", "exch": "NSE", "token": 0, "isin": "", "qty": 1, "cost": 100, "costUsd": None, "ltp": 100, "ltpUsd": None, "close": 100, "sector": "Other", "brokers": ["Zerodha Kite"]},
            {}, {("IN", "RS15"): {"sym": "RS15", "tier": "C", "fundScore": 55, "techScore": 20, "score": 75, "signal": "Strong Buy", "signalReason": "Old", "scoreBreakdown": {"fundamental": {"valuation": 20}}, "tech": {"bars": 200, "t_score": 20}, "fundamentals": {"summary": "S", "bull": "B", "pe": "Negative", "pb": "Negative", "de": "0.10", "roe": "+25.0%", "patGrowth": "+80.0%"}}},
            {}, {}, "", "", {}, set(), {}, {}
        )
        assert rs15["fundScore"] < 55 and rs15["fundamentals"]["patGrowth"] == "Loss", f"Mutated prev fundamentals must trigger rescore: {rs15}"
        # (t) Intraday 2:1 IN split in apply_quotes_to_holdings records in_split_rescaled and _rescale_user_chart_prices scales IN chart
        h_sp15 = [{"sym": "SPLITIN", "market": "IN", "exch": "NSE", "qty": 10, "ltp": 1000, "close": 1000, "inv": 10000, "tech": {"bars": 200, "s50": 1002.0, "hi52": 1100.0, "lo52": 800.0}}]
        in_sp15 = {}
        ulp15.apply_quotes_to_holdings(h_sp15, {"SPLITIN": {"ltp": 505.0, "close": 500.0}}, {}, 86.0, in_split_rescaled=in_sp15)
        assert abs(in_sp15.get("SPLITIN", 0) - 0.5) < 1e-6 and abs(h_sp15[0]["tech"]["s50"] - 501.0) < 0.2, f"Expected 0.5 IN split ratio: {in_sp15}, {h_sp15[0]['tech']}"
        p3c.execute("INSERT OR REPLACE INTO user_charts (sub, sym, market, series_json) VALUES ('admin_local', 'SPLITIN', 'IN', ?)", (json.dumps([["2026-12-23", 1000, 1010, 990, 1000, 10000]]),))
        assert ulp15._rescale_user_chart_prices(p3c, "admin_local", "SPLITIN", 0.5, market="IN") is True
        sc_row15 = json.loads(p3c.execute("SELECT series_json FROM user_charts WHERE sub='admin_local' AND sym='SPLITIN'").fetchone()["series_json"])
        assert abs(sc_row15[0][4] - 500.0) < 0.1, f"IN chart must be rescaled on split: {sc_row15}"
        assert ulp15._rescale_user_chart_prices(p3c, "admin_local", "SPLITIN", 0.5, market="US") is False, "US rescale must never touch market='IN' chart"
        # (u) backfill_canonical_from_db rejects undated Kite tech over dated index_stocks and preserves QUARANTINED_* flags
        p3c.execute("INSERT OR REPLACE INTO index_stocks (sym, name, exch, sector, ltp, close, day_chg, day_pct, in_nifty500, fund_score, tech_score, score, signal, fundamentals_json, tech_json, score_breakdown_json, updated_at) VALUES ('UNDK15', 'UndK', 'NSE', 'IT', 100, 100, 0, 0, 1, 30, 20, 50, 'Hold', ?, ?, '{}', '2026-12-24T00:00:00Z')", (json.dumps({"_typed": {"flags": ["QUARANTINED_NA_WIPEOUT"]}}), json.dumps({"bars": 250, "rsi": 60.0, "lastDate": "2026-12-24"})))
        p3c.execute("INSERT OR REPLACE INTO holdings (sub, sym, exch, market, qty, avg, ltp, close, inv, cur, pnl, pnl_pct, day_chg, day_pct, wt, score, fund_score, tech_score, signal, fundamentals_json, tech_json, score_breakdown_json) VALUES ('admin_local', 'UNDK15', 'NSE', 'IN', 1, 100, 100, 100, 100, 100, 0, 0, 0, 0, 100, 50, 30, 20, 'Hold', '{}', ?, '{}')", (json.dumps({"bars": 250, "techSource": "kite", "rsi": 15.0, "lastDate": ""}),))
        ci.backfill_canonical_from_db(p3c)
        uk_row15 = p3c.execute("SELECT tech_json, quality_flags_json FROM market_instruments WHERE market='IN' AND sym='UNDK15'").fetchone()
        assert json.loads(uk_row15["tech_json"])["rsi"] == 60.0, f"Undated Kite tech must not overwrite dated index_stocks: {uk_row15['tech_json']}"
        assert "QUARANTINED_NA_WIPEOUT" in json.loads(uk_row15["quality_flags_json"]), f"backfill must preserve QUARANTINED_NA_WIPEOUT: {uk_row15['quality_flags_json']}"

        # Pass 16 Layer 3 regressions
        # (v) Shared detect_split_ratio scales index_charts on 2:1 Nifty & US price updates
        import nifty_sync_store as nss16
        import us_sync_store as uss16
        p3c.execute("INSERT OR REPLACE INTO index_stocks (sym, name, exch, sector, ltp, close, day_chg, day_pct, in_nifty500, fund_score, tech_score, score, signal, fundamentals_json, tech_json, score_breakdown_json, updated_at) VALUES ('SPIDX16', 'SpIdx', 'NSE', 'IT', 200, 200, 0, 0, 1, 30, 20, 50, 'Hold', '{}', ?, '{}', '2026-12-24T00:00:00Z')", (json.dumps({"bars": 200, "s50": 200.0}),))
        p3c.execute("INSERT OR REPLACE INTO index_charts (sym, series_json, updated_at) VALUES ('SPIDX16', ?, '2026-12-24T00:00:00Z')", (json.dumps([["2026-12-23", 200, 200, 200, 200, 100]]),))
        nss16.apply_nifty_price_updates(p3c, {}, {}, kite_quotes={"SPIDX16": {"ltp": 102.0, "close": 100.0}})
        sp_ic16 = json.loads(p3c.execute("SELECT series_json FROM index_charts WHERE sym='SPIDX16'").fetchone()["series_json"])
        assert abs(sp_ic16[0][4] - 100.0) < 0.1, f"apply_nifty_price_updates must scale index_charts on 2:1 split: {sp_ic16}"
        p3c.execute("INSERT OR REPLACE INTO us_index_stocks (sym, name, exch, sector, ltp_usd, close_usd, day_chg_usd, day_pct, in_sp500, fund_score, tech_score, score, signal, fundamentals_json, tech_json, score_breakdown_json, updated_at) VALUES ('SPUS16', 'SpUs', 'NASDAQ', 'Tech', 200, 200, 0, 0, 1, 30, 20, 50, 'Hold', '{}', ?, '{}', '2026-12-24T00:00:00Z')", (json.dumps({"bars": 200, "s50": 200.0}),))
        p3c.execute("INSERT OR REPLACE INTO us_index_charts (sym, series_json, updated_at) VALUES ('SPUS16', ?, '2026-12-24T00:00:00Z')", (json.dumps([["2026-12-23", 200, 200, 200, 200, 100]]),))
        uss16.apply_us_price_updates(p3c, {}, {}, us_quotes={"SPUS16": {"ltp_usd": 102.0, "close_usd": 100.0}})
        sp_uc16 = json.loads(p3c.execute("SELECT series_json FROM us_index_charts WHERE sym='SPUS16'").fetchone()["series_json"])
        assert abs(sp_uc16[0][4] - 100.0) < 0.1, f"apply_us_price_updates must scale us_index_charts on 2:1 split: {sp_uc16}"
        # (w) db.holding_to_row enforces .US/.IN suffix precedence and uppercase normalization
        assert pydb.holding_to_row("admin_local", {"sym": "HAL.US", "market": "IN", "exch": "NSE"})[2] == "US"
        assert pydb.holding_to_row("admin_local", {"sym": "AAPL", "market": "us", "exch": "nasdaq"})[2] == "US"
        # (x) Cross-user user_chart_dates does not let undated admin Kite overwrite dated index_stocks using guest's chart date
        p3c.execute("INSERT OR REPLACE INTO index_stocks (sym, name, exch, sector, ltp, close, day_chg, day_pct, in_nifty500, fund_score, tech_score, score, signal, fundamentals_json, tech_json, score_breakdown_json, updated_at) VALUES ('CUK16', 'Cuk', 'NSE', 'IT', 100, 100, 0, 0, 1, 30, 20, 50, 'Hold', '{}', ?, '{}', '2026-12-24T00:00:00Z')", (json.dumps({"bars": 250, "rsi": 55.0, "lastDate": "2026-12-24"}),))
        p3c.execute("INSERT OR REPLACE INTO holdings (sub, sym, exch, market, qty, avg, ltp, close, inv, cur, pnl, pnl_pct, day_chg, day_pct, wt, score, fund_score, tech_score, signal, fundamentals_json, tech_json, score_breakdown_json) VALUES ('admin_local', 'CUK16', 'NSE', 'IN', 1, 100, 100, 100, 100, 100, 0, 0, 0, 0, 100, 50, 30, 20, 'Hold', '{}', ?, '{}')", (json.dumps({"bars": 250, "techSource": "kite", "rsi": 12.0, "lastDate": ""}),))
        p3c.execute("INSERT OR REPLACE INTO user_charts (sub, sym, market, series_json) VALUES ('guest_user', 'CUK16', 'IN', ?)", (json.dumps([["2026-12-25", 100, 100, 100, 100, 100]]),))
        ci.backfill_canonical_from_db(p3c)
        cuk_row16 = p3c.execute("SELECT tech_json FROM market_instruments WHERE market='IN' AND sym='CUK16'").fetchone()
        assert json.loads(cuk_row16["tech_json"])["rsi"] == 55.0, f"Guest chart date must not promote undated admin Kite tech: {cuk_row16['tech_json']}"
        # (y) Dual-market _needs_bare_protection allows IN bare chart rescale when US peer has .US chart
        p3c.execute("INSERT OR REPLACE INTO user_charts (sub, sym, market, series_json) VALUES ('admin_local', 'DUAL16', 'IN', ?)", (json.dumps([["2026-12-24", 200, 200, 200, 200, 100]]),))
        p3c.execute("INSERT OR REPLACE INTO user_charts (sub, sym, market, series_json) VALUES ('admin_local', 'DUAL16.US', 'US', ?)", (json.dumps([["2026-12-24", 50, 50, 50, 50, 100]]),))
        assert ulp15._needs_bare_protection(p3c, "admin_local", "DUAL16", "US") is False, "US holding with DUAL16.US chart must not block rescaling bare IN DUAL16 chart"
        assert ulp15._needs_bare_protection(p3c, "admin_local", "DUAL16", "IN") is True
        # (z) portfolio_rebuild drops stale fundamentals._typed when fund_map overrides ratios without invariant mutation
        fm16 = pr14._build_holding_record(
            {"sym": "FM16", "market": "IN", "currency": "INR", "name": "FM16", "exch": "NSE", "token": 0, "isin": "", "qty": 1, "cost": 100, "costUsd": None, "ltp": 100, "ltpUsd": None, "close": 100, "sector": "Other", "brokers": ["Zerodha Kite"]},
            {}, {("IN", "FM16"): {"sym": "FM16", "tier": "B", "fundScore": 15, "techScore": 20, "score": 35, "signal": "Sell", "signalReason": "Old", "scoreBreakdown": {"fundamental": {"valuation": 0}}, "tech": {"bars": 200, "t_score": 20}, "fundamentals": {"summary": "S", "bull": "B", "pe": "Negative", "patGrowth": "Loss", "_typed": {"pe": {"val": None, "status": "loss"}, "flags": ["LOSS_MAKER"]}}}},
            {}, {"IN:FM16": {"pe": "18.5x", "patGrowth": "+22.0%"}}, "", "", {}, set(), {}, {}
        )
        assert "_typed" not in fm16["fundamentals"], f"fund_map override must drop stale _typed: {fm16['fundamentals']}"

        # Pass 17 Layer 3 regressions
        # (aa) Plain rebuild does NOT resurrect cached _typed when prev_has_fund has no _typed
        cached17 = {"IN:FM16": {"tier": "B", "fundamentals": {"summary": "S", "bull": "B", "pe": "10.0x", "_typed": {"pe": {"val": 10.0, "status": "ok"}, "flags": ["QUARANTINED_SCALE_JUMP"]}}}}
        fm17 = pr14._build_holding_record(
            {"sym": "FM16", "market": "IN", "currency": "INR", "name": "FM16", "exch": "NSE", "token": 0, "isin": "", "qty": 1, "cost": 100, "costUsd": None, "ltp": 100, "ltpUsd": None, "close": 100, "sector": "Other", "brokers": ["Zerodha Kite"]},
            {}, {("IN", "FM16"): fm16}, cached17, {}, "", "", {}, set(), {}, {}
        )
        assert "_typed" not in fm17["fundamentals"], f"Plain rebuild must not resurrect stale cached _typed: {fm17['fundamentals']}"
        # (ab) persist_us_full_sync scales us_index_charts on 5:1 split even when QUARANTINED_SHORT_SERIES fires
        p3c.execute("INSERT OR REPLACE INTO market_instruments (market, sym, exch, name, sector, tier, ltp, close, day_chg, day_pct, fund_source, tech_source, fund_score, tech_score, score, signal, signal_reason, score_breakdown_json, fundamentals_json, tech_json, quality_flags_json, as_of_date, updated_at, prices_updated_at) VALUES ('US', 'QSPL17', 'NASDAQ', 'QSpl', 'Tech', 'A', 1000, 1000, 0, 0, 'yahoo', 'yahoo', 30, 20, 50, 'Hold', '', '{}', ?, ?, '[]', '2026-12-23', '2026-12-23T00:00:00Z', '2026-12-23T00:00:00Z')", (json.dumps({"pe": "20x"}), json.dumps({"bars": 200, "s50": 1000.0, "sl": 950.0, "hi52": 1100.0, "lo52": 800.0})))
        p3c.execute("INSERT OR REPLACE INTO us_index_charts (sym, series_json, updated_at) VALUES ('QSPL17', ?, '2026-12-23T00:00:00Z')", (json.dumps([["2026-12-23", 1000, 1000, 1000, 1000, 100]]),))
        uss16.persist_us_full_sync(p3c, {"QSPL17": {"sym": "QSPL17", "name": "QSpl", "exch": "NASDAQ", "sector": "Tech", "industry": "Software", "in_nasdaq100": 1, "in_sp500": 0}}, {"QSPL17": {"ltp": 202.0, "chg": 2.0, "pct": 1.0, "mcap": 100e9}}, {}, {"QSPL17": ([], {})})
        q_uc17 = json.loads(p3c.execute("SELECT series_json FROM us_index_charts WHERE sym='QSPL17'").fetchone()["series_json"])
        assert abs(q_uc17[0][4] - 200.0) < 0.2, f"persist_us_full_sync must scale us_index_charts on QUARANTINED_SHORT_SERIES split: {q_uc17}"

        # Pass 18 Layer 3 regressions
        # (ac) portfolio_rebuild rescales reused prev tech & user_charts on 5:1 split and US FX shift, and rescores on sector change
        p18_ratios = {}
        spl18 = pr14._build_holding_record(
            {"sym": "SPL18", "market": "IN", "currency": "INR", "name": "SPL18", "exch": "NSE", "token": 0, "isin": "", "qty": 5, "cost": 1000, "costUsd": None, "ltp": 200.0, "ltpUsd": None, "close": 200.0, "sector": "IT", "brokers": ["Zerodha Kite"]},
            {}, {("IN", "SPL18"): {"sym": "SPL18", "tier": "B", "sector": "IT", "ltp": 1000.0, "close": 1000.0, "fundScore": 30, "techScore": 20, "score": 50, "signal": "Hold", "signalReason": "Old", "scoreBreakdown": {"fundamental": {"valuation": 30}}, "tech": {"bars": 200, "s50": 1000.0, "sl": 950.0, "hi52": 1050.0, "lo52": 900.0, "t_score": 20}, "fundamentals": {"summary": "S", "bull": "B", "pe": "20x"}}},
            {}, {}, "", "", {}, set(), {}, {}, chart_rescale_ratios=p18_ratios,
        )
        assert abs(spl18["tech"]["s50"] - 200.0) < 1.0 and ("IN", "SPL18") in p18_ratios and abs(p18_ratios[("IN", "SPL18")] - 0.2) < 1e-4, f"portfolio_rebuild must rescale split prev tech: {spl18['tech']} {p18_ratios}"
        fx18_ratios = {}
        usfx18 = pr14._build_holding_record(
            {"sym": "USFX18", "market": "US", "currency": "USD", "name": "USFX18", "exch": "NASDAQ", "token": 0, "isin": "", "qty": 1, "cost": 8600, "costUsd": 100, "ltp": 9200.0, "ltpUsd": 100.0, "close": 9200.0, "sector": "Tech", "brokers": ["INDmoney"]},
            {}, {("US", "USFX18"): {"sym": "USFX18", "tier": "A", "sector": "Tech", "ltp": 8600.0, "ltpUsd": 100.0, "close": 8600.0, "fundScore": 30, "techScore": 20, "score": 50, "signal": "Hold", "signalReason": "Old", "scoreBreakdown": {"fundamental": {"valuation": 30}}, "tech": {"bars": 200, "s50": 8600.0, "sl": 8000.0, "hi52": 9000.0, "lo52": 7500.0, "t_score": 20}, "fundamentals": {"summary": "S", "bull": "B", "pe": "20x"}}},
            {}, {}, "", "", {}, set(), {}, {}, prev_usd_inr=86.0, eff_usd_inr=92.0, chart_rescale_ratios=fx18_ratios,
        )
        assert abs(usfx18["tech"]["s50"] - 9200.0) < 2.0 and ("US", "USFX18") in fx18_ratios, f"portfolio_rebuild must rescale US prev tech on FX shift: {usfx18['tech']} {fx18_ratios}"
        sec18 = pr14._build_holding_record(
            {"sym": "NBFC18", "market": "IN", "currency": "INR", "name": "NBFC18", "exch": "NSE", "token": 0, "isin": "", "qty": 1, "cost": 100, "costUsd": None, "ltp": 100.0, "ltpUsd": None, "close": 100.0, "sector": "Financial Services", "brokers": ["Zerodha Kite"]},
            {}, {("IN", "NBFC18"): {"sym": "NBFC18", "tier": "B", "sector": "Other", "ltp": 100.0, "close": 100.0, "fundScore": 1, "techScore": 20, "score": 21, "signal": "Sell", "signalReason": "Old", "scoreBreakdown": {"fundamental": {"valuation": 1}}, "tech": {"bars": 200, "t_score": 20}, "fundamentals": {"summary": "S", "bull": "B", "pe": "15x", "roe": "18%", "de": "4.5"}}},
            {}, {}, "", "", {}, set(), {}, {},
        )
        assert sec18["sector"] == "Financial Services" and sec18["signalReason"] != "Old", f"sector change must trigger rescore: {sec18}"

        # (ad) upsert_canonical_records syncs/rescales restored prev_t on kite_protected & QUARANTINED_SHORT_SERIES, and preserves tech_source='kite' when safe_t.techSource=='kite'
        p3c.execute("INSERT OR REPLACE INTO market_instruments (market, sym, exch, name, sector, tier, ltp, close, day_chg, day_pct, fund_source, tech_source, fund_score, tech_score, score, signal, signal_reason, score_breakdown_json, fundamentals_json, tech_json, quality_flags_json, as_of_date, updated_at, prices_updated_at) VALUES ('IN', 'KSPL18', 'NSE', 'KSpl', 'IT', 'B', 1000, 1000, 0, 0, 'screener', 'kite', 30, 20, 50, 'Hold', '', '{}', ?, ?, '[]', '2026-12-23', '2026-12-23T00:00:00Z', '2026-12-23T00:00:00Z')", (json.dumps({"pe": "20x"}), json.dumps({"bars": 250, "techSource": "kite", "s50": 1000.0, "sl": 970.0, "hi52": 1010.0, "lo52": 900.0})))
        ci.upsert_canonical_records(p3c, [{"market": "IN", "sym": "KSPL18", "exch": "NSE", "name": "KSpl", "sector": "IT", "tier": "B", "ltp": 200.0, "close": 200.0, "day_chg": 0, "day_pct": 0, "fund_source": "screener", "tech_source": "bhavcopy", "fundamentals": {"pe": "20x"}, "tech": {"bars": 250, "s50": 200.0}}])
        kr18 = p3c.execute("SELECT tech_source, tech_json FROM market_instruments WHERE market='IN' AND sym='KSPL18'").fetchone()
        assert kr18["tech_source"] == "kite" and abs(json.loads(kr18["tech_json"])["s50"] - 200.0) < 1.0, f"kite_protected must rescale prev_t on split: {dict(kr18)}"
        ci.upsert_canonical_records(p3c, [{"market": "IN", "sym": "KSPL18", "exch": "NSE", "name": "KSpl", "sector": "IT", "tier": "B", "ltp": 205.0, "close": 200.0, "day_chg": 5, "day_pct": 2.5, "fund_source": "screener", "tech_source": "bhavcopy", "fundamentals": {"pe": "20x"}, "tech": {"bars": 251, "techSource": "kite", "s50": 201.0}}])
        kr18b = p3c.execute("SELECT tech_source FROM market_instruments WHERE market='IN' AND sym='KSPL18'").fetchone()
        assert kr18b["tech_source"] == "kite", f"Incoming kite techSource must keep tech_source='kite': {kr18b['tech_source']}"

        # (ae) backfill_canonical_from_db promotes newer full Kite holding over older full Kite index_stocks, and syncs non-index user_charts across users
        p3c.execute("INSERT OR REPLACE INTO index_stocks (sym, name, exch, sector, ltp, close, day_chg, day_pct, in_nifty500, fund_score, tech_score, score, signal, fundamentals_json, tech_json, score_breakdown_json, updated_at) VALUES ('KF18', 'Kf', 'NSE', 'IT', 100, 100, 0, 0, 1, 30, 20, 50, 'Hold', '{}', ?, '{}', '2026-12-20T00:00:00Z')", (json.dumps({"bars": 250, "techSource": "kite", "rsi": 40.0, "lastDate": "2026-12-20"}),))
        p3c.execute("INSERT OR REPLACE INTO holdings (sub, sym, exch, market, qty, avg, ltp, close, inv, cur, pnl, pnl_pct, day_chg, day_pct, wt, score, fund_score, tech_score, signal, fundamentals_json, tech_json, score_breakdown_json) VALUES ('admin_local', 'KF18', 'NSE', 'IN', 1, 100, 100, 100, 100, 100, 0, 0, 0, 0, 100, 50, 30, 20, 'Hold', '{}', ?, '{}')", (json.dumps({"bars": 251, "techSource": "kite", "rsi": 62.0, "lastDate": "2026-12-26"}),))
        p3c.execute("INSERT OR REPLACE INTO holdings (sub, sym, exch, market, qty, avg, ltp, close, inv, cur, pnl, pnl_pct, day_chg, day_pct, wt, score, fund_score, tech_score, signal, fundamentals_json, tech_json, score_breakdown_json) VALUES ('admin_local', 'NONIDX18', 'NSE', 'IN', 1, 100, 100, 100, 100, 100, 0, 0, 0, 0, 100, 50, 30, 20, 'Hold', '{}', ?, '{}')", (json.dumps({"bars": 3, "techSource": "kite", "rsi": 55.0, "lastDate": "2026-12-26"}),))
        p3c.execute("INSERT OR REPLACE INTO user_charts (sub, sym, market, series_json) VALUES ('admin_local', 'NONIDX18', 'IN', ?)", (json.dumps([["2026-12-24", 100, 100, 100, 100, 10], ["2026-12-25", 100, 100, 100, 100, 10], ["2026-12-26", 100, 100, 100, 100, 10]]),))
        pydb.ensure_user(p3c, "guest_18")
        p3c.execute("INSERT OR REPLACE INTO holdings (sub, sym, exch, market, qty, avg, ltp, close, inv, cur, pnl, pnl_pct, day_chg, day_pct, wt, score, fund_score, tech_score, signal, fundamentals_json, tech_json, score_breakdown_json) VALUES ('guest_18', 'NONIDX18', 'NSE', 'IN', 1, 100, 100, 100, 100, 100, 0, 0, 0, 0, 100, 50, 30, 20, 'Hold', '{}', ?, '{}')", (json.dumps({"bars": 1, "rsi": 30.0, "lastDate": "2026-12-20"}),))
        p3c.execute("INSERT OR REPLACE INTO user_charts (sub, sym, market, series_json) VALUES ('guest_18', 'NONIDX18', 'IN', ?)", (json.dumps([["2026-12-20", 100, 100, 100, 100, 10]]),))
        ci.backfill_canonical_from_db(p3c)
        assert json.loads(p3c.execute("SELECT tech_json FROM market_instruments WHERE market='IN' AND sym='KF18'").fetchone()["tech_json"])["lastDate"] == "2026-12-26", "Newer Kite holding must be promoted over older full Kite index_stocks"
        assert len(json.loads(p3c.execute("SELECT series_json FROM user_charts WHERE sub='guest_18' AND sym='NONIDX18'").fetchone()["series_json"])) == 3, "Non-index user_charts must sync from best_non_idx across users"

        # (af) update_live_prices does not drift low-priced US stock at constant FX; us_sync_store omits NASDAQ_FALLBACK when quarantined over Yahoo
        p18_hs = [{"sym": "PENNY18", "market": "US", "exch": "NASDAQ", "qty": 10, "ltpUsd": 0.50, "ltp": 46.47, "close": 46.47, "inv": 460, "cur": 464.7, "tech": {"s50": 100.0, "refC1M": 100.0}}]
        for _ in range(5):
            ulp15.apply_quotes_to_holdings(p18_hs, {}, {}, fx=92.93, fallback_old_fx=92.93)
        assert p18_hs[0]["tech"]["s50"] == 100.0, f"Low-priced US stock must not drift at constant FX: {p18_hs[0]['tech']}"
        p3c.execute("INSERT OR REPLACE INTO market_instruments (market, sym, exch, name, sector, tier, ltp, close, day_chg, day_pct, fund_source, tech_source, fund_score, tech_score, score, signal, signal_reason, score_breakdown_json, fundamentals_json, tech_json, quality_flags_json, as_of_date, updated_at, prices_updated_at) VALUES ('US', 'NFQ18', 'NASDAQ', 'Nfq', 'Tech', 'A', 100, 100, 0, 0, 'yahoo', 'yahoo', 30, 20, 50, 'Hold', '', '{}', ?, ?, '[]', '2026-12-23', '2026-12-23T00:00:00Z', '2026-12-23T00:00:00Z')", (json.dumps({"pe": "20x", "pb": "5x", "roe": "20%", "de": "0.5", "opm": "25%", "npm": "18%"}), json.dumps({"bars": 200})))
        uss16.persist_us_full_sync(p3c, {"NFQ18": {"sym": "NFQ18", "name": "Nfq", "exch": "NASDAQ", "sector": "Tech", "industry": "Software", "in_nasdaq100": 1, "in_sp500": 0}}, {"NFQ18": {"ltp": 100.0, "chg": 0.0, "pct": 0.0, "mcap": 100e9}}, {"NFQ18": {"_nasdaqFallback": True, "pe": "N/A", "pb": "N/A", "roe": "N/A", "de": "N/A", "opm": "N/A", "npm": "N/A"}}, {})
        nfq_row18 = p3c.execute("SELECT fund_source, quality_flags_json FROM market_instruments WHERE market='US' AND sym='NFQ18'").fetchone()
        assert nfq_row18["fund_source"] == "yahoo" and "NASDAQ_FALLBACK" not in json.loads(nfq_row18["quality_flags_json"]), f"Quarantined Nasdaq fallback must not stamp NASDAQ_FALLBACK onto preserved Yahoo row: {dict(nfq_row18)}"

        # Pass 19 Layer 3 regressions
        # (ag) upsert_canonical_records strips NASDAQ_FALLBACK from incoming extra_flags when fund_quarantined & keeps prev NASDAQ_FALLBACK
        ci.upsert_canonical_records(p3c, [{"market": "US", "sym": "NFQ18", "exch": "NASDAQ", "name": "Nfq", "sector": "Tech", "tier": "A", "ltp": 100.0, "close": 100.0, "day_chg": 0, "day_pct": 0, "fund_source": "nasdaq", "tech_source": "yahoo", "fundamentals": {"pe": "N/A", "pb": "N/A", "roe": "N/A", "de": "N/A", "opm": "N/A", "npm": "N/A"}, "tech": {"bars": 200}, "extra_flags": ["NASDAQ_FALLBACK"]}])
        nfq_row19 = p3c.execute("SELECT fund_source, quality_flags_json FROM market_instruments WHERE market='US' AND sym='NFQ18'").fetchone()
        assert nfq_row19["fund_source"] == "yahoo" and "NASDAQ_FALLBACK" not in json.loads(nfq_row19["quality_flags_json"]), f"upsert_canonical_records leaked NASDAQ_FALLBACK on quarantine: {dict(nfq_row19)}"
        # (ah) >4-decimal US quote does not drift across repeated apply_quotes_to_holdings at constant FX
        p19_hs = [{"sym": "SUBP19", "market": "US", "exch": "NASDAQ", "qty": 10, "ltpUsd": 0.1, "ltp": 9.29, "close": 9.29, "inv": 92.9, "cur": 92.9, "tech": {"s50": 10.0, "refC1M": 10.0}}]
        for _ in range(15):
            ulp15.apply_quotes_to_holdings(p19_hs, {}, {"SUBP19": {"ltp_usd": 0.100049, "close_usd": 0.100049}}, fx=92.93, fallback_old_fx=92.93)
        assert p19_hs[0]["tech"]["s50"] == 10.0, f">4-dec US quote must not drift: {p19_hs[0]['tech']}"
        # (ai) dual-market watchlist bare chart rescale on split
        import save_watchlist_item as swi19
        p3c.execute("INSERT OR REPLACE INTO watchlist_items (sub, sym, market, exch, position, status, added_at, updated_at, data_json) VALUES ('admin_local', 'HAL19', 'IN', 'NSE', 1, 'ready', '2026-12-01', '2026-12-01', '{}')")
        p3c.execute("INSERT OR REPLACE INTO watchlist_items (sub, sym, market, exch, position, status, added_at, updated_at, data_json) VALUES ('admin_local', 'HAL19', 'US', 'NYSE', 2, 'ready', '2026-12-01', '2026-12-01', '{}')")
        p3c.execute("INSERT OR REPLACE INTO user_charts (sub, sym, market, series_json) VALUES ('admin_local', 'HAL19', 'IN', ?)", (json.dumps([["2026-12-24", 1000, 1000, 1000, 1000, 100]]),))
        p3c.execute("INSERT OR REPLACE INTO user_charts (sub, sym, market, series_json) VALUES ('admin_local', 'HAL19.US', 'US', ?)", (json.dumps([["2026-12-24", 3000, 3000, 3000, 3000, 100]]),))
        swi19.upsert_watchlist_stock(p3c, "admin_local", "HAL19", "NSE", "IN", {"sym": "HAL19", "ltp": 500}, None, None, "2026-12-26T00:00:00Z", write_shared_cache=False, chart_split_ratio=0.5)
        hal19_in = json.loads(p3c.execute("SELECT series_json FROM user_charts WHERE sub='admin_local' AND sym='HAL19'").fetchone()["series_json"])
        hal19_us = json.loads(p3c.execute("SELECT series_json FROM user_charts WHERE sub='admin_local' AND sym='HAL19.US'").fetchone()["series_json"])
        assert abs(hal19_in[0][4] - 500.0) < 0.1 and abs(hal19_us[0][4] - 3000.0) < 0.1, f"Dual-market watchlist bare chart split rescale failed: in={hal19_in} us={hal19_us}"

        # Pass 20 Layer 3 regressions
        # (aj) portfolio_rebuild cache-reuse split detection reads c_ser[-1][1] (close), not [4] (bbLo)
        rally_cache20 = {"IN:RLY20": {"tier": "B", "tech": {"bars": 25, "s20": 70.0, "hi52": 100.0, "lo52": 40.0, "t_score": 25}, "series": [["2026-12-24", 100.0, 65.0, 120.0, 10.0, 99.0, 101.0, 98.0]], "score": 60, "fundScore": 35, "techScore": 25, "signal": "Hold"}}
        rly_charts20 = {}
        rly20 = pr14._build_holding_record(
            {"sym": "RLY20", "market": "IN", "currency": "INR", "name": "RLY20", "exch": "NSE", "token": 0, "isin": "", "qty": 1, "cost": 100, "costUsd": None, "ltp": 100.0, "ltpUsd": None, "close": 100.0, "sector": "IT", "brokers": ["Zerodha Kite"]},
            {}, {}, rally_cache20, {}, "", "", {}, set(), rly_charts20, {},
        )
        assert rly20["tech"]["s20"] == 70.0 and rly_charts20["RLY20"][1][0][1] == 100.0, f"Low bbLo must not trigger spurious reverse-split scaling: {rly20['tech']} {rly_charts20}"
        # (ak) legacy US cache without usdInr must not leak cached score onto bars=0 holding
        leg_us_cache20 = {"US:LEG20": {"tier": "A", "tech": {"bars": 200, "s20": 8000.0, "t_score": 37}, "series": [["2026-12-24", 8000.0, 8000.0, 8200.0, 7800.0]], "score": 82, "fundScore": 45, "techScore": 37, "signal": "Strong Buy", "signalReason": "Legacy"}}
        leg20 = pr14._build_holding_record(
            {"sym": "LEG20", "market": "US", "currency": "USD", "name": "LEG20", "exch": "NASDAQ", "token": 0, "isin": "", "qty": 1, "cost": 9300, "costUsd": 100, "ltp": 9300.0, "ltpUsd": 100.0, "close": 9300.0, "sector": "Tech", "brokers": ["INDmoney"]},
            {}, {}, leg_us_cache20, {}, "", "", {}, set(), {}, {}, eff_usd_inr=93.0,
        )
        assert leg20["tech"]["bars"] == 0 and leg20["score"] != 82 and leg20["signal"] != "Strong Buy", f"Legacy US cache without usdInr must not leak score onto bars=0 holding: {leg20}"
        # (al) unquoted US FX revaluation rounds ltp_usd to 4 decimals before computing ltp
        uq20 = [{"sym": "UQ20", "market": "US", "exch": "NASDAQ", "qty": 100, "ltp": 0.04, "close": 0.04, "inv": 4.0, "cur": 4.0, "tech": {}}]
        ulp15.apply_quotes_to_holdings(uq20, {}, {}, fx=92.93, fallback_old_fx=86.0)
        assert abs(uq20[0]["ltpUsd"] * 92.93 - uq20[0]["ltp"]) <= 0.005 + 1e-9, f"Unquoted US FX reval must round ltpUsd before INR ltp: {uq20[0]}"
        # Pass 21 Layer 3 regressions:
        # (am) prev_has_tech=True with missing user_charts must not copy legacy unscaled US cache series;
        #      prev_has_tech=False with existing watchlist chart must still emit rescaled cached series
        leg_ch21 = {}
        pr14._build_holding_record(
            {"sym": "LEG21", "market": "US", "currency": "USD", "name": "LEG21", "exch": "NASDAQ", "token": 0, "isin": "", "qty": 1, "cost": 9293, "costUsd": 100, "ltp": 9293.0, "ltpUsd": 100.0, "close": 9293.0, "sector": "Tech", "brokers": ["INDmoney"]},
            {}, {("US", "LEG21"): {"sym": "LEG21", "market": "US", "ltp": 9293.0, "ltpUsd": 100.0, "close": 9293.0, "tech": {"bars": 200, "s50": 9200.0}}},
            {"US:LEG21": {"tech": {"bars": 200, "s50": 8600.0}, "series": [["2026-12-24", 8600.0, 8600.0, 8700.0, 8500.0]]}},
            {}, "", "", {}, set(), leg_ch21, {}, eff_usd_inr=92.93,
        )
        assert "LEG21" not in leg_ch21, f"prev_has_tech=True must not leak legacy unscaled US cache series: {leg_ch21}"
        wl_ch21 = {}
        pr14._build_holding_record(
            {"sym": "WLSC21", "market": "US", "currency": "USD", "name": "WLSC21", "exch": "NASDAQ", "token": 0, "isin": "", "qty": 1, "cost": 9300, "costUsd": 100, "ltp": 9300.0, "ltpUsd": 100.0, "close": 9300.0, "sector": "Tech", "brokers": ["INDmoney"]},
            {}, {},
            {"US:WLSC21": {"usdInr": 86.0, "tech": {"bars": 200, "s50": 8600.0}, "series": [["2026-12-24", 8600.0, 8600.0, 8700.0, 8500.0]]}},
            {}, "", "", {"WLSC21": "US"}, set(), wl_ch21, {"WLSC21": "US"}, eff_usd_inr=93.0,
        )
        assert "WLSC21" in wl_ch21 and abs(wl_ch21["WLSC21"][1][0][1] - 9300.0) < 1.0, f"adopted rescaled cached series must overwrite stale watchlist chart: {wl_ch21}"
        # (an) upsert_canonical_records protects Kite >=200-bar tech against omitted tech_source and same-date/stale Kite-to-Kite downgrades
        p3c.execute("INSERT OR REPLACE INTO market_instruments (market, sym, exch, name, sector, tier, ltp, close, day_chg, day_pct, fund_source, tech_source, fund_score, tech_score, score, signal, signal_reason, score_breakdown_json, fundamentals_json, tech_json, quality_flags_json, as_of_date, updated_at, prices_updated_at) VALUES ('IN', 'KP21', 'NSE', 'KP21', 'IT', 'B', 1000, 1000, 0, 0, 'screener', 'kite', 30, 20, 50, 'Hold', '', '{}', ?, ?, '[]', '2026-12-26', '2026-12-26T00:00:00Z', '2026-12-26T00:00:00Z')", (json.dumps({"pe": "20x"}), json.dumps({"bars": 250, "techSource": "kite", "rsi": 55.0, "lastDate": "2026-12-26"})))
        ci.upsert_canonical_records(p3c, [{"market": "IN", "sym": "KP21", "exch": "NSE", "name": "KP21", "sector": "IT", "tier": "B", "ltp": 1000, "close": 1000, "fundamentals": {"pe": "20x"}, "tech": {"bars": 250, "rsi": 12.0, "lastDate": "2026-12-26"}}])
        kp21_a = json.loads(p3c.execute("SELECT tech_json FROM market_instruments WHERE market='IN' AND sym='KP21'").fetchone()["tech_json"])
        assert kp21_a.get("techSource") == "kite" and kp21_a.get("rsi") == 55.0, f"Omitted tech_source non-Kite must not overwrite Kite: {kp21_a}"
        ci.upsert_canonical_records(p3c, [{"market": "IN", "sym": "KP21", "exch": "NSE", "name": "KP21", "sector": "IT", "tier": "B", "ltp": 1000, "close": 1000, "tech_source": "kite", "fundamentals": {"pe": "20x"}, "tech": {"bars": 200, "techSource": "kite", "rsi": 22.0, "lastDate": "2026-12-26"}}])
        kp21_b = json.loads(p3c.execute("SELECT tech_json FROM market_instruments WHERE market='IN' AND sym='KP21'").fetchone()["tech_json"])
        assert kp21_b.get("bars") == 250 and kp21_b.get("rsi") == 55.0, f"Same-date shorter Kite must not downgrade Kite canonical: {kp21_b}"
        # (ao) backfill_canonical_from_db skips non-admin non-index stub when admin exists
        p3c.execute("INSERT OR REPLACE INTO holdings (sub, sym, exch, market, qty, avg, ltp, close, inv, cur, pnl, pnl_pct, day_chg, day_pct, wt, score, fund_score, tech_score, signal, fundamentals_json, tech_json, score_breakdown_json) VALUES ('guest_18', 'STUBNA21', 'NSE', 'IN', 1, 100, 100, 100, 100, 100, 0, 0, 0, 0, 100, 50, 30, 20, 'Hold', '{}', ?, '{}')", (json.dumps({"bars": 0}),))
        ci.backfill_canonical_from_db(p3c)
        assert p3c.execute("SELECT 1 FROM market_instruments WHERE market='IN' AND sym='STUBNA21'").fetchone() is None, "Non-admin non-index stub must not enter market_instruments when admin exists"
        # Pass 22 Layer 3 regressions:
        # (ap) newer-date partial (50-199-bar) Kite must not downgrade >=200-bar Kite or Bhavcopy canonical rows
        ci.upsert_canonical_records(p3c, [{"market": "IN", "sym": "KP21", "exch": "NSE", "name": "KP21", "sector": "IT", "tier": "B", "ltp": 1000, "close": 1000, "tech_source": "kite", "fundamentals": {"pe": "20x"}, "tech": {"bars": 100, "techSource": "kite", "rsi": 19.0, "lastDate": "2026-12-28"}}])
        kp22 = json.loads(p3c.execute("SELECT tech_json FROM market_instruments WHERE market='IN' AND sym='KP21'").fetchone()["tech_json"])
        assert kp22.get("bars") == 250 and kp22.get("rsi") == 55.0, f"Newer partial Kite (100 bars) must not downgrade 250-bar Kite canonical: {kp22}"
        p3c.execute("INSERT OR REPLACE INTO market_instruments (market, sym, exch, name, sector, tier, ltp, close, day_chg, day_pct, fund_source, tech_source, fund_score, tech_score, score, signal, signal_reason, score_breakdown_json, fundamentals_json, tech_json, quality_flags_json, as_of_date, updated_at, prices_updated_at) VALUES ('IN', 'BP22', 'NSE', 'BP22', 'IT', 'B', 1000, 1000, 0, 0, 'screener', 'bhavcopy', 30, 20, 50, 'Hold', '', '{}', ?, ?, '[]', '2026-12-26', '2026-12-26T00:00:00Z', '2026-12-26T00:00:00Z')", (json.dumps({"pe": "20x"}), json.dumps({"bars": 250, "rsi": 52.0, "lastDate": "2026-12-26"})))
        ci.upsert_canonical_records(p3c, [{"market": "IN", "sym": "BP22", "exch": "NSE", "name": "BP22", "sector": "IT", "tier": "B", "ltp": 1000, "close": 1000, "tech_source": "kite", "fundamentals": {"pe": "20x"}, "tech": {"bars": 100, "techSource": "kite", "rsi": 19.0, "lastDate": "2026-12-28"}}])
        bp22_row = p3c.execute("SELECT tech_source, tech_json FROM market_instruments WHERE market='IN' AND sym='BP22'").fetchone()
        assert bp22_row["tech_source"] == "bhavcopy" and json.loads(bp22_row["tech_json"]).get("bars") == 250, f"Partial Kite must not overwrite full Bhavcopy canonical: {dict(bp22_row)}"
        # Pass 23 Layer 3 regressions:
        # (aq) _propagate_to_index_tables must NOT inherit stale _typed.techSource='kite' when Bhavcopy replaces <200-bar Kite
        import refresh_portfolio_indicators as rpi23
        p3c.execute("INSERT OR REPLACE INTO index_stocks (sym, name, exch, sector, in_nifty500, ltp, close, day_chg, day_pct, fund_score, tech_score, score, signal, fundamentals_json, tech_json, score_breakdown_json, updated_at) VALUES ('VISL23', 'Visl23', 'NSE', 'Metal', 1, 100, 100, 0, 0, 30, 20, 50, 'Hold', ?, ?, '{}', '2026-12-24T00:00:00Z')", (json.dumps({"pe": "20x", "_typed": {"techSource": "kite"}}), json.dumps({"bars": 134, "techSource": "kite", "rsi": 40.0, "lastDate": "2026-12-24"})))
        _, _, prop23 = rpi23._propagate_to_index_tables(p3c, {"VISL23": {"fundamentals": {"pe": "20x"}, "tech": {"bars": 250, "rsi": 48.0, "lastDate": "2026-12-26"}}}, {}, "2026-12-26T00:00:00Z")
        v23_f = json.loads(p3c.execute("SELECT fundamentals_json FROM index_stocks WHERE sym='VISL23'").fetchone()["fundamentals_json"])
        assert (v23_f.get("_typed") or {}).get("techSource") == "bhavcopy" and prop23[0]["tech_source"] == "bhavcopy", f"Bhavcopy replacing <200-bar Kite must not inherit kite techSource: {v23_f} {prop23}"
        # (ar) upsert_canonical_records blocks shorter/stale Kite on <200-bar IN rows
        p3c.execute("INSERT OR REPLACE INTO market_instruments (market, sym, exch, name, sector, tier, ltp, close, day_chg, day_pct, fund_source, tech_source, fund_score, tech_score, score, signal, signal_reason, score_breakdown_json, fundamentals_json, tech_json, quality_flags_json, as_of_date, updated_at, prices_updated_at) VALUES ('IN', 'SHORT23', 'NSE', 'S23', 'IT', 'B', 100, 100, 0, 0, 'screener', 'bhavcopy', 30, 20, 50, 'Hold', '', '{}', ?, ?, '[]', '2026-12-24', '2026-12-24T00:00:00Z', '2026-12-24T00:00:00Z')", (json.dumps({"pe": "20x"}), json.dumps({"bars": 180, "rsi": 50.0, "lastDate": "2026-12-24"})))
        ci.upsert_canonical_records(p3c, [{"market": "IN", "sym": "SHORT23", "exch": "NSE", "name": "S23", "sector": "IT", "tier": "B", "ltp": 100, "close": 100, "tech_source": "kite", "fundamentals": {"pe": "20x"}, "tech": {"bars": 100, "techSource": "kite", "rsi": 20.0, "lastDate": "2026-12-20"}}])
        s23_r = p3c.execute("SELECT tech_source, tech_json FROM market_instruments WHERE market='IN' AND sym='SHORT23'").fetchone()
        assert s23_r["tech_source"] == "bhavcopy" and json.loads(s23_r["tech_json"]).get("bars") == 180, f"Shorter Kite must not downgrade <200-bar canonical row: {dict(s23_r)}"
        # Pass 24 Layer 3 regressions:
        # (as) upsert_canonical_records with omitted tech_source replacing <200-bar Kite must not inherit tech_source='kite'
        p3c.execute("INSERT OR REPLACE INTO market_instruments (market, sym, exch, name, sector, tier, ltp, close, day_chg, day_pct, fund_source, tech_source, fund_score, tech_score, score, signal, signal_reason, score_breakdown_json, fundamentals_json, tech_json, quality_flags_json, as_of_date, updated_at, prices_updated_at) VALUES ('IN', 'E2E24', 'NSE', 'E2E24', 'IT', 'B', 1000, 1000, 0, 0, 'screener', 'kite', 30, 20, 50, 'Hold', '', '{}', ?, ?, '[]', '2026-12-24', '2026-12-24T00:00:00Z', '2026-12-24T00:00:00Z')", (json.dumps({"pe": "20x"}), json.dumps({"bars": 135, "techSource": "kite", "rsi": 42.0, "lastDate": "2026-12-24"})))
        ci.upsert_canonical_records(p3c, [{"market": "IN", "sym": "E2E24", "exch": "NSE", "name": "E2E24", "sector": "IT", "tier": "B", "ltp": 1000, "close": 1000, "fundamentals": {"pe": "20x"}}])
        assert p3c.execute("SELECT tech_source FROM market_instruments WHERE market='IN' AND sym='E2E24'").fetchone()["tech_source"] == "kite"
        ci.upsert_canonical_records(p3c, [{"market": "IN", "sym": "E2E24", "exch": "NSE", "name": "E2E24", "sector": "IT", "tier": "B", "ltp": 1000, "close": 1000, "fundamentals": {"pe": "20x"}, "tech": {"bars": 252, "rsi": 52.0, "lastDate": "2026-12-23"}}])
        e2e24_r = p3c.execute("SELECT tech_source, tech_json FROM market_instruments WHERE market='IN' AND sym='E2E24'").fetchone()
        assert e2e24_r["tech_source"] == "bhavcopy" and json.loads(e2e24_r["tech_json"]).get("bars") == 252, f"Non-Kite replacement with omitted tech_source must switch to bhavcopy: {dict(e2e24_r)}"
        # (at) upsert_canonical_records uses prev.as_of_date when prev_t.lastDate is absent
        p3c.execute("INSERT OR REPLACE INTO market_instruments (market, sym, exch, name, sector, tier, ltp, close, day_chg, day_pct, fund_source, tech_source, fund_score, tech_score, score, signal, signal_reason, score_breakdown_json, fundamentals_json, tech_json, quality_flags_json, as_of_date, updated_at, prices_updated_at) VALUES ('IN', 'AOD24', 'NSE', 'AOD24', 'IT', 'B', 100, 100, 0, 0, 'screener', 'bhavcopy', 30, 20, 50, 'Hold', '', '{}', ?, ?, '[]', '2026-12-24', '2026-12-24T00:00:00Z', '2026-12-24T00:00:00Z')", (json.dumps({"pe": "20x"}), json.dumps({"bars": 252, "rsi": 55.0})))
        ci.upsert_canonical_records(p3c, [{"market": "IN", "sym": "AOD24", "exch": "NSE", "name": "AOD24", "sector": "IT", "tier": "B", "ltp": 100, "close": 100, "tech_source": "kite", "fundamentals": {"pe": "20x"}, "tech": {"bars": 200, "techSource": "kite", "rsi": 22.0, "lastDate": "2026-12-20"}}])
        aod24_r = p3c.execute("SELECT tech_source, tech_json FROM market_instruments WHERE market='IN' AND sym='AOD24'").fetchone()
        assert aod24_r["tech_source"] == "bhavcopy" and json.loads(aod24_r["tech_json"]).get("bars") == 252, f"Stale Kite must be blocked using prev.as_of_date: {dict(aod24_r)}"
        # (au) portfolio_rebuild backfills tech.lastDate from series[-1][0] on legacy enrichment_cache
        import portfolio_rebuild as pr24
        pydb.ensure_user(p3c, "p24_u")
        p3c.execute("INSERT OR REPLACE INTO enrichment_cache (cache_key, data_json, updated_at) VALUES ('IN:HYD24', ?, '2026-12-23T00:00:00Z')", (json.dumps({"tech": {"bars": 252, "rsi": 50.0}, "series": [["2026-12-23", 100.0, 99.0, 105.0, 95.0, 99.0, 101.0, 98.0]]}),))
        p3c.execute("INSERT INTO broker_holdings (sub, broker_id, market, sym, name, exch, token, isin, currency, qty, avg, ltp, close, pnl) VALUES ('p24_u', 'zerodha', 'IN', 'HYD24', 'Hyd24', 'NSE', 0, '', 'INR', 5, 100, 100, 100, 0)")
        p3c.commit()
        port24 = pr24.rebuild_user_portfolio(p3c, "p24_u", {})
        hyd24 = next(h for h in port24["holdings"] if h["sym"] == "HYD24")
        assert hyd24["tech"].get("lastDate") == "2026-12-23", f"Cached tech hydration must backfill lastDate from series: {hyd24['tech']}"
        # (av) refresh_user_holdings raw_candles guards stale/shorter non-Kite downgrades for holdings and watchlist
        import datetime as _dt24
        base_d24 = _dt24.date(2025, 12, 1)
        stale_250 = [{"date": (base_d24 + _dt24.timedelta(days=i)).isoformat(), "open": 500.0, "high": 510.0, "low": 490.0, "close": 500.0 + (i % 5)} for i in range(250)]
        stale_250[-1]["date"] = "2026-12-23"
        stale_132 = stale_250[:132]
        pydb.ensure_user(p3c, "p24_adm")
        p3c.execute("INSERT OR REPLACE INTO user_portfolios (sub, as_of, cash, prices_updated_at, summary_json, sectors_json) VALUES ('p24_adm', '2026-12-24', 0, '2026-12-24T00:00:00Z', '{}', '[]')")
        p3c.execute("INSERT OR REPLACE INTO holdings (sub, sym, market, exch, currency, token, isin, name, sector, tier, qty, avg, ltp, close, inv, cur, pnl, pnl_pct, day_chg, day_pct, wt, fundamentals_json, tech_json) VALUES ('p24_adm', 'REL24', 'IN', 'NSE', 'INR', 0, '', 'Rel24', 'Energy', 'A', 1, 500, 500, 500, 500, 500, 0, 0, 0, 0, 50, ?, ?)", (json.dumps({"pe": "20x"}), json.dumps({"bars": 250, "rsi": 55.0, "t_score": 25, "lastDate": "2026-12-24"})))
        p3c.execute("INSERT OR REPLACE INTO holdings (sub, sym, market, exch, currency, token, isin, name, sector, tier, qty, avg, ltp, close, inv, cur, pnl, pnl_pct, day_chg, day_pct, wt, fundamentals_json, tech_json) VALUES ('p24_adm', 'VISL24', 'IN', 'NSE', 'INR', 0, '', 'Visl24', 'Metal', 'B', 1, 500, 500, 500, 500, 500, 0, 0, 0, 0, 50, ?, ?)", (json.dumps({"pe": "20x"}), json.dumps({"bars": 134, "rsi": 44.0, "techSource": "kite", "t_score": 20, "lastDate": "2026-12-24"})))
        p3c.execute("INSERT OR REPLACE INTO watchlist_items (sub, sym, market, exch, position, status, added_at, updated_at, data_json) VALUES ('p24_adm', 'WLST24', 'IN', 'NSE', 0, 'ready', '2026-12-20T00:00:00Z', '2026-12-20T00:00:00Z', ?)", (json.dumps({"sym": "WLST24", "market": "IN", "status": "ready", "ltp": 500.0, "fundamentals": {"pe": "20x"}, "tech": {"bars": 250, "rsi": 58.0, "lastDate": "2026-12-24"}}),))
        p3c.commit()
        feeds_p24 = {"has_tt": True, "tt_map": {}, "has_bhav": True, "bhav_candles": {"REL24": stale_250, "VISL24": stale_132, "WLST24": stale_250}, "kite_daily_candles": {}, "yahoo_init": True, "yahoo_sess": None, "yahoo_crumb": "", "v7_in": {"REL24": None, "VISL24": None, "WLST24": None}, "sc_map": {"REL24": {}, "VISL24": {}, "WLST24": {}}}
        orig_y24 = pif.fetch_best_in_yahoo_candles
        try:
            pif.fetch_best_in_yahoo_candles = lambda *a, **kw: ({}, [])
            rpi23.refresh_user_holdings(p3c, "p24_adm", market="IN", write_shared_cache=False, shared_feeds=feeds_p24)
        finally:
            pif.fetch_best_in_yahoo_candles = orig_y24
        rel24_t = json.loads(p3c.execute("SELECT tech_json FROM holdings WHERE sub='p24_adm' AND sym='REL24'").fetchone()["tech_json"])
        visl24_t = json.loads(p3c.execute("SELECT tech_json FROM holdings WHERE sub='p24_adm' AND sym='VISL24'").fetchone()["tech_json"])
        wlst24_t = json.loads(p3c.execute("SELECT data_json FROM watchlist_items WHERE sub='p24_adm' AND sym='WLST24'").fetchone()["data_json"])["tech"]
        assert rel24_t.get("lastDate") == "2026-12-24" and rel24_t.get("rsi") == 55.0, f"Stale raw_candles downgraded holding: {rel24_t}"
        assert visl24_t.get("bars") == 134 and visl24_t.get("techSource") == "kite", f"Stale shorter raw_candles downgraded <200-bar Kite holding: {visl24_t}"
        assert wlst24_t.get("lastDate") == "2026-12-24" and wlst24_t.get("rsi") == 58.0, f"Stale raw_candles downgraded watchlist item: {wlst24_t}"
        # Pass 25 Layer 3 regressions:
        # (aw) upsert_canonical_records preserves prev_t_src='' when quarantining short Kite (does not stamp kite)
        p3c.execute("INSERT OR REPLACE INTO market_instruments (market, sym, exch, name, sector, tier, ltp, close, day_chg, day_pct, fund_source, tech_source, fund_score, tech_score, score, signal, signal_reason, score_breakdown_json, fundamentals_json, tech_json, quality_flags_json, as_of_date, updated_at, prices_updated_at) VALUES ('IN', 'QD25', 'NSE', 'QD25', 'IT', 'B', 100, 100, 0, 0, 'screener', '', 30, 20, 50, 'Hold', '', '{}', ?, ?, '[]', '2026-12-24', '2026-12-24T00:00:00Z', '2026-12-24T00:00:00Z')", (json.dumps({"pe": "20x"}), json.dumps({"bars": 250, "rsi": 50.0, "lastDate": "2026-12-24"})))
        ci.upsert_canonical_records(p3c, [{"market": "IN", "sym": "QD25", "exch": "NSE", "name": "QD25", "sector": "IT", "tier": "B", "ltp": 100, "close": 100, "tech_source": "kite", "fundamentals": {"pe": "20x"}, "tech": {"bars": 10, "techSource": "kite", "rsi": 20.0, "lastDate": "2026-12-24"}}])
        assert p3c.execute("SELECT tech_source FROM market_instruments WHERE market='IN' AND sym='QD25'").fetchone()["tech_source"] == ""
        # (ax) save_watchlist_item / enrichment_cache rejects stale/shorter non-Kite and same-date timestamp Kite downgrade
        import save_watchlist_item as swi25
        p3c.execute("INSERT OR REPLACE INTO enrichment_cache (cache_key, data_json, updated_at) VALUES ('IN:EC25', ?, '2026-12-23T00:00:00Z')", (json.dumps({"tech": {"bars": 252, "rsi": 55.0, "lastDate": "2026-12-23"}, "fundamentals": {"pe": "20x"}}),))
        swi25.upsert_watchlist_stock(p3c, "admin_local", "EC25", "NSE", "IN", {"sym": "EC25", "market": "IN", "exch": "NSE", "status": "ready", "ltp": 100.0}, None, {"tech": {"bars": 100, "rsi": 20.0, "lastDate": "2026-12-10"}, "fundamentals": {"pe": "20x"}}, "2026-12-26T00:00:00Z")
        ec25_t = json.loads(p3c.execute("SELECT data_json FROM enrichment_cache WHERE cache_key='IN:EC25'").fetchone()["data_json"])["tech"]
        assert ec25_t.get("bars") == 252, f"Stale shorter non-Kite overwrote enrichment_cache: {ec25_t}"
        # (ay) whitespace lastDate in extract_typed_metrics strips to empty, and timestamp lastDate does not bypass same-date Kite downgrade
        _, tm25, _ = ci.extract_typed_metrics({"pe": "20x"}, {"bars": 200, "lastDate": "   "}, tier="B")
        assert tm25["asOfDate"] == ""
        p3c.execute("INSERT OR REPLACE INTO market_instruments (market, sym, exch, name, sector, tier, ltp, close, day_chg, day_pct, fund_source, tech_source, fund_score, tech_score, score, signal, signal_reason, score_breakdown_json, fundamentals_json, tech_json, quality_flags_json, as_of_date, updated_at, prices_updated_at) VALUES ('IN', 'TS25', 'NSE', 'TS25', 'IT', 'B', 100, 100, 0, 0, 'screener', 'kite', 30, 20, 50, 'Hold', '', '{}', ?, ?, '[]', '2026-12-24', '2026-12-24T00:00:00Z', '2026-12-24T00:00:00Z')", (json.dumps({"pe": "20x"}), json.dumps({"bars": 250, "techSource": "kite", "rsi": 55.0, "lastDate": "2026-12-24"})))
        ci.upsert_canonical_records(p3c, [{"market": "IN", "sym": "TS25", "exch": "NSE", "name": "TS25", "sector": "IT", "tier": "B", "ltp": 100, "close": 100, "tech_source": "kite", "fundamentals": {"pe": "20x"}, "tech": {"bars": 200, "techSource": "kite", "rsi": 20.0, "lastDate": "2026-12-24T00:00:00+05:30"}}])
        assert json.loads(p3c.execute("SELECT tech_json FROM market_instruments WHERE market='IN' AND sym='TS25'").fetchone()["tech_json"])["bars"] == 250
        # (az) portfolio_rebuild backfills missing lastDate on prev_has_tech from user_charts
        p3c.execute("INSERT OR REPLACE INTO user_charts (sub, sym, market, series_json) VALUES ('p24_u', 'PRV25', 'IN', ?)", (json.dumps([["2026-12-23", 100.0, 99.0, 105.0, 95.0, 99.0, 101.0, 98.0]]),))
        p3c.execute("INSERT OR REPLACE INTO holdings (sub, sym, market, exch, currency, token, isin, name, sector, tier, qty, avg, ltp, close, inv, cur, pnl, pnl_pct, day_chg, day_pct, wt, fundamentals_json, tech_json) VALUES ('p24_u', 'PRV25', 'IN', 'NSE', 'INR', 0, '', 'Prv25', 'IT', 'B', 5, 100, 100, 100, 500, 500, 0, 0, 0, 0, 50, ?, ?)", (json.dumps({"pe": "20x"}), json.dumps({"bars": 250, "rsi": 55.0})))
        p3c.execute("INSERT INTO broker_holdings (sub, broker_id, market, sym, name, exch, token, isin, currency, qty, avg, ltp, close, pnl) VALUES ('p24_u', 'zerodha', 'IN', 'PRV25', 'Prv25', 'NSE', 0, '', 'INR', 5, 100, 100, 100, 0)")
        p3c.commit()
        port25 = pr24.rebuild_user_portfolio(p3c, "p24_u", {})
        assert next(h for h in port25["holdings"] if h["sym"] == "PRV25")["tech"].get("lastDate") == "2026-12-23"
        # Pass 26 Layer 3 regressions: fallback as_of_date .strip()[:10], US: enrichment_cache ignores kite tag, legacy undated Kite preserve_flags, tagged SYM.US chart backfill
        p3c.execute("INSERT OR REPLACE INTO market_instruments (market, sym, exch, name, sector, tier, ltp, close, day_chg, day_pct, fund_source, tech_source, fund_score, tech_score, score, signal, signal_reason, score_breakdown_json, fundamentals_json, tech_json, quality_flags_json, as_of_date, updated_at, prices_updated_at) VALUES ('IN', 'DT26', 'NSE', 'DT26', 'IT', 'B', 100, 100, 0, 0, 'screener', 'bhavcopy', 30, 20, 50, 'Hold', '', '{}', ?, ?, '[]', '2026-12-24', '2026-12-24T00:00:00Z', '2026-12-24T00:00:00Z')", (json.dumps({"pe": "20x"}), json.dumps({"bars": 200})))
        ci.upsert_canonical_records(p3c, [{"market": "IN", "sym": "DT26", "exch": "NSE", "name": "DT26", "sector": "IT", "tier": "B", "ltp": 100, "close": 100, "as_of_date": "   ", "fundamentals": {"pe": "20x"}, "tech": {"bars": 200}}])
        assert p3c.execute("SELECT as_of_date FROM market_instruments WHERE market='IN' AND sym='DT26'").fetchone()["as_of_date"] == "2026-12-24"
        p3c.execute("INSERT OR REPLACE INTO enrichment_cache (cache_key, data_json, updated_at) VALUES ('US:ECUS26', ?, '2026-12-19T00:00:00Z')", (json.dumps({"tech": {"bars": 200, "techSource": "kite", "lastDate": "2026-12-19"}, "fundamentals": {"pe": "20x"}}),))
        swi25.upsert_watchlist_stock(p3c, "admin_local", "ECUS26", "NASDAQ", "US", {"sym": "ECUS26", "market": "US", "exch": "NASDAQ", "status": "ready", "ltp": 100.0}, None, {"tech": {"bars": 250, "lastDate": "2026-12-20"}, "fundamentals": {"pe": "20x"}}, "2026-12-26T00:00:00Z")
        assert json.loads(p3c.execute("SELECT data_json FROM enrichment_cache WHERE cache_key='US:ECUS26'").fetchone()["data_json"])["tech"]["bars"] == 250
        p3c.execute("INSERT OR REPLACE INTO market_instruments (market, sym, exch, name, sector, tier, ltp, close, day_chg, day_pct, fund_source, tech_source, fund_score, tech_score, score, signal, signal_reason, score_breakdown_json, fundamentals_json, tech_json, quality_flags_json, as_of_date, updated_at, prices_updated_at) VALUES ('IN', 'KUND26', 'NSE', 'KUND26', 'IT', 'B', 100, 100, 0, 0, 'screener', 'kite', 30, 20, 50, 'Hold', '', '{}', ?, ?, '[]', '2026-12-20', '2026-12-20T00:00:00Z', '2026-12-20T00:00:00Z')", (json.dumps({"pe": "20x"}), json.dumps({"bars": 250, "techSource": "kite", "hi52": 101.0})))
        ci.upsert_canonical_records(p3c, [{"market": "IN", "sym": "KUND26", "exch": "NSE", "name": "KUND26", "sector": "IT", "tier": "B", "ltp": 110, "close": 100, "preserve_flags": True, "fundamentals": {"pe": "20x"}, "tech": {"bars": 250, "techSource": "kite", "hi52": 110.0}}])
        assert json.loads(p3c.execute("SELECT tech_json FROM market_instruments WHERE market='IN' AND sym='KUND26'").fetchone()["tech_json"])["hi52"] == 110.0
        # Pass 27 Layer 3 regression: legacy undated preserve_flags update keeps typed.asOfDate
        assert json.loads(p3c.execute("SELECT typed_metrics_json FROM market_instruments WHERE market='IN' AND sym='KUND26'").fetchone()["typed_metrics_json"])["asOfDate"] == "2026-12-20"
        # End-to-end audit Python regressions: metrics.parse_num negative currencies, csv_import bsesymbol priority, zero -0.0 in willR/sanitize_for_json, portfolio_rebuild live LTP tech resync
        import metrics as m_e2e, csv_import as ci_e2e
        assert m_e2e.parse_num("-₹420.25") == -420.25
        assert m_e2e.parse_num("-$12.50") == -12.5
        assert m_e2e.parse_num("(₹420.25)") == -420.25
        assert ci_e2e.map_headers(["Company Name", "BSE Symbol", "Qty", "Avg Price"])["sym"] == 1
        assert pydb.safe_json_dumps(-0.0) == "0.0"
        p3c.execute("INSERT OR REPLACE INTO holdings (sub, sym, market, exch, currency, token, isin, name, sector, tier, qty, avg, ltp, close, inv, cur, pnl, pnl_pct, day_chg, day_pct, wt, fundamentals_json, tech_json) VALUES ('p24_u', 'SYNC28', 'IN', 'NSE', 'INR', 0, '', 'Sync28', 'IT', 'B', 10, 1000, 1000, 1000, 10000, 10000, 0, 0, 0, 0, 50, ?, ?)", (json.dumps({"pe": "20x"}), json.dumps({"bars": 250, "rsi": 55.0, "s1": 960.0, "sl": 930.0, "slPct": -7.0, "sma50": 980.0, "lastDate": "2026-12-24"})))
        p3c.execute("INSERT INTO broker_holdings (sub, broker_id, market, sym, name, exch, token, isin, currency, qty, avg, ltp, close, pnl) VALUES ('p24_u', 'zerodha', 'IN', 'SYNC28', 'Sync28', 'NSE', 0, '', 'INR', 10, 1000, 900, 950, -1000)")
        p3c.commit()
        port_s28 = pr24.rebuild_user_portfolio(p3c, "p24_u", {})
        s28_t = next(h for h in port_s28["holdings"] if h["sym"] == "SYNC28")["tech"]
        assert s28_t.get("sl") is not None and s28_t["sl"] < 900.0, f"Broker sync LTP drop must resync tech.sl below live LTP: {s28_t}"

        # save_ipo_video_analysis.py validation & temp DB CLI persistence
        import subprocess, sys, save_ipo_video_analysis as siva
        assert siva.build_video_analysis_row({"ipoId": "x", "videoId": "invalid"}) is None
        vr = siva.build_video_analysis_row({"ipoId": "in-test-ipo", "videoId": "SlfUMqgZ4S8", "verdictCode": "HACKED", "keyPositives": ["Good", 123, ""]})
        assert vr is not None and vr[6] == "https://www.youtube.com/watch?v=SlfUMqgZ4S8" and vr[10] == "NEUTRAL" and json.loads(vr[17]) == ["Good"]
        with tempfile.TemporaryDirectory() as _vtd:
            _vdb = os.path.join(_vtd, "vid.db")
            _vjson = os.path.join(_vtd, "vid.json")
            with open(_vjson, "w", encoding="utf-8") as vf:
                json.dump({"items": [{"ipoId": "in-test-ipo", "videoId": "SlfUMqgZ4S8", "videoTitle": "Test Review", "verdictCode": "APPLY_LONG_TERM", "summary": "Solid play"}], "scanMeta": {"matchedIpos": 1, "matchedVideos": 1}}, vf)
            r_vid = subprocess.run([sys.executable, "save_ipo_video_analysis.py", "--file", _vjson, "--db", _vdb], capture_output=True, text=True, check=True)
            assert json.loads(r_vid.stdout.strip())["written"] == 1
            _vc = pydb.get_conn(_vdb)
            try:
                assert _vc.execute("SELECT verdict_code FROM ipo_video_analyses WHERE ipo_id='in-test-ipo' AND video_id='SlfUMqgZ4S8'").fetchone()["verdict_code"] == "APPLY_LONG_TERM"
                # #69-1: auto_transcript must never downgrade an existing llm_transcript row, and invalid calendar date is rejected
                w_down = siva.upsert_video_analyses(_vc, [siva.build_video_analysis_row({"ipoId": "in-test-ipo", "videoId": "SlfUMqgZ4S8", "verdictCode": "AVOID", "analysisSource": "auto_transcript"})])
                assert w_down == 0 and _vc.execute("SELECT verdict_code FROM ipo_video_analyses WHERE ipo_id='in-test-ipo' AND video_id='SlfUMqgZ4S8'").fetchone()["verdict_code"] == "APPLY_LONG_TERM"
                assert not siva._is_valid_iso_date("9999-99-99") and siva._is_valid_iso_date("2026-12-28")
                # #69-2: save_ipos subscription allowlist + orphan ipo_video_analyses pruning on replace
                import save_ipos as s_ipos
                sub_clean = s_ipos._sanitize_subscription({"qib": "12.5x", "retail": 3.4, "evil": {"nested": 1}, "nii": True, "total": "4.2x" + chr(0) + chr(10)})
                assert set(sub_clean.keys()) == {"qib", "retail", "total"} and chr(0) not in sub_clean["total"]
                s_ipos.upsert_ipos(_vc, [s_ipos.build_ipo_row({"id": "keep-ipo", "name": "Keep IPO", "market": "IN", "status": "open"})], merge=False)
                assert _vc.execute("SELECT COUNT(*) AS c FROM ipo_video_analyses WHERE ipo_id='in-test-ipo'").fetchone()["c"] == 0
            finally:
                _vc.close()
        # #69-3 & #76: sanitize_sym trailing-dot truncation, valid_usd_inr bounds, and safe bars coercion
        assert isc.sanitize_sym("A" * 23 + ".US", max_len=24) == "A" * 23
        assert isc.valid_usd_inr(92.3) == 92.3 and isc.valid_usd_inr(5.0) is None and isc.valid_usd_inr(500.0) is None
        assert isinstance(ci.should_write_enrichment_cache({"tech": {"bars": "bad"}}, {"tech": {"bars": float("nan")}}), bool)

        # US EOD drift & Nasdaq outage regressions: _NasdaqCircuitBreaker trips after 2 failures, skips remote calls when open,
        # and persist_us_full_sync(..., nasdaq_unavailable=True) preserves verified NASDAQ_FALLBACK ratios without quarantine
        import sync_us_indices as sui_cb
        cb = sui_cb._NasdaqCircuitBreaker(threshold=2)
        assert not cb.is_open()
        cb.record_failure()
        assert not cb.is_open()
        cb.record_success()
        cb.record_failure()
        assert not cb.is_open()
        cb.record_failure()
        assert cb.is_open()
        assert sui_cb.fetch_us_screener(nasdaq_breaker=cb) == {}
        assert sui_cb.fetch_us_benchmarks(nasdaq_breaker=cb) == {}
        p3c.execute(
            "INSERT OR REPLACE INTO market_instruments (market, sym, exch, name, sector, tier, ltp, close, day_chg, day_pct, fund_source, tech_source, fund_score, tech_score, score, signal, signal_reason, score_breakdown_json, fundamentals_json, tech_json, quality_flags_json, as_of_date, updated_at, prices_updated_at) VALUES ('US', 'FISV_CB', 'NYSE', 'Fiserv', 'Tech', 'A', 150, 150, 0, 0, 'nasdaq', 'yahoo', 30, 20, 50, 'Hold', '', '{}', ?, ?, ?, '2026-12-24', '2026-12-24T00:00:00Z', '2026-12-24T00:00:00Z')",
            (json.dumps({"pe": "16.5x", "pb": "3.1x", "roe": "18.5%", "roce": "12.0%", "de": "0.90", "opm": "28.0%", "npm": "17.0%", "revGrowth": "+7.2%", "patGrowth": "+11.1%"}), json.dumps({"bars": 250, "lastDate": "2026-12-24"}), json.dumps(["NASDAQ_FALLBACK"])),
        )
        uss16.persist_us_full_sync(
            p3c,
            {"FISV_CB": {"sym": "FISV_CB", "name": "Fiserv", "exch": "NYSE", "sector": "Tech", "industry": "Payments", "in_nasdaq100": 0, "in_sp500": 1}},
            {"FISV_CB": {"ltp": 152.0, "chg": 2.0, "pct": 1.33, "mcap": 85e9}},
            {},
            {"FISV_CB": ([{"date": f"2026-12-{d:02d}", "open": 150.0, "high": 153.0, "low": 149.0, "close": 152.0, "volume": 1000000} for d in range(1, 29)], {})},
            nasdaq_unavailable=True,
        )
        fisv_cb = p3c.execute("SELECT fund_source, fundamentals_json, quality_flags_json FROM market_instruments WHERE market='US' AND sym='FISV_CB'").fetchone()
        fisv_f = json.loads(fisv_cb["fundamentals_json"])
        fisv_fl = json.loads(fisv_cb["quality_flags_json"])
        assert fisv_cb["fund_source"] == "nasdaq" and fisv_f.get("pe") == "16.5x" and fisv_f.get("roe") == "18.5%", f"Nasdaq fallback preservation failed: {dict(fisv_cb)}"
        assert "NASDAQ_FALLBACK" in fisv_fl and "QUARANTINED_NA_WIPEOUT" not in fisv_fl, f"Unexpected quarantine flags on Nasdaq outage: {fisv_fl}"

        # Round 2 Python regressions: PrvsClsgPric ex-div fallthrough / exact demerger ratio + 14-day Kite fallback
        import yahoo_market_data as ymd_r2
        assert ymd_r2._detect_bar_split_factor(100.0, 68.0, 67.0, cur_prev=95.0) is None, "Ex-div cur_prev=95 + crash must not fall through to false 3:2 split"
        dem_r2 = ymd_r2._detect_bar_split_factor(1000.0, 530.0, 535.0, cur_prev=530.0)
        assert dem_r2 is not None and abs(dem_r2 - (1000.0 / 530.0)) < 1e-4, f"Exact demerger PrvsClsgPric must not over-snap by 6%: {dem_r2}"
        assert ymd_r2._detect_bar_split_factor(100.05, 50.0, 50.5, cur_prev=50.0) == 2.0, "Exact 2:1 split within 0.5% tick tolerance must snap to 2.0"
        assert ci.is_kite_expired_for_fallback("2026-12-24", "2026-12-30", 250) is False
        assert ci.is_kite_expired_for_fallback("2026-12-01", "2026-12-16", 250) is True
        assert ci.is_kite_expired_for_fallback("2026-12-01", "2026-12-20", 120) is False

        # Kite-First Nifty 500 & Benchmark Sync regressions: live Kite quotes/benchmarks + Kite 1D techSource stamping
        import sync_nifty_indices as sni_k
        import nifty_sync_store as nss_k
        kbms = sni_k._extract_kite_benchmarks({
            "NIFTY 50": {"ltp": 25100.0, "close": 25000.0, "open": 25050.0, "high": 25150.0, "low": 24980.0},
            "NIFTY 100": {"ltp": 25900.0, "close": 25800.0, "open": 25820.0, "high": 25950.0, "low": 25790.0},
            "NIFTY 500": {"ltp": 23450.0, "close": 23350.0, "open": 23380.0, "high": 23500.0, "low": 23310.0},
        })
        assert len(kbms) == 3 and kbms["NIFTY50"]["last_value"] == 25100.0 and kbms["NIFTY50"]["points_change"] == 100.0 and kbms["NIFTY50"]["pct_change"] == 0.4
        k_bars_60 = [
            {"date": f"2026-{(10 + i // 28):02d}-{(1 + i % 28):02d}", "open": 500.0 + i, "high": 506.0 + i, "low": 496.0 + i, "close": 502.0 + i, "volume": 100000 + i * 500}
            for i in range(60)
        ]
        k_full_res = nss_k.persist_nifty_full_sync(
            p3c,
            {"KITEIDX": {"sym": "KITEIDX", "name": "Kite Index Co", "isin": "INE000A01010", "sector": "IT", "in_nifty50": 1, "in_nifty100": 1, "in_nifty500": 1}},
            kbms,
            {"KITEIDX": {"lastPrice": 400.0, "pr1d": -5.0, "mcapCr": 60000, "pe": 20.0, "pb": 3.0, "roe": 18.0, "roce": 21.0, "de": 0.1, "opm": 22.0, "npm": 15.0, "promoter": 60.0, "revGrowth": 14.0, "patGrowth": 16.0}},
            {"KITEIDX": k_bars_60},
            {"KITEIDX": k_bars_60[-1]},
            k_bars_60[-1]["date"],
            kite_quotes={"KITEIDX": {"ltp": 565.0, "close": 560.0, "open": 561.0, "high": 568.0, "low": 559.0}},
            kite_tech_syms={"KITEIDX"},
        )
        assert k_full_res["ok"] is True and k_full_res["kiteTechCount"] == 1
        ki_row = p3c.execute("SELECT ltp, close, tech_json FROM index_stocks WHERE sym='KITEIDX'").fetchone()
        ki_mi = p3c.execute("SELECT tech_source, ltp FROM market_instruments WHERE market='IN' AND sym='KITEIDX'").fetchone()
        assert ki_row["ltp"] == 565.0 and ki_row["close"] == 560.0, f"Kite OHLC must override delayed TickerTape 400.0: {dict(ki_row)}"
        assert json.loads(ki_row["tech_json"]).get("techSource") == "kite" and ki_mi["tech_source"] == "kite"
    finally:
        p3c.close()

# Live DB integrity gate must pass all 7 gates with 0 critical anomalies
live_c = pydb.get_conn()
try:
    live_rep = ai.run_indicator_audit(live_c)
    assert live_rep["status"] == "verified" and live_rep["anomalyCount"] == 0 and len(live_rep["checks"]) == 7, f"Live DB 7-Gate Indicator Integrity Gate failed: {live_rep['checks']}"
finally:
    live_c.close()

print("PY_PHASE2_OK")
`;
    const out = execFileSync('python3', ['-c', py], { cwd: ROOT, encoding: 'utf8' });
    assert.ok(out.includes('PY_PHASE2_OK'));
  });
});
