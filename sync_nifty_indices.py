#!/usr/bin/env python3
"""Sync Nifty 50, Nifty 100, and Nifty 500 constituents, fundamentals, 1Y OHLCV technicals, and live prices into SQLite."""
import argparse
import csv
import io
import json
import os
import re
import sys
import time
import zipfile
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import timedelta
from urllib.parse import urlparse

import requests

PROJ = os.path.dirname(os.path.abspath(__file__))
if PROJ not in sys.path:
    sys.path.insert(0, PROJ)
import db
import index_sync_common as isc
import index_sync_pipeline as isp
import screener_fundamentals as scf
import yahoo_market_data as ymd
from nifty_sync_store import apply_nifty_price_updates, persist_nifty_full_sync

HDR = {
    "User-Agent": isc.DEFAULT_USER_AGENT,
    "Accept": "*/*",
}

CONSTITUENT_URLS = {
    "NIFTY50": "https://www.niftyindices.com/IndexConstituent/ind_nifty50list.csv",
    "NIFTY100": "https://www.niftyindices.com/IndexConstituent/ind_nifty100list.csv",
    "NIFTY500": "https://www.niftyindices.com/IndexConstituent/ind_nifty500list.csv",
}

BENCHMARK_NAMES = {
    "Nifty 50": "NIFTY50",
    "Nifty 100": "NIFTY100",
    "Nifty 500": "NIFTY500",
}

TT_URL = "https://api.tickertape.in/screener/query"
TT_FIELDS = [
    "mrktCapf", "lastPrice", "pr1d", "apef", "pbr", "roe", "roce",
    "dbtEqt", "divDps", "opmg", "aopm", "pftMrg", "strown", "rvng", "earnings",
]


MAX_CSV_BYTES = 10 * 1024 * 1024
MAX_ZIP_BYTES = 25 * 1024 * 1024
MAX_UNZIPPED_BYTES = 50 * 1024 * 1024
ALLOWED_HOSTS = {"www.niftyindices.com", "niftyindices.com", "nsearchives.nseindia.com", "api.tickertape.in"}


def _is_allowed_url(url):
    return isc.is_allowed_url(url, ALLOWED_HOSTS)


def _download_bounded(url, max_bytes, timeout=12, max_redirects=3):
    return isc.download_bounded(url, ALLOWED_HOSTS, HDR, max_bytes, timeout=timeout, max_redirects=max_redirects)


def _f(v):
    return isc.safe_float(v)


build_fund_dict = isp.build_nifty_fund_dict


def fetch_constituents(timeout=15):
    """Download official NSE Nifty 50 / 100 / 500 constituent lists."""
    stocks = {}

    def _get(code, url):
        status, raw = _download_bounded(url, MAX_CSV_BYTES, timeout=timeout)
        if status != 200 or not raw:
            raise RuntimeError(f"Failed to download {code} constituent list (HTTP {status})")
        text = raw.decode("utf-8-sig", errors="replace")
        rows = []
        for row in csv.DictReader(io.StringIO(text)):
            sym = str(row.get("Symbol") or "").strip().upper()
            if not sym or sym.startswith("DUMMY") or ".." in sym or not re.fullmatch(r"[A-Z0-9][A-Z0-9&._-]{0,23}", sym):
                continue
            name_clean = re.sub(r"[\x00-\x1f\x7f]+", " ", str(row.get("Company Name") or sym)).strip()[:160] or sym
            sec_clean = re.sub(r"[\x00-\x1f\x7f]+", " ", str(row.get("Industry") or "Other")).strip()[:100] or "Other"
            isin_clean = re.sub(r"[\x00-\x1f\x7f]+", "", str(row.get("ISIN Code") or "")).strip()[:32]
            rows.append({
                "sym": sym,
                "name": name_clean,
                "sector": sec_clean,
                "isin": isin_clean,
            })
        return code, rows

    min_expected = {"NIFTY50": 40, "NIFTY100": 80, "NIFTY500": 400}
    try:
        with ThreadPoolExecutor(max_workers=3) as ex:
            futs = [ex.submit(_get, code, url) for code, url in CONSTITUENT_URLS.items()]
            for fut in as_completed(futs):
                code, rows = fut.result()
                if len(rows) < min_expected.get(code, 1):
                    raise RuntimeError(f"Incomplete NSE constituent list for {code}: got {len(rows)} rows")
                for it in rows:
                    entry = stocks.setdefault(it["sym"], {
                        "sym": it["sym"],
                        "name": it["name"],
                        "sector": it["sector"],
                        "isin": it["isin"],
                        "in_nifty50": 0,
                        "in_nifty100": 0,
                        "in_nifty500": 0,
                    })
                    if not entry["name"] or entry["name"] == it["sym"]:
                        entry["name"] = it["name"]
                    if not entry["isin"] and it["isin"]:
                        entry["isin"] = it["isin"]
                    if entry["sector"] == "Other" and it["sector"] != "Other":
                        entry["sector"] = it["sector"]
                    if code == "NIFTY50":
                        entry["in_nifty50"] = 1
                        entry["in_nifty100"] = 1
                        entry["in_nifty500"] = 1
                    elif code == "NIFTY100":
                        entry["in_nifty100"] = 1
                        entry["in_nifty500"] = 1
                    else:
                        entry["in_nifty500"] = 1
    finally:
        isc.close_thread_sessions()
    return stocks


