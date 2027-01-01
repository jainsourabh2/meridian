#!/usr/bin/env python3
"""Sync Nasdaq 100 & S&P 500 constituents, fundamentals, 1Y OHLCV technicals, and live USD prices into SQLite."""
import argparse
import csv
import io
import json
import os
import re
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timedelta, timezone
from urllib.parse import quote

PROJ = os.path.dirname(os.path.abspath(__file__))
if PROJ not in sys.path:
    sys.path.insert(0, PROJ)
import db
import index_sync_common as isc
import index_sync_pipeline as isp
import yahoo_market_data as ymd
from us_sync_store import apply_us_price_updates, persist_us_full_sync

HDR = {
    "User-Agent": isc.DEFAULT_USER_AGENT,
    "Accept": "application/json,text/plain,*/*",
}

NASDAQ100_URL = "https://api.nasdaq.com/api/quote/list-type/nasdaq100"
SP500_CSV_URL = "https://raw.githubusercontent.com/datasets/s-and-p-500-companies/main/data/constituents.csv"
SCREENER_URL = "https://api.nasdaq.com/api/screener/stocks?tableonly=true&limit=10000&download=true"

MAX_RESP_BYTES = 12 * 1024 * 1024
ALLOWED_HOSTS = {"api.nasdaq.com", "raw.githubusercontent.com"}


class _NasdaqCircuitBreaker:
    """Thread-safe circuit breaker that trips after consecutive api.nasdaq.com timeouts/failures."""

    def __init__(self, threshold=2):
        self._lock = threading.Lock()
        self._threshold = max(1, int(threshold))
        self._failures = 0
        self._tripped = False

    def is_open(self):
        with self._lock:
            return self._tripped

    def record_success(self):
        with self._lock:
            self._failures = 0

    def record_failure(self):
        with self._lock:
            self._failures += 1
            if self._failures >= self._threshold:
                self._tripped = True


def _is_allowed_url(url):
    return isc.is_allowed_url(url, ALLOWED_HOSTS)


def _download_bounded(url, max_bytes=MAX_RESP_BYTES, timeout=15, max_redirects=3):
    return isc.download_bounded(url, ALLOWED_HOSTS, HDR, max_bytes, timeout=timeout, max_redirects=max_redirects)


def _num(v):
    return isc.parse_numeric(v)


build_us_fund_dict = isp.build_us_fund_dict


