#!/usr/bin/env python3
"""Pure fundamental merge, Screener tiebreak, local index loading, and FX series scaling helpers."""
import db
import index_sync_common as isc
import index_sync_pipeline as isp
import metrics
import screener_fundamentals as scf
from portfolio_enrichment import derive_implied_us_fx, scale_series_prices


def _sf(v):
    return isc.safe_float(v)


def _fmt_ratio(v, suffix="", digits=1, plus=False):
    return isc.fmt_ratio(v, suffix=suffix, digits=digits, plus=plus, parser=_sf)


def _is_bank_holding(sym, name, prev_fund):
    return scf.is_bank_stock(sym, name, prev_fund)


def _is_nbfc_holding(name, sector, prev_fund, de_val, sym=""):
    return scf.is_nbfc_stock(name, sector, prev_fund, de_val, sym=sym)


def resolve_us_fx(item, fresh_fx):
    """Derive implied FX from item.ltp / item.ltpUsd when divergence from fresh_fx exceeds rounding tolerance."""
    return derive_implied_us_fx((item or {}).get("ltp"), (item or {}).get("ltpUsd"), fresh_fx)


def build_score_breakdown(f_sc, t_sc, tot_sc, fund_sub, tech):
    return metrics.build_score_breakdown(f_sc, t_sc, tot_sc, fund_sub, tech)


