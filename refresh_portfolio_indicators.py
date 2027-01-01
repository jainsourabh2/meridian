#!/usr/bin/env python3
"""Refresh portfolio holdings & watchlist with split-adjusted 1Y OHLCV technicals and Screener/Yahoo TTM fundamentals."""
import argparse
import os
import sys

PROJ = os.path.dirname(os.path.abspath(__file__))
if PROJ not in sys.path:
    sys.path.insert(0, PROJ)

import db
import canonical_indicators as ci
import metrics
import portfolio_indicator_feeds as pif
import screener_fundamentals as scf
import sync_nifty_indices as sni
import yahoo_market_data as ymd
from index_sync_common import clean_sub, valid_usd_inr
from portfolio_enrichment import compute_tech_from_candles, scale_tech_prices, sync_tech_with_live_ltp
from portfolio_indicator_merge import (
    _load_local_in_index,
    _load_local_us_index,
    _merge_in_fundamentals,
    _merge_local_index_fund,
    _merge_us_fundamentals,
    _scale_series_prices,
    _sf,
    build_score_breakdown,
    resolve_us_fx,
)

# Re-export helpers for backwards compatibility with callers/tests
fetch_screener_top_ratios = scf.fetch_screener_fundamentals
_fetch_best_in_yahoo_candles = pif.fetch_best_in_yahoo_candles
_fetch_screener_batch = pif.fetch_screener_batch
_load_kite_daily_file = pif.load_kite_daily_file
_load_broker_daily_sources = pif.load_broker_daily_sources
_get_kite_bars = pif.get_kite_bars
_collect_user_symbols = pif.collect_user_symbols

_BROKER_TECH_SOURCES = ("kite", "indmoney")


def _is_broker_tech_source(src):
    return str(src or "").strip().lower() in _BROKER_TECH_SOURCES


def _resolve_broker_source(broker_sources, sym):
    if not isinstance(broker_sources, dict) or not sym:
        return "kite"
    sym_u = str(sym).strip().upper()
    src = broker_sources.get(sym_u)
    if not src and sym_u.endswith("-BE"):
        src = broker_sources.get(sym_u[:-3])
    elif not src:
        src = broker_sources.get(f"{sym_u}-BE")
    return src if src in _BROKER_TECH_SOURCES else "kite"


def _is_admin_sub(conn, sub):
    """Return True only for authoritative admin accounts; non-admin users never write shared index/cache tables."""
    return db.is_admin_sub(conn, sub)


def _apply_quarantine_and_stamp(
    prev_f, prev_t, cand_f, cand_t, *, tier, fund_source="", tech_source="", prev_ltp=None, next_ltp=None, extra_flags=None, market=""
):
    """Run quarantine circuit breaker and stamp fresh structured _typed metrics onto fundamentals."""
    safe_f, safe_t, q_flags = ci.validate_candidate_update(
        prev_f, prev_t, cand_f, cand_t, tier=tier, prev_ltp=prev_ltp, next_ltp=next_ltp, market=market
    )
    prev_typed = (prev_f.get("_typed") or {}) if isinstance(prev_f, dict) else {}
    fund_quarantined = any(fl in ("QUARANTINED_NA_WIPEOUT", "QUARANTINED_SCALE_JUMP") for fl in q_flags)
    eff_f_src = (prev_typed.get("fundSource") or "") if fund_quarantined else fund_source
    prev_t_raw_src = str(prev_t.get("techSource") or "").strip().lower() if (market != "US" and isinstance(prev_t, dict)) else ""
    prev_t_src_q = prev_typed.get("techSource") or (prev_t_raw_src if _is_broker_tech_source(prev_t_raw_src) else "")
    eff_t_src = prev_t_src_q if "QUARANTINED_SHORT_SERIES" in q_flags else tech_source
    merged_flags = list(q_flags)
    for fl in (extra_flags or []):
        if fund_quarantined and fl == "NASDAQ_FALLBACK":
            continue
        if fl and fl not in merged_flags:
            merged_flags.append(fl)
    if fund_quarantined and "NASDAQ_FALLBACK" in (prev_typed.get("flags") or []) and "NASDAQ_FALLBACK" not in merged_flags:
        merged_flags.append("NASDAQ_FALLBACK")
    clean_f, typed, _ = ci.extract_typed_metrics(
        safe_f, safe_t, tier=tier, fund_source=eff_f_src, tech_source=eff_t_src, extra_flags=merged_flags, market=market
    )
    clean_f["_typed"] = typed
    return clean_f, safe_t, q_flags


def _kite_date_ok(cand_dt, existing_dt, existing_bars, existing_is_kite):
    """Reject stale or undated incoming Kite bars when existing history is full (>=200) or already Kite-sourced."""
    ex_dt = str(existing_dt or "").strip()[:10]
    if not ex_dt or not (existing_bars >= 200 or existing_is_kite):
        return True
    c_dt = str(cand_dt or "").strip()[:10]
    return bool(c_dt and c_dt >= ex_dt)


def _kite_not_same_date_downgrade(cand_bars, cand_dt, existing_t, cand_src="kite"):
    """Block same-date (or undated-when-dated) broker bar-count downgrades (e.g. 250 -> 200) and same-date Kite -> INDmoney downgrades."""
    if not isinstance(existing_t, dict):
        return True
    ex_src = str(existing_t.get("techSource") or "").strip().lower()
    if not _is_broker_tech_source(ex_src):
        return True
    ex_bars = int(existing_t.get("bars") or 0)
    ex_dt = str(existing_t.get("lastDate") or "").strip()[:10]
    c_dt = str(cand_dt or "").strip()[:10]
    if ex_src == "kite" and str(cand_src or "").strip().lower() == "indmoney" and ex_bars >= 200:
        return bool(c_dt and (not ex_dt or c_dt > ex_dt))
    if ex_bars < 200 or cand_bars >= ex_bars:
        return True
    if cand_bars < 200:
        return False
    return bool(c_dt and (not ex_dt or c_dt > ex_dt))


