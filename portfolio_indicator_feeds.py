#!/usr/bin/env python3
"""External feed fetching, Kite daily-candle loading, and symbol-collection helpers for portfolio indicator refresh."""
import re
import time

import db
import index_sync_common as isc
import screener_fundamentals as scf
import sync_nifty_indices as sni
import yahoo_market_data as ymd
from portfolio_indicator_merge import _sf

_ISO_DATE_RE = re.compile(r"\d{4}-\d{2}-\d{2}")


def fetch_best_in_yahoo_candles(sym, current_bars, yahoo_sess, yahoo_crumb):
    """If Bhavcopy has < 200 bars (e.g. BSE-only or renamed/demerged NSE symbol like HEGAM), rescue via Yahoo .NS/.BO."""
    return ymd.fetch_best_in_yahoo_candles(sym, current_bars, yahoo_sess, yahoo_crumb, timeout=12, delay=0.08)


def fetch_screener_batch(targets, max_workers=2):
    """Fetch Screener.in full TTM fundamentals for (sym, name) pairs with polite pacing."""
    return scf.fetch_screener_batch(targets, max_workers=max_workers, timeout=10, retry_timeout=12)


def load_kite_daily_file(path_str):
    """Load and validate server-fetched Kite Connect split-adjusted daily candles JSON map."""
    if not path_str:
        return {}
    try:
        raw = isc.load_json(path_str, {}, max_bytes=32 * 1024 * 1024)
    except (OSError, ValueError):
        return {}
    if not isinstance(raw, dict):
        return {}
    out = {}
    for sym, bars in raw.items():
        sym_u = str(sym or "").strip().upper()
        if not sym_u or sym_u == "__SOURCES__" or not isinstance(bars, list):
            continue
        by_date = {}
        for b in bars:
            if not isinstance(b, dict):
                continue
            dt = str(b.get("date") or "").strip()[:10]
            o, h, l, c = _sf(b.get("open")), _sf(b.get("high")), _sf(b.get("low")), _sf(b.get("close"))
            v = _sf(b.get("volume")) or 0.0
            if not _ISO_DATE_RE.fullmatch(dt) or not (o and h and l and c) or o <= 0 or h <= 0 or l <= 0 or c <= 0:
                continue
            by_date[dt] = {
                "date": dt,
                "open": float(o),
                "high": float(max(h, o, c, l)),
                "low": float(min(l, o, c, h)),
                "close": float(c),
                "volume": float(max(0.0, v)),
            }
        clean = [by_date[dt] for dt in sorted(by_date.keys())]
        if len(clean) >= 5:
            out[sym_u] = clean
    return out


def load_broker_daily_sources(path_str):
    """Read optional per-symbol broker source map ('kite' | 'indmoney') from --kite-daily-file."""
    if not path_str:
        return {}
    try:
        raw = isc.load_json(path_str, {}, max_bytes=32 * 1024 * 1024)
    except (OSError, ValueError):
        return {}
    src_map = raw.get("__sources__") if isinstance(raw, dict) else None
    if not isinstance(src_map, dict):
        return {}
    out = {}
    for sym, src in src_map.items():
        sym_u = str(sym or "").strip().upper()
        src_l = str(src or "").strip().lower()
        if sym_u and src_l in ("kite", "indmoney"):
            out[sym_u] = src_l
    return out


def get_kite_bars(kite_daily, sym):
    """Return validated Kite daily bars for sym with symmetric -BE suffix lookup."""
    if not isinstance(kite_daily, dict) or not sym:
        return []
    sym_u = str(sym).strip().upper()
    bars = kite_daily.get(sym_u)
    if not bars and sym_u.endswith("-BE"):
        bars = kite_daily.get(sym_u[:-3])
    elif not bars:
        bars = kite_daily.get(f"{sym_u}-BE")
    return bars if (isinstance(bars, list) and len(bars) >= 5) else []


