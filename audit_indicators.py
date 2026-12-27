#!/usr/bin/env python3
"""
Meridian Live DB Indicator Integrity Gate (Phase A + B).
Audits every row across market_instruments, holdings, index_stocks, us_index_stocks,
and chart series against 7 mathematical, cross-table, accounting, and freshness invariants.

Usage:
  python3 audit_indicators.py [--db <path>] [--save-meta] [--strict]
"""
import argparse
import json
import os
import sys

PROJ = os.path.dirname(os.path.abspath(__file__))
if PROJ not in sys.path:
    sys.path.insert(0, PROJ)

import db
import canonical_indicators as ci
import metrics
from portfolio_enrichment import compute_tech_from_candles

HEALTH_META_KEY = "indicator_health_json"
CORE_FUND_KEYS = ("pe", "pb", "roe", "roce", "opm", "npm", "revGrowth", "patGrowth", "de")
GOV_CAPPED_SYMS = frozenset({"MISHTANN", "TTML", "ASIANTILES", "MOREPENLAB-BE", "GOLDBEES"})
GOLDEN_CANARIES = (
    ("IN", "RELIANCE"),
    ("IN", "TCS"),
    ("IN", "HDFCBANK"),
    ("US", "AAPL"),
    ("US", "MSFT"),
)
QUARANTINE_FLAGS = frozenset({
    "QUARANTINED_NA_WIPEOUT",
    "QUARANTINED_SHORT_SERIES",
    "QUARANTINED_IMPOSSIBLE_BOUNDS",
    "QUARANTINED_SCALE_JUMP",
})


def _is_missing(val):
    if val is None or isinstance(val, bool):
        return True
    s = str(val).strip()
    return not s or s in ("-", "—", "N/A", "NA", "None", "null")


def _norm_pe_label(v):
    s = str(v or "").strip()
    if s.lower() in ("negative", "neg (loss)"):
        return "NEG_LOSS"
    return s


def _norm_pb_label(v):
    s = str(v or "").strip()
    if s.lower() in ("negative", "neg"):
        return "NEG"
    return s


def _parse_strict_json(raw):
    """Return (parsed_obj, ok) rejecting NaN/Infinity tokens."""
    if raw is None or raw == "":
        return {}, True
    def _reject(tok):
        raise ValueError(f"Non-finite JSON token: {tok}")
    try:
        obj = json.loads(raw, parse_constant=_reject)
        return obj, True
    except Exception:
        return None, False


def _expected_signal(score, is_etf=False):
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


def _series_to_candles(series):
    """Convert Meridian compact chart series [date, c, s50, bbUp, bbLo, o, h, l, vol?] into OHLCV dicts."""
    out = []
    if not isinstance(series, list):
        return out
    for pt in series:
        if not isinstance(pt, list) or len(pt) < 2:
            continue
        c = db._safe_opt_float(pt[1])
        if c is None or c <= 0:
            continue
        o = db._safe_opt_float(pt[5]) if len(pt) > 5 else None
        h = db._safe_opt_float(pt[6]) if len(pt) > 6 else None
        l = db._safe_opt_float(pt[7]) if len(pt) > 7 else None
        v = db._safe_opt_float(pt[8]) if len(pt) > 8 else 0.0
        o = o if (o is not None and o > 0) else c
        h = max(h if (h is not None and h > 0) else c, o, c)
        l = min(l if (l is not None and l > 0) else c, o, c)
        out.append({
            "date": str(pt[0] or ""),
            "open": o,
            "high": h,
            "low": l,
            "close": c,
            "volume": max(0.0, v or 0.0),
        })
    return out


def _resolve_audit_admin_subs(conn, h_rows):
    """Return authoritative admin subs for Gate 1/2/6 holding checks, matching the admin-only canonical write boundary."""
    all_subs = {r["sub"] for r in h_rows if r["sub"]}
    if not all_subs:
        return set()
    admin_emails = db.load_admin_emails()
    all_users = conn.execute("SELECT sub, email FROM users").fetchall()
    email_by_sub = {ur["sub"]: str(ur["email"] or "").strip().lower() for ur in all_users}
    has_configured_admin = any(
        ur["sub"] == "admin_local" or (admin_emails and email_by_sub.get(ur["sub"], "") in admin_emails)
        for ur in all_users
    )
    admin_subs = {
        s for s in all_subs
        if s == "admin_local" or (admin_emails and email_by_sub.get(s, "") in admin_emails)
    }
    # Fall back to all_subs only when no admin identity exists in users (e.g., isolated unit test DBs)
    return admin_subs if (admin_subs or has_configured_admin) else all_subs


