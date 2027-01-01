import crypto from 'node:crypto';
import tls from 'node:tls';
import * as store from '../../db.mjs';
import { isUsHolding, resolveFxRate } from '../config.mjs';
import { optNum } from '../../src/utils/safePrimitives.js';
import {
  ensureIndmoneyEquityMap,
  ensureIndmoneyUsEquityMap,
  getIndmoneyAccessToken,
  isIndmoneySessionActive,
} from './indmoneyApi.mjs';
import { isPlainObject, resolvePublicHttpsTarget } from './http.mjs';
import { getUsMarketStatus, isNsePreMarketOrOpen } from '../../src/utils/marketClock.js';

const INDMONEY_IN_WS_HOST = 'ws-prices.indstocks.com';
const INDMONEY_IN_WS_PATH = '/api/v1/ws/prices';
const INDMONEY_IN_WS_URL = `https://${INDMONEY_IN_WS_HOST}${INDMONEY_IN_WS_PATH}`;

const INDMONEY_US_WS_HOST = 'api.indmoney.com';
const INDMONEY_US_WS_PATH = '/global/api/v1/ws/prices';
const INDMONEY_US_WS_URL = `https://${INDMONEY_US_WS_HOST}${INDMONEY_US_WS_PATH}`;

const MAX_SUBSCRIBED_INSTRUMENTS = 1000;
const MAX_TOTAL_CLIENTS = 12;
const MAX_NON_ADMIN_CLIENTS = 8;
const MAX_CLIENTS_PER_USER = 4;
const MAX_SSE_BACKPRESSURE_BYTES = 512 * 1024;
const FLUSH_INTERVAL_MS = 500;
const KEEPALIVE_MS = 25_000;
const IDLE_CLOSE_MS = 15_000;
const CONNECT_TIMEOUT_MS = 15_000;
const MAX_RECONNECT_ATTEMPTS = 8;
const BACKOFF_STEPS_MS = [2_000, 5_000, 15_000, 30_000];
const MAX_WS_FRAME_BYTES = 2 * 1024 * 1024;

let inSock = null;
let inState = 'disconnected'; // 'disconnected' | 'connecting' | 'connected'
let inError = null;
let inReconnectAttempts = 0;
let inReconnectTimer = null;
let inConnectTimer = null;
let subscribedInCodes = [];
let subscribedInModes = new Map(); // 'NSE:2885' -> 'quote' | 'full'
let inCodeToMeta = new Map(); // 'NSE:2885' -> { sym: 'RELIANCE', exchange: 'NSE' }
let inBareIdToMeta = new Map(); // '2885' -> { sym: 'RELIANCE', exchange: 'NSE' }
let activeOptionChainSub = null; // { symbol, expiresAt, entries: [{ wsCode, bareId, sym, exchange, wsMode }] }
const OPTION_CHAIN_SUB_TTL_MS = 10 * 60 * 1000;
const MAX_OPTION_CHAIN_CODES = 120;

function getActiveOptionChainSub() {
  if (!activeOptionChainSub) return null;
  if (Date.now() >= activeOptionChainSub.expiresAt) {
    activeOptionChainSub = null;
    return null;
  }
  return activeOptionChainSub;
}

let usSock = null;
let usState = 'disconnected';
let usError = null;
let usReconnectAttempts = 0;
let usReconnectTimer = null;
let usConnectTimer = null;
let subscribedUsIds = [];
let usIdToMeta = new Map(); // '115382' -> { sym: 'NVDA', exchange: 'NASDAQ' }

let lastTickAt = null;
let ticksReceived = 0;
let idleCloseTimer = null;
let flushTimer = null;

// Keys: 'RELIANCE' for IN ticks, 'US:NVDA' for US ticks (strict dual-market isolation)
const latestTicksByKey = new Map();
const pendingBroadcastKeys = new Set();
const clients = new Set();

function encodeWsFrame(opcode, payloadBuf) {
  const payload = Buffer.isBuffer(payloadBuf) ? payloadBuf : Buffer.from(payloadBuf || '');
  const len = payload.length;
  const mask = crypto.randomBytes(4);
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 0x80 | len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 0x80 | 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 0x80 | 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  const masked = Buffer.alloc(len);
  for (let i = 0; i < len; i += 1) {
    masked[i] = payload[i] ^ mask[i & 3];
  }
  return Buffer.concat([header, mask, masked]);
}

function sendWsJson(sock, obj) {
  if (!sock || sock.destroyed || !sock.writable) return false;
  try {
    sock.write(encodeWsFrame(0x1, Buffer.from(JSON.stringify(obj), 'utf8')));
    return true;
  } catch {
    return false;
  }
}

function sendWsPong(sock, payloadBuf) {
  if (!sock || sock.destroyed || !sock.writable) return;
  try {
    sock.write(encodeWsFrame(0xA, payloadBuf || Buffer.alloc(0)));
  } catch {}
}

