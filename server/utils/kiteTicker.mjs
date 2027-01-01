import * as store from '../../db.mjs';
import { isUsExchange, isUsHolding } from '../config.mjs';
import {
  clearKiteSession,
  ensureKiteEquityInstrumentsFresh,
  getKiteSessionDay,
  getKiteWsAuth,
  isKiteSessionActive,
  onKiteSessionActivated,
  onKiteSessionCleared,
  probeKiteSessionHealth,
} from './kiteConnect.mjs';
import {
  flushIntradayWsBarsNow,
  getIntradayWsEngineStats,
  ingestKiteTickBatch,
  resetIntradayWsEngine,
} from './intradayWsEngine.mjs';
import { isNsePreMarketOrOpen } from '../../src/utils/marketClock.js';

const KITE_WS_ENDPOINT = 'wss://ws.kite.trade';
const MAX_SUBSCRIBED_TOKENS = 2500; // Kite limit is 3000 per WS connection
const MAX_NON_ADMIN_EXTRA_TOKENS = 200; // 50 NIFTY50 + 12 * 200 = 2450 <= MAX_SUBSCRIBED_TOKENS
const MAX_TOTAL_CLIENTS = 12;
const MAX_NON_ADMIN_CLIENTS = 8; // Reserves 4 SSE slots for admins
const MAX_CLIENTS_PER_USER = 4;
const MAX_SSE_BACKPRESSURE_BYTES = 512 * 1024;
const FLUSH_INTERVAL_MS = 500;
const KEEPALIVE_MS = 25_000;
const IDLE_CLOSE_MS = 15_000;
const CONNECT_TIMEOUT_MS = 15_000;
const HEARTBEAT_WATCHDOG_MS = 35_000;
const WATCHDOG_CHECK_MS = 10_000;
const MAX_RECONNECT_ATTEMPTS = 8;
const BACKOFF_STEPS_MS = [2_000, 5_000, 15_000, 30_000];

/**
 * Decode an official Zerodha Kite Ticker binary WebSocket frame.
 * Supports heartbeats (<=2 bytes), LTP (8B), Index Quote/Full (28/32B), Quote (44B), and Full (>=184B).
 */
export function decodeKiteBinaryPacket(rawBuf) {
  const buf = Buffer.isBuffer(rawBuf)
    ? rawBuf
    : rawBuf instanceof ArrayBuffer
    ? Buffer.from(rawBuf)
    : ArrayBuffer.isView(rawBuf)
    ? Buffer.from(rawBuf.buffer, rawBuf.byteOffset, rawBuf.byteLength)
    : null;
  if (!buf || buf.length <= 2) return [];

  const count = Math.min(buf.readUInt16BE(0), Math.floor((buf.length - 2) / 10));
  const ticks = [];
  let offset = 2;

  for (let i = 0; i < count; i += 1) {
    if (offset + 2 > buf.length) break;
    const pktLen = buf.readUInt16BE(offset);
    offset += 2;
    if (pktLen < 8 || offset + pktLen > buf.length) break;

    const p = offset;
    offset += pktLen;

    const token = buf.readUInt32BE(p);
    const segment = token & 0xff;
    const div = segment === 3 ? 10_000_000 : segment === 6 ? 10_000 : 100;
    const prec = segment === 3 || segment === 6 ? 4 : 2;
    const roundPx = (raw) => Number((raw / div).toFixed(prec));
    const ltp = roundPx(buf.readInt32BE(p + 4));
    if (!Number.isFinite(ltp) || ltp <= 0) continue;

    if (pktLen === 8) {
      ticks.push({ token, mode: 'ltp', ltp });
      continue;
    }

    if (pktLen === 28 || pktLen === 32) {
      const rawHigh = roundPx(buf.readInt32BE(p + 8));
      const rawLow = roundPx(buf.readInt32BE(p + 12));
      const rawOpen = roundPx(buf.readInt32BE(p + 16));
      const rawClose = roundPx(buf.readInt32BE(p + 20));
      const open = rawOpen > 0 ? rawOpen : ltp;
      const high = rawHigh > 0 ? rawHigh : ltp;
      const low = rawLow > 0 ? rawLow : ltp;
      const close = rawClose > 0 ? rawClose : ltp;
      const dayChg = rawClose > 0 ? (Number((ltp - rawClose).toFixed(prec)) || 0) : 0;
      const dayPct = rawClose > 0 ? (Number(((dayChg / rawClose) * 100).toFixed(2)) || 0) : 0;
      ticks.push({ token, mode: 'index', ltp, open, high, low, close, dayChg, dayPct });
      continue;
    }

    if (pktLen >= 44) {
      const lastQty = buf.readUInt32BE(p + 8);
      const avgPrice = roundPx(buf.readInt32BE(p + 12));
      const volume = buf.readUInt32BE(p + 16);
      const open = roundPx(buf.readInt32BE(p + 28));
      const high = roundPx(buf.readInt32BE(p + 32));
      const low = roundPx(buf.readInt32BE(p + 36));
      const close = roundPx(buf.readInt32BE(p + 40));
      const dayChg = close > 0 ? (Number((ltp - close).toFixed(prec)) || 0) : 0;
      const dayPct = close > 0 ? (Number(((dayChg / close) * 100).toFixed(2)) || 0) : 0;
      const tick = {
        token,
        mode: pktLen >= 184 ? 'full' : 'quote',
        ltp,
        lastQty,
        avgPrice: avgPrice > 0 ? avgPrice : ltp,
        volume,
        open: open > 0 ? open : ltp,
        high: high > 0 ? high : ltp,
        low: low > 0 ? low : ltp,
        close: close > 0 ? close : ltp,
        dayChg,
        dayPct,
      };
      if (pktLen >= 64) {
        const exchTs = buf.readUInt32BE(p + 60);
        if (exchTs > 1_000_000_000) tick.exchangeTs = exchTs;
      }
      if (pktLen >= 184) {
        tick.oi = buf.readUInt32BE(p + 48);
        const bidPx = roundPx(buf.readInt32BE(p + 68));
        const askPx = roundPx(buf.readInt32BE(p + 128));
        if (bidPx > 0) tick.bid = bidPx;
        if (askPx > 0) tick.ask = askPx;
      }
      ticks.push(tick);
    }
  }
  return ticks;
}

