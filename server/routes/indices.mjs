import * as store from '../../db.mjs';
import { optNum } from '../../src/utils/safePrimitives.js';
import { isUsHolding, resolveFxRate } from '../config.mjs';
import { checkRateLimit, readBody, sanitizeSym } from '../security.mjs';
import { isPlainObject, sendJson, sendRawJson, trySendNotModified } from '../utils/http.mjs';
import { sendVersionedJson } from '../utils/responseCache.mjs';
import {
  buildUniverseSummary,
  niftyRefresher,
  sendStockWithPatterns,
  triggerNiftyPriceRefreshAsync,
  triggerUsPriceRefreshAsync,
  usRefresher,
} from '../utils/indexRefresher.mjs';
import {
  computePortfolioXray,
  computeSectorRotation,
  computeUpgradeIdeas,
  runNiftyBacktest,
  scanNiftyPatternsAndBreakouts,
} from '../utils/niftyAnalytics.mjs';
import {
  SCREENER_FIELDS,
  VALID_OPS,
  VALID_STR_OPS,
  VALID_SCREENER_UNIVERSES,
  computeMarketBreadth,
  parseScreenerExpression,
  runCustomScreener,
} from '../utils/marketLabs.mjs';
import { deliverNotificationText } from '../utils/channelDelivery.mjs';

export {
  triggerNiftyPriceRefreshAsync,
  triggerUsPriceRefreshAsync,
};

let breadthCache = { key: '', at: 0, payload: null };
const compactJsonCache = new Map();
const MAX_COMPACT_CACHE = 16;

function canonicalStamp() {
  try {
    return store.getCanonicalStats()?.updatedAt || '';
  } catch {
    return '';
  }
}

function benchmarkStamp(market) {
  try {
    const rows = store.getIndexBenchmarks(market) || [];
    let latest = '';
    for (const r of rows) {
      const ts = String(r?.updatedAt || r?.asOf || '');
      if (ts > latest) latest = ts;
    }
    return latest;
  } catch {
    return '';
  }
}

function getCachedCompactJson(key, buildObj) {
  const versionedKey = `${store.getDbVersionToken()}|${key}`;
  const hit = compactJsonCache.get(versionedKey);
  if (hit) return hit;
  const serialized = JSON.stringify(buildObj());
  if (compactJsonCache.size >= MAX_COMPACT_CACHE) {
    compactJsonCache.delete(compactJsonCache.keys().next().value);
  }
  compactJsonCache.set(versionedKey, serialized);
  return serialized;
}

const VALID_INDICES = new Set(['NIFTY50', 'NIFTY100', 'NIFTY500']);
const VALID_US_INDICES = new Set(['NASDAQ100', 'SP500', 'ALL']);

