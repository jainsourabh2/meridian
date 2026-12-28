"""Extended OHLCV technical indicators (29 indicators) computed from daily candles.
Re-exported by metrics.py as compute_extra(candles).
"""
import math


def _r(val, digits):
    """Round finite float to digits and normalize -0.0 to 0.0."""
    out = round(val, digits)
    return 0.0 if out == 0 else out


def _empty_extra():
    return {
        "ema9": None, "ema21": None, "emaBias": "N/A",
        "macd": None, "macdSig": None, "macdHist": None,
        "bbMid": None, "bbUp": None, "bbLo": None, "bbPctB": None, "bbBw": None, "bbSqueeze": False,
        "adx": None, "diPlus": None, "diMinus": None,
        "stochK": None, "stochD": None, "cci": None, "willR": None, "mfi": None,
        "obvTrend": "Flat", "vwap20": None, "superTrend": None, "stDir": "N/A",
        "pivot": None, "cross": "N/A",
        "roc14": None, "stochRsi": None, "uo": None,
        "psar": None, "psarDir": "N/A",
        "ichimokuTenkan": None, "ichimokuKijun": None, "ichimokuBias": "N/A",
        "kcUp": None, "kcLo": None, "kcSqueeze": False,
        "dcUp": None, "dcLo": None, "dcPos": None,
        "aroonUp": None, "aroonDown": None, "aroonOsc": None,
        "hv20": None, "cmf20": None,
    }


def _compute_adx(highs, lows, closes, n, wilder_smooth):
    if n < 29:
        return None, None, None
    trs, pdm, mdm = [], [], []
    for i in range(1, n):
        h, l, ph, pl, pc = highs[i], lows[i], highs[i - 1], lows[i - 1], closes[i - 1]
        trs.append(max(h - l, abs(h - pc), abs(l - pc)))
        up_m, dn_m = h - ph, pl - l
        pdm.append(up_m if (up_m > dn_m and up_m > 0) else 0.0)
        mdm.append(dn_m if (dn_m > up_m and dn_m > 0) else 0.0)
    atr_s = wilder_smooth(trs, 14)
    p_s = wilder_smooth(pdm, 14)
    m_s = wilder_smooth(mdm, 14)
    dxs = []
    for a, p, m_ in zip(atr_s, p_s, m_s):
        if a == 0:
            dxs.append(0.0)
        else:
            pdi, mdi = 100 * p / a, 100 * m_ / a
            dxs.append(100 * abs(pdi - mdi) / (pdi + mdi) if (pdi + mdi) > 0 else 0.0)
    adx_s = wilder_smooth(dxs, 14)
    if adx_s and atr_s[-1] > 0:
        return round(adx_s[-1], 1), round(100 * p_s[-1] / atr_s[-1], 1), round(100 * m_s[-1] / atr_s[-1], 1)
    return None, None, None


def _compute_supertrend(highs, lows, closes, n):
    if n < 12:
        return None, "N/A"
    p, mult = 10, 3.0
    trs = [highs[0] - lows[0]]
    for i in range(1, n):
        trs.append(max(highs[i] - lows[i], abs(highs[i] - closes[i - 1]), abs(lows[i] - closes[i - 1])))
    atr = [None] * n
    atr[p - 1] = sum(trs[:p]) / p
    for i in range(p, n):
        atr[i] = (atr[i - 1] * (p - 1) + trs[i]) / p
    fub, flb, st = [0.0] * n, [0.0] * n, [0.0] * n
    bull = True
    for i in range(p - 1, n):
        hl2 = (highs[i] + lows[i]) / 2
        bub, blb = hl2 + mult * atr[i], hl2 - mult * atr[i]
        if i == p - 1:
            fub[i], flb[i] = bub, blb
            bull = closes[i] >= hl2
        else:
            fub[i] = bub if (bub < fub[i - 1] or closes[i - 1] > fub[i - 1]) else fub[i - 1]
            flb[i] = blb if (blb > flb[i - 1] or closes[i - 1] < flb[i - 1]) else flb[i - 1]
            if bull and closes[i] < flb[i]:
                bull = False
            elif not bull and closes[i] > fub[i]:
                bull = True
        st[i] = flb[i] if bull else fub[i]
    return round(st[-1], 2), ("Bullish" if bull else "Bearish")


