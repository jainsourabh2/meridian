#!/usr/bin/env python3
"""Update live LTP and prev-close prices across a user's Meridian portfolio and watchlist in SQLite."""
import argparse
import os
import re
import sys
from datetime import datetime, timezone

PROJ = os.path.dirname(os.path.abspath(__file__))
if PROJ not in sys.path:
    sys.path.insert(0, PROJ)
import db
import canonical_indicators as ci
import metrics
from db import IST, US_EXCH
from index_sync_common import load_json, safe_float
from portfolio_enrichment import (
    build_portfolio_payload,
    derive_implied_us_fx,
    detect_split_ratio,
    scale_series_prices,
    scale_tech_prices,
    sync_tech_with_live_ltp,
)


def _pos_float(val):
    n = safe_float(val)
    return n if n is not None and n > 0 else None


def _num_or(val, default=0.0):
    n = safe_float(val)
    return default if n is None else n


def parse_kite_ohlc(path):
    """Parse raw kite MCP market(mode='ohlc'|'quote'|'ltp') output into {sym: {ltp, close}}, preferring NSE over BSE."""
    try:
        raw = load_json(path, {}, missing_ok=False)
    except (FileNotFoundError, ValueError, OSError) as exc:
        raise SystemExit(f"Failed to read --kite-ohlc-file: {exc}") from exc
    data = raw.get("data", raw) if isinstance(raw, dict) else {}
    out = {}
    seen_exch = {}
    if not isinstance(data, dict):
        return out
    for key, val in data.items():
        if not isinstance(val, dict):
            continue
        key_s = str(key)
        exch = key_s.split(":", 1)[0].upper().strip() if ":" in key_s else ""
        sym = key_s.split(":", 1)[-1].upper().strip()
        ltp = _pos_float(val.get("last_price"))
        if not sym or ltp is None:
            continue
        if sym in out and seen_exch.get(sym) == "NSE" and exch != "NSE":
            continue
        ohlc = val.get("ohlc") if isinstance(val.get("ohlc"), dict) else {}
        out[sym] = {
            "ltp": ltp,
            "close": _pos_float(ohlc.get("close")),
        }
        seen_exch[sym] = exch
    return out


def _strip_market_suffix(raw_sym):
    s = str(raw_sym or "").upper().strip()
    if s.endswith(".US"):
        return s[:-3], "US"
    if s.endswith((".IN", ".NS", ".BO")):
        return s[:-3], "IN"
    return s, ""


def parse_ind_us(path):
    """Parse raw indmoney MCP get_us_stocks_details output into {sym: {ltp_usd, close_usd}}."""
    try:
        raw = load_json(path, {}, missing_ok=False)
    except (FileNotFoundError, ValueError, OSError) as exc:
        raise SystemExit(f"Failed to read --ind-us-file: {exc}") from exc
    if not isinstance(raw, dict):
        return {}
    out = {}
    for sym, val in raw.items():
        if not isinstance(val, dict):
            continue
        es = val.get("entity_stats") if isinstance(val.get("entity_stats"), dict) else {}
        ltp = _pos_float(es.get("live_price"))
        s, _ = _strip_market_suffix(sym)
        if not s or ltp is None:
            continue
        out[s] = {
            "ltp_usd": ltp,
            "close_usd": _pos_float(es.get("prev_close")),
        }
    return out


def load_all_quotes(kite_path, ind_us_path, generic_path):
    """Collect normalized Indian and US quote dictionaries from provided CLI input files."""
    in_quotes = parse_kite_ohlc(kite_path) if kite_path else {}
    us_quotes = parse_ind_us(ind_us_path) if ind_us_path else {}
    if generic_path:
        try:
            gen = load_json(generic_path, {}, missing_ok=False)
        except (FileNotFoundError, ValueError, OSError) as exc:
            raise SystemExit(f"Failed to read --quotes-file: {exc}") from exc
        if isinstance(gen, dict):
            for sym, q in gen.items():
                if not isinstance(q, dict):
                    continue
                s, suf_mkt = _strip_market_suffix(sym)
                if not s:
                    continue
                pos_ltp_u = _pos_float(q.get("ltp_usd"))
                q_ccy = str(q.get("currency") or "").upper().strip()
                is_us_q = (
                    suf_mkt == "US"
                    or q_ccy == "USD"
                    or (suf_mkt != "IN" and q_ccy != "INR" and pos_ltp_u is not None)
                )
                if is_us_q:
                    ltp_u = pos_ltp_u or _pos_float(q.get("ltp"))
                    if ltp_u is not None:
                        close_u = _pos_float(q.get("close_usd"))
                        if close_u is None and (pos_ltp_u is None or q_ccy == "USD" or _pos_float(q.get("ltp")) is None):
                            close_u = _pos_float(q.get("close"))
                        us_quotes[s] = {"ltp_usd": ltp_u, "close_usd": close_u}
                elif "ltp" in q:
                    ltp_i = _pos_float(q.get("ltp"))
                    if ltp_i is not None:
                        in_quotes[s] = {"ltp": ltp_i, "close": _pos_float(q.get("close"))}
    return in_quotes, us_quotes