def _propagate_to_index_tables(conn, in_updates, us_updates, now):
    """Keep overlapping index_stocks and us_index_stocks 100% consistent with verified portfolio fundamentals."""
    in_synced = 0
    us_synced = 0
    idx_canon_recs = []
    for sym, info in in_updates.items():
        row = conn.execute(
            "SELECT sym, name, ltp, close, day_chg, day_pct, tech_json, fundamentals_json, sector FROM index_stocks WHERE sym = ?",
            (sym,),
        ).fetchone()
        if not row and sym.endswith("-BE"):
            row = conn.execute(
                "SELECT sym, name, ltp, close, day_chg, day_pct, tech_json, fundamentals_json, sector FROM index_stocks WHERE sym = ?",
                (sym[:-3],),
            ).fetchone()
        if not row:
            continue
        idx_sym = row["sym"]
        existing_f = db._safe_json(row["fundamentals_json"], {})
        if not isinstance(existing_f, dict):
            existing_f = {}
        merged_f = dict(existing_f)
        for k in ("pe", "pb", "roe", "roce", "de", "divYield", "opm", "npm", "promoter", "revGrowth", "patGrowth", "mcap"):
            if info["fundamentals"].get(k) is not None:
                merged_f[k] = info["fundamentals"][k]
        # Prefer official Kite/INDmoney 1D bars (>=200 bars or >= existing) without downgrading broker -> bhavcopy
        existing_t = db._safe_json(row["tech_json"], {})
        cand_t = info.get("tech")
        use_t = existing_t if isinstance(existing_t, dict) else {}
        existing_bars = (use_t.get("bars") or 0) if isinstance(use_t, dict) else 0
        existing_t_src = str(use_t.get("techSource") or "").strip().lower() if isinstance(use_t, dict) else ""
        existing_is_kite = _is_broker_tech_source(existing_t_src) and existing_bars >= 200
        cand_bars = (cand_t.get("bars") or 0) if isinstance(cand_t, dict) else 0
        cand_t_src = str(cand_t.get("techSource") or "").strip().lower() if isinstance(cand_t, dict) else ""
        is_kite_cand = isinstance(cand_t, dict) and _is_broker_tech_source(cand_t_src) and cand_bars >= 5
        adopted_cand_tech = False
        existing_dt = str(use_t.get("lastDate") or "").strip()[:10] if isinstance(use_t, dict) else ""
        cand_dt = str(cand_t.get("lastDate") or "").strip()[:10] if isinstance(cand_t, dict) else ""
        date_ok = _kite_date_ok(cand_dt, existing_dt, existing_bars, _is_broker_tech_source(existing_t_src))
        newer_full = cand_bars >= 200 and bool(cand_dt and (not existing_dt or cand_dt > existing_dt))
        kite_same_date_ok = (not is_kite_cand) or _kite_not_same_date_downgrade(cand_bars, cand_dt, use_t, cand_src=cand_t_src)
        kite_expired_idx = ci.is_kite_expired_for_fallback(existing_dt, cand_dt, cand_bars)
        if (
            isinstance(cand_t, dict)
            and date_ok
            and not (existing_is_kite and not is_kite_cand and not kite_expired_idx)
            and kite_same_date_ok
            and (cand_bars >= existing_bars or newer_full or (is_kite_cand and not existing_is_kite and cand_bars >= 200))
        ):
            idx_ltp = _sf(row["ltp"]) or 0.0
            use_t = sync_tech_with_live_ltp(cand_t, idx_ltp, allow_52w_stretch=False) if idx_ltp > 0 else dict(cand_t)
            if is_kite_cand:
                use_t["techSource"] = cand_t_src
            adopted_cand_tech = True
        tier = merged_f.get("tier") or info.get("tier") or "B"
        existing_in_typed = existing_f.get("_typed") if isinstance(existing_f.get("_typed"), dict) else {}
        f_src = info.get("fund_source") or existing_in_typed.get("fundSource") or ""
        use_t_src_eff = str(use_t.get("techSource") or "").strip().lower() if isinstance(use_t, dict) else ""
        t_src = use_t_src_eff if _is_broker_tech_source(use_t_src_eff) else (
            "bhavcopy" if adopted_cand_tech else (str(existing_in_typed.get("techSource") or "") if "techSource" in existing_in_typed else "bhavcopy")
        )
        in_carry_flags = [
            fl for fl in (((info.get("fundamentals") or {}).get("_typed") or {}).get("flags") or [])
            if str(fl).startswith("QUARANTINED_")
        ]
        if not adopted_cand_tech and "QUARANTINED_SHORT_SERIES" in ((existing_f.get("_typed") or {}).get("flags") or []):
            if "QUARANTINED_SHORT_SERIES" not in in_carry_flags:
                in_carry_flags.append("QUARANTINED_SHORT_SERIES")
        clean_f, use_t, in_q_flags = _apply_quarantine_and_stamp(
            existing_f, existing_t, merged_f, use_t, tier=tier, fund_source=f_src, tech_source=t_src, extra_flags=in_carry_flags, market="IN"
        )
        in_typed = clean_f.get("_typed") if isinstance(clean_f.get("_typed"), dict) else {}
        eff_in_f_src = str(in_typed.get("fundSource") or "") if "fundSource" in in_typed else f_src
        eff_in_t_src = str(in_typed.get("techSource") or "") if "techSource" in in_typed else t_src
        f_sc, t_sc, tot_sc, sig, fund_sub, reason = metrics.score_stock(
            {"sym": idx_sym, "market": "IN", "tier": tier, "sector": row["sector"] or info.get("sector"), "name": clean_f.get("name") or row["name"] or idx_sym},
            use_t,
            clean_f,
        )
        score_bd = build_score_breakdown(f_sc, t_sc, tot_sc, fund_sub, use_t)
        conn.execute(
            """UPDATE index_stocks
               SET fund_score = ?, tech_score = ?, score = ?, signal = ?, signal_reason = ?,
                   score_breakdown_json = ?, fundamentals_json = ?, tech_json = ?, updated_at = ?
               WHERE sym = ?""",
            (
                f_sc, t_sc, tot_sc, sig, reason,
                db.safe_json_dumps(score_bd), db.safe_json_dumps(clean_f), db.safe_json_dumps(use_t), now, idx_sym,
            ),
        )
        if info.get("series") and adopted_cand_tech and "QUARANTINED_SHORT_SERIES" not in in_q_flags:
            conn.execute(
                "INSERT OR REPLACE INTO index_charts (sym, series_json, updated_at) VALUES (?, ?, ?)",
                (idx_sym, db.safe_json_dumps(info["series"], separators=(",", ":")), now),
            )
        idx_canon_recs.append({
            "market": "IN", "sym": idx_sym, "exch": "NSE",
            "name": row["name"] or clean_f.get("name") or idx_sym,
            "sector": row["sector"] or info.get("sector") or "Other", "tier": tier,
            "ltp": _sf(row["ltp"]) or 0.0, "close": _sf(row["close"]) or _sf(row["ltp"]) or 0.0,
            "day_chg": _sf(row["day_chg"]) or 0.0, "day_pct": _sf(row["day_pct"]) or 0.0,
            "fund_source": eff_in_f_src, "tech_source": eff_in_t_src,
            "fund_score": f_sc, "tech_score": t_sc, "score": tot_sc,
            "signal": sig, "signal_reason": reason, "score_breakdown": score_bd,
            "fundamentals": clean_f, "tech": use_t, "extra_flags": list(dict.fromkeys(in_carry_flags + in_q_flags)),
            "prices_updated_at": now,
        })
        in_synced += 1

    for sym, info in us_updates.items():
        bare = sym[:-3] if sym.endswith(".US") else sym
        row = conn.execute(
            "SELECT sym, name, exch, ltp_usd, close_usd, day_chg_usd, day_pct, tech_json, fundamentals_json, sector FROM us_index_stocks WHERE sym = ?",
            (bare,),
        ).fetchone()
        if not row:
            continue
        existing_f = db._safe_json(row["fundamentals_json"], {})
        if not isinstance(existing_f, dict):
            existing_f = {}
        existing_typed = existing_f.get("_typed") if isinstance(existing_f.get("_typed"), dict) else {}
        existing_f_src = str(existing_typed.get("fundSource") or "")
        existing_nasdaq = existing_f_src == "nasdaq" or "NASDAQ_FALLBACK" in (existing_typed.get("flags") or [])
        merged_f = dict(existing_f)
        for k in ("pe", "pb", "roe", "roce", "de", "divYield", "opm", "npm", "promoter", "revGrowth", "patGrowth", "mcap"):
            cand_val = info["fundamentals"].get(k)
            if cand_val is None:
                continue
            # Never overwrite populated Nasdaq Financials fallback ratios with Yahoo "N/A"
            if existing_nasdaq and str(cand_val).strip().upper() in ("", "N/A"):
                old_val = existing_f.get(k)
                if old_val is not None and str(old_val).strip().upper() not in ("", "N/A"):
                    continue
            merged_f[k] = cand_val
        existing_t = db._safe_json(row["tech_json"], {})
        use_t = existing_t if isinstance(existing_t, dict) else {}
        existing_bars = (use_t.get("bars") or 0) if isinstance(use_t, dict) else 0
        cand_us_t = info.get("usd_tech")
        cand_us_bars = (cand_us_t.get("bars") or 0) if isinstance(cand_us_t, dict) else 0
        adopted_us_tech = False
        existing_dt = str(use_t.get("lastDate") or "").strip()[:10] if isinstance(use_t, dict) else ""
        cand_us_dt = str(cand_us_t.get("lastDate") or "").strip()[:10] if isinstance(cand_us_t, dict) else ""
        us_date_ok = _kite_date_ok(cand_us_dt, existing_dt, existing_bars, False)
        us_newer_full = cand_us_bars >= 200 and bool(cand_us_dt and (not existing_dt or cand_us_dt > existing_dt))
        if isinstance(cand_us_t, dict) and us_date_ok and (cand_us_bars >= existing_bars or us_newer_full):
            idx_usd = _sf(row["ltp_usd"]) or 0.0
            use_t = sync_tech_with_live_ltp(cand_us_t, idx_usd, allow_52w_stretch=False) if idx_usd > 0 else dict(cand_us_t)
            adopted_us_tech = True
        tier = merged_f.get("tier") or info.get("tier") or "A"
        cand_f_src = str(info.get("fund_source") or "")
        existing_us_typed = existing_f.get("_typed") if isinstance(existing_f.get("_typed"), dict) else {}
        us_f_src = existing_f_src if existing_nasdaq else (
            cand_f_src if cand_f_src in ("yahoo", "nasdaq") else (existing_f_src if "fundSource" in existing_us_typed else "yahoo")
        )
        us_t_src = "yahoo" if adopted_us_tech else (str(existing_us_typed.get("techSource") or "") if "techSource" in existing_us_typed else "yahoo")
        us_extra_flags = ["NASDAQ_FALLBACK"] if existing_nasdaq else []
        for fl in (((info.get("fundamentals") or {}).get("_typed") or {}).get("flags") or []):
            if str(fl).startswith("QUARANTINED_") and fl not in us_extra_flags:
                us_extra_flags.append(fl)
        if not adopted_us_tech and "QUARANTINED_SHORT_SERIES" in ((existing_f.get("_typed") or {}).get("flags") or []):
            if "QUARANTINED_SHORT_SERIES" not in us_extra_flags:
                us_extra_flags.append("QUARANTINED_SHORT_SERIES")
        clean_f, use_t, us_q_flags = _apply_quarantine_and_stamp(
            existing_f, existing_t, merged_f, use_t, tier=tier, fund_source=us_f_src, tech_source=us_t_src, extra_flags=us_extra_flags, market="US"
        )
        us_typed = clean_f.get("_typed") if isinstance(clean_f.get("_typed"), dict) else {}
        eff_us_f_src = str(us_typed.get("fundSource") or "") if "fundSource" in us_typed else us_f_src
        eff_us_t_src = str(us_typed.get("techSource") or "") if "techSource" in us_typed else us_t_src
        f_sc, t_sc, tot_sc, sig, fund_sub, reason = metrics.score_stock(
            {"sym": bare, "market": "US", "tier": tier, "sector": row["sector"] or info.get("sector"), "name": clean_f.get("name") or row["name"] or bare},
            use_t,
            clean_f,
        )
        score_bd = build_score_breakdown(f_sc, t_sc, tot_sc, fund_sub, use_t)
        conn.execute(
            """UPDATE us_index_stocks
               SET fund_score = ?, tech_score = ?, score = ?, signal = ?, signal_reason = ?,
                   score_breakdown_json = ?, fundamentals_json = ?, tech_json = ?, updated_at = ?
               WHERE sym = ?""",
            (
                f_sc, t_sc, tot_sc, sig, reason,
                db.safe_json_dumps(score_bd), db.safe_json_dumps(clean_f), db.safe_json_dumps(use_t), now, bare,
            ),
        )
        if info.get("usd_series") and adopted_us_tech and "QUARANTINED_SHORT_SERIES" not in us_q_flags:
            conn.execute(
                "INSERT OR REPLACE INTO us_index_charts (sym, series_json, updated_at) VALUES (?, ?, ?)",
                (bare, db.safe_json_dumps(info["usd_series"], separators=(",", ":")), now),
            )
        idx_canon_recs.append({
            "market": "US", "sym": bare, "exch": row["exch"] or "NASDAQ",
            "name": row["name"] or clean_f.get("name") or bare,
            "sector": row["sector"] or info.get("sector") or "Other", "tier": tier,
            "ltp": _sf(row["ltp_usd"]) or 0.0, "close": _sf(row["close_usd"]) or _sf(row["ltp_usd"]) or 0.0,
            "day_chg": _sf(row["day_chg_usd"]) or 0.0, "day_pct": _sf(row["day_pct"]) or 0.0,
            "fund_source": eff_us_f_src, "tech_source": eff_us_t_src,
            "fund_score": f_sc, "tech_score": t_sc, "score": tot_sc,
            "signal": sig, "signal_reason": reason, "score_breakdown": score_bd,
            "fundamentals": clean_f, "tech": use_t, "extra_flags": list(dict.fromkeys(us_extra_flags + us_q_flags)),
            "prices_updated_at": now,
        })
        us_synced += 1

    return in_synced, us_synced, idx_canon_recs


