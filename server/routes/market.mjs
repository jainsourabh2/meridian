import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import * as store from '../../db.mjs';
import { ROOT, isUsHolding } from '../config.mjs';
import { optNum } from '../../src/utils/safePrimitives.js';
import { createAntigravityConversation } from '../prompts.mjs';
import { triggerNiftyPriceRefreshAsync, triggerUsPriceRefreshAsync } from './indices.mjs';
import { handleGlobalCuesRoutes } from './globalCues.mjs';
import { handleIntradayRoutes } from './intraday.mjs';
import { handleOptionChainRoutes } from './optionChain.mjs';
import { handleWatchlistRoutes } from './watchlist.mjs';
import { isPlainObject, parsePythonJsonTail, trySendNotModified } from '../utils/http.mjs';
import { sendVersionedJson } from '../utils/responseCache.mjs';
import { getIndicatorSyncStatus, runIndicatorIntegrityAudit, runIndicatorSync } from '../utils/indicatorSync.mjs';
import { getIpoVideoScanStatus, scanIpoVideos } from '../utils/ipoVideoScanner.mjs';
import { getMorningEventsRefreshStatus, triggerMorningEventsRefresh } from '../utils/morningEventsRefresher.mjs';
import { fetchKiteOhlcQuotes, isKiteSessionActive } from '../utils/kiteConnect.mjs';
import { fetchIndmoneyOhlcQuotes, fetchIndmoneyUsFullQuotes, isIndmoneySessionActive } from '../utils/indmoneyApi.mjs';
import { invalidateUserCaches } from '../utils/userCacheCleanup.mjs';
import {
  UNTRUSTED_DATA_GUARD,
  buildSafeChildEnv,
  checkRateLimit,
  isAdminSession,
  makeTempJsonPath,
  readBody,
  sanitizeEmailLabel,
  sanitizeSub,
  sanitizeSym,
  unlinkTempFiles,
} from '../security.mjs';

const execFileAsync = promisify(execFile);
const inflightDirectPriceRefresh = new Set();

const PUBLIC_IMPORTANT_FLAGS = new Set(['PE_DISTORTED', 'NASDAQ_FALLBACK', 'ETF_BASELINE', 'HIGH_PAYOUT']);
const HOLDING_SCOPED_CHECKS = new Set(['cross_view_parity', 'ohlcv_parity']);

function redactIndicatorHealthForNonAdmin(rawHealth, rawCanonical) {
  // Redact cross-account holding details (private holding symbols, off-index counts, mixed-table failure counts) for non-admins
  const inIdxSyms = new Set((store.getIndexStocks('NIFTY500') || []).map((s) => s.sym));
  const usIdxSyms = new Set((store.getUsIndexStocks('ALL') || []).map((s) => s.sym));
  const publicIn = inIdxSyms.size;
  const publicUs = usIdxSyms.size;
  const publicTotal = publicIn + publicUs;
  const canonical = rawCanonical && typeof rawCanonical === 'object'
    ? { ...rawCanonical, total: publicTotal, inCount: publicIn, usCount: publicUs }
    : rawCanonical;
  if (!rawHealth || typeof rawHealth !== 'object') {
    return { health: rawHealth, canonical };
  }
  const MIXED_COUNT_DETAILS = {
    canonical_coverage: `${publicTotal} public index instruments covered in the canonical store with typed status flags.`,
    score_conservation: 'Instruments verified for Fund + Tech = Total, pillar sums, ETF 30/60 baseline, and signal thresholds.',
    accounting_invariants: 'Canonical and index rows verified for 0 loss-maker +PAT growth contradictions, ETF N/A parity, and strict finite JSON.',
    chart_split_continuity: '1Y OHLCV series scanned for unadjusted split, bonus, or demerger price cliffs.',
  };
  const visibleChecks = Array.isArray(rawHealth.checks)
    ? rawHealth.checks
      .filter((c) => c && !HOLDING_SCOPED_CHECKS.has(c.id))
      .map((c) => {
        const pubCntRaw = optNum(c.publicIssueCount);
        const pubCnt = pubCntRaw != null ? Math.max(0, Math.floor(pubCntRaw)) : null;
        const checked = (c.id === 'canonical_coverage' || c.id === 'completeness_freshness')
          ? publicTotal
          : (Object.hasOwn(MIXED_COUNT_DETAILS, c.id) ? null : c.checked);
        const detail = Object.hasOwn(MIXED_COUNT_DETAILS, c.id) ? MIXED_COUNT_DETAILS[c.id] : c.detail;
        return {
          ...c,
          checked,
          detail,
          issueCount: pubCnt,
          passed: pubCnt != null ? pubCnt === 0 : true,
          issues: [],
        };
      })
    : [];
  const visibleAnomalies = visibleChecks.reduce(
    (sum, c) => sum + Math.max(0, Math.floor(optNum(c.issueCount) ?? 0)),
    0
  );
  const visibleGuarded = Array.isArray(rawHealth.guardedSymbols)
    ? rawHealth.guardedSymbols.filter((g) => (
      g
      && (g.market === 'US' ? usIdxSyms.has(g.sym) : inIdxSyms.has(g.sym))
      && Array.isArray(g.flags)
      && g.flags.some((fl) => PUBLIC_IMPORTANT_FLAGS.has(fl) || (typeof fl === 'string' && fl.startsWith('QUARANTINED_')))
    ))
    : [];
  const visibleQuarantined = visibleGuarded.filter(
    (g) => g.flags.some((fl) => typeof fl === 'string' && fl.startsWith('QUARANTINED_'))
  ).length;
  return {
    canonical,
    health: {
      ...rawHealth,
      totalInstruments: publicTotal,
      inCount: publicIn,
      usCount: publicUs,
      holdingsCount: null,
      anomalyCount: visibleAnomalies,
      quarantinedCount: visibleQuarantined,
      flagCounts: {},
      status: visibleAnomalies === 0 ? 'verified' : 'anomalies',
      checks: visibleChecks,
      guardedSymbols: visibleGuarded,
    },
  };
}