def update_profile_status(conn, sub, patch):
    db.ensure_user(conn, sub)
    row = conn.execute("SELECT prices_status_json FROM users WHERE sub = ?", (sub,)).fetchone()
    raw_st = db._safe_json(row["prices_status_json"], {}) if (row and row["prices_status_json"]) else {}
    st = raw_st if isinstance(raw_st, dict) else {}
    st.update(patch)
    conn.execute("UPDATE users SET prices_status_json = ? WHERE sub = ?", (db.safe_json_dumps(st), sub))


def _scale_tech_for_fx(tech, ratio, px_hint=None):
    return scale_tech_prices(tech, ratio, px_hint=px_hint)


def _detect_split_ratio(ltp, old_close, new_prev_close):
    """Mirror sync_tech_with_live_ltp intraday ex-split / ex-bonus trigger (0.72 / 1.85)."""
    return detect_split_ratio(ltp, old_close, new_prev_close)


def _needs_bare_protection(conn, sub, bare_sym, own_mkt):
    """Return True if bare user_charts row may belong to own_mkt (no dedicated tagged row and not tagged opposite market)."""
    bare = str(bare_sym or "").upper().strip()
    if not bare:
        return False
    own_sfx = ".US" if own_mkt == "US" else ".IN"
    opp_mkt = "IN" if own_mkt == "US" else "US"
    has_own_tag = conn.execute(
        "SELECT 1 FROM user_charts WHERE sub = ? AND sym = ? LIMIT 1", (sub, f"{bare}{own_sfx}")
    ).fetchone() is not None
    if has_own_tag:
        return False
    bare_row = conn.execute(
        "SELECT market FROM user_charts WHERE sub = ? AND sym = ? LIMIT 1", (sub, bare)
    ).fetchone()
    return not bare_row or bare_row["market"] != opp_mkt


def _rescale_user_chart_prices(conn, sub, sym, ratio, market="US"):
    if ratio is None or ratio <= 0 or abs(ratio - 1.0) < 1e-4:
        return False
    row = conn.execute("SELECT series_json, market FROM user_charts WHERE sub = ? AND sym = ?", (sub, sym)).fetchone()
    if not row or not row["series_json"]:
        return False
    opp_mkt = "IN" if market == "US" else "US"
    if row["market"] == opp_mkt:
        return False
    ser = db._safe_json(row["series_json"], None)
    if not isinstance(ser, list) or not ser:
        return False
    scaled = scale_series_prices(ser, ratio)
    conn.execute(
        "UPDATE user_charts SET series_json = ? WHERE sub = ? AND sym = ?",
        (db.safe_json_dumps(scaled, separators=(",", ":")), sub, sym),
    )
    return True


def _rescale_user_chart_fx(conn, sub, sym, ratio):
    return _rescale_user_chart_prices(conn, sub, sym, ratio, market="US")


def _rescore_item(item):
    """Keep fundScore/techScore/score/signal/scoreBreakdown synced after live LTP tech updates (only on enriched bars)."""
    tech = item.get("tech")
    fund = item.get("fundamentals")
    if not isinstance(tech, dict) or (tech.get("bars") or 0) <= 0 or not isinstance(fund, dict) or not fund:
        return
    tier = item.get("tier") or fund.get("tier") or "B"
    pending_fund = (
        tier != "D"
        and "Pending fundamental research" in str(fund.get("bull") or "")
        and ci._count_populated_core(fund) == 0
    )
    is_us = item.get("market") == "US" or str(item.get("exch") or "").upper() in US_EXCH
    f_sc, t_sc, tot_sc, sig, fund_sub, reason = metrics.score_stock(
        {
            "sym": item.get("sym") or "",
            "market": "US" if is_us else "IN",
            "tier": tier,
            "sector": item.get("sector") or "Other",
            "name": item.get("name") or fund.get("name") or item.get("sym") or "",
        },
        tech,
        fund,
    )
    item["fundScore"] = f_sc
    item["techScore"] = t_sc
    item["score"] = tot_sc
    item["signal"] = sig
    if not pending_fund or not item.get("signalReason"):
        item["signalReason"] = reason
    item["scoreBreakdown"] = metrics.build_score_breakdown(f_sc, t_sc, tot_sc, fund_sub, tech)