function writeSseEvent(res, eventName, payload) {
  if (!res || res.writableEnded || res.destroyed) return false;
  if ((res.writableLength || 0) > MAX_SSE_BACKPRESSURE_BYTES) return false;
  try {
    res.write(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`);
    return true;
  } catch {
    return false;
  }
}

function closeClientStream(client) {
  if (!client) return;
  if (client.keepaliveTimer) {
    clearInterval(client.keepaliveTimer);
    client.keepaliveTimer = null;
  }
  try {
    if (client.res && !client.res.writableEnded && !client.res.destroyed) client.res.end();
  } catch {}
}

function combinedState() {
  if (inState === 'connected' || usState === 'connected') return 'connected';
  if (inState === 'connecting' || usState === 'connecting') return 'connecting';
  return 'disconnected';
}

function combinedError() {
  if (inState === 'connected' || usState === 'connected') return null;
  return usError || inError || null;
}

function getOpenMarketFlags() {
  const inOpen = isNsePreMarketOrOpen();
  const usSt = getUsMarketStatus()?.state || 'closed';
  const usOpen = usSt === 'open' || usSt === 'preopen' || usSt === 'afterhours';
  return { inOpen, usOpen };
}

function activeMarketList() {
  const out = [];
  if (inState === 'connected' || (inState === 'connecting' && subscribedInCodes.length > 0)) out.push('IN');
  if (usState === 'connected' || (usState === 'connecting' && subscribedUsIds.length > 0)) out.push('US');
  return out;
}

function statusForClient(client, overrides = {}) {
  const isAdmin = Boolean(client?.isAdmin);
  let subCount = subscribedInCodes.length + subscribedUsIds.length;
  if (!isAdmin) {
    subCount = 0;
    const allowedIn = client?.allowedInSyms;
    const allowedUs = client?.allowedUsSyms;
    if (allowedIn && typeof allowedIn.has === 'function') {
      for (const meta of inCodeToMeta.values()) {
        if (allowedIn.has(meta.sym)) subCount += 1;
      }
    }
    if (allowedUs && typeof allowedUs.has === 'function') {
      for (const meta of usIdToMeta.values()) {
        if (allowedUs.has(meta.sym)) subCount += 1;
      }
    }
  }
  const st = combinedState();
  const err = combinedError();
  const ocSub = getActiveOptionChainSub();
  return {
    state: st,
    connected: st === 'connected',
    sessionActive: isIndmoneySessionActive(),
    provider: 'indmoney',
    subscribedCount: subCount,
    inSubscribedCount: subscribedInCodes.length,
    usSubscribedCount: subscribedUsIds.length,
    optionChainSubscribedCount: ocSub ? ocSub.entries.length : 0,
    optionChainSymbol: ocSub ? ocSub.symbol : null,
    inConnected: inState === 'connected',
    usConnected: usState === 'connected',
    activeMarkets: activeMarketList(),
    ticksReceived: isAdmin ? ticksReceived : 0,
    lastTickAt,
    mode: ocSub ? 'full+quote' : 'quote',
    error: isAdmin ? err : (err ? 'Live stream temporarily unavailable.' : null),
    ...overrides,
  };
}

function broadcastStatus(overrides = {}) {
  for (const client of [...clients]) {
    if (!writeSseEvent(client.res, 'status', statusForClient(client, overrides))) {
      removeClient(client);
    }
  }
}

function flushPendingTicks() {
  if (!pendingBroadcastKeys.size || !clients.size) {
    pendingBroadcastKeys.clear();
    return;
  }
  const keys = [...pendingBroadcastKeys];
  pendingBroadcastKeys.clear();
  for (const client of [...clients]) {
    const ticksObj = {};
    let cnt = 0;
    for (const key of keys) {
      const isOcKey = key.startsWith('OC:');
      const isUsKey = !isOcKey && key.startsWith('US:');
      const sym = isUsKey ? key.slice(3) : key;
      if (!client.isAdmin && !isOcKey) {
        const set = isUsKey ? client.allowedUsSyms : client.allowedInSyms;
        if (!set || !set.has(sym)) continue;
      }
      const tick = latestTicksByKey.get(key);
      if (!tick) continue;
      ticksObj[key] = tick;
      cnt += 1;
    }
    if (!cnt) continue;
    const ok = writeSseEvent(client.res, 'ticks', {
      ticks: ticksObj,
      count: cnt,
      ticksReceived: client.isAdmin ? ticksReceived : undefined,
      provider: 'indmoney',
    });
    if (!ok) removeClient(client);
  }
}

function ensureFlushTimer() {
  if (flushTimer) return;
  flushTimer = setInterval(() => {
    try { flushPendingTicks(); } catch {}
  }, FLUSH_INTERVAL_MS);
  if (typeof flushTimer.unref === 'function') flushTimer.unref();
}

function stopFlushTimerIfIdle() {
  if (clients.size > 0 || !flushTimer) return;
  clearInterval(flushTimer);
  flushTimer = null;
}

function collectAllowedSymsForUser(sub) {
  const inSyms = new Set();
  const usSyms = new Set();
  try {
    const holdings = typeof store.getHoldingLightRows === 'function' ? store.getHoldingLightRows(sub) : [];
    for (const h of holdings || []) {
      const raw = String(h?.sym || '').trim().toUpperCase();
      if (!raw) continue;
      if (isUsHolding(h)) {
        const bare = raw.replace(/\.US$/i, '');
        if (bare) usSyms.add(bare);
      } else {
        const bare = raw.replace(/\.(?:IN|NS|BO)$/i, '');
        if (bare) inSyms.add(bare);
      }
    }
  } catch {}
  try {
    const wl = typeof store.getWatchlist === 'function' ? store.getWatchlist(sub) : [];
    for (const w of wl || []) {
      const raw = String(w?.sym || '').trim().toUpperCase();
      if (!raw) continue;
      if (String(w?.market || '').toUpperCase() === 'US' || raw.endsWith('.US')) {
        const bare = raw.replace(/\.US$/i, '');
        if (bare) usSyms.add(bare);
      } else {
        const bare = raw.replace(/\.(?:IN|NS|BO)$/i, '');
        if (bare) inSyms.add(bare);
      }
    }
  } catch {}
  try {
    const nifty = typeof store.getIndexStocks === 'function' ? store.getIndexStocks('NIFTY50') : [];
    for (const n of nifty || []) {
      const sym = String(n?.sym || '').trim().toUpperCase();
      if (sym) inSyms.add(sym);
    }
  } catch {}
  return { inSyms, usSyms };
}

function parseMaybeDoubleJson(text) {
  let parsed;
  try {
    parsed = JSON.parse(text, store.safeJsonReviver);
    if (typeof parsed === 'string') {
      parsed = JSON.parse(parsed, store.safeJsonReviver);
    }
  } catch {
    return null;
  }
  return parsed;
}

function normalizeInCode(rawCode) {
  const s = String(rawCode || '').trim().toUpperCase();
  if (!s) return '';
  return s.includes('_') ? s.replace('_', ':') : s;
}

function ingestInTickObject(obj, fallbackCode = '', outerTs = null) {
  if (!isPlainObject(obj)) return;
  const rawCode = obj.instrument || obj.scrip_code || obj.scripCode || obj.token || obj.security_id || fallbackCode;
  const normCode = normalizeInCode(rawCode);
  let meta = normCode ? (inCodeToMeta.get(normCode) || inBareIdToMeta.get(normCode)) : null;
  if (!meta && normCode && normCode.includes(':')) {
    meta = inBareIdToMeta.get(normCode.split(':')[1]);
  }
  if (!meta && obj.symbol) {
    const symU = String(obj.symbol).trim().toUpperCase();
    if (symU) meta = { sym: symU, exchange: String(obj.exchange || 'NSE').toUpperCase() };
  }
  if (!meta) return;

  const ltp = optNum(obj.ltp ?? obj.live_price ?? obj.last_price ?? obj.lp ?? obj.price ?? obj.close);
  if (ltp == null || ltp <= 0) return;

  const prevTick = latestTicksByKey.get(meta.sym);
  const close = optNum(obj.prev_close ?? obj.prevClose) ?? prevTick?.close ?? null;
  const open = optNum(obj.day_open ?? obj.open ?? obj.o) ?? prevTick?.open ?? ltp;
  const high = optNum(obj.day_high ?? obj.high ?? obj.h) ?? Math.max(prevTick?.high ?? ltp, ltp);
  const low = optNum(obj.day_low ?? obj.low ?? obj.l) ?? Math.min(prevTick?.low ?? ltp, ltp);
  const volume = optNum(obj.volume ?? obj.vol ?? obj.v) ?? prevTick?.volume ?? 0;
  const oi = optNum(obj.oi ?? obj.open_interest) ?? prevTick?.oi ?? null;
  const bid = optNum(obj.bid_price ?? obj.bid) ?? prevTick?.bid ?? null;
  const ask = optNum(obj.ask_price ?? obj.ask) ?? prevTick?.ask ?? null;
  const atp = optNum(obj.atp ?? obj.average_price) ?? prevTick?.atp ?? null;
  const ltq = optNum(obj.ltq ?? obj.last_quantity) ?? prevTick?.ltq ?? null;
  const ts = optNum(obj.timestamp ?? obj.ts ?? outerTs) ?? Date.now();
  const nowIso = new Date().toISOString();

  latestTicksByKey.set(meta.sym, {
    sym: meta.sym,
    market: 'IN',
    exchange: meta.exchange,
    ltp,
    open,
    high,
    low,
    ...(close != null && close > 0 ? { close } : {}),
    ...(oi != null && oi >= 0 ? { oi } : {}),
    ...(bid != null && bid > 0 ? { bid } : {}),
    ...(ask != null && ask > 0 ? { ask } : {}),
    ...(atp != null && atp > 0 ? { atp } : {}),
    ...(ltq != null && ltq >= 0 ? { ltq } : {}),
    volume,
    ts,
    updatedAt: nowIso,
    provider: 'indmoney',
  });
  pendingBroadcastKeys.add(meta.sym);
  ticksReceived += 1;
  lastTickAt = nowIso;
}

function ingestUsTickObject(obj, fallbackId = '', outerTs = null) {
  if (!isPlainObject(obj)) return;
  const secId = String(obj.instrument || obj.security_id || obj.token || fallbackId || '').trim();
  const meta = secId ? usIdToMeta.get(secId) : null;
  if (!meta) return;

  // INDmoney Global WS quote mode emits live USD price in `data.close` (or `ltp`/`live_price`)
  const ltpUsd = optNum(obj.ltp ?? obj.live_price ?? obj.last_price ?? obj.price ?? obj.close);
  if (ltpUsd == null || ltpUsd <= 0) return;

  const liveFx = typeof store.getUsdInrMeta === 'function' ? optNum(store.getUsdInrMeta()?.rate) : null;
  const fx = liveFx != null && liveFx > 40 && liveFx < 200 ? liveFx : resolveFxRate();
  const ltpInr = Number((ltpUsd * fx).toFixed(2)) || 0;
  const key = `US:${meta.sym}`;
  const prevTick = latestTicksByKey.get(key);
  const volume = optNum(obj.volume ?? obj.vol ?? obj.v) ?? prevTick?.volume ?? 0;
  const ts = optNum(obj.timestamp ?? obj.ts ?? outerTs) ?? Date.now();
  const nowIso = new Date().toISOString();

  latestTicksByKey.set(key, {
    sym: meta.sym,
    market: 'US',
    currency: 'USD',
    exchange: meta.exchange,
    ltpUsd: Number(ltpUsd.toFixed(4)),
    ltp: ltpInr,
    fxRate: fx,
    volume,
    ts,
    updatedAt: nowIso,
    provider: 'indmoney',
  });
  pendingBroadcastKeys.add(key);
  ticksReceived += 1;
  lastTickAt = nowIso;
}

export function parseIndmoneyWsMessage(text, market = 'IN') {
  const parsed = parseMaybeDoubleJson(text);
  if (!parsed) return;
  const ingest = market === 'US' ? ingestUsTickObject : ingestInTickObject;
  if (Array.isArray(parsed)) {
    for (const item of parsed) ingest(item);
    return;
  }
  if (!isPlainObject(parsed)) return;
  const outerInst = parsed.instrument || parsed.scrip_code || parsed.security_id || '';
  const outerTs = parsed.timestamp || parsed.ts || null;
  if (Array.isArray(parsed.data)) {
    for (const item of parsed.data) ingest(item, outerInst, outerTs);
    return;
  }
  if (isPlainObject(parsed.data)) {
    if (
      parsed.data.ltp != null ||
      parsed.data.live_price != null ||
      parsed.data.last_price != null ||
      parsed.data.close != null ||
      parsed.data.price != null
    ) {
      ingest(parsed.data, outerInst, outerTs);
    } else {
      for (const [k, v] of Object.entries(parsed.data)) {
        if (isPlainObject(v)) ingest(v, k, outerTs);
      }
    }
    return;
  }
  ingest(parsed, outerInst, outerTs);
}

export function computeIndmoneySubscriptionDiff(prevModes, quoteCodes = [], fullCodes = []) {
  const prev = prevModes instanceof Map ? prevModes : new Map();
  const nextModes = new Map();
  for (const code of quoteCodes) nextModes.set(code, 'quote');
  for (const code of fullCodes) nextModes.set(code, 'full');

  const unsubQuote = [];
  const unsubFull = [];
  for (const [code, mode] of prev.entries()) {
    const nextMode = nextModes.get(code);
    if (!nextMode || nextMode !== mode) {
      if (mode === 'full') unsubFull.push(code);
      else unsubQuote.push(code);
    }
  }

  const subQuote = [];
  const subFull = [];
  for (const [code, mode] of nextModes.entries()) {
    if (prev.get(code) === mode) continue;
    if (mode === 'full') subFull.push(code);
    else subQuote.push(code);
  }

  return { nextModes, unsubQuote, unsubFull, subQuote, subFull };
}

async function rebuildInSubscriptions(sock) {
  const eqMap = await ensureIndmoneyEquityMap().catch(() => new Map());
  const targetSyms = new Set();
  for (const client of clients) {
    if (client.allowedInSyms) {
      for (const sym of client.allowedInSyms) targetSyms.add(sym);
    }
  }
  const quoteCodes = [];
  const fullCodes = [];
  const nextMeta = new Map();
  const nextBare = new Map();

  // 1. Register active Option Chain spot/VIX/future/option contracts first (bounded <= 120)
  const ocSub = getActiveOptionChainSub();
  if (ocSub) {
    for (const e of ocSub.entries) {
      if (nextMeta.has(e.wsCode)) continue;
      const meta = { sym: e.sym, exchange: e.exchange };
      nextMeta.set(e.wsCode, meta);
      if (e.bareId && !nextBare.has(e.bareId)) nextBare.set(e.bareId, meta);
      if (e.wsMode === 'full') fullCodes.push(e.wsCode);
      else quoteCodes.push(e.wsCode);
    }
  }

  // 2. Register user equity / Nifty 50 symbols
  if (eqMap && eqMap.size) {
    for (const sym of targetSyms) {
      let scrip = eqMap.get(`NSE:${sym}`);
      let exch = 'NSE';
      if (!scrip) {
        scrip = eqMap.get(`BSE:${sym}`);
        exch = 'BSE';
      }
      if (!scrip) continue;
      const wsCode = scrip.replace('_', ':');
      if (nextMeta.has(wsCode)) continue;
      const bareId = wsCode.includes(':') ? wsCode.split(':')[1] : wsCode;
      const meta = { sym, exchange: exch };
      nextMeta.set(wsCode, meta);
      if (bareId && !nextBare.has(bareId)) nextBare.set(bareId, meta);
      quoteCodes.push(wsCode);
      if (quoteCodes.length + fullCodes.length >= MAX_SUBSCRIBED_INSTRUMENTS) break;
    }
  }

  const prevMeta = inCodeToMeta;
  const { nextModes, unsubQuote, unsubFull, subQuote, subFull } = computeIndmoneySubscriptionDiff(
    subscribedInModes,
    quoteCodes,
    fullCodes
  );

  // Evict cached ticks for removed Option Chain keys so stale strikes/symbols never linger
  for (const [code, meta] of prevMeta.entries()) {
    if (!nextModes.has(code) && meta?.sym?.startsWith('OC:')) {
      latestTicksByKey.delete(meta.sym);
      pendingBroadcastKeys.delete(meta.sym);
    }
  }

  inCodeToMeta = nextMeta;
  inBareIdToMeta = nextBare;
  if (sock && inState === 'connected') {
    for (let i = 0; i < unsubQuote.length; i += 100) {
      sendWsJson(sock, { action: 'unsubscribe', mode: 'quote', instruments: unsubQuote.slice(i, i + 100) });
    }
    for (let i = 0; i < unsubFull.length; i += 100) {
      sendWsJson(sock, { action: 'unsubscribe', mode: 'full', instruments: unsubFull.slice(i, i + 100) });
    }
    for (let i = 0; i < subQuote.length; i += 100) {
      sendWsJson(sock, { action: 'subscribe', mode: 'quote', instruments: subQuote.slice(i, i + 100) });
    }
    for (let i = 0; i < subFull.length; i += 100) {
      sendWsJson(sock, { action: 'subscribe', mode: 'full', instruments: subFull.slice(i, i + 100) });
    }
    subscribedInCodes = [...nextModes.keys()];
    subscribedInModes = nextModes;
  } else {
    subscribedInCodes = [];
    subscribedInModes = new Map();
  }
  broadcastStatus();
}

/**
 * Dynamically subscribe active Option Chain spot, VIX, nearest future, and visible CE/PE strikes
 * on the live INDmoney India WebSocket stream (NIDX in quote mode, NFO in full depth+OI mode).
 */
export function setIndmoneyOptionChainSubscriptions({ symbol = 'NIFTY', spotCode = '', vixCode = '', futCode = '', contracts = [] } = {}) {
  const symU = String(symbol || 'NIFTY').toUpperCase() === 'BANKNIFTY' ? 'BANKNIFTY' : 'NIFTY';
  const entries = [];
  const seen = new Set();
  const add = (rawCode, symKey, exchange, wsMode) => {
    const wsCode = normalizeInCode(rawCode);
    if (!wsCode || seen.has(wsCode) || entries.length >= MAX_OPTION_CHAIN_CODES) return;
    seen.add(wsCode);
    const bareId = wsCode.includes(':') ? wsCode.split(':')[1] : wsCode;
    entries.push({ wsCode, bareId, sym: symKey, exchange, wsMode });
  };
  if (spotCode) add(spotCode, `OC:SPOT:${symU}`, 'NIDX', 'quote');
  if (vixCode) add(vixCode, 'OC:VIX', 'NIDX', 'quote');
  if (futCode) add(futCode, `OC:FUT:${symU}`, 'NFO', 'full');
  for (const c of Array.isArray(contracts) ? contracts : []) {
    const secId = String(c?.token ?? c?.secId ?? '').trim();
    if (!/^\d+$/.test(secId)) continue;
    add(`NFO:${secId}`, `OC:OPT:${secId}`, 'NFO', 'full');
  }
  activeOptionChainSub = entries.length
    ? { symbol: symU, expiresAt: Date.now() + OPTION_CHAIN_SUB_TTL_MS, entries }
    : null;
  if (inSock && inState === 'connected') {
    rebuildInSubscriptions(inSock).catch(() => {});
  }
  return entries.length;
}

async function rebuildUsSubscriptions(sock) {
  const usMap = await ensureIndmoneyUsEquityMap().catch(() => new Map());
  if (!usMap || !usMap.size) return;
  const targetSyms = new Set();
  for (const client of clients) {
    if (client.allowedUsSyms) {
      for (const sym of client.allowedUsSyms) targetSyms.add(sym);
    }
  }
  const nextIds = [];
  const nextMeta = new Map();
  for (const sym of targetSyms) {
    const entry = usMap.get(sym);
    if (!entry?.securityId || nextMeta.has(entry.securityId)) continue;
    nextMeta.set(entry.securityId, { sym, exchange: entry.exchange || 'US' });
    nextIds.push(entry.securityId);
    if (nextIds.length >= MAX_SUBSCRIBED_INSTRUMENTS) break;
  }
  subscribedUsIds = nextIds;
  usIdToMeta = nextMeta;
  if (sock && usState === 'connected' && nextIds.length) {
    for (let i = 0; i < nextIds.length; i += 100) {
      sendWsJson(sock, { action: 'subscribe', mode: 'quote', instruments: nextIds.slice(i, i + 100) });
    }
  }
  broadcastStatus();
}

function openRfc6455TlsSocket({ target, host, path, token, market, onOpen, onCloseOrError }) {
  const wsKey = crypto.randomBytes(16).toString('base64');
  const sock = tls.connect({
    host: target.address,
    port: 443,
    servername: host,
    family: target.family,
    minVersion: 'TLSv1.2',
  });

  let upgraded = false;
  let rxBuf = Buffer.alloc(0);
  let fragOpcode = 0;
  let fragChunks = [];

  sock.on('secureConnect', () => {
    sock.write([
      `GET ${path} HTTP/1.1`,
      `Host: ${host}`,
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Key: ${wsKey}`,
      'Sec-WebSocket-Version: 13',
      `Authorization: ${token}`,
      '',
      '',
    ].join('\r\n'));
  });

  sock.on('data', (chunk) => {
    rxBuf = Buffer.concat([rxBuf, chunk]);
    if (rxBuf.length > MAX_WS_FRAME_BYTES * 2) {
      try { sock.destroy(); } catch {}
      return;
    }

    if (!upgraded) {
      const hdrEnd = rxBuf.indexOf('\r\n\r\n');
      if (hdrEnd === -1) return;
      const statusLine = rxBuf.subarray(0, hdrEnd).toString('utf8').split('\r\n')[0] || '';
      if (!statusLine.includes(' 101 ')) {
        onCloseOrError(new Error(`WebSocket handshake failed (${statusLine.slice(0, 80)})`), sock);
        try { sock.destroy(); } catch {}
        return;
      }
      upgraded = true;
      rxBuf = rxBuf.subarray(hdrEnd + 4);
      onOpen(sock);
    }

    while (rxBuf.length >= 2) {
      const b0 = rxBuf[0];
      const b1 = rxBuf[1];
      const fin = Boolean(b0 & 0x80);
      const opcode = b0 & 0x0f;
      const masked = Boolean(b1 & 0x80);
      let payloadLen = b1 & 0x7f;
      let offset = 2;
      if (payloadLen === 126) {
        if (rxBuf.length < 4) break;
        payloadLen = rxBuf.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (rxBuf.length < 10) break;
        const bigLen = rxBuf.readBigUInt64BE(2);
        if (bigLen > BigInt(MAX_WS_FRAME_BYTES)) {
          try { sock.destroy(); } catch {}
          return;
        }
        payloadLen = Number(bigLen);
        offset = 10;
      }
      const maskBytes = masked ? 4 : 0;
      if (rxBuf.length < offset + maskBytes + payloadLen) break;
      let payload = rxBuf.subarray(offset + maskBytes, offset + maskBytes + payloadLen);
      if (masked) {
        const mask = rxBuf.subarray(offset, offset + 4);
        const unmasked = Buffer.alloc(payloadLen);
        for (let i = 0; i < payloadLen; i += 1) unmasked[i] = payload[i] ^ mask[i & 3];
        payload = unmasked;
      }
      rxBuf = rxBuf.subarray(offset + maskBytes + payloadLen);

      if (opcode === 0x9) {
        sendWsPong(sock, payload);
        continue;
      }
      if (opcode === 0xA) continue;
      if (opcode === 0x8) {
        try { sock.destroy(); } catch {}
        return;
      }
      if (opcode === 0x1 || opcode === 0x2) {
        if (fin) {
          if (opcode === 0x1) parseIndmoneyWsMessage(payload.toString('utf8'), market);
        } else {
          fragOpcode = opcode;
          fragChunks = [payload];
        }
      } else if (opcode === 0x0 && fragOpcode) {
        fragChunks.push(payload);
        if (fin) {
          const full = Buffer.concat(fragChunks);
          const op = fragOpcode;
          fragOpcode = 0;
          fragChunks = [];
          if (op === 0x1) parseIndmoneyWsMessage(full.toString('utf8'), market);
        }
      }
    }
  });

  sock.on('error', (err) => onCloseOrError(err, sock));
  sock.on('close', () => onCloseOrError(null, sock));
  return sock;
}

