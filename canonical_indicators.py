#!/usr/bin/env python3
"""Canonical single-source-of-truth instrument store, typed indicator schema, and bad-data quarantine guard."""
import datetime
import math

import db
import metrics
from portfolio_enrichment import derive_implied_us_fx, scale_series_prices, scale_tech_prices, sync_tech_with_live_ltp

CORE_FUND_KEYS = ("pe", "pb", "roe", "roce", "opm", "npm", "revGrowth", "patGrowth", "de")
ALL_FUND_RATIO_KEYS = ("pe", "pb", "roe", "roce", "de", "divYield", "opm", "npm", "promoter", "revGrowth", "patGrowth", "mcap")

QUALITY_FLAG_LABELS = {
    "PE_DISTORTED": "One-off gain distorted P/E — earnings-derived ratios & DCF EPS guarded",
    "LOSS_MAKER": "Loss-making TTM earnings — positive PAT growth & earnings ratios guarded",
    "ETF_BASELINE": "ETF neutral 30/60 fundamental baseline — equity ratios not applicable",
    "NEG_EQUITY": "Negative shareholder equity / book value — ROE & D/E guarded",
    "NASDAQ_FALLBACK": "Core GAAP fundamentals sourced via Nasdaq Financials fallback",
    "HIGH_PAYOUT": "Implied dividend payout exceeds 200% of trailing earnings",
    "PE_PB_ROE_OUTLIER": "Headline P/E diverges >3x from P/B ÷ ROE identity (review cyclical/one-off items)",
    "QUARANTINED_NA_WIPEOUT": "Upstream N/A wipeout quarantined — preserved last verified fundamentals",
    "QUARANTINED_SHORT_SERIES": "Upstream short OHLCV series quarantined — preserved last verified technicals",
    "QUARANTINED_IMPOSSIBLE_BOUNDS": "Upstream ratio exceeded physical bounds (OPM >100%, Div Yield >40%, Promoter >100%) — quarantined",
    "QUARANTINED_SCALE_JUMP": "Upstream multi-ratio >=5x scale shift without matching price move — preserved last verified fundamentals",
}

IMPOSSIBLE_BOUNDS = {
    "opm": (-10000.0, 100.0),
    "divYield": (0.0, 40.0),
    "promoter": (0.0, 100.0),
}
SCALE_JUMP_KEYS = ("pe", "pb", "roe", "roce", "opm", "divYield")
GOV_CAPPED_SYMS = frozenset({"MISHTANN", "TTML", "ASIANTILES", "MOREPENLAB-BE", "GOLDBEES"})
KITE_STALE_FALLBACK_DAYS = 14
BROKER_TECH_SOURCES = frozenset({"kite", "indmoney"})


def is_kite_expired_for_fallback(prev_dt, cand_dt, cand_bars):
    """Allow full (>=200-bar) Bhavcopy to unfreeze a Kite row ONLY if Kite is >14 calendar days behind."""
    if int(_safe_num(cand_bars, 0)) < 200 or not prev_dt or not cand_dt:
        return False
    p_iso = str(prev_dt).strip()[:10]
    c_iso = str(cand_dt).strip()[:10]
    if not p_iso or not c_iso or c_iso <= p_iso:
        return False
    try:
        d0 = datetime.date.fromisoformat(p_iso)
        d1 = datetime.date.fromisoformat(c_iso)
        return (d1 - d0).days > KITE_STALE_FALLBACK_DAYS
    except ValueError:
        return False


def expected_signal(score, is_etf=False):
    if is_etf:
        if score >= 60:
            return "Buy"
        if score >= 46:
            return "Hold"
        if score >= 32:
            return "Sell"
        return "Strong Sell"
    if score >= 74:
        return "Strong Buy"
    if score >= 60:
        return "Buy"
    if score >= 46:
        return "Hold"
    if score >= 32:
        return "Sell"
    return "Strong Sell"


def utc_now_iso():
    return db.utc_now_iso()


def normalize_canonical_sym(sym, market="IN"):
    s = str(sym or "").strip().upper()
    if s.endswith(".US"):
        s = s[:-3]
    elif s.endswith((".IN", ".NS", ".BO")):
        s = s[:-3]
    return s


def _is_missing_text(val):
    if val is None or isinstance(val, bool):
        return True
    s = str(val).strip()
    return (not s) or s in ("-", "—", "N/A", "NA", "None", "null")


def _count_populated_core(fund):
    if not isinstance(fund, dict):
        return 0
    cnt = 0
    for k in CORE_FUND_KEYS:
        v = fund.get(k)
        if not _is_missing_text(v):
            cnt += 1
    return cnt


def _typed_entry(raw_val, key, *, is_etf=False, is_neg_pe=False, is_distorted_pe=False):
    if is_etf:
        if key == "divYield":
            num = metrics.parse_num(raw_val)
            return {"val": num, "status": "ok" if num is not None else "etf"}
        return {"val": None, "status": "etf"}
    if _is_missing_text(raw_val):
        return {"val": None, "status": "na"}
    txt = str(raw_val).strip()
    low = txt.lower()
    num = metrics.parse_num(txt)

    if key == "pe":
        if "etf" in low:
            return {"val": None, "status": "etf"}
        if "neg" in low or "loss" in low or (num is not None and num <= 0):
            return {"val": None, "status": "loss"}
        if "*" in txt:
            return {"val": num, "status": "distorted"}
        return {"val": num, "status": "ok" if (num is not None and num > 0) else "na"}

    if key == "pb":
        if "etf" in low:
            return {"val": None, "status": "etf"}
        if "neg" in low or (num is not None and num <= 0):
            return {"val": None, "status": "negative"}
        return {"val": num, "status": "ok" if (num is not None and num > 0) else "na"}

    if key == "de":
        if "bank" in low:
            return {"val": None, "status": "bank"}
        if "neg" in low or (num is not None and num < 0):
            return {"val": None, "status": "negative"}
        if "nbfc" in low:
            return {"val": num, "status": "nbfc"}
        return {"val": num, "status": "ok" if num is not None else "na"}

    if key == "roe":
        if "neg" in low and num is None:
            return {"val": None, "status": "negative"}
        if "*" in txt:
            return {"val": num, "status": "distorted"}
        return {"val": num, "status": "ok" if num is not None else "na"}

    if key == "roce":
        if "*" in txt:
            return {"val": num, "status": "bank"}
        return {"val": num, "status": "ok" if num is not None else "na"}

    if key == "patGrowth":
        if "loss" in low:
            return {"val": None, "status": "loss"}
        if is_neg_pe and num is not None and num > 0:
            return {"val": None, "status": "loss"}
        if is_distorted_pe and num is not None and num > 0:
            return {"val": num, "status": "distorted"}
        return {"val": num, "status": "ok" if num is not None else "na"}

    if key == "promoter":
        if "prof" in low and num is None and low.startswith("0"):
            return {"val": 0.0, "status": "ok"}
        return {"val": num, "status": "ok" if num is not None else "na"}

    return {"val": num, "status": "ok" if num is not None else "na"}


def sanitize_fundamentals_invariants(fund, tier="B", market=""):
    """Enforce universal accounting & formatting invariants on a fundamentals dict (returns clean copy)."""
    clean = dict(fund or {})
    pe_txt = str(clean.get("pe") or "").strip()
    is_etf = tier == "D" or pe_txt.lower() == "etf"
    if is_etf:
        for k in ("roe", "roce", "de", "opm", "npm", "promoter", "revGrowth", "patGrowth"):
            if _is_missing_text(clean.get(k)):
                clean[k] = "N/A"
        if _is_missing_text(clean.get("pe")):
            clean["pe"] = "ETF"
        if _is_missing_text(clean.get("pb")):
            clean["pb"] = "ETF"
        return clean

    pb_txt = str(clean.get("pb") or "").strip()
    pb_l = pb_txt.lower()
    pb_num = metrics.parse_num(pb_txt)
    roe_txt = str(clean.get("roe") or "").strip()
    roe_l = roe_txt.lower()
    roe_num = metrics.parse_num(roe_txt)
    de_txt = str(clean.get("de") or "").strip()
    de_l = de_txt.lower()
    de_num = metrics.parse_num(de_txt)
    is_neg_eq = (
        "neg" in pb_l
        or (pb_num is not None and pb_num <= 0)
        or "neg" in de_l
        or (de_num is not None and de_num < 0)
        or ("neg" in roe_l and roe_num is None)
    )
    if is_neg_eq:
        if de_num is not None and de_num >= 0 and "bank" not in de_l:
            clean["de"] = "Neg. Eq." if str(market or "").upper() == "US" else "High (neg. NW)"
        if roe_num is not None and roe_num > 0:
            clean["roe"] = "Neg. Eq." if str(market or "").upper() == "US" else "Negative"

    pe_num = metrics.parse_num(pe_txt)
    is_neg_pe = ("neg" in pe_txt.lower() or "loss" in pe_txt.lower() or (pe_num is not None and pe_num <= 0))
    if is_neg_pe:
        pg_num = metrics.parse_num(clean.get("patGrowth"))
        if pg_num is not None and pg_num > 0:
            clean["patGrowth"] = "Loss"
        roe_num = metrics.parse_num(clean.get("roe"))
        npm_num = metrics.parse_num(clean.get("npm"))
        if (roe_num is None or roe_num < 0) and npm_num is not None and npm_num > 5.0:
            clean["npm"] = "N/A"
    return clean


