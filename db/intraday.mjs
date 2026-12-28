import { db, getDbVersionToken, parseJsonSafe, withWriteTx } from './connection.mjs';
import { cleanSym, isStrictIsoDate, safeNum, safeOptNum, uid } from './helpers.mjs';
import {
  INTRADAY_BAR_SEC,
  INTRADAY_FIRST_BAR_HHMM,
  INTRADAY_LAST_BAR_HHMM,
  INTRADAY_MAX_DAYS,
  INTRADAY_PURGE_HHMM,
  INTRADAY_STRATEGY_VERSION,
  isValidIntradayTradeStatus,
} from '../src/utils/intradayConstants.js';
import {
  getPurgeCutoffDate,
  isValidIntradayStrategy,
  pruneCandlesToMaxDays,
} from '../src/utils/intradayStrategies.js';

const META_PULL_KEY = 'intraday_last_pull';
const META_PURGE_KEY = 'intraday_last_morning_purge';
const META_CLEARED_PREFIX = 'intraday_tb_cleared:';

function isAlreadyPrunedCandles(rawCandles, storedDays) {
  if (!Array.isArray(rawCandles) || !rawCandles.length) return false;
  if (!Array.isArray(storedDays) || !storedDays.length || storedDays.length > INTRADAY_MAX_DAYS) return false;
  let prevDay = '';
  const daySet = new Set();
  for (let i = 0; i < storedDays.length; i += 1) {
    const d = storedDays[i];
    if (typeof d !== 'string' || !isStrictIsoDate(d) || d <= prevDay) return false;
    prevDay = d;
    daySet.add(d);
  }
  let prevTs = -Infinity;
  for (let i = 0; i < rawCandles.length; i += 1) {
    const b = rawCandles[i];
    if (!b || typeof b !== 'object') return false;
    if (typeof b.ts !== 'number' || !Number.isFinite(b.ts) || b.ts <= prevTs || b.ts % INTRADAY_BAR_SEC !== 0) return false;
    if (
      typeof b.o !== 'number' || !Number.isFinite(b.o) || b.o <= 0 ||
      typeof b.h !== 'number' || !Number.isFinite(b.h) || b.h <= 0 ||
      typeof b.l !== 'number' || !Number.isFinite(b.l) || b.l <= 0 ||
      typeof b.c !== 'number' || !Number.isFinite(b.c) || b.c <= 0
    ) return false;
    if (b.h < Math.max(b.o, b.c) || b.l > Math.min(b.o, b.c)) return false;
    if (typeof b.v !== 'number' || !Number.isFinite(b.v) || b.v < 0) return false;
    if (typeof b.istDate !== 'string' || !daySet.has(b.istDate)) return false;
    if (typeof b.istTime !== 'string' || b.istTime.length !== 5 || b.istTime < INTRADAY_FIRST_BAR_HHMM || b.istTime > INTRADAY_LAST_BAR_HHMM) return false;
    prevTs = b.ts;
  }
  return true;
}

function computeLatestSessionOhlcv(candles, days) {
  const last = candles[candles.length - 1];
  const latestDay = days[days.length - 1];
  const latestBars = candles.filter((b) => b.istDate === latestDay);
  if (!latestBars.length) {
    return { sessOpen: last.o, sessHigh: last.h, sessLow: last.l, sessVol: last.v };
  }
  let sessHigh = -Infinity;
  let sessLow = Infinity;
  let sessVol = 0;
  for (let i = 0; i < latestBars.length; i += 1) {
    const b = latestBars[i];
    if (b.h > sessHigh) sessHigh = b.h;
    if (b.l < sessLow) sessLow = b.l;
    sessVol += b.v;
  }
  return { sessOpen: latestBars[0].o, sessHigh, sessLow, sessVol };
}

