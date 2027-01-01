import * as store from '../../db.mjs';
import {
  DEFAULT_INTRADAY_STRATEGY_ID,
  DEFAULT_INTRADAY_TRADE_CAPITAL,
  INTRADAY_AUTO_SETTLE_HHMM,
  INTRADAY_BAR_SEC,
  INTRADAY_CAPITAL_PRESETS,
  INTRADAY_CLOSE_TICK_HHMM,
  INTRADAY_FIRST_BAR_HHMM,
  INTRADAY_KITE_LOOKBACK_DAYS,
  INTRADAY_LAST_BAR_HHMM,
  INTRADAY_MAX_DAYS,
  INTRADAY_POST_DAY_UNLOCK_HHMM,
  INTRADAY_PULL_INTERVAL_MS,
  INTRADAY_PURGE_HHMM,
  INTRADAY_WS_RECONCILE_MS,
  computeIntradayTradeCosts,
  computeTradeBookStats,
} from '../../src/utils/intradayConstants.js';
import { buildIntradayPostDayAnalysis } from '../../src/utils/intradayPostDayAnalysis.js';
import {
  INTRADAY_STRATEGIES,
  buildTradeBookEntriesForDay,
  computeIntradayIndicators,
  computeIntradayMarketBreadth,
  evaluateIntradayStrategy,
  formatIstParts,
  getIstDateAndHhmm,
  getPurgeCutoffDate,
  isValidIntradayStrategy,
  pruneCandlesToMaxDays,
  resolveIntradayStrategy,
} from '../../src/utils/intradayStrategies.js';
import { isTradingDayIso } from '../../src/utils/marketClock.js';
import { optNum } from '../../src/utils/safePrimitives.js';
import { getPinnedHttpsText } from './http.mjs';
import { resolveYahooHostTargets } from './yahooHosts.mjs';
import {
  fetchKiteHistoricalCandles,
  fetchKiteOhlcQuotes,
  isKiteSessionActive,
  parseKite5mCandles,
  scheduleKiteHistoricalSlot,
} from './kiteConnect.mjs';
import {
  fetchIndmoney5mCandlesBatch,
  fetchIndmoneyOhlcQuotes,
  isIndmoneySessionActive,
} from './indmoneyApi.mjs';
import { computeIntradayDayMetrics } from './kiteParsers.mjs';
import { flushIntradayWsBarsIfDirty, onIntradayWsFlush, reconcileIntradayWsFromRest } from './intradayWsEngine.mjs';
import { getKiteTickerStatus, isKiteIntradayWsStreaming } from './kiteTicker.mjs';

const MAX_CHART_BYTES = 1536 * 1024;
const CONCURRENCY = 8;
const MIN_AUTO_PULL_GAP_MS = 105_000; // ~1m45s floor for 2-minute auto-pulls
const MIN_MANUAL_PULL_GAP_MS = 60_000;
const AUTO_FAIL_COOLDOWN_MS = 90_000;
const BACKFILL_COOLDOWN_MS = 15 * 60_000; // Prevent unbounded backfill storms when upstream retains < 10 days
let lastScheduledPostDayDay = '';
let lastScheduledPostDayFail = { day: '', atMs: 0, attempts: 0 };

export { INTRADAY_POST_DAY_UNLOCK_HHMM };

export function hasScheduledIntradayPostDayForDay(day) {
  const targetDay = String(day || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(targetDay)) return false;
  if (lastScheduledPostDayDay === targetDay) return true;
  if (
    lastScheduledPostDayFail.day === targetDay &&
    (lastScheduledPostDayFail.attempts >= 3 || (Date.now() - lastScheduledPostDayFail.atMs) < 10 * 60_000)
  ) {
    return true;
  }
  try {
    const meta = typeof store.getIntradayPullMeta === 'function' ? store.getIntradayPullMeta() : null;
    if (meta?.triggerSource === 'scheduled_1600_post_day' && meta?.lastPulledAt) {
      const ms = Date.parse(meta.lastPulledAt);
      if (Number.isFinite(ms) && getIstDateAndHhmm(new Date(ms)).day === targetDay) {
        lastScheduledPostDayDay = targetDay;
        return true;
      }
    }
  } catch {}
  return false;
}

export async function runScheduledIntradayPostDayFinalization(day) {
  const targetDay = String(day || '').trim() || getIstDateAndHhmm(new Date()).day;
  try {
    const res = await pullNifty50IntradayCandles({ triggerSource: 'scheduled_1600_post_day', force: true });
    if (res?.ok) {
      lastScheduledPostDayDay = targetDay;
      lastScheduledPostDayFail = { day: '', atMs: 0, attempts: 0 };
      return res;
    }
    lastScheduledPostDayFail = {
      day: targetDay,
      atMs: Date.now(),
      attempts: lastScheduledPostDayFail.day === targetDay ? lastScheduledPostDayFail.attempts + 1 : 1,
    };
    return res;
  } catch (err) {
    lastScheduledPostDayFail = {
      day: targetDay,
      atMs: Date.now(),
      attempts: lastScheduledPostDayFail.day === targetDay ? lastScheduledPostDayFail.attempts + 1 : 1,
    };
    throw err;
  }
}

const FALLBACK_NIFTY50 = [
  'RELIANCE', 'HDFCBANK', 'BHARTIARTL', 'ICICIBANK', 'SBIN', 'TCS', 'BAJFINANCE', 'LT',
  'SUNPHARMA', 'KOTAKBANK', 'HINDUNILVR', 'INFY', 'AXISBANK', 'MARUTI', 'TITAN', 'ADANIPORTS',
  'M&M', 'HCLTECH', 'ITC', 'ETERNAL', 'ULTRACEMCO', 'JSWSTEEL', 'BEL', 'NTPC',
  'ADANIENT', 'BAJAJFINSV', 'BAJAJ-AUTO', 'ONGC', 'NESTLEIND', 'POWERGRID', 'COALINDIA', 'ASIANPAINT',
  'EICHERMOT', 'INDIGO', 'GRASIM', 'HINDALCO', 'SHRIRAMFIN', 'TATASTEEL', 'TECHM', 'SBILIFE',
  'BSE', 'TRENT', 'JIOFIN', 'APOLLOHOSP', 'HDFCLIFE', 'CIPLA', 'TATACONSUM', 'DRREDDY',
  'MAXHEALTH', 'TMPV',
];

let inflightPull = null;
let lastAutoFailAt = 0;
let lastAutoFailError = '';
let lastBackfillAttemptAt = 0;
let didStartupSanitize = false;

function createEmptyEvalCache() {
  return {
    sig: '',
    rows: [],
    rowBySym: new Map(),
    indicatorsBySym: new Map(),
    marketBreadthByTs: new Map(),
    breadthSeries: [],
    latestBreadth: null,
    benchById: new Map(),
    enrichedStrategies: [],
    evalByStrategy: new Map(),
    stocksByStrategy: new Map(),
    selectedStockCache: new Map(),
    signalIndexByKey: new Map(),
    latestTradeDate: null,
  };
}

let intradayEvalCache = createEmptyEvalCache();

export function invalidateIntradayCache() {
  intradayEvalCache = createEmptyEvalCache();
}

export function warmIntradayEvaluationCache() {
  return getCachedIntradayEvaluation(new Date());
}

onIntradayWsFlush(() => {
  invalidateIntradayCache();
});

