import { db, getDbVersionToken, parseJsonSafe } from './connection.mjs';
import { getCanonicalInstrumentMapRef, hydrateWithCanonical } from './canonical.mjs';
import { cleanSym, safeFxRate, scaleTechPrices } from './helpers.mjs';
import { optNum } from '../src/utils/safePrimitives.js';

function cloneIndexStock(st) {
  if (!st || typeof st !== 'object') return st;
  const fund = st.fundamentals && typeof st.fundamentals === 'object' ? { ...st.fundamentals } : {};
  if (fund._typed && typeof fund._typed === 'object') {
    const tOut = {};
    for (const [k, v] of Object.entries(fund._typed)) {
      tOut[k] = Array.isArray(v) ? [...v] : (v && typeof v === 'object' ? { ...v } : v);
    }
    fund._typed = tOut;
  }
  const tech = st.tech && typeof st.tech === 'object' ? { ...st.tech } : {};
  if (tech.techSub && typeof tech.techSub === 'object') tech.techSub = { ...tech.techSub };
  let scoreBreakdown = st.scoreBreakdown;
  if (scoreBreakdown && typeof scoreBreakdown === 'object') {
    scoreBreakdown = {
      ...scoreBreakdown,
      ...(scoreBreakdown.fundamental && typeof scoreBreakdown.fundamental === 'object' ? { fundamental: { ...scoreBreakdown.fundamental } } : {}),
      ...(scoreBreakdown.technical && typeof scoreBreakdown.technical === 'object' ? { technical: { ...scoreBreakdown.technical } } : {}),
    };
  }
  const indicatorMeta = st.indicatorMeta && typeof st.indicatorMeta === 'object'
    ? { ...st.indicatorMeta, qualityFlags: Array.isArray(st.indicatorMeta.qualityFlags) ? [...st.indicatorMeta.qualityFlags] : [] }
    : st.indicatorMeta;
  return {
    ...st,
    fundamentals: fund,
    tech,
    scoreBreakdown,
    ...(Array.isArray(st.patterns) ? { patterns: st.patterns.map((p) => (p && typeof p === 'object' ? { ...p } : p)) } : {}),
    ...(indicatorMeta !== undefined ? { indicatorMeta } : {}),
  };
}

const BENCHMARK_ORDER = { NIFTY50: 1, NIFTY100: 2, NIFTY500: 3, NASDAQ100: 4, SP500: 5 };

function mapBenchmark(r) {
  return {
    code: r.code,
    name: r.name,
    lastValue: optNum(r.last_value) ?? 0,
    prevClose: optNum(r.prev_close) ?? 0,
    pointsChange: optNum(r.points_change) ?? 0,
    pctChange: optNum(r.pct_change) ?? 0,
    open: optNum(r.open),
    high: optNum(r.high),
    low: optNum(r.low),
    pe: optNum(r.pe),
    pb: optNum(r.pb),
    divYield: optNum(r.div_yield),
    turnoverCr: optNum(r.turnover_cr),
    constituentCount: optNum(r.constituent_count) ?? 0,
    asOf: r.as_of || null,
    updatedAt: r.updated_at || null,
  };
}

function mapIndexStock(r, cMap = null) {
  const rawFund = parseJsonSafe(r.fundamentals_json, {});
  const fundamentals = rawFund && typeof rawFund === 'object' && !Array.isArray(rawFund) ? rawFund : {};
  const rawTech = parseJsonSafe(r.tech_json, {});
  const tech = rawTech && typeof rawTech === 'object' && !Array.isArray(rawTech) ? rawTech : {};
  const rawBd = parseJsonSafe(r.score_breakdown_json, null);
  const scoreBreakdown = rawBd && typeof rawBd === 'object' && !Array.isArray(rawBd) ? rawBd : null;
  const patterns = parseJsonSafe(r.patterns_json, []);
  return hydrateWithCanonical({
    sym: r.sym,
    name: r.name,
    isin: r.isin || '',
    exch: r.exch || 'NSE',
    market: 'IN',
    currency: 'INR',
    sector: r.sector || 'Other',
    tier: typeof fundamentals.tier === 'string' && fundamentals.tier ? fundamentals.tier : 'B',
    inNifty50: Boolean(r.in_nifty50),
    inNifty100: Boolean(r.in_nifty100),
    inNifty500: Boolean(r.in_nifty500),
    ltp: optNum(r.ltp) ?? 0,
    close: optNum(r.close) ?? 0,
    dayChg: optNum(r.day_chg) ?? 0,
    dayPct: optNum(r.day_pct) ?? 0,
    open: optNum(r.open),
    high: optNum(r.high),
    low: optNum(r.low),
    volume: optNum(r.volume),
    mcapCr: optNum(r.mcap_cr),
    fundScore: optNum(r.fund_score),
    techScore: optNum(r.tech_score),
    score: optNum(r.score),
    signal: r.signal || null,
    signalReason: r.signal_reason || '',
    scoreBreakdown,
    fundamentals,
    tech,
    patterns: Array.isArray(patterns) ? patterns : [],
    updatedAt: r.updated_at || null,
    pricesUpdatedAt: r.prices_updated_at || null,
  }, { map: cMap });
}