const clients = new Set(); // { sub, res, keepaliveTimer, allowedSyms: Set<string> }
let ws = null;
let wsAuthToken = '';
let wsState = 'disconnected'; // 'disconnected' | 'connecting' | 'connected'
let tokenToMeta = new Map(); // token -> { sym, exch }
let subscribedTokens = [];
let latestNiftyTokens = new Set();
let latestNiftySyms = new Set();
let latestPublicTokens = new Set();
let activeOptionChainSub = null; // { symbol, expiresAt, entries: [{ token, sym, exch, full }] }
const OPTION_CHAIN_SUB_TTL_MS = 10 * 60 * 1000;
const MAX_OPTION_CHAIN_TOKENS = 120;
let intradayBgHold = false;
let tickSeq = 0;
let pendingTicks = Object.create(null); // tokenStr -> tick payload
let pendingTickSeqs = Object.create(null); // tokenStr -> monotonic receive seq (never serialized)
let latestSnapshot = Object.create(null); // tokenStr -> last known tick payload
let snapshotSessionDay = '';
let lastTickAt = null;
let ticksReceived = 0;
let lastError = null;
let flushTimer = null;
let reconnectTimer = null;
let idleTimer = null;
let connectTimer = null;
let watchdogTimer = null;
let lastFrameAt = 0;
let reconnectAttempt = 0;
let reconnectExhausted = false;
let reconnectExhaustedAt = 0;
let consecutivePreOpenCloses = 0;
let sessionProbeInFlight = false;

function clearWsTimers() {
  if (connectTimer) {
    clearTimeout(connectTimer);
    connectTimer = null;
  }
  if (watchdogTimer) {
    clearInterval(watchdogTimer);
    watchdogTimer = null;
  }
}

onKiteSessionCleared((reason) => {
  stopKiteTicker(reason || 'Kite Connect session ended.');
});

onKiteSessionActivated((newToken) => {
  reconnectAttempt = 0;
  reconnectExhausted = false;
  consecutivePreOpenCloses = 0;
  lastError = null;
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (ws && wsAuthToken && newToken && wsAuthToken !== newToken) {
    const old = ws;
    ws = null;
    wsAuthToken = '';
    wsState = 'disconnected';
    clearWsTimers();
    subscribedTokens = [];
    pendingTicks = Object.create(null);
    pendingTickSeqs = Object.create(null);
    try { old.close(1000, 'reauthenticated'); } catch {}
  }
  if (isNsePreMarketOrOpen()) {
    intradayBgHold = true;
  }
  if (clients.size > 0 || intradayBgHold) {
    ensureKiteTickerConnected();
  }
});

function writeSseEvent(res, eventName, dataObj) {
  if (!res || res.writableEnded || res.destroyed) return false;
  if (typeof res.writableLength === 'number' && res.writableLength > MAX_SSE_BACKPRESSURE_BYTES) {
    return false;
  }
  try {
    res.write(`event: ${eventName}\ndata: ${JSON.stringify(dataObj)}\n\n`);
    return true;
  } catch {
    return false;
  }
}

function statusForClient(client, overrides = null) {
  const base = getKiteTickerStatus({
    isAdmin: Boolean(client?.isAdmin),
    allowedSyms: client?.allowedSyms || null,
    allowedTokens: client?.allowedTokens || null,
  });
  return overrides ? { ...base, ...overrides } : base;
}

function broadcastStatus(overrides = null) {
  for (const client of [...clients]) {
    if (!writeSseEvent(client.res, 'status', statusForClient(client, overrides))) {
      removeClient(client);
    }
  }
}

function filterTicksForClient(ticksMap, allowedSyms, allowedTokens = null, opts = null) {
  const out = Object.create(null);
  const useTokens = Boolean(allowedTokens && typeof allowedTokens.has === 'function');
  const useSyms = Boolean(!useTokens && allowedSyms && typeof allowedSyms.has === 'function');
  const isAdmin = !opts || opts.isAdmin !== false;
  const minSeq = opts && typeof opts.minSeq === 'number' ? opts.minSeq : 0;
  const seqMap = opts?.seqMap || null;
  const tokenSinceSeq = opts?.tokenSinceSeq || null;
  const publicTokens = opts?.publicTokens || null;
  const deliveredTokens = opts?.deliveredTokens || null;
  for (const key of Object.keys(ticksMap)) {
    const item = ticksMap[key];
    if (!item || !item.sym) continue;
    if (useTokens) {
      if (!allowedTokens.has(item.token)) continue;
    } else if (useSyms) {
      if (!allowedSyms.has(item.sym)) continue;
    }
    if (!isAdmin && seqMap) {
      const effMinSeq = Math.max(minSeq, tokenSinceSeq?.get(item.token) || 0);
      if (effMinSeq > 0) {
        const itemSeq = seqMap[key] || 0;
        const isPublic = Boolean(publicTokens && publicTokens.has(item.token));
        const alreadyDelivered = Boolean(deliveredTokens && deliveredTokens.has(item.token));
        if (!isPublic && !alreadyDelivered && itemSeq <= effMinSeq) continue;
      }
    }
    const prev = out[item.sym];
    // Deterministic NSE preference if a single client holds both NSE and BSE tokens for the same ticker
    if (!prev || (prev.exch !== 'NSE' && item.exch === 'NSE')) {
      out[item.sym] = item;
    }
  }
  return { ticks: out, count: Object.keys(out).length };
}

