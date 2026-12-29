"""Shared, side-effect-free technical indicator, bank/NBFC classification, and scoring helpers for Meridian."""
import math
import re

IN_BANK_SYMS = frozenset({
    "SBIN", "PNB", "IOB", "INDIANB", "CUB", "PSB", "CENTRALBK", "UCOBANK", "MAHABANK", "IDBI",
    "KOTAKBANK", "HDFCBANK", "ICICIBANK", "AXISBANK", "INDUSINDBK", "FEDERALBNK", "IDFCFIRSTB",
    "BANDHANBNK", "AUBANK", "RBLBANK", "YESBANK", "BANKBARODA", "CANBK", "UNIONBANK", "BANKINDIA",
    "KARURVYSYA", "J&KBANK", "DCBBANK", "SOUTHBANK", "CSBBANK", "CITYUNION", "EQUITASBNK", "UJJIVANSFB",
    "ESAFSFB", "SURYODAY", "UTKARSHBNK", "JSFB", "CAPITALSFB",
})

US_BANK_SYMS = frozenset({
    "JPM", "BAC", "C", "WFC", "GS", "MS", "PNC", "USB", "TFC", "FITB", "CFG",
    "HBAN", "KEY", "RF", "MTB", "STT", "NTRS", "BK", "BNY", "SCHW",
})

US_NBFC_SYMS = frozenset({"COF", "SYF", "AXP", "ALLY"})

NON_LENDER_FIN_SYMS = frozenset({
    "V", "MA", "PYPL", "FI", "FISV", "GPN", "CPAY", "CME", "ICE", "NDAQ", "CBOE", "MKTX",
    "BSE", "MCX", "NSE", "CDSL", "BLK", "TROW", "BEN", "IVZ", "BX", "KKR", "APO", "ARES", "AMP",
    "MCO", "SPGI", "MSCI", "FDS", "HOOD", "IBKR", "RJF", "LPLA", "COIN", "OFSS",
    "AON", "MMC", "AJG", "WTW", "BRO", "MET", "PRU", "AFL", "AIG", "ALL", "CB", "TRV", "PGR",
    "HIG", "CINF", "L", "ACGL", "EG", "GL", "AIZ", "PFG", "WRB",
})

_NON_LENDER_FIN_NAME_KW = (
    "visa", "mastercard", "paypal", "fiserv", "global payments", "corpay",
    "exchange", "depository", "asset management", "mutual fund", "stock exchange",
    "blackrock", "t. rowe", "franklin resources", "invesco",
    "blackstone", "kkr", "apollo", "ares management", "ameriprise",
    "insurance", "insur", "moody", "s&p global", "msci", "factset",
    "robinhood", "raymond james", "aon ", "metlife", "prudential", "chubb",
    "travelers", "progressive", "allstate", "aflac", "coinbase", "software",
)

_NON_FIN_SECTOR_KW = (
    "information technology", "software", "technology", "pharma", "health", "energy",
    "oil", "metal", "mining", "auto", "fmcg", "consumer", "chemical", "telecom",
    "media", "utility", "utilities", "power", "cement", "realty", "real estate",
    "capital goods", "defence", "textile", "industrial", "materials", "communication",
)

_US_BANK_NAME_KW = (
    "bank", "bancorp", "bancshares", "jpmorgan", "citigroup", "wells fargo",
    "goldman sachs", "morgan stanley", "pnc financial", "truist", "state street",
    "northern trust", "bny mellon", "charles schwab", "citizens financial", "regions financial",
    "keycorp", "m&t",
)


def _norm_classifier_sym(sym):
    su = str(sym or "").upper().strip()
    if su.endswith((".US", ".IN", ".NS", ".BO", "-BE")):
        su = su[:-3]
    return su


def is_non_lender_financial(sym="", name="", include_brok=False):
    """Return True for pure AMCs, payment networks, exchanges, and depositories (not banks/NBFCs)."""
    su = _norm_classifier_sym(sym)
    nl = str(name or "").lower()
    if su in NON_LENDER_FIN_SYMS:
        return True
    if any(k in nl for k in _NON_LENDER_FIN_NAME_KW):
        return True
    if include_brok and ("brok" in nl or "amc" in nl):
        return True
    return False


def is_in_bank_stock(sym, name="", prev_fund=None):
    """Classify an Indian banking stock by symbol, company name, or existing D/E tag."""
    su = _norm_classifier_sym(sym)
    nl = str(name or "").lower()
    if is_non_lender_financial(su, nl, include_brok=True):
        return False
    de_s = str((prev_fund or {}).get("de") or "").lower()
    return ("bank" in nl) or ("bank" in de_s) or su.endswith("BANK") or (su in IN_BANK_SYMS)


