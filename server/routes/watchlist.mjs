import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import * as store from '../../db.mjs';
import { ROOT, isUsExchange } from '../config.mjs';
import { buildWatchlistPrompt, createAntigravityConversation } from '../prompts.mjs';
import {
  buildSafeChildEnv,
  checkRateLimit,
  isAdminSession,
  makeTempJsonPath,
  patternsCache,
  readBody,
  sanitizeExch,
  sanitizeSub,
  sanitizeSym,
  unlinkTempFiles,
} from '../security.mjs';
import { isPlainObject, parseOptionalMarket, sendJson } from '../utils/http.mjs';
import { sendVersionedJson } from '../utils/responseCache.mjs';
import {
  ensureKiteEquityInstrumentsFresh,
  fetchKiteDailyCandlesBatch,
  fetchKiteOhlcQuotes,
  isKiteSessionActive,
} from '../utils/kiteConnect.mjs';
import {
  fetchIndmoneyDailyCandlesBatch,
  fetchIndmoneyOhlcQuotes,
  isIndmoneySessionActive,
} from '../utils/indmoneyApi.mjs';
import { refreshKiteTickerSubscriptions } from '../utils/kiteTicker.mjs';
import { optNum } from '../../src/utils/safePrimitives.js';

const execFileAsync = promisify(execFile);

async function fetchIndianWatchlistDirectlyViaKite(inSymbols, sub) {
  if (!inSymbols.length || !isKiteSessionActive()) {
    return { fetched: [], remaining: inSymbols };
  }
  await ensureKiteEquityInstrumentsFresh().catch(() => null);
  const nseMap = typeof store.getInstrumentTokenMap === 'function' ? store.getInstrumentTokenMap('NSE') : new Map();
  const bseMap = typeof store.getInstrumentTokenMap === 'function' ? store.getInstrumentTokenMap('BSE') : new Map();

  const quoteInstruments = [];
  for (const s of inSymbols) {
    const pref = s.exch === 'BSE' ? 'BSE' : 'NSE';
    const alt = pref === 'BSE' ? 'NSE' : 'BSE';
    quoteInstruments.push(`${pref}:${s.sym}`);
    quoteInstruments.push(`${alt}:${s.sym}`);
  }
  const [ohlcRes, dailyRes] = await Promise.all([
    fetchKiteOhlcQuotes(quoteInstruments).catch(() => ({ ok: false, data: {} })),
    fetchKiteDailyCandlesBatch(inSymbols, { lookbackDays: 380, maxSymbols: 20, minBars: 5 }).catch(() => ({ ok: false, candlesBySym: {} })),
  ]);
  const ohlcData = ohlcRes?.ok && isPlainObject(ohlcRes.data) ? ohlcRes.data : {};
  const dailyMap = dailyRes?.candlesBySym || {};
  const safeSub = sanitizeSub(sub);
  if (!safeSub) return { fetched: [], remaining: inSymbols };

  const fetched = [];
  const remaining = [];
  for (const s of inSymbols) {
    const pref = s.exch === 'BSE' ? 'BSE' : 'NSE';
    const alt = pref === 'BSE' ? 'NSE' : 'BSE';
    const qPref = ohlcData[`${pref}:${s.sym}`];
    const qAlt = ohlcData[`${alt}:${s.sym}`];
    const chosenExch = qPref?.last_price > 0 ? pref : (qAlt?.last_price > 0 ? alt : pref);
    const q = chosenExch === pref ? qPref : qAlt;
    const candles = dailyMap[s.sym] || dailyMap[`${s.sym}-BE`] || [];
    const ltp = optNum(q?.last_price) ?? (candles.length ? optNum(candles[candles.length - 1]?.close) : null);
    const prevClose = optNum(q?.ohlc?.close) ?? (candles.length >= 2 ? optNum(candles[candles.length - 2]?.close) : ltp);
    if (!candles.length || ltp == null || ltp <= 0) {
      remaining.push(s);
      continue;
    }
    const bare = s.sym.endsWith('-BE') ? s.sym.slice(0, -3) : s.sym;
    const tok = optNum(q?.instrument_token)
      ?? (chosenExch === 'BSE' ? (bseMap.get(s.sym) || bseMap.get(bare)) : (nseMap.get(s.sym) || nseMap.get(bare)))
      ?? 0;
    let candlesTmp = null;
    try {
      candlesTmp = makeTempJsonPath('meridian-wl-kite');
      fs.writeFileSync(candlesTmp, JSON.stringify(candles), { encoding: 'utf8', mode: 0o600 });
      const pyArgs = [
        path.join(ROOT, 'save_watchlist_item.py'),
        '--sym', s.sym,
        '--exch', chosenExch,
        '--token', String(Math.max(0, Math.trunc(tok))),
        '--ltp', String(ltp),
        '--prev-close', String(prevClose != null && prevClose > 0 ? prevClose : ltp),
        '--candles-file', candlesTmp,
        '--tech-source', 'kite',
        '--fetch-screener',
        '--user-sub', safeSub,
      ];
      await execFileAsync('python3', pyArgs, { timeout: 30_000, maxBuffer: 2 * 1024 * 1024, env: buildSafeChildEnv() });
      fetched.push(s.sym);
    } catch (err) {
      console.error(`[watchlist:kite-direct:${s.sym}]`, err?.message || err);
      remaining.push(s);
    } finally {
      unlinkTempFiles(candlesTmp);
    }
  }
  return { fetched, remaining };
}