function resolveInstrumentToken(symRaw, exchRaw, nseTokens, bseTokens) {
  const rawUp = String(symRaw || '').trim().toUpperCase();
  if (!rawUp || rawUp.endsWith('.US')) return null;
  const hasInHint = /\.(?:IN|NS|BO)$/i.test(rawUp);
  if (!hasInHint && isUsExchange(exchRaw)) return null;
  const sym = rawUp.replace(/\.(?:IN|NS|BO)$/i, '');
  if (!sym) return null;
  const bare = sym.endsWith('-BE') ? sym.slice(0, -3) : sym;
  const wantBse = /\.BO$/i.test(rawUp) || (!/\.NS$/i.test(rawUp) && String(exchRaw || 'NSE').trim().toUpperCase() === 'BSE');
  let tok = 0;
  let resolvedExch = wantBse ? 'BSE' : 'NSE';
  if (wantBse) {
    tok = bseTokens.get(sym) || bseTokens.get(bare) || 0;
    if (!tok) {
      tok = nseTokens.get(sym) || nseTokens.get(bare) || 0;
      if (tok) resolvedExch = 'NSE';
    }
  } else {
    tok = nseTokens.get(sym) || nseTokens.get(bare) || 0;
    if (!tok) {
      tok = bseTokens.get(sym) || bseTokens.get(bare) || 0;
      if (tok) resolvedExch = 'BSE';
    }
  }
  return tok ? { token: tok, sym, exch: resolvedExch } : null;
}

function getNiftyScope(nseTokens, bseTokens, nextMap = null) {
  const niftySyms = new Set();
  const niftyTokens = new Set();
  try {
    for (const st of store.getIndexStocks('NIFTY50')) {
      const s = String(st.sym || '').trim().toUpperCase();
      if (!s) continue;
      niftySyms.add(s);
      const resolved = resolveInstrumentToken(s, st.exch || 'NSE', nseTokens, bseTokens);
      if (resolved) {
        niftyTokens.add(resolved.token);
        if (nextMap && nextMap.size < MAX_SUBSCRIBED_TOKENS && !nextMap.has(resolved.token)) {
          nextMap.set(resolved.token, { sym: resolved.sym, exch: resolved.exch });
        }
      }
    }
  } catch {}
  return { niftySyms, niftyTokens };
}

function resolveUserAllowedScope(sub, niftySyms, niftyTokens, nseTokens, bseTokens, nextMap = null, { isAdmin = false } = {}) {
  const allowedSyms = new Set(niftySyms);
  const allowedTokens = new Set(niftyTokens);
  let extraAdded = 0;
  const addEntry = (symRaw, exchRaw) => {
    if (!symRaw) return;
    const s = String(symRaw).trim().toUpperCase().replace(/\.(?:IN|NS|BO)$/i, '');
    const resolved = resolveInstrumentToken(symRaw, exchRaw, nseTokens, bseTokens);
    if (resolved) {
      if (!allowedTokens.has(resolved.token)) {
        if (!isAdmin && extraAdded >= MAX_NON_ADMIN_EXTRA_TOKENS) return;
        extraAdded += 1;
        allowedTokens.add(resolved.token);
      }
      if (s && !s.endsWith('.US')) allowedSyms.add(s);
      if (nextMap && nextMap.size < MAX_SUBSCRIBED_TOKENS && !nextMap.has(resolved.token)) {
        nextMap.set(resolved.token, { sym: resolved.sym, exch: resolved.exch });
      }
    } else if (s && !s.endsWith('.US') && (isAdmin || extraAdded < MAX_NON_ADMIN_EXTRA_TOKENS)) {
      allowedSyms.add(s);
    }
  };
  try {
    for (const h of store.getHoldingLightRows(sub)) {
      if (!isUsHolding(h)) addEntry(h.sym, h.exch);
    }
    for (const w of store.getWatchlistLightRows(sub)) {
      if (!isUsHolding(w) && w.status === 'ready') addEntry(w.sym, w.exch);
    }
  } catch {}
  return { allowedSyms, allowedTokens };
}

function applyActiveOptionChainTokens(niftySyms, niftyTokens, nextMap = null) {
  if (!activeOptionChainSub) return;
  if (Date.now() >= activeOptionChainSub.expiresAt) {
    activeOptionChainSub = null;
    return;
  }
  for (const e of activeOptionChainSub.entries) {
    if (nextMap && nextMap.size >= MAX_SUBSCRIBED_TOKENS) break;
    if (nextMap && !nextMap.has(e.token)) {
      nextMap.set(e.token, { sym: e.sym, exch: e.exch, full: Boolean(e.full) });
    }
    niftyTokens.add(e.token);
    niftySyms.add(e.sym);
  }
}

