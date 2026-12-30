#!/usr/bin/env python3
"""Shared scoring, narrative-building, financial parsing, and benchmark upsert helpers for India & US index sync."""
import json

import db
import index_sync_common as isc
import metrics
import screener_fundamentals as scf
import sync_user_portfolio as sup
from portfolio_enrichment import scale_series_prices


def utc_now_iso():
    return db.utc_now_iso()


_INDEX_CHART_TABLES = frozenset({"index_charts", "us_index_charts"})


def rescale_index_charts(conn, chart_table, split_chart_ratios, now):
    """Rescale split-adjusted chart series rows in allowlisted index chart tables."""
    if not split_chart_ratios or chart_table not in _INDEX_CHART_TABLES:
        return
    for s_sym, sr in split_chart_ratios.items():
        c_row = conn.execute(f"SELECT series_json FROM {chart_table} WHERE sym = ?", (s_sym,)).fetchone()
        ser = db._safe_json(c_row["series_json"], None) if (c_row and c_row["series_json"]) else None
        if isinstance(ser, list) and ser:
            conn.execute(
                f"UPDATE {chart_table} SET series_json = ?, updated_at = ? WHERE sym = ?",
                (db.safe_json_dumps(scale_series_prices(ser, sr), separators=(",", ":")), now, s_sym),
            )


def fmt_mcap_inr(mcap_cr):
    n = isc.safe_float(mcap_cr)
    if n is None or n <= 0:
        return "N/A"
    if n >= 100000:
        return f"₹{n / 100000:.2f}L Cr"
    return f"₹{round(n):,} Cr"


def fmt_mcap_usd(mcap_usd):
    n = isc.parse_numeric(mcap_usd)
    if n is None or n <= 0:
        return "N/A"
    if n >= 1e12:
        return f"${n / 1e12:.2f}T"
    if n >= 1e9:
        return f"${n / 1e9:.1f}B"
    return f"${n / 1e6:.0f}M"


def _fmt_pe_disp(pe):
    if pe is None:
        return "N/A"
    if pe <= 0:
        return "Neg (loss)"
    return f"{pe:.1f}x"


def _fmt_pb_disp(pb):
    if pb is None:
        return "N/A"
    if pb < 0:
        return "Neg"
    if pb < 0.05:
        return "N/A"
    return f"{pb:.2f}x" if pb < 10 else f"{pb:.1f}x"


