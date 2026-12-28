#!/usr/bin/env python3
"""Default enrichment templates, OHLCV technical derivation, and portfolio summary aggregation."""
import math
import db
import metrics
from index_sync_common import safe_float
from metrics_indicators import _empty_extra


def _safe_vol(v):
    n = safe_float(v)
    return n if n is not None and n > 0 else 0.0


def _num_or(val, default=0.0):
    n = safe_float(val)
    return default if n is None else n


def _r(val, digits):
    """Round finite float to digits and normalize -0.0 to 0.0."""
    out = round(val, digits)
    return 0.0 if out == 0 else out


def default_fund(name, tier="B"):
    return {
        "name": name,
        "tier": tier,
        "pe": "N/A",
        "pb": "N/A",
        "roe": "N/A",
        "roce": "N/A",
        "de": "N/A",
        "divYield": "N/A",
        "opm": "N/A",
        "npm": "N/A",
        "promoter": "N/A",
        "revGrowth": "N/A",
        "patGrowth": "N/A",
        "mcap": "N/A",
        "summary": "Imported from broker. Run a fundamental enrichment pass in Antigravity to populate ratios and commentary.",
        "bull": "Pending fundamental research.",
        "bear": "Pending fundamental research.",
    }


def default_tech(ltp):
    ltp_n = safe_float(ltp)
    ltp = ltp_n if (ltp_n is not None and ltp_n > 0) else 0.0
    s1 = round(ltp * 0.94, 2) if ltp else 0.0
    s2 = round(ltp * 0.88, 2) if ltp else 0.0
    r1 = round(ltp * 1.06, 2) if ltp else 0.0
    r2 = round(ltp * 1.12, 2) if ltp else 0.0
    sl = round(ltp * 0.92, 2) if ltp else 0.0
    return {
        **_empty_extra(),
        "bars": 0, "firstDate": "", "lastDate": "", "hi52": ltp, "lo52": ltp, "fromHi": 0.0, "fromLo": 0.0,
        "ret1M": None, "ret3M": None, "ret6M": None, "ret1Y": None,
        "s20": None, "s50": None, "s200": None, "rsi": None,
        "atr": 0.0, "atrPct": 0.0, "vrat": 0.0, "macdDir": "na",
        "s1": s1, "s2": s2, "r1": r1, "r2": r2, "sl": sl,
        "slPct": -8.0 if ltp else 0.0, "addRisk": False, "trend": "Pending",
        "note": "", "t_score": 20, "techSub": {},
        "pivot": ltp,
    }


def _is_in_band_ltp(ltp, last_close, lo_all, hi_all):
    """Return True if ltp lies within real candle extremes or a plausible single-session band around last_close."""
    if ltp is None or not math.isfinite(ltp) or ltp <= 0:
        return False
    if lo_all is not None and hi_all is not None and lo_all > 0 and hi_all > 0 and lo_all <= ltp <= hi_all:
        return True
    if last_close is not None and math.isfinite(last_close) and last_close > 0:
        return (0.5 * last_close) <= ltp <= (1.5 * last_close)
    return False