def extract_typed_metrics(fund, tech=None, tier="B", fund_source="", tech_source="", extra_flags=None, market=""):
    """Build strict typed numeric + status schema and deterministic quality flags from fundamentals & tech."""
    clean_f = sanitize_fundamentals_invariants(fund, tier=tier, market=market)
    pe_txt = str(clean_f.get("pe") or "").strip()
    is_etf = tier == "D" or pe_txt.lower() == "etf"
    pe_entry = _typed_entry(clean_f.get("pe"), "pe", is_etf=is_etf)
    is_neg_pe = pe_entry["status"] == "loss"
    is_distorted_pe = pe_entry["status"] == "distorted"

    typed = {
        "pe": pe_entry,
        "pb": _typed_entry(clean_f.get("pb"), "pb", is_etf=is_etf),
        "roe": _typed_entry(clean_f.get("roe"), "roe", is_etf=is_etf),
        "roce": _typed_entry(clean_f.get("roce"), "roce", is_etf=is_etf),
        "de": _typed_entry(clean_f.get("de"), "de", is_etf=is_etf),
        "divYield": _typed_entry(clean_f.get("divYield"), "divYield", is_etf=is_etf),
        "opm": _typed_entry(clean_f.get("opm"), "opm", is_etf=is_etf),
        "npm": _typed_entry(clean_f.get("npm"), "npm", is_etf=is_etf),
        "promoter": _typed_entry(clean_f.get("promoter"), "promoter", is_etf=is_etf),
        "revGrowth": _typed_entry(clean_f.get("revGrowth"), "revGrowth", is_etf=is_etf),
        "patGrowth": _typed_entry(
            clean_f.get("patGrowth"),
            "patGrowth",
            is_etf=is_etf,
            is_neg_pe=is_neg_pe,
            is_distorted_pe=is_distorted_pe,
        ),
    }

    flags = []
    if is_etf:
        flags.append("ETF_BASELINE")
    if is_distorted_pe:
        flags.append("PE_DISTORTED")
    if is_neg_pe:
        flags.append("LOSS_MAKER")
    if typed["pb"]["status"] == "negative" or typed["de"]["status"] == "negative" or typed["roe"]["status"] == "negative":
        flags.append("NEG_EQUITY")
    pe_v = typed["pe"]["val"] if typed["pe"]["status"] == "ok" else None
    dy_v = typed["divYield"]["val"] if typed["divYield"]["status"] == "ok" else None
    if pe_v is not None and pe_v > 0 and dy_v is not None and (pe_v * dy_v) > 200.0:
        flags.append("HIGH_PAYOUT")
    pb_v = typed["pb"]["val"] if typed["pb"]["status"] == "ok" else None
    roe_v = typed["roe"]["val"] if typed["roe"]["status"] == "ok" else None
    if pe_v and pb_v and roe_v and roe_v > 3.0:
        implied_pe = pb_v / (roe_v / 100.0)
        if implied_pe > 0 and (pe_v / implied_pe > 3.0 or pe_v / implied_pe < 0.33):
            flags.append("PE_PB_ROE_OUTLIER")
    if fund_source == "nasdaq":
        flags.append("NASDAQ_FALLBACK")

    for ef in (extra_flags or ()):
        if isinstance(ef, str) and ef and ef not in flags:
            flags.append(ef)

    as_of = str((tech or {}).get("lastDate") or "").strip()[:10] if isinstance(tech, dict) else ""
    typed["fundSource"] = "etf" if is_etf else str(fund_source or "")
    typed["techSource"] = str(tech_source or "")
    typed["asOfDate"] = as_of
    typed["flags"] = flags
    return clean_f, typed, flags


def validate_candidate_update(prev_fund, prev_tech, next_fund, next_tech, tier="B", prev_ltp=None, next_ltp=None, market=""):
    """
    Bad-Data Quarantine Circuit Breaker.
    Prevents upstream outages (mass N/A wipeouts, impossible ratio bounds, multi-ratio >=5x scale jumps,
    or truncated OHLCV series) from overwriting verified data.
    Returns (safe_fund, safe_tech, quarantine_flags).
    """
    q_flags = []
    safe_fund = sanitize_fundamentals_invariants(next_fund, tier=tier, market=market)
    safe_tech = dict(next_tech) if isinstance(next_tech, dict) else {}

    is_etf = tier == "D" or str(safe_fund.get("pe") or "").strip().lower() == "etf"
    prev_clean = sanitize_fundamentals_invariants(prev_fund, tier=tier, market=market) if isinstance(prev_fund, dict) else None

    bounds_items = [("divYield", IMPOSSIBLE_BOUNDS["divYield"])] if is_etf else list(IMPOSSIBLE_BOUNDS.items())
    # 1. Impossible physical bounds check (catches decimal/unit parser bugs like OPM 150%, Div Yield 85%, Promoter 120%)
    bounds_tripped = False
    for k, (lo, hi) in bounds_items:
        v = metrics.parse_num(safe_fund.get(k))
        if v is not None and (v < lo or v > hi):
            bounds_tripped = True
            prev_v = metrics.parse_num(prev_clean.get(k)) if prev_clean else None
            if prev_clean and prev_v is not None and lo <= prev_v <= hi:
                safe_fund[k] = prev_clean[k]
            else:
                safe_fund[k] = "N/A"
    if bounds_tripped:
        q_flags.append("QUARANTINED_IMPOSSIBLE_BOUNDS")

    if not is_etf and prev_clean is not None:
        prev_cnt = _count_populated_core(prev_clean)
        next_cnt = _count_populated_core(safe_fund)
        if (prev_cnt >= 5 and next_cnt <= 1) or (prev_cnt >= 6 and next_cnt <= 2):
            # 2. Mass N/A wipeout guard (e.g., Yahoo quoteSummary / Screener outage): preserve verified ratios
            preserved = dict(prev_clean)
            for k in ("name", "tier", "summary", "bull", "bear"):
                if safe_fund.get(k) and not preserved.get(k):
                    preserved[k] = safe_fund[k]
            safe_fund = preserved
            q_flags.append("QUARANTINED_NA_WIPEOUT")
        else:
            # 3. Multi-ratio day-over-day >=5x scale-jump guard (catches Lakhs-vs-Crores / decimal-vs-% shifts)
            p0 = _safe_num(prev_ltp, 0.0)
            p1 = _safe_num(next_ltp, 0.0)
            price_stable = (p0 <= 0 or p1 <= 0) or (abs(p1 - p0) / p0 < 0.35)
            if price_stable:
                jump_cnt = 0
                for k in SCALE_JUMP_KEYS:
                    pv = metrics.parse_num(prev_clean.get(k))
                    nv = metrics.parse_num(safe_fund.get(k))
                    if pv is not None and nv is not None and pv >= 1.0 and nv > 0:
                        ratio = nv / pv
                        if ratio >= 5.0 or ratio <= 0.15:
                            jump_cnt += 1
                if jump_cnt >= 2:
                    preserved = dict(prev_clean)
                    for k in ("name", "tier", "summary", "bull", "bear"):
                        if safe_fund.get(k) and not preserved.get(k):
                            preserved[k] = safe_fund[k]
                    safe_fund = preserved
                    q_flags.append("QUARANTINED_SCALE_JUMP")

    if isinstance(prev_tech, dict):
        prev_bars = prev_tech.get("bars") or 0
        next_bars = safe_tech.get("bars") or 0
        if (prev_bars >= 150 and next_bars < 50) or (prev_bars >= 35 and next_bars == 0):
            safe_tech = dict(prev_tech)
            q_flags.append("QUARANTINED_SHORT_SERIES")

    return safe_fund, safe_tech, q_flags


def _safe_num(v, default=0.0):
    return db._safe_float(v, default)