def fetch_us_constituents(timeout=8, conn=None, nasdaq_breaker=None):
    """Fetch Nasdaq 100 and S&P 500 constituent maps (with SQLite fallback if api.nasdaq.com times out)."""
    stocks = {}

    # 1. Nasdaq 100
    n100_count = 0
    if not (nasdaq_breaker and nasdaq_breaker.is_open()):
        try:
            st1, raw1 = _download_bounded(NASDAQ100_URL, timeout=timeout)
        except Exception:
            st1, raw1 = 0, None
        if st1 == 200 and raw1:
            if nasdaq_breaker:
                nasdaq_breaker.record_success()
            try:
                data = json.loads(raw1.decode("utf-8", errors="replace"))
            except (ValueError, TypeError):
                data = {}
            if not isinstance(data, dict):
                data = {}
            rows = ((data.get("data") or {}).get("data") or {}).get("rows") or []
            for r in rows:
                if not isinstance(r, dict):
                    continue
                sym = str(r.get("symbol") or "").strip().upper()
                if not sym or ".." in sym or not re.fullmatch(r"[A-Z0-9][A-Z0-9.-]{0,12}", sym):
                    continue
                n100_count += 1
                stocks[sym] = {
                    "sym": sym,
                    "name": isc.clean_str(r.get("companyName"), sym, max_len=160) or sym,
                    "exch": "NASDAQ",
                    "sector": "Other",
                    "industry": "",
                    "in_nasdaq100": 1,
                    "in_sp500": 0,
                }
        elif nasdaq_breaker:
            nasdaq_breaker.record_failure()

    # 2. S&P 500
    sp_count = 0
    try:
        st2, raw2 = _download_bounded(SP500_CSV_URL, timeout=timeout)
    except Exception:
        st2, raw2 = 0, None
    if st2 == 200 and raw2:
        text = raw2.decode("utf-8-sig", errors="replace")
        for r in csv.DictReader(io.StringIO(text)):
            sym = str(r.get("Symbol") or "").strip().upper()
            if not sym or ".." in sym or not re.fullmatch(r"[A-Z0-9][A-Z0-9.-]{0,12}", sym):
                continue
            sp_count += 1
            exch_raw = str(r.get("Exchange") or "").strip().upper()
            exch = "NYSE" if "NYSE" in exch_raw else ("NASDAQ" if "NASDAQ" in exch_raw else "US")
            sec = isc.clean_str(r.get("GICS Sector"), "Other", max_len=100) or "Other"
            ind = isc.clean_str(r.get("GICS Sub-Industry"), "", max_len=120) or ""
            entry = stocks.setdefault(sym, {
                "sym": sym,
                "name": isc.clean_str(r.get("Security"), sym, max_len=160) or sym,
                "exch": exch,
                "sector": sec,
                "industry": ind,
                "in_nasdaq100": 0,
                "in_sp500": 1,
            })
            entry["in_sp500"] = 1
            if entry["sector"] == "Other" and sec != "Other":
                entry["sector"] = sec
            if not entry["industry"] and ind:
                entry["industry"] = ind
            if entry["exch"] == "US" and exch != "US":
                entry["exch"] = exch

    # 3. Fallback to existing DB constituent roster if Nasdaq API timed out
    if (n100_count < 80 or sp_count < 400) and conn is not None:
        for r in conn.execute("SELECT sym, name, exch, sector, industry, in_nasdaq100, in_sp500 FROM us_index_stocks").fetchall():
            sym = str(r["sym"] or "").strip().upper()
            if not sym:
                continue
            entry = stocks.setdefault(sym, {
                "sym": sym,
                "name": str(r["name"] or sym).strip(),
                "exch": str(r["exch"] or "NASDAQ").strip(),
                "sector": str(r["sector"] or "Other").strip(),
                "industry": str(r["industry"] or "").strip(),
                "in_nasdaq100": int(r["in_nasdaq100"] or 0),
                "in_sp500": int(r["in_sp500"] or 0),
            })
            if r["in_nasdaq100"]:
                entry["in_nasdaq100"] = 1
            if r["in_sp500"]:
                entry["in_sp500"] = 1
        n100_count = sum(1 for v in stocks.values() if v["in_nasdaq100"])
        sp_count = sum(1 for v in stocks.values() if v["in_sp500"])

    if n100_count < 80 or sp_count < 400:
        raise RuntimeError(f"Incomplete US constituent lists: Nasdaq100={n100_count}, SP500={sp_count}")
    return stocks


def fetch_us_screener(timeout=10, nasdaq_breaker=None):
    """Fetch live US stock snapshot (LTP, change, %, mcap, volume, sector) from Nasdaq screener."""
    if nasdaq_breaker and nasdaq_breaker.is_open():
        return {}
    try:
        st, raw = _download_bounded(SCREENER_URL, max_bytes=16 * 1024 * 1024, timeout=timeout)
    except Exception:
        if nasdaq_breaker:
            nasdaq_breaker.record_failure()
        raise
    if st != 200 or not raw:
        if nasdaq_breaker:
            nasdaq_breaker.record_failure()
        return {}
    if nasdaq_breaker:
        nasdaq_breaker.record_success()
    try:
        data = json.loads(raw.decode("utf-8", errors="replace"))
    except (ValueError, TypeError):
        return {}
    if not isinstance(data, dict):
        return {}
    rows = (data.get("data") or {}).get("rows") or []
    out = {}
    for r in rows:
        if not isinstance(r, dict):
            continue
        sym = str(r.get("symbol") or "").strip().upper()
        if not sym:
            continue
        ltp = _num(r.get("lastsale"))
        chg = _num(r.get("netchange")) or 0.0
        pct = _num(r.get("pctchange")) or 0.0
        mcap = _num(r.get("marketCap"))
        vol = _num(r.get("volume"))
        entry = {
            "name": isc.clean_str(r.get("name"), sym, max_len=160) or sym,
            "ltp": ltp,
            "chg": chg,
            "pct": pct,
            "mcap": mcap,
            "volume": vol,
            "sector": isc.clean_str(r.get("sector"), "", max_len=100) or "",
            "industry": isc.clean_str(r.get("industry"), "", max_len=120) or "",
        }
        out[sym] = entry
        if "/" in sym:
            out[sym.replace("/", ".")] = entry
    return out


