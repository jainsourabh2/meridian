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
const MAX_TRACKED_SYMS = 100;
const MAX_COMPLETED_BARS_PER_SYM = 50;

const barStateBySym = new Map(); // sym -> { bar, completedBars, day, lastCumVol, prevClose, name, sector, dirty }
const flushListeners = new Set();
let flushTimer = null;
let lastFlushedAt = null;
let lastFlushAttemptMs = 0;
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
  if (barStateBySym.size >= MAX_TRACKED_SYMS) return null;
  let dbRow = null;
  try {
    dbRow = typeof store.getIntradayCandleRow === 'function' ? store.getIntradayCandleRow(sym) : null;
  } catch {}
  const lastCandle = dbRow?.candles?.length ? dbRow.candles[dbRow.candles.length - 1] : null;
  st = {
    bar: lastCandle ? { ...lastCandle } : null,
    completedBars: [],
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
 * - Fail-closed when `allowedNiftySyms` is provided as an empty Set so non-Nifty-50 user stocks never leak into shared candles.
 * - Updates the single forming 5m candle in place (zero interim partial bars).
 * - Preserves completed prior 5m bars across bucket rollovers so the final seconds of a bar are never lost.
 * - Ignores stale/out-of-order ticks BEFORE mutating cumulative volume or prevClose.
 * - Folds `15:30:00–15:30:59` closing-bell ticks into the final `15:25` candle.
 */
export function ingestKiteTickBatch(
  tickItems,
  { allowedNiftySyms = null, allowedNiftyTokens = null, nowMs = Date.now(), persist = true } = {}
) {
  if (!Array.isArray(tickItems) || !tickItems.length) return { updated: 0, rolledOver: false };
  const symFilterProvided = allowedNiftySyms != null && typeof allowedNiftySyms.has === 'function';
  const tokFilterProvided = allowedNiftyTokens != null && typeof allowedNiftyTokens.has === 'function';
  if ((symFilterProvided && allowedNiftySyms.size === 0) || (tokFilterProvided && allowedNiftyTokens.size === 0)) {
    return { updated: 0, rolledOver: false };
  }
  let updated = 0;
  let rolledOver = false;

  for (let i = 0; i < tickItems.length; i += 1) {
    const tick = tickItems[i];
    if (!tick || typeof tick !== 'object') continue;
    // Strictly isolate NSE Nifty 50 ticks so BSE holdings for the same symbol never collide on volume/OHLC
    if (tick.exch && String(tick.exch).trim().toUpperCase() !== 'NSE') continue;
    if (tokFilterProvided && !allowedNiftyTokens.has(tick.token)) continue;
    const sym = String(tick.sym || '').trim().toUpperCase().replace(/\.(?:IN|NS|BO)$/i, '');
    // Never aggregate synthetic Option Chain keys (OC:SPOT:*, OC:VIX, OC:FUT:*, OC:OPT:*) into Nifty 50 5m candles
    if (!sym || sym.startsWith('OC:') || (symFilterProvided && !allowedNiftySyms.has(sym))) continue;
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
    if (!st) continue;

    // Ignore stale/out-of-order ticks BEFORE mutating prevClose or cumulative volume state
    if (st.bar && bucketTs < st.bar.ts) {
      continue;
    }

    const tickClose = optNum(tick.close);
    const isNewDay = Boolean(st.day && st.day !== parts.istDate);
    if (tickClose != null && tickClose > 0 && (st.prevClose <= 0 || isNewDay)) {
      st.prevClose = tickClose;
    }

    // Track incremental 5m bar volume from Kite's cumulative session volume
    const cumVol = optNum(tick.volume);
    let volDelta = 0;
    if (cumVol != null && cumVol >= 0) {
      if (isNewDay || st.day !== parts.istDate) {
        // On the opening 09:15 bar of a new session, preserve opening-auction + first-tick volume
        if (parts.istTime === INTRADAY_FIRST_BAR_HHMM) {
          volDelta = Math.round(cumVol);
        }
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
      // Preserve dirty completed bar before rolling over to the new 5m bucket
      if (st.dirty && st.bar) {
        st.completedBars.push({ ...st.bar });
        if (st.completedBars.length > MAX_COMPLETED_BARS_PER_SYM) {
          st.completedBars.splice(0, st.completedBars.length - MAX_COMPLETED_BARS_PER_SYM);
        }
      }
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
 * Reconcile in-memory WebSocket forming bars against authoritative REST 5m candles
 * after a 15-minute reconciliation pull so incomplete mid-bar WS state never overwrites REST OHLCV.
 */
export function reconcileIntradayWsFromRest(rows) {
  if (!Array.isArray(rows) || !rows.length || !barStateBySym.size) return;
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    if (!row || !row.sym || !Array.isArray(row.candles) || !row.candles.length) continue;
    const sym = String(row.sym).trim().toUpperCase().replace(/\.(?:IN|NS|BO)$/i, '');
    const st = barStateBySym.get(sym);
    if (!st) continue;
    const restLast = row.candles[row.candles.length - 1];
    if (!restLast || !Number.isFinite(restLast.ts)) continue;

    if (optNum(row.prevClose) > 0) st.prevClose = optNum(row.prevClose);
    if (row.name) st.name = row.name;
    if (row.sector) st.sector = row.sector;

    // Drop queued completed bars superseded by authoritative REST candles
    if (st.completedBars.length) {
      st.completedBars = st.completedBars.filter((b) => b.ts > restLast.ts);
    }

    if (!st.bar || restLast.ts > st.bar.ts) {
      st.bar = { ...restLast };
      st.day = restLast.istDate || st.day;
      st.dirty = false;
    } else if (restLast.ts === st.bar.ts) {
      const restV = optNum(restLast.v) || 0;
      const isRealRestBar = !restLast.syntheticQuote && (restV > 0 || restLast.h !== restLast.l);
      st.bar = {
        ...st.bar,
        o: isRealRestBar && optNum(restLast.o) > 0 ? restLast.o : st.bar.o,
        h: Math.max(optNum(restLast.h) || 0, optNum(st.bar.h) || 0) || st.bar.h,
        l: Math.min(optNum(restLast.l) || Infinity, optNum(st.bar.l) || Infinity),
        v: isRealRestBar && restV > 0 ? Math.max(Math.round(restV), optNum(st.bar.v) || 0) : (optNum(st.bar.v) || 0),
      };
      if (!Number.isFinite(st.bar.l) || st.bar.l <= 0) st.bar.l = restLast.l || st.bar.c;
    }
  }
}

export function hasDirtyIntradayWsBars() {
  for (const st of barStateBySym.values()) {
    if (st && (st.dirty || (st.completedBars && st.completedBars.length > 0))) return true;
  }
  return false;
}

/**
 * Flush dirty live WebSocket 5-minute candles on demand (throttled by `minGapMs`)
 * so live Trade Book / workspace reads immediately reflect recent ticks without hammering SQLite.
 */
export function flushIntradayWsBarsIfDirty(minGapMs = 1_500) {
  if (!hasDirtyIntradayWsBars()) return { flushed: 0 };
  const now = Date.now();
  if (minGapMs > 0 && lastFlushAttemptMs > 0 && now - lastFlushAttemptMs < minGapMs) {
    return { flushed: 0, throttled: true };
  }
  return flushIntradayWsBarsNow();
}

/**
 * Flush dirty live WebSocket 5-minute candles into SQLite `intraday_candles` and invalidate eval caches.
 */
export function flushIntradayWsBarsNow() {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  lastFlushAttemptMs = Date.now();
  const batch = [];
  const snapshotForRetry = [];
  for (const [sym, st] of barStateBySym.entries()) {
    const pendingCompleted = st.completedBars.length ? st.completedBars.splice(0, st.completedBars.length) : [];
    const hasCurrentDirty = Boolean(st.dirty && st.bar);
    if (!pendingCompleted.length && !hasCurrentDirty) continue;
    if (hasCurrentDirty) st.dirty = false;
    const candles = [...pendingCompleted, ...(hasCurrentDirty ? [{ ...st.bar }] : [])];
    const latestBar = candles[candles.length - 1];
    snapshotForRetry.push({ sym, pendingCompleted, hadCurrentDirty: hasCurrentDirty });
    batch.push({
      sym,
      name: st.name,
      sector: st.sector,
      candles,
      ltp: latestBar.c,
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
    // Restore queued completed bars + dirty flag so next flush retries without data loss
    for (const snap of snapshotForRetry) {
      const st = barStateBySym.get(snap.sym);
      if (!st) continue;
      if (snap.pendingCompleted.length) {
        st.completedBars = [...snap.pendingCompleted, ...st.completedBars].slice(-MAX_COMPLETED_BARS_PER_SYM);
      }
      if (snap.hadCurrentDirty) st.dirty = true;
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
  lastFlushAttemptMs = 0;
  barsFlushedTotal = 0;
  wsTicksAggregated = 0;
}