def is_us_bank_stock(sym, name="", industry=""):
    """Classify a US bank (excluding pure asset managers, brokerages, and card networks)."""
    su = _norm_classifier_sym(sym)
    nl = str(name or "").lower()
    ind_l = str(industry or "").lower()
    if is_non_lender_financial(su, nl, include_brok=True):
        return False
    return (
        ("bank" in ind_l and "asset management" not in ind_l and "brokerage" not in ind_l)
        or any(k in nl for k in _US_BANK_NAME_KW)
        or su in US_BANK_SYMS
    )


def is_bank_stock(sym="", name="", prev_fund=None, industry="", include_us=True):
    """Unified India + US bank classifier."""
    su = _norm_classifier_sym(sym)
    nl = str(name or "").lower()
    opm_s = str((prev_fund or {}).get("opm") or "").lower()
    if is_non_lender_financial(su, nl):
        return False
    if is_in_bank_stock(su, nl, prev_fund) or "bank" in opm_s:
        return True
    if include_us:
        return is_us_bank_stock(su, nl, industry=industry)
    return False


def is_nbfc_stock(sym="", name="", sector="", prev_fund=None, de_val=None, include_us=True, roce_s="", is_us_market=None):
    """Unified India + US NBFC / consumer-finance lender classifier."""
    su = _norm_classifier_sym(sym)
    nl = str(name or "").lower()
    sl = str(sector or "").lower()
    de_s = str((prev_fund or {}).get("de") or "").lower()
    opm_s = str((prev_fund or {}).get("opm") or "").lower()
    if is_non_lender_financial(su, nl, include_brok=True):
        return False
    is_non_fin_sector = bool(sl) and any(k in sl for k in _NON_FIN_SECTOR_KW) and ("financ" not in sl and "nbfc" not in sl and "bank" not in sl)
    if is_non_fin_sector:
        return False
    in_fin_sector = ("financ" in sl or "nbfc" in sl)
    base = (
        "nbfc" in de_s
        or "nbfc" in opm_s
        or "housing finance" in nl
        or "housing fin" in nl
        or (in_fin_sector and (("*" in str(roce_s or "")) or (de_val is not None and de_val >= 2.0)))
    )
    if base:
        return True
    if include_us and (
        any(k in nl for k in ("capital one", "synchrony", "american express", "ally financial"))
        or su in US_NBFC_SYMS
    ):
        return True
    if is_us_market is True:
        return False
    return any(k in nl for k in ("financiers", "finance", "financial services", "finserv", "fincorp"))


def parse_num(s):
    if s is None or isinstance(s, bool):
        return None
    if isinstance(s, (int, float)):
        fv = float(s)
        if not math.isfinite(fv):
            return None
        return 0.0 if fv == 0 else fv
    st = str(s).strip().replace(",", "").replace("\u2212", "-").replace("\u2013", "-").lower()
    if (
        not st
        or any(k in st for k in ("n/a", "etf", "distorted", "negative", "prof"))
        or re.search(r"\b(?:tba|pending|nil|none|nan|inf|infinity|loss)\b", st)
    ):
        return None
    neg_paren = st.startswith("(") and st.endswith(")")
    if neg_paren:
        st = st[1:-1].strip()
    st = re.sub(r"^(?:[~≈*]|inst\.?|insider|prom\.?|\s)+", "", st)
    sign = -1.0 if st.startswith("-") else 1.0
    if st[:1] in ("+", "-"):
        st = st[1:].strip()
    st = re.sub(r"^(?:rs\.?|inr|usd|₹|\$|\s)+", "", st)
    m = re.match(r"^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s*(?:[%x]\s*)?", st)
    if not m:
        return None
    n = float(m.group(1))
    if neg_paren or sign < 0:
        n = -abs(n)
    if not math.isfinite(n):
        return None
    return 0.0 if n == 0 else n


def _clean_floats(vals):
    if not isinstance(vals, (list, tuple)):
        return []
    out = []
    for v in vals:
        if v is None or isinstance(v, bool):
            continue
        if isinstance(v, (int, float)):
            fv = float(v)
            if math.isfinite(fv):
                out.append(fv)
    return out


