#!/usr/bin/env python3
"""Full TTM fundamental parser for Indian equities via Screener.in (with freshness guard & BSE search fallback)."""
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime
import html as html_lib
import json
import math
import re
import time
from urllib.parse import quote

import index_sync_common as isc
import metrics

SCREENER_HOSTS = {"www.screener.in"}
SCREENER_HDR = {
    "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
    "Accept": "text/html,application/xhtml+xml,application/json",
}

BANK_SYMS = metrics.IN_BANK_SYMS


def _sf(v):
    if v is None or isinstance(v, bool):
        return None
    s = str(v).replace(",", "").replace("%", "").replace("\u2212", "-").replace("\u2013", "-").strip()
    if not s or s in ("-", "--", "N/A", "NA"):
        return None
    neg_paren = s.startswith("(") and s.endswith(")")
    if neg_paren:
        s = s[1:-1].strip()
    n = isc.safe_float(s)
    if n is None or not math.isfinite(n):
        return None
    if neg_paren:
        n = -abs(n)
    return 0.0 if n == 0 else n


def is_bank_stock(sym, name="", prev_fund=None):
    return metrics.is_in_bank_stock(sym, name=name, prev_fund=prev_fund)


def is_nbfc_stock(name="", sector="", prev_fund=None, de_val=None, sym=""):
    return metrics.is_nbfc_stock(sym=sym, name=name, sector=sector, prev_fund=prev_fund, de_val=de_val, include_us=False, is_us_market=False)


def _parse_top_ratios(html):
    """Extract Top Ratios strictly per-<li> inside #top-ratios using linear-time non-backtracking patterns."""
    ul_m = re.search(r'<ul[^>]*id="top-ratios"[^>]*>(.*?)</ul>', html, re.S)
    scope = ul_m.group(1) if ul_m else html
    raw = {}
    li_blocks = re.findall(r"<li\b[^>]*>(.*?)</li>", scope, re.S)
    if li_blocks:
        for li in li_blocks[:20]:
            nm = re.search(r'<span class="name">([^<]+)</span>', li, re.S)
            if not nm:
                continue
            key = html_lib.unescape(nm.group(1)).strip()
            if not key:
                continue
            num_m = re.search(r'<span class="number">([^<]*)</span>', li, re.S)
            raw[key] = html_lib.unescape(num_m.group(1)).strip() if num_m else ""
    else:
        # Linear-time fallback without overlapping quantifiers
        pos = 0
        count = 0
        name_re = re.compile(r'<span class="name">([^<]+)</span>')
        num_re = re.compile(r'<span class="number">([^<]*)</span>')
        while count < 14:
            nm = name_re.search(scope, pos)
            if not nm:
                break
            next_nm = name_re.search(scope, nm.end())
            chunk_end = next_nm.start() if next_nm else len(scope)
            num_m = num_re.search(scope, nm.end(), chunk_end)
            if num_m:
                key = html_lib.unescape(nm.group(1)).strip()
                if key:
                    raw[key] = html_lib.unescape(num_m.group(1)).strip()
                    count += 1
                pos = num_m.end()
            else:
                pos = nm.end()
    return raw


def _parse_data_table(section_html):
    m = re.search(r'<table class="data-table.*?</table>', section_html, re.S)
    if not m:
        return [], {}
    tbl = m.group(0)
    hdrs = [
        re.sub(r"\s+", " ", html_lib.unescape(re.sub(r"<[^>]+>", "", x))).strip()
        for x in re.findall(r"<th[^>]*>(.*?)</th>", tbl, re.S)
    ]
    rows = {}
    for tr in re.findall(r"<tr[^>]*>(.*?)</tr>", tbl, re.S):
        tds = [
            re.sub(r"\s+", " ", html_lib.unescape(re.sub(r"<[^>]+>", "", x))).strip()
            for x in re.findall(r"<td[^>]*>(.*?)</td>", tr, re.S)
        ]
        if len(tds) >= 2:
            key = tds[0].replace("+", "").strip()
            rows[key] = tds[1:]
    return hdrs, rows


def _latest_pl_is_stale(hdrs, current_year=None):
    """Return True if a Screener P&L table only has archaic historical years (e.g. TTML consolidated ending 2011)."""
    if not hdrs:
        return False
    joined = " ".join(hdrs).upper()
    if "TTM" in joined:
        return False
    years = [int(y) for y in re.findall(r"\b(20\d{2})\b", joined)]
    if not years:
        return False
    ref_year = current_year or datetime.now().year
    return max(years) < (ref_year - 2)