def _us_market_date_str(epoch_sec=None):
    """Return US Eastern calendar date (America/New_York) for US benchmarks rather than IST tomorrow."""
    try:
        from zoneinfo import ZoneInfo
        tz = ZoneInfo("America/New_York")
        dt = datetime.fromtimestamp(float(epoch_sec), tz=tz) if epoch_sec else datetime.now(tz=tz)
        return dt.strftime("%Y-%m-%d")
    except Exception:
        return db.ist_now().strftime("%Y-%m-%d")


def fetch_us_benchmarks(timeout=8, nasdaq_breaker=None):
    """Fetch live NASDAQ-100 (NDX) and true S&P 500 Index (SPX) benchmark quotes."""
    out = {}
    if nasdaq_breaker and nasdaq_breaker.is_open():
        return out
    targets = [
        ("NASDAQ100", "Nasdaq 100", "https://api.nasdaq.com/api/quote/NDX/info?assetclass=index"),
        ("SP500", "S&P 500", "https://api.nasdaq.com/api/quote/SPX/info?assetclass=index"),
    ]
    us_day = _us_market_date_str()
    for code, name, url in targets:
        if nasdaq_breaker and nasdaq_breaker.is_open():
            break
        try:
            st, raw = _download_bounded(url, max_bytes=1024 * 1024, timeout=timeout)
            if st != 200 or not raw:
                if nasdaq_breaker:
                    nasdaq_breaker.record_failure()
                continue
            if nasdaq_breaker:
                nasdaq_breaker.record_success()
            parsed_b = json.loads(raw.decode("utf-8", errors="replace"))
            pd = ((parsed_b if isinstance(parsed_b, dict) else {}).get("data") or {}).get("primaryData") or {}
            last_v = _num(pd.get("lastSalePrice"))
            chg = _num(pd.get("netChange")) or 0.0
            pct = _num(pd.get("percentageChange")) or 0.0
            # Guard against 10x ETF scale pollution (SPX index > 2000)
            if last_v and last_v > 0 and not (code == "SP500" and last_v < 1500):
                out[code] = {
                    "code": code,
                    "name": name,
                    "last_value": round(last_v, 2),
                    "prev_close": round(last_v - chg, 2),
                    "points_change": round(chg, 2),
                    "pct_change": round(pct, 2),
                    "as_of": us_day,
                }
        except Exception:
            if nasdaq_breaker:
                nasdaq_breaker.record_failure()
            continue
    return out