def fetch_benchmarks(timeout=12):
    """Fetch latest Nifty 50 / 100 / 500 benchmark close, change, P/E, P/B, Div Yield from NSE archives."""
    ist_today = db.ist_now().date()
    for back in range(0, 12):
        d = ist_today - timedelta(days=back)
        if d.weekday() >= 5:
            continue
        url = f"https://nsearchives.nseindia.com/content/indices/ind_close_all_{d.strftime('%d%m%Y')}.csv"
        try:
            status, raw = _download_bounded(url, MAX_CSV_BYTES, timeout=timeout)
            if status != 200 or not raw:
                continue
            text = raw.decode("utf-8-sig", errors="replace")
            if "Index Name" not in text[:200]:
                continue
            out = {}
            for row in csv.DictReader(io.StringIO(text)):
                name = str(row.get("Index Name") or "").strip()
                code = BENCHMARK_NAMES.get(name)
                if not code:
                    continue
                cls = _f(row.get("Closing Index Value")) or 0.0
                pts = _f(row.get("Points Change")) or 0.0
                pct = _f(row.get("Change(%)")) or 0.0
                out[code] = {
                    "code": code,
                    "name": name,
                    "last_value": round(cls, 2),
                    "prev_close": round(cls - pts, 2),
                    "points_change": round(pts, 2),
                    "pct_change": round(pct, 2),
                    "open": _f(row.get("Open Index Value")),
                    "high": _f(row.get("High Index Value")),
                    "low": _f(row.get("Low Index Value")),
                    "pe": _f(row.get("P/E")),
                    "pb": _f(row.get("P/B")),
                    "div_yield": _f(row.get("Div Yield")),
                    "turnover_cr": _f(row.get("Turnover (Rs. Cr.)")),
                    "as_of": d.strftime("%Y-%m-%d"),
                }
            if out:
                return out
        except Exception:
            continue
    return {}


