"""CSV holdings parser and numeric normalization helpers for Meridian."""
import csv
import io
import math
import os
import re
import sys

_PROJ = os.path.dirname(os.path.abspath(__file__))
if _PROJ not in sys.path:
    sys.path.insert(0, _PROJ)
from db import US_EXCH as US_EXCHANGES
from index_sync_common import clean_str, read_regular_bytes_nofollow, sanitize_sym

MAX_ABS_NUM = 1e12


def parse_num(val, default=0.0):
    if val is None or isinstance(val, bool):
        return default
    if isinstance(val, (int, float)):
        f = float(val)
        if math.isfinite(f) and abs(f) <= MAX_ABS_NUM:
            return 0.0 if f == 0 else f
        return default
    s = str(val).strip().replace("\u2212", "-").replace("\u2013", "-")
    if not s or s in ("-", "--", "N/A", "NA", "null", "None"):
        return default
    neg = False
    if s.startswith("-"):
        neg = True
        s = s[1:].strip()
    elif s.startswith("+"):
        s = s[1:].strip()
    # Strip currency prefixes BEFORE checking accounting parens (handles ₹(420.25), $(120.50), -Rs. 1,250.50)
    s = re.sub(r"^(?:rs\.?|inr|usd|₹|\$)\s*", "", s, flags=re.IGNORECASE).strip()
    if s.startswith("(") and s.endswith(")"):
        neg = True
        s = s[1:-1].strip()
    s = re.sub(r"^(?:rs\.?|inr|usd|₹|\$)\s*", "", s, flags=re.IGNORECASE)
    s = re.sub(r"[₹$,%\s]", "", s)
    try:
        n = float(s)
        if not math.isfinite(n) or abs(n) > MAX_ABS_NUM:
            return default
        res = -abs(n) if neg else n
        return 0.0 if res == 0 else res
    except ValueError:
        return default


def norm_header(h):
    return re.sub(r"[^a-z0-9]+", "", str(h or "").lower())


HEADER_ALIASES = {
    "sym": {
        "instrument", "symbol", "tradingsymbol", "scrip", "scripcode", "scripname",
        "ticker", "stocksymbol", "nsesymbol", "bsesymbol", "code", "security",
        "stockname", "companyname", "stock", "name",
    },
    "name": {"companyname", "stockname", "securityname", "name", "scripname"},
    "exch": {"exchange", "exch", "mkt", "market", "segment"},
    "isin": {"isin", "isincode", "isinno", "isinnumber"},
    "qty": {
        "qty", "quantity", "shares", "netqty", "netquantity", "totalqty",
        "totalquantity", "closingqty", "closingbalance", "units", "availableqty",
        "qtyavailable", "holdingqty",
    },
    "t1_qty": {"t1qty", "t1quantity", "t1"},
    "collateral_qty": {"collateralqty", "collateralquantity", "pledgedqty", "pledgedquantity"},
    "avg": {
        "avgcost", "avgprice", "averageprice", "averagebuyprice", "buyavg",
        "buyavgprice", "buyprice", "avgbuyprice", "costprice", "averagecost",
        "purchaseprice", "avgpurchaseprice", "average", "avg",
    },
    "ltp": {
        "ltp", "lastprice", "currentprice", "cmp", "marketprice", "mktprice",
        "closingprice", "closeprice", "price", "lasttradedprice", "liveprice",
        "nav",
    },
    "close": {"prevclose", "previousclose", "prevclosingprice", "closeprice", "prevdayclose"},
    "pnl": {"pnl", "pl", "unrealizedpnl", "unrealisedpnl", "netpnl", "overallpnl", "gainloss", "profitloss"},
    "day_pct": {"daychg", "daychangepct", "daychangepercentage", "daypct", "1dchange", "1d"},
}


def map_headers(row):
    mapping = {}
    for idx, cell in enumerate(row):
        nh = norm_header(cell)
        if not nh:
            continue
        for field, aliases in HEADER_ALIASES.items():
            if field in mapping:
                continue
            if nh in aliases:
                mapping[field] = idx
    # Prefer exact symbol column over company name if both appear
    exact_sym = {"instrument", "symbol", "tradingsymbol", "ticker", "scripcode", "stocksymbol", "nsesymbol", "bsesymbol", "code"}
    for idx, cell in enumerate(row):
        if norm_header(cell) in exact_sym:
            mapping["sym"] = idx
            break
    # Prefer explicit LTP/CMP column over Close Price when both appear
    exact_ltp = {"ltp", "lastprice", "lasttradedprice", "currentprice", "cmp", "marketprice", "mktprice", "liveprice"}
    for idx, cell in enumerate(row):
        if norm_header(cell) in exact_ltp:
            mapping["ltp"] = idx
            break
    return mapping


MAX_CSV_BYTES = 6 * 1024 * 1024
MAX_CSV_CHARS = MAX_CSV_BYTES
MAX_HOLDING_ROWS = 5000