def sma(vals, n):
    if isinstance(n, bool) or not isinstance(n, int) or n <= 0:
        return None
    clean = _clean_floats(vals)
    if len(clean) < n:
        return None
    return sum(clean[-n:]) / n


def ema_series(vals, n):
    if isinstance(n, bool) or not isinstance(n, int) or n <= 0:
        return []
    clean = _clean_floats(vals)
    if not clean:
        return []
    k = 2 / (n + 1)
    out = [clean[0]]
    for v in clean[1:]:
        out.append(v * k + out[-1] * (1 - k))
    return out


def wilder_smooth(vals, n):
    if isinstance(n, bool) or not isinstance(n, int) or n <= 0:
        return []
    clean = _clean_floats(vals)
    if len(clean) < n:
        return []
    out = [sum(clean[:n]) / n]
    for v in clean[n:]:
        out.append((out[-1] * (n - 1) + v) / n)
    return out


def rsi14(closes):
    clean = _clean_floats(closes)
    if len(clean) < 15:
        return None
    gains = [max(clean[i] - clean[i - 1], 0) for i in range(1, len(clean))]
    losses = [max(clean[i - 1] - clean[i], 0) for i in range(1, len(clean))]
    ag, al = sum(gains[:14]) / 14, sum(losses[:14]) / 14
    for i in range(14, len(gains)):
        ag = (ag * 13 + gains[i]) / 14
        al = (al * 13 + losses[i]) / 14
    if al == 0:
        return 50.0 if ag == 0 else 100.0
    return 100 - 100 / (1 + ag / al)


def atr14(candles):
    cleaned = clean_candles(candles)
    if len(cleaned) < 2:
        return 0
    trs = [
        max(
            c["high"] - c["low"],
            abs(c["high"] - cleaned[i - 1]["close"]),
            abs(c["low"] - cleaned[i - 1]["close"]),
        )
        for i, c in enumerate(cleaned)
        if i > 0
    ]
    if len(trs) < 14:
        return sum(trs) / len(trs)
    atr = sum(trs[:14]) / 14
    for tr in trs[14:]:
        atr = (atr * 13 + tr) / 14
    return atr


def macd_hist(closes):
    clean = _clean_floats(closes)
    if len(clean) < 35:
        return None, None
    ml = [a - b for a, b in zip(ema_series(clean, 12), ema_series(clean, 26))]
    sig = ema_series(ml, 9)
    hist = [a - b for a, b in zip(ml, sig)]
    return hist[-1], hist[-1] - hist[-2]


def swing_levels(candles, ltp, atr):
    cleaned = clean_candles(candles)
    if not cleaned or ltp is None or isinstance(ltp, bool) or not math.isfinite(ltp) or ltp <= 0:
        return [], [], ltp, ltp
    atr = atr if (atr is not None and not isinstance(atr, bool) and math.isfinite(atr) and atr >= 0) else 0.0
    highs = [c["high"] for c in cleaned]
    lows = [c["low"] for c in cleaned]
    n = len(cleaned)
    w = 5 if n >= 30 else 2
    s_cands = [lows[i] for i in range(w, n - w) if lows[i] == min(lows[i - w : i + w + 1])]
    r_cands = [highs[i] for i in range(w, n - w) if highs[i] == max(highs[i - w : i + w + 1])]
    lo_all, hi_all = min(lows), max(highs)
    s_vals = s_cands + [min(lows[-min(20, n) :]), min(lows[-min(60, n) :]), lo_all]
    r_vals = r_cands + [max(highs[-min(20, n) :]), max(highs[-min(60, n) :]), hi_all]
    tol = max(ltp * 0.018, atr * 0.6)
    min_gap = max(ltp * 0.012, atr * 0.4)

    def pick_below(vals):
        cands = sorted(set(v for v in vals if v <= ltp - min_gap), reverse=True)
        out = []
        for v in cands:
            if not out or (out[-1] - v) >= tol:
                out.append(v)
            if len(out) == 2:
                break
        return out

    def pick_above(vals):
        cands = sorted(set(v for v in vals if v >= ltp + min_gap))
        out = []
        for v in cands:
            if not out or (v - out[-1]) >= tol:
                out.append(v)
            if len(out) == 2:
                break
        return out

    return pick_below(s_vals), pick_above(r_vals), lo_all, hi_all


def pct_ret(closes, back):
    if isinstance(back, bool) or not isinstance(back, int) or back <= 0:
        return None
    clean = _clean_floats(closes)
    if len(clean) <= back:
        return None
    base = clean[-1 - back]
    return round((clean[-1] - base) / base * 100, 1) if (base and base > 0) else None


