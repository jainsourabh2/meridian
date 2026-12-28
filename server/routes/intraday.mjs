import * as store from '../../db.mjs';
import { DEFAULT_INTRADAY_STRATEGY_ID, INTRADAY_MAX_DAYS, resolveIntradayStrategy } from '../../src/utils/intradayStrategies.js';
import { isNsePreMarketOrOpen } from '../../src/utils/marketClock.js';
import { checkRateLimit, isAdminSession, readBody, sanitizeSym } from '../security.mjs';
import { isPlainObject, sendJson } from '../utils/http.mjs';
import {
  buildIntradayWorkspacePayload,
  pullNifty50IntradayCandles,
  syncAndListIntradayTradeBook,
} from '../utils/intradayFetcher.mjs';
import { isKiteSessionActive } from '../utils/kiteConnect.mjs';
import { setKiteIntradayBackgroundHold } from '../utils/kiteTicker.mjs';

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
    const payload = buildIntradayWorkspacePayload(sub, { strategyId, sym });
    return sendJson(res, payload);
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
    const payload = buildIntradayWorkspacePayload(sub, { strategyId, sym, syncTradeBook: false });
    return sendJson(res, payload);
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
    return sendJson(res, { ok: true, cleared });
  }

  return false;
}