function mapCandleRow(r) {
  const rawCandles = parseJsonSafe(r.candles_json, []);
  const storedDays = parseJsonSafe(r.days_json, []);
  const { candles, days } = isAlreadyPrunedCandles(rawCandles, storedDays)
    ? { candles: rawCandles, days: storedDays }
    : pruneCandlesToMaxDays(rawCandles, INTRADAY_MAX_DAYS);
  return {
    sym: r.sym,
    name: r.name || r.sym,
    sector: r.sector || 'Other',
    candles,
    days,
    candleCount: candles.length,
    lastTs: safeOptNum(r.last_ts),
    ltp: safeNum(r.ltp, 0),
    prevClose: safeNum(r.prev_close, 0),
    dayChg: safeNum(r.day_chg, 0),
    dayPct: safeNum(r.day_pct, 0),
    sessionOpen: safeOptNum(r.session_open),
    sessionHigh: safeOptNum(r.session_high),
    sessionLow: safeOptNum(r.session_low),
    volume: safeNum(r.volume, 0),
    updatedAt: r.updated_at || null,
  };
}

function mapTradeBookRow(r) {
  return {
    id: r.id,
    tradeDate: r.trade_date,
    symbol: r.symbol,
    strategyId: r.strategy_id,
    strategyName: r.strategy_name,
    signal: r.signal,
    isReversal: Boolean(r.is_reversal),
    candleTs: safeNum(r.candle_ts, 0),
    candleTimeIst: r.candle_time_ist || '',
    price: safeNum(r.price, 0),
    stopLoss: safeOptNum(r.stop_loss),
    target: safeOptNum(r.target),
    reason: r.reason || '',
    status: r.status || 'OPEN',
    exitPrice: safeOptNum(r.exit_price),
    exitTs: safeOptNum(r.exit_ts),
    exitTimeIst: r.exit_time_ist || '',
    pnlPct: safeOptNum(r.pnl_pct),
    createdAt: r.created_at || null,
    updatedAt: r.updated_at || null,
  };
}

/**
 * Atomically upsert pruned (<= 3 IST trading days) 5-minute candle payloads for Nifty 50 stocks.
 * When `stampPullMeta` is false (heavily degraded partial pull), candles still save without
 * falsely marking the full 50-stock cache fresh.
 */