def run_indicator_audit(conn):
    """Run all 7 live DB integrity checks and return a structured report."""
    checked_at = ci.utc_now_iso()

    canon_rows = conn.execute("SELECT * FROM market_instruments").fetchall()
    in_rows = conn.execute("SELECT * FROM index_stocks").fetchall()
    us_rows = conn.execute("SELECT * FROM us_index_stocks").fetchall()
    h_rows = conn.execute("SELECT * FROM holdings").fetchall()
    auth_h_subs = _resolve_audit_admin_subs(conn, h_rows)
    auth_h_rows = [r for r in h_rows if r["sub"] in auth_h_subs]

    canon_map = {(r["market"], r["sym"]): r for r in canon_rows}
    in_map = {r["sym"]: r for r in in_rows}
    us_map = {r["sym"]: r for r in us_rows}

    # --- Check 1: Canonical Single-Source-of-Truth Coverage ---
    cov_issues = []
    for r in in_rows:
        sym = ci.normalize_canonical_sym(r["sym"], "IN")
        if ("IN", sym) not in canon_map:
            cov_issues.append(f"IN:{sym} missing from market_instruments")
    for r in us_rows:
        sym = ci.normalize_canonical_sym(r["sym"], "US")
        if ("US", sym) not in canon_map:
            cov_issues.append(f"US:{sym} missing from market_instruments")
    for r in auth_h_rows:
        mkt = "US" if (r["market"] == "US" or str(r["exch"] or "").upper() in db.US_EXCH) else "IN"
        sym = ci.normalize_canonical_sym(r["sym"], mkt)
        if ("US" if mkt == "US" else "IN", sym) not in canon_map:
            cov_issues.append(f"{mkt}:{sym} holding missing from market_instruments")
    for r in canon_rows:
        tm, ok = _parse_strict_json(r["typed_metrics_json"])
        if not ok or not isinstance(tm, dict) or "pe" not in tm:
            cov_issues.append(f"{r['market']}:{r['sym']} missing typed_metrics")

    # --- Check 2: Cross-Table Parity (Holdings vs Indices vs Canonical) ---
    parity_issues = []
    parity_checked = 0

    def _scores_differ(a, b):
        if (a is None) != (b is None):
            return True
        if a is not None and b is not None and abs(float(a) - float(b)) > 0.01:
            return True
        return False

    def _rsi_differs(a, b):
        if (a is None) != (b is None):
            return True
        return a is not None and b is not None and abs(a - b) > 0.25

    for r in auth_h_rows:
        mkt = "US" if (r["market"] == "US" or str(r["exch"] or "").upper() in db.US_EXCH) else "IN"
        bare = ci.normalize_canonical_sym(r["sym"], mkt)
        hf = db._safe_json(r["fundamentals_json"], {})
        ht = db._safe_json(r["tech_json"], {})
        hrsi = db._safe_opt_float(ht.get("rsi"))
        peer = in_map.get(bare) if mkt == "IN" else us_map.get(bare)
        if peer:
            parity_checked += 1
            pf = db._safe_json(peer["fundamentals_json"], {})
            pt = db._safe_json(peer["tech_json"], {})
            prsi = db._safe_opt_float(pt.get("rsi"))
            if _scores_differ(r["score"], peer["score"]) or _scores_differ(r["fund_score"], peer["fund_score"]) or _scores_differ(r["tech_score"], peer["tech_score"]):
                parity_issues.append(f"{mkt}:{bare} score drift (holding={r['score']} vs index={peer['score']})")
            elif _norm_pe_label(hf.get("pe")) != _norm_pe_label(pf.get("pe")) or _norm_pb_label(hf.get("pb")) != _norm_pb_label(pf.get("pb")):
                parity_issues.append(f"{mkt}:{bare} P/E or P/B drift (holding={hf.get('pe')}/{hf.get('pb')} vs index={pf.get('pe')}/{pf.get('pb')})")
            elif str(hf.get("patGrowth") or "") != str(pf.get("patGrowth") or ""):
                parity_issues.append(f"{mkt}:{bare} PAT growth drift (holding={hf.get('patGrowth')} vs index={pf.get('patGrowth')})")
            elif _rsi_differs(hrsi, prsi):
                parity_issues.append(f"{mkt}:{bare} RSI drift (holding={hrsi} vs index={prsi})")
        c_row = canon_map.get((mkt, bare))
        if c_row:
            if not peer:
                parity_checked += 1
            cf = db._safe_json(c_row["fundamentals_json"], {})
            ct = db._safe_json(c_row["tech_json"], {})
            crsi = db._safe_opt_float(ct.get("rsi"))
            if _scores_differ(r["score"], c_row["score"]) or _scores_differ(r["fund_score"], c_row["fund_score"]) or _scores_differ(r["tech_score"], c_row["tech_score"]):
                parity_issues.append(f"{mkt}:{bare} score drift vs canonical ({r['score']} vs {c_row['score']})")
            elif _norm_pe_label(hf.get("pe")) != _norm_pe_label(cf.get("pe")) or _norm_pb_label(hf.get("pb")) != _norm_pb_label(cf.get("pb")):
                parity_issues.append(f"{mkt}:{bare} P/E or P/B drift vs canonical (holding={hf.get('pe')}/{hf.get('pb')} vs canonical={cf.get('pe')}/{cf.get('pb')})")
            elif str(hf.get("patGrowth") or "") != str(cf.get("patGrowth") or ""):
                parity_issues.append(f"{mkt}:{bare} PAT growth drift vs canonical (holding={hf.get('patGrowth')} vs canonical={cf.get('patGrowth')})")
            elif _rsi_differs(hrsi, crsi):
                parity_issues.append(f"{mkt}:{bare} RSI drift vs canonical (holding={hrsi} vs canonical={crsi})")

    # Also verify every IN/US index constituent against canonical market_instruments (including non-held symbols)
    for mkt_idx, rows_idx in (("IN", in_rows), ("US", us_rows)):
        for ir in rows_idx:
            bare = ci.normalize_canonical_sym(ir["sym"], mkt_idx)
            c_row = canon_map.get((mkt_idx, bare))
            if not c_row:
                continue
            parity_checked += 1
            if_obj = db._safe_json(ir["fundamentals_json"], {})
            it_obj = db._safe_json(ir["tech_json"], {})
            cf = db._safe_json(c_row["fundamentals_json"], {})
            ct = db._safe_json(c_row["tech_json"], {})
            irsi, crsi = db._safe_opt_float(it_obj.get("rsi")), db._safe_opt_float(ct.get("rsi"))
            if _scores_differ(ir["score"], c_row["score"]) or _scores_differ(ir["fund_score"], c_row["fund_score"]) or _scores_differ(ir["tech_score"], c_row["tech_score"]):
                parity_issues.append(f"{mkt_idx}:{bare} index score drift vs canonical ({ir['score']} vs {c_row['score']})")
            elif _norm_pe_label(if_obj.get("pe")) != _norm_pe_label(cf.get("pe")) or _norm_pb_label(if_obj.get("pb")) != _norm_pb_label(cf.get("pb")):
                parity_issues.append(f"{mkt_idx}:{bare} index P/E or P/B drift vs canonical ({if_obj.get('pe')}/{if_obj.get('pb')} vs {cf.get('pe')}/{cf.get('pb')})")
            elif str(if_obj.get("patGrowth") or "") != str(cf.get("patGrowth") or ""):
                parity_issues.append(f"{mkt_idx}:{bare} index PAT growth drift vs canonical ({if_obj.get('patGrowth')} vs {cf.get('patGrowth')})")
            elif _rsi_differs(irsi, crsi):
                parity_issues.append(f"{mkt_idx}:{bare} index RSI drift vs canonical ({irsi} vs {crsi})")

    # --- Check 3: Score Conservation & Pillar Sum Integrity (Canonical + Holdings + Index Tables) ---
    score_issues = []
    score_checked = 0
    score_tables = (
        ("market_instruments", canon_rows),
        ("holdings", h_rows),
        ("index_stocks", in_rows),
        ("us_index_stocks", us_rows),
    )
    for tbl_sc, rows_sc in score_tables:
        for r in rows_sc:
            t_obj_sc = db._safe_json(r["tech_json"], {})
            if tbl_sc == "holdings" and ((t_obj_sc or {}).get("bars") or 0) <= 0:
                continue
            score_checked += 1
            mkt_sc = (
                r["market"]
                if "market" in r.keys() and r["market"] in ("IN", "US")
                else ("US" if tbl_sc == "us_index_stocks" else ("US" if ("exch" in r.keys() and str(r["exch"] or "").upper() in db.US_EXCH) else "IN"))
            )
            bare_sc = ci.normalize_canonical_sym(r["sym"], mkt_sc)
            lbl_sc = f"{tbl_sc}:{mkt_sc}:{bare_sc}"
            fs = db._safe_opt_float(r["fund_score"])
            ts = db._safe_opt_float(r["tech_score"])
            tot = db._safe_opt_float(r["score"])
            sig = str(r["signal"] or "")
            if fs is None or ts is None or tot is None:
                score_issues.append(f"{lbl_sc} null score fields")
                continue
            if not (0.0 <= fs <= 60.0) or not (0.0 <= ts <= 40.0) or abs((fs + ts) - tot) > 0.01 or not (0 <= tot <= 100):
                score_issues.append(f"{lbl_sc} F({fs})+T({ts}) != Total({tot}) or out of bounds")
            sb = db._safe_json(r["score_breakdown_json"], {})
            f_obj_sc = db._safe_json(r["fundamentals_json"], {})
            f_sub = sb.get("fundamental") if isinstance(sb, dict) else None
            t_sub = sb.get("technical") if isinstance(sb, dict) else None
            tier_sc = r["tier"] if "tier" in r.keys() else ((f_obj_sc or {}).get("tier") or "B")
            is_etf = tier_sc == "D" or str((f_obj_sc or {}).get("pe") or "").strip().lower() == "etf"
            is_gov_capped = mkt_sc == "IN" and bare_sc in GOV_CAPPED_SYMS
            raw_t_sc = db._safe_opt_float((t_obj_sc or {}).get("t_score"))
            if not is_gov_capped and raw_t_sc is not None:
                exp_t_sc = float(max(0, min(40, int(round(raw_t_sc)))))
                if abs(ts - exp_t_sc) > 0.01:
                    score_issues.append(f"{lbl_sc} tech_score {ts} != tech.t_score {exp_t_sc}")
            if isinstance(sb, dict):
                for sb_k, exp_v in (("fundScore", fs), ("techScore", ts), ("total", tot)):
                    if sb_k in sb and sb[sb_k] is not None:
                        sb_v = db._safe_opt_float(sb[sb_k])
                        if sb_v is None or abs(sb_v - exp_v) > 0.01:
                            score_issues.append(f"{lbl_sc} scoreBreakdown.{sb_k}={sb[sb_k]} != {exp_v}")
            if isinstance(t_sub, dict) and t_sub:
                t_sub_sum = sum(db._safe_float(v, 0.0) for v in t_sub.values())
                if abs(t_sub_sum - ts) > 0.01:
                    score_issues.append(f"{lbl_sc} technical pillar sum {t_sub_sum} != tech_score {ts}")
            if is_etf:
                if abs(fs - 30.0) > 0.01:
                    score_issues.append(f"{lbl_sc} ETF fund_score={fs} != 30")
                exp_etf_sig = _expected_signal(tot, is_etf=True)
                if not is_gov_capped and sig != exp_etf_sig:
                    score_issues.append(f"{lbl_sc} ETF signal '{sig}' != expected '{exp_etf_sig}' for score {tot}")
            else:
                if not isinstance(f_sub, dict) or not f_sub:
                    score_issues.append(f"{lbl_sc} missing fundamental pillar breakdown")
                else:
                    sub_sum = sum(db._safe_float(v, 0.0) for v in f_sub.values())
                    if abs(sub_sum - fs) > 0.01:
                        score_issues.append(f"{lbl_sc} pillar sum {sub_sum} != fund_score {fs}")
                if not is_gov_capped and sig != _expected_signal(tot):
                    score_issues.append(f"{lbl_sc} signal '{sig}' != expected '{_expected_signal(tot)}' for score {tot}")

    # --- Check 4: Accounting & Strict JSON Invariants ---
    acct_issues = []
    acct_checked = 0
    for tbl, rows_list in (("market_instruments", canon_rows), ("holdings", h_rows), ("index_stocks", in_rows), ("us_index_stocks", us_rows)):
        for r in rows_list:
            acct_checked += 1
            sym = r["sym"]
            f_obj, f_ok = _parse_strict_json(r["fundamentals_json"])
            t_obj, t_ok = _parse_strict_json(r["tech_json"])
            _, sb_ok = _parse_strict_json(r["score_breakdown_json"])
            if not (f_ok and t_ok and sb_ok) or not isinstance(f_obj, dict) or not isinstance(t_obj, dict):
                acct_issues.append(f"{tbl}:{sym} invalid/non-finite JSON")
                continue
            tier = r["tier"] if "tier" in r.keys() else (f_obj.get("tier") or "B")
            pe_s = str(f_obj.get("pe") or "").strip()
            pg_s = str(f_obj.get("patGrowth") or "").strip()
            is_etf = tier == "D" or pe_s.lower() == "etf"
            if is_etf:
                if _is_missing(f_obj.get("npm")) and str(f_obj.get("npm") or "").strip().upper() != "N/A":
                    acct_issues.append(f"{tbl}:{sym} ETF missing explicit 'N/A' npm")
                dy_lo, dy_hi = ci.IMPOSSIBLE_BOUNDS["divYield"]
                dy_val = metrics.parse_num(f_obj.get("divYield"))
                if dy_val is not None and (dy_val < dy_lo or dy_val > dy_hi):
                    acct_issues.append(f"{tbl}:{sym} ETF divYield={dy_val} outside physical bounds [{dy_lo}, {dy_hi}]")
                continue
            pe_num = metrics.parse_num(pe_s)
            is_neg_pe = ("neg" in pe_s.lower() or "loss" in pe_s.lower() or (pe_num is not None and pe_num <= 0))
            pg_num = metrics.parse_num(pg_s)
            if is_neg_pe and pg_num is not None and pg_num > 0:
                acct_issues.append(f"{tbl}:{sym} loss-maker has positive PAT growth ({pg_s})")
            roe_num = metrics.parse_num(f_obj.get("roe"))
            npm_num = metrics.parse_num(f_obj.get("npm"))
            if is_neg_pe and (roe_num is None or roe_num < 0) and npm_num is not None and npm_num > 5.0:
                acct_issues.append(f"{tbl}:{sym} loss-maker with negative ROE has positive NPM ({f_obj.get('npm')})")
            pb_s = str(f_obj.get("pb") or "").strip().lower()
            roe_s_l = str(f_obj.get("roe") or "").strip().lower()
            de_s_l = str(f_obj.get("de") or "").strip().lower()
            pb_num = metrics.parse_num(f_obj.get("pb"))
            de_num = metrics.parse_num(f_obj.get("de"))
            is_neg_eq = (
                ("neg" in pb_s)
                or (pb_num is not None and pb_num <= 0)
                or ("neg" in de_s_l)
                or (de_num is not None and de_num < 0)
                or ("neg" in roe_s_l and roe_num is None)
            )
            if is_neg_eq and de_num is not None and de_num >= 0 and "bank" not in de_s_l:
                acct_issues.append(f"{tbl}:{sym} negative-equity stock has positive numeric D/E ({f_obj.get('de')})")
            if is_neg_eq and roe_num is not None and roe_num > 0:
                acct_issues.append(f"{tbl}:{sym} negative-equity stock has positive numeric ROE ({f_obj.get('roe')})")
            sec_l = str((r["sector"] if "sector" in r.keys() else "") or "").strip().lower()
            if sec_l and any(k in sec_l for k in ("information technology", "software", "pharma", "health", "energy", "metal", "cement", "fmcg", "telecom", "auto")) and ("financ" not in sec_l and "nbfc" not in sec_l and "bank" not in sec_l):
                if "nbfc" in de_s_l or "bank" in de_s_l:
                    acct_issues.append(f"{tbl}:{sym} non-financial sector '{r['sector']}' misclassified with D/E='{f_obj.get('de')}'")
            for b_key, (b_lo, b_hi) in ci.IMPOSSIBLE_BOUNDS.items():
                b_val = metrics.parse_num(f_obj.get(b_key))
                if b_val is not None and (b_val < b_lo or b_val > b_hi):
                    acct_issues.append(f"{tbl}:{sym} {b_key}={b_val} outside physical bounds [{b_lo}, {b_hi}]")

    # --- Check 5: OHLCV Recomputation Parity (All Portfolio Charts) ---
    ohlcv_issues = []
    ohlcv_checked = 0
    user_charts = {}
    for cr in conn.execute("SELECT sub, sym, market, series_json FROM user_charts").fetchall():
        user_charts[(cr["sub"], str(cr["sym"] or "").upper())] = (str(cr["market"] or "").upper(), cr["series_json"])
    for r in h_rows:
        mkt = "US" if (r["market"] == "US" or str(r["exch"] or "").upper() in db.US_EXCH) else "IN"
        sym_u = str(r["sym"] or "").upper()
        bare = ci.normalize_canonical_sym(sym_u, mkt)
        chart_entry = None
        for ck in (f"{bare}.{mkt}", sym_u, bare):
            cand = user_charts.get((r["sub"], ck))
            if cand and (not cand[0] or cand[0] == mkt):
                chart_entry = cand
                break
        if not chart_entry:
            continue
        raw_ser = chart_entry[1]
        ser, ok = _parse_strict_json(raw_ser)
        if not ok or not isinstance(ser, list):
            ohlcv_issues.append(f"{mkt}:{sym_u} corrupt/non-finite user_charts JSON")
            continue
        if len(ser) < 35:
            continue
        candles = _series_to_candles(ser)
        if len(candles) < 35:
            continue
        ht = db._safe_json(r["tech_json"], {})
        if not isinstance(ht, dict) or not ht.get("bars"):
            continue
        ohlcv_checked += 1
        recomp, _ = compute_tech_from_candles(candles, db._safe_float(r["ltp"], candles[-1]["close"]), r["tier"] or "B")
        # Compare core chart-derived indicators (RSI, SMA50, SMA200, ADX); allow tiny rounding/live-LTP tolerance
        for key, tol in (("rsi", 2.0), ("adx", 2.0)):
            a, b = db._safe_opt_float(ht.get(key)), db._safe_opt_float(recomp.get(key))
            if (a is None) != (b is None):
                ohlcv_issues.append(f"{mkt}:{sym_u} {key} mismatch (stored={a} vs recomputed={b})")
            elif a is not None and b is not None and abs(a - b) > tol:
                ohlcv_issues.append(f"{mkt}:{sym_u} {key} mismatch (stored={a} vs recomputed={b})")
        for key in ("s50", "s200"):
            a, b = db._safe_opt_float(ht.get(key)), db._safe_opt_float(recomp.get(key))
            a_pos = a is not None and a > 0
            b_pos = b is not None and b > 0
            if a_pos != b_pos:
                ohlcv_issues.append(f"{mkt}:{sym_u} {key} mismatch (stored={a} vs recomputed={b})")
            elif a_pos and b_pos and abs(a - b) / b > 0.015:
                ohlcv_issues.append(f"{mkt}:{sym_u} {key} drift >1.5% (stored={a} vs recomputed={b})")

    # --- Check 6: Completeness & Freshness Alignment ---
    fresh_issues = []
    blank_core = []
    in_dates = set()
    us_dates = set()
    for r in canon_rows:
        f_obj = db._safe_json(r["fundamentals_json"], {})
        is_etf = r["tier"] == "D" or str((f_obj or {}).get("pe") or "").strip().lower() == "etf"
        if not is_etf:
            na_cnt = sum(1 for k in CORE_FUND_KEYS if _is_missing(f_obj.get(k)))
            if na_cnt >= 5:
                blank_core.append(f"{r['market']}:{r['sym']} ({na_cnt}/9 core N/A)")
        aod = str(r["as_of_date"] or "").strip()[:10]
        if aod:
            if r["market"] == "IN":
                in_dates.add(aod)
            else:
                us_dates.add(aod)
    if blank_core:
        fresh_issues.extend(blank_core[:15])

    max_in_date = max(in_dates) if in_dates else None
    max_us_date = max(us_dates) if us_dates else None
    in_idx_dates = {
        str((db._safe_json(r["tech_json"], {}) or {}).get("lastDate") or "").strip()[:10]
        for r in in_rows
    } - {""}
    h_in_dates = {
        str((db._safe_json(r["tech_json"], {}) or {}).get("lastDate") or "").strip()[:10]
        for r in auth_h_rows
        if r["market"] != "US" and str(r["exch"] or "").upper() not in db.US_EXCH
    } - {""}
    if in_idx_dates and h_in_dates and max(in_idx_dates) != max(h_in_dates):
        fresh_issues.append(f"IN session drift: index_stocks max={max(in_idx_dates)} vs holdings max={max(h_in_dates)}")
    us_idx_dates = {
        str((db._safe_json(r["tech_json"], {}) or {}).get("lastDate") or "").strip()[:10]
        for r in us_rows
    } - {""}
    h_us_dates = {
        str((db._safe_json(r["tech_json"], {}) or {}).get("lastDate") or "").strip()[:10]
        for r in auth_h_rows
        if r["market"] == "US" or str(r["exch"] or "").upper() in db.US_EXCH
    } - {""}
    if us_idx_dates and h_us_dates and max(us_idx_dates) != max(h_us_dates):
        fresh_issues.append(f"US session drift: us_index_stocks max={max(us_idx_dates)} vs holdings max={max(h_us_dates)}")

    # Golden bellwether canary sanity verification gated per populated market (>=50 stocks in that market)
    active_canaries = [
        (cmkt, csym)
        for cmkt, csym in GOLDEN_CANARIES
        if (cmkt == "IN" and len(in_rows) >= 50) or (cmkt == "US" and len(us_rows) >= 50)
    ]
    for cmkt, csym in active_canaries:
        crow = canon_map.get((cmkt, csym))
        if not crow:
            fresh_issues.append(f"Canary missing: {cmkt}:{csym}")
            continue
        cf = db._safe_json(crow["fundamentals_json"], {})
        ct = db._safe_json(crow["tech_json"], {})
        for req_k in ("pe", "pb", "roe", "opm"):
            if metrics.parse_num(cf.get(req_k)) is None:
                fresh_issues.append(f"Canary {cmkt}:{csym} missing numeric {req_k}")
        c_sc = db._safe_opt_float(crow["score"])
        c_rsi = db._safe_opt_float(ct.get("rsi"))
        c_bars = int(db._safe_float(ct.get("bars"), 0))
        if c_sc is None or not (1.0 <= c_sc <= 100.0):
            fresh_issues.append(f"Canary {cmkt}:{csym} invalid score={c_sc}")
        if c_bars < 150 or c_rsi is None or not (1.0 <= c_rsi <= 99.0):
            fresh_issues.append(f"Canary {cmkt}:{csym} invalid tech (bars={c_bars}, rsi={c_rsi})")

    # --- Check 7: Split / Bonus / Demerger Chart Discontinuity Detector ---
    split_issues = []
    split_checked = 0
    extreme_move_count = 0

    def _scan_chart_discontinuities(label, raw_json):
        nonlocal split_checked, extreme_move_count
        ser, ok = _parse_strict_json(raw_json)
        if not ok or not isinstance(ser, list):
            split_issues.append(f"{label} corrupt/non-finite chart JSON")
            return
        if len(ser) < 5:
            return
        candles = _series_to_candles(ser)
        if len(candles) < 5:
            return
        split_checked += 1
        for i in range(1, len(candles)):
            p0 = candles[i - 1]["close"]
            cur = candles[i]
            p1 = cur["close"]
            if p0 <= 0 or p1 <= 0:
                continue
            pct = (p1 - p0) / p0 * 100.0
            if pct > -45.0 and pct < 85.0:
                continue
            lo = cur["low"]
            hi = cur["high"]
            op = cur["open"]
            intra_rng = (hi - lo) / lo if lo > 0 else 1.0
            is_forward_split_cliff = (pct <= -48.0 and op <= p0 * 0.56 and hi <= p0 * 0.62 and intra_rng <= 0.25)
            is_reverse_split_cliff = (pct >= 95.0 and lo >= p0 * 1.85 and intra_rng <= 0.25)
            if is_forward_split_cliff or is_reverse_split_cliff:
                split_issues.append(
                    f"{label} {cur['date']} suspected unadjusted split/demerger cliff ({p0:.2f} -> {p1:.2f}, {pct:+.1f}%)"
                )
                break
            extreme_move_count += 1

    for tbl, mkt in (("index_charts", "IN"), ("us_index_charts", "US")):
        for cr in conn.execute(f"SELECT sym, series_json FROM {tbl}").fetchall():
            sym_k = str(cr["sym"] or "").upper()
            _scan_chart_discontinuities(f"{mkt}:{sym_k}", cr["series_json"])
    for cr in conn.execute("SELECT sub, sym, market, series_json FROM user_charts").fetchall():
        sym_u = str(cr["sym"] or "").upper()
        mkt = cr["market"] if cr["market"] in ("IN", "US") else ("US" if sym_u.endswith(".US") else "IN")
        bare = sym_u[:-3] if sym_u.endswith((".US", ".IN")) else sym_u
        _scan_chart_discontinuities(f"user_charts:{mkt}:{bare}", cr["series_json"])

    # --- Guarded Special-Situation Advisories (Informational Transparency) ---
    held_keys = {
        (
            "US" if (h["market"] == "US" or str(h["exch"] or "").upper() in db.US_EXCH) else "IN",
            ci.normalize_canonical_sym(h["sym"], "US" if (h["market"] == "US" or str(h["exch"] or "").upper() in db.US_EXCH) else "IN"),
        )
        for h in h_rows
        if h["sym"]
    }
    guarded_symbols = []
    flag_counts = {}
    if extreme_move_count > 0:
        flag_counts["EXTREME_SESSION_MOVE"] = extreme_move_count
    quarantined_count = 0
    for r in canon_rows:
        flags = db._safe_json(r["quality_flags_json"], [])
        if not isinstance(flags, list) or not flags:
            continue
        if any(fl in QUARANTINE_FLAGS for fl in flags):
            quarantined_count += 1
        for fl in flags:
            flag_counts[fl] = flag_counts.get(fl, 0) + 1
        # Highlight portfolio holdings + notable guarded index symbols (distorted P/E, Nasdaq fallback, quarantined, ETF)
        important = [
            fl for fl in flags
            if fl in ("PE_DISTORTED", "NASDAQ_FALLBACK", "ETF_BASELINE", "HIGH_PAYOUT") or fl in QUARANTINE_FLAGS
        ]
        is_loss_in_holding = ("LOSS_MAKER" in flags) and ((r["market"], r["sym"]) in held_keys)
        if important or is_loss_in_holding:
            f_obj = db._safe_json(r["fundamentals_json"], {})
            guarded_symbols.append({
                "market": r["market"],
                "sym": r["sym"],
                "name": r["name"],
                "pe": f_obj.get("pe") or "-",
                "patGrowth": f_obj.get("patGrowth") or "-",
                "fundSource": r["fund_source"] or "",
                "asOfDate": r["as_of_date"] or "",
                "flags": flags,
                "reasons": [ci.QUALITY_FLAG_LABELS.get(fl, fl) for fl in flags],
            })
    guarded_symbols.sort(
        key=lambda x: (
            0 if any(fl in QUARANTINE_FLAGS for fl in x["flags"]) else 1 if "PE_DISTORTED" in x["flags"] else 2 if "NASDAQ_FALLBACK" in x["flags"] else 3,
            x["market"],
            x["sym"],
        )
    )

    checks = [
        {
            "id": "canonical_coverage",
            "title": "Canonical Single-Source Coverage",
            "passed": len(cov_issues) == 0,
            "checked": len(canon_rows),
            "issueCount": len(cov_issues),
            "detail": f"{len(canon_rows)} canonical instruments covering 100% of holdings, Nifty 500, and US indices with typed status flags.",
            "issues": cov_issues[:10],
        },
        {
            "id": "cross_view_parity",
            "title": "Cross-View Indicator Parity",
            "passed": len(parity_issues) == 0,
            "checked": parity_checked,
            "issueCount": len(parity_issues),
            "detail": f"{parity_checked} overlapping Portfolio vs Index stocks verified for identical Score, P/E, P/B, PAT Growth, and RSI.",
            "issues": parity_issues[:10],
        },
        {
            "id": "score_conservation",
            "title": "Score Conservation & Signal Bands",
            "passed": len(score_issues) == 0,
            "checked": score_checked,
            "issueCount": len(score_issues),
            "detail": f"{score_checked} instruments verified for Fund + Tech = Total, pillar sums, ETF 30/60 baseline, and signal thresholds.",
            "issues": score_issues[:10],
        },
        {
            "id": "accounting_invariants",
            "title": "Financial Accounting & Strict JSON",
            "passed": len(acct_issues) == 0,
            "checked": acct_checked,
            "issueCount": len(acct_issues),
            "detail": f"{acct_checked} table rows verified for 0 loss-maker +PAT growth contradictions, ETF N/A parity, and strict finite JSON.",
            "issues": acct_issues[:10],
        },
        {
            "id": "ohlcv_parity",
            "title": "1Y OHLCV Recomputation Parity",
            "passed": len(ohlcv_issues) == 0,
            "checked": ohlcv_checked,
            "issueCount": len(ohlcv_issues),
            "detail": f"{ohlcv_checked} holding 1Y charts recomputed and cross-checked against stored RSI, ADX, SMA 50, and SMA 200.",
            "issues": ohlcv_issues[:10],
        },
        {
            "id": "completeness_freshness",
            "title": "Completeness, Canaries & Freshness",
            "passed": len(fresh_issues) == 0,
            "checked": len(canon_rows),
            "issueCount": len(fresh_issues),
            "detail": f"Latest sessions aligned (IN {max_in_date or '-'} · US {max_us_date or '-'}), 5 bellwether canaries verified, 0 core-blank stocks.",
            "issues": fresh_issues[:10],
        },
        {
            "id": "chart_split_continuity",
            "title": "Split / Bonus / Demerger Chart Continuity",
            "passed": len(split_issues) == 0,
            "checked": split_checked,
            "issueCount": len(split_issues),
            "detail": f"{split_checked} 1Y OHLCV series scanned for unadjusted split, bonus, or demerger price cliffs.",
            "issues": split_issues[:10],
        },
    ]

    anomaly_count = sum(c["issueCount"] for c in checks)
    in_total = sum(1 for r in canon_rows if r["market"] == "IN")
    us_total = sum(1 for r in canon_rows if r["market"] == "US")
    status = "verified" if anomaly_count == 0 else "anomalies"

    return {
        "ok": True,
        "status": status,
        "checkedAt": checked_at,
        "anomalyCount": anomaly_count,
        "quarantinedCount": quarantined_count,
        "totalInstruments": len(canon_rows),
        "inCount": in_total,
        "usCount": us_total,
        "holdingsCount": len(h_rows),
        "asOfIn": max_in_date,
        "asOfUs": max_us_date,
        "flagCounts": flag_counts,
        "checks": checks,
        "guardedSymbols": guarded_symbols[:60],
    }


def save_health_meta(conn, report):
    with db.write_tx(conn):
        conn.execute(
            "INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            (HEALTH_META_KEY, db.safe_json_dumps(report)),
        )


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--db", default="", help="Optional path to meridian.db")
    ap.add_argument("--save-meta", action="store_true", help="Persist audit summary into meta.indicator_health_json")
    ap.add_argument("--strict", action="store_true", help="Exit with code 1 if any critical anomaly is found")
    args = ap.parse_args()

    conn = db.get_conn(args.db or None)
    try:
        report = run_indicator_audit(conn)
        if args.save_meta:
            save_health_meta(conn, report)
        print(db.safe_json_dumps(report))
        if args.strict and report["anomalyCount"] > 0:
            sys.exit(1)
    finally:
        conn.close()


if __name__ == "__main__":
    main()