def _last_nonempty_num(vals):
    if not isinstance(vals, list):
        return None
    for v in reversed(vals):
        n = _sf(v)
        if n is not None:
            return n
    return None


def _aligned_col_idx(primary_rows):
    """Find the rightmost column index where all primary rows have a numeric value (avoids cross-period mixing)."""
    valid_rows = [r for r in primary_rows if isinstance(r, list) and r]
    if not valid_rows:
        return None
    max_len = min(len(r) for r in valid_rows)
    for idx in range(max_len - 1, -1, -1):
        if all(_sf(r[idx]) is not None for r in valid_rows):
            return idx
    for idx in range(max_len - 1, -1, -1):
        if any(_sf(r[idx]) is not None for r in valid_rows):
            return idx
    return None


def _val_at(row, idx):
    if not isinstance(row, list) or idx is None or idx < 0 or idx >= len(row):
        return None
    return _sf(row[idx])


_MONTH_MAP = {
    "jan": 1, "feb": 2, "mar": 3, "apr": 4, "may": 5, "jun": 6,
    "jul": 7, "aug": 8, "sep": 9, "oct": 10, "nov": 11, "dec": 12,
}


def _header_month_index(lbl):
    m = re.search(r"\b([A-Za-z]{3})\s+(20\d{2})\b", str(lbl or ""))
    if not m:
        return None
    mo = _MONTH_MAP.get(m.group(1).lower())
    return (int(m.group(2)) * 12 + mo) if mo else None


def _extract_quarter_ttm_override(html, latest_np, is_bank_pl):
    """Derive aligned 12-month TTM metrics from #quarters (4 quarterly cols, or 2 semi-annual cols for SME)."""
    q_m = re.search(r'<section id="quarters".*?</section>', html, re.S)
    if not q_m:
        return None
    q_hdrs, q_rows = _parse_data_table(q_m.group(0))
    q_s_row = q_rows.get("Sales") or q_rows.get("Revenue") or []
    q_np_row = q_rows.get("Net Profit") or []
    q_op_row = q_rows.get("Operating Profit") or q_rows.get("Financing Profit") or []
    q_dep_row = q_rows.get("Depreciation") or []
    q_oth_row = q_rows.get("Other Income") or []
    q_max = min(len(q_s_row), len(q_np_row))
    aligned_q = [i for i in range(q_max) if _val_at(q_s_row, i) is not None and _val_at(q_np_row, i) is not None]
    col_labels = q_hdrs[1:] if len(q_hdrs) > q_max else q_hdrs
    # Detect semi-annual SME reporting (6-month gaps between consecutive period headers -> sum last 2, not 4)
    is_semiannual = False
    if len(aligned_q) >= 2:
        m_last = _header_month_index(col_labels[aligned_q[-1]] if aligned_q[-1] < len(col_labels) else "")
        m_prev = _header_month_index(col_labels[aligned_q[-2]] if aligned_q[-2] < len(col_labels) else "")
        if m_last is not None and m_prev is not None and 5 <= (m_last - m_prev) <= 7:
            is_semiannual = True
    n_periods = 2 if is_semiannual else 4
    if len(aligned_q) < n_periods:
        return None
    last_n = aligned_q[-n_periods:]
    q4_s = sum(_val_at(q_s_row, i) for i in last_n)
    q4_np = sum(_val_at(q_np_row, i) for i in last_n)
    q4_op_vals = [_val_at(q_op_row, i) for i in last_n if _val_at(q_op_row, i) is not None]
    q4_dep_vals = [_val_at(q_dep_row, i) for i in last_n if _val_at(q_dep_row, i) is not None]
    q4_oth_vals = [_val_at(q_oth_row, i) for i in last_n if _val_at(q_oth_row, i) is not None]
    q4_op = sum(q4_op_vals) if len(q4_op_vals) == n_periods else None
    q4_dep = sum(q4_dep_vals) if len(q4_dep_vals) == n_periods else None
    q4_oth = sum(q4_oth_vals) if q4_oth_vals else 0.0
    if not (
        q4_s > 0
        and (
            latest_np is None
            or (q4_np > 0 and latest_np <= 0)
            or (q4_np < 0 and latest_np >= 0)
            or abs(q4_np - latest_np) > max(15.0, abs(latest_np) * 0.4)
        )
    ):
        return None
    return {
        "s_v": q4_s,
        "np_v": q4_np,
        "op_v": q4_op,
        "opm_v": ((q4_op / q4_s) * 100.0 if (q4_op is not None and not is_bank_pl) else None),
        "dep_v": q4_dep,
        "other_v": q4_oth,
    }