function buildSubscriptionUniverse() {
  const nseTokens = typeof store.getInstrumentTokenMap === 'function' ? store.getInstrumentTokenMap('NSE') : new Map();
  const bseTokens = typeof store.getInstrumentTokenMap === 'function' ? store.getInstrumentTokenMap('BSE') : new Map();
  if (nseTokens.size === 0 && typeof ensureKiteEquityInstrumentsFresh === 'function') {
    ensureKiteEquityInstrumentsFresh({ force: true })
      .then((res) => { if (res?.ok) refreshKiteTickerSubscriptions(); })
      .catch(() => {});
  }
  const nextMap = new Map();
  const { niftySyms, niftyTokens } = getNiftyScope(nseTokens, bseTokens, nextMap);
  // Keep latestNiftyTokens/latestNiftySyms strictly Nifty 50 equity-only so Option Chain OC:* ticks
  // never enter intradayWsEngine, while publicSyms/publicTokens include Option Chain contracts for SSE delivery.
  const publicSyms = new Set(niftySyms);
  const publicTokens = new Set(niftyTokens);
  applyActiveOptionChainTokens(publicSyms, publicTokens, nextMap);
  latestNiftyTokens = niftyTokens;
  latestNiftySyms = niftySyms;
  latestPublicTokens = publicTokens;

  // Per-client isolated allowed token/symbol sets (admins prioritized before non-admins)
  const orderedClients = [...clients].sort((a, b) => (b.isAdmin ? 1 : 0) - (a.isAdmin ? 1 : 0));
  const scopeBySub = new Map();
  for (const client of orderedClients) {
    const scopeKey = `${client.isAdmin ? '1' : '0'}:${client.sub}`;
    let scope = scopeBySub.get(scopeKey);
    if (!scope) {
      scope = resolveUserAllowedScope(client.sub, publicSyms, publicTokens, nseTokens, bseTokens, nextMap, { isAdmin: Boolean(client.isAdmin) });
      scopeBySub.set(scopeKey, scope);
    }
    const prevTokens = client.allowedTokens || new Set();
    client.allowedSyms = scope.allowedSyms;
    client.allowedTokens = scope.allowedTokens;
    if (!client.tokenSinceSeq) client.tokenSinceSeq = new Map();
    for (const t of scope.allowedTokens) {
      if (!prevTokens.has(t)) client.tokenSinceSeq.set(t, tickSeq);
    }
    for (const t of client.tokenSinceSeq.keys()) {
      if (!scope.allowedTokens.has(t)) client.tokenSinceSeq.delete(t);
    }
    if (client.deliveredTokens) {
      for (const t of client.deliveredTokens) {
        if (!scope.allowedTokens.has(t)) client.deliveredTokens.delete(t);
      }
    }
    if (client.deliveredSyms) {
      for (const s of client.deliveredSyms) {
        if (!scope.allowedSyms.has(s)) client.deliveredSyms.delete(s);
      }
    }
  }

  return nextMap;
}

function subscribeCurrentUniverse() {
  if (!ws || ws.readyState !== 1) return;
  const nextMap = buildSubscriptionUniverse();
  const nextTokens = [...nextMap.keys()];
  const prevSet = new Set(subscribedTokens);
  const nextSet = new Set(nextTokens);
  const toSub = nextTokens.filter((t) => !prevSet.has(t));
  const toUnsub = subscribedTokens.filter((t) => !nextSet.has(t));
  tokenToMeta = nextMap;
  try {
    if (toUnsub.length) {
      ws.send(JSON.stringify({ a: 'unsubscribe', v: toUnsub }));
      for (const tok of toUnsub) delete latestSnapshot[String(tok)];
    }
    if (toSub.length) {
      ws.send(JSON.stringify({ a: 'subscribe', v: toSub }));
      const fullToks = toSub.filter((tok) => nextMap.get(tok)?.full);
      const quoteToks = toSub.filter((tok) => !nextMap.get(tok)?.full);
      if (quoteToks.length) ws.send(JSON.stringify({ a: 'mode', v: ['quote', quoteToks] }));
      if (fullToks.length) ws.send(JSON.stringify({ a: 'mode', v: ['full', fullToks] }));
    }
    subscribedTokens = nextTokens;
  } catch {
    // Keep prior subscribedTokens unchanged on send failure so next sync retries
  }
}

function flushPendingTicks() {
  const syms = Object.keys(pendingTicks);
  if (!syms.length) return;
  const batch = pendingTicks;
  const seqBatch = pendingTickSeqs;
  pendingTicks = Object.create(null);
  pendingTickSeqs = Object.create(null);
  const nowTs = Date.now();
  for (const client of [...clients]) {
    const filtered = filterTicksForClient(batch, client.allowedSyms, client.allowedTokens, {
      isAdmin: client.isAdmin,
      minSeq: client.connectedSeq,
      seqMap: seqBatch,
      tokenSinceSeq: client.tokenSinceSeq,
      publicTokens: latestPublicTokens,
      deliveredTokens: client.deliveredTokens,
    });
    if (filtered.count > 0) {
      if (!writeSseEvent(client.res, 'ticks', { ts: nowTs, count: filtered.count, ticks: filtered.ticks })) {
        removeClient(client);
      } else {
        for (const t of Object.values(filtered.ticks)) {
          if (t && t.token != null) client.deliveredTokens.add(t.token);
          if (t && t.sym) client.deliveredSyms.add(t.sym);
        }
      }
    }
  }
}

