"""Portfolio broker-holding deduplication, enrichment, and SQLite rebuild helpers."""
import math
import os
import re

import canonical_indicators as ci
import db
import metrics
from csv_import import parse_num
from index_sync_common import load_json, valid_usd_inr
from portfolio_enrichment import (
    build_portfolio_payload,
    compute_tech_from_candles,
    default_fund,
    default_tech,
    derive_implied_us_fx,
    detect_split_ratio,
    scale_series_prices,
    scale_tech_prices,
    sync_tech_with_live_ltp,
)


def _safe_fin(v, default=0.0):
    if v is None or isinstance(v, bool):
        return 0.0 if default == 0 else default
    try:
        f = float(v)
        if not math.isfinite(f):
            return 0.0 if default == 0 else default
        return 0.0 if f == 0 else f
    except (TypeError, ValueError, OverflowError):
        return 0.0 if default == 0 else default


def _safe_prod(a, b, default=0.0):
    if a is None or b is None or isinstance(a, bool) or isinstance(b, bool):
        return 0.0 if default == 0 else default
    try:
        p = float(a) * float(b)
        if not math.isfinite(p):
            return 0.0 if default == 0 else default
        return 0.0 if p == 0 else p
    except (TypeError, ValueError, OverflowError):
        return 0.0 if default == 0 else default


BROKER_LABELS = {
    "zerodha": "Zerodha Kite",
    "indmoney": "INDmoney",
    "groww": "Groww",
    "upstox": "Upstox",
    "angelone": "Angel One",
    "dhan": "Dhan",
    "icicidirect": "ICICI Direct",
    "custom": "CSV Import",
}

US_EXCHANGES = db.US_EXCH


def _normalize_bare_sym(raw_sym, market):
    """Strip exchange/market suffixes (.US for US; .IN/.NS/.BO/-EQ for IN) while preserving -BE."""
    s = str(raw_sym or "").upper().strip()
    if market == "US":
        if s.endswith(".US"):
            s = s[:-3]
    elif market == "IN":
        if s.endswith((".IN", ".NS", ".BO")):
            s = s[:-3]
        else:
            s = re.sub(r"-EQ$", "", s)
    return s


def aggregate_broker_items(items):
    """Aggregate duplicate (market, sym) rows within a single broker upload."""
    agg = {}
    for raw in items:
        it = dict(raw)
        qty = max(0.0, parse_num(it.get("qty"), 0.0))
        avg = max(0.0, parse_num(it.get("avg"), 0.0))
        ltp = max(0.0, parse_num(it.get("ltp"), 0.0))
        close = max(0.0, parse_num(it.get("close"), ltp))
        fx = valid_usd_inr(parse_num(it.get("usdInr"), 0.0))
        avg_usd_raw = it.get("avgUsd")
        avg_usd = parse_num(avg_usd_raw, -1.0) if (avg_usd_raw is not None and not isinstance(avg_usd_raw, bool)) else -1.0
        avg_usd_val = avg_usd if avg_usd >= 0.0 else None
        ltp_usd_raw = it.get("ltpUsd")
        ltp_usd = parse_num(ltp_usd_raw, -1.0) if (ltp_usd_raw is not None and not isinstance(ltp_usd_raw, bool)) else -1.0
        ltp_usd_val = ltp_usd if ltp_usd > 0.0 else None

        it["qty"] = qty
        it["avg"] = avg
        it["ltp"] = ltp
        it["close"] = close
        it["avgUsd"] = avg_usd_val
        it["ltpUsd"] = ltp_usd_val

        k = (it["market"], it["sym"])
        if k not in agg:
            it["pnl"] = _safe_prod(ltp - avg, qty)
            agg[k] = it
            continue
        prev = agg[k]
        pq = prev["qty"]
        prev_avg = prev["avg"]
        nq = _safe_fin(pq + qty, pq)
        eff_fx = fx or valid_usd_inr(parse_num(prev.get("usdInr"), 0.0)) or 86.0
        if nq > 0:
            prev["avg"] = _safe_fin((_safe_prod(prev_avg, pq) + _safe_prod(avg, qty)) / nq, prev_avg)
            if prev.get("avgUsd") is not None and avg_usd_val is not None:
                prev["avgUsd"] = _safe_fin((_safe_prod(prev["avgUsd"], pq) + _safe_prod(avg_usd_val, qty)) / nq, prev["avgUsd"])
            elif prev.get("avgUsd") is not None and avg_usd_val is None:
                prev["avgUsd"] = _safe_fin((_safe_prod(prev["avgUsd"], pq) + _safe_prod(avg / eff_fx, qty)) / nq, prev["avgUsd"])
            elif prev.get("avgUsd") is None and avg_usd_val is not None:
                prev["avgUsd"] = _safe_fin((_safe_prod(prev_avg / eff_fx, pq) + _safe_prod(avg_usd_val, qty)) / nq, avg_usd_val)
        prev["qty"] = nq
        if ltp > 0 and prev["ltp"] <= 0:
            prev["ltp"] = ltp
        if ltp_usd_val is not None and prev.get("ltpUsd") is None:
            prev["ltpUsd"] = ltp_usd_val
        if close > 0 and prev["close"] <= 0:
            prev["close"] = close
        prev["pnl"] = _safe_prod(prev["ltp"] - prev["avg"], nq)
    return list(agg.values())


