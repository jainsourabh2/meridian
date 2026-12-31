import * as store from '../../db.mjs';
import { optNum } from '../../src/utils/safePrimitives.js';
import { decryptChannelSecret, encryptChannelSecret } from './channelDelivery.mjs';
import { isPlainObject, requestPinnedHttps, resolvePublicHttpsTarget } from './http.mjs';

const INDMONEY_API_HOST = 'api.indstocks.com';
const INDMONEY_API_BASE = `https://${INDMONEY_API_HOST}`;
const INDMONEY_GLOBAL_HOST = 'api.indmoney.com';
const INDMONEY_GLOBAL_BASE = `https://${INDMONEY_GLOBAL_HOST}`;
const INDMONEY_QUOTE_CHUNK_SIZE = 50;
const INDMONEY_INSTRUMENT_TTL_MS = 12 * 60 * 60 * 1000;
const INDMONEY_TARGET_TTL_MS = 5 * 60 * 1000;
const INDMONEY_MAX_INSTRUMENTS_BYTES = 16 * 1024 * 1024;
const INDMONEY_JWT_RE = /^[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}$/;

let cachedTarget = { target: null, expiresAt: 0 };
let inflightTargetResolve = null;
let cachedGlobalTarget = { target: null, expiresAt: 0 };
let inflightGlobalTargetResolve = null;
let cachedEquityMap = { map: null, fetchedAt: 0 };
let inflightEquityMap = null;
let cachedUsEquityMap = { map: null, fetchedAt: 0 };
let inflightUsEquityMap = null;

function cleanText(raw, maxLen = 120) {
  return String(raw ?? '')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

export function parseIndmoneyJwtClaims(rawToken) {
  const token = String(rawToken || '').trim().replace(/^Bearer\s+/i, '').trim();
  if (!INDMONEY_JWT_RE.test(token)) return null;
  try {
    const parts = token.split('.');
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4));
    const json = Buffer.from(b64 + pad, 'base64').toString('utf8');
    const parsed = JSON.parse(json, store.safeJsonReviver);
    if (!isPlainObject(parsed)) return null;
    const expSec = optNum(parsed.exp);
    const iatSec = optNum(parsed.iat);
    return {
      clientId: cleanText(parsed.clientID || parsed.clientId || '', 64),
      iss: cleanText(parsed.iss || '', 64),
      expMs: expSec != null && expSec > 0 ? expSec * 1000 : null,
      expiresAt: expSec != null && expSec > 0 ? new Date(expSec * 1000).toISOString() : null,
      iatMs: iatSec != null && iatSec > 0 ? iatSec * 1000 : null,
    };
  } catch {
    return null;
  }
}

function readIndmoneyStateInternal() {
  const raw = typeof store.getIndmoneyApiMeta === 'function' ? store.getIndmoneyApiMeta() : {};
  const dbToken = raw.accessTokenEnc ? decryptChannelSecret(raw.accessTokenEnc, 'indmoney:accessToken') : '';
  const envToken = String(process.env.INDMONEY_API_TOKEN || '').trim().replace(/^Bearer\s+/i, '').trim();
  const token = dbToken || envToken;
  const claims = token ? parseIndmoneyJwtClaims(token) : null;
  const expiresAt = claims?.expiresAt || raw.expiresAt || null;
  const expMs = claims?.expMs || (expiresAt ? Date.parse(expiresAt) : null);
  const notExpired = !expMs || !Number.isFinite(expMs) || Date.now() < expMs - 30_000;
  const sessionActive = Boolean(token && notExpired);
  return {
    raw,
    token: sessionActive ? token : '',
    hasToken: Boolean(token),
    tokenSource: dbToken ? 'db' : (envToken ? 'env' : 'none'),
    sessionActive,
    expired: Boolean(token && !notExpired),
    expiresAt,
    clientId: raw.clientId || claims?.clientId || '',
    userId: raw.userId || '',
    userName: raw.userName || '',
    email: raw.email || '',
    ucc: raw.ucc || '',
    connectedAt: raw.connectedAt || null,
    lastSyncedAt: raw.lastSyncedAt || null,
  };
}

export function isIndmoneySessionActive() {
  return readIndmoneyStateInternal().sessionActive;
}

export function getIndmoneyAccessToken() {
  return readIndmoneyStateInternal().token;
}