function startFlushLoop() {
  if (flushTimer) return;
  flushTimer = setInterval(flushPendingTicks, FLUSH_INTERVAL_MS);
  if (typeof flushTimer.unref === 'function') flushTimer.unref();
}

function stopFlushLoop() {
  if (flushTimer) {
    clearInterval(flushTimer);
    flushTimer = null;
  }
  pendingTicks = Object.create(null);
  pendingTickSeqs = Object.create(null);
}

function scheduleReconnect() {
  if (reconnectTimer || (clients.size === 0 && !intradayBgHold) || !isKiteSessionActive()) return;
  if (reconnectAttempt >= MAX_RECONNECT_ATTEMPTS) {
    reconnectExhausted = true;
    reconnectExhaustedAt = Date.now();
    lastError = 'Kite WebSocket unreachable after multiple retries. Toggle WS: Live to reconnect.';
    broadcastStatus();
    stopFlushLoop();
    return;
  }
  const delay = BACKOFF_STEPS_MS[Math.min(reconnectAttempt, BACKOFF_STEPS_MS.length - 1)];
  reconnectAttempt += 1;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    if ((clients.size > 0 || intradayBgHold) && isKiteSessionActive()) {
      ensureKiteTickerConnected();
    } else if ((clients.size > 0 || intradayBgHold) && !isKiteSessionActive()) {
      stopKiteTicker('Kite Connect daily session expired.');
    }
  }, delay);
  if (typeof reconnectTimer.unref === 'function') reconnectTimer.unref();
}

function detachDeadSocket(socket, closeReason, errMsg) {
  clearWsTimers();
  ws = null;
  wsAuthToken = '';
  wsState = 'disconnected';
  subscribedTokens = [];
  lastError = errMsg;
  try { socket.close(4000, closeReason); } catch {}
  if (!isKiteSessionActive()) {
    stopKiteTicker('Kite Connect daily session expired.');
    return;
  }
  broadcastStatus();
  if (clients.size > 0 || intradayBgHold) {
    scheduleReconnect();
  } else {
    stopFlushLoop();
  }
}

function closeClientStream(client) {
  if (client.keepaliveTimer) {
    clearInterval(client.keepaliveTimer);
    client.keepaliveTimer = null;
  }
  try {
    if (!client.res.writableEnded) client.res.end();
  } catch {}
}

