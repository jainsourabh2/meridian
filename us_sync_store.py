"""SQLite persistence and fast price-refresh pipeline for US Nasdaq 100 & S&P 500 index data."""
import db
import canonical_indicators as ci
import index_sync_common as isc
import index_sync_pipeline as isp
import metrics
from portfolio_enrichment import detect_split_ratio, sync_tech_with_live_ltp


def persist_us_full_sync(conn, stocks_meta, screener, benchmarks, details, nasdaq_unavailable=False):
    """Score, serialize, and persist Nasdaq 100 & S&P 500 stocks, 1Y charts, and benchmarks."""
    now = isp.utc_now_iso()
    scored_items = []
    counts = {"NASDAQ100": 0, "SP500": 0}

    for sym, meta in sorted(stocks_meta.items()):
        if meta["in_nasdaq100"]:
            counts["NASDAQ100"] += 1
        if meta["in_sp500"]:
            counts["SP500"] += 1
        sc = screener.get(sym) or screener.get(sym.replace(".", "/")) or {}
        candles, ratios = details.get(sym, ([], {}))
        sc_ltp = isc.parse_numeric(sc.get("ltp"))
        candle_close = isc.parse_numeric(candles[-1].get("close")) if (candles and isinstance(candles[-1], dict)) else None
        ltp = sc_ltp if (sc_ltp is not None and sc_ltp > 0) else (candle_close if (candle_close is not None and candle_close > 0) else 0.0)
        chg = isc.parse_numeric(sc.get("chg")) or 0.0
        pct = isc.parse_numeric(sc.get("pct")) or 0.0
        if pct <= -95.0 or pct >= 500.0:
            pct = 0.0
            chg = 0.0
        prev_close = round(ltp - chg, 4) if ltp > 0 else 0.0
        if prev_close <= 0:
            prev_close = ltp
            chg = 0.0
            pct = 0.0
        mcap = isc.parse_numeric(sc.get("mcap"))
        vol = isc.parse_numeric(sc.get("volume"))
        tier = "A" if (meta["in_nasdaq100"] or (mcap and mcap >= 50e9)) else "B"
        fund = isp.build_us_fund_dict(meta, ratios, mcap, tier=tier)
        tech, series, f_score, t_score, total_score, signal, reason, score_bd = isp.score_index_constituent(
            sym, tier, meta["sector"], candles, ltp, fund, market="US"
        )
        scored_items.append((sym, meta, ratios, ltp, prev_close, chg, pct, vol, mcap, tier, fund, tech, series, f_score, t_score, total_score, signal, reason, score_bd))

    try:
        from zoneinfo import ZoneInfo
        from datetime import datetime as _dt
        fallback_day = _dt.now(ZoneInfo("America/New_York")).strftime("%Y-%m-%d")
    except Exception:
        fallback_day = db.ist_now().strftime("%Y-%m-%d")
    bench_rows = [
        isp.build_benchmark_row(code, default_name, benchmarks, counts[code], fallback_day, now, include_extras=False)
        for code, default_name in (("NASDAQ100", "Nasdaq 100"), ("SP500", "S&P 500"))
    ]

    stock_rows = []
    chart_rows = []
    split_chart_ratios = {}
    canon_records = []
    existing_us = {
        r["sym"]: (isc.safe_float(r["ltp_usd"]), isc.safe_float(r["close_usd"]), isc.safe_float(r["mcap_usd"]))
        for r in conn.execute("SELECT sym, ltp_usd, close_usd, mcap_usd FROM us_index_stocks").fetchall()
    }
    populated_prices = sum(1 for item in scored_items if (item[3] or 0) > 0)
    if existing_us and scored_items and (populated_prices / len(scored_items)) < 0.80:
        return {
            "ok": False,
            "mode": "full",
            "error": f"US full sync aborted: only {populated_prices}/{len(scored_items)} symbols had valid prices (upstream outage guard).",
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
                db._safe_json(r["quality_flags_json"], []),
            )
            for r in conn.execute("SELECT sym, ltp, close, fund_source, tech_source, quality_flags_json, fundamentals_json, tech_json FROM market_instruments WHERE market = 'US'").fetchall()
        }
        for sym, meta, ratios, ltp, prev_close, chg, pct, vol, mcap, tier, fund, tech, series, f_score, t_score, total_score, signal, reason, score_bd in scored_items:
            prev_us_ltp, prev_us_close, prev_us_mcap = existing_us.get(sym, (None, None, None))
            if (ltp is None or ltp <= 0) and prev_us_ltp and prev_us_ltp > 0:
                ltp = prev_us_ltp
                prev_close = prev_us_close if (prev_us_close and prev_us_close > 0) else prev_us_ltp
                chg = 0.0
                pct = 0.0
            if mcap is None and prev_us_mcap is not None:
                mcap = prev_us_mcap
            prev_f, prev_t, prev_ltp, prev_close_canon, prev_f_src, prev_t_src, prev_flags = prev_canon.get(sym, (None, None, None, None, "", "", []))
            used_nasdaq = bool(isinstance(ratios, dict) and ratios.get("_nasdaqFallback"))
            prev_had_nasdaq = (isinstance(prev_flags, list) and "NASDAQ_FALLBACK" in prev_flags) or prev_f_src == "nasdaq"
            cand_fund = dict(fund) if isinstance(fund, dict) else {}
            carried_nasdaq = False
            # When api.nasdaq.com is unavailable/circuit-broken, preserve verified Nasdaq GAAP fallback ratios
            # instead of letting Yahoo's omitted fields wipe out FISV / BRK.B to N/A or false-quarantine.
            if nasdaq_unavailable and prev_had_nasdaq and not used_nasdaq and isinstance(prev_f, dict):
                for fk in ("pe", "pb", "roe", "roce", "de", "divYield", "opm", "npm", "promoter", "revGrowth", "patGrowth", "mcap"):
                    cur_v = str(cand_fund.get(fk) or "").strip().upper()
                    old_v = prev_f.get(fk)
                    if cur_v in ("", "N/A") and old_v is not None and str(old_v).strip().upper() not in ("", "N/A"):
                        cand_fund[fk] = old_v
                        carried_nasdaq = True
            safe_f, safe_t, q_flags = ci.validate_candidate_update(
                prev_f, prev_t, cand_fund, tech, tier=tier, prev_ltp=prev_ltp, next_ltp=ltp, market="US"
            )
            fund_quarantined = any(fl in ("QUARANTINED_NA_WIPEOUT", "QUARANTINED_SCALE_JUMP") for fl in q_flags)
            if fund_quarantined:
                f_src = prev_f_src
            elif carried_nasdaq:
                f_src = "nasdaq" if prev_f_src == "nasdaq" else "yahoo"
            else:
                f_src = "nasdaq" if (used_nasdaq and ci._count_populated_core(cand_fund) >= 5) else "yahoo"
            if "QUARANTINED_SHORT_SERIES" in q_flags and isinstance(prev_t, dict) and ltp > 0:
                u_old_cls = prev_close_canon or prev_ltp
                sr_u = detect_split_ratio(ltp, u_old_cls, prev_close)
                if sr_u is not None:
                    split_chart_ratios[sym] = sr_u
                safe_t = sync_tech_with_live_ltp(
                    prev_t,
                    ltp,
                    old_close=u_old_cls,
                    new_prev_close=prev_close,
                    allow_52w_stretch=False,
                )
            t_src = prev_t_src if "QUARANTINED_SHORT_SERIES" in q_flags else "yahoo"
            extra_f = list(q_flags)
            if (used_nasdaq and not fund_quarantined) or (carried_nasdaq and not fund_quarantined) or (fund_quarantined and prev_had_nasdaq):
                if "NASDAQ_FALLBACK" not in extra_f:
                    extra_f.append("NASDAQ_FALLBACK")
            clean_f, typed, _ = ci.extract_typed_metrics(safe_f, safe_t, tier=tier, fund_source=f_src, tech_source=t_src, extra_flags=extra_f, market="US")
            clean_f["_typed"] = typed
            fund_mutated = carried_nasdaq or any(
                clean_f.get(k) != fund.get(k)
                for k in ("pe", "pb", "roe", "roce", "de", "divYield", "opm", "npm", "promoter", "revGrowth", "patGrowth")
            )
            if q_flags or fund_mutated:
                f_score, t_score, total_score, signal, f_sub, reason = metrics.score_stock(
                    {"sym": sym, "market": "US", "tier": tier, "sector": meta["sector"], "name": clean_f.get("name") or sym},
                    safe_t,
                    clean_f,
                )
                score_bd = metrics.build_score_breakdown(f_score, t_score, total_score, f_sub, safe_t)
            fund, tech = clean_f, safe_t
            canon_records.append({
                "market": "US", "sym": sym, "exch": meta["exch"], "name": meta["name"], "sector": meta["sector"], "tier": tier,
                "ltp": round(ltp, 4), "close": round(prev_close, 4), "day_chg": round(chg, 4), "day_pct": round(pct, 2),
                "fund_source": f_src, "tech_source": t_src,
                "fund_score": f_score, "tech_score": t_score, "score": total_score, "signal": signal, "signal_reason": reason,
                "score_breakdown": score_bd, "fundamentals": fund, "tech": tech, "extra_flags": extra_f, "prices_updated_at": now,
            })
            stock_rows.append((
                sym, meta["name"], meta["exch"], meta["sector"], meta["industry"],
                meta["in_nasdaq100"], meta["in_sp500"],
                round(ltp, 4), round(prev_close, 4), round(chg, 4), round(pct, 2),
                vol, mcap, f_score, t_score, total_score, signal, reason,
                db.safe_json_dumps(score_bd), db.safe_json_dumps(fund), db.safe_json_dumps(tech), now, now,
            ))
            if series and "QUARANTINED_SHORT_SERIES" not in q_flags:
                chart_rows.append((sym, db.safe_json_dumps(series, separators=(",", ":")), now))
        conn.execute("DELETE FROM us_index_stocks")
        conn.executemany(
            """INSERT INTO us_index_stocks (
                 sym, name, exch, sector, industry, in_nasdaq100, in_sp500,
                 ltp_usd, close_usd, day_chg_usd, day_pct, volume, mcap_usd,
                 fund_score, tech_score, score, signal, signal_reason,
                 score_breakdown_json, fundamentals_json, tech_json,
                 updated_at, prices_updated_at
               ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            stock_rows,
        )
        conn.executemany(
            """INSERT OR REPLACE INTO us_index_charts (sym, series_json, updated_at) VALUES (?, ?, ?)""",
            chart_rows,
        )
        isp.rescale_index_charts(conn, "us_index_charts", split_chart_ratios, now)
        conn.execute("DELETE FROM us_index_charts WHERE sym NOT IN (SELECT sym FROM us_index_stocks)")
        ci.upsert_canonical_records(conn, canon_records, now=now)
        isp.upsert_index_benchmarks(conn, bench_rows)

    return {
        "ok": True,
        "mode": "full",
        "totalStocks": len(stock_rows),
        "nasdaq100": counts["NASDAQ100"],
        "sp500": counts["SP500"],
        "chartsSaved": len(chart_rows),
        "updatedAt": now,
    }


def apply_us_price_updates(conn, screener, benchmarks, us_quotes=None):
    """Apply fast USD price, live-LTP tech/score/split & benchmark updates atomically inside BEGIN IMMEDIATE."""
    now = isp.utc_now_iso()
    us_quotes = us_quotes if isinstance(us_quotes, dict) else {}
    updates = []
    canon_updates = []
    split_chart_ratios = {}
    bench_updated = 0

    with db.write_tx(conn):
        existing = conn.execute(
            "SELECT sym, name, exch, sector, ltp_usd, close_usd, fund_score, tech_score, score, signal, signal_reason, score_breakdown_json, fundamentals_json, tech_json FROM us_index_stocks"
        ).fetchall()
        if not existing:
            return {"ok": True, "mode": "prices", "updatedCount": 0, "skipped": True, "updatedAt": now}

        for row in existing:
            sym = row["sym"]
            uq = us_quotes.get(sym)
            sc = screener.get(sym) or screener.get(sym.replace(".", "/"))
            ltp = None
            prev_c = None
            chg = None
            pct = None
            if isinstance(uq, dict) and isc.parse_numeric(uq.get("ltp_usd")) and isc.parse_numeric(uq.get("ltp_usd")) > 0:
                ltp = isc.parse_numeric(uq.get("ltp_usd"))
                uq_prev = isc.parse_numeric(uq.get("close_usd"))
                row_prev = isc.parse_numeric(row["close_usd"])
                prev_c = uq_prev if (uq_prev is not None and uq_prev > 0) else (row_prev if (row_prev is not None and row_prev > 0) else ltp)
                chg = round(ltp - prev_c, 4)
                pct = round((chg / prev_c) * 100.0, 2) if prev_c > 0 else 0.0
            elif sc and isc.parse_numeric(sc.get("ltp")) and isc.parse_numeric(sc.get("ltp")) > 0:
                ltp = isc.parse_numeric(sc.get("ltp"))
                chg = isc.parse_numeric(sc.get("chg")) or 0.0
                pct = isc.parse_numeric(sc.get("pct")) or 0.0
                row_prev = isc.parse_numeric(row["close_usd"])
                fallback_prev = row_prev if (row_prev is not None and row_prev > 0) else ltp
                if pct <= -95.0 or pct >= 500.0 or (ltp - chg) <= 0:
                    prev_c = fallback_prev
                    chg = round(ltp - prev_c, 4)
                    pct = round((chg / prev_c) * 100.0, 2) if prev_c > 0 else 0.0
                else:
                    prev_c = round(ltp - chg, 4)
            if ltp is None or ltp <= 0:
                continue
            prev_c = prev_c if (prev_c is not None and prev_c > 0) else ltp
            raw_tech = db._safe_json(row["tech_json"], None)
            raw_fund = db._safe_json(row["fundamentals_json"], None)
            old_cls = isc.parse_numeric(row["close_usd"]) or isc.parse_numeric(row["ltp_usd"])
            has_bars = isinstance(raw_tech, dict) and (raw_tech.get("bars") or 0) > 0
            if has_bars:
                sr_u = detect_split_ratio(ltp, old_cls, prev_c)
                if sr_u is not None:
                    split_chart_ratios[sym] = sr_u
            next_tech = (
                sync_tech_with_live_ltp(raw_tech, ltp, old_close=old_cls, new_prev_close=prev_c)
                if has_bars
                else (raw_tech if isinstance(raw_tech, dict) else {})
            )
            next_tech_json = db.safe_json_dumps(next_tech)
            fund = raw_fund if isinstance(raw_fund, dict) else {}
            tier = fund.get("tier") or "A"
            if has_bars:
                f_sc, t_sc, tot_sc, sig, fund_sub, reason = metrics.score_stock(
                    {"sym": sym, "market": "US", "tier": tier, "sector": row["sector"] or "US Equities", "name": row["name"] or sym},
                    next_tech,
                    fund,
                )
                score_bd = metrics.build_score_breakdown(f_sc, t_sc, tot_sc, fund_sub, next_tech)
            else:
                f_sc, t_sc, tot_sc = row["fund_score"], row["tech_score"], row["score"]
                sig, reason = row["signal"], row["signal_reason"]
                score_bd = db._safe_json(row["score_breakdown_json"], {})
            updates.append((
                round(ltp, 4), round(prev_c, 4), round(chg, 4), round(pct, 2),
                f_sc, t_sc, tot_sc, sig, reason, db.safe_json_dumps(score_bd), next_tech_json, now, sym,
            ))
            canon_updates.append({
                "market": "US", "sym": sym, "exch": row["exch"] or "NASDAQ", "name": row["name"] or sym, "sector": row["sector"] or "US Equities", "tier": tier,
                "ltp": round(ltp, 4), "close": round(prev_c, 4), "day_chg": round(chg, 4), "day_pct": round(pct, 2),
                "fund_score": f_sc, "tech_score": t_sc, "score": tot_sc, "signal": sig, "signal_reason": reason,
                "score_breakdown": score_bd, "fundamentals": fund, "tech": next_tech, "preserve_flags": True, "prices_updated_at": now,
            })

        if updates:
            conn.executemany(
                """UPDATE us_index_stocks
                   SET ltp_usd = ?, close_usd = ?, day_chg_usd = ?, day_pct = ?,
                       fund_score = ?, tech_score = ?, score = ?, signal = ?, signal_reason = ?,
                       score_breakdown_json = ?, tech_json = ?, prices_updated_at = ?
                   WHERE sym = ?""",
                updates,
            )
            isp.rescale_index_charts(conn, "us_index_charts", split_chart_ratios, now)
            ci.upsert_canonical_records(conn, canon_updates, now=now)
        if isinstance(benchmarks, dict):
            for code, b in benchmarks.items():
                if not isinstance(b, dict):
                    continue
                lv = isc.parse_numeric(b.get("last_value"))
                if lv is None or lv <= 0:
                    continue
                if code == "SP500" and lv < 1500:
                    continue
                pc = isc.parse_numeric(b.get("prev_close"))
                pc = pc if (pc is not None and pc > 0) else lv
                pts = isc.parse_numeric(b.get("points_change"))
                if pts is None:
                    pts = round(lv - pc, 2)
                pct_chg = isc.parse_numeric(b.get("pct_change"))
                if pct_chg is None:
                    pct_chg = round((pts / pc) * 100.0, 2) if pc > 0 else 0.0
                try:
                    from zoneinfo import ZoneInfo
                    from datetime import datetime as _dt
                    us_fallback_day = _dt.now(ZoneInfo("America/New_York")).strftime("%Y-%m-%d")
                except Exception:
                    us_fallback_day = db.ist_now().strftime("%Y-%m-%d")
                conn.execute(
                    """UPDATE index_benchmarks
                       SET name = COALESCE(NULLIF(?, ''), name), last_value = ?, prev_close = ?, points_change = ?, pct_change = ?, as_of = ?, updated_at = ?
                       WHERE code = ?""",
                    (b.get("name") or "", lv, pc, pts, pct_chg, b.get("as_of") or us_fallback_day, now, code),
                )
                bench_updated += 1

    return {
        "ok": True,
        "mode": "prices",
        "updatedCount": len(updates),
        "benchmarksUpdated": bench_updated,
        "updatedAt": now,
    }