def _parse_growth_tables(pl_section_html, pl_hdrs, sales_row, np_row):
    """Extract Sales/Profit growth from Screener ranges tables with exact annual YoY fallback."""
    sales_g = None
    profit_g = None
    for tbl in re.findall(r'<table class="ranges-table.*?</table>', pl_section_html, re.S):
        th = re.search(r"<th[^>]*>(.*?)</th>", tbl, re.S)
        title = re.sub(r"<[^>]+>", "", th.group(1)).strip() if th else ""
        tp = {}
        for tr in re.findall(r"<tr[^>]*>(.*?)</tr>", tbl, re.S):
            tds = re.findall(r"<td[^>]*>(.*?)</td>", tr, re.S)
            if len(tds) >= 2:
                tk = re.sub(r"<[^>]+>", "", tds[0]).strip()
                tv = re.sub(r"<[^>]+>", "", tds[1]).strip()
                tp[tk] = tv
        if "Sales Growth" in title:
            sales_g = _sf(tp.get("TTM:"))
            if sales_g is None:
                sales_g = _sf(tp.get("3 Years:"))
        elif "Profit Growth" in title:
            profit_g = _sf(tp.get("TTM:"))
            if profit_g is None:
                profit_g = _sf(tp.get("3 Years:"))

    col_labels = pl_hdrs[1:] if len(pl_hdrs) > len(sales_row) else pl_hdrs
    if sales_g is None and len(sales_row) >= 2:
        s_nums = [(_sf(v), col_labels[i] if i < len(col_labels) else "") for i, v in enumerate(sales_row)]
        s_ann = [(v, lbl) for v, lbl in s_nums if v is not None and "TTM" not in lbl.upper() and "6M" not in lbl.upper()]
        if len(s_ann) >= 2 and s_ann[-2][0] > 0:
            sales_g = round((s_ann[-1][0] - s_ann[-2][0]) / s_ann[-2][0] * 100.0, 1)
    if profit_g is None and len(np_row) >= 2:
        p_nums = [(_sf(v), col_labels[i] if i < len(col_labels) else "") for i, v in enumerate(np_row)]
        p_ann = [(v, lbl) for v, lbl in p_nums if v is not None and "TTM" not in lbl.upper() and "6M" not in lbl.upper()]
        if len(p_ann) >= 2 and p_ann[-2][0] > 0:
            profit_g = round((p_ann[-1][0] - p_ann[-2][0]) / p_ann[-2][0] * 100.0, 1)
    return sales_g, profit_g