def apply_quotes_to_holdings(holdings, in_quotes, us_quotes, fx, fallback_old_fx=None, us_fx_rescaled=None, in_split_rescaled=None):
    """Apply live IN/US quotes to portfolio holdings in place and return update counters."""
    updated_count = 0
    in_updated = 0
    us_updated = 0
    for h in holdings:
        sym = str(h.get("sym") or "").upper().strip()
        if not sym:
            continue
        old_ltp = _pos_float(h.get("ltp"))
        old_ltp_usd = _pos_float(h.get("ltpUsd"))
        old_close = _pos_float(h.get("close")) or old_ltp
        is_us = h.get("market") == "US" or str(h.get("exch") or "").upper() in US_EXCH
        fx_ratio = 1.0
        split_old_close = old_close
        split_new_close = None

        if is_us:
            q_sym = sym[:-3] if sym.endswith(".US") else sym
            q = us_quotes.get(q_sym)
            old_fx = derive_implied_us_fx(old_ltp, old_ltp_usd, fallback_old_fx or fx)
            fx_ratio = (fx / old_fx) if (old_fx and old_fx > 0) else 1.0
            if not q:
                # Revalue unquoted US holding when FX changed so INR ltp/cur/tech stay consistent with summary.usdInr
                if abs(fx_ratio - 1.0) < 1e-4 or not (old_ltp_usd or old_ltp):
                    continue
                ltp_usd = round(old_ltp_usd if old_ltp_usd else (old_ltp / old_fx), 4)
                old_close_usd = (old_close / old_fx) if (old_close and old_fx > 0) else ltp_usd
                h["ltpUsd"] = ltp_usd
                h["ltp"] = round(ltp_usd * fx, 2)
                h["close"] = round(old_close_usd * fx, 2)
                if isinstance(h.get("tech"), dict):
                    h["tech"] = _scale_tech_for_fx(h["tech"], fx_ratio, px_hint=h["ltp"])
                if isinstance(us_fx_rescaled, dict):
                    us_fx_rescaled[sym] = fx_ratio
                split_old_close = h["close"]
                split_new_close = h["close"]
            else:
                ltp_usd = round(q["ltp_usd"], 4)
                old_close_usd = (old_close / old_fx) if (old_close and old_fx > 0) else old_ltp_usd
                close_usd = round(q["close_usd"], 4) if q["close_usd"] is not None else (old_close_usd or ltp_usd)
                h["ltpUsd"] = ltp_usd
                h["ltp"] = round(ltp_usd * fx, 2)
                h["close"] = round(close_usd * fx, 2)
                # Rescale INR-denominated tech & record chart FX rescale BEFORE sync_tech_with_live_ltp
                if abs(fx_ratio - 1.0) >= 1e-4:
                    if isinstance(h.get("tech"), dict):
                        h["tech"] = _scale_tech_for_fx(h["tech"], fx_ratio, px_hint=h["ltp"])
                    if isinstance(us_fx_rescaled, dict):
                        us_fx_rescaled[sym] = fx_ratio
                split_old_close = round(old_close_usd * fx, 2) if old_close_usd else old_close
                split_new_close = h["close"]
                updated_count += 1
                us_updated += 1
        else:
            q = in_quotes.get(sym)
            if not q:
                continue
            h["ltp"] = round(q["ltp"], 2)
            if q["close"] is not None:
                h["close"] = round(q["close"], 2)
            split_new_close = _pos_float(h.get("close")) or h["ltp"]
            updated_count += 1
            in_updated += 1

        qty = _num_or(h.get("qty"), 0.0)
        inv = _num_or(h.get("inv"), 0.0)
        ltp = _num_or(h.get("ltp"), 0.0)
        close = _pos_float(h.get("close")) or ltp
        cur = round(qty * ltp, 2)
        pnl = round(cur - inv, 2)
        day_chg = round((ltp - close) * qty, 2)
        h["cur"] = cur
        h["pnl"] = pnl
        h["pnlPct"] = round((pnl / inv * 100) if inv > 0 else 0.0, 2)
        h["dayChg"] = day_chg
        h["dayPct"] = round(((ltp - close) / close * 100) if close > 0 else 0.0, 2)
        h["isLoser"] = pnl < 0
        if isinstance(h.get("tech"), dict) and ltp > 0:
            eff_npc = split_new_close or close
            sr = _detect_split_ratio(ltp, split_old_close, eff_npc)
            h["tech"] = sync_tech_with_live_ltp(
                h["tech"], ltp, old_close=split_old_close, new_prev_close=eff_npc
            )
            if sr is not None:
                if is_us:
                    if isinstance(us_fx_rescaled, dict):
                        us_fx_rescaled[sym] = us_fx_rescaled.get(sym, 1.0) * sr
                else:
                    if isinstance(in_split_rescaled, dict):
                        in_split_rescaled[sym] = in_split_rescaled.get(sym, 1.0) * sr
            _rescore_item(h)
    return updated_count, in_updated, us_updated