def _sync_kite_official_to_index(conn, kite_official_sync, now):
    """Keep overlapping index_stocks + index_charts + market_instruments in atomic parity with official Kite 1D OHLCV."""
    synced = 0
    extra_canon_recs = []
    for k_sym, k_info in kite_official_sync.items():
        idx_sym = k_sym
        idx_row = conn.execute(
            "SELECT sym, name, ltp, close, day_chg, day_pct, fundamentals_json, tech_json, sector FROM index_stocks WHERE sym = ?",
            (idx_sym,),
        ).fetchone()
        if not idx_row and k_sym.endswith("-BE"):
            idx_sym = k_sym[:-3]
            idx_row = conn.execute(
                "SELECT sym, name, ltp, close, day_chg, day_pct, fundamentals_json, tech_json, sector FROM index_stocks WHERE sym = ?",
                (idx_sym,),
            ).fetchone()
        if not idx_row:
            continue
        existing_t = db._safe_json(idx_row["tech_json"], {})
        existing_bars = (existing_t.get("bars") or 0) if isinstance(existing_t, dict) else 0
        cand_t = k_info.get("tech") or {}
        cand_bars = cand_t.get("bars") or 0
        if cand_bars < existing_bars and cand_bars < 200:
            continue
        k_existing_dt = str(existing_t.get("lastDate") or "") if isinstance(existing_t, dict) else ""
        k_cand_dt = str(cand_t.get("lastDate") or "") if isinstance(cand_t, dict) else ""
        k_cand_src = str(cand_t.get("techSource") or k_info.get("tech_source") or "kite").strip().lower()
        if not _is_broker_tech_source(k_cand_src):
            k_cand_src = "kite"
        existing_is_kite_idx = isinstance(existing_t, dict) and _is_broker_tech_source(existing_t.get("techSource"))
        if not _kite_date_ok(k_cand_dt, k_existing_dt, existing_bars, existing_is_kite_idx):
            continue
        if not _kite_not_same_date_downgrade(cand_bars, k_cand_dt, existing_t, cand_src=k_cand_src):
            continue
        idx_f = db._safe_json(idx_row["fundamentals_json"], {})
        if not isinstance(idx_f, dict):
            idx_f = {}
        idx_ltp = _sf(idx_row["ltp"]) or 0.0
        use_t = sync_tech_with_live_ltp(cand_t, idx_ltp, allow_52w_stretch=False) if idx_ltp > 0 else dict(cand_t)
        use_t["techSource"] = k_cand_src
        k_tier = idx_f.get("tier") or k_info.get("tier") or "B"
        prev_typed_idx = (idx_f.get("_typed") or {}) if isinstance(idx_f.get("_typed"), dict) else {}
        prev_f_src = prev_typed_idx.get("fundSource") or ""
        prev_fund_q = [
            fl for fl in (prev_typed_idx.get("flags") or [])
            if fl == "NASDAQ_FALLBACK" or (str(fl).startswith("QUARANTINED_") and fl != "QUARANTINED_SHORT_SERIES")
        ]
        clean_f, use_t, k_q_flags = _apply_quarantine_and_stamp(
            idx_f, existing_t, idx_f, use_t, tier=k_tier, fund_source=prev_f_src, tech_source=k_cand_src, extra_flags=prev_fund_q, market="IN"
        )
        kf_sc, kt_sc, ktot_sc, ksig, kfund_sub, kreason = metrics.score_stock(
            {"sym": idx_sym, "market": "IN", "tier": k_tier, "sector": idx_row["sector"] or k_info.get("sector"), "name": clean_f.get("name") or idx_sym},
            use_t,
            clean_f,
        )
        kscore_bd = build_score_breakdown(kf_sc, kt_sc, ktot_sc, kfund_sub, use_t)
        conn.execute(
            """UPDATE index_stocks
               SET fund_score = ?, tech_score = ?, score = ?, signal = ?, signal_reason = ?,
                   score_breakdown_json = ?, fundamentals_json = ?, tech_json = ?, updated_at = ?
               WHERE sym = ?""",
            (
                kf_sc, kt_sc, ktot_sc, ksig, kreason,
                db.safe_json_dumps(kscore_bd), db.safe_json_dumps(clean_f), db.safe_json_dumps(use_t), now, idx_sym,
            ),
        )
        if k_info.get("series") and "QUARANTINED_SHORT_SERIES" not in k_q_flags:
            conn.execute(
                "INSERT OR REPLACE INTO index_charts (sym, series_json, updated_at) VALUES (?, ?, ?)",
                (idx_sym, db.safe_json_dumps(k_info["series"], separators=(",", ":")), now),
            )
        is_etf_k = k_tier == "D" or str(clean_f.get("pe") or "").strip().lower() == "etf"
        k_typed = clean_f.get("_typed") if isinstance(clean_f.get("_typed"), dict) else {}
        # Always emit authoritative index_stocks canonical record so market_instruments matches index_stocks identically
        extra_canon_recs.append({
            "market": "IN", "sym": idx_sym, "exch": "NSE",
            "name": idx_row["name"] or idx_sym, "sector": idx_row["sector"] or k_info.get("sector") or "Other",
            "tier": k_tier, "ltp": idx_ltp, "close": _sf(idx_row["close"]) or idx_ltp,
            "day_chg": _sf(idx_row["day_chg"]) or 0.0, "day_pct": _sf(idx_row["day_pct"]) or 0.0,
            "fund_source": "etf" if is_etf_k else (str(k_typed.get("fundSource") or "") if "fundSource" in k_typed else prev_f_src),
            "tech_source": str(k_typed.get("techSource") or "") if "techSource" in k_typed else k_cand_src,
            "fund_score": kf_sc, "tech_score": kt_sc, "score": ktot_sc,
            "signal": ksig, "signal_reason": kreason, "score_breakdown": kscore_bd,
            "fundamentals": clean_f, "tech": use_t, "extra_flags": prev_fund_q + k_q_flags, "prices_updated_at": now,
        })
        synced += 1
    return synced, extra_canon_recs


def _is_etf_item(tier, fund=None):
    return tier == "D" or (isinstance(fund, dict) and str(fund.get("pe") or "").strip().lower() == "etf")


