import crypto from 'node:crypto';
import * as store from '../../db.mjs';
import { isUsExchange, isUsHolding } from '../config.mjs';
import { getIstDateAndHhmm } from '../../src/utils/intradayStrategies.js';
import { optNum } from '../../src/utils/safePrimitives.js';
import { decryptChannelSecret, encryptChannelSecret } from './channelDelivery.mjs';
import { isPlainObject, requestPinnedHttps, resolvePublicHttpsTarget } from './http.mjs';
import {
  KITE_API_KEY_RE,
  KITE_INSTRUMENT_RE,
  KITE_QUOTE_INSTRUMENT_RE,
  KITE_SECRET_RE,
  extractKiteRequestToken,
  getKiteExpiresHint,
  getKiteSessionDay,
  maskKiteKey,
  parseKite5mCandles,
  parseKiteDailyCandles,
  shiftIsoDate,
} from './kiteParsers.mjs';

export {
  extractKiteRequestToken,
  getKiteExpiresHint,
  getKiteSessionDay,
  maskKiteKey,
  parseKite5mCandles,
  parseKiteDailyCandles,
  shiftIsoDate,
};

const KITE_API_HOST = 'api.kite.trade';
const KITE_LOGIN_BASE = 'https://kite.zerodha.com/connect/login';
const KITE_HISTORICAL_SLOT_MS = 360; // <= 2.77 req/sec globally, strictly below Zerodha's 3 req/sec limit
const KITE_QUOTE_CHUNK_GAP_MS = 1050; // <= 1 req/sec quote API limit across >450-symbol chunks

let cachedKiteTarget = { target: null, expiresAt: 0 };
let inflightTargetResolve = null;
let globalNextHistoricalSlotMs = 0;
const sessionClearedListeners = new Set();
const sessionActivatedListeners = new Set();

export function onKiteSessionCleared(fn) {
  if (typeof fn === 'function') sessionClearedListeners.add(fn);
  return () => sessionClearedListeners.delete(fn);
}

export function onKiteSessionActivated(fn) {
  if (typeof fn === 'function') sessionActivatedListeners.add(fn);
  return () => sessionActivatedListeners.delete(fn);
}

function notifySessionActivated(accessToken) {
  for (const fn of [...sessionActivatedListeners]) {
    try { fn(accessToken); } catch {}
  }
}

function notifySessionCleared(reason) {
  for (const fn of sessionClearedListeners) {
    try { fn(reason); } catch {}
  }
}

/**
 * Abortable global pacer shared across ALL Kite historical callers (5m intraday + 1D daily sync)
 * so concurrent workers or overlapping syncs never exceed Zerodha's 3 req/sec rate limit.
 */
export async function scheduleKiteHistoricalSlot(signal = null) {
  if (signal?.aborted) return false;
  const now = Date.now();
  const waitMs = Math.max(0, globalNextHistoricalSlotMs - now);
  globalNextHistoricalSlotMs = Math.max(now, globalNextHistoricalSlotMs) + KITE_HISTORICAL_SLOT_MS;
  if (waitMs <= 0) return !signal?.aborted;
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener?.('abort', onAbort);
      resolve(!signal?.aborted);
    }, waitMs);
    if (typeof timer.unref === 'function') timer.unref();
    if (signal) {
      if (signal.aborted) {
        clearTimeout(timer);
        resolve(false);
      } else {
        signal.addEventListener('abort', onAbort, { once: true });
      }
    }
  });
}

function kiteKeyFingerprint(k) {
  return k ? crypto.createHash('sha256').update(String(k), 'utf8').digest('hex').slice(0, 16) : '';
}

function readKiteStateInternal() {
  const raw = typeof store.getKiteConnectMeta === 'function' ? store.getKiteConnectMeta() : {};
  const envKey = String(process.env.KITE_API_KEY || '').trim();
  const envSecret = String(process.env.KITE_API_SECRET || '').trim();
  const apiKey = String(raw.apiKey || envKey || '').trim();
  const dbSecret = raw.apiSecretEnc ? decryptChannelSecret(raw.apiSecretEnc, 'kite:apiSecret') : '';
  const apiSecret = dbSecret || envSecret;
  const dbAccess = raw.accessTokenEnc ? decryptChannelSecret(raw.accessTokenEnc, 'kite:accessToken') : '';
  const curDay = getKiteSessionDay();
  const storedDay = String(raw.sessionDay || '');
  const keyMatches = !raw.sessionKeyHash || String(raw.sessionKeyHash) === kiteKeyFingerprint(apiKey);
  const sessionValid = Boolean(apiKey && dbAccess && storedDay && storedDay === curDay && keyMatches);
  return {
    raw,
    apiKey,
    apiKeySource: raw.apiKey ? 'db' : (envKey ? 'env' : 'none'),
    apiSecret,
    hasSecret: Boolean(apiSecret),
    secretSource: dbSecret ? 'db' : (envSecret ? 'env' : 'none'),
    accessToken: sessionValid ? dbAccess : '',
    sessionActive: sessionValid,
    sessionDay: storedDay || null,
    userId: String(raw.userId || ''),
    userName: String(raw.userName || ''),
    connectedAt: raw.connectedAt || null,
  };
}

