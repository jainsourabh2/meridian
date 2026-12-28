// Lightweight JSON API client for Meridian's same-origin endpoints.
// Includes short-lived in-memory GET caching strictly allowlisted to non-private
// shared market endpoints + in-flight request deduplication, 401 session-expiry
// events, and cross-tab cache/logout synchronization.

const GET_CACHE_TTL_MS = 30_000;
const MAX_GET_CACHE = 80;
const LOGOUT_STORAGE_KEY = 'meridian_logout_ts';
const AUTH_CHANNEL_NAME = 'meridian-auth-sync';
const getCache = new Map();
const inFlightGets = new Map();
let cacheEpoch = 0;
let authSessionEpoch = 0;
let sessionAbortController = typeof AbortController !== 'undefined' ? new AbortController() : null;

// Explicit defense-in-depth denylist for private/volatile routes (never cached).
const UNCACHEABLE_GET_PREFIXES = [
  '/api/auth/',
  '/api/admin/',
  '/api/brokers',
  '/api/kite/',
  '/api/profile',
  '/api/backup/',
  '/api/wealth/',
  '/api/wealth/channels',
  '/api/wealth/shares',
  '/api/share',
  '/api/data/',
  '/api/portfolio',
  '/api/watchlist',
  '/api/state',
  '/api/losers',
  '/api/chart',
  '/api/patterns',
  '/api/analytics/',
  '/api/labs/',
  '/api/indices/upgrades',
  '/api/indices/xray',
  '/api/market/indicators/health',
  '/api/market/indicators/status',
  '/api/market/intraday',
  '/api/ipos/videos/',
];

// Strict allowlist of non-private shared read-only market endpoints permitted in memory cache.
// Note: Personalized routes (/api/indices non-compact, /api/indices/us non-compact,
// /api/indices/rotation, /api/market/global-cues) are intentionally excluded so user-private
// portfolio/watchlist badges are never served stale from the shared memory cache.
const CACHEABLE_GET_ALLOWLIST = new Set([
  '/api/ipos',
  '/api/corporate-actions',
  '/api/indices/stock',
  '/api/indices/us/stock',
  '/api/indices/breadth',
  '/api/indices/scanner',
  '/api/market/fx',
  '/api/instruments/search',
]);

// Index catalog routes that are non-personalized ONLY when `fields=compact` is requested.
const COMPACT_ONLY_CACHEABLE_PATHS = new Set(['/api/indices', '/api/indices/us']);

const READ_ONLY_POST_PATHS = new Set(['/api/indices/screener', '/api/indices/backtest', '/api/assistant/ask']);

let authChannel = null;
if (typeof window !== 'undefined') {
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      authChannel = new BroadcastChannel(AUTH_CHANNEL_NAME);
      if (typeof authChannel.unref === 'function') authChannel.unref();
      authChannel.onmessage = (ev) => {
        const msg = ev?.data;
        if (!msg || typeof msg !== 'object') return;
        if (msg.type === 'logout') {
          resetApiSession();
          if (typeof window.dispatchEvent === 'function') {
            window.dispatchEvent(new CustomEvent('meridian:logout', { detail: { ts: msg.ts || Date.now() } }));
          }
          return;
        }
        if (msg.type === 'clear_cache') {
          clearApiCache({ broadcast: false });
        }
      };
    }
  } catch {}
  try {
    window.addEventListener('storage', (e) => {
      if (e.key === LOGOUT_STORAGE_KEY && e.newValue) {
        resetApiSession();
        if (typeof window.dispatchEvent === 'function') {
          window.dispatchEvent(new CustomEvent('meridian:logout', { detail: { ts: Number(e.newValue) || Date.now() } }));
        }
      }
    });
  } catch {}
}

function isCacheableGet(url) {
  if (typeof url !== 'string' || !url.startsWith('/api/')) return false;
  if (url.includes('refresh=1')) return false;
  const noHash = url.split('#')[0];
  const qIdx = noHash.indexOf('?');
  const pathOnly = qIdx >= 0 ? noHash.slice(0, qIdx) : noHash;
  if (UNCACHEABLE_GET_PREFIXES.some((p) => pathOnly === p || pathOnly.startsWith(p))) return false;
  if (COMPACT_ONLY_CACHEABLE_PATHS.has(pathOnly)) {
    const query = qIdx >= 0 ? noHash.slice(qIdx + 1) : '';
    return new URLSearchParams(query).get('fields') === 'compact';
  }
  return CACHEABLE_GET_ALLOWLIST.has(pathOnly);
}

export function clearApiCache({ broadcast = true } = {}) {
  cacheEpoch += 1;
  getCache.clear();
  inFlightGets.clear();
  if (broadcast && authChannel) {
    try {
      authChannel.postMessage({ type: 'clear_cache', ts: Date.now() });
    } catch {}
  }
}

export function resetApiSession() {
  authSessionEpoch += 1;
  if (sessionAbortController) {
    try { sessionAbortController.abort(); } catch {}
    sessionAbortController = typeof AbortController !== 'undefined' ? new AbortController() : null;
  }
  clearApiCache({ broadcast: false });
}

export function notifyCrossTabLogout() {
  resetApiSession();
  const ts = Date.now();
  if (authChannel) {
    try {
      authChannel.postMessage({ type: 'logout', ts });
    } catch {}
  }
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(LOGOUT_STORAGE_KEY, String(ts));
    } catch {}
  }
}