def _merge_user_broker_rows(bh_rows, broker_meta, last_usd_inr, last_fx_ts=""):
    merged = {}
    for item in bh_rows:
        b_id = item["broker_id"]
        bm = broker_meta.get(b_id) or {"label": BROKER_LABELS.get(b_id, b_id), "lastSyncedAt": ""}
        b_label = bm["label"]
        market = item["market"] or ("US" if str(item["exch"] or "").upper() in US_EXCHANGES else "IN")
        sym = _normalize_bare_sym(item["sym"], market)
        if not sym:
            continue
        key = f"{market}:{sym}"
        qty = max(0.0, parse_num(item["qty"], 0.0))
        avg = max(0.0, parse_num(item["avg"], 0.0))
        ltp = max(0.0, parse_num(item["ltp"], 0.0))
        raw_close = max(0.0, parse_num(item["close"], ltp))
        close = raw_close if raw_close > 0 else ltp
        item_fx = valid_usd_inr(parse_num(item["usd_inr"], 0.0))
        if item_fx is not None and bm["lastSyncedAt"] >= last_fx_ts:
            last_usd_inr = item_fx
            last_fx_ts = bm["lastSyncedAt"]
        item_avg_usd_val = parse_num(item["avg_usd"], -1.0) if item["avg_usd"] is not None else -1.0
        has_avg_usd = item_avg_usd_val >= 0.0 and item["avg_usd"] is not None and not isinstance(item["avg_usd"], bool)
        item_ltp_usd_val = parse_num(item["ltp_usd"], -1.0) if item["ltp_usd"] is not None else -1.0
        has_ltp_usd = item_ltp_usd_val > 0.0 and item["ltp_usd"] is not None and not isinstance(item["ltp_usd"], bool)
        item_tok = max(0, int(parse_num(item["token"], 0)))
        if key not in merged:
            merged[key] = {
                "sym": sym,
                "market": market,
                "currency": item["currency"] or ("USD" if market == "US" else "INR"),
                "name": item["name"] or sym,
                "exch": item["exch"] or ("US" if market == "US" else "NSE"),
                "token": item_tok,
                "isin": item["isin"] or "",
                "qty": qty,
                "cost": _safe_prod(qty, avg),
                "costUsd": _safe_prod(qty, item_avg_usd_val) if has_avg_usd else None,
                "ltp": ltp,
                "ltpUsd": item_ltp_usd_val if has_ltp_usd else None,
                "close": close,
                "sector": item["sector"] or "",
                "brokers": [b_label],
                "_ltp_ts": bm["lastSyncedAt"] if ltp > 0 else "",
            }
        else:
            m = merged[key]
            m["qty"] = _safe_fin(m["qty"] + qty, m["qty"])
            item_cost = _safe_prod(qty, avg)
            m["cost"] = _safe_fin(m["cost"] + item_cost, m["cost"])
            if m["costUsd"] is not None:
                fx_fallback = item_fx or valid_usd_inr(last_usd_inr) or 86.0
                item_avg_usd = item_avg_usd_val if has_avg_usd else (avg / fx_fallback)
                m["costUsd"] = _safe_fin(m["costUsd"] + _safe_prod(qty, item_avg_usd), m["costUsd"])
            elif market == "US" and has_avg_usd:
                fx_fallback = item_fx or valid_usd_inr(last_usd_inr) or 86.0
                prev_cost_usd = _safe_fin((m["cost"] - item_cost) / fx_fallback)
                m["costUsd"] = _safe_fin(prev_cost_usd + _safe_prod(qty, item_avg_usd_val))
            if not m["token"] and item_tok:
                m["token"] = item_tok
            if not m["isin"] and item["isin"]:
                m["isin"] = item["isin"]
            if (m["ltp"] <= 0 or bm["lastSyncedAt"] >= m["_ltp_ts"]) and ltp > 0:
                m["ltp"] = ltp
                m["close"] = close if close > 0 else ltp
                if has_ltp_usd:
                    m["ltpUsd"] = item_ltp_usd_val
                elif market == "US":
                    eff_fx = item_fx or valid_usd_inr(last_usd_inr) or 0.0
                    m["ltpUsd"] = round(ltp / eff_fx, 4) if eff_fx > 0 else None
                m["_ltp_ts"] = bm["lastSyncedAt"]
            if b_label not in m["brokers"]:
                m["brokers"].append(b_label)

    # Disambiguate display symbol only if same ticker exists in both IN and US
    in_syms = {m["sym"] for m in merged.values() if m["market"] == "IN"}
    for m in merged.values():
        if m["market"] == "US" and m["sym"] in in_syms:
            m["sym"] = f"{m['sym']}.US"
    return merged, last_usd_inr


def _lookup_fund_map(fund_map, market, sym, bare_sym):
    """Look up market-qualified fundamentals override without letting IN bare entries pollute disambiguated US .US tickers."""
    if not isinstance(fund_map, dict):
        return {}
    cands = [f"{market}:{sym}"]
    if bare_sym != sym:
        cands.append(f"{market}:{bare_sym}")
    cands.append(sym)
    if market == "IN" and bare_sym != sym:
        cands.append(bare_sym)
    for k in cands:
        val = fund_map.get(k)
        if isinstance(val, dict):
            return val
    return {}


