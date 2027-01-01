import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import * as store from '../../db.mjs';
import { ADMIN_EMAILS, ADMIN_PASSWORD_ENABLED, ROOT } from '../config.mjs';
import { buildSafeChildEnv, makeTempJsonPath, sanitizeSub, unlinkTempFiles } from '../security.mjs';
import { isPlainObject, parsePythonJsonTail } from './http.mjs';
import { runNiftyRefresh, runUsRefresh } from './indexRefresher.mjs';
import { invalidateUserCaches } from './userCacheCleanup.mjs';
import { deliverNotificationText } from './channelDelivery.mjs';
import { ensureKiteEquityInstrumentsFresh, fetchKiteDailyCandlesBatch, isKiteSessionActive } from './kiteConnect.mjs';
import { fetchIndmoneyDailyCandlesBatch, isIndmoneySessionActive } from './indmoneyApi.mjs';
import { shiftIsoDate } from './kiteParsers.mjs';
import { getIstParts as getMarketIstParts, isTradingDayIso, isUsTradingDayIso } from '../../src/utils/marketClock.js';

const execFileAsync = promisify(execFile);

export const INDIA_EOD_HHMM = '19:30';
export const INDIA_EOD_END_HHMM = '23:59';
export const US_EOD_HHMM = '06:30';
export const US_EOD_END_HHMM = '14:00';
const AUTO_FAIL_COOLDOWN_MS = 30 * 60 * 1000;
const MAX_CONCURRENT_USER_SYNCS = 3;
const NON_ADMIN_MAX_SYMBOLS = 150;
const GLOBAL_SWEEP_MAX_SYMBOLS = 200;

let activeSync = null;
const activeUserSyncs = new Map();
const lastAutoFailByMarket = { IN: 0, US: 0 };

function getIstDayHhmmDow(date = new Date()) {
  const p = getMarketIstParts(date);
  return {
    day: p.isoDate,
    hhmm: `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`,
    dow: p.weekday,
  };
}

export function shiftIsoDay(isoDay, deltaDays) {
  const day = shiftIsoDate(isoDay, deltaDays);
  if (!day) return { day: '', dow: 0 };
  const [y, mo, d] = day.split('-').map(Number);
  return { day, dow: new Date(Date.UTC(y, mo - 1, d)).getUTCDay() };
}

function findNextIndiaEodDay(startDay, startDow, hhmm) {
  for (let offset = 0; offset <= 10; offset += 1) {
    if (offset === 0 && hhmm > INDIA_EOD_END_HHMM) continue;
    const { day, dow } = offset === 0 ? { day: startDay, dow: startDow } : shiftIsoDay(startDay, offset);
    if (isTradingDayIso(day, dow).ok) return day;
  }
  return startDay;
}

function findNextUsEodDay(startDay, startDow, hhmm) {
  for (let offset = 0; offset <= 10; offset += 1) {
    if (offset === 0 && hhmm > US_EOD_END_HHMM) continue;
    const { day } = offset === 0 ? { day: startDay, dow: startDow } : shiftIsoDay(startDay, offset);
    const prev = shiftIsoDay(day, -1);
    if (isUsTradingDayIso(prev.day, prev.dow).ok) return day;
  }
  return startDay;
}

export function getIndicatorEodSchedule(now = new Date()) {
  const { day, hhmm, dow } = getIstDayHhmmDow(now);
  const inTradingToday = isTradingDayIso(day, dow).ok;
  const prev = shiftIsoDay(day, -1);
  const usTradedPrevDay = isUsTradingDayIso(prev.day, prev.dow).ok;

  const inDueNow = inTradingToday && hhmm >= INDIA_EOD_HHMM && hhmm <= INDIA_EOD_END_HHMM;
  const usDueNow = usTradedPrevDay && hhmm >= US_EOD_HHMM && hhmm <= US_EOD_END_HHMM;

  return {
    istDay: day,
    istHhmm: hhmm,
    inDueNow,
    usDueNow,
    inSchedule: {
      hhmm: INDIA_EOD_HHMM,
      label: `NSE trading days at ${INDIA_EOD_HHMM} IST`,
      nextDay: findNextIndiaEodDay(day, dow, hhmm),
    },
    usSchedule: {
      hhmm: US_EOD_HHMM,
      label: `Post-US close mornings at ${US_EOD_HHMM} IST`,
      nextDay: findNextUsEodDay(day, dow, hhmm),
    },
  };
}