function getCachedIntradayEvaluation(nowDate = new Date()) {
  if (!didStartupSanitize) {
    didStartupSanitize = true;
    try {
      store.sanitizeStoredIntradayCandles();
    } catch {}
  }
  // Flush any dirty live WebSocket 5m bars before computing cache signature during real-time reads
  if (Math.abs(nowDate.getTime() - Date.now()) < 60_000) {
    flushIntradayWsBarsIfDirty(1_500);
  }
  const meta = store.getIntradayPullMeta();
  const baseSig = store.getIntradayCandleCacheSig();
  const { day: nowDay, hhmm: nowHhmm } = getIstDateAndHhmm(nowDate);
  const { cutoffExclusive: cutoffDay } = getPurgeCutoffDate(nowDate);
  const settlePhase = nowHhmm >= INTRADAY_AUTO_SETTLE_HHMM ? '1520+' : 'pre1520';
  const barBucket = isNseIntradayLiveNow(nowDate) ? Math.floor(nowDate.getTime() / (INTRADAY_BAR_SEC * 1000)) : 0;
  const sig = baseSig ? `${baseSig}|${nowDay}|${cutoffDay}|${settlePhase}|${barBucket}` : '';
  if (intradayEvalCache.sig === sig && sig) {
    return { meta, cache: intradayEvalCache };
  }

  const rows = store.listIntradayCandleRows();
  const rowBySym = new Map();
  const indicatorsBySym = new Map();
  let latestTradeDate = null;

  for (const row of rows) {
    rowBySym.set(row.sym, row);
    if (row.candles.length) {
      indicatorsBySym.set(row.sym, computeIntradayIndicators(row.candles));
    }
    if (row.days.length) {
      const ld = row.days[row.days.length - 1];
      if (!latestTradeDate || ld > latestTradeDate) latestTradeDate = ld;
    }
  }

  const marketBreadthByTs = computeIntradayMarketBreadth(rows, indicatorsBySym);
  const breadthSeries = [];
  let latestBreadthTs = 0;
  for (const [ts, b] of marketBreadthByTs.entries()) {
    if (ts > latestBreadthTs) latestBreadthTs = ts;
    if (b) {
      breadthSeries.push([
        ts,
        b.aboveVwapPct ?? 50,
        b.niftyGapPct ?? 0,
        b.nifty15mMomPct ?? 0,
      ]);
    }
  }
  const rawLatestBreadth = latestBreadthTs ? marketBreadthByTs.get(latestBreadthTs) : null;
  const latestBreadth = rawLatestBreadth
    ? { ...rawLatestBreadth, isCurrentSession: Boolean(rawLatestBreadth.day && rawLatestBreadth.day >= cutoffDay) }
    : null;

  const benchById = new Map();
  const evalByStrategy = new Map();
  const stocksByStrategy = new Map();

  for (const s of INTRADAY_STRATEGIES) {
    let trades = 0;
    let wins = 0;
    let grossProfit = 0;
    let grossLoss = 0;
    let netPnl = 0;
    let targetHits = 0;
    let trailHits = 0;
    let stopHits = 0;
    let autoSettledHits = 0;
    let reversals = 0;
    const stratEvalMap = new Map();
    const stratStocks = [];

    for (const row of rows) {
      const ind = indicatorsBySym.get(row.sym) || null;
      const ev = evaluateIntradayStrategy(row.candles, s.id, ind, marketBreadthByTs, { nowDate, confirmedBarsOnly: true });
      stratEvalMap.set(row.sym, ev);
      trades += ev.stats.completedTrades;
      wins += ev.stats.wins;
      grossProfit += ev.stats.grossProfitPct || 0;
      grossLoss += ev.stats.grossLossPct || 0;
      netPnl += ev.stats.netPnlPct || 0;
      targetHits += ev.stats.targetHits || 0;
      trailHits += ev.stats.trailHits || 0;
      stopHits += ev.stats.stopHits || 0;
      autoSettledHits += ev.stats.autoSettledHits || 0;
      reversals += ev.stats.reversalCount || 0;

      const snap = ev.latestSnapshot;
      stratStocks.push({
        sym: row.sym,
        name: row.name,
        sector: row.sector,
        ltp: row.ltp,
        prevClose: row.prevClose,
        dayChg: row.dayChg,
        dayPct: row.dayPct,
        sessionOpen: row.sessionOpen,
        sessionHigh: row.sessionHigh,
        sessionLow: row.sessionLow,
        volume: row.volume,
        candleCount: row.candleCount,
        days: row.days,
        activePosition: ev.activePosition,
        sessionBias: ev.sessionBias,
        activeEntry: ev.activeEntry,
        latestSignal: ev.latestSignal,
        latestTodaySignal: ev.latestTodaySignal,
        todaySignalCount: ev.stats.todayCount,
        totalSignalCount: ev.stats.totalSignals,
        winRatePct: ev.stats.winRatePct,
        netPnlPct: ev.stats.netPnlPct,
        profitFactor: ev.stats.profitFactor,
        vwap: snap?.vwap ?? null,
        rsi14: snap?.rsi14 ?? null,
        stDir: snap?.stDir ?? 0,
        updatedAt: row.updatedAt,
      });
    }

    benchById.set(s.id, {
      trades,
      wins,
      winRatePct: trades ? (Number(((wins / trades) * 100).toFixed(1)) || 0) : null,
      netPnlPct: Number(netPnl.toFixed(2)) || 0,
      avgPnlPct: trades ? (Number((netPnl / trades).toFixed(2)) || 0) : null,
      profitFactor: grossLoss > 0 ? (Number((grossProfit / grossLoss).toFixed(2)) || 0) : (grossProfit > 0 ? 99 : null),
      targetHits,
      trailHits,
      stopHits,
      autoSettledHits,
      reversals,
    });
    evalByStrategy.set(s.id, stratEvalMap);
    stocksByStrategy.set(s.id, stratStocks);
  }

  const enrichedStrategies = INTRADAY_STRATEGIES.map((s) => ({
    ...s,
    bench: benchById.get(s.id) || null,
  }));

  intradayEvalCache = {
    sig,
    rows,
    rowBySym,
    indicatorsBySym,
    marketBreadthByTs,
    breadthSeries,
    latestBreadth,
    benchById,
    enrichedStrategies,
    evalByStrategy,
    stocksByStrategy,
    selectedStockCache: new Map(),
    signalIndexByKey: new Map(),
    latestTradeDate,
  };
  return { meta, cache: intradayEvalCache };
}

function roundArr(arr, dp = 2) {
  if (!Array.isArray(arr)) return [];
  const out = new Array(arr.length);
  for (let i = 0; i < arr.length; i += 1) {
    const v = arr[i];
    out[i] = v != null && Number.isFinite(v) ? (Number(v.toFixed(dp)) || 0) : null;
  }
  return out;
}

