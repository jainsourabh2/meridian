import * as store from '../../db.mjs';
import { isUsExchange } from '../config.mjs';
import { buildWatchlistPrompt, createAntigravityConversation } from '../prompts.mjs';
import {
  checkRateLimit,
  isAdminSession,
  patternsCache,
  readBody,
  sanitizeExch,
  sanitizeSym,
  unlinkTempFiles,
} from '../security.mjs';
import { isPlainObject, parseOptionalMarket, sendJson } from '../utils/http.mjs';
import { sendVersionedJson } from '../utils/responseCache.mjs';
import { refreshKiteTickerSubscriptions } from '../utils/kiteTicker.mjs';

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
    const tempFiles = [];
    const prompt = buildWatchlistPrompt(symbols, sub, { tempFiles });
    let result;
    try {
      result = await createAntigravityConversation({
        title: `Meridian fetch: ${symbols.map((s) => s.sym).join(', ').slice(0, 60)}`,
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
      const keySet = new Set(symbols.map(keyOf));
      const updated = (wl.items || []).map((it) =>
        keySet.has(keyOf(it)) ? { ...it, status: 'fetching', conversationId: result.conversationId, error: null } : it
      );
      store.saveWatchlist(sub, updated);
      patternsCache.delete(sub);
    }
    return sendJson(res, result);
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
