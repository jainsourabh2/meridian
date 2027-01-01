import {
  INTRADAY_AUTO_SETTLE_HHMM,
  INTRADAY_BAR_SEC,
  INTRADAY_CLOSE_TICK_HHMM,
  INTRADAY_FIRST_BAR_HHMM,
  INTRADAY_LAST_BAR_HHMM,
  INTRADAY_MAX_DAYS,
  calcIntradayPnlPct,
  computeTradeBookStats,
  formatIntradayExitReason,
  round2ZeroSafe,
} from './intradayConstants.js';
import { formatIstHhmmssFromSec, getPurgeCutoffDate } from './intradayIndicators.js';
import {
  computeIntradayIndicators,
  evaluateIntradayStrategy,
  formatIstParts,
  getIstDateAndHhmm,
  pruneCandlesToMaxDays,
} from './intradayStrategies.js';
import {
  isTickStaleAgainstBase,
  posNum,
  resolveTickEpochSec,
  resolveTickTimeMs,
} from './portfolioLiveOverlay.js';
import { optNum } from './safePrimitives.js';

function buildBreadthMapFromMeta(meta, lastBarTs, lastBarDate = '') {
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
  const lb = meta?.latestBreadth;
  const lbMatchesDay = Boolean(
    lb && lb.isCurrentSession !== false && (!lastBarDate || !lb.day || lb.day === lastBarDate)
  );
  if (lbMatchesDay && lastBarTs && !map.has(lastBarTs)) {
    map.set(lastBarTs, lb);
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

function makeSettledTradeRow(row, status, exitPrice, exitTimeIst, entryPx, { exitTs, closeTag = '' } = {}) {
  const fillPx = round2ZeroSafe(exitPrice);
  const pnlPct = calcIntradayPnlPct(row.signal, entryPx, fillPx);
  return {
    ...row,
    status,
    exitPrice: fillPx,
    ...(exitTs !== undefined ? { exitTs } : {}),
    exitTimeIst,
    pnlPct,
    exitReason: formatIntradayExitReason(status, fillPx, exitTimeIst, pnlPct, closeTag),
    liveUpdated: true,
  };
}

/**
 * Overlay live Kite WebSocket ticks onto the Daily Intraday Signal Trade Book across ALL 50 Nifty 50 stocks
 * and ALL logged strategies:
 * - Updates live mark-to-market `exitPrice`, `exitTimeIst`, and `pnlPct` for every `OPEN` row in real time.
 * - Immediately settles `OPEN` rows on live Stop-Loss breach (checked conservatively before Target),
 *   Target Hit, or 15:20 IST (10m pre-close) auto-settlement at current price irrespective of P&L.
 * - Syncs authoritative live strategy re-evaluation (including `TRAIL` / `REVERSED` exits) for the active chart stock.
 * - Recomputes `tradeBook.stats` live whenever any row changes, while leaving already-settled rows untouched.
 */
export function applyLiveTicksToTradeBook(
  tradeBook,
  liveTicks,
  {
    isNseOpen = false,
    nowMs = Date.now(),
    baseUpdatedAtMs = NaN,
    liveSelectedEval = null,
    selectedSym = '',
    activeStrategyId = '',
  } = {}
) {
  if (!tradeBook || !Array.isArray(tradeBook.items) || !tradeBook.items.length) return tradeBook;
  const hasTicks = Boolean(liveTicks && typeof liveTicks === 'object' && Object.keys(liveTicks).length);
  const nowParts = getIstDateAndHhmm(new Date(nowMs));
  const cleanSelSym = selectedSym ? String(selectedSym).trim().toUpperCase().replace(/\.(?:IN|NS|BO)$/i, '') : '';

  let selectedSigMap = null;
  if (liveSelectedEval && Array.isArray(liveSelectedEval.signals) && cleanSelSym && activeStrategyId) {
    selectedSigMap = new Map();
    for (let i = 0; i < liveSelectedEval.signals.length; i += 1) {
      const s = liveSelectedEval.signals[i];
      if (s && s.ts != null && s.signal) {
        selectedSigMap.set(`${s.ts}|${s.signal}`, s);
      }
    }
  }

  let changed = false;
  const nextItems = tradeBook.items.map((row) => {
    if (!row || typeof row !== 'object') return row;
    const sym = String(row.symbol || '').trim().toUpperCase().replace(/\.(?:IN|NS|BO)$/i, '');
    let cur = row;

    // 1. Apply authoritative live causal evaluation for the currently selected chart stock + active strategy
    if (selectedSigMap && sym === cleanSelSym && row.strategyId === activeStrategyId) {
      const liveSig = selectedSigMap.get(`${row.candleTs}|${row.signal}`);
      if (liveSig) {
        const nextStatus = liveSig.status === 'REVERSAL' ? 'REVERSED' : (liveSig.status || cur.status || 'OPEN');
        const nextExitPx = posNum(liveSig.exitPrice, cur.exitPrice);
        const nextExitTs = optNum(liveSig.exitTs) ?? cur.exitTs;
        const nextExitTime = liveSig.exitTimeIst || cur.exitTimeIst || '';
        const nextPnl = optNum(liveSig.pnlPct) ?? cur.pnlPct;
        const nextExitReason = liveSig.exitReason || cur.exitReason || '';
        if (
          nextStatus !== cur.status ||
          nextExitPx !== optNum(cur.exitPrice) ||
          nextExitTime !== (cur.exitTimeIst || '') ||
          nextPnl !== optNum(cur.pnlPct) ||
          nextExitReason !== (cur.exitReason || '')
        ) {
          changed = true;
          cur = {
            ...cur,
            status: nextStatus,
            exitPrice: nextExitPx,
            exitTs: nextExitTs,
            exitTimeIst: nextExitTime,
            pnlPct: nextPnl,
            ...(nextExitReason ? { exitReason: nextExitReason } : {}),
            liveUpdated: true,
          };
        }
        // Authoritative causal strategy evaluation already governs this selected stock + strategy row
        return cur;
      }
    }

    // 2. Settled rows remain immutable once closed
    if (cur.status !== 'OPEN') return cur;

    const entryPx = posNum(cur.price, 0);
    if (entryPx <= 0) return cur;

    // Auto-settle any prior-day OPEN row cleanly without applying next-day ticks
    if (cur.tradeDate && nowParts.day && cur.tradeDate < nowParts.day) {
      const settleTime = cur.exitTimeIst || INTRADAY_AUTO_SETTLE_HHMM;
      changed = true;
      return makeSettledTradeRow(cur, 'CLOSED', posNum(cur.exitPrice, entryPx), settleTime, entryPx, {
        closeTag: settleTime >= INTRADAY_AUTO_SETTLE_HHMM ? 'AUTO_SETTLE_1520' : '',
      });
    }

    const tick = hasTicks && sym && Object.hasOwn(liveTicks, sym) ? liveTicks[sym] : null;
    const ltp = tick && !isTickStaleAgainstBase(tick, baseUpdatedAtMs) ? posNum(tick.ltp, null) : null;
    const isBuy = cur.signal === 'BUY';
    const clampedNowHhmm = nowParts.hhmm > INTRADAY_CLOSE_TICK_HHMM ? INTRADAY_AUTO_SETTLE_HHMM : nowParts.hhmm;

    // Pure clock-based 15:20 IST auto-settlement fallback when no fresh tick has arrived yet
    if (ltp == null) {
      if (cur.tradeDate && nowParts.day === cur.tradeDate && nowParts.hhmm >= INTRADAY_AUTO_SETTLE_HHMM) {
        changed = true;
        return makeSettledTradeRow(cur, 'CLOSED', posNum(cur.exitPrice, entryPx), clampedNowHhmm, entryPx, {
          exitTs: nowParts.hhmm > INTRADAY_CLOSE_TICK_HHMM ? (cur.exitTs ?? Math.floor(nowMs / 1000)) : Math.floor(nowMs / 1000),
          closeTag: 'AUTO_SETTLE_1520',
        });
      }
      return cur;
    }

    const tickSec = resolveTickEpochSec(tick, nowMs);
    const tickReceiptSec = Math.floor((resolveTickTimeMs(tick) || nowMs) / 1000);
    const tickParts = formatIstParts(tickSec);
    // Only apply ticks belonging to this trade's session at/after entry (never cross-day or pre-entry ticks)
    if (cur.tradeDate && tickParts.istDate && tickParts.istDate !== cur.tradeDate) return cur;
    if (cur.candleTs > 0 && Math.max(tickSec, tickReceiptSec) + 5 < cur.candleTs) return cur;
    const prevExitTs = optNum(cur.exitTs);
    if (prevExitTs != null && Math.max(tickSec, tickReceiptSec) + 10 < prevExitTs) return cur;
    // Outside live market hours, ignore pre-open ticks before 09:15 IST unless clock auto-settles
    if (!isNseOpen && tickParts.istTime && tickParts.istTime < INTRADAY_FIRST_BAR_HHMM) return cur;

    const sl = posNum(cur.stopLoss, null);
    const tgt = posNum(cur.target, null);
    const srvBar = tick.bar && typeof tick.bar === 'object' ? tick.bar : null;
    const srvBarTs = srvBar ? optNum(srvBar.ts) : null;
    const tickBucketTs = srvBarTs ?? (Math.floor(tickSec / INTRADAY_BAR_SEC) * INTRADAY_BAR_SEC);
    // Use forming bar high/low and trigger SL/Target ONLY on candles strictly after the entry candle
    // so causal entry-bar-close semantics match intradayStrategies.js
    const postEntryBar = Boolean(srvBar && srvBarTs != null && srvBarTs > cur.candleTs);
    const canEvaluateBarExits = !(cur.candleTs > 0) || tickBucketTs > cur.candleTs;
    const barOpen = postEntryBar ? posNum(srvBar.o, ltp) : ltp;
    const barHigh = postEntryBar ? Math.max(ltp, posNum(srvBar.h, ltp)) : ltp;
    const barLow = postEntryBar ? Math.min(ltp, posNum(srvBar.l, ltp)) : ltp;
    const liveTimeIst = tickParts.istTime || cur.exitTimeIst || '';
    const liveTimeSecIst = formatIstHhmmssFromSec(Math.max(tickSec, tickReceiptSec)) || liveTimeIst;

    // Precedence matches intradayStrategies.js:
    // (1) 15:20 IST (10m pre-close) auto-settlement (use 15:20 candle open when present to match strategy engine)
    const reachedAutoSettle = Boolean(
      (liveTimeIst && liveTimeIst >= INTRADAY_AUTO_SETTLE_HHMM) ||
      (cur.tradeDate && nowParts.day === cur.tradeDate && nowParts.hhmm >= INTRADAY_AUTO_SETTLE_HHMM)
    );
    if (reachedAutoSettle) {
      const settleTime = liveTimeIst && liveTimeIst >= INTRADAY_AUTO_SETTLE_HHMM && liveTimeIst <= INTRADAY_CLOSE_TICK_HHMM
        ? liveTimeIst
        : (clampedNowHhmm >= INTRADAY_AUTO_SETTLE_HHMM ? clampedNowHhmm : INTRADAY_AUTO_SETTLE_HHMM);
      const settlePx = srvBar?.istTime === INTRADAY_AUTO_SETTLE_HHMM ? posNum(srvBar.o, ltp) : ltp;
      changed = true;
      return makeSettledTradeRow(cur, 'CLOSED', settlePx, settleTime, entryPx, {
        exitTs: tickSec,
        closeTag: 'AUTO_SETTLE_1520',
      });
    }

    // (2) Conservative Stop-Loss check BEFORE Target (only strictly after entry 5m bar closes)
    const slHit = canEvaluateBarExits && sl != null && (isBuy ? barLow <= sl : barHigh >= sl);
    if (slHit) {
      changed = true;
      return makeSettledTradeRow(cur, 'STOP', isBuy ? Math.min(barOpen, sl) : Math.max(barOpen, sl), liveTimeIst, entryPx, {
        exitTs: tickSec,
      });
    }

    // (3) Target Hit check (only strictly after entry 5m bar closes)
    const tgtHit = canEvaluateBarExits && tgt != null && (isBuy ? barHigh >= tgt : barLow <= tgt);
    if (tgtHit) {
      changed = true;
      return makeSettledTradeRow(cur, 'TARGET', tgt, liveTimeIst, entryPx, {
        exitTs: tickSec,
      });
    }

    // (4) Live mark-to-market price & P&L update on OPEN trade
    const livePx = round2ZeroSafe(ltp);
    const pnlPct = calcIntradayPnlPct(cur.signal, entryPx, livePx);
    if (
      livePx === optNum(cur.exitPrice) &&
      pnlPct === optNum(cur.pnlPct) &&
      liveTimeIst === (cur.exitTimeIst || '') &&
      liveTimeSecIst === (cur.exitTimeSecIst || '')
    ) {
      return cur;
    }
    changed = true;
    return {
      ...cur,
      exitPrice: livePx,
      exitTs: Math.max(tickSec, tickReceiptSec),
      exitTimeIst: liveTimeIst,
      exitTimeSecIst: liveTimeSecIst,
      pnlPct,
      liveUpdated: true,
    };
  });

  if (!changed) return tradeBook;
  return {
    ...tradeBook,
    items: nextItems,
    stats: computeTradeBookStats(nextItems),
    liveUpdatedAt: new Date(nowMs).toISOString(),
  };
}

/**
 * Overlay live Kite WebSocket ticks onto the Intraday Nifty 50 scanner, active 5-minute candle,
 * live strategy evaluation, and Daily Intraday Signal Trade Book.
 * Strictly folds live ticks into the single active 5m NSE bucket (`09:15–15:25 IST`) with zero interim bars,
 * guards against non-positive bar prices, preserves full 15D breadth history, and prunes to `INTRADAY_MAX_DAYS`.
 */
export function applyLiveTickToSelectedStock(
  selectedStock,
  tick,
  { meta = null, activeStrategyId = null, isNseOpen = false, strategyId = null, nowMs = Date.now(), baseUpdatedAtMs = NaN } = {}
) {
  if (!selectedStock || !tick || typeof tick !== 'object') {
    return { selectedStock, didReEvalSelected: false };
  }
  const ltp = !isTickStaleAgainstBase(tick, baseUpdatedAtMs) ? optNum(tick?.ltp) : null;
  if (ltp == null || ltp <= 0) return { selectedStock, didReEvalSelected: false };

  const prevClose = posNum(tick?.close, null) ?? posNum(selectedStock.prevClose, 0);
  const dayChg = prevClose > 0 ? (Number((ltp - prevClose).toFixed(2)) || 0) : (optNum(tick?.dayChg) ?? selectedStock.dayChg);
  const dayPct = prevClose > 0 ? (Number(((dayChg / prevClose) * 100).toFixed(2)) || 0) : (optNum(tick?.dayPct) ?? selectedStock.dayPct);
  let nextCandles = selectedStock.candles;
  let nextDays = selectedStock.days;

  const srvBar = tick?.bar && typeof tick.bar === 'object' ? tick.bar : null;
  const barO = posNum(srvBar?.o, ltp);
  const barH = posNum(srvBar?.h, ltp);
  const barL = posNum(srvBar?.l, ltp);
  const barC = posNum(srvBar?.c, ltp);
  const barV = optNum(srvBar?.v);

  let nextSessOpen = selectedStock.sessionOpen;
  let nextSessHigh = selectedStock.sessionHigh;
  let nextSessLow = selectedStock.sessionLow;
  let rolledNewDay = false;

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

  let didReEvalSelected = false;
  let nextEval = selectedStock.strategyEval;
  if (nextCandles !== selectedStock.candles && selectedStock.strategyEval) {
    const effStratId = strategyId || selectedStock.strategyEval?.strategy?.id || activeStrategyId;
    if (effStratId && Array.isArray(nextCandles) && nextCandles.length >= 2) {
      const ind = computeIntradayIndicators(nextCandles);
      const lastBar = nextCandles[nextCandles.length - 1];
      const fullBreadthMap = buildBreadthMapFromMeta(meta, lastBar?.ts, lastBar?.istDate || '');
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
        const ev = evaluateIntradayStrategy(nextCandles, effStratId, ind, fullBreadthMap, {
          nowDate: new Date(nowMs),
          confirmedBarsOnly: true,
        });
        didReEvalSelected = true;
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
      } else {
        const li = nextCandles.length - 1;
        const prevSnap = selectedStock.strategyEval.latestSnapshot || {};
        const roundOpt = (v, dp = 2) => (v != null && Number.isFinite(v) ? (Number(v.toFixed(dp)) || 0) : null);
        let remappedFields = {};
        if (nextCandles[0]?.ts !== selectedStock.candles?.[0]?.ts) {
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
          const nextSigs = Array.isArray(selectedStock.strategyEval.signals)
            ? selectedStock.strategyEval.signals.map(remapSig).filter(Boolean)
            : selectedStock.strategyEval.signals;
          const cutoffDay = getPurgeCutoffDate(new Date(nowMs)).cutoffExclusive;
          const nextTodaySigs = Array.isArray(selectedStock.strategyEval.todaySignals)
            ? selectedStock.strategyEval.todaySignals
                .map(remapSig)
                .filter((s) => Boolean(s && (!s.istDate || s.istDate >= cutoffDay)))
            : selectedStock.strategyEval.todaySignals;
          const nextLatestToday = Array.isArray(nextTodaySigs) ? (nextTodaySigs[nextTodaySigs.length - 1] || null) : null;
          remappedFields = {
            signals: nextSigs,
            todaySignals: nextTodaySigs,
            latestSignal: remapSig(selectedStock.strategyEval.latestSignal) || (Array.isArray(nextSigs) ? nextSigs[nextSigs.length - 1] || null : null),
            latestTodaySignal: nextLatestToday,
            ...(rolledNewDay && !nextLatestToday ? { sessionBias: 'FLAT', activePosition: 'FLAT', activeEntry: null } : {}),
          };
        }
        nextEval = {
          ...selectedStock.strategyEval,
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
            adx14: roundOpt(ind.adx14?.[li], 1) ?? prevSnap.adx14 ?? null,
            atr14: roundOpt(ind.atr14?.[li], 2) ?? prevSnap.atr14 ?? null,
            stDir: ind.stDir[li] ?? prevSnap.stDir ?? 0,
            stLine: roundOpt(ind.stLine?.[li], 2) ?? prevSnap.stLine ?? null,
            bbUp: roundOpt(ind.bbUp?.[li], 2) ?? prevSnap.bbUp ?? null,
            bbMid: roundOpt(ind.bbMid?.[li], 2) ?? prevSnap.bbMid ?? null,
            bbLo: roundOpt(ind.bbLo?.[li], 2) ?? prevSnap.bbLo ?? null,
            orbHigh: roundOpt(ind.orbHigh?.[li], 2) ?? prevSnap.orbHigh ?? null,
            orbLow: roundOpt(ind.orbLow?.[li], 2) ?? prevSnap.orbLow ?? null,
            cprTc: roundOpt(ind.cprTc?.[li], 2) ?? prevSnap.cprTc ?? null,
            cprBc: roundOpt(ind.cprBc?.[li], 2) ?? prevSnap.cprBc ?? null,
            cprWidthPct: roundOpt(ind.cprWidthPct?.[li], 2) ?? prevSnap.cprWidthPct ?? null,
            slotRvol: roundOpt(ind.slotRvol?.[li], 2) ?? prevSnap.slotRvol ?? null,
            dailyEma5: roundOpt(ind.dailyEma5?.[li], 2) ?? prevSnap.dailyEma5 ?? null,
            adr5Pct: roundOpt(ind.adr5Pct?.[li], 2) ?? prevSnap.adr5Pct ?? null,
            prevDayClose: roundOpt(ind.prevDayClose?.[li], 2) ?? prevSnap.prevDayClose ?? null,
          },
          overlays,
        };
      }
    }
  }

  const unchanged = (
    ltp === selectedStock.ltp &&
    prevClose === selectedStock.prevClose &&
    nextSessOpen === selectedStock.sessionOpen &&
    nextSessHigh === selectedStock.sessionHigh &&
    nextSessLow === selectedStock.sessionLow &&
    nextCandles === selectedStock.candles &&
    nextEval === selectedStock.strategyEval
  );
  if (unchanged) {
    return { didReEvalSelected: false, selectedStock };
  }

  return {
    didReEvalSelected,
    selectedStock: {
      ...selectedStock,
      ltp,
      prevClose,
      dayChg,
      dayPct,
      days: nextDays,
      latestDay: Array.isArray(nextDays) && nextDays.length ? nextDays[nextDays.length - 1] : selectedStock.latestDay,
      sessionOpen: nextSessOpen,
      sessionHigh: nextSessHigh,
      sessionLow: nextSessLow,
      candles: nextCandles,
      strategyEval: nextEval,
    },
  };
}