export function getIndmoneyStatus({ isAdmin = false } = {}) {
  const st = readIndmoneyStateInternal();
  return {
    configured: st.hasToken,
    sessionActive: st.sessionActive,
    expired: st.expired,
    tokenSource: isAdmin ? st.tokenSource : (st.hasToken ? 'configured' : 'none'),
    clientId: st.clientId || '',
    userId: isAdmin ? (st.userId || '') : '',
    userName: st.userName || '',
    email: isAdmin ? (st.email || '') : '',
    ucc: isAdmin ? (st.ucc || '') : '',
    expiresAt: st.expiresAt,
    connectedAt: st.connectedAt,
    lastSyncedAt: st.lastSyncedAt,
    dashboardUrl: 'https://indstocks.com/app/api-trading/access-tokens',
  };
}

async function resolveIndmoneyTarget() {
  const now = Date.now();
  if (cachedTarget.target && now < cachedTarget.expiresAt) return cachedTarget.target;
  if (inflightTargetResolve) return inflightTargetResolve;
  inflightTargetResolve = (async () => {
    try {
      const t = await resolvePublicHttpsTarget(`${INDMONEY_API_BASE}/user/profile`);
      if (t && t.hostname === INDMONEY_API_HOST) {
        cachedTarget = { target: t, expiresAt: Date.now() + INDMONEY_TARGET_TTL_MS };
        return t;
      }
      return null;
    } finally {
      inflightTargetResolve = null;
    }
  })();
  return inflightTargetResolve;
}

async function indmoneyRequest(pathAndQuery, { token = '', timeoutMs = 15_000, maxBytes = 2 * 1024 * 1024, expectText = false } = {}) {
  const useToken = token || readIndmoneyStateInternal().token;
  if (!useToken) return { ok: false, status: 401, error: 'INDmoney API token is not active.' };
  const baseTarget = await resolveIndmoneyTarget();
  if (!baseTarget) return { ok: false, status: 502, error: 'Could not resolve api.indstocks.com.' };
  const url = new URL(pathAndQuery, INDMONEY_API_BASE);
  if (url.hostname !== INDMONEY_API_HOST) return { ok: false, status: 400, error: 'Disallowed host.' };
  const target = {
    ...baseTarget,
    url,
    path: `${url.pathname}${url.search}`,
  };
  const resp = await requestPinnedHttps(target, {
    method: 'GET',
    headers: {
      Authorization: useToken,
      Accept: expectText ? 'text/csv,text/plain,*/*' : 'application/json',
    },
    timeoutMs,
    maxBytes,
  });
  if (!resp.ok) {
    let errMsg = `INDmoney API HTTP ${resp.status || 502}`;
    try {
      const parsed = JSON.parse(resp.text || '{}', store.safeJsonReviver);
      if (parsed?.message || parsed?.error) errMsg = cleanText(parsed.message || parsed.error, 180);
    } catch {}
    return { ok: false, status: resp.status || 502, error: errMsg };
  }
  if (expectText) return { ok: true, status: resp.status, text: resp.text || '' };
  try {
    const parsed = JSON.parse(resp.text || '{}', store.safeJsonReviver);
    if (parsed?.status && String(parsed.status).toLowerCase() !== 'success') {
      return { ok: false, status: 502, error: cleanText(parsed.message || parsed.error || 'INDmoney API error', 180) };
    }
    return { ok: true, status: resp.status, data: parsed?.data ?? parsed };
  } catch {
    return { ok: false, status: 502, error: 'Invalid JSON response from INDmoney API.' };
  }
}

export async function activateIndmoneyToken(rawToken) {
  const token = String(rawToken || '').trim().replace(/^Bearer\s+/i, '').trim();
  if (!token || token.length < 24 || token.length > 2048 || /\s/.test(token)) {
    return { ok: false, error: 'Enter a valid INDstocks / INDmoney API access token.' };
  }
  const claims = parseIndmoneyJwtClaims(token);
  if (claims?.expMs && Date.now() >= claims.expMs) {
    return { ok: false, error: 'This INDmoney API token has already expired. Generate a fresh token from INDstocks.' };
  }
  const prof = await indmoneyRequest('/user/profile', { token, timeoutMs: 12_000 });
  if (!prof.ok || !isPlainObject(prof.data)) {
    return { ok: false, error: prof.error || 'Could not verify token with INDmoney API.' };
  }
  const d = prof.data;
  const fullName = [d.first_name, d.last_name].filter(Boolean).join(' ').trim();
  const enc = encryptChannelSecret(token, 'indmoney:accessToken');
  store.saveIndmoneyApiMeta({
    accessTokenEnc: enc,
    expiresAt: claims?.expiresAt || null,
    clientId: claims?.clientId || '',
    userId: cleanText(d.user_id || '', 64),
    userName: cleanText(fullName || d.email || 'INDmoney User', 120),
    email: cleanText(d.email || '', 160),
    ucc: cleanText(d.ucc || '', 64),
    connectedAt: new Date().toISOString(),
  });
  return { ok: true, indmoney: getIndmoneyStatus({ isAdmin: true }) };
}

