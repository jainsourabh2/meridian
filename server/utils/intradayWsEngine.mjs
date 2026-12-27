import * as store from '../../db.mjs';
import {
  INTRADAY_BAR_SEC,
  INTRADAY_CLOSE_TICK_HHMM,
  INTRADAY_FIRST_BAR_HHMM,
  INTRADAY_LAST_BAR_HHMM,
} from '../../src/utils/intradayConstants.js';
import { formatIstParts } from '../../src/utils/intradayIndicators.js';
import { optNum } from '../../src/utils/safePrimitives.js';

const FLUSH_INTERVAL_MS = 10_000;
const MIN_UNIX_SEC = 946_684_800;
const MAX_UNIX_SEC = 4_102_444_800;

const barStateBySym = new Map(); // sym -> { bar, day, lastCumVol, prevClose, name, sector, dirty }
const flushListeners = new Set();
let flushTimer = null;
let lastFlushedAt = null;
let barsFlushedTotal = 0;
let wsTicksAggregated = 0;

export function onIntradayWsFlush(fn) {
  if (typeof fn === 'function') flushListeners.add(fn);
}

function notifyFlushed() {
  for (const fn of flushListeners) {
    try { fn(); } catch {}
  }
}

function resolveTickSec(tick, nowMs) {
  const exTs = optNum(tick?.exchangeTs);
  if (exTs != null && exTs >= MIN_UNIX_SEC && exTs <= MAX_UNIX_SEC) return Math.floor(exTs);
  const rawTs = optNum(tick?.ts);
  if (rawTs != null && rawTs > 0) {
    const sec = rawTs > 1e12 ? Math.floor(rawTs / 1000) : Math.floor(rawTs);
    if (sec >= MIN_UNIX_SEC && sec <= MAX_UNIX_SEC) return sec;
  }
  return Math.floor(nowMs / 1000);
}

function seedFromDbIfNeeded(sym, fallbackMeta = null) {
  let st = barStateBySym.get(sym);
  if (st) return st;
  let dbRow = null;
  try {
    dbRow = typeof store.getIntradayCandleRow === 'function' ? store.getIntradayCandleRow(sym) : null;
  } catch {}
  const lastCandle = dbRow?.candles?.length ? dbRow.candles[dbRow.candles.length - 1] : null;
  st = {
    bar: lastCandle ? { ...lastCandle } : null,
    day: lastCandle?.istDate || '',
    lastCumVol: null,
    prevClose: optNum(dbRow?.prevClose) ?? optNum(fallbackMeta?.close) ?? 0,
    name: dbRow?.name || fallbackMeta?.name || sym,
    sector: dbRow?.sector || fallbackMeta?.sector || 'Nifty 50',
    dirty: false,
  };
  barStateBySym.set(sym, st);
  return st;
}

function scheduleFlush() {
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    flushIntradayWsBarsNow();
  }, FLUSH_INTERVAL_MS);
  if (typeof flushTimer.unref === 'function') flushTimer.unref();
}

/**
 * Ingest a batch of live Kite WebSocket ticks into exact NSE 5-minute OHLCV buckets (`09:15–15:25 IST`).
 * - Updates the single forming 5m candle in place (zero interim partial bars).
 * - Folds `15:30:00–15:30:59` closing-bell ticks into the final `15:25` candle.
 * - Computes incremental per-5m-candle volume deltas from Kite's cumulative session volume.
 * - Attaches authoritative `bar` onto each matching Nifty 50 tick object for SSE broadcast.
 */