function getSelectedStockPayload(row, strategyId, cache, nowDate = new Date()) {
  if (!row) return null;
  const key = `${row.sym}|${strategyId}`;
  const hit = cache.selectedStockCache.get(key);
  if (hit) return hit;
  const ind = cache.indicatorsBySym.get(row.sym) || null;
  const evalRes = cache.evalByStrategy.get(strategyId)?.get(row.sym)
    || evaluateIntradayStrategy(row.candles, strategyId, ind, cache.marketBreadthByTs, { nowDate, confirmedBarsOnly: true });
  const selectedStock = {
    sym: row.sym,
    name: row.name,
    sector: row.sector,
    ltp: row.ltp,
    prevClose: row.prevClose,
    dayChg: row.dayChg,
    dayPct: row.dayPct,
    sessionOpen: row.sessionOpen,
    sessionHigh: row.sessionHigh,
    sessionLow: row.sessionLow,
    volume: row.volume,
    days: row.days,
    candles: row.candles,
    updatedAt: row.updatedAt,
    strategyEval: {
      strategy: evalRes.strategy,
      signals: evalRes.signals,
      todaySignals: evalRes.todaySignals,
      latestSignal: evalRes.latestSignal,
      latestTodaySignal: evalRes.latestTodaySignal,
      activePosition: evalRes.activePosition,
      sessionBias: evalRes.sessionBias,
      activeEntry: evalRes.activeEntry,
      latestSnapshot: evalRes.latestSnapshot,
      stats: evalRes.stats,
      overlays: {
        vwap: roundArr(evalRes.indicators.vwap, 2),
        ema9: roundArr(evalRes.indicators.ema9, 2),
        ema21: roundArr(evalRes.indicators.ema21, 2),
        ema200: roundArr(evalRes.indicators.ema200 || [], 2),
        dailyEma5: roundArr(evalRes.indicators.dailyEma5 || [], 2),
        cprTc: roundArr(evalRes.indicators.cprTc || [], 2),
        cprBc: roundArr(evalRes.indicators.cprBc || [], 2),
        stLine: roundArr(evalRes.indicators.stLine, 2),
        stDir: evalRes.indicators.stDir,
        bbUp: roundArr(evalRes.indicators.bbUp, 2),
        bbMid: roundArr(evalRes.indicators.bbMid, 2),
        bbLo: roundArr(evalRes.indicators.bbLo, 2),
        orbHigh: roundArr(evalRes.indicators.orbHigh, 2),
        orbLow: roundArr(evalRes.indicators.orbLow, 2),
        prevDayClose: roundArr(evalRes.indicators.prevDayClose || [], 2),
        rsi14: roundArr(evalRes.indicators.rsi14, 1),
      },
    },
  };
  cache.selectedStockCache.set(key, selectedStock);
  return selectedStock;
}

export function needsPostCloseReconcile(meta, nowMs = Date.now()) {
  const nowDate = new Date(nowMs);
  const { day, hhmm } = getIstDateAndHhmm(nowDate);
  const dow = new Date(`${day}T00:00:00Z`).getUTCDay();
  if (!isTradingDayIso(day, dow).ok) return false;
  if (hhmm < '15:31' || hhmm > '15:35') return false;
  if (!meta?.lastPulledAt) return true;
  const lastMs = Date.parse(meta.lastPulledAt);
  if (!Number.isFinite(lastMs)) return true;
  const lastIst = getIstDateAndHhmm(new Date(lastMs));
  return lastIst.day < day || lastIst.hhmm < '15:31';
}

export function isNseIntradayLiveNow(nowDate = new Date()) {
  const { day, hhmm } = getIstDateAndHhmm(nowDate);
  const dow = new Date(`${day}T00:00:00Z`).getUTCDay();
  if (!isTradingDayIso(day, dow).ok) return false;
  return hhmm >= '09:15' && hhmm <= '15:35';
}

export function getNifty50Universe() {
  const fromDb = store.getIndexStocks('NIFTY50');
  if (Array.isArray(fromDb) && fromDb.length >= 40) {
    return fromDb.map((s) => ({
      sym: s.sym,
      name: s.name || s.sym,
      sector: s.sector || 'Other',
      prevCloseHint: optNum(s.close) ?? 0,
    }));
  }
  return FALLBACK_NIFTY50.map((sym) => ({ sym, name: sym, sector: 'Nifty 50', prevCloseHint: 0 }));
}

/**
 * Parse a Yahoo Finance v8 5-minute chart JSON payload and trim strictly to <= 3 IST trading days.
 */
export function parseYahoo5mCandles(sym, jsonText, metaFallback = {}) {
  let parsed = jsonText;
  if (typeof jsonText === 'string') {
    try {
      parsed = JSON.parse(jsonText, store.safeJsonReviver);
    } catch {
      return null;
    }
  }
  const res = parsed?.chart?.result?.[0];
  if (!res || typeof res !== 'object') return null;
  const meta = res.meta || {};
  const ts = Array.isArray(res.timestamp) ? res.timestamp : [];
  const q = res.indicators?.quote?.[0] || {};
  const opens = Array.isArray(q.open) ? q.open : [];
  const highs = Array.isArray(q.high) ? q.high : [];
  const lows = Array.isArray(q.low) ? q.low : [];
  const closes = Array.isArray(q.close) ? q.close : [];
  const vols = Array.isArray(q.volume) ? q.volume : [];

  const raw = [];
  let maxRawTs = 0;
  for (let i = 0; i < ts.length; i += 1) {
    const t = optNum(ts[i]);
    const o = optNum(opens[i]);
    const h = optNum(highs[i]);
    const l = optNum(lows[i]);
    const c = optNum(closes[i]);
    const v = optNum(vols[i]) ?? 0;
    if (t == null || o == null || h == null || l == null || c == null) continue;
    if (o <= 0 || h <= 0 || l <= 0 || c <= 0) continue;
    const tInt = Math.floor(t);
    if (tInt > maxRawTs) maxRawTs = tInt;
    const hi = Math.max(h, o, c, l);
    const lo = Math.min(l, o, c, h);
    raw.push({ ts: tInt, o, h: hi, l: lo, c, v: Math.max(0, v) });
  }

  // Fold Yahoo's live regularMarketPrice into the active 5-minute candle bucket in place
  // during NSE regular hours so 2-minute pulls update the forming 5m candle without spawning interim bars.
  const metaLtp = optNum(meta.regularMarketPrice);
  const metaTime = optNum(meta.regularMarketTime);
  if (maxRawTs > 0 && metaLtp != null && metaLtp > 0 && metaTime != null && metaTime > 0) {
    const metaTsInt = Math.floor(metaTime);
    const lastParts = formatIstParts(maxRawTs);
    const metaParts = formatIstParts(metaTsInt);
    if (
      metaParts.istDate &&
      metaParts.istDate === lastParts.istDate &&
      metaParts.istTime >= INTRADAY_FIRST_BAR_HHMM &&
      metaParts.istTime <= INTRADAY_CLOSE_TICK_HHMM &&
      metaTsInt >= maxRawTs &&
      metaTsInt - maxRawTs <= INTRADAY_BAR_SEC * 3
    ) {
      raw.push({ ts: metaTsInt, o: metaLtp, h: metaLtp, l: metaLtp, c: metaLtp, v: 0 });
    }
  }

  const fullPruned = pruneCandlesToMaxDays(raw, INTRADAY_MAX_DAYS);
  if (!fullPruned.candles.length) return null;

  const { candles, days } = fullPruned;
  // Never prefer Yahoo's 5-day-old chartPreviousClose over regularMarketPreviousClose / previousClose / prevCloseHint
  const metaPrev =
    optNum(meta.regularMarketPreviousClose) ??
    optNum(meta.previousClose) ??
    optNum(metaFallback.prevCloseHint) ??
    optNum(meta.chartPreviousClose);
  const { latestDay, ltp, prevClose, dayChg, dayPct } = computeIntradayDayMetrics(candles, days, metaPrev, metaLtp);

  return {
    sym,
    name: metaFallback.name || meta.shortName || meta.longName || sym,
    sector: metaFallback.sector || 'Nifty 50',
    candles,
    rawCandles: raw,
    days,
    latestDay,
    ltp,
    prevClose,
    dayChg,
    dayPct,
  };
}