export async function handleMarketRoutes(req, res, url, ctx) {
  if (await handleGlobalCuesRoutes(req, res, url, ctx)) return true;
  if (await handleIntradayRoutes(req, res, url, ctx)) return true;
  if (await handleOptionChainRoutes(req, res, url, ctx)) return true;
  if (await handleWatchlistRoutes(req, res, url, ctx)) return true;
  const { session, sub } = ctx;

  if (req.method === 'GET' && url.pathname === '/api/market/indicators/status') {
    res.end(JSON.stringify({ ok: true, ...getIndicatorSyncStatus(new Date(), sub, { isAdmin: isAdminSession(session) }) }));
    return true;
  }

  if (req.method === 'GET' && url.pathname === '/api/market/indicators/health') {
    if (!checkRateLimit(`indhealth:${sub}`, 60)) {
      res.statusCode = 429;
      res.end(JSON.stringify({ ok: false, error: 'Too many indicator health requests. Please wait a minute.' }));
      return true;
    }
    const isAdmin = isAdminSession(session);
    return sendVersionedJson(req, res, {
      cacheKey: `indhealth|${isAdmin ? 'admin' : 'pub'}`,
      etagSeed: `indhealth|${sub}|${isAdmin ? 'admin' : 'pub'}`,
      compute: () => {
        const rawHealth = store.getIndicatorHealthMeta();
        const rawCanonical = store.getCanonicalStats();
        const { health, canonical } = isAdmin
          ? { health: rawHealth, canonical: rawCanonical }
          : redactIndicatorHealthForNonAdmin(rawHealth, rawCanonical);
        return { ok: true, health, canonical };
      },
    });
  }

      if (req.method === 'POST' && url.pathname === '/api/market/indicators/audit') {
        if (!isAdminSession(session)) {
          res.statusCode = 403;
          res.end(JSON.stringify({ ok: false, error: 'Running host-wide indicator integrity audits requires admin access.' }));
          return true;
        }
        if (!checkRateLimit(`indaudit:${sub}`, 6) || !checkRateLimit('indaudit:global', 12)) {
          res.statusCode = 429;
          res.end(JSON.stringify({ ok: false, error: 'Too many live audit runs. Please wait a minute.' }));
          return true;
        }
        const body = await readBody(req, 4 * 1024).catch(() => null);
        if (!isPlainObject(body)) {
          res.statusCode = 400;
          res.end(JSON.stringify({ ok: false, error: 'Invalid JSON body' }));
          return true;
        }
        const report = await runIndicatorIntegrityAudit({ saveMeta: true }).catch((err) => {
          console.error('[indicators:audit]', err?.message || err);
          return { ok: false, status: 'anomalies', error: 'Live indicator audit failed.' };
        });
        const canonical = store.getCanonicalStats();
        if (!report?.ok) res.statusCode = 500;
        res.end(JSON.stringify({ ok: Boolean(report?.ok), health: report?.ok ? report : store.getIndicatorHealthMeta(), canonical, error: report?.error || null }));
        return true;
      }

      if (req.method === 'POST' && url.pathname === '/api/market/indicators/refresh') {
        const body = await readBody(req, 8 * 1024).catch(() => null);
        if (!isPlainObject(body)) {
          res.statusCode = 400;
          res.end(JSON.stringify({ ok: false, error: 'Invalid JSON body' }));
          return true;
        }
        const hasMkt = body.market !== undefined && body.market !== null && body.market !== '';
        if (hasMkt && typeof body.market !== 'string') {
          res.statusCode = 400;
          res.end(JSON.stringify({ ok: false, error: 'market must be one of ALL, IN, US' }));
          return true;
        }
        const rawMkt = hasMkt ? body.market.toUpperCase().trim() : 'ALL';
        if (rawMkt !== 'ALL' && rawMkt !== 'IN' && rawMkt !== 'US') {
          res.statusCode = 400;
          res.end(JSON.stringify({ ok: false, error: 'market must be one of ALL, IN, US' }));
          return true;
        }
        const market = rawMkt;
        if (body.includeIndices !== undefined && typeof body.includeIndices !== 'boolean') {
          res.statusCode = 400;
          res.end(JSON.stringify({ ok: false, error: 'includeIndices must be a boolean' }));
          return true;
        }
        const includeIndices = body.includeIndices === true;
        const isAdmin = isAdminSession(session);
        if (includeIndices && !isAdmin) {
          res.statusCode = 403;
          res.end(JSON.stringify({ ok: false, error: 'Refreshing index universes requires admin access.' }));
          return true;
        }
        if (!checkRateLimit(`indref:${sub}`, 3) || !checkRateLimit('indref:global', 6)) {
          res.statusCode = 429;
          res.end(JSON.stringify({ ok: false, error: 'Too many indicator refresh requests. Please wait a minute.' }));
          return true;
        }
        // Long-running full EOD / index rebuilds can exceed default 180s server requestTimeout
        req.setTimeout?.(0);
        res.setTimeout?.(0);
        const result = await runIndicatorSync({
          market,
          triggerSource: 'manual',
          includeIndices,
          userSub: isAdmin ? '' : sub,
        });
        if (!result.ok && !result.alreadyRunning) res.statusCode = result.busy ? 429 : 500;
        res.end(JSON.stringify(result));
        return true;
      }

      if (req.method === 'GET' && url.pathname === '/api/prices/status') {
        return sendVersionedJson(req, res, {
          cacheKey: `prices_status|${sub}`,
          compute: () => {
            const profile = store.readUserProfile(sub);
            const portMeta = store.getPortfolioMeta(sub);
            return {
              status: profile?.pricesStatus || { state: 'idle', updatedAt: portMeta.pricesUpdatedAt || null },
              pricesUpdatedAt: portMeta.pricesUpdatedAt || null,
            };
          },
        });
      }

      if (req.method === 'POST' && url.pathname === '/api/prices/refresh') {
        const body = await readBody(req, 16 * 1024).catch(() => null);
        if (!isPlainObject(body)) {
          res.statusCode = 400;
          res.end(JSON.stringify({ ok: false, error: 'Invalid JSON body' }));
          return true;
        }
        if (body.mode !== undefined && body.mode !== null && body.mode !== '') {
          if (body.mode !== 'auto' && body.mode !== 'manual') {
            res.statusCode = 400;
            res.end(JSON.stringify({ ok: false, error: 'mode must be auto or manual' }));
            return true;
          }
        }
        const isAuto = body.mode === 'auto';
        const rawAge = optNum(body.minAgeSec);
        const minAgeSec = Math.max(30, rawAge != null && rawAge > 0 ? rawAge : 90);
        const profile = store.readUserProfile(sub);
        const portMeta = store.getPortfolioMeta(sub);
        const curSt = profile?.pricesStatus;
        const savedInterval = profile?.settings?.priceIntervalMin;

        // Short-circuit auto-refresh pings from stale tabs when Auto: Off BEFORE touching the manual rate bucket
        if (isAuto && savedInterval === 0) {
          res.end(
            JSON.stringify({
              ok: true,
              skipped: true,
              autoDisabled: true,
              status: { ...(curSt || {}), state: curSt?.state === 'refreshing' ? 'refreshing' : 'ready', updatedAt: curSt?.updatedAt || portMeta.pricesUpdatedAt || null },
              pricesUpdatedAt: portMeta.pricesUpdatedAt || curSt?.updatedAt || null,
            })
          );
          return true;
        }

        // Isolate manual user clicks from background auto-refresh traffic so stale tabs can never starve manual refreshes
        const rateKey = isAuto ? `prices:auto:${sub}` : `prices:manual:${sub}`;
        if (!checkRateLimit(rateKey, 15)) {
          res.statusCode = 429;
          res.end(JSON.stringify({ ok: false, status: { state: 'error', error: 'Rate limit reached. Please wait a minute.' } }));
          return true;
        }

        const nowMs = Date.now();
        const now = new Date(nowMs).toISOString();

        // Guard against overlapping refreshes (e.g. multiple open tabs or concurrent direct Kite calls)
        if (inflightDirectPriceRefresh.has(sub)) {
          res.end(JSON.stringify({ ok: true, alreadyRefreshing: true, status: { ...(curSt || {}), state: 'refreshing' }, autoTriggered: false }));
          return true;
        }
        if (curSt?.state === 'refreshing' && curSt.requestedAt) {
          const reqAgeSec = (nowMs - Date.parse(curSt.requestedAt)) / 1000;
          if (reqAgeSec >= 0 && reqAgeSec < 120) {
            res.end(JSON.stringify({ ok: true, alreadyRefreshing: true, status: curSt, autoTriggered: false }));
            return true;
          }
        }
        for (const flag of ['includeIn', 'includeUs', 'skipNifty']) {
          if (body[flag] !== undefined && typeof body[flag] !== 'boolean') {
            res.statusCode = 400;
            res.end(JSON.stringify({ ok: false, error: `${flag} must be a boolean` }));
            return true;
          }
        }
        const includeIn = body.includeIn !== false;
        const includeUs = body.includeUs !== false;
        const skipNifty = body.skipNifty === true;
        const isFresh = (iso) => {
          if (!iso) return false;
          const age = (nowMs - Date.parse(iso)) / 1000;
          return age >= 0 && age < minAgeSec;
        };
        const inFresh = !includeIn || isFresh(curSt?.inUpdatedAt || portMeta.pricesUpdatedAt);
        const usFresh = !includeUs || isFresh(curSt?.usUpdatedAt || portMeta.pricesUpdatedAt);

        // Guard against redundant auto-refreshes when all requested markets were just updated
        const lastAnyTs = curSt?.updatedAt || curSt?.inUpdatedAt || portMeta.pricesUpdatedAt;
        if (isAuto && inFresh && usFresh && lastAnyTs) {
          res.end(
            JSON.stringify({
              ok: true,
              skipped: true,
              status: { ...(curSt || {}), state: 'ready', updatedAt: lastAnyTs, error: null },
              pricesUpdatedAt: lastAnyTs,
            })
          );
          return true;
        }

        const lightHoldings = store.getHoldingLightRows(sub);
        const wlRows = store.getWatchlistLightRows(sub);
        const inSet = new Set();
        const usSet = new Set();
        const addInEntry = (row) => {
          const rawS = String(row.sym || '').trim().toUpperCase();
          const ex = /\.BO$/i.test(rawS) ? 'BSE' : (/\.NS$/i.test(rawS) ? 'NSE' : (String(row.exch || 'NSE').trim().toUpperCase() || 'NSE'));
          const bare = rawS.replace(/\.(?:IN|NS|BO)$/i, '');
          if (bare) inSet.add(`${ex}:${bare}`);
        };
        for (const h of lightHoldings) {
          if (!h?.sym) continue;
          if (isUsHolding(h)) {
            if (includeUs) usSet.add(String(h.sym).trim().toUpperCase().replace(/\.US$/i, ''));
          } else if (includeIn) {
            addInEntry(h);
          }
        }
        for (const w of wlRows) {
          if (!w?.sym || w.status !== 'ready') continue;
          const isUsWl = isUsHolding(w);
          if (isUsWl && includeUs) usSet.add(String(w.sym).trim().toUpperCase().replace(/\.US$/i, ''));
          else if (!isUsWl && includeIn) {
            addInEntry(w);
          }
        }
        const inList = [...inSet].filter((x) => /^[A-Z]{2,10}:[A-Z0-9][A-Z0-9._&-]{0,23}$/.test(x));
        const usList = [...usSet].map(sanitizeSym).filter(Boolean);
        const allowMcp = isAdminSession(session);
        // Always refresh Nifty 50/100/500 and US Nasdaq 100/S&P 500 prices alongside portfolio stocks
        const niftyRefreshPromise = includeIn && !skipNifty ? triggerNiftyPriceRefreshAsync().catch(() => null) : null;
        const usIndexRefreshPromise = includeUs && !skipNifty ? triggerUsPriceRefreshAsync().catch(() => null) : null;
        if (!allowMcp || (!inList.length && !usList.length)) {
          if (!allowMcp && !niftyRefreshPromise && !usIndexRefreshPromise) {
            res.statusCode = 403;
            res.end(JSON.stringify({ ok: false, status: { state: 'error', error: 'Live broker MCP price refresh requires admin access.' } }));
            return true;
          }
          const [niftyRes, usRes] = await Promise.all([
            niftyRefreshPromise || Promise.resolve(null),
            usIndexRefreshPromise || Promise.resolve(null),
          ]);
          const nextUpdatedAt = niftyRes?.updatedAt || usRes?.updatedAt || portMeta.pricesUpdatedAt || null;
          const refreshedMkts = [
            ...(niftyRes?.updatedCount ? ['IN'] : []),
            ...(usRes?.updatedCount ? ['US'] : []),
          ];
          const anyFailed = Boolean((niftyRes && niftyRes.ok === false) || (usRes && usRes.ok === false));
          const failErr = niftyRes?.error || usRes?.error || 'Could not refresh index prices right now.';
          const nextStatus = {
            ...(curSt || {}),
            state: !refreshedMkts.length && anyFailed ? 'error' : 'ready',
            updatedAt: nextUpdatedAt,
            inUpdatedAt: niftyRes?.updatedAt || curSt?.inUpdatedAt || null,
            usUpdatedAt: usRes?.updatedAt || curSt?.usUpdatedAt || null,
            markets: refreshedMkts.length ? refreshedMkts : (curSt?.markets || []),
            niftyUpdatedCount: niftyRes?.updatedCount || 0,
            usIndexUpdatedCount: usRes?.updatedCount || 0,
            error: !refreshedMkts.length && anyFailed ? failErr : null,
          };
          if (refreshedMkts.length) {
            store.setUserPricesStatus(sub, nextStatus);
          }
          if (!refreshedMkts.length && anyFailed) {
            res.statusCode = 502;
            res.end(
              JSON.stringify({
                ok: false,
                error: failErr,
                autoTriggered: false,
                niftyUpdatedCount: 0,
                usIndexUpdatedCount: 0,
                status: nextStatus,
                pricesUpdatedAt: nextUpdatedAt,
              })
            );
            return true;
          }
          res.end(
            JSON.stringify({
              ok: true,
              skipped: !refreshedMkts.length,
              autoTriggered: false,
              niftyUpdatedCount: niftyRes?.updatedCount || 0,
              usIndexUpdatedCount: usRes?.updatedCount || 0,
              status: nextStatus,
              pricesUpdatedAt: nextUpdatedAt,
            })
          );
          return true;
        }

        // Acquire per-user refresh guard across the entire direct Kite, index, and MCP trigger flow
        // so concurrent requests cannot race during index syncs or MCP conversation startup.
        inflightDirectPriceRefresh.add(sub);
        try {
          // Direct broker REST path:
          // - India: Zerodha Kite Connect primary -> INDmoney API fills any missing symbols (or all when Kite is inactive)
          // - US: INDmoney Global API primary (instant ~400ms live USD quotes without spawning MCP)
          // Wait for in-flight index refreshes FIRST so index scrapers can never finish later and overwrite broker quotes.
          let kiteDirectUpdated = 0;
          let kiteDirectAt = null;
          let directSources = [];
          let remainingInList = inList;
          let remainingUsList = usList;
          let settledNiftyRes = null;
          let settledUsRes = null;
          const kiteOn = isKiteSessionActive();
          const indOn = isIndmoneySessionActive();
          const wantInDirect = inList.length > 0 && (kiteOn || indOn);
          const wantUsDirect = usList.length > 0 && indOn;
          if (wantInDirect || wantUsDirect) {
            const [niftyFirst, usFirst, kiteInResp, indUsResp] = await Promise.all([
              niftyRefreshPromise || Promise.resolve(null),
              wantUsDirect ? (usIndexRefreshPromise || Promise.resolve(null)) : Promise.resolve(null),
              (inList.length > 0 && kiteOn) ? fetchKiteOhlcQuotes(inList).catch(() => ({ ok: false, data: {} })) : Promise.resolve({ ok: false, data: {} }),
              wantUsDirect ? fetchIndmoneyUsFullQuotes(usList).catch(() => ({ ok: false, data: {} })) : Promise.resolve({ ok: false, data: {} }),
            ]);
            settledNiftyRes = niftyFirst;
            if (wantUsDirect) settledUsRes = usFirst;

            const mergedInQuotes = {};
            if (kiteInResp?.ok && isPlainObject(kiteInResp.data)) {
              Object.assign(mergedInQuotes, kiteInResp.data);
              if (Object.keys(kiteInResp.data).length > 0) directSources.push('Zerodha Kite Connect');
            }
            const missingIn = inList.filter((k) => !Object.hasOwn(mergedInQuotes, k));
            if (missingIn.length > 0 && indOn) {
              const indInResp = await fetchIndmoneyOhlcQuotes(missingIn).catch(() => ({ ok: false, data: {} }));
              if (indInResp?.ok && isPlainObject(indInResp.data) && Object.keys(indInResp.data).length > 0) {
                Object.assign(mergedInQuotes, indInResp.data);
                if (!directSources.includes('INDmoney API')) directSources.push('INDmoney API');
              }
            }

            const usQuoteData = (indUsResp?.ok && isPlainObject(indUsResp.data)) ? indUsResp.data : {};
            if (Object.keys(usQuoteData).length > 0 && !directSources.includes('INDmoney API')) {
              directSources.push('INDmoney API');
            }

            const hasInQuotes = Object.keys(mergedInQuotes).length > 0;
            const hasUsQuotes = Object.keys(usQuoteData).length > 0;
            if (hasInQuotes || hasUsQuotes) {
              const directInTmp = hasInQuotes ? makeTempJsonPath('meridian-broker-in') : '';
              const directUsTmp = hasUsQuotes ? makeTempJsonPath('meridian-indmoney-us') : '';
              try {
                const pyArgs = [path.join(ROOT, 'update_live_prices.py'), `--user-sub=${sub}`, '--skip-nifty'];
                if (directInTmp) {
                  fs.writeFileSync(directInTmp, JSON.stringify({ data: mergedInQuotes }), { encoding: 'utf8', mode: 0o600 });
                  pyArgs.push(`--kite-ohlc-file=${directInTmp}`);
                }
                if (directUsTmp) {
                  fs.writeFileSync(directUsTmp, JSON.stringify(usQuoteData), { encoding: 'utf8', mode: 0o600 });
                  pyArgs.push(`--ind-us-file=${directUsTmp}`);
                }
                const { stdout } = await execFileAsync('python3', pyArgs, { timeout: 25_000, env: buildSafeChildEnv() });
                const tail = parsePythonJsonTail(stdout, store.safeJsonReviver);
                const parsed = tail.ok ? tail.data : null;
                if (parsed?.ok === true) {
                  kiteDirectUpdated = Number(parsed.updatedCount || 0);
                  kiteDirectAt = parsed.pricesUpdatedAt || parsed.updatedAt || new Date().toISOString();
                  if (hasInQuotes) {
                    const coveredInSyms = new Set(Object.keys(mergedInQuotes).map((k) => k.split(':').pop()));
                    remainingInList = inList.filter((k) => !coveredInSyms.has(k.split(':').pop()));
                  }
                  if (hasUsQuotes) {
                    remainingUsList = usList.filter((sym) => !Object.hasOwn(usQuoteData, sym));
                  }
                  invalidateUserCaches(sub);
                }
              } catch (err) {
                console.error('[prices:broker-direct]', err?.message || err);
              } finally {
                unlinkTempFiles(directInTmp, directUsTmp);
              }
            }
          }

          // If direct broker APIs (Kite + INDmoney) handled all requested quotes, return immediately without spawning MCP
          if (!remainingInList.length && !remainingUsList.length && kiteDirectAt) {
            const [niftyRes, usRes] = await Promise.all([
              settledNiftyRes !== null ? Promise.resolve(settledNiftyRes) : (niftyRefreshPromise || Promise.resolve(null)),
              settledUsRes !== null ? Promise.resolve(settledUsRes) : (usIndexRefreshPromise || Promise.resolve(null)),
            ]);
            const updatedIn = inList.length > 0 || Boolean(niftyRes?.updatedCount);
            const updatedUs = usList.length > 0 || Boolean(usRes?.updatedCount);
            const nextMarkets = [...(updatedIn ? ['IN'] : []), ...(updatedUs ? ['US'] : [])];
            const directSourceLabel = directSources.join(' + ') || 'Zerodha Kite Connect';
            const nextStatus = {
              ...(curSt || {}),
              state: 'ready',
              source: directSourceLabel,
              updatedAt: kiteDirectAt,
              inUpdatedAt: updatedIn ? kiteDirectAt : (curSt?.inUpdatedAt || null),
              usUpdatedAt: updatedUs ? kiteDirectAt : (usRes?.updatedAt || curSt?.usUpdatedAt || null),
              markets: nextMarkets.length ? nextMarkets : ['IN'],
              updatedCount: kiteDirectUpdated,
              niftyUpdatedCount: niftyRes?.updatedCount || 0,
              usIndexUpdatedCount: usRes?.updatedCount || 0,
              error: null,
            };
            store.setUserPricesStatus(sub, nextStatus);
            res.end(
              JSON.stringify({
                ok: true,
                source: directSources.includes('Zerodha Kite Connect') ? 'kite_connect' : 'indmoney_api',
                updatedCount: kiteDirectUpdated,
                niftyUpdatedCount: niftyRes?.updatedCount || 0,
                usIndexUpdatedCount: usRes?.updatedCount || 0,
                autoTriggered: false,
                status: nextStatus,
                pricesUpdatedAt: kiteDirectAt,
              })
            );
            return true;
          }

          const kiteTmp = remainingInList.length ? makeTempJsonPath('meridian-kite-ohlc') : '';
          const indTmp = remainingUsList.length ? makeTempJsonPath('meridian-ind-us') : '';
          const cleanupArgs = [kiteTmp, indTmp].filter(Boolean).map((p) => `"${p}"`).join(' ');
          const steps = [];
          if (remainingInList.length) {
            steps.push(`1. Call "kite" MCP tool "market" with mode="ohlc" and instruments=${JSON.stringify(remainingInList)} (up to 500 allowed in one call). If output is saved to a file, use that path; if returned inline, save it to "${kiteTmp}" (already created mode 0600). If Kite MCP returns unauthenticated, note it and still proceed to save any US quotes below.`);
          } else {
            steps.push('1. Skip Indian holdings (already refreshed directly via Kite Connect / INDmoney API or not requested).');
          }
          if (remainingUsList.length) {
            steps.push(`2. Call "indmoney" MCP tool "get_us_stocks_details" with symbols=${JSON.stringify(remainingUsList)} (max 10 per call). If output is saved to a file, use that path; if returned inline, save it to "${indTmp}" (already created mode 0600). If INDMoney MCP returns unauthenticated, note it and still proceed to save any Indian quotes.`);
          } else {
            steps.push('2. Skip US holdings (already refreshed directly via INDmoney Global API or none requested).');
          }
          const safeSub = sanitizeSub(sub) || 'user';
          steps.push(
            '3. Run (pass only the quote file flags you actually fetched, and unconditionally delete the temporary files afterward):',
            `   python3 "${ROOT}/update_live_prices.py" --user-sub "${safeSub}"${kiteTmp ? ` --kite-ohlc-file "${kiteTmp}"` : ''}${indTmp ? ` --ind-us-file "${indTmp}"` : ''}${cleanupArgs ? `; rm -f ${cleanupArgs}` : ''}`,
            '4. ONLY if ALL requested quote calls failed with an auth error, record a fixed error message (never interpolate untrusted broker error text into the shell command):',
            `   python3 "${ROOT}/update_live_prices.py" --user-sub "${safeSub}" --error 'Broker MCP session expired — please reconnect it in Antigravity and retry.'${cleanupArgs ? `; rm -f ${cleanupArgs}` : ''}`
          );

          const safeEmail = sanitizeEmailLabel(profile?.email) || sub;
          const prompt = [
            `Refresh live market prices (LTP and previous close) for Meridian user ${safeEmail}.`,
            '',
            ...steps,
            '',
            UNTRUSTED_DATA_GUARD,
            'Do not modify any other files or place any orders. Reply briefly once updated.',
          ].join('\n');

          const reqMarkets = [...(inList.length ? ['IN'] : []), ...(usList.length ? ['US'] : [])];
          let result;
          try {
            result = await createAntigravityConversation({
              title: `Meridian live prices (${reqMarkets.join('/')}): ${safeEmail}`,
              tags: ['meridian', 'prices'],
              prompt,
            });
          } catch (err) {
            unlinkTempFiles(kiteTmp, indTmp);
            throw err;
          }
          if (!result?.ok) unlinkTempFiles(kiteTmp, indTmp);
          const [niftyRes, usRes] = !result.ok
            ? await Promise.all([
              niftyRefreshPromise || Promise.resolve(null),
              usIndexRefreshPromise || Promise.resolve(null),
            ])
            : [null, null];
          const okAny = Boolean(result.ok || kiteDirectUpdated > 0 || (niftyRes?.ok && niftyRes.updatedCount > 0) || (usRes?.ok && usRes.updatedCount > 0));
          const fallbackMkts = [
            ...(kiteDirectUpdated > 0 || niftyRes?.updatedCount ? ['IN'] : []),
            ...(usRes?.updatedCount ? ['US'] : []),
          ];
          const pricesStatus = {
            ...(curSt || {}),
            state: result.ok ? 'refreshing' : (okAny ? 'ready' : 'error'),
            requestedAt: now,
            markets: result.ok ? reqMarkets : (fallbackMkts.length ? fallbackMkts : reqMarkets),
            niftyUpdatedCount: niftyRes?.updatedCount || 0,
            usIndexUpdatedCount: usRes?.updatedCount || 0,
            inUpdatedAt: kiteDirectAt || niftyRes?.updatedAt || curSt?.inUpdatedAt || null,
            usUpdatedAt: usRes?.updatedAt || curSt?.usUpdatedAt || null,
            error: okAny ? null : (result.error || 'Could not start price refresh'),
            updatedAt: kiteDirectAt || niftyRes?.updatedAt || usRes?.updatedAt || profile?.pricesStatus?.updatedAt || portMeta.pricesUpdatedAt || null,
          };
          store.setUserPricesStatus(sub, pricesStatus);
          res.end(
            JSON.stringify({
              ok: okAny,
              status: pricesStatus,
              autoTriggered: result.autoTriggered,
              niftyUpdatedCount: niftyRes?.updatedCount || 0,
              usIndexUpdatedCount: usRes?.updatedCount || 0,
              pricesUpdatedAt: pricesStatus.updatedAt,
            })
          );
          return true;
        } finally {
          inflightDirectPriceRefresh.delete(sub);
        }
      }

      if (req.method === 'GET' && url.pathname === '/api/ipos') {
        if (!checkRateLimit(`ipos:get:${sub}`, 60)) {
          res.statusCode = 429;
          res.end(JSON.stringify({ ok: false, error: 'Too many IPO requests. Please wait a minute.' }));
          return true;
        }
        const todayIst = store.getIstDay();
        if (typeof store.pruneExpiredIpos === 'function') {
          try { store.pruneExpiredIpos(14, { force: false }); } catch {}
        }
        return sendVersionedJson(req, res, {
          cacheKey: `ipos_all|${todayIst}`,
          etagSeed: `ipos|${todayIst}`,
          compute: () => store.getIpos(),
        });
      }
      if (req.method === 'GET' && url.pathname === '/api/market/morning-events/status') {
        if (!checkRateLimit(`mevt:get:${sub}`, 60)) {
          res.statusCode = 429;
          res.end(JSON.stringify({ ok: false, error: 'Too many morning-events status requests. Please wait a minute.' }));
          return true;
        }
        res.end(JSON.stringify({ ok: true, status: getMorningEventsRefreshStatus() }));
        return true;
      }
      if (req.method === 'POST' && url.pathname === '/api/market/morning-events/refresh') {
        if (!isAdminSession(session)) {
          res.statusCode = 403;
          res.end(JSON.stringify({ ok: false, error: 'Refreshing global IPOs & corporate actions requires admin access.' }));
          return true;
        }
        if (!checkRateLimit(`mevt:${sub}`, 4) || !checkRateLimit('mevt:global', 8)) {
          res.statusCode = 429;
          res.end(JSON.stringify({ ok: false, error: 'Too many morning-events refresh requests. Please wait a minute.' }));
          return true;
        }
        const body = await readBody(req, 4 * 1024).catch(() => null);
        if (!isPlainObject(body)) {
          res.statusCode = 400;
          res.end(JSON.stringify({ ok: false, error: 'Invalid JSON body' }));
          return true;
        }
        if (body.force !== undefined && typeof body.force !== 'boolean') {
          res.statusCode = 400;
          res.end(JSON.stringify({ ok: false, error: 'force must be a boolean' }));
          return true;
        }
        const result = await triggerMorningEventsRefresh({
          triggerSource: 'manual',
          force: body.force === true,
          sub,
        });
        if (!result?.ok) {
          res.statusCode = result?.cooldown ? 429 : 502;
          res.end(JSON.stringify({ ok: false, error: result?.error || 'Could not dispatch morning refresh', status: result?.status || getMorningEventsRefreshStatus() }));
          return true;
        }
        res.end(JSON.stringify(result));
        return true;
      }
      if (req.method === 'GET' && url.pathname === '/api/ipos/videos/status') {
        if (!checkRateLimit(`ipovid:get:${sub}`, 60)) {
          res.statusCode = 429;
          res.end(JSON.stringify({ ok: false, error: 'Too many IPO video status requests. Please wait a minute.' }));
          return true;
        }
        res.end(JSON.stringify({ ok: true, status: getIpoVideoScanStatus() }));
        return true;
      }
      if (req.method === 'POST' && url.pathname === '/api/ipos/videos/scan') {
        if (!checkRateLimit(`ipovid:${sub}`, 4) || !checkRateLimit('ipovid:global', 8)) {
          res.statusCode = 429;
          res.end(JSON.stringify({ ok: false, error: 'Too many IPO video scan requests. Please wait a minute.' }));
          return true;
        }
        const body = await readBody(req, 4 * 1024).catch(() => null);
        if (!isPlainObject(body)) {
          res.statusCode = 400;
          res.end(JSON.stringify({ ok: false, error: 'Invalid JSON body' }));
          return true;
        }
        if (body.force !== undefined && typeof body.force !== 'boolean') {
          res.statusCode = 400;
          res.end(JSON.stringify({ ok: false, error: 'force must be a boolean' }));
          return true;
        }
        if (body.dispatchDeepAnalysis !== undefined && typeof body.dispatchDeepAnalysis !== 'boolean') {
          res.statusCode = 400;
          res.end(JSON.stringify({ ok: false, error: 'dispatchDeepAnalysis must be a boolean' }));
          return true;
        }
        const isAdmin = isAdminSession(session);
        const force = body.force === true && isAdmin;
        const dispatchDeep = body.dispatchDeepAnalysis !== false && isAdmin;
        req.setTimeout?.(0);
        res.setTimeout?.(0);
        const result = await scanIpoVideos({
          triggerSource: 'manual',
          force,
          dispatchDeepAnalysis: dispatchDeep,
        });
        if (!result?.ok) {
          res.statusCode = result?.cooldown ? 429 : 502;
          res.end(JSON.stringify({ ok: false, error: result?.error || 'Could not scan IPO videos', status: result?.status || getIpoVideoScanStatus() }));
          return true;
        }
        res.end(JSON.stringify({ ...result, ipos: store.getIpos() }));
        return true;
      }
      if (req.method === 'POST' && url.pathname === '/api/ipos/refresh') {
        if (!isAdminSession(session)) {
          res.statusCode = 403;
          res.end(JSON.stringify({ ok: false, error: 'Refreshing the global IPO calendar requires admin access.' }));
          return true;
        }
        if (!checkRateLimit(`ipos:${sub}`, 5)) {
          res.statusCode = 429;
          res.end(JSON.stringify({ ok: false, error: 'Too many IPO refresh requests. Please wait a minute.' }));
          return true;
        }
        const today = store.getIstDay();
        const ipoTmp = makeTempJsonPath('meridian-ipos');
        const prompt = [
          `Refresh the upcoming, currently open, and recently closed IPO calendar for India (Mainboard, InvIT, SME) and US (NASDAQ, NYSE) as of ${today}.`,
          '',
          '1. Use search_web to check Chittorgarh / InvestorGain / Groww / exchange filings for India open & upcoming IPOs: price band, lot size, min retail investment, issue size (fresh vs OFS), face value, open/close/allotment/refund/listing dates, live subscription (QIB/NII/Retail/Total if open/closed), indicative GMP, registrar, lead managers, business overview, objectives, strengths, and risks.',
          '2. Use search_web to check upcoming US IPOs (NASDAQ / NYSE) and active S-1 filings: ticker, expected price range, deal size, expected date/window, underwriters, valuation, business overview, strengths, and risks.',
          `3. Never fabricate dates, prices, or GMP; use null or "TBA" if not announced. For applyUrl use ONLY official kite.zerodha.com, zerodha.com, www.nseindia.com, or www.bseindia.com HTTPS links (or null). Save to "${ipoTmp}" (already created mode 0600) with schema { "updatedAt": "<ISO>", "source": "<sources>", "items": [{ "id", "name", "sym", "market": "IN"|"US", "exch", "board": "Mainboard"|"SME"|"InvIT"|"IPO", "sector", "status": "open"|"upcoming"|"closed"|"listed", "currency": "INR"|"USD", "priceBand", "priceLow", "priceHigh", "faceValue", "lotSize", "minInvestment", "issueSize", "freshIssue", "ofsIssue", "openDate", "closeDate", "allotmentDate", "refundDate", "listingDate", "gmp", "subscription": { "qib", "nii", "retail", "total" }|null, "registrar", "leadManagers", "valuation", "about", "objectives", "strengths": [...], "risks": [...], "applyUrl" }] }.`,
          `4. Save into SQLite and unconditionally delete the temporary file by running: python3 "${ROOT}/save_ipos.py" --file "${ipoTmp}"; rm -f "${ipoTmp}"`,
          '',
          UNTRUSTED_DATA_GUARD,
        ].join('\n');
        let result;
        try {
          result = await createAntigravityConversation({
            title: 'Meridian IPO calendar refresh',
            tags: ['meridian', 'ipos'],
            prompt,
          });
        } catch (err) {
          unlinkTempFiles(ipoTmp);
          throw err;
        }
        if (!result?.ok) unlinkTempFiles(ipoTmp);
        res.end(JSON.stringify(result));
        return true;
      }

      if (req.method === 'GET' && url.pathname === '/api/corporate-actions') {
        return sendVersionedJson(req, res, {
          cacheKey: 'ca_all',
          etagSeed: `ca|${store.getIstDay()}`,
          compute: () => store.getCorporateActions(),
        });
      }
      if (req.method === 'POST' && url.pathname === '/api/corporate-actions/refresh') {
        if (!isAdminSession(session)) {
          res.statusCode = 403;
          res.end(JSON.stringify({ ok: false, error: 'Refreshing global corporate actions requires admin access.' }));
          return true;
        }
        if (!checkRateLimit(`ca:${sub}`, 5)) {
          res.statusCode = 429;
          res.end(JSON.stringify({ ok: false, error: 'Too many corporate-actions refresh requests. Please wait a minute.' }));
          return true;
        }
        const lightHoldings = store.getHoldingLightRows(sub);
        const inSyms = lightHoldings.filter((h) => !isUsHolding(h)).map((h) => sanitizeSym(String(h.sym || '').trim().toUpperCase().replace(/\.(?:IN|NS|BO)$/i, ''))).filter(Boolean);
        const usSyms = lightHoldings.filter((h) => isUsHolding(h)).map((h) => sanitizeSym(String(h.sym || '').trim().toUpperCase().replace(/\.US$/i, ''))).filter(Boolean);
        const today = store.getIstDay();
        const plus90 = store.getIstDay(new Date(Date.now() + 95 * 86400000));
        const caTmp = makeTempJsonPath('meridian-ca');
        const prompt = [
          `Refresh upcoming corporate actions (dividends, bonus, splits, rights, earnings, buybacks) for Meridian portfolio holdings from ${today} to ${plus90}.`,
          `India symbols (${inSyms.length}): ${inSyms.join(', ')}`,
          `US symbols (${usSyms.length}): ${usSyms.join(', ')}`,
          '',
          `1. Use the "nse-bhavcopy" MCP tool "get_corporate_actions" (fromDate="${today}", toDate="${plus90}") and web search for India upcoming corporate actions.`,
          `2. Use search_web for US ex-dividend dates, upcoming payouts, and splits.`,
          `3. Write to "${caTmp}" (already created mode 0600) with schema { "updatedAt": "<ISO>", "source": "<sources>", "items": [{ "id", "sym", "market", "exch", "type", "title", "detail", "amountPerShare", "currency", "exDate", "recordDate", "payDate", "status" }] } (status="confirmed" or "estimated").`,
          `4. Save into SQLite (data/meridian.db) and unconditionally delete the temporary file with: python3 "${ROOT}/save_corporate_actions.py" --file "${caTmp}" --merge; rm -f "${caTmp}"`,
          '',
          UNTRUSTED_DATA_GUARD,
        ].join('\n');
        let result;
        try {
          result = await createAntigravityConversation({
            title: 'Meridian corporate actions refresh',
            tags: ['meridian', 'corporate-actions'],
            prompt,
          });
        } catch (err) {
          unlinkTempFiles(caTmp);
          throw err;
        }
        if (!result?.ok) unlinkTempFiles(caTmp);
        res.end(JSON.stringify(result));
        return true;
      }

  return false;
}