export async function handleIndicesRoutes(req, res, url, { session, sub }) {
  const p = url.pathname;
  if (!p.startsWith('/api/indices')) return false;

  // --- India Nifty 50 / 100 / 500 ---
  if (req.method === 'GET' && p === '/api/indices') {
    if (!checkRateLimit(`idxget:${sub}`, 60)) return sendJson(res, { ok: false, error: 'Rate limit exceeded' }, 429);
    const rawIdxParam = url.searchParams.get('index');
    const rawIdx = String(rawIdxParam || '').toUpperCase().trim();
    if (rawIdx && !VALID_INDICES.has(rawIdx)) {
      return sendJson(res, { ok: false, error: 'index must be one of NIFTY50, NIFTY100, NIFTY500' }, 400);
    }
    const index = rawIdx || 'NIFTY50';
    const fieldsParam = String(url.searchParams.get('fields') || '').toLowerCase();
    const compact = fieldsParam === 'compact';
    const overviewOnly = fieldsParam === 'overview';
    const status = store.getIndexStatus();
    const cStamp = canonicalStamp();
    const dbVer = store.getDbVersionToken();
    const statusSig = `${index}|${status.total}|${status.updatedAt || ''}|${status.pricesUpdatedAt || ''}|${cStamp}`;

    if (compact) {
      if (trySendNotModified(req, res, `in-compact|${dbVer}|${statusSig}`)) return true;
      const jsonStr = getCachedCompactJson(`in|${statusSig}`, () => ({
        ok: true,
        index,
        items: store.getIndexStocks(index).map((s) => ({
          sym: s.sym,
          name: s.name,
          exch: s.exch,
          market: 'IN',
          sector: s.sector,
          ltp: s.ltp,
          dayPct: s.dayPct,
          score: s.score,
          signal: s.signal,
          mcapCr: s.mcapCr,
          inNifty50: s.inNifty50,
          inNifty100: s.inNifty100,
          inNifty500: s.inNifty500,
        })),
      }));
      return sendRawJson(res, jsonStr);
    }

    const holdings = store.getHoldingLightRows(sub);
    const wlRows = store.getWatchlistLightRows(sub);
    const holdingBySym = new Map();
    const hSigParts = [];
    for (const h of holdings) {
      if (isUsHolding(h)) continue;
      const bare = String(h.sym || '').trim().toUpperCase().replace(/\.(?:IN|NS|BO)$/i, '');
      if (!bare) continue;
      holdingBySym.set(bare, h);
      hSigParts.push(`${bare}:${h.qty}:${h.pnlPct}`);
    }
    const wlSet = new Set();
    const wSigParts = [];
    for (const w of wlRows) {
      if (isUsHolding(w)) continue;
      const bare = String(w.sym || '').trim().toUpperCase().replace(/\.(?:IN|NS|BO)$/i, '');
      if (!bare) continue;
      wlSet.add(bare);
      wSigParts.push(bare);
    }
    const refreshing = niftyRefresher.isRefreshing();
    const etagSeed = `in|${sub}|${fieldsParam}|${statusSig}|${benchmarkStamp('IN')}|${refreshing ? 1 : 0}|h:${hSigParts.join(',')}|w:${wSigParts.join(',')}`;
    return sendVersionedJson(req, res, {
      cacheKey: etagSeed,
      etagSeed,
      compute: () => {
        const rawItems = store.getIndexStocks(index);
        const benchmarks = store.getIndexBenchmarks('IN');
        const { items, sectors, summary } = buildUniverseSummary(rawItems, holdingBySym, wlSet, {
          cacheKey: `in|${statusSig}`,
          overviewOnly,
        });
        return {
          ok: true,
          index,
          benchmarks,
          status,
          refreshing,
          sectors,
          summary,
          items,
        };
      },
    });
  }

  if (req.method === 'GET' && p === '/api/indices/stock') {
    if (!checkRateLimit(`idxst:${sub}`, 60)) return sendJson(res, { ok: false, error: 'Rate limit exceeded' }, 429);
    const rawSym = sanitizeSym(url.searchParams.get('sym') || '');
    const sym = rawSym.replace(/\.(?:IN|NS|BO)$/i, '');
    if (!sym) return sendJson(res, { ok: false, error: 'Valid symbol required' }, 400);
    return sendStockWithPatterns(res, store.getIndexStockBySym(sym), 'Symbol not found in Nifty indices');
  }

  if (req.method === 'POST' && p === '/api/indices/refresh') {
    return niftyRefresher.handleRefreshPost(req, res, { session, sub });
  }

  // --- US Nasdaq 100 / S&P 500 ---
  if (req.method === 'GET' && p === '/api/indices/us') {
    if (!checkRateLimit(`usidxget:${sub}`, 60)) return sendJson(res, { ok: false, error: 'Rate limit exceeded' }, 429);
    const rawIdxParam = url.searchParams.get('index');
    const rawIdx = String(rawIdxParam || '').toUpperCase().trim();
    if (rawIdx && !VALID_US_INDICES.has(rawIdx)) {
      return sendJson(res, { ok: false, error: 'index must be one of NASDAQ100, SP500, ALL' }, 400);
    }
    const index = rawIdx || 'NASDAQ100';
    const fieldsParam = String(url.searchParams.get('fields') || '').toLowerCase();
    const compact = fieldsParam === 'compact';
    const overviewOnly = fieldsParam === 'overview';
    const portMeta = store.getPortfolioMeta(sub);
    const fxRate = resolveFxRate(portMeta);
    const status = store.getUsIndexStatus();
    const cStamp = canonicalStamp();
    const dbVer = store.getDbVersionToken();
    const statusSig = `${index}|${fxRate.toFixed(4)}|${status.total}|${status.updatedAt || ''}|${status.pricesUpdatedAt || ''}|${cStamp}`;

    if (compact) {
      if (trySendNotModified(req, res, `us-compact|${dbVer}|${statusSig}`)) return true;
      const jsonStr = getCachedCompactJson(`us|${statusSig}`, () => ({
        ok: true,
        index,
        fxRate,
        items: store.getUsIndexStocks(index, fxRate).map((s) => ({
          sym: s.sym,
          name: s.name,
          exch: s.exch,
          market: 'US',
          sector: s.sector,
          ltp: s.ltp,
          ltpUsd: s.ltpUsd,
          dayPct: s.dayPct,
          score: s.score,
          signal: s.signal,
          mcapCr: s.mcapCr,
          mcapUsd: s.mcapUsd,
          inNasdaq100: s.inNasdaq100,
          inSp500: s.inSp500,
        })),
      }));
      return sendRawJson(res, jsonStr);
    }

    const stripUs = (sym) => String(sym || '').replace(/\.US$/i, '');
    const holdings = store.getHoldingLightRows(sub);
    const wlRows = store.getWatchlistLightRows(sub);
    const holdingBySym = new Map();
    const hSigParts = [];
    for (const h of holdings) {
      if (!isUsHolding(h)) continue;
      const bare = stripUs(h.sym);
      holdingBySym.set(bare, h);
      hSigParts.push(`${bare}:${h.qty}:${h.pnlPct}`);
    }
    const wlSet = new Set();
    const wSigParts = [];
    for (const w of wlRows) {
      if (!isUsHolding(w)) continue;
      const bare = stripUs(w.sym);
      wlSet.add(bare);
      wSigParts.push(bare);
    }
    const refreshing = usRefresher.isRefreshing();
    const etagSeed = `us|${sub}|${fieldsParam}|${statusSig}|${benchmarkStamp('US')}|${refreshing ? 1 : 0}|h:${hSigParts.join(',')}|w:${wSigParts.join(',')}`;
    return sendVersionedJson(req, res, {
      cacheKey: etagSeed,
      etagSeed,
      compute: () => {
        const rawItems = store.getUsIndexStocks(index, fxRate);
        const benchmarks = store.getIndexBenchmarks('US');
        const { items, sectors, summary } = buildUniverseSummary(rawItems, holdingBySym, wlSet, {
          cacheKey: `us|${statusSig}`,
          overviewOnly,
        });
        return {
          ok: true,
          index,
          fxRate,
          benchmarks,
          status,
          refreshing,
          sectors,
          summary,
          items,
        };
      },
    });
  }

  if (req.method === 'GET' && p === '/api/indices/us/stock') {
    if (!checkRateLimit(`usidxst:${sub}`, 60)) return sendJson(res, { ok: false, error: 'Rate limit exceeded' }, 429);
    const sym = sanitizeSym(url.searchParams.get('sym') || '');
    if (!sym) return sendJson(res, { ok: false, error: 'Valid symbol required' }, 400);
    const fxRate = resolveFxRate(store.getPortfolioMeta(sub));
    return sendStockWithPatterns(res, store.getUsIndexStockBySym(sym, fxRate), 'Symbol not found in US indices');
  }

  if (req.method === 'POST' && p === '/api/indices/us/refresh') {
    return usRefresher.handleRefreshPost(req, res, { session, sub });
  }

  // --- Portfolio vs Nifty Benchmark X-Ray ---
  if (req.method === 'GET' && p === '/api/indices/xray') {
    if (!checkRateLimit(`xray:${sub}`, 30)) return sendJson(res, { ok: false, error: 'Rate limit exceeded' }, 429);
    return sendVersionedJson(req, res, {
      cacheKey: `xray|${sub}`,
      compute: () => ({ ok: true, ...computePortfolioXray(sub) }),
    });
  }

  // --- Nifty 500 Pattern & Breakout Scanner ---
  if (req.method === 'GET' && p === '/api/indices/scanner') {
    if (!checkRateLimit(`scan:${sub}`, 30)) return sendJson(res, { ok: false, error: 'Rate limit exceeded' }, 429);
    const rawIdx = String(url.searchParams.get('index') || '').toUpperCase().trim();
    if (rawIdx && !VALID_INDICES.has(rawIdx)) {
      return sendJson(res, { ok: false, error: 'index must be one of NIFTY50, NIFTY100, NIFTY500' }, 400);
    }
    const index = rawIdx || 'NIFTY500';
    const minScore = url.searchParams.get('minScore');
    const minRoe = url.searchParams.get('minRoe');
    const maxPe = url.searchParams.get('maxPe');
    for (const [k, v] of [['minScore', minScore], ['minRoe', minRoe], ['maxPe', maxPe]]) {
      if (v !== null && v.trim() !== '' && optNum(v) == null) {
        return sendJson(res, { ok: false, error: `${k} must be a valid number` }, 400);
      }
    }
    const setup = url.searchParams.get('setup') || 'ALL';
    const pattern = url.searchParams.get('pattern') || 'ALL';
    const bias = url.searchParams.get('bias') || 'ALL';
    const st = store.getIndexStatus();
    const scanEtag = `scan|${st.total}|${st.updatedAt || ''}|${st.pricesUpdatedAt || ''}|${canonicalStamp()}|${index}|${minScore || ''}|${minRoe || ''}|${maxPe || ''}|${setup}|${pattern}|${bias}`;
    return sendVersionedJson(req, res, {
      cacheKey: scanEtag,
      etagSeed: scanEtag,
      compute: () => ({
        ok: true,
        ...scanNiftyPatternsAndBreakouts({ index, minScore, minRoe, maxPe, setup, pattern, bias }),
      }),
    });
  }

  // --- Same-Sector Nifty 500 Upgrade Ideas ---
  if (req.method === 'GET' && p === '/api/indices/upgrades') {
    if (!checkRateLimit(`upg:${sub}`, 30)) return sendJson(res, { ok: false, error: 'Rate limit exceeded' }, 429);
    return sendVersionedJson(req, res, {
      cacheKey: `upgrades|${sub}`,
      compute: () => ({ ok: true, ...computeUpgradeIdeas(sub) }),
    });
  }

  // --- Sector Rotation Graph (RRG) ---
  if (req.method === 'GET' && p === '/api/indices/rotation') {
    if (!checkRateLimit(`rrg:${sub}`, 30)) return sendJson(res, { ok: false, error: 'Rate limit exceeded' }, 429);
    return sendVersionedJson(req, res, {
      cacheKey: `rotation|${sub}`,
      compute: () => ({ ok: true, ...computeSectorRotation(sub) }),
    });
  }

  // --- Multi-Factor Screener & 1Y Backtester ---
  if (req.method === 'POST' && p === '/api/indices/backtest') {
    if (!checkRateLimit(`bt:${sub}`, 20)) return sendJson(res, { ok: false, error: 'Too many backtest runs. Please wait a minute.' }, 429);
    const body = await readBody(req, 16 * 1024).catch(() => null);
    if (!isPlainObject(body)) return sendJson(res, { ok: false, error: 'Invalid JSON body' }, 400);
    if (body.aboveSma200 !== undefined && typeof body.aboveSma200 !== 'boolean') {
      return sendJson(res, { ok: false, error: 'aboveSma200 must be a boolean' }, 400);
    }
    if (body.index !== undefined && body.index !== null && body.index !== '') {
      const idxU = typeof body.index === 'string' ? body.index.toUpperCase().trim() : '';
      if (!VALID_INDICES.has(idxU)) {
        return sendJson(res, { ok: false, error: 'index must be one of NIFTY50, NIFTY100, NIFTY500' }, 400);
      }
    }
    if (body.rankBy !== undefined && body.rankBy !== null && body.rankBy !== '') {
      if (typeof body.rankBy !== 'string' || !['score', 'roe', 'mcap', 'ret1y'].includes(body.rankBy)) {
        return sendJson(res, { ok: false, error: 'rankBy must be one of score, roe, mcap, ret1y' }, 400);
      }
    }
    if (body.rebalance !== undefined && body.rebalance !== null && body.rebalance !== '') {
      if (typeof body.rebalance !== 'string' || !['hold', 'monthly', 'quarterly'].includes(body.rebalance)) {
        return sendJson(res, { ok: false, error: 'rebalance must be one of hold, monthly, quarterly' }, 400);
      }
    }
    if (body.sector !== undefined && body.sector !== null && typeof body.sector !== 'string') {
      return sendJson(res, { ok: false, error: 'sector must be a string' }, 400);
    }
    for (const nk of ['minScore', 'minRoe', 'maxPe', 'maxDe', 'minOpm', 'minRevGrowth', 'rsiMin', 'rsiMax', 'topN']) {
      const v = body[nk];
      if (v !== undefined && v !== null && !(typeof v === 'string' && v.trim() === '') && optNum(v) == null) {
        return sendJson(res, { ok: false, error: `${nk} must be a valid number` }, 400);
      }
    }
    return sendJson(res, { ok: true, ...runNiftyBacktest(body) });
  }

  // --- Market Breadth & Regime Dashboard (India Nifty 500 + US Internals) ---
  if (req.method === 'GET' && p === '/api/indices/breadth') {
    if (!checkRateLimit(`br:${sub}`, 40)) return sendJson(res, { ok: false, error: 'Rate limit exceeded' }, 429);
    const inStatus = store.getIndexStatus();
    const usStatus = store.getUsIndexStatus();
    const fxRate = resolveFxRate(store.getPortfolioMeta(sub));
    const dbVer = store.getDbVersionToken();
    const etagKey = [
      inStatus?.pricesUpdatedAt || '',
      inStatus?.updatedAt || '',
      inStatus?.total || 0,
      usStatus?.pricesUpdatedAt || '',
      usStatus?.updatedAt || '',
      usStatus?.total || 0,
      canonicalStamp(),
      benchmarkStamp('IN'),
      benchmarkStamp('US'),
      fxRate.toFixed(4),
    ].join('|');
    const cacheKey = `${dbVer}|${etagKey}`;
    if (trySendNotModified(req, res, `breadth|${cacheKey}`)) return true;
    if (breadthCache.payload && breadthCache.key === cacheKey && Date.now() - breadthCache.at < 5 * 60_000) {
      return sendJson(res, { ok: true, cached: true, ...breadthCache.payload });
    }
    const in500 = store.getIndexStocks('NIFTY500');
    const in50 = in500.filter((s) => s.inNifty50);
    const usAll = store.getUsIndexStocks('ALL', fxRate);
    const usN100 = usAll.filter((s) => s.inNasdaq100);
    const payload = {
      fxRate,
      updatedAt: inStatus?.pricesUpdatedAt || usStatus?.pricesUpdatedAt || new Date().toISOString(),
      india500: computeMarketBreadth(in500, { universe: 'NIFTY500', benchmarks: store.getIndexBenchmarks('IN') }),
      india50: computeMarketBreadth(in50, { universe: 'NIFTY50', benchmarks: store.getIndexBenchmarks('IN') }),
      usAll: computeMarketBreadth(usAll, { universe: 'US_ALL', benchmarks: store.getIndexBenchmarks('US') }),
      usNasdaq100: computeMarketBreadth(usN100, { universe: 'NASDAQ100', benchmarks: store.getIndexBenchmarks('US') }),
    };
    breadthCache = { key: cacheKey, at: Date.now(), payload };
    return sendJson(res, { ok: true, cached: false, ...payload });
  }

  // --- Custom Multi-Factor Stock Screener (1,018 IN + US stocks) ---
  if (req.method === 'POST' && p === '/api/indices/screener') {
    if (!checkRateLimit(`scr:${sub}`, 40)) return sendJson(res, { ok: false, error: 'Rate limit exceeded' }, 429);
    const body = await readBody(req, 24 * 1024).catch(() => null);
    if (!isPlainObject(body)) return sendJson(res, { ok: false, error: 'Invalid JSON body' }, 400);
    if (body.universe !== undefined && body.universe !== null && typeof body.universe !== 'string') {
      return sendJson(res, { ok: false, error: 'Unsupported screener universe' }, 400);
    }
    const rawUni = String(body.universe || 'ALL').toUpperCase().trim() || 'ALL';
    if (!VALID_SCREENER_UNIVERSES.has(rawUni)) {
      return sendJson(res, { ok: false, error: 'Unsupported screener universe' }, 400);
    }
    const universe = rawUni;
    const portMeta = store.getPortfolioMeta(sub);
    const holdings = store.getHoldingLightRows(sub);
    const wlRows = store.getWatchlistLightRows(sub);
    const fxRate = resolveFxRate(portMeta);
    const normKey = (item) => {
      const us = isUsHolding(item);
      const sym = String(item?.sym || '').trim().toUpperCase().replace(/\.(?:US|IN|NS|BO)$/i, '');
      return `${us ? 'US' : 'IN'}:${sym}`;
    };
    const heldSet = new Set(holdings.map(normKey));
    const wlSet = new Set(wlRows.map(normKey));

    if (body.rules !== undefined && body.rules !== null && !Array.isArray(body.rules)) {
      return sendJson(res, { ok: false, error: 'rules must be an array' }, 400);
    }
    if (body.expression !== undefined && body.expression !== null && typeof body.expression !== 'string') {
      return sendJson(res, { ok: false, error: 'expression must be a string' }, 400);
    }
    if (body.notify !== undefined && typeof body.notify !== 'boolean') {
      return sendJson(res, { ok: false, error: 'notify must be a boolean' }, 400);
    }
    if (body.sortBy !== undefined && body.sortBy !== null && body.sortBy !== '') {
      if (typeof body.sortBy !== 'string' || !Object.hasOwn(SCREENER_FIELDS, body.sortBy)) {
        return sendJson(res, { ok: false, error: 'Unsupported sortBy field' }, 400);
      }
    }
    if (body.sortDir !== undefined && body.sortDir !== null && body.sortDir !== '') {
      if (body.sortDir !== 'asc' && body.sortDir !== 'desc') {
        return sendJson(res, { ok: false, error: 'sortDir must be asc or desc' }, 400);
      }
    }
    let rules = Array.isArray(body.rules) ? body.rules.slice(0, 20) : [];
    for (const r of rules) {
      if (!isPlainObject(r) || typeof r.field !== 'string' || !Object.hasOwn(SCREENER_FIELDS, r.field) || typeof r.op !== 'string' || !VALID_OPS.has(r.op)) {
        return sendJson(res, { ok: false, error: 'Each screener rule must specify a valid field and operator' }, 400);
      }
      const spec = SCREENER_FIELDS[r.field];
      if (spec.type === 'num') {
        if (r.op === 'contains' || optNum(r.value) == null) {
          return sendJson(res, { ok: false, error: `Numeric rule "${r.field}" requires a numeric operator and value` }, 400);
        }
      } else if (!VALID_STR_OPS.has(r.op) || typeof r.value !== 'string' || !r.value.trim()) {
        return sendJson(res, { ok: false, error: `Text rule "${r.field}" requires ==, !=, or contains with a non-empty string` }, 400);
      }
    }
    if (typeof body.expression === 'string' && body.expression.trim()) {
      if (body.expression.length > 500) {
        return sendJson(res, { ok: false, error: 'Expression too long (max 500 chars)' }, 400);
      }
      const parsed = parseScreenerExpression(body.expression);
      if (parsed.error) return sendJson(res, { ok: false, error: parsed.error }, 400);
      rules = [...rules, ...parsed.rules].slice(0, 20);
    }

    const pool = [];
    if (universe === 'ALL' || universe === 'IN' || universe === 'NIFTY500' || universe === 'NIFTY100' || universe === 'NIFTY50') {
      const idx = universe === 'NIFTY50' || universe === 'NIFTY100' ? universe : 'NIFTY500';
      for (const s of store.getIndexStocks(idx)) {
        pool.push({ ...s, market: 'IN', inPortfolio: heldSet.has(`IN:${s.sym}`), inWatchlist: wlSet.has(`IN:${s.sym}`) });
      }
    }
    if (universe === 'ALL' || universe === 'US' || universe === 'NASDAQ100' || universe === 'SP500') {
      const idx = universe === 'NASDAQ100' || universe === 'SP500' ? universe : 'ALL';
      for (const s of store.getUsIndexStocks(idx, fxRate)) {
        pool.push({ ...s, market: 'US', inPortfolio: heldSet.has(`US:${s.sym}`), inWatchlist: wlSet.has(`US:${s.sym}`) });
      }
    }

    const rawLimit = optNum(body.limit);
    const resData = runCustomScreener(pool, rules, {
      sortBy: String(body.sortBy || 'score'),
      sortDir: body.sortDir === 'asc' ? 'asc' : 'desc',
      limit: rawLimit != null && rawLimit > 0 ? rawLimit : 100,
    });

    let delivered = null;
    let notifyStatus = null;
    if (body.notify === true) {
      if (resData.rulesApplied.length === 0) {
        return sendJson(res, { ok: false, error: 'At least one valid rule or expression is required to send screener notifications' }, 400);
      }
      if (resData.matchedCount === 0) {
        notifyStatus = 'no_matches';
      } else {
        const screenName = (typeof body.name === 'string' ? body.name : '').trim().slice(0, 60) || 'Custom Screen';
        const topSyms = resData.items.slice(0, 10).map((s) => `${s.sym} (${s.score ?? '-'}/100)`).join(', ');
        delivered = await deliverNotificationText(
          sub,
          'screener',
          `Meridian Screener "${screenName}": ${resData.matchedCount} match(es) across ${resData.totalScanned} stocks\nTop: ${topSyms}`
        );
        if (!Array.isArray(delivered) || delivered.length === 0) {
          notifyStatus = 'no_channels';
        } else if (delivered.some((r) => /:\s*sent$/i.test(String(r)))) {
          notifyStatus = 'sent';
        } else {
          notifyStatus = 'failed';
        }
      }
    }

    return sendJson(res, {
      ok: true,
      fxRate,
      universe,
      ...resData,
      delivered,
      ...(notifyStatus ? { notifyStatus } : {}),
    });
  }

  return false;
}