function ensureKiteTickerConnected() {
  if (idleTimer) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (ws && (ws.readyState === 0 || ws.readyState === 1)) {
    if (ws.readyState === 1) subscribeCurrentUniverse();
    return;
  }
  const auth = getKiteWsAuth();
  if (!auth) {
    wsState = 'disconnected';
    lastError = 'Kite Connect daily session is not active.';
    broadcastStatus();
    return;
  }
  if (typeof globalThis.WebSocket !== 'function') {
    wsState = 'disconnected';
    lastError = 'Node WebSocket runtime unavailable.';
    broadcastStatus();
    return;
  }

  wsState = 'connecting';
  lastError = null;
  broadcastStatus();

  const url = `${KITE_WS_ENDPOINT}?api_key=${encodeURIComponent(auth.apiKey)}&access_token=${encodeURIComponent(auth.accessToken)}`;
  let socket;
  try {
    socket = new globalThis.WebSocket(url);
    socket.binaryType = 'arraybuffer';
  } catch {
    // Never propagate raw WebSocket constructor errors (they may include api_key/access_token URL params)
    ws = null;
    wsState = 'disconnected';
    lastError = 'Could not initialize Kite WebSocket.';
    broadcastStatus();
    return;
  }
  ws = socket;
  wsAuthToken = auth.accessToken;
  clearWsTimers();
  connectTimer = setTimeout(() => {
    connectTimer = null;
    if (ws === socket && socket.readyState === 0) {
      detachDeadSocket(socket, 'connect_timeout', 'Kite WebSocket connection timed out; reconnecting.');
    }
  }, CONNECT_TIMEOUT_MS);
  if (typeof connectTimer.unref === 'function') connectTimer.unref();

  socket.addEventListener('open', () => {
    if (ws !== socket) return;
    clearWsTimers();
    wsState = 'connected';
    lastFrameAt = Date.now();
    reconnectAttempt = 0;
    reconnectExhausted = false;
    consecutivePreOpenCloses = 0;
    lastError = null;
    subscribedTokens = [];
    subscribeCurrentUniverse();
    startFlushLoop();
    watchdogTimer = setInterval(() => {
      if (ws !== socket || wsState !== 'connected') {
        clearWsTimers();
        return;
      }
      if (Date.now() - lastFrameAt > HEARTBEAT_WATCHDOG_MS) {
        // Immediately detach half-open socket instead of waiting for peer Close frame (undici stays in CLOSING indefinitely on blackholed TCP)
        detachDeadSocket(socket, 'heartbeat_timeout', 'Kite WebSocket heartbeat timed out; reconnecting.');
      }
    }, WATCHDOG_CHECK_MS);
    if (typeof watchdogTimer.unref === 'function') watchdogTimer.unref();
    broadcastStatus();
  });

  socket.addEventListener('message', (ev) => {
    if (ws !== socket) return;
    lastFrameAt = Date.now(); // Includes 1-byte Kite heartbeats for watchdog liveness
    try {
      if (typeof ev.data === 'string') return; // text metadata/order postbacks
      const decoded = decodeKiteBinaryPacket(ev.data);
      if (!decoded.length) return;
      const curDay = getKiteSessionDay();
      if (snapshotSessionDay !== curDay) {
        if (!isKiteSessionActive()) {
          stopKiteTicker('Kite Connect daily session expired.');
          return;
        }
        flushIntradayWsBarsNow();
        resetIntradayWsEngine();
        latestSnapshot = Object.create(null);
        snapshotSessionDay = curDay;
      }
      const nowIso = new Date().toISOString();
      const nowMs = Date.now();
      lastTickAt = nowIso;
      ticksReceived += decoded.length;
      const batchItems = [];
      for (let i = 0; i < decoded.length; i += 1) {
        const t = decoded[i];
        const meta = tokenToMeta.get(t.token);
        if (!meta) continue;
        const item = {
          token: t.token,
          sym: meta.sym,
          exch: meta.exch,
          ltp: t.ltp,
          close: t.close ?? null,
          open: t.open ?? null,
          high: t.high ?? null,
          low: t.low ?? null,
          volume: t.volume ?? null,
          ...(t.oi != null ? { oi: t.oi } : {}),
          ...(t.bid != null ? { bid: t.bid } : {}),
          ...(t.ask != null ? { ask: t.ask } : {}),
          dayChg: t.dayChg ?? null,
          dayPct: t.dayPct ?? null,
          exchangeTs: t.exchangeTs ?? null,
          ts: nowMs,
        };
        batchItems.push(item);
      }
      if (batchItems.length) {
        // Aggregate live NSE Nifty 50 ticks into exact NSE 5-minute OHLCV candles in real time
        // (strictly filtering by NSE Nifty 50 tokens so BSE holdings never collide on bare symbol).
        ingestKiteTickBatch(batchItems, {
          allowedNiftySyms: latestNiftySyms,
          allowedNiftyTokens: latestNiftyTokens,
          nowMs,
          persist: true,
        });
        for (let i = 0; i < batchItems.length; i += 1) {
          const item = batchItems[i];
          const tokKey = String(item.token);
          tickSeq += 1;
          pendingTicks[tokKey] = item;
          pendingTickSeqs[tokKey] = tickSeq;
          if (Object.hasOwn(latestSnapshot, tokKey) || Object.keys(latestSnapshot).length < MAX_SUBSCRIBED_TOKENS) {
            latestSnapshot[tokKey] = item;
          }
        }
      }
    } catch (err) {
      console.error('[kite:ws:msg]', err?.message || err);
    }
  });

  socket.addEventListener('error', () => {
    if (ws !== socket) return;
    lastError = 'Kite WebSocket connection error.';
  });

  socket.addEventListener('close', (ev) => {
    if (ws !== socket) return;
    const wasConnected = wsState === 'connected';
    const closedToken = wsAuthToken;
    clearWsTimers();
    ws = null;
    wsAuthToken = '';
    wsState = 'disconnected';
    subscribedTokens = [];
    const authRejected = ev?.code === 1008 || ev?.code === 4003;
    if (authRejected) {
      const clearRes = clearKiteSession({
        clearCredentials: false,
        expectedAccessToken: closedToken,
        reason: 'Kite WebSocket rejected expired session token.',
      });
      if (clearRes?.skipped && (clients.size > 0 || intradayBgHold) && isKiteSessionActive()) {
        reconnectAttempt = 0;
        reconnectExhausted = false;
        consecutivePreOpenCloses = 0;
        lastError = null;
        broadcastStatus();
        ensureKiteTickerConnected();
        return;
      }
      lastError = 'Kite WebSocket rejected expired session token.';
      stopFlushLoop();
      return;
    }
    if (!wasConnected) {
      consecutivePreOpenCloses += 1;
      // Node native WebSocket reports HTTP 403 upgrade failures as code 1006; probe REST session after 2 pre-open drops
      if (consecutivePreOpenCloses >= 2 && !sessionProbeInFlight && isKiteSessionActive()) {
        sessionProbeInFlight = true;
        probeKiteSessionHealth()
          .catch(() => null)
          .finally(() => {
            sessionProbeInFlight = false;
          });
      }
    } else {
      consecutivePreOpenCloses = 0;
    }
    if (!isKiteSessionActive()) {
      stopKiteTicker('Kite Connect daily session expired.');
      return;
    }
    broadcastStatus();
    if (clients.size > 0 || intradayBgHold) {
      scheduleReconnect();
    } else {
      stopFlushLoop();
    }
  });
}

function removeClient(client) {
  if (!clients.has(client)) return;
  clients.delete(client);
  closeClientStream(client);
  if (clients.size > 0) {
    subscribeCurrentUniverse();
  } else if (ws && intradayBgHold) {
    // Trim departed user's private holdings/watchlist tokens back down to Nifty 50 only
    if (ws.readyState === 1) subscribeCurrentUniverse();
  } else if (ws && !intradayBgHold) {
    if (!idleTimer) {
      idleTimer = setTimeout(() => {
        idleTimer = null;
        if (clients.size === 0 && !intradayBgHold) stopKiteTicker();
      }, IDLE_CLOSE_MS);
      if (typeof idleTimer.unref === 'function') idleTimer.unref();
    }
  } else if (!ws && !intradayBgHold) {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    stopFlushLoop();
    pendingTicks = Object.create(null);
    pendingTickSeqs = Object.create(null);
  }
}

/**
 * Rebuild active Kite WS token subscriptions after holdings/watchlist/purge mutations
 * so open SSE clients immediately start/stop receiving updated user symbols.
 */
export function refreshKiteTickerSubscriptions() {
  if (ws && ws.readyState === 1) {
    subscribeCurrentUniverse();
  } else if (clients.size > 0) {
    buildSubscriptionUniverse();
  }
}