export function getIndexBenchmarks(market = 'IN') {
  const rows = db.prepare('SELECT * FROM index_benchmarks').all();
  const m = String(market || 'IN').toUpperCase();
  return rows
    .map(mapBenchmark)
    .filter((b) => {
      if (m === 'ALL') return true;
      const isUs = b.code === 'NASDAQ100' || b.code === 'SP500';
      return m === 'US' ? isUs : !isUs;
    })
    .sort((a, b) => (BENCHMARK_ORDER[a.code] || 99) - (BENCHMARK_ORDER[b.code] || 99));
}

const inIndexCache = new Map();
const usIndexCache = new Map();

export function getIndexStocks(indexCode = 'NIFTY50') {
  const code = String(indexCode || 'NIFTY50').toUpperCase().trim();
  const normCode = code === 'NIFTY500' ? 'NIFTY500' : code === 'NIFTY100' ? 'NIFTY100' : 'NIFTY50';
  const st = getIndexStatus();
  const dbTok = getDbVersionToken();
  const sig = `${dbTok}|${st.total}|${st.updatedAt || ''}|${st.pricesUpdatedAt || ''}`;
  const cached = inIndexCache.get(normCode);
  if (cached && cached.sig === sig) return cached.items.map(cloneIndexStock);
  let rows;
  if (normCode === 'NIFTY500') {
    rows = db.prepare('SELECT * FROM index_stocks WHERE in_nifty500 = 1 ORDER BY mcap_cr DESC, sym ASC').all();
  } else if (normCode === 'NIFTY100') {
    rows = db.prepare('SELECT * FROM index_stocks WHERE in_nifty100 = 1 ORDER BY mcap_cr DESC, sym ASC').all();
  } else {
    rows = db.prepare('SELECT * FROM index_stocks WHERE in_nifty50 = 1 ORDER BY mcap_cr DESC, sym ASC').all();
  }
  const cMap = getCanonicalInstrumentMapRef();
  const items = rows.map((r) => mapIndexStock(r, cMap));
  inIndexCache.set(normCode, { sig, items });
  return items.map(cloneIndexStock);
}

export function getIndexQuoteBySym(sym) {
  const raw = cleanSym(sym);
  if (!raw || /\.US$/i.test(raw)) return null;
  const s = raw.replace(/\.(?:IN|NS|BO)$/i, '');
  if (!s) return null;
  const row = db.prepare('SELECT * FROM index_stocks WHERE sym = ?').get(s);
  if (!row) return null;
  const item = mapIndexStock(row);
  return { ...(item.tech || {}), ...item, isIndexStock: true, isWatchlist: true, qty: 0, avg: item.ltp, inv: 0, cur: 0, pnl: 0, pnlPct: 0 };
}

export function getIndexStockBySym(sym) {
  const quote = getIndexQuoteBySym(sym);
  if (!quote) return null;
  const series = getIndexChart(quote.sym);
  return { ...quote, series };
}

export function getIndexChart(sym) {
  const raw = cleanSym(sym);
  if (!raw || /\.US$/i.test(raw)) return [];
  const s = raw.replace(/\.(?:IN|NS|BO)$/i, '');
  if (!s) return [];
  const row = db.prepare('SELECT series_json FROM index_charts WHERE sym = ?').get(s);
  const parsed = parseJsonSafe(row?.series_json, []);
  return Array.isArray(parsed) ? parsed : [];
}

