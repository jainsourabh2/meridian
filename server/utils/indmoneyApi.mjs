import * as store from '../../db.mjs';
import { isUsExchange, isUsHolding } from '../config.mjs';
import { getIstDateAndHhmm } from '../../src/utils/intradayStrategies.js';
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
const INDMONEY_MAX_FNO_INSTRUMENTS_BYTES = 32 * 1024 * 1024;
const INDMONEY_JWT_RE = /^[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}$/;

let cachedTarget = { target: null, expiresAt: 0 };
let inflightTargetResolve = null;
let cachedGlobalTarget = { target: null, expiresAt: 0 };
let inflightGlobalTargetResolve = null;
let cachedEquityMap = { map: null, fetchedAt: 0 };
let inflightEquityMap = null;
let cachedIndexMap = { map: null, fetchedAt: 0 };
let inflightIndexMap = null;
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
      .filter((s) => /^(?:NSE|BSE):[A-Z0-9 ._%&-]{1,32}$/.test(s))
  )];
  if (!cleanList.length) return { ok: true, data: {} };

  const hasSpaceIdx = cleanList.some((s) => s.includes(' '));
  const [eqMap, idxMap] = await Promise.all([
    ensureIndmoneyEquityMap(),
    hasSpaceIdx ? ensureIndmoneyIndexMap().catch(() => new Map()) : Promise.resolve(new Map()),
  ]);
  if ((!eqMap || !eqMap.size) && (!idxMap || !idxMap.size)) {
    return { ok: false, data: {}, error: 'Could not load INDmoney instrument master.' };
  }

  const codeToKey = new Map();
  const codes = [];
  for (const instKey of cleanList) {
    const bare = instKey.includes(':') ? instKey.slice(instKey.indexOf(':') + 1) : instKey;
    let scripCode = eqMap?.get(instKey) || (idxMap?.size ? idxMap.get(bare) : '');
    if (!scripCode && instKey.startsWith('BSE:')) {
      scripCode = eqMap?.get(`NSE:${bare}`);
    } else if (!scripCode && instKey.startsWith('NSE:')) {
      scripCode = eqMap?.get(`BSE:${bare}`);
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

/**
 * Fetch and cache INDstocks NSE index instrument map (e.g. 'NIFTY 50' -> 'NIDX_40000001').
 */
export async function ensureIndmoneyIndexMap({ force = false } = {}) {
  const now = Date.now();
  if (!force && cachedIndexMap.map && now - cachedIndexMap.fetchedAt < INDMONEY_INSTRUMENT_TTL_MS) {
    return cachedIndexMap.map;
  }
  if (inflightIndexMap) return inflightIndexMap;
  inflightIndexMap = (async () => {
    const fallback = new Map([
      ['NIFTY 50', 'NIDX_40000001'],
      ['BANK NIFTY', 'NIDX_40000003'],
      ['NIFTY BANK', 'NIDX_40000003'],
      ['INDIA VIX', 'NIDX_40000107'],
    ]);
    try {
      const resp = await indmoneyRequest('/market/instruments?source=index', {
        timeoutMs: 15_000,
        maxBytes: 2 * 1024 * 1024,
        expectText: true,
      });
      if (!resp.ok || !resp.text) return cachedIndexMap.map || fallback;
      const lines = resp.text.split(/\r?\n/);
      if (lines.length < 2) return cachedIndexMap.map || fallback;
      const header = parseCsvLineSimple(lines[0]).map((h) => h.trim().toUpperCase());
      const idxExch = header.indexOf('EXCH');
      const idxName = header.indexOf('SEGMENT');
      const idxSecId = header.indexOf('SECURITY_ID');
      if (idxExch < 0 || idxName < 0 || idxSecId < 0) return cachedIndexMap.map || fallback;

      const map = new Map(fallback);
      for (let i = 1; i < lines.length; i += 1) {
        const line = lines[i];
        if (!line) continue;
        const cols = parseCsvLineSimple(line);
        const exch = (cols[idxExch] || '').trim().toUpperCase();
        const name = (cols[idxName] || '').trim().toUpperCase();
        const secId = (cols[idxSecId] || '').trim();
        if (exch !== 'NSE' || !name || !/^\d+$/.test(secId)) continue;
        map.set(name, `NIDX_${secId}`);
        if (name === 'BANK NIFTY') map.set('NIFTY BANK', `NIDX_${secId}`);
      }
      cachedIndexMap = { map, fetchedAt: Date.now() };
      return map;
    } finally {
      inflightIndexMap = null;
    }
  })();
  return inflightIndexMap;
}

/**
 * Download INDstocks F&O instrument master CSV (/market/instruments?source=fno).
 */
export async function fetchIndmoneyNfoInstrumentsCsv() {
  if (!isIndmoneySessionActive()) {
    return { ok: false, error: 'INDmoney API session is not active.' };
  }
  const resp = await indmoneyRequest('/market/instruments?source=fno', {
    timeoutMs: 25_000,
    maxBytes: INDMONEY_MAX_FNO_INSTRUMENTS_BYTES,
    expectText: true,
  });
  if (!resp.ok || !resp.text) {
    return { ok: false, error: resp.error || 'Could not download INDmoney F&O instruments CSV.' };
  }
  return { ok: true, csv: resp.text };
}

/**
 * Fetch full live market quotes (LTP, OHLC, OI, OI change %, volume, bid/ask depth)
 * for arbitrary INDstocks scrip codes (e.g. NIDX_40000001, NFO_44000) in chunked batches.
 */
export async function fetchIndmoneyFullQuotes(scripCodes = []) {
  if (!isIndmoneySessionActive()) {
    return { ok: false, data: {}, error: 'INDmoney API session is not active.' };
  }
  const cleanCodes = [...new Set(
    (Array.isArray(scripCodes) ? scripCodes : [])
      .map((s) => String(s || '').trim().toUpperCase())
      .filter((s) => /^(?:NSE|BSE|NFO|NIDX)_\d{1,12}$/.test(s))
  )];
  if (!cleanCodes.length) return { ok: true, data: {} };

  const chunks = [];
  for (let i = 0; i < cleanCodes.length; i += INDMONEY_QUOTE_CHUNK_SIZE) {
    chunks.push(cleanCodes.slice(i, i + INDMONEY_QUOTE_CHUNK_SIZE));
  }

  const merged = {};
  let firstError = null;
  const CONCURRENCY = 4;
  for (let c = 0; c < chunks.length; c += CONCURRENCY) {
    const batch = chunks.slice(c, c + CONCURRENCY);
    const results = await Promise.all(
      batch.map((chunk) =>
        indmoneyRequest(`/market/quotes/full?scrip-codes=${encodeURIComponent(chunk.join(','))}`, {
          timeoutMs: 12_000,
          maxBytes: 6 * 1024 * 1024,
        }).catch((err) => ({ ok: false, error: err?.message || 'Quote fetch failed' }))
      )
    );
    for (const resp of results) {
      if (!resp.ok || !isPlainObject(resp.data)) {
        if (!firstError && resp.error) firstError = resp.error;
        continue;
      }
      for (const [code, q] of Object.entries(resp.data)) {
        if (!isPlainObject(q)) continue;
        const ltp = optNum(q.live_price ?? q.ltp ?? q.last_price);
        const prevClose = optNum(q.prev_close ?? q.close);
        const open = optNum(q.day_open ?? q.open);
        const high = optNum(q.day_high ?? q.high);
        const low = optNum(q.day_low ?? q.low);
        const oi = optNum(q.open_interest ?? q.oi);
        const oiChangePct = optNum(q.open_interest_change ?? q.oi_change);
        const volume = optNum(q.volume ?? q.vol);

        const mdWrap = q.market_depth && isPlainObject(q.market_depth)
          ? (q.market_depth[code] || Object.values(q.market_depth)[0] || null)
          : null;
        const depthList = Array.isArray(mdWrap?.depth) ? mdWrap.depth : [];
        const topDepth = depthList[0] || null;
        const bidPx = optNum(topDepth?.buy?.price);
        const bidQty = optNum(topDepth?.buy?.quantity);
        const askPx = optNum(topDepth?.sell?.price);
        const askQty = optNum(topDepth?.sell?.quantity);

        merged[code] = {
          last_price: ltp ?? prevClose ?? 0,
          ohlc: {
            open: open ?? ltp ?? prevClose ?? null,
            high: high ?? ltp ?? prevClose ?? null,
            low: low ?? ltp ?? prevClose ?? null,
            close: prevClose ?? null,
          },
          oi: oi ?? 0,
          oi_change_pct: oiChangePct ?? null,
          volume: volume ?? 0,
          change: optNum(q.day_change),
          change_pct: optNum(q.day_change_percentage),
          depth: {
            buy: bidPx != null ? [{ price: bidPx, quantity: bidQty ?? 0 }] : [],
            sell: askPx != null ? [{ price: askPx, quantity: askQty ?? 0 }] : [],
          },
        };
      }
    }
  }

  return {
    ok: Object.keys(merged).length > 0,
    data: merged,
    error: Object.keys(merged).length > 0 ? null : (firstError || 'No INDmoney quotes returned.'),
  };
}

/**
 * Parse INDstocks `/market/historical/1day` candle objects (`{ ts, o, h, l, c, v }`)
 * into canonical `{ date, open, high, low, close, volume }` daily bars matching `parseKiteDailyCandles`.
 */
export function parseIndmoneyDailyCandles(rawCandles) {
  if (!Array.isArray(rawCandles) || !rawCandles.length) return [];
  const byDate = new Map();
  for (let i = 0; i < rawCandles.length; i += 1) {
    const c = rawCandles[i];
    if (!isPlainObject(c)) continue;
    const rawTs = optNum(c.ts ?? c.timestamp);
    if (rawTs == null || rawTs <= 0) continue;
    const ms = rawTs > 1e12 ? rawTs : rawTs * 1000;
    const { day } = getIstDateAndHhmm(new Date(ms));
    if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
    const o = optNum(c.o ?? c.open);
    const h = optNum(c.h ?? c.high);
    const l = optNum(c.l ?? c.low);
    const cl = optNum(c.c ?? c.close);
    const v = optNum(c.v ?? c.volume) ?? 0;
    if (o == null || h == null || l == null || cl == null || o <= 0 || h <= 0 || l <= 0 || cl <= 0) continue;
    byDate.set(day, {
      date: day,
      open: Number(o.toFixed(4)),
      high: Number(Math.max(h, o, cl, l).toFixed(4)),
      low: Number(Math.min(l, o, cl, h).toFixed(4)),
      close: Number(cl.toFixed(4)),
      volume: Math.max(0, Math.round(v)),
    });
  }
  return [...byDate.keys()].sort().map((d) => byDate.get(d));
}

/**
 * Fetch 1Y daily OHLCV candles for Indian equities via INDstocks `/market/historical/1day`
 * (batched 5 scrip-codes per call) matching `fetchKiteDailyCandlesBatch`'s return shape.
 */
export async function fetchIndmoneyDailyCandlesBatch(
  symExchList = [],
  { lookbackDays = 380, maxSymbols = 150, minBars = 5 } = {}
) {
  if (!isIndmoneySessionActive()) {
    return { ok: false, skipped: true, candlesBySym: {}, fetched: 0, attempted: 0 };
  }
  const eqMap = await ensureIndmoneyEquityMap().catch(() => new Map());
  if (!eqMap || !eqMap.size) {
    return { ok: false, skipped: false, candlesBySym: {}, fetched: 0, attempted: 0 };
  }
  const rawMax = optNum(maxSymbols);
  const cap = Math.max(1, Math.min(600, Math.floor(rawMax != null && rawMax > 0 ? rawMax : 150)));
  const safeDays = Math.max(10, Math.min(1095, Math.floor(optNum(lookbackDays) ?? 380)));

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
    const scripCode = exch === 'BSE'
      ? (eqMap.get(`BSE:${sym}`) || eqMap.get(`BSE:${bare}`) || eqMap.get(`NSE:${sym}`) || eqMap.get(`NSE:${bare}`))
      : (eqMap.get(`NSE:${sym}`) || eqMap.get(`NSE:${bare}`) || eqMap.get(`BSE:${sym}`) || eqMap.get(`BSE:${bare}`));
    if (!scripCode) continue;
    seen.add(sym);
    tasks.push({ sym, scripCode });
  }
  if (!tasks.length) {
    return { ok: true, skipped: false, candlesBySym: {}, fetched: 0, attempted: 0 };
  }

  const endMs = Date.now();
  const startMs = endMs - safeDays * 86_400_000;
  const chunks = [];
  for (let i = 0; i < tasks.length; i += 5) {
    chunks.push(tasks.slice(i, i + 5));
  }

  const candlesBySym = Object.create(null);
  let cursor = 0;
  const WORKERS = Math.min(4, chunks.length);
  const worker = async () => {
    while (cursor < chunks.length) {
      const chunk = chunks[cursor++];
      const codes = chunk.map((t) => t.scripCode).join(',');
      try {
        const resp = await indmoneyRequest(
          `/market/historical/1day?scrip-codes=${encodeURIComponent(codes)}&start_time=${startMs}&end_time=${endMs}`,
          { timeoutMs: 15_000, maxBytes: 6 * 1024 * 1024 }
        );
        if (!resp.ok || !isPlainObject(resp.data)) continue;
        for (const t of chunk) {
          const rec = resp.data[t.scripCode];
          const parsed = parseIndmoneyDailyCandles(rec?.candles);
          if (parsed.length >= minBars) {
            candlesBySym[t.sym] = parsed;
          }
        }
      } catch {
        // Non-fatal: caller falls back cleanly for any missing symbols
      }
    }
  };
  await Promise.all(Array.from({ length: WORKERS }, () => worker()));
  return {
    ok: Object.keys(candlesBySym).length > 0,
    skipped: false,
    candlesBySym,
    fetched: Object.keys(candlesBySym).length,
    attempted: tasks.length,
  };
}

/**
 * Fetch 5-minute intraday OHLCV candles for Indian equities via INDstocks `/market/historical/5minute`
 * (batched 5 scrip-codes per call) for the Intraday 5m Nifty 50 desk when Kite is inactive or missing symbols.
 */
export async function fetchIndmoney5mCandlesBatch(symList = [], { lookbackDays = 25 } = {}) {
  if (!isIndmoneySessionActive()) {
    return { ok: false, skipped: true, candlesBySym: {}, fetched: 0 };
  }
  const eqMap = await ensureIndmoneyEquityMap().catch(() => new Map());
  if (!eqMap || !eqMap.size) {
    return { ok: false, skipped: false, candlesBySym: {}, fetched: 0 };
  }
  const safeDays = Math.max(2, Math.min(35, Math.floor(optNum(lookbackDays) ?? 25)));
  const tasks = [];
  const seen = new Set();
  for (const item of Array.isArray(symList) ? symList : []) {
    const rawSym = String(typeof item === 'string' ? item : item?.sym || '').trim().toUpperCase();
    const sym = rawSym.replace(/\.(?:IN|NS|BO)$/i, '');
    if (!sym || seen.has(sym)) continue;
    const scripCode = eqMap.get(`NSE:${sym}`) || eqMap.get(`BSE:${sym}`);
    if (!scripCode) continue;
    seen.add(sym);
    tasks.push({ sym, scripCode });
  }
  if (!tasks.length) return { ok: true, skipped: false, candlesBySym: {}, fetched: 0 };

  const endMs = Date.now();
  const startMs = endMs - safeDays * 86_400_000;
  const chunks = [];
  for (let i = 0; i < tasks.length; i += 5) chunks.push(tasks.slice(i, i + 5));

  const candlesBySym = Object.create(null);
  let cursor = 0;
  const WORKERS = Math.min(4, chunks.length);
  const worker = async () => {
    while (cursor < chunks.length) {
      const chunk = chunks[cursor++];
      const codes = chunk.map((t) => t.scripCode).join(',');
      try {
        const resp = await indmoneyRequest(
          `/market/historical/5minute?scrip-codes=${encodeURIComponent(codes)}&start_time=${startMs}&end_time=${endMs}`,
          { timeoutMs: 15_000, maxBytes: 8 * 1024 * 1024 }
        );
        if (!resp.ok || !isPlainObject(resp.data)) continue;
        for (const t of chunk) {
          const rawList = resp.data[t.scripCode]?.candles;
          if (!Array.isArray(rawList) || !rawList.length) continue;
          const tuples = [];
          for (let i = 0; i < rawList.length; i += 1) {
            const c = rawList[i];
            if (!isPlainObject(c)) continue;
            const rawTs = optNum(c.ts ?? c.timestamp);
            const o = optNum(c.o ?? c.open);
            const h = optNum(c.h ?? c.high);
            const l = optNum(c.l ?? c.low);
            const cl = optNum(c.c ?? c.close);
            const v = optNum(c.v ?? c.volume) ?? 0;
            if (rawTs == null || rawTs <= 0 || o == null || h == null || l == null || cl == null) continue;
            const ms = rawTs > 1e12 ? rawTs : rawTs * 1000;
            tuples.push([new Date(ms).toISOString(), o, h, l, cl, Math.max(0, Math.round(v))]);
          }
          if (tuples.length) candlesBySym[t.sym] = tuples;
        }
      } catch {
        // Non-fatal: caller falls back to Yahoo for any missing symbols
      }
    }
  };
  await Promise.all(Array.from({ length: WORKERS }, () => worker()));
  return {
    ok: Object.keys(candlesBySym).length > 0,
    skipped: false,
    candlesBySym,
    fetched: Object.keys(candlesBySym).length,
  };
}

/**
 * Fetch official real-time US stock quotes (USD LTP, OHLC, prev_close, volume, 52W H/L, market cap)
 * via INDmoney Global API (`https://api.indmoney.com/global/v1/market/quotes/full?security_ids=...`).
 */
export async function fetchIndmoneyUsFullQuotes(usSymbols = []) {
  if (!isIndmoneySessionActive()) {
    return { ok: false, data: {}, error: 'INDmoney API session is not active.' };
  }
  const token = readIndmoneyStateInternal().token;
  if (!token) return { ok: false, data: {}, error: 'INDmoney API token is not active.' };

  const cleanSyms = [...new Set(
    (Array.isArray(usSymbols) ? usSymbols : [])
      .map((s) => String(s || '').trim().toUpperCase().replace(/\.US$/i, ''))
      .filter((s) => /^[A-Z0-9][A-Z0-9.-]{0,14}$/.test(s))
  )];
  if (!cleanSyms.length) return { ok: true, data: {} };

  const [usMap, baseTarget] = await Promise.all([
    ensureIndmoneyUsEquityMap().catch(() => new Map()),
    resolveIndmoneyGlobalTarget(),
  ]);
  if (!usMap || !usMap.size || !baseTarget) {
    return { ok: false, data: {}, error: 'Could not load INDmoney Global US instrument map.' };
  }

  const idToSym = new Map();
  const ids = [];
  for (const sym of cleanSyms) {
    const entry = usMap.get(sym) || usMap.get(sym.replace(/\./g, '-')) || usMap.get(sym.replace(/-/g, '.'));
    if (entry?.securityId && !idToSym.has(entry.securityId)) {
      idToSym.set(entry.securityId, sym);
      ids.push(entry.securityId);
    }
  }
  if (!ids.length) return { ok: true, data: {} };

  const US_CHUNK = 40;
  const chunks = [];
  for (let i = 0; i < ids.length; i += US_CHUNK) chunks.push(ids.slice(i, i + US_CHUNK));

  const merged = Object.create(null);
  let cursor = 0;
  const WORKERS = Math.min(4, chunks.length);
  const worker = async () => {
    while (cursor < chunks.length) {
      const chunk = chunks[cursor++];
      try {
        const url = new URL(`/global/v1/market/quotes/full?security_ids=${encodeURIComponent(chunk.join(','))}`, INDMONEY_GLOBAL_BASE);
        const resp = await requestPinnedHttps(
          { ...baseTarget, url, path: url.pathname + url.search },
          {
            method: 'GET',
            headers: { Authorization: token, Accept: 'application/json' },
            timeoutMs: 12_000,
            maxBytes: 6 * 1024 * 1024,
          }
        );
        if (!resp.ok || !resp.text) continue;
        const parsed = JSON.parse(resp.text, store.safeJsonReviver);
        const dataObj = isPlainObject(parsed?.data) ? parsed.data : null;
        if (!dataObj) continue;
        for (const [secId, q] of Object.entries(dataObj)) {
          if (!isPlainObject(q)) continue;
          const sym = idToSym.get(String(secId)) || String(q.symbol || '').trim().toUpperCase();
          const ltp = optNum(q.live_price ?? q.ltp ?? q.last_price);
          if (!sym || ltp == null || ltp <= 0) continue;
          const prevClose = optNum(q.prev_close ?? q.close) ?? ltp;
          merged[sym] = {
            ltp_usd: Number(ltp.toFixed(4)),
            close_usd: Number(prevClose.toFixed(4)),
            open_usd: optNum(q.day_open ?? q.open),
            high_usd: optNum(q.day_high ?? q.high),
            low_usd: optNum(q.day_low ?? q.low),
            chg_usd: optNum(q.day_change),
            pct: optNum(q.day_change_percentage),
            volume: optNum(q.volume),
            mcap_usd: optNum(q.market_cap),
            hi52_usd: optNum(q['52week_high']),
            lo52_usd: optNum(q['52week_low']),
            source: 'indmoney',
          };
        }
      } catch {
        // Non-fatal: caller falls back to Yahoo/Nasdaq for any missing US symbols
      }
    }
  };
  await Promise.all(Array.from({ length: WORKERS }, () => worker()));
  return { ok: Object.keys(merged).length > 0, data: merged };
}

/**
 * Fetch Indian pre-open benchmark quotes (NIFTY 50 & INDIA VIX) from INDstocks API
 * as an official broker fallback when Zerodha Kite Connect is inactive.
 */
export async function fetchIndmoneyGlobalCuesIndianBenchmarks() {
  if (!isIndmoneySessionActive()) return { ok: false, quotes: {} };
  const idxMap = await ensureIndmoneyIndexMap().catch(() => new Map());
  const niftyCode = idxMap.get('NIFTY 50') || 'NIDX_40000001';
  const vixCode = idxMap.get('INDIA VIX') || 'NIDX_40000107';
  const qResp = await fetchIndmoneyFullQuotes([niftyCode, vixCode]).catch(() => ({ ok: false, data: {} }));
  if (!qResp.ok || !isPlainObject(qResp.data)) return { ok: false, quotes: {} };
  const nowIso = new Date().toISOString();
  const sessionDate = getIstDateAndHhmm(new Date()).day;
  const out = {};
  for (const [alias, code] of [['^NSEI', niftyCode], ['^INDIAVIX', vixCode]]) {
    const q = qResp.data[code];
    const price = optNum(q?.last_price);
    const prevClose = optNum(q?.ohlc?.close) ?? price;
    if (price == null || price <= 0) continue;
    const change = price - prevClose;
    const changePct = prevClose > 0 ? ((price - prevClose) / prevClose) * 100 : 0;
    out[alias] = {
      sym: alias,
      price,
      prevClose,
      change,
      changePct,
      fiveDayPct: changePct,
      sparkline: [Number(prevClose.toFixed(4)), Number(price.toFixed(4))],
      asOf: nowIso,
      sessionDate,
      currency: 'INR',
      source: 'indmoney',
    };
  }
  return { ok: Object.keys(out).length > 0, quotes: out };
}