function scheduleInReconnect() {
  if (inReconnectTimer || clients.size === 0 || !isIndmoneySessionActive()) return;
  if (inReconnectAttempts >= MAX_RECONNECT_ATTEMPTS) return;
  const delay = BACKOFF_STEPS_MS[Math.min(inReconnectAttempts, BACKOFF_STEPS_MS.length - 1)];
  inReconnectAttempts += 1;
  inReconnectTimer = setTimeout(() => {
    inReconnectTimer = null;
    if (clients.size > 0 && isIndmoneySessionActive()) ensureInUpstreamConnected().catch(() => {});
  }, delay);
  if (typeof inReconnectTimer.unref === 'function') inReconnectTimer.unref();
}

function scheduleUsReconnect() {
  if (usReconnectTimer || clients.size === 0 || !isIndmoneySessionActive()) return;
  if (usReconnectAttempts >= MAX_RECONNECT_ATTEMPTS) return;
  const delay = BACKOFF_STEPS_MS[Math.min(usReconnectAttempts, BACKOFF_STEPS_MS.length - 1)];
  usReconnectAttempts += 1;
  usReconnectTimer = setTimeout(() => {
    usReconnectTimer = null;
    if (clients.size > 0 && isIndmoneySessionActive()) ensureUsUpstreamConnected().catch(() => {});
  }, delay);
  if (typeof usReconnectTimer.unref === 'function') usReconnectTimer.unref();
}

