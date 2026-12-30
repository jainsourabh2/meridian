#!/usr/bin/env python3
"""Split-adjusted 1Y daily OHLCV, corporate-action back-adjustment, and TTM fundamentals via Yahoo Finance."""
import json
import re
import time
from datetime import datetime, timedelta, timezone
from urllib.parse import quote, urlparse

import requests

import index_sync_common as isc

YAHOO_HOSTS = ("query2.finance.yahoo.com", "query1.finance.yahoo.com")
ALLOWED_YAHOO_HOSTS = {"query1.finance.yahoo.com", "query2.finance.yahoo.com", "fc.yahoo.com"}
MAX_CHART_BYTES = 2 * 1024 * 1024
MAX_SUMMARY_BYTES = 2 * 1024 * 1024
MAX_V7_BYTES = 4 * 1024 * 1024
MAX_CRUMB_BYTES = 64 * 1024

HDR = {
    "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
    "Accept": "application/json,text/plain,*/*",
}

STANDARD_SPLIT_FACTORS = (0.05, 0.1, 0.2, 0.25, 0.5, 1.25, 1.5, 2.0, 2.5, 3.0, 4.0, 5.0, 10.0, 20.0)


def _sf(v):
    return isc.safe_float(v)


def _raw(d, key):
    if not isinstance(d, dict):
        return None
    val = d.get(key)
    if isinstance(val, dict):
        return _sf(val.get("raw"))
    return _sf(val)


def _snap_split_factor(raw_ratio):
    if raw_ratio is None or raw_ratio <= 0:
        return None
    for std in STANDARD_SPLIT_FACTORS:
        if abs(raw_ratio - std) / std <= 0.06:
            return std
    return raw_ratio


def _detect_bar_split_factor(prev_c, cur_o, cur_c, cur_prev=None, kite_strict=False):
    """Return split/bonus adjustment factor if bar i shows an unadjusted corporate action, else None.
    Uses NSE Bhavcopy PrvsClsgPric (`cur_prev`) when present so genuine market crashes never false-trigger."""
    if not prev_c or prev_c <= 0 or not cur_c or cur_c <= 0 or not cur_o or cur_o <= 0:
        return None
    if cur_prev is not None and cur_prev > 0:
        # Official exchange previous close matches prior bar -> real market crash/rally, NOT a split,
        # UNLESS the overnight cliff matches an unmistakable split/bonus/demerger (>=48% drop or >=95% jump
        # with tight intraday range) where the exchange feed failed to adjust PrvsClsgPric.
        if abs(cur_prev - prev_c) / prev_c <= 0.02:
            pct_c_chk = (cur_c - prev_c) / prev_c
            pct_o_chk = (cur_o - prev_c) / prev_c
            drift_chk = abs(cur_c - cur_o) / cur_o
            is_unadjusted_down = pct_c_chk <= -0.48 and pct_o_chk <= -0.42 and drift_chk <= 0.22
            is_unadjusted_up = pct_c_chk >= 0.95 and pct_o_chk >= 0.80 and drift_chk <= 0.22
            if is_unadjusted_down or is_unadjusted_up:
                return _snap_split_factor(prev_c / cur_o)
            return None
        # Official exchange previous close was adjusted for split/bonus/demerger -> exact exchange ratio
        ratio_prev = cur_prev / prev_c
        if ratio_prev <= 0.85 or ratio_prev >= 1.50:
            raw_r = prev_c / cur_prev
            for std in STANDARD_SPLIT_FACTORS:
                if abs(raw_r - std) / std <= 0.005:
                    return std
            return raw_r
        # Moderate adjustment (e.g. 3-14% ex-dividend) -> do not fall through to blind price heuristic
        return None
    pct_c = (cur_c - prev_c) / prev_c
    pct_o = (cur_o - prev_c) / prev_c
    intraday_drift = abs(cur_c - cur_o) / cur_o
    down_thresh = -0.48 if kite_strict else -0.28
    open_down_thresh = -0.42 if kite_strict else -0.22
    is_down_split = pct_c <= down_thresh and pct_o <= open_down_thresh and intraday_drift <= 0.22
    is_up_split = pct_c >= 0.80 and pct_o >= 0.60 and intraday_drift <= 0.22
    if not (is_down_split or is_up_split):
        return None
    return _snap_split_factor(prev_c / cur_o)


