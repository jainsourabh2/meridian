import {
  INTRADAY_BAR_SEC,
  INTRADAY_CLOSE_TICK_HHMM,
  INTRADAY_FIRST_BAR_HHMM,
  INTRADAY_LAST_BAR_HHMM,
} from './intradayConstants.js';
import {
  computeIntradayIndicators,
  evaluateIntradayStrategy,
  formatIstParts,
} from './intradayStrategies.js';
import { isUsHolding } from './format.js';
import { recomputePortfolioAggregates } from './portfolioScope.js';
import { optNum } from './safePrimitives.js';

function resolveTickClose(tick, fallbackClose, ltp) {
  const tc = optNum(tick?.close);
  if (tc != null && tc > 0) return tc;
  const fc = optNum(fallbackClose);
  return fc != null && fc > 0 ? fc : ltp;
}

function resolveTickEpochSec(tick, nowMs) {
  const exTs = optNum(tick?.exchangeTs);
  if (exTs != null && exTs >= 946_684_800 && exTs <= 4_102_444_800) return Math.floor(exTs);
  const rawTs = optNum(tick?.ts);
  if (rawTs != null && rawTs > 0) {
    const sec = rawTs > 1e12 ? Math.floor(rawTs / 1000) : Math.floor(rawTs);
    if (sec >= 946_684_800 && sec <= 4_102_444_800) return sec;
  }
  return Math.floor(nowMs / 1000);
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

/**
 * Overlay live Kite WebSocket ticks onto Indian holdings and recompute portfolio summary + sector totals.
 * Returns the original portfolio reference unchanged when no Indian holding matches liveTicks.
 */
export function applyLiveTicksToPortfolio(portfolio, liveTicks) {
  if (!portfolio || !Array.isArray(portfolio.holdings) || !portfolio.holdings.length) return portfolio;
  if (!liveTicks || typeof liveTicks !== 'object') return portfolio;
  const tickKeys = Object.keys(liveTicks);
  if (!tickKeys.length) return portfolio;

  let changed = false;
  const nextHoldings = portfolio.holdings.map((h) => {
    if (!h || isUsHolding(h)) return h;
    const sym = String(h.sym || '').trim().toUpperCase().replace(/\.(?:IN|NS|BO)$/i, '');
    const tick = Object.hasOwn(liveTicks, sym) ? liveTicks[sym] : null;
    const ltp = optNum(tick?.ltp);
    if (ltp == null || ltp <= 0) return h;
    const close = resolveTickClose(tick, h.close, ltp);
    if (ltp === h.ltp && close === h.close) return h;
    changed = true;
    const qty = optNum(h.qty) ?? 0;
    const inv = optNum(h.inv) ?? 0;
    const cur = Number((ltp * qty).toFixed(2)) || 0;
    const pnl = Number((cur - inv).toFixed(2)) || 0;
    const pnlPct = inv > 0 ? (Number(((pnl / inv) * 100).toFixed(2)) || 0) : 0;
    const dayChg = close > 0 ? (Number(((ltp - close) * qty).toFixed(2)) || 0) : (optNum(h.dayChg) ?? 0);
    const dayPct = close > 0 ? (Number((((ltp - close) / close) * 100).toFixed(2)) || 0) : (optNum(h.dayPct) ?? 0);
    return {
      ...h,
      ltp,
      close,
      cur,
      pnl,
      pnlPct,
      dayChg,
      dayPct,
      isLoser: pnl < 0,
    };
  });

  if (!changed) return portfolio;
  return recomputePortfolioAggregates(nextHoldings, portfolio, 'ALL');
}

/**
 * Overlay live Kite WebSocket ticks onto ready Indian watchlist items.
 */
export function applyLiveTicksToWatchlist(watchlist, liveTicks) {
  if (!watchlist || !Array.isArray(watchlist.items) || !watchlist.items.length) return watchlist;
  if (!liveTicks || typeof liveTicks !== 'object' || !Object.keys(liveTicks).length) return watchlist;

  let changed = false;
  const items = watchlist.items.map((w) => {
    if (!w || w.status !== 'ready' || isUsHolding(w)) return w;
    const sym = String(w.sym || '').trim().toUpperCase().replace(/\.(?:IN|NS|BO)$/i, '');
    const tick = Object.hasOwn(liveTicks, sym) ? liveTicks[sym] : null;
    const ltp = optNum(tick?.ltp);
    if (ltp == null || ltp <= 0) return w;
    const close = resolveTickClose(tick, w.close, ltp);
    if (ltp === w.ltp && close === w.close) return w;
    changed = true;
    const dayChg = close > 0 ? (Number((ltp - close).toFixed(2)) || 0) : (optNum(w.dayChg) ?? 0);
    const dayPct = close > 0 ? (Number((((ltp - close) / close) * 100).toFixed(2)) || 0) : (optNum(w.dayPct) ?? 0);
    return { ...w, ltp, close, dayChg, dayPct };
  });

  return changed ? { ...watchlist, items } : watchlist;
}

/**
 * Overlay live Kite WebSocket ticks onto the Intraday Nifty 50 scanner, active 5-minute candle,
 * and live strategy evaluation (recomputing indicators, overlays, signals, and MTM in real time).
 * Strictly folds live ticks into the single active 5m NSE bucket (`09:15–15:25 IST`) with zero interim bars.
 */
export function applyLiveTicksToIntraday(data, liveTicks, { isNseOpen = false, strategyId = null, nowMs = Date.now() } = {}) {
  if (!data || !liveTicks || typeof liveTicks !== 'object' || !Object.keys(liveTicks).length) return data;

  let stocksChanged = false;
  let nextStocks = Array.isArray(data.stocks)
    ? data.stocks.map((s) => {
        if (!s?.sym) return s;
        const sym = String(s.sym).trim().toUpperCase().replace(/\.(?:IN|NS|BO)$/i, '');
        const tick = Object.hasOwn(liveTicks, sym) ? liveTicks[sym] : null;
        const ltp = optNum(tick?.ltp);
        if (ltp == null || ltp <= 0 || ltp === s.ltp) return s;
        stocksChanged = true;
        const prevClose = optNum(s.prevClose) || optNum(tick?.close) || 0;
        const dayChg = prevClose > 0 ? (Number((ltp - prevClose).toFixed(2)) || 0) : (optNum(tick?.dayChg) ?? s.dayChg);
        const dayPct = prevClose > 0 ? (Number(((dayChg / prevClose) * 100).toFixed(2)) || 0) : (optNum(tick?.dayPct) ?? s.dayPct);
        return { ...s, ltp, dayChg, dayPct };
      })
    : data.stocks;

  let nextSelected = data.selectedStock;
  const selSym = nextSelected?.sym ? String(nextSelected.sym).trim().toUpperCase().replace(/\.(?:IN|NS|BO)$/i, '') : '';
  if (selSym && Object.hasOwn(liveTicks, selSym)) {
    const tick = liveTicks[selSym];
    const ltp = optNum(tick?.ltp);
    if (ltp != null && ltp > 0) {
      const prevClose = optNum(nextSelected.prevClose) || optNum(tick?.close) || 0;
      const dayChg = prevClose > 0 ? (Number((ltp - prevClose).toFixed(2)) || 0) : (optNum(tick?.dayChg) ?? nextSelected.dayChg);
      const dayPct = prevClose > 0 ? (Number(((dayChg / prevClose) * 100).toFixed(2)) || 0) : (optNum(tick?.dayPct) ?? nextSelected.dayPct);
      let nextCandles = nextSelected.candles;
      let nextDays = nextSelected.days;

      // Update the single forming 5-minute candle in place during NSE live hours
      if (isNseOpen && Array.isArray(nextCandles) && nextCandles.length > 0) {
        const srvBar = tick?.bar && typeof tick.bar === 'object' ? tick.bar : null;
        const rawSec = srvBar && optNum(srvBar.ts) != null ? Math.floor(optNum(srvBar.ts)) : resolveTickEpochSec(tick, nowMs);
        const rawParts = formatIstParts(rawSec);
        let bucketTs = Math.floor(rawSec / INTRADAY_BAR_SEC) * INTRADAY_BAR_SEC;
        if (rawParts.istTime === INTRADAY_CLOSE_TICK_HHMM) bucketTs -= INTRADAY_BAR_SEC;
        const parts = formatIstParts(bucketTs);
        const last = nextCandles[nextCandles.length - 1];
        const lastTs = optNum(last?.ts);
        if (
          last &&
          lastTs != null &&
          parts.istDate &&
          parts.istDate >= last.istDate &&
          parts.istTime >= INTRADAY_FIRST_BAR_HHMM &&
          parts.istTime <= INTRADAY_LAST_BAR_HHMM
        ) {
          const barO = optNum(srvBar?.o) ?? ltp;
          const barH = optNum(srvBar?.h) ?? ltp;
          const barL = optNum(srvBar?.l) ?? ltp;
          const barC = optNum(srvBar?.c) ?? ltp;
          const barV = optNum(srvBar?.v);
          if (bucketTs === lastTs) {
            const prevH = optNum(last.h) ?? barC;
            const prevL = optNum(last.l) ?? barC;
            const prevV = optNum(last.v) ?? 0;
            const nextH = Math.max(prevH, barH, barC);
            const nextL = Math.min(prevL, barL, barC);
            const nextV = barV != null && barV >= prevV ? Math.round(barV) : prevV;
            if (nextH !== last.h || nextL !== last.l || barC !== last.c || nextV !== prevV) {
              nextCandles = nextCandles.slice();
              nextCandles[nextCandles.length - 1] = {
                ...last,
                h: nextH,
                l: nextL,
                c: barC,
                v: nextV,
              };
            }
          } else if (bucketTs > lastTs && (parts.istDate === last.istDate ? bucketTs - lastTs <= INTRADAY_BAR_SEC * 2 : true)) {
            const appended = {
              ts: bucketTs,
              istDate: parts.istDate,
              istTime: parts.istTime,
              o: barO,
              h: Math.max(barO, barH, barL, barC),
              l: Math.min(barO, barH, barL, barC),
              c: barC,
              v: barV != null && barV >= 0 ? Math.round(barV) : 0,
            };
            nextCandles = [...nextCandles, appended];
            if (Array.isArray(nextDays) && (!nextDays.length || nextDays[nextDays.length - 1] !== parts.istDate)) {
              nextDays = [...nextDays, parts.istDate];
            }
          }
        }
      }

      // Re-evaluate active intraday strategy live whenever WebSocket updates or rolls over the 5m candle
      let nextEval = nextSelected.strategyEval;
      let nextSessHigh = nextSelected.sessionHigh;
      let nextSessLow = nextSelected.sessionLow;
      if (nextCandles !== nextSelected.candles && nextSelected.strategyEval) {
        const effStratId = strategyId || nextSelected.strategyEval?.strategy?.id || data.activeStrategy?.id;
        if (effStratId && Array.isArray(nextCandles) && nextCandles.length >= 2) {
          const ind = computeIntradayIndicators(nextCandles);
          const lastBar = nextCandles[nextCandles.length - 1];
          // Provide live breadth context for the active bar if server supplied latestBreadth
          let liveBreadthMap = null;
          if (data.meta?.latestBreadth && lastBar?.ts) {
            liveBreadthMap = new Map([[lastBar.ts, data.meta.latestBreadth]]);
          }
          const ev = evaluateIntradayStrategy(nextCandles, effStratId, ind, liveBreadthMap, { nowDate: new Date() });
          nextEval = {
            strategy: ev.strategy,
            signals: ev.signals,
            todaySignals: ev.todaySignals,
            latestSignal: ev.latestSignal,
            latestTodaySignal: ev.latestTodaySignal,
            activePosition: ev.activePosition,
            sessionBias: ev.sessionBias,
            activeEntry: ev.activeEntry,
            latestSnapshot: ev.latestSnapshot,
            stats: ev.stats,
            overlays: {
              vwap: roundArr(ev.indicators.vwap, 2),
              ema9: roundArr(ev.indicators.ema9, 2),
              ema21: roundArr(ev.indicators.ema21, 2),
              ema200: roundArr(ev.indicators.ema200 || [], 2),
              dailyEma5: roundArr(ev.indicators.dailyEma5 || [], 2),
              cprTc: roundArr(ev.indicators.cprTc || [], 2),
              cprBc: roundArr(ev.indicators.cprBc || [], 2),
              stLine: roundArr(ev.indicators.stLine, 2),
              stDir: ev.indicators.stDir,
              bbUp: roundArr(ev.indicators.bbUp, 2),
              bbMid: roundArr(ev.indicators.bbMid, 2),
              bbLo: roundArr(ev.indicators.bbLo, 2),
              orbHigh: roundArr(ev.indicators.orbHigh, 2),
              orbLow: roundArr(ev.indicators.orbLow, 2),
              prevDayClose: roundArr(ev.indicators.prevDayClose || [], 2),
              rsi14: roundArr(ev.indicators.rsi14, 1),
            },
          };
          if (optNum(nextSessHigh) != null) nextSessHigh = Math.max(nextSessHigh, ltp);
          if (optNum(nextSessLow) != null) nextSessLow = Math.min(nextSessLow, ltp);
          // Reflect live re-evaluated signal bias on the selected stock row in the Nifty 50 scanner
          if (Array.isArray(nextStocks)) {
            const idx = nextStocks.findIndex((s) => String(s?.sym || '').trim().toUpperCase() === selSym);
            if (idx >= 0) {
              if (!stocksChanged) nextStocks = nextStocks.slice();
              stocksChanged = true;
              nextStocks[idx] = {
                ...nextStocks[idx],
                activePosition: ev.activePosition,
                sessionBias: ev.sessionBias,
                activeEntry: ev.activeEntry,
                latestSignal: ev.latestSignal,
                latestTodaySignal: ev.latestTodaySignal,
                todaySignalCount: ev.stats.todayCount,
                vwap: ev.latestSnapshot?.vwap ?? nextStocks[idx].vwap,
                rsi14: ev.latestSnapshot?.rsi14 ?? nextStocks[idx].rsi14,
              };
            }
          }
        }
      }

      if (ltp !== nextSelected.ltp || nextCandles !== nextSelected.candles || nextEval !== nextSelected.strategyEval) {
        nextSelected = {
          ...nextSelected,
          ltp,
          dayChg,
          dayPct,
          sessionHigh: nextSessHigh,
          sessionLow: nextSessLow,
          days: nextDays,
          candles: nextCandles,
          strategyEval: nextEval,
        };
      }
    }
  }

  if (!stocksChanged && nextSelected === data.selectedStock) return data;
  return {
    ...data,
    stocks: nextStocks,
    selectedStock: nextSelected,
  };
}