export function clearIndmoneySession() {
  store.saveIndmoneyApiMeta({
    accessTokenEnc: '',
    expiresAt: null,
    clientId: '',
    userId: '',
    userName: '',
    email: '',
    ucc: '',
    connectedAt: null,
  });
  return { ok: true, indmoney: getIndmoneyStatus({ isAdmin: true }) };
}

function parseCsvLineSimple(line) {
  const out = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      out.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}

export async function ensureIndmoneyEquityMap({ force = false } = {}) {
  const now = Date.now();
  if (!force && cachedEquityMap.map && now - cachedEquityMap.fetchedAt < INDMONEY_INSTRUMENT_TTL_MS) {
    return cachedEquityMap.map;
  }
  if (inflightEquityMap) return inflightEquityMap;
  inflightEquityMap = (async () => {
    try {
      const resp = await indmoneyRequest('/market/instruments?source=equity', {
        timeoutMs: 25_000,
        maxBytes: INDMONEY_MAX_INSTRUMENTS_BYTES,
        expectText: true,
      });
      if (!resp.ok || !resp.text) return cachedEquityMap.map || new Map();
      const lines = resp.text.split(/\r?\n/);
      if (lines.length < 2) return cachedEquityMap.map || new Map();
      const header = parseCsvLineSimple(lines[0]).map((h) => h.trim().toUpperCase());
      const idxExch = header.indexOf('EXCH');
      const idxSecId = header.indexOf('SECURITY_ID');
      const idxSym = header.indexOf('TRADING_SYMBOL');
      const idxSeries = header.indexOf('SERIES');
      const idxInstName = header.indexOf('INSTRUMENT_NAME');
      if (idxExch < 0 || idxSecId < 0 || idxSym < 0) return cachedEquityMap.map || new Map();

      const map = new Map();
      for (let i = 1; i < lines.length; i += 1) {
        const line = lines[i];
        if (!line) continue;
        const cols = parseCsvLineSimple(line);
        const exch = (cols[idxExch] || '').trim().toUpperCase();
        if (exch !== 'NSE' && exch !== 'BSE') continue;
        const secId = (cols[idxSecId] || '').trim();
        const sym = (cols[idxSym] || '').trim().toUpperCase();
        if (!secId || !sym || !/^\d+$/.test(secId)) continue;
        const series = idxSeries >= 0 ? (cols[idxSeries] || '').trim().toUpperCase() : '';
        const instName = idxInstName >= 0 ? (cols[idxInstName] || '').trim().toUpperCase() : '';
        if (instName && instName !== 'EQUITY' && instName !== 'ETF') continue;
        const key = `${exch}:${sym}`;
        const scripCode = `${exch}_${secId}`;
        const isPrimaryEq = series === 'EQ' || series === 'A' || series === 'B';
        if (!map.has(key) || isPrimaryEq) {
          map.set(key, scripCode);
        }
      }
      if (map.size > 100) {
        cachedEquityMap = { map, fetchedAt: Date.now() };
      }
      return map;
    } finally {
      inflightEquityMap = null;
    }
  })();
  return inflightEquityMap;
}

async function resolveIndmoneyGlobalTarget() {
  const now = Date.now();
  if (cachedGlobalTarget.target && now < cachedGlobalTarget.expiresAt) return cachedGlobalTarget.target;
  if (inflightGlobalTargetResolve) return inflightGlobalTargetResolve;
  inflightGlobalTargetResolve = (async () => {
    try {
      const t = await resolvePublicHttpsTarget(`${INDMONEY_GLOBAL_BASE}/global/v1/market/instruments`);
      if (t && t.hostname === INDMONEY_GLOBAL_HOST) {
        cachedGlobalTarget = { target: t, expiresAt: Date.now() + INDMONEY_TARGET_TTL_MS };
        return t;
      }
      return null;
    } finally {
      inflightGlobalTargetResolve = null;
    }
  })();
  return inflightGlobalTargetResolve;
}

/**
 * Fetch and cache INDmoney's Global US Stocks instrument master CSV.
 * Maps uppercase US ticker (e.g. 'NVDA') -> { securityId: '115382', exchange: 'NASDAQ', name: 'Nvidia' }.
 */