def compute_tech_from_candles(candles, ltp, tier, trusted_live=False):
    candles = metrics.clean_candles(candles)
    if not candles:
        return default_tech(ltp), []
    closes = [c["close"] for c in candles]
    last_close = closes[-1]
    ltp_n = safe_float(ltp)
    ltp = ltp_n if (ltp_n is not None and ltp_n > 0) else last_close
    vols = [_safe_vol(c.get("volume")) for c in candles]
    n = len(candles)
    s20 = metrics.sma(closes, 20)
    s50 = metrics.sma(closes, 50)
    s200 = metrics.sma(closes, 200)
    rsi = metrics.rsi14(closes)
    atr = metrics.atr14(candles)
    mh, md = metrics.macd_hist(closes)
    sup, res, lo_all, hi_all = metrics.swing_levels(candles, ltp, atr)
    allow_52w_stretch = bool(trusted_live) or _is_in_band_ltp(ltp, last_close, lo_all, hi_all)
    if lo_all is None or not math.isfinite(lo_all) or lo_all <= 0:
        lo_all = last_close if last_close > 0 else (ltp if ltp > 0 else 0.0)
    elif ltp > 0 and allow_52w_stretch:
        lo_all = min(lo_all, ltp)
    if hi_all is None or not math.isfinite(hi_all) or hi_all <= 0:
        hi_all = last_close if last_close > 0 else (ltp if ltp > 0 else 0.0)
    elif ltp > 0 and allow_52w_stretch:
        hi_all = max(hi_all, ltp)

    eff_atr = atr if (atr is not None and math.isfinite(atr) and atr > 0) else (ltp * 0.025 if ltp > 0 else 0.0)
    ref_c1m = round(closes[-22], 4) if (n > 21 and closes[-22] > 0) else None
    ref_c3m = round(closes[-64], 4) if (n > 63 and closes[-64] > 0) else None
    ref_c6m = round(closes[-127], 4) if (n > 126 and closes[-127] > 0) else None
    c1y_base = closes[-253] if n > 252 else (closes[0] if n >= 200 else None)
    ref_c1y = round(c1y_base, 4) if (c1y_base is not None and c1y_base > 0) else None
    r1m = _r((ltp - ref_c1m) / ref_c1m * 100.0, 1) if (ref_c1m and ltp > 0) else metrics.pct_ret(closes, 21)
    r3m = _r((ltp - ref_c3m) / ref_c3m * 100.0, 1) if (ref_c3m and ltp > 0) else metrics.pct_ret(closes, 63)
    r6m = _r((ltp - ref_c6m) / ref_c6m * 100.0, 1) if (ref_c6m and ltp > 0) else metrics.pct_ret(closes, 126)
    r1y = _r((ltp - ref_c1y) / ref_c1y * 100.0, 1) if (ref_c1y and ltp > 0) else (_r((closes[-1] - c1y_base) / c1y_base * 100, 1) if (c1y_base is not None and c1y_base > 0) else None)

    min_px = min(0.05, ltp * 0.1) if ltp > 0 else 0.05
    s1_note = ""
    if len(sup) == 0:
        s1 = max(min_px, min(lo_all, ltp) - 0.5 * eff_atr) if ltp > 0 else max(min_px, lo_all - 0.5 * eff_atr)
        s2 = max(min_px, s1 - 1.5 * eff_atr)
        s1_note = "AT_52W_LOW"
    elif len(sup) == 1:
        s1 = sup[0]
        s2 = max(min_px, s1 - 1.5 * eff_atr)
        if ltp and abs(s1 - lo_all) / ltp < 0.02:
            s1_note = "NEAR_52W_LOW"
    else:
        s1, s2 = sup[0], sup[1]

    if len(res) == 0:
        r1 = max(hi_all, ltp * 1.03)
        r2 = r1 + 1.5 * eff_atr
        if not s1_note and hi_all and (hi_all - ltp) / hi_all < 0.03:
            s1_note = "NEAR_52W_HIGH"
    elif len(res) == 1:
        r1 = res[0]
        r2 = hi_all if hi_all > r1 * 1.015 else r1 + 1.5 * eff_atr
    else:
        r1, r2 = res[0], res[1]

    sl = max(min_px, s1 - 0.5 * eff_atr)
    min_sl_pct = 0.015 if tier == "D" else 0.025
    if ltp and (ltp - sl) / ltp < min_sl_pct:
        sl = ltp * (1 - min_sl_pct)
    if ltp and (ltp - sl) / ltp > 0.15:
        sl = s1 * 0.985 if (ltp - s1 * 0.985) / ltp <= 0.15 else ltp * 0.88
    prec = 4 if (ltp > 0 and ltp < 1.0) else 2
    if sl >= s1 and (not ltp or (ltp - s1 * 0.98) / ltp <= 0.15):
        sl = round(s1 * 0.98, prec)
    if ltp > 0 and sl >= ltp:
        sl = round(ltp * (1 - min_sl_pct), prec)

    sl_pct = (sl - ltp) / ltp * 100 if ltp else 0.0
    from_hi = (ltp - hi_all) / hi_all * 100 if hi_all else 0.0
    from_lo = (ltp - lo_all) / lo_all * 100 if lo_all else 0.0
    v5 = sum(vols[-5:]) / min(5, len(vols)) if vols else 0
    v20 = sum(vols[-20:]) / min(20, len(vols)) if vols else 1
    vrat = v5 / v20 if v20 else 0

    trend = _classify_sma_trend(ltp, s20, s50, s200, default_label="New IPO")
    tr_sc = _compute_trend_subscore(ltp, s20, s50, s200, fallback=8)

    rsi_r = round(rsi, 1) if rsi is not None else None
    mom_sc = 4
    if rsi_r is not None:
        mom_sc = 8 if 50 <= rsi_r <= 68 else 6 if (42 <= rsi_r < 50 or 68 < rsi_r <= 75) else 4 if rsi_r > 75 else 3 if 32 <= rsi_r < 42 else 1

    macd_sc, macd_dir = 4, "na"
    if mh is not None and md is not None:
        if mh > 0 and md > 0: macd_sc, macd_dir = 8, "positive_rising"
        elif mh <= 0 and md > 0: macd_sc, macd_dir = 5, "negative_rising"
        elif mh > 0 and md <= 0: macd_sc, macd_dir = 4, "positive_falling"
        else: macd_sc, macd_dir = 1, "negative_falling"

    ret_sc = _compute_returns_subscore(r3m, r1m, from_hi)
    t_score = tr_sc + mom_sc + macd_sc + ret_sc
    tech_sub = {"trend": tr_sc, "momentum": mom_sc, "macd": macd_sc, "returns": ret_sc}

    extra, series = metrics.compute_extra(candles)

    tech = {
        "bars": n, "firstDate": str(candles[0].get("date") or "").strip()[:10], "lastDate": str(candles[-1].get("date") or "").strip()[:10],
        "hi52": round(hi_all, 2), "lo52": round(lo_all, 2),
        "fromHi": _r(from_hi, 1), "fromLo": _r(from_lo, 1),
        "ret1M": r1m, "ret3M": r3m, "ret6M": r6m, "ret1Y": r1y,
        "refC1M": ref_c1m, "refC3M": ref_c3m, "refC6M": ref_c6m, "refC1Y": ref_c1y,
        "s20": round(s20, 2) if s20 is not None else None,
        "s50": round(s50, 2) if s50 is not None else None,
        "s200": round(s200, 2) if s200 is not None else None,
        "rsi": rsi_r,
        "atr": round(atr, 2), "atrPct": round(atr / ltp * 100, 1) if ltp else 0.0,
        "vrat": round(vrat, 2), "macdDir": macd_dir,
        "s1": round(s1, prec), "s2": round(s2, prec), "r1": round(r1, prec), "r2": round(r2, prec),
        "sl": round(sl, prec), "slPct": _r(sl_pct, 1),
        "addRisk": False, "trend": trend, "note": s1_note,
        "t_score": t_score, "techSub": tech_sub, **extra,
    }
    tech = sync_tech_with_live_ltp(tech, ltp, allow_52w_stretch=allow_52w_stretch)
    return tech, series