def _parse_profit_and_loss(html, pl_m, pl_hdrs, pl_rows, sym, name, has_ttm_pl, out):
    """Populate OPM, NPM, Sales/PAT growth from Profit & Loss and return reconciliation context."""
    ctx = {
        "latest_np": None,
        "is_bank_pl": is_bank_stock(sym, name),
        "is_nbfc_pl": (not is_bank_stock(sym, name)) and is_nbfc_stock(name, sym=sym),
        "op_v": None,
        "dep_v": None,
        "eps_v": None,
        "is_other_inc_distorted": False,
        "used_q_ttm": False,
        "has_ttm_pl": has_ttm_pl,
    }
    if not (pl_m and pl_rows):
        return ctx

    has_fin_profit = "Financing Profit" in pl_rows
    fin_mrg_v = _last_nonempty_num(pl_rows.get("Financing Margin %") or [])
    is_bank_pl = is_bank_stock(sym, name) or (has_fin_profit and fin_mrg_v is not None and fin_mrg_v < 0)
    is_nbfc_pl = (not is_bank_pl) and (is_nbfc_stock(name, sym=sym) or has_fin_profit)

    sales_row = pl_rows.get("Sales") or pl_rows.get("Revenue") or []
    other_inc_row = pl_rows.get("Other Income") or []
    np_row = pl_rows.get("Net Profit") or []
    op_row = pl_rows.get("Operating Profit") or pl_rows.get("Financing Profit") or []
    opm_row = pl_rows.get("OPM %") or pl_rows.get("Financing Margin %") or []
    dep_row = pl_rows.get("Depreciation") or []
    eps_row = pl_rows.get("EPS in Rs") or []

    pl_idx = _aligned_col_idx([sales_row, np_row]) if (sales_row and np_row) else _aligned_col_idx([sales_row or np_row])
    s_v = _val_at(sales_row, pl_idx)
    other_v = _val_at(other_inc_row, pl_idx)
    other_v = other_v if other_v is not None else 0.0
    np_v = _val_at(np_row, pl_idx)
    op_v = _val_at(op_row, pl_idx)
    opm_v = _val_at(opm_row, pl_idx)
    dep_v = _val_at(dep_row, pl_idx)
    eps_v = _val_at(eps_row, pl_idx)
    latest_np = np_v if np_v is not None else _last_nonempty_num(np_row)

    used_q_ttm = False
    if not has_ttm_pl:
        q_ov = _extract_quarter_ttm_override(html, latest_np, is_bank_pl)
        if q_ov is not None:
            s_v = q_ov["s_v"]
            np_v = q_ov["np_v"]
            latest_np = q_ov["np_v"]
            eps_v = None
            if q_ov["op_v"] is not None:
                op_v = q_ov["op_v"]
                opm_v = q_ov["opm_v"]
            if q_ov["dep_v"] is not None:
                dep_v = q_ov["dep_v"]
            other_v = q_ov["other_v"]
            used_q_ttm = True
            has_ttm_pl = True
            out["_hasTtm"] = True

    is_other_inc_distorted = bool(
        not is_bank_pl
        and s_v is not None
        and s_v > 0
        and other_v is not None
        and other_v > max(s_v * 0.5, abs(latest_np or 0.0) * 0.7)
        and op_v is not None
        and op_v <= 0
    )

    if is_bank_pl:
        tot_inc = (s_v + other_v) if (s_v is not None and s_v > 0) else None
        if tot_inc and tot_inc > 0 and op_v is not None:
            bank_opm = ((op_v + other_v) / tot_inc) * 100.0
            if -150.0 < bank_opm <= 100.0:
                out["opm"] = round(bank_opm, 1)
        elif sales_row and op_row:
            op_idx = _aligned_col_idx([sales_row, op_row])
            s_op = _val_at(sales_row, op_idx)
            op_val = _val_at(op_row, op_idx)
            other_op = _val_at(other_inc_row, op_idx)
            other_op = other_op if other_op is not None else 0.0
            tot_op = (s_op + other_op) if (s_op is not None and s_op > 0) else None
            if tot_op and tot_op > 0 and op_val is not None:
                bank_opm = ((op_val + other_op) / tot_op) * 100.0
                if -150.0 < bank_opm <= 100.0:
                    out["opm"] = round(bank_opm, 1)
        if tot_inc and tot_inc > 0 and np_v is not None:
            bank_npm = (np_v / tot_inc) * 100.0
            if -150.0 < bank_npm < 150.0:
                out["npm"] = round(bank_npm, 1)
    else:
        cand_opm = None
        if opm_v is not None:
            cand_opm = opm_v
        elif s_v and s_v > 0 and op_v is not None:
            cand_opm = (op_v / s_v) * 100.0
        else:
            opm_fb = _last_nonempty_num(opm_row)
            if opm_fb is not None:
                cand_opm = opm_fb
            elif sales_row and op_row:
                op_idx = _aligned_col_idx([sales_row, op_row])
                s_op = _val_at(sales_row, op_idx)
                op_val = _val_at(op_row, op_idx)
                if s_op and s_op > 0 and op_val is not None:
                    cand_opm = (op_val / s_op) * 100.0
        if cand_opm is not None and -10000.0 <= cand_opm <= 100.0:
            out["opm"] = round(cand_opm, 1)
        if not is_other_inc_distorted and s_v and s_v > 0 and np_v is not None:
            npm_v = (np_v / s_v) * 100.0
            if -500.0 < npm_v < 800.0:
                out["npm"] = round(npm_v, 1)

    sales_g, profit_g = _parse_growth_tables(pl_m.group(0), pl_hdrs, sales_row, np_row)
    if sales_g is not None and -99.9 <= sales_g <= 5000.0:
        out["revGrowth"] = round(sales_g, 1)
    if used_q_ttm and latest_np is not None and latest_np > 0 and profit_g is not None and profit_g < 0:
        profit_g = None
    if profit_g is not None and -500.0 <= profit_g <= 5000.0:
        out["patGrowth"] = round(profit_g, 1)
    elif latest_np is not None and latest_np < 0:
        out["patLoss"] = True

    ctx.update({
        "latest_np": latest_np,
        "is_bank_pl": is_bank_pl,
        "is_nbfc_pl": is_nbfc_pl,
        "op_v": op_v,
        "dep_v": dep_v,
        "eps_v": eps_v,
        "is_other_inc_distorted": is_other_inc_distorted,
        "used_q_ttm": used_q_ttm,
        "has_ttm_pl": has_ttm_pl,
    })
    return ctx


