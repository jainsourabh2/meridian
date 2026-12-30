import * as store from '../../db.mjs';
import { isUsHolding } from '../config.mjs';
import { detectChartPatterns, downsampleCloses } from '../../src/utils/chartPatterns.js';
import { comparableFundNum, formatStoredFund } from '../../src/utils/indicatorFundamentals.js';
import { optNum } from '../../src/utils/safePrimitives.js';
import { computePortfolioXrayImpl } from './niftyXray.mjs';
import {
  computeSectorRotation as computeSectorRotationImpl,
  runNiftyBacktest as runNiftyBacktestImpl,
} from './niftyStrategy.mjs';

const r1 = (n) => (Number.isFinite(n) ? (Number(n.toFixed(1)) || 0) : 0);
const numOpt = optNum;

// Memoized 5-minute caches for heavy 500-chart scans, chart deserialization & benchmark curve
let chartMapCache = { ts: 0, key: '', map: null, n50Bench: null };
let scannerCache = { ts: 0, key: '', data: null };

function getCachedIndexChartsAndBench() {
  const status = store.getIndexStatus();
  const key = `${store.getDbVersionToken()}:${status.updatedAt || ''}:${status.pricesUpdatedAt || ''}:${status.total || 0}`;
  if (chartMapCache.map && chartMapCache.key === key && Date.now() - chartMapCache.ts < 300_000) {
    return chartMapCache;
  }
  const map = new Map();
  for (const { sym, series } of store.getAllIndexCharts()) {
    if (Array.isArray(series) && series.length >= 20) {
      map.set(sym, series);
    }
  }
  const n50Bench = buildCapWeightedBenchmark(store.getIndexStocks('NIFTY50'), map);
  chartMapCache = { ts: Date.now(), key, map, n50Bench };
  return chartMapCache;
}

function buildCapWeightedBenchmark(n50Stocks, chartMap) {
  const datedMaps = [];
  const dateSet = new Set();
  for (const st of n50Stocks) {
    const ser = chartMap.get(st.sym);
    const rawM = numOpt(st.mcapCr);
    const w = rawM != null && rawM > 0 ? rawM : 1;
    if (!ser || ser.length < 30) continue;
    const m = new Map();
    let base = 0;
    for (const pt of ser) {
      const c = numOpt(pt?.[1]);
      if (pt?.[0] && c != null && c > 0) {
        const d = String(pt[0]).slice(0, 10);
        if (!base) base = c;
        m.set(d, c / base);
        dateSet.add(d);
      }
    }
    if (m.size >= 30) datedMaps.push({ w, m });
  }
  const dates = [...dateSet].sort();
  const lastVal = new Map();
  const out = [];
  for (const d of dates) {
    let wSum = 0;
    let vSum = 0;
    for (let i = 0; i < datedMaps.length; i++) {
      const { w, m } = datedMaps[i];
      if (m.has(d)) lastVal.set(i, m.get(d));
      const v = lastVal.get(i);
      if (v != null) {
        wSum += w;
        vSum += w * v;
      }
    }
    if (wSum > 0) out.push({ day: d, val: (vSum / wSum) * 100 });
  }
  return out;
}

/**
 * 1. Portfolio vs Nifty 50 / Nifty 500 X-Ray — delegated to niftyXray.mjs.
 */
export function computePortfolioXray(sub) {
  return computePortfolioXrayImpl(sub, getCachedIndexChartsAndBench);
}

/**
 * 2. Nifty 500 Chart Pattern & Breakout Scanner (cached 5m, filtered dynamically).
 */
