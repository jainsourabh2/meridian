import * as store from '../../db.mjs';
import { sendRawJson, trySendNotModified } from './http.mjs';

const MAX_CACHE_ENTRIES = 96;
const jsonCache = new Map();

export function clearResponseCache(sub = '') {
  if (!sub) {
    jsonCache.clear();
    return;
  }
  const needle = `|${sub}`;
  for (const k of jsonCache.keys()) {
    if (k.includes(needle)) jsonCache.delete(k);
  }
}

/**
 * Serves a read-only JSON endpoint with SQLite DB-version-keyed ETag/304 short-circuiting
 * and bounded serialized-JSON caching. Any write (in-process Node or external Python ETL)
 * advances `store.getDbVersionToken()` and immediately invalidates stale entries.
 */
export function sendVersionedJson(
  req,
  res,
  {
    cacheKey,
    etagSeed = cacheKey,
    compute,
    cacheControl = 'private, no-cache',
    versionToken = null,
    onCacheHit = null,
  }
) {
  const ver = versionToken || store.getDbVersionToken();
  const fullSeed = `${ver}|${etagSeed}`;
  if (trySendNotModified(req, res, fullSeed, { cacheControl })) {
    if (typeof onCacheHit === 'function') onCacheHit(true);
    return true;
  }
  const fullKey = `${ver}|${cacheKey}`;
  const hit = jsonCache.get(fullKey);
  if (hit !== undefined) {
    // Refresh LRU position
    jsonCache.delete(fullKey);
    jsonCache.set(fullKey, hit);
    if (typeof onCacheHit === 'function') onCacheHit(false);
    return sendRawJson(res, hit);
  }
  const payload = compute();
  const serialized = JSON.stringify(payload);
  if (jsonCache.size >= MAX_CACHE_ENTRIES) {
    jsonCache.delete(jsonCache.keys().next().value);
  }
  jsonCache.set(fullKey, serialized);
  return sendRawJson(res, serialized);
}
