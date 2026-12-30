import * as store from '../../db.mjs';
import { detectChartPatterns, downsampleCloses } from '../../src/utils/chartPatterns.js';
import { computeMarketSplit, isUsHolding, resolveFxRate } from '../config.mjs';
import {
  checkRateLimit,
  patternsCache,
  prunePatternsCache,
  readBody,
  sanitizeSym,
} from '../security.mjs';
import { isPlainObject, sendJson, trySendNotModified } from '../utils/http.mjs';
import { sendVersionedJson } from '../utils/responseCache.mjs';

const snapshotDebounce = new Map();
const MAX_SNAP_DEBOUNCE = 64;

export function clearSnapshotDebounce(sub) {
  if (sub) snapshotDebounce.delete(sub);
  else snapshotDebounce.clear();
}

export function buildUserPatternsMap(sub, preloaded = null) {
  const holdings = preloaded?.port?.holdings || store.getHoldingLightRows(sub);
  const wlItems = preloaded?.wl?.items || store.getWatchlistLightRows(sub);
  const heldMktBySym = new Map();
  for (const h of holdings) {
    if (!h?.sym) continue;
    heldMktBySym.set(String(h.sym).toUpperCase(), isUsHolding(h) ? 'US' : 'IN');
  }
  const wlMktByBare = new Map();
  for (const w of wlItems) {
    if (!w?.sym) continue;
    const mkt = isUsHolding(w) ? 'US' : 'IN';
    const bare = String(w.sym).trim().toUpperCase().replace(/\.(?:US|IN|NS|BO)$/i, '');
    const prev = wlMktByBare.get(bare);
    wlMktByBare.set(bare, prev && prev !== mkt ? 'BOTH' : mkt);
  }

  const charts = store.getAllCharts(sub);
  const taggedExists = new Set(
    charts.map((c) => String(c.sym || '').toUpperCase()).filter((s) => /\.(?:US|IN)$/.test(s))
  );
  // Process bare rows before tagged (.US/.IN) rows so newer tagged rows authoritatively override or clear stale bare patterns
  const orderedCharts = [...charts].sort((a, b) => {
    const aTag = /\.(?:US|IN)$/i.test(String(a.sym || '')) ? 1 : 0;
    const bTag = /\.(?:US|IN)$/i.test(String(b.sym || '')) ? 1 : 0;
    return aTag - bTag;
  });
  const data = Object.create(null);
  for (const { sym, market, series } of orderedCharts) {
    const symU = String(sym || '').toUpperCase();
    const isTagged = /\.(?:US|IN)$/i.test(symU);
    const bare = symU.replace(/\.(?:US|IN)$/i, '');
    let ownerMkt = market === 'US' || market === 'IN' ? market : '';
    if (!ownerMkt) {
      if (/\.US$/i.test(symU)) ownerMkt = 'US';
      else if (/\.IN$/i.test(symU)) ownerMkt = 'IN';
      else if (heldMktBySym.has(symU)) ownerMkt = heldMktBySym.get(symU);
      else if (wlMktByBare.get(bare) === 'US' || wlMktByBare.get(bare) === 'IN') ownerMkt = wlMktByBare.get(bare);
      else if (wlMktByBare.get(bare) === 'BOTH') {
        if (taggedExists.has(`${bare}.IN`) && !taggedExists.has(`${bare}.US`)) ownerMkt = 'US';
        else if (taggedExists.has(`${bare}.US`) && !taggedExists.has(`${bare}.IN`)) ownerMkt = 'IN';
        else continue;
      } else ownerMkt = 'IN';
    }
    const canonKey = `${ownerMkt}:${bare}`;
    const patterns = detectChartPatterns(series);
    if (!patterns.length) {
      if (isTagged) {
        delete data[canonKey];
      }
      continue;
    }
    // Store canonical MKT:BARE keys only (~50% wire reduction; all consumers use lookupPatternsEntry)
    data[canonKey] = { patterns, spark: downsampleCloses(series, 42) };
  }
  return data;
}