def has_unadjusted_split_jump(candles, kite_strict=False):
    """Return True if a candle series has a likely unadjusted split/bonus/demerger discontinuity."""
    if not isinstance(candles, list) or len(candles) < 3:
        return False
    prev_c = None
    for bar in candles:
        if not isinstance(bar, dict):
            continue
        c = _sf(bar.get("close"))
        o = _sf(bar.get("open")) or c
        cur_prev = _sf(bar.get("prev"))
        if c is None or c <= 0:
            continue
        if prev_c is not None and _detect_bar_split_factor(prev_c, o, c, cur_prev=cur_prev, kite_strict=kite_strict) is not None:
            return True
        prev_c = c
    return False


def adjust_unadjusted_splits(candles, kite_strict=False):
    """Back-adjust pre-split/bonus/demerger OHLCV bars in raw Bhavcopy series so indicators stay continuous."""
    if not isinstance(candles, list) or len(candles) < 3:
        return candles
    out = [dict(b) if isinstance(b, dict) else b for b in candles]
    for i in range(1, len(out)):
        prev_bar = out[i - 1]
        cur_bar = out[i]
        if not isinstance(prev_bar, dict) or not isinstance(cur_bar, dict):
            continue
        prev_c = _sf(prev_bar.get("close"))
        cur_c = _sf(cur_bar.get("close"))
        cur_o = _sf(cur_bar.get("open")) or cur_c
        cur_prev = _sf(cur_bar.get("prev"))
        factor = _detect_bar_split_factor(prev_c, cur_o, cur_c, cur_prev=cur_prev, kite_strict=kite_strict)
        if not factor or factor <= 0:
            continue
        for j in range(0, i):
            b = out[j]
            if not isinstance(b, dict):
                continue
            for pk in ("open", "high", "low", "close", "prev"):
                pv = _sf(b.get(pk))
                if pv is not None and pv > 0:
                    b[pk] = round(pv / factor, 4)
            vol = _sf(b.get("volume"))
            if vol is not None and vol > 0:
                b["volume"] = round(vol * factor, 2)
        if cur_prev is not None and cur_prev > 0 and abs(cur_prev - prev_c) / prev_c <= 0.05:
            cur_bar["prev"] = round(cur_prev / factor, 4)
    return out


def _normalize_yahoo_sym(sym, suffix=""):
    clean = str(sym or "").strip().upper()
    pat = r"\^?[A-Z0-9][A-Z0-9.&-]{0,18}" if not suffix else r"[A-Z0-9][A-Z0-9.&-]{0,18}"
    if not clean or ".." in clean or not re.fullmatch(pat, clean):
        return ""
    y_sym = clean
    if suffix in (".NS", ".BO"):
        if y_sym.endswith((".NS", ".BO")):
            y_sym = y_sym[:-3]
        if y_sym.endswith("-BE"):
            y_sym = y_sym[:-3]
        y_sym = f"{y_sym}{suffix}"
    else:
        y_sym = y_sym.replace(".", "-")
    return y_sym


def _session_get_bounded(sess, url, max_bytes, timeout=10, max_redirects=0):
    """Streaming GET via requests.Session delegating to index_sync_common.request_bounded with Yahoo allowlist."""
    if hasattr(sess, "trust_env"):
        sess.trust_env = False
    if not isc.is_allowed_url(url, ALLOWED_YAHOO_HOSTS):
        return 0, b""
    if not isc.validate_public_host((urlparse(url).hostname or "").lower()):
        return 0, b""
    status, body = isc.request_bounded(
        "GET",
        url,
        ALLOWED_YAHOO_HOSTS,
        headers=None,
        max_bytes=max_bytes,
        timeout=timeout,
        max_redirects=max_redirects,
        sess=sess,
        chunk_size=16384,
        wall_timeout=max(2.0, float(timeout)),
        allow_non_200_body=True,
    )
    if body is None:
        return 0, b""
    return status, body