export function isKiteSessionActive() {
  return readKiteStateInternal().sessionActive;
}

/**
 * Internal server-side WebSocket credential accessor (never expose to browser/API responses).
 */
export function getKiteWsAuth() {
  const st = readKiteStateInternal();
  if (!st.sessionActive || !st.apiKey || !st.accessToken) return null;
  return { apiKey: st.apiKey, accessToken: st.accessToken };
}

export function getKiteStatus({ origin = 'http://localhost:5179', isAdmin = false } = {}) {
  const st = readKiteStateInternal();
  const base = {
    configured: Boolean(st.apiKey),
    hasSecret: st.hasSecret,
    sessionActive: st.sessionActive,
    userId: '',
    userName: '',
    connectedAt: st.sessionActive ? st.connectedAt : null,
    expiresHint: st.sessionActive ? getKiteExpiresHint() : null,
  };
  if (!isAdmin) return base;
  const safeOrigin = String(origin || 'http://localhost:5179').replace(/\/+$/, '');
  return {
    ...base,
    userId: st.sessionActive ? st.userId : '',
    userName: st.sessionActive ? st.userName : '',
    apiKeyMasked: maskKiteKey(st.apiKey),
    apiKeySource: st.apiKeySource,
    secretSource: st.secretSource,
    sessionDay: st.sessionDay,
    loginUrl: st.apiKey ? `${KITE_LOGIN_BASE}?v=3&api_key=${encodeURIComponent(st.apiKey)}` : null,
    authStartPath: st.apiKey ? '/auth/kite/login' : null,
    redirectUrl: `${safeOrigin}/auth/kite/callback`,
  };
}

export function saveKiteCredentials({ apiKey, apiSecret, clearSecret = false, clearApiKey = false } = {}) {
  if (apiKey !== undefined && typeof apiKey !== 'string') {
    return { ok: false, error: 'Kite API key must be a string.' };
  }
  if (apiSecret !== undefined && typeof apiSecret !== 'string') {
    return { ok: false, error: 'Kite API secret must be a string.' };
  }
  if (typeof clearSecret !== 'boolean') {
    return { ok: false, error: 'clearSecret must be a boolean.' };
  }
  if (typeof clearApiKey !== 'boolean') {
    return { ok: false, error: 'clearApiKey must be a boolean.' };
  }
  const cur = readKiteStateInternal();
  const next = { ...cur.raw };
  let invalidatedSession = false;

  const stripSession = () => {
    delete next.accessTokenEnc;
    delete next.sessionKeyHash;
    delete next.sessionDay;
    delete next.connectedAt;
    delete next.userId;
    delete next.userName;
    invalidatedSession = true;
  };

  if (clearApiKey) {
    delete next.apiKey;
    stripSession();
  } else if (apiKey !== undefined) {
    const cleanKey = apiKey.trim();
    if (!cleanKey) {
      return { ok: false, error: 'Kite API key cannot be empty. Use Disconnect with clearCredentials to remove saved credentials.' };
    }
    if (!KITE_API_KEY_RE.test(cleanKey)) {
      return { ok: false, error: 'Invalid Kite API key format (expected 8–40 alphanumeric characters).' };
    }
    if (cur.apiKey && cur.apiKey !== cleanKey) {
      stripSession();
    }
    next.apiKey = cleanKey;
  }

  if (clearSecret) {
    delete next.apiSecretEnc;
    stripSession();
  } else if (apiSecret !== undefined) {
    const cleanSec = apiSecret.trim();
    if (!cleanSec) {
      return { ok: false, error: 'Kite API secret cannot be empty. Pass clearSecret: true to remove the saved secret.' };
    }
    if (!KITE_SECRET_RE.test(cleanSec)) {
      return { ok: false, error: 'Invalid Kite API secret format (expected 12–80 alphanumeric characters).' };
    }
    next.apiSecretEnc = encryptChannelSecret(cleanSec, 'kite:apiSecret');
  }

  next.updatedAt = new Date().toISOString();
  store.saveKiteConnectMeta(next);
  if (invalidatedSession) {
    notifySessionCleared('Kite Connect credentials changed.');
  }
  return { ok: true, status: getKiteStatus({ isAdmin: true }) };
}