export function isIndicatorSyncRunning(userSub = '') {
  if (userSub) {
    const clean = sanitizeSub(userSub);
    return Boolean(activeSync || (clean && activeUserSyncs.has(clean)));
  }
  return Boolean(activeSync);
}

function redactSyncRun(r) {
  if (!r || typeof r !== 'object') return null;
  return {
    ...r,
    holdingsUpdated: null,
    screenerTiebreaks: null,
    durationMs: null,
    error: r.ok === false ? 'Sync failed' : null,
  };
}

export function getIndicatorSyncStatus(now = new Date(), userSub = '', { isAdmin = false } = {}) {
  const rawMeta = store.getIndicatorSyncMeta();
  const meta = isAdmin
    ? rawMeta
    : {
        ...rawMeta,
        inLastRun: redactSyncRun(rawMeta.inLastRun),
        usLastRun: redactSyncRun(rawMeta.usLastRun),
        lastManualRun: null,
      };
  const schedule = getIndicatorEodSchedule(now);
  const runCandidates = isAdmin
    ? [meta.inLastRun, meta.usLastRun, meta.lastManualRun]
    : [meta.inLastRun, meta.usLastRun];
  const latestRun = runCandidates
    .filter((r) => r?.at)
    .sort((a, b) => String(b.at).localeCompare(String(a.at)))[0] || null;
  const cleanSub = userSub ? sanitizeSub(userSub) : '';
  const userRun = cleanSub ? activeUserSyncs.get(cleanSub) : null;
  const active = activeSync || userRun || null;
  return {
    running: Boolean(active),
    activeMarket: active?.market || null,
    startedAt: active?.startedAt || null,
    latestRun,
    ...meta,
    schedule,
  };
}

async function runPortfolioIndicatorsPy({ userSub = '', market = 'ALL' } = {}) {
  const safeMkt = market === 'IN' || market === 'US' ? market : 'ALL';
  const args = [path.join(ROOT, 'refresh_portfolio_indicators.py'), `--market=${safeMkt}`];
  let cleanSub = '';
  const maxSyms = userSub ? NON_ADMIN_MAX_SYMBOLS : GLOBAL_SWEEP_MAX_SYMBOLS;
  if (userSub) {
    cleanSub = sanitizeSub(userSub);
    if (!cleanSub || cleanSub.startsWith('-')) {
      throw new Error('Invalid user scope for indicator refresh');
    }
    args.push(`--user-sub=${cleanSub}`, '--no-shared-cache', `--max-symbols=${NON_ADMIN_MAX_SYMBOLS}`);
  } else {
    args.push('--no-user-propagation', `--max-symbols=${GLOBAL_SWEEP_MAX_SYMBOLS}`);
  }

  let kiteDailyTmp = null;
  let kiteDailyFetched = 0;
  if (
    (safeMkt === 'IN' || safeMkt === 'ALL') &&
    (isKiteSessionActive() || isIndmoneySessionActive()) &&
    typeof store.listIndianPortfolioTargets === 'function'
  ) {
    try {
      const targets = store.listIndianPortfolioTargets(cleanSub, maxSyms);
      if (targets.length) {
        const mergedCandles = Object.create(null);
        const mergedSources = Object.create(null);
        // Priority 1: Zerodha Kite Connect official split-adjusted 1Y daily OHLCV
        if (isKiteSessionActive()) {
          await ensureKiteEquityInstrumentsFresh().catch(() => null);
          const batch = await fetchKiteDailyCandlesBatch(targets, { lookbackDays: 380, maxSymbols: maxSyms, minBars: 5 });
          if (batch.fetched > 0) {
            for (const [sym, bars] of Object.entries(batch.candlesBySym)) {
              mergedCandles[sym] = bars;
              mergedSources[sym] = 'kite';
            }
          }
        }
        // Priority 2: INDmoney / INDstocks official 1Y daily OHLCV for any symbols Kite missed (or all when Kite is inactive)
        if (isIndmoneySessionActive()) {
          const missingTargets = targets.filter((t) => {
            const rawSym = String(typeof t === 'string' ? t : t?.sym || '').trim().toUpperCase().replace(/\.(?:IN|NS|BO)$/i, '');
            return rawSym && !Object.hasOwn(mergedCandles, rawSym);
          });
          if (missingTargets.length) {
            const indBatch = await fetchIndmoneyDailyCandlesBatch(missingTargets, {
              lookbackDays: 380,
              maxSymbols: maxSyms,
              minBars: 5,
            });
            if (indBatch.fetched > 0) {
              for (const [sym, bars] of Object.entries(indBatch.candlesBySym)) {
                if (!Object.hasOwn(mergedCandles, sym)) {
                  mergedCandles[sym] = bars;
                  mergedSources[sym] = 'indmoney';
                }
              }
            }
          }
        }
        const totalFetched = Object.keys(mergedCandles).length;
        if (totalFetched > 0) {
          kiteDailyTmp = makeTempJsonPath('meridian-kite-daily');
          fs.writeFileSync(kiteDailyTmp, JSON.stringify({ ...mergedCandles, __sources__: mergedSources }), { mode: 0o600 });
          args.push(`--kite-daily-file=${kiteDailyTmp}`);
          kiteDailyFetched = totalFetched;
        }
      }
    } catch (err) {
      console.error('[indicators:broker-daily]', err?.message || err);
    }
  }

  let stdout = '';
  try {
    const execRes = await execFileAsync('python3', args, {
      timeout: 240_000,
      maxBuffer: 8 * 1024 * 1024,
      env: buildSafeChildEnv(),
    });
    stdout = execRes.stdout;
  } finally {
    unlinkTempFiles(kiteDailyTmp);
  }
  const tail = parsePythonJsonTail(stdout, store.safeJsonReviver);
  const parsed = tail.ok ? tail.data : null;
  const results = isPlainObject(parsed?.results) ? parsed.results : {};
  let holdingsUpdated = 0;
  let screenerTiebreaks = 0;
  let kiteDailyUsed = 0;
  for (const r of Object.values(results)) {
    if (!isPlainObject(r)) continue;
    holdingsUpdated += Math.max(Number(r.techUpdated || 0), Number(r.fundUpdated || 0));
    screenerTiebreaks += Number(r.screenerTiebreaks || 0);
    kiteDailyUsed += Number(r.kiteDailyUsed || 0);
  }
  return {
    ok: parsed?.ok === true,
    market: safeMkt,
    holdingsUpdated,
    screenerTiebreaks,
    kiteDailyFetched,
    kiteDailyUsed,
    results,
  };
}

