import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import https from 'node:https';
import net from 'node:net';
import { optNum } from '../../src/utils/safePrimitives.js';
import { checkRateLimit, readBody, sanitizeSym } from '../security.mjs';

export function sendJson(res, obj, status = 200) {
  res.statusCode = status;
  res.end(JSON.stringify(obj));
  return true;
}

export function parseOptionalMarket(raw, label = 'Market') {
  if (raw === undefined || raw === null) return { value: '', error: null };
  if (typeof raw !== 'string') return { value: '', error: `${label} must be IN or US` };
  const s = raw.trim().toUpperCase();
  if (!s) return { value: '', error: null };
  if (s !== 'IN' && s !== 'US') return { value: '', error: `${label} must be IN or US` };
  return { value: s, error: null };
}

/**
 * Parse and validate a route symbol + optional market field, resolving explicit
 * `.US` / `.IN` / `.NS` / `.BO` suffixes consistently across CRUD & action endpoints.
 */
export function parseRouteMarketSym(rawSym, rawMarket, { required = true, invalidSymError = 'Valid stock symbol required' } = {}) {
  const mktRes = parseOptionalMarket(rawMarket);
  if (mktRes.error) return { sym: '', market: '', error: mktRes.error };
  const present = isNonEmptyInput(rawSym);
  if (!present) {
    return required
      ? { sym: '', market: '', error: invalidSymError }
      : { sym: '', market: mktRes.value, error: null };
  }
  const sym = sanitizeSym(rawSym);
  if (!sym) return { sym: '', market: '', error: invalidSymError };
  const hasUs = /\.US$/i.test(sym);
  const hasIn = /\.(?:IN|NS|BO)$/i.test(sym);
  const market = hasUs ? 'US' : (hasIn ? 'IN' : mktRes.value);
  const normSym = hasIn ? sym.replace(/\.(?:IN|NS|BO)$/i, '') : sym;
  if (!normSym) return { sym: '', market: '', error: invalidSymError };
  return { sym: normSym, market, error: null };
}

export function isNonEmptyInput(v) {
  return v !== undefined && v !== null && !(typeof v === 'string' && v.trim() === '');
}

export function parseOptionalIsoDate(raw, label = 'Date') {
  if (!isNonEmptyInput(raw)) return { value: '', error: null };
  if (typeof raw !== 'string') return { value: '', error: `${label} must be a valid YYYY-MM-DD date` };
  const s = raw.trim();
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return { value: '', error: `${label} must be a valid YYYY-MM-DD date` };
  const [, y, mo, d] = m.map(Number);
  if (y < 1900 || y > 2100) {
    return { value: '', error: `${label} must be a valid YYYY-MM-DD date between 1900 and 2100` };
  }
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) {
    return { value: '', error: `${label} must be a valid YYYY-MM-DD date` };
  }
  return { value: s, error: null };
}

export function validateOptionalNum(raw, label, { min = -Infinity, max = Infinity, integer = false, gtMin = false } = {}) {
  if (!isNonEmptyInput(raw)) return null;
  const v = optNum(raw);
  if (v == null || (gtMin ? v <= min : v < min) || v > max || (integer && !Number.isInteger(v))) {
    if (Number.isFinite(min) && Number.isFinite(max)) {
      const noun = integer ? 'a whole number' : 'a number';
      return gtMin
        ? `${label} must be ${noun} greater than ${min} and at most ${max}`
        : `${label} must be ${noun} between ${min} and ${max}`;
    }
    if (min === 0 && !Number.isFinite(max)) {
      return `${label} must be a ${gtMin ? 'positive' : 'non-negative'} number`;
    }
    return `${label} must be a valid number`;
  }
  return null;
}

export function validateOptionalEnum(raw, allowed, errorMsg, { trim = false, lower = false } = {}) {
  if (raw === undefined || raw === null || raw === '') return null;
  if (typeof raw !== 'string') return errorMsg;
  let s = trim ? raw.trim() : raw;
  if (!s) return null;
  if (lower) s = s.toLowerCase();
  return allowed.has(s) ? null : errorMsg;
}

export function makeWeakEtag(seed) {
  const hash = crypto.createHash('sha256').update(String(seed)).digest('base64url').slice(0, 16);
  return `W/"${hash}"`;
}