/**
 * Enable/disable server-side background Kite WebSocket feed for Nifty 50 realtime ticks &
 * 5-minute intraday candle aggregation from NSE pre-market open through close (09:00–15:35 IST).
 */
export function setKiteIntradayBackgroundHold(active) {
  const next = Boolean(active) && isKiteSessionActive();
  if (next && reconnectExhausted && Date.now() - reconnectExhaustedAt >= 5 * 60_000) {
    reconnectExhausted = false;
    reconnectExhaustedAt = 0;
    reconnectAttempt = 0;
  }
  if (next === intradayBgHold) {
    if (next && !reconnectExhausted && (!ws || ws.readyState > 1) && !reconnectTimer) {
      ensureKiteTickerConnected();
    }
    return intradayBgHold;
  }
  intradayBgHold = next;
  if (intradayBgHold) {
    if (!reconnectExhausted) ensureKiteTickerConnected();
  } else if (clients.size === 0 && ws) {
    if (!idleTimer) {
      idleTimer = setTimeout(() => {
        idleTimer = null;
        if (clients.size === 0 && !intradayBgHold) stopKiteTicker();
      }, IDLE_CLOSE_MS);
      if (typeof idleTimer.unref === 'function') idleTimer.unref();
    }
  } else if (clients.size === 0 && !ws) {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    flushIntradayWsBarsNow();
    resetIntradayWsEngine();
    stopFlushLoop();
  }
  return intradayBgHold;
}

/**
 * Automatically keep the server Kite WebSocket connected from NSE pre-market start (09:00 IST)
 * through closing-bell flush (15:35 IST) whenever a Kite Connect daily session is active.
 */
export function syncKitePreMarketAutoHold(now = new Date()) {
  return setKiteIntradayBackgroundHold(isNsePreMarketOrOpen(now) && isKiteSessionActive());
}

export function isKiteIntradayWsStreaming() {
  return Boolean(wsState === 'connected' && isKiteSessionActive() && latestNiftyTokens.size >= 40);
}

export function disconnectKiteSseClientsForUser(sub, reason = 'Session ended.') {
  if (!sub) return 0;
  let closed = 0;
  for (const client of [...clients]) {
    if (client.sub === sub) {
      writeSseEvent(client.res, 'status', statusForClient(client, { connected: false, state: 'disconnected', error: reason }));
      removeClient(client);
      closed += 1;
    }
  }
  return closed;
}

export function stopKiteTicker(reason = '') {
  intradayBgHold = false;
  flushIntradayWsBarsNow();
  resetIntradayWsEngine();
  clearWsTimers();
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (idleTimer) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
  stopFlushLoop();
  latestSnapshot = Object.create(null);
  snapshotSessionDay = '';
  subscribedTokens = [];
  tokenToMeta.clear();
  reconnectAttempt = 0;
  reconnectExhausted = false;
  consecutivePreOpenCloses = 0;
  if (reason) lastError = reason;
  if (ws) {
    const old = ws;
    ws = null;
    wsAuthToken = '';
    try { old.close(1000, 'stopped'); } catch {}
  }
  wsState = 'disconnected';
  for (const client of [...clients]) {
    writeSseEvent(client.res, 'status', statusForClient(client));
    clients.delete(client);
    closeClientStream(client);
  }
}

export function setKiteOptionChainSubscriptions({ symbol = 'NIFTY', spotToken = 0, vixToken = 264969, futToken = 0, contracts = [] } = {}) {
  const symU = String(symbol || 'NIFTY').toUpperCase() === 'BANKNIFTY' ? 'BANKNIFTY' : 'NIFTY';
  const entries = [];
  const seen = new Set();
  const add = (rawTok, symKey, exch, full) => {
    const tok = Math.trunc(Number(rawTok) || 0);
    if (tok <= 0 || seen.has(tok) || entries.length >= MAX_OPTION_CHAIN_TOKENS) return;
    seen.add(tok);
    entries.push({ token: tok, sym: symKey, exch, full });
  };
  add(spotToken || (symU === 'BANKNIFTY' ? 260105 : 256265), `OC:SPOT:${symU}`, 'NSE', false);
  add(vixToken || 264969, 'OC:VIX', 'NSE', false);
  if (futToken) add(futToken, `OC:FUT:${symU}`, 'NFO', true);
  for (const c of Array.isArray(contracts) ? contracts : []) {
    const tok = Math.trunc(Number(c?.token) || 0);
    if (tok > 0) add(tok, `OC:OPT:${tok}`, 'NFO', true);
  }
  activeOptionChainSub = entries.length
    ? { symbol: symU, expiresAt: Date.now() + OPTION_CHAIN_SUB_TTL_MS, entries }
    : null;
  if (ws && ws.readyState === 1) {
    subscribeCurrentUniverse();
    broadcastStatus();
  }
  return entries.length;
}

