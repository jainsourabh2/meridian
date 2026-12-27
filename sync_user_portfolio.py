#!/usr/bin/env python3
"""Save/merge synced holdings from multiple brokers (Zerodha MCP, INDmoney CSV, Groww CSV, etc.) into SQLite (data/meridian.db)."""
import argparse
import math
import os
import re
import sys
from datetime import datetime, timezone
from urllib.parse import urlparse

PROJ = os.path.dirname(os.path.abspath(__file__))
if PROJ not in sys.path:
    sys.path.insert(0, PROJ)
import db
from csv_import import parse_holdings_csv, parse_num
from index_sync_common import MAX_JSON_BYTES, load_json, safe_float
from portfolio_enrichment import compute_tech_from_candles, default_fund
from portfolio_rebuild import BROKER_LABELS, US_EXCHANGES, aggregate_broker_items, rebuild_user_portfolio


def load_meta_file(path):
    """Read sync metadata JSON (user_id, user_name, login_url, error) without following symlinks."""
    try:
        return load_json(path, {}, max_bytes=MAX_JSON_BYTES, require_dict=True, missing_ok=False)
    except ValueError as exc:
        raise SystemExit(str(exc)) from exc


def resolve_user_sub(args):
    sub = re.sub(r"[\x00-\x1f\x7f]+", "", (args.user_sub or "")).strip()
    if not sub and args.user_dir:
        sub = re.sub(r"[\x00-\x1f\x7f]+", "", os.path.basename(os.path.normpath(os.path.abspath(args.user_dir)))).strip()
    if not sub or sub == "data":
        raise SystemExit("Either --user-sub or --user-dir (pointing to a user folder) is required.")
    return sub


def update_profile_broker(conn, sub, broker_id, patch):
    db.ensure_user(conn, sub)
    row = conn.execute(
        "SELECT * FROM user_brokers WHERE sub = ? AND broker_id = ?",
        (sub, broker_id),
    ).fetchone()
    cur = {
        "label": row["label"] if row else BROKER_LABELS.get(broker_id, broker_id.title()),
        "connected": bool(row["connected"]) if row else False,
        "status": row["status"] if row else "disconnected",
        "method": row["method"] if row else None,
        "userId": row["user_id"] if row else None,
        "userName": row["user_name"] if row else None,
        "fileName": row["file_name"] if row else None,
        "cash": float(row["cash"] or 0.0) if row else 0.0,
        "usdInr": row["usd_inr"] if row else None,
        "holdingsCount": int(row["holdings_count"] or 0) if row else 0,
        "loginUrl": row["login_url"] if row else None,
        "error": row["error"] if row else None,
        "conversationId": row["conversation_id"] if row else None,
        "lastSyncedAt": row["last_synced_at"] if row else None,
        "syncRequestedAt": row["sync_requested_at"] if row else None,
        "updatedAt": row["updated_at"] if row else None,
    }
    cur.update(patch)
    conn.execute(
        """INSERT INTO user_brokers (
             sub, broker_id, label, connected, status, method, user_id, user_name,
             file_name, cash, usd_inr, holdings_count, login_url, error,
             conversation_id, last_synced_at, sync_requested_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(sub, broker_id) DO UPDATE SET
             label = excluded.label,
             connected = excluded.connected,
             status = excluded.status,
             method = excluded.method,
             user_id = excluded.user_id,
             user_name = excluded.user_name,
             file_name = excluded.file_name,
             cash = excluded.cash,
             usd_inr = excluded.usd_inr,
             holdings_count = excluded.holdings_count,
             login_url = excluded.login_url,
             error = excluded.error,
             conversation_id = excluded.conversation_id,
             last_synced_at = excluded.last_synced_at,
             sync_requested_at = excluded.sync_requested_at,
             updated_at = excluded.updated_at""",
        (
            sub,
            broker_id,
            cur["label"] or broker_id,
            1 if cur["connected"] else 0,
            cur["status"] or "disconnected",
            cur["method"],
            cur["userId"],
            cur["userName"],
            cur["fileName"],
            float(cur["cash"] or 0.0),
            cur["usdInr"],
            int(cur["holdingsCount"] or 0),
            cur["loginUrl"],
            cur["error"],
            cur["conversationId"],
            cur["lastSyncedAt"],
            cur["syncRequestedAt"],
            cur["updatedAt"],
        ),
    )
    return cur