def should_write_enrichment_cache(ex_obj, new_entry, is_in_market=True):
    """Return True iff new_entry passes short-series, Kite protection, staleness, and N/A-wipeout guards."""
    if not isinstance(new_entry, dict):
        return False
    ex_t = ex_obj.get("tech") if isinstance(ex_obj, dict) and isinstance(ex_obj.get("tech"), dict) else {}
    new_t = new_entry.get("tech") if isinstance(new_entry.get("tech"), dict) else {}
    ex_bars = int(_safe_num(ex_t.get("bars"), 0))
    new_bars = int(_safe_num(new_t.get("bars"), 0))
    if (ex_bars >= 150 and new_bars < 50) or (ex_bars >= 35 and new_bars == 0):
        return False
    ex_is_kite = bool(is_in_market) and ex_t.get("techSource") in BROKER_TECH_SOURCES
    new_is_kite = bool(is_in_market) and new_t.get("techSource") in BROKER_TECH_SOURCES
    ex_ser = ex_obj.get("series") if isinstance(ex_obj, dict) else None
    ex_dt = str(ex_t.get("lastDate") or "").strip()[:10] or (
        ex_ser[-1][0].strip()[:10]
        if isinstance(ex_ser, list) and ex_ser and isinstance(ex_ser[-1], (list, tuple)) and ex_ser[-1] and isinstance(ex_ser[-1][0], str)
        else ""
    )
    new_dt = str(new_t.get("lastDate") or "").strip()[:10]
    non_kite_expired_fallback = (not new_is_kite) and is_kite_expired_for_fallback(ex_dt, new_dt, new_bars)
    if ex_is_kite and ex_bars >= 200 and not new_is_kite and not non_kite_expired_fallback:
        return False
    if new_is_kite and new_bars < ex_bars and new_bars < 200:
        return False
    if ex_dt and (ex_bars >= 200 or ex_is_kite) and (not new_dt or new_dt < ex_dt):
        return False
    if (
        (not new_is_kite)
        and ex_bars > 0
        and new_bars < ex_bars
        and not (new_bars >= 200 and new_dt and (not ex_dt or new_dt > ex_dt))
    ):
        return False
    if (
        new_is_kite
        and ex_is_kite
        and ex_bars >= 200
        and new_bars < ex_bars
        and (new_bars < 200 or not (new_dt and (not ex_dt or new_dt > ex_dt)))
    ):
        return False
    ex_f = ex_obj.get("fundamentals") if isinstance(ex_obj, dict) and isinstance(ex_obj.get("fundamentals"), dict) else {}
    new_f = new_entry.get("fundamentals") if isinstance(new_entry.get("fundamentals"), dict) else {}
    is_etf = new_entry.get("tier") == "D" or str(new_f.get("pe") or "").strip().lower() == "etf"
    if not is_etf:
        ex_fc = _count_populated_core(ex_f)
        new_fc = _count_populated_core(new_f)
        if (ex_fc >= 5 and new_fc <= 1) or (ex_fc >= 6 and new_fc <= 2):
            return False
    return True


def _resolve_canonical_tech_update(mkt, rec, prev, prev_t, safe_t, q_flags):
    """Apply IN Kite-source protection, stale/shorter-series guards, and live-LTP resync."""
    prev_t_src = str(prev["tech_source"] or "") if prev else ""
    rec_t_src = str(rec.get("tech_source") or "")
    kite_protected = False
    partial_kite_blocked = False
    cand_broker_src = (
        rec_t_src if rec_t_src in BROKER_TECH_SOURCES
        else (safe_t.get("techSource") if (isinstance(safe_t, dict) and safe_t.get("techSource") in BROKER_TECH_SOURCES) else "")
    )
    cand_is_kite = bool(cand_broker_src)
    prev_is_broker = prev_t_src in BROKER_TECH_SOURCES

    if mkt == "IN" and isinstance(prev_t, dict):
        prev_bars_k = int(_safe_num(prev_t.get("bars"), 0))
        prev_dt_k = str(prev_t.get("lastDate") or "").strip()[:10] or str(prev["as_of_date"] or "").strip()[:10]
        cand_bars_k = int(_safe_num(safe_t.get("bars") if isinstance(safe_t, dict) else 0, 0))
        cand_dt_k = str((safe_t.get("lastDate") if isinstance(safe_t, dict) else "") or "").strip()[:10]
        if not cand_dt_k and not str(prev_t.get("lastDate") or "").strip() and rec.get("preserve_flags") and not rec_t_src and cand_bars_k == prev_bars_k:
            cand_dt_k = prev_dt_k
        kite_stale = bool(prev_dt_k and (not cand_dt_k or cand_dt_k < prev_dt_k))
        if prev_bars_k >= 200:
            if prev_is_broker:
                kite_expired_fallback = (not cand_is_kite) and is_kite_expired_for_fallback(prev_dt_k, cand_dt_k, cand_bars_k)
                kite_downgrade = bool(
                    (cand_bars_k < prev_bars_k and (cand_bars_k < 200 or not (cand_dt_k and (not prev_dt_k or cand_dt_k > prev_dt_k))))
                    or (prev_t_src == "kite" and cand_broker_src == "indmoney" and not kite_expired_fallback)
                )
                if (not cand_is_kite and not kite_expired_fallback) or kite_stale or kite_downgrade:
                    safe_t = dict(prev_t)
                    safe_t["techSource"] = prev_t_src
                    tech_src = prev_t_src
                    kite_protected = True
            elif cand_is_kite and ((cand_bars_k < prev_bars_k and cand_bars_k < 200) or kite_stale):
                safe_t = dict(prev_t)
                tech_src = prev_t_src
                partial_kite_blocked = True
        elif cand_is_kite and prev_bars_k > 0 and (
            (cand_bars_k < prev_bars_k and cand_bars_k < 200) or (prev_is_broker and kite_stale)
        ):
            safe_t = dict(prev_t)
            tech_src = prev_t_src
            if prev_is_broker:
                safe_t["techSource"] = prev_t_src
                kite_protected = True
            else:
                partial_kite_blocked = True

    if not (kite_protected or partial_kite_blocked):
        if "QUARANTINED_SHORT_SERIES" in q_flags:
            tech_src = (
                safe_t.get("techSource")
                if (mkt == "IN" and isinstance(safe_t, dict) and safe_t.get("techSource") in BROKER_TECH_SOURCES)
                else prev_t_src
            )
        elif mkt == "IN" and isinstance(safe_t, dict) and safe_t.get("techSource") in BROKER_TECH_SOURCES:
            tech_src = safe_t.get("techSource")
        elif mkt == "IN" and not rec_t_src and prev_is_broker and isinstance(rec.get("tech"), dict) and rec.get("tech"):
            tech_src = "bhavcopy"
        else:
            tech_src = rec_t_src or prev_t_src

    if (kite_protected or partial_kite_blocked or "QUARANTINED_SHORT_SERIES" in q_flags) and isinstance(prev_t, dict):
        rec_ltp_f = _safe_num(rec.get("ltp"), 0.0)
        if rec_ltp_f > 0:
            rec_close_f = _safe_num(rec.get("close"), 0.0)
            old_cls = _safe_num(prev["close"], 0.0) or _safe_num(prev["ltp"], 0.0)
            new_cls = rec_close_f if rec_close_f > 0 else (old_cls or rec_ltp_f)
            safe_t = sync_tech_with_live_ltp(
                prev_t,
                rec_ltp_f,
                old_close=(old_cls or None),
                new_prev_close=new_cls,
                allow_52w_stretch=False,
            )
            if kite_protected and prev_is_broker:
                safe_t["techSource"] = prev_t_src

    return safe_t, tech_src, kite_protected, partial_kite_blocked