def _compute_psar(highs, lows, closes, n):
    if n < 5:
        return None, "N/A"
    bull_p = closes[1] >= closes[0]
    sar = lows[0] if bull_p else highs[0]
    ep = highs[1] if bull_p else lows[1]
    af = 0.02
    for i in range(2, n):
        nxt = sar + af * (ep - sar)
        if bull_p:
            nxt = min(nxt, lows[i - 1], lows[i - 2])
            if lows[i] < nxt:
                bull_p, sar, ep, af = False, max(ep, highs[i - 1], highs[i]), lows[i], 0.02
            else:
                sar = nxt
                if highs[i] > ep:
                    ep, af = highs[i], min(0.20, af + 0.02)
        else:
            nxt = max(nxt, highs[i - 1], highs[i - 2])
            if highs[i] > nxt:
                bull_p, sar, ep, af = True, min(ep, lows[i - 1], lows[i]), highs[i], 0.02
            else:
                sar = nxt
                if lows[i] < ep:
                    ep, af = lows[i], min(0.20, af + 0.02)
    if math.isfinite(sar) and sar > 0:
        return round(sar, 2), ("Bullish" if bull_p else "Bearish")
    return None, "N/A"


def _compute_ichimoku(highs, lows, ltp, n):
    tenkan = round((max(highs[-9:]) + min(lows[-9:])) / 2.0, 2) if n >= 9 else None
    kijun = round((max(highs[-26:]) + min(lows[-26:])) / 2.0, 2) if n >= 26 else None
    bias = "N/A"
    c_top = c_bot = None
    if n >= 78:
        ref = n - 27
        t_ref = (max(highs[ref - 8 : ref + 1]) + min(lows[ref - 8 : ref + 1])) / 2.0
        k_ref = (max(highs[ref - 25 : ref + 1]) + min(lows[ref - 25 : ref + 1])) / 2.0
        span_a = (t_ref + k_ref) / 2.0
        span_b = (max(highs[ref - 51 : ref + 1]) + min(lows[ref - 51 : ref + 1])) / 2.0
        c_top, c_bot = round(max(span_a, span_b), 2), round(min(span_a, span_b), 2)
        bias = "Above Cloud" if ltp > c_top else ("Below Cloud" if ltp < c_bot else "Inside Cloud")
    return tenkan, kijun, bias, c_top, c_bot


def _compute_stoch_rsi(closes, n):
    if n < 28:
        return None
    gains = [max(closes[i] - closes[i - 1], 0.0) for i in range(1, n)]
    losses = [max(closes[i - 1] - closes[i], 0.0) for i in range(1, n)]
    ag, al = sum(gains[:14]) / 14.0, sum(losses[:14]) / 14.0
    rsi_vals = [50.0 if (ag == 0 and al == 0) else (100.0 if al == 0 else 100.0 - 100.0 / (1.0 + ag / al))]
    for idx in range(14, len(gains)):
        ag = (ag * 13.0 + gains[idx]) / 14.0
        al = (al * 13.0 + losses[idx]) / 14.0
        rsi_vals.append(50.0 if (ag == 0 and al == 0) else (100.0 if al == 0 else 100.0 - 100.0 / (1.0 + ag / al)))
    if len(rsi_vals) < 14:
        return None
    raw_stoch = []
    for i in range(13, len(rsi_vals)):
        win_r = rsi_vals[i - 13 : i + 1]
        r_lo, r_hi = min(win_r), max(win_r)
        raw_stoch.append((win_r[-1] - r_lo) / (r_hi - r_lo) * 100.0 if (r_hi - r_lo) > 1e-9 else 50.0)
    # 3-period SMA smoothing (%K) matching TradingView/StockCharts StochRSI (14,14,3)
    if len(raw_stoch) >= 3:
        return round(sum(raw_stoch[-3:]) / 3.0, 1)
    return round(raw_stoch[-1], 1)


def _compute_uo(highs, lows, closes, n):
    if n < 29:
        return None
    bps, trs_u = [], []
    for i in range(1, n):
        tl, th = min(lows[i], closes[i - 1]), max(highs[i], closes[i - 1])
        bps.append(closes[i] - tl)
        trs_u.append(th - tl)

    def _avg(k):
        den = sum(trs_u[-k:])
        return (sum(bps[-k:]) / den) if den > 1e-12 else 0.5

    return round(100.0 * (4.0 * _avg(7) + 2.0 * _avg(14) + _avg(28)) / 7.0, 1)