export function getAllIndexCharts() {
  const rows = db.prepare('SELECT sym, series_json FROM index_charts').all();
  return rows.map((r) => ({ sym: r.sym, series: parseJsonSafe(r.series_json, []) }));
}

// Scales USD price & return anchors (including 'refC14', 'refC1M', 'refC3M', 'refC6M', 'refC1Y') via shared keys in db/helpers.mjs
function mapUsIndexStock(r, fxRate = 86, cMap = null) {
  const fx = safeFxRate(fxRate, 86, { allowUnity: true });
  const rawFund = parseJsonSafe(r.fundamentals_json, {});
  const fundamentals = rawFund && typeof rawFund === 'object' && !Array.isArray(rawFund) ? rawFund : {};
  const rawTech = parseJsonSafe(r.tech_json, {});
  const rawBd = parseJsonSafe(r.score_breakdown_json, null);
  const scoreBreakdown = rawBd && typeof rawBd === 'object' && !Array.isArray(rawBd) ? rawBd : null;
  const ltpUsd = optNum(r.ltp_usd) ?? 0;
  const closeUsd = optNum(r.close_usd) ?? 0;
  const dayChgUsd = optNum(r.day_chg_usd) ?? 0;
  const mcapUsd = optNum(r.mcap_usd);
  const base = {
    sym: r.sym,
    name: r.name,
    exch: r.exch || 'NASDAQ',
    market: 'US',
    currency: 'USD',
    sector: r.sector || 'Other',
    industry: r.industry || '',
    tier: typeof fundamentals.tier === 'string' && fundamentals.tier ? fundamentals.tier : 'A',
    inNasdaq100: Boolean(r.in_nasdaq100),
    inSp500: Boolean(r.in_sp500),
    ltpUsd,
    closeUsd,
    ltp: Number((ltpUsd * fx).toFixed(2)),
    close: Number((closeUsd * fx).toFixed(2)),
    dayChgUsd,
    dayChg: Number((dayChgUsd * fx).toFixed(2)),
    dayPct: optNum(r.day_pct) ?? 0,
    volume: optNum(r.volume),
    mcapUsd,
    mcapCr: mcapUsd != null ? Number(((mcapUsd * fx) / 1e7).toFixed(2)) : null,
    fundScore: optNum(r.fund_score),
    techScore: optNum(r.tech_score),
    score: optNum(r.score),
    signal: r.signal || null,
    signalReason: r.signal_reason || '',
    scoreBreakdown,
    fundamentals,
    tech: scaleTechPrices(rawTech, fx),
    updatedAt: r.updated_at || null,
    pricesUpdatedAt: r.prices_updated_at || null,
  };
  return hydrateWithCanonical(base, { fxRate: fx, allowUnity: fx === 1, map: cMap });
}

export function getUsIndexStocks(indexCode = 'NASDAQ100', fxRate = 86) {
  const code = String(indexCode || 'NASDAQ100').toUpperCase().trim();
  const normCode = code === 'ALL' ? 'ALL' : code === 'SP500' ? 'SP500' : 'NASDAQ100';
  const fx = safeFxRate(fxRate, 86, { allowUnity: true });
  const st = getUsIndexStatus();
  const dbTok = getDbVersionToken();
  const cacheKey = `${normCode}|${fx.toFixed(4)}`;
  const sig = `${dbTok}|${st.total}|${st.updatedAt || ''}|${st.pricesUpdatedAt || ''}`;
  const cached = usIndexCache.get(cacheKey);
  if (cached && cached.sig === sig) return cached.items.map(cloneIndexStock);
  const rows = normCode === 'ALL'
    ? db.prepare('SELECT * FROM us_index_stocks ORDER BY mcap_usd DESC, sym ASC').all()
    : (normCode === 'SP500'
      ? db.prepare('SELECT * FROM us_index_stocks WHERE in_sp500 = 1 ORDER BY mcap_usd DESC, sym ASC').all()
      : db.prepare('SELECT * FROM us_index_stocks WHERE in_nasdaq100 = 1 ORDER BY mcap_usd DESC, sym ASC').all());
  const cMap = getCanonicalInstrumentMapRef();
  const items = rows.map((r) => mapUsIndexStock(r, fx, cMap));
  if (usIndexCache.size >= 12) usIndexCache.delete(usIndexCache.keys().next().value);
  usIndexCache.set(cacheKey, { sig, items });
  return items.map(cloneIndexStock);
}