export function upsertIntradayCandlesBatch(
  rows,
  { validSyms = null, pulledAt = new Date().toISOString(), triggerSource = 'manual', stampPullMeta = true, source = '' } = {}
) {
  const safePulledAt = typeof pulledAt === 'string' && pulledAt.trim() ? pulledAt.trim().slice(0, 40) : new Date().toISOString();
  const list = Array.isArray(rows) ? rows : [];
  const allDays = new Set();
  const upsertStmt = db.prepare(`
    INSERT INTO intraday_candles (
      sym, name, sector, candles_json, days_json, candle_count, last_ts,
      ltp, prev_close, day_chg, day_pct, session_open, session_high, session_low, volume, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(sym) DO UPDATE SET
      name = excluded.name,
      sector = excluded.sector,
      candles_json = excluded.candles_json,
      days_json = excluded.days_json,
      candle_count = excluded.candle_count,
      last_ts = excluded.last_ts,
      ltp = excluded.ltp,
      prev_close = excluded.prev_close,
      day_chg = excluded.day_chg,
      day_pct = excluded.day_pct,
      session_open = excluded.session_open,
      session_high = excluded.session_high,
      session_low = excluded.session_low,
      volume = excluded.volume,
      updated_at = excluded.updated_at
  `);

  const selectExistingStmt = db.prepare('SELECT candles_json, last_ts, ltp, prev_close FROM intraday_candles WHERE sym = ?');

  let savedCount = 0;
  return withWriteTx(() => {
    for (const item of list) {
      const sym = cleanSym(item?.sym);
      if (!sym) continue;
      // Prefer un-floored rawCandles when provided by the fetcher so live 2-minute interim ticks
      // keep their true sub-5m timestamps when merged onto the previously persisted 5-minute bar.
      const incomingSource = Array.isArray(item.rawCandles) && item.rawCandles.length
        ? item.rawCandles
        : (Array.isArray(item.candles) ? item.candles : []);
      if (!incomingSource.length) continue;
      const incomingPruned = pruneCandlesToMaxDays(incomingSource, INTRADAY_MAX_DAYS);
      if (!incomingPruned.candles.length) continue;
      const incomingMaxTs = incomingPruned.candles[incomingPruned.candles.length - 1].ts;

      // Preserve previously stored session candles when an incremental/short-window pull arrives,
      // letting incoming bars/ticks update the active 5m candle in place while never letting a
      // stale pull overwrite fresher completed bars.
      const existingRow = selectExistingStmt.get(sym);
      const prevCandles = existingRow ? parseJsonSafe(existingRow.candles_json, []) : [];
      const existingLastTs = safeNum(existingRow?.last_ts, 0);
      const existingLtp = safeOptNum(existingRow?.ltp);
      const existingPrevClose = safeOptNum(existingRow?.prev_close);
      const isStalePull = existingLastTs > 0 && incomingMaxTs < existingLastTs;
      const combined = Array.isArray(prevCandles) && prevCandles.length
        ? (isStalePull
            ? (triggerSource !== 'kite_ws_live'
                ? [...prevCandles, ...incomingSource, ...prevCandles.filter((b) => Number(b?.ts) > incomingMaxTs)]
                : [...incomingSource, ...prevCandles])
            : [...prevCandles, ...incomingSource])
        : incomingSource;
      const { candles, days } = pruneCandlesToMaxDays(combined, INTRADAY_MAX_DAYS);
      if (!candles.length) continue;
      for (const d of days) allDays.add(d);
      const last = candles[candles.length - 1];
      const rawLtp = safeOptNum(item.ltp);
      // Never overwrite a newer stored LTP with a stale pull's quote
      let ltp = last.c;
      if (!isStalePull && rawLtp != null && rawLtp > 0) {
        ltp = rawLtp;
      } else if (isStalePull && existingLtp != null && existingLtp > 0) {
        ltp = existingLtp;
      }
      const rawPrev = safeOptNum(item.prevClose);
      let prevClose = 0;
      if (days.length >= 2) {
        const prevDay = days[days.length - 2];
        const prevBars = candles.filter((b) => b.istDate === prevDay);
        if (prevBars.length) prevClose = prevBars[prevBars.length - 1].c;
      }
      if (prevClose <= 0 && rawPrev != null && rawPrev > 0) {
        prevClose = rawPrev;
      } else if (prevClose <= 0 && existingPrevClose != null && existingPrevClose > 0) {
        prevClose = existingPrevClose;
      }
      const dayChg = prevClose > 0 ? Number((ltp - prevClose).toFixed(2)) : safeNum(item.dayChg, 0);
      const dayPct = prevClose > 0 ? Number(((dayChg / prevClose) * 100).toFixed(2)) : safeNum(item.dayPct, 0);

      // Compute latest-session O/H/L/V directly from the latest IST day's 5m candles
      const { sessOpen, sessHigh, sessLow, sessVol } = computeLatestSessionOhlcv(candles, days);

      upsertStmt.run(
        sym,
        String(item.name || sym).slice(0, 120),
        String(item.sector || 'Other').slice(0, 80),
        JSON.stringify(candles),
        JSON.stringify(days),
        candles.length,
        last.ts,
        ltp,
        prevClose,
        dayChg,
        dayPct,
        sessOpen,
        sessHigh,
        sessLow,
        sessVol,
        safePulledAt
      );
      savedCount += 1;
    }

    if (Array.isArray(validSyms)) {
      const keepSet = new Set(validSyms.map(cleanSym).filter(Boolean));
      if (keepSet.size >= 40) {
        const existing = db.prepare('SELECT sym FROM intraday_candles').all();
        const delStmt = db.prepare('DELETE FROM intraday_candles WHERE sym = ?');
        for (const row of existing) {
          if (!keepSet.has(row.sym)) delStmt.run(row.sym);
        }
      }
    }

    const retainedDays = [...allDays].sort().slice(-INTRADAY_MAX_DAYS);
    if (stampPullMeta) {
      const metaPayload = {
        lastPulledAt: safePulledAt,
        triggerSource: String(triggerSource || 'manual').slice(0, 40),
        source: String(source || 'Yahoo Finance (NSE 5m)').slice(0, 60),
        stockCount: savedCount,
        retainedDays,
      };
      db.prepare(
        'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
      ).run(META_PULL_KEY, JSON.stringify(metaPayload));
    }

    return { savedCount, retainedDays, pulledAt: safePulledAt };
  });
}

let pullMetaCache = { token: '', meta: null, cacheSig: '' };