async function ensureInUpstreamConnected() {
  if (inSock || inState === 'connecting' || inState === 'connected') return;
  if (!isIndmoneySessionActive()) return;
  const token = getIndmoneyAccessToken();
  if (!token) return;
  inState = 'connecting';
  inError = null;
  broadcastStatus();

  const target = await resolvePublicHttpsTarget(INDMONEY_IN_WS_URL).catch(() => null);
  if (!target || target.hostname !== INDMONEY_IN_WS_HOST) {
    inState = 'disconnected';
    inError = 'Could not resolve ws-prices.indstocks.com.';
    broadcastStatus();
    scheduleInReconnect();
    return;
  }

  const sock = openRfc6455TlsSocket({
    target,
    host: INDMONEY_IN_WS_HOST,
    path: INDMONEY_IN_WS_PATH,
    token,
    market: 'IN',
    onOpen: (s) => {
      if (inConnectTimer) { clearTimeout(inConnectTimer); inConnectTimer = null; }
      inState = 'connected';
      inReconnectAttempts = 0;
      inError = null;
      rebuildInSubscriptions(s).catch(() => {});
    },
    onCloseOrError: (err, s) => {
      if (inConnectTimer) { clearTimeout(inConnectTimer); inConnectTimer = null; }
      if (inSock === s) inSock = null;
      if (err?.message && !inError) inError = err.message.slice(0, 180);
      inState = 'disconnected';
      subscribedInCodes = [];
      subscribedInModes = new Map();
      broadcastStatus();
      if (clients.size > 0 && isIndmoneySessionActive()) scheduleInReconnect();
    },
  });
  inSock = sock;
  inConnectTimer = setTimeout(() => {
    inConnectTimer = null;
    if (inSock === sock && inState === 'connecting') {
      inError = 'INDmoney India WebSocket handshake timed out.';
      try { sock.destroy(); } catch {}
    }
  }, CONNECT_TIMEOUT_MS);
  if (typeof inConnectTimer.unref === 'function') inConnectTimer.unref();
}