export function clearKiteSession({ clearCredentials = false, expectedAccessToken = '', reason = 'Kite Connect session ended.' } = {}) {
  if (typeof clearCredentials !== 'boolean') {
    return { ok: false, error: 'clearCredentials must be a boolean.' };
  }
  const cur = readKiteStateInternal();
  // Guard against stale in-flight requests wiping a newly minted daily access token
  if (expectedAccessToken && cur.accessToken && cur.accessToken !== expectedAccessToken) {
    return { ok: true, skipped: true, status: getKiteStatus({ isAdmin: true }) };
  }
  const next = clearCredentials ? {} : { ...cur.raw };
  delete next.accessTokenEnc;
  delete next.sessionKeyHash;
  delete next.sessionDay;
  delete next.connectedAt;
  delete next.userId;
  delete next.userName;
  next.updatedAt = new Date().toISOString();
  store.saveKiteConnectMeta(next);
  notifySessionCleared(String(reason || 'Kite Connect session ended.'));
  return { ok: true, status: getKiteStatus({ isAdmin: true }) };
}

/**
 * Lightweight authenticated probe to detect revoked/expired Kite access tokens when
 * WebSocket HTTP 403 upgrade failures surface generically as close code 1006.
 */
export async function probeKiteSessionHealth() {
  return kiteApiRequest('/user/profile', {
    method: 'GET',
    requireSession: true,
    timeoutMs: 8_000,
    maxBytes: 64 * 1024,
  });
}

async function resolveKiteApiTarget(pathWithQuery) {
  const now = Date.now();
  let base = cachedKiteTarget.target && now <= cachedKiteTarget.expiresAt ? cachedKiteTarget.target : null;
  if (!base) {
    if (!inflightTargetResolve) {
      inflightTargetResolve = resolvePublicHttpsTarget(`https://${KITE_API_HOST}/`)
        .then((resolved) => {
          if (!resolved || resolved.hostname !== KITE_API_HOST) {
            throw new Error('Could not resolve api.kite.trade safely.');
          }
          cachedKiteTarget = { target: resolved, expiresAt: Date.now() + 5 * 60_000 };
          return resolved;
        })
        .finally(() => {
          inflightTargetResolve = null;
        });
    }
    base = await inflightTargetResolve;
  }
  return {
    ...base,
    path: pathWithQuery,
    url: `https://${KITE_API_HOST}${pathWithQuery}`,
  };
}

async function kiteApiRequest(pathWithQuery, { method = 'GET', formBody = null, requireSession = true, timeoutMs = 12_000, maxBytes = 4 * 1024 * 1024 } = {}) {
  const st = readKiteStateInternal();
  const headers = { 'X-Kite-Version': '3', Accept: 'application/json' };
  const usedAccessToken = requireSession ? st.accessToken : '';
  if (requireSession) {
    if (!st.sessionActive || !st.apiKey || !usedAccessToken) {
      return { ok: false, status: 409, tokenExpired: true, error: 'Kite Connect daily session is not active.' };
    }
    headers.Authorization = `token ${st.apiKey}:${usedAccessToken}`;
  }
  let body = null;
  if (formBody) {
    headers['Content-Type'] = 'application/x-www-form-urlencoded';
    body = new URLSearchParams(formBody).toString();
  }
  let resp;
  try {
    const target = await resolveKiteApiTarget(pathWithQuery);
    resp = await requestPinnedHttps(target, { method, headers, body, timeoutMs, maxBytes });
  } catch (err) {
    cachedKiteTarget = { target: null, expiresAt: 0 };
    return {
      ok: false,
      status: 502,
      tokenExpired: false,
      error: String(err?.message || 'Kite Connect network request failed.').slice(0, 180),
    };
  }
  let parsed = null;
  try {
    parsed = JSON.parse(resp.text || '{}', store.safeJsonReviver);
  } catch {
    parsed = null;
  }
  if (!resp.ok || !isPlainObject(parsed) || parsed.status !== 'success') {
    const errType = String(parsed?.error_type || '');
    const errMsg = String(
      parsed?.message || (resp.ok ? 'Malformed response from Kite Connect.' : `Kite Connect HTTP ${resp.status}`)
    ).slice(0, 180);
    const isTokenErr = resp.status === 403 && /TokenException/i.test(errType);
    if (isTokenErr && requireSession) {
      clearKiteSession({ clearCredentials: false, expectedAccessToken: usedAccessToken });
    }
    return {
      ok: false,
      status: resp.ok ? 502 : resp.status,
      tokenExpired: isTokenErr,
      errorType: errType,
      error: errMsg,
    };
  }
  return { ok: true, status: resp.status, data: parsed.data, raw: parsed };
}