async function fetchIndianWatchlistDirectlyViaIndmoney(inSymbols, sub) {
  if (!inSymbols.length || !isIndmoneySessionActive()) {
    return { fetched: [], remaining: inSymbols };
  }
  const quoteInstruments = [];
  for (const s of inSymbols) {
    const pref = s.exch === 'BSE' ? 'BSE' : 'NSE';
    const alt = pref === 'BSE' ? 'NSE' : 'BSE';
    quoteInstruments.push(`${pref}:${s.sym}`);
    quoteInstruments.push(`${alt}:${s.sym}`);
  }
  const [ohlcRes, dailyRes] = await Promise.all([
    fetchIndmoneyOhlcQuotes(quoteInstruments).catch(() => ({ ok: false, data: {} })),
    fetchIndmoneyDailyCandlesBatch(inSymbols, { lookbackDays: 380, maxSymbols: 20, minBars: 5 }).catch(() => ({ ok: false, candlesBySym: {} })),
  ]);
  const ohlcData = ohlcRes?.ok && isPlainObject(ohlcRes.data) ? ohlcRes.data : {};
  const dailyMap = dailyRes?.candlesBySym || {};
  const safeSub = sanitizeSub(sub);
  if (!safeSub) return { fetched: [], remaining: inSymbols };

  const fetched = [];
  const remaining = [];
  for (const s of inSymbols) {
    const pref = s.exch === 'BSE' ? 'BSE' : 'NSE';
    const alt = pref === 'BSE' ? 'NSE' : 'BSE';
    const qPref = ohlcData[`${pref}:${s.sym}`];
    const qAlt = ohlcData[`${alt}:${s.sym}`];
    const chosenExch = qPref?.last_price > 0 ? pref : (qAlt?.last_price > 0 ? alt : pref);
    const q = chosenExch === pref ? qPref : qAlt;
    const candles = dailyMap[s.sym] || dailyMap[`${s.sym}-BE`] || [];
    const ltp = optNum(q?.last_price) ?? (candles.length ? optNum(candles[candles.length - 1]?.close) : null);
    const prevClose = optNum(q?.ohlc?.close) ?? (candles.length >= 2 ? optNum(candles[candles.length - 2]?.close) : ltp);
    if (!candles.length || ltp == null || ltp <= 0) {
      remaining.push(s);
      continue;
    }
    let candlesTmp = null;
    try {
      candlesTmp = makeTempJsonPath('meridian-wl-indmoney');
      fs.writeFileSync(candlesTmp, JSON.stringify(candles), { encoding: 'utf8', mode: 0o600 });
      const pyArgs = [
        path.join(ROOT, 'save_watchlist_item.py'),
        '--sym', s.sym,
        '--exch', chosenExch,
        '--token', '0',
        '--ltp', String(ltp),
        '--prev-close', String(prevClose != null && prevClose > 0 ? prevClose : ltp),
        '--candles-file', candlesTmp,
        '--tech-source', 'indmoney',
        '--fetch-screener',
        '--user-sub', safeSub,
      ];
      await execFileAsync('python3', pyArgs, { timeout: 30_000, maxBuffer: 2 * 1024 * 1024, env: buildSafeChildEnv() });
      fetched.push(s.sym);
    } catch (err) {
      console.error(`[watchlist:indmoney-direct:${s.sym}]`, err?.message || err);
      remaining.push(s);
    } finally {
      unlinkTempFiles(candlesTmp);
    }
  }
  return { fetched, remaining };
}