export async function runIndicatorIntegrityAudit({ saveMeta = true } = {}) {
  const args = [path.join(ROOT, 'audit_indicators.py')];
  if (saveMeta) args.push('--save-meta');
  const { stdout } = await execFileAsync('python3', args, {
    timeout: 60_000,
    maxBuffer: 4 * 1024 * 1024,
    env: buildSafeChildEnv(),
  });
  const tail = parsePythonJsonTail(stdout, store.safeJsonReviver);
  if (tail.ok && tail.data?.ok === true) return tail.data;
  return { ok: false, status: 'anomalies', error: 'Could not parse indicator integrity audit output' };
}

export function buildIntegrityAlertMessage(healthAudit, { market = 'ALL', triggerSource = 'sync' } = {}) {
  if (!isPlainObject(healthAudit)) return null;
  const anomalies = Number(healthAudit.anomalyCount || 0);
  const quarantined = Number(healthAudit.quarantinedCount || 0);
  if (anomalies <= 0 && quarantined <= 0) return null;
  const failing = Array.isArray(healthAudit.checks)
    ? healthAudit.checks.filter((c) => !c.passed)
    : [];
  const headline = anomalies > 0
    ? `Meridian Indicator Integrity ALERT (${market}): ${anomalies} critical anomal${anomalies === 1 ? 'y' : 'ies'} detected after ${triggerSource}.`
    : `Meridian Indicator Quarantine Notice (${market}): ${quarantined} symbol${quarantined === 1 ? '' : 's'} quarantined after ${triggerSource} (0 critical anomalies).`;
  const lines = [headline];
  if (failing.length) {
    lines.push(`Failing gates: ${failing.map((g) => `${g.title} (${g.issueCount})`).join(', ')}`);
    const samples = failing.flatMap((g) => (Array.isArray(g.issues) ? g.issues : [])).slice(0, 4);
    for (const s of samples) lines.push(`• ${String(s).slice(0, 120)}`);
  }
  if (quarantined > 0 && anomalies === 0) {
    lines.push('Upstream outlier/outage values were blocked and previous verified ratios were preserved.');
  }
  lines.push(`Sessions: IN ${healthAudit.asOfIn || '-'} | US ${healthAudit.asOfUs || '-'}. Open Data Sources -> Integrity Audit in Meridian.`);
  return lines.join('\n').slice(0, 1200);
}