export function ingestKiteTickBatch(tickItems, { allowedNiftySyms = null, nowMs = Date.now(), persist = true } = {}) {
  if (!Array.isArray(tickItems) || !tickItems.length) return { updated: 0, rolledOver: false };
  const hasFilter = allowedNiftySyms && typeof allowedNiftySyms.has === 'function' && allowedNiftySyms.size > 0;
  let updated = 0;
  let rolledOver = false;

  for (let i = 0; i < tickItems.length; i += 1) {
    const tick = tickItems[i];
    if (!tick || typeof tick !== 'object') continue;
    const sym = String(tick.sym || '').trim().toUpperCase().replace(/\.(?:IN|NS|BO)$/i, '');
    if (!sym || (hasFilter && !allowedNiftySyms.has(sym))) continue;
    const ltp = optNum(tick.ltp);
    if (ltp == null || ltp <= 0) continue;

    const tickSec = resolveTickSec(tick, nowMs);
    const rawParts = formatIstParts(tickSec);
    if (!rawParts.istDate || !rawParts.istTime) continue;

    let bucketTs = Math.floor(tickSec / INTRADAY_BAR_SEC) * INTRADAY_BAR_SEC;
    if (rawParts.istTime === INTRADAY_CLOSE_TICK_HHMM) {
      bucketTs -= INTRADAY_BAR_SEC;
    }
    const parts = formatIstParts(bucketTs);
    if (!parts.istDate || !parts.istTime) continue;
    if (parts.istTime < INTRADAY_FIRST_BAR_HHMM || parts.istTime > INTRADAY_LAST_BAR_HHMM) continue;

    const st = seedFromDbIfNeeded(sym, tick);
    const tickClose = optNum(tick.close);
    if (tickClose != null && tickClose > 0 && st.prevClose <= 0) {
      st.prevClose = tickClose;
    }

    // Track incremental 5m bar volume from Kite's cumulative session volume
    const cumVol = optNum(tick.volume);
    let volDelta = 0;
    if (cumVol != null && cumVol >= 0) {
      if (st.day !== parts.istDate) {
        st.lastCumVol = cumVol;
      } else if (st.lastCumVol == null) {
        // First WS tick observed mid-session: anchor cumulative baseline without attributing full morning volume to this 5m bar
        st.lastCumVol = cumVol;
      } else if (cumVol >= st.lastCumVol) {
        volDelta = Math.round(cumVol - st.lastCumVol);
        st.lastCumVol = cumVol;
      } else {
        st.lastCumVol = cumVol;
      }
    }

    const px = Number(ltp.toFixed(2)) || ltp;
    if (!st.bar) {
      st.bar = {
        ts: bucketTs,
        istDate: parts.istDate,
        istTime: parts.istTime,
        o: px,
        h: px,
        l: px,
        c: px,
        v: volDelta,
      };
      st.day = parts.istDate;
      st.dirty = true;
      updated += 1;
      wsTicksAggregated += 1;
    } else if (bucketTs < st.bar.ts) {
      // Stale/out-of-order tick older than active 5m bar: ignore bar mutation
      continue;
    } else if (bucketTs === st.bar.ts) {
      const nextH = Math.max(st.bar.h, px);
      const nextL = Math.min(st.bar.l, px);
      const nextV = Math.max(0, Math.round((st.bar.v || 0) + volDelta));
      if (nextH !== st.bar.h || nextL !== st.bar.l || px !== st.bar.c || nextV !== st.bar.v) {
        st.bar = {
          ...st.bar,
          h: nextH,
          l: nextL,
          c: px,
          v: nextV,
        };
        st.dirty = true;
        updated += 1;
      }
      wsTicksAggregated += 1;
    } else {
      // New 5-minute bucket rollover (e.g., 10:05 -> 10:10): start fresh bar cleanly
      st.bar = {
        ts: bucketTs,
        istDate: parts.istDate,
        istTime: parts.istTime,
        o: px,
        h: px,
        l: px,
        c: px,
        v: volDelta,
      };
      st.day = parts.istDate;
      st.dirty = true;
      rolledOver = true;
      updated += 1;
      wsTicksAggregated += 1;
    }

    // Attach authoritative 5-minute OHLCV bar snapshot to the emitted SSE tick payload
    tick.bar = { ...st.bar };
  }

  if (persist && updated > 0) {
    if (rolledOver) {
      flushIntradayWsBarsNow();
    } else {
      scheduleFlush();
    }
  }
  return { updated, rolledOver };
}

/**
 * Flush dirty live WebSocket 5-minute candles into SQLite `intraday_candles` and invalidate eval caches.
 */
export function flushIntradayWsBarsNow() {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  const batch = [];
  for (const [sym, st] of barStateBySym.entries()) {
    if (!st.dirty || !st.bar) continue;
    st.dirty = false;
    batch.push({
      sym,
      name: st.name,
      sector: st.sector,
      candles: [{ ...st.bar }],
      ltp: st.bar.c,
      prevClose: st.prevClose || 0,
    });
  }
  if (!batch.length) return { flushed: 0 };
  try {
    const nowIso = new Date().toISOString();
    store.upsertIntradayCandlesBatch(batch, {
      validSyms: null,
      pulledAt: nowIso,
      triggerSource: 'kite_ws_live',
      source: 'Zerodha Kite WebSocket (Live 5m)',
      stampPullMeta: false,
    });
    lastFlushedAt = nowIso;
    barsFlushedTotal += batch.length;
    notifyFlushed();
    return { flushed: batch.length };
  } catch (err) {
    // Re-mark dirty so next flush retries
    for (const item of batch) {
      const st = barStateBySym.get(item.sym);
      if (st) st.dirty = true;
    }
    console.error('[intraday:ws-flush]', err?.message || err);
    return { flushed: 0, error: err?.message || 'flush failed' };
  }
}

export function getIntradayWsEngineStats() {
  return {
    trackedSymbols: barStateBySym.size,
    wsTicksAggregated,
    barsFlushedTotal,
    lastFlushedAt,
  };
}

export function resetIntradayWsEngine() {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  barStateBySym.clear();
  lastFlushedAt = null;
  barsFlushedTotal = 0;
  wsTicksAggregated = 0;
}
