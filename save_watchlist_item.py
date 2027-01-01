#!/usr/bin/env python3
"""Helper used by Antigravity to save a fetched watchlist stock into SQLite (data/meridian.db)."""
import argparse
import json
import math
import os
import sys

PROJ = os.path.dirname(os.path.abspath(__file__))
if PROJ not in sys.path:
    sys.path.insert(0, PROJ)
import db
import canonical_indicators as ci
import metrics
from index_sync_common import MAX_JSON_BYTES, clean_str, clean_sub, load_json, read_regular_bytes_nofollow, safe_float, sanitize_sym
from portfolio_enrichment import compute_tech_from_candles, derive_implied_us_fx, detect_split_ratio, scale_series_prices, scale_tech_prices, sync_tech_with_live_ltp

FUND_KEYS = (
    "pe", "pb", "roe", "roce", "de", "divYield", "opm", "npm",
    "promoter", "revGrowth", "patGrowth", "mcap", "summary", "bull", "bear",
)


def _is_admin_sub(conn, sub):
    return db.is_admin_sub(conn, sub)


def _clean_fund_scalar(val, max_len=600):
    return clean_str(val, default=None, max_len=max_len)


def _normalize_fund_dict(fund, name, tier):
    if not isinstance(fund, dict):
        src = {}
    else:
        src = fund
    out = {
        "name": _clean_fund_scalar(src.get("name"), 160) or name,
        "tier": _clean_fund_scalar(src.get("tier"), 8) or tier,
    }
    for k in FUND_KEYS:
        cleaned = _clean_fund_scalar(src.get(k), 600 if k in ("summary", "bull", "bear") else 80)
        out[k] = cleaned if cleaned is not None else "N/A"
    return out


def load_fund_json(raw_arg, name, tier, allow_file_ref=False):
    """Parse fundamentals JSON string or CLI @file path with bounded byte size, no-symlink open, and scalar validation."""
    is_file_ref = isinstance(raw_arg, str) and raw_arg.startswith("@")
    try:
        if isinstance(raw_arg, dict):
            fund = raw_arg
        elif is_file_ref:
            if not allow_file_ref:
                raise ValueError("File reference (@path) is only allowed via --fund-json CLI argument.")
            raw_bytes = read_regular_bytes_nofollow(raw_arg[1:], MAX_JSON_BYTES)
            fund = json.loads(raw_bytes.decode(encoding="utf-8"))
        elif isinstance(raw_arg, str) and raw_arg.strip():
            if len(raw_arg.encode("utf-8")) > MAX_JSON_BYTES:
                raise ValueError("Fund JSON exceeds size limit")
            fund = json.loads(raw_arg)
        else:
            fund = {}
        if not isinstance(fund, dict):
            raise ValueError("Fund JSON must decode to a JSON object.")
    except (ValueError, TypeError, OSError) as exc:
        if is_file_ref:
            raise SystemExit(f"Invalid --fund-json file: {exc}") from exc
        fund = {}
    return _normalize_fund_dict(fund, name, tier)


def load_meta_file(path):
    """Load untrusted watchlist metadata JSON from a regular 0600 file without following symlinks."""
    try:
        return load_json(path, {}, max_bytes=MAX_JSON_BYTES, require_dict=True, missing_ok=False)
    except ValueError as exc:
        raise SystemExit(str(exc)) from exc


def load_candles_file(path):
    """Load and sanitize OHLCV candles from a bounded UTF-8 regular file without following symlinks."""
    try:
        raw = load_json(path, [], max_bytes=MAX_JSON_BYTES, require_dict=False, missing_ok=False)
    except ValueError as exc:
        raise SystemExit(str(exc)) from exc
    candles = raw["data"] if isinstance(raw, dict) and "data" in raw else raw
    return metrics.clean_candles(candles)


