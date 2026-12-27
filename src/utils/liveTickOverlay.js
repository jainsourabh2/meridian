import {
  INTRADAY_BAR_SEC,
  INTRADAY_CLOSE_TICK_HHMM,
  INTRADAY_FIRST_BAR_HHMM,
  INTRADAY_LAST_BAR_HHMM,
  INTRADAY_MAX_DAYS,
} from './intradayConstants.js';
import {
  computeIntradayIndicators,
  evaluateIntradayStrategy,
  formatIstParts,
  pruneCandlesToMaxDays,
} from './intradayStrategies.js';
import { isUsHolding } from './format.js';
import { recomputePortfolioAggregates } from './portfolioScope.js';
import { optNum } from './safePrimitives.js';

function posNum(v, fb) {
  const n = optNum(v);
  return n != null && n > 0 ? n : fb;
}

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

function resolveTickTimeMs(tick) {
  const rawTs = optNum(tick?.ts);
  if (rawTs != null && rawTs > 0) {
    return rawTs > 1e12 ? rawTs : rawTs * 1000;
  }
  const exTs = optNum(tick?.exchangeTs);
  if (exTs != null && exTs >= 946_684_800 && exTs <= 4_102_444_800) return exTs * 1000;
  return null;
}

function isTickStaleAgainstBase(tick, baseUpdatedAtMs) {
  if (!Number.isFinite(baseUpdatedAtMs) || baseUpdatedAtMs <= 0) return false;
  const tickMs = resolveTickTimeMs(tick);
  // Allow a small 5-second clock skew tolerance; skip ticks strictly older than the REST snapshot
  return tickMs != null && tickMs + 5_000 < baseUpdatedAtMs;
}