function clonePullMeta(m) {
  if (!m) return null;
  return {
    ...m,
    retainedDays: Array.isArray(m.retainedDays) ? [...m.retainedDays] : [],
    lastMorningPurge: m.lastMorningPurge && typeof m.lastMorningPurge === 'object' ? { ...m.lastMorningPurge } : null,
  };
}

export function getIntradayPullMeta() {
  const token = getDbVersionToken();
  if (pullMetaCache.meta && pullMetaCache.token === token) return clonePullMeta(pullMetaCache.meta);
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(META_PULL_KEY);
  const parsed = parseJsonSafe(row?.value, null);
  const purgeRow = db.prepare('SELECT value FROM meta WHERE key = ?').get(META_PURGE_KEY);
  const purgeMeta = parseJsonSafe(purgeRow?.value, null);
  const countRow = db
    .prepare('SELECT COUNT(*) AS n, MAX(updated_at) AS latest, MAX(last_ts) AS max_ts, COALESCE(SUM(candle_count), 0) AS total_bars FROM intraday_candles')
    .get();
  const meta = {
    lastPulledAt: parsed?.lastPulledAt || countRow?.latest || null,
    triggerSource: parsed?.triggerSource || null,
    source: parsed?.source || 'Yahoo Finance (NSE 5m)',
    stockCount: Number(countRow?.n || 0),
    retainedDays: Array.isArray(parsed?.retainedDays) ? parsed.retainedDays.slice(-INTRADAY_MAX_DAYS) : [],
    purgeHhmmIst: INTRADAY_PURGE_HHMM,
    lastMorningPurge: purgeMeta || null,
  };
  const cacheSig = [
    meta.lastPulledAt || '',
    meta.stockCount,
    countRow?.latest || '',
    Number(countRow?.max_ts || 0),
    Number(countRow?.total_bars || 0),
    INTRADAY_STRATEGY_VERSION,
  ].join('|');
  pullMetaCache = { token, meta, cacheSig };
  return clonePullMeta(meta);
}

export function getIntradayCandleCacheSig() {
  getIntradayPullMeta();
  return pullMetaCache.cacheSig;
}

export function listIntradayCandleRows() {
  const rows = db.prepare('SELECT * FROM intraday_candles ORDER BY sym ASC').all();
  return rows.map(mapCandleRow);
}

export function getIntradayCandleRow(sym) {
  const s = cleanSym(sym);
  if (!s) return null;
  const row = db.prepare('SELECT * FROM intraday_candles WHERE sym = ?').get(s);
  return row ? mapCandleRow(row) : null;
}

/**
 * Re-prune any legacy stored rows in `intraday_candles` that still contain non-5m interim
 * timestamps or phantom 15:30 closing-tick bars so persisted JSON & candle_count stay strict.
 */
export function sanitizeStoredIntradayCandles() {
  const rows = db.prepare('SELECT sym, candles_json, days_json, candle_count, last_ts FROM intraday_candles').all();
  const dirtySyms = [];
  for (const r of rows) {
    const rawCandles = parseJsonSafe(r.candles_json, []);
    const storedDays = parseJsonSafe(r.days_json, []);
    const alreadyOk = isAlreadyPrunedCandles(rawCandles, storedDays)
      && Number(r.candle_count || 0) === rawCandles.length
      && Number(r.last_ts || 0) === (rawCandles[rawCandles.length - 1]?.ts || 0);
    if (!alreadyOk) dirtySyms.push(r.sym);
  }
  if (!dirtySyms.length) return { cleaned: 0 };

  const getStmt = db.prepare('SELECT sym, candles_json, days_json, candle_count, last_ts FROM intraday_candles WHERE sym = ?');
  const updStmt = db.prepare(`
    UPDATE intraday_candles
    SET candles_json = ?, days_json = ?, candle_count = ?, last_ts = ?,
        session_open = ?, session_high = ?, session_low = ?, volume = ?
    WHERE sym = ?
  `);
  const delStmt = db.prepare('DELETE FROM intraday_candles WHERE sym = ?');
  return withWriteTx(() => {
    let cleaned = 0;
    for (const sym of dirtySyms) {
      const fresh = getStmt.get(sym);
      if (!fresh) continue;
      const rawCandles = parseJsonSafe(fresh.candles_json, []);
      const storedDays = parseJsonSafe(fresh.days_json, []);
      const alreadyOk = isAlreadyPrunedCandles(rawCandles, storedDays)
        && Number(fresh.candle_count || 0) === rawCandles.length
        && Number(fresh.last_ts || 0) === (rawCandles[rawCandles.length - 1]?.ts || 0);
      if (alreadyOk) continue;
      const { candles, days } = rawCandles.length ? pruneCandlesToMaxDays(rawCandles, INTRADAY_MAX_DAYS) : { candles: [], days: [] };
      if (!candles.length) {
        delStmt.run(sym);
        cleaned += 1;
        continue;
      }
      const last = candles[candles.length - 1];
      const { sessOpen, sessHigh, sessLow, sessVol } = computeLatestSessionOhlcv(candles, days);
      updStmt.run(
        JSON.stringify(candles),
        JSON.stringify(days),
        candles.length,
        last.ts,
        sessOpen,
        sessHigh,
        sessLow,
        sessVol,
        sym
      );
      cleaned += 1;
    }
    return { cleaned };
  });
}