def _load_candles_for_holding(candles_dir, real_candles_dir, sym, m, ltp, market, tier, eff_usd_inr=None):
    """Load bounded no-symlink candle JSON inside verified candles_dir (preserving O_NOFOLLOW for intra-dir symlinks)."""
    if not candles_dir or not real_candles_dir or not os.path.isdir(real_candles_dir):
        return None, None
    cand_names = [f"{sym}.json"]
    if m.get("token"):
        cand_names.append(f"{m['token']}.json")
    cand_names.append(f"{m['exch']}_{sym}.json")
    for cand_name in cand_names:
        if not cand_name or os.path.basename(cand_name) != cand_name:
            continue
        cp = os.path.join(real_candles_dir, cand_name)
        if not os.path.abspath(cp).startswith(real_candles_dir + os.sep):
            continue
        if os.path.islink(cp) or not os.path.isfile(cp):
            continue
        try:
            raw_c = load_json(cp, [])
        except (OSError, ValueError):
            continue
        candles = metrics.clean_candles(raw_c["data"] if isinstance(raw_c, dict) and "data" in raw_c else raw_c)
        if candles:
            # If USD candles are supplied for a US holding whose ltp is already in INR, scale candles to INR before computing technicals
            if market == "US" and m.get("ltpUsd") and m["ltpUsd"] > 0 and ltp > 0:
                last_c = candles[-1]["close"]
                if last_c > 0:
                    err_usd = abs(last_c - m["ltpUsd"]) / m["ltpUsd"]
                    err_inr = abs(last_c - ltp) / ltp
                    if err_usd < 0.5 and err_inr > 0.5:
                        scale_fx = derive_implied_us_fx(ltp, m["ltpUsd"], eff_usd_inr) or (ltp / m["ltpUsd"])
                        candles = [
                            {
                                **bar,
                                "open": round(bar["open"] * scale_fx, 4),
                                "high": round(bar["high"] * scale_fx, 4),
                                "low": round(bar["low"] * scale_fx, 4),
                                "close": round(bar["close"] * scale_fx, 4),
                            }
                            for bar in candles
                        ]
            return compute_tech_from_candles(candles, ltp, tier)
    return None, None