export async function notifyIndicatorIntegrityIssues(healthAudit, { market = 'ALL', triggerSource = 'sync' } = {}) {
  const msg = buildIntegrityAlertMessage(healthAudit, { market, triggerSource });
  if (!msg) return { sent: 0, recipients: [] };
  const adminFilter = {
    subs: ADMIN_PASSWORD_ENABLED ? ['admin_local'] : [],
    emails: [...ADMIN_EMAILS],
  };
  const allSubs = typeof store.listNotificationChannelSubs === 'function'
    ? store.listNotificationChannelSubs(adminFilter)
    : [];
  // Global integrity audit alerts contain cross-account diagnostics; restrict delivery strictly to admins
  const subs = allSubs.filter((sub) => {
    if (sub === 'admin_local') return ADMIN_PASSWORD_ENABLED;
    const profile = typeof store.readUserProfile === 'function' ? store.readUserProfile(sub) : null;
    const email = String(profile?.email || '').trim().toLowerCase();
    return Boolean(email && ADMIN_EMAILS.has(email));
  });
  if (!subs.length) return { sent: 0, recipients: [] };
  const recipients = [];
  const MAX_NOTIFY_CONCURRENCY = 5;
  let idx = 0;
  const worker = async () => {
    while (idx < subs.length) {
      const sub = subs[idx++];
      try {
        const res = await deliverNotificationText(sub, 'indicator_integrity', msg, {
          isScheduledTick: true,
          skipRateCheck: true,
        });
        if (Array.isArray(res) && res.length > 0) recipients.push({ sub, results: res });
      } catch (err) {
        console.error('[indicators:notify]', err?.message || err);
      }
    }
  };
  await Promise.allSettled(
    Array.from({ length: Math.min(MAX_NOTIFY_CONCURRENCY, subs.length) }, () => worker())
  );
  return { sent: recipients.length, recipients };
}