def upsert_watchlist_stock(conn, sub, sym, exch, mkt, payload, series, cache_entry, now, write_shared_cache=True, chart_split_ratio=None):
    """Persist watchlist payload, chart series, and (for admin runs) shared enrichment cache atomically."""
    can_write_shared = bool(write_shared_cache and cache_entry is not None and _is_admin_sub(conn, sub))
    with db.write_tx(conn):
        db.ensure_user(conn, sub)
        existing = conn.execute(
            "SELECT data_json, position, added_at FROM watchlist_items WHERE sub = ? AND sym = ? AND market = ?",
            (sub, sym, mkt),
        ).fetchone()
        if existing:
            item = db._safe_json(existing["data_json"], {})
            if not isinstance(item, dict):
                item = {}
            item.update(payload)
            conn.execute(
                """UPDATE watchlist_items
                   SET exch = ?, status = 'ready', updated_at = ?, data_json = ?
                   WHERE sub = ? AND sym = ? AND market = ?""",
                (exch, now, db.safe_json_dumps(item), sub, sym, mkt),
            )
        else:
            min_pos = conn.execute(
                "SELECT COALESCE(MIN(position), 1) AS m FROM watchlist_items WHERE sub = ?",
                (sub,),
            ).fetchone()["m"]
            item = {**payload, "targetBuy": None, "note": "", "addedAt": now}
            conn.execute(
                """INSERT INTO watchlist_items (sub, sym, market, exch, position, status, added_at, updated_at, data_json)
                   VALUES (?, ?, ?, ?, ?, 'ready', ?, ?, ?)""",
                (sub, sym, mkt, exch, min_pos - 1, now, now, db.safe_json_dumps(item)),
            )
        # If this exact (mkt, sym) is already held under bare sym, write to bare sym so no duplicate .IN/.US shadow is created
        holds_own_bare = (
            conn.execute(
                "SELECT 1 FROM holdings WHERE sub = ? AND sym = ? AND COALESCE(market, 'IN') = ? LIMIT 1",
                (sub, sym, mkt),
            ).fetchone()
            is not None
        )
        holds_own_tagged = (
            not holds_own_bare
            and mkt == "US"
            and not sym.endswith(".US")
            and conn.execute(
                "SELECT 1 FROM holdings WHERE sub = ? AND sym = ? AND COALESCE(market, 'IN') = 'US' LIMIT 1",
                (sub, f"{sym}.US"),
            ).fetchone()
            is not None
        )
        # Avoid clobbering an opposite-market holding or watchlist stock's bare chart on colliding tickers
        has_in_peer = (
            not holds_own_bare
            and mkt == "US"
            and not sym.endswith(".US")
            and (
                conn.execute(
                    "SELECT 1 FROM holdings WHERE sub = ? AND sym = ? AND COALESCE(market, 'IN') = 'IN' LIMIT 1",
                    (sub, sym),
                ).fetchone()
                is not None
                or conn.execute(
                    "SELECT 1 FROM watchlist_items WHERE sub = ? AND sym = ? AND market = 'IN' LIMIT 1",
                    (sub, sym),
                ).fetchone()
                is not None
            )
        )
        has_us_peer = (
            not holds_own_bare
            and mkt == "IN"
            and (
                conn.execute(
                    "SELECT 1 FROM holdings WHERE sub = ? AND sym = ? AND COALESCE(market, 'IN') = 'US' LIMIT 1",
                    (sub, sym),
                ).fetchone()
                is not None
                or conn.execute(
                    "SELECT 1 FROM watchlist_items WHERE sub = ? AND sym = ? AND market = 'US' LIMIT 1",
                    (sub, sym),
                ).fetchone()
                is not None
            )
        )
        chart_sym = f"{sym}.US" if (has_in_peer or holds_own_tagged) else (f"{sym}.IN" if has_us_peer else sym)
        skip_held_chart = (
            (holds_own_bare or holds_own_tagged)
            and conn.execute(
                "SELECT 1 FROM user_charts WHERE sub = ? AND sym = ? LIMIT 1",
                (sub, chart_sym),
            ).fetchone()
            is not None
        )
        if series and not skip_held_chart:
            conn.execute(
                """INSERT INTO user_charts (sub, sym, market, series_json) VALUES (?, ?, ?, ?)
                   ON CONFLICT(sub, sym) DO UPDATE SET market = excluded.market, series_json = excluded.series_json""",
                (sub, chart_sym, mkt, db.safe_json_dumps(series, separators=(",", ":"))),
            )
        elif chart_split_ratio is not None and not skip_held_chart and abs(chart_split_ratio - 1.0) >= 1e-4:
            opp_mkt = "IN" if mkt == "US" else "US"
            for ck in dict.fromkeys([chart_sym, sym]):
                uc_row = conn.execute(
                    "SELECT market, series_json FROM user_charts WHERE sub = ? AND sym = ? LIMIT 1",
                    (sub, ck),
                ).fetchone()
                if not uc_row or not uc_row["series_json"] or uc_row["market"] == opp_mkt:
                    continue
                if ck == sym and uc_row["market"] == "" and (has_in_peer or has_us_peer):
                    has_opp_tag = conn.execute(
                        "SELECT 1 FROM user_charts WHERE sub = ? AND sym = ? LIMIT 1",
                        (sub, f"{sym}.{opp_mkt}"),
                    ).fetchone() is not None
                    if not has_opp_tag:
                        continue
                ser_obj = db._safe_json(uc_row["series_json"], None)
                if isinstance(ser_obj, list) and ser_obj:
                    conn.execute(
                        "UPDATE user_charts SET series_json = ? WHERE sub = ? AND sym = ?",
                        (db.safe_json_dumps(scale_series_prices(ser_obj, chart_split_ratio), separators=(",", ":")), sub, ck),
                    )
                break
        db.reconcile_user_charts(conn, sub)
        if can_write_shared:
            ck = f"{mkt}:{sym}"
            ex_row = conn.execute("SELECT data_json FROM enrichment_cache WHERE cache_key = ?", (ck,)).fetchone()
            ex_obj = db._safe_json(ex_row["data_json"], None) if ex_row else None
            if ci.should_write_enrichment_cache(ex_obj, cache_entry, is_in_market=(mkt == "IN")):
                conn.execute(
                    """INSERT INTO enrichment_cache (cache_key, data_json, updated_at) VALUES (?, ?, ?)
                       ON CONFLICT(cache_key) DO UPDATE SET data_json = excluded.data_json, updated_at = excluded.updated_at""",
                    (ck, db.safe_json_dumps(cache_entry, separators=(",", ":")), now),
                )