export function getUsIndexQuoteBySym(sym, fxRate = 86) {
  const s = cleanSym(sym).replace(/\.US$/i, '');
  if (!s) return null;
  const row = db.prepare('SELECT * FROM us_index_stocks WHERE sym = ?').get(s);
  if (!row) return null;
  const item = mapUsIndexStock(row, fxRate);
  return { ...(item.tech || {}), ...item, isIndexStock: true, isWatchlist: true, qty: 0, avg: item.ltp, inv: 0, cur: 0, pnl: 0, pnlPct: 0 };
}

export function getUsIndexStockBySym(sym, fxRate = 86) {
  const quote = getUsIndexQuoteBySym(sym, fxRate);
  if (!quote) return null;
  const series = getUsIndexChart(quote.sym, fxRate);
  return { ...quote, series };
}

export function getUsIndexChart(sym, fxRate = 86) {
  const s = cleanSym(sym).replace(/\.US$/i, '');
  if (!s) return [];
  const fx = safeFxRate(fxRate, 86, { allowUnity: true });
  const row = db.prepare('SELECT series_json FROM us_index_charts WHERE sym = ?').get(s);
  const parsed = parseJsonSafe(row?.series_json, []);
  if (!Array.isArray(parsed)) return [];
  return parsed.map((pt) => {
    if (!Array.isArray(pt) || pt.length < 2) return pt;
    const out = [...pt];
    for (let i = 1; i <= Math.min(7, out.length - 1); i++) {
      const v = optNum(out[i]);
      if (v != null) {
        out[i] = Number((v * fx).toFixed(2));
      }
    }
    return out;
  });
}

let inStatusCache = { token: '', value: null };
let usStatusCache = { token: '', value: null };

export function getUsIndexStatus() {
  const token = getDbVersionToken();
  if (usStatusCache.value && usStatusCache.token === token) return { ...usStatusCache.value };
  const row = db
    .prepare(
      `SELECT count(*) AS total,
              SUM(CASE WHEN in_nasdaq100 = 1 THEN 1 ELSE 0 END) AS n100,
              SUM(CASE WHEN in_sp500 = 1 THEN 1 ELSE 0 END) AS sp500,
              MAX(updated_at) AS updated_at,
              MAX(prices_updated_at) AS prices_updated_at
       FROM us_index_stocks`
    )
    .get();
  const value = {
    total: Number(row?.total || 0),
    nasdaq100: Number(row?.n100 || 0),
    sp500: Number(row?.sp500 || 0),
    updatedAt: row?.updated_at || null,
    pricesUpdatedAt: row?.prices_updated_at || null,
  };
  usStatusCache = { token, value };
  return { ...value };
}

export function getIndexStatus() {
  const token = getDbVersionToken();
  if (inStatusCache.value && inStatusCache.token === token) return { ...inStatusCache.value };
  const row = db
    .prepare(
      `SELECT count(*) AS total,
              SUM(CASE WHEN in_nifty50 = 1 THEN 1 ELSE 0 END) AS n50,
              SUM(CASE WHEN in_nifty100 = 1 THEN 1 ELSE 0 END) AS n100,
              SUM(CASE WHEN in_nifty500 = 1 THEN 1 ELSE 0 END) AS n500,
              MAX(updated_at) AS updated_at,
              MAX(prices_updated_at) AS prices_updated_at
       FROM index_stocks`
    )
    .get();
  const value = {
    total: Number(row?.total || 0),
    nifty50: Number(row?.n50 || 0),
    nifty100: Number(row?.n100 || 0),
    nifty500: Number(row?.n500 || 0),
    updatedAt: row?.updated_at || null,
    pricesUpdatedAt: row?.prices_updated_at || null,
  };
  inStatusCache = { token, value };
  return { ...value };
}