def fetch_tickertape_snapshot(max_stocks=2500, timeout=15):
    """Fetch live/latest LTP, 1D %, and all 10 fundamental ratios for NSE equities via TickerTape screener."""
    out = {}
    if not _is_allowed_url(TT_URL) or not isc.validate_public_host((urlparse(TT_URL).hostname or "").lower()):
        return out
    page_size = 500
    headers = {**HDR, "Content-Type": "application/json"}
    with requests.Session() as sess:
        sess.trust_env = False
        for offset in range(0, max_stocks, page_size):
            payload = {
                "match": {},
                "sortBy": "mrktCapf",
                "sortOrder": -1,
                "project": TT_FIELDS,
                "offset": offset,
                "count": page_size,
            }
            try:
                data_obj = None
                for attempt in range(2):
                    status_tt, raw_body = isc.request_bounded(
                        "POST",
                        TT_URL,
                        ALLOWED_HOSTS,
                        headers=headers,
                        json_body=payload,
                        max_bytes=MAX_CSV_BYTES,
                        timeout=timeout,
                        max_redirects=0,
                        sess=sess,
                    )
                    if status_tt == 429 and attempt == 0:
                        time.sleep(1.5)
                        continue
                    if status_tt != 200 or raw_body is None:
                        break
                    data_obj = json.loads(raw_body.decode("utf-8", errors="replace"))
                    break
                if not isinstance(data_obj, dict):
                    break
                results = (data_obj.get("data") or {}).get("results") or []
                if not results:
                    break
                for item in results:
                    if not isinstance(item, dict):
                        continue
                    st = item.get("stock")
                    if not isinstance(st, dict):
                        continue
                    info = st.get("info") if isinstance(st.get("info"), dict) else {}
                    ar = st.get("advancedRatios") if isinstance(st.get("advancedRatios"), dict) else {}
                    sym = str(info.get("ticker") or "").strip().upper()
                    if not sym:
                        continue
                    out[sym] = {
                        "name": info.get("name") or sym,
                        "sector": info.get("sector") or ar.get("sector") or "",
                        "lastPrice": _f(ar.get("lastPrice")),
                        "pr1d": _f(ar.get("pr1d")),
                        "mcapCr": _f(ar.get("mrktCapf")),
                        "pe": _f(ar.get("apef")),
                        "pb": _f(ar.get("pbr")),
                        "roe": _f(ar.get("roe")),
                        "roce": _f(ar.get("roce")),
                        "de": _f(ar.get("dbtEqt")),
                        "divYield": _f(ar.get("divDps")),
                        "opm": _f(ar.get("opmg")) if _f(ar.get("opmg")) is not None else _f(ar.get("aopm")),
                        "npm": _f(ar.get("pftMrg")),
                        "promoter": _f(ar.get("strown")),
                        "revGrowth": _f(ar.get("rvng")),
                        "patGrowth": _f(ar.get("earnings")),
                    }
                if len(results) < page_size:
                    break
            except Exception:
                break
    return out


def _download_bhav_day(day_iso, sym_set, timeout=12):
    url = f"https://nsearchives.nseindia.com/content/cm/BhavCopy_NSE_CM_0_0_0_{day_iso.replace('-', '')}_F_0000.csv.zip"
    try:
        status, raw_zip = _download_bounded(url, MAX_ZIP_BYTES, timeout=timeout)
        if status != 200 or not raw_zip or len(raw_zip) < 500:
            return day_iso, None
        with zipfile.ZipFile(io.BytesIO(raw_zip)) as zf:
            names = zf.namelist()
            if not names:
                return day_iso, None
            csv_name = next((n for n in names if n.lower().endswith(".csv")), names[0])
            info = zf.getinfo(csv_name)
            if info.is_dir() or info.file_size > MAX_UNZIPPED_BYTES:
                return day_iso, None
            rows = {}
            with zf.open(info) as f:
                raw_csv = f.read(MAX_UNZIPPED_BYTES + 1)
                if len(raw_csv) > MAX_UNZIPPED_BYTES:
                    return day_iso, None
            for row in csv.DictReader(io.StringIO(raw_csv.decode("utf-8-sig", errors="replace"))):
                sym = str(row.get("TckrSymb") or "").strip().upper()
                if sym not in sym_set:
                    continue
                srs = str(row.get("SctySrs") or "").strip().upper()
                if srs not in ("EQ", "BE", "BZ", "SM", "BL", "RR", "IV"):
                    continue
                if sym in rows and srs != "EQ":
                    continue
                cls = _f(row.get("ClsPric"))
                if cls is None or cls <= 0:
                    continue
                op = _f(row.get("OpnPric")) or cls
                hi = _f(row.get("HghPric")) or cls
                lo = _f(row.get("LwPric")) or cls
                prev = _f(row.get("PrvsClsgPric")) or cls
                vol = _f(row.get("TtlTradgVol")) or 0.0
                rows[sym] = {
                    "date": day_iso,
                    "open": op,
                    "high": hi,
                    "low": lo,
                    "close": cls,
                    "prev": prev,
                    "volume": vol,
                }
        return day_iso, rows
    except Exception:
        return day_iso, None


