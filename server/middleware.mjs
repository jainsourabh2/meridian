import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { DIST, MIME, PORT } from './config.mjs';
import { isIfNoneMatchHit } from './utils/http.mjs';

const COMPRESSIBLE_EXTS = new Set(['.js', '.mjs', '.css', '.html', '.svg', '.json', '.webmanifest', '.txt']);
const staticBufferCache = new Map();
const MAX_STATIC_CACHE = 96;

function pickEncoding(req) {
  const ae = String(req.headers['accept-encoding'] || '').toLowerCase();
  if (/\bbr\b/.test(ae)) return 'br';
  if (/\bgzip\b/.test(ae)) return 'gzip';
  return '';
}

function getCompressedStatic(filePath, stat, enc) {
  const key = `${filePath}|${stat.mtimeMs}|${stat.size}|${enc || 'raw'}`;
  const hit = staticBufferCache.get(key);
  if (hit) return hit;
  const raw = fs.readFileSync(filePath);
  let body = raw;
  let contentEncoding = '';
  if (enc === 'br' && raw.length >= 512) {
    body = zlib.brotliCompressSync(raw, {
      params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 },
    });
    contentEncoding = 'br';
  } else if (enc === 'gzip' && raw.length >= 512) {
    body = zlib.gzipSync(raw, { level: 6 });
    contentEncoding = 'gzip';
  }
  const entry = {
    body,
    contentEncoding,
    etag: `W/"${stat.size.toString(16)}-${Math.trunc(stat.mtimeMs).toString(16)}"`,
  };
  if (staticBufferCache.size >= MAX_STATIC_CACHE) {
    staticBufferCache.delete(staticBufferCache.keys().next().value);
  }
  staticBufferCache.set(key, entry);
  return entry;
}

const SKIP_API_COMPRESS_PREFIXES = ['/api/auth/', '/api/share', '/api/wealth/shares', '/api/backup/', '/api/admin/export-csv', '/api/brokers/sample-csv', '/api/kite/stream', '/api/indmoney/stream'];
const apiCompressedCache = new Map();
const MAX_API_COMPRESSED_CACHE = 64;

export function clearApiCompressedCache() {
  apiCompressedCache.clear();
}

function appendVaryAcceptEncoding(res) {
  const cur = String(res.getHeader('Vary') || '');
  if (!cur) {
    res.setHeader('Vary', 'Accept-Encoding');
  } else if (!/\baccept-encoding\b/i.test(cur)) {
    res.setHeader('Vary', `${cur}, Accept-Encoding`);
  }
}

function setCachedCompressedApi(key, buf) {
  if (!key || !buf || buf.length > 1024 * 1024) return;
  if (apiCompressedCache.size >= MAX_API_COMPRESSED_CACHE) {
    apiCompressedCache.delete(apiCompressedCache.keys().next().value);
  }
  apiCompressedCache.set(key, buf);
}

/**
 * Transparently compresses JSON API responses >= 1 KiB with Brotli (br, quality 4) or gzip.
 * Caches compressed buffers keyed by ETag+encoding for zero-CPU repeat hits on cacheable endpoints.
 * Skips sensitive auth/share/backup/CSV endpoints (BREACH defense-in-depth), HEAD/204/304,
 * and streamed responses that already wrote chunks.
 */