def _score_valuation(pe_s, pe, pb):
    val = 0
    if "neg" in pe_s.lower() or "loss" in pe_s.lower() or (pe is not None and pe <= 0):
        val += 0
    elif "*" in pe_s:
        val += 5
    elif pe is not None and pe > 0:
        if pe <= 15:
            val += 10
        elif pe <= 25:
            val += 8
        elif pe <= 38:
            val += 6
        elif pe <= 55:
            val += 4
        elif pe <= 80:
            val += 2
    if pb is not None and pb > 0:
        if pb <= 2:
            val += 5
        elif pb <= 4:
            val += 4
        elif pb <= 8:
            val += 2
        elif pb <= 14:
            val += 1
    return min(15, val)


def _score_profitability(roe_s, roe, roce_s, roce, opm, is_fin):
    prof = 0
    if roe is not None and "*" not in roe_s:
        if roe >= 25:
            prof += 10
        elif roe >= 18:
            prof += 8
        elif roe >= 13:
            prof += 6
        elif roe >= 8:
            prof += 3
        elif roe > 0:
            prof += 1
    elif "*" in roe_s:
        prof += 3
    if is_fin:
        return min(20, round(prof * 1.9))
    if roce is not None and "*" not in roce_s:
        if roce >= 25:
            prof += 6
        elif roce >= 16:
            prof += 5
        elif roce >= 10:
            prof += 3
        elif roce > 0:
            prof += 1
    if opm is not None:
        if opm >= 25:
            prof += 4
        elif opm >= 15:
            prof += 3
        elif opm >= 8:
            prof += 2
        elif opm > 0:
            prof += 1
    return min(20, prof)


def _score_growth(rg, pg, *, suppress_pos_pat=False):
    gr = 0
    if rg is not None:
        if rg >= 25:
            gr += 5
        elif rg >= 15:
            gr += 4
        elif rg >= 8:
            gr += 3
        elif rg > 0:
            gr += 1
    if pg is not None and not (suppress_pos_pat and pg > 0):
        if pg >= 25:
            gr += 5
        elif pg >= 15:
            gr += 4
        elif pg >= 8:
            gr += 3
        elif pg > 0:
            gr += 1
    return min(10, gr)


def _score_balance_sheet(de_s, de, pb_s, pb, prom_s, is_fin, is_neg_roe=False):
    is_neg_nw = (
        "neg" in de_s.lower()
        or "neg" in pb_s.lower()
        or (de is not None and de < 0)
        or (pb is not None and pb <= 0)
        or bool(is_neg_roe)
    )
    if is_neg_nw:
        return 0
    bs = 6 if is_fin else 5
    if not is_fin and de is not None:
        if de <= 0.15:
            bs = 8
        elif de <= 0.5:
            bs = 7
        elif de <= 1.0:
            bs = 4
        else:
            bs = 2
    elif not is_fin and ("low" in de_s.lower() or "reducing" in de_s.lower()):
        bs = 7
    prom_l = prom_s.lower()
    prom = parse_num(prom_s)
    if "prof" in prom_l or "widely held" in prom_l or "insider" in prom_l or "inst." in prom_l or (prom is not None and prom >= 40):
        bs = min(10, bs + 2)
    elif prom is not None and prom >= 20:
        bs = min(10, bs + 1)
    return bs


def _cap_score_total(f_score, t_score, sub, cap_max):
    """Proportionally cap total score to cap_max while preserving F + T == total and pillar bounds."""
    total = f_score + t_score
    if total <= cap_max:
        return f_score, t_score, total, sub
    total = cap_max
    if t_score > cap_max:
        t_score = cap_max
    new_f = max(0, total - t_score)
    if f_score > 0 and new_f < f_score:
        orig_sub = dict(sub)
        ratio = new_f / f_score
        exact = {k: orig_sub[k] * ratio for k in orig_sub}
        sub = {k: min(orig_sub[k], int(round(exact[k]))) for k in orig_sub}
        diff = new_f - sum(sub.values())
        while diff < 0:
            nz = [k for k in sub if sub[k] > 0]
            if not nz:
                break
            pick = max(nz, key=lambda k: (sub[k] - exact[k], sub[k]))
            sub[pick] -= 1
            diff += 1
        while diff > 0:
            room = [k for k in sub if sub[k] < orig_sub[k]]
            if not room:
                break
            pick = max(room, key=lambda k: (exact[k] - sub[k], orig_sub[k] - sub[k]))
            sub[pick] += 1
            diff -= 1
        f_score = sum(sub.values())
    else:
        f_score = new_f
        sub = {k: 0 for k in sub}
    return f_score, t_score, f_score + t_score, sub