def _merge_in_fundamentals(sym, name, sector, tier, prev_fund, tt_row, yf_row, sc_row):
    """Build clean Indian fundamental dict preferring Screener.in TTM > TickerTape > Yahoo."""
    fund = dict(prev_fund or {})
    fund["name"] = name
    fund["tier"] = tier
    if tier == "D" or str(fund.get("pe") or "").strip().lower() == "etf":
        if not fund.get("pe"):
            fund["pe"] = "ETF"
        if not fund.get("pb"):
            fund["pb"] = "ETF"
        if not fund.get("npm"):
            fund["npm"] = "N/A"
        return fund

    tt = tt_row or {}
    yf = yf_row or {}
    sc = sc_row or {}
    has_sc = bool(sc.get("_hasScreener"))
    has_fresh = has_sc or bool(tt) or bool(yf)

    pe = _sf(sc.get("pe")) if sc.get("pe") is not None else (
        None if sc.get("peBlank") else (_sf(yf.get("pe")) if (yf.get("pe") is not None and _sf(tt.get("pe")) is None) else _sf(tt.get("pe")))
    )
    if sc.get("peBlank"):
        pe_str = "Negative"
    elif pe is not None and pe < 0:
        pe_str = "Negative"
    elif pe is not None and pe > 0:
        pe_str = f"{pe:.1f}x*" if sc.get("peDistorted") else f"{pe:.1f}x"
    else:
        pe_str = "N/A" if has_fresh else (fund.get("pe") or "N/A")

    pb = _sf(sc.get("pb")) if sc.get("pb") is not None else (
        None if sc.get("pbNeg") else (_sf(tt.get("pb")) if tt.get("pb") is not None else _sf(yf.get("pb")))
    )
    if sc.get("pbNeg") or (pb is not None and pb < 0):
        pb_str = "Negative"
    elif pb is not None and pb > 0:
        pb_str = f"{pb:.1f}x" if pb >= 10 else f"{pb:.2f}x"
    else:
        pb_str = "N/A" if has_fresh else (fund.get("pb") or "N/A")

    roe = _sf(sc.get("roe")) if sc.get("roe") is not None else (
        None if sc.get("roeNegNW") else (_sf(tt.get("roe")) if tt.get("roe") is not None else _sf(yf.get("roe")))
    )
    roce = _sf(sc.get("roce")) if sc.get("roce") is not None else (
        None if (has_sc and sc.get("pbNeg")) else _sf(tt.get("roce"))
    )
    # Guard against stale pre-demerger high TickerTape ROCE contradicting a deep TTM loss when Screener omits ROCE
    if has_sc and sc.get("roce") is None and pe_str == "Negative" and roe is not None and roe < -10.0 and roce is not None and roce > 15.0:
        roce = None
    de = _sf(sc.get("de")) if sc.get("de") is not None else (
        None if sc.get("deNeg") else (_sf(tt.get("de")) if tt.get("de") is not None else _sf(yf.get("de")))
    )
    dy = _sf(sc.get("divYield")) if sc.get("divYield") is not None else (
        _sf(tt.get("divYield")) if tt.get("divYield") is not None else _sf(yf.get("divYield"))
    )
    if dy is None and has_fresh:
        dy = 0.0
    opm = _sf(sc.get("opm")) if sc.get("opm") is not None else (
        _sf(tt.get("opm")) if tt.get("opm") is not None else _sf(yf.get("opm"))
    )
    npm = _sf(sc.get("npm")) if sc.get("npm") is not None else (
        _sf(tt.get("npm")) if tt.get("npm") is not None else _sf(yf.get("npm"))
    )
    is_neg_eq = bool(sc.get("pbNeg") or sc.get("roeNegNW") or sc.get("deNeg") or (pb is not None and pb < 0) or (de is not None and de < 0))
    # Guard against stale positive TickerTape/Yahoo P/E on deep loss-makers (matches index_sync_pipeline.build_nifty_fund_dict)
    if (
        pe is not None
        and pe > 0
        and not sc.get("peDistorted")
        and npm is not None
        and npm < -5.0
        and ((roe is not None and roe < -5.0) or is_neg_eq)
    ):
        pe = -1.0
        pe_str = "Negative"
    prom = _sf(sc.get("promoter")) if sc.get("promoter") is not None else _sf(tt.get("promoter"))
    rev_g = _sf(sc.get("revGrowth")) if sc.get("revGrowth") is not None else (
        _sf(tt.get("revGrowth")) if tt.get("revGrowth") is not None else _sf(yf.get("revGrowth"))
    )
    pat_g = _sf(sc.get("patGrowth")) if sc.get("patGrowth") is not None else (
        None if sc.get("patLoss") else (_sf(tt.get("patGrowth")) if tt.get("patGrowth") is not None else _sf(yf.get("patGrowth")))
    )
    mcap_cr = _sf(sc.get("mcapCr")) or _sf(tt.get("mcapCr"))

    is_bank = _is_bank_holding(sym, name, prev_fund)
    is_nbfc = (not is_bank) and _is_nbfc_holding(name, sector, prev_fund, de, sym=sym)

    fund["pe"] = pe_str
    fund["pb"] = pb_str
    if is_neg_eq:
        fund["roe"] = "Negative"
    elif roe is not None:
        fund["roe"] = f"{roe:.1f}%"
    elif has_sc:
        fund["roe"] = "N/A"

    if roce is not None:
        fund["roce"] = f"{roce:.1f}%*" if (is_bank or is_nbfc) else f"{roce:.1f}%"
    elif has_sc:
        fund["roce"] = "N/A"

    if is_bank:
        fund["de"] = "Bank"
    elif is_neg_eq:
        fund["de"] = "High (neg. NW)"
    elif is_nbfc:
        fund["de"] = f"{de:.2f} (NBFC)" if (de is not None and de > 0) else "NBFC"
    elif de is not None:
        fund["de"] = f"{de:.2f}"
    elif has_sc:
        fund["de"] = "N/A"

    if dy is not None:
        fund["divYield"] = f"{dy:.2f}%"
    if opm is not None:
        fund["opm"] = f"{opm:.1f}%"
    elif has_sc:
        fund["opm"] = "N/A"

    # Guard against stale/discontinued-ops/one-off positive NPM contradicting a TTM net loss (Negative P/E) or one-off gain distortion
    if sc.get("peDistorted") and sc.get("npm") is None:
        fund["npm"] = "N/A"
    elif pe_str == "Negative" and (roe is None or roe < 0 or sc.get("roeNegNW") or (opm is not None and opm < 0)) and npm is not None and npm > 5.0:
        yf_npm = _sf(yf.get("npm"))
        fund["npm"] = f"{yf_npm:.1f}%" if (yf_npm is not None and yf_npm <= 0) else "N/A"
    elif npm is not None:
        fund["npm"] = f"{npm:.1f}%"
    elif has_sc:
        fund["npm"] = "N/A"

    if prom is not None:
        fund["promoter"] = "0% (Prof.)" if prom == 0 else f"{prom:.1f}%"
    elif has_sc:
        fund["promoter"] = "N/A"

    if rev_g is not None:
        fund["revGrowth"] = _fmt_ratio(rev_g, "%", plus=True)
    elif has_sc:
        fund["revGrowth"] = "N/A"

    if pe_str == "Negative" and pat_g is not None and pat_g > 0:
        fund["patGrowth"] = "Loss"
    elif pat_g is not None:
        fund["patGrowth"] = _fmt_ratio(pat_g, "%", plus=True)
    elif sc.get("patLoss"):
        fund["patGrowth"] = "Loss"
    elif has_sc:
        # Never carry over stale hardcoded integer patGrowth once Screener confirms no TTM growth applies
        fund["patGrowth"] = "N/A"

    if mcap_cr is not None and mcap_cr > 0:
        fund["mcap"] = isp.fmt_mcap_inr(mcap_cr)
    return fund