export async function exchangeKiteRequestToken(rawInput) {
  const st = readKiteStateInternal();
  if (!st.apiKey) {
    return { ok: false, error: 'Kite API key is not configured.' };
  }
  if (!st.apiSecret) {
    return { ok: false, error: 'Kite API secret is required before signing in. Add your API secret first.' };
  }
  const reqToken = extractKiteRequestToken(rawInput);
  if (!reqToken) {
    return { ok: false, error: 'Invalid request_token. Paste the request_token or full Kite callback URL.' };
  }
  const checksum = crypto
    .createHash('sha256')
    .update(`${st.apiKey}${reqToken}${st.apiSecret}`, 'utf8')
    .digest('hex');

  const resp = await kiteApiRequest('/session/token', {
    method: 'POST',
    requireSession: false,
    formBody: {
      api_key: st.apiKey,
      request_token: reqToken,
      checksum,
    },
    timeoutMs: 12_000,
    maxBytes: 128 * 1024,
  });
  const accessToken = typeof resp.data?.access_token === 'string' ? resp.data.access_token.trim() : '';
  if (!resp.ok || !isPlainObject(resp.data) || !accessToken || /[\r\n]/.test(accessToken)) {
    return { ok: false, error: resp.error || 'Kite Connect token exchange failed.' };
  }

  // Re-read current state so concurrent credential changes/disconnects aren't clobbered or misbound
  const latest = readKiteStateInternal();
  if (!latest.apiKey || latest.apiKey !== st.apiKey || !latest.apiSecret || latest.apiSecret !== st.apiSecret) {
    return { ok: false, error: 'Kite Connect credentials changed during sign-in. Please try again.' };
  }
  const now = new Date().toISOString();
  const next = {
    ...latest.raw,
    accessTokenEnc: encryptChannelSecret(accessToken, 'kite:accessToken'),
    sessionKeyHash: kiteKeyFingerprint(st.apiKey),
    userId: String(resp.data.user_id || '').slice(0, 40),
    userName: String(resp.data.user_name || resp.data.user_shortname || '').slice(0, 80),
    connectedAt: now,
    sessionDay: getKiteSessionDay(),
    updatedAt: now,
  };
  store.saveKiteConnectMeta(next);
  notifySessionActivated(accessToken);
  return { ok: true, status: getKiteStatus({ isAdmin: true }) };
}

/**
 * Fetch batched live OHLC quotes (up to 450 instruments per HTTP call) from api.kite.trade/quote/ohlc.
 * Supports equities (NSE:RELIANCE) and NSE indices (NSE:NIFTY 50, NSE:NIFTY 100, NSE:NIFTY 500, NSE:NIFTY BANK, NSE:INDIA VIX).
 */
export async function fetchKiteOhlcQuotes(instruments = []) {
  const cleanList = [...new Set(
    (Array.isArray(instruments) ? instruments : [])
      .map((s) => String(s || '').trim().toUpperCase().replace(/\s+/g, ' '))
      .filter((s) => KITE_QUOTE_INSTRUMENT_RE.test(s))
  )];
  if (!cleanList.length) return { ok: true, data: {} };

  const combined = {};
  const CHUNK = 450;
  for (let i = 0; i < cleanList.length; i += CHUNK) {
    if (i > 0) {
      await new Promise((r) => setTimeout(r, KITE_QUOTE_CHUNK_GAP_MS));
    }
    const batch = cleanList.slice(i, i + CHUNK);
    const qs = batch.map((inst) => `i=${encodeURIComponent(inst)}`).join('&');
    const resp = await kiteApiRequest(`/quote/ohlc?${qs}`, {
      method: 'GET',
      requireSession: true,
      timeoutMs: 12_000,
      maxBytes: 4 * 1024 * 1024,
    });
    if (!resp.ok) {
      return { ok: false, tokenExpired: resp.tokenExpired, error: resp.error };
    }
    if (isPlainObject(resp.data)) {
      Object.assign(combined, resp.data);
    }
  }
  return { ok: true, data: combined };
}

/**
 * Fetch batched full quotes (LTP, OHLC, Volume, OI, oi_day_high/low, depth) from api.kite.trade/quote.
 * Supports NSE index names (e.g. "NSE:NIFTY 50", "NSE:NIFTY BANK", "NSE:INDIA VIX") and NFO derivatives.
 */
export async function fetchKiteFullQuotes(instruments = []) {
  const cleanList = [...new Set(
    (Array.isArray(instruments) ? instruments : [])
      .map((s) => String(s || '').trim().toUpperCase().replace(/\s+/g, ' '))
      .filter((s) => KITE_QUOTE_INSTRUMENT_RE.test(s))
  )];
  if (!cleanList.length) return { ok: true, data: {} };

  const combined = {};
  const CHUNK = 450;
  for (let i = 0; i < cleanList.length; i += CHUNK) {
    if (i > 0) {
      await new Promise((r) => setTimeout(r, KITE_QUOTE_CHUNK_GAP_MS));
    }
    const batch = cleanList.slice(i, i + CHUNK);
    const qs = batch.map((inst) => `i=${encodeURIComponent(inst)}`).join('&');
    const resp = await kiteApiRequest(`/quote?${qs}`, {
      method: 'GET',
      requireSession: true,
      timeoutMs: 14_000,
      maxBytes: 8 * 1024 * 1024,
    });
    if (!resp.ok) {
      return { ok: false, tokenExpired: resp.tokenExpired, error: resp.error };
    }
    if (isPlainObject(resp.data)) {
      Object.assign(combined, resp.data);
    }
  }
  return { ok: true, data: combined };
}

