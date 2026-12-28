#!/usr/bin/env python3
"""Save or merge India & US IPO calendar JSON into SQLite (data/meridian.db)."""
import argparse
import os
import re
import sys
from datetime import timedelta
from urllib.parse import urlparse

PROJ = os.path.dirname(os.path.abspath(__file__))
if PROJ not in sys.path:
    sys.path.insert(0, PROJ)
import db
from index_sync_common import clean_str, load_json, opt_float as _opt_float, sanitize_str_list


def _opt_str(v, default=None, max_len=2000):
    return clean_str(v, default=default, max_len=max_len)


def _opt_pos_float(v):
    n = _opt_float(v)
    return n if (n is not None and n >= 0) else None


def _opt_int(v):
    n = _opt_float(v)
    return int(round(n)) if n is not None and 0 <= n <= 10**12 else None


VALID_IPO_STATUSES = {"open", "upcoming", "closed", "listed"}
ALLOWED_APPLY_HOSTS = frozenset({"kite.zerodha.com", "zerodha.com", "www.nseindia.com", "www.bseindia.com"})
ALLOWED_SUBSCRIPTION_KEYS = ("qib", "nii", "retail", "total")
MAX_IPO_ITEMS = 2000


def _sanitize_str_list(raw_val, max_items=20, max_len=300):
    """Filter array strictly to non-empty bounded plain strings (preventing React render crashes)."""
    return sanitize_str_list(raw_val, max_items=max_items, max_len=max_len)


def _sanitize_subscription(raw_sub):
    """Allowlist and bound IPO subscription breakdown to flat scalar values under qib/nii/retail/total."""
    if not isinstance(raw_sub, dict):
        return None
    out = {}
    for k in ALLOWED_SUBSCRIPTION_KEYS:
        if k not in raw_sub:
            continue
        v = raw_sub.get(k)
        if v is None or isinstance(v, (dict, list, bool)):
            continue
        if isinstance(v, (int, float)):
            n = _opt_pos_float(v)
            if n is not None and n <= 100000.0:
                val_r = round(n, 2)
                out[k] = 0.0 if val_r == 0 else val_r
        elif isinstance(v, str):
            s = _opt_str(v, None, max_len=32)
            if s is not None:
                out[k] = s
    return out or None