def _preserve_watchlist_tech(prev_wl_obj, prev_wl_t, prev_wl_ltp, prev_wl_close, new_wl_close, ltp, mkt, fx, keep_kite=False):
    """Preserve prior verified watchlist technicals with FX & split rescaling and live-LTP resync."""
    base_prev_t = prev_wl_t
    adj_prev_close = prev_wl_close
    fx_ratio_wl = 1.0
    wl_split_ratio = None
    if mkt == "US" and fx > 0 and ltp > 0:
        prev_wl_usd = safe_float(prev_wl_obj.get("ltpUsd")) if isinstance(prev_wl_obj, dict) else None
        old_fx_wl = derive_implied_us_fx(prev_wl_ltp, prev_wl_usd, fx)
        if old_fx_wl and old_fx_wl > 0 and abs(fx / old_fx_wl - 1.0) >= 1e-4:
            fx_ratio_wl = fx / old_fx_wl
            base_prev_t = scale_tech_prices(prev_wl_t, fx_ratio_wl, px_hint=ltp)
            adj_prev_close = (prev_wl_close * fx_ratio_wl) if (prev_wl_close and prev_wl_close > 0) else None
    if ltp > 0:
        sp_r_wl = detect_split_ratio(ltp, adj_prev_close, new_wl_close)
        comb_r_wl = fx_ratio_wl * (sp_r_wl if sp_r_wl is not None else 1.0)
        if abs(comb_r_wl - 1.0) >= 1e-4:
            wl_split_ratio = comb_r_wl
        tech_obj = sync_tech_with_live_ltp(
            base_prev_t, ltp, old_close=adj_prev_close, new_prev_close=new_wl_close, allow_52w_stretch=False
        )
    else:
        tech_obj = dict(base_prev_t)
    if keep_kite:
        tech_obj["techSource"] = "kite"
    return tech_obj, wl_split_ratio


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--sym", default="")
    ap.add_argument("--exch", default="")
    ap.add_argument("--token", type=int, default=None)
    ap.add_argument("--name", default="")
    ap.add_argument("--sector", default="")
    ap.add_argument("--tier", default="", choices=["", "A", "B", "C", "D"])
    ap.add_argument("--ltp", type=float, default=None)
    ap.add_argument("--prev-close", type=float, default=None)
    ap.add_argument("--candles-file", default="")
    ap.add_argument("--fund-json", default="", help="JSON string or @path with pe,pb,roe,roce,de,divYield,opm,promoter,revGrowth,patGrowth,mcap,summary,bull,bear")
    ap.add_argument("--tech-source", default="", choices=["", "kite", "indmoney", "bhavcopy", "yahoo", "watchlist"], help="Authoritative source of historical OHLCV candles")
    ap.add_argument("--fund-source", default="", choices=["", "screener", "tickertape", "yahoo", "nasdaq", "watchlist", "etf"], help="Authoritative source of fundamentals")
    ap.add_argument("--fetch-screener", action="store_true", help="Fetch coherent TTM fundamentals from Screener.in for Indian equities (Kite has no fundamentals API)")
    ap.add_argument("--meta-file", default="", help="Path to 0600 JSON file with sym, exch, token, name, sector, tier, ltp, prevClose, candlesFile, fundamentals")
    ap.add_argument("--no-shared-cache", action="store_true", help="Do not write to shared global enrichment_cache")
    ap.add_argument("--user-sub", default="", help="User sub key in SQLite")
    ap.add_argument("--data-dir", default="", help="Legacy target user data directory (basename used as user-sub)")
    ap.add_argument("--db", default="", help="Optional path to meridian.db")
    args = ap.parse_args()

    meta = load_meta_file(args.meta_file) if args.meta_file else {}

    raw_sym = str(args.sym or meta.get("sym") or meta.get("symbol") or "").upper().strip()
    raw_exch = str(args.exch or meta.get("exch") or meta.get("exchange") or "").upper().strip()
    raw_mkt = str(meta.get("market") or "").upper().strip()
    has_us_dot = raw_sym.endswith(".US")
    has_in_dot = raw_sym.endswith((".IN", ".NS", ".BO"))
    in_exch_hint = "BSE" if raw_sym.endswith(".BO") else ("NSE" if raw_sym.endswith(".NS") else "")
    is_us_pre = True if has_us_dot else (False if has_in_dot else (raw_mkt == "US" or raw_exch in db.US_EXCH))
    if has_us_dot or has_in_dot:
        raw_sym = raw_sym[:-3]
    exch_pre = (
        raw_exch if (is_us_pre and raw_exch in db.US_EXCH)
        else ("NASDAQ" if is_us_pre else (in_exch_hint or ("BSE" if raw_exch == "BSE" else "NSE")))
    )
    sym = sanitize_sym(raw_sym, max_len=24)
    if not sym:
        raise SystemExit("--sym (or sym in --meta-file) is required.")
    name_val = clean_str(args.name or meta.get("name"), sym, max_len=160) or sym
    sector_val = clean_str(args.sector or meta.get("sector"), "Other", max_len=80) or "Other"
    raw_tier = str(args.tier or meta.get("tier") or "A").upper().strip()
    tier_val = raw_tier if raw_tier in ("A", "B", "C", "D") else "A"

    if args.token is not None:
        token_val = args.token if (0 <= args.token <= (2**63 - 1)) else 0
    else:
        raw_tok = meta.get("token") if meta.get("token") is not None else meta.get("instrument_token")
        tok_n = safe_float(raw_tok)
        token_val = int(tok_n) if (tok_n is not None and 0 <= tok_n <= (2**63 - 1)) else 0

    ltp_arg = args.ltp if args.ltp is not None else safe_float(meta.get("ltp"))
    if ltp_arg is None:
        if not args.meta_file:
            raise SystemExit("--ltp is required.")
        ltp_arg = 0.0
    prev_meta = meta.get("prevClose") if meta.get("prevClose") is not None else meta.get("prev_close")
    prev_arg = args.prev_close if args.prev_close is not None else safe_float(prev_meta)
    if prev_arg is None:
        if not args.meta_file:
            raise SystemExit("--prev-close is required.")
        prev_arg = 0.0

    sub = clean_sub(args.user_sub)
    if not sub and args.data_dir:
        sub = clean_sub(os.path.basename(os.path.normpath(os.path.abspath(args.data_dir))))
    if not sub or sub == "data":
        raise SystemExit("Either --user-sub or --data-dir (pointing to a user folder) is required.")

    raw_fund_src = args.fund_json
    from_cli_fund = bool(raw_fund_src)
    if not raw_fund_src:
        if meta.get("fundamentals") is not None:
            raw_fund_src = meta.get("fundamentals")
        elif meta.get("fund") is not None:
            raw_fund_src = meta.get("fund")
        elif not args.meta_file and not args.fetch_screener:
            raise SystemExit("--fund-json is required.")
    fund = load_fund_json(raw_fund_src, name_val, tier_val, allow_file_ref=from_cli_fund)
    fetched_fund_source = args.fund_source

    # Never read arbitrary filesystem paths embedded in untrusted --meta-file JSON
    candles_path = args.candles_file
    if candles_path:
        candles = load_candles_file(candles_path)
    elif isinstance(meta.get("candles"), list):
        candles = metrics.clean_candles(meta.get("candles"))
    else:
        raise SystemExit("--candles-file (or inline candles array in --meta-file) is required.")

    exch = exch_pre
    is_us = exch in db.US_EXCH
    mkt = "US" if is_us else "IN"

    # When invoked via direct Kite Connect Watchlist fetch, Kite supplies live prices & 1Y daily OHLCV,
    # while Screener.in supplies Indian TTM fundamentals (falling back to index_stocks / TickerTape if absent).
    if args.fetch_screener and mkt == "IN":
        try:
            import index_sync_pipeline as isp
            import screener_fundamentals as scf
            sc_row = scf.fetch_screener_fundamentals(sym, name_val, timeout=10)
            if isinstance(sc_row, dict) and sc_row:
                built_f = isp.build_nifty_fund_dict(
                    {"name": name_val, "sector": sector_val, "in_nifty50": 0, "in_nifty100": 0, "in_nifty500": 0},
                    None,
                    tier_val,
                    sc_row=sc_row,
                )
                for k in FUND_KEYS:
                    v = built_f.get(k)
                    if v and v != "N/A":
                        fund[k] = v
                if sc_row.get("name") and name_val == sym:
                    name_val = clean_str(sc_row.get("name"), sym, max_len=160) or name_val
                    fund["name"] = name_val
                fetched_fund_source = "screener"
        except Exception as exc:
            print(f"[save_watchlist_item:screener] {exc}", file=sys.stderr)

    conn = db.get_conn(args.db or None)
    try:
        fx = db.get_saved_usd_inr(conn, 86.0) if is_us else 1.0
        closes = [float(c["close"]) for c in candles]
        raw_ltp = ltp_arg if math.isfinite(ltp_arg) and ltp_arg > 0 else 0.0
        raw_prev = prev_arg if math.isfinite(prev_arg) and prev_arg > 0 else 0.0
        base_ltp = raw_ltp if raw_ltp > 0 else (closes[-1] if closes else 0.0)
        base_prev = raw_prev if raw_prev > 0 else base_ltp
        day_pct = round((base_ltp - base_prev) / base_prev * 100, 2) if (base_prev > 0 and base_ltp > 0) else 0.0

        ltp_usd = round(base_ltp, 4) if (is_us and base_ltp > 0) else None
        if is_us and fx > 0:
            inr_candles = [
                {
                    **c,
                    **{k: round(float(c[k]) * fx, 4) for k in ("open", "high", "low", "close") if c.get(k) is not None},
                }
                for c in candles
            ]
            ltp = round((ltp_usd if ltp_usd is not None else base_ltp) * fx, 2)
            close_val = round(round(base_prev, 4) * fx, 2)
        else:
            inr_candles = candles
            ltp = round(base_ltp, 2) if base_ltp > 0 else 0.0
            close_val = round(base_prev, 2) if base_prev > 0 else ltp

        cand_tech_raw, cand_series_raw = compute_tech_from_candles(inr_candles, ltp, tier_val)
        cand_broker_src = args.tech_source if (args.tech_source in ("kite", "indmoney") and mkt == "IN" and isinstance(cand_tech_raw, dict) and (cand_tech_raw.get("bars") or 0) >= 5) else ""
        cand_is_kite = bool(cand_broker_src)
        if cand_broker_src:
            cand_tech_raw["techSource"] = cand_broker_src
        with db.write_tx(conn):
            # If --fetch-screener missed a ratio, backfill from local index_stocks / market_instruments if present
            if args.fetch_screener and mkt == "IN":
                idx_r = conn.execute(
                    "SELECT name, sector, fundamentals_json FROM index_stocks WHERE sym = ? LIMIT 1",
                    (sym,),
                ).fetchone()
                if idx_r:
                    if name_val == sym and idx_r["name"]:
                        name_val = clean_str(idx_r["name"], sym, max_len=160) or name_val
                        fund["name"] = name_val
                    if sector_val == "Other" and idx_r["sector"]:
                        sector_val = clean_str(idx_r["sector"], "Other", max_len=80) or sector_val
                    idx_f = db._safe_json(idx_r["fundamentals_json"], {})
                    if isinstance(idx_f, dict):
                        for k in FUND_KEYS:
                            if (not fund.get(k) or fund.get(k) == "N/A") and idx_f.get(k) and idx_f.get(k) != "N/A":
                                fund[k] = idx_f[k]
                                if not fetched_fund_source:
                                    fetched_fund_source = "tickertape"
            prev_row = conn.execute(
                "SELECT status, data_json FROM watchlist_items WHERE sub = ? AND sym = ? AND market = ?",
                (sub, sym, mkt),
            ).fetchone()
            prev_wl_obj = db._safe_json(prev_row["data_json"], None) if (prev_row and prev_row["status"] == "ready") else None
            prev_wl_f = prev_wl_obj.get("fundamentals") if isinstance(prev_wl_obj, dict) and isinstance(prev_wl_obj.get("fundamentals"), dict) else None
            prev_wl_t = prev_wl_obj.get("tech") if isinstance(prev_wl_obj, dict) and isinstance(prev_wl_obj.get("tech"), dict) else None
            prev_typed_wl = (prev_wl_f.get("_typed") or {}) if isinstance(prev_wl_f, dict) and isinstance(prev_wl_f.get("_typed"), dict) else {}

            prev_wl_ltp = safe_float(prev_wl_obj.get("ltp")) if isinstance(prev_wl_obj, dict) else None
            prev_wl_close = (
                (safe_float(prev_wl_obj.get("close")) or prev_wl_ltp)
                if isinstance(prev_wl_obj, dict)
                else None
            )
            new_wl_close = close_val if close_val > 0 else ltp
            wl_split_ratio = None
            tech_obj, series = cand_tech_raw, cand_series_raw
            prev_wl_bars = int(prev_wl_t.get("bars") or 0) if isinstance(prev_wl_t, dict) else 0
            prev_wl_broker_src = (
                prev_wl_t.get("techSource")
                if (mkt == "IN" and isinstance(prev_wl_t, dict) and prev_wl_t.get("techSource") in ("kite", "indmoney"))
                else ""
            )
            prev_wl_is_kite = bool(prev_wl_broker_src)
            prev_wl_dt = str(prev_wl_t.get("lastDate") or "").strip()[:10] if isinstance(prev_wl_t, dict) else ""
            cand_wl_bars = int((cand_tech_raw.get("bars") if isinstance(cand_tech_raw, dict) else 0) or 0)
            cand_wl_dt = str((cand_tech_raw.get("lastDate") if isinstance(cand_tech_raw, dict) else "") or "").strip()[:10]
            wl_newer_full = cand_wl_bars >= 200 and bool(cand_wl_dt and (not prev_wl_dt or cand_wl_dt > prev_wl_dt))
            wl_date_stale = bool(prev_wl_dt and (prev_wl_bars >= 200 or prev_wl_is_kite) and (not cand_wl_dt or cand_wl_dt < prev_wl_dt))
            wl_stale_or_shorter = isinstance(prev_wl_t, dict) and prev_wl_bars > 0 and (
                wl_date_stale or (cand_wl_bars < prev_wl_bars and not wl_newer_full)
            )
            wl_kite_expired = ci.is_kite_expired_for_fallback(prev_wl_dt, cand_wl_dt, cand_wl_bars)
            kite_wl_protected = prev_wl_is_kite and prev_wl_bars >= 200 and not cand_is_kite and not wl_kite_expired
            wl_tech_preserved = kite_wl_protected or wl_stale_or_shorter
            wl_short_quarantined = (
                wl_stale_or_shorter
                and not kite_wl_protected
                and ((prev_wl_bars >= 150 and cand_wl_bars < 50) or (prev_wl_bars >= 35 and cand_wl_bars == 0))
            )
            if wl_tech_preserved:
                tech_obj, wl_split_ratio = _preserve_watchlist_tech(
                    prev_wl_obj, prev_wl_t, prev_wl_ltp, prev_wl_close, new_wl_close, ltp, mkt, fx, keep_kite=prev_wl_is_kite
                )
                series = None
            safe_fund, tech_obj, q_flags = ci.validate_candidate_update(
                prev_wl_f, prev_wl_t, fund, tech_obj, tier=tier_val, prev_ltp=prev_wl_ltp, next_ltp=ltp, market=mkt
            )
            fund_quarantined = any(fl in ("QUARANTINED_NA_WIPEOUT", "QUARANTINED_SCALE_JUMP") for fl in q_flags)
            if "QUARANTINED_SHORT_SERIES" in q_flags:
                if isinstance(prev_wl_t, dict) and ltp > 0:
                    tech_obj, wl_split_ratio = _preserve_watchlist_tech(
                        prev_wl_obj, prev_wl_t, prev_wl_ltp, prev_wl_close, new_wl_close, ltp, mkt, fx, keep_kite=kite_wl_protected
                    )
                series = None
            is_etf_wl = tier_val == "D" or str(safe_fund.get("pe") or "").strip().lower() == "etf"
            eff_f_src_wl = (str(prev_typed_wl.get("fundSource") or "") if fund_quarantined else "") or (
                "" if fund_quarantined else ("etf" if is_etf_wl else (fetched_fund_source or "watchlist"))
            )
            eff_t_src_wl = (
                (prev_wl_broker_src or "kite") if kite_wl_protected
                else (cand_broker_src if (cand_broker_src and not wl_tech_preserved and "QUARANTINED_SHORT_SERIES" not in q_flags)
                      else (str(prev_typed_wl.get("techSource") or prev_wl_broker_src) if (wl_tech_preserved or "QUARANTINED_SHORT_SERIES" in q_flags) else (args.tech_source or "watchlist")))
            )
            if eff_t_src_wl in ("kite", "indmoney") and isinstance(tech_obj, dict):
                tech_obj["techSource"] = eff_t_src_wl
            wl_extra_flags = list(q_flags)
            if wl_short_quarantined and "QUARANTINED_SHORT_SERIES" not in wl_extra_flags:
                wl_extra_flags.append("QUARANTINED_SHORT_SERIES")
            if fund_quarantined and "NASDAQ_FALLBACK" in (prev_typed_wl.get("flags") or []) and "NASDAQ_FALLBACK" not in wl_extra_flags:
                wl_extra_flags.append("NASDAQ_FALLBACK")
            clean_fund, typed_m, _ = ci.extract_typed_metrics(
                safe_fund,
                tech_obj,
                tier=tier_val,
                fund_source=eff_f_src_wl,
                tech_source=eff_t_src_wl,
                extra_flags=wl_extra_flags,
                market=mkt,
            )
            clean_fund["_typed"] = typed_m
            fund = clean_fund
            f_score, t_sc, total, sig, fund_sub, reason = metrics.score_stock(
                {"sym": sym, "market": mkt, "tier": tier_val, "sector": sector_val, "name": name_val}, tech_obj, fund
            )

            now = db.utc_now_iso()
            payload = {
                "sym": sym, "market": mkt, "exch": exch, "currency": "USD" if is_us else "INR", "token": token_val,
                "name": name_val, "sector": sector_val,
                "ltp": ltp, "close": close_val, "ltpUsd": ltp_usd, "dayPct": day_pct, "tier": tier_val,
                "fundScore": f_score, "techScore": t_sc, "score": total,
                "signal": sig, "signalReason": reason,
                "scoreBreakdown": metrics.build_score_breakdown(f_score, t_sc, total, fund_sub, tech_obj),
                "fundamentals": fund, "tech": tech_obj,
                "status": "ready", "fetchedAt": now, "error": None,
            }

            # Global enrichment_cache always computes technicals from authoritative exchange candle close, never caller --ltp
            can_write_shared = (not args.no_shared_cache) and _is_admin_sub(conn, sub)
            cache_entry = None
            if can_write_shared and inr_candles and not wl_tech_preserved and "QUARANTINED_SHORT_SERIES" not in q_flags:
                auth_close = safe_float(inr_candles[-1].get("close")) or 0.0
                if auth_close > 0:
                    cache_tech, cache_series = compute_tech_from_candles(inr_candles, auth_close, tier_val)
                    if cand_broker_src and isinstance(cache_tech, dict):
                        cache_tech["techSource"] = cand_broker_src
                    cf_sc, ct_sc, ctot_sc, csig, cfund_sub, creason = metrics.score_stock(
                        {"sym": sym, "market": mkt, "tier": tier_val, "sector": sector_val, "name": name_val}, cache_tech, fund
                    )
                    cache_entry = {
                        "tier": tier_val, "sector": sector_val,
                        "usdInr": round(fx, 4) if (is_us and fx > 0) else None,
                        "fundamentals": fund, "tech": cache_tech, "series": cache_series,
                        "fundScore": cf_sc, "techScore": ct_sc, "score": ctot_sc,
                        "signal": csig, "signalReason": creason,
                        "scoreBreakdown": metrics.build_score_breakdown(cf_sc, ct_sc, ctot_sc, cfund_sub, cache_tech),
                    }

            upsert_watchlist_stock(
                conn, sub, sym, exch, mkt, payload, series, cache_entry, now,
                write_shared_cache=can_write_shared,
                chart_split_ratio=wl_split_ratio,
            )
    finally:
        conn.close()

    print(f"SAVED {sym}: LTP=₹{ltp} ({day_pct:+.2f}%) | {sig} ({total}/100; F:{f_score} T:{t_sc}) | SL=₹{tech_obj.get('sl')}")


if __name__ == "__main__":
    main()