def _build_canonical_records_for_holdings(conn, fresh_holdings, scoped_keys, kite_used_syms, sc_map, fresh_fx, now, write_shared_cache):
    """Build market_instruments upsert records scoped strictly to refreshed holdings."""
    indexed_in = {r["sym"] for r in conn.execute("SELECT sym FROM index_stocks").fetchall()}
    indexed_us = {r["sym"] for r in conn.execute("SELECT sym FROM us_index_stocks").fetchall()}
    canon_recs = []
    for h in fresh_holdings:
        sym_h = str(h.get("sym") or "").strip().upper()
        if not sym_h:
            continue
        mkt_h = "US" if (h.get("market") == "US" or str(h.get("exch") or "").upper() in db.US_EXCH) else "IN"
        if (mkt_h, h["sym"]) not in scoped_keys and (mkt_h, sym_h) not in scoped_keys:
            continue
        bare_h = ci.normalize_canonical_sym(sym_h, mkt_h)
        is_indexed = (bare_h in indexed_us) if mkt_h == "US" else (bare_h in indexed_in)
        # Indexed stocks are canonicalized strictly from authoritative index_stocks / us_index_stocks propagation
        if is_indexed:
            continue
        tier_h = str(h.get("tier") or "B")
        h_fund_obj = h.get("fundamentals") if isinstance(h.get("fundamentals"), dict) else {}
        is_etf_h = _is_etf_item(tier_h, h_fund_obj)
        h_typed = h_fund_obj.get("_typed")
        h_typed = h_typed if isinstance(h_typed, dict) else {}
        extra_h_flags = [
            fl for fl in (h_typed.get("flags") or [])
            if fl == "NASDAQ_FALLBACK" or str(fl).startswith("QUARANTINED_")
        ]
        fund_q_h = any(fl in ("QUARANTINED_NA_WIPEOUT", "QUARANTINED_SCALE_JUMP") for fl in extra_h_flags)
        tech_q_h = "QUARANTINED_SHORT_SERIES" in extra_h_flags
        if mkt_h == "US":
            eff_fx_h = resolve_us_fx(h, fresh_fx)
            ltp_usd_h = _sf(h.get("ltpUsd"))
            ltp_inr_h = _sf(h.get("ltp"))
            c_ltp = ltp_usd_h if ltp_usd_h else (round(ltp_inr_h / eff_fx_h, 4) if ltp_inr_h else 0.0)
            c_close = round((_sf(h.get("close")) or ltp_inr_h or 0.0) / eff_fx_h, 4)
            c_tech = ci._scale_tech_to_usd(h.get("tech"), eff_fx_h)
            prev_us_src = h_typed.get("fundSource") or ""
            f_src_h = "etf" if is_etf_h else (prev_us_src if fund_q_h else (prev_us_src if prev_us_src in ("yahoo", "nasdaq") else "yahoo"))
            t_src_h = str(h_typed.get("techSource") or "") if "techSource" in h_typed else "yahoo"
        else:
            c_ltp = _sf(h.get("ltp")) or 0.0
            c_close = _sf(h.get("close")) or c_ltp
            c_tech = h.get("tech")
            prev_f_src = h_typed.get("fundSource") or ""
            f_src_h = "etf" if is_etf_h else (prev_f_src if fund_q_h else ("screener" if sc_map.get(sym_h) else (prev_f_src or "tickertape")))
            c_tech_src = str(c_tech.get("techSource") or "").strip().lower() if isinstance(c_tech, dict) else ""
            used_broker_src = (
                kite_used_syms.get(sym_h) if isinstance(kite_used_syms, dict)
                else ("kite" if sym_h in kite_used_syms else "")
            ) or (c_tech_src if _is_broker_tech_source(c_tech_src) else "")
            t_src_h = used_broker_src if _is_broker_tech_source(used_broker_src) else (str(h_typed.get("techSource") or "") if "techSource" in h_typed else "bhavcopy")
        canon_recs.append({
            "market": mkt_h, "sym": bare_h, "exch": h.get("exch") or ("NASDAQ" if mkt_h == "US" else "NSE"),
            "name": h.get("name") or bare_h, "sector": h.get("sector") or "Other", "tier": tier_h,
            "ltp": c_ltp, "close": c_close, "day_chg": round(c_ltp - c_close, 4) if c_ltp and c_close else 0.0,
            "day_pct": _sf(h.get("dayPct")) or 0.0,
            "fund_source": f_src_h, "tech_source": t_src_h,
            "fund_score": h.get("fundScore"), "tech_score": h.get("techScore"), "score": h.get("score"),
            "signal": h.get("signal"), "signal_reason": h.get("signalReason"),
            "score_breakdown": h.get("scoreBreakdown"), "fundamentals": h.get("fundamentals"),
            "tech": c_tech, "extra_flags": extra_h_flags, "prices_updated_at": now,
        })
    return canon_recs