def _first_present(item, keys):
    for k in keys:
        v = item.get(k)
        if v is not None and v != "":
            return v
    return None


def normalize_raw_holdings(raw_h, by_sym, usd_inr=86.0):
    out = []
    fx_default = float(usd_inr) if isinstance(usd_inr, (int, float)) and not isinstance(usd_inr, bool) and math.isfinite(usd_inr) and usd_inr > 0 else 86.0
    for item in (raw_h or []):
        if not isinstance(item, dict):
            continue
        raw_sym = str(item.get("tradingsymbol") or item.get("sym") or item.get("symbol") or "").upper().strip()
        raw_exch = str(item.get("exchange") or item.get("exch") or "").upper().strip()
        raw_mkt = str(item.get("market") or "").upper().strip()
        raw_ccy = str(item.get("currency") or "").upper().strip()
        if ":" in raw_sym:
            ex_part, sy_part = raw_sym.split(":", 1)
            if ex_part in ("NSE", "BSE") or ex_part in US_EXCHANGES:
                raw_exch = raw_exch or ex_part
                raw_sym = sy_part
        has_us_dot = raw_sym.endswith(".US")
        has_in_dot = raw_sym.endswith((".IN", ".NS", ".BO"))
        is_us = True if has_us_dot else (False if has_in_dot else (raw_mkt == "US" or raw_exch in US_EXCHANGES or raw_ccy == "USD"))
        if has_us_dot:
            raw_sym = raw_sym[:-3]
        elif raw_sym.endswith(".NS"):
            raw_sym = raw_sym[:-3]
            raw_exch = "NSE" if (not raw_exch or raw_exch in US_EXCHANGES) else raw_exch
        elif raw_sym.endswith(".BO"):
            raw_sym = raw_sym[:-3]
            raw_exch = "BSE" if (not raw_exch or raw_exch in US_EXCHANGES) else raw_exch
        elif raw_sym.endswith(".IN"):
            raw_sym = raw_sym[:-3]
            if raw_exch in US_EXCHANGES:
                raw_exch = "NSE"
        elif not is_us:
            raw_sym = re.sub(r"-EQ$", "", raw_sym)
        sym = re.sub(r"^[^A-Z0-9]+", "", re.sub(r"[^A-Z0-9.&_-]+", "", raw_sym))[:24]
        if not sym:
            continue
        qty = max(0.0, parse_num(_first_present(item, ("quantity", "qty", "units")), 0.0)) + max(0.0, parse_num(item.get("t1_quantity"), 0.0))
        if qty <= 0:
            continue

        inst = None if is_us else by_sym.get(sym)
        if is_us:
            exch = raw_exch if raw_exch in US_EXCHANGES else "US"
            market = "US"
            token = 0
        else:
            exch = raw_exch if raw_exch in ("NSE", "BSE") else (inst["exch"] if inst else "NSE")
            market = "IN"
            token = int(parse_num(item.get("instrument_token") or item.get("token") or (inst["token"] if inst else 0), 0))

        def _clean_text(val, fallback="", max_len=160):
            if val is None or isinstance(val, (dict, list, bool)):
                return fallback
            s = re.sub(r"[\x00-\x1f\x7f]+", " ", str(val)).strip()
            return s[:max_len] if s else fallback

        isin = _clean_text(item.get("isin"), "", 32)
        avg = max(0.0, parse_num(_first_present(item, ("average_price", "avg")), 0.0))
        raw_ltp = max(0.0, parse_num(_first_present(item, ("last_price", "ltp")), avg))
        raw_close = max(0.0, parse_num(_first_present(item, ("close_price", "close")), raw_ltp))
        ltp = raw_ltp if raw_ltp > 0 else (raw_close if raw_close > 0 else avg)
        close = raw_close if raw_close > 0 else ltp
        raw_fx = parse_num(item.get("usd_inr"), 0.0)
        fx = raw_fx if raw_fx > 0 else fx_default

        raw_avg_usd = parse_num(item.get("avg_usd"), -1.0) if (item.get("avg_usd") is not None and not isinstance(item.get("avg_usd"), bool)) else -1.0
        avg_usd = raw_avg_usd if raw_avg_usd >= 0.0 else None
        raw_ltp_usd = parse_num(item.get("ltp_usd"), -1.0) if (item.get("ltp_usd") is not None and not isinstance(item.get("ltp_usd"), bool)) else -1.0
        ltp_usd = raw_ltp_usd if raw_ltp_usd > 0.0 else None
        if is_us and raw_ccy != "INR":
            # Prices are in USD; round to 4 decimals before INR conversion so ltpUsd * fx matches stored ltp within 0.005
            avg_usd = round(avg, 4)
            ltp_usd = round(ltp, 4)
            close_usd = round(close, 4)
            avg = avg_usd * fx
            ltp = ltp_usd * fx
            close = close_usd * fx
        elif is_us and raw_ccy == "INR":
            # Caller already provided INR-converted prices
            avg_usd = avg_usd if avg_usd is not None else round(avg / fx, 4)
            ltp_usd = ltp_usd if ltp_usd is not None else round(ltp / fx, 4)

        pnl = (ltp - avg) * qty
        if not math.isfinite(pnl):
            pnl = 0.0
        name = _clean_text(item.get("name"), (inst["name"] if inst else sym), 160)
        sector = _clean_text(item.get("sector"), ("US Equities" if is_us else ""), 120)
        out.append({
            "sym": sym, "name": name, "exch": exch, "market": market,
            "currency": "USD" if is_us else "INR",
            "token": token, "isin": isin, "qty": qty,
            "avg": avg, "ltp": ltp, "close": close, "pnl": pnl,
            "avgUsd": round(float(avg_usd), 4) if avg_usd is not None else None,
            "ltpUsd": round(float(ltp_usd), 4) if ltp_usd is not None else None,
            "usdInr": fx if is_us else None,
            "sector": sector,
        })
    return out