export function getUserTradeBookClearedWatermark(sub) {
  if (!sub || typeof sub !== 'string') return null;
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(`${META_CLEARED_PREFIX}${sub}`);
  const parsed = parseJsonSafe(row?.value, null);
  if (!parsed || typeof parsed !== 'object') return null;
  const tradeDate = isStrictIsoDate(parsed.tradeDate) ? parsed.tradeDate : '';
  const clearedTs = safeOptNum(parsed.clearedTs);
  return tradeDate && clearedTs != null ? { tradeDate, clearedTs } : null;
}

export function resetUserTradeBookClearedWatermark(sub) {
  if (!sub || typeof sub !== 'string') return;
  db.prepare('DELETE FROM meta WHERE key = ?').run(`${META_CLEARED_PREFIX}${sub}`);
}

/**
 * Automatically delete prior-day intraday trade book entries every morning at 08:30 IST
 * (and immediately clean up any multi-day stale entries).
 * Performs a cheap read pre-check before opening a BEGIN IMMEDIATE write transaction so
 * idle 30s scheduler ticks never take unnecessary SQLite write locks.
 */
export function purgeExpiredIntradayTradeBook(nowDate = new Date(), { sub = null } = {}) {
  const { cutoffExclusive, todayIst, hhmm } = getPurgeCutoffDate(nowDate);
  if (sub != null && (typeof sub !== 'string' || !sub.trim())) {
    return { purgedCount: 0, todayIst, hhmm, cutoffExclusive };
  }
  const hasExpired = sub
    ? Boolean(db.prepare('SELECT 1 FROM intraday_trade_book WHERE sub = ? AND trade_date < ? LIMIT 1').get(sub, cutoffExclusive))
    : Boolean(db.prepare('SELECT 1 FROM intraday_trade_book WHERE trade_date < ? LIMIT 1').get(cutoffExclusive));

  const existingMeta = !sub
    ? parseJsonSafe(db.prepare('SELECT value FROM meta WHERE key = ?').get(META_PURGE_KEY)?.value, null)
    : null;
  const needsMetaStamp = !sub && hhmm >= INTRADAY_PURGE_HHMM && existingMeta?.day !== todayIst;

  if (!hasExpired && !needsMetaStamp) {
    return { purgedCount: 0, todayIst, hhmm, cutoffExclusive };
  }

  return withWriteTx(() => {
    const res = sub
      ? db.prepare('DELETE FROM intraday_trade_book WHERE sub = ? AND trade_date < ?').run(sub, cutoffExclusive)
      : db.prepare('DELETE FROM intraday_trade_book WHERE trade_date < ?').run(cutoffExclusive);
    const purgedCount = Number(res?.changes || 0);
    if (!sub && (purgedCount > 0 || needsMetaStamp)) {
      const prevCount = existingMeta?.day === todayIst ? Number(existingMeta?.purgedCount || 0) : 0;
      const meta = {
        day: todayIst,
        hhmm,
        cutoffExclusive,
        purgedCount: prevCount + purgedCount,
        at: (nowDate instanceof Date && !Number.isNaN(nowDate.getTime()) ? nowDate : new Date()).toISOString(),
      };
      db.prepare(
        'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
      ).run(META_PURGE_KEY, JSON.stringify(meta));
    }
    return { purgedCount, todayIst, hhmm, cutoffExclusive };
  });
}