_TECH_POS_PRICE_KEYS = (
    "s1", "s2", "r1", "r2", "sl", "s20", "s50", "s200", "hi52", "lo52",
    "atr", "pivot", "bbUp", "bbMid", "bbLo", "ema9", "ema20", "ema21",
    "stVal", "superTrend", "vwap", "vwap20", "psar",
    "kcUp", "kcLo", "dcUp", "dcLo", "ichimokuTenkan", "ichimokuKijun",
    "ichiSpanTop", "ichiSpanBot", "hh14", "ll14",
    "refC14", "refC1M", "refC3M", "refC6M", "refC1Y",
)
_TECH_SIGNED_PRICE_KEYS = ("macd", "macdSig", "macdHist")
_TECH_4DEC_PRICE_KEYS = {"refC14", "refC1M", "refC3M", "refC6M", "refC1Y", "hh14", "ll14"}


def derive_implied_us_fx(ltp_inr, ltp_usd, ref_fx, min_fx=40.0, max_fx=200.0):
    """Derive implied USD/INR from stored INR and 4-dec USD prices only when divergence exceeds rounding tolerance."""
    inr = safe_float(ltp_inr)
    usd = safe_float(ltp_usd)
    ref = safe_float(ref_fx)
    ref_ok = ref if (ref is not None and min_fx <= ref <= max_fx) else None
    if inr is not None and inr > 0 and usd is not None and usd > 0:
        if ref_ok is not None:
            tol = 0.005 + 0.00005 * ref_ok + 1e-9
            if abs(usd * ref_ok - inr) <= tol:
                return ref_ok
        cand = inr / usd
        if min_fx <= cand <= max_fx:
            return cand
    return ref_ok if ref_ok is not None else ref