async function ensureUsUpstreamConnected() {
  if (usSock || usState === 'connecting' || usState === 'connected') return;
  if (!isIndmoneySessionActive()) return;
  const hasAnyUs = [...clients].some((c) => c.allowedUsSyms && c.allowedUsSyms.size > 0);
  if (!hasAnyUs) return;
  const token = getIndmoneyAccessToken();
  if (!token) return;
  usState = 'connecting';
  usError = null;
  broadcastStatus();

  const target = await resolvePublicHttpsTarget(INDMONEY_US_WS_URL).catch(() => null);
  if (!target || target.hostname !== INDMONEY_US_WS_HOST) {
    usState = 'disconnected';
    usError = 'Could not resolve api.indmoney.com.';
    broadcastStatus();
    scheduleUsReconnect();
    return;
  }

  const sock = openRfc6455TlsSocket({
    target,
    host: INDMONEY_US_WS_HOST,
    path: INDMONEY_US_WS_PATH,
    token,
    market: 'US',
    onOpen: (s) => {
      if (usConnectTimer) { clearTimeout(usConnectTimer); usConnectTimer = null; }
      usState = 'connected';
      usReconnectAttempts = 0;
      usError = null;
      rebuildUsSubscriptions(s).catch(() => {});
    },
    onCloseOrError: (err, s) => {
      if (usConnectTimer) { clearTimeout(usConnectTimer); usConnectTimer = null; }
      if (usSock === s) usSock = null;
      if (err?.message && !usError) usError = err.message.slice(0, 180);
      usState = 'disconnected';
      broadcastStatus();
      if (clients.size > 0 && isIndmoneySessionActive()) scheduleUsReconnect();
    },
  });
  usSock = sock;
  usConnectTimer = setTimeout(() => {
    usConnectTimer = null;
    if (usSock === sock && usState === 'connecting') {
      usError = 'INDmoney Global US WebSocket handshake timed out.';
      try { sock.destroy(); } catch {}
    }
  }, CONNECT_TIMEOUT_MS);
  if (typeof usConnectTimer.unref === 'function') usConnectTimer.unref();
}

