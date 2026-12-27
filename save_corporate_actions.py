#!/usr/bin/env python3
"""Save or merge upcoming corporate actions JSON into SQLite (data/meridian.db)."""
import argparse
import os
import re
import sys
from datetime import datetime, timezone

PROJ = os.path.dirname(os.path.abspath(__file__))
if PROJ not in sys.path:
    sys.path.insert(0, PROJ)
import db
from index_sync_common import load_json, opt_float as _opt_float


def _opt_str(v, default=None, max_len=500):
    if v is None or isinstance(v, (dict, list, bool)):
        return default
    s = re.sub(r"[\x00-\x1f\x7f]+", " ", str(v)).strip()
    return s[:max_len] if s else default


def build_ca_row(it):
    if not isinstance(it, dict):
        return None
    id_s = _opt_str(it.get("id"), "", max_len=120)
    sym_s = (_opt_str(it.get("sym"), "", max_len=32) or "").upper()
    if not id_s or not sym_s:
        return None
    amt = _opt_float(it.get("amountPerShare"))
    safe_amt = amt if (amt is not None and amt > 0) else None
    exch_raw = (_opt_str(it.get("exch"), "", max_len=20) or "").upper()
    raw_mkt = (_opt_str(it.get("market"), "", max_len=10) or "").upper()
    if raw_mkt in ("IN", "US"):
        mkt = raw_mkt
    elif exch_raw in db.US_EXCH:
        mkt = "US"
    else:
        mkt = "IN"
    exch = exch_raw or ("US" if mkt == "US" else "NSE")
    ccy = (_opt_str(it.get("currency"), None, max_len=10) or ("USD" if mkt == "US" else "INR")).upper()
    return (
        id_s,
        sym_s,
        mkt,
        exch,
        (_opt_str(it.get("type"), "OTHER", max_len=40) or "OTHER").upper(),
        _opt_str(it.get("title"), "", max_len=200),
        _opt_str(it.get("detail"), "", max_len=600),
        safe_amt,
        ccy,
        _opt_str(it.get("exDate"), None, max_len=40),
        _opt_str(it.get("recordDate"), None, max_len=40),
        _opt_str(it.get("payDate"), None, max_len=40),
        (_opt_str(it.get("status"), "confirmed", max_len=24) or "confirmed").lower(),
    )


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

    now = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    updated_at = _opt_str(payload.get("updatedAt"), now, max_len=64)
    source = _opt_str(payload.get("source"), "NSE India & company filings", max_len=300)
    items = payload.get("items") if isinstance(payload.get("items"), list) else []

    conn = db.get_conn(args.db or None)
    try:
        with db.write_tx(conn):
            rows = [r for r in (build_ca_row(it) for it in items) if r is not None]
            if not args.merge and (rows or args.allow_empty):
                conn.execute("DELETE FROM corporate_actions")
            if rows:
                conn.executemany(
                    """INSERT INTO corporate_actions (
                         id, sym, market, exch, type, title, detail, amount_per_share,
                         currency, ex_date, record_date, pay_date, status
                       ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
                       ON CONFLICT(id) DO UPDATE SET
                         sym = excluded.sym,
                         market = excluded.market,
                         exch = excluded.exch,
                         type = excluded.type,
                         title = excluded.title,
                         detail = excluded.detail,
                         amount_per_share = excluded.amount_per_share,
                         currency = excluded.currency,
                         ex_date = excluded.ex_date,
                         record_date = excluded.record_date,
                         pay_date = excluded.pay_date,
                         status = excluded.status""",
                    rows,
                )
            conn.execute(
                "INSERT INTO meta (key, value) VALUES ('corporate_actions_updated_at', ?) "
                "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                (updated_at,),
            )
            conn.execute(
                "INSERT INTO meta (key, value) VALUES ('corporate_actions_source', ?) "
                "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                (source,),
            )
        total = conn.execute("SELECT COUNT(*) FROM corporate_actions").fetchone()[0]
        print(db.safe_json_dumps({"ok": True, "written": len(rows), "total": total, "updatedAt": updated_at}))
    finally:
        conn.close()


if __name__ == "__main__":
    main()