def compute_summary_and_sectors(holdings, summ_raw, fx):
    """Recompute holding weights, sector allocations, and aggregate summary metrics via shared portfolio_enrichment."""
    payload = build_portfolio_payload(holdings, 0.0, fx, existing_summary=summ_raw)
    return payload["summary"], payload["sectors"]


def update_watchlist_quotes(conn, sub, in_quotes, us_quotes, fx, now, fallback_old_fx=None, held_in_syms=None, scaled_chart_syms=None, held_us_syms=None):
    """Apply live quotes to ready watchlist items and return (in_updated, us_updated)."""
    in_updated = 0
    us_updated = 0
    held_in = held_in_syms or set()
    held_us = held_us_syms or set()
    scaled_charts = scaled_chart_syms if isinstance(scaled_chart_syms, set) else set()
    # Inspect ALL watchlist statuses (including pending_fetch/fetching) when protecting bare IN watchlist charts
    all_wl_rows = conn.execute(
        "SELECT sym, market, exch, status, data_json FROM watchlist_items WHERE sub = ?",
        (sub,),
    ).fetchall()
    protected_in = {b for b in held_in if _needs_bare_protection(conn, sub, b, "IN")}
    protected_us = {b for b in held_us if _needs_bare_protection(conn, sub, b, "US")}
    for r in all_wl_rows:
        it0 = db._safe_json(r["data_json"], None)
        w_raw = str(r["sym"] or "").upper().strip()
        if not w_raw:
            continue
        is_us0 = True if w_raw.endswith(".US") else (
            False if w_raw.endswith((".IN", ".NS", ".BO")) else (
                ((it0.get("market") if isinstance(it0, dict) else None) or r["market"]) == "US"
                or str((it0.get("exch") if isinstance(it0, dict) else None) or r["exch"] or "").upper() in US_EXCH
            )
        )
        if not is_us0:
            bare_i = w_raw[:-3] if w_raw.endswith((".IN", ".NS", ".BO")) else w_raw
            if _needs_bare_protection(conn, sub, bare_i, "IN"):
                protected_in.add(bare_i)
        else:
            bare_u = w_raw[:-3] if w_raw.endswith(".US") else w_raw
            if _needs_bare_protection(conn, sub, bare_u, "US"):
                protected_us.add(bare_u)

    def _rescale_wl_chart(raw_sym, ratio, market="US"):
        if ratio is None or ratio <= 0 or abs(ratio - 1.0) < 1e-4:
            return
        sfx = ".US" if market == "US" else ".IN"
        bare_s = raw_sym[:-3] if raw_sym.upper().endswith((".US", ".IN", ".NS", ".BO")) else raw_sym
        tagged = f"{bare_s}{sfx}"
        prot = protected_in if market == "US" else protected_us
        cands = [tagged] if bare_s.upper() in prot else [tagged, bare_s]
        for ck in cands:
            if ck in scaled_charts or ck.upper() in prot:
                continue
            if _rescale_user_chart_prices(conn, sub, ck, ratio, market=market):
                scaled_charts.add(ck)
                break

    for r in all_wl_rows:
        if r["status"] != "ready":
            continue
        it = db._safe_json(r["data_json"], None)
        if not isinstance(it, dict):
            continue
        old_ltp = _pos_float(it.get("ltp"))
        old_ltp_usd = _pos_float(it.get("ltpUsd"))
        old_close = _pos_float(it.get("close")) or old_ltp
        is_us_wl = it.get("market") == "US" or str(it.get("exch") or "").upper() in US_EXCH
        split_old_close = old_close
        split_new_close = None
        pending_chart_ratio = 1.0
        if is_us_wl:
            wl_sym = r["sym"].upper()
            q = us_quotes.get(wl_sym[:-3] if wl_sym.endswith(".US") else wl_sym)
            old_fx = derive_implied_us_fx(old_ltp, old_ltp_usd, fallback_old_fx or fx)
            fx_ratio = (fx / old_fx) if (old_fx and old_fx > 0) else 1.0
            if not q:
                if abs(fx_ratio - 1.0) < 1e-4 or not (old_ltp_usd or old_ltp):
                    continue
                ltp_usd = round(old_ltp_usd if old_ltp_usd else (old_ltp / old_fx), 4)
                old_close_usd = (old_close / old_fx) if (old_close and old_fx > 0) else ltp_usd
                it["ltpUsd"] = ltp_usd
                it["ltp"] = round(ltp_usd * fx, 2)
                it["close"] = round(old_close_usd * fx, 2)
                if isinstance(it.get("tech"), dict):
                    it["tech"] = _scale_tech_for_fx(it["tech"], fx_ratio, px_hint=it["ltp"])
                pending_chart_ratio = fx_ratio
                split_old_close = it["close"]
                split_new_close = it["close"]
            else:
                ltp_usd = round(q["ltp_usd"], 4)
                old_close_usd = (old_close / old_fx) if (old_close and old_fx > 0) else old_ltp_usd
                close_usd = round(q["close_usd"], 4) if q["close_usd"] else q["close_usd"]
                it["ltpUsd"] = ltp_usd
                it["ltp"] = round(ltp_usd * fx, 2)
                if close_usd:
                    it["close"] = round(close_usd * fx, 2)
                    it["dayPct"] = round((ltp_usd - close_usd) / close_usd * 100, 2)
                elif old_close_usd:
                    it["close"] = round(old_close_usd * fx, 2)
                    it["dayPct"] = round((ltp_usd - old_close_usd) / old_close_usd * 100, 2)
                if abs(fx_ratio - 1.0) >= 1e-4:
                    if isinstance(it.get("tech"), dict):
                        it["tech"] = _scale_tech_for_fx(it["tech"], fx_ratio, px_hint=it["ltp"])
                    pending_chart_ratio = fx_ratio
                split_old_close = round(old_close_usd * fx, 2) if old_close_usd else old_close
                split_new_close = _pos_float(it.get("close")) or it["ltp"]
                us_updated += 1
        else:
            q = in_quotes.get(r["sym"].upper())
            if not q:
                continue
            it["ltp"] = round(q["ltp"], 2)
            prev_c = q["close"] or _pos_float(it.get("close"))
            if q["close"]:
                it["close"] = round(q["close"], 2)
            if prev_c:
                it["dayPct"] = round((q["ltp"] - prev_c) / prev_c * 100, 2)
            split_new_close = _pos_float(it.get("close")) or it["ltp"]
            in_updated += 1
        if isinstance(it.get("tech"), dict) and _pos_float(it.get("ltp")):
            wl_ltp = _pos_float(it.get("ltp"))
            sr_wl = _detect_split_ratio(wl_ltp, split_old_close, split_new_close)
            it["tech"] = sync_tech_with_live_ltp(
                it["tech"], wl_ltp, old_close=split_old_close, new_prev_close=split_new_close
            )
            if sr_wl is not None:
                pending_chart_ratio *= sr_wl
            _rescore_item(it)
        if abs(pending_chart_ratio - 1.0) >= 1e-4:
            _rescale_wl_chart(r["sym"], pending_chart_ratio, market="US" if is_us_wl else "IN")
        conn.execute(
            "UPDATE watchlist_items SET data_json = ?, updated_at = ? WHERE sub = ? AND sym = ? AND market = ?",
            (db.safe_json_dumps(it), now, sub, r["sym"], r["market"]),
        )
    return in_updated, us_updated