async function fetchSingleNifty5m(item, hostTargets, startIdx = 0) {
  const ticker = `${item.sym}.NS`;
  const path = `/v8/finance/chart/${encodeURIComponent(ticker)}?range=1mo&interval=5m&includePrePost=false`;
  for (let attempt = 0; attempt < hostTargets.length; attempt += 1) {
    const base = hostTargets[(startIdx + attempt) % hostTargets.length];
    try {
      const target = { ...base, path, url: `https://${base.hostname}${path}` };
      const text = await getPinnedHttpsText(target, 10_000, MAX_CHART_BYTES);
      const parsed = parseYahoo5mCandles(item.sym, text, item);
      if (parsed) return parsed;
    } catch {
      // Retry on secondary Yahoo host
    }
  }
  return null;
}

/**
 * Fold a live NSE quote LTP into a parsed 5-minute candle result during live NSE hours
 * (updating the active 5m bucket in place or rolling to the next 5m bucket without phantom bars).
 */
export function foldLiveQuoteInto5mResult(parsed, liveLtp, nowMs = Date.now()) {
  if (!parsed || !Array.isArray(parsed.candles) || !parsed.candles.length) return parsed;
  const px = optNum(liveLtp);
  if (px == null || px <= 0) return parsed;
  const cleanPx = Number(px.toFixed(2)) || px;
  const nowSec = Math.floor(nowMs / 1000);
  const rawParts = formatIstParts(nowSec);
  if (!rawParts.istDate || !rawParts.istTime) return parsed;
  if (rawParts.istTime < INTRADAY_FIRST_BAR_HHMM || rawParts.istTime > INTRADAY_CLOSE_TICK_HHMM) return parsed;

  let bucketTs = Math.floor(nowSec / INTRADAY_BAR_SEC) * INTRADAY_BAR_SEC;
  if (rawParts.istTime === INTRADAY_CLOSE_TICK_HHMM) bucketTs -= INTRADAY_BAR_SEC;
  const bucketParts = formatIstParts(bucketTs);
  if (bucketParts.istTime < INTRADAY_FIRST_BAR_HHMM || bucketParts.istTime > INTRADAY_LAST_BAR_HHMM) return parsed;

  const candles = parsed.candles.slice();
  const last = candles[candles.length - 1];
  if (!last || !last.istDate || bucketParts.istDate !== last.istDate) return parsed;
  if (bucketTs < last.ts || bucketTs - last.ts > INTRADAY_BAR_SEC * 3) return parsed;

  if (bucketTs === last.ts) {
    candles[candles.length - 1] = {
      ...last,
      h: Math.max(last.h, cleanPx),
      l: Math.min(last.l, cleanPx),
      c: cleanPx,
    };
  } else {
    candles.push({
      ts: bucketTs,
      istDate: bucketParts.istDate,
      istTime: bucketParts.istTime,
      o: cleanPx,
      h: cleanPx,
      l: cleanPx,
      c: cleanPx,
      v: 0,
      syntheticQuote: true,
    });
  }

  const nextRawCandles = Array.isArray(parsed.rawCandles) && parsed.rawCandles.length
    ? [...parsed.rawCandles, { ts: nowSec, o: cleanPx, h: cleanPx, l: cleanPx, c: cleanPx, v: 0 }]
    : undefined;

  const prevClose = optNum(parsed.prevClose) ?? 0;
  const dayChg = prevClose > 0 ? (Number((cleanPx - prevClose).toFixed(2)) || 0) : (parsed.dayChg || 0);
  const dayPct = prevClose > 0 ? (Number(((dayChg / prevClose) * 100).toFixed(2)) || 0) : (parsed.dayPct || 0);
  return {
    ...parsed,
    candles,
    ...(nextRawCandles ? { rawCandles: nextRawCandles } : {}),
    ltp: cleanPx,
    dayChg,
    dayPct,
  };
}

/**
 * Pull latest 5-minute OHLCV candles for all Nifty 50 stocks (strictly pruned to <= 15 trading days).
 */