export function attachApiCompression(req, res, pathname = '') {
  if (req.method === 'HEAD' || req.method === 'OPTIONS') return;
  if (SKIP_API_COMPRESS_PREFIXES.some((p) => pathname === p || pathname.startsWith(p))) return;
  const enc = pickEncoding(req);
  if (!enc) return;
  let wroteChunk = false;
  const origWrite = res.write.bind(res);
  res.write = function trackedWrite(...args) {
    wroteChunk = true;
    return origWrite(...args);
  };
  const origEnd = res.end.bind(res);
  res.end = function compressedEnd(chunk, encoding, cb) {
    if (typeof encoding === 'function') {
      cb = encoding;
      encoding = undefined;
    }
    const noBodyStatus = res.statusCode === 204 || res.statusCode === 304;
    if (!wroteChunk && !noBodyStatus && chunk != null && !res.headersSent && !res.getHeader('Content-Encoding')) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), encoding || 'utf8');
      if (buf.length < 1024) {
        res.setHeader('Content-Length', String(buf.length));
        return origEnd(buf, cb);
      }
      const etag = res.statusCode === 200 ? String(res.getHeader('ETag') || '') : '';
      const cacheKey = etag ? `${etag}|${enc}|${buf.length}` : '';
      if (cacheKey) {
        const hit = apiCompressedCache.get(cacheKey);
        if (hit) {
          apiCompressedCache.delete(cacheKey);
          apiCompressedCache.set(cacheKey, hit);
          res.setHeader('Content-Encoding', enc);
          appendVaryAcceptEncoding(res);
          res.setHeader('Content-Length', String(hit.length));
          return origEnd(hit, cb);
        }
      }
      const finishCompressed = (err, out) => {
        if (res.writableEnded || res.destroyed) return;
        if (!err && out) {
          if (cacheKey) setCachedCompressedApi(cacheKey, out);
          res.setHeader('Content-Encoding', enc);
          appendVaryAcceptEncoding(res);
          res.setHeader('Content-Length', String(out.length));
          origEnd(out, cb);
        } else {
          res.setHeader('Content-Length', String(buf.length));
          origEnd(buf, cb);
        }
      };
      if (buf.length >= 49_152) {
        // Offload large (>48 KiB) payloads to libuv threadpool so 500-stock index responses never block Node's event loop
        if (enc === 'br') {
          zlib.brotliCompress(
            buf,
            { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 } },
            finishCompressed
          );
        } else {
          zlib.gzip(buf, { level: 3 }, finishCompressed);
        }
        return res;
      }
      try {
        const out = enc === 'br'
          ? zlib.brotliCompressSync(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 } })
          : zlib.gzipSync(buf, { level: 1 });
        if (cacheKey) setCachedCompressedApi(cacheKey, out);
        res.setHeader('Content-Encoding', enc);
        appendVaryAcceptEncoding(res);
        res.setHeader('Content-Length', String(out.length));
        return origEnd(out, cb);
      } catch {}
    }
    return origEnd(chunk, encoding, cb);
  };
}

export function applySecurityHeaders(res, secure) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  if (secure) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
}

export function parseRequestUrl(req, origin) {
  const rawUrl = req.url || '/';
  if (!rawUrl.startsWith('/') || rawUrl.startsWith('//')) throw new Error('Invalid request target');
  const url = new URL(rawUrl, origin);
  if (url.origin !== origin) throw new Error('Invalid request origin');
  return url;
}

/**
 * Enforces same-origin, Referer fallback, Sec-Fetch-Site, and JSON Content-Type
 * on mutating API requests. Returns true if the request was rejected and response ended.
 */
export function enforceApiCsrfAndJson(req, res) {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return false;

  const allowedOrigins = new Set();
  let hasExternalPublicOrigin = false;
  if (process.env.PUBLIC_ORIGIN) {
    try {
      const pu = new URL(process.env.PUBLIC_ORIGIN.trim());
      if ((pu.protocol === 'https:' || pu.protocol === 'http:') && !pu.username && !pu.password) {
        allowedOrigins.add(pu.origin.toLowerCase());
        const h = pu.hostname.toLowerCase();
        hasExternalPublicOrigin = h !== 'localhost' && h !== '127.0.0.1';
      }
    } catch {}
  }
  if (!hasExternalPublicOrigin || process.env.ALLOW_LOCAL_ORIGINS === '1') {
    allowedOrigins.add(`http://localhost:${PORT}`);
    allowedOrigins.add(`http://127.0.0.1:${PORT}`);
  }

  const reqOrigin = String(req.headers.origin || '').trim().toLowerCase();
  const reqReferer = String(req.headers.referer || '').trim();
  const fetchSite = String(req.headers['sec-fetch-site'] || '').trim().toLowerCase();
  const ct = String(req.headers['content-type'] || '').trim().toLowerCase();

  if (reqOrigin && !allowedOrigins.has(reqOrigin)) {
    res.statusCode = 403;
    res.end(JSON.stringify({ ok: false, error: 'Cross-origin request rejected' }));
    return true;
  }
  if (!reqOrigin && reqReferer) {
    let refOrigin = '';
    try { refOrigin = new URL(reqReferer).origin.toLowerCase(); } catch {}
    if (!refOrigin || !allowedOrigins.has(refOrigin)) {
      res.statusCode = 403;
      res.end(JSON.stringify({ ok: false, error: 'Cross-origin referer rejected' }));
      return true;
    }
  }
  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') {
    res.statusCode = 403;
    res.end(JSON.stringify({ ok: false, error: 'Cross-site request rejected' }));
    return true;
  }

  const needsJson = req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH';
  const mediaType = ct ? ct.split(';')[0].trim() : '';
  const isJsonCt = mediaType === 'application/json';
  if ((needsJson && !isJsonCt) || (!needsJson && ct && !isJsonCt)) {
    res.statusCode = 415;
    res.end(JSON.stringify({ ok: false, error: 'Content-Type must be application/json' }));
    return true;
  }
  return false;
}