/**
 * Sync generated BUY/SELL signals for a user into today's intraday trade book.
 * - Enforces next-morning 08:30 IST expiry purge first (unless `skipPurge` is true).
 * - Respects manual Clear Book watermark (`clearedTs`) unless `ignoreClearedWatermark` is true.
 * - Reconciles forming-candle repaint changes cleanly (updating `price` and removing flipped/vanished
 *   signals at the latest forming candle timestamp so no phantom opposite-side legs linger).
 */
export function syncIntradayTradeBookForUser(
  sub,
  entries,
  { nowDate = new Date(), skipPurge = false, ignoreClearedWatermark = false, formingCutoffs = null } = {}
) {
  if (!sub || typeof sub !== 'string') return { insertedOrUpdated: 0, purgedCount: 0 };
  const purge = skipPurge
    ? { purgedCount: 0, ...getPurgeCutoffDate(nowDate) }
    : purgeExpiredIntradayTradeBook(nowDate, { sub });
  const { cutoffExclusive } = purge;

  const list = Array.isArray(entries) ? entries : [];
  const hasReconciles = formingCutoffs instanceof Map && formingCutoffs.size > 0;
  if (!list.length && !hasReconciles && !ignoreClearedWatermark) return { insertedOrUpdated: 0, purgedCount: purge.purgedCount };

  const nowIso = (nowDate instanceof Date && !Number.isNaN(nowDate.getTime()) ? nowDate : new Date()).toISOString();
  const stmt = db.prepare(`
    INSERT INTO intraday_trade_book (
      id, sub, trade_date, symbol, strategy_id, strategy_name, signal, is_reversal,
      candle_ts, candle_time_ist, price, stop_loss, target, reason,
      status, exit_price, exit_ts, exit_time_ist, pnl_pct, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(sub, trade_date, symbol, strategy_id, candle_ts, signal) DO UPDATE SET
      strategy_name = excluded.strategy_name,
      is_reversal = excluded.is_reversal,
      price = excluded.price,
      stop_loss = excluded.stop_loss,
      target = excluded.target,
      reason = excluded.reason,
      status = excluded.status,
      exit_price = excluded.exit_price,
      exit_ts = excluded.exit_ts,
      exit_time_ist = excluded.exit_time_ist,
      pnl_pct = excluded.pnl_pct,
      updated_at = excluded.updated_at
  `);
  const selectScopeRowsStmt = db.prepare(
    'SELECT id, candle_ts, signal FROM intraday_trade_book WHERE sub = ? AND trade_date = ? AND symbol = ? AND strategy_id = ? AND candle_ts >= ?'
  );
  const delByIdStmt = db.prepare('DELETE FROM intraday_trade_book WHERE id = ? AND sub = ?');

  let count = 0;
  return withWriteTx(() => {
    if (ignoreClearedWatermark) {
      resetUserTradeBookClearedWatermark(sub);
    }
    const watermark = ignoreClearedWatermark ? null : getUserTradeBookClearedWatermark(sub);

    // Filter valid incoming entries inside the write tx so a concurrent clear watermark is always respected
    const validEntries = [];
    const validKeySet = new Set();
    for (const e of list) {
      if (!e || typeof e !== 'object') continue;
      const tradeDate = isStrictIsoDate(e.tradeDate) ? e.tradeDate : '';
      if (!tradeDate || tradeDate < cutoffExclusive) continue;
      const symbol = cleanSym(e.symbol);
      const strategyId = isValidIntradayStrategy(e.strategyId) ? e.strategyId : '';
      const signal = e.signal === 'BUY' || e.signal === 'SELL' ? e.signal : '';
      const candleTs = Math.floor(safeNum(e.candleTs, 0));
      const price = safeNum(e.price, 0);
      if (!symbol || !strategyId || !signal || candleTs <= 0 || price <= 0) continue;
      if (watermark && tradeDate <= watermark.tradeDate && candleTs <= watermark.clearedTs) continue;
      validEntries.push({ e, tradeDate, symbol, strategyId, signal, candleTs, price });
      validKeySet.add(`${tradeDate}|${symbol}|${strategyId}|${candleTs}|${signal}`);
    }
    // Reconcile evaluated scopes so forming-candle repaints across bar boundaries never leave phantom or conflicting OPEN rows
    if (hasReconciles) {
      for (const [, scope] of formingCutoffs) {
        if (!scope || !isStrictIsoDate(scope.tradeDate) || scope.tradeDate < cutoffExclusive) continue;
        const cleanScopeSym = cleanSym(scope.symbol);
        if (!cleanScopeSym || !isValidIntradayStrategy(scope.strategyId)) continue;
        const wmCutoff = watermark && scope.tradeDate <= watermark.tradeDate ? watermark.clearedTs + 1 : 0;
        const effectiveMinTs = Math.max(Math.floor(safeNum(scope.minFormingTs, 0)), wmCutoff);
        const existingScopeRows = selectScopeRowsStmt.all(
          sub,
          scope.tradeDate,
          cleanScopeSym,
          scope.strategyId,
          effectiveMinTs
        );
        for (const row of existingScopeRows) {
          const k = `${scope.tradeDate}|${cleanScopeSym}|${scope.strategyId}|${row.candle_ts}|${row.signal}`;
          if (!validKeySet.has(k)) {
            delByIdStmt.run(row.id, sub);
          }
        }
      }
    }

    const posOrNull = (v) => {
      const n = safeOptNum(v);
      return n != null && n > 0 ? n : null;
    };
    for (const { e, tradeDate, symbol, strategyId, signal, candleTs, price } of validEntries) {
      const status = isValidIntradayTradeStatus(e.status) ? e.status : 'OPEN';
      stmt.run(
        uid('itb'),
        sub,
        tradeDate,
        symbol,
        strategyId,
        String(e.strategyName || strategyId).slice(0, 80),
        signal,
        e.isReversal ? 1 : 0,
        candleTs,
        String(e.candleTimeIst || '').slice(0, 16),
        price,
        posOrNull(e.stopLoss),
        posOrNull(e.target),
        String(e.reason || '').slice(0, 240),
        status,
        posOrNull(e.exitPrice),
        safeOptNum(e.exitTs),
        String(e.exitTimeIst || '').slice(0, 16),
        safeOptNum(e.pnlPct),
        nowIso,
        nowIso
      );
      count += 1;
    }
    return { insertedOrUpdated: count, purgedCount: purge.purgedCount };
  });
}

