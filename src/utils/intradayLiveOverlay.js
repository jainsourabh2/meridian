import {
  INTRADAY_AUTO_SETTLE_HHMM,
  INTRADAY_BAR_SEC,
  INTRADAY_CLOSE_TICK_HHMM,
  INTRADAY_FIRST_BAR_HHMM,
  INTRADAY_LAST_BAR_HHMM,
  INTRADAY_MAX_DAYS,
  computeTradeBookStats,
} from './intradayConstants.js';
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

function round2(v) {
  const n = optNum(v);
  return n != null ? (Number(n.toFixed(2)) || 0) : 0;
}

function fmtInrPx(v) {
  return `₹${Number(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatIstHhmmss(epochSec) {
  const sec = optNum(epochSec);
  if (sec == null || !Number.isFinite(sec) || sec <= 0) return '';
  const ist = new Date((Math.floor(sec) + 19_800) * 1000);
  const hh = String(ist.getUTCHours()).padStart(2, '0');
  const mm = String(ist.getUTCMinutes()).padStart(2, '0');
  const ss = String(ist.getUTCSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

function calcTradePnlPct(signal, entryPx, exitPx) {
  if (entryPx <= 0 || exitPx <= 0) return 0;
  const raw = signal === 'BUY'
    ? ((exitPx - entryPx) / entryPx) * 100
    : ((entryPx - exitPx) / entryPx) * 100;
  return Number(raw.toFixed(2)) || 0;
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
        if (cur.status !== 'OPEN') return cur;
      }
    }

    // 2. Settled rows remain immutable once closed
    if (cur.status !== 'OPEN') return cur;

    const entryPx = posNum(cur.price, 0);
    if (entryPx <= 0) return cur;

    // Auto-settle any prior-day OPEN row cleanly without applying next-day ticks
    if (cur.tradeDate && nowParts.day && cur.tradeDate < nowParts.day) {
      const fallbackPx = round2(posNum(cur.exitPrice, entryPx));
      const pnlPct = calcTradePnlPct(cur.signal, entryPx, fallbackPx);
      const outcome = pnlPct > 0 ? 'Profit' : pnlPct < 0 ? 'Loss' : 'Flat';
      const settleTime = cur.exitTimeIst || INTRADAY_AUTO_SETTLE_HHMM;
      const reasonPrefix = settleTime >= INTRADAY_AUTO_SETTLE_HHMM
        ? 'Auto-settled 10m pre-close'
        : 'Auto-settled at session close';
      changed = true;
      return {
        ...cur,
        status: 'CLOSED',
        exitPrice: fallbackPx,
        exitTimeIst: settleTime,
        pnlPct,
        exitReason: `${reasonPrefix} (${settleTime} IST) @ current price ${fmtInrPx(fallbackPx)} (${outcome})`,
        liveUpdated: true,
      };
    }

    const tick = hasTicks && sym && Object.hasOwn(liveTicks, sym) ? liveTicks[sym] : null;
    const ltp = tick && !isTickStaleAgainstBase(tick, baseUpdatedAtMs) ? posNum(tick.ltp, null) : null;
    const isBuy = cur.signal === 'BUY';
    const clampedNowHhmm = nowParts.hhmm > INTRADAY_CLOSE_TICK_HHMM ? INTRADAY_AUTO_SETTLE_HHMM : nowParts.hhmm;

    // Pure clock-based 15:20 IST auto-settlement fallback when no fresh tick has arrived yet
    if (ltp == null) {
      if (cur.tradeDate && nowParts.day === cur.tradeDate && nowParts.hhmm >= INTRADAY_AUTO_SETTLE_HHMM) {
        const fallbackPx = round2(posNum(cur.exitPrice, entryPx));
        const pnlPct = calcTradePnlPct(cur.signal, entryPx, fallbackPx);
        const outcome = pnlPct > 0 ? 'Profit' : pnlPct < 0 ? 'Loss' : 'Flat';
        const settleTime = clampedNowHhmm;
        changed = true;
        return {
          ...cur,
          status: 'CLOSED',
          exitPrice: fallbackPx,
          exitTs: nowParts.hhmm > INTRADAY_CLOSE_TICK_HHMM ? (cur.exitTs ?? Math.floor(nowMs / 1000)) : Math.floor(nowMs / 1000),
          exitTimeIst: settleTime,
          pnlPct,
          exitReason: `Auto-settled 10m pre-close (${settleTime} IST) @ current price ${fmtInrPx(fallbackPx)} (${outcome})`,
          liveUpdated: true,
        };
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
    // Use forming bar high/low ONLY on candles strictly after the entry candle so pre-entry intra-bar wicks never cause false stops
    const postEntryBar = Boolean(srvBar && srvBarTs != null && srvBarTs > cur.candleTs);
    const barOpen = postEntryBar ? posNum(srvBar.o, ltp) : ltp;
    const barHigh = postEntryBar ? Math.max(ltp, posNum(srvBar.h, ltp)) : ltp;
    const barLow = postEntryBar ? Math.min(ltp, posNum(srvBar.l, ltp)) : ltp;
    const liveTimeIst = tickParts.istTime || cur.exitTimeIst || '';
    const liveTimeSecIst = formatIstHhmmss(Math.max(tickSec, tickReceiptSec)) || liveTimeIst;

    // Precedence matches intradayStrategies.js:
    // (1) 15:20 IST (10m pre-close) auto-settlement at current price irrespective of P&L
    const reachedAutoSettle = Boolean(
      (liveTimeIst && liveTimeIst >= INTRADAY_AUTO_SETTLE_HHMM) ||
      (cur.tradeDate && nowParts.day === cur.tradeDate && nowParts.hhmm >= INTRADAY_AUTO_SETTLE_HHMM)
    );
    if (reachedAutoSettle) {
      const settlePx = round2(ltp);
      const settleTime = liveTimeIst && liveTimeIst >= INTRADAY_AUTO_SETTLE_HHMM && liveTimeIst <= INTRADAY_CLOSE_TICK_HHMM
        ? liveTimeIst
        : (clampedNowHhmm >= INTRADAY_AUTO_SETTLE_HHMM ? clampedNowHhmm : INTRADAY_AUTO_SETTLE_HHMM);
      const pnlPct = calcTradePnlPct(cur.signal, entryPx, settlePx);
      const outcome = pnlPct > 0 ? 'Profit' : pnlPct < 0 ? 'Loss' : 'Flat';
      changed = true;
      return {
        ...cur,
        status: 'CLOSED',
        exitPrice: settlePx,
        exitTs: tickSec,
        exitTimeIst: settleTime,
        pnlPct,
        exitReason: `Auto-settled 10m pre-close (${settleTime} IST) @ current price ${fmtInrPx(settlePx)} (${outcome})`,
        liveUpdated: true,
      };
    }

    // (2) Conservative Stop-Loss check BEFORE Target
    const slHit = sl != null && (isBuy ? barLow <= sl : barHigh >= sl);
    if (slHit) {
      const fillPx = round2(isBuy ? Math.min(barOpen, sl) : Math.max(barOpen, sl));
      const pnlPct = calcTradePnlPct(cur.signal, entryPx, fillPx);
      changed = true;
      return {
        ...cur,
        status: 'STOP',
        exitPrice: fillPx,
        exitTs: tickSec,
        exitTimeIst: liveTimeIst,
        pnlPct,
        exitReason: `Stop-Loss hit @ ${fmtInrPx(fillPx)}${liveTimeIst ? ` (${liveTimeIst} IST)` : ''}`,
        liveUpdated: true,
      };
    }

    // (3) Target Hit check
    const tgtHit = tgt != null && (isBuy ? barHigh >= tgt : barLow <= tgt);
    if (tgtHit) {
      const fillPx = round2(tgt);
      const pnlPct = calcTradePnlPct(cur.signal, entryPx, fillPx);
      changed = true;
      return {
        ...cur,
        status: 'TARGET',
        exitPrice: fillPx,
        exitTs: tickSec,
        exitTimeIst: liveTimeIst,
        pnlPct,
        exitReason: `Target hit @ ${fmtInrPx(fillPx)}${liveTimeIst ? ` (${liveTimeIst} IST)` : ''}`,
        liveUpdated: true,
      };
    }

    // (4) Live mark-to-market price & P&L update on OPEN trade
    const livePx = round2(ltp);
    const pnlPct = calcTradePnlPct(cur.signal, entryPx, livePx);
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
  let didReEvalSelected = false;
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
