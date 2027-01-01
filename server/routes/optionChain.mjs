import { isStrictIsoDate } from '../../db/helpers.mjs';
import { optNum } from '../../src/utils/safePrimitives.js';
import { checkRateLimit, isAdminSession, readBody } from '../security.mjs';
import { isPlainObject } from '../utils/http.mjs';
import {
  generateDualIndexNextDaySignals,
  getOptionChainAnalysis,
  getStoredNextDaySignals,
} from '../utils/optionChainFetcher.mjs';

const VALID_SYMBOLS = new Set(['NIFTY', 'BANKNIFTY']);
const REFRESH_COOLDOWN_MS = 10_000;
const lastUserRefreshAt = new Map();

function parseSymbolParam(raw) {
  if (raw == null || raw === '') return 'NIFTY';
  if (typeof raw !== 'string') return null;
  const norm = raw.trim().toUpperCase().replace(/\s+/g, '');
  if (VALID_SYMBOLS.has(norm)) return norm;
  return null;
}

function parseExpiryParam(raw) {
  if (raw == null || raw === '') return '';
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  return isStrictIsoDate(s) ? s : null;
}

function parseStrikesParam(raw) {
  if (raw == null || raw === '') return 15;
  const n = optNum(raw);
  if (n == null || !Number.isInteger(n)) return null;
  return Math.max(6, Math.min(25, n));
}

function sanitizeOptionChainResult(result, isAdmin) {
  if (!result || typeof result !== 'object') return result;
  if (isAdmin) return result;
  const out = { ...result };
  delete out.tokenExpired;
  if (!out.ok) {
    out.error = (result.code === 'KITE_SESSION_INACTIVE' || result.tokenExpired)
      ? 'Live Option Chain feed requires an active Zerodha Kite Connect or INDmoney API daily session.'
      : 'Unable to fetch Option Chain quotes right now. Please retry shortly.';
  } else if (out.staleWarning) {
    out.staleWarning = out.isLive
      ? 'Using cached NFO contract list while live contract refresh recovers.'
      : 'Live Option Chain feed is currently inactive — showing last verified Option Chain snapshot.';
  }
  return out;
}

function pruneExpiredCooldowns(nowMs) {
  if (lastUserRefreshAt.size <= 500) return;
  for (const [k, ts] of lastUserRefreshAt.entries()) {
    if (nowMs - ts >= REFRESH_COOLDOWN_MS) lastUserRefreshAt.delete(k);
  }
  if (lastUserRefreshAt.size > 500) {
    const oldest = lastUserRefreshAt.keys().next().value;
    if (oldest) lastUserRefreshAt.delete(oldest);
  }
}