def scale_tech_prices(tech, ratio, px_hint=None):
    """Scale price-denominated technical fields by ratio preserving 4-dec anchor and sub-1.0 penny-stock precision."""
    r = safe_float(ratio)
    if not isinstance(tech, dict) or r is None or r <= 0 or abs(r - 1.0) < 1e-4:
        return tech
    t = dict(tech)
    px = safe_float(px_hint)
    sub_unit_px = px is not None and 0 < px < 1.0
    for k in _TECH_POS_PRICE_KEYS:
        v = safe_float(t.get(k))
        if v is not None and v > 0:
            scaled = v * r
            if math.isfinite(scaled):
                k_prec = 4 if (k in _TECH_4DEC_PRICE_KEYS or scaled < 1.0 or sub_unit_px) else 2
                t[k] = round(scaled, k_prec)
    for k in _TECH_SIGNED_PRICE_KEYS:
        v = safe_float(t.get(k))
        if v is not None:
            scaled = v * r
            if math.isfinite(scaled):
                t[k] = round(scaled, 4 if (abs(scaled) < 1.0 or sub_unit_px) else 2)
    return t


def scale_series_prices(series, ratio):
    """Scale compact chart series OHLCV/BB/SMA price columns [1..7] by FX/split ratio."""
    r = safe_float(ratio)
    if not isinstance(series, list) or not series or r is None or r <= 0 or abs(r - 1.0) < 1e-4:
        return series
    out = []
    for pt in series:
        if not isinstance(pt, list) or len(pt) < 2:
            out.append(pt)
            continue
        np = list(pt)
        for i in range(1, min(8, len(np))):
            v = safe_float(np[i])
            if v is not None:
                scaled = v * r
                if math.isfinite(scaled):
                    np[i] = round(scaled, 2)
        out.append(np)
    return out


def _classify_sma_trend(px, s20, s50, s200, default_label=None):
    if s200 is not None and s50 is not None and s20 is not None:
        if px > s20 > s50 > s200: return "Strong Up"
        if px > s50 and px > s200: return "Uptrend"
        if px < s20 < s50 < s200: return "Strong Down"
        if px < s50 and px < s200: return "Downtrend"
        if px > s50 and px < s200: return "Recovering"
        if px < s50 and px > s200: return "Pullback"
        return "Mixed"
    if s50 is not None and s20 is not None:
        if px > s20 and px > s50: return "Uptrend"
        if px < s20 and px < s50: return "Downtrend"
        return "Sideways"
    return default_label


def _compute_trend_subscore(px, s20, s50, s200, fallback=8):
    if s200 is not None and s50 is not None and s20 is not None:
        return (4 if px > s20 else 0) + (6 if px > s50 else 0) + (6 if px > s200 else 0)
    if s50 is not None and s20 is not None:
        return (7 if px > s20 else 0) + (9 if px > s50 else 0)
    if s20 is not None:
        return 11 if px > s20 else 5
    return fallback


def _compute_returns_subscore(r3m, r1m, from_hi):
    ret_sc = 0
    if r3m is not None:
        ret_sc += 4 if r3m > 12 else 3 if r3m > 3 else 2 if r3m > -6 else 1 if r3m > -18 else 0
    elif r1m is not None:
        ret_sc += 4 if r1m > 6 else 3 if r1m > 1 else 2 if r1m > -4 else 0
    else:
        ret_sc += 2
    if from_hi is not None:
        ret_sc += 4 if from_hi > -10 else 3 if from_hi > -20 else 2 if from_hi > -35 else 1 if from_hi > -50 else 0
    else:
        ret_sc += 2
    return ret_sc