/**
 * Fetch the official daily NFO instruments CSV dump from api.kite.trade/instruments/NFO.
 */
export async function fetchKiteNfoInstrumentsCsv() {
  const st = readKiteStateInternal();
  const headers = { 'X-Kite-Version': '3', Accept: 'text/csv,*/*' };
  if (st.sessionActive && st.apiKey && st.accessToken) {
    headers.Authorization = `token ${st.apiKey}:${st.accessToken}`;
  }
  try {
    const target = await resolveKiteApiTarget('/instruments/NFO');
    const resp = await requestPinnedHttps(target, {
      method: 'GET',
      headers,
      timeoutMs: 18_000,
      maxBytes: 18 * 1024 * 1024,
    });
    if (!resp.ok || !resp.text || !resp.text.includes('instrument_token')) {
      return {
        ok: false,
        status: resp.status || 502,
        error: `Kite NFO instruments download failed (HTTP ${resp.status || 502}).`,
      };
    }
    return { ok: true, csv: resp.text };
  } catch (err) {
    cachedKiteTarget = { target: null, expiresAt: 0 };
    return {
      ok: false,
      status: 502,
      error: String(err?.message || 'Kite NFO instruments request failed.').slice(0, 180),
    };
  }
}

/**
 * Fetch daily historical candles WITH open interest (?oi=1) for an NFO contract token.
 * Used to hydrate exact previous-session EOD Open Interest for Change-in-OI calculation.
 */
export async function fetchKiteHistoricalDailyWithOi(instrumentToken, { lookbackDays = 8 } = {}) {
  const tok = optNum(instrumentToken);
  if (tok == null || !Number.isInteger(tok) || tok <= 0) return { ok: false, error: 'Invalid instrument token' };
  const rawLookback = optNum(lookbackDays);
  const safeLookback = Math.max(2, Math.min(30, Math.floor(rawLookback != null && rawLookback > 0 ? rawLookback : 8)));
  const toDay = formatIstQueryDate(new Date());
  const fromDay = shiftIsoDate(toDay, -safeLookback);
  if (!fromDay || !toDay) return { ok: false, error: 'Could not compute date window' };
  const qs = `from=${encodeURIComponent(`${fromDay} 09:00:00`)}&to=${encodeURIComponent(`${toDay} 15:45:00`)}&oi=1`;
  let resp = await kiteApiRequest(`/instruments/historical/${tok}/day?${qs}`, {
    method: 'GET',
    requireSession: true,
    timeoutMs: 10_000,
    maxBytes: 256 * 1024,
  });
  if (!resp.ok && resp.status === 429) {
    await new Promise((r) => setTimeout(r, 1000));
    resp = await kiteApiRequest(`/instruments/historical/${tok}/day?${qs}`, {
      method: 'GET',
      requireSession: true,
      timeoutMs: 10_000,
      maxBytes: 256 * 1024,
    });
  }
  if (!resp.ok) return resp;
  const candles = Array.isArray(resp.data?.candles) ? resp.data.candles : [];
  return { ok: true, candles };
}

function formatIstQueryDate(date) {
  const { day } = getIstDateAndHhmm(date);
  return day;
}

/**
 * Fetch official NSE historical candles from api.kite.trade/instruments/historical/{token}/{interval}.
 */
export async function fetchKiteHistoricalCandles(instrumentToken, interval = '5minute', { lookbackDays = 6 } = {}) {
  const tok = optNum(instrumentToken);
  if (tok == null || !Number.isInteger(tok) || tok <= 0) return { ok: false, error: 'Invalid instrument token' };
  const allowedIntervals = new Set(['minute', '3minute', '5minute', '15minute', '30minute', '60minute', 'day']);
  if (!allowedIntervals.has(interval)) return { ok: false, error: 'Invalid interval' };
  const rawLookback = optNum(lookbackDays);
  const safeLookback = Math.max(1, Math.min(400, Math.floor(rawLookback != null && rawLookback > 0 ? rawLookback : 6)));
  const now = new Date();
  const toDay = formatIstQueryDate(now);
  const fromDay = shiftIsoDate(toDay, -safeLookback);
  if (!fromDay || !toDay) return { ok: false, error: 'Could not compute date window' };
  const qs = `from=${encodeURIComponent(`${fromDay} 09:00:00`)}&to=${encodeURIComponent(`${toDay} 15:45:00`)}`;
  let resp = await kiteApiRequest(`/instruments/historical/${tok}/${interval}?${qs}`, {
    method: 'GET',
    requireSession: true,
    timeoutMs: 12_000,
    maxBytes: 2 * 1024 * 1024,
  });
  if (!resp.ok && resp.status === 429) {
    await new Promise((r) => setTimeout(r, 1000));
    resp = await kiteApiRequest(`/instruments/historical/${tok}/${interval}?${qs}`, {
      method: 'GET',
      requireSession: true,
      timeoutMs: 12_000,
      maxBytes: 2 * 1024 * 1024,
    });
  }
  if (!resp.ok) return resp;
  const candles = Array.isArray(resp.data?.candles) ? resp.data.candles : [];
  return { ok: true, candles };
}