export async function handleOptionChainRoutes(req, res, url, ctx) {
  const { session, sub } = ctx;
  const isAdmin = isAdminSession(session);

  if (req.method === 'GET' && url.pathname === '/api/market/option-chain') {
    if (!checkRateLimit(`optchain_get:${sub}`, 90)) {
      res.statusCode = 429;
      res.end(JSON.stringify({ ok: false, error: 'Too many Option Chain requests. Please wait a minute.' }));
      return true;
    }
    const symbol = parseSymbolParam(url.searchParams.get('symbol'));
    if (!symbol) {
      res.statusCode = 400;
      res.end(JSON.stringify({ ok: false, error: 'symbol must be NIFTY or BANKNIFTY' }));
      return true;
    }
    const expiry = parseExpiryParam(url.searchParams.get('expiry'));
    if (expiry === null) {
      res.statusCode = 400;
      res.end(JSON.stringify({ ok: false, error: 'expiry must be a valid YYYY-MM-DD calendar date' }));
      return true;
    }
    const strikes = parseStrikesParam(url.searchParams.get('strikes'));
    if (strikes === null) {
      res.statusCode = 400;
      res.end(JSON.stringify({ ok: false, error: 'strikes must be an integer between 6 and 25' }));
      return true;
    }

    const result = await getOptionChainAnalysis({ symbol, expiry, strikes, force: false });
    if (!result.ok) {
      res.statusCode = (result.code === 'KITE_SESSION_INACTIVE' || result.tokenExpired) ? 409 : 502;
    }
    res.end(JSON.stringify(sanitizeOptionChainResult(result, isAdmin)));
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/api/market/option-chain/refresh') {
    if (!checkRateLimit(`optchain_ref:${sub}`, 20) || !checkRateLimit('optchain_ref:global', 40)) {
      res.statusCode = 429;
      res.end(JSON.stringify({ ok: false, error: 'Too many Option Chain refresh requests. Please wait a minute.' }));
      return true;
    }
    const body = await readBody(req, 4 * 1024).catch(() => null);
    if (!isPlainObject(body)) {
      res.statusCode = 400;
      res.end(JSON.stringify({ ok: false, error: 'Invalid JSON body' }));
      return true;
    }
    const symbol = parseSymbolParam(body.symbol);
    if (!symbol) {
      res.statusCode = 400;
      res.end(JSON.stringify({ ok: false, error: 'symbol must be NIFTY or BANKNIFTY' }));
      return true;
    }
    const expiry = parseExpiryParam(body.expiry);
    if (expiry === null) {
      res.statusCode = 400;
      res.end(JSON.stringify({ ok: false, error: 'expiry must be a valid YYYY-MM-DD calendar date' }));
      return true;
    }
    const strikes = parseStrikesParam(body.strikes);
    if (strikes === null) {
      res.statusCode = 400;
      res.end(JSON.stringify({ ok: false, error: 'strikes must be an integer between 6 and 25' }));
      return true;
    }

    const coolKey = `${sub}:${symbol}`;
    const lastTs = lastUserRefreshAt.get(coolKey) || 0;
    const nowMs = Date.now();
    const force = isAdmin || (nowMs - lastTs >= REFRESH_COOLDOWN_MS);
    if (force) {
      pruneExpiredCooldowns(nowMs);
      lastUserRefreshAt.set(coolKey, nowMs);
    }

    const result = await getOptionChainAnalysis({ symbol, expiry, strikes, force });
    if (!result.ok) {
      res.statusCode = (result.code === 'KITE_SESSION_INACTIVE' || result.tokenExpired) ? 409 : 502;
    }
    res.end(JSON.stringify(sanitizeOptionChainResult(result, isAdmin)));
    return true;
  }

  if (req.method === 'GET' && url.pathname === '/api/market/option-chain/next-day-signals') {
    if (!checkRateLimit(`optchain_sig_get:${sub}`, 60)) {
      res.statusCode = 429;
      res.end(JSON.stringify({ ok: false, error: 'Too many Next-Day Signal requests. Please wait a minute.' }));
      return true;
    }
    const stored = getStoredNextDaySignals();
    res.end(JSON.stringify(stored));
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/api/market/option-chain/next-day-signals/refresh') {
    if (!checkRateLimit(`optchain_sig_ref:${sub}`, 12) || !checkRateLimit('optchain_sig_ref:global', 24)) {
      res.statusCode = 429;
      res.end(JSON.stringify({ ok: false, error: 'Too many Next-Day Signal refresh requests. Please wait a minute.' }));
      return true;
    }
    const body = await readBody(req, 2 * 1024).catch(() => ({}));
    if (body !== null && !isPlainObject(body)) {
      res.statusCode = 400;
      res.end(JSON.stringify({ ok: false, error: 'Invalid JSON body' }));
      return true;
    }
    const coolKey = `${sub}:NEXTDAY`;
    const lastTs = lastUserRefreshAt.get(coolKey) || 0;
    const nowMs = Date.now();
    const force = isAdmin || (nowMs - lastTs >= REFRESH_COOLDOWN_MS);
    if (force) {
      pruneExpiredCooldowns(nowMs);
      lastUserRefreshAt.set(coolKey, nowMs);
    }
    const result = await generateDualIndexNextDaySignals({ triggerSource: 'manual', force });
    if (!result.ok) {
      res.statusCode = (result.code === 'KITE_SESSION_INACTIVE' || result.tokenExpired) ? 409 : 502;
    }
    res.end(JSON.stringify(sanitizeOptionChainResult(result, isAdmin)));
    return true;
  }

  return false;
}