def _compute_bollinger(closes, ltp, n):
    bb_mid = bb_up = bb_lo = bb_pctb = bb_bw = None
    bb_series = []
    for i in range(n):
        if i >= 19:
            win = closes[i - 19 : i + 1]
            m = sum(win) / 20
            sd = math.sqrt(sum((x - m) ** 2 for x in win) / 20)
            bb_series.append((round(m + 2 * sd, 2), round(m - 2 * sd, 2)))
        else:
            bb_series.append((None, None))
    if n >= 20:
        win = closes[-20:]
        m = sum(win) / 20
        sd = math.sqrt(sum((x - m) ** 2 for x in win) / 20)
        raw_up, raw_lo = m + 2 * sd, m - 2 * sd
        bb_mid, bb_up, bb_lo = round(m, 2), round(raw_up, 2), round(raw_lo, 2)
        bb_pctb = _r((ltp - raw_lo) / (raw_up - raw_lo) * 100, 1) if (raw_up - raw_lo) > 1e-9 else 50.0
        bb_bw = _r((raw_up - raw_lo) / m * 100, 1) if m > 0 else 0.0
    bb_squeeze = bool(bb_bw is not None and bb_bw < 10.0)
    return bb_mid, bb_up, bb_lo, bb_pctb, bb_bw, bb_squeeze, bb_series


def _compute_oscillators(highs, lows, closes, vols, ltp, n):
    stoch_k = stoch_d = None
    if n >= 16:
        ks = []
        for i in range(13, n):
            hh, ll = max(highs[i - 13 : i + 1]), min(lows[i - 13 : i + 1])
            ks.append(100 * (closes[i] - ll) / (hh - ll) if (hh - ll) > 0 else 50.0)
        stoch_k = round(sum(ks[-3:]) / 3, 1)
        if len(ks) >= 5:
            k3 = [sum(ks[j - 2 : j + 1]) / 3 for j in range(2, len(ks))]
            stoch_d = round(sum(k3[-3:]) / 3, 1)

    cci = None
    if n >= 20:
        tps = [(highs[i] + lows[i] + closes[i]) / 3 for i in range(n - 20, n)]
        sma_tp = sum(tps) / 20
        mad = sum(abs(x - sma_tp) for x in tps) / 20
        cci = _r((tps[-1] - sma_tp) / (0.015 * mad), 0) if mad > 0 else 0.0

    willr = hh14 = ll14 = None
    if n >= 14:
        hh, ll = max(highs[-14:]), min(lows[-14:])
        hh14, ll14 = round(hh, 4), round(ll, 4)
        willr = _r(-100 * (hh - ltp) / (hh - ll), 1) if (hh - ll) > 0 else -50.0

    mfi = None
    if n >= 15 and sum(vols[-14:]) > 0:
        pos_mf = neg_mf = 0.0
        for i in range(n - 14, n):
            tp = (highs[i] + lows[i] + closes[i]) / 3
            ptp = (highs[i - 1] + lows[i - 1] + closes[i - 1]) / 3
            rmf = tp * vols[i]
            if tp > ptp:
                pos_mf += rmf
            elif tp < ptp:
                neg_mf += rmf
        mfi = (50.0 if pos_mf == 0 else 100.0) if neg_mf == 0 else round(100 - 100 / (1 + pos_mf / neg_mf), 1)

    return stoch_k, stoch_d, cci, willr, hh14, ll14, mfi