export async function pullNifty50IntradayCandles({ triggerSource = 'manual', force = false } = {}) {
  if (inflightPull) return inflightPull;

  const isAuto = triggerSource !== 'manual';
  const meta = store.getIntradayPullMeta();

  const rawNeedsBackfill = (meta.retainedDays?.length || 0) < Math.min(10, INTRADAY_MAX_DAYS);
  const backfillReady = rawNeedsBackfill && (Date.now() - lastBackfillAttemptAt >= BACKFILL_COOLDOWN_MS);

  // Off-hours guard: block non-forced pulls (auto & non-admin manual) overnight / weekends when DB is already populated
  if (force !== true && meta.stockCount >= 40 && !isNseIntradayLiveNow()) {
    if (!(triggerSource === 'auto_init' && backfillReady)) {
      return { ok: true, cached: true, marketClosed: true, meta };
    }
  }

  if (force !== true && lastAutoFailAt > 0 && Date.now() - lastAutoFailAt < AUTO_FAIL_COOLDOWN_MS) {
    return {
      ok: false,
      cooldown: true,
      error: lastAutoFailError || 'Intraday 5-minute feed is temporarily in cooldown.',
    };
  }

  const postCloseDue = needsPostCloseReconcile(meta, Date.now());
  if (force !== true && !postCloseDue && meta.lastPulledAt && meta.stockCount >= 40 && !backfillReady) {
    const ageMs = Date.now() - Date.parse(meta.lastPulledAt);
    const minGap = isAuto ? MIN_AUTO_PULL_GAP_MS : MIN_MANUAL_PULL_GAP_MS;
    if (Number.isFinite(ageMs) && ageMs >= 0 && ageMs < minGap) {
      return { ok: true, cached: true, meta };
    }
  }

  if (rawNeedsBackfill) {
    lastBackfillAttemptAt = Date.now();
  }

  inflightPull = (async () => {
    try {
      const universe = getNifty50Universe();
      const results = [];
      let kiteCount = 0;
      let indmoneyCount = 0;

      // Priority 1: Zerodha Kite Connect official NSE 5-minute historical candles (paced <= 3 req/s)
      let remaining = [];
      if (isKiteSessionActive()) {
        const tokenMap = typeof store.getInstrumentTokenMap === 'function' ? store.getInstrumentTokenMap('NSE') : new Map();
        const kiteQueue = [];
        for (const item of universe) {
          const tok = tokenMap.get(String(item.sym || '').toUpperCase());
          if (tok) kiteQueue.push({ item, tok });
          else remaining.push(item);
        }
        if (kiteQueue.length) {
          let kCursor = 0;
          let kiteExpired = false;
          const ac = new AbortController();
          const KITE_WORKERS = 3;
          const kWorker = async () => {
            while (kCursor < kiteQueue.length && !kiteExpired) {
              const idx = kCursor;
              kCursor += 1;
              const { item, tok } = kiteQueue[idx];
              const okSlot = await scheduleKiteHistoricalSlot(ac.signal);
              if (!okSlot || kiteExpired) {
                remaining.push(item);
                break;
              }
              try {
                const resp = await fetchKiteHistoricalCandles(tok, '5minute', { lookbackDays: INTRADAY_KITE_LOOKBACK_DAYS });
                if (resp.ok && Array.isArray(resp.candles) && resp.candles.length) {
                  const parsed = parseKite5mCandles(item.sym, resp.candles, item);
                  if (parsed) {
                    results.push(parsed);
                    kiteCount += 1;
                  } else {
                    remaining.push(item);
                  }
                } else {
                  if (resp.tokenExpired) {
                    kiteExpired = true;
                    ac.abort();
                  }
                  remaining.push(item);
                }
              } catch {
                remaining.push(item);
              }
            }
          };
          await Promise.all(Array.from({ length: Math.min(KITE_WORKERS, kiteQueue.length) }, () => kWorker()));
          while (kCursor < kiteQueue.length) {
            remaining.push(kiteQueue[kCursor].item);
            kCursor += 1;
          }
          // Fold live Kite OHLC LTPs into the forming 5m bucket during live NSE hours so REST pulls
          // immediately reflect current market prices (even when WebSocket streaming is off).
          if (results.length > 0 && !kiteExpired && isNseIntradayLiveNow()) {
            try {
              const instList = results.map((r) => `NSE:${r.sym}`);
              const qResp = await fetchKiteOhlcQuotes(instList);
              if (qResp?.ok && qResp.data && typeof qResp.data === 'object') {
                const foldNowMs = Date.now();
                for (let i = 0; i < results.length; i += 1) {
                  const row = results[i];
                  const q = qResp.data[`NSE:${row.sym}`];
                  const livePx = optNum(q?.last_price);
                  if (livePx != null && livePx > 0) {
                    results[i] = foldLiveQuoteInto5mResult(row, livePx, foldNowMs);
                  }
                }
              }
            } catch {}
          }
        }
      } else {
        remaining.push(...universe);
      }

      // Priority 2: INDmoney / INDstocks official NSE 5-minute historical candles for any symbols Kite missed (or all when Kite is inactive)
      if (remaining.length && isIndmoneySessionActive()) {
        try {
          const indRes = await fetchIndmoney5mCandlesBatch(remaining, { lookbackDays: INTRADAY_KITE_LOOKBACK_DAYS });
          const nextRemaining = [];
          const indRows = [];
          for (const item of remaining) {
            const rawCandles = indRes?.candlesBySym?.[item.sym];
            const parsed = Array.isArray(rawCandles) && rawCandles.length
              ? parseKite5mCandles(item.sym, rawCandles, item)
              : null;
            if (parsed) {
              indRows.push(parsed);
              indmoneyCount += 1;
            } else {
              nextRemaining.push(item);
            }
          }
          if (indRows.length > 0 && isNseIntradayLiveNow()) {
            try {
              const qResp = await fetchIndmoneyOhlcQuotes(indRows.map((r) => `NSE:${r.sym}`));
              if (qResp?.ok && qResp.data && typeof qResp.data === 'object') {
                const foldNowMs = Date.now();
                for (let i = 0; i < indRows.length; i += 1) {
                  const q = qResp.data[`NSE:${indRows[i].sym}`];
                  const livePx = optNum(q?.last_price);
                  if (livePx != null && livePx > 0) {
                    indRows[i] = foldLiveQuoteInto5mResult(indRows[i], livePx, foldNowMs);
                  }
                }
              }
            } catch {}
          }
          results.push(...indRows);
          remaining = nextRemaining;
        } catch (err) {
          console.error('[intraday:indmoney]', err?.message || err);
        }
      }

      // Priority 3: Yahoo Finance fallback only for symbols unavailable from both Kite Connect and INDmoney API
      if (remaining.length) {
        const hostTargets = await resolveYahooHostTargets();
        if (!hostTargets.length && !results.length) {
          const err = 'Could not resolve market candle host safely.';
          lastAutoFailAt = Date.now();
          lastAutoFailError = err;
          return { ok: false, error: err };
        }
        if (hostTargets.length) {
          let cursor = 0;
          const worker = async (workerId) => {
            while (cursor < remaining.length) {
              const idx = cursor;
              cursor += 1;
              const item = remaining[idx];
              const row = await fetchSingleNifty5m(item, hostTargets, workerId);
              if (row) results.push(row);
            }
          };
          const workers = [];
          for (let w = 0; w < Math.min(CONCURRENCY, remaining.length); w += 1) {
            workers.push(worker(w));
          }
          await Promise.all(workers);
        }
      }

      if (!results.length) {
        const err = 'Could not fetch 5-minute candles for Nifty 50 stocks right now.';
        lastAutoFailAt = Date.now();
        lastAutoFailError = err;
        return { ok: false, error: err };
      }

      // Align healthy threshold with the >= 40 off-hours & minGap guards so 25–39 partial pulls enter cooldown instead of storming
      const minHealthy = Math.min(40, universe.length);
      const healthy = results.length >= minHealthy;
      if (healthy) {
        lastAutoFailAt = 0;
        lastAutoFailError = '';
      } else {
        lastAutoFailAt = Date.now();
        lastAutoFailError = `Partial candle pull (${results.length}/${universe.length} stocks); retrying next cycle.`;
      }

      const sourceParts = [];
      if (kiteCount > 0) sourceParts.push('Zerodha Kite Connect');
      if (indmoneyCount > 0) sourceParts.push('INDmoney API');
      if (kiteCount + indmoneyCount < results.length) sourceParts.push('Yahoo Fallback');
      const feedSource = sourceParts.length
        ? `${sourceParts.join(' + ')} (NSE 5m)`
        : 'Yahoo Finance (NSE 5m)';
      const pulledAt = new Date().toISOString();
      const saved = store.upsertIntradayCandlesBatch(results, {
        validSyms: healthy ? universe.map((u) => u.sym) : null,
        pulledAt,
        triggerSource,
        source: feedSource,
        stampPullMeta: healthy,
      });
      reconcileIntradayWsFromRest(results);
      invalidateIntradayCache();

      return {
        ok: healthy,
        degraded: !healthy,
        cached: false,
        savedCount: saved.savedCount,
        totalUniverse: universe.length,
        retainedDays: saved.retainedDays,
        meta: store.getIntradayPullMeta(),
        ...(healthy ? {} : { error: lastAutoFailError }),
      };
    } catch (err) {
      const msg = 'Intraday 5-minute candle pull failed.';
      lastAutoFailAt = Date.now();
      lastAutoFailError = msg;
      console.error('[intraday:pull]', err?.message || err);
      return { ok: false, error: msg };
    } finally {
      inflightPull = null;
    }
  })();

  return inflightPull;
}

export function isIntradayPullDue(nowMs = Date.now()) {
  if (inflightPull) return false;
  const meta = store.getIntradayPullMeta();
  const backfillDue =
    (meta.retainedDays?.length || 0) < Math.min(10, INTRADAY_MAX_DAYS) &&
    (nowMs - lastBackfillAttemptAt >= BACKFILL_COOLDOWN_MS);
  if (!meta.lastPulledAt || meta.stockCount < 40 || backfillDue || needsPostCloseReconcile(meta, nowMs)) return true;
  const age = nowMs - Date.parse(meta.lastPulledAt);
  const gap = isKiteIntradayWsStreaming() ? INTRADAY_WS_RECONCILE_MS : (INTRADAY_PULL_INTERVAL_MS - 5_000);
  return !Number.isFinite(age) || age < 0 || age >= gap;
}

/**
 * Evaluate strategy signals for today's active session across all stored Nifty 50 stocks
 * and persist them to the user's daily Intraday Trade Book (auto-purged at 08:30 IST).
 */