export async function handleWatchlistRoutes(req, res, url, { session, sub }) {
  if (req.method === 'POST' && url.pathname === '/api/watchlist/fetch') {
    if (!isAdminSession(session)) {
      return sendJson(res, { ok: false, error: 'Host-level watchlist MCP fetch requires admin access.' }, 403);
    }
    if (!checkRateLimit(`wl:${sub}`, 10)) {
      return sendJson(res, { ok: false, error: 'Too many watchlist fetch requests. Please wait a minute.' }, 429);
    }
    const body = await readBody(req, 32 * 1024).catch(() => null);
    if (!isPlainObject(body)) {
      return sendJson(res, { ok: false, error: 'Invalid JSON body' }, 400);
    }
    if (!Array.isArray(body.symbols)) {
      return sendJson(res, { ok: false, error: 'symbols must be an array' }, 400);
    }
    const rawSymbols = body.symbols.slice(0, 20);
    for (const s of rawSymbols) {
      const mktCheck = parseOptionalMarket(s?.market);
      if (mktCheck.error) {
        return sendJson(res, { ok: false, error: mktCheck.error }, 400);
      }
    }
    const symbols = rawSymbols
      .map((s) => {
        const clean = sanitizeSym(s?.sym);
        const hasUsDot = /\.US$/i.test(clean);
        const hasInDot = /\.(?:IN|NS|BO)$/i.test(clean);
        const exchHint = /\.BO$/i.test(clean) ? 'BSE' : (/\.NS$/i.test(clean) ? 'NSE' : '');
        const mktU = parseOptionalMarket(s?.market).value;
        const isUs = hasUsDot ? true : (hasInDot ? false : (mktU === 'US' || (mktU !== 'IN' && isUsExchange(s?.exch))));
        const exch = isUs
          ? (isUsExchange(s?.exch) ? sanitizeExch(s?.exch, 'NASDAQ') : 'NASDAQ')
          : (exchHint || (isUsExchange(s?.exch) ? 'NSE' : sanitizeExch(s?.exch, 'NSE')));
        return { sym: clean ? clean.replace(/\.(?:US|IN|NS|BO)$/i, '') : clean, exch, market: isUs ? 'US' : 'IN' };
      })
      .filter((s) => s.sym)
      .slice(0, 20);
    if (!symbols.length) {
      return sendJson(res, { ok: false, error: 'No valid symbols provided' }, 400);
    }

    // Broker-first path for Indian watchlist stocks: Zerodha Kite Connect primary -> INDmoney API secondary,
    // paired with coherent TTM fundamentals from Screener.in (~2-4s, no external MCP conversation required).
    const inSymbols = symbols.filter((s) => s.market === 'IN');
    const usSymbols = symbols.filter((s) => s.market !== 'IN');
    let directFetched = [];
    let directSources = [];
    let remainingIn = inSymbols;
    if (remainingIn.length && isKiteSessionActive()) {
      const kiteRes = await fetchIndianWatchlistDirectlyViaKite(remainingIn, sub);
      if (kiteRes.fetched.length) {
        directFetched.push(...kiteRes.fetched);
        directSources.push('Zerodha Kite Connect');
      }
      remainingIn = kiteRes.remaining;
    }
    if (remainingIn.length && isIndmoneySessionActive()) {
      const indRes = await fetchIndianWatchlistDirectlyViaIndmoney(remainingIn, sub);
      if (indRes.fetched.length) {
        directFetched.push(...indRes.fetched);
        directSources.push('INDmoney API');
      }
      remainingIn = indRes.remaining;
    }
    if (directFetched.length) {
      patternsCache.delete(sub);
      refreshKiteTickerSubscriptions();
    }
    const fallbackSymbols = [...remainingIn, ...usSymbols];

    if (!fallbackSymbols.length && directFetched.length) {
      return sendJson(res, {
        ok: true,
        directKite: true,
        autoTriggered: false,
        fetched: directFetched,
        source: `${directSources.join(' + ')} + Screener.in`,
        watchlist: store.getWatchlist(sub),
      });
    }

    const tempFiles = [];
    const prompt = buildWatchlistPrompt(fallbackSymbols, sub, { tempFiles });
    let result;
    try {
      result = await createAntigravityConversation({
        title: `Meridian fetch: ${fallbackSymbols.map((s) => s.sym).join(', ').slice(0, 60)}`,
        tags: ['meridian', 'watchlist'],
        prompt,
      });
    } catch (err) {
      unlinkTempFiles(...tempFiles);
      throw err;
    }
    if (!result?.ok) unlinkTempFiles(...tempFiles);
    if (result.ok) {
      const wl = store.getWatchlist(sub);
      const keyOf = (s) => {
        const sym = String(s?.sym || '').trim().toUpperCase();
        const hasUsDot = /\.US$/i.test(sym);
        const hasInDot = /\.(?:IN|NS|BO)$/i.test(sym);
        const mktU = parseOptionalMarket(s?.market).value;
        const isUs = hasUsDot ? true : (hasInDot ? false : (mktU === 'US' || (mktU !== 'IN' && isUsExchange(s?.exch))));
        return `${isUs ? 'US' : 'IN'}:${sym.replace(/\.(?:US|IN|NS|BO)$/i, '')}`;
      };
      const keySet = new Set(fallbackSymbols.map(keyOf));
      const updated = (wl.items || []).map((it) =>
        keySet.has(keyOf(it)) ? { ...it, status: 'fetching', conversationId: result.conversationId, error: null } : it
      );
      store.saveWatchlist(sub, updated);
      patternsCache.delete(sub);
    }
    return sendJson(res, {
      ...result,
      ...(directFetched.length ? { directKite: true, fetched: directFetched, watchlist: store.getWatchlist(sub) } : {}),
    });
  }

  if (req.method === 'GET' && url.pathname === '/api/watchlist') {
    return sendVersionedJson(req, res, {
      cacheKey: `watchlist|${sub}`,
      compute: () => store.getWatchlist(sub),
    });
  }

  if (req.method === 'PUT' && url.pathname === '/api/watchlist') {
    if (!checkRateLimit(`wlput:${sub}`, 60)) {
      return sendJson(res, { ok: false, error: 'Rate limit exceeded' }, 429);
    }
    const body = await readBody(req, 256 * 1024).catch(() => null);
    if (!isPlainObject(body)) {
      return sendJson(res, { ok: false, error: 'Invalid JSON body' }, 400);
    }
    if (!Array.isArray(body.items)) {
      return sendJson(res, { ok: false, error: 'items array is required' }, 400);
    }
    const normMarket = (v) => {
      const s = typeof v === 'string' ? v.trim().toUpperCase() : '';
      return s === 'US' || s === 'IN' ? s : '';
    };
    const WL_STATUSES = new Set(['pending_fetch', 'fetching', 'ready']);
    const isAdmin = isAdminSession(session);
    const prevWl = store.getWatchlist(sub);
    const memberKeyOf = (it) => {
      const s = sanitizeSym(it?.sym);
      const hasUsDot = /\.US$/i.test(s);
      const hasInDot = /\.(?:IN|NS|BO)$/i.test(s);
      const mktU = normMarket(it?.market);
      const isUs = hasUsDot ? true : (hasInDot ? false : (mktU === 'US' || (mktU !== 'IN' && isUsExchange(it?.exch))));
      const sym = s ? s.replace(/\.(?:US|IN|NS|BO)$/i, '') : s;
      return sym ? `${isUs ? 'US' : 'IN'}:${sym}` : '';
    };
    const prevMembers = new Set((prevWl.items || []).map(memberKeyOf).filter(Boolean));
    const rawItems = body.items.slice(0, 500);
    for (const it of rawItems) {
      if (!isPlainObject(it) || typeof it.sym !== 'string') {
        return sendJson(res, { ok: false, error: 'Each watchlist item must be an object with a valid string symbol' }, 400);
      }
      const clean = sanitizeSym(it.sym);
      const bare = clean ? clean.replace(/\.(?:US|IN|NS|BO)$/i, '') : '';
      if (!bare) {
        return sendJson(res, { ok: false, error: 'Each watchlist item must include a valid symbol' }, 400);
      }
      if (JSON.stringify(it).length > 32_768) {
        return sendJson(res, { ok: false, error: 'Watchlist item exceeds maximum size (32 KB)' }, 400);
      }
      const mktCheck = parseOptionalMarket(it.market);
      if (mktCheck.error) {
        return sendJson(res, { ok: false, error: mktCheck.error }, 400);
      }
    }
    const items = rawItems
      .map((it) => {
        const clean = sanitizeSym(it.sym);
        const hasUsDot = /\.US$/i.test(clean);
        const hasInDot = /\.(?:IN|NS|BO)$/i.test(clean);
        const exchHint = /\.BO$/i.test(clean) ? 'BSE' : (/\.NS$/i.test(clean) ? 'NSE' : '');
        const mktU = normMarket(it.market);
        const isUs = hasUsDot ? true : (hasInDot ? false : (mktU === 'US' || (mktU !== 'IN' && isUsExchange(it.exch))));
        const exch = isUs
          ? (isUsExchange(it.exch) ? sanitizeExch(it.exch, 'NASDAQ') : 'NASDAQ')
          : (exchHint || (isUsExchange(it.exch) ? 'NSE' : sanitizeExch(it.exch, 'NSE')));
        const sym = clean ? clean.replace(/\.(?:US|IN|NS|BO)$/i, '') : clean;
        const status = typeof it.status === 'string' && WL_STATUSES.has(it.status) ? it.status : 'pending_fetch';
        const addedAt = typeof it.addedAt === 'string' && /^\d{4}-\d{2}-\d{2}(?:T[0-9:.+-]+Z?)?$/.test(it.addedAt.trim()) && Number.isFinite(Date.parse(it.addedAt.trim()))
          ? it.addedAt.trim().slice(0, 40)
          : undefined;
        return { ...it, sym, exch, market: isUs ? 'US' : 'IN', status, ...(addedAt ? { addedAt } : { addedAt: undefined }) };
      })
      .filter((it) => it.sym)
      .slice(0, 500);
    const saved = store.saveWatchlist(sub, items, { enforceVerifiedReady: !isAdmin });
    const nextMembers = new Set((saved.items || []).map(memberKeyOf).filter(Boolean));
    const membershipChanged =
      prevMembers.size !== nextMembers.size ||
      [...nextMembers].some((k) => !prevMembers.has(k));
    if (membershipChanged) {
      patternsCache.delete(sub);
      refreshKiteTickerSubscriptions();
    }
    return sendJson(res, saved);
  }

  return false;
}