def build_nifty_fund_dict(meta, tt_row, tier, sc_row=None):
    """Build Meridian's 10-indicator fundamentals object merging Screener.in TTM > TickerTape."""
    if not tt_row and not sc_row:
        return sup.default_fund(meta["name"], tier)

    f = isc.safe_float
    fmt = lambda v, suffix="", digits=1, plus=False: isc.fmt_ratio(v, suffix=suffix, digits=digits, plus=plus, parser=f)
    tt = tt_row or {}
    sc = sc_row or {}

    pe = f(sc.get("pe")) if sc.get("pe") is not None else (None if sc.get("peBlank") else f(tt.get("pe")))
    pb = f(sc.get("pb")) if sc.get("pb") is not None else (-1.0 if sc.get("pbNeg") else f(tt.get("pb")))
    roe = f(sc.get("roe")) if sc.get("roe") is not None else (None if sc.get("roeNegNW") else f(tt.get("roe")))
    roce = f(sc.get("roce")) if sc.get("roce") is not None else (None if (sc.get("_hasScreener") and sc.get("pbNeg")) else f(tt.get("roce")))
    if sc.get("_hasScreener") and sc.get("roce") is None and (sc.get("peBlank") or (pe is not None and pe < 0)) and roe is not None and roe < -10.0 and roce is not None and roce > 15.0:
        roce = None
    de = f(sc.get("de")) if sc.get("de") is not None else (None if sc.get("deNeg") else f(tt.get("de")))
    dy = f(sc.get("divYield")) if sc.get("divYield") is not None else f(tt.get("divYield"))
    if dy is None:
        dy = 0.0
    opm = f(sc.get("opm")) if sc.get("opm") is not None else f(tt.get("opm"))
    npm = f(sc.get("npm")) if sc.get("npm") is not None else f(tt.get("npm"))
    prom = f(sc.get("promoter")) if sc.get("promoter") is not None else f(tt.get("promoter"))
    rev_g = f(sc.get("revGrowth")) if sc.get("revGrowth") is not None else f(tt.get("revGrowth"))
    pat_g = f(sc.get("patGrowth")) if sc.get("patGrowth") is not None else (None if sc.get("patLoss") else f(tt.get("patGrowth")))
    mcap_cr = f(sc.get("mcapCr")) if sc.get("mcapCr") is not None else f(tt.get("mcapCr"))

    idx_label = "Nifty 50" if meta.get("in_nifty50") else ("Nifty 100" if meta.get("in_nifty100") else "Nifty 500")
    sec = meta.get("sector") or tt.get("sector") or "Indian equities"
    mcap_str = fmt_mcap_inr(mcap_cr)

    is_bank = scf.is_bank_stock(meta.get("sym"), meta.get("name"))
    is_nbfc = (not is_bank) and scf.is_nbfc_stock(meta.get("name"), sec, de_val=de, sym=meta.get("sym") or "")
    is_neg_eq = bool(sc.get("pbNeg") or sc.get("roeNegNW") or sc.get("deNeg") or (pb is not None and pb < 0) or (de is not None and de < 0))

    # Invalidate stale positive P/E on deep loss-makers BEFORE clearing roe for negative equity or building bullets
    if (
        pe is not None
        and pe > 0
        and not sc.get("peDistorted")
        and npm is not None
        and npm < -5.0
        and ((roe is not None and roe < -5.0) or is_neg_eq)
    ):
        pe = -1.0
    if is_neg_eq:
        roe = None
    is_neg_pe = sc.get("peBlank") or (pe is not None and pe <= 0)
    # Suppress misleading positive PAT growth (e.g. narrowed loss) on TTM loss-makers before bullet & field build
    pat_loss_suppressed = bool(is_neg_pe and pat_g is not None and pat_g > 0)
    if pat_loss_suppressed:
        pat_g = None

    strengths = []
    risks = []
    if roe is not None and roe >= 15:
        strengths.append(f"strong ROE ({roe:.1f}%)")
    elif roe is not None and roe < 8:
        risks.append(f"modest ROE ({roe:.1f}%)")
    if not is_bank and not is_nbfc and roce is not None and roce >= 15:
        strengths.append(f"healthy ROCE ({roce:.1f}%)")
    if opm is not None and opm >= 20:
        strengths.append(f"high operating margin ({opm:.1f}%)")
    elif opm is not None and opm < 8:
        risks.append(f"thin operating margin ({opm:.1f}%)")
    if rev_g is not None and rev_g >= 12:
        strengths.append(f"solid revenue growth ({rev_g:+.1f}%)")
    elif rev_g is not None and rev_g < 0:
        risks.append(f"contracting revenue ({rev_g:+.1f}%)")
    if pat_g is not None and pat_g >= 15:
        strengths.append(f"strong earnings growth ({pat_g:+.1f}%)")
    elif pat_g is not None and pat_g < 0:
        risks.append(f"negative PAT growth ({pat_g:+.1f}%)")
    if not is_bank and not is_nbfc:
        if is_neg_eq:
            risks.append("negative net worth")
        elif de is not None and 0 <= de <= 0.35:
            strengths.append(f"low leverage (D/E {de:.2f})")
        elif de is not None and de >= 1.5:
            risks.append(f"elevated leverage (D/E {de:.2f})")
    if pe is not None and pe > 50:
        risks.append(f"rich valuation ({pe:.1f}x P/E)")
    elif pe is not None and 0 < pe <= 20:
        strengths.append(f"reasonable valuation ({pe:.1f}x P/E)")
    if dy is not None and dy >= 2.0:
        strengths.append(f"steady dividend yield ({dy:.2f}%)")

    pe_disp = "Neg (loss)" if sc.get("peBlank") else (f"{pe:.1f}x*" if (sc.get("peDistorted") and pe is not None and pe > 0) else _fmt_pe_disp(pe))
    pb_disp = _fmt_pb_disp(pb)
    roe_disp = "Negative" if is_neg_eq else fmt(roe, "%")
    summary = (
        f"{idx_label} {sec} constituent (MCap {mcap_str}) trading at "
        f"{pe_disp} P/E and {pb_disp} P/B with "
        f"{roe_disp} ROE and {fmt(opm, '%')} OPM."
    )
    bull = ("Supported by " + ", ".join(strengths[:3]) + ".") if strengths else f"Established {idx_label} constituent in {sec}."
    bear = ("Watch for " + ", ".join(risks[:3]) + ".") if risks else "Monitor sector cyclicality and valuation multiple compression."

    if is_bank:
        de_disp = "Bank"
    elif is_neg_eq:
        de_disp = "High (neg. NW)"
    elif is_nbfc:
        de_disp = f"{de:.2f} (NBFC)" if (de is not None and de > 0) else "NBFC"
    else:
        de_disp = fmt(de, "", digits=2)

    roce_disp = (f"{roce:.1f}%*" if ((is_bank or is_nbfc) and roce is not None) else fmt(roce, "%"))
    # Avoid displaying discontinued-ops / one-off asset-sale positive NPM alongside negative P/E or operating loss
    npm_clean = None if (
        (sc.get("peDistorted") and sc.get("npm") is None)
        or (is_neg_pe and ((roe is None or roe < 0) or (opm is not None and opm < 0)) and npm is not None and npm > 5.0)
    ) else npm
    prom_disp = "0% (Prof.)" if (prom is not None and prom == 0) else fmt(prom, "%")
    pat_disp = fmt(pat_g, "%", plus=True) if pat_g is not None else ("Loss" if (sc.get("patLoss") or pat_loss_suppressed) else "N/A")

    return {
        "name": meta["name"],
        "tier": tier,
        "pe": pe_disp,
        "pb": pb_disp,
        "roe": roe_disp,
        "roce": roce_disp,
        "de": de_disp,
        "divYield": fmt(dy, "%", digits=2),
        "opm": fmt(opm, "%"),
        "npm": fmt(npm_clean, "%"),
        "promoter": prom_disp,
        "revGrowth": fmt(rev_g, "%", plus=True),
        "patGrowth": pat_disp,
        "mcap": mcap_str,
        "summary": summary,
        "bull": bull,
        "bear": bear,
    }