export function getKiteTickerStatus({ isAdmin = false, allowedSyms = null, allowedTokens = null } = {}) {
  let subCount = subscribedTokens.length;
  if (!isAdmin) {
    if (allowedTokens && typeof allowedTokens.has === 'function') {
      subCount = 0;
      for (const tok of subscribedTokens) {
        if (allowedTokens.has(tok)) subCount += 1;
      }
    } else if (allowedSyms && typeof allowedSyms.has === 'function') {
      const matchedSyms = new Set();
      for (const tok of subscribedTokens) {
        const meta = tokenToMeta.get(tok);
        if (meta && allowedSyms.has(meta.sym)) matchedSyms.add(meta.sym);
      }
      subCount = matchedSyms.size;
    } else {
      subCount = 0;
    }
  }
  return {
    state: wsState,
    connected: wsState === 'connected',
    sessionActive: isKiteSessionActive(),
    intradayRealtimeActive: Boolean(wsState === 'connected' && isKiteSessionActive()),
    intradayBgHold: isAdmin ? intradayBgHold : false,
    intradayWs: isAdmin ? getIntradayWsEngineStats() : null,
    subscribedCount: subCount,
    optionChainSubscribedCount: activeOptionChainSub && Date.now() < activeOptionChainSub.expiresAt ? activeOptionChainSub.entries.length : 0,
    optionChainSymbol: activeOptionChainSub && Date.now() < activeOptionChainSub.expiresAt ? activeOptionChainSub.symbol : null,
    provider: 'kite',
    clientCount: isAdmin ? clients.size : null,
    ticksReceived: isAdmin ? ticksReceived : 0,
    lastTickAt,
    mode: activeOptionChainSub && Date.now() < activeOptionChainSub.expiresAt ? 'full+quote' : 'quote',
    error: isAdmin ? lastError : (lastError ? 'Live stream temporarily unavailable.' : null),
  };
}

/**
 * Attach an authenticated HTTP response as an SSE live tick subscriber for GET /api/kite/stream.
 */
export function attachKiteSseClient(req, res, sub, opts = {}) {
  if (!req || !res || req.destroyed || res.destroyed || res.writableEnded) return;
  if (!isKiteSessionActive()) {
    res.statusCode = 409;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ ok: false, error: 'Kite Connect daily session is not active. Sign in via Connect Brokers first.' }));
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

  // Perform initial DB/scope lookups BEFORE flushing SSE headers so transient DB errors can return HTTP 500 cleanly
  const nseTokens = typeof store.getInstrumentTokenMap === 'function' ? store.getInstrumentTokenMap('NSE') : new Map();
  const bseTokens = typeof store.getInstrumentTokenMap === 'function' ? store.getInstrumentTokenMap('BSE') : new Map();
  if (nseTokens.size === 0 && typeof ensureKiteEquityInstrumentsFresh === 'function') {
    ensureKiteEquityInstrumentsFresh({ force: true })
      .then((res) => { if (res?.ok) refreshKiteTickerSubscriptions(); })
      .catch(() => {});
  }
  const { niftySyms, niftyTokens } = getNiftyScope(nseTokens, bseTokens);
  const publicSyms = new Set(niftySyms);
  const publicTokens = new Set(niftyTokens);
  applyActiveOptionChainTokens(publicSyms, publicTokens);
  latestNiftyTokens = niftyTokens;
  latestNiftySyms = niftySyms;
  latestPublicTokens = publicTokens;
  const initialScope = resolveUserAllowedScope(sub, publicSyms, publicTokens, nseTokens, bseTokens, null, { isAdmin });

  req.setTimeout?.(0);
  res.setTimeout?.(0);
  res.statusCode = 200;
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-store, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  const validateSession = typeof opts?.validateSession === 'function' ? opts.validateSession : null;
  const client = {
    sub,
    isAdmin,
    res,
    validateSession,
    keepaliveTimer: null,
    connectedAt: Date.now(),
    connectedSeq: tickSeq,
    tokenSinceSeq: new Map(),
    deliveredSyms: new Set(),
    deliveredTokens: new Set(),
    allowedSyms: initialScope.allowedSyms,
    allowedTokens: initialScope.allowedTokens,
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
      if (!isKiteSessionActive()) {
        stopKiteTicker('Kite Connect daily session expired.');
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
  res.on('error', () => removeClient(client));

  const alreadyOpen = Boolean(ws && ws.readyState === 1);
  if (alreadyOpen) {
    ensureKiteTickerConnected();
  } else if (clients.size > 1) {
    buildSubscriptionUniverse();
  }
  const sameSubLiveSyms = new Set();
  const sameSubLiveTokens = new Set();
  for (const existing of clients) {
    if (existing !== client && existing.sub === sub) {
      if (existing.deliveredSyms) for (const s of existing.deliveredSyms) sameSubLiveSyms.add(s);
      if (existing.deliveredTokens) for (const t of existing.deliveredTokens) sameSubLiveTokens.add(t);
    }
  }
  if (!writeSseEvent(res, 'status', statusForClient(client))) {
    removeClient(client);
    return;
  }
  const curDay = getKiteSessionDay();
  if (snapshotSessionDay === curDay) {
    const snapshotAllowedTokens = client.isAdmin
      ? client.allowedTokens
      : new Set([...publicTokens, ...sameSubLiveTokens].filter((t) => client.allowedTokens.has(t)));
    const filtered = filterTicksForClient(latestSnapshot, null, snapshotAllowedTokens);
    if (filtered.count > 0) {
      if (writeSseEvent(res, 'ticks', { ts: Date.now(), count: filtered.count, snapshot: true, ticks: filtered.ticks })) {
        for (const t of Object.values(filtered.ticks)) {
          if (t && t.token != null) client.deliveredTokens.add(t.token);
          if (t && t.sym) client.deliveredSyms.add(t.sym);
        }
      }
    }
  }
  if (!alreadyOpen) {
    if (wsState === 'disconnected' && !reconnectTimer) {
      reconnectAttempt = 0;
      reconnectExhausted = false;
      consecutivePreOpenCloses = 0;
    }
    ensureKiteTickerConnected();
  }
}