export function serveStaticSpa(req, res, url) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.statusCode = 405;
    res.setHeader('Allow', 'GET, HEAD');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ ok: false, error: 'Method not allowed' }));
    return;
  }
  let decodedPath = '/';
  try {
    decodedPath = decodeURIComponent(url.pathname);
  } catch {
    decodedPath = '/';
  }
  const candidate = path.resolve(DIST, '.' + (decodedPath === '/' ? '/index.html' : decodedPath));
  const inDist = !decodedPath.includes('\0') && (candidate === DIST || candidate.startsWith(DIST + path.sep));
  let realDist = DIST;
  try {
    realDist = fs.realpathSync(DIST);
  } catch {}
  let filePath = path.join(realDist, 'index.html');
  if (inDist && fs.existsSync(candidate)) {
    try {
      const realCandidate = fs.realpathSync(candidate);
      if (
        realCandidate.startsWith(realDist + path.sep) &&
        !fs.statSync(realCandidate).isDirectory()
      ) {
        filePath = realCandidate;
      }
    } catch {}
  }

  const ext = path.extname(filePath).toLowerCase();
  const isSharePage = decodedPath.toLowerCase().startsWith('/share/') || url.pathname.toLowerCase().startsWith('/share/');
  const assetsDir = path.join(realDist, 'assets') + path.sep;
  const isHashedAsset = filePath.startsWith(assetsDir) && ext !== '.html';
  if (ext === '.html') {
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    if (isSharePage) {
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    } else {
      res.setHeader('Cache-Control', 'no-cache');
    }
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; object-src 'none'; script-src 'self' https://accounts.google.com; style-src 'self' 'unsafe-inline' https://accounts.google.com https://fonts.googleapis.com; frame-src https://accounts.google.com; img-src 'self' data: blob: https:; connect-src 'self' https://accounts.google.com https://*.amazonaws.com https://*.r2.cloudflarestorage.com https://*.storage.googleapis.com; font-src 'self' data: https://fonts.gstatic.com; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
    );
  } else {
    if (ext === '.svg') {
      res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    }
    if (isHashedAsset) {
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    } else {
      res.setHeader('Cache-Control', 'public, max-age=3600');
    }
  }
  res.setHeader('Content-Type', MIME[ext] || 'application/octet-stream');
  if (!fs.existsSync(filePath)) {
    res.statusCode = 503;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: 'Frontend build missing. Run npm run build.' }));
    return;
  }
  let stat;
  try {
    stat = fs.statSync(filePath);
  } catch {
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: 'Failed to read static asset' }));
    return;
  }
  const canCompress = COMPRESSIBLE_EXTS.has(ext) && stat.size <= 4 * 1024 * 1024;
  if (canCompress) {
    const enc = pickEncoding(req);
    try {
      const cached = getCompressedStatic(filePath, stat, enc);
      if (!isSharePage) res.setHeader('ETag', cached.etag);
      res.setHeader('Vary', 'Accept-Encoding');
      if (cached.contentEncoding) res.setHeader('Content-Encoding', cached.contentEncoding);
      if (!isSharePage && isIfNoneMatchHit(req, cached.etag)) {
        res.statusCode = 304;
        res.end();
        return;
      }
      res.setHeader('Content-Length', String(cached.body.length));
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      res.end(cached.body);
      return;
    } catch (err) {
      console.error('[server:static]', err);
    }
  }
  res.setHeader('Content-Length', String(stat.size));
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  const stream = fs.createReadStream(filePath);
  res.once('close', () => {
    if (!res.writableEnded) stream.destroy();
  });
  stream.on('error', (err) => {
    console.error('[server:static]', err);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ error: 'Failed to read static asset' }));
    } else {
      res.destroy();
    }
  });
  stream.pipe(res);
}