def _reconcile_canonical_scores(mkt, sym, tier, rec, raw_next_f, clean_f, safe_t, q_flags, kite_protected, partial_kite_blocked):
    """Guarantee exact Fund + Tech == Total score conservation, pillar sum parity, and valid signal bands."""
    rec_f_sc = _safe_num(rec.get("fund_score"), -1.0) if rec.get("fund_score") is not None else None
    rec_t_sc = _safe_num(rec.get("tech_score"), -1.0) if rec.get("tech_score") is not None else None
    rec_tot = _safe_num(rec.get("score"), -1.0) if rec.get("score") is not None else None
    rec_bd = rec.get("score_breakdown") if isinstance(rec.get("score_breakdown"), dict) else {}
    rec_f_sub = rec_bd.get("fundamental") if isinstance(rec_bd.get("fundamental"), dict) else None
    is_etf_rec = tier == "D" or str(clean_f.get("pe") or "").strip().lower() == "etf"
    bd_bad = (
        (is_etf_rec and (rec_f_sc is None or abs(rec_f_sc - 30.0) > 0.01))
        or (
            not is_etf_rec
            and (
                not rec_f_sub
                or rec_f_sc is None
                or abs(sum(_safe_num(v, 0.0) for v in rec_f_sub.values()) - rec_f_sc) > 0.01
            )
        )
    )
    fund_mutated = any(clean_f.get(k) != raw_next_f.get(k) for k in ("pe", "pb", "roe", "roce", "de", "opm", "npm", "patGrowth"))
    rec_sig = str(rec.get("signal") or "").strip()
    gov_reverify = mkt == "IN" and sym in GOV_CAPPED_SYMS
    raw_t_sc = db._safe_opt_float((safe_t or {}).get("t_score"))
    exp_t_sc = float(max(0, min(40, int(round(raw_t_sc))))) if raw_t_sc is not None else None
    raw_t_sub = (safe_t or {}).get("techSub") if isinstance((safe_t or {}).get("techSub"), dict) else None
    raw_t_sub_valid = (
        raw_t_sub
        if (
            raw_t_sub
            and exp_t_sc is not None
            and abs(sum(_safe_num(v, 0.0) for v in raw_t_sub.values()) - exp_t_sc) <= 0.01
        )
        else {}
    )
    if raw_t_sub and not raw_t_sub_valid and isinstance(safe_t, dict):
        safe_t = dict(safe_t)
        safe_t["techSub"] = {}
    rec_t_sub = rec_bd.get("technical") if isinstance(rec_bd.get("technical"), dict) else None
    rec_t_sub_bad = (
        bool(rec_t_sub)
        and (
            rec_t_sc is None
            or abs(sum(_safe_num(v, 0.0) for v in rec_t_sub.values()) - rec_t_sc) > 0.01
            or (not raw_t_sub_valid)
        )
    )
    tech_desync = (
        not gov_reverify
        and (
            (exp_t_sc is not None and (rec_t_sc is None or abs(rec_t_sc - exp_t_sc) > 0.01))
            or (bool(raw_t_sub_valid) and rec_t_sub != raw_t_sub_valid)
            or rec_t_sub_bad
        )
    )
    sig_bad = (
        not rec_sig
        or (
            rec_tot is not None
            and not gov_reverify
            and rec_sig != expected_signal(rec_tot, is_etf=is_etf_rec)
        )
    )
    score_inconsistent = (
        rec_f_sc is None
        or rec_t_sc is None
        or rec_tot is None
        or abs((rec_f_sc + rec_t_sc) - rec_tot) > 0.01
        or not (0.0 <= rec_f_sc <= 60.0 and 0.0 <= rec_t_sc <= 40.0 and 0.0 <= rec_tot <= 100.0)
        or bd_bad
        or tech_desync
        or sig_bad
        or gov_reverify
    )
    if q_flags or fund_mutated or score_inconsistent or kite_protected or partial_kite_blocked:
        f_sc, t_sc, tot_sc, sig, fund_sub, reason = metrics.score_stock(
            {"sym": sym, "market": mkt, "tier": tier, "sector": rec.get("sector") or "Other", "name": rec.get("name") or sym},
            safe_t,
            clean_f,
        )
        eff_t_sub = (
            raw_t_sub_valid
            if (raw_t_sub_valid and abs(sum(_safe_num(v, 0.0) for v in raw_t_sub_valid.values()) - t_sc) <= 0.01)
            else {}
        )
        score_bd = {
            "fundamental": fund_sub,
            "technical": eff_t_sub,
            "fundScore": f_sc,
            "techScore": t_sc,
            "total": tot_sc,
        }
    else:
        f_sc, t_sc, tot_sc = rec_f_sc, rec_t_sc, rec_tot
        sig = rec.get("signal") or "Hold"
        reason = rec.get("signal_reason") or ""
        score_bd = {**rec_bd, "fundScore": f_sc, "techScore": t_sc, "total": tot_sc}
    return safe_t, f_sc, t_sc, tot_sc, sig, reason, score_bd


def upsert_canonical_records(conn, records, now=None):
    """
    Upsert canonical instrument records into market_instruments with quarantine checks.
    Each record dict: {market, sym, exch, name, sector, tier, ltp, close, day_chg, day_pct,
                       fund_source, tech_source, fundamentals, tech, score_breakdown,
                       fund_score, tech_score, score, signal, signal_reason, extra_flags, prices_updated_at}
    """
    if not records:
        return 0
    ts = now or utc_now_iso()
    existing_map = {
        (r["market"], r["sym"]): r
        for r in conn.execute(
            "SELECT market, sym, ltp, close, as_of_date, fund_source, tech_source, fundamentals_json, tech_json, quality_flags_json FROM market_instruments"
        ).fetchall()
    }

    sql_rows = []
    for rec in records:
        mkt = "US" if str(rec.get("market") or "IN").upper() == "US" else "IN"
        sym = normalize_canonical_sym(rec.get("sym"), mkt)
        if not sym:
            continue
        prev = existing_map.get((mkt, sym))
        prev_f = db._safe_json(prev["fundamentals_json"], None) if prev else None
        prev_t = db._safe_json(prev["tech_json"], None) if prev else None
        prev_flags = db._safe_json(prev["quality_flags_json"], []) if prev else []

        tier = str(rec.get("tier") or (rec.get("fundamentals") or {}).get("tier") or "B")
        raw_next_f = rec.get("fundamentals") if isinstance(rec.get("fundamentals"), dict) else {}
        safe_f, safe_t, q_flags = validate_candidate_update(
            prev_f,
            prev_t,
            raw_next_f,
            rec.get("tech"),
            tier=tier,
            prev_ltp=(prev["ltp"] if prev else None),
            next_ltp=rec.get("ltp"),
            market=mkt,
        )
        safe_t, tech_src, kite_protected, partial_kite_blocked = _resolve_canonical_tech_update(
            mkt, rec, prev, prev_t, safe_t, q_flags
        )

        prev_f_src = str(prev["fund_source"] or "") if prev else ""
        fund_quarantined = any(fl in ("QUARANTINED_NA_WIPEOUT", "QUARANTINED_SCALE_JUMP") for fl in q_flags)
        fund_src = prev_f_src if fund_quarantined else str(rec.get("fund_source") or prev_f_src or "")

        raw_extra = list(rec.get("extra_flags") or [])
        if fund_quarantined:
            raw_extra = [fl for fl in raw_extra if fl != "NASDAQ_FALLBACK"]
        extra_flags = raw_extra + q_flags
        if fund_quarantined and isinstance(prev_flags, list) and "NASDAQ_FALLBACK" in prev_flags and "NASDAQ_FALLBACK" not in extra_flags:
            extra_flags.append("NASDAQ_FALLBACK")
        if rec.get("preserve_flags") and isinstance(prev_flags, list):
            for fl in prev_flags:
                if fl == "NASDAQ_FALLBACK" or str(fl).startswith("QUARANTINED_"):
                    if fl not in extra_flags:
                        extra_flags.append(fl)

        clean_f, typed, flags = extract_typed_metrics(
            safe_f, safe_t, tier=tier, fund_source=fund_src, tech_source=tech_src, extra_flags=extra_flags, market=mkt
        )
        clean_f["_typed"] = typed

        safe_t, f_sc, t_sc, tot_sc, sig, reason, score_bd = _reconcile_canonical_scores(
            mkt, sym, tier, rec, raw_next_f, clean_f, safe_t, q_flags, kite_protected, partial_kite_blocked
        )

        tech_reverted = ("QUARANTINED_SHORT_SERIES" in q_flags) or kite_protected or partial_kite_blocked
        fallback_as_of = (
            prev["as_of_date"]
            if prev and (tech_reverted or not str(rec.get("as_of_date") or "").strip())
            else rec.get("as_of_date")
        )
        as_of = str(typed.get("asOfDate") or fallback_as_of or "").strip()[:10]
        if as_of and not typed.get("asOfDate"):
            typed["asOfDate"] = as_of
            clean_f["_typed"] = typed
        sql_rows.append((
            mkt,
            sym,
            str(rec.get("exch") or ("NASDAQ" if mkt == "US" else "NSE")),
            str(rec.get("name") or sym),
            str(rec.get("sector") or "Other"),
            tier,
            _safe_num(rec.get("ltp"), 0.0),
            _safe_num(rec.get("close"), 0.0),
            _safe_num(rec.get("day_chg"), 0.0),
            _safe_num(rec.get("day_pct"), 0.0),
            as_of,
            typed["fundSource"],
            typed["techSource"],
            f_sc,
            t_sc,
            tot_sc,
            sig,
            reason,
            db.safe_json_dumps(score_bd),
            db.safe_json_dumps(clean_f),
            db.safe_json_dumps(typed),
            db.safe_json_dumps(safe_t),
            db.safe_json_dumps(flags),
            ts,
            rec.get("prices_updated_at") or ts,
        ))

    if not sql_rows:
        return 0

    conn.executemany(
        """INSERT INTO market_instruments (
             market, sym, exch, name, sector, tier,
             ltp, close, day_chg, day_pct,
             as_of_date, fund_source, tech_source,
             fund_score, tech_score, score, signal, signal_reason,
             score_breakdown_json, fundamentals_json, typed_metrics_json, tech_json, quality_flags_json,
             updated_at, prices_updated_at
           ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
           ON CONFLICT(market, sym) DO UPDATE SET
             exch = excluded.exch,
             name = CASE WHEN excluded.name != '' THEN excluded.name ELSE market_instruments.name END,
             sector = CASE WHEN excluded.sector != '' AND excluded.sector != 'Other' THEN excluded.sector ELSE market_instruments.sector END,
             tier = excluded.tier,
             ltp = CASE WHEN excluded.ltp > 0 THEN excluded.ltp ELSE market_instruments.ltp END,
             close = CASE WHEN excluded.close > 0 THEN excluded.close ELSE market_instruments.close END,
             day_chg = CASE WHEN excluded.ltp > 0 THEN excluded.day_chg ELSE market_instruments.day_chg END,
             day_pct = CASE WHEN excluded.ltp > 0 THEN excluded.day_pct ELSE market_instruments.day_pct END,
             as_of_date = CASE WHEN excluded.as_of_date != '' THEN excluded.as_of_date ELSE market_instruments.as_of_date END,
             fund_source = CASE WHEN excluded.fund_source != '' THEN excluded.fund_source ELSE market_instruments.fund_source END,
             tech_source = CASE WHEN excluded.tech_source != '' THEN excluded.tech_source ELSE market_instruments.tech_source END,
             fund_score = excluded.fund_score,
             tech_score = excluded.tech_score,
             score = excluded.score,
             signal = excluded.signal,
             signal_reason = excluded.signal_reason,
             score_breakdown_json = excluded.score_breakdown_json,
             fundamentals_json = excluded.fundamentals_json,
             typed_metrics_json = excluded.typed_metrics_json,
             tech_json = excluded.tech_json,
             quality_flags_json = excluded.quality_flags_json,
             updated_at = excluded.updated_at,
             prices_updated_at = CASE WHEN excluded.ltp > 0 THEN excluded.prices_updated_at ELSE market_instruments.prices_updated_at END""",
        sql_rows,
    )
    return len(sql_rows)