def _build_holding_record(
    m,
    by_sym,
    prev_by_key,
    shared_cache,
    fund_map,
    candles_dir,
    real_candles_dir,
    orig_existing_charts,
    wl_opp_peers,
    charts_to_save,
    existing_charts,
    prev_usd_inr=None,
    eff_usd_inr=None,
    chart_rescale_ratios=None,
    existing_chart_last_dt=None,
):
    sym = m["sym"]
    market = m["market"]
    qty = _safe_fin(m["qty"])
    cost_val = _safe_fin(m["cost"])
    avg = _safe_fin(cost_val / qty) if qty else 0.0
    ltp = _safe_fin(m["ltp"])
    raw_close = _safe_fin(m["close"], ltp)
    close = raw_close if raw_close > 0 else ltp
    inv = round(cost_val, 2)
    cur = round(_safe_prod(qty, ltp), 2)
    pnl = round(_safe_fin(cur - inv), 2)
    pnl_pct = round(_safe_fin(pnl / inv * 100) if inv > 0 else 0.0, 2)
    day_chg = round(_safe_prod(ltp - close, qty) if close > 0 else 0.0, 2)
    day_pct = round(_safe_fin((ltp - close) / close * 100) if close > 0 else 0.0, 2)

    bare_sym = sym[:-3] if (market == "US" and sym.endswith(".US")) else sym
    prev = (
        prev_by_key.get((market, sym))
        or (prev_by_key.get((market, bare_sym)) if market == "US" else None)
        or {}
    )
    cached = (
        shared_cache.get(f"{market}:{sym}")
        or (shared_cache.get(f"{market}:{bare_sym}") if market == "US" else None)
        or (shared_cache.get(sym) if market == "IN" else None)
        or {}
    )
    prev_has_tech = bool(prev.get("tech") and prev["tech"].get("bars", 0) > 0)
    cached_has_tech = bool(cached.get("tech") and cached["tech"].get("bars", 0) > 0)
    prev_has_fund = bool(prev.get("fundamentals") and prev["fundamentals"].get("summary") and "Pending" not in str(prev["fundamentals"].get("bull", "")))
    cached_has_fund = bool(cached.get("fundamentals") and cached["fundamentals"].get("summary") and "Pending" not in str(cached["fundamentals"].get("bull", "")))

    inst = None if market == "US" else by_sym.get(sym)
    name = (inst["name"] if inst else None) or m["name"] or prev.get("name") or sym
    _etf_name_kw = ("ETF", "BEES", "INAV", "FUND", "EXCHANGE TRADED")
    _name_up = str(name or "").upper().strip()
    is_etf = bare_sym.endswith(("ETF", "BEES", "IETF", "INAV")) or (
        any(k in bare_sym for k in ("ETF", "BEES", "IETF"))
        and (not _name_up or _name_up in (bare_sym, sym) or any(kw in _name_up for kw in _etf_name_kw))
    )
    fm_sym = _lookup_fund_map(fund_map, market, sym, bare_sym)
    tier = "D" if is_etf else (
        fm_sym.get("tier")
        or (prev.get("tier") if prev_has_fund else None)
        or cached.get("tier")
        or prev.get("tier")
        or "B"
    )
    prev_sec = prev.get("sector") if prev.get("sector") not in (None, "", "Other", "US Equities") else None
    cached_sec = cached.get("sector") if cached.get("sector") not in (None, "", "Other") else None
    sector = (
        fm_sym.get("sector")
        or prev_sec
        or cached_sec
        or m.get("sector")
        or ("US Equities" if market == "US" else ("ETF / Index" if is_etf else "Other"))
    )

    fund = default_fund(name, tier)
    if cached_has_fund:
        fund.update(cached["fundamentals"])
    if prev_has_fund:
        fund.update(prev["fundamentals"])
        if cached_has_fund and "_typed" not in prev["fundamentals"]:
            fund.pop("_typed", None)
    elif not cached_has_fund and prev.get("fundamentals"):
        fund.update(prev["fundamentals"])
    src_fund_tier = str(fund.get("tier") or "")
    if fm_sym:
        fund.update({k: v for k, v in fm_sym.items() if k != "sector"})
    fund["name"] = name
    fund["tier"] = tier
    pre_fund = dict(fund)
    fund = ci.sanitize_fundamentals_invariants(fund, tier=tier, market=market)
    fund_mutated = any(
        fund.get(k) != pre_fund.get(k)
        for k in ("pe", "pb", "roe", "roce", "de", "opm", "npm", "patGrowth")
    )
    tier_changed = (bool(prev.get("tier")) and tier != prev.get("tier")) or (bool(src_fund_tier) and tier != src_fund_tier)
    if fund_mutated or bool(fm_sym) or tier_changed:
        fund.pop("_typed", None)

    tech, series = _load_candles_for_holding(candles_dir, real_candles_dir, sym, m, ltp, market, tier, eff_usd_inr=eff_usd_inr)
    tech_resynced = False
    used_cached_tech = False
    cached_series_to_save = None
    skip_cached_series = False
    if tech is None:
        if prev_has_tech:
            tech = prev["tech"]
            if isinstance(tech, dict) and not str(tech.get("lastDate") or "").strip() and isinstance(existing_chart_last_dt, dict):
                uc_dt = (
                    existing_chart_last_dt.get((sym, market))
                    or (existing_chart_last_dt.get((bare_sym, market)) if bare_sym != sym else None)
                    or existing_chart_last_dt.get((f"{bare_sym}.{market}", market))
                )
                if uc_dt:
                    tech = {**tech, "lastDate": uc_dt}
            if series is None and ltp > 0 and isinstance(tech, dict):
                old_ltp = _safe_fin(prev.get("ltp"), 0.0)
                old_close = _safe_fin(prev.get("close"), 0.0) or old_ltp
                fx_ratio = 1.0
                split_old_cls = old_close
                if market == "US":
                    old_fx = derive_implied_us_fx(old_ltp, prev.get("ltpUsd"), prev_usd_inr)
                    new_fx = derive_implied_us_fx(ltp, m.get("ltpUsd"), eff_usd_inr) or old_fx
                    if old_fx and new_fx and abs(new_fx / old_fx - 1.0) >= 1e-4:
                        fx_ratio = new_fx / old_fx
                        split_old_cls = old_close * fx_ratio if old_close > 0 else 0.0
                split_ratio = detect_split_ratio(ltp, split_old_cls, close) if (split_old_cls > 0 and close > 0) else None
                price_moved = old_ltp <= 0 or abs(ltp - old_ltp) / old_ltp >= 1e-4
                if fx_ratio != 1.0 or split_ratio is not None or price_moved:
                    if fx_ratio != 1.0:
                        tech = scale_tech_prices(tech, fx_ratio, px_hint=ltp)
                    tech = sync_tech_with_live_ltp(
                        tech,
                        ltp,
                        old_close=(split_old_cls if (fx_ratio != 1.0 or split_ratio is not None) and split_old_cls > 0 else None),
                        new_prev_close=close,
                        allow_52w_stretch=False,
                    )
                    tech_resynced = True
                    total_ratio = fx_ratio * (split_ratio if split_ratio is not None else 1.0)
                    if isinstance(chart_rescale_ratios, dict) and abs(total_ratio - 1.0) >= 1e-4:
                        chart_rescale_ratios[(market, sym)] = total_ratio
        elif cached_has_tech:
            c_ser = cached.get("series") if isinstance(cached.get("series"), list) and cached.get("series") else None
            c_last_c = _safe_fin(c_ser[-1][1], 0.0) if (c_ser and isinstance(c_ser[-1], (list, tuple)) and len(c_ser[-1]) >= 2) else 0.0
            if market == "US":
                c_fx = _safe_fin(cached.get("usdInr"), 0.0)
                t_fx = derive_implied_us_fx(ltp, m.get("ltpUsd"), eff_usd_inr)
                if 40.0 <= c_fx <= 200.0 and t_fx and 40.0 <= t_fx <= 200.0:
                    c_fx_r = (t_fx / c_fx) if abs(t_fx / c_fx - 1.0) >= 1e-4 else 1.0
                    c_tech = scale_tech_prices(cached["tech"], c_fx_r, px_hint=ltp) if c_fx_r != 1.0 else dict(cached["tech"])
                    if c_ser is not None and c_fx_r != 1.0:
                        c_ser = scale_series_prices(c_ser, c_fx_r)
                    c_old_c = c_last_c * c_fx_r if c_last_c > 0 else 0.0
                    c_sp = detect_split_ratio(ltp, c_old_c, close) if (c_old_c > 0 and close > 0 and ltp > 0) else None
                    c_moved = c_old_c <= 0 or abs(ltp - c_old_c) / c_old_c >= 1e-4
                    if ltp > 0 and (c_fx_r != 1.0 or c_sp is not None or c_moved):
                        c_tech = sync_tech_with_live_ltp(
                            c_tech,
                            ltp,
                            old_close=(c_old_c if (c_fx_r != 1.0 or c_sp is not None) and c_old_c > 0 else None),
                            new_prev_close=close,
                            allow_52w_stretch=False,
                        )
                    if c_ser is not None and c_sp is not None:
                        c_ser = scale_series_prices(c_ser, c_sp)
                    tech = c_tech
                    used_cached_tech = True
                    cached_series_to_save = c_ser
                else:
                    tech = prev.get("tech") or default_tech(ltp)
                    skip_cached_series = True
            else:
                c_sp = detect_split_ratio(ltp, c_last_c, close) if (c_last_c > 0 and close > 0 and ltp > 0) else None
                c_moved = c_last_c <= 0 or abs(ltp - c_last_c) / c_last_c >= 1e-4
                if c_sp is not None:
                    tech = sync_tech_with_live_ltp(cached["tech"], ltp, old_close=c_last_c, new_prev_close=close, allow_52w_stretch=False)
                    if c_ser is not None:
                        c_ser = scale_series_prices(c_ser, c_sp)
                elif ltp > 0 and c_moved:
                    tech = sync_tech_with_live_ltp(cached["tech"], ltp, old_close=None, new_prev_close=close, allow_52w_stretch=False)
                else:
                    tech = cached["tech"]
                used_cached_tech = True
                cached_series_to_save = c_ser
            if used_cached_tech and isinstance(tech, dict) and not str(tech.get("lastDate") or "").strip():
                if c_ser and isinstance(c_ser[-1], (list, tuple)) and c_ser[-1] and isinstance(c_ser[-1][0], str) and c_ser[-1][0].strip():
                    tech = {**tech, "lastDate": c_ser[-1][0].strip()[:10]}
        else:
            tech = prev.get("tech") or cached.get("tech") or default_tech(ltp)
    if series is not None:
        charts_to_save[sym] = (market, series)
        existing_charts[sym] = market
    elif used_cached_tech and not skip_cached_series and cached_series_to_save:
        charts_to_save[sym] = (market, cached_series_to_save)
        existing_charts[sym] = market
    elif not prev_has_tech and not skip_cached_series and isinstance(cached.get("series"), list) and cached["series"]:
        opp_mkt = "IN" if market == "US" else "US"
        cur_cm = orig_existing_charts.get(sym)
        # Legacy untagged bare chart ('') may belong to an opposite-market watchlist item — do not treat it as own chart
        bare_owned_by_opp_wl = (
            cur_cm == ""
            and (opp_mkt, bare_sym) in wl_opp_peers
            and f"{bare_sym}.{opp_mkt}" not in orig_existing_charts
        )
        has_own_existing = (
            (sym in orig_existing_charts and cur_cm != opp_mkt and not bare_owned_by_opp_wl)
            or (sym != bare_sym and bare_sym in orig_existing_charts and orig_existing_charts[bare_sym] == market)
            or (market == "US" and f"{bare_sym}.US" in orig_existing_charts)
            or (market == "IN" and f"{bare_sym}.IN" in orig_existing_charts)
        )
        if not has_own_existing:
            c_ser_only = cached["series"]
            c_last = _safe_fin(c_ser_only[-1][1], 0.0) if (isinstance(c_ser_only[-1], (list, tuple)) and len(c_ser_only[-1]) >= 2) else 0.0
            if market == "US":
                c_fx_o = _safe_fin(cached.get("usdInr"), 0.0)
                t_fx_o = derive_implied_us_fx(ltp, m.get("ltpUsd"), eff_usd_inr)
                if 40.0 <= c_fx_o <= 200.0 and t_fx_o and 40.0 <= t_fx_o <= 200.0:
                    fx_r_o = (t_fx_o / c_fx_o) if abs(t_fx_o / c_fx_o - 1.0) >= 1e-4 else 1.0
                    if fx_r_o != 1.0:
                        c_ser_only = scale_series_prices(c_ser_only, fx_r_o)
                        c_last = c_last * fx_r_o if c_last > 0 else 0.0
                    sp_o = detect_split_ratio(ltp, c_last, close) if (c_last > 0 and close > 0 and ltp > 0) else None
                    if sp_o is not None:
                        c_ser_only = scale_series_prices(c_ser_only, sp_o)
                    charts_to_save[sym] = (market, c_ser_only)
                    existing_charts[sym] = market
            else:
                sp_o = detect_split_ratio(ltp, c_last, close) if (c_last > 0 and close > 0 and ltp > 0) else None
                if sp_o is not None:
                    c_ser_only = scale_series_prices(c_ser_only, sp_o)
                charts_to_save[sym] = (market, c_ser_only)
                existing_charts[sym] = market

    has_candles = bool(candles_dir)
    has_fresh_fund = bool(fm_sym)
    prev_missing_scores = (
        prev.get("score") is None
        or prev.get("fundScore") is None
        or prev.get("techScore") is None
        or not (prev.get("scoreBreakdown") or {}).get("fundamental")
    )
    sector_changed = bool(prev.get("sector")) and sector != prev.get("sector")
    name_changed = bool(prev.get("name")) and name != prev.get("name")
    need_rescore = (
        has_candles
        or has_fresh_fund
        or (cached_has_fund and not prev_has_fund)
        or (cached_has_tech and not prev_has_tech)
        or prev_missing_scores
        or fund_mutated
        or tier_changed
        or sector_changed
        or name_changed
        or tech_resynced
    )
    if tech.get("bars", 0) > 0 and need_rescore:
        f_score, t_sc, total, sig, fund_sub, reason = metrics.score_stock(
            {"sym": sym, "market": market, "tier": tier, "sector": sector, "name": name}, tech, fund
        )
    elif prev_has_tech and prev.get("signalReason") and "Synced from broker" not in prev.get("signalReason", ""):
        f_score = prev["fundScore"] if prev.get("fundScore") is not None else 30
        t_sc = prev["techScore"] if prev.get("techScore") is not None else 20
        total = prev["score"] if prev.get("score") is not None else 50
        sig, fund_sub, reason = prev.get("signal") or "Hold", (prev.get("scoreBreakdown") or {}).get("fundamental") or {}, prev.get("signalReason")
    elif cached.get("score") is not None and not skip_cached_series and (cached_has_tech or cached_has_fund):
        f_score = cached["fundScore"] if cached.get("fundScore") is not None else 30
        t_sc = cached["techScore"] if cached.get("techScore") is not None else 20
        total = cached["score"] if cached.get("score") is not None else 50
        sig, fund_sub, reason = cached.get("signal") or "Hold", (cached.get("scoreBreakdown") or {}).get("fundamental") or {}, cached.get("signalReason") or ""
    else:
        f_score = prev["fundScore"] if prev.get("fundScore") is not None else 30
        t_sc = prev["techScore"] if prev.get("techScore") is not None else 20
        total = prev["score"] if prev.get("score") is not None else 50
        sig, fund_sub = prev.get("signal") or "Hold", (prev.get("scoreBreakdown") or {}).get("fundamental") or {}
        reason = prev.get("signalReason") or "Synced from broker; enrich with historical candles and fundamentals for full model scoring."

    avg_usd_val = round(m["costUsd"] / qty, 4) if (m.get("costUsd") is not None and qty) else None
    return {
        "sym": sym, "exch": m["exch"], "market": market, "currency": m["currency"],
        "token": m["token"], "isin": m["isin"],
        "qty": int(qty) if float(qty).is_integer() else round(qty, 4),
        "avg": round(avg, 2), "ltp": round(ltp, 2), "close": round(close, 2),
        "avgUsd": avg_usd_val,
        "ltpUsd": round(m["ltpUsd"], 4) if m.get("ltpUsd") is not None else None,
        "inv": inv, "cur": cur, "pnl": pnl, "pnlPct": pnl_pct,
        "dayChg": day_chg, "dayPct": day_pct,
        "sector": sector, "isPsu": bool(prev.get("isPsu") or cached.get("isPsu", False)),
        "isLoser": pnl < 0, "isStub": False, "wt": 0.0,
        "name": name, "tier": tier, "brokers": sorted(m["brokers"]),
        "fundamentals": fund, "tech": tech,
        "fundScore": f_score, "techScore": t_sc, "score": total,
        "signal": sig, "signalReason": reason,
        "scoreBreakdown": metrics.build_score_breakdown(f_score, t_sc, total, fund_sub, tech),
    }