def fetch_bhavcopy_history(sym_set, calendar_days=375, max_workers=14):
    """Fetch ~1 year of daily NSE CM Bhavcopy OHLCV for sym_set using concurrent downloads."""
    ist_today = db.ist_now().date()
    weekdays = []
    for back in range(0, calendar_days):
        d = ist_today - timedelta(days=back)
        if d.weekday() < 5:
            weekdays.append(d.strftime("%Y-%m-%d"))

    per_day = {}
    try:
        with ThreadPoolExecutor(max_workers=max_workers) as ex:
            futs = [ex.submit(_download_bhav_day, iso, sym_set) for iso in weekdays]
            for fut in as_completed(futs):
                day_iso, rows = fut.result()
                if rows:
                    per_day[day_iso] = rows
    finally:
        isc.close_thread_sessions()

    sorted_days = sorted(per_day.keys())
    candles_by_sym = {s: [] for s in sym_set}
    latest_by_sym = {}
    for day_iso in sorted_days:
        day_rows = per_day[day_iso]
        for sym, c in day_rows.items():
            candles_by_sym[sym].append(c)
            latest_by_sym[sym] = c

    # Back-adjust any raw Bhavcopy series containing unadjusted splits/bonuses/demergers deterministically
    for sym, bars in candles_by_sym.items():
        if ymd.has_unadjusted_split_jump(bars):
            adjusted = ymd.adjust_unadjusted_splits(bars)
            candles_by_sym[sym] = adjusted
            if adjusted:
                latest_by_sym[sym] = adjusted[-1]

    return candles_by_sym, latest_by_sym, (sorted_days[-1] if sorted_days else None)


def _needs_nifty_screener_tiebreak(sym, tt):
    if not tt:
        return True
    pe = _f(tt.get("pe"))
    pb = _f(tt.get("pb"))
    roe = _f(tt.get("roe"))
    roce = _f(tt.get("roce"))
    dy = _f(tt.get("divYield"))
    opm = _f(tt.get("opm"))
    npm = _f(tt.get("npm"))
    de = _f(tt.get("de"))
    rg = _f(tt.get("revGrowth"))
    pg = _f(tt.get("patGrowth"))
    if any(v is None for v in (pe, pb, roe, roce, opm, npm, de, rg, pg)):
        return True
    if pe is not None and pe > 0 and pb is not None and pb > 0 and roe is not None and roe > 1.0:
        imp_pe = pb / (roe / 100.0)
        if pe / imp_pe > 2.5 or pe / imp_pe < 0.40:
            return True
    if pe is not None and pe > 0 and dy is not None and (dy * pe) > 150.0:
        return True
    if pe is not None and pe > 0 and ((roe is not None and roe < 0) or (npm is not None and npm < 0)):
        return True
    if pe is not None and pe <= 0 and ((roe is not None and roe > 0) or (npm is not None and npm > 0)):
        return True
    if roe is not None and roce is not None and roe > 15.0 and roce < roe * 0.55:
        return True
    return False


def _extract_kite_benchmarks(kite_quotes):
    """Build live Nifty 50 / 100 / 500 benchmark quote entries directly from Kite OHLC quotes."""
    if not isinstance(kite_quotes, dict) or not kite_quotes:
        return {}
    today_iso = db.ist_now().strftime("%Y-%m-%d")
    out = {}
    for kite_key, code, name in (
        ("NIFTY 50", "NIFTY50", "Nifty 50"),
        ("NIFTY 100", "NIFTY100", "Nifty 100"),
        ("NIFTY 500", "NIFTY500", "Nifty 500"),
    ):
        q = kite_quotes.get(kite_key)
        if not isinstance(q, dict):
            continue
        lv = _f(q.get("ltp"))
        if lv is None or lv <= 0:
            continue
        pc = _f(q.get("close")) or lv
        pts = round(lv - pc, 2)
        pct = round((pts / pc) * 100.0, 2) if pc > 0 else 0.0
        out[code] = {
            "code": code,
            "name": name,
            "last_value": round(lv, 2),
            "prev_close": round(pc, 2),
            "points_change": pts,
            "pct_change": pct,
            "open": _f(q.get("open")),
            "high": _f(q.get("high")),
            "low": _f(q.get("low")),
            "as_of": today_iso,
        }
    return out