BROKER_LOGIN_HOSTS = {
    "zerodha": frozenset({"kite.zerodha.com", "zerodha.com", "mcp.kite.trade"}),
    "indmoney": frozenset({"indmoney.com", "www.indmoney.com", "app.indmoney.com", "mcp.indmoney.com", "indstocks.com", "www.indstocks.com"}),
    "groww": frozenset({"groww.in", "www.groww.in", "mcp.groww.in"}),
    "upstox": frozenset({"upstox.com", "www.upstox.com", "api.upstox.com", "login.upstox.com", "account.upstox.com", "mcp.upstox.com"}),
    "dhan": frozenset({"dhan.co", "www.dhan.co", "web.dhan.co", "login.dhan.co", "auth.dhan.co", "mcp.dhan.co"}),
    "angelone": frozenset({"angelone.in", "www.angelone.in", "smartapi.angelone.in", "trade.angelone.in", "smartapi.angelbroking.com"}),
    "icicidirect": frozenset({"icicidirect.com", "www.icicidirect.com", "api.icicidirect.com", "secure.icicidirect.com"}),
}
ALL_BROKER_LOGIN_HOSTS = frozenset().union(*BROKER_LOGIN_HOSTS.values())


def _sanitize_login_url(raw_login_url, broker_id=None):
    raw_url = str(raw_login_url or "").strip()
    if not raw_url or len(raw_url) > 2048 or re.search(r"[\s\x00-\x1f\x7f]", raw_url):
        return None
    allowed_hosts = BROKER_LOGIN_HOSTS.get(str(broker_id).lower()) if broker_id else ALL_BROKER_LOGIN_HOSTS
    if not allowed_hosts:
        return None
    try:
        lu = urlparse(raw_url)
        port = lu.port
        host = (lu.hostname or "").lower()
        if (
            lu.scheme == "https"
            and host in allowed_hosts
            and "@" not in (lu.netloc or "")
            and not lu.username
            and not lu.password
            and (port is None or port == 443)
        ):
            return raw_url
    except ValueError:
        return None
    return None


def _handle_disconnect(conn, sub, broker_id, by_sym, now):
    with db.write_tx(conn):
        db.ensure_user(conn, sub)
        conn.execute("DELETE FROM broker_holdings WHERE sub = ? AND broker_id = ?", (sub, broker_id))
        conn.execute(
            """UPDATE user_brokers
               SET connected = 0, status = 'disconnected', method = NULL,
                   user_id = NULL, user_name = NULL, file_name = NULL,
                   cash = 0.0, usd_inr = NULL, login_url = NULL, error = NULL,
                   holdings_count = 0, updated_at = ?
               WHERE sub = ? AND broker_id = ?""",
            (now, sub, broker_id),
        )
        port = rebuild_user_portfolio(conn, sub, by_sym)
    print(db.safe_json_dumps({"ok": True, "broker": broker_id, "holdingsCount": port["summary"]["count"]}))