def _merge_us_fundamentals(sym, name, sector, tier, prev_fund, yf_row):
    """Build clean US fundamental dict from live Yahoo quoteSummary TTM + real ROCE."""
    fund = dict(prev_fund or {})
    fund["name"] = name
    fund["tier"] = tier
    if tier == "D" or str(fund.get("pe") or "").strip().lower() == "etf":
        if not fund.get("pe"):
            fund["pe"] = "ETF"
        if not fund.get("pb"):
            fund["pb"] = "ETF"
        if not fund.get("npm"):
            fund["npm"] = "N/A"
        return fund
    if not yf_row:
        return fund
    pe = _sf(yf_row.get("pe"))
    pb = _sf(yf_row.get("pb"))
    roe = _sf(yf_row.get("roe"))
    roce = _sf(yf_row.get("roce"))
    de = _sf(yf_row.get("de"))
    dy = _sf(yf_row.get("divYield"))
    opm = _sf(yf_row.get("opm"))
    npm = _sf(yf_row.get("npm"))
    rev_g = _sf(yf_row.get("revGrowth"))
    pat_g = _sf(yf_row.get("patGrowth"))
    mcap = _sf(yf_row.get("mcap"))
    is_us_bank = isp.is_us_bank_stock(sym, name=name, industry=str(yf_row.get("industry") or fund.get("industry") or sector or ""))
    is_us_nbfc = (not is_us_bank) and metrics.is_nbfc_stock(
        sym=sym, name=name, sector=sector, prev_fund=prev_fund, de_val=de, include_us=True, is_us_market=True
    )

    is_neg_eq = bool(yf_row.get("deNegEq") or yf_row.get("roeNegEq") or (pb is not None and pb < 0) or (de is not None and de < 0))
    if yf_row.get("patLoss"):
        fund["pe"] = "Negative"
    elif pe is not None:
        if pe <= 0:
            fund["pe"] = "Negative"
        else:
            fund["pe"] = f"{pe:.1f}x*" if yf_row.get("peDistorted") else f"{pe:.1f}x"
    elif pe is None and npm is not None and npm < 0 and ((roe is not None and roe < 0) or is_neg_eq):
        fund["pe"] = "Negative"
    else:
        fund["pe"] = "N/A"
    if pb is not None:
        if pb < 0:
            fund["pb"] = "Negative"
        elif pb < 0.05:
            fund["pb"] = "N/A"
        else:
            fund["pb"] = f"{pb:.1f}x" if pb >= 10 else f"{pb:.2f}x"
    else:
        fund["pb"] = "N/A"
    if is_neg_eq:
        fund["roe"] = "Neg. Eq."
    elif roe is not None:
        fund["roe"] = f"{roe:.1f}%"
    else:
        fund["roe"] = "N/A"
    if roce is not None:
        fund["roce"] = f"{roce:.1f}%*" if (is_us_bank or is_us_nbfc) else f"{roce:.1f}%"
    else:
        fund["roce"] = "N/A"
    if is_neg_eq or (de is not None and de < 0):
        fund["de"] = "Neg. Eq."
    elif de is not None:
        fund["de"] = f"{de:.2f}"
    elif is_us_bank:
        fund["de"] = "Bank"
    else:
        fund["de"] = "N/A"
    if dy is not None:
        fund["divYield"] = f"{dy:.2f}%"
    else:
        fund["divYield"] = "N/A"
    if opm is not None:
        fund["opm"] = f"{opm:.1f}%"
    else:
        fund["opm"] = "N/A"
    # Guard against stale/discontinued-ops positive NPM contradicting a TTM net loss (Negative P/E & negative ROE or operating loss)
    if fund.get("pe") == "Negative" and ((roe is None or roe < 0) or (opm is not None and opm < 0)) and npm is not None and npm > 5.0:
        fund["npm"] = "N/A"
    elif npm is not None:
        fund["npm"] = f"{npm:.1f}%"
    else:
        fund["npm"] = "N/A"
    if rev_g is not None:
        fund["revGrowth"] = _fmt_ratio(rev_g, "%", plus=True)
    else:
        fund["revGrowth"] = "N/A"
    if fund.get("pe") == "Negative" and pat_g is not None and pat_g > 0:
        fund["patGrowth"] = "Loss"
    elif pat_g is not None:
        fund["patGrowth"] = _fmt_ratio(pat_g, "%", plus=True)
    elif yf_row.get("patLoss"):
        fund["patGrowth"] = "Loss"
    else:
        fund["patGrowth"] = "N/A"
    if yf_row.get("promoter"):
        fund["promoter"] = yf_row["promoter"]
    if mcap is not None and mcap > 0:
        fund["mcap"] = isp.fmt_mcap_usd(mcap)
    return fund


