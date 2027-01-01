import * as store from '../../db.mjs';
import {
  DEFAULT_INTRADAY_TRADE_CAPITAL,
  INTRADAY_BAR_SEC,
  INTRADAY_CAPITAL_PRESETS,
  INTRADAY_POST_DAY_UNLOCK_HHMM,
} from '../../src/utils/intradayConstants.js';
import { getPurgeCutoffDate } from '../../src/utils/intradayIndicators.js';
import { DEFAULT_INTRADAY_STRATEGY_ID, INTRADAY_AUTO_SETTLE_HHMM, INTRADAY_MAX_DAYS, getIstDateAndHhmm, resolveIntradayStrategy } from '../../src/utils/intradayStrategies.js';
import { isNsePreMarketOrOpen } from '../../src/utils/marketClock.js';
import { optNum } from '../../src/utils/safePrimitives.js';
import { checkRateLimit, isAdminSession, readBody, sanitizeSym } from '../security.mjs';
import { isPlainObject, sendJson } from '../utils/http.mjs';
import { sendVersionedJson } from '../utils/responseCache.mjs';
import {
  buildIntradayPostDayPayload,
  buildIntradayWorkspacePayload,
  isNseIntradayLiveNow,
  pullNifty50IntradayCandles,
  syncAndListIntradayTradeBook,
} from '../utils/intradayFetcher.mjs';
import { flushIntradayWsBarsIfDirty } from '../utils/intradayWsEngine.mjs';
import { isKiteSessionActive } from '../utils/kiteConnect.mjs';
import { getKiteTickerStatus, setKiteIntradayBackgroundHold } from '../utils/kiteTicker.mjs';

const intradaySyncedKeys = new Set();
const MAX_INTRADAY_SYNCED_KEYS = 256;

function recordSyncedIntradayKey(key) {
  if (intradaySyncedKeys.size >= MAX_INTRADAY_SYNCED_KEYS) {
    intradaySyncedKeys.delete(intradaySyncedKeys.values().next().value);
  }
  intradaySyncedKeys.add(key);
}

function intradayStateToken(nowDate = new Date()) {
  const { day, hhmm } = getIstDateAndHhmm(nowDate);
  const { cutoffExclusive } = getPurgeCutoffDate(nowDate);
  const settlePhase = hhmm >= INTRADAY_AUTO_SETTLE_HHMM ? '1520+' : 'pre1520';
  const live = isNseIntradayLiveNow(nowDate) ? 1 : 0;
  const barBucket = live ? Math.floor(nowDate.getTime() / (INTRADAY_BAR_SEC * 1000)) : 0;
  const kite = isKiteSessionActive() ? 1 : 0;
  const ws = getKiteTickerStatus({ isAdmin: false }).intradayRealtimeActive ? 1 : 0;
  if (ws || live) {
    try { flushIntradayWsBarsIfDirty(1_500); } catch {}
  }
  const candleSig = store.getIntradayCandleCacheSig() || '';
  return `${store.getDbVersionToken()}|${candleSig}|${day}|${cutoffExclusive}|${settlePhase}|${live}|${barBucket}|${kite}|${ws}`;
}

