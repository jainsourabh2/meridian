import * as store from '../../db.mjs';
import { patternsCache } from '../security.mjs';
import { clearRiskCache } from './riskEngine.mjs';
import { clearOverlapCache } from './overlapXray.mjs';
import { clearXrayCache } from './niftyXray.mjs';
import { clearSnapshotDebounce } from '../routes/portfolio.mjs';
import { clearResponseCache } from './responseCache.mjs';
import { clearApiCompressedCache } from '../middleware.mjs';
import { refreshKiteTickerSubscriptions } from './kiteTicker.mjs';

/**
 * Purges all per-user in-memory analytics/pattern/snapshot caches so deleted,
 * purged, restored, or re-synced accounts leave zero sensitive state in RAM.
 */
export function invalidateUserCaches(sub) {
  if (!sub) {
    patternsCache.clear();
    clearRiskCache();
    clearOverlapCache();
    clearXrayCache();
    clearSnapshotDebounce();
    clearResponseCache();
    clearApiCompressedCache();
    if (typeof store.clearUserProfileCache === 'function') store.clearUserProfileCache();
    try { refreshKiteTickerSubscriptions(); } catch {}
    return;
  }
  patternsCache.delete(sub);
  clearRiskCache(sub);
  clearOverlapCache(sub);
  clearXrayCache(sub);
  clearSnapshotDebounce(sub);
  clearResponseCache(sub);
  clearApiCompressedCache();
  if (typeof store.clearUserProfileCache === 'function') store.clearUserProfileCache(sub);
  try { refreshKiteTickerSubscriptions(); } catch {}
}