def collect_user_symbols(conn, sub, market="ALL", max_symbols=0):
    """Collect user holdings + ready watchlist symbols enforcing max_symbols JOINTLY across both sets."""
    port = db.load_portfolio(conn, sub)
    holdings = (port or {}).get("holdings") or []
    wl_rows_pre = conn.execute(
        "SELECT sym, data_json FROM watchlist_items WHERE sub = ? AND status = 'ready'",
        (sub,),
    ).fetchall()
    mkt_scope = str(market or "ALL").upper().strip()
    if mkt_scope not in ("ALL", "IN", "US"):
        mkt_scope = "ALL"
    do_in = mkt_scope in ("ALL", "IN")
    do_us = mkt_scope in ("ALL", "US")

    wl_items = []
    for r in wl_rows_pre:
        it = db._safe_json(r["data_json"], None)
        if isinstance(it, dict) and it.get("sym"):
            wl_items.append(it)

    sym_cap = int(max_symbols) if (not isinstance(max_symbols, bool) and isinstance(max_symbols, int) and max_symbols > 0) else 0
    total_scoped = set()
    scoped_keys = set()
    wl_scoped_keys = set()
    in_syms = set()
    in_sym_list = []
    in_seen = set()
    in_name_map = {}
    us_targets = []
    us_bare_seen = set()

    def _norm_us_bare(s):
        su = str(s or "").strip().upper()
        return su[:-3] if su.endswith(".US") else su

    for h in holdings:
        mkt = h.get("market") or ("US" if str(h.get("exch") or "").upper() in db.US_EXCH else "IN")
        sym = h["sym"]
        if (mkt == "US" and not do_us) or (mkt == "IN" and not do_in):
            continue
        scope_id = (mkt, _norm_us_bare(sym) if mkt == "US" else sym)
        if sym_cap and scope_id not in total_scoped and len(total_scoped) >= sym_cap:
            break
        total_scoped.add(scope_id)
        scoped_keys.add((mkt, sym))
        if mkt == "US":
            bare = _norm_us_bare(sym)
            if bare and bare not in us_bare_seen:
                us_bare_seen.add(bare)
                us_targets.append(sym)
        else:
            in_syms.add(sym)
            if sym not in in_seen:
                in_seen.add(sym)
                in_sym_list.append(sym)
            in_name_map[sym] = h.get("name") or sym
            if sym.endswith("-BE"):
                in_syms.add(sym[:-3])

    for it in wl_items:
        mkt = it.get("market") or ("US" if str(it.get("exch") or "").upper() in db.US_EXCH else "IN")
        sym = it["sym"]
        if (mkt == "US" and not do_us) or (mkt == "IN" and not do_in):
            continue
        scope_id = (mkt, _norm_us_bare(sym) if mkt == "US" else sym)
        if sym_cap and scope_id not in total_scoped and len(total_scoped) >= sym_cap:
            continue
        total_scoped.add(scope_id)
        wl_scoped_keys.add((mkt, sym))
        if mkt == "US":
            bare = _norm_us_bare(sym)
            if bare and bare not in us_bare_seen:
                us_bare_seen.add(bare)
                us_targets.append(sym)
        else:
            in_syms.add(sym)
            if sym not in in_seen:
                in_seen.add(sym)
                in_sym_list.append(sym)
            in_name_map.setdefault(sym, it.get("name") or sym)
            if sym.endswith("-BE"):
                in_syms.add(sym[:-3])

    return {
        "port": port,
        "holdings": holdings,
        "wl_rows": wl_rows_pre,
        "wl_items": wl_items,
        "mkt_scope": mkt_scope,
        "do_in": do_in,
        "do_us": do_us,
        "sym_cap": sym_cap,
        "scoped_keys": scoped_keys,
        "wl_scoped_keys": wl_scoped_keys,
        "in_syms": in_syms,
        "in_sym_list": in_sym_list,
        "in_name_map": in_name_map,
        "us_targets": us_targets,
    }