function buildBreadthMapFromMeta(meta, lastBarTs) {
  const series = Array.isArray(meta?.breadthSeries) ? meta.breadthSeries : null;
  if (!series || !series.length) return null;
  const map = new Map();
  for (let i = 0; i < series.length; i += 1) {
    const entry = series[i];
    if (!Array.isArray(entry) || entry.length < 2) continue;
    const ts = optNum(entry[0]);
    if (ts == null) continue;
    map.set(ts, {
      aboveVwapPct: optNum(entry[1]) ?? 50,
      niftyGapPct: optNum(entry[2]) ?? 0,
      nifty15mMomPct: optNum(entry[3]) ?? 0,
    });
  }
  if (meta?.latestBreadth && lastBarTs && !map.has(lastBarTs)) {
    map.set(lastBarTs, meta.latestBreadth);
  }
  return map.size > 0 ? map : null;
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
 * Skips ticks older than portfolio.pricesUpdatedAt so stale WS snapshots never overwrite newer REST refreshes.
 */
export function applyLiveTicksToPortfolio(portfolio, liveTicks) {
  if (!portfolio || !Array.isArray(portfolio.holdings) || !portfolio.holdings.length) return portfolio;
  if (!liveTicks || typeof liveTicks !== 'object') return portfolio;
  const tickKeys = Object.keys(liveTicks);
  if (!tickKeys.length) return portfolio;
  const baseUpdatedAtMs = Date.parse(portfolio.pricesUpdatedAt || '');

  let changed = false;
  const nextHoldings = portfolio.holdings.map((h) => {
    if (!h || isUsHolding(h)) return h;
    const sym = String(h.sym || '').trim().toUpperCase().replace(/\.(?:IN|NS|BO)$/i, '');
    const tick = Object.hasOwn(liveTicks, sym) ? liveTicks[sym] : null;
    if (!tick || isTickStaleAgainstBase(tick, baseUpdatedAtMs)) return h;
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
 * Compares tick timestamps against each item's actual quote timestamp (fetchedAt / pricesUpdatedAt),
 * NOT watchlist.updatedAt (which changes on target/note metadata edits without refreshing quotes).
 */
export function applyLiveTicksToWatchlist(watchlist, liveTicks, { pricesUpdatedAt = '' } = {}) {
  if (!watchlist || !Array.isArray(watchlist.items) || !watchlist.items.length) return watchlist;
  if (!liveTicks || typeof liveTicks !== 'object' || !Object.keys(liveTicks).length) return watchlist;
  const globalQuoteMs = Date.parse(pricesUpdatedAt || '') || 0;

  let changed = false;
  const items = watchlist.items.map((w) => {
    if (!w || w.status !== 'ready' || isUsHolding(w)) return w;
    const sym = String(w.sym || '').trim().toUpperCase().replace(/\.(?:IN|NS|BO)$/i, '');
    const tick = Object.hasOwn(liveTicks, sym) ? liveTicks[sym] : null;
    const itemQuoteMs = Math.max(Date.parse(w.fetchedAt || '') || 0, globalQuoteMs);
    if (!tick || isTickStaleAgainstBase(tick, itemQuoteMs)) return w;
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
 * Strictly folds live ticks into the single active 5m NSE bucket (`09:15–15:25 IST`) with zero interim bars,
 * guards against non-positive bar prices, preserves full 15D breadth history, and prunes to `INTRADAY_MAX_DAYS`.
 */
export function applyLiveTicksToIntraday(data, liveTicks, { isNseOpen = false, strategyId = null, nowMs = Date.now() } = {}) {
  if (!data || !liveTicks || typeof liveTicks !== 'object' || !Object.keys(liveTicks).length) return data;
  const baseUpdatedAtMs = Date.parse(data.meta?.lastPulledAt || '');

  let stocksChanged = false;
  let nextStocks = Array.isArray(data.stocks)
    ? data.stocks.map((s) => {
        if (!s?.sym) return s;
        const sym = String(s.sym).trim().toUpperCase().replace(/\.(?:IN|NS|BO)$/i, '');
        const tick = Object.hasOwn(liveTicks, sym) ? liveTicks[sym] : null;
        if (!tick || isTickStaleAgainstBase(tick, baseUpdatedAtMs)) return s;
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
    const ltp = !isTickStaleAgainstBase(tick, baseUpdatedAtMs) ? optNum(tick?.ltp) : null;
    if (ltp != null && ltp > 0) {
      const prevClose = optNum(nextSelected.prevClose) || optNum(tick?.close) || 0;
      const dayChg = prevClose > 0 ? (Number((ltp - prevClose).toFixed(2)) || 0) : (optNum(tick?.dayChg) ?? nextSelected.dayChg);
      const dayPct = prevClose > 0 ? (Number(((dayChg / prevClose) * 100).toFixed(2)) || 0) : (optNum(tick?.dayPct) ?? nextSelected.dayPct);
      let nextCandles = nextSelected.candles;
      let nextDays = nextSelected.days;

      const srvBar = tick?.bar && typeof tick.bar === 'object' ? tick.bar : null;
      const barO = posNum(srvBar?.o, ltp);
      const barH = posNum(srvBar?.h, ltp);
      const barL = posNum(srvBar?.l, ltp);
      const barC = posNum(srvBar?.c, ltp);
      const barV = optNum(srvBar?.v);

      let nextSessOpen = nextSelected.sessionOpen;
      let nextSessHigh = nextSelected.sessionHigh;
      let nextSessLow = nextSelected.sessionLow;
      let rolledNewDay = false;

      // Update the single forming 5-minute candle in place during NSE live hours
      if (isNseOpen && Array.isArray(nextCandles) && nextCandles.length > 0) {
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
          if (bucketTs === lastTs) {
            const prevH = posNum(last.h, barC);
            const prevL = posNum(last.l, barC);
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
            rolledNewDay = Boolean(parts.istDate && parts.istDate !== last.istDate);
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
            const combined = [...nextCandles, appended];
            if (rolledNewDay || !Array.isArray(nextDays) || !nextDays.length || nextDays[nextDays.length - 1] !== parts.istDate) {
              const pruned = pruneCandlesToMaxDays(combined, INTRADAY_MAX_DAYS);
              nextCandles = pruned.candles;
              nextDays = pruned.days;
            } else {
              nextCandles = combined;
            }
            if (rolledNewDay) {
              nextSessOpen = appended.o;
              nextSessHigh = appended.h;
              nextSessLow = appended.l;
            }
          }
          if (!rolledNewDay && bucketTs >= lastTs) {
            const curHi = posNum(nextSessHigh, null);
            const curLo = posNum(nextSessLow, null);
            if (curHi != null) nextSessHigh = Math.max(curHi, ltp, barH);
            if (curLo != null) nextSessLow = Math.min(curLo, ltp, barL);
          }
        }
      }

      // Re-evaluate active intraday strategy live whenever WebSocket updates or rolls over the 5m candle
      let nextEval = nextSelected.strategyEval;
      if (nextCandles !== nextSelected.candles && nextSelected.strategyEval) {
        const effStratId = strategyId || nextSelected.strategyEval?.strategy?.id || data.activeStrategy?.id;
        if (effStratId && Array.isArray(nextCandles) && nextCandles.length >= 2) {
          const ind = computeIntradayIndicators(nextCandles);
          const lastBar = nextCandles[nextCandles.length - 1];
          const fullBreadthMap = buildBreadthMapFromMeta(data.meta, lastBar?.ts);
          const overlays = {
            vwap: roundArr(ind.vwap, 2),
            ema9: roundArr(ind.ema9, 2),
            ema21: roundArr(ind.ema21, 2),
            ema200: roundArr(ind.ema200 || [], 2),
            dailyEma5: roundArr(ind.dailyEma5 || [], 2),
            cprTc: roundArr(ind.cprTc || [], 2),
            cprBc: roundArr(ind.cprBc || [], 2),
            stLine: roundArr(ind.stLine, 2),
            stDir: ind.stDir,
            bbUp: roundArr(ind.bbUp, 2),
            bbMid: roundArr(ind.bbMid, 2),
            bbLo: roundArr(ind.bbLo, 2),
            orbHigh: roundArr(ind.orbHigh, 2),
            orbLow: roundArr(ind.orbLow, 2),
            prevDayClose: roundArr(ind.prevDayClose || [], 2),
            rsi14: roundArr(ind.rsi14, 1),
          };
          if (fullBreadthMap) {
            const ev = evaluateIntradayStrategy(nextCandles, effStratId, ind, fullBreadthMap, { nowDate: new Date(nowMs) });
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
              overlays,
            };
            // Reflect live re-evaluated signal bias on the selected stock row in the Nifty 50 scanner
            if (Array.isArray(nextStocks)) {
              const idx = nextStocks.findIndex(
                (s) => String(s?.sym || '').trim().toUpperCase().replace(/\.(?:IN|NS|BO)$/i, '') === selSym
              );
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
          } else {
            // Preserve server-computed 15D historical signals when per-bar breadth series is absent;
            // remap signal indices if day-rollover pruning shifted candles, and refresh overlays & full live snapshot.
            const li = nextCandles.length - 1;
            const prevSnap = nextSelected.strategyEval.latestSnapshot || {};
            const roundOpt = (v, dp = 2) => (v != null && Number.isFinite(v) ? (Number(v.toFixed(dp)) || 0) : null);
            let remappedFields = {};
            if (nextCandles[0]?.ts !== nextSelected.candles?.[0]?.ts) {
              const tsToIdx = new Map();
              for (let k = 0; k < nextCandles.length; k += 1) {
                if (nextCandles[k]?.ts != null) tsToIdx.set(nextCandles[k].ts, k);
              }
              const remapSig = (s) => {
                if (!s || !tsToIdx.has(s.ts)) return null;
                const mappedIdx = tsToIdx.get(s.ts);
                const mappedExitIdx = s.exitTs != null && tsToIdx.has(s.exitTs) ? tsToIdx.get(s.exitTs) : null;
                return {
                  ...s,
                  idx: mappedIdx,
                  ...(s.exitIdx !== undefined || mappedExitIdx != null ? { exitIdx: mappedExitIdx } : {}),
                };
              };
              const nextSigs = Array.isArray(nextSelected.strategyEval.signals)
                ? nextSelected.strategyEval.signals.map(remapSig).filter(Boolean)
                : nextSelected.strategyEval.signals;
              const nextTodaySigs = Array.isArray(nextSelected.strategyEval.todaySignals)
                ? nextSelected.strategyEval.todaySignals.map(remapSig).filter(Boolean)
                : nextSelected.strategyEval.todaySignals;
              remappedFields = {
                signals: nextSigs,
                todaySignals: nextTodaySigs,
                latestSignal: remapSig(nextSelected.strategyEval.latestSignal) || (Array.isArray(nextSigs) ? nextSigs[nextSigs.length - 1] || null : null),
                latestTodaySignal: remapSig(nextSelected.strategyEval.latestTodaySignal) || (Array.isArray(nextTodaySigs) ? nextTodaySigs[nextTodaySigs.length - 1] || null : null),
              };
            }
            nextEval = {
              ...nextSelected.strategyEval,
              ...remappedFields,
              latestSnapshot: {
                ...prevSnap,
                ts: lastBar.ts,
                istDate: lastBar.istDate,
                istTime: lastBar.istTime,
                open: lastBar.o,
                high: lastBar.h,
                low: lastBar.l,
                close: lastBar.c,
                volume: lastBar.v ?? prevSnap.volume ?? 0,
                vwap: roundOpt(ind.vwap[li], 2) ?? prevSnap.vwap ?? null,
                ema9: roundOpt(ind.ema9[li], 2) ?? prevSnap.ema9 ?? null,
                ema21: roundOpt(ind.ema21[li], 2) ?? prevSnap.ema21 ?? null,
                ema200: roundOpt(ind.ema200?.[li], 2) ?? prevSnap.ema200 ?? null,
                rsi14: roundOpt(ind.rsi14[li], 1) ?? prevSnap.rsi14 ?? null,
                stDir: ind.stDir[li] ?? prevSnap.stDir ?? 0,
              },
              overlays,
            };
          }
        }
      }

      if (
        ltp !== nextSelected.ltp ||
        nextSessOpen !== nextSelected.sessionOpen ||
        nextSessHigh !== nextSelected.sessionHigh ||
        nextSessLow !== nextSelected.sessionLow ||
        nextCandles !== nextSelected.candles ||
        nextEval !== nextSelected.strategyEval
      ) {
        nextSelected = {
          ...nextSelected,
          ltp,
          dayChg,
          dayPct,
          sessionOpen: nextSessOpen,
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