const EQUITY_INST_SYNC_META_KEY = 'kite_equity_instruments_day';
let inflightEquityInstSync = null;

function parseSimpleCsvLine(line) {
  const cols = [];
  let cur = '';
  let inQ = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQ && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQ = !inQ;
      }
    } else if (ch === ',' && !inQ) {
      cols.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  cols.push(cur);
  return cols;
}

/**
 * Fetch official daily NSE or BSE instruments CSV dump from api.kite.trade/instruments/{exch}.
 */
export async function fetchKiteEquityInstrumentsCsv(exch = 'NSE') {
  const safeExch = String(exch || 'NSE').trim().toUpperCase();
  if (safeExch !== 'NSE' && safeExch !== 'BSE') {
    return { ok: false, status: 400, error: 'Unsupported exchange for Kite instruments sync.' };
  }
  const st = readKiteStateInternal();
  const headers = { 'X-Kite-Version': '3', Accept: 'text/csv,*/*' };
  if (st.sessionActive && st.apiKey && st.accessToken) {
    headers.Authorization = `token ${st.apiKey}:${st.accessToken}`;
  }
  try {
    const target = await resolveKiteApiTarget(`/instruments/${safeExch}`);
    const resp = await requestPinnedHttps(target, {
      method: 'GET',
      headers,
      timeoutMs: 20_000,
      maxBytes: 24 * 1024 * 1024,
    });
    if (!resp.ok || !resp.text || !resp.text.includes('instrument_token')) {
      return {
        ok: false,
        status: resp.status || 502,
        error: `Kite ${safeExch} instruments download failed (HTTP ${resp.status || 502}).`,
      };
    }
    return { ok: true, csv: resp.text };
  } catch (err) {
    cachedKiteTarget = { target: null, expiresAt: 0 };
    return {
      ok: false,
      status: 502,
      error: String(err?.message || `Kite ${safeExch} instruments request failed.`).slice(0, 180),
    };
  }
}

/**
 * Keep the local SQLite instruments table (NSE & BSE equities + NSE indices) fresh from
 * Zerodha Kite Connect /instruments/NSE & /instruments/BSE (at most once per IST day unless forced).
 */
export async function ensureKiteEquityInstrumentsFresh({ force = false } = {}) {
  if (!isKiteSessionActive()) return { ok: false, skipped: true };
  const today = getIstDateAndHhmm(new Date()).day;
  if (!force && typeof store.getMeta === 'function') {
    const lastDay = String(store.getMeta(EQUITY_INST_SYNC_META_KEY) || '');
    if (lastDay === today) return { ok: true, cached: true, day: today };
  }
  if (inflightEquityInstSync) return inflightEquityInstSync;
  inflightEquityInstSync = (async () => {
    const toUpsert = [];
    for (const exch of ['NSE', 'BSE']) {
      const dl = await fetchKiteEquityInstrumentsCsv(exch);
      if (!dl.ok || !dl.csv) continue;
      const lines = dl.csv.split(/\r?\n/);
      if (lines.length < 2) continue;
      const hdr = parseSimpleCsvLine(lines[0]).map((h) => h.trim().toLowerCase());
      const iTok = hdr.indexOf('instrument_token');
      const iSym = hdr.indexOf('tradingsymbol');
      const iName = hdr.indexOf('name');
      const iType = hdr.indexOf('instrument_type');
      const iSeg = hdr.indexOf('segment');
      if (iTok < 0 || iSym < 0) continue;
      for (let i = 1; i < lines.length; i += 1) {
        const line = lines[i];
        if (!line) continue;
        const cols = parseSimpleCsvLine(line);
        const sym = String(cols[iSym] || '').trim().toUpperCase();
        const tok = Math.trunc(optNum(cols[iTok]) ?? 0);
        const itype = iType >= 0 ? String(cols[iType] || '').trim().toUpperCase() : 'EQ';
        const seg = iSeg >= 0 ? String(cols[iSeg] || '').trim().toUpperCase() : '';
        if (!sym || !Number.isInteger(tok) || tok <= 0) continue;
        const isIdx = seg === 'INDICES' || (exch === 'NSE' && /^(?:NIFTY\s|INDIA VIX)/.test(sym));
        if (itype !== 'EQ' && !isIdx) continue;
        const name = (iName >= 0 ? String(cols[iName] || '').trim() : '') || sym;
        const isClean = !isIdx && /^[A-Z0-9][A-Z0-9&_-]{0,20}$/.test(sym);
        toUpsert.push({ sym, exch, name, token: tok, clean: isClean });
      }
    }
    if (toUpsert.length >= 1000 && typeof store.upsertInstrumentsBatch === 'function') {
      const res = store.upsertInstrumentsBatch(toUpsert);
      if (typeof store.setMeta === 'function') {
        store.setMeta(EQUITY_INST_SYNC_META_KEY, today);
      }
      return { ok: true, cached: false, day: today, upserted: res.upserted };
    }
    return { ok: false, upserted: 0 };
  })().finally(() => {
    inflightEquityInstSync = null;
  });
  return inflightEquityInstSync;
}