def build_ipo_row(it):
    if not isinstance(it, dict):
        return None
    id_s = _opt_str(it.get("id"), "", max_len=120)
    name_s = _opt_str(it.get("name"), "", max_len=200)
    if not id_s or not name_s:
        return None
    exch_raw = _opt_str(it.get("exch"), "", max_len=40) or ""
    raw_mkt = (_opt_str(it.get("market"), "", max_len=10) or "").upper()
    if raw_mkt in ("IN", "US"):
        mkt = raw_mkt
    elif exch_raw.upper() in db.US_EXCH:
        mkt = "US"
    else:
        mkt = "IN"
    raw_url = _opt_str(it.get("applyUrl"), "", max_len=1024) or ""
    safe_url = None
    if raw_url and len(raw_url) <= 1024 and not re.search(r"[\s\x00-\x1f\x7f]", raw_url):
        try:
            u = urlparse(raw_url)
            port = u.port
            host = (u.hostname or "").lower()
            if (
                u.scheme == "https"
                and host in ALLOWED_APPLY_HOSTS
                and not u.username
                and not u.password
                and "@" not in (u.netloc or "")
                and (port is None or port == 443)
            ):
                safe_url = raw_url
        except ValueError:
            safe_url = None
    sub_obj = _sanitize_subscription(it.get("subscription"))
    raw_status = (_opt_str(it.get("status"), "upcoming", max_len=20) or "upcoming").lower()
    status = raw_status if raw_status in VALID_IPO_STATUSES else "upcoming"
    strengths = _sanitize_str_list(it.get("strengths"))
    risks = _sanitize_str_list(it.get("risks"))
    sym_s = _opt_str(it.get("sym"), None, max_len=32)
    ccy = (_opt_str(it.get("currency"), None, max_len=10) or ("USD" if mkt == "US" else "INR")).upper()
    return (
        id_s,
        name_s,
        sym_s.upper() if sym_s else None,
        mkt,
        exch_raw or ("US" if mkt == "US" else "NSE / BSE"),
        _opt_str(it.get("board"), "IPO" if mkt == "US" else "Mainboard", max_len=40),
        _opt_str(it.get("sector"), "", max_len=80),
        status,
        ccy,
        _opt_str(it.get("priceBand"), "TBA", max_len=80),
        _opt_pos_float(it.get("priceLow")),
        _opt_pos_float(it.get("priceHigh")),
        _opt_str(it.get("faceValue"), None, max_len=40),
        _opt_int(it.get("lotSize")),
        _opt_str(it.get("minInvestment"), None, max_len=60),
        _opt_str(it.get("issueSize"), "TBA", max_len=80),
        _opt_str(it.get("freshIssue"), None, max_len=80),
        _opt_str(it.get("ofsIssue"), None, max_len=80),
        _opt_str(it.get("openDate"), None, max_len=40),
        _opt_str(it.get("closeDate"), None, max_len=40),
        _opt_str(it.get("allotmentDate"), None, max_len=40),
        _opt_str(it.get("refundDate"), None, max_len=40),
        _opt_str(it.get("listingDate"), None, max_len=40),
        _opt_str(it.get("gmp"), None, max_len=80),
        db.safe_json_dumps(sub_obj) if isinstance(sub_obj, dict) else None,
        _opt_str(it.get("registrar"), None, max_len=160),
        _opt_str(it.get("leadManagers"), None, max_len=300),
        _opt_str(it.get("valuation"), None, max_len=200),
        _opt_str(it.get("about"), "", max_len=2000),
        _opt_str(it.get("objectives"), "", max_len=2000),
        db.safe_json_dumps(strengths),
        db.safe_json_dumps(risks),
        safe_url,
    )


def upsert_ipos(conn, rows, merge=False, allow_empty=False):
    replaced = not merge and (bool(rows) or bool(allow_empty))
    if replaced:
        conn.execute("DELETE FROM ipos")
    if rows:
        conn.executemany(
            """INSERT INTO ipos (
                 id, name, sym, market, exch, board, sector, status, currency,
                 price_band, price_low, price_high, face_value, lot_size, min_investment,
                 issue_size, fresh_issue, ofs_issue, open_date, close_date,
                 allotment_date, refund_date, listing_date, gmp, subscription_json,
                 registrar, lead_managers, valuation, about, objectives,
                 strengths_json, risks_json, apply_url
               ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
               ON CONFLICT(id) DO UPDATE SET
                 name = excluded.name,
                 sym = excluded.sym,
                 market = excluded.market,
                 exch = excluded.exch,
                 board = excluded.board,
                 sector = excluded.sector,
                 status = excluded.status,
                 currency = excluded.currency,
                 price_band = excluded.price_band,
                 price_low = excluded.price_low,
                 price_high = excluded.price_high,
                 face_value = excluded.face_value,
                 lot_size = excluded.lot_size,
                 min_investment = excluded.min_investment,
                 issue_size = excluded.issue_size,
                 fresh_issue = excluded.fresh_issue,
                 ofs_issue = excluded.ofs_issue,
                 open_date = excluded.open_date,
                 close_date = excluded.close_date,
                 allotment_date = excluded.allotment_date,
                 refund_date = excluded.refund_date,
                 listing_date = excluded.listing_date,
                 gmp = excluded.gmp,
                 subscription_json = excluded.subscription_json,
                 registrar = excluded.registrar,
                 lead_managers = excluded.lead_managers,
                 valuation = excluded.valuation,
                 about = excluded.about,
                 objectives = excluded.objectives,
                 strengths_json = excluded.strengths_json,
                 risks_json = excluded.risks_json,
                 apply_url = excluded.apply_url""",
            rows,
        )
    if replaced:
        conn.execute("DELETE FROM ipo_video_analyses WHERE ipo_id NOT IN (SELECT id FROM ipos)")