function scheduleIdleClose() {
  if (clients.size > 0 || idleCloseTimer) return;
  idleCloseTimer = setTimeout(() => {
    idleCloseTimer = null;
    if (clients.size === 0) stopIndmoneyTicker();
  }, IDLE_CLOSE_MS);
  if (typeof idleCloseTimer.unref === 'function') idleCloseTimer.unref();
}

function removeClient(client) {
  if (!client || !clients.has(client)) return;
  clients.delete(client);
  closeClientStream(client);
  stopFlushTimerIfIdle();
  if (clients.size === 0) scheduleIdleClose();
}

export function stopIndmoneyTicker(reason = null) {
  for (const t of [inReconnectTimer, inConnectTimer, usReconnectTimer, usConnectTimer, idleCloseTimer]) {
    if (t) clearTimeout(t);
  }
  inReconnectTimer = null;
  inConnectTimer = null;
  usReconnectTimer = null;
  usConnectTimer = null;
  idleCloseTimer = null;
  if (flushTimer) {
    clearInterval(flushTimer);
    flushTimer = null;
  }
  if (inSock) {
    const old = inSock;
    inSock = null;
    try { old.destroy(); } catch {}
  }
  if (usSock) {
    const old = usSock;
    usSock = null;
    try { old.destroy(); } catch {}
  }
  inState = 'disconnected';
  usState = 'disconnected';
  subscribedInCodes = [];
  subscribedInModes = new Map();
  subscribedUsIds = [];
  if (reason) {
    inError = String(reason).slice(0, 180);
    usError = String(reason).slice(0, 180);
  }
  for (const client of [...clients]) {
    writeSseEvent(client.res, 'status', statusForClient(client));
    clients.delete(client);
    closeClientStream(client);
  }
}