export function syncUserIntradayTradeBook(
  sub,
  strategyId = DEFAULT_INTRADAY_STRATEGY_ID,
  {
    allStrategies = false,
    includeLoggedStrategies = true,
    nowDate = new Date(),
    rowsOverride = null,
    indicatorsBySym = null,
    evalByStrategy = null,
    skipPurge = false,
    ignoreClearedWatermark = false,
  } = {}
) {
  if (!sub || typeof sub !== 'string') {
    return { synced: 0, purgedCount: 0, activeTradeDate: null };
  }
  const purge = skipPurge
    ? { purgedCount: 0, ...getPurgeCutoffDate(nowDate) }
    : store.purgeExpiredIntradayTradeBook(nowDate, { sub });
  const { cutoffExclusive } = purge;
  const rows = Array.isArray(rowsOverride) ? rowsOverride : store.listIntradayCandleRows();
  if (!rows.length) {
    return { synced: 0, purgedCount: purge.purgedCount, activeTradeDate: null };
  }

  const strategyIdSet = new Set();
  if (allStrategies) {
    for (const s of INTRADAY_STRATEGIES) strategyIdSet.add(s.id);
  } else {
    if (strategyId) strategyIdSet.add(resolveIntradayStrategy(strategyId).id);
    if (includeLoggedStrategies && typeof store.listLoggedIntradayTradeBookStrategies === 'function') {
      for (const loggedSid of store.listLoggedIntradayTradeBookStrategies(sub, cutoffExclusive)) {
        strategyIdSet.add(loggedSid);
      }
    }
  }
  const strategyIds = [...strategyIdSet];
  if (!strategyIds.length) {
    return { synced: 0, purgedCount: purge.purgedCount, activeTradeDate: null };
  }

  const entries = [];
  const formingCutoffs = new Map();
  let activeTradeDate = null;
  let localIndMap = indicatorsBySym;
  let localBreadthMap = null;
  if (!evalByStrategy) {
    if (!localIndMap) {
      localIndMap = new Map();
      for (const r of rows) {
        if (r.candles?.length) localIndMap.set(r.sym, computeIntradayIndicators(r.candles));
      }
    }
    localBreadthMap = computeIntradayMarketBreadth(rows, localIndMap);
  }

  for (const row of rows) {
    if (!row.candles.length || !row.days.length) continue;
    const latestDay = row.days[row.days.length - 1];
    // Respect the next-morning 08:30 IST purge rule: never re-insert expired prior-day signals
    if (latestDay < cutoffExclusive) continue;
    if (!activeTradeDate || latestDay > activeTradeDate) activeTradeDate = latestDay;
    const ind = localIndMap?.get(row.sym) || computeIntradayIndicators(row.candles);
    for (const sid of strategyIds) {
      // Reconcile the entire latestDay scope (respecting user's Clear Book watermark) so repaints across 5m bar boundaries never linger
      formingCutoffs.set(`${row.sym}:${sid}:${latestDay}`, {
        tradeDate: latestDay,
        symbol: row.sym,
        strategyId: sid,
        minFormingTs: 0,
      });
      const cachedEv = evalByStrategy?.get(sid)?.get(row.sym) || null;
      const dayEntries = buildTradeBookEntriesForDay(
        row.sym,
        row.candles,
        sid,
        latestDay,
        ind,
        cachedEv,
        localBreadthMap,
        { nowDate, confirmedBarsOnly: true }
      );
      for (const ent of dayEntries) entries.push(ent);
    }
  }

  if (!entries.length && !formingCutoffs.size) {
    return { synced: 0, purgedCount: purge.purgedCount, activeTradeDate };
  }
  const syncRes = store.syncIntradayTradeBookForUser(sub, entries, {
    nowDate,
    skipPurge: true,
    ignoreClearedWatermark,
    formingCutoffs,
  });
  return {
    synced: syncRes.insertedOrUpdated,
    purgedCount: purge.purgedCount,
    activeTradeDate,
  };
}

function getSignalIndexForEval(cache, strategyId, symbol) {
  const mapKey = `${strategyId}|${symbol}`;
  let idx = cache.signalIndexByKey.get(mapKey);
  if (idx !== undefined) return idx;
  const ev = cache.evalByStrategy.get(strategyId)?.get(symbol);
  if (!ev || !Array.isArray(ev.signals) || !ev.signals.length) {
    cache.signalIndexByKey.set(mapKey, null);
    return null;
  }
  idx = new Map();
  for (let i = 0; i < ev.signals.length; i += 1) {
    const s = ev.signals[i];
    if (!s) continue;
    const k = `${s.istDate}|${s.ts}|${s.signal}`;
    if (!idx.has(k)) idx.set(k, s);
  }
  cache.signalIndexByKey.set(mapKey, idx);
  return idx;
}

function overlayLiveEvalOnTradeBookItems(items, cache) {
  if (!Array.isArray(items) || !items.length || !cache?.evalByStrategy) return items;
  return items.map((row) => {
    if (!row || typeof row !== 'object') return row;
    const idx = getSignalIndexForEval(cache, row.strategyId, row.symbol);
    const sig = idx?.get(`${row.tradeDate}|${row.candleTs}|${row.signal}`);
    if (!sig) return row;
    const nextStatus = sig.status === 'REVERSAL' ? 'REVERSED' : (sig.status || row.status || 'OPEN');
    const rawExitPx = optNum(sig.exitPrice);
    const nextExitPx = rawExitPx != null && rawExitPx > 0
      ? (Number(rawExitPx.toFixed(2)) || 0)
      : row.exitPrice;
    const nextPnl = optNum(sig.pnlPct) ?? row.pnlPct;
    const nextExitTs = optNum(sig.exitTs) ?? row.exitTs;
    const nextExitTime = sig.exitTimeIst || row.exitTimeIst || '';
    const nextExitReason = sig.exitReason || row.exitReason || '';
    return {
      ...row,
      status: nextStatus,
      exitPrice: nextExitPx,
      exitTs: nextExitTs,
      exitTimeIst: nextExitTime,
      pnlPct: nextPnl,
      ...(nextExitReason ? { exitReason: nextExitReason } : {}),
    };
  });
}

/**
 * Sync today's logged Trade Book rows (and optional active strategy) against the latest live 5m candles/WS bars
 * and return the filtered Trade Book items + recomputed KPI stats.
 */
export function syncAndListIntradayTradeBook(
  sub,
  {
    strategyId = '',
    activeStrategyId = '',
    signal = '',
    status = '',
    symbol = '',
    nowDate = new Date(),
  } = {}
) {
  if (!sub || typeof sub !== 'string') {
    return { items: [], purgedCount: 0, stats: computeTradeBookStats([]) };
  }
  const { meta, cache } = getCachedIntradayEvaluation(nowDate);
  const { rows, indicatorsBySym, evalByStrategy } = cache;
  const purge = store.purgeExpiredIntradayTradeBook(nowDate, { sub });
  const validActiveStrat = typeof activeStrategyId === 'string' && isValidIntradayStrategy(activeStrategyId.trim())
    ? activeStrategyId.trim()
    : null;
  if (rows.length > 0) {
    syncUserIntradayTradeBook(sub, validActiveStrat, {
      allStrategies: false,
      includeLoggedStrategies: true,
      nowDate,
      rowsOverride: rows,
      indicatorsBySym,
      evalByStrategy,
      skipPurge: true,
      ignoreClearedWatermark: false,
    });
  }
  const tbRes = store.listIntradayTradeBook(sub, {
    strategyId,
    signal,
    status,
    symbol,
    nowDate,
    skipPurge: true,
  });
  const items = overlayLiveEvalOnTradeBookItems(tbRes.items || [], cache);
  const wsStatus = getKiteTickerStatus({ isAdmin: false });
  return {
    ...tbRes,
    items,
    purgedCount: purge.purgedCount,
    purgeHhmmIst: meta.purgeHhmmIst,
    stats: computeTradeBookStats(items),
    lastPulledAt: meta.lastPulledAt,
    wsStreaming: Boolean(wsStatus.intradayRealtimeActive),
    isMarketLive: isNseIntradayLiveNow(nowDate),
  };
}