def transition_and_prune_ipos(conn, retention_days=14):
    """Auto-transition open/closed/listed IPO statuses and prune expired entries."""
    ist_now = db.ist_now()
    today_iso = ist_now.strftime("%Y-%m-%d")
    cutoff_iso = (ist_now - timedelta(days=retention_days)).strftime("%Y-%m-%d")
    conn.execute(
        """UPDATE ipos
           SET status = 'open'
           WHERE status = 'upcoming'
             AND open_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
             AND open_date <= ?
             AND (
               close_date IS NULL OR close_date = ''
               OR (close_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND close_date >= ?)
             )""",
        (today_iso, today_iso),
    )
    conn.execute(
        """UPDATE ipos
           SET status = CASE
             WHEN listing_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND listing_date <= ? THEN 'listed'
             ELSE 'closed'
           END
           WHERE status IN ('open', 'upcoming', 'closed')
             AND (
               (close_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND close_date < ?)
               OR ((close_date IS NULL OR close_date = '') AND listing_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND listing_date <= ?)
             )""",
        (today_iso, today_iso, today_iso),
    )
    conn.execute(
        """DELETE FROM ipos
           WHERE status IN ('closed', 'listed')
             AND (
               (close_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND close_date < ?)
               OR ((close_date IS NULL OR close_date = '') AND listing_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND listing_date < ?)
             )""",
        (cutoff_iso, cutoff_iso),
    )
    conn.execute("DELETE FROM ipo_video_analyses WHERE ipo_id NOT IN (SELECT id FROM ipos)")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--file", required=True, help="Path to JSON file {updatedAt, source, items: [...]}")
    ap.add_argument("--merge", action="store_true", help="Upsert items without deleting existing ones")
    ap.add_argument("--allow-empty", action="store_true", help="Allow clearing all rows when payload items list is empty")
    ap.add_argument("--db", default="", help="Optional path to meridian.db")
    args = ap.parse_args()

    try:
        payload = load_json(args.file, {}, missing_ok=False)
    except (FileNotFoundError, ValueError, OSError) as exc:
        raise SystemExit(f"Failed to read --file: {exc}") from exc
    if isinstance(payload, list):
        payload = {"items": payload}
    elif not isinstance(payload, dict):
        payload = {}

    now = db.utc_now_iso()
    updated_at = _opt_str(payload.get("updatedAt"), now, max_len=64)
    source = _opt_str(payload.get("source"), "NSE/BSE, Chittorgarh, SEC EDGAR & exchange filings", max_len=300)
    raw_items = payload.get("items")
    items = raw_items[:MAX_IPO_ITEMS] if isinstance(raw_items, list) else []

    conn = db.get_conn(args.db or None)
    try:
        with db.write_tx(conn):
            rows = [r for r in (build_ipo_row(it) for it in items) if r is not None]
            upsert_ipos(conn, rows, merge=args.merge, allow_empty=args.allow_empty)
            transition_and_prune_ipos(conn)
            conn.execute(
                "INSERT INTO meta (key, value) VALUES ('ipos_updated_at', ?) "
                "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                (updated_at,),
            )
            conn.execute(
                "INSERT INTO meta (key, value) VALUES ('ipos_source', ?) "
                "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                (source,),
            )
        total = conn.execute("SELECT COUNT(*) FROM ipos").fetchone()[0]
        print(db.safe_json_dumps({"ok": True, "written": len(rows), "total": total, "updatedAt": updated_at}))
    finally:
        conn.close()


if __name__ == "__main__":
    main()