def _fetch_stock_detail(sym, from_date, mcap_usd=None, timeout=10, yahoo_sess=None, yahoo_crumb="", base_ratios=None, need_summary=True, nasdaq_breaker=None):
    """Fetch split-adjusted 1Y daily OHLCV and TTM fundamentals via authenticated Yahoo session."""
    if not isinstance(sym, str) or not sym or ".." in sym or not re.fullmatch(r"[A-Z0-9][A-Z0-9.-]{0,12}", sym):
        return sym, [], {}
    candles = []
    ratios = dict(base_ratios or {})

    try:
        y_candles, _ = ymd.fetch_yahoo_candles(sym, suffix="", range_str="1y", timeout=timeout, sess=yahoo_sess, crumb=yahoo_crumb)
        if y_candles:
            candles = y_candles
    except Exception:
        pass

    if need_summary and yahoo_sess and yahoo_crumb:
        try:
            yf_ratios = ymd.fetch_yahoo_fundamentals(sym, yahoo_sess, yahoo_crumb, suffix="", timeout=timeout)
            if yf_ratios:
                ratios.update(yf_ratios)
                if yf_ratios.get("patLoss"):
                    ratios.pop("patGrowth", None)
                    if yf_ratios.get("pe") is None and ratios.get("pe") is not None and ratios["pe"] > 0:
                        ratios["pe"] = -1.0
        except Exception:
            pass

    # Fallback to official Nasdaq GAAP financials when Yahoo quoteSummary omits core ratios (e.g. FISV, BRK.B)
    core_missing = any(
        ratios.get(k) is None for k in ("pe", "roe", "opm", "npm")
    ) or (ratios.get("pb") is None and not ratios.get("roeNegEq")) or (ratios.get("roce") is None and not ratios.get("roeNegEq"))
    if need_summary and core_missing and not (nasdaq_breaker and nasdaq_breaker.is_open()):
        url = f"https://api.nasdaq.com/api/company/{quote(sym, safe='.')}/financials?frequency=1"
        try:
            st_f, raw_f = _download_bounded(url, max_bytes=2 * 1024 * 1024, timeout=min(max(timeout, 6), 8), max_redirects=2)
            if st_f == 200 and raw_f:
                if nasdaq_breaker:
                    nasdaq_breaker.record_success()
                nas_ratios = isp.parse_us_financials_json(raw_f, mcap_usd=mcap_usd or ratios.get("mcap"))
                filled_any = False
                is_neg_eq_y = bool(
                    ratios.get("roeNegEq")
                    or ratios.get("deNegEq")
                    or (ratios.get("pb") is not None and ratios["pb"] < 0)
                    or (ratios.get("de") is not None and ratios["de"] < 0)
                )
                is_loss_y = bool(
                    ratios.get("patLoss")
                    or (ratios.get("pe") is not None and ratios["pe"] <= 0)
                    or (
                        ratios.get("npm") is not None
                        and ratios["npm"] < 0
                        and ((ratios.get("roe") is not None and ratios["roe"] < 0) or is_neg_eq_y)
                    )
                )
                for k, v in nas_ratios.items():
                    if k in ("pe", "patGrowth") and is_loss_y:
                        continue
                    if k in ("pb", "roe", "roce", "de") and is_neg_eq_y:
                        continue
                    if ratios.get(k) is None and v is not None:
                        ratios[k] = v
                        filled_any = True
                if ratios.get("roeNegEq"):
                    ratios.pop("roe", None)
                    ratios.pop("roce", None)
                if ratios.get("deNegEq") or ratios.get("roeNegEq"):
                    ratios.pop("de", None)
                if filled_any:
                    ratios["_nasdaqFallback"] = True
            elif nasdaq_breaker:
                nasdaq_breaker.record_failure()
        except Exception:
            if nasdaq_breaker:
                nasdaq_breaker.record_failure()

    return sym, candles, ratios


def _fill_missing_yahoo_benchmarks(benchmarks, yahoo_sess=None, yahoo_crumb="", timeout=10):
    """Fill any missing NASDAQ100 or SP500 benchmark via Yahoo Finance ^NDX / ^GSPC."""
    missing = [
        (code, y_code, label)
        for code, y_code, label in (("NASDAQ100", "^NDX", "Nasdaq 100"), ("SP500", "^GSPC", "S&P 500"))
        if code not in benchmarks or not ((benchmarks.get(code) or {}).get("last_value") or 0) > 0
    ]
    if not missing:
        return benchmarks
    created_sess = False
    if not yahoo_sess or not yahoo_crumb:
        yahoo_sess, yahoo_crumb = ymd.create_yahoo_crumb_session(timeout=timeout)
        created_sess = True
    try:
        b7 = ymd.fetch_yahoo_v7_quotes([y for _, y, _ in missing], yahoo_sess, yahoo_crumb, suffix="", batch_size=5, timeout=timeout)
        for code, y_code, label in missing:
            bq = b7.get(y_code)
            if bq and bq.get("ltp") and bq["ltp"] > 0:
                lv = round(bq["ltp"], 2)
                chg = round(bq.get("chg") or 0.0, 2)
                pct = round(bq.get("pct") or 0.0, 2)
                benchmarks[code] = {
                    "code": code,
                    "name": label,
                    "last_value": lv,
                    "prev_close": round(bq.get("prevClose") or (lv - chg), 2),
                    "points_change": chg,
                    "pct_change": pct,
                    "as_of": _us_market_date_str(bq.get("marketTime")),
                }
        return benchmarks
    finally:
        if created_sess and yahoo_sess is not None:
            try:
                yahoo_sess.close()
            except Exception:
                pass