def full_sync(conn, calendar_days=375, kite_quotes=None, kite_daily_candles=None, broker_tech_sources=None):
    """Run full sync of Nifty 50 / 100 / 500 constituents, fundamentals, 1Y OHLCV technicals, and benchmarks."""
    stocks_meta = fetch_constituents()
    if not stocks_meta:
        raise RuntimeError("Could not fetch NSE Nifty constituent lists.")
    benchmarks = fetch_benchmarks()
    kite_bms = _extract_kite_benchmarks(kite_quotes)
    for code, kb in kite_bms.items():
        base = dict(benchmarks.get(code) or {})
        base.update({k: v for k, v in kb.items() if v is not None})
        benchmarks[code] = base
    tt_map = fetch_tickertape_snapshot()

    kite_daily = kite_daily_candles if isinstance(kite_daily_candles, dict) else {}
    broker_src_in = broker_tech_sources if isinstance(broker_tech_sources, dict) else {}
    candles_by_sym = {s: [] for s in stocks_meta}
    latest_by_sym = {}
    kite_tech_syms = set()
    resolved_broker_sources = {}
    last_kite_day = None
    for s in stocks_meta:
        kb = kite_daily.get(s) or kite_daily.get(f"{s}-BE") or []
        if isinstance(kb, list) and len(kb) >= 5:
            candles_by_sym[s] = kb
            latest_by_sym[s] = kb[-1]
            kite_tech_syms.add(s)
            src = str(broker_src_in.get(s) or broker_src_in.get(f"{s}-BE") or "kite").strip().lower()
            resolved_broker_sources[s] = src if src in ("kite", "indmoney") else "kite"
            d_last = str(kb[-1].get("date") or "")[:10]
            if d_last and (not last_kite_day or d_last > last_kite_day):
                last_kite_day = d_last

    # Fall back to NSE Bhavcopy ONLY for symbols not already covered by official Kite Connect 1D bars
    non_kite_syms = {s for s in stocks_meta if s not in kite_tech_syms}
    last_bhav_day = last_kite_day
    if non_kite_syms:
        bhav_candles, bhav_latest, bhav_day = fetch_bhavcopy_history(non_kite_syms, calendar_days=calendar_days)
        for s in non_kite_syms:
            if bhav_candles.get(s):
                candles_by_sym[s] = bhav_candles[s]
            if s in bhav_latest:
                latest_by_sym[s] = bhav_latest[s]
        if bhav_day and (not last_bhav_day or bhav_day > last_bhav_day):
            last_bhav_day = bhav_day

    # Rescue short history (< 200 bars, e.g. renamed/demerged NSE tickers) via Yahoo .NS/.BO only when not already full Kite
    short_syms = [s for s in stocks_meta if len(candles_by_sym.get(s) or []) < 200]
    if short_syms:
        ysess, ycrumb = ymd.create_yahoo_crumb_session(timeout=10)
        try:
            for s in short_syms:
                cur = candles_by_sym.get(s) or []
                best = ymd.fetch_best_in_yahoo_candles(s, cur, ysess, ycrumb, timeout=10, delay=0.06)
                if len(best) > len(cur):
                    candles_by_sym[s] = best
                    latest_by_sym[s] = best[-1]
                    kite_tech_syms.discard(s)
                    resolved_broker_sources.pop(s, None)
        finally:
            try:
                ysess.close()
            except Exception:
                pass

    # Run Screener.in TTM tie-break for all Nifty 50 flagships plus any Nifty 500 stock with missing/anomalous TickerTape ratios
    sc_targets = [
        (s, stocks_meta[s].get("name") or s)
        for s in sorted(stocks_meta.keys())
        if stocks_meta[s].get("in_nifty50") or _needs_nifty_screener_tiebreak(s, tt_map.get(s))
    ]
    sc_map = scf.fetch_screener_batch(sc_targets, max_workers=2) if sc_targets else {}

    return persist_nifty_full_sync(
        conn,
        stocks_meta,
        benchmarks,
        tt_map,
        candles_by_sym,
        latest_by_sym,
        last_bhav_day,
        sc_map=sc_map,
        kite_quotes=kite_quotes,
        kite_tech_syms=kite_tech_syms,
        broker_tech_sources=resolved_broker_sources,
    )