def fetch_refresh_feeds(
    do_in,
    missing_in_syms,
    missing_us_targets,
    prefer_local_index,
    holdings,
    wl_items,
    scoped_keys,
    wl_scoped_keys,
    sym_cap,
    feeds,
    *,
    fetch_yahoo_fn=None,
    fetch_screener_fn=None,
):
    """Fetch and memoize external TickerTape, Bhavcopy, Yahoo, and Screener feeds for non-indexed symbols."""
    yahoo_rescue = fetch_yahoo_fn or fetch_best_in_yahoo_candles
    screener_batch = fetch_screener_fn or fetch_screener_batch
    tt_map = feeds.get("tt_map") or {}
    bhav_candles = feeds.get("bhav_candles") or {}
    kite_daily = feeds.get("kite_daily_candles") or {}
    non_kite_in_syms = [s for s in missing_in_syms if len(get_kite_bars(kite_daily, s) or []) < 200]
    if do_in and missing_in_syms:
        if not feeds.get("has_tt"):
            tt_map = sni.fetch_tickertape_snapshot(max_stocks=5000, timeout=20)
            feeds["tt_map"] = tt_map
            feeds["has_tt"] = True
        if not prefer_local_index and not feeds.get("has_bhav") and non_kite_in_syms:
            bhav_set = set(non_kite_in_syms)
            for s in non_kite_in_syms:
                if s.endswith("-BE"):
                    bhav_set.add(s[:-3])
            bhav_candles, _, _ = sni.fetch_bhavcopy_history(bhav_set, calendar_days=375, max_workers=14)
            feeds["bhav_candles"] = bhav_candles
            feeds["has_bhav"] = True

    need_yahoo = bool(missing_us_targets) or bool(do_in and missing_in_syms)
    yahoo_sess = feeds.get("yahoo_sess")
    yahoo_crumb = feeds.get("yahoo_crumb") or ""
    if need_yahoo and not feeds.get("yahoo_init"):
        yahoo_sess, yahoo_crumb = ymd.create_yahoo_crumb_session(timeout=12)
        feeds["yahoo_sess"] = yahoo_sess
        feeds["yahoo_crumb"] = yahoo_crumb
        feeds["yahoo_init"] = True

    candles_map = {}
    yf_map = {}
    v7_cache = feeds.setdefault("v7_in", {})
    y_candles_cache = feeds.setdefault("yahoo_candles", {})
    y_us_fund_cache = feeds.setdefault("yahoo_us_fund", {})
    sc_cache = feeds.setdefault("sc_map", {})

    if do_in and missing_in_syms:
        uncached_v7 = [s for s in missing_in_syms if s not in v7_cache]
        if uncached_v7:
            fetched_v7 = ymd.fetch_yahoo_v7_quotes(uncached_v7, yahoo_sess, yahoo_crumb, suffix=".NS", batch_size=50, timeout=12)
            for s in uncached_v7:
                v7_cache[s] = fetched_v7.get(s)

    short_in_syms = []
    if do_in:
        for sym in missing_in_syms:
            k_bars = get_kite_bars(kite_daily, sym)
            if not k_bars or len(k_bars) < 200:
                bars = bhav_candles.get(sym) or bhav_candles.get(sym.replace("-BE", "")) or []
                if bars:
                    candles_map[("IN", sym)] = bars
                if len(bars) < 200:
                    short_in_syms.append(sym)
            if v7_cache.get(sym):
                yf_map[("IN", sym)] = v7_cache[sym]

    # Fetch split-adjusted Yahoo candles + TTM quoteSummary ONLY for US targets missing from local us_index_stocks
    for sym in missing_us_targets:
        bare = sym[:-3] if sym.endswith(".US") else sym
        ck = ("US", bare)
        if ck not in y_candles_cache:
            c, _ = ymd.fetch_yahoo_candles(bare, suffix="", range_str="1y", timeout=12, sess=yahoo_sess, crumb=yahoo_crumb)
            y_candles_cache[ck] = c or []
            time.sleep(0.10)
        if y_candles_cache[ck]:
            candles_map[("US", sym)] = y_candles_cache[ck]
            candles_map[("US", bare)] = y_candles_cache[ck]
            candles_map[("US", f"{bare}.US")] = y_candles_cache[ck]
        if bare not in y_us_fund_cache:
            yf = ymd.fetch_yahoo_fundamentals(bare, yahoo_sess, yahoo_crumb, suffix="", timeout=12)
            y_us_fund_cache[bare] = yf or {}
            time.sleep(0.10)
        if y_us_fund_cache[bare]:
            yf_map[("US", sym)] = y_us_fund_cache[bare]
            yf_map[("US", bare)] = y_us_fund_cache[bare]
            yf_map[("US", f"{bare}.US")] = y_us_fund_cache[bare]

    for sym in short_in_syms:
        ck = ("IN", sym)
        cur_bars = candles_map.get(("IN", sym)) or []
        if ck in y_candles_cache:
            better = y_candles_cache[ck]
        else:
            better = yahoo_rescue(sym, cur_bars, yahoo_sess, yahoo_crumb)
            y_candles_cache[ck] = better or []
        if better and len(better) > len(cur_bars):
            candles_map[("IN", sym)] = better

    screener_targets = []
    seen_sc = set()
    missing_in_set = set(missing_in_syms)
    if do_in and missing_in_set:
        for h in holdings:
            mkt = h.get("market") or ("US" if str(h.get("exch") or "").upper() in db.US_EXCH else "IN")
            sym = h["sym"]
            is_etf_h = h.get("tier") == "D" or str((h.get("fundamentals") or {}).get("pe") or "").strip().lower() == "etf"
            if mkt != "IN" or is_etf_h or (mkt, sym) not in scoped_keys or sym not in missing_in_set or sym in seen_sc:
                continue
            seen_sc.add(sym)
            if sym not in sc_cache:
                screener_targets.append((sym, h.get("name") or sym))
        for it in wl_items:
            mkt = it.get("market") or ("US" if str(it.get("exch") or "").upper() in db.US_EXCH else "IN")
            sym = it["sym"]
            is_etf_w = it.get("tier") == "D" or str((it.get("fundamentals") or {}).get("pe") or "").strip().lower() == "etf"
            if mkt != "IN" or is_etf_w or (mkt, sym) not in wl_scoped_keys or sym not in missing_in_set or sym in seen_sc:
                continue
            seen_sc.add(sym)
            if sym not in sc_cache:
                screener_targets.append((sym, it.get("name") or sym))
    if sym_cap and len(screener_targets) > sym_cap:
        screener_targets = screener_targets[:sym_cap]

    if screener_targets:
        fetched_sc = screener_batch(screener_targets, max_workers=2)
        for sym, _nm in screener_targets:
            sc_cache[sym] = fetched_sc.get(sym) or {}
    sc_map = {sym: sc_cache[sym] for sym in seen_sc if sc_cache.get(sym)}
    return tt_map, candles_map, yf_map, sc_map