def _load_ind_us_quotes_file(path_str):
    """Load official INDmoney Global US full quotes JSON file into {sym: {ltp_usd, close_usd, ...}}."""
    if not path_str:
        return {}
    try:
        raw = isc.load_json(path_str, {}, max_bytes=16 * 1024 * 1024)
    except (OSError, ValueError):
        return {}
    if not isinstance(raw, dict):
        return {}
    data = raw.get("data", raw) if isinstance(raw.get("data"), dict) else raw
    out = {}
    for sym, val in data.items():
        if not isinstance(val, dict):
            continue
        sym_u = str(val.get("symbol") or sym or "").strip().upper()
        if sym_u.endswith(".US"):
            sym_u = sym_u[:-3]
        ltp = _num(val.get("ltp_usd") or val.get("live_price") or val.get("last_price"))
        if not sym_u or ltp is None or ltp <= 0:
            continue
        close_u = _num(val.get("close_usd") or val.get("prev_close"))
        chg = round(ltp - close_u, 4) if (close_u is not None and close_u > 0) else (_num(val.get("chg_usd")) or 0.0)
        pct = round((chg / close_u) * 100.0, 2) if (close_u is not None and close_u > 0) else (_num(val.get("pct")) or 0.0)
        out[sym_u] = {
            "ltp_usd": ltp,
            "close_usd": close_u if (close_u is not None and close_u > 0) else ltp,
            "chg": chg,
            "pct": pct,
            "volume": _num(val.get("volume")),
            "mcap": _num(val.get("mcap_usd") or val.get("market_cap")),
        }
    return out