export async function runIndicatorSync({
  market = 'ALL',
  triggerSource = 'manual',
  includeIndices = false,
  userSub = '',
} = {}) {
  const safeMkt = market === 'IN' || market === 'US' ? market : 'ALL';
  const isScheduled = String(triggerSource || '').startsWith('scheduled_');
  if (userSub !== undefined && userSub !== null && typeof userSub !== 'string') {
    return {
      ok: false,
      error: 'Invalid user scope for indicator refresh',
      status: getIndicatorSyncStatus(new Date(), '', { isAdmin: false }),
    };
  }
  const isUserScoped = Boolean(userSub);
  const cleanUserSub = isUserScoped ? sanitizeSub(userSub) : '';
  if (isUserScoped && (!cleanUserSub || cleanUserSub.startsWith('-'))) {
    return {
      ok: false,
      error: 'Invalid user scope for indicator refresh',
      status: getIndicatorSyncStatus(new Date(), '', { isAdmin: false }),
    };
  }
  if (isScheduled && (safeMkt === 'IN' || safeMkt === 'US')) {
    const lastFail = lastAutoFailByMarket[safeMkt] || 0;
    if (lastFail > 0 && Date.now() - lastFail < AUTO_FAIL_COOLDOWN_MS) {
      return { ok: false, skipped: true, reason: 'cooldown', status: getIndicatorSyncStatus(new Date(), '', { isAdmin: !isUserScoped }) };
    }
  }
  if (isUserScoped) {
    const existing = activeUserSyncs.get(cleanUserSub);
    if (existing) {
      return {
        ok: true,
        alreadyRunning: true,
        market: existing.market,
        status: getIndicatorSyncStatus(new Date(), cleanUserSub, { isAdmin: false }),
      };
    }
    if (activeSync || activeUserSyncs.size >= MAX_CONCURRENT_USER_SYNCS) {
      return {
        ok: false,
        busy: true,
        error: activeSync
          ? 'Global EOD indicator sync is currently running. Please try again in a minute.'
          : 'Indicator refresh queue is busy. Please try again in a minute.',
        status: getIndicatorSyncStatus(new Date(), cleanUserSub, { isAdmin: false }),
      };
    }
  } else if (activeSync) {
    return {
      ok: true,
      alreadyRunning: true,
      market: activeSync.market,
      status: getIndicatorSyncStatus(new Date(), '', { isAdmin: true }),
    };
  } else if (activeUserSyncs.size > 0) {
    return {
      ok: false,
      busy: true,
      error: 'A user-scoped indicator refresh is currently running. Please retry global sync in a moment.',
      status: getIndicatorSyncStatus(new Date(), '', { isAdmin: true }),
    };
  }

  const startedMs = Date.now();
  const startedAt = new Date(startedMs).toISOString();
  const istDay = store.getIstDay(new Date(startedMs));

  const clearActiveLock = () => {
    if (isUserScoped) {
      if (activeUserSyncs.get(cleanUserSub)?.startedAt === startedAt) activeUserSyncs.delete(cleanUserSub);
    } else if (activeSync?.startedAt === startedAt) {
      activeSync = null;
    }
  };

  const work = (async () => {
    let holdingsUpdated = 0;
    let screenerTiebreaks = 0;
    let niftyUpdated = 0;
    let usUpdated = 0;
    let ok = true;
    const errors = [];

    try {
      // Atomic dependency order: 1) Canonical index universes first -> 2) Portfolio/watchlist delta -> 3) Live DB Integrity Gate
      let inIdxOk = true;
      let usIdxOk = true;
      if (!isUserScoped && includeIndices && (safeMkt === 'IN' || safeMkt === 'ALL')) {
        const nRes = await runNiftyRefresh('full').catch((err) => {
          console.error('[indicators:nifty]', err?.message || err);
          return { ok: false };
        });
        if (nRes?.ok) niftyUpdated = Number(nRes.totalStocks || nRes.nifty500 || 0);
        else {
          inIdxOk = false;
          ok = false;
          errors.push('Nifty 500 rebuild failed');
        }
      }

      if (!isUserScoped && includeIndices && (safeMkt === 'US' || safeMkt === 'ALL')) {
        const uRes = await runUsRefresh('full').catch((err) => {
          console.error('[indicators:us]', err?.message || err);
          return { ok: false };
        });
        if (uRes?.ok) usUpdated = Number(uRes.totalStocks || 0);
        else {
          usIdxOk = false;
          ok = false;
          errors.push('US indices rebuild failed');
        }
      }

      // Guard against session drift: if a full canonical index rebuild failed for a market, skip advancing
      // non-index portfolio holdings for that market so holdings never jump a session ahead of index tables.
      let portfolioMkt = safeMkt;
      if (!isUserScoped && includeIndices) {
        if (safeMkt === 'IN') portfolioMkt = inIdxOk ? 'IN' : '';
        else if (safeMkt === 'US') portfolioMkt = usIdxOk ? 'US' : '';
        else portfolioMkt = (inIdxOk && usIdxOk) ? 'ALL' : (inIdxOk ? 'IN' : (usIdxOk ? 'US' : ''));
      }

      if (portfolioMkt) {
        try {
          const pyRes = await runPortfolioIndicatorsPy({ userSub: cleanUserSub, market: portfolioMkt });
          holdingsUpdated = pyRes.holdingsUpdated;
          screenerTiebreaks = pyRes.screenerTiebreaks;
          if (!pyRes.ok) {
            ok = false;
            errors.push('Holdings indicator sync returned incomplete status');
          }
        } catch (err) {
          ok = false;
          errors.push('Holdings indicator refresh failed');
          console.error(`[indicators:${portfolioMkt}]`, err?.message || err);
        } finally {
          invalidateUserCaches(isUserScoped ? cleanUserSub : undefined);
        }
      } else {
        invalidateUserCaches();
      }

      let healthAudit = null;
      let shouldNotifyIntegrity = false;
      if (!isUserScoped) {
        healthAudit = await runIndicatorIntegrityAudit({ saveMeta: true }).catch((err) => {
          console.error('[indicators:audit]', err?.message || err);
          return null;
        });
        if (!healthAudit || healthAudit.ok === false) {
          ok = false;
          errors.push('Indicator integrity audit failed to complete');
          shouldNotifyIntegrity = true;
        } else {
          shouldNotifyIntegrity = Boolean(
            Number(healthAudit.anomalyCount || 0) > 0 || Number(healthAudit.quarantinedCount || 0) > 0
          );
        }
      }

      const durationMs = Date.now() - startedMs;
      const nowIso = new Date().toISOString();
      const baseRunRec = {
        at: nowIso,
        day: istDay,
        market: safeMkt,
        trigger: String(triggerSource || 'manual').slice(0, 40),
        ok,
        holdingsUpdated,
        screenerTiebreaks,
        niftyUpdated,
        usUpdated,
        durationMs,
        error: errors.length ? errors.join('; ').slice(0, 200) : null,
      };
      const portfolioFailed = errors.some((e) => e.includes('Holdings indicator'));
      const auditOk = isUserScoped || Boolean(healthAudit && healthAudit.ok !== false);
      const inOk = inIdxOk && !portfolioFailed && auditOk;
      const usOk = usIdxOk && !portfolioFailed && auditOk;
      const inRunRec = safeMkt === 'ALL'
        ? { ...baseRunRec, market: 'IN', ok: inOk, error: inOk ? null : errors.filter((e) => !e.includes('US indices')).join('; ').slice(0, 200) || baseRunRec.error }
        : baseRunRec;
      const usRunRec = safeMkt === 'ALL'
        ? { ...baseRunRec, market: 'US', ok: usOk, error: usOk ? null : errors.filter((e) => !e.includes('Nifty 500')).join('; ').slice(0, 200) || baseRunRec.error }
        : baseRunRec;

      // Only global/admin runs persist shared EOD metadata; non-admin runs stay user-private.
      // Preserve EOD inLastRun/usLastRun counts during manual holdings-only (includeIndices: false) runs.
      if (!isUserScoped) {
        const patch = {};
        if ((isScheduled || includeIndices) && (safeMkt === 'IN' || safeMkt === 'ALL')) {
          patch.inLastRun = inRunRec;
          if (isScheduled && inOk) patch.inLastScheduledDay = istDay;
        }
        if ((isScheduled || includeIndices) && (safeMkt === 'US' || safeMkt === 'ALL')) {
          patch.usLastRun = usRunRec;
          if (isScheduled && usOk) patch.usLastScheduledDay = istDay;
        }
        if (!isScheduled) {
          patch.lastManualRun = baseRunRec;
        }
        store.saveIndicatorSyncMeta(patch);
      }

      if (!isUserScoped && (isScheduled || includeIndices)) {
        if (safeMkt === 'IN' || safeMkt === 'ALL') {
          if (inOk) lastAutoFailByMarket.IN = 0;
          else if (isScheduled) lastAutoFailByMarket.IN = Date.now();
        }
        if (safeMkt === 'US' || safeMkt === 'ALL') {
          if (usOk) lastAutoFailByMarket.US = 0;
          else if (isScheduled) lastAutoFailByMarket.US = Date.now();
        }
      }

      // Clear active lock BEFORE sending integrity webhooks or reading status snapshot so slow webhooks never hold the sync lock
      clearActiveLock();
      if (shouldNotifyIntegrity) {
        const auditPayload = (healthAudit && healthAudit.ok !== false)
          ? healthAudit
          : {
              status: 'anomalies',
              anomalyCount: 1,
              quarantinedCount: 0,
              checks: [{
                title: 'Integrity Audit Execution',
                passed: false,
                issueCount: 1,
                issues: [healthAudit?.error || 'Audit process failed to complete'],
              }],
            };
        await notifyIndicatorIntegrityIssues(auditPayload, { market: safeMkt, triggerSource }).catch(() => {});
      }

      return {
        ok,
        market: safeMkt,
        holdingsUpdated,
        screenerTiebreaks,
        niftyUpdated,
        usUpdated,
        durationMs,
        error: baseRunRec.error,
        health: healthAudit,
        status: getIndicatorSyncStatus(new Date(), cleanUserSub, { isAdmin: !isUserScoped }),
      };
    } finally {
      clearActiveLock();
    }
  })();

  if (isUserScoped) activeUserSyncs.set(cleanUserSub, { market: safeMkt, startedAt, promise: work });
  else activeSync = { market: safeMkt, startedAt, promise: work };
  return work;
}