export function scanNiftyPatternsAndBreakouts({
  index = 'NIFTY500',
  minScore = 0,
  minRoe = null,
  maxPe = null,
  setup = 'ALL',
  pattern = 'ALL',
  bias = 'ALL',
} = {}) {
  const status = store.getIndexStatus();
  const cacheKey = `${store.getDbVersionToken()}:${status.updatedAt || ''}:${status.pricesUpdatedAt || ''}:${status.total || 0}`;
  if (!scannerCache.data || scannerCache.key !== cacheKey || Date.now() - scannerCache.ts > 300_000) {
    const allStocks = store.getIndexStocks('NIFTY500');
    const { map: chartMap } = getCachedIndexChartsAndBench();
    const scanned = [];
    for (const st of allStocks) {
      const ser = chartMap.get(st.sym);
      const t = st.tech || {};
      const f = st.fundamentals || {};
      const pats = ser ? detectChartPatterns(ser) : [];
      const setups = [];
      const fromHiNum = numOpt(t.fromHi);
      if (fromHiNum !== null && fromHiNum >= -2.5 && st.ltp > 0) setups.push('52W High');
      const r1Num = numOpt(t.r1);
      if (r1Num !== null && r1Num > 0 && st.ltp >= r1Num * 0.995) setups.push('R1 Breakout');
      if (t.bbSqueeze) setups.push('BB Squeeze');
      if (t.cross === 'Golden') setups.push('Golden Cross');
      const rsiNum = numOpt(t.rsi);
      if (rsiNum !== null && rsiNum < 35) setups.push('Oversold');
      const adxNum = numOpt(t.adx);
      if (adxNum !== null && adxNum >= 25 && t.stDir === 'Bullish') setups.push('Strong Momentum');

      if (!pats.length && !setups.length) continue;
      scanned.push({
        sym: st.sym,
        name: st.name,
        sector: st.sector,
        inNifty50: st.inNifty50,
        inNifty100: st.inNifty100,
        inNifty500: st.inNifty500,
        ltp: st.ltp,
        dayPct: st.dayPct,
        mcapCr: st.mcapCr,
        score: st.score,
        signal: st.signal,
        peNum: comparableFundNum(f, 'pe'),
        roeNum: comparableFundNum(f, 'roe'),
        pe: formatStoredFund('pe', st),
        roe: formatStoredFund('roe', st),
        rsi: t.rsi ?? null,
        trend: t.trend || '-',
        stDir: t.stDir || '-',
        ret1Y: t.ret1Y ?? null,
        setups,
        patterns: pats.map((p) => ({
          name: p.name,
          bias: p.bias,
          confidence: p.confidence,
          status: p.status,
          keyLevel: p.keyLevel,
        })),
        topPattern: pats[0] || null,
        spark: ser ? downsampleCloses(ser, 36) : [],
      });
    }
    scannerCache = { ts: Date.now(), key: cacheKey, data: scanned };
  }

  const idxU = String(index || 'NIFTY500').toUpperCase();
  const safeSetup = String(setup || '').trim() || 'ALL';
  const safePattern = String(pattern || '').trim() || 'ALL';
  const safeBias = String(bias || '').trim() || 'ALL';
  const minSc = numOpt(minScore) ?? 0;
  const minR = numOpt(minRoe);
  const maxP = numOpt(maxPe);

  const patCounts = new Map();
  const setupCounts = new Map();

  const matches = scannerCache.data.filter((item) => {
    if (idxU === 'NIFTY50' && !item.inNifty50) return false;
    if (idxU === 'NIFTY100' && !item.inNifty100) return false;
    if (minSc > 0 && (item.score == null || item.score < minSc)) return false;
    if (minR !== null && (item.roeNum == null || item.roeNum < minR)) return false;
    if (maxP !== null && (item.peNum == null || item.peNum <= 0 || item.peNum > maxP)) return false;
    for (const p of item.patterns) patCounts.set(p.name, (patCounts.get(p.name) || 0) + 1);
    for (const s of item.setups) setupCounts.set(s, (setupCounts.get(s) || 0) + 1);
    if (safeSetup !== 'ALL' && !item.setups.includes(safeSetup)) return false;
    if (safePattern === 'ANY' && item.patterns.length === 0) return false;
    if (safePattern !== 'ALL' && safePattern !== 'ANY' && !item.patterns.some((p) => p.name === safePattern)) return false;
    if (safeBias !== 'ALL' && !item.patterns.some((p) => p.bias === safeBias)) return false;
    return true;
  });

  matches.sort((a, b) => {
    const ca = a.topPattern?.confidence ?? 0;
    const cb = b.topPattern?.confidence ?? 0;
    return cb - ca || (b.score ?? 0) - (a.score ?? 0);
  });

  return {
    totalScanned: scannerCache.data.length,
    matchedCount: matches.length,
    patternCounts: [...patCounts.entries()].sort((a, b) => b[1] - a[1]).map(([name, count]) => ({ name, count })),
    setupCounts: [...setupCounts.entries()].sort((a, b) => b[1] - a[1]).map(([name, count]) => ({ name, count })),
    items: matches.slice(0, 150),
  };
}

const HOLDING_TO_NIFTY_SECTORS = {
  'auto auto ancillaries': ['automobile and auto components'],
  'banking nbfc': ['financial services'],
  'capital goods industrials': ['capital goods'],
  'capital markets wealth': ['financial services'],
  chemicals: ['chemicals'],
  'consumer retail': ['consumer durables', 'consumer services', 'fast moving consumer goods'],
  'defence aerospace': ['capital goods'],
  'gold etf': [],
  it: ['information technology'],
  'it cloud ems': ['information technology'],
  'infra ports railways': ['construction', 'services'],
  'metals mining coal': ['metals mining'],
  'oil gas energy': ['oil gas consumable fuels'],
  'pharma healthcare': ['healthcare'],
  'power renewables': ['power'],
  'real estate building mat': ['realty', 'construction materials'],
  'telecom digital': ['telecommunication'],
};

const SECTOR_STOPWORDS = new Set([
  'and', 'the', 'for', 'with', 'other', 'india', 'indian', 'global',
  'capital', 'goods', 'services', 'materials', 'consumer', 'markets', 'building', 'digital',
]);