/**
 * Summarize all 50 Nifty 50 stocks for the scanner list + return full candle & indicator series
 * for the selected symbol under the selected strategy using memoized indicators & 8-strategy benchmarks.
 * When `syncTradeBook` is false (read-only `/api/market/intraday/stock` switches), skips redundant
 * full-50 SQLite Trade Book writes and evaluates/formats ONLY the requested single stock.
 */
export function buildIntradayWorkspacePayload(
  sub,
  {
    strategyId = DEFAULT_INTRADAY_STRATEGY_ID,
    sym = '',
    nowDate = new Date(),
    syncAllStrategies = false,
    syncTradeBook = true,
  } = {}
) {
  const strategy = resolveIntradayStrategy(strategyId);
  const { meta, cache } = getCachedIntradayEvaluation(nowDate);
  const { rows, rowBySym, indicatorsBySym, marketBreadthByTs, latestBreadth, evalByStrategy, stocksByStrategy, enrichedStrategies } = cache;

  const hasSub = typeof sub === 'string' && Boolean(sub.trim());
  const purge = hasSub
    ? store.purgeExpiredIntradayTradeBook(nowDate, { sub })
    : { purgedCount: 0, ...getPurgeCutoffDate(nowDate) };
  let activeTradeDate = null;
  if (syncTradeBook && hasSub) {
    const syncRes = syncUserIntradayTradeBook(sub, strategy.id, {
      allStrategies: syncAllStrategies,
      nowDate,
      rowsOverride: rows,
      indicatorsBySym,
      evalByStrategy,
      skipPurge: true,
      ignoreClearedWatermark: syncAllStrategies,
    });
    activeTradeDate = syncRes.activeTradeDate;
  } else if (cache.latestTradeDate && cache.latestTradeDate >= purge.cutoffExclusive) {
    activeTradeDate = cache.latestTradeDate;
  }

  const tbRes = hasSub
    ? store.listIntradayTradeBook(sub, { nowDate, skipPurge: true })
    : { items: [], todayIst: purge.todayIst, hhmm: purge.hhmm };
  const requestedSym = typeof sym === 'string' ? sym.toUpperCase().trim() : '';
  const chosenRow =
    (requestedSym && rowBySym.get(requestedSym)) ||
    rowBySym.get('RELIANCE') ||
    rows[0] ||
    null;

  const stocks = stocksByStrategy.get(strategy.id) || [];
  const selectedStock = getSelectedStockPayload(chosenRow, strategy.id, cache, nowDate);
  const tbItems = overlayLiveEvalOnTradeBookItems(tbRes.items || [], cache);
  const activeStrategyEnriched = enrichedStrategies.find((s) => s.id === strategy.id) || enrichedStrategies[0];
  const wsStatus = getKiteTickerStatus({ isAdmin: false });
  const breadthSeries = cache.breadthSeries || [];

  return {
    ok: true,
    meta: {
      ...meta,
      maxDays: INTRADAY_MAX_DAYS,
      autoSettleHhmmIst: INTRADAY_AUTO_SETTLE_HHMM,
      pullIntervalSec: INTRADAY_PULL_INTERVAL_MS / 1000,
      wsReconcileSec: INTRADAY_WS_RECONCILE_MS / 1000,
      activeTradeDate,
      cutoffDay: purge.cutoffExclusive,
      isMarketLive: isNseIntradayLiveNow(nowDate),
      kiteSessionActive: isKiteSessionActive(),
      wsStreaming: Boolean(wsStatus.intradayRealtimeActive),
      latestBreadth: latestBreadth || null,
      breadthPoints: marketBreadthByTs.size,
      breadthSeries,
    },
    strategies: enrichedStrategies,
    activeStrategy: activeStrategyEnriched,
    stocks,
    selectedStock,
    tradeBook: {
      items: tbItems,
      todayIst: tbRes.todayIst,
      hhmm: tbRes.hhmm,
      purgeHhmmIst: meta.purgeHhmmIst,
      purgedCount: purge.purgedCount,
      stats: computeTradeBookStats(tbItems),
    },
  };
}

/**
 * Build a complete Post-Day Intraday Forensic Analysis for a chosen IST trading date
 * across either the user's logged Daily Trade Book or any of the 10 strategies across Nifty 50,
 * plus a 10-strategy same-day scoreboard.
 */