def fetch_best_in_yahoo_candles(sym, current_bars, yahoo_sess, yahoo_crumb, timeout=12, delay=0.08):
    """Rescue short/missing Indian Bhavcopy history (< 200 bars) via Yahoo .NS/.BO and back-adjust split jumps."""
    cur_len = len(current_bars or [])
    best = current_bars or []
    for suf in (".NS", ".BO"):
        c, _ = fetch_yahoo_candles(sym, suffix=suf, range_str="1y", timeout=timeout, sess=yahoo_sess, crumb=yahoo_crumb)
        if c and len(c) > len(best):
            best = c
        if len(best) >= 200:
            break
        if delay > 0:
            time.sleep(delay)
    chosen = best if len(best) > cur_len else (current_bars or [])
    if chosen and has_unadjusted_split_jump(chosen):
        chosen = adjust_unadjusted_splits(chosen)
    return chosen


def create_yahoo_crumb_session(timeout=10):
    """Create a requests.Session authenticated with Yahoo cookie + crumb."""
    sess = requests.Session()
    sess.trust_env = False
    sess.headers.update({"User-Agent": "Mozilla/5.0", "Accept": "application/json,text/plain,*/*"})
    try:
        _session_get_bounded(sess, "https://fc.yahoo.com", MAX_CRUMB_BYTES, timeout=timeout, max_redirects=2)
        status, body = _session_get_bounded(
            sess,
            "https://query2.finance.yahoo.com/v1/test/getcrumb",
            MAX_CRUMB_BYTES,
            timeout=timeout,
            max_redirects=0,
        )
        crumb = body.decode("utf-8", errors="replace").strip() if status == 200 else ""
        if crumb and "<" not in crumb and len(crumb) <= 64:
            return sess, crumb
    except Exception:
        pass
    return sess, ""


ALLOWED_YAHOO_RANGES = frozenset({"1d", "5d", "1mo", "3mo", "6mo", "1y", "2y", "5y", "10y", "ytd", "max"})