def parse_us_financials_json(raw_bytes, mcap_usd=None):
    """Parse Nasdaq company/financials JSON payload into fundamental ratio metrics."""
    num = isc.parse_numeric
    ratios = {}
    try:
        parsed = json.loads(raw_bytes.decode("utf-8", errors="replace"))
    except (ValueError, TypeError, AttributeError):
        return ratios
    if not isinstance(parsed, dict):
        return ratios
    data = parsed.get("data") or {}
    if not isinstance(data, dict):
        return ratios
    inc = {str(r.get("value1") or "").strip().lower(): r for r in ((data.get("incomeStatementTable") or {}).get("rows") or []) if isinstance(r, dict)}
    bal = {str(r.get("value1") or "").strip().lower(): r for r in ((data.get("balanceSheetTable") or {}).get("rows") or []) if isinstance(r, dict)}
    fr = {str(r.get("value1") or "").strip().lower(): r for r in ((data.get("financialRatiosTable") or {}).get("rows") or []) if isinstance(r, dict)}

    rev_now = num((inc.get("total revenue") or {}).get("value2"))
    rev_prev = num((inc.get("total revenue") or {}).get("value3"))
    if rev_now is not None and rev_prev and rev_prev > 0:
        ratios["revGrowth"] = round((rev_now - rev_prev) / rev_prev * 100.0, 1)

    ni_row = inc.get("net income") or inc.get("net income applicable to common shareholders") or {}
    ni_now = num(ni_row.get("value2"))
    ni_prev = num(ni_row.get("value3"))
    if ni_now is not None and ni_prev and ni_prev > 0:
        ratios["patGrowth"] = round((ni_now - ni_prev) / abs(ni_prev) * 100.0, 1)
    if ni_now is not None and rev_now and rev_now > 0:
        npm_v = (ni_now / rev_now) * 100.0
        if -200 < npm_v < 200:
            ratios["npm"] = round(npm_v, 1)

    # Income statement values from Nasdaq are in $ thousands
    if mcap_usd and mcap_usd > 0 and ni_now and ni_now > 0:
        pe = mcap_usd / (ni_now * 1000.0)
        if 0 < pe < 1000:
            ratios["pe"] = round(pe, 1)

    eq_row = bal.get("total equity") or bal.get("total stockholders equity") or {}
    eq_now = num(eq_row.get("value2"))
    if mcap_usd and mcap_usd > 0 and eq_now and eq_now > 0:
        pb = mcap_usd / (eq_now * 1000.0)
        if 0 < pb < 500:
            ratios["pb"] = round(pb, 2)
    lt_debt_row = bal.get("long-term debt") or bal.get("long term debt") or {}
    st_debt_row = (
        bal.get("short-term debt / current portion of long-term debt")
        or bal.get("short-term debt")
        or bal.get("short term debt")
        or {}
    )
    lt_debt = num(lt_debt_row.get("value2"))
    st_debt = num(st_debt_row.get("value2")) or 0.0
    total_debt = (lt_debt + st_debt) if lt_debt is not None else (st_debt if st_debt > 0 else None)
    if total_debt is not None and eq_now and eq_now > 0:
        ratios["de"] = round(max(0.0, total_debt / eq_now), 2)

    op_inc_row = inc.get("operating income") or inc.get("ebit") or {}
    op_inc = num(op_inc_row.get("value2"))
    tot_assets = num((bal.get("total assets") or {}).get("value2"))
    curr_liab = num((bal.get("total current liabilities") or {}).get("value2"))
    cap_emp = (tot_assets - curr_liab) if (tot_assets is not None and curr_liab is not None and tot_assets > curr_liab) else (
        (eq_now + (total_debt or 0.0)) if (eq_now is not None and (eq_now + (total_debt or 0.0)) > 0) else None
    )
    if op_inc is not None and cap_emp and cap_emp > 0:
        roce_v = (op_inc / cap_emp) * 100.0
        if -200 < roce_v < 250:
            ratios["roce"] = round(roce_v, 1)

    opm = num((fr.get("operating margin") or {}).get("value2"))
    if opm is not None and -200.0 < opm <= 100.0:
        ratios["opm"] = round(opm, 1)
    if eq_now is not None and eq_now <= 0:
        ratios["roeNegEq"] = True
        ratios["deNegEq"] = True
    else:
        roe = num((fr.get("after tax roe") or fr.get("pre-tax roe") or {}).get("value2"))
        if roe is not None and -500.0 < roe < 500.0:
            ratios["roe"] = round(roe, 1)
        elif ni_now is not None and eq_now and eq_now > 0:
            roe_calc = (ni_now / eq_now) * 100.0
            if -500.0 < roe_calc < 500.0:
                ratios["roe"] = round(roe_calc, 1)

    return ratios