def _compute_volume_indicators(highs, lows, closes, vols, n):
    obv = [0]
    for i in range(1, n):
        obv.append(obv[-1] + vols[i] if closes[i] > closes[i - 1] else (obv[-1] - vols[i] if closes[i] < closes[i - 1] else obv[-1]))
    obv_trend = "Flat"
    if n >= 20:
        diff_days = (sum(obv[-5:]) / 5 - sum(obv[-20:-15]) / 5) / (sum(vols[-20:]) / 20 or 1)
        obv_trend = "Accumulation" if diff_days > 1.5 else ("Distribution" if diff_days < -1.5 else "Flat")

    vwap20 = None
    if n >= 10:
        w = min(20, n)
        vv = sum(vols[n - w : n])
        if vv > 0:
            tv = sum(((highs[i] + lows[i] + closes[i]) / 3) * vols[i] for i in range(n - w, n))
            vwap20 = round(tv / vv, 2)

    cmf20 = None
    if n >= 20:
        vol_sum = sum(vols[-20:])
        if vol_sum > 0:
            mfv_sum = 0.0
            for i in range(n - 20, n):
                hl = highs[i] - lows[i]
                mfm = ((closes[i] - lows[i]) - (highs[i] - closes[i])) / hl if hl > 1e-12 else 0.0
                mfv_sum += mfm * vols[i]
            cmf20 = _r(max(-1.0, min(1.0, mfv_sum / vol_sum)), 2)

    return obv_trend, vwap20, cmf20


def _compute_channels_and_vol(highs, lows, closes, ltp, n, bb_up, bb_lo, ema_series):
    kc_up = kc_lo = None
    kc_squeeze = False
    if n >= 20:
        e20_val = ema_series(closes, 20)[-1]
        trs_k = [highs[0] - lows[0]] + [
            max(highs[i] - lows[i], abs(highs[i] - closes[i - 1]), abs(lows[i] - closes[i - 1]))
            for i in range(1, n)
        ]
        atr10 = sum(trs_k[:10]) / 10.0
        for i in range(10, n):
            atr10 = (atr10 * 9.0 + trs_k[i]) / 10.0
        kc_up, kc_lo = round(e20_val + 2.0 * atr10, 2), round(e20_val - 2.0 * atr10, 2)
        if bb_up is not None and bb_lo is not None and kc_up > kc_lo:
            kc_squeeze = bool(bb_up < kc_up and bb_lo > kc_lo)

    dc_up = dc_lo = dc_pos = None
    if n >= 20:
        raw_hi, raw_lo = max(highs[-20:]), min(lows[-20:])
        dc_up, dc_lo = round(raw_hi, 2), round(raw_lo, 2)
        dc_pos = round(max(0.0, min(100.0, (ltp - raw_lo) / (raw_hi - raw_lo) * 100.0)), 1) if (raw_hi - raw_lo) > 1e-9 else 50.0

    aroon_up = aroon_down = aroon_osc = None
    if n >= 26:
        wh, wl = highs[-26:], lows[-26:]
        max_h, min_l = max(wh), min(wl)
        aroon_up = round(max(i for i, v in enumerate(wh) if v == max_h) / 25.0 * 100.0, 1)
        aroon_down = round(max(i for i, v in enumerate(wl) if v == min_l) / 25.0 * 100.0, 1)
        aroon_osc = _r(aroon_up - aroon_down, 1)

    hv20 = None
    if n >= 21:
        log_rets = [math.log(closes[i] / closes[i - 1]) for i in range(n - 20, n) if closes[i] > 0 and closes[i - 1] > 0]
        if len(log_rets) == 20:
            mean_r = sum(log_rets) / 20.0
            hv20 = round(math.sqrt(sum((r - mean_r) ** 2 for r in log_rets) / 19.0) * math.sqrt(252.0) * 100.0, 1)

    return kc_up, kc_lo, kc_squeeze, dc_up, dc_lo, dc_pos, aroon_up, aroon_down, aroon_osc, hv20