export function buildIntradayPostDayPayload(
  sub,
  {
    date = '',
    scope = 'AUTO',
    strategyId = DEFAULT_INTRADAY_STRATEGY_ID,
    capitalPerTrade = DEFAULT_INTRADAY_TRADE_CAPITAL,
    nowDate = new Date(),
  } = {}
) {
  const strategy = resolveIntradayStrategy(strategyId);
  const rawCap = optNum(capitalPerTrade);
  const safeCap = rawCap != null && INTRADAY_CAPITAL_PRESETS.includes(rawCap)
    ? rawCap
    : DEFAULT_INTRADAY_TRADE_CAPITAL;
  const { cache } = getCachedIntradayEvaluation(nowDate);
  const { rows, rowBySym, indicatorsBySym, marketBreadthByTs, evalByStrategy, enrichedStrategies } = cache;

  const candleDaySet = new Set();
  for (let i = 0; i < rows.length; i += 1) {
    const ds = rows[i]?.days;
    if (Array.isArray(ds)) {
      for (let j = 0; j < ds.length; j += 1) {
        if (ds[j]) candleDaySet.add(ds[j]);
      }
    }
  }
  const daySet = new Set(candleDaySet);
  const hasSub = typeof sub === 'string' && Boolean(sub.trim());
  const { cutoffExclusive, hhmm } = getPurgeCutoffDate(nowDate);
  if (cutoffExclusive) daySet.add(cutoffExclusive);
  const tbRes = hasSub
    ? store.listIntradayTradeBook(sub, { nowDate, skipPurge: true })
    : { items: [] };
  const activeTbRaw = (tbRes.items || []).filter((it) => !cutoffExclusive || !it?.tradeDate || it.tradeDate >= cutoffExclusive);
  const tbItemsAll = overlayLiveEvalOnTradeBookItems(activeTbRaw, cache);
  const tbCountByDate = new Map();
  for (let i = 0; i < tbItemsAll.length; i += 1) {
    const td = tbItemsAll[i]?.tradeDate;
    if (td) {
      daySet.add(td);
      tbCountByDate.set(td, (tbCountByDate.get(td) || 0) + 1);
    }
  }
  const availableDates = [...daySet].sort().reverse();
  const candleDates = [...candleDaySet].sort().reverse();
  const tradeBookDate = tbItemsAll[0]?.tradeDate || null;
  const tradeBookCount = tradeBookDate ? (tbCountByDate.get(tradeBookDate) || 0) : 0;

  const requestedDate = typeof date === 'string' ? date.trim() : '';
  const hasExplicitDate = Boolean(requestedDate && daySet.has(requestedDate));
  const normScope = scope === 'TRADEBOOK' || scope === 'STRATEGY' ? scope : 'AUTO';

  // Mirror the 08:30 IST Trade Book morning clearance: on default load (no explicit historical date picked),
  // keep Post-Day Analysis anchored to the active session cutoffExclusive in TRADEBOOK mode so prior-day
  // debriefs automatically clear at 08:30 IST (and on manual Clear Book) instead of falling back to yesterday's replay.
  let targetDate = '';
  if (hasExplicitDate) {
    targetDate = requestedDate;
  } else if (normScope === 'STRATEGY') {
    targetDate = candleDaySet.has(cutoffExclusive) ? cutoffExclusive : (candleDates[0] || cutoffExclusive || availableDates[0] || '');
  } else {
    targetDate = (tradeBookDate && tradeBookDate >= cutoffExclusive && tbCountByDate.get(tradeBookDate) > 0)
      ? tradeBookDate
      : (cutoffExclusive || availableDates[0] || '');
  }

  const tbForDate = targetDate ? tbItemsAll.filter((it) => it.tradeDate === targetDate) : [];
  const isCurrentSessionTarget = Boolean(cutoffExclusive && targetDate === cutoffExclusive);
  const resolvedScope = normScope === 'TRADEBOOK'
    ? 'TRADEBOOK'
    : (normScope === 'STRATEGY'
        ? 'STRATEGY'
        : (tbForDate.length > 0
            ? 'TRADEBOOK'
            : (hasExplicitDate && !isCurrentSessionTarget ? 'STRATEGY' : 'TRADEBOOK')));

  const { day: todayIst, hhmm: nowHhmm } = getIstDateAndHhmm(nowDate);
  const todayDow = new Date(`${todayIst}T12:00:00Z`).getUTCDay();
  const isTodayTradingDay = isTradingDayIso(todayIst, todayDow).ok;

  const targetHasCandles = Boolean(targetDate && candleDaySet.has(targetDate));
  const clearedForSession = Boolean(resolvedScope === 'TRADEBOOK' && tbForDate.length === 0 && isCurrentSessionTarget);
  const beforeMarketOpen = Boolean(targetDate && targetDate === todayIst && nowHhmm < INTRADAY_FIRST_BAR_HHMM);
  const morningCleared = Boolean(clearedForSession && hhmm >= INTRADAY_PURGE_HHMM && (!targetHasCandles || beforeMarketOpen));
  const lastHistoricalDate = candleDates.find((d) => !cutoffExclusive || d < cutoffExclusive) || null;

  // Post-Day Intraday Analysis for today's active NSE trading session only unlocks 30 minutes
  // after market closure (16:00 IST). Historical completed sessions remain inspectable anytime.
  const lockedUntilPostClose = Boolean(
    targetDate &&
    targetDate === todayIst &&
    isTodayTradingDay &&
    nowHhmm < INTRADAY_POST_DAY_UNLOCK_HHMM
  );

  let scopedTrades = [];
  if (!lockedUntilPostClose) {
    if (resolvedScope === 'TRADEBOOK') {
      scopedTrades = tbForDate;
    } else if (targetDate && targetHasCandles) {
      for (let i = 0; i < rows.length; i += 1) {
        const r = rows[i];
        if (!r?.candles?.length) continue;
        const ind = indicatorsBySym.get(r.sym) || null;
        const cachedEv = evalByStrategy.get(strategy.id)?.get(r.sym) || null;
        const entries = buildTradeBookEntriesForDay(
          r.sym,
          r.candles,
          strategy.id,
          targetDate,
          ind,
          cachedEv,
          marketBreadthByTs,
          { nowDate }
        );
        for (let j = 0; j < entries.length; j += 1) scopedTrades.push(entries[j]);
      }
    }
  }

  // Same-session 10-strategy comparison scoreboard (zero extra indicator work; reuses evalByStrategy)
  const strategyScoreboard = [];
  if (!lockedUntilPostClose && targetDate && targetHasCandles) {
    for (let si = 0; si < enrichedStrategies.length; si += 1) {
      const s = enrichedStrategies[si];
      let tradesCnt = 0;
      let netWins = 0;
      let grossInr = 0;
      let chargesInr = 0;
      let netInr = 0;
      let winSum = 0;
      let lossSum = 0;
      for (let ri = 0; ri < rows.length; ri += 1) {
        const r = rows[ri];
        const cachedEv = evalByStrategy.get(s.id)?.get(r.sym) || null;
        if (!cachedEv?.signals?.length) continue;
        const entries = buildTradeBookEntriesForDay(
          r.sym,
          r.candles,
          s.id,
          targetDate,
          indicatorsBySym.get(r.sym) || null,
          cachedEv,
          marketBreadthByTs,
          { nowDate }
        );
        for (let k = 0; k < entries.length; k += 1) {
          const c = computeIntradayTradeCosts(entries[k], { capitalPerTrade: safeCap });
          if (!c) continue;
          tradesCnt += 1;
          grossInr += c.grossPnlInr;
          chargesInr += c.totalCharges;
          netInr += c.netPnlInr;
          if (c.netPnlInr > 0) { netWins += 1; winSum += c.netPnlInr; }
          else lossSum += Math.abs(c.netPnlInr);
        }
      }
      strategyScoreboard.push({
        id: s.id,
        shortName: s.shortName,
        name: s.name,
        category: s.category,
        trades: tradesCnt,
        netWins,
        winRatePct: tradesCnt ? (Number(((netWins / tradesCnt) * 100).toFixed(1)) || 0) : null,
        grossPnlInr: Number(grossInr.toFixed(2)) || 0,
        totalChargesInr: Number(chargesInr.toFixed(2)) || 0,
        netPnlInr: Number(netInr.toFixed(2)) || 0,
        netProfitFactor: lossSum > 0 ? (Number((winSum / lossSum).toFixed(2)) || 0) : (winSum > 0 ? 99 : null),
      });
    }
    strategyScoreboard.sort((a, b) => b.netPnlInr - a.netPnlInr);
  }

  const analysis = buildIntradayPostDayAnalysis({
    tradeDate: targetDate,
    trades: scopedTrades,
    rowBySym: lockedUntilPostClose ? new Map() : rowBySym,
    marketBreadthByTs: lockedUntilPostClose ? new Map() : marketBreadthByTs,
    capitalPerTrade: safeCap,
    scope: resolvedScope,
    strategyId: strategy.id,
    strategyName: strategy.name,
  });

  return {
    ok: true,
    availableDates: availableDates.map((d) => ({
      date: d,
      tradeBookCount: tbCountByDate.get(d) || 0,
      isCurrentSession: Boolean(cutoffExclusive && d === cutoffExclusive),
      hasCandles: candleDaySet.has(d),
    })),
    tradeBookDate,
    tradeBookCount,
    cutoffDay: cutoffExclusive || null,
    purgeHhmmIst: INTRADAY_PURGE_HHMM,
    unlockHhmmIst: INTRADAY_POST_DAY_UNLOCK_HHMM,
    lockedUntilPostClose,
    currentIstHhmm: nowHhmm,
    morningCleared,
    clearedForSession,
    lastHistoricalDate,
    strategyScoreboard,
    analysis,
  };
}