def is_us_bank_stock(sym, name="", industry=""):
    """Shared US bank classifier (excluding pure asset managers & card networks) delegating to metrics."""
    return metrics.is_us_bank_stock(sym, name=name, industry=industry)


def build_us_fund_dict(meta, ratios, mcap_usd, tier="A"):
    """Build Meridian's fundamentals object for a US index constituent."""
    num = isc.parse_numeric
    fmt = lambda v, suffix="", digits=1, plus=False: isc.fmt_ratio(v, suffix=suffix, digits=digits, plus=plus, parser=num)
    r = ratios or {}
    pe = num(r.get("pe"))
    pb = num(r.get("pb"))
    roe = num(r.get("roe"))
    roce = num(r.get("roce"))
    opm = num(r.get("opm"))
    npm = num(r.get("npm"))
    de = num(r.get("de"))
    dy = num(r.get("divYield"))
    if dy is None and r:
        dy = 0.0
    rev_g = num(r.get("revGrowth"))
    pat_g = num(r.get("patGrowth"))
    mcap_str = fmt_mcap_usd(mcap_usd)
    idx_lbl = (
        "Nasdaq 100 & S&P 500"
        if (meta.get("in_nasdaq100") and meta.get("in_sp500"))
        else ("Nasdaq 100" if meta.get("in_nasdaq100") else "S&P 500")
    )
    sec = meta.get("sector") or "US Equities"
    is_us_bank = is_us_bank_stock(meta.get("sym"), name=meta.get("name"), industry=meta.get("industry"))
    is_us_nbfc = (not is_us_bank) and metrics.is_nbfc_stock(
        sym=meta.get("sym") or "", name=meta.get("name") or "", sector=sec, de_val=de, include_us=True, is_us_market=True
    )
    is_neg_eq = bool(r.get("deNegEq") or r.get("roeNegEq") or (pb is not None and pb < 0) or (de is not None and de < 0))
    if r.get("patLoss"):
        pe_disp = "Neg (loss)"
    elif r.get("peDistorted") and pe is not None and pe > 0:
        pe_disp = f"{pe:.1f}x*"
    elif pe is None and npm is not None and npm < 0 and ((roe is not None and roe < 0) or is_neg_eq):
        pe_disp = "Neg (loss)"
    else:
        pe_disp = _fmt_pe_disp(pe)
    pb_disp = _fmt_pb_disp(pb)
    roe_disp = "Neg. Eq." if is_neg_eq else fmt(roe, "%")
    roce_disp = (f"{roce:.1f}%*" if ((is_us_bank or is_us_nbfc) and roce is not None) else fmt(roce, "%"))
    if is_us_bank and de is None and not is_neg_eq:
        de_disp = "Bank"
    elif is_neg_eq or (de is not None and de < 0):
        de_disp = "Neg. Eq."
    else:
        de_disp = fmt(de, "", digits=2)
    is_us_neg_pe = (pe_disp == "Neg (loss)") or (pe is not None and pe <= 0) or bool(r.get("patLoss"))
    if is_us_neg_pe and pat_g is not None and pat_g > 0:
        pat_disp = "Loss"
    elif pat_g is not None:
        pat_disp = fmt(pat_g, "%", plus=True)
    elif r.get("patLoss"):
        pat_disp = "Loss"
    else:
        pat_disp = "N/A"
    npm_clean = None if (is_us_neg_pe and ((roe is None or roe < 0) or (opm is not None and opm < 0)) and npm is not None and npm > 5.0) else npm

    return {
        "name": meta["name"],
        "tier": tier,
        "pe": pe_disp,
        "pb": pb_disp,
        "roe": roe_disp,
        "roce": roce_disp,
        "de": de_disp,
        "divYield": fmt(dy, "%", digits=2),
        "opm": fmt(opm, "%"),
        "npm": fmt(npm_clean, "%"),
        "promoter": str(r.get("promoter") or "Widely held"),
        "revGrowth": fmt(rev_g, "%", plus=True),
        "patGrowth": pat_disp,
        "mcap": mcap_str,
        "summary": f"{idx_lbl} {sec} constituent (MCap {mcap_str}) trading at {pe_disp} P/E with {fmt(opm, '%')} OPM and {fmt(rev_g, '%', plus=True)} revenue growth.",
        "bull": f"Major {idx_lbl} leader in {sec}." if opm is None or opm < 15 else f"Strong operating margin ({opm:.1f}%) and scale in {sec}.",
        "bear": "Monitor US valuation multiples, macro rates, and FX sensitivity for Indian investors.",
    }