export function notifyUnauthorized(res, url = '') {
  if (!res || res.status !== 401) return false;
  clearApiCache({ broadcast: false });
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent('meridian:unauthorized', { detail: { url, status: 401 } }));
  }
  return true;
}

async function rawRequest(method, url, body, { signal } = {}) {
  const isPublicShare = typeof url === 'string' && (url === '/api/share' || url.startsWith('/api/share?'));
  const reqSessionEpoch = authSessionEpoch;
  const sessionSignal = isPublicShare ? null : (sessionAbortController?.signal || null);
  if (signal?.aborted || sessionSignal?.aborted) {
    return { ok: false, status: 0, aborted: true, error: '' };
  }
  let linkedAc = null;
  let onAbort = null;
  let effectiveSignal = signal || sessionSignal || undefined;
  if (signal && sessionSignal && typeof AbortController !== 'undefined') {
    linkedAc = new AbortController();
    onAbort = () => {
      try { linkedAc.abort(); } catch {}
    };
    signal.addEventListener('abort', onAbort, { once: true });
    sessionSignal.addEventListener('abort', onAbort, { once: true });
    effectiveSignal = linkedAc.signal;
  }
  try {
    const opts = { method };
    if (effectiveSignal) opts.signal = effectiveSignal;
    if (body !== undefined || method === 'POST' || method === 'PUT') {
      opts.headers = { 'Content-Type': 'application/json' };
      opts.body = JSON.stringify(body !== undefined ? body : {});
    }
    const res = await fetch(url, opts);
    if ((!isPublicShare && reqSessionEpoch !== authSessionEpoch) || effectiveSignal?.aborted) {
      return { ok: false, status: 0, aborted: true, error: '' };
    }
    if (res.status === 401 || res.status === 403) {
      clearApiCache({ broadcast: false });
    }
    if (res.status === 401 && !effectiveSignal?.aborted && (isPublicShare || reqSessionEpoch === authSessionEpoch) && typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new CustomEvent('meridian:unauthorized', { detail: { url, status: res.status } }));
    }
    const data = await res.json().catch(() => null);
    if ((!isPublicShare && reqSessionEpoch !== authSessionEpoch) || effectiveSignal?.aborted) {
      return { ok: false, status: 0, aborted: true, error: '' };
    }
    if (Array.isArray(data)) {
      return { ok: res.ok, status: res.status, httpStatus: res.status, items: data, data };
    }
    if (data && typeof data === 'object') {
      const hasPayloadStatus = Object.hasOwn(data, 'status') && data.status !== undefined;
      return {
        ...data,
        ok: res.ok && data.ok !== false,
        httpStatus: res.status,
        ...(hasPayloadStatus ? {} : { status: res.status }),
      };
    }
    return { ok: res.ok, status: res.status, httpStatus: res.status };
  } catch (err) {
    const aborted = err?.name === 'AbortError' || (!isPublicShare && reqSessionEpoch !== authSessionEpoch) || Boolean(effectiveSignal?.aborted);
    return {
      ok: false,
      status: 0,
      aborted,
      error: aborted ? '' : 'Network request failed',
    };
  } finally {
    if (onAbort) {
      signal?.removeEventListener('abort', onAbort);
      sessionSignal?.removeEventListener('abort', onAbort);
    }
  }
}

export function apiGet(url, { fresh = false, signal } = {}) {
  if (signal?.aborted) {
    return Promise.resolve({ ok: false, status: 0, aborted: true, error: '' });
  }
  if (!fresh && isCacheableGet(url)) {
    const hit = getCache.get(url);
    if (hit && Date.now() - hit.ts < GET_CACHE_TTL_MS) {
      return Promise.resolve(hit.data);
    }
    if (!signal) {
      if (inFlightGets.has(url)) {
        return inFlightGets.get(url);
      }
      const reqEpoch = cacheEpoch;
      const promise = rawRequest('GET', url).then((data) => {
        if (inFlightGets.get(url) === promise) inFlightGets.delete(url);
        if (reqEpoch === cacheEpoch && data && data.ok) {
          if (getCache.size >= MAX_GET_CACHE) {
            getCache.delete(getCache.keys().next().value);
          }
          getCache.set(url, { ts: Date.now(), data });
        }
        return data;
      });
      inFlightGets.set(url, promise);
      return promise;
    }
  }
  return rawRequest('GET', url, undefined, { signal });
}

export async function apiPost(url, body, opts = {}) {
  const reqSessionEpoch = authSessionEpoch;
  const res = await rawRequest('POST', url, body, opts);
  const qIdx = typeof url === 'string' ? url.indexOf('?') : -1;
  const pathOnly = qIdx >= 0 ? url.slice(0, qIdx) : url;
  if (reqSessionEpoch === authSessionEpoch && !res?.aborted && !READ_ONLY_POST_PATHS.has(pathOnly)) {
    clearApiCache({ broadcast: true });
  }
  return res;
}

export async function apiPut(url, body, opts = {}) {
  const reqSessionEpoch = authSessionEpoch;
  const res = await rawRequest('PUT', url, body, opts);
  if (reqSessionEpoch === authSessionEpoch && !res?.aborted) {
    clearApiCache({ broadcast: true });
  }
  return res;
}

export async function apiDelete(url, opts = {}) {
  const reqSessionEpoch = authSessionEpoch;
  const res = await rawRequest('DELETE', url, undefined, opts);
  if (reqSessionEpoch === authSessionEpoch && !res?.aborted) {
    clearApiCache({ broadcast: true });
  }
  return res;
}