export function applyLiveTicksToIntraday(
  data,
  liveTicks,
  { isNseOpen = false, strategyId = null, nowMs = Date.now(), precomputedSelected = null } = {}
) {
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
        if (ltp == null || ltp <= 0) return s;
        const prevClose = posNum(tick?.close, null) ?? posNum(s.prevClose, 0);
        if (ltp === s.ltp && prevClose === posNum(s.prevClose, 0)) return s;
        stocksChanged = true;
        const dayChg = prevClose > 0 ? (Number((ltp - prevClose).toFixed(2)) || 0) : (optNum(tick?.dayChg) ?? s.dayChg);
        const dayPct = prevClose > 0 ? (Number(((dayChg / prevClose) * 100).toFixed(2)) || 0) : (optNum(tick?.dayPct) ?? s.dayPct);
        return { ...s, ltp, prevClose, dayChg, dayPct };
      })
    : data.stocks;

  let nextSelected = data.selectedStock;
  let didReEvalSelected = false;
  const selSym = nextSelected?.sym ? String(nextSelected.sym).trim().toUpperCase().replace(/\.(?:IN|NS|BO)$/i, '') : '';
  if (precomputedSelected && precomputedSelected.selectedStock) {
    nextSelected = precomputedSelected.selectedStock;
    didReEvalSelected = Boolean(precomputedSelected.didReEvalSelected);
  } else if (selSym && Object.hasOwn(liveTicks, selSym)) {
    const res = applyLiveTickToSelectedStock(nextSelected, liveTicks[selSym], {
      meta: data.meta,
      activeStrategyId: data.activeStrategy?.id,
      isNseOpen,
      strategyId,
      nowMs,
      baseUpdatedAtMs,
    });
    nextSelected = res.selectedStock;
    didReEvalSelected = res.didReEvalSelected;
  }

  // Reflect live re-evaluated signal bias on the selected stock row in the Nifty 50 scanner
  if (didReEvalSelected && nextSelected?.strategyEval && Array.isArray(nextStocks)) {
    const ev = nextSelected.strategyEval;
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
        todaySignalCount: ev.stats?.todayCount ?? nextStocks[idx].todaySignalCount,
        vwap: ev.latestSnapshot?.vwap ?? nextStocks[idx].vwap,
        rsi14: ev.latestSnapshot?.rsi14 ?? nextStocks[idx].rsi14,
      };
    }
  }

  const nextTradeBook = applyLiveTicksToTradeBook(data.tradeBook, liveTicks, {
    isNseOpen,
    nowMs,
    baseUpdatedAtMs,
    liveSelectedEval: didReEvalSelected ? nextSelected?.strategyEval : null,
    selectedSym: selSym,
    activeStrategyId: strategyId || nextSelected?.strategyEval?.strategy?.id || data.activeStrategy?.id || '',
  });

  if (!stocksChanged && nextSelected === data.selectedStock && nextTradeBook === data.tradeBook) return data;
  return {
    ...data,
    stocks: nextStocks,
    selectedStock: nextSelected,
    tradeBook: nextTradeBook,
  };
}