def score_index_constituent(sym, tier, sector, candles, ltp, fund, market="IN"):
    """Compute 1Y technical indicators, chart series, and 100-point composite score for an index constituent."""
    tech, series = sup.compute_tech_from_candles(candles, ltp, tier)
    f_score, t_score, total_score, signal, fund_sub, reason = metrics.score_stock(
        {"sym": sym, "market": market, "tier": tier, "sector": sector, "name": (fund or {}).get("name") or sym},
        tech,
        fund,
    )
    score_bd = metrics.build_score_breakdown(f_score, t_score, total_score, fund_sub, tech)
    return tech, series, f_score, t_score, total_score, signal, reason, score_bd


def build_benchmark_row(code, default_name, benchmarks, constituent_count, fallback_as_of, now, include_extras=False):
    b = benchmarks.get(code) or {
        "code": code,
        "name": default_name,
        "last_value": 0.0,
        "prev_close": 0.0,
        "points_change": 0.0,
        "pct_change": 0.0,
        "as_of": fallback_as_of,
    }
    return (
        code,
        b["name"],
        b["last_value"],
        b["prev_close"],
        b["points_change"],
        b["pct_change"],
        b.get("open") if include_extras else None,
        b.get("high") if include_extras else None,
        b.get("low") if include_extras else None,
        b.get("pe") if include_extras else None,
        b.get("pb") if include_extras else None,
        b.get("div_yield") if include_extras else None,
        b.get("turnover_cr") if include_extras else None,
        constituent_count,
        b["as_of"],
        now,
    )