def _persist_broker_holdings(conn, sub, broker_id, dedup_items, args, label, method, now, by_sym, fund_map, user_id="", user_name="", file_name="", cash_val=0.0, usd_inr_val=0.0):
    with db.write_tx(conn):
        db.ensure_user(conn, sub)
        conn.execute("DELETE FROM broker_holdings WHERE sub = ? AND broker_id = ?", (sub, broker_id))
        if dedup_items:
            conn.executemany(
                """INSERT INTO broker_holdings (
                     sub, broker_id, market, sym, name, exch, token, isin, currency,
                     qty, avg, ltp, close, pnl, avg_usd, ltp_usd, usd_inr, sector
                   ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                [
                    (
                        sub, broker_id, it["market"], it["sym"], it["name"], it["exch"],
                        int(it["token"] or 0), it["isin"], it["currency"],
                        float(it["qty"]), float(it["avg"]), float(it["ltp"]),
                        float(it["close"]), float(it["pnl"]),
                        it.get("avgUsd"), it.get("ltpUsd"), it.get("usdInr"),
                        it.get("sector") or "",
                    )
                    for it in dedup_items
                ],
            )
        safe_cash = round(cash_val, 2) if (math.isfinite(cash_val) and 0 <= cash_val <= 1e12) else 0.0
        has_us_items = any(it.get("market") == "US" for it in dedup_items)
        inferred_fx = next((it.get("usdInr") for it in dedup_items if it.get("market") == "US" and it.get("usdInr")), None)
        safe_usd_inr = (
            usd_inr_val
            if (math.isfinite(usd_inr_val) and usd_inr_val > 0)
            else (inferred_fx if (inferred_fx and inferred_fx > 0) else (db.get_saved_usd_inr(conn, 86.0) if has_us_items else None))
        )
        update_profile_broker(conn, sub, broker_id, {
            "connected": True,
            "status": "ready",
            "method": method,
            "label": label,
            "cash": safe_cash,
            "usdInr": safe_usd_inr,
            "userId": user_id or None,
            "userName": user_name or None,
            "fileName": file_name or None,
            "loginUrl": None,
            "error": None,
            "holdingsCount": len(dedup_items),
            "lastSyncedAt": now,
            "updatedAt": now,
        })
        return rebuild_user_portfolio(conn, sub, by_sym, candles_dir=args.candles_dir, fund_map=fund_map)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--user-sub", default="", help="User sub key in SQLite")
    ap.add_argument("--user-dir", default="", help="Legacy user directory path (basename used as user-sub)")
    ap.add_argument("--db", default="", help="Optional path to meridian.db")
    ap.add_argument("--action", choices=["sync", "disconnect"], default="sync")
    ap.add_argument("--broker", default="zerodha")
    ap.add_argument("--label", default="")
    ap.add_argument("--method", default="mcp", choices=["mcp", "csv", "api"])
    ap.add_argument("--status", choices=["ready", "needs_login", "error", "syncing"], default="ready")
    ap.add_argument("--login-url", default="")
    ap.add_argument("--error", default="")
    ap.add_argument("--holdings-file", default="")
    ap.add_argument("--csv-file", default="")
    ap.add_argument("--cash", type=float, default=None)
    ap.add_argument("--usd-inr", type=float, default=None, help="USD to INR FX rate for converting US stock prices (default 86.0)")
    ap.add_argument("--user-id", default="")
    ap.add_argument("--user-name", default="")
    ap.add_argument("--file-name", default="")
    ap.add_argument("--meta-file", default="", help="Optional 0600 JSON file supplying user_id, user_name, login_url, error, file_name, cash, usd_inr")
    ap.add_argument("--candles-dir", default="")
    ap.add_argument("--fundamentals-file", default="")
    args = ap.parse_args()

    meta = load_meta_file(args.meta_file) if args.meta_file else {}
    user_id = str(args.user_id or meta.get("user_id") or meta.get("userId") or "").strip()[:120]
    user_name = str(args.user_name or meta.get("user_name") or meta.get("userName") or "").strip()[:160]
    login_url = str(args.login_url or meta.get("login_url") or meta.get("loginUrl") or "").strip()
    error_msg = str(args.error or meta.get("error") or "").strip()[:500]
    file_name = str(args.file_name or meta.get("file_name") or meta.get("fileName") or "").strip()[:160]
    meta_cash = safe_float(meta.get("cash"))
    if args.cash is not None:
        cash_val = args.cash if (math.isfinite(args.cash) and args.cash >= 0) else 0.0
    elif meta_cash is not None and meta_cash >= 0:
        cash_val = meta_cash
    else:
        cash_val = 0.0
    meta_fx = safe_float(meta.get("usd_inr") if meta.get("usd_inr") is not None else meta.get("usdInr"))
    if args.usd_inr is not None:
        usd_inr_val = args.usd_inr if (math.isfinite(args.usd_inr) and args.usd_inr > 0) else 0.0
    elif meta_fx is not None and meta_fx > 0:
        usd_inr_val = meta_fx
    else:
        usd_inr_val = 0.0

    sub = resolve_user_sub(args)
    broker_id = re.sub(r"[^a-z0-9_-]+", "", args.broker.lower()) or "custom"
    label = args.label or BROKER_LABELS.get(broker_id, broker_id.title())
    now = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")

    conn = db.get_conn(args.db or None)
    try:
        by_sym, by_name = db.load_instrument_index(conn)

        if args.action == "disconnect":
            _handle_disconnect(conn, sub, broker_id, by_sym, now)
            return

        if args.status == "syncing":
            with db.write_tx(conn):
                update_profile_broker(conn, sub, broker_id, {
                    "status": "syncing", "loginUrl": None, "error": None, "syncRequestedAt": now, "updatedAt": now,
                })
            print(f"UPDATED {sub}/{broker_id}: syncing")
            return

        if args.status == "needs_login":
            safe_login_url = _sanitize_login_url(login_url, broker_id=broker_id)
            with db.write_tx(conn):
                update_profile_broker(conn, sub, broker_id, {
                    "status": "needs_login", "loginUrl": safe_login_url, "error": None, "updatedAt": now,
                })
            print(f"UPDATED {sub}/{broker_id}: needs_login")
            return

        if args.status == "error":
            with db.write_tx(conn):
                update_profile_broker(conn, sub, broker_id, {
                    "status": "error", "error": error_msg or "Sync failed", "loginUrl": None, "updatedAt": now,
                })
            print(f"UPDATED {sub}/{broker_id}: error={error_msg}")
            return

        eff_usd_inr = usd_inr_val if (math.isfinite(usd_inr_val) and usd_inr_val > 0) else db.get_saved_usd_inr(conn, 86.0)
        if args.csv_file:
            items = normalize_raw_holdings(parse_holdings_csv(args.csv_file, by_sym, by_name), by_sym, usd_inr=eff_usd_inr)
            method = "csv"
        elif args.holdings_file:
            try:
                raw_h = load_json(args.holdings_file, [], missing_ok=False)
            except (FileNotFoundError, ValueError, OSError) as exc:
                raise SystemExit(f"Failed to read --holdings-file: {exc}") from exc
            if isinstance(raw_h, dict):
                raw_h = raw_h.get("data") or raw_h.get("holdings") or []
            items = normalize_raw_holdings(raw_h, by_sym, usd_inr=eff_usd_inr)
            method = args.method
        else:
            raise SystemExit("--holdings-file or --csv-file is required when --status=ready")

        dedup_items = aggregate_broker_items(items)
        if args.fundamentals_file:
            try:
                raw_fund_map = load_json(args.fundamentals_file, {}, missing_ok=False)
            except (FileNotFoundError, ValueError, OSError) as exc:
                raise SystemExit(f"Failed to read --fundamentals-file: {exc}") from exc
        else:
            raw_fund_map = {}
        fund_map = raw_fund_map if isinstance(raw_fund_map, dict) else {}
        port = _persist_broker_holdings(
            conn, sub, broker_id, dedup_items, args, label, method, now, by_sym, fund_map,
            user_id=user_id, user_name=user_name, file_name=file_name, cash_val=cash_val, usd_inr_val=usd_inr_val,
        )

        print(db.safe_json_dumps({
            "ok": True,
            "broker": broker_id,
            "importedCount": len(dedup_items),
            "holdingsCount": port["summary"]["count"],
            "current": port["summary"]["current"],
            "cash": port["cash"],
        }))
    finally:
        conn.close()


if __name__ == "__main__":
    main()