def refresh_user_holdings(
    conn,
    sub,
    market="ALL",
    write_shared_cache=True,
    max_symbols=0,
    allow_user_propagation=True,
    shared_feeds=None,
    prefer_local_index=None,
    allow_canonical_writes=True,
):
    # Never allow non-admin users or --no-user-propagation runs to mutate shared index tables or enrichment_cache
    if not allow_user_propagation or not _is_admin_sub(conn, sub):
        write_shared_cache = False
    if not allow_canonical_writes:
        write_shared_cache = False
    if prefer_local_index is None:
        prefer_local_index = not write_shared_cache

    collected = _collect_user_symbols(conn, sub, market=market, max_symbols=max_symbols)
    port = collected["port"]
    holdings = collected["holdings"]
    wl_rows_pre = collected["wl_rows"]
    wl_items = collected["wl_items"]
    if not holdings and not wl_rows_pre:
        return {"ok": False, "error": "No holdings or ready watchlist items found"}

    mkt_scope = collected["mkt_scope"]
    do_in, do_us, sym_cap = collected["do_in"], collected["do_us"], collected["sym_cap"]
    scoped_keys, wl_scoped_keys = collected["scoped_keys"], collected["wl_scoped_keys"]
    in_syms, in_sym_list, us_targets = collected["in_syms"], collected["in_sym_list"], collected["us_targets"]

    fx = db.get_saved_usd_inr(conn, valid_usd_inr(((port or {}).get("summary") or {}).get("usdInr")) or 86.0)
    now = db.utc_now_iso()

    if not in_syms and not us_targets:
        return {
            "ok": True, "market": mkt_scope, "holdingsTotal": len(holdings),
            "techUpdated": 0, "fundUpdated": 0, "screenerTiebreaks": 0,
            "watchlistUpdated": 0, "chartsSaved": 0, "fxUsed": fx,
        }

    feeds = shared_feeds if isinstance(shared_feeds, dict) else {}
    owns_feeds = not isinstance(shared_feeds, dict)

    local_in_index = _load_local_in_index(conn, in_syms) if (prefer_local_index and do_in and in_syms) else {}
    local_us_index = _load_local_us_index(conn, us_targets) if (prefer_local_index and do_us and us_targets) else {}
    missing_in_syms = [
        sym for sym in in_sym_list
        if sym not in local_in_index and (not sym.endswith("-BE") or sym[:-3] not in local_in_index)
    ]
    missing_us_targets = [
        sym for sym in us_targets
        if (sym[:-3] if sym.endswith(".US") else sym) not in local_us_index
    ]

    try:
        tt_map, candles_map, yf_map, sc_map = pif.fetch_refresh_feeds(
            do_in, missing_in_syms, missing_us_targets, prefer_local_index,
            holdings, wl_items, scoped_keys, wl_scoped_keys, sym_cap, feeds,
            fetch_yahoo_fn=_fetch_best_in_yahoo_candles,
            fetch_screener_fn=_fetch_screener_batch,
        )
    finally:
        if owns_feeds and feeds.get("yahoo_sess") is not None:
            try:
                feeds["yahoo_sess"].close()
            except Exception:
                pass
            feeds["yahoo_sess"] = None

    charts_to_save = {}
    cache_to_save = {}
    in_index_sync = {}
    us_index_sync = {}
    kite_daily = feeds.get("kite_daily_candles") or {}
    broker_daily_sources = feeds.get("kite_daily_sources") or {}
    kite_used_syms = {}
    holding_kite_used_syms = {}
    kite_official_sync = {}
    is_admin = _is_admin_sub(conn, sub)
    tech_updated = 0
    fund_updated = 0
    watchlist_updated = 0

    with db.write_tx(conn):
        fresh_port = db.load_portfolio(conn, sub)
        fresh_holdings = (fresh_port or {}).get("holdings") or []
        fresh_fx = db.get_saved_usd_inr(conn, valid_usd_inr(((fresh_port or {}).get("summary") or {}).get("usdInr")) or fx)
        if prefer_local_index and do_in and in_syms:
            local_in_index = _load_local_in_index(conn, in_syms)
        if prefer_local_index and do_us and us_targets:
            local_us_index = _load_local_us_index(conn, us_targets)
        held_in_syms = {
            h["sym"] for h in fresh_holdings
            if (h.get("market") or ("US" if str(h.get("exch") or "").upper() in db.US_EXCH else "IN")) == "IN"
        }
        held_bare_us_syms = {
            h["sym"] for h in fresh_holdings
            if (h.get("market") or ("US" if str(h.get("exch") or "").upper() in db.US_EXCH else "IN")) == "US"
            and not str(h["sym"]).endswith(".US")
        }
        held_mkt_syms = {
            (
                h.get("market") or ("US" if str(h.get("exch") or "").upper() in db.US_EXCH else "IN"),
                str(h["sym"])[:-3] if str(h["sym"]).endswith(".US") else str(h["sym"]),
            )
            for h in fresh_holdings if h.get("sym")
        }

        for h in fresh_holdings:
            sym = h["sym"]
            mkt = h.get("market") or ("US" if str(h.get("exch") or "").upper() in db.US_EXCH else "IN")
            if (mkt == "IN" and not do_in) or (mkt == "US" and not do_us) or (mkt, sym) not in scoped_keys:
                continue
            tier = h.get("tier") or "B"
            sector = h.get("sector") or "Other"
            name = h.get("name") or sym
            ltp = _sf(h.get("ltp")) or 0.0
            prev_f, prev_t = h.get("fundamentals"), h.get("tech")
            is_etf_h = _is_etf_item(tier, prev_f)

            # Fundamentals
            local_idx = (local_in_index.get(sym) or (local_in_index.get(sym[:-3]) if sym.endswith("-BE") else None)) if mkt == "IN" else None
            bare_us = sym[:-3] if (mkt == "US" and sym.endswith(".US")) else sym
            local_us_idx = local_us_index.get(bare_us) if mkt == "US" else None
            if mkt == "US":
                if local_us_idx is not None and not is_etf_h:
                    next_fund = _merge_local_index_fund(prev_f, local_us_idx.get("fundamentals"), name, tier)
                    if local_us_idx.get("fundamentals"):
                        fund_updated += 1
                else:
                    next_fund = _merge_us_fundamentals(sym, name, sector, tier, prev_f, yf_map.get((mkt, sym)))
                    if yf_map.get((mkt, sym)):
                        fund_updated += 1
            elif local_idx is not None and not is_etf_h:
                next_fund = _merge_local_index_fund(prev_f, local_idx.get("fundamentals"), name, tier)
                if local_idx.get("fundamentals"):
                    fund_updated += 1
            else:
                tt_row = tt_map.get(sym) or tt_map.get(sym.replace("-BE", ""))
                next_fund = _merge_in_fundamentals(
                    sym, name, sector, tier, prev_f, tt_row, yf_map.get((mkt, sym)), sc_map.get(sym)
                )
                if tt_row or yf_map.get((mkt, sym)) or sc_map.get(sym):
                    fund_updated += 1

            # Technicals: prioritize official Kite Connect / INDmoney 1Y daily OHLCV when available
            kite_bars = _get_kite_bars(kite_daily, sym) if mkt == "IN" else []
            broker_src = _resolve_broker_source(broker_daily_sources, sym)
            raw_candles = candles_map.get((mkt, sym)) or []
            prev_bars_h = (prev_t.get("bars") or 0) if isinstance(prev_t, dict) else 0
            loc_bars_h = ((local_idx.get("tech") or {}).get("bars") or 0) if isinstance(local_idx, dict) else 0
            kite_cand_dt = str(kite_bars[-1].get("date") or "").strip()[:10] if kite_bars else ""
            prev_t_dt = str(prev_t.get("lastDate") or "").strip()[:10] if isinstance(prev_t, dict) else ""
            prev_t_src_h = str(prev_t.get("techSource") or "").strip().lower() if isinstance(prev_t, dict) else ""
            loc_t_obj = (local_idx.get("tech") or {}) if isinstance(local_idx, dict) else {}
            loc_t_dt = str(loc_t_obj.get("lastDate") or "")
            loc_t_src_h = str(loc_t_obj.get("techSource") or "").strip().lower()
            kite_date_fresh = (
                _kite_date_ok(kite_cand_dt, prev_t_dt, prev_bars_h, _is_broker_tech_source(prev_t_src_h))
                and _kite_date_ok(kite_cand_dt, loc_t_dt, loc_bars_h, _is_broker_tech_source(loc_t_src_h))
            )
            kite_no_downgrade = (
                _kite_not_same_date_downgrade(len(kite_bars), kite_cand_dt, prev_t, cand_src=broker_src)
                and _kite_not_same_date_downgrade(len(kite_bars), kite_cand_dt, loc_t_obj, cand_src=broker_src)
            )
            kite_bars_ok = bool(kite_bars) and kite_date_fresh and kite_no_downgrade and (len(kite_bars) >= 200 or len(kite_bars) >= max(prev_bars_h, loc_bars_h, len(raw_candles)))
            cache_tech = None
            usd_tech_for_idx = None
            usd_series_for_idx = None
            series = None
            cand_tech = prev_t if isinstance(prev_t, dict) else {}
            kite_used_this = False
            raw_short_quarantined = False
            raw_prev_is_kite = False
            raw_rejected = False
            tech_adopted = False
            adopted_local_tech = False
            if kite_bars_ok:
                candles = ymd.adjust_unadjusted_splits(kite_bars, kite_strict=True) if ymd.has_unadjusted_split_jump(kite_bars, kite_strict=True) else kite_bars
                auth_close = _sf(candles[-1].get("close")) or 0.0
                kite_auth_tech, kite_series = compute_tech_from_candles(candles, auth_close, tier)
                kite_auth_tech["techSource"] = broker_src
                in_band = bool(ltp > 0 and auth_close > 0 and (0.5 * auth_close) <= ltp <= (1.5 * auth_close))
                if local_idx is not None and isinstance(local_idx.get("ltp"), (int, float)) and local_idx["ltp"] > 0:
                    idx_ltp_ref = float(local_idx["ltp"])
                    use_px = idx_ltp_ref if (prefer_local_index or ltp <= 0 or abs(ltp - idx_ltp_ref) / idx_ltp_ref <= 0.03) else ltp
                    cand_tech = sync_tech_with_live_ltp(kite_auth_tech, use_px, allow_52w_stretch=(in_band and use_px != idx_ltp_ref))
                else:
                    cand_tech = sync_tech_with_live_ltp(kite_auth_tech, ltp, allow_52w_stretch=in_band) if ltp > 0 else dict(kite_auth_tech)
                cand_tech["techSource"] = broker_src
                cache_tech = kite_auth_tech
                series = kite_series
                kite_used_this = True
                tech_adopted = True
                tech_updated += 1
            elif local_us_idx is not None and isinstance(local_us_idx.get("tech"), dict):
                scale_fx = resolve_us_fx(h, fresh_fx)
                scaled_t = scale_tech_prices(local_us_idx["tech"], scale_fx, px_hint=ltp)
                idx_ref_inr = (local_us_idx.get("ltp_usd") or _sf(local_us_idx["tech"].get("pivot")) or 0.0) * scale_fx
                if prefer_local_index or ltp <= 0 or (idx_ref_inr > 0 and abs(ltp - idx_ref_inr) / idx_ref_inr <= 0.03):
                    cand_tech = dict(scaled_t)
                else:
                    in_band = bool(idx_ref_inr > 0 and (0.5 * idx_ref_inr) <= ltp <= (1.5 * idx_ref_inr))
                    cand_tech = sync_tech_with_live_ltp(scaled_t, ltp, allow_52w_stretch=in_band)
                if local_us_idx.get("series"):
                    series = _scale_series_prices(local_us_idx["series"], scale_fx)
                adopted_local_tech = True
                tech_adopted = True
                tech_updated += 1
            elif local_idx is not None and isinstance(local_idx.get("tech"), dict):
                idx_tech = local_idx["tech"]
                loc_bars_cur = int(idx_tech.get("bars") or 0)
                loc_dt_cur = str(idx_tech.get("lastDate") or "")
                loc_src_cur = str(idx_tech.get("techSource") or "").strip().lower()
                loc_kite_expired = ci.is_kite_expired_for_fallback(prev_t_dt, loc_dt_cur, loc_bars_cur)
                if isinstance(prev_t, dict) and _is_broker_tech_source(prev_t_src_h) and prev_bars_h >= 200 and (
                    (not _is_broker_tech_source(loc_src_cur) and not loc_kite_expired)
                    or not _kite_date_ok(loc_dt_cur, prev_t_dt, prev_bars_h, True)
                    or not _kite_not_same_date_downgrade(loc_bars_cur, loc_dt_cur, prev_t, cand_src=loc_src_cur)
                ):
                    cand_tech = sync_tech_with_live_ltp(prev_t, ltp, allow_52w_stretch=False) if ltp > 0 else dict(prev_t)
                    cand_tech["techSource"] = prev_t_src_h
                else:
                    idx_ref = local_idx.get("ltp") or _sf(idx_tech.get("pivot")) or 0.0
                    if prefer_local_index or ltp <= 0 or (idx_ref > 0 and abs(ltp - idx_ref) / idx_ref <= 0.03):
                        cand_tech = dict(idx_tech)
                    else:
                        in_band = bool(idx_ref > 0 and (0.5 * idx_ref) <= ltp <= (1.5 * idx_ref))
                        cand_tech = sync_tech_with_live_ltp(idx_tech, ltp, allow_52w_stretch=in_band)
                    if local_idx.get("series"):
                        series = local_idx["series"]
                    adopted_local_tech = True
                    tech_adopted = True
                    tech_updated += 1
            elif raw_candles:
                raw_prev_is_kite = mkt == "IN" and isinstance(prev_t, dict) and _is_broker_tech_source(prev_t_src_h)
                raw_dt = str(raw_candles[-1].get("date") or "").strip()[:10]
                raw_bars = len(raw_candles)
                raw_newer_full = raw_bars >= 200 and bool(raw_dt and (not prev_t_dt or raw_dt > prev_t_dt))
                raw_rejected = (
                    isinstance(prev_t, dict)
                    and prev_bars_h > 0
                    and (
                        not _kite_date_ok(raw_dt, prev_t_dt, prev_bars_h, raw_prev_is_kite)
                        or (raw_bars < prev_bars_h and not raw_newer_full)
                    )
                )
                raw_kite_expired = ci.is_kite_expired_for_fallback(prev_t_dt, raw_dt, raw_bars)
                if (raw_prev_is_kite and prev_bars_h >= 200 and not raw_kite_expired) or raw_rejected:
                    if raw_rejected and not (raw_prev_is_kite and prev_bars_h >= 200) and prev_bars_h >= 150 and raw_bars < 50:
                        raw_short_quarantined = True
                    # Preserve official Kite/INDmoney split-adjusted 1D technicals (>=200 bars) unless >14 days stale
                    cand_tech = sync_tech_with_live_ltp(prev_t, ltp, allow_52w_stretch=False) if ltp > 0 else dict(prev_t)
                    if raw_prev_is_kite:
                        cand_tech["techSource"] = prev_t_src_h
                else:
                    candles = ymd.adjust_unadjusted_splits(raw_candles) if (mkt == "IN" and ymd.has_unadjusted_split_jump(raw_candles)) else raw_candles
                    if mkt == "US":
                        scale_fx = resolve_us_fx(h, fresh_fx)
                        usd_auth = _sf(raw_candles[-1].get("close")) or 0.0
                        usd_tech_for_idx, usd_series_for_idx = compute_tech_from_candles(raw_candles, usd_auth, tier)
                        candles = [
                            {
                                **b,
                                "open": round(b["open"] * scale_fx, 4), "high": round(b["high"] * scale_fx, 4),
                                "low": round(b["low"] * scale_fx, 4), "close": round(b["close"] * scale_fx, 4),
                            }
                            for b in raw_candles
                        ]
                    auth_close = _sf(candles[-1].get("close")) or 0.0
                    cand_tech, series = compute_tech_from_candles(candles, ltp if ltp > 0 else auth_close, tier)
                    if write_shared_cache and auth_close > 0:
                        cache_tech, _ = compute_tech_from_candles(candles, auth_close, tier)
                    tech_adopted = True
                    tech_updated += 1
            elif isinstance(prev_t, dict) and ltp > 0:
                cand_tech = sync_tech_with_live_ltp(prev_t, ltp, allow_52w_stretch=False)

            prev_f_src = (prev_f.get("_typed") or {}).get("fundSource") if isinstance(prev_f, dict) else ""
            loc_fund_obj = (local_us_idx.get("fundamentals") if mkt == "US" and local_us_idx else (local_idx.get("fundamentals") if local_idx else None))
            loc_typed = (loc_fund_obj.get("_typed") or {}) if isinstance(loc_fund_obj, dict) else {}
            loc_f_src = loc_typed.get("fundSource") or ""
            loc_extra_flags = [
                fl for fl in (loc_typed.get("flags") or [])
                if fl == "NASDAQ_FALLBACK" or (str(fl).startswith("QUARANTINED_") and (not kite_used_this or fl != "QUARANTINED_SHORT_SERIES"))
            ]
            if raw_short_quarantined and "QUARANTINED_SHORT_SERIES" not in loc_extra_flags:
                loc_extra_flags.append("QUARANTINED_SHORT_SERIES")
            is_etf_next = _is_etf_item(tier, next_fund)
            if is_etf_next:
                f_src = "etf"
            elif mkt == "US":
                f_src = loc_f_src if loc_f_src in ("yahoo", "nasdaq") else (prev_f_src if prev_f_src in ("yahoo", "nasdaq") else "yahoo")
            else:
                f_src = "screener" if sc_map.get(sym) else (loc_f_src or prev_f_src or "tickertape")
            cand_t_src_eff = str(cand_tech.get("techSource") or "").strip().lower() if isinstance(cand_tech, dict) else ""
            t_src = "yahoo" if mkt == "US" else (
                broker_src if kite_used_this else (cand_t_src_eff if (mkt == "IN" and _is_broker_tech_source(cand_t_src_eff)) else "bhavcopy")
            )
            if not tech_adopted:
                if mkt == "IN" and _is_broker_tech_source(prev_t_src_h):
                    t_src = prev_t_src_h
                else:
                    prev_typed_h = prev_f.get("_typed") if (isinstance(prev_f, dict) and isinstance(prev_f.get("_typed"), dict)) else {}
                    t_src = str(prev_typed_h.get("techSource") or "")
            elif adopted_local_tech and not (mkt == "IN" and _is_broker_tech_source(cand_t_src_eff)) and "techSource" in loc_typed:
                t_src = str(loc_typed.get("techSource") or "")
            clean_f, safe_t, h_q_flags = _apply_quarantine_and_stamp(
                prev_f, prev_t, next_fund, cand_tech, tier=tier, fund_source=f_src, tech_source=t_src, extra_flags=loc_extra_flags, market=mkt
            )
            tech_quarantined = "QUARANTINED_SHORT_SERIES" in h_q_flags
            is_etf_clean = _is_etf_item(tier, clean_f)
            if not tech_quarantined:
                if series:
                    charts_to_save[sym] = (mkt, series)
                if kite_used_this:
                    kite_used_syms[sym] = broker_src
                    holding_kite_used_syms[sym] = broker_src
                    if is_admin and not is_etf_clean:
                        kite_official_sync[sym] = {"tech": cache_tech, "series": series, "tier": tier, "sector": sector, "tech_source": broker_src}
            else:
                series = None
                cache_tech = None
                usd_tech_for_idx = None
                usd_series_for_idx = None

            h["fundamentals"] = clean_f
            h["tech"] = safe_t

            f_sc, t_sc, tot_sc, sig, fund_sub, reason = metrics.score_stock(
                {"sym": sym, "market": mkt, "tier": tier, "sector": sector, "name": name}, safe_t, clean_f
            )
            h["fundScore"] = f_sc
            h["techScore"] = t_sc
            h["score"] = tot_sc
            h["signal"] = sig
            h["signalReason"] = reason
            h["scoreBreakdown"] = build_score_breakdown(f_sc, t_sc, tot_sc, fund_sub, safe_t)

            h_out_typed = clean_f.get("_typed") if isinstance(clean_f.get("_typed"), dict) else {}
            eff_f_src = str(h_out_typed.get("fundSource") or "") if "fundSource" in h_out_typed else f_src
            if write_shared_cache and not is_etf_clean:
                if mkt == "IN" and (sc_map.get(sym) or tt_map.get(sym) or (sym.endswith("-BE") and tt_map.get(sym[:-3])) or cache_tech is not None):
                    in_index_sync[sym] = {
                        "fundamentals": clean_f, "fund_source": eff_f_src,
                        "tech": cache_tech if series else None,
                        "series": series, "tier": tier, "sector": sector,
                    }
                elif mkt == "US" and (yf_map.get((mkt, sym)) or usd_tech_for_idx is not None):
                    us_index_sync[sym] = {
                        "fundamentals": clean_f, "fund_source": eff_f_src,
                        "usd_tech": usd_tech_for_idx, "usd_series": usd_series_for_idx,
                        "tier": tier, "sector": sector,
                    }

            if write_shared_cache and cache_tech is not None:
                cf_sc, ct_sc, ctot_sc, csig, cfund_sub, creason = metrics.score_stock(
                    {"sym": sym, "market": mkt, "tier": tier, "sector": sector, "name": name}, cache_tech, clean_f
                )
                cache_sym = bare_us if mkt == "US" else sym
                cache_to_save[f"{mkt}:{cache_sym}"] = {
                    "tier": tier, "sector": sector, "isPsu": bool(h.get("isPsu", False)),
                    "usdInr": round(resolve_us_fx(h, fresh_fx), 4) if mkt == "US" else None,
                    "fundamentals": clean_f, "tech": cache_tech,
                    "fundScore": cf_sc, "techScore": ct_sc, "score": ctot_sc,
                    "signal": csig, "signalReason": creason,
                    "scoreBreakdown": build_score_breakdown(cf_sc, ct_sc, ctot_sc, cfund_sub, cache_tech),
                    "series": series,
                }

        # Watchlist refresh (inspect ALL statuses when protecting colliding opposite-market charts)
        all_wl = conn.execute("SELECT sym, market, status, data_json FROM watchlist_items WHERE sub = ?", (sub,)).fetchall()
        wl_in_syms = {str(r["sym"] or "").upper() for r in all_wl if r["market"] == "IN"}
        wl_us_syms = {
            (str(r["sym"] or "").upper()[:-3] if str(r["sym"] or "").upper().endswith(".US") else str(r["sym"] or "").upper())
            for r in all_wl if r["market"] == "US"
        }
        for r in all_wl:
            if r["status"] != "ready":
                continue
            it = db._safe_json(r["data_json"], None)
            if not isinstance(it, dict) or not it.get("sym"):
                continue
            sym = it["sym"]
            mkt = it.get("market") or ("US" if str(it.get("exch") or "").upper() in db.US_EXCH else "IN")
            if (mkt, sym) not in wl_scoped_keys:
                continue
            tier = it.get("tier") or "B"
            sector = it.get("sector") or "Other"
            name = it.get("name") or sym
            ltp = _sf(it.get("ltp")) or 0.0
            prev_wf, prev_wt = it.get("fundamentals"), it.get("tech")
            is_etf_w = _is_etf_item(tier, prev_wf)
            local_wl_idx = (local_in_index.get(sym) or (local_in_index.get(sym[:-3]) if sym.endswith("-BE") else None)) if mkt == "IN" else None
            bare_wl_us = sym[:-3] if (mkt == "US" and sym.endswith(".US")) else sym
            local_wl_us_idx = local_us_index.get(bare_wl_us) if mkt == "US" else None
            if mkt == "US":
                next_wf = _merge_local_index_fund(prev_wf, local_wl_us_idx.get("fundamentals"), name, tier) if (local_wl_us_idx is not None and not is_etf_w) else _merge_us_fundamentals(sym, name, sector, tier, prev_wf, yf_map.get((mkt, sym)))
            elif local_wl_idx is not None and not is_etf_w:
                next_wf = _merge_local_index_fund(prev_wf, local_wl_idx.get("fundamentals"), name, tier)
            else:
                tt_row = tt_map.get(sym) or tt_map.get(sym.replace("-BE", ""))
                next_wf = _merge_in_fundamentals(sym, name, sector, tier, prev_wf, tt_row, yf_map.get((mkt, sym)), sc_map.get(sym))

            kite_wl_bars = _get_kite_bars(kite_daily, sym) if mkt == "IN" else []
            broker_wl_src = _resolve_broker_source(broker_daily_sources, sym)
            raw_c = candles_map.get((mkt, sym)) or []
            prev_wb = (prev_wt.get("bars") or 0) if isinstance(prev_wt, dict) else 0
            loc_wb = ((local_wl_idx.get("tech") or {}).get("bars") or 0) if isinstance(local_wl_idx, dict) else 0
            kite_wl_dt = str(kite_wl_bars[-1].get("date") or "").strip()[:10] if kite_wl_bars else ""
            prev_wt_dt = str(prev_wt.get("lastDate") or "").strip()[:10] if isinstance(prev_wt, dict) else ""
            prev_wt_src = str(prev_wt.get("techSource") or "").strip().lower() if isinstance(prev_wt, dict) else ""
            loc_wt_obj = (local_wl_idx.get("tech") or {}) if isinstance(local_wl_idx, dict) else {}
            loc_wt_dt = str(loc_wt_obj.get("lastDate") or "")
            loc_wt_src = str(loc_wt_obj.get("techSource") or "").strip().lower()
            kite_wl_fresh = (
                _kite_date_ok(kite_wl_dt, prev_wt_dt, prev_wb, _is_broker_tech_source(prev_wt_src))
                and _kite_date_ok(kite_wl_dt, loc_wt_dt, loc_wb, _is_broker_tech_source(loc_wt_src))
            )
            kite_wl_no_downgrade = (
                _kite_not_same_date_downgrade(len(kite_wl_bars), kite_wl_dt, prev_wt, cand_src=broker_wl_src)
                and _kite_not_same_date_downgrade(len(kite_wl_bars), kite_wl_dt, loc_wt_obj, cand_src=broker_wl_src)
            )
            kite_wl_ok = bool(kite_wl_bars) and kite_wl_fresh and kite_wl_no_downgrade and (len(kite_wl_bars) >= 200 or len(kite_wl_bars) >= max(prev_wb, loc_wb, len(raw_c)))
            cand_wt = prev_wt if isinstance(prev_wt, dict) else {}
            wl_ser = None
            kite_wl_used = False
            raw_w_short_quarantined = False
            raw_w_prev_is_kite = False
            raw_w_rejected = False
            wl_tech_adopted = False
            wl_adopted_local_tech = False
            if kite_wl_ok:
                c_use = ymd.adjust_unadjusted_splits(kite_wl_bars, kite_strict=True) if ymd.has_unadjusted_split_jump(kite_wl_bars, kite_strict=True) else kite_wl_bars
                auth_c = _sf(c_use[-1].get("close")) or 0.0
                wl_auth_tech, wl_ser = compute_tech_from_candles(c_use, auth_c, tier)
                wl_auth_tech["techSource"] = broker_wl_src
                in_band = bool(ltp > 0 and auth_c > 0 and (0.5 * auth_c) <= ltp <= (1.5 * auth_c))
                cand_wt = sync_tech_with_live_ltp(wl_auth_tech, ltp, allow_52w_stretch=in_band) if ltp > 0 else dict(wl_auth_tech)
                cand_wt["techSource"] = broker_wl_src
                kite_wl_used = True
                wl_tech_adopted = True
            elif local_wl_us_idx is not None and isinstance(local_wl_us_idx.get("tech"), dict):
                scale_fx = resolve_us_fx(it, fresh_fx)
                scaled_t = scale_tech_prices(local_wl_us_idx["tech"], scale_fx, px_hint=ltp)
                idx_ref_inr = (local_wl_us_idx.get("ltp_usd") or _sf(local_wl_us_idx["tech"].get("pivot")) or 0.0) * scale_fx
                in_band = bool(ltp > 0 and idx_ref_inr > 0 and (0.5 * idx_ref_inr) <= ltp <= (1.5 * idx_ref_inr))
                cand_wt = sync_tech_with_live_ltp(scaled_t, ltp, allow_52w_stretch=in_band) if ltp > 0 else dict(scaled_t)
                wl_ser = _scale_series_prices(local_wl_us_idx.get("series"), scale_fx) if local_wl_us_idx.get("series") else None
                wl_adopted_local_tech = True
                wl_tech_adopted = True
            elif local_wl_idx is not None and isinstance(local_wl_idx.get("tech"), dict):
                idx_tech = local_wl_idx["tech"]
                loc_wb_cur = int(idx_tech.get("bars") or 0)
                loc_wdt_cur = str(idx_tech.get("lastDate") or "")
                loc_wsrc_cur = str(idx_tech.get("techSource") or "").strip().lower()
                loc_w_kite_expired = ci.is_kite_expired_for_fallback(prev_wt_dt, loc_wdt_cur, loc_wb_cur)
                if isinstance(prev_wt, dict) and _is_broker_tech_source(prev_wt_src) and prev_wb >= 200 and (
                    (not _is_broker_tech_source(loc_wsrc_cur) and not loc_w_kite_expired)
                    or not _kite_date_ok(loc_wdt_cur, prev_wt_dt, prev_wb, True)
                    or not _kite_not_same_date_downgrade(loc_wb_cur, loc_wdt_cur, prev_wt, cand_src=loc_wsrc_cur)
                ):
                    cand_wt = sync_tech_with_live_ltp(prev_wt, ltp, allow_52w_stretch=False) if ltp > 0 else dict(prev_wt)
                    cand_wt["techSource"] = prev_wt_src
                    wl_ser = None
                else:
                    idx_ref = local_wl_idx.get("ltp") or _sf(idx_tech.get("pivot")) or 0.0
                    in_band = bool(ltp > 0 and idx_ref > 0 and (0.5 * idx_ref) <= ltp <= (1.5 * idx_ref))
                    cand_wt = sync_tech_with_live_ltp(idx_tech, ltp, allow_52w_stretch=in_band) if ltp > 0 else dict(idx_tech)
                    wl_ser = local_wl_idx.get("series")
                    wl_adopted_local_tech = True
                    wl_tech_adopted = True
            elif raw_c:
                raw_w_prev_is_kite = mkt == "IN" and isinstance(prev_wt, dict) and _is_broker_tech_source(prev_wt_src)
                raw_w_dt = str(raw_c[-1].get("date") or "").strip()[:10]
                raw_w_bars = len(raw_c)
                raw_w_newer_full = raw_w_bars >= 200 and bool(raw_w_dt and (not prev_wt_dt or raw_w_dt > prev_wt_dt))
                raw_w_rejected = (
                    isinstance(prev_wt, dict)
                    and prev_wb > 0
                    and (
                        not _kite_date_ok(raw_w_dt, prev_wt_dt, prev_wb, raw_w_prev_is_kite)
                        or (raw_w_bars < prev_wb and not raw_w_newer_full)
                    )
                )
                raw_w_kite_expired = ci.is_kite_expired_for_fallback(prev_wt_dt, raw_w_dt, raw_w_bars)
                if (raw_w_prev_is_kite and prev_wb >= 200 and not raw_w_kite_expired) or raw_w_rejected:
                    if raw_w_rejected and not (raw_w_prev_is_kite and prev_wb >= 200) and prev_wb >= 150 and raw_w_bars < 50:
                        raw_w_short_quarantined = True
                    cand_wt = sync_tech_with_live_ltp(prev_wt, ltp, allow_52w_stretch=False) if ltp > 0 else dict(prev_wt)
                    if raw_w_prev_is_kite:
                        cand_wt["techSource"] = prev_wt_src
                    wl_ser = None
                else:
                    c_use = ymd.adjust_unadjusted_splits(raw_c) if (mkt == "IN" and ymd.has_unadjusted_split_jump(raw_c)) else raw_c
                    if mkt == "US":
                        scale_fx = resolve_us_fx(it, fresh_fx)
                        c_use = [
                            {
                                **b,
                                "open": round(b["open"] * scale_fx, 4), "high": round(b["high"] * scale_fx, 4),
                                "low": round(b["low"] * scale_fx, 4), "close": round(b["close"] * scale_fx, 4),
                            }
                            for b in raw_c
                        ]
                    auth_c = _sf(c_use[-1].get("close")) or 0.0
                    cand_wt, wl_ser = compute_tech_from_candles(c_use, ltp if ltp > 0 else auth_c, tier)
                    wl_tech_adopted = True
            elif isinstance(prev_wt, dict) and ltp > 0:
                cand_wt = sync_tech_with_live_ltp(prev_wt, ltp, allow_52w_stretch=False)

            prev_wf_src = (prev_wf.get("_typed") or {}).get("fundSource") if isinstance(prev_wf, dict) else ""
            loc_wl_fund = (local_wl_us_idx.get("fundamentals") if mkt == "US" and local_wl_us_idx else (local_wl_idx.get("fundamentals") if local_wl_idx else None))
            loc_wl_typed = (loc_wl_fund.get("_typed") or {}) if isinstance(loc_wl_fund, dict) else {}
            loc_wl_f_src = loc_wl_typed.get("fundSource") or ""
            loc_wl_flags = [fl for fl in (loc_wl_typed.get("flags") or []) if fl == "NASDAQ_FALLBACK"]
            if raw_w_short_quarantined and "QUARANTINED_SHORT_SERIES" not in loc_wl_flags:
                loc_wl_flags.append("QUARANTINED_SHORT_SERIES")
            if _is_etf_item(tier, next_wf):
                wf_src = "etf"
            elif mkt == "US":
                wf_src = loc_wl_f_src if loc_wl_f_src in ("yahoo", "nasdaq") else (prev_wf_src if prev_wf_src in ("yahoo", "nasdaq") else "yahoo")
            else:
                wf_src = "screener" if sc_map.get(sym) else (loc_wl_f_src or prev_wf_src or "tickertape")
            cand_wt_src_eff = str(cand_wt.get("techSource") or "").strip().lower() if isinstance(cand_wt, dict) else ""
            wt_src = "yahoo" if mkt == "US" else (
                broker_wl_src if kite_wl_used else (cand_wt_src_eff if (mkt == "IN" and _is_broker_tech_source(cand_wt_src_eff)) else "bhavcopy")
            )
            if not wl_tech_adopted:
                if mkt == "IN" and _is_broker_tech_source(prev_wt_src):
                    wt_src = prev_wt_src
                else:
                    prev_typed_w = prev_wf.get("_typed") if (isinstance(prev_wf, dict) and isinstance(prev_wf.get("_typed"), dict)) else {}
                    wt_src = str(prev_typed_w.get("techSource") or "")
            elif wl_adopted_local_tech and not (mkt == "IN" and _is_broker_tech_source(cand_wt_src_eff)) and "techSource" in loc_wl_typed:
                wt_src = str(loc_wl_typed.get("techSource") or "")
            clean_wf, safe_wt, w_q_flags = _apply_quarantine_and_stamp(
                prev_wf, prev_wt, next_wf, cand_wt, tier=tier, fund_source=wf_src, tech_source=wt_src, extra_flags=loc_wl_flags, market=mkt
            )
            if "QUARANTINED_SHORT_SERIES" not in w_q_flags:
                if kite_wl_used:
                    kite_used_syms[sym] = broker_wl_src
                bare_wl = sym[:-3] if (mkt == "US" and sym.endswith(".US")) else sym
                if wl_ser and (mkt, bare_wl) not in held_mkt_syms:
                    if mkt == "US" and not sym.endswith(".US") and (bare_wl in held_in_syms or bare_wl in wl_in_syms):
                        chart_key = f"{bare_wl}.US"
                    elif mkt == "IN" and (bare_wl in held_bare_us_syms or bare_wl in wl_us_syms):
                        chart_key = f"{bare_wl}.IN"
                    else:
                        chart_key = sym
                    charts_to_save[chart_key] = (mkt, wl_ser)
            it["fundamentals"] = clean_wf
            it["tech"] = safe_wt
            wf, wt, wtot, wsig, wfsub, wreason = metrics.score_stock(
                {"sym": sym, "market": mkt, "tier": tier, "sector": sector, "name": name}, safe_wt, clean_wf
            )
            it["fundScore"] = wf
            it["techScore"] = wt
            it["score"] = wtot
            it["signal"] = wsig
            it["signalReason"] = wreason
            it["scoreBreakdown"] = build_score_breakdown(wf, wt, wtot, wfsub, safe_wt)
            conn.execute(
                "UPDATE watchlist_items SET data_json = ?, updated_at = ? WHERE sub = ? AND sym = ? AND market = ?",
                (db.safe_json_dumps(it), now, sub, r["sym"], r["market"]),
            )
            watchlist_updated += 1

        if fresh_port and fresh_holdings:
            sig_counts = {k: 0 for k in ("Strong Buy", "Buy", "Hold", "Sell", "Strong Sell")}
            for h in fresh_holdings:
                if h.get("signal") in sig_counts:
                    sig_counts[h["signal"]] += 1
            if isinstance(fresh_port.get("summary"), dict):
                fresh_port["summary"]["signalCounts"] = sig_counts
            db.save_portfolio(conn, sub, fresh_port)
        if charts_to_save:
            conn.executemany(
                """INSERT INTO user_charts (sub, sym, market, series_json) VALUES (?, ?, ?, ?)
                   ON CONFLICT(sub, sym) DO UPDATE SET market = excluded.market, series_json = excluded.series_json""",
                [(sub, s, mkt_c, db.safe_json_dumps(ser, separators=(",", ":"))) for s, (mkt_c, ser) in charts_to_save.items()],
            )
        db.reconcile_user_charts(conn, sub)
        if write_shared_cache and cache_to_save:
            safe_cache_rows = []
            for ck, cv in cache_to_save.items():
                ex_row = conn.execute("SELECT data_json FROM enrichment_cache WHERE cache_key = ?", (ck,)).fetchone()
                ex_obj = db._safe_json(ex_row["data_json"], None) if ex_row else None
                if ci.should_write_enrichment_cache(ex_obj, cv, is_in_market=ck.startswith("IN:")):
                    safe_cache_rows.append((ck, db.safe_json_dumps(cv, separators=(",", ":")), now))
            if safe_cache_rows:
                conn.executemany(
                    """INSERT INTO enrichment_cache (cache_key, data_json, updated_at) VALUES (?, ?, ?)
                       ON CONFLICT(cache_key) DO UPDATE SET data_json = excluded.data_json, updated_at = excluded.updated_at""",
                    safe_cache_rows,
                )
        in_idx_synced, us_idx_synced, prop_idx_canon = (
            _propagate_to_index_tables(conn, in_index_sync, us_index_sync, now) if write_shared_cache else (0, 0, [])
        )
        kite_extra_canon = []
        if allow_canonical_writes and not write_shared_cache and is_admin and kite_official_sync:
            k_cnt, kite_extra_canon = _sync_kite_official_to_index(conn, kite_official_sync, now)
            in_idx_synced += k_cnt

        if allow_canonical_writes and (fresh_holdings or kite_extra_canon or prop_idx_canon) and (write_shared_cache or is_admin):
            canon_by_key = {}
            for rec in _build_canonical_records_for_holdings(
                conn, fresh_holdings, scoped_keys, holding_kite_used_syms, sc_map, fresh_fx, now, write_shared_cache
            ):
                canon_by_key[(rec["market"], rec["sym"])] = rec
            # Authoritative propagated index_stocks/us_index_stocks rows win over holding-derived duplicates
            for rec in prop_idx_canon:
                canon_by_key[(rec["market"], rec["sym"])] = rec
            for rec in kite_extra_canon:
                canon_by_key[(rec["market"], rec["sym"])] = rec
            if canon_by_key:
                ci.upsert_canonical_records(conn, list(canon_by_key.values()), now=now)

    return {
        "ok": True, "market": mkt_scope, "holdingsTotal": len(fresh_holdings),
        "techUpdated": tech_updated, "fundUpdated": fund_updated,
        "screenerTiebreaks": len(sc_map), "kiteDailyUsed": len(kite_used_syms),
        "brokerTechSources": {
            "kite": sum(1 for v in kite_used_syms.values() if v == "kite"),
            "indmoney": sum(1 for v in kite_used_syms.values() if v == "indmoney"),
        },
        "watchlistUpdated": watchlist_updated, "indexStocksSynced": in_idx_synced + us_idx_synced,
        "chartsSaved": len(charts_to_save), "fxUsed": fresh_fx,
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--user-sub", default="", help="User sub to refresh (defaults to all users with holdings/watchlist)")
    ap.add_argument("--market", default="ALL", choices=("ALL", "IN", "US"), help="Market scope to refresh (ALL, IN, US)")
    ap.add_argument("--no-shared-cache", action="store_true", help="Do not write to shared global enrichment_cache or index tables")
    ap.add_argument("--no-user-propagation", action="store_true", help="Never propagate user holdings/watchlists to shared index tables or enrichment_cache")
    ap.add_argument("--max-symbols", type=int, default=0, help="Optional joint cap on holdings + watchlist symbols refreshed per user (0 = unlimited)")
    ap.add_argument("--kite-daily-file", default="", help="Optional JSON map of SYM -> Kite Connect official split-adjusted daily candles")
    ap.add_argument("--db", default="", help="Optional DB path")
    args = ap.parse_args()

    conn = db.get_conn(args.db or None)
    try:
        max_syms = max(0, int(args.max_symbols or 0))
        req_sub = clean_sub(args.user_sub)
        if req_sub:
            subs = [req_sub]
        else:
            subs = [
                r["sub"]
                for r in conn.execute(
                    """SELECT DISTINCT sub FROM holdings
                       UNION
                       SELECT DISTINCT sub FROM watchlist_items WHERE status = 'ready'"""
                ).fetchall()
            ]

        single_non_admin = bool(
            req_sub and (args.no_shared_cache or args.no_user_propagation or not _is_admin_sub(conn, req_sub))
        )

        shared_feeds = {}
        kite_daily_map = _load_kite_daily_file(args.kite_daily_file)
        broker_daily_sources = _load_broker_daily_sources(args.kite_daily_file)
        if kite_daily_map:
            shared_feeds["kite_daily_candles"] = kite_daily_map
        if broker_daily_sources:
            shared_feeds["kite_daily_sources"] = broker_daily_sources
        try:
            do_in = args.market in ("ALL", "IN")
            if do_in and subs and not single_non_admin:
                all_in_syms = set()
                for s in subs:
                    c_sub = _collect_user_symbols(conn, s, market=args.market, max_symbols=max_syms)
                    all_in_syms.update(c_sub["in_syms"])
                if all_in_syms and (args.no_user_propagation or args.no_shared_cache):
                    indexed_in = set()
                    for ir in conn.execute("SELECT sym, tech_json FROM index_stocks").fetchall():
                        it_obj = db._safe_json(ir["tech_json"], {})
                        if isinstance(it_obj, dict) and (it_obj.get("bars") or 0) > 0:
                            isym = str(ir["sym"] or "").upper()
                            if isym:
                                indexed_in.add(isym)
                                indexed_in.add(f"{isym}-BE")
                    all_in_syms -= indexed_in
                if all_in_syms:
                    shared_feeds["tt_map"] = sni.fetch_tickertape_snapshot(max_stocks=5000, timeout=20)
                    shared_feeds["has_tt"] = True
                    bhav_needed = {s for s in all_in_syms if len(_get_kite_bars(kite_daily_map, s) or []) < 200}
                    if bhav_needed:
                        bhav_c, _, _ = sni.fetch_bhavcopy_history(bhav_needed, calendar_days=375, max_workers=14)
                        shared_feeds["bhav_candles"] = bhav_c
                    else:
                        shared_feeds["bhav_candles"] = {}
                    shared_feeds["has_bhav"] = True

            # Process admin accounts first so shared index tables & market_instruments update before non-admin reads
            subs.sort(key=lambda s: (0 if _is_admin_sub(conn, s) else 1, s))
            results = {}
            for s in subs:
                can_write_shared = (not args.no_shared_cache) and (not args.no_user_propagation) and _is_admin_sub(conn, s)
                results[s] = refresh_user_holdings(
                    conn,
                    s,
                    market=args.market,
                    write_shared_cache=can_write_shared,
                    max_symbols=max_syms,
                    allow_user_propagation=not args.no_user_propagation,
                    shared_feeds=shared_feeds,
                    prefer_local_index=not can_write_shared,
                    allow_canonical_writes=not args.no_shared_cache,
                )
            print(db.safe_json_dumps({"ok": True, "market": args.market, "results": results}))
        finally:
            if shared_feeds.get("yahoo_sess") is not None:
                try:
                    shared_feeds["yahoo_sess"].close()
                except Exception:
                    pass
                shared_feeds["yahoo_sess"] = None
    finally:
        conn.close()


if __name__ == "__main__":
    main()