export function getIndmoneyTickerStatus({ isAdmin = false } = {}) {
  const st = combinedState();
  const err = combinedError();
  const ocSub = getActiveOptionChainSub();
  return {
    state: st,
    connected: st === 'connected',
    sessionActive: isIndmoneySessionActive(),
    provider: 'indmoney',
    subscribedCount: subscribedInCodes.length + subscribedUsIds.length,
    inSubscribedCount: subscribedInCodes.length,
    usSubscribedCount: subscribedUsIds.length,
    optionChainSubscribedCount: ocSub ? ocSub.entries.length : 0,
    optionChainSymbol: ocSub ? ocSub.symbol : null,
    inConnected: inState === 'connected',
    usConnected: usState === 'connected',
    activeMarkets: activeMarketList(),
    clientCount: isAdmin ? clients.size : null,
    ticksReceived: isAdmin ? ticksReceived : 0,
    lastTickAt,
    mode: ocSub ? 'full+quote' : 'quote',
    error: isAdmin ? err : (err ? 'Live stream temporarily unavailable.' : null),
  };
}

export function attachIndmoneySseClient(req, res, sub, opts = {}) {
  if (!req || !res || req.destroyed || res.destroyed || res.writableEnded) return;
  if (!isIndmoneySessionActive()) {
    res.statusCode = 409;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ ok: false, error: 'INDmoney API token is not active.' }));
    return;
  }
  const isAdmin = Boolean(opts?.isAdmin);
  const userClients = [...clients].filter((c) => c.sub === sub).length;
  const nonAdminClients = [...clients].filter((c) => !c.isAdmin).length;
  if (
    clients.size >= MAX_TOTAL_CLIENTS ||
    userClients >= MAX_CLIENTS_PER_USER ||
    (!isAdmin && nonAdminClients >= MAX_NON_ADMIN_CLIENTS)
  ) {
    res.statusCode = 429;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ ok: false, error: 'Too many active live stream tabs open.' }));
    return;
  }

  const { inSyms, usSyms } = collectAllowedSymsForUser(sub);

  req.setTimeout?.(0);
  res.setTimeout?.(0);
  res.statusCode = 200;
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-store, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  if (idleCloseTimer) {
    clearTimeout(idleCloseTimer);
    idleCloseTimer = null;
  }

  const validateSession = typeof opts?.validateSession === 'function' ? opts.validateSession : null;
  const client = {
    sub,
    isAdmin,
    res,
    validateSession,
    allowedInSyms: inSyms,
    allowedUsSyms: usSyms,
    keepaliveTimer: null,
  };
  clients.add(client);

  client.keepaliveTimer = setInterval(() => {
    try {
      if (res.writableEnded || res.destroyed) {
        removeClient(client);
        return;
      }
      if (client.validateSession && !client.validateSession()) {
        writeSseEvent(res, 'status', statusForClient(client, { connected: false, state: 'disconnected', error: 'Session expired.' }));
        removeClient(client);
        return;
      }
      if (!isIndmoneySessionActive()) {
        stopIndmoneyTicker('INDmoney API token expired.');
        return;
      }
      res.write(': ping\n\n');
    } catch {
      removeClient(client);
    }
  }, KEEPALIVE_MS);
  if (typeof client.keepaliveTimer.unref === 'function') client.keepaliveTimer.unref();

  req.on('close', () => removeClient(client));
  res.on('close', () => removeClient(client));

  writeSseEvent(res, 'status', statusForClient(client));
  ensureFlushTimer();

  const { inOpen, usOpen } = getOpenMarketFlags();
  // Connect whichever market is currently live; if both are closed (manual off-hours test), connect available feeds.
  const wantIn = inOpen || (!usOpen && inSyms.size > 0);
  const wantUs = usSyms.size > 0 && (usOpen || !inOpen);

  if (wantIn) {
    if (inState === 'connected' && inSock) {
      rebuildInSubscriptions(inSock).catch(() => {});
    } else {
      ensureInUpstreamConnected().catch(() => {});
    }
  }
  if (wantUs) {
    if (usState === 'connected' && usSock) {
      rebuildUsSubscriptions(usSock).catch(() => {});
    } else {
      ensureUsUpstreamConnected().catch(() => {});
    }
  }
}