def _sync_sr_and_sl_levels(t, px, prec, eff_atr, min_px):
    """Keep intraday support/resistance/stop-loss bracketed around live LTP (sl < s1 < px < r1, max 15% SL distance)."""
    sl = safe_float(t.get("sl"))
    if sl is not None and sl > 0:
        t["slPct"] = round((sl - px) / px * 100.0, 1)

    s1 = safe_float(t.get("s1"))
    s2 = safe_float(t.get("s2"))
    if s1 is not None and s1 > 0 and px <= s1:
        next_s1 = s2 if (s2 is not None and 0 < s2 < px) else max(min_px, px - 0.5 * eff_atr)
        next_s2 = max(min_px, next_s1 - 1.5 * eff_atr)
        t["s1"] = round(next_s1, prec)
        t["s2"] = round(next_s2, prec)
        s1 = t["s1"]
        if sl is not None and sl >= next_s1:
            t["sl"] = round(max(min_px, next_s1 * 0.98), prec)
            sl = t["sl"]
            t["slPct"] = round((sl - px) / px * 100.0, 1)
    if sl is not None and sl >= px:
        cap_sl = min(s1 * 0.98, px * 0.975) if (s1 is not None and 0 < s1 < px) else (px * 0.975)
        t["sl"] = round(max(min_px, cap_sl), prec)
        sl = t["sl"]
        t["slPct"] = round((sl - px) / px * 100.0, 1)
    if sl is not None and sl > 0 and (px - sl) / px > 0.15:
        cap_15 = s1 * 0.985 if (s1 is not None and 0 < s1 < px and (px - s1 * 0.985) / px <= 0.15) else px * 0.88
        t["sl"] = round(max(min_px, cap_15), prec)
        sl = t["sl"]
        t["slPct"] = round((sl - px) / px * 100.0, 1)

    r1 = safe_float(t.get("r1"))
    r2 = safe_float(t.get("r2"))
    if r1 is not None and r1 > 0 and px >= r1:
        next_r1 = r2 if (r2 is not None and r2 > px) else max(px + 0.5 * eff_atr, px * 1.03)
        t["r1"] = round(next_r1, prec)
        t["r2"] = round(next_r1 + 1.5 * eff_atr, prec)


def _sync_directional_indicators(t, px, prec, allow_52w_stretch):
    bb_up = safe_float(t.get("bbUp"))
    bb_lo = safe_float(t.get("bbLo"))
    if bb_up is not None and bb_lo is not None and (bb_up - bb_lo) > 1e-9:
        t["bbPctB"] = round((px - bb_lo) / (bb_up - bb_lo) * 100.0, 1)

    dc_up = safe_float(t.get("dcUp"))
    dc_lo = safe_float(t.get("dcLo"))
    if dc_up is not None and dc_lo is not None and dc_up > 0 and dc_lo > 0:
        if allow_52w_stretch and px > dc_up:
            dc_up = round(px, prec)
            t["dcUp"] = dc_up
        if allow_52w_stretch and px < dc_lo:
            dc_lo = round(px, prec)
            t["dcLo"] = dc_lo
        if (dc_up - dc_lo) > 1e-9:
            t["dcPos"] = round(max(0.0, min(100.0, (px - dc_lo) / (dc_up - dc_lo) * 100.0)), 1)

    st_val = safe_float(t.get("superTrend"))
    if st_val is not None and st_val > 0 and t.get("stDir") not in (None, "", "N/A"):
        t["stDir"] = "Bullish" if px >= st_val else "Bearish"

    psar_val = safe_float(t.get("psar"))
    if psar_val is not None and psar_val > 0 and t.get("psarDir") not in (None, "", "N/A"):
        t["psarDir"] = "Bullish" if px >= psar_val else "Bearish"

    ichi_top = safe_float(t.get("ichiSpanTop"))
    ichi_bot = safe_float(t.get("ichiSpanBot"))
    if ichi_top is not None and ichi_bot is not None and ichi_top > 0 and ichi_bot > 0 and t.get("ichimokuBias") not in (None, "", "N/A"):
        t["ichimokuBias"] = "Above Cloud" if px > ichi_top else ("Below Cloud" if px < ichi_bot else "Inside Cloud")

    hh14 = safe_float(t.get("hh14"))
    ll14 = safe_float(t.get("ll14"))
    if hh14 is not None and ll14 is not None and hh14 > 0 and ll14 > 0:
        cur_hh, cur_ll = max(hh14, px), min(ll14, px)
        t["willR"] = (round(-100.0 * (cur_hh - px) / (cur_hh - cur_ll), 1) + 0.0) if (cur_hh - cur_ll) > 1e-9 else -50.0

    ref14 = safe_float(t.get("refC14"))
    if ref14 is not None and ref14 > 0:
        t["roc14"] = _r((px - ref14) / ref14 * 100.0, 2)
    for rk, tk in (("refC1M", "ret1M"), ("refC3M", "ret3M"), ("refC6M", "ret6M"), ("refC1Y", "ret1Y")):
        rv = safe_float(t.get(rk))
        if rv is not None and rv > 0:
            t[tk] = _r((px - rv) / rv * 100.0, 1)

    e9 = safe_float(t.get("ema9"))
    e21 = safe_float(t.get("ema21"))
    if e9 is not None and e21 is not None and t.get("emaBias") not in (None, "", "N/A"):
        t["emaBias"] = "Bullish" if e9 > e21 else ("Bearish" if e9 < e21 else "Neutral")