def fetch_yahoo_candles(sym, suffix="", range_str="1y", timeout=10, sess=None, crumb=""):
    """Fetch split-adjusted daily OHLCV candles and quote metadata from Yahoo Finance v8 chart API."""
    y_sym = _normalize_yahoo_sym(sym, suffix)
    safe_range = str(range_str or "1y").strip().lower()
    if not y_sym or safe_range not in ALLOWED_YAHOO_RANGES:
        return [], {}
    api_sym = quote(y_sym, safe=".")
    crumb_q = f"&crumb={quote(crumb, safe='')}" if crumb else ""

    for host in YAHOO_HOSTS:
        url = f"https://{host}/v8/finance/chart/{api_sym}?range={quote(safe_range, safe='')}&interval=1d&events=splits{crumb_q}"
        raw = None
        for attempt in range(2):
            try:
                if sess is not None:
                    status, body = _session_get_bounded(sess, url, MAX_CHART_BYTES, timeout=timeout, max_redirects=0)
                    if status == 429 and attempt == 0:
                        time.sleep(1.0)
                        continue
                    if status == 200 and body:
                        raw = body
                    break
                else:
                    status, body = isc.download_bounded(url, ALLOWED_YAHOO_HOSTS, HDR, MAX_CHART_BYTES, timeout=timeout)
                    if status == 429 and attempt == 0:
                        time.sleep(1.0)
                        continue
                    if status == 200 and body:
                        raw = body
                    break
            except Exception:
                if attempt == 0:
                    time.sleep(0.3)
                    continue
                break
        if not raw:
            continue
        try:
            parsed = json.loads(raw.decode("utf-8", errors="replace"))
        except (ValueError, TypeError):
            continue
        res_list = ((parsed if isinstance(parsed, dict) else {}).get("chart") or {}).get("result") or []
        res = res_list[0] if res_list and isinstance(res_list[0], dict) else None
        if not res:
            continue
        meta = res.get("meta") if isinstance(res.get("meta"), dict) else {}
        ts_list = res.get("timestamp") if isinstance(res.get("timestamp"), list) else []
        q_list = (res.get("indicators") or {}).get("quote") or []
        q = q_list[0] if q_list and isinstance(q_list[0], dict) else {}
        opens = q.get("open") or []
        highs = q.get("high") or []
        lows = q.get("low") or []
        closes = q.get("close") or []
        vols = q.get("volume") or []

        raw_gmt = _sf(meta.get("gmtoffset"))
        bar_tz = timezone(timedelta(seconds=int(raw_gmt))) if (raw_gmt is not None and -43200 <= raw_gmt <= 50400) else timezone.utc
        by_day = {}
        n_bars = min(len(ts_list), len(closes))
        for i in range(n_bars):
            t_raw = _sf(ts_list[i])
            c_raw = _sf(closes[i])
            if t_raw is None or not (946684800 <= t_raw <= 4102444800) or c_raw is None or c_raw <= 0:
                continue
            dt = datetime.fromtimestamp(t_raw, tz=bar_tz).strftime("%Y-%m-%d")
            o_raw = _sf(opens[i]) if i < len(opens) else None
            h_raw = _sf(highs[i]) if i < len(highs) else None
            l_raw = _sf(lows[i]) if i < len(lows) else None
            v_raw = _sf(vols[i]) if i < len(vols) else None
            o = o_raw if (o_raw is not None and o_raw > 0) else c_raw
            h = h_raw if (h_raw is not None and h_raw > 0) else max(o, c_raw)
            l = l_raw if (l_raw is not None and l_raw > 0) else min(o, c_raw)
            h = max(h, o, c_raw)
            l = min(l, o, c_raw)
            v = v_raw if (v_raw is not None and v_raw >= 0) else 0.0
            prev_entry = by_day.get(dt)
            if not prev_entry or t_raw >= prev_entry["_ts"]:
                by_day[dt] = {
                    "_ts": t_raw,
                    "date": dt,
                    "open": round(o, 4),
                    "high": round(h, 4),
                    "low": round(l, 4),
                    "close": round(c_raw, 4),
                    "volume": v,
                }
        candles = [
            {
                "date": by_day[dt]["date"],
                "open": by_day[dt]["open"],
                "high": by_day[dt]["high"],
                "low": by_day[dt]["low"],
                "close": by_day[dt]["close"],
                "volume": by_day[dt]["volume"],
            }
            for dt in sorted(by_day.keys())
        ]
        if candles:
            return candles, {
                "price": _sf(meta.get("regularMarketPrice")),
                "prevClose": _sf(meta.get("previousClose")) or _sf(meta.get("chartPreviousClose")),
                "currency": meta.get("currency"),
            }
    return [], {}