def _build_signal_reason(sym, sig, f_score, t_score, sub, f, is_us=False):
    """Apply governance/surveillance signal overrides (India only) or synthesize human-readable scoring rationale."""
    if not is_us:
        if sym == "MISHTANN":
            f_score, t_score, total, sub = _cap_score_total(f_score, t_score, sub, 18)
            return f_score, t_score, total, "Strong Sell", sub, "Governance override: severe revenue collapse amid auditor/regulatory scrutiny."
        if sym == "TTML":
            f_score, t_score, total, sub = _cap_score_total(f_score, t_score, sub, 22)
            return f_score, t_score, total, "Strong Sell", sub, "Negative net worth, continuing net losses, and sustained downtrend."
        if sym == "ASIANTILES" and sig in ("Strong Buy", "Buy", "Hold"):
            f_score, t_score, total, sub = _cap_score_total(f_score, t_score, sub, 40)
            pe_lbl = f.get("pe") or "stretched"
            roe_lbl = f.get("roe") or "low"
            return f_score, t_score, total, "Sell", sub, f"Thin profits ({pe_lbl} P/E, {roe_lbl} ROE) and weak trend near 52-week low."
        if sym == "MOREPENLAB-BE" and sig in ("Strong Buy", "Buy"):
            f_score, t_score, total, sub = _cap_score_total(f_score, t_score, sub, 54)
            roe_lbl = f.get("roe") or "modest"
            return f_score, t_score, total, "Hold", sub, f"Capped at Hold: trading in BE (Trade-to-Trade) surveillance segment ({roe_lbl} ROE)."

    f_lbl = (
        "strong fundamentals" if f_score >= 44 else
        "solid fundamentals" if f_score >= 34 else
        "mixed/rich fundamentals" if f_score >= 24 else
        "weak fundamentals"
    )
    t_lbl = (
        "bullish momentum" if t_score >= 28 else
        "constructive/neutral trend" if t_score >= 20 else
        "weakening trend" if t_score >= 12 else
        "steep downtrend"
    )
    return f_score, t_score, f_score + t_score, sig, sub, f"{f_lbl.capitalize()} ({f_score}/60) with {t_lbl} ({t_score}/40)."