def upsert_index_benchmarks(conn, bench_rows):
    conn.executemany(
        """INSERT INTO index_benchmarks (
             code, name, last_value, prev_close, points_change, pct_change,
             open, high, low, pe, pb, div_yield, turnover_cr, constituent_count, as_of, updated_at
           ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
           ON CONFLICT(code) DO UPDATE SET
             name = CASE WHEN excluded.last_value > 0 THEN excluded.name ELSE index_benchmarks.name END,
             last_value = CASE WHEN excluded.last_value > 0 THEN excluded.last_value ELSE index_benchmarks.last_value END,
             prev_close = CASE WHEN excluded.last_value > 0 AND excluded.prev_close > 0 THEN excluded.prev_close ELSE index_benchmarks.prev_close END,
             points_change = CASE WHEN excluded.last_value > 0 THEN excluded.points_change ELSE index_benchmarks.points_change END,
             pct_change = CASE WHEN excluded.last_value > 0 THEN excluded.pct_change ELSE index_benchmarks.pct_change END,
             open = CASE WHEN excluded.last_value > 0 THEN COALESCE(excluded.open, index_benchmarks.open) ELSE index_benchmarks.open END,
             high = CASE WHEN excluded.last_value > 0 THEN COALESCE(excluded.high, index_benchmarks.high) ELSE index_benchmarks.high END,
             low = CASE WHEN excluded.last_value > 0 THEN COALESCE(excluded.low, index_benchmarks.low) ELSE index_benchmarks.low END,
             pe = CASE WHEN excluded.last_value > 0 THEN COALESCE(excluded.pe, index_benchmarks.pe) ELSE index_benchmarks.pe END,
             pb = CASE WHEN excluded.last_value > 0 THEN COALESCE(excluded.pb, index_benchmarks.pb) ELSE index_benchmarks.pb END,
             div_yield = CASE WHEN excluded.last_value > 0 THEN COALESCE(excluded.div_yield, index_benchmarks.div_yield) ELSE index_benchmarks.div_yield END,
             turnover_cr = CASE WHEN excluded.last_value > 0 THEN COALESCE(excluded.turnover_cr, index_benchmarks.turnover_cr) ELSE index_benchmarks.turnover_cr END,
             constituent_count = CASE WHEN excluded.constituent_count > 0 THEN excluded.constituent_count ELSE index_benchmarks.constituent_count END,
             as_of = CASE WHEN excluded.last_value > 0 THEN excluded.as_of ELSE index_benchmarks.as_of END,
             updated_at = CASE WHEN excluded.last_value > 0 THEN excluded.updated_at ELSE index_benchmarks.updated_at END""",
        bench_rows,
    )