def refresh_index_quotes(conn, in_quotes, us_quotes, skip_nifty):
    """Propagate live quotes to Nifty 50/100/500 and US Nasdaq 100/S&P 500 index tables."""
    nifty_updated = 0
    us_idx_updated = 0
    try:
        import sync_nifty_indices as sni
        n_res = sni.refresh_prices_fast(
            conn,
            kite_quotes=in_quotes,
            fetch_remote=(not skip_nifty and bool(in_quotes)),
        )
        nifty_updated = int(n_res.get("updatedCount") or 0)
    except Exception:
        nifty_updated = 0
    try:
        import sync_us_indices as sui
        u_res = sui.refresh_us_prices_fast(
            conn,
            us_quotes=us_quotes,
            fetch_remote=(not skip_nifty and bool(us_quotes)),
        )
        us_idx_updated = int(u_res.get("updatedCount") or 0)
    except Exception:
        us_idx_updated = 0
    return nifty_updated, us_idx_updated


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--user-sub", default="", help="User sub key in SQLite")
    ap.add_argument("--user-dir", default="", help="Legacy user directory path (basename used as user-sub)")
    ap.add_argument("--db", default="", help="Optional path to meridian.db")
    ap.add_argument("--kite-ohlc-file", default="")
    ap.add_argument("--ind-us-file", default="")
    ap.add_argument("--quotes-file", default="", help="Optional generic JSON {SYM: {ltp, close, ltp_usd, close_usd}}")
    ap.add_argument("--usd-inr", type=float, default=0.0)
    ap.add_argument("--skip-nifty", action="store_true", help="Skip remote Nifty 50/100/500 price refresh")
    ap.add_argument("--error", default="")
    args = ap.parse_args()

    sub = re.sub(r"[\x00-\x1f\x7f]+", "", (args.user_sub or "")).strip()
    if not sub and args.user_dir:
        sub = re.sub(r"[\x00-\x1f\x7f]+", "", os.path.basename(os.path.normpath(os.path.abspath(args.user_dir)))).strip()
    if not sub or sub == "data":
        raise SystemExit("Either --user-sub or --user-dir (pointing to a user folder) is required.")

    now = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    today = datetime.now(IST).strftime("%Y-%m-%d")

    conn = db.get_conn(args.db or None)
    try:
        if args.error:
            with db.write_tx(conn):
                update_profile_status(conn, sub, {"state": "error", "error": args.error, "updatedAt": now})
            print(db.safe_json_dumps({"ok": False, "error": args.error}))
            return

        in_quotes, us_quotes = load_all_quotes(args.kite_ohlc_file, args.ind_us_file, args.quotes_file)

        # Acquire write lock immediately and load latest portfolio inside the transaction so concurrent writes are never clobbered
        with db.write_tx(conn):
            port = db.load_portfolio(conn, sub)
            has_wl = conn.execute(
                "SELECT 1 FROM watchlist_items WHERE sub = ? LIMIT 1", (sub,)
            ).fetchone() is not None
            if not port and not has_wl:
                update_profile_status(conn, sub, {"state": "error", "error": "No portfolio found", "updatedAt": now})
                conn.commit()
                raise SystemExit("No portfolio found")

            summ_raw = (port.get("summary") if isinstance(port.get("summary"), dict) else {}) if port else {}
            old_fx = _pos_float(summ_raw.get("usdInr")) or 86.0
            fx = _pos_float(args.usd_inr) or db.get_saved_usd_inr(conn, old_fx)
            holdings = (port.get("holdings") or []) if port else []
            us_fx_rescaled = {}
            in_split_rescaled = {}
            held_in_syms = set()
            held_us_syms = set()
            for h in holdings:
                h_raw = str(h.get("sym") or "").upper().strip()
                if not h_raw:
                    continue
                is_us_h = True if h_raw.endswith(".US") else (False if h_raw.endswith((".IN", ".NS", ".BO")) else (h.get("market") == "US" or str(h.get("exch") or "").upper() in US_EXCH))
                if not is_us_h:
                    bare_in = h_raw[:-3] if h_raw.endswith((".IN", ".NS", ".BO")) else h_raw
                    if bare_in:
                        held_in_syms.add(bare_in)
                else:
                    bare_us = h_raw[:-3] if h_raw.endswith(".US") else h_raw
                    if bare_us:
                        held_us_syms.add(bare_us)

            if port:
                updated_count, in_updated, us_updated = apply_quotes_to_holdings(
                    holdings, in_quotes, us_quotes, fx, fallback_old_fx=old_fx, us_fx_rescaled=us_fx_rescaled, in_split_rescaled=in_split_rescaled
                )
                summ, sectors = compute_summary_and_sectors(holdings, summ_raw, fx)
                port["summary"] = summ
                port["sectors"] = sectors
                port["asOf"] = today
                port["pricesUpdatedAt"] = now
                db.save_portfolio(conn, sub, port)
            else:
                updated_count, in_updated, us_updated = 0, 0, 0
                summ = {"current": 0.0, "dayChg": 0.0, "dayPct": 0.0, "usdInr": fx}
            protected_in = {b for b in held_in_syms if _needs_bare_protection(conn, sub, b, "IN")}
            protected_us = {b for b in held_us_syms if _needs_bare_protection(conn, sub, b, "US")}
            for wr in conn.execute("SELECT sym, market, exch, data_json FROM watchlist_items WHERE sub = ?", (sub,)).fetchall():
                it0 = db._safe_json(wr["data_json"], None)
                w_raw = str(wr["sym"] or "").upper().strip()
                if not w_raw:
                    continue
                is_us0 = True if w_raw.endswith(".US") else (
                    False if w_raw.endswith((".IN", ".NS", ".BO")) else (
                        ((it0.get("market") if isinstance(it0, dict) else None) or wr["market"]) == "US"
                        or str((it0.get("exch") if isinstance(it0, dict) else None) or wr["exch"] or "").upper() in US_EXCH
                    )
                )
                if not is_us0:
                    w_bare = w_raw[:-3] if w_raw.endswith((".IN", ".NS", ".BO")) else w_raw
                    if _needs_bare_protection(conn, sub, w_bare, "IN"):
                        protected_in.add(w_bare)
                else:
                    w_bare = w_raw[:-3] if w_raw.endswith(".US") else w_raw
                    if _needs_bare_protection(conn, sub, w_bare, "US"):
                        protected_us.add(w_bare)
            scaled_charts = set()
            for u_sym, ratio in us_fx_rescaled.items():
                u_up = str(u_sym or "").upper().strip()
                bare_u = u_up[:-3] if u_up.endswith(".US") else u_up
                us_tag = f"{bare_u}.US"
                cands = [us_tag] if (bare_u in protected_in or u_up == us_tag) else [us_tag, u_sym]
                for ck in cands:
                    if ck in scaled_charts or str(ck).upper() in protected_in:
                        continue
                    if _rescale_user_chart_prices(conn, sub, ck, ratio, market="US"):
                        scaled_charts.add(ck)
                        break
            for i_sym, ratio in in_split_rescaled.items():
                i_up = str(i_sym or "").upper().strip()
                bare_i = i_up[:-3] if i_up.endswith((".IN", ".NS", ".BO")) else i_up
                in_tag = f"{bare_i}.IN"
                cands = [in_tag] if (bare_i in protected_us or i_up == in_tag) else [in_tag, i_sym]
                for ck in cands:
                    if ck in scaled_charts or str(ck).upper() in protected_us:
                        continue
                    if _rescale_user_chart_prices(conn, sub, ck, ratio, market="IN"):
                        scaled_charts.add(ck)
                        break
            # Unconditionally guard ALL held US and IN stocks so a stale duplicate watchlist item never double-scales a holding's chart
            for h in holdings:
                h_sym = str(h.get("sym") or "").strip()
                if not h_sym:
                    continue
                if h.get("market") == "US" or str(h.get("exch") or "").upper() in US_EXCH:
                    bare_h = h_sym[:-3] if h_sym.upper().endswith(".US") else h_sym
                    scaled_charts.add(h_sym)
                    scaled_charts.add(bare_h)
                    scaled_charts.add(f"{bare_h}.US")
                else:
                    bare_h = h_sym[:-3] if h_sym.upper().endswith((".IN", ".NS", ".BO")) else h_sym
                    scaled_charts.add(h_sym)
                    scaled_charts.add(bare_h)
                    scaled_charts.add(f"{bare_h}.IN")

            # Keep broker_holdings aligned with latest live quotes & FX so subsequent broker syncs/disconnects never roll back prices
            for h in holdings:
                h_sym = str(h.get("sym") or "").strip()
                if not h_sym:
                    continue
                is_us = h.get("market") == "US" or str(h.get("exch") or "").upper() in US_EXCH
                bare_sym = h_sym[:-3] if is_us and h_sym.upper().endswith(".US") else h_sym
                if is_us:
                    conn.execute(
                        """UPDATE broker_holdings
                           SET ltp = ?, close = ?, ltp_usd = COALESCE(?, ltp_usd), usd_inr = ?
                           WHERE sub = ? AND market = 'US' AND (sym = ? OR sym = ?)""",
                        (
                            _num_or(h.get("ltp"), 0.0),
                            _num_or(h.get("close"), 0.0),
                            _pos_float(h.get("ltpUsd")),
                            fx,
                            sub,
                            h_sym,
                            bare_sym,
                        ),
                    )
                else:
                    conn.execute(
                        """UPDATE broker_holdings
                           SET ltp = ?, close = ?
                           WHERE sub = ? AND market = 'IN' AND sym = ?""",
                        (
                            _num_or(h.get("ltp"), 0.0),
                            _num_or(h.get("close"), 0.0),
                            sub,
                            h_sym,
                        ),
                    )
            wl_in, wl_us = update_watchlist_quotes(
                conn, sub, in_quotes, us_quotes, fx, now,
                fallback_old_fx=old_fx, held_in_syms=held_in_syms, scaled_chart_syms=scaled_charts, held_us_syms=held_us_syms,
            )
            in_updated += wl_in
            us_updated += wl_us
            updated_markets = []
            status_patch = {
                "state": "ready",
                "updatedAt": now,
                "updatedCount": updated_count,
                "inCount": in_updated,
                "usCount": us_updated,
                "error": None,
            }
            if in_updated > 0:
                updated_markets.append("IN")
                status_patch["inUpdatedAt"] = now
            if us_updated > 0:
                updated_markets.append("US")
                status_patch["usUpdatedAt"] = now
            if updated_markets:
                status_patch["markets"] = updated_markets
            update_profile_status(conn, sub, status_patch)

            # On admin runs, keep canonical market_instruments synced for updated non-index holdings too
            if holdings and db.is_admin_sub(conn, sub) and (in_updated > 0 or us_updated > 0):
                idx_in = {r["sym"] for r in conn.execute("SELECT sym FROM index_stocks").fetchall()}
                idx_us = {r["sym"] for r in conn.execute("SELECT sym FROM us_index_stocks").fetchall()}
                non_idx_canon = []
                for h in holdings:
                    sym_h = str(h.get("sym") or "").upper().strip()
                    if not sym_h or not isinstance(h.get("tech"), dict) or (h["tech"].get("bars") or 0) <= 0:
                        continue
                    is_us_h = h.get("market") == "US" or str(h.get("exch") or "").upper() in US_EXCH
                    mkt_h = "US" if is_us_h else "IN"
                    bare_h = ci.normalize_canonical_sym(sym_h, mkt_h)
                    if is_us_h and (bare_h in idx_us or bare_h not in us_quotes):
                        continue
                    if not is_us_h and (bare_h in idx_in or sym_h not in in_quotes):
                        continue
                    if is_us_h:
                        c_ltp = _pos_float(h.get("ltpUsd")) or round((_num_or(h.get("ltp"), 0.0)) / fx, 4)
                        c_close = round((_num_or(h.get("close"), 0.0)) / fx, 4) or c_ltp
                        c_tech = ci._scale_tech_to_usd(h.get("tech"), fx)
                    else:
                        c_ltp = _num_or(h.get("ltp"), 0.0)
                        c_close = _num_or(h.get("close"), c_ltp)
                        c_tech = h.get("tech")
                    non_idx_canon.append({
                        "market": mkt_h, "sym": bare_h, "exch": h.get("exch") or ("NASDAQ" if is_us_h else "NSE"),
                        "name": h.get("name") or bare_h, "sector": h.get("sector") or "Other", "tier": str(h.get("tier") or "B"),
                        "ltp": c_ltp, "close": c_close, "day_chg": round(c_ltp - c_close, 4) if c_ltp and c_close else 0.0,
                        "day_pct": _num_or(h.get("dayPct"), 0.0),
                        "fund_score": h.get("fundScore"), "tech_score": h.get("techScore"), "score": h.get("score"),
                        "signal": h.get("signal"), "signal_reason": h.get("signalReason"),
                        "score_breakdown": h.get("scoreBreakdown"), "fundamentals": h.get("fundamentals"),
                        "tech": c_tech, "preserve_flags": True, "prices_updated_at": now,
                    })
                if non_idx_canon:
                    ci.upsert_canonical_records(conn, non_idx_canon, now=now)

        is_admin = db.is_admin_sub(conn, sub)
        if is_admin:
            nifty_updated, us_idx_updated = refresh_index_quotes(conn, in_quotes, us_quotes, args.skip_nifty)
        else:
            nifty_updated, us_idx_updated = 0, 0
        print(db.safe_json_dumps({
            "ok": True,
            "updatedCount": updated_count,
            "niftyUpdatedCount": nifty_updated,
            "usIndexUpdatedCount": us_idx_updated,
            "current": summ["current"],
            "dayChg": summ["dayChg"],
            "dayPct": summ["dayPct"],
            "pricesUpdatedAt": now,
        }))
    finally:
        conn.close()


if __name__ == "__main__":
    main()