/**
 * Fetch live Kite Connect OHLC quotes + 5-day historical sparkline for mapped Indian benchmarks
 * (e.g. [{ alias: '^NSEI', kiteKey: 'NSE:NIFTY 50' }, { alias: '^NSEBANK', kiteKey: 'NSE:NIFTY BANK' }, { alias: '^INDIAVIX', kiteKey: 'NSE:INDIA VIX' }]).
 */
export async function fetchKiteIndexQuotesWithSparkline(mappings = []) {
  if (!isKiteSessionActive() || !Array.isArray(mappings) || !mappings.length) {
    return { ok: false, quotes: {} };
  }
  const kiteKeys = mappings.map((m) => m.kiteKey).filter(Boolean);
  const qResp = await fetchKiteOhlcQuotes(kiteKeys);
  if (!qResp.ok || !isPlainObject(qResp.data)) {
    return { ok: false, tokenExpired: qResp.tokenExpired, quotes: {} };
  }
  const out = Object.create(null);
  const nowIso = new Date().toISOString();
  const todayIst = getIstDateAndHhmm(new Date()).day;

  for (const m of mappings) {
    const row = qResp.data[m.kiteKey];
    if (!isPlainObject(row)) continue;
    const price = optNum(row.last_price);
    if (price == null || price <= 0) continue;
    const ohlc = isPlainObject(row.ohlc) ? row.ohlc : {};
    const tok = Math.trunc(optNum(row.instrument_token) ?? 0);
    let sparkline = [];
    let firstClose = null;
    let prevClose = optNum(ohlc.close);
    let sessionDate = todayIst;

    if (tok > 0) {
      try {
        const okSlot = await scheduleKiteHistoricalSlot();
        if (okSlot) {
          const hist = await fetchKiteHistoricalCandles(tok, 'day', { lookbackDays: 12 });
          if (hist.ok && Array.isArray(hist.candles) && hist.candles.length) {
            const parsed = parseKiteDailyCandles(hist.candles).slice(-6);
            if (parsed.length) {
              sparkline = parsed.map((c) => Number(c.close.toFixed(4)));
              firstClose = parsed[0].close;
              const lastBar = parsed[parsed.length - 1];
              sessionDate = lastBar.date || todayIst;
              if (prevClose == null || prevClose <= 0) {
                prevClose = parsed.length >= 2 ? parsed[parsed.length - 2].close : lastBar.close;
              }
              const priceRounded = Number(price.toFixed(4));
              if (Math.abs(sparkline[sparkline.length - 1] - price) / price > 0.0001) {
                sparkline[sparkline.length - 1] = priceRounded;
              }
            }
          }
        }
      } catch {}
    }

    if (prevClose == null || prevClose <= 0) prevClose = price;
    if (!sparkline.length) sparkline = [Number(prevClose.toFixed(4)), Number(price.toFixed(4))];
    if (firstClose == null || firstClose <= 0) firstClose = prevClose;

    const change = price - prevClose;
    const changePct = prevClose > 0 ? ((price - prevClose) / prevClose) * 100 : 0;
    const fiveDayPct = firstClose > 0 ? ((price - firstClose) / firstClose) * 100 : changePct;

    out[m.alias] = {
      sym: m.alias,
      price,
      prevClose,
      change,
      changePct,
      fiveDayPct,
      sparkline,
      asOf: nowIso,
      sessionDate,
      currency: 'INR',
      source: 'kite',
    };
  }
  return { ok: Object.keys(out).length > 0, quotes: out };
}

/**
 * Fetch official split-adjusted 1Y daily OHLCV bars from Kite Connect for a batch of Indian symbols,
 * paced strictly under Zerodha's 3 requests/second Historical API limit via the shared slot pacer.
 */