def _scale_tech_to_usd(tech, fx):
    """Convert INR-denominated holding tech prices back to USD using the shared full price-key scaler."""
    fx_n = db._safe_opt_float(fx)
    if not isinstance(tech, dict) or fx_n is None or fx_n <= 0:
        return dict(tech or {})
    return scale_tech_prices(tech, 1.0 / fx_n)


def backfill_canonical_from_db(conn):
    """
    Populate/reconcile market_instruments from index_stocks, us_index_stocks, and non-indexed holdings,
    and stamp typed_metrics + canonical parity back onto holdings, index_stocks, and us_index_stocks.
    """
    now = utc_now_iso()
    saved_fx = db.get_saved_usd_inr(conn, fallback=86.0)
    recs = []
    seen = set()

    def _chart_last_date(raw_json):
        ser = db._safe_json(raw_json, [])
        if isinstance(ser, list) and ser:
            last = ser[-1]
            if isinstance(last, list) and last and isinstance(last[0], str):
                return last[0].strip()[:10]
        return ""

    with db.write_tx(conn):
        in_chart_dates = {r["sym"]: _chart_last_date(r["series_json"]) for r in conn.execute("SELECT sym, series_json FROM index_charts").fetchall()}
        us_chart_dates = {r["sym"]: _chart_last_date(r["series_json"]) for r in conn.execute("SELECT sym, series_json FROM us_index_charts").fetchall()}
        def _series_last_dt(ser):
            if isinstance(ser, list) and ser and isinstance(ser[-1], (list, tuple)) and ser[-1]:
                return str(ser[-1][0]).strip()[:10]
            return ""
        all_h_rows = conn.execute("SELECT sub, sym, name, sector, tier, market, exch, ltp, ltp_usd, fundamentals_json, tech_json FROM holdings").fetchall()
        sub_mkt_peers = set()
        for hr in all_h_rows:
            hm = "US" if (hr["market"] == "US" or str(hr["exch"] or "").upper() in db.US_EXCH) else "IN"
            sub_mkt_peers.add((hr["sub"], hm, normalize_canonical_sym(hr["sym"], hm)))
        for wr in conn.execute("SELECT sub, sym, market, exch FROM watchlist_items").fetchall():
            wm = "US" if (wr["market"] == "US" or str(wr["exch"] or "").upper() in db.US_EXCH or str(wr["sym"] or "").upper().endswith(".US")) else "IN"
            sub_mkt_peers.add((wr["sub"], wm, normalize_canonical_sym(wr["sym"], wm)))
        all_uc_rows = conn.execute("SELECT sub, sym, market, series_json FROM user_charts").fetchall()
        all_uc_keys = {(r["sub"], str(r["sym"] or "").upper()) for r in all_uc_rows}
        user_chart_dates = {}
        for r in all_uc_rows:
            dt = _chart_last_date(r["series_json"])
            if dt:
                sym_u = str(r["sym"] or "").upper()
                bare_u = sym_u[:-3] if sym_u.endswith((".US", ".IN")) else sym_u
                if r["market"] in ("IN", "US"):
                    m_u = r["market"]
                elif sym_u.endswith(".US"):
                    m_u = "US"
                elif sym_u.endswith(".IN"):
                    m_u = "IN"
                else:
                    has_in_p = (r["sub"], "IN", bare_u) in sub_mkt_peers
                    has_us_p = (r["sub"], "US", bare_u) in sub_mkt_peers
                    if has_us_p and not has_in_p:
                        m_u = "US"
                    elif has_in_p and not has_us_p:
                        m_u = "IN"
                    else:
                        continue
                uk = (r["sub"], m_u, bare_u)
                if dt > user_chart_dates.get(uk, ""):
                    user_chart_dates[uk] = dt

        # Determine admin boundary before promoting holdings onto shared index/canonical tables
        admin_emails = db.load_admin_emails()
        all_users_rows = conn.execute("SELECT sub, email FROM users").fetchall()
        adm_sub_cache = {
            ur["sub"]: (
                1 if (ur["sub"] == "admin_local" or (admin_emails and str(ur["email"] or "").strip().lower() in admin_emails)) else 0
            )
            for ur in all_users_rows
        }
        has_configured_admin = any(adm_sub_cache.values())

        # Pre-index official Kite 1D holding technicals (>=200 bars) from admin accounts only when an admin exists
        kite_in_holdings_tech = {}
        for hr in conn.execute("SELECT sub, sym, market, exch, tech_json FROM holdings").fetchall():
            hr_sub = hr["sub"]
            if hr_sub not in adm_sub_cache:
                adm_sub_cache[hr_sub] = 1 if db.is_admin_sub(conn, hr_sub) else 0
            is_adm_hr = adm_sub_cache[hr_sub]
            if has_configured_admin and not is_adm_hr:
                continue
            hmkt = "US" if (hr["market"] == "US" or str(hr["exch"] or "").upper() in db.US_EXCH) else "IN"
            if hmkt != "IN":
                continue
            hsym = normalize_canonical_sym(hr["sym"], "IN")
            ht_obj = db._safe_json(hr["tech_json"], {})
            if not hsym or not isinstance(ht_obj, dict):
                continue
            if ht_obj.get("techSource") != "kite" or (ht_obj.get("bars") or 0) < 200:
                continue
            hrank = (
                1 if is_adm_hr else 0,
                str(ht_obj.get("lastDate") or "").strip()[:10],
                int(ht_obj.get("bars") or 0),
            )
            prev_k = kite_in_holdings_tech.get(hsym)
            if prev_k is None or hrank > prev_k[0]:
                kite_in_holdings_tech[hsym] = (hrank, ht_obj, hr_sub, hr["sym"])

        idx_chart_cache = {}
        us_idx_chart_cache = {}
        promoted_idx_chart_syms = set()
        unbacked_promoted_kite = set()
        in_orig_tech_src = {}
        # 1. Authoritative India Nifty 500
        for r in conn.execute("SELECT * FROM index_stocks").fetchall():
            sym = normalize_canonical_sym(r["sym"], "IN")
            f_obj = db._safe_json(r["fundamentals_json"], {})
            t_obj = db._safe_json(r["tech_json"], {})
            in_orig_tech_src[sym] = str(t_obj.get("techSource") or "") if isinstance(t_obj, dict) else ""
            if isinstance(t_obj, dict) and not str(t_obj.get("lastDate") or "").strip() and in_chart_dates.get(sym):
                t_obj["lastDate"] = in_chart_dates[sym]
            promoted_kite = kite_in_holdings_tech.get(sym)
            did_promote_kite = False
            if promoted_kite:
                existing_is_full_kite = isinstance(t_obj, dict) and t_obj.get("techSource") == "kite" and (t_obj.get("bars") or 0) >= 200
                existing_dt = str(t_obj.get("lastDate") or "").strip()[:10] if isinstance(t_obj, dict) else ""
                existing_bars = int(t_obj.get("bars") or 0) if isinstance(t_obj, dict) else 0
                cand_kite = dict(promoted_kite[1])
                src_sub, src_sym = promoted_kite[2], promoted_kite[3]
                if not str(cand_kite.get("lastDate") or "").strip() and user_chart_dates.get((src_sub, "IN", sym)):
                    cand_kite["lastDate"] = user_chart_dates[(src_sub, "IN", sym)]
                cand_dt = str(cand_kite.get("lastDate") or "").strip()[:10]
                cand_bars = int(cand_kite.get("bars") or 0)
                should_promote = (
                    (bool(cand_dt) and (not existing_dt or cand_dt > existing_dt))
                    or (cand_dt == existing_dt and cand_bars > existing_bars)
                ) if existing_is_full_kite else (not existing_dt or (bool(cand_dt) and cand_dt >= existing_dt))
                if should_promote:
                    r_ltp = db._safe_opt_float(r["ltp"]) or 0.0
                    t_obj = sync_tech_with_live_ltp(cand_kite, r_ltp, allow_52w_stretch=False) if r_ltp > 0 else cand_kite
                    t_obj["techSource"] = "kite"
                    did_promote_kite = True
                    backed_ser = None
                    for ck in list(dict.fromkeys([f"{sym}.IN", src_sym, sym])):
                        sr_row = conn.execute(
                            "SELECT market, series_json FROM user_charts WHERE sub = ? AND sym = ? LIMIT 1",
                            (src_sub, ck),
                        ).fetchone()
                        if not sr_row or sr_row["market"] == "US" or not sr_row["series_json"]:
                            continue
                        if sr_row["market"] == "" and (src_sub, "US", sym) in sub_mkt_peers and (src_sub, f"{sym}.US") not in all_uc_keys:
                            continue
                        s_list = db._safe_json(sr_row["series_json"], None)
                        if isinstance(s_list, list) and s_list and (cand_bars <= 0 or len(s_list) == cand_bars) and (not cand_dt or _series_last_dt(s_list) == cand_dt):
                            backed_ser = s_list
                            break
                    if backed_ser is not None:
                        conn.execute(
                            "INSERT OR REPLACE INTO index_charts (sym, series_json, updated_at) VALUES (?, ?, ?)",
                            (sym, db.safe_json_dumps(backed_ser, separators=(",", ":")), now),
                        )
                        idx_chart_cache[sym] = backed_ser
                        promoted_idx_chart_syms.add(sym)
                    else:
                        unbacked_promoted_kite.add(sym)
            sb_obj = db._safe_json(r["score_breakdown_json"], {})
            tier = str((f_obj or {}).get("tier") or ("A" if (r["in_nifty50"] or r["in_nifty100"]) else "B"))
            in_prev_flags = ((f_obj.get("_typed") or {}).get("flags") or []) if isinstance(f_obj, dict) else []
            in_extra = [
                fl for fl in in_prev_flags
                if str(fl).startswith("QUARANTINED_") and not (did_promote_kite and fl == "QUARANTINED_SHORT_SERIES")
            ]
            recs.append({
                "market": "IN",
                "sym": sym,
                "exch": r["exch"] or "NSE",
                "name": r["name"] or sym,
                "sector": r["sector"] or "Other",
                "tier": tier,
                "ltp": r["ltp"],
                "close": r["close"],
                "day_chg": r["day_chg"],
                "day_pct": r["day_pct"],
                "as_of_date": (t_obj or {}).get("lastDate") or in_chart_dates.get(sym) or "",
                "fund_source": "screener" if (r["in_nifty50"] or (f_obj.get("_typed") or {}).get("fundSource") == "screener") else "tickertape",
                "tech_source": "kite" if (t_obj or {}).get("techSource") == "kite" else "bhavcopy",
                "fund_score": r["fund_score"],
                "tech_score": r["tech_score"],
                "score": r["score"],
                "signal": r["signal"],
                "signal_reason": r["signal_reason"],
                "score_breakdown": sb_obj,
                "fundamentals": f_obj,
                "tech": t_obj,
                "extra_flags": in_extra,
                "prices_updated_at": r["prices_updated_at"] or r["updated_at"] or now,
            })
            seen.add(("IN", sym))

        # 2. Authoritative US Nasdaq 100 & S&P 500
        for r in conn.execute("SELECT * FROM us_index_stocks").fetchall():
            sym = normalize_canonical_sym(r["sym"], "US")
            f_obj = db._safe_json(r["fundamentals_json"], {})
            t_obj = db._safe_json(r["tech_json"], {})
            if isinstance(t_obj, dict) and not str(t_obj.get("lastDate") or "").strip() and us_chart_dates.get(sym):
                t_obj["lastDate"] = us_chart_dates[sym]
            sb_obj = db._safe_json(r["score_breakdown_json"], {})
            tier = str((f_obj or {}).get("tier") or ("A" if r["in_nasdaq100"] else "B"))
            prev_typed = (f_obj.get("_typed") or {}) if isinstance(f_obj, dict) else {}
            prev_src = prev_typed.get("fundSource") or ""
            f_src = prev_src if prev_src in ("yahoo", "nasdaq") else ("nasdaq" if sym == "FISV" else "yahoo")
            extra = [fl for fl in (prev_typed.get("flags") or []) if fl == "NASDAQ_FALLBACK" or str(fl).startswith("QUARANTINED_")]
            if "NASDAQ_FALLBACK" not in extra and (f_src == "nasdaq" or sym in ("FISV", "BRK.B")):
                extra.append("NASDAQ_FALLBACK")
            recs.append({
                "market": "US",
                "sym": sym,
                "exch": r["exch"] or "NASDAQ",
                "name": r["name"] or sym,
                "sector": r["sector"] or "Other",
                "tier": tier,
                "ltp": r["ltp_usd"],
                "close": r["close_usd"],
                "day_chg": r["day_chg_usd"],
                "day_pct": r["day_pct"],
                "as_of_date": (t_obj or {}).get("lastDate") or us_chart_dates.get(sym) or "",
                "fund_source": f_src,
                "tech_source": "yahoo",
                "fund_score": r["fund_score"],
                "tech_score": r["tech_score"],
                "score": r["score"],
                "signal": r["signal"],
                "signal_reason": r["signal_reason"],
                "score_breakdown": sb_obj,
                "fundamentals": f_obj,
                "tech": t_obj,
                "extra_flags": extra,
                "prices_updated_at": r["prices_updated_at"] or r["updated_at"] or now,
            })
            seen.add(("US", sym))

        # 3. Non-index portfolio holdings — honor admin-only canonical boundary when an admin exists; otherwise pick richest row
        best_non_idx = {}
        for r in conn.execute("SELECT * FROM holdings").fetchall():
            mkt = "US" if (r["market"] == "US" or str(r["exch"] or "").upper() in db.US_EXCH) else "IN"
            sym = normalize_canonical_sym(r["sym"], mkt)
            if not sym or (mkt, sym) in seen:
                continue
            r_sub = r["sub"]
            if r_sub not in adm_sub_cache:
                adm_sub_cache[r_sub] = 1 if db.is_admin_sub(conn, r_sub) else 0
            is_adm = adm_sub_cache[r_sub]
            if has_configured_admin and not is_adm:
                continue
            f_obj = db._safe_json(r["fundamentals_json"], {})
            t_obj = db._safe_json(r["tech_json"], {})
            bars = int((t_obj.get("bars") or 0) if isinstance(t_obj, dict) else 0)
            is_kite_200 = 1 if (mkt == "IN" and isinstance(t_obj, dict) and t_obj.get("techSource") == "kite" and bars >= 200) else 0
            core = _count_populated_core(f_obj)
            has_data = 1 if (bars > 0 or core > 0) else 0
            last_dt = str((t_obj.get("lastDate") if isinstance(t_obj, dict) else "") or "").strip()[:10]
            rank = (1 if (is_adm and has_data) else 0, has_data, is_kite_200, last_dt, bars, core, is_adm)
            cur_best = best_non_idx.get((mkt, sym))
            if cur_best is None or rank > cur_best[0]:
                best_non_idx[(mkt, sym)] = (rank, r, f_obj, t_obj)

        for (mkt, sym), (_rank, r, f_obj, t_obj) in best_non_idx.items():
            ch_dt = user_chart_dates.get((r["sub"], mkt, sym), "")
            if isinstance(t_obj, dict) and not str(t_obj.get("lastDate") or "").strip() and ch_dt:
                t_obj["lastDate"] = ch_dt
            sb_obj = db._safe_json(r["score_breakdown_json"], {})
            tier = str(r["tier"] or (f_obj or {}).get("tier") or "B")
            is_etf_h = tier == "D" or (isinstance(f_obj, dict) and str(f_obj.get("pe") or "").strip().lower() == "etf")
            prev_f_src = str(((f_obj.get("_typed") or {}).get("fundSource") if isinstance(f_obj, dict) else "") or "").strip()
            valid_us_f_srcs = {"nasdaq", "yahoo", "watchlist"}
            valid_in_f_srcs = {"screener", "tickertape", "yahoo", "watchlist"}
            if mkt == "US":
                ltp_usd = db._safe_opt_float(r["ltp_usd"])
                ltp_inr = db._safe_opt_float(r["ltp"])
                eff_fx = derive_implied_us_fx(ltp_inr, ltp_usd, saved_fx)
                canon_ltp = ltp_usd if ltp_usd else (round(ltp_inr / eff_fx, 4) if ltp_inr else 0.0)
                canon_close = round((db._safe_opt_float(r["close"]) or ltp_inr or 0.0) / eff_fx, 4)
                canon_tech = _scale_tech_to_usd(t_obj, eff_fx)
                f_src = "etf" if is_etf_h else (prev_f_src if prev_f_src in valid_us_f_srcs else "yahoo")
                t_src = "yahoo"
            else:
                canon_ltp = db._safe_opt_float(r["ltp"]) or 0.0
                canon_close = db._safe_opt_float(r["close"]) or canon_ltp
                canon_tech = t_obj
                f_src = "etf" if is_etf_h else (prev_f_src if prev_f_src in valid_in_f_srcs else "screener")
                t_src = "kite" if (t_obj or {}).get("techSource") == "kite" else "bhavcopy"
            non_idx_flags = ((f_obj.get("_typed") or {}).get("flags") or []) if isinstance(f_obj, dict) else []
            non_idx_extra = [
                fl for fl in non_idx_flags
                if (mkt == "US" and fl == "NASDAQ_FALLBACK") or str(fl).startswith("QUARANTINED_")
            ]
            recs.append({
                "market": mkt,
                "sym": sym,
                "exch": r["exch"] or ("NASDAQ" if mkt == "US" else "NSE"),
                "name": r["name"] or sym,
                "sector": r["sector"] or "Other",
                "tier": tier,
                "ltp": canon_ltp,
                "close": canon_close,
                "day_chg": round(canon_ltp - canon_close, 4) if canon_ltp and canon_close else 0.0,
                "day_pct": db._safe_opt_float(r["day_pct"]) or 0.0,
                "as_of_date": (canon_tech or {}).get("lastDate") or ch_dt or "",
                "fund_source": f_src,
                "tech_source": t_src,
                "fund_score": r["fund_score"],
                "tech_score": r["tech_score"],
                "score": r["score"],
                "signal": r["signal"],
                "signal_reason": r["signal_reason"],
                "score_breakdown": sb_obj,
                "fundamentals": f_obj,
                "tech": canon_tech,
                "extra_flags": non_idx_extra,
                "prices_updated_at": now,
            })
            seen.add((mkt, sym))

        count = upsert_canonical_records(conn, recs, now=now)
        # Stamp embedded _typed fundamentals back onto index_stocks, us_index_stocks, and holdings for instant consistency
        canon_map = {
            (r["market"], r["sym"]): r
            for r in conn.execute("SELECT * FROM market_instruments").fetchall()
        }
        in_up = []
        for r in conn.execute("SELECT sym FROM index_stocks").fetchall():
            c = canon_map.get(("IN", r["sym"]))
            if c:
                in_up.append((
                    c["fund_score"], c["tech_score"], c["score"], c["signal"], c["signal_reason"],
                    c["score_breakdown_json"], c["fundamentals_json"], c["tech_json"], r["sym"],
                ))
        if in_up:
            conn.executemany(
                """UPDATE index_stocks
                   SET fund_score=?, tech_score=?, score=?, signal=?, signal_reason=?,
                       score_breakdown_json=?, fundamentals_json=?, tech_json=?
                   WHERE sym=?""",
                in_up,
            )

        us_up = []
        for r in conn.execute("SELECT sym FROM us_index_stocks").fetchall():
            c = canon_map.get(("US", r["sym"]))
            if c:
                us_up.append((
                    c["fund_score"], c["tech_score"], c["score"], c["signal"], c["signal_reason"],
                    c["score_breakdown_json"], c["fundamentals_json"], c["tech_json"], r["sym"],
                ))
        if us_up:
            conn.executemany(
                """UPDATE us_index_stocks
                   SET fund_score=?, tech_score=?, score=?, signal=?, signal_reason=?,
                       score_breakdown_json=?, fundamentals_json=?, tech_json=?
                   WHERE sym=?""",
                us_up,
            )

        h_up = []
        uc_up = []
        for r in all_h_rows:
            mkt = "US" if (r["market"] == "US" or str(r["exch"] or "").upper() in db.US_EXCH) else "IN"
            bare = normalize_canonical_sym(r["sym"], mkt)
            c = canon_map.get((mkt, bare))
            if not c:
                continue
            hf = db._safe_json(r["fundamentals_json"], {})
            ht = db._safe_json(r["tech_json"], {})
            cf = db._safe_json(c["fundamentals_json"], {})
            ct = db._safe_json(c["tech_json"], {})
            # Sync canonical tech onto holding when canonical has richer/Kite bars, or same-bar-count newer date / updated RSI
            should_adopt_tech = False
            if isinstance(ct, dict) and (ct.get("bars") or 0) > 0:
                ht_bars = (ht.get("bars") or 0) if isinstance(ht, dict) else 0
                ct_bars = ct.get("bars") or 0
                c_dt = str(ct.get("lastDate") or "").strip()[:10] or str(c["as_of_date"] or "").strip()[:10]
                h_dt = str((ht.get("lastDate") if isinstance(ht, dict) else "") or "").strip()[:10]
                is_holding_kite_downgrade = (
                    mkt == "IN"
                    and isinstance(ht, dict)
                    and ht.get("techSource") == "kite"
                    and ht_bars >= 200
                    and c["tech_source"] != "kite"
                    and not is_kite_expired_for_fallback(h_dt, c_dt, ct_bars)
                )
                c_rsi = db._safe_opt_float(ct.get("rsi"))
                h_rsi = db._safe_opt_float(ht.get("rsi")) if isinstance(ht, dict) else None
                c_t_sc_cand = db._safe_opt_float(ct.get("t_score"))
                if c_t_sc_cand is None:
                    c_t_sc_cand = db._safe_opt_float(c["tech_score"])
                h_t_sc_cand = db._safe_opt_float(ht.get("t_score")) if isinstance(ht, dict) else None
                same_count_fresher = (
                    (ct_bars >= ht_bars or ct_bars >= 200)
                    and not is_holding_kite_downgrade
                    and (
                        (c_dt and c_dt > h_dt)
                        or (c_dt >= h_dt and c_rsi is not None and (h_rsi is None or abs(h_rsi - c_rsi) > 0.25))
                        or (c_dt >= h_dt and c_t_sc_cand is not None and (h_t_sc_cand is None or abs(h_t_sc_cand - c_t_sc_cand) > 0.01))
                    )
                )
                newer_full_history = ct_bars >= 200 and bool(c_dt and c_dt > h_dt) and not is_holding_kite_downgrade
                should_adopt_tech = (
                    ht_bars == 0
                    or (mkt == "IN" and c["tech_source"] == "kite" and (ct_bars >= 200 or ct_bars >= ht_bars) and (not isinstance(ht, dict) or ht.get("techSource") != "kite"))
                    or (ct_bars > ht_bars and not is_holding_kite_downgrade)
                    or same_count_fresher
                    or newer_full_history
                )
                if should_adopt_tech:
                    eff_fx = saved_fx
                    if mkt == "US":
                        ltp_inr = db._safe_opt_float(r["ltp"])
                        ltp_usd = db._safe_opt_float(r["ltp_usd"])
                        eff_fx = derive_implied_us_fx(ltp_inr, ltp_usd, saved_fx)
                        ht = scale_tech_prices(ct, eff_fx, px_hint=ltp_inr)
                    else:
                        ht = dict(ct)
                    # Keep existing user_charts row in sync when adopting fresher/longer canonical index tech
                    opp_mkt = "IN" if mkt == "US" else "US"
                    cands = list(dict.fromkeys([f"{bare}.{mkt}", r["sym"], bare]))
                    uc_target = None
                    for ck in cands:
                        uc_row = conn.execute(
                            "SELECT sym, market, series_json FROM user_charts WHERE sub = ? AND sym = ? LIMIT 1",
                            (r["sub"], ck),
                        ).fetchone()
                        if not uc_row or uc_row["market"] == opp_mkt:
                            continue
                        if uc_row["market"] == "" and (r["sub"], opp_mkt, bare) in sub_mkt_peers:
                            has_opp_tag = conn.execute(
                                "SELECT 1 FROM user_charts WHERE sub = ? AND sym = ? LIMIT 1",
                                (r["sub"], f"{bare}.{opp_mkt}"),
                            ).fetchone() is not None
                            if not has_opp_tag:
                                continue
                        uc_target = uc_row
                        break
                    skip_uc_idx = (
                        mkt == "IN"
                        and (
                            bare in unbacked_promoted_kite
                            or (c["tech_source"] == "kite" and bare not in promoted_idx_chart_syms and in_orig_tech_src.get(bare) != "kite")
                        )
                    )
                    if uc_target is not None:
                        src_ser = None
                        src_is_inr_chart = False
                        src_chart_fx = saved_fx
                        if not skip_uc_idx:
                            if mkt == "US":
                                if bare not in us_idx_chart_cache:
                                    ir = conn.execute("SELECT series_json FROM us_index_charts WHERE sym = ?", (bare,)).fetchone()
                                    us_idx_chart_cache[bare] = db._safe_json(ir["series_json"], None) if (ir and ir["series_json"]) else None
                                src_ser = us_idx_chart_cache[bare]
                            else:
                                if bare not in idx_chart_cache:
                                    ir = conn.execute("SELECT series_json FROM index_charts WHERE sym = ?", (bare,)).fetchone()
                                    idx_chart_cache[bare] = db._safe_json(ir["series_json"], None) if (ir and ir["series_json"]) else None
                                src_ser = idx_chart_cache[bare]
                        if src_ser is None and (mkt, bare) in best_non_idx:
                            src_r = best_non_idx[(mkt, bare)][1]
                            if src_r["sub"] != r["sub"]:
                                for sck in list(dict.fromkeys([f"{bare}.{mkt}", src_r["sym"], bare])):
                                    s_row = conn.execute(
                                        "SELECT market, series_json FROM user_charts WHERE sub = ? AND sym = ? LIMIT 1",
                                        (src_r["sub"], sck),
                                    ).fetchone()
                                    if not s_row or not s_row["series_json"] or s_row["market"] == opp_mkt:
                                        continue
                                    if s_row["market"] == "" and (src_r["sub"], opp_mkt, bare) in sub_mkt_peers:
                                        has_s_opp = conn.execute(
                                            "SELECT 1 FROM user_charts WHERE sub = ? AND sym = ? LIMIT 1",
                                            (src_r["sub"], f"{bare}.{opp_mkt}"),
                                        ).fetchone() is not None
                                        if not has_s_opp:
                                            continue
                                    src_ser = db._safe_json(s_row["series_json"], None)
                                    src_is_inr_chart = True
                                    if mkt == "US":
                                        s_inr = db._safe_opt_float(src_r["ltp"])
                                        s_usd = db._safe_opt_float(src_r["ltp_usd"])
                                        src_chart_fx = derive_implied_us_fx(s_inr, s_usd, saved_fx)
                                    break
                        if isinstance(src_ser, list) and src_ser:
                            src_dt = _series_last_dt(src_ser)
                            src_len = len(src_ser)
                            matches_ct = (not c_dt or src_dt == c_dt) and (ct_bars <= 0 or src_len == ct_bars)
                            if matches_ct:
                                if mkt == "US":
                                    if src_is_inr_chart:
                                        fx_rel = (eff_fx / src_chart_fx) if (src_chart_fx and src_chart_fx > 0) else 1.0
                                        out_ser = scale_series_prices(src_ser, fx_rel) if abs(fx_rel - 1.0) >= 1e-4 else src_ser
                                    else:
                                        out_ser = scale_series_prices(src_ser, eff_fx)
                                else:
                                    out_ser = src_ser
                                uc_up.append((db.safe_json_dumps(out_ser, separators=(",", ":")), mkt, r["sub"], uc_target["sym"]))
            if should_adopt_tech and isinstance(ht, dict) and c["as_of_date"] and not str(ht.get("lastDate") or "").strip():
                ht["lastDate"] = str(c["as_of_date"]).strip()[:10]
            # Preserve curated portfolio prose (summary/bull/bear) while adopting 100% canonical ratios + _typed
            merged_f = dict(cf)
            for prose_k in ("summary", "bull", "bear"):
                cur_p = str((hf or {}).get(prose_k) or "").strip()
                if cur_p and cur_p.lower() not in ("n/a", "na", "-", "—", "none", "null") and "Pending" not in cur_p and "Imported from broker" not in cur_p:
                    merged_f[prose_k] = cur_p
            r_tier = str(r["tier"] or "").strip()
            c_tier = str(c["tier"] or "").strip() or "B"
            eff_h_tier = c_tier if (not r_tier or (r_tier == "D") != (c_tier == "D")) else r_tier
            merged_f["tier"] = eff_h_tier
            ht_t_sc = db._safe_opt_float((ht or {}).get("t_score")) if isinstance(ht, dict) else None
            c_t_sc = db._safe_opt_float(c["tech_score"])
            c_sb_obj = db._safe_json(c["score_breakdown_json"], {})
            ht_t_sub = (ht or {}).get("techSub") if isinstance(ht, dict) and isinstance((ht or {}).get("techSub"), dict) else {}
            c_t_sub = c_sb_obj.get("technical") if isinstance(c_sb_obj, dict) and isinstance(c_sb_obj.get("technical"), dict) else {}
            if not should_adopt_tech and (
                (ht_t_sc is not None and c_t_sc is not None and abs(ht_t_sc - c_t_sc) > 0.01)
                or (bool(ht_t_sub) and ht_t_sub != c_t_sub)
            ):
                h_f_sc, h_t_sc, h_tot, h_sig, h_f_sub, h_reason = metrics.score_stock(
                    {"sym": bare, "market": mkt, "tier": eff_h_tier, "sector": r["sector"] or c["sector"] or "Other", "name": r["name"] or bare},
                    ht,
                    merged_f,
                )
                h_sb = db.safe_json_dumps(metrics.build_score_breakdown(h_f_sc, h_t_sc, h_tot, h_f_sub, ht))
                h_up.append((
                    eff_h_tier, h_f_sc, h_t_sc, h_tot, h_sig, h_reason,
                    h_sb, db.safe_json_dumps(merged_f), db.safe_json_dumps(ht), r["sub"], r["sym"],
                ))
            else:
                h_up.append((
                    eff_h_tier, c["fund_score"], c["tech_score"], c["score"], c["signal"], c["signal_reason"],
                    c["score_breakdown_json"], db.safe_json_dumps(merged_f), db.safe_json_dumps(ht), r["sub"], r["sym"],
                ))
        if uc_up:
            conn.executemany(
                "UPDATE user_charts SET series_json=?, market=? WHERE sub=? AND sym=?",
                uc_up,
            )
        if h_up:
            conn.executemany(
                """UPDATE holdings
                   SET tier=?, fund_score=?, tech_score=?, score=?, signal=?, signal_reason=?,
                       score_breakdown_json=?, fundamentals_json=?, tech_json=?
                   WHERE sub=? AND sym=?""",
                h_up,
            )

    return {"ok": True, "canonicalCount": count, "inSynced": len(in_up), "usSynced": len(us_up), "holdingsSynced": len(h_up)}


if __name__ == "__main__":
    c = db.get_conn()
    try:
        print(db.safe_json_dumps(backfill_canonical_from_db(c)))
    finally:
        c.close()