export function listIntradayTradeBook(
  sub,
  { strategyId = '', signal = '', status = '', symbol = '', nowDate = new Date(), skipPurge = false } = {}
) {
  if (!sub || typeof sub !== 'string') return { items: [], purgedCount: 0 };
  const purge = skipPurge
    ? { purgedCount: 0, ...getPurgeCutoffDate(nowDate) }
    : purgeExpiredIntradayTradeBook(nowDate, { sub });

  if (
    (strategyId != null && typeof strategyId !== 'string')
    || (signal != null && typeof signal !== 'string')
    || (status != null && typeof status !== 'string')
    || (symbol != null && typeof symbol !== 'string')
  ) {
    return { items: [], purgedCount: purge.purgedCount, todayIst: purge.todayIst, hhmm: purge.hhmm };
  }
  const rawStrat = typeof strategyId === 'string' ? strategyId.trim() : '';
  const stratFilter = isValidIntradayStrategy(rawStrat) ? rawStrat : '';
  const rawSig = typeof signal === 'string' ? signal.trim().toUpperCase() : '';
  const sigFilter = rawSig === 'BUY' || rawSig === 'SELL' ? rawSig : '';
  const rawStatus = typeof status === 'string' ? status.trim().toUpperCase() : '';
  const statusFilter = isValidIntradayTradeStatus(rawStatus) ? rawStatus : '';
  const rawSym = typeof symbol === 'string' ? symbol.trim() : '';
  const symFilter = cleanSym(rawSym);
  if ((rawStrat && !stratFilter) || (rawSig && !sigFilter) || (rawStatus && !statusFilter) || (rawSym && !symFilter)) {
    return { items: [], purgedCount: purge.purgedCount, todayIst: purge.todayIst, hhmm: purge.hhmm };
  }

  // Push all filters into parameterized SQL BEFORE LIMIT 2000 so matching rows are never truncated.
  // Align TARGET / TRAIL / CLOSED / REVERSED semantics with isTradeTargetMet() across backend & UI.
  const rows = db
    .prepare(
      `SELECT * FROM intraday_trade_book
       WHERE sub = ?
         AND (? = '' OR strategy_id = ?)
         AND (? = '' OR signal = ?)
         AND (
           ? = ''
           OR (
             ? = 'TARGET' AND (
               status = 'TARGET'
               OR (
                 status IN ('TRAIL', 'CLOSED', 'REVERSED')
                 AND COALESCE(target, 0) > 0
                 AND COALESCE(exit_price, 0) > 0
                 AND (
                   (signal = 'BUY' AND exit_price >= target)
                   OR (signal = 'SELL' AND exit_price <= target)
                 )
               )
             )
           )
           OR (
             ? IN ('TRAIL', 'CLOSED', 'REVERSED')
             AND status = ?
             AND NOT (
               COALESCE(target, 0) > 0
               AND COALESCE(exit_price, 0) > 0
               AND (
                 (signal = 'BUY' AND exit_price >= target)
                 OR (signal = 'SELL' AND exit_price <= target)
               )
             )
           )
           OR (? IN ('OPEN', 'STOP') AND status = ?)
         )
         AND (? = '' OR symbol = ?)
       ORDER BY trade_date DESC, candle_ts DESC, symbol ASC
       LIMIT 2000`
    )
    .all(
      sub,
      stratFilter, stratFilter,
      sigFilter, sigFilter,
      statusFilter,
      statusFilter,
      statusFilter, statusFilter,
      statusFilter, statusFilter,
      symFilter, symFilter
    );

  return {
    items: rows.map(mapTradeBookRow),
    purgedCount: purge.purgedCount,
    todayIst: purge.todayIst,
    hhmm: purge.hhmm,
  };
}