export function isIfNoneMatchHit(req, etag) {
  const raw = req?.headers?.['if-none-match'];
  if (!raw || typeof raw !== 'string') return false;
  const cleanTarget = etag.replace(/^W\//, '');
  for (const part of raw.split(',')) {
    const token = part.trim();
    if (token === '*' || token === etag || token.replace(/^W\//, '') === cleanTarget) {
      return true;
    }
  }
  return false;
}

/**
 * Sets `Cache-Control`, `ETag`, and `Vary` headers; if client `If-None-Match` matches,
 * immediately responds with `304 Not Modified` and returns `true` so callers can skip
 * assembling and serializing large JSON responses.
 */
export function trySendNotModified(req, res, seed, { cacheControl = 'private, no-cache' } = {}) {
  const etag = makeWeakEtag(seed);
  res.setHeader('Cache-Control', cacheControl);
  res.setHeader('ETag', etag);
  res.setHeader('Vary', cacheControl.startsWith('private') ? 'Accept-Encoding, Cookie' : 'Accept-Encoding');
  if (isIfNoneMatchHit(req, etag)) {
    res.statusCode = 304;
    res.end();
    return true;
  }
  return false;
}

export function sendRawJson(res, jsonStr, status = 200) {
  res.statusCode = status;
  res.end(jsonStr);
  return true;
}

function isPrivateIPv4(ip) {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b, c] = parts;
  if (a === 0 || a === 10 || a === 127) return true; // unspecified, RFC1918, loopback
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT RFC6598
  if (a === 169 && b === 254) return true; // link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true; // IETF / TEST-NET-1
  if (a === 192 && b === 88 && c === 99) return true; // 6to4 relay anycast (deprecated RFC 7526)
  if (a === 192 && b === 168) return true; // RFC1918
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking RFC2544
  if (a === 198 && b === 51 && c === 100) return true; // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // TEST-NET-3
  if (a >= 224) return true; // multicast & reserved
  return false;
}

function expandIPv6(raw) {
  let addr = raw.toLowerCase();
  // Convert embedded IPv4 tail (e.g. ::ffff:127.0.0.1 or 0:0:0:0:0:ffff:127.0.0.1) into two 16-bit hex groups
  const lastColon = addr.lastIndexOf(':');
  if (lastColon !== -1 && addr.slice(lastColon + 1).includes('.')) {
    const v4 = addr.slice(lastColon + 1);
    if (!net.isIPv4(v4)) return null;
    const [a, b, c, d] = v4.split('.').map(Number);
    const hi = ((a << 8) | b).toString(16);
    const lo = ((c << 8) | d).toString(16);
    addr = `${addr.slice(0, lastColon + 1)}${hi}:${lo}`;
  }
  const halves = addr.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - (left.length + right.length);
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null;
  const parts = halves.length === 1 ? left : [...left, ...Array(missing).fill('0'), ...right];
  if (parts.length !== 8) return null;
  const groups = [];
  for (const p of parts) {
    if (!/^[0-9a-f]{1,4}$/.test(p)) return null;
    groups.push(parseInt(p, 16));
  }
  return groups;
}

function twoGroupsToIPv4(hi, lo) {
  return `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
}

export function isPrivateIp(rawIp) {
  if (!rawIp || typeof rawIp !== 'string') return true;
  const ip = rawIp.trim().replace(/^\[|\]$/g, '').split('%')[0];
  if (net.isIPv4(ip)) return isPrivateIPv4(ip);
  if (!net.isIPv6(ip)) return true;
  const g = expandIPv6(ip);
  if (!g) return true;
  const [g0, g1, g2, g3, g4, g5, g6, g7] = g;
  // Unspecified (::), loopback (::1), and IPv4-compatible (::w.x.y.z)
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
    if (g6 === 0 && (g7 === 0 || g7 === 1)) return true;
    return isPrivateIPv4(twoGroupsToIPv4(g6, g7));
  }
  // IPv4-mapped (::ffff:w.x.y.z) and IPv4-translated (::ffff:0:w.x.y.z)
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && ((g4 === 0 && g5 === 0xffff) || (g4 === 0xffff && g5 === 0))) {
    return isPrivateIPv4(twoGroupsToIPv4(g6, g7));
  }
  // 6to4 (2002:wxyz::/48) embedding an IPv4 address
  if (g0 === 0x2002) return isPrivateIPv4(twoGroupsToIPv4(g1, g2));
  // NAT64 well-known & local-use (64:ff9b::/96, 64:ff9b:1::/48)
  if (g0 === 0x0064 && g1 === 0xff9b) return true;
  // Discard prefix (100::/64)
  if (g0 === 0x0100 && g1 === 0 && g2 === 0 && g3 === 0) return true;
  // Teredo (2001:0::/32), Benchmarking (2001:2::/48), ORCHID/ORCHIDv2 (2001:10::/28, 2001:20::/28), Documentation (2001:db8::/32)
  if (g0 === 0x2001 && (g1 === 0x0000 || g1 === 0x0db8 || (g1 === 0x0002 && g2 === 0) || (g1 >= 0x0010 && g1 <= 0x002f))) return true;
  if ((g0 & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
  if ((g0 & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((g0 & 0xffc0) === 0xfec0) return true; // fec0::/10 site-local (deprecated)
  if ((g0 & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  return false;
}

export async function resolvePublicHttpsTarget(raw) {
  if (!raw || typeof raw !== 'string') return null;
  let u;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  if (u.protocol !== 'https:') return null;
  if (u.username || u.password) return null;
  if (u.port && u.port !== '443') return null;
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  if (
    !host ||
    host === 'localhost' ||
    host === 'ip6-localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.arpa')
  ) {
    return null;
  }
  if (net.isIP(host)) {
    if (isPrivateIp(host)) return null;
    const family = net.isIPv6(host) ? 6 : 4;
    return {
      url: u.toString(),
      hostname: host,
      path: `${u.pathname || '/'}${u.search || ''}`,
      address: host,
      family,
      addresses: [{ address: host, family }],
    };
  }
  if (!host.includes('.')) return null;
  try {
    const addrs = await dns.lookup(host, { all: true });
    if (!addrs.length || addrs.some((a) => isPrivateIp(a.address))) return null;
    const normalized = addrs.map((a) => ({
      address: a.address,
      family: a.family || (net.isIPv6(a.address) ? 6 : 4),
    }));
    // Prefer validated IPv4 addresses first so broken IPv6 routes don't trigger EHOSTUNREACH
    const ordered = [
      ...normalized.filter((a) => a.family === 4),
      ...normalized.filter((a) => a.family !== 4),
    ];
    return {
      url: u.toString(),
      hostname: host,
      path: `${u.pathname || '/'}${u.search || ''}`,
      address: ordered[0].address,
      family: ordered[0].family,
      addresses: ordered,
    };
  } catch {
    return null;
  }
}

export async function validatePublicHttpsUrl(raw) {
  const target = await resolvePublicHttpsTarget(raw);
  return target ? target.url : null;
}

function pinnedLookup(target) {
  const list = Array.isArray(target.addresses) && target.addresses.length
    ? target.addresses
    : [{ address: target.address, family: target.family }];
  return (_h, opts, cb) => {
    let options = opts;
    let callback = cb;
    if (typeof opts === 'function') {
      callback = opts;
      options = {};
    }
    if (options && options.all) callback(null, list.map((a) => ({ address: a.address, family: a.family })));
    else callback(null, list[0].address, list[0].family);
  };
}

function formatHostHeader(hostname) {
  return net.isIPv6(hostname) ? `[${hostname}]` : hostname;
}

function postPinnedHttpsBody(target, bodyBuf, contentType, timeoutMs = 10_000, extraHeaders = {}) {
  return requestPinnedHttps(target, {
    method: 'POST',
    headers: {
      ...extraHeaders,
      'Content-Type': contentType,
    },
    body: bodyBuf,
    timeoutMs,
    agent: false,
    discardBody: true,
    includeUserAgent: false,
  }).then(({ ok, status }) => ({ ok, status }));
}

export function postPinnedHttpsJson(target, payloadObj, timeoutMs = 10_000, extraHeaders = {}) {
  const bodyBuf = Buffer.from(JSON.stringify(payloadObj), 'utf8');
  return postPinnedHttpsBody(target, bodyBuf, 'application/json', timeoutMs, extraHeaders);
}

export function postPinnedHttpsForm(target, formFields, timeoutMs = 10_000, extraHeaders = {}) {
  const bodyBuf = Buffer.from(new URLSearchParams(formFields).toString(), 'utf8');
  return postPinnedHttpsBody(target, bodyBuf, 'application/x-www-form-urlencoded', timeoutMs, extraHeaders);
}

/**
 * Execute an authenticated pinned HTTPS GET/POST request (no redirects, bounded response body)
 * for strictly allowlisted first-party APIs such as api.kite.trade or validated webhooks.
 */
export function requestPinnedHttps(
  target,
  {
    method = 'GET',
    headers = {},
    body = null,
    timeoutMs = 12_000,
    maxBytes = 4 * 1024 * 1024,
    agent = false,
    discardBody = false,
    includeUserAgent = true,
  } = {}
) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let deadlineTimer = null;
    let boundSock = null;
    const onSockErr = (err) => finish(err);
    const finish = (err, value) => {
      if (settled) return;
      settled = true;
      if (deadlineTimer) clearTimeout(deadlineTimer);
      if (boundSock) {
        boundSock.off('error', onSockErr);
        boundSock = null;
      }
      if (err) reject(err);
      else resolve(value);
    };
    const bodyBuf = body == null ? null : Buffer.isBuffer(body) ? body : Buffer.from(String(body), 'utf8');
    const reqHeaders = {
      ...(includeUserAgent ? { 'User-Agent': 'Meridian-Portfolio-Workbench/1.0' } : {}),
      ...headers,
      Host: formatHostHeader(target.hostname),
    };
    if (bodyBuf) reqHeaders['Content-Length'] = bodyBuf.length;

    const req = https.request(
      {
        hostname: target.hostname,
        port: 443,
        path: target.path,
        method,
        ...(agent !== undefined ? { agent } : {}),
        rejectUnauthorized: true,
        servername: net.isIP(target.hostname) ? undefined : target.hostname,
        lookup: pinnedLookup(target),
        headers: reqHeaders,
        timeout: timeoutMs,
      },
      (res) => {
        const status = res.statusCode || 0;
        res.on('error', (err) => finish(err));
        if (discardBody) {
          // Destroy immediately after reading status so a malicious endpoint cannot stream an unbounded body
          res.destroy();
          if (status >= 300 && status < 400) {
            finish(new Error('Redirect blocked'));
            return;
          }
          finish(null, { ok: status >= 200 && status < 300, status, text: '' });
          return;
        }
        if (status >= 300 && status < 400) {
          res.resume();
          res.destroy();
          finish(new Error('Redirect blocked'));
          return;
        }
        const chunks = [];
        let total = 0;
        res.on('data', (chunk) => {
          if (settled) return;
          total += chunk.length;
          if (total > maxBytes) {
            const capErr = new Error('Response payload exceeded size cap');
            req.destroy(capErr);
            finish(capErr);
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => {
          finish(null, {
            ok: status >= 200 && status < 300,
            status,
            text: Buffer.concat(chunks).toString('utf8'),
          });
        });
      }
    );
    req.on('socket', (sock) => {
      if (settled) return;
      boundSock = sock;
      sock.on('error', onSockErr);
    });
    deadlineTimer = setTimeout(() => {
      const toErr = new Error('Request timed out');
      req.destroy(toErr);
      finish(toErr);
    }, timeoutMs);
    if (typeof deadlineTimer.unref === 'function') deadlineTimer.unref();
    req.setTimeout(timeoutMs, () => {
      const toErr = new Error('Request timed out');
      req.destroy(toErr);
      finish(toErr);
    });
    req.on('error', (err) => finish(err));
    if (bodyBuf) req.write(bodyBuf);
    req.end();
  });
}

export function getPinnedHttpsText(target, timeoutMs = 15_000, maxBytes = 14 * 1024 * 1024, extraHeaders = {}) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let deadlineTimer = null;
    let boundSock = null;
    const onSockErr = (err) => finish(err);
    const finish = (err, value) => {
      if (settled) return;
      settled = true;
      if (deadlineTimer) clearTimeout(deadlineTimer);
      if (boundSock) {
        boundSock.off('error', onSockErr);
        boundSock = null;
      }
      if (err) reject(err);
      else resolve(value);
    };
    const req = https.request(
      {
        hostname: target.hostname,
        port: 443,
        path: target.path,
        method: 'GET',
        agent: false,
        rejectUnauthorized: true,
        servername: net.isIP(target.hostname) ? undefined : target.hostname,
        lookup: pinnedLookup(target),
        headers: {
          'User-Agent': 'Meridian-Portfolio-Workbench/1.0',
          Accept: 'text/plain,*/*',
          ...extraHeaders,
          Host: formatHostHeader(target.hostname),
        },
      },
      (res) => {
        const status = res.statusCode || 0;
        res.on('error', (err) => finish(err));
        if (status >= 300 && status < 400) {
          res.resume();
          res.destroy();
          finish(new Error('Redirect blocked'));
          return;
        }
        if (status !== 200) {
          res.resume();
          res.destroy();
          finish(new Error(`Upstream HTTP ${status}`));
          return;
        }
        const chunks = [];
        let total = 0;
        res.on('data', (chunk) => {
          if (settled) return;
          total += chunk.length;
          if (total > maxBytes) {
            const capErr = new Error('Response payload exceeded size cap');
            req.destroy(capErr);
            finish(capErr);
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => finish(null, Buffer.concat(chunks).toString('utf8')));
      }
    );
    req.on('socket', (sock) => {
      if (settled) return;
      boundSock = sock;
      sock.on('error', onSockErr);
    });
    deadlineTimer = setTimeout(() => {
      const toErr = new Error('Request timed out');
      req.destroy(toErr);
      finish(toErr);
    }, timeoutMs);
    if (typeof deadlineTimer.unref === 'function') deadlineTimer.unref();
    req.setTimeout(timeoutMs, () => {
      const toErr = new Error('Request timed out');
      req.destroy(toErr);
      finish(toErr);
    });
    req.on('error', (err) => finish(err));
    req.end();
  });
}

export function isPlainObject(val) {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

/**
 * Safely parse the trailing JSON object line emitted by a Python ETL child process.
 */
export function parsePythonJsonTail(stdout, reviver = undefined) {
  const lines = (typeof stdout === 'string' ? stdout : '').trim().split('\n');
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i].trim();
    if (!line.startsWith('{') || !line.endsWith('}')) continue;
    try {
      const raw = JSON.parse(line, reviver);
      if (isPlainObject(raw)) return { ok: true, data: raw };
    } catch {}
  }
  return { ok: false, data: null };
}

/**
 * Handles standard GET / POST / DELETE CRUD lifecycle for a user-scoped resource.
 * Returns true if the request matched `spec.path`, false otherwise.
 */
export async function handleCrud(req, res, url, sub, spec) {
  if (url.pathname !== spec.path) return false;
  const { key, rateKey, rateLimit = 40, maxBytes = 64 * 1024, list, create, remove, idParam = 'id', parse, etagVersion = null } = spec;

  if (req.method === 'GET') {
    if (typeof etagVersion === 'function') {
      const ver = etagVersion();
      if (trySendNotModified(req, res, `crud|${spec.path}|${sub}|${ver}`)) return true;
    }
    return sendJson(res, { ok: true, [key]: list(sub) });
  }
  if (req.method === 'POST') {
    if (!checkRateLimit(`${rateKey}:${sub}`, rateLimit)) {
      return sendJson(res, { ok: false, error: 'Rate limit exceeded' }, 429);
    }
    const body = await readBody(req, maxBytes).catch(() => null);
    if (!isPlainObject(body)) {
      return sendJson(res, { ok: false, error: 'Invalid JSON body' }, 400);
    }
    const parsed = parse ? parse(body) : { data: body };
    if (parsed.error) return sendJson(res, { ok: false, error: parsed.error }, 400);
    const extra = create(sub, parsed.data);
    if (extra && typeof extra === 'object' && extra.error) {
      return sendJson(res, { ok: false, error: extra.error }, extra.status || 400);
    }
    const extraFields = extra && typeof extra === 'object' ? extra : (typeof extra === 'string' && extra ? { id: extra } : {});
    return sendJson(res, { ok: true, ...extraFields, [key]: list(sub) });
  }
  if (req.method === 'DELETE') {
    if (!checkRateLimit(`${rateKey}-del:${sub}`, rateLimit)) {
      return sendJson(res, { ok: false, error: 'Rate limit exceeded' }, 429);
    }
    remove(sub, url.searchParams.get(idParam) || '');
    return sendJson(res, { ok: true, [key]: list(sub) });
  }
  return false;
}