def refresh_prices_fast(conn, kite_quotes=None, fetch_remote=True):
    """Fast (~1-2s) price refresh for all Nifty 50 / 100 / 500 stocks and benchmarks (Kite-first, TickerTape/NSE fallback)."""
    kq = kite_quotes if isinstance(kite_quotes, dict) else {}
    existing_syms = [r["sym"] for r in conn.execute("SELECT sym FROM index_stocks").fetchall()]
    covered = sum(1 for s in existing_syms if isinstance(kq.get(s), dict) and (_f(kq[s].get("ltp")) or 0) > 0)
    kite_complete = bool(existing_syms) and (covered / len(existing_syms)) >= 0.98
    tt_map = {} if (not fetch_remote or kite_complete) else fetch_tickertape_snapshot()
    kite_bms = _extract_kite_benchmarks(kq)
    if len(kite_bms) >= 3 or not fetch_remote:
        benchmarks = kite_bms
    else:
        benchmarks = fetch_benchmarks()
        for code, kb in kite_bms.items():
            base = dict(benchmarks.get(code) or {})
            base.update({k: v for k, v in kb.items() if v is not None})
            benchmarks[code] = base
    return apply_nifty_price_updates(conn, tt_map, benchmarks, kite_quotes=kq)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--mode", choices=["full", "prices"], default="prices")
    ap.add_argument("--days", type=int, default=375)
    ap.add_argument("--db", default="", help="Optional path to meridian.db")
    ap.add_argument("--kite-ohlc-file", default="", help="Optional Kite Connect OHLC JSON file for authoritative live NSE quotes")
    ap.add_argument("--kite-daily-file", default="", help="Optional Kite Connect split-adjusted 1Y daily OHLCV JSON file")
    ap.add_argument("--no-remote", action="store_true", help="Skip remote network fetches (for offline tests)")
    args = ap.parse_args()

    kite_quotes = None
    if args.kite_ohlc_file:
        try:
            import update_live_prices as ulp
            kite_quotes = ulp.parse_kite_ohlc(args.kite_ohlc_file)
        except Exception as exc:
            print(f"[sync_nifty_indices:kite_ohlc] {exc}", file=sys.stderr)
            kite_quotes = None

    kite_daily_candles = None
    broker_tech_sources = None
    if args.kite_daily_file:
        try:
            import portfolio_indicator_feeds as pif
            kite_daily_candles = pif.load_kite_daily_file(args.kite_daily_file)
            broker_tech_sources = pif.load_broker_daily_sources(args.kite_daily_file)
        except Exception as exc:
            print(f"[sync_nifty_indices:kite_daily] {exc}", file=sys.stderr)
            kite_daily_candles = None
            broker_tech_sources = None

    conn = db.get_conn(args.db or None)
    try:
        if args.mode == "full":
            res = full_sync(
                conn,
                calendar_days=max(30, min(730, args.days)),
                kite_quotes=kite_quotes,
                kite_daily_candles=kite_daily_candles,
                broker_tech_sources=broker_tech_sources,
            )
        else:
            res = refresh_prices_fast(conn, kite_quotes=kite_quotes, fetch_remote=not args.no_remote)
        print(db.safe_json_dumps(res))
    finally:
        conn.close()


if __name__ == "__main__":
    main()