def _sync_trend_and_subscores(t, px, lo52, hi52):
    s20 = safe_float(t.get("s20"))
    s50 = safe_float(t.get("s50"))
    s200 = safe_float(t.get("s200"))
    if "vsSma20" in t and s20 is not None and s20 > 0:
        t["vsSma20"] = round((px - s20) / s20 * 100.0, 1)
    if "vsSma50" in t and s50 is not None and s50 > 0:
        t["vsSma50"] = round((px - s50) / s50 * 100.0, 1)
    if "vsSma200" in t and s200 is not None and s200 > 0:
        t["vsSma200"] = round((px - s200) / s200 * 100.0, 1)
    next_trend = _classify_sma_trend(px, s20, s50, s200)
    if next_trend is not None:
        t["trend"] = next_trend

    has_52w_range = bool(
        (t.get("bars") or 0) >= 20
        and hi52 is not None
        and lo52 is not None
        and lo52 > 0
        and hi52 > lo52
    )
    if has_52w_range and px <= lo52 * 1.005:
        t["note"] = "AT_52W_LOW"
    elif has_52w_range and (px - lo52) / lo52 <= 0.025:
        t["note"] = "NEAR_52W_LOW"
    elif has_52w_range and (hi52 - px) / hi52 <= 0.03:
        t["note"] = "NEAR_52W_HIGH"
    elif t.get("note") in ("AT_52W_LOW", "NEAR_52W_LOW", "NEAR_52W_HIGH"):
        t["note"] = ""

    raw_sub = t.get("techSub") if isinstance(t.get("techSub"), dict) else None
    if raw_sub is not None and ("momentum" in raw_sub or "macd" in raw_sub or "trend" in raw_sub):
        raw_tr = safe_float(raw_sub.get("trend"))
        tr_fallback = int(round(raw_tr)) if raw_tr is not None else 8
        tr_sc = _compute_trend_subscore(px, s20, s50, s200, fallback=tr_fallback)
        ret_sc = _compute_returns_subscore(safe_float(t.get("ret3M")), safe_float(t.get("ret1M")), safe_float(t.get("fromHi")))
        raw_mom = safe_float(raw_sub.get("momentum"))
        raw_macd = safe_float(raw_sub.get("macd"))
        mom_sc = int(round(raw_mom)) if raw_mom is not None else 4
        macd_sc = int(round(raw_macd)) if raw_macd is not None else 4
        t["techSub"] = {"trend": tr_sc, "momentum": mom_sc, "macd": macd_sc, "returns": ret_sc}
        t["t_score"] = max(0, min(40, tr_sc + mom_sc + macd_sc + ret_sc))