def fetch_yahoo_v7_quotes(syms, sess, crumb, suffix="", batch_size=50, timeout=12):
    """Fetch batch live quotes + TTM P/E, P/B, dividend yield, market cap in ~50-symbol chunks."""
    if not sess or not crumb or not syms:
        return {}
    mapped = []
    rev_map = {}
    for s in syms:
        ys = _normalize_yahoo_sym(s, suffix)
        if ys:
            bucket = rev_map.setdefault(ys.upper(), [])
            if not bucket:
                mapped.append(ys)
            if s not in bucket:
                bucket.append(s)
    out = {}
    for i in range(0, len(mapped), batch_size):
        chunk = mapped[i : i + batch_size]
        joined = quote(",".join(chunk), safe=",.-")
        url = f"https://query2.finance.yahoo.com/v7/finance/quote?symbols={joined}&crumb={quote(crumb, safe='')}"
        for attempt in range(2):
            try:
                status, body = _session_get_bounded(sess, url, MAX_V7_BYTES, timeout=timeout, max_redirects=0)
                if status == 429 and attempt == 0:
                    time.sleep(1.2)
                    continue
                if status != 200 or not body:
                    break
                parsed_v7 = json.loads(body.decode("utf-8", errors="replace"))
                items = ((parsed_v7 if isinstance(parsed_v7, dict) else {}).get("quoteResponse") or {}).get("result") or []
                for q in items:
                    if not isinstance(q, dict):
                        continue
                    ys = str(q.get("symbol") or "").upper()
                    orig_list = rev_map.get(ys)
                    if not orig_list:
                        continue
                    px = _sf(q.get("regularMarketPrice"))
                    prev = _sf(q.get("regularMarketPreviousClose"))
                    chg = _sf(q.get("regularMarketChange"))
                    pct = _sf(q.get("regularMarketChangePercent"))
                    pe = _sf(q.get("trailingPE"))
                    pb = _sf(q.get("priceToBook"))
                    mcap = _sf(q.get("marketCap"))
                    vol = _sf(q.get("regularMarketVolume"))
                    mkt_time = _sf(q.get("regularMarketTime"))
                    dy_rate = _sf(q.get("trailingAnnualDividendRate"))
                    dy_raw = _sf(q.get("trailingAnnualDividendYield"))
                    dy = None
                    if dy_rate is not None and dy_rate >= 0 and px and px > 0:
                        cand = (dy_rate / px) * 100.0
                        if 0 <= cand <= 35:
                            dy = round(cand, 2)
                    elif dy_raw is not None and dy_raw >= 0:
                        cand = dy_raw * 100.0 if dy_raw <= 0.35 else dy_raw
                        if 0 <= cand <= 35:
                            dy = round(cand, 2)
                    q_obj = {
                        "ltp": px,
                        "prevClose": prev,
                        "chg": chg,
                        "pct": pct,
                        "pe": round(pe, 1) if (pe is not None and -10000 < pe < 10000 and pe != 0) else None,
                        "pb": round(pb, 2) if (pb is not None and -500 < pb < 500 and (pb < 0 or pb >= 0.05)) else None,
                        "divYield": dy,
                        "mcap": mcap,
                        "volume": vol,
                        "marketTime": mkt_time,
                    }
                    for orig in orig_list:
                        out[orig] = dict(q_obj)
                break
            except Exception:
                if attempt == 0:
                    time.sleep(0.4)
                    continue
                break
        time.sleep(0.15)
    return out