def score_stock(h, tech, f):
    h = h or {}
    tech = tech or {}
    f = f or {}
    raw_sym = str(h.get("sym") or "").strip().upper()
    is_us = str(h.get("market") or "").upper() == "US" or raw_sym.endswith(".US")
    sym = raw_sym[:-3] if raw_sym.endswith((".US", ".IN", ".NS", ".BO")) else raw_sym
    raw_t = tech.get("t_score", 0)
    t_val = int(round(raw_t)) if (isinstance(raw_t, (int, float)) and not isinstance(raw_t, bool) and math.isfinite(raw_t)) else 0
    t_val = max(0, min(40, t_val))
    is_etf = h.get("tier") == "D" or str(f.get("pe") or "").strip().lower() == "etf"
    if is_etf:
        f_etf = 30
        tot = max(0, min(100, f_etf + t_val))
        sig = "Buy" if tot >= 60 else "Hold" if tot >= 46 else "Sell" if tot >= 32 else "Strong Sell"
        if not is_us and sym == "GOLDBEES" and sig in ("Sell", "Strong Sell"):
            sig = "Hold"
        reason = (
            "Gold allocation hedge; hold unless reducing macro weight."
            if (not is_us and sym == "GOLDBEES")
            else f"Sector ETF scored on trend ({tech.get('trend', 'N/A')}, RSI {tech.get('rsi', 'N/A')})."
        )
        return f_etf, t_val, tot, sig, {"valuation": 0, "profitability": 0, "growth": 0, "balanceSheet": 0, "income": 0}, reason

    fstr = lambda k: str(f.get(k) or "")
    pe_s, pb_s, roe_s, roce_s = fstr("pe"), fstr("pb"), fstr("roe"), fstr("roce")
    de_s, opm_s, pat_s, prom_s = fstr("de"), fstr("opm"), fstr("patGrowth"), fstr("promoter")
    pe, pb = parse_num(pe_s), parse_num(pb_s)
    roe, roce = parse_num(roe_s), parse_num(roce_s)
    dy = parse_num(fstr("divYield")) or 0
    opm, de = parse_num(opm_s), parse_num(de_s)
    rg, pg = parse_num(fstr("revGrowth")), parse_num(pat_s)

    name_val = h.get("name") or f.get("name") or ""
    sector_val = h.get("sector") or ""
    has_explicit_mkt = bool(str(h.get("market") or "").strip())
    use_us_fin = is_us if has_explicit_mkt else True
    is_bank = is_bank_stock(sym, name=name_val, prev_fund=f, include_us=use_us_fin)
    is_nbfc = (not is_bank) and is_nbfc_stock(
        sym=sym, name=name_val, sector=sector_val, prev_fund=f, de_val=de,
        include_us=use_us_fin, roce_s=roce_s, is_us_market=(True if (has_explicit_mkt and is_us) else (False if has_explicit_mkt else None)),
    )
    is_fin = is_bank or is_nbfc

    is_neg_pe = ("neg" in pe_s.lower() or "loss" in pe_s.lower() or (pe is not None and pe <= 0))
    is_distorted_op_loss = ("*" in pe_s) and ((roe is not None and roe < 0) or (opm is not None and opm < 0))
    val = _score_valuation(pe_s, pe, pb)
    prof = _score_profitability(roe_s, roe, roce_s, roce, opm, is_fin)
    gr = _score_growth(rg, pg, suppress_pos_pat=(is_neg_pe or is_distorted_op_loss))
    is_neg_roe = "neg" in roe_s.lower() and roe is None
    bs = _score_balance_sheet(de_s, de, pb_s, pb, prom_s, is_fin, is_neg_roe=is_neg_roe)
    inc = 5 if dy >= 4 else 4 if dy >= 2.5 else 3 if dy >= 1.2 else 2 if dy >= 0.4 else 0

    f_score = val + prof + gr + bs + inc
    total = f_score + t_val
    sig = "Strong Buy" if total >= 74 else "Buy" if total >= 60 else "Hold" if total >= 46 else "Sell" if total >= 32 else "Strong Sell"
    sub = {"valuation": val, "profitability": prof, "growth": gr, "balanceSheet": bs, "income": inc}
    return _build_signal_reason(sym, sig, f_score, t_val, sub, f, is_us=is_us)


def build_score_breakdown(f_sc, t_sc, tot_sc, fund_sub, tech):
    """Build canonical scoreBreakdown dict whose technical pillar sum always matches t_sc."""
    raw_t_sub = (tech or {}).get("techSub") if isinstance(tech, dict) else None
    t_sub = {}
    if isinstance(raw_t_sub, dict) and raw_t_sub:
        try:
            vals = [float(v) for v in raw_t_sub.values() if isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(float(v))]
            if len(vals) == len(raw_t_sub) and abs(sum(vals) - float(t_sc)) <= 0.01:
                t_sub = raw_t_sub
        except (TypeError, ValueError):
            t_sub = {}
    return {
        "fundamental": fund_sub if isinstance(fund_sub, dict) else {},
        "technical": t_sub,
        "fundScore": f_sc,
        "techScore": t_sc,
        "total": tot_sc,
    }


def clean_candles(candles):
    """Filter malformed rows and normalize OHLCV fields to finite floats."""
    out = []
    for c in (candles or []):
        if not isinstance(c, dict):
            continue
        raw_c = c.get("close")
        if raw_c is None or isinstance(raw_c, bool):
            continue
        try:
            cl = float(raw_c)
        except (TypeError, ValueError):
            continue
        if not math.isfinite(cl) or cl <= 0:
            continue
        def _p(key):
            v = c.get(key)
            if v is None or isinstance(v, bool):
                return cl
            try:
                f = float(v)
                return f if math.isfinite(f) and f > 0 else cl
            except (TypeError, ValueError):
                return cl
        op = _p("open")
        hi = max(_p("high"), cl, op)
        lo = min(_p("low"), cl, op)
        raw_v = c.get("volume")
        try:
            vol = float(raw_v) if raw_v is not None and not isinstance(raw_v, bool) else 0.0
            if not math.isfinite(vol) or vol < 0:
                vol = 0.0
        except (TypeError, ValueError):
            vol = 0.0
        out.append({
            "date": str(c.get("date") or "").strip(),
            "open": op,
            "high": hi,
            "low": lo,
            "close": cl,
            "volume": vol,
        })
    return out


from metrics_indicators import compute_extra_indicators


def compute_extra(candles):
    return compute_extra_indicators(candles, clean_candles, ema_series, wilder_smooth)