def detect_split_ratio(ltp, old_close, new_prev_close):
    """Detect intraday ex-split / ex-bonus jump (aligned with 0.72 / 1.85 threshold) before EOD candles sync."""
    px = safe_float(ltp)
    oc = safe_float(old_close)
    npc = safe_float(new_prev_close)
    if px is None or px <= 0 or oc is None or oc <= 0 or npc is None or npc <= 0:
        return None
    split_ratio = npc / oc
    if split_ratio > 0 and (split_ratio <= 0.72 or split_ratio >= 1.85) and abs(px - npc) / npc < 0.25:
        return split_ratio
    return None


def sync_tech_with_live_ltp(tech, ltp, old_close=None, new_prev_close=None, allow_52w_stretch=True):
    """Keep LTP-relative technical fields consistent when live quotes update between candle syncs."""
    if not isinstance(tech, dict):
        return tech
    px = safe_float(ltp)
    if px is None or px <= 0:
        return tech
    t = dict(tech)
    prec = 4 if px < 1.0 else 2

    # Guard against intraday ex-split / ex-bonus jumps (aligned with 0.72 / 1.85 split detection) before EOD candles sync
    split_ratio = detect_split_ratio(px, old_close, new_prev_close)
    if split_ratio is not None:
        t = scale_tech_prices(t, split_ratio, px_hint=px)

    hi52 = safe_float(t.get("hi52"))
    lo52 = safe_float(t.get("lo52"))
    if hi52 is not None and hi52 > 0:
        if allow_52w_stretch and px > hi52:
            hi52 = round(px, prec)
            t["hi52"] = hi52
        t["fromHi"] = _r((px - hi52) / hi52 * 100.0, 1)
    if lo52 is not None and lo52 > 0:
        if allow_52w_stretch and px < lo52:
            lo52 = round(px, prec)
            t["lo52"] = lo52
        t["fromLo"] = _r((px - lo52) / lo52 * 100.0, 1)

    atr = safe_float(t.get("atr"))
    if atr is not None and atr >= 0:
        t["atrPct"] = round((atr / px) * 100.0, 1)
    eff_atr = atr if (atr is not None and atr > 0) else (px * 0.025)
    min_px = min(0.05, px * 0.1)

    _sync_sr_and_sl_levels(t, px, prec, eff_atr, min_px)
    _sync_directional_indicators(t, px, prec, allow_52w_stretch)
    _sync_trend_and_subscores(t, px, lo52, hi52)
    return t


