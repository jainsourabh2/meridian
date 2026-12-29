import { checkRateLimit, isAdminSession, readBody } from '../security.mjs';
import { isPlainObject } from '../utils/http.mjs';
import { getOptionChainAnalysis } from '../utils/optionChainFetcher.mjs';

const VALID_SYMBOLS = new Set(['NIFTY', 'BANKNIFTY']);
const VALID_EXPIRY_RE = /^\d{4}-\d{2}-\d{2}$/;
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
  return VALID_EXPIRY_RE.test(s) ? s : null;
}

function parseStrikesParam(raw) {
  if (raw == null || raw === '') return 15;
  const n = Number(raw);
  if (!Number.isFinite(n)) return null;
  return Math.max(6, Math.min(25, Math.round(n)));
}

export async function handleOptionChainRoutes(req, res, url, ctx) {
  const { session, sub } = ctx;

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
      res.end(JSON.stringify({ ok: false, error: 'expiry must be YYYY-MM-DD' }));
      return true;
    }
    const strikes = parseStrikesParam(url.searchParams.get('strikes'));
    if (strikes === null) {
      res.statusCode = 400;
      res.end(JSON.stringify({ ok: false, error: 'strikes must be a valid integer between 6 and 25' }));
      return true;
    }

    const result = await getOptionChainAnalysis({ symbol, expiry, strikes, force: false });
    if (!result.ok) {
      res.statusCode = result.code === 'KITE_SESSION_INACTIVE' ? 409 : 502;
    }
    res.end(JSON.stringify(result));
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
      res.end(JSON.stringify({ ok: false, error: 'expiry must be YYYY-MM-DD' }));
      return true;
    }
    const strikes = parseStrikesParam(body.strikes);
    if (strikes === null) {
      res.statusCode = 400;
      res.end(JSON.stringify({ ok: false, error: 'strikes must be a valid integer between 6 and 25' }));
      return true;
    }

    const isAdmin = isAdminSession(session);
    const coolKey = `${sub}:${symbol}`;
    const lastTs = lastUserRefreshAt.get(coolKey) || 0;
    const nowMs = Date.now();
    const force = isAdmin || (nowMs - lastTs >= REFRESH_COOLDOWN_MS);
    if (force) {
      if (lastUserRefreshAt.size > 500) lastUserRefreshAt.clear();
      lastUserRefreshAt.set(coolKey, nowMs);
    }

    const result = await getOptionChainAnalysis({ symbol, expiry, strikes, force });
    if (!result.ok) {
      res.statusCode = result.code === 'KITE_SESSION_INACTIVE' ? 409 : 502;
    }
    res.end(JSON.stringify(result));
    return true;
  }

  return false;
}