def _scale_series_prices(series, ratio):
    """Scale USD OHLCV/BB/SMA chart series columns [1..7] to INR by FX ratio."""
    return scale_series_prices(series, ratio)


_LOCAL_INDEX_TABLES = {
    "US": ("us_index_stocks", "us_index_charts", "ltp_usd", "US Equities", "ltp_usd"),
    "IN": ("index_stocks", "index_charts", "ltp", "Other", "ltp"),
}


def _load_local_index_rows(conn, lookup, market):
    """Shared SQLite loader for local US or IN index stock/chart rows using allowlisted table identifiers."""
    if not lookup:
        return {}
    stock_tbl, chart_tbl, ltp_col, default_sector, ltp_key = _LOCAL_INDEX_TABLES[market]
    ordered = sorted(lookup)
    stocks = {}
    charts = {}
    for i in range(0, len(ordered), 400):
        chunk = ordered[i : i + 400]
        ph = ",".join("?" for _ in chunk)
        for r in conn.execute(
            f"SELECT sym, name, sector, {ltp_col}, fundamentals_json, tech_json FROM {stock_tbl} WHERE sym IN ({ph})",
            chunk,
        ).fetchall():
            f_obj = db._safe_json(r["fundamentals_json"], None)
            t_obj = db._safe_json(r["tech_json"], None)
            if isinstance(t_obj, dict) and (t_obj.get("bars") or 0) > 0:
                stocks[r["sym"]] = {
                    "name": r["name"] or r["sym"],
                    "sector": r["sector"] or default_sector,
                    ltp_key: _sf(r[ltp_col]) or 0.0,
                    "fundamentals": f_obj if isinstance(f_obj, dict) else {},
                    "tech": t_obj,
                }
        for r in conn.execute(
            f"SELECT sym, series_json FROM {chart_tbl} WHERE sym IN ({ph})",
            chunk,
        ).fetchall():
            ser = db._safe_json(r["series_json"], None)
            if isinstance(ser, list) and ser:
                charts[r["sym"]] = ser
    out = {}
    for sym, info in stocks.items():
        info["series"] = charts.get(sym)
        out[sym] = info
    return out


def _load_local_us_index(conn, sym_set):
    """Load existing local us_index_stocks + us_index_charts rows so non-admin runs avoid Yahoo HTTP calls on S&P 500/Nasdaq 100."""
    lookup = set()
    for s in sym_set or ():
        su = str(s or "").upper().strip()
        if not su:
            continue
        bare = su[:-3] if su.endswith(".US") else su
        if bare:
            lookup.add(bare)
    return _load_local_index_rows(conn, lookup, "US")


def _load_local_in_index(conn, sym_set):
    """Load existing local index_stocks + index_charts rows so non-admin runs avoid downloading ~260 Bhavcopy ZIPs."""
    lookup = set()
    for s in sym_set or ():
        su = str(s or "").upper().strip()
        if not su:
            continue
        lookup.add(su)
        if su.endswith("-BE"):
            lookup.add(su[:-3])
    return _load_local_index_rows(conn, lookup, "IN")


def _merge_local_index_fund(prev_fund, idx_fund, name, tier):
    """Merge authoritative local index_stocks ratios into a holding/watchlist dict while keeping name/tier/commentary."""
    fund = dict(prev_fund or {})
    if isinstance(idx_fund, dict):
        for k in ("pe", "pb", "roe", "roce", "de", "divYield", "opm", "npm", "promoter", "revGrowth", "patGrowth", "mcap"):
            if idx_fund.get(k) is not None:
                fund[k] = idx_fund[k]
        for k in ("summary", "bull", "bear"):
            cur_v = str(fund.get(k) or "").strip()
            idx_v = str(idx_fund.get(k) or "").strip()
            if (not cur_v or "Pending" in cur_v or "Imported from broker" in cur_v) and idx_v:
                fund[k] = idx_v
    fund["name"] = name
    fund["tier"] = tier
    return fund