def parse_holdings_csv(csv_path, by_sym, by_name):
    try:
        raw_bytes = read_regular_bytes_nofollow(csv_path, MAX_CSV_BYTES)
    except ValueError as exc:
        if "byte limit" in str(exc):
            raise ValueError("CSV file exceeds 6 MB size limit.") from exc
        raise
    text = raw_bytes.decode("utf-8-sig", errors="replace")
    rows = []
    try:
        for i, r in enumerate(csv.reader(io.StringIO(text))):
            if i >= MAX_HOLDING_ROWS + 50:
                break
            rows.append(r)
    except csv.Error as exc:
        raise ValueError("Malformed or oversized CSV field.") from exc
    if not rows:
        raise ValueError("CSV file is empty.")

    header_idx = -1
    mapping = {}
    for i, r in enumerate(rows[:40]):
        m = map_headers(r)
        if "sym" in m and "qty" in m and ("avg" in m or "ltp" in m):
            header_idx = i
            mapping = m
            break
    if header_idx < 0:
        raise ValueError("Could not find a valid holdings header row. Include columns like Symbol, Qty, Avg. cost, and LTP.")
    qty_hdr = norm_header(rows[header_idx][mapping["qty"]]) if "qty" in mapping and mapping["qty"] < len(rows[header_idx]) else ""
    qty_already_total = qty_hdr in ("totalqty", "totalquantity", "netqty", "netquantity", "closingqty", "closingbalance")

    out = []
    for r in rows[header_idx + 1 :]:
        if not r or all(not str(c).strip() for c in r):
            continue
        def get(field):
            idx = mapping.get(field)
            return r[idx].strip() if idx is not None and idx < len(r) else ""

        raw_sym = get("sym")
        if not raw_sym or raw_sym.lower() in ("total", "grand total", "subtotal", "summary"):
            continue
        raw_exch = get("exch").upper()
        if ":" in raw_sym:
            ex_part, sy_part = raw_sym.split(":", 1)
            if ex_part.upper() in ("NSE", "BSE") or ex_part.upper() in US_EXCHANGES:
                raw_exch = raw_exch or ex_part.upper()
                raw_sym = sy_part

        is_us = raw_exch in US_EXCHANGES or "$" in get("avg") or "$" in get("ltp")
        sym_clean = re.sub(r"-(EQ|SM|ST|BZ)$", "", raw_sym.strip().upper())
        if sym_clean.endswith(".NS"):
            raw_exch = "NSE" if (not raw_exch or raw_exch in US_EXCHANGES) else raw_exch
            sym_clean = sym_clean[:-3]
            is_us = False
        elif sym_clean.endswith(".BO"):
            raw_exch = "BSE" if (not raw_exch or raw_exch in US_EXCHANGES) else raw_exch
            sym_clean = sym_clean[:-3]
            is_us = False
        elif sym_clean.endswith(".IN"):
            raw_exch = "NSE" if (not raw_exch or raw_exch in US_EXCHANGES) else raw_exch
            sym_clean = sym_clean[:-3]
            is_us = False
        elif sym_clean.endswith(".US"):
            raw_exch = raw_exch if raw_exch in US_EXCHANGES else "US"
            sym_clean = sym_clean[:-3]
            is_us = True

        # Lookup in official NSE/BSE instruments index only for Indian equities
        inst = None
        if not is_us:
            inst = by_sym.get(sym_clean)
            if not inst:
                nn = re.sub(r"[^a-z0-9]+", "", raw_sym.lower())
                inst = by_name.get(nn)
            if not inst and get("name"):
                nn = re.sub(r"[^a-z0-9]+", "", get("name").lower())
                inst = by_name.get(nn)

        cleaned_sym = sanitize_sym(sym_clean, max_len=24)
        sym = inst["sym"] if inst else cleaned_sym
        if not sym:
            continue
        raw_avg_cell = get("avg")
        raw_ltp_cell = get("ltp")
        has_inr_marker = bool(
            re.search(r"(?:₹|\brs\.?|\binr\b)", f"{raw_avg_cell} {raw_ltp_cell}", re.I)
            and "$" not in raw_avg_cell
            and "$" not in raw_ltp_cell
        )
        if is_us:
            exch = raw_exch if raw_exch in US_EXCHANGES else "US"
            token = 0
            market = "US"
            currency = "INR" if has_inr_marker else "USD"
        else:
            exch = raw_exch if raw_exch in ("NSE", "BSE") else (inst["exch"] if inst else "NSE")
            token = inst["token"] if inst else 0
            market = "IN"
            currency = "INR"
        name = clean_str(get("name") or (inst["name"] if inst else raw_sym.strip()), sym, max_len=160) or sym
        isin_clean = re.sub(r"[\x00-\x1f\x7f]+", "", get("isin")).strip()[:32]

        qty = max(0.0, parse_num(get("qty"))) + max(0.0, parse_num(get("t1_qty")))
        if not qty_already_total:
            qty += max(0.0, parse_num(get("collateral_qty")))
        if not math.isfinite(qty) or qty <= 0 or qty > MAX_ABS_NUM:
            continue
        avg = max(0.0, parse_num(get("avg")))
        ltp = max(0.0, parse_num(get("ltp"), avg))
        if avg <= 0 and ltp > 0:
            avg = ltp
        raw_close = max(0.0, parse_num(get("close"), ltp))
        close = raw_close if raw_close > 0 else ltp
        pnl_raw = get("pnl")
        est_pnl = (ltp - avg) * qty
        if not math.isfinite(est_pnl):
            est_pnl = 0.0
        pnl = parse_num(pnl_raw, est_pnl) if pnl_raw else est_pnl
        if not math.isfinite(pnl):
            pnl = 0.0

        out.append({
            "sym": sym,
            "name": str(name or sym)[:160],
            "exch": exch,
            "market": market,
            "currency": currency,
            "token": token,
            "isin": isin_clean,
            "qty": qty,
            "avg": avg,
            "ltp": ltp,
            "close": close,
            "pnl": pnl,
        })
        if len(out) >= MAX_HOLDING_ROWS:
            break

    if not out:
        raise ValueError("No equity holding rows with positive quantity were found in the CSV.")
    return out