def _reconcile_balance_sheet(html, ctx, out):
    """Derive D/E and reconcile stale FY Top-Ratio ROE/ROCE against latest Balance Sheet and TTM P&L."""
    bs_m = re.search(r'<section id="balance-sheet".*?</section>', html, re.S)
    if not bs_m:
        return
    _, bs_rows = _parse_data_table(bs_m.group(0))
    eq_row = bs_rows.get("Equity Capital") or []
    res_row = bs_rows.get("Reserves") or []
    bor_row = bs_rows.get("Borrowings") or []
    bs_idx = _aligned_col_idx([eq_row, res_row, bor_row]) if (eq_row and res_row and bor_row) else _aligned_col_idx([eq_row, res_row])
    eq = _val_at(eq_row, bs_idx)
    res = _val_at(res_row, bs_idx)
    bor = _val_at(bor_row, bs_idx)
    if eq is None or res is None:
        return
    nw = eq + res
    if nw <= 0:
        out["deNeg"] = True
        out["roeNegNW"] = True
        out.pop("roe", None)
        out.pop("roce", None)
        out.pop("pb", None)
        if nw < 0:
            out["pbNeg"] = True
        return
    if bor is not None:
        de_v = max(0.0, bor / nw)
        if de_v < 200.0:
            out["de"] = round(de_v, 2)

    latest_np = ctx["latest_np"]
    if latest_np is None or ctx["is_other_inc_distorted"]:
        return

    ttm_roe = (latest_np / nw) * 100.0
    roe_reconciled = False
    if -200.0 < ttm_roe < 200.0:
        cur_roe = out.get("roe")
        if cur_roe is None:
            out["roe"] = round(ttm_roe, 1)
            roe_reconciled = True
        elif latest_np < 0 and cur_roe > 0:
            out["roe"] = round(ttm_roe, 1)
            roe_reconciled = True
        elif ctx["has_ttm_pl"] and ctx["used_q_ttm"] and latest_np > 0 and cur_roe <= 0:
            out["roe"] = round(ttm_roe, 1)
            roe_reconciled = True
        if not roe_reconciled and cur_roe is not None and abs(ttm_roe - cur_roe) > max(10.0, abs(cur_roe) * 0.45):
            cur_pe, cur_pb = out.get("pe"), out.get("pb")
            if cur_pe and cur_pe > 0 and cur_pb and cur_pb > 0:
                imp_roe = (cur_pb / cur_pe) * 100.0
                if abs(ttm_roe - imp_roe) < abs(cur_roe - imp_roe) * 0.6:
                    out["roe"] = round(ttm_roe, 1)
                    roe_reconciled = True

    if (
        ctx["has_ttm_pl"]
        and not ctx["is_bank_pl"]
        and not ctx["is_nbfc_pl"]
        and ctx["op_v"] is not None
        and (roe_reconciled or "roce" not in out)
    ):
        cap_emp = nw + max(0.0, bor or 0.0)
        if cap_emp > 0:
            ttm_ebit = ctx["op_v"] - (ctx["dep_v"] if ctx["dep_v"] is not None else 0.0)
            ttm_roce = (ttm_ebit / cap_emp) * 100.0
            cur_roce = out.get("roce")
            if -150.0 < ttm_roce < 200.0 and (cur_roce is None or abs(ttm_roce - cur_roce) > max(8.0, abs(cur_roce) * 0.4)):
                out["roce"] = round(ttm_roce, 1)