export function listLoggedIntradayTradeBookStrategies(sub, cutoffExclusive = '') {
  if (!sub || typeof sub !== 'string') return [];
  const hasCutoff = typeof cutoffExclusive === 'string' && isStrictIsoDate(cutoffExclusive);
  const rows = hasCutoff
    ? db.prepare('SELECT DISTINCT strategy_id FROM intraday_trade_book WHERE sub = ? AND trade_date >= ?').all(sub, cutoffExclusive)
    : db.prepare('SELECT DISTINCT strategy_id FROM intraday_trade_book WHERE sub = ?').all(sub);
  return rows
    .map((r) => String(r?.strategy_id || '').trim())
    .filter((id) => isValidIntradayStrategy(id));
}

export function clearIntradayTradeBook(sub, { recordWatermark = true, nowDate = new Date() } = {}) {
  if (!sub || typeof sub !== 'string') return 0;
  const safeNow = nowDate instanceof Date && !Number.isNaN(nowDate.getTime()) ? nowDate : new Date();
  return withWriteTx(() => {
    const maxRow = db
      .prepare('SELECT trade_date, MAX(candle_ts) AS max_ts FROM intraday_trade_book WHERE sub = ? GROUP BY trade_date ORDER BY trade_date DESC LIMIT 1')
      .get(sub);
    const maxCandleRow = db.prepare('SELECT MAX(last_ts) AS max_ts FROM intraday_candles').get();
    const res = db.prepare('DELETE FROM intraday_trade_book WHERE sub = ?').run(sub);
    if (recordWatermark) {
      const { todayIst } = getPurgeCutoffDate(safeNow);
      const validMaxDate = isStrictIsoDate(maxRow?.trade_date) ? maxRow.trade_date : '';
      const wmDate = validMaxDate && validMaxDate > todayIst ? validMaxDate : todayIst;
      const wmTs = Math.max(
        safeNum(maxRow?.max_ts, 0),
        safeNum(maxCandleRow?.max_ts, 0),
        Math.floor(safeNow.getTime() / 1000)
      );
      db.prepare(
        'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
      ).run(`${META_CLEARED_PREFIX}${sub}`, JSON.stringify({ tradeDate: wmDate, clearedTs: wmTs }));
    } else {
      db.prepare('DELETE FROM meta WHERE key = ?').run(`${META_CLEARED_PREFIX}${sub}`);
    }
    return Number(res?.changes || 0);
  });
}