export function resolveUpgradeNiftySectors(rawSector, bySec) {
  const normSec = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const k = normSec(rawSector);
  if (!k) return [];
  if (bySec.has(k)) return bySec.get(k);
  if (Object.prototype.hasOwnProperty.call(HOLDING_TO_NIFTY_SECTORS, k)) {
    const mappedKeys = HOLDING_TO_NIFTY_SECTORS[k];
    const merged = [];
    for (const mk of mappedKeys) {
      const list = bySec.get(mk);
      if (list?.length) merged.push(...list);
    }
    return merged.sort((a, b) => (b.score ?? 0) - (a.score ?? 0) || (b.mcapCr ?? 0) - (a.mcapCr ?? 0));
  }
  const words = k.split(' ').filter((w) => w.length >= 4 && !SECTOR_STOPWORDS.has(w));
  if (!words.length) return [];
  for (const [ck, list] of bySec) {
    const ckTokens = new Set(ck.split(' '));
    if (words.some((w) => ckTokens.has(w))) return list;
  }
  return [];
}

/**
 * 3. Portfolio Upgrade Ideas: same-sector Strong Buy / Buy Nifty 500 peers
 *    for every Sell / Strong Sell / Tier C / underwater Indian holding.
 */
export function computeUpgradeIdeas(sub) {
  const port = store.getPortfolio(sub);
  const holdings = (port?.holdings || []).filter((h) => !isUsHolding(h));
  const ownedSet = new Set(holdings.map((h) => h.sym));
  const n500 = store.getIndexStocks('NIFTY500');

  const bySec = new Map();
  const normSec = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  for (const st of n500) {
    if (ownedSet.has(st.sym)) continue;
    if (st.signal !== 'Strong Buy' && st.signal !== 'Buy') continue;
    const k = normSec(st.sector);
    if (!k) continue;
    if (!bySec.has(k)) bySec.set(k, []);
    bySec.get(k).push(st);
  }
  for (const list of bySec.values()) {
    list.sort((a, b) => (b.score ?? 0) - (a.score ?? 0) || (b.mcapCr ?? 0) - (a.mcapCr ?? 0));
  }

  const idxBySym = new Map(n500.map((s) => [s.sym, s]));
  const weak = holdings
    .filter((h) => {
      const p = numOpt(h.pnlPct);
      return h.signal === 'Sell' || h.signal === 'Strong Sell' || h.tier === 'C' || (p !== null && p <= -12);
    })
    .sort((a, b) => (a.score ?? 100) - (b.score ?? 100) || (a.pnl ?? 0) - (b.pnl ?? 0));

  const ideas = [];
  for (const h of weak) {
    const canonSec = idxBySym.get(h.sym)?.sector || h.sector || '';
    const cands = resolveUpgradeNiftySectors(canonSec, bySec);
    const hScore = numOpt(h.score);
    const minTarget = hScore !== null ? hScore + 6 : 65;
    const upgrades = cands
      .filter((c) => {
        const cs = numOpt(c.score);
        return cs != null && cs >= minTarget;
      })
      .slice(0, 3)
      .map((c) => {
        const cs = numOpt(c.score);
        return {
          sym: c.sym,
          name: c.name,
          sector: c.sector,
          inNifty50: c.inNifty50,
          ltp: c.ltp,
          dayPct: c.dayPct,
          score: c.score,
          scoreDelta: hScore !== null && cs !== null ? r1(cs - hScore) : null,
          signal: c.signal,
          pe: c.fundamentals?.pe || '-',
          roe: c.fundamentals?.roe || '-',
          ret1Y: c.tech?.ret1Y ?? null,
        };
      });
    if (!upgrades.length) continue;
    ideas.push({
      holding: {
        sym: h.sym,
        name: h.name,
        sector: canonSec || h.sector,
        cur: Math.round(numOpt(h.cur) ?? 0) || 0,
        pnl: Math.round(numOpt(h.pnl) ?? 0) || 0,
        pnlPct: r1(numOpt(h.pnlPct) ?? 0),
        score: h.score,
        signal: h.signal,
        pe: h.fundamentals?.pe || '-',
        roe: h.fundamentals?.roe || '-',
        ret1Y: h.tech?.ret1Y ?? null,
      },
      upgrades,
    });
  }
  return { count: ideas.length, items: ideas.slice(0, 25) };
}

/**
 * 5. Sector Rotation Graph (RRG Quadrant) — delegated to niftyStrategy.mjs.
 */
export function computeSectorRotation(sub) {
  return computeSectorRotationImpl(sub, getCachedIndexChartsAndBench);
}

/**
 * 6. Multi-Factor Screener & 1-Year Strategy Backtester — delegated to niftyStrategy.mjs.
 */
export function runNiftyBacktest(raw = {}) {
  return runNiftyBacktestImpl(raw, getCachedIndexChartsAndBench);
}