def _parse_shareholding(html, out):
    sh_m = re.search(r'<section id="shareholding".*?</section>', html, re.S)
    if not sh_m:
        return
    _, sh_rows = _parse_data_table(sh_m.group(0))
    prom_row = sh_rows.get("Promoters") or []
    p_v = _last_nonempty_num(prom_row)
    if p_v is not None and 0.0 <= p_v <= 100.0:
        out["promoter"] = round(p_v, 1)
    elif sh_rows and any(k in sh_rows for k in ("FIIs", "DIIs", "Public")):
        out["promoter"] = 0.0


def _parse_screener_html(html, sym="", name="", current_year=None, is_consolidated=False):
    """Parse Screener.in HTML into a coherent TTM fundamental dictionary. Returns {} if invalid or stale."""
    if not html or "Stock P/E" not in html:
        return {}

    pl_m = re.search(r'<section id="profit-loss".*?</section>', html, re.S)
    pl_hdrs, pl_rows = _parse_data_table(pl_m.group(0)) if pl_m else ([], {})
    if pl_hdrs and _latest_pl_is_stale(pl_hdrs, current_year=current_year):
        return {"_stale": True}

    raw = _parse_top_ratios(html)
    pe = _sf(raw.get("Stock P/E"))
    bv = _sf(raw.get("Book Value"))
    px = _sf(raw.get("Current Price"))
    dy = _sf(raw.get("Dividend Yield"))
    roce = _sf(raw.get("ROCE"))
    roe = _sf(raw.get("ROE"))
    mcap = _sf(raw.get("Market Cap"))

    if pe is None and roe is None and roce is None and bv is None:
        return {"_stale": True} if is_consolidated else {}

    if is_consolidated and pl_m:
        s_check = pl_rows.get("Sales") or pl_rows.get("Revenue") or []
        np_check = pl_rows.get("Net Profit") or []
        if _last_nonempty_num(s_check) is None and _last_nonempty_num(np_check) is None:
            return {"_stale": True}

    out = {"_hasScreener": True}
    pl_years = [int(y) for y in re.findall(r"\b(20\d{2})\b", " ".join(pl_hdrs))] if pl_hdrs else []
    out["_latestYear"] = max(pl_years) if pl_years else 0
    has_ttm_pl = bool(pl_hdrs and any("TTM" in h.upper() for h in pl_hdrs))
    out["_hasTtm"] = has_ttm_pl
    if pe is not None and pe > 0:
        out["pe"] = round(pe, 1)
    if px and bv and bv > 0:
        out["pb"] = round(px / bv, 2)
    elif bv is not None and bv < 0:
        out["pbNeg"] = True
    if dy is not None and 0.0 <= dy <= 40.0:
        out["divYield"] = round(dy, 2)
    elif dy is None:
        out["divYield"] = 0.0
    if out.get("pbNeg"):
        out["roeNegNW"] = True
        if roce is not None and pe is not None and roce <= 25.0:
            out["roce"] = round(roce, 1)
    else:
        if roce is not None:
            if not (pe is None and roce > 25.0 and roe is None):
                out["roce"] = round(roce, 1)
        if roe is not None:
            out["roe"] = round(roe, 1)
    if mcap is not None and mcap > 0:
        out["mcapCr"] = round(mcap, 2)

    ctx = _parse_profit_and_loss(html, pl_m, pl_hdrs, pl_rows, sym, name, has_ttm_pl, out)
    latest_np = ctx["latest_np"]

    # Guard against Screener ex-exceptional positive Stock P/E contradicting GAAP Net Loss
    if latest_np is not None and latest_np < 0 and (
        ctx["eps_v"] is None or ctx["eps_v"] <= 0 or (out.get("npm") is not None and out["npm"] < 0)
    ):
        out.pop("pe", None)
        out["peBlank"] = True
        if out.get("patGrowth") is not None and out["patGrowth"] >= -5.0:
            out.pop("patGrowth", None)
            out["patLoss"] = True
        elif "patGrowth" not in out:
            out["patLoss"] = True

    if ctx["used_q_ttm"] and latest_np is not None and latest_np > 0 and out.get("mcapCr"):
        q_pe = out["mcapCr"] / latest_np
        if 1.0 <= q_pe < 500.0 and (not out.get("pe") or abs(q_pe - out["pe"]) / max(q_pe, 5.0) > 0.30):
            out["pe"] = round(q_pe, 1)

    if ctx["is_other_inc_distorted"]:
        if "pe" in out:
            out["peDistorted"] = True
        else:
            out["peBlank"] = True
            if out.get("patGrowth") is not None and out["patGrowth"] > 0:
                out.pop("patGrowth", None)
                out["patLoss"] = True

    if "pe" not in out:
        is_loss_or_neg_nw = (
            (latest_np is not None and latest_np <= 0)
            or (roe is not None and roe <= 0)
            or bool(out.get("pbNeg"))
            or (latest_np is None and roe is None)
        )
        if is_loss_or_neg_nw:
            out["peBlank"] = True

    _reconcile_balance_sheet(html, ctx, out)
    _parse_shareholding(html, out)
    return out