export async function handlePortfolioRoutes(req, res, url, { sub }) {
  const p = url.pathname;

  if (req.method === 'GET' && p === '/api/portfolio') {
    const todayIst = store.getIstDay();
    const prevSnap = snapshotDebounce.get(sub);
    const snapAlreadyRecordedToday = Boolean(prevSnap && prevSnap.day === todayIst && prevSnap.dbVer === store.getDbVersionToken());
    if (snapAlreadyRecordedToday) {
      return sendVersionedJson(req, res, {
        cacheKey: `portfolio|${sub}|${todayIst}`,
        etagSeed: `portfolio|${sub}|${todayIst}`,
        compute: () => store.getPortfolio(sub),
      });
    }
    const port = store.getPortfolio(sub);
    if (port?.holdings?.length) {
      try {
        const snapSig = `${todayIst}|${port.asOf || ''}|${port.summary?.invested || 0}|${port.summary?.current || 0}|${port.summary?.pnl || 0}|${port.summary?.dayChg || 0}`;
        const prev = snapshotDebounce.get(sub);
        if (!prev || prev.sig !== snapSig) {
          const { inCur, usCur } = computeMarketSplit(port.holdings);
          store.upsertPortfolioSnapshot(sub, {
            invested: port.summary?.invested || 0,
            current: port.summary?.current || 0,
            pnl: port.summary?.pnl || 0,
            dayChg: port.summary?.dayChg || 0,
            inCurrent: inCur,
            usCurrent: usCur,
            usdInr: resolveFxRate(port),
          });
          if (snapshotDebounce.size >= MAX_SNAP_DEBOUNCE) {
            snapshotDebounce.delete(snapshotDebounce.keys().next().value);
          }
          snapshotDebounce.set(sub, { sig: snapSig, day: todayIst, dbVer: store.getDbVersionToken(), ts: Date.now() });
        } else {
          prev.day = todayIst;
          prev.dbVer = store.getDbVersionToken();
        }
      } catch {}
    }
    return sendVersionedJson(req, res, {
      cacheKey: `portfolio|${sub}|${todayIst}`,
      etagSeed: `portfolio|${sub}|${todayIst}`,
      compute: () => port,
    });
  }

  if (req.method === 'GET' && p === '/api/losers') {
    return sendVersionedJson(req, res, {
      cacheKey: `losers|${sub}`,
      compute: () => store.getLosers(sub),
    });
  }

  if (req.method === 'GET' && p === '/api/chart') {
    if (!checkRateLimit(`chart:${sub}`, 120)) return sendJson(res, { ok: false, error: 'Rate limit exceeded' }, 429);
    const sym = sanitizeSym(url.searchParams.get('sym') || '');
    if (!sym) return sendJson(res, []);
    const rawMarket = String(url.searchParams.get('market') || '').trim().toUpperCase();
    if (rawMarket && rawMarket !== 'IN' && rawMarket !== 'US') return sendJson(res, []);
    const market = /\.US$/i.test(sym)
      ? 'US'
      : (/\.(?:IN|NS|BO)$/i.test(sym) ? 'IN' : (rawMarket === 'US' || rawMarket === 'IN' ? rawMarket : ''));
    const bareSym = sym.replace(/\.(?:US|IN|NS|BO)$/i, '');

    return sendVersionedJson(req, res, {
      cacheKey: `chart|${sub}|${sym}|${market}`,
      compute: () => {
        if (market !== 'US' && market !== 'IN') {
          const direct = store.getChart(sub, sym);
          if (direct.length) return direct;
          const inChart = store.getIndexChart(bareSym);
          if (inChart.length) return inChart;
          return store.getUsIndexChart(bareSym, resolveFxRate(store.getPortfolioMeta(sub)));
        }

        const holdings = store.getHoldingLightRows(sub);
        const wlItems = store.getWatchlistLightRows(sub);
        const userChart = store.resolveUserChartForMarket(sub, bareSym, market, {
          holdings,
          wlItems,
        });
        if (userChart.length) return userChart;
        if (market === 'US') {
          return store.getUsIndexChart(bareSym, resolveFxRate(store.getPortfolioMeta(sub)));
        }
        return store.getIndexChart(bareSym);
      },
    });
  }

  if (req.method === 'GET' && p === '/api/patterns') {
    const force = url.searchParams.get('refresh') === '1';
    const dbVer = store.getDbVersionToken();
    const cached = patternsCache.get(sub);
    if (!force && cached && cached.dbVer === dbVer) {
      const etagSeed = cached.etagSeed || `pat|${sub}|${dbVer}`;
      if (trySendNotModified(req, res, etagSeed)) return true;
      res.statusCode = 200;
      res.end(cached.jsonStr || JSON.stringify(cached.data));
      return true;
    }
    if (!checkRateLimit(`pat:${sub}`, 10)) {
      return sendJson(res, { ok: false, error: 'Too many pattern refresh requests. Please wait a minute.' }, 429);
    }
    const data = buildUserPatternsMap(sub);
    const jsonStr = JSON.stringify(data);
    const etagSeed = `pat|${sub}|${dbVer}`;
    prunePatternsCache();
    patternsCache.set(sub, { ts: Date.now(), dbVer, data, jsonStr, etagSeed });
    if (trySendNotModified(req, res, etagSeed)) return true;
    res.statusCode = 200;
    res.end(jsonStr);
    return true;
  }

  if (req.method === 'GET' && p === '/api/state') {
    return sendVersionedJson(req, res, {
      cacheKey: `state|${sub}`,
      compute: () => store.getState(sub),
    });
  }

  if (req.method === 'PUT' && p === '/api/state') {
    if (!checkRateLimit(`state:${sub}`, 60)) {
      return sendJson(res, { ok: false, error: 'Rate limit exceeded' }, 429);
    }
    const body = await readBody(req, 512 * 1024).catch(() => null);
    if (!isPlainObject(body)) {
      return sendJson(res, { ok: false, error: 'Invalid JSON body' }, 400);
    }
    const hasCustomSLs = body.customSLs !== undefined;
    const hasNotes = body.notes !== undefined;
    const hasIpoStubs = body.ipoStubs !== undefined;
    const hasQueue = body.queue !== undefined;
    if (!hasCustomSLs && !hasNotes && !hasIpoStubs && !hasQueue) {
      return sendJson(res, { ok: false, error: 'At least one state field (customSLs, notes, ipoStubs, queue) is required' }, 400);
    }
    if (hasCustomSLs && !isPlainObject(body.customSLs)) {
      return sendJson(res, { ok: false, error: 'customSLs must be an object' }, 400);
    }
    if (hasNotes && !isPlainObject(body.notes)) {
      return sendJson(res, { ok: false, error: 'notes must be an object' }, 400);
    }
    if (hasIpoStubs && !Array.isArray(body.ipoStubs)) {
      return sendJson(res, { ok: false, error: 'ipoStubs must be an array' }, 400);
    }
    if (hasQueue && !Array.isArray(body.queue)) {
      return sendJson(res, { ok: false, error: 'queue must be an array' }, 400);
    }
    const needsMerge = !hasCustomSLs || !hasNotes || !hasIpoStubs || !hasQueue;
    const existing = needsMerge ? store.getState(sub) : null;
    const payload = existing
      ? {
          customSLs: hasCustomSLs ? body.customSLs : existing.customSLs,
          notes: hasNotes ? body.notes : existing.notes,
          ipoStubs: hasIpoStubs ? body.ipoStubs : existing.ipoStubs,
          queue: hasQueue ? body.queue : existing.queue,
        }
      : body;
    return sendJson(res, store.saveState(sub, payload));
  }

  if (req.method === 'GET' && p === '/api/instruments/search') {
    if (!checkRateLimit(`inst:${sub}`, 120)) return sendJson(res, { ok: false, error: 'Rate limit exceeded' }, 429);
    const q = url.searchParams.get('q') || '';
    const limStr = url.searchParams.get('limit');
    const rawLim = limStr != null && limStr !== '' ? Number(limStr) : NaN;
    const limit = Math.min(20, Math.max(1, Number.isFinite(rawLim) && rawLim >= 1 ? Math.floor(rawLim) : 10));
    const includeUs = url.searchParams.get('includeUs') === '1' || url.searchParams.get('includeUs') === 'true';
    return sendJson(res, store.searchInstruments(q, limit, { includeUs }));
  }

  return false;
}