def rebuild_user_portfolio(conn, sub, by_sym, candles_dir="", fund_map=None):
    fund_map = fund_map or {}
    broker_rows = conn.execute(
        "SELECT broker_id, label, connected, cash, usd_inr, last_synced_at FROM user_brokers WHERE sub = ? ORDER BY broker_id",
        (sub,),
    ).fetchall()
    broker_meta = {}
    total_cash = 0.0
    last_usd_inr = None
    last_fx_ts = ""
    for br in broker_rows:
        b_id = br["broker_id"]
        br_ts = br["last_synced_at"] or ""
        broker_meta[b_id] = {
            "label": br["label"] or BROKER_LABELS.get(b_id, b_id),
            "lastSyncedAt": br_ts,
        }
        if br["connected"]:
            br_cash = parse_num(br["cash"], 0.0)
            if br_cash > 0:
                total_cash += br_cash
            br_fx = valid_usd_inr(parse_num(br["usd_inr"], 0.0))
            if br_fx is not None and br_ts >= last_fx_ts:
                last_usd_inr = br_fx
                last_fx_ts = br_ts

    bh_rows = conn.execute(
        "SELECT * FROM broker_holdings WHERE sub = ? ORDER BY broker_id, market, sym",
        (sub,),
    ).fetchall()
    merged, last_usd_inr = _merge_user_broker_rows(bh_rows, broker_meta, last_usd_inr, last_fx_ts=last_fx_ts)

    prev_port = db.load_portfolio(conn, sub) or {}
    prev_by_key = {}
    for h in prev_port.get("holdings", []):
        if not h.get("sym"):
            continue
        hm = h.get("market") or ("US" if str(h.get("exch") or "").upper() in db.US_EXCH else "IN")
        hs = h["sym"]
        prev_by_key[(hm, hs)] = h
        if hm == "US":
            bare_h = hs[:-3] if hs.endswith(".US") else hs
            prev_by_key.setdefault((hm, bare_h), h)
            prev_by_key.setdefault((hm, f"{bare_h}.US"), h)
    existing_charts = {}
    existing_chart_last_dt = {}
    for r in conn.execute("SELECT sym, market, series_json FROM user_charts WHERE sub = ?", (sub,)):
        cm = r["market"] or ""
        cs = r["sym"]
        existing_charts[cs] = cm
        cser = db._safe_json(r["series_json"], None)
        if isinstance(cser, list) and cser and isinstance(cser[-1], (list, tuple)) and cser[-1] and isinstance(cser[-1][0], str):
            cdt = cser[-1][0].strip()[:10]
            if cdt and cm:
                existing_chart_last_dt[(cs, cm)] = cdt
    orig_existing_charts = dict(existing_charts)
    wl_opp_peers = {
        (
            "US" if (r["market"] == "US" or str(r["exch"] or "").upper() in db.US_EXCH) else "IN",
            (str(r["sym"] or "").upper()[:-3] if str(r["sym"] or "").upper().endswith(".US") else str(r["sym"] or "").upper()),
        )
        for r in conn.execute("SELECT sym, market, exch FROM watchlist_items WHERE sub = ?", (sub,))
    }
    charts_to_save = {}
    shared_cache = {}
    for r in conn.execute("SELECT cache_key, data_json FROM enrichment_cache"):
        parsed = db._safe_json(r["data_json"], None)
        if isinstance(parsed, dict):
            shared_cache[r["cache_key"]] = parsed

    real_candles_dir = os.path.realpath(candles_dir) if candles_dir else ""
    prev_usd_inr = valid_usd_inr((prev_port.get("summary") or {}).get("usdInr"))
    has_us_merged = any(m.get("market") == "US" for m in merged.values())
    valid_last_fx = valid_usd_inr(last_usd_inr)
    eff_usd_inr = (
        valid_last_fx
        if valid_last_fx is not None
        else (db.get_saved_usd_inr(conn, 86.0) if has_us_merged else None)
    )
    chart_rescale_ratios = {}
    holdings = [
        _build_holding_record(
            m, by_sym, prev_by_key, shared_cache, fund_map,
            candles_dir, real_candles_dir, orig_existing_charts, wl_opp_peers,
            charts_to_save, existing_charts,
            prev_usd_inr=prev_usd_inr,
            eff_usd_inr=eff_usd_inr,
            chart_rescale_ratios=chart_rescale_ratios,
            existing_chart_last_dt=existing_chart_last_dt,
        )
        for _key, m in sorted(merged.items())
    ]

    portfolio_out = build_portfolio_payload(holdings, total_cash, eff_usd_inr)
    _reconcile_user_state_on_sym_rename(conn, sub, prev_port.get("holdings", []), holdings, wl_opp_peers)
    db.save_portfolio(conn, sub, portfolio_out)
    db.reconcile_user_charts(conn, sub)
    if chart_rescale_ratios:
        all_peers = set(wl_opp_peers)
        for h in holdings:
            hm = h.get("market") or "IN"
            hs = str(h.get("sym") or "").upper()
            hb = hs[:-3] if (hm == "US" and hs.endswith(".US")) else hs
            if hb:
                all_peers.add((hm, hb))
        for (mkt_r, sym_r), ratio_r in chart_rescale_ratios.items():
            if sym_r in charts_to_save:
                continue
            bare_r = sym_r[:-3] if (mkt_r == "US" and sym_r.endswith(".US")) else sym_r
            opp_r = "IN" if mkt_r == "US" else "US"
            for ck in list(dict.fromkeys([f"{bare_r}.{mkt_r}", sym_r, bare_r])):
                if ck in charts_to_save:
                    break
                uc_row = conn.execute(
                    "SELECT market, series_json FROM user_charts WHERE sub = ? AND sym = ? LIMIT 1",
                    (sub, ck),
                ).fetchone()
                if not uc_row or not uc_row["series_json"] or uc_row["market"] == opp_r:
                    continue
                if uc_row["market"] == "" and (opp_r, bare_r) in all_peers:
                    has_opp_tag = conn.execute(
                        "SELECT 1 FROM user_charts WHERE sub = ? AND sym = ? LIMIT 1",
                        (sub, f"{bare_r}.{opp_r}"),
                    ).fetchone() is not None
                    if not has_opp_tag:
                        continue
                ser_obj = db._safe_json(uc_row["series_json"], None)
                if isinstance(ser_obj, list) and ser_obj:
                    scaled_ser = scale_series_prices(ser_obj, ratio_r)
                    conn.execute(
                        "UPDATE user_charts SET series_json = ? WHERE sub = ? AND sym = ?",
                        (db.safe_json_dumps(scaled_ser, separators=(",", ":")), sub, ck),
                    )
                break
    if charts_to_save:
        conn.executemany(
            """INSERT INTO user_charts (sub, sym, market, series_json) VALUES (?, ?, ?, ?)
               ON CONFLICT(sub, sym) DO UPDATE SET market = excluded.market, series_json = excluded.series_json""",
            [(sub, s, mkt_c, db.safe_json_dumps(ser, separators=(",", ":"))) for s, (mkt_c, ser) in charts_to_save.items()],
        )
        db.reconcile_user_charts(conn, sub)
    return portfolio_out