def _tokens(text):
    return {
        w
        for w in re.findall(r"[a-z0-9]+", str(text or "").lower())
        if len(w) >= 2 and w not in ("ltd", "limited", "india", "ind", "the", "and", "of", "co", "corp", "inc")
    }


_UNSAFE_SLUG_ENC_RE = re.compile(r"%(?:2e|2f|5c|00|25)", re.IGNORECASE)


def _is_safe_screener_company_url(u):
    """Validate a Screener company URL path strictly with fullmatch and reject URL-encoded path traversal."""
    if not isinstance(u, str):
        return False
    if not re.fullmatch(r"/company/[A-Za-z0-9_&%-]{1,32}/(?:consolidated/)?", u):
        return False
    slug_seg = u.split("/")[2]
    if not slug_seg or ".." in slug_seg or _UNSAFE_SLUG_ENC_RE.search(slug_seg):
        return False
    if "%" in slug_seg and not re.fullmatch(r"(?:[A-Za-z0-9_&-]|%26)+", slug_seg, re.IGNORECASE):
        return False
    return True


def _resolve_screener_search_urls(clean_sym, name="", timeout=10):
    """Resolve BSE-only stocks (e.g. MISHTANN -> /company/539594/consolidated/) via Screener's search API."""
    if not isc.validate_public_host("www.screener.in"):
        return []
    queries = [clean_sym]
    if name:
        words = [w for w in re.findall(r"[A-Za-z0-9&]+", name) if w.lower() not in ("ltd", "limited", "ind")]
        if words:
            q_name = " ".join(words[:3])
            if q_name.upper() != clean_sym.upper():
                queries.append(q_name)

    name_toks = _tokens(name)
    sym_low = clean_sym.lower()
    for q in queries:
        url = f"https://www.screener.in/api/company/search/?q={quote(q, safe='')}"
        for attempt in range(2):
            try:
                status, raw = isc.download_bounded(url, SCREENER_HOSTS, SCREENER_HDR, 256 * 1024, timeout=timeout, max_redirects=1)
                if status == 429:
                    if attempt == 0:
                        time.sleep(1.5)
                        continue
                    return []
                if status != 200 or not raw:
                    break
                items = json.loads(raw.decode("utf-8", errors="replace"))
                if not isinstance(items, list):
                    break
                for it in items[:5]:
                    if not isinstance(it, dict):
                        continue
                    u = str(it.get("url") or "").strip()
                    cand_name = str(it.get("name") or "").strip()
                    if not _is_safe_screener_company_url(u):
                        continue
                    cand_toks = _tokens(cand_name)
                    cand_slug = u.split("/")[2].lower()
                    overlap = len(name_toks & cand_toks) if name_toks else 0
                    initials = "".join(
                        w[0]
                        for w in re.findall(r"[a-zA-Z]+", cand_name)
                        if w.lower() not in ("ltd", "limited", "of", "the", "india")
                    ).lower()
                    initials_with_ind = "".join(
                        w[0]
                        for w in re.findall(r"[a-zA-Z]+", cand_name)
                        if w.lower() not in ("ltd", "limited", "of", "the")
                    ).lower()
                    word_prefix = bool(re.match(rf"^{re.escape(sym_low)}\b", cand_name.lower()))
                    exact_name_match = (len(name_toks) >= 2 and overlap >= 2) or (len(name_toks) == 1 and cand_toks == name_toks)
                    is_match = (
                        cand_slug == sym_low
                        or cand_slug == quote(clean_sym, safe="").lower()
                        or word_prefix
                        or (len(sym_low) >= 3 and sym_low in (initials, initials_with_ind))
                        or exact_name_match
                    )
                    if is_match:
                        slug_seg = u.split("/")[2]
                        base = f"https://www.screener.in/company/{slug_seg}"
                        return [f"{base}/consolidated/", f"{base}/"]
                break
            except Exception:
                break
    return []


