"""SQLite persistence and fast price-refresh pipeline for Nifty 50 / 100 / 500 index data."""
from datetime import datetime, timezone

import db
import canonical_indicators as ci
import index_sync_common as isc
import index_sync_pipeline as isp
import metrics
from portfolio_enrichment import detect_split_ratio, sync_tech_with_live_ltp

CACHE_RATIO_MAX_AGE_SEC = 7 * 86400


def _classify_tier(meta, tt_row, sc_row=None):
    if meta.get("in_nifty50") or meta.get("in_nifty100"):
        return "A"
    mcap = isc.safe_float((tt_row or {}).get("mcapCr")) or isc.safe_float((sc_row or {}).get("mcapCr")) or 0.0
    return "A" if mcap >= 50000 else "B"


def _is_fresh_iso(ts_str, now_dt, max_age_sec=CACHE_RATIO_MAX_AGE_SEC):
    if not isinstance(ts_str, str) or not ts_str.strip():
        return False
    try:
        dt = datetime.fromisoformat(ts_str.strip().replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        age = (now_dt - dt).total_seconds()
        return -3600 <= age <= max_age_sec
    except (ValueError, TypeError):
        return False


def persist_nifty_full_sync(
    conn,
    stocks_meta,
    benchmarks,
    tt_map,
    candles_by_sym,
    latest_by_sym,
    last_bhav_day,
    sc_map=None,
    kite_quotes=None,
    kite_tech_syms=None,
    broker_tech_sources=None,
):
    """Score, serialize, and persist Nifty 50/100/500 stocks, 1Y charts, and benchmarks."""
    now = isp.utc_now_iso()
    now_dt = datetime.now(timezone.utc)
    sc_map = sc_map if isinstance(sc_map, dict) else {}
    kite_quotes = kite_quotes if isinstance(kite_quotes, dict) else {}
    kite_tech_syms = set(kite_tech_syms) if kite_tech_syms else set()
    broker_tech_sources = broker_tech_sources if isinstance(broker_tech_sources, dict) else {}
    cache_rows = {}
    for r in conn.execute("SELECT cache_key, data_json, updated_at FROM enrichment_cache WHERE cache_key LIKE 'IN:%'").fetchall():
        sym = r["cache_key"][3:]
        parsed = db._safe_json(r["data_json"], None)
        if isinstance(parsed, dict) and isinstance(parsed.get("fundamentals"), dict):
            cache_rows[sym] = {
                "fundamentals": parsed["fundamentals"],
                "fresh": _is_fresh_iso(r["updated_at"], now_dt),
            }

    scored_items = []
    counts = {"NIFTY50": 0, "NIFTY100": 0, "NIFTY500": 0}

    for sym, meta in sorted(stocks_meta.items()):
        if meta["in_nifty50"]:
            counts["NIFTY50"] += 1
        if meta["in_nifty100"]:
            counts["NIFTY100"] += 1
        if meta["in_nifty500"]:
            counts["NIFTY500"] += 1

        tt = tt_map.get(sym)
        sc = sc_map.get(sym)
        kq = kite_quotes.get(sym)
        latest = latest_by_sym.get(sym)
        candles = candles_by_sym.get(sym) or []

        kq_price = isc.safe_float(kq.get("ltp")) if isinstance(kq, dict) else None
        kq_close = isc.safe_float(kq.get("close")) if isinstance(kq, dict) else None
        has_kq_price = kq_price is not None and kq_price > 0
        tt_price = isc.safe_float(tt.get("lastPrice")) if tt else None
        tt_pr1d = isc.safe_float(tt.get("pr1d")) if tt else None
        has_tt_price = tt_price is not None and tt_price > 0
        latest_close = isc.safe_float(latest.get("close")) if isinstance(latest, dict) else None
        latest_prev = isc.safe_float(latest.get("prev")) if isinstance(latest, dict) else None
        ltp = (
            kq_price
            if has_kq_price
            else (tt_price if has_tt_price else (latest_close if (latest_close is not None and latest_close > 0) else 0.0))
        )
        prev_close = None
        if has_kq_price and kq_close is not None and kq_close > 0:
            prev_close = kq_close
        elif has_kq_price and len(candles) >= 2:
            prev_close = isc.safe_float(candles[-2].get("close"))
        elif has_tt_price and tt_pr1d is not None and (1.0 + tt_pr1d / 100.0) > 0.05:
            prev_close = round(ltp / (1.0 + tt_pr1d / 100.0), 2)
        elif not has_tt_price and latest_prev is not None and latest_prev > 0:
            prev_close = latest_prev
        elif latest_close is not None and latest_close > 0:
            prev_close = latest_close
        if prev_close is None or prev_close <= 0:
            prev_close = ltp

        day_chg = round(ltp - prev_close, 2) if ltp > 0 and prev_close > 0 else 0.0
        day_pct = round((day_chg / prev_close) * 100.0, 2) if prev_close > 0 else round(tt_pr1d or 0.0, 2)
        op = (isc.safe_float(kq.get("open")) if isinstance(kq, dict) else None) or (isc.safe_float(latest.get("open")) if isinstance(latest, dict) else None) or ltp
        hi = (isc.safe_float(kq.get("high")) if isinstance(kq, dict) else None) or (isc.safe_float(latest.get("high")) if isinstance(latest, dict) else None) or ltp
        lo = (isc.safe_float(kq.get("low")) if isinstance(kq, dict) else None) or (isc.safe_float(latest.get("low")) if isinstance(latest, dict) else None) or ltp
        vol = (isc.safe_float(latest.get("volume")) if isinstance(latest, dict) else None) or 0.0
        mcap_cr = (isc.safe_float(tt.get("mcapCr")) if tt else None) or (isc.safe_float(sc.get("mcapCr")) if isinstance(sc, dict) else None)

        tier = _classify_tier(meta, tt, sc)
        fund = isp.build_nifty_fund_dict(meta, tt, tier, sc_row=sc)
        cached_entry = cache_rows.get(sym)
        cached_f = cached_entry["fundamentals"] if cached_entry else None
        if cached_f:
            for k in ("bull", "bear"):
                val = cached_f.get(k)
                if isinstance(val, str) and val.strip() and "Pending fundamental research" not in val and "Imported from broker" not in val:
                    fund[k] = val
            # Only merge enrichment_cache ratios when Screener wasn't fetched here AND the cache entry is fresh (<= 7d)
            ratios_changed = False
            if sym not in sc_map and cached_entry["fresh"]:
                cache_is_enriched = any(
                    isinstance(cached_f.get(ck), str) and cached_f.get(ck).strip() not in ("", "N/A")
                    for ck in ("pe", "pb", "roe", "opm")
                )
                for k in ("pe", "pb", "roe", "roce", "de", "divYield", "opm", "npm", "promoter", "revGrowth", "patGrowth", "mcap"):
                    val = cached_f.get(k)
                    if isinstance(val, str) and val.strip():
                        if val.strip().upper() != "N/A" or (cache_is_enriched and k in ("npm", "roce", "patGrowth")):
                            if fund.get(k) != val:
                                ratios_changed = True
                            fund[k] = val
                # Re-enforce loss-maker NPM contradiction guard after cache merge
                f_pe_l = str(fund.get("pe") or "").lower()
                f_roe_n = metrics.parse_num(fund.get("roe"))
                f_npm_n = metrics.parse_num(fund.get("npm"))
                if ("neg" in f_pe_l or "loss" in f_pe_l) and (f_roe_n is None or f_roe_n < 0) and f_npm_n is not None and f_npm_n > 5.0:
                    fund["npm"] = "N/A"
                if ratios_changed:
                    idx_label = "Nifty 50" if meta.get("in_nifty50") else ("Nifty 100" if meta.get("in_nifty100") else "Nifty 500")
                    sec = meta.get("sector") or (tt.get("sector") if tt else None) or "Indian equities"
                    fund["summary"] = (
                        f"{idx_label} {sec} constituent (MCap {fund.get('mcap') or 'N/A'}) trading at "
                        f"{fund.get('pe') or 'N/A'} P/E and {fund.get('pb') or 'N/A'} P/B with "
                        f"{fund.get('roe') or 'N/A'} ROE and {fund.get('opm') or 'N/A'} OPM."
                    )

        tech, series, f_score, t_score, total_score, signal, reason, score_bd = isp.score_index_constituent(
            sym, tier, meta["sector"], candles, ltp, fund
        )
        if sym in kite_tech_syms and isinstance(tech, dict) and (tech.get("bars") or 0) > 0:
            b_src = str(broker_tech_sources.get(sym) or "kite").strip().lower()
            tech["techSource"] = b_src if b_src in ci.BROKER_TECH_SOURCES else "kite"
        scored_items.append((sym, meta, ltp, prev_close, day_chg, day_pct, op, hi, lo, vol, mcap_cr, tier, fund, tech, series, f_score, t_score, total_score, signal, reason, score_bd))

    fallback_day = last_bhav_day or db.ist_now().strftime("%Y-%m-%d")
    bench_rows = [
        isp.build_benchmark_row(code, default_name, benchmarks, counts[code], fallback_day, now, include_extras=True)
        for code, default_name in (("NIFTY50", "Nifty 50"), ("NIFTY100", "Nifty 100"), ("NIFTY500", "Nifty 500"))
    ]

    stock_rows = []
    chart_rows = []
    split_chart_ratios = {}
    canon_records = []
    existing_in = {
        r["sym"]: (isc.safe_float(r["ltp"]), isc.safe_float(r["close"]), isc.safe_float(r["mcap_cr"]))
        for r in conn.execute("SELECT sym, ltp, close, mcap_cr FROM index_stocks").fetchall()
    }
    populated_prices = sum(1 for item in scored_items if (item[2] or 0) > 0)
    if existing_in and scored_items and (populated_prices / len(scored_items)) < 0.80:
        return {
            "ok": False,
            "mode": "full",
            "error": f"Nifty full sync aborted: only {populated_prices}/{len(scored_items)} symbols had valid prices (upstream outage guard).",
        }
    with db.write_tx(conn):
        prev_canon = {
            r["sym"]: (
                db._safe_json(r["fundamentals_json"], None),
                db._safe_json(r["tech_json"], None),
                isc.safe_float(r["ltp"]),
                isc.safe_float(r["close"]),
                str(r["fund_source"] or ""),
                str(r["tech_source"] or ""),
            )
            for r in conn.execute("SELECT sym, ltp, close, fund_source, tech_source, fundamentals_json, tech_json FROM market_instruments WHERE market = 'IN'").fetchall()
        }
        for sym, meta, ltp, prev_close, day_chg, day_pct, op, hi, lo, vol, mcap_cr, tier, fund, tech, series, f_score, t_score, total_score, signal, reason, score_bd in scored_items:
            prev_in_ltp, prev_in_close, prev_in_mcap = existing_in.get(sym, (None, None, None))
            if (ltp is None or ltp <= 0) and prev_in_ltp and prev_in_ltp > 0:
                ltp = prev_in_ltp
                prev_close = prev_in_close if (prev_in_close and prev_in_close > 0) else prev_in_ltp
                day_chg = 0.0
                day_pct = 0.0
            if mcap_cr is None and prev_in_mcap is not None:
                mcap_cr = prev_in_mcap
            prev_f, prev_t, prev_ltp, prev_close_canon, prev_f_src, prev_t_src = prev_canon.get(sym, (None, None, None, None, "", ""))
            safe_f, safe_t, q_flags = ci.validate_candidate_update(
                prev_f, prev_t, fund, tech, tier=tier, prev_ltp=prev_ltp, next_ltp=ltp, market="IN"
            )
            fund_quarantined = any(fl in ("QUARANTINED_NA_WIPEOUT", "QUARANTINED_SCALE_JUMP") for fl in q_flags)
            if fund_quarantined:
                f_src = prev_f_src
            else:
                f_src = "screener" if (sym in sc_map and sc_map[sym]) else "tickertape"
            # Preserve official Kite/INDmoney split-adjusted 1D technicals (>=200 bars) unless >14 days stale
            prev_t_dt = str((prev_t.get("lastDate") if isinstance(prev_t, dict) else "") or "").strip()[:10]
            cand_t_dt = str((tech.get("lastDate") if isinstance(tech, dict) else "") or "").strip()[:10]
            cand_t_bars = int((tech.get("bars") if isinstance(tech, dict) else 0) or 0)
            cand_t_src = str((tech.get("techSource") if isinstance(tech, dict) else "") or "").strip().lower()
            cand_is_broker = cand_t_src in ci.BROKER_TECH_SOURCES
            prev_is_broker = prev_t_src in ci.BROKER_TECH_SOURCES
            kite_expired_fallback = ci.is_kite_expired_for_fallback(prev_t_dt, cand_t_dt, cand_t_bars)
            same_day_kite_over_ind = prev_t_src == "kite" and cand_t_src == "indmoney" and (not cand_t_dt or cand_t_dt <= prev_t_dt)
            preserved_kite = (
                prev_is_broker
                and isinstance(prev_t, dict)
                and (prev_t.get("bars") or 0) >= 200
                and ((not cand_is_broker and not kite_expired_fallback) or same_day_kite_over_ind)
            )
            if preserved_kite or ("QUARANTINED_SHORT_SERIES" in q_flags and isinstance(prev_t, dict)):
                k_old_cls = prev_close_canon or prev_ltp
                if ltp > 0:
                    sr_k = detect_split_ratio(ltp, k_old_cls, prev_close)
                    if sr_k is not None:
                        split_chart_ratios[sym] = sr_k
                safe_t = (
                    sync_tech_with_live_ltp(
                        prev_t,
                        ltp,
                        old_close=k_old_cls,
                        new_prev_close=prev_close,
                        allow_52w_stretch=False,
                    )
                    if ltp > 0
                    else dict(prev_t)
                )
                if preserved_kite:
                    safe_t["techSource"] = prev_t_src
                    t_src = prev_t_src
                else:
                    safe_t_src_q = str(safe_t.get("techSource") or "").strip().lower() if isinstance(safe_t, dict) else ""
                    t_src = safe_t_src_q if safe_t_src_q in ci.BROKER_TECH_SOURCES else prev_t_src
            else:
                safe_t_src_eff = str(safe_t.get("techSource") or "").strip().lower() if isinstance(safe_t, dict) else ""
                t_src = safe_t_src_eff if safe_t_src_eff in ci.BROKER_TECH_SOURCES else "bhavcopy"
            clean_f, typed, _ = ci.extract_typed_metrics(safe_f, safe_t, tier=tier, fund_source=f_src, tech_source=t_src, extra_flags=q_flags, market="IN")
            clean_f["_typed"] = typed
            fund_mutated = any(
                clean_f.get(k) != fund.get(k)
                for k in ("pe", "pb", "roe", "roce", "de", "divYield", "opm", "npm", "promoter", "revGrowth", "patGrowth")
            )
            if q_flags or preserved_kite or fund_mutated:
                f_score, t_score, total_score, signal, f_sub, reason = metrics.score_stock(
                    {"sym": sym, "market": "IN", "tier": tier, "sector": meta["sector"], "name": clean_f.get("name") or sym},
                    safe_t,
                    clean_f,
                )
                score_bd = metrics.build_score_breakdown(f_score, t_score, total_score, f_sub, safe_t)
            fund, tech = clean_f, safe_t
            canon_records.append({
                "market": "IN", "sym": sym, "exch": "NSE", "name": meta["name"], "sector": meta["sector"], "tier": tier,
                "ltp": round(ltp, 2), "close": round(prev_close, 2), "day_chg": day_chg, "day_pct": day_pct,
                "fund_source": f_src, "tech_source": t_src,
                "fund_score": f_score, "tech_score": t_score, "score": total_score, "signal": signal, "signal_reason": reason,
                "score_breakdown": score_bd, "fundamentals": fund, "tech": tech, "extra_flags": q_flags, "prices_updated_at": now,
            })

            stock_rows.append((
                sym, meta["name"], meta["isin"], "NSE", meta["sector"],
                meta["in_nifty50"], meta["in_nifty100"], meta["in_nifty500"],
                round(ltp, 2), round(prev_close, 2), day_chg, day_pct,
                round(op, 2) if op else None, round(hi, 2) if hi else None, round(lo, 2) if lo else None,
                vol, round(mcap_cr, 2) if mcap_cr is not None else None,
                f_score, t_score, total_score, signal, reason,
                db.safe_json_dumps(score_bd), db.safe_json_dumps(fund), db.safe_json_dumps(tech), "[]",
                now, now,
            ))
            if series and not preserved_kite and "QUARANTINED_SHORT_SERIES" not in q_flags:
                chart_rows.append((sym, db.safe_json_dumps(series, separators=(",", ":")), now))
        conn.execute("DELETE FROM index_stocks")
        conn.executemany(
            """INSERT INTO index_stocks (
                 sym, name, isin, exch, sector,
                 in_nifty50, in_nifty100, in_nifty500,
                 ltp, close, day_chg, day_pct, open, high, low, volume, mcap_cr,
                 fund_score, tech_score, score, signal, signal_reason,
                 score_breakdown_json, fundamentals_json, tech_json, patterns_json,
                 updated_at, prices_updated_at
               ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            stock_rows,
        )
        conn.executemany(
            """INSERT OR REPLACE INTO index_charts (sym, series_json, updated_at) VALUES (?, ?, ?)""",
            chart_rows,
        )
        isp.rescale_index_charts(conn, "index_charts", split_chart_ratios, now)
        conn.execute("DELETE FROM index_charts WHERE sym NOT IN (SELECT sym FROM index_stocks)")
        ci.upsert_canonical_records(conn, canon_records, now=now)
        isp.upsert_index_benchmarks(conn, bench_rows)

    return {
        "ok": True,
        "mode": "full",
        "totalStocks": len(stock_rows),
        "nifty50": counts["NIFTY50"],
        "nifty100": counts["NIFTY100"],
        "nifty500": counts["NIFTY500"],
        "chartsSaved": len(chart_rows),
        "kiteTechCount": sum(1 for r in canon_records if r.get("tech_source") == "kite"),
        "indmoneyTechCount": sum(1 for r in canon_records if r.get("tech_source") == "indmoney"),
        "lastBhavDay": last_bhav_day,
        "updatedAt": now,
    }


def apply_nifty_price_updates(conn, tt_map, benchmarks, kite_quotes=None):
    """Apply fast price, live-LTP tech/score & benchmark updates atomically inside BEGIN IMMEDIATE."""
    now = isp.utc_now_iso()
    kite_quotes = kite_quotes if isinstance(kite_quotes, dict) else {}
    updates = []
    canon_updates = []
    split_chart_ratios = {}
    bench_updated = 0

    with db.write_tx(conn):
        existing = conn.execute(
            "SELECT sym, name, sector, close, ltp, fund_score, tech_score, score, signal, signal_reason, score_breakdown_json, fundamentals_json, tech_json FROM index_stocks"
        ).fetchall()
        if not existing:
            return {"ok": True, "mode": "prices", "updatedCount": 0, "skipped": True, "updatedAt": now}

        for row in existing:
            sym = row["sym"]
            kq = kite_quotes.get(sym)
            tt = tt_map.get(sym)
            ltp = None
            prev_close = None
            if isinstance(kq, dict) and isc.safe_float(kq.get("ltp")) and isc.safe_float(kq.get("ltp")) > 0:
                ltp = isc.safe_float(kq.get("ltp"))
                prev_close = isc.safe_float(kq.get("close")) or isc.safe_float(row["close"]) or ltp
            elif tt and isc.safe_float(tt.get("lastPrice")) and isc.safe_float(tt.get("lastPrice")) > 0:
                ltp = isc.safe_float(tt.get("lastPrice"))
                pr1d = isc.safe_float(tt.get("pr1d"))
                if pr1d is not None and (1.0 + pr1d / 100.0) > 0.05:
                    prev_close = round(ltp / (1.0 + pr1d / 100.0), 2)
                else:
                    prev_close = isc.safe_float(row["close"]) or ltp
            if ltp is None or ltp <= 0:
                continue
            prev_close = prev_close if (prev_close and prev_close > 0) else ltp
            day_chg = round(ltp - prev_close, 2)
            day_pct = round((day_chg / prev_close) * 100.0, 2) if prev_close > 0 else 0.0
            raw_tech = db._safe_json(row["tech_json"], None)
            raw_fund = db._safe_json(row["fundamentals_json"], None)
            old_cls = isc.safe_float(row["close"]) or isc.safe_float(row["ltp"])
            has_bars = isinstance(raw_tech, dict) and (raw_tech.get("bars") or 0) > 0
            if has_bars:
                sr_p = detect_split_ratio(ltp, old_cls, prev_close)
                if sr_p is not None:
                    split_chart_ratios[sym] = sr_p
            next_tech = (
                sync_tech_with_live_ltp(raw_tech, ltp, old_close=old_cls, new_prev_close=prev_close)
                if has_bars
                else (raw_tech if isinstance(raw_tech, dict) else {})
            )
            next_tech_json = db.safe_json_dumps(next_tech)
            fund = raw_fund if isinstance(raw_fund, dict) else {}
            tier = fund.get("tier") or "B"
            if has_bars:
                f_sc, t_sc, tot_sc, sig, fund_sub, reason = metrics.score_stock(
                    {"sym": sym, "market": "IN", "tier": tier, "sector": row["sector"] or "Other", "name": row["name"] or sym},
                    next_tech,
                    fund,
                )
                score_bd = metrics.build_score_breakdown(f_sc, t_sc, tot_sc, fund_sub, next_tech)
            else:
                f_sc, t_sc, tot_sc = row["fund_score"], row["tech_score"], row["score"]
                sig, reason = row["signal"], row["signal_reason"]
                score_bd = db._safe_json(row["score_breakdown_json"], {})
            updates.append((
                round(ltp, 2), round(prev_close, 2), day_chg, day_pct,
                f_sc, t_sc, tot_sc, sig, reason, db.safe_json_dumps(score_bd), next_tech_json, now, sym,
            ))
            canon_updates.append({
                "market": "IN", "sym": sym, "exch": "NSE", "name": row["name"] or sym, "sector": row["sector"] or "Other", "tier": tier,
                "ltp": round(ltp, 2), "close": round(prev_close, 2), "day_chg": day_chg, "day_pct": day_pct,
                "fund_score": f_sc, "tech_score": t_sc, "score": tot_sc, "signal": sig, "signal_reason": reason,
                "score_breakdown": score_bd, "fundamentals": fund, "tech": next_tech, "preserve_flags": True, "prices_updated_at": now,
            })

        if updates:
            conn.executemany(
                """UPDATE index_stocks
                   SET ltp = ?, close = ?, day_chg = ?, day_pct = ?,
                       fund_score = ?, tech_score = ?, score = ?, signal = ?, signal_reason = ?,
                       score_breakdown_json = ?, tech_json = ?, prices_updated_at = ?
                   WHERE sym = ?""",
                updates,
            )
            isp.rescale_index_charts(conn, "index_charts", split_chart_ratios, now)
            ci.upsert_canonical_records(conn, canon_updates, now=now)
        if isinstance(benchmarks, dict):
            for code, b in benchmarks.items():
                if not isinstance(b, dict):
                    continue
                lv = isc.safe_float(b.get("last_value"))
                if lv is None or lv <= 0:
                    continue
                pc = isc.safe_float(b.get("prev_close"))
                pc = pc if (pc is not None and pc > 0) else lv
                pts = isc.safe_float(b.get("points_change"))
                if pts is None:
                    pts = round(lv - pc, 2)
                pct_chg = isc.safe_float(b.get("pct_change"))
                if pct_chg is None:
                    pct_chg = round((pts / pc) * 100.0, 2) if pc > 0 else 0.0
                conn.execute(
                    """UPDATE index_benchmarks
                       SET last_value = ?, prev_close = ?, points_change = ?, pct_change = ?,
                           open = COALESCE(?, open), high = COALESCE(?, high), low = COALESCE(?, low),
                           pe = COALESCE(?, pe), pb = COALESCE(?, pb), div_yield = COALESCE(?, div_yield),
                           turnover_cr = COALESCE(?, turnover_cr), as_of = ?, updated_at = ?
                       WHERE code = ?""",
                    (
                        lv, pc, pts, pct_chg,
                        isc.safe_float(b.get("open")), isc.safe_float(b.get("high")), isc.safe_float(b.get("low")),
                        isc.safe_float(b.get("pe")), isc.safe_float(b.get("pb")), isc.safe_float(b.get("div_yield")),
                        isc.safe_float(b.get("turnover_cr")), b.get("as_of") or db.ist_now().strftime("%Y-%m-%d"), now, code,
                    ),
                )
                bench_updated += 1

    return {
        "ok": True,
        "mode": "prices",
        "updatedCount": len(updates),
        "benchmarksUpdated": bench_updated,
        "updatedAt": now,
    }