export async function handleIntradayRoutes(req, res, url, { session, sub }) {
  const isAdmin = isAdminSession(session);

  if (req.method === 'GET' && url.pathname === '/api/market/intraday') {
    if (!checkRateLimit(`intraday_get:${sub}`, 90)) {
      return sendJson(res, { ok: false, error: 'Rate limit exceeded' }, 429);
    }
    const strategyId = resolveIntradayStrategy(url.searchParams.get('strategy') || DEFAULT_INTRADAY_STRATEGY_ID).id;
    const sym = sanitizeSym(url.searchParams.get('sym') || '').replace(/\.(?:IN|NS|BO)$/i, '');
    const meta = store.getIntradayPullMeta();
    // Bootstrap or backfill 15-day Nifty 50 5-min history automatically if empty, degraded, or < 10 days retained
    if (meta.stockCount < 40 || (meta.retainedDays?.length || 0) < Math.min(10, INTRADAY_MAX_DAYS)) {
      await pullNifty50IntradayCandles({ triggerSource: 'auto_init', force: false }).catch(() => null);
    }
    if (isKiteSessionActive() && isNsePreMarketOrOpen()) {
      setKiteIntradayBackgroundHold(true);
    }
    const verTok = intradayStateToken();
    const syncKey = `${sub}|${strategyId}|${verTok}`;
    if (intradaySyncedKeys.has(syncKey)) {
      return sendVersionedJson(req, res, {
        versionToken: verTok,
        cacheKey: `intraday_ws|${sub}|${strategyId}|${sym || 'RELIANCE'}`,
        compute: () => buildIntradayWorkspacePayload(sub, { strategyId, sym, syncTradeBook: false }),
      });
    }
    const payload = buildIntradayWorkspacePayload(sub, { strategyId, sym });
    const postTok = intradayStateToken();
    recordSyncedIntradayKey(`${sub}|${strategyId}|${postTok}`);
    return sendVersionedJson(req, res, {
      versionToken: postTok,
      cacheKey: `intraday_ws|${sub}|${strategyId}|${sym || 'RELIANCE'}`,
      compute: () => payload,
    });
  }

  if (req.method === 'GET' && url.pathname === '/api/market/intraday/stock') {
    if (!checkRateLimit(`intraday_stk:${sub}`, 120)) {
      return sendJson(res, { ok: false, error: 'Rate limit exceeded' }, 429);
    }
    const strategyId = resolveIntradayStrategy(url.searchParams.get('strategy') || DEFAULT_INTRADAY_STRATEGY_ID).id;
    const sym = sanitizeSym(url.searchParams.get('sym') || '').replace(/\.(?:IN|NS|BO)$/i, '');
    if (!sym) {
      return sendJson(res, { ok: false, error: 'Valid Nifty 50 symbol is required.' }, 400);
    }
    const verTok = intradayStateToken();
    return sendVersionedJson(req, res, {
      versionToken: verTok,
      cacheKey: `intraday_stk|${sub}|${strategyId}|${sym}`,
      compute: () => buildIntradayWorkspacePayload(sub, { strategyId, sym, syncTradeBook: false }),
    });
  }

  if (req.method === 'POST' && url.pathname === '/api/market/intraday/refresh') {
    let body;
    try {
      body = await readBody(req, 8 * 1024);
    } catch {
      return sendJson(res, { ok: false, error: 'Invalid or oversized JSON payload.' }, 400);
    }
    if (!isPlainObject(body)) {
      return sendJson(res, { ok: false, error: 'Request body must be a JSON object.' }, 400);
    }
    if (body.mode !== undefined && body.mode !== null && body.mode !== '') {
      if (body.mode !== 'auto' && body.mode !== 'manual') {
        return sendJson(res, { ok: false, error: 'mode must be auto or manual' }, 400);
      }
    }
    const isAuto = body.mode === 'auto';
    const rateKey = isAuto ? `intraday_auto:${sub}` : `intraday_ref:${sub}`;
    if (!checkRateLimit(rateKey, isAuto ? 15 : 20) || (!isAdmin && !checkRateLimit('intraday_ref:global', 30))) {
      return sendJson(res, { ok: false, error: 'Too many intraday candle refresh requests. Please wait a minute.' }, 429);
    }
    const strategyId = resolveIntradayStrategy(body.strategy || DEFAULT_INTRADAY_STRATEGY_ID).id;
    const sym = sanitizeSym(body.sym || '').replace(/\.(?:IN|NS|BO)$/i, '');
    if (body.syncAllStrategies !== undefined && typeof body.syncAllStrategies !== 'boolean') {
      return sendJson(res, { ok: false, error: 'syncAllStrategies must be a boolean' }, 400);
    }
    if (body.force !== undefined && typeof body.force !== 'boolean') {
      return sendJson(res, { ok: false, error: 'force must be a boolean' }, 400);
    }
    const syncAllStrategies = body.syncAllStrategies === true;
    // Gate force-bypass strictly behind admin session (matches globalCues / fxRateSync security posture)
    const force = Boolean(isAdmin && !isAuto && body.force === true);

    const pullRes = await pullNifty50IntradayCandles({
      triggerSource: isAuto ? 'auto_2m' : 'manual',
      force,
    });
    if (!pullRes?.ok && store.getIntradayPullMeta().stockCount === 0) {
      return sendJson(res, { ok: false, error: pullRes?.error || 'Could not pull 5-minute Nifty 50 candles.' }, 502);
    }
    const payload = buildIntradayWorkspacePayload(sub, { strategyId, sym, syncAllStrategies });
    return sendJson(res, {
      ...payload,
      cached: Boolean(pullRes?.cached),
      marketClosed: Boolean(pullRes?.marketClosed),
      pullWarning: pullRes?.ok === false ? (pullRes.error || 'Using cached 5-minute candles') : null,
    });
  }

  if (req.method === 'GET' && url.pathname === '/api/market/intraday/tradebook') {
    if (!checkRateLimit(`intraday_tb:${sub}`, 90)) {
      return sendJson(res, { ok: false, error: 'Rate limit exceeded' }, 429);
    }
    const strategyId = url.searchParams.get('strategy') || '';
    const activeStrategyId = url.searchParams.get('activeStrategy') || '';
    const signal = (url.searchParams.get('signal') || '').toUpperCase();
    const status = (url.searchParams.get('status') || '').toUpperCase();
    const rawSym = String(url.searchParams.get('sym') || '').trim();
    const cleanSym = sanitizeSym(rawSym);
    const symbol = rawSym && !cleanSym ? rawSym : cleanSym.replace(/\.(?:IN|NS|BO)$/i, '');
    const resTb = syncAndListIntradayTradeBook(sub, { strategyId, activeStrategyId, signal, status, symbol });
    return sendJson(res, { ok: true, ...resTb });
  }

  if (req.method === 'GET' && url.pathname === '/api/market/intraday/post-day-analysis') {
    if (!checkRateLimit(`intraday_pda:${sub}`, 90)) {
      return sendJson(res, { ok: false, error: 'Rate limit exceeded' }, 429);
    }
    const rawDate = String(url.searchParams.get('date') || '').trim();
    if (rawDate && !/^\d{4}-\d{2}-\d{2}$/.test(rawDate)) {
      return sendJson(res, { ok: false, error: 'date must be YYYY-MM-DD' }, 400);
    }
    const rawScope = String(url.searchParams.get('scope') || 'AUTO').trim().toUpperCase();
    if (!['AUTO', 'TRADEBOOK', 'STRATEGY'].includes(rawScope)) {
      return sendJson(res, { ok: false, error: 'scope must be AUTO, TRADEBOOK, or STRATEGY' }, 400);
    }
    const strategyId = resolveIntradayStrategy(url.searchParams.get('strategy') || DEFAULT_INTRADAY_STRATEGY_ID).id;
    const rawCapStr = url.searchParams.get('capital');
    let capitalPerTrade = DEFAULT_INTRADAY_TRADE_CAPITAL;
    if (rawCapStr !== null && rawCapStr !== '') {
      const parsedCap = optNum(rawCapStr);
      if (parsedCap == null || !INTRADAY_CAPITAL_PRESETS.includes(parsedCap)) {
        return sendJson(res, { ok: false, error: 'Invalid capital preset' }, 400);
      }
      capitalPerTrade = parsedCap;
    }
    const verTok = intradayStateToken();
    const { day: pdaDay, hhmm: pdaHhmm } = getIstDateAndHhmm(new Date());
    const pdaGate = pdaHhmm >= INTRADAY_POST_DAY_UNLOCK_HHMM ? 'post' : 'pre';
    return sendVersionedJson(req, res, {
      versionToken: `${verTok}|${pdaDay}|${pdaGate}`,
      cacheKey: `intraday_pda|${sub}|${rawDate || 'latest'}|${rawScope}|${strategyId}|${capitalPerTrade}|${pdaGate}`,
      compute: () => buildIntradayPostDayPayload(sub, {
        date: rawDate,
        scope: rawScope,
        strategyId,
        capitalPerTrade,
      }),
    });
  }

  if (req.method === 'POST' && url.pathname === '/api/market/intraday/tradebook/clear') {
    let body;
    try {
      body = await readBody(req, 2 * 1024);
    } catch {
      return sendJson(res, { ok: false, error: 'Invalid or oversized JSON payload.' }, 400);
    }
    if (!isPlainObject(body)) {
      return sendJson(res, { ok: false, error: 'Request body must be a JSON object.' }, 400);
    }
    if (!checkRateLimit(`intraday_clr:${sub}`, 15)) {
      return sendJson(res, { ok: false, error: 'Rate limit exceeded' }, 429);
    }
    const cleared = store.clearIntradayTradeBook(sub, { recordWatermark: true });
    intradaySyncedKeys.clear();
    return sendJson(res, { ok: true, cleared });
  }

  return false;
}