def _strip_internal_meta(parsed):
    if not isinstance(parsed, dict):
        return {}
    return {k: v for k, v in parsed.items() if k == "_hasScreener" or not k.startswith("_")}


def fetch_screener_fundamentals(sym, name="", timeout=10):
    """Fetch complete TTM fundamentals from Screener.in for an Indian stock (NSE or BSE-only)."""
    clean = str(sym or "").upper().strip()
    if clean.endswith("-BE"):
        clean = clean[:-3]
    if not clean or not re.fullmatch(r"[A-Z0-9&-]{1,20}", clean):
        return {}
    if not isc.validate_public_host("www.screener.in"):
        return {}

    def _try_paths(paths):
        cons_cand = None
        any_rate_limited = False
        for path in paths:
            is_cons = "/consolidated/" in path
            rate_limited = False
            parsed = None
            for attempt in range(4):
                try:
                    status, raw_bytes = isc.download_bounded(
                        path, SCREENER_HOSTS, SCREENER_HDR, 2 * 1024 * 1024, timeout=timeout, max_redirects=2
                    )
                    if status == 429:
                        rate_limited = True
                        time.sleep(2.0 * (attempt + 1))
                        continue
                    rate_limited = False
                    if status != 200 or not raw_bytes:
                        break
                    html = raw_bytes.decode("utf-8", errors="replace")
                    parsed = _parse_screener_html(html, sym=clean, name=name, is_consolidated=is_cons)
                    break
                except Exception:
                    break
            if rate_limited:
                any_rate_limited = True
            if is_cons and rate_limited:
                return {}, True
            if not parsed or parsed.get("_stale") or not parsed.get("_hasScreener"):
                continue
            if is_cons:
                is_complete = bool(
                    parsed.get("_hasTtm")
                    and (parsed.get("pb") is not None or parsed.get("pbNeg"))
                    and (parsed.get("roe") is not None or parsed.get("roeNegNW"))
                )
                if is_complete:
                    return _strip_internal_meta(parsed), False
                cons_cand = parsed
                continue
            if cons_cand is not None:
                c_ttm, s_ttm = bool(cons_cand.get("_hasTtm")), bool(parsed.get("_hasTtm"))
                c_yr, s_yr = int(cons_cand.get("_latestYear") or 0), int(parsed.get("_latestYear") or 0)
                c_core = sum(1 for k in ("pb", "roe", "roce") if cons_cand.get(k) is not None)
                s_core = sum(1 for k in ("pb", "roe", "roce") if parsed.get(k) is not None)
                if (s_ttm and not c_ttm) or (s_yr > c_yr) or (s_core >= c_core + 2):
                    return _strip_internal_meta(parsed), False
                return _strip_internal_meta(cons_cand), False
            return _strip_internal_meta(parsed), False
        return (_strip_internal_meta(cons_cand) if cons_cand else {}), any_rate_limited

    enc = quote(clean, safe="")
    direct, hit_429 = _try_paths([
        f"https://www.screener.in/company/{enc}/consolidated/",
        f"https://www.screener.in/company/{enc}/",
    ])
    if direct or hit_429:
        return direct

    resolved = _resolve_screener_search_urls(clean, name=name, timeout=timeout)
    if resolved:
        res_fb, _ = _try_paths(resolved)
        return res_fb
    return {}


def fetch_screener_batch(targets, max_workers=2, timeout=10, retry_timeout=12):
    """Fetch Screener.in full TTM fundamentals for (sym, name) pairs with polite concurrency & single-threaded 429 retry."""
    sc_map = {}
    if not targets:
        return sc_map

    def _one(item):
        sym, nm = item
        res = fetch_screener_fundamentals(sym, name=nm, timeout=timeout)
        time.sleep(0.22)
        return sym, res

    try:
        with ThreadPoolExecutor(max_workers=max(1, min(2, max_workers))) as ex:
            futs = [ex.submit(_one, item) for item in targets]
            for fut in as_completed(futs):
                try:
                    sym, res = fut.result()
                except Exception:
                    continue
                if res:
                    sc_map[sym] = res

        missed = [item for item in targets if item[0] not in sc_map]
        if missed:
            time.sleep(2.0)
            for sym, nm in missed:
                res = fetch_screener_fundamentals(sym, name=nm, timeout=retry_timeout)
                if res:
                    sc_map[sym] = res
                time.sleep(0.55)
    finally:
        isc.close_thread_sessions()
    return sc_map