def compute_extra_indicators(candles, clean_candles, ema_series, wilder_smooth):
    candles = clean_candles(candles)
    n = len(candles)
    if n == 0:
        return _empty_extra(), []

    highs = [c["high"] for c in candles]
    lows = [c["low"] for c in candles]
    closes = [c["close"] for c in candles]
    vols = [c.get("volume") or 0 for c in candles]
    ltp = closes[-1]

    e9 = ema_series(closes, 9)[-1] if n >= 9 else None
    e21 = ema_series(closes, 21)[-1] if n >= 21 else None
    if e9 is not None and e21 is not None:
        r9, r21 = round(e9, 2), round(e21, 2)
        ema_bias = "Bullish" if r9 > r21 else ("Bearish" if r9 < r21 else "Neutral")
    else:
        ema_bias = "N/A"

    macd_val = macd_sig = macd_hist_val = None
    if n >= 35:
        ml = [a - b for a, b in zip(ema_series(closes, 12), ema_series(closes, 26))]
        sg = ema_series(ml, 9)
        macd_val, macd_sig, macd_hist_val = _r(ml[-1], 2), _r(sg[-1], 2), _r(ml[-1] - sg[-1], 2)

    bb_mid, bb_up, bb_lo, bb_pctb, bb_bw, bb_squeeze, bb_series = _compute_bollinger(closes, ltp, n)
    adx, di_plus, di_minus = _compute_adx(highs, lows, closes, n, wilder_smooth)
    stoch_k, stoch_d, cci, willr, hh14, ll14, mfi = _compute_oscillators(highs, lows, closes, vols, ltp, n)
    obv_trend, vwap20, cmf20 = _compute_volume_indicators(highs, lows, closes, vols, n)
    st_val, st_dir = _compute_supertrend(highs, lows, closes, n)

    w_piv = min(20, n)
    pivot = round((max(highs[-w_piv:]) + min(lows[-w_piv:]) + closes[-1]) / 3, 2)
    if n >= 200:
        r50_c, r200_c = round(sum(closes[-50:]) / 50, 2), round(sum(closes[-200:]) / 200, 2)
        cross = "Golden" if r50_c > r200_c else ("Death" if r50_c < r200_c else "Neutral")
    else:
        cross = "N/A"

    ref_c14 = round(closes[-15], 4) if (n >= 15 and closes[-15] > 0) else None
    roc14 = _r((ltp - ref_c14) / ref_c14 * 100.0, 2) if ref_c14 else None
    stoch_rsi = _compute_stoch_rsi(closes, n)
    uo = _compute_uo(highs, lows, closes, n)
    psar_val, psar_dir = _compute_psar(highs, lows, closes, n)
    ichi_tenkan, ichi_kijun, ichi_bias, ichi_top, ichi_bot = _compute_ichimoku(highs, lows, ltp, n)
    kc_up, kc_lo, kc_squeeze, dc_up, dc_lo, dc_pos, aroon_up, aroon_down, aroon_osc, hv20 = (
        _compute_channels_and_vol(highs, lows, closes, ltp, n, bb_up, bb_lo, ema_series)
    )

    series = [
        [
            str(c["date"] or "").strip()[:10],
            round(c["close"], 2),
            round(sum(closes[i - 49 : i + 1]) / 50, 2) if i >= 49 else None,
            bb_series[i][0],
            bb_series[i][1],
            round(c["open"], 2),
            round(c["high"], 2),
            round(c["low"], 2),
        ]
        for i, c in enumerate(candles)
    ]

    extra = {
        "ema9": round(e9, 2) if e9 is not None else None,
        "ema21": round(e21, 2) if e21 is not None else None,
        "emaBias": ema_bias,
        "macd": macd_val, "macdSig": macd_sig, "macdHist": macd_hist_val,
        "bbMid": bb_mid, "bbUp": bb_up, "bbLo": bb_lo, "bbPctB": bb_pctb, "bbBw": bb_bw, "bbSqueeze": bb_squeeze,
        "adx": adx, "diPlus": di_plus, "diMinus": di_minus,
        "stochK": stoch_k, "stochD": stoch_d, "cci": cci, "willR": willr, "mfi": mfi,
        "obvTrend": obv_trend, "vwap20": vwap20, "superTrend": st_val, "stDir": st_dir,
        "pivot": pivot, "cross": cross,
        "roc14": roc14, "refC14": ref_c14, "stochRsi": stoch_rsi, "uo": uo,
        "hh14": hh14, "ll14": ll14,
        "psar": psar_val, "psarDir": psar_dir,
        "ichimokuTenkan": ichi_tenkan, "ichimokuKijun": ichi_kijun, "ichimokuBias": ichi_bias,
        "ichiSpanTop": ichi_top, "ichiSpanBot": ichi_bot,
        "kcUp": kc_up, "kcLo": kc_lo, "kcSqueeze": kc_squeeze,
        "dcUp": dc_up, "dcLo": dc_lo, "dcPos": dc_pos,
        "aroonUp": aroon_up, "aroonDown": aroon_down, "aroonOsc": aroon_osc,
        "hv20": hv20, "cmf20": cmf20,
    }
    return extra, series