def full_sync(conn, detail_limit=700, ind_us_quotes=None):
    nasdaq_breaker = _NasdaqCircuitBreaker(threshold=2)
    stocks_meta = fetch_us_constituents(timeout=8, conn=conn, nasdaq_breaker=nasdaq_breaker)
    ind_us_quotes = ind_us_quotes if isinstance(ind_us_quotes, dict) else {}
    yahoo_sess, yahoo_crumb = ymd.create_yahoo_crumb_session(timeout=10)
    worker_sessions = []
    try:
        try:
            screener = fetch_us_screener(timeout=8, nasdaq_breaker=nasdaq_breaker)
        except Exception:
            screener = {}

        # Batch live USD quotes + TTM P/E, P/B, DivYield, MCap via Yahoo v7 (11 HTTP calls for all ~518 stocks!)
        v7_all = ymd.fetch_yahoo_v7_quotes(list(stocks_meta.keys()), yahoo_sess, yahoo_crumb, suffix="", batch_size=50, timeout=12)
        for sym, vq in v7_all.items():
            sc = screener.setdefault(sym, {"name": stocks_meta[sym]["name"], "sector": stocks_meta[sym]["sector"], "industry": stocks_meta[sym]["industry"]})
            if vq.get("ltp"):
                sc["ltp"] = vq["ltp"]
            if vq.get("chg") is not None:
                sc["chg"] = vq["chg"]
            if vq.get("pct") is not None:
                sc["pct"] = vq["pct"]
            if vq.get("mcap"):
                sc["mcap"] = vq["mcap"]
            if vq.get("volume"):
                sc["volume"] = vq["volume"]

        # Priority 1 overlay: official INDmoney Global API US quotes (LTP, change, volume, market cap) take precedence
        for sym, iq in ind_us_quotes.items():
            if sym not in stocks_meta:
                continue
            sc = screener.setdefault(sym, {"name": stocks_meta[sym]["name"], "sector": stocks_meta[sym]["sector"], "industry": stocks_meta[sym]["industry"]})
            if iq.get("ltp_usd"):
                sc["ltp"] = iq["ltp_usd"]
                sc["chg"] = iq.get("chg", 0.0)
                sc["pct"] = iq.get("pct", 0.0)
            if iq.get("mcap"):
                sc["mcap"] = iq["mcap"]
            if iq.get("volume"):
                sc["volume"] = iq["volume"]

        try:
            benchmarks = fetch_us_benchmarks(timeout=6, nasdaq_breaker=nasdaq_breaker)
        except Exception:
            benchmarks = {}
        benchmarks = _fill_missing_yahoo_benchmarks(benchmarks, yahoo_sess=yahoo_sess, yahoo_crumb=yahoo_crumb, timeout=10)

        ranked = []
        for sym, meta in stocks_meta.items():
            sc = screener.get(sym) or screener.get(sym.replace(".", "/")) or {}
            if sc.get("sector") and meta["sector"] == "Other":
                meta["sector"] = sc["sector"]
            if sc.get("industry") and not meta["industry"]:
                meta["industry"] = sc["industry"]
            mcap = _num(sc.get("mcap")) or 0.0
            ranked.append((1 if meta["in_nasdaq100"] else 0, mcap, sym))

        ranked.sort(key=lambda x: (x[0], x[1]), reverse=True)
        detail_syms = [sym for _, _, sym in ranked[:max(101, detail_limit)]]

        from_date = (datetime.now(timezone.utc) - timedelta(days=372)).strftime("%Y-%m-%d")
        details = {}
        worker_local = threading.local()
        worker_lock = threading.Lock()

        def _get_worker_sess():
            ws = getattr(worker_local, "sess", None)
            if ws is None:
                ws = isc.clone_session(yahoo_sess)
                worker_local.sess = ws
                with worker_lock:
                    worker_sessions.append(ws)
            return ws

        # Polite concurrency (6 workers) with isolated per-thread sessions cloned from yahoo_sess
        def _worker(sym):
            vq = v7_all.get(sym) or {}
            base_r = {k: vq[k] for k in ("pe", "pb", "divYield", "mcap") if vq.get(k) is not None}
            out = _fetch_stock_detail(
                sym,
                from_date,
                _num((screener.get(sym) or screener.get(sym.replace(".", "/")) or {}).get("mcap")),
                8,
                _get_worker_sess(),
                yahoo_crumb,
                base_ratios=base_r,
                need_summary=True,
                nasdaq_breaker=nasdaq_breaker,
            )
            time.sleep(0.04)
            return out

        with ThreadPoolExecutor(max_workers=6) as ex:
            futs = [ex.submit(_worker, sym) for sym in detail_syms]
            for fut in as_completed(futs):
                sym, candles, ratios = fut.result()
                details[sym] = (candles, ratios)

        # Seed base v7 ratios for any remaining symbols outside detail_limit
        for sym in stocks_meta:
            if sym not in details:
                vq = v7_all.get(sym) or {}
                base_r = {k: vq[k] for k in ("pe", "pb", "divYield", "mcap") if vq.get(k) is not None}
                details[sym] = ([], base_r)

        return persist_us_full_sync(
            conn,
            stocks_meta,
            screener,
            benchmarks,
            details,
            nasdaq_unavailable=nasdaq_breaker.is_open(),
        )
    finally:
        for ws in worker_sessions:
            try:
                ws.close()
            except Exception:
                pass
        if yahoo_sess is not None:
            try:
                yahoo_sess.close()
            except Exception:
                pass
        isc.close_thread_sessions()


def refresh_us_prices_fast(conn, us_quotes=None, fetch_remote=True):
    """Fast (~1s) live USD price refresh for all Nasdaq 100 & S&P 500 stocks and benchmarks."""
    screener = fetch_us_screener() if fetch_remote else {}
    benchmarks = fetch_us_benchmarks() if fetch_remote else {}
    if fetch_remote:
        benchmarks = _fill_missing_yahoo_benchmarks(benchmarks, timeout=8)
    return apply_us_price_updates(conn, screener, benchmarks, us_quotes=us_quotes)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--mode", choices=["full", "prices"], default="prices")
    ap.add_argument("--detail-limit", type=int, default=700)
    ap.add_argument("--db", default="")
    ap.add_argument("--ind-us-file", default="")
    ap.add_argument("--no-remote", action="store_true")
    args = ap.parse_args()

    ind_us_quotes = _load_ind_us_quotes_file(args.ind_us_file) if args.ind_us_file else {}
    conn = db.get_conn(args.db or None)
    try:
        if args.mode == "full":
            res = full_sync(conn, detail_limit=max(101, min(700, args.detail_limit)), ind_us_quotes=ind_us_quotes)
        else:
            res = refresh_us_prices_fast(conn, us_quotes=ind_us_quotes, fetch_remote=not args.no_remote)
        print(db.safe_json_dumps(res))
    finally:
        conn.close()


if __name__ == "__main__":
    main()