def _reconcile_user_state_on_sym_rename(conn, sub, prev_holdings, next_holdings, wl_peers):
    """Migrate user_state customSLs/notes/ipoStubs when colliding US holdings flip between bare SYM and SYM.US."""
    row = conn.execute(
        "SELECT custom_sls_json, notes_json, ipo_stubs_json FROM user_state WHERE sub = ?",
        (sub,),
    ).fetchone()
    if not row:
        return
    prev_in = set()
    prev_us_sym = {}
    for h in (prev_holdings or []):
        if not h.get("sym"):
            continue
        hm = h.get("market") or ("US" if str(h.get("exch") or "").upper() in db.US_EXCH else "IN")
        hs = str(h["sym"]).upper()
        bare = hs[:-3] if (hm == "US" and hs.endswith(".US")) else hs
        if hm == "IN":
            prev_in.add(bare)
        else:
            prev_us_sym[bare] = hs

    next_in = set()
    next_us_sym = {}
    for h in (next_holdings or []):
        if not h.get("sym"):
            continue
        hm = h.get("market") or ("US" if str(h.get("exch") or "").upper() in db.US_EXCH else "IN")
        hs = str(h["sym"]).upper()
        bare = hs[:-3] if (hm == "US" and hs.endswith(".US")) else hs
        if hm == "IN":
            next_in.add(bare)
        else:
            next_us_sym[bare] = hs

    all_bares = prev_in | set(prev_us_sym.keys()) | next_in | set(next_us_sym.keys())
    transitions = []
    for bare in all_bares:
        p_in = bare in prev_in
        n_in = bare in next_in
        p_us = prev_us_sym.get(bare)
        n_us = next_us_sym.get(bare)
        if p_us == bare and (n_us == f"{bare}.US" or (n_us is None and n_in)):
            transitions.append(("us_bare_to_tagged", bare, n_us == f"{bare}.US"))
        elif (p_us == f"{bare}.US" and n_us == bare) or (p_in and not n_in and n_us == bare):
            transitions.append(("us_tagged_to_bare", bare, p_in))
        elif p_in and not n_in and n_us is None:
            transitions.append(("in_bare_removed", bare, False))
        elif p_us == bare and not n_in and n_us is None:
            transitions.append(("us_bare_removed", bare, False))
        elif not p_in and p_us is None and n_in:
            transitions.append(("in_bare_acquired", bare, False))
        elif not p_in and p_us is None and n_us == bare:
            transitions.append(("us_bare_acquired", bare, False))
    if not transitions:
        return

    c_sls = db._safe_json(row["custom_sls_json"], {})
    notes = db._safe_json(row["notes_json"], {})
    stubs = db._safe_json(row["ipo_stubs_json"], [])
    if not isinstance(c_sls, dict):
        c_sls = {}
    if not isinstance(notes, dict):
        notes = {}
    if not isinstance(stubs, list):
        stubs = []
    changed = False

    def _migrate_dict(d):
        nonlocal changed
        for kind, bare, extra_flag in transitions:
            us_tag = f"{bare}.US"
            in_tag = f"{bare}.IN"
            if kind == "us_bare_to_tagged":
                if bare in d:
                    val = d.pop(bare)
                    changed = True
                    if extra_flag or ("US", bare) in wl_peers:
                        d[us_tag] = val
                if in_tag in d and bare not in d:
                    d[bare] = d.pop(in_tag)
                    changed = True
            elif kind == "us_tagged_to_bare":
                if bare in d:
                    old_in_val = d.pop(bare)
                    changed = True
                    if extra_flag and ("IN", bare) in wl_peers and in_tag not in d:
                        d[in_tag] = old_in_val
                if us_tag in d:
                    d[bare] = d.pop(us_tag)
                    changed = True
            elif kind == "in_bare_removed":
                if bare in d:
                    old_val = d.pop(bare)
                    changed = True
                    if in_tag not in d:
                        d[in_tag] = old_val
            elif kind == "us_bare_removed":
                if bare in d:
                    old_val = d.pop(bare)
                    changed = True
                    if us_tag not in d:
                        d[us_tag] = old_val
            elif kind == "in_bare_acquired":
                if in_tag in d and bare not in d:
                    d[bare] = d.pop(in_tag)
                    changed = True
            elif kind == "us_bare_acquired":
                if us_tag in d and bare not in d:
                    d[bare] = d.pop(us_tag)
                    changed = True

    _migrate_dict(c_sls)
    _migrate_dict(notes)

    if stubs:
        stub_set = [str(s) for s in stubs]
        for kind, bare, extra_flag in transitions:
            us_tag = f"{bare}.US"
            if kind == "us_bare_to_tagged" and bare in stub_set:
                stub_set = [s for s in stub_set if s != bare]
                if extra_flag and us_tag not in stub_set:
                    stub_set.append(us_tag)
                changed = True
            elif kind == "us_tagged_to_bare":
                had_bare = bare in stub_set
                had_us = us_tag in stub_set
                if had_bare or had_us:
                    stub_set = [s for s in stub_set if s not in (bare, us_tag)]
                    if had_us:
                        stub_set.append(bare)
                    changed = True
            elif kind in ("in_bare_removed", "us_bare_removed") and bare in stub_set:
                stub_set = [s for s in stub_set if s != bare]
                changed = True
        stubs = stub_set

    if changed:
        conn.execute(
            "UPDATE user_state SET custom_sls_json = ?, notes_json = ?, ipo_stubs_json = ? WHERE sub = ?",
            (db.safe_json_dumps(c_sls), db.safe_json_dumps(notes), db.safe_json_dumps(stubs), sub),
        )