export async function ensureIndmoneyUsEquityMap({ force = false } = {}) {
  const now = Date.now();
  if (!force && cachedUsEquityMap.map && now - cachedUsEquityMap.fetchedAt < INDMONEY_INSTRUMENT_TTL_MS) {
    return cachedUsEquityMap.map;
  }
  if (inflightUsEquityMap) return inflightUsEquityMap;
  inflightUsEquityMap = (async () => {
    try {
      const token = readIndmoneyStateInternal().token;
      if (!token) return cachedUsEquityMap.map || new Map();
      const baseTarget = await resolveIndmoneyGlobalTarget();
      if (!baseTarget) return cachedUsEquityMap.map || new Map();
      const url = new URL('/global/v1/market/instruments', INDMONEY_GLOBAL_BASE);
      const resp = await requestPinnedHttps({
        ...baseTarget,
        url,
        path: url.pathname,
      }, {
        method: 'GET',
        headers: {
          Authorization: token,
          Accept: 'text/csv,text/plain,*/*',
        },
        timeoutMs: 25_000,
        maxBytes: INDMONEY_MAX_INSTRUMENTS_BYTES,
      });
      if (!resp.ok || !resp.text) return cachedUsEquityMap.map || new Map();
      const lines = resp.text.split(/\r?\n/);
      if (lines.length < 2) return cachedUsEquityMap.map || new Map();
      const header = parseCsvLineSimple(lines[0]).map((h) => h.trim().toUpperCase());
      const idxSecId = header.indexOf('SECURITY_ID');
      const idxSym = header.indexOf('SYMBOL');
      const idxExch = header.indexOf('EXCHANGE');
      const idxName = header.indexOf('NAME');
      if (idxSecId < 0 || idxSym < 0) return cachedUsEquityMap.map || new Map();

      const map = new Map();
      for (let i = 1; i < lines.length; i += 1) {
        const line = lines[i];
        if (!line) continue;
        const cols = parseCsvLineSimple(line);
        const secId = (cols[idxSecId] || '').trim();
        const sym = (cols[idxSym] || '').trim().toUpperCase();
        if (!secId || !sym || !/^\d+$/.test(secId)) continue;
        if (!map.has(sym)) {
          map.set(sym, {
            securityId: secId,
            exchange: idxExch >= 0 ? (cols[idxExch] || 'US').trim().toUpperCase() : 'US',
            name: idxName >= 0 ? (cols[idxName] || sym).trim() : sym,
          });
        }
      }
      if (map.size > 100) {
        cachedUsEquityMap = { map, fetchedAt: Date.now() };
      }
      return map;
    } finally {
      inflightUsEquityMap = null;
    }
  })();
  return inflightUsEquityMap;
}

/**
 * Fetch real-time NSE/BSE OHLC + LTP quotes via INDstocks API.
 * Returns the exact same `{ ok, data: { "NSE:SYM": { last_price, ohlc: { open, high, low, close } } } }`
 * contract as `fetchKiteOhlcQuotes`, so it drops seamlessly into Meridian's live price refresh pipeline.
 */
export async function fetchIndmoneyOhlcQuotes(instruments = []) {
  if (!isIndmoneySessionActive()) return { ok: false, data: {}, error: 'INDmoney API session not active.' };
  const cleanList = [...new Set(
    (Array.isArray(instruments) ? instruments : [])
      .map((s) => String(s || '').trim().toUpperCase())
      .filter((s) => /^(?:NSE|BSE):[A-Z0-9._&-]{1,24}$/.test(s))
  )];
  if (!cleanList.length) return { ok: true, data: {} };

  const eqMap = await ensureIndmoneyEquityMap();
  if (!eqMap || !eqMap.size) return { ok: false, data: {}, error: 'Could not load INDmoney instrument master.' };

  const codeToKey = new Map();
  const codes = [];
  for (const instKey of cleanList) {
    let scripCode = eqMap.get(instKey);
    if (!scripCode && instKey.startsWith('BSE:')) {
      scripCode = eqMap.get(`NSE:${instKey.slice(4)}`);
    } else if (!scripCode && instKey.startsWith('NSE:')) {
      scripCode = eqMap.get(`BSE:${instKey.slice(4)}`);
    }
    if (scripCode && !codeToKey.has(scripCode)) {
      codeToKey.set(scripCode, instKey);
      codes.push(scripCode);
    }
  }
  if (!codes.length) return { ok: true, data: {} };

  const merged = {};
  for (let i = 0; i < codes.length; i += INDMONEY_QUOTE_CHUNK_SIZE) {
    const chunk = codes.slice(i, i + INDMONEY_QUOTE_CHUNK_SIZE);
    const qs = encodeURIComponent(chunk.join(','));
    const resp = await indmoneyRequest(`/market/quotes/full?scrip-codes=${qs}`, { timeoutMs: 12_000 });
    if (!resp.ok || !isPlainObject(resp.data)) continue;
    for (const [code, q] of Object.entries(resp.data)) {
      const instKey = codeToKey.get(code);
      if (!instKey || !isPlainObject(q)) continue;
      const ltp = optNum(q.live_price ?? q.ltp ?? q.last_price);
      if (ltp == null || ltp <= 0) continue;
      const prevClose = optNum(q.prev_close ?? q.close) ?? ltp;
      const open = optNum(q.day_open ?? q.open) ?? ltp;
      const high = optNum(q.day_high ?? q.high) ?? Math.max(open, ltp);
      const low = optNum(q.day_low ?? q.low) ?? Math.min(open, ltp);
      merged[instKey] = {
        last_price: ltp,
        ohlc: {
          open,
          high,
          low,
          close: prevClose,
        },
        change: optNum(q.day_change),
        change_pct: optNum(q.day_change_percentage),
      };
    }
  }
  return { ok: Object.keys(merged).length > 0, data: merged };
}