export async function fetchKiteDailyCandlesBatch(symExchList = [], { lookbackDays = 380, maxSymbols = 150, minBars = 5 } = {}) {
  if (!isKiteSessionActive()) {
    return { ok: false, skipped: true, tokenExpired: false, candlesBySym: {}, fetched: 0, attempted: 0 };
  }
  const rawMax = optNum(maxSymbols);
  const cap = Math.max(1, Math.min(600, Math.floor(rawMax != null && rawMax > 0 ? rawMax : 150)));
  const nseMap = typeof store.getInstrumentTokenMap === 'function' ? store.getInstrumentTokenMap('NSE') : new Map();
  const bseMap = typeof store.getInstrumentTokenMap === 'function' ? store.getInstrumentTokenMap('BSE') : new Map();

  const tasks = [];
  const seen = new Set();
  for (const item of Array.isArray(symExchList) ? symExchList : []) {
    if (tasks.length >= cap) break;
    if (typeof item === 'object' && item && isUsHolding(item)) continue;
    const rawSym = String(typeof item === 'string' ? item : item?.sym || '').trim().toUpperCase();
    if (!rawSym || rawSym.endsWith('.US')) continue;
    const rawExch = typeof item === 'object' && item?.exch ? String(item.exch).trim().toUpperCase() : 'NSE';
    const hasInHint = /\.(?:IN|NS|BO)$/i.test(rawSym);
    if (!hasInHint && isUsExchange(rawExch)) continue;
    const sym = rawSym.replace(/\.(?:IN|NS|BO)$/i, '');
    if (!sym || seen.has(sym)) continue;
    const exch = /\.BO$/i.test(rawSym) ? 'BSE' : (/\.NS$/i.test(rawSym) ? 'NSE' : (rawExch === 'BSE' ? 'BSE' : 'NSE'));
    const bare = sym.endsWith('-BE') ? sym.slice(0, -3) : sym;
    const tok = exch === 'BSE'
      ? (bseMap.get(sym) || bseMap.get(bare) || nseMap.get(sym) || nseMap.get(bare))
      : (nseMap.get(sym) || nseMap.get(bare) || bseMap.get(sym) || bseMap.get(bare));
    if (!tok) continue;
    seen.add(sym);
    tasks.push({ sym, tok });
  }
  if (!tasks.length) {
    return { ok: true, skipped: false, tokenExpired: false, candlesBySym: {}, fetched: 0, attempted: 0 };
  }

  const candlesBySym = Object.create(null);
  let cursor = 0;
  let tokenExpired = false;
  const ac = new AbortController();
  const WORKERS = Math.min(3, tasks.length);

  const worker = async () => {
    while (cursor < tasks.length && !tokenExpired) {
      const idx = cursor;
      cursor += 1;
      const t = tasks[idx];
      const okSlot = await scheduleKiteHistoricalSlot(ac.signal);
      if (!okSlot || tokenExpired) break;
      try {
        const resp = await fetchKiteHistoricalCandles(t.tok, 'day', { lookbackDays });
        if (!resp.ok) {
          if (resp.tokenExpired) {
            tokenExpired = true;
            ac.abort();
            break;
          }
          continue;
        }
        const parsed = parseKiteDailyCandles(resp.candles);
        if (parsed.length >= minBars) {
          candlesBySym[t.sym] = parsed;
        }
      } catch {
        // Skip failed symbol; refresh_portfolio_indicators.py falls back to Bhavcopy/Yahoo cleanly
      }
    }
  };

  await Promise.all(Array.from({ length: WORKERS }, () => worker()));
  return {
    ok: !tokenExpired,
    skipped: false,
    tokenExpired,
    candlesBySym,
    fetched: Object.keys(candlesBySym).length,
    attempted: tasks.length,
  };
}

export async function fetchKiteHoldingsAndCash() {
  const [hSettled, mSettled] = await Promise.allSettled([
    kiteApiRequest('/portfolio/holdings', { method: 'GET', requireSession: true, timeoutMs: 12_000, maxBytes: 2 * 1024 * 1024 }),
    kiteApiRequest('/user/margins/equity', { method: 'GET', requireSession: true, timeoutMs: 10_000, maxBytes: 256 * 1024 }),
  ]);
  const hResp = hSettled.status === 'fulfilled' ? hSettled.value : { ok: false, error: 'Failed to reach Kite holdings API.' };
  const mResp = mSettled.status === 'fulfilled' ? mSettled.value : { ok: false };
  if (!hResp.ok) return { ok: false, tokenExpired: hResp.tokenExpired, error: hResp.error };
  if (!Array.isArray(hResp.data)) {
    return { ok: false, tokenExpired: false, error: 'Malformed holdings payload from Kite Connect.' };
  }
  const holdings = hResp.data;
  let cash = null;
  let cashKnown = false;
  if (mResp.ok && isPlainObject(mResp.data)) {
    const avail = optNum(mResp.data?.available?.live_balance)
      ?? optNum(mResp.data?.available?.cash)
      ?? optNum(mResp.data?.net);
    if (avail != null) {
      cash = avail < 0 ? 0 : Number(avail.toFixed(2));
      cashKnown = true;
    }
  }
  const st = readKiteStateInternal();
  return {
    ok: true,
    holdings,
    cash,
    cashKnown,
    userId: st.userId,
    userName: st.userName,
  };
}