def fetch_yahoo_fundamentals(sym, sess, crumb, suffix="", timeout=10):
    """Fetch verified TTM fundamentals + derived ROCE (EBIT / Capital Employed) from Yahoo quoteSummary."""
    if not sess or not crumb:
        return {}
    y_sym = _normalize_yahoo_sym(sym, suffix)
    if not y_sym:
        return {}
    api_sym = quote(y_sym, safe=".")
    url = (
        f"https://query2.finance.yahoo.com/v10/finance/quoteSummary/{api_sym}"
        f"?modules=summaryDetail,defaultKeyStatistics,financialData&crumb={quote(crumb, safe='')}"
    )
    parsed = None
    for attempt in range(2):
        try:
            status, body = _session_get_bounded(sess, url, MAX_SUMMARY_BYTES, timeout=timeout, max_redirects=0)
            if status == 429 and attempt == 0:
                time.sleep(1.2)
                continue
            if status != 200 or not body:
                return {}
            parsed = json.loads(body.decode("utf-8", errors="replace"))
            break
        except Exception:
            if attempt == 0:
                time.sleep(0.3)
                continue
            return {}
    if not isinstance(parsed, dict):
        return {}

    res_list = (parsed.get("quoteSummary") or {}).get("result") or []
    res = res_list[0] if res_list and isinstance(res_list[0], dict) else None
    if not res:
        return {}
    sd = res.get("summaryDetail") or {}
    ks = res.get("defaultKeyStatistics") or {}
    fd = res.get("financialData") or {}

    out = {}
    price = _raw(fd, "currentPrice") or _raw(sd, "previousClose")
    tot_rev = _raw(fd, "totalRevenue")
    tot_debt = _raw(fd, "totalDebt")
    shares = _raw(ks, "sharesOutstanding")
    bvps = _raw(ks, "bookValue")
    trailing_eps = _raw(ks, "trailingEps")
    net_inc = _raw(ks, "netIncomeToCommon")
    mcap = _raw(sd, "marketCap")
    if mcap is not None and mcap > 0:
        out["mcap"] = mcap
    fin_ccy = str(fd.get("financialCurrency") or "").upper().strip()
    mkt_ccy = str(sd.get("currency") or "").upper().strip()
    ccy_match = (not fin_ccy) or (not mkt_ccy) or (fin_ccy == mkt_ccy)
    equity = (shares * bvps) if (shares and shares > 0 and bvps is not None) else None
    # Guard against dual-class share-unit mismatch (e.g. BRK.B Class A BVPS * Class B shares -> equity > 20x MCap)
    # Only compare equity against mcap when financialCurrency matches market currency (avoids dropping JPY/TWD ADR equity)
    if ccy_match and equity is not None and mcap is not None and mcap > 0 and equity > mcap * 20.0:
        equity = None

    pe = _raw(sd, "trailingPE")
    npm_raw = _raw(fd, "profitMargins")
    roe_raw = _raw(fd, "returnOnEquity")
    gaap_loss = bool(
        (net_inc is not None and net_inc < 0 and ((npm_raw is not None and npm_raw < 0) or (roe_raw is not None and roe_raw < 0) or roe_raw is None))
        or (pe is not None and pe > 100 and npm_raw is not None and npm_raw < -0.02 and (net_inc is None or net_inc <= 0))
    )
    if gaap_loss:
        # Guard against Yahoo partial-period/non-GAAP positive trailingPE contradicting GAAP TTM loss (e.g. SPCX, IFF)
        out["pe"] = -1.0
    elif pe is not None and -10000 < pe < 10000 and pe != 0:
        if pe > 100 and npm_raw is not None and npm_raw < -0.02:
            # Discontinued-ops loss distorting GAAP margin while continuing ops barely positive (e.g. GPN)
            out["pe"] = round(pe, 1)
            out["peDistorted"] = True
        else:
            out["pe"] = round(pe, 1)
    elif ccy_match and net_inc is not None and net_inc > 0 and mcap is not None and mcap > 0 and roe_raw is not None and roe_raw > 0.02 and npm_raw is not None and npm_raw > 0.02:
        # Dual-class GAAP EPS quirk (e.g. RKT trailingEps -0.03 while netIncome +$1.3B, ROE +7.9%, NPM +11%)
        calc_pe = mcap / net_inc
        if 1.0 <= calc_pe < 500.0:
            out["pe"] = round(calc_pe, 1)
    elif (trailing_eps is not None and trailing_eps < 0) or (net_inc is not None and net_inc < 0):
        out["pe"] = -1.0

    pb = _raw(ks, "priceToBook")
    if pb is not None and -500 < pb < 500 and (pb < 0 or pb >= 0.05):
        out["pb"] = round(pb, 2)
    elif bvps is not None and bvps < 0:
        out["pb"] = -1.0
    elif ccy_match and price and price > 0 and bvps and bvps > 0:
        calc_pb = price / bvps
        if 0.05 <= calc_pb < 500:
            out["pb"] = round(calc_pb, 2)

    is_neg_eq = (bvps is not None and bvps < 0) or (pb is not None and pb < 0)
    roe = _raw(fd, "returnOnEquity")
    if is_neg_eq:
        # Negative shareholder equity renders ROE mathematically meaningless (can flip falsely positive on net losses)
        out["roeNegEq"] = True
    elif roe is not None and abs(roe) < 50:
        out["roe"] = round(roe * 100.0, 1)
    elif net_inc is not None and equity is not None and equity > 0:
        roe_calc = (net_inc / equity) * 100.0
        if -500 < roe_calc < 500:
            out["roe"] = round(roe_calc, 1)

    opm = _raw(fd, "operatingMargins")
    if opm is not None and -10.0 < opm <= 1.0:
        out["opm"] = round(opm * 100.0, 1)

    npm = _raw(fd, "profitMargins")
    if npm is not None and abs(npm) < 10:
        out["npm"] = round(npm * 100.0, 1)
    elif net_inc is not None and tot_rev and tot_rev > 0:
        npm_calc = (net_inc / tot_rev) * 100.0
        if -500 < npm_calc < 500:
            out["npm"] = round(npm_calc, 1)

    de_pct = _raw(fd, "debtToEquity")
    if is_neg_eq:
        out["deNegEq"] = True
    elif de_pct is not None and 0 <= de_pct < 50000:
        out["de"] = round(de_pct / 100.0, 2)
    elif tot_debt is not None and equity is not None and equity > 0:
        de_calc = max(0.0, tot_debt / equity)
        if de_calc < 500:
            out["de"] = round(de_calc, 2)

    div_rate = _raw(sd, "dividendRate")
    div_raw = _raw(sd, "dividendYield")
    if div_rate is not None and div_rate >= 0 and price and price > 0:
        dy = (div_rate / price) * 100.0
        if 0 <= dy <= 35:
            out["divYield"] = round(dy, 2)
    elif div_raw is not None and div_raw >= 0:
        dy = div_raw * 100.0 if div_raw <= 0.35 else div_raw
        if 0 <= dy <= 35:
            out["divYield"] = round(dy, 2)
    elif sd:
        out["divYield"] = 0.0

    rev_g = _raw(fd, "revenueGrowth")
    if rev_g is not None and -1.0 <= rev_g <= 100.0:
        out["revGrowth"] = round(rev_g * 100.0, 1)

    earn_g = _raw(fd, "earningsGrowth")
    if earn_g is None:
        earn_g = _raw(ks, "earningsQuarterlyGrowth")
    is_neg_pe_out = out.get("pe") is not None and out["pe"] < 0
    if (gaap_loss or is_neg_pe_out) and (earn_g is None or earn_g >= -0.05):
        out["patLoss"] = True
    elif earn_g is not None and -5.0 <= earn_g <= 100.0:
        out["patGrowth"] = round(earn_g * 100.0, 1)
    elif (net_inc is not None and net_inc < 0) or (trailing_eps is not None and trailing_eps < 0 and not (out.get("pe", -1) > 0 and net_inc is not None and net_inc > 0)):
        out["patLoss"] = True

    # Real ROCE = Operating Income (EBIT) / Capital Employed (Equity + Total Debt); require positive equity
    if tot_rev is not None and tot_rev > 0 and opm is not None and equity is not None and equity > 0:
        cap_emp = equity + (tot_debt or 0.0)
        if cap_emp > 0:
            roce_v = ((tot_rev * opm) / cap_emp) * 100.0
            if -200 < roce_v < 250:
                out["roce"] = round(roce_v, 1)

    ins = _raw(ks, "heldPercentInsiders")
    inst = _raw(ks, "heldPercentInstitutions")
    if ins is not None and 0 < ins <= 1.0:
        out["promoter"] = f"Insider ~{round(ins * 100.0)}%"
    elif inst is not None and 0 < inst <= 1.0:
        out["promoter"] = f"Inst. ~{round(inst * 100.0)}%"

    return out