export async function fetchIndmoneyHoldingsAndFunds() {
  if (!isIndmoneySessionActive()) {
    return { ok: false, error: 'INDmoney API session is not active.' };
  }
  const [holdResp, fundsResp] = await Promise.all([
    indmoneyRequest('/portfolio/holdings', { timeoutMs: 15_000 }),
    indmoneyRequest('/funds', { timeoutMs: 12_000 }).catch(() => ({ ok: false, data: null })),
  ]);
  if (!holdResp.ok) {
    return { ok: false, error: holdResp.error || 'Could not fetch INDmoney holdings.' };
  }
  const rawHoldings = Array.isArray(holdResp.data) ? holdResp.data : [];
  const normalized = [];
  const quoteKeys = [];
  for (const h of rawHoldings) {
    if (!isPlainObject(h)) continue;
    const sym = cleanText(h.symbol || h.trading_symbol || h.tradingsymbol || '', 24).toUpperCase();
    const qty = optNum(h.total_qty ?? h.quantity ?? ((optNum(h.dp_qty) ?? 0) + (optNum(h.t1_qty) ?? 0)));
    if (!sym || qty == null || qty <= 0) continue;
    const exchRaw = cleanText(h.exchange || 'NSE', 12).toUpperCase();
    const exch = exchRaw === 'BSE' ? 'BSE' : 'NSE';
    const avg = optNum(h.avg_price ?? h.average_price) ?? 0;
    const ltp = optNum(h.last_price ?? h.ltp ?? h.live_price) ?? avg;
    const close = optNum(h.prev_close ?? h.close_price) ?? ltp;
    normalized.push({
      tradingsymbol: sym,
      exchange: exch,
      market: 'IN',
      currency: 'INR',
      isin: cleanText(h.isin || '', 20),
      name: cleanText(h.company_name || h.name || sym, 120),
      quantity: qty,
      average_price: avg,
      last_price: ltp,
      close_price: close,
    });
    quoteKeys.push(`${exch}:${sym}`);
  }

  if (quoteKeys.length) {
    const qResp = await fetchIndmoneyOhlcQuotes(quoteKeys).catch(() => ({ ok: false, data: {} }));
    if (qResp.ok && qResp.data) {
      for (const item of normalized) {
        const q = qResp.data[`${item.exchange}:${item.tradingsymbol}`];
        if (q?.last_price > 0) {
          item.last_price = q.last_price;
          if (q.ohlc?.close > 0) item.close_price = q.ohlc.close;
        }
      }
    }
  }

  let cash = 0;
  if (fundsResp?.ok && isPlainObject(fundsResp.data)) {
    const f = fundsResp.data;
    const eqCnc = optNum(f.detailed_avl_balance?.eq_cnc);
    const wd = optNum(f.withdrawal_balance);
    const sod = optNum(f.sod_balance);
    cash = eqCnc ?? wd ?? sod ?? 0;
  }

  store.saveIndmoneyApiMeta({ lastSyncedAt: new Date().toISOString() });
  const st = readIndmoneyStateInternal();
  return {
    ok: true,
    holdings: normalized,
    cash: Number(cash.toFixed(2)),
    userId: st.userId,
    userName: st.userName,
  };
}