def compute_summary_and_sectors(holdings, last_usd_inr, existing_summary=None):
    """Recompute holding weights, sector allocations, and unified portfolio summary metrics."""
    total_inv = round(sum(_num_or(h.get("inv"), 0.0) for h in holdings), 2)
    total_cur = round(sum(_num_or(h.get("cur"), 0.0) for h in holdings), 2)
    total_pnl = round(sum(_num_or(h.get("pnl"), 0.0) for h in holdings), 2)
    total_day = round(sum(_num_or(h.get("dayChg"), 0.0) for h in holdings), 2)
    prev_total = total_cur - total_day

    for h in holdings:
        h["wt"] = round((_num_or(h.get("cur"), 0.0) / total_cur * 100) if total_cur > 0 else 0.0, 2)

    winners = [h for h in holdings if _num_or(h.get("pnl"), 0.0) >= 0]
    losers_h = [h for h in holdings if _num_or(h.get("pnl"), 0.0) < 0]

    sec_map = {}
    for h in holdings:
        sec_name = h.get("sector") or "Other"
        s = sec_map.setdefault(sec_name, {"sector": sec_name, "count": 0, "inv": 0.0, "cur": 0.0, "pnl": 0.0})
        s["count"] += 1
        s["inv"] += _num_or(h.get("inv"), 0.0)
        s["cur"] += _num_or(h.get("cur"), 0.0)
        s["pnl"] += _num_or(h.get("pnl"), 0.0)
    sectors = []
    for s in sec_map.values():
        s["inv"] = round(s["inv"], 2)
        s["cur"] = round(s["cur"], 2)
        s["pnl"] = round(s["pnl"], 2)
        s["wt"] = round((s["cur"] / total_cur * 100) if total_cur > 0 else 0.0, 2)
        s["retPct"] = round((s["pnl"] / s["inv"] * 100) if s["inv"] > 0 else 0.0, 2)
        sectors.append(s)
    sectors.sort(key=lambda x: x["cur"], reverse=True)

    sig_counts = {k: 0 for k in ("Strong Buy", "Buy", "Hold", "Sell", "Strong Sell")}
    for h in holdings:
        if h.get("signal") in sig_counts:
            sig_counts[h["signal"]] += 1

    by_cur = sorted(holdings, key=lambda x: _num_or(x.get("cur"), 0.0), reverse=True)
    by_pnl = sorted(winners, key=lambda x: _num_or(x.get("pnl"), 0.0), reverse=True)
    us_h = [h for h in holdings if h.get("market") == "US" or str(h.get("exch") or "").upper() in db.US_EXCH]
    psu_h = [h for h in holdings if h.get("isPsu")]
    us_cur = round(sum(_num_or(h.get("cur"), 0.0) for h in us_h), 2)
    psu_cur = round(sum(_num_or(h.get("cur"), 0.0) for h in psu_h), 2)

    summ = dict(existing_summary) if isinstance(existing_summary, dict) else {}
    summ.update({
        "count": len(holdings),
        "inCount": len(holdings) - len(us_h),
        "usCount": len(us_h),
        "usCur": us_cur,
        "usWt": round((us_cur / total_cur * 100) if total_cur > 0 else 0.0, 1),
        "usdInr": last_usd_inr,
        "nseCount": sum(1 for h in holdings if str(h.get("exch") or "").upper() == "NSE"),
        "bseCount": sum(1 for h in holdings if str(h.get("exch") or "").upper() == "BSE"),
        "invested": total_inv, "current": total_cur, "pnl": total_pnl,
        "pnlPct": round((total_pnl / total_inv * 100) if total_inv > 0 else 0.0, 2),
        "dayChg": total_day,
        "dayPct": round((total_day / prev_total * 100) if prev_total > 0 else 0.0, 2),
        "winnersCount": len(winners),
        "winnersInv": round(sum(_num_or(h.get("inv"), 0.0) for h in winners), 2),
        "winnersCur": round(sum(_num_or(h.get("cur"), 0.0) for h in winners), 2),
        "winnersPnl": round(sum(_num_or(h.get("pnl"), 0.0) for h in winners), 2),
        "losersCount": len(losers_h),
        "losersInv": round(sum(_num_or(h.get("inv"), 0.0) for h in losers_h), 2),
        "losersCur": round(sum(_num_or(h.get("cur"), 0.0) for h in losers_h), 2),
        "losersPnl": round(sum(_num_or(h.get("pnl"), 0.0) for h in losers_h), 2),
        "psuCount": len(psu_h),
        "psuCur": psu_cur,
        "psuWt": round((psu_cur / total_cur * 100) if total_cur > 0 else 0.0, 1),
        "financialsWt": round(sum(s["wt"] for s in sectors if "bank" in s["sector"].lower() or "financ" in s["sector"].lower()), 1),
        "top2PnlShare": round((sum(_num_or(h.get("pnl"), 0.0) for h in by_pnl[:2]) / total_pnl * 100) if total_pnl > 0 else 0.0, 1),
        "top5Wt": round(sum(_num_or(h.get("wt"), 0.0) for h in by_cur[:5]), 1),
        "top10Wt": round(sum(_num_or(h.get("wt"), 0.0) for h in by_cur[:10]), 1),
        "signalCounts": sig_counts,
    })
    return summ, sectors


def build_portfolio_payload(holdings, total_cash, last_usd_inr, existing_summary=None):
    summary, sectors = compute_summary_and_sectors(holdings, last_usd_inr, existing_summary=existing_summary)
    return {
        "asOf": db.ist_now().strftime("%Y-%m-%d"),
        "cash": round(_num_or(total_cash, 0.0), 2),
        "summary": summary,
        "sectors": sectors,
        "holdings": holdings,
    }
