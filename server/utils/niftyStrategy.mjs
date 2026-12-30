import * as store from '../../db.mjs';
import { isUsHolding } from '../config.mjs';
import { comparableFundNum } from '../../src/utils/indicatorFundamentals.js';
import { optNum } from '../../src/utils/safePrimitives.js';

const r2 = (n) => (Number.isFinite(n) ? (Number(n.toFixed(2)) || 0) : 0);
const r1 = (n) => (Number.isFinite(n) ? (Number(n.toFixed(1)) || 0) : 0);

let rotationCache = { ts: 0, key: '', data: null };

/**
 * Sector Rotation Graph (RRG Quadrant) computed from 1Y Nifty 500 OHLCV series.
 */
export function computeSectorRotation(sub, getCachedIndexChartsAndBench) {
  const status = store.getIndexStatus();
  const cacheKey = `${store.getDbVersionToken()}:${status.updatedAt || ''}:${status.pricesUpdatedAt || ''}:${status.total || 0}`;

  if (!rotationCache.data || rotationCache.key !== cacheKey || Date.now() - rotationCache.ts > 300_000) {
    const n500 = store.getIndexStocks('NIFTY500');
    const { map: chartMap } = getCachedIndexChartsAndBench();

    const dateSet = new Set();
    const normMap = new Map();
    for (const st of n500) {
      const ser = chartMap.get(st.sym);
      if (!ser || ser.length < 60) continue;
      let base = 0;
      const m = new Map();
      for (const pt of ser) {
        const c = optNum(pt?.[1]);
        const d = pt?.[0] ? String(pt[0]).slice(0, 10) : '';
        if (/^\d{4}-\d{2}-\d{2}$/.test(d) && c != null && c > 0) {
          if (!base) base = c;
          m.set(d, c / base);
          dateSet.add(d);
        }
      }
      if (m.size < 30) continue;
      normMap.set(st.sym, { sec: st.sector || 'Other', m, st });
    }

    const allDates = [...dateSet].sort();
    const weeklyDates = [];
    for (let i = 0; i < allDates.length; i += 5) weeklyDates.push(allDates[i]);
    if (allDates.length && weeklyDates[weeklyDates.length - 1] !== allDates[allDates.length - 1]) {
      weeklyDates.push(allDates[allDates.length - 1]);
    }

    const secGroups = new Map();
    for (const entry of normMap.values()) {
      if (!secGroups.has(entry.sec)) secGroups.set(entry.sec, []);
      secGroups.get(entry.sec).push(entry);
    }

    const buildSeries = (entries) => {
      const last = new Map();
      return weeklyDates.map((d) => {
        let sum = 0;
        let cnt = 0;
        for (let i = 0; i < entries.length; i++) {
          const v = entries[i].m.get(d);
          if (v != null) last.set(i, v);
          const lv = last.get(i);
          if (lv != null) {
            sum += lv;
            cnt += 1;
          }
        }
        return cnt > 0 ? sum / cnt : 1;
      });
    };

    const allEntries = [...normMap.values()];
    const benchSeries = buildSeries(allEntries);

    const smaArr = (arr, win) =>
      arr.map((_, i) => {
        const start = Math.max(0, i - win + 1);
        const slice = arr.slice(start, i + 1);
        return slice.reduce((a, b) => a + b, 0) / slice.length;
      });

    const sectors = [];
    for (const [sector, entries] of secGroups) {
      if (entries.length < 3 || weeklyDates.length < 16) continue;
      const secSeries = buildSeries(entries);
      const rsRaw = secSeries.map((v, i) => (benchSeries[i] > 0 ? (v / benchSeries[i]) * 100 : 100));
      const rsSmooth = smaArr(rsRaw, 8);
      const rsLong = smaArr(rsRaw, 20);
      const rsRatioSeries = rsSmooth.map((v, i) => (rsLong[i] > 0 ? 100 + ((v / rsLong[i]) - 1) * 100 : 100));
      const momRaw = rsRatioSeries.map((v, i) => {
        const prev = rsRatioSeries[Math.max(0, i - 4)];
        return prev > 0 ? 100 + ((v / prev) - 1) * 100 : 100;
      });
      const rsMomSeries = smaArr(momRaw, 4);

      const n = rsRatioSeries.length;
      const rsRatio = r2(rsRatioSeries[n - 1]);
      const rsMomentum = r2(rsMomSeries[n - 1]);
      const quadrant =
        rsRatio >= 100 && rsMomentum >= 100
          ? 'Leading'
          : rsRatio >= 100 && rsMomentum < 100
          ? 'Weakening'
          : rsRatio < 100 && rsMomentum < 100
          ? 'Lagging'
          : 'Improving';

      const trail = [];
      for (let k = Math.max(0, n - 5); k < n; k++) {
        trail.push({ day: weeklyDates[k], rs: r2(rsRatioSeries[k]), mom: r2(rsMomSeries[k]) });
      }

      const ret1M = secSeries.length >= 5 && secSeries[n - 5] > 0 ? r1(((secSeries[n - 1] / secSeries[n - 5]) - 1) * 100) : null;
      const ret3M = secSeries.length >= 13 && secSeries[n - 13] > 0 ? r1(((secSeries[n - 1] / secSeries[n - 13]) - 1) * 100) : null;
      const ret1Y = secSeries[0] > 0 ? r1(((secSeries[n - 1] / secSeries[0]) - 1) * 100) : null;
      const topLeaders = [...entries]
        .sort((a, b) => (b.st.score ?? 0) - (a.st.score ?? 0))
        .slice(0, 3)
        .map((e) => ({ sym: e.st.sym, score: e.st.score, signal: e.st.signal }));

      sectors.push({
        sector,
        stockCount: entries.length,
        rsRatio,
        rsMomentum,
        quadrant,
        ret1M,
        ret3M,
        ret1Y,
        trail,
        topLeaders,
      });
    }
    sectors.sort((a, b) => b.rsRatio - a.rsRatio);
    const n500SecBySym = new Map(n500.map((s) => [s.sym, s.sector]));
    rotationCache = {
      ts: Date.now(),
      key: cacheKey,
      data: { asOf: allDates[allDates.length - 1] || null, sectors, n500SecBySym },
    };
  }

  const holdings = store.getHoldingLightRows(sub).filter((h) => {
    const cur = optNum(h?.cur);
    return !isUsHolding(h) && cur != null && cur > 0;
  });
  const totalInCur = holdings.reduce((a, h) => a + (optNum(h.cur) ?? 0), 0);
  const n500SecBySym = rotationCache.data.n500SecBySym;
  const userSecWt = new Map();
  for (const h of holdings) {
    const sec = n500SecBySym.get(h.sym) || h.sector || 'Other';
    userSecWt.set(sec, (userSecWt.get(sec) || 0) + (totalInCur > 0 ? ((optNum(h.cur) ?? 0) / totalInCur) * 100 : 0));
  }

  const annotated = rotationCache.data.sectors.map((s) => ({
    ...s,
    portWt: r1(userSecWt.get(s.sector) || 0),
  }));

  const quadSummary = { Leading: 0, Weakening: 0, Lagging: 0, Improving: 0 };
  for (const s of annotated) quadSummary[s.quadrant] = (quadSummary[s.quadrant] || 0) + 1;

  return {
    asOf: rotationCache.data.asOf,
    quadSummary,
    sectors: annotated,
  };
}

/**
 * Multi-Factor Screener & 1-Year Historical Equal-Weight Strategy Backtester.
 */
export function runNiftyBacktest(rawInput = {}, getCachedIndexChartsAndBench) {
  const raw = rawInput && typeof rawInput === 'object' ? rawInput : {};
  const rawIdxU = typeof raw.index === 'string' ? raw.index.toUpperCase().trim() : '';
  const indexCode = ['NIFTY50', 'NIFTY100', 'NIFTY500'].includes(rawIdxU)
    ? rawIdxU
    : 'NIFTY500';
  const numOpt = optNum;
  const minScore = numOpt(raw.minScore);
  const minRoe = numOpt(raw.minRoe);
  const maxPe = numOpt(raw.maxPe);
  const maxDe = numOpt(raw.maxDe);
  const minOpm = numOpt(raw.minOpm);
  const minRevGrowth = numOpt(raw.minRevGrowth);
  const rsiMin = numOpt(raw.rsiMin);
  const rsiMax = numOpt(raw.rsiMax);
  const aboveSma200 = Boolean(raw.aboveSma200);
  const rawSec = typeof raw.sector === 'string' ? raw.sector.trim() : '';
  const sector = rawSec && rawSec.toUpperCase() !== 'ALL' ? rawSec : '';
  const rankBy = ['score', 'roe', 'mcap', 'ret1y'].includes(raw.rankBy) ? raw.rankBy : 'score';
  const rebalance = ['hold', 'monthly', 'quarterly'].includes(raw.rebalance) ? raw.rebalance : 'quarterly';
  const topN = Math.min(30, Math.max(3, Math.round(numOpt(raw.topN) || 15)));

  const universe = store.getIndexStocks(indexCode);
  const { map: chartMap, n50Bench } = getCachedIndexChartsAndBench();

  const matching = universe.filter((st) => {
    const f = st.fundamentals || {};
    const t = st.tech || {};
    const stScore = numOpt(st.score);
    const s200 = numOpt(t.s200);
    const stLtp = numOpt(st.ltp);
    const stRsi = numOpt(t.rsi);
    if (sector && st.sector !== sector) return false;
    if (minScore !== null && (stScore == null || stScore < minScore)) return false;
    const roe = comparableFundNum(f, 'roe');
    const pe = comparableFundNum(f, 'pe');
    const de = comparableFundNum(f, 'de');
    const opm = comparableFundNum(f, 'opm');
    const revG = comparableFundNum(f, 'revGrowth');
    if (minRoe !== null && (roe == null || roe < minRoe)) return false;
    if (maxPe !== null && (pe == null || pe <= 0 || pe > maxPe)) return false;
    if (maxDe !== null && (de == null || de < 0 || de > maxDe)) return false;
    if (minOpm !== null && (opm == null || opm < minOpm)) return false;
    if (minRevGrowth !== null && (revG == null || revG < minRevGrowth)) return false;
    if (aboveSma200 && !(s200 != null && s200 > 0 && stLtp != null && stLtp >= s200)) return false;
    if (rsiMin !== null && (stRsi == null || stRsi < rsiMin)) return false;
    if (rsiMax !== null && (stRsi == null || stRsi > rsiMax)) return false;
    return chartMap.has(st.sym);
  });

  matching.sort((a, b) => {
    if (rankBy === 'roe') return (comparableFundNum(b.fundamentals, 'roe') ?? -999) - (comparableFundNum(a.fundamentals, 'roe') ?? -999);
    if (rankBy === 'mcap') return (numOpt(b.mcapCr) ?? 0) - (numOpt(a.mcapCr) ?? 0);
    if (rankBy === 'ret1y') return (numOpt(b.tech?.ret1Y) ?? -999) - (numOpt(a.tech?.ret1Y) ?? -999);
    return (numOpt(b.score) ?? -1) - (numOpt(a.score) ?? -1) || (numOpt(b.mcapCr) ?? 0) - (numOpt(a.mcapCr) ?? 0);
  });

  const selected = matching.slice(0, topN);
  if (selected.length === 0) {
    return {
      ok: true,
      matchedCount: 0,
      selectedCount: 0,
      rebalance,
      curve: [],
      metrics: null,
      selectedStocks: [],
      note: 'No Nifty stocks matched all active criteria. Relax one or more filters and re-run.',
    };
  }

  const dateSet = new Set();
  const pxMaps = new Map();
  for (const st of selected) {
    const ser = chartMap.get(st.sym) || [];
    const m = new Map();
    for (const pt of ser) {
      const c = numOpt(pt?.[1]);
      const d = pt?.[0] ? String(pt[0]).slice(0, 10) : '';
      if (/^\d{4}-\d{2}-\d{2}$/.test(d) && c != null && c > 0) {
        m.set(d, c);
        dateSet.add(d);
      }
    }
    pxMaps.set(st.sym, m);
  }

  const benchByDay = new Map(n50Bench.map((b) => [b.day, b.val]));
  const allDates = [...dateSet].sort();
  const lastPx = new Map();
  let nav = 100;
  let units = new Map();
  let lastRebalMonth = '';
  const curve = [];
  const dailyRets = [];
  let benchBase = null;

  for (let di = 0; di < allDates.length; di++) {
    const d = allDates[di];
    const ym = d.slice(0, 7);
    const qKey = `${d.slice(0, 4)}-Q${Math.floor((Number(d.slice(5, 7)) - 1) / 3) + 1}`;
    const rebalKey = rebalance === 'monthly' ? ym : rebalance === 'quarterly' ? qKey : 'ONCE';

    for (const st of selected) {
      const p = pxMaps.get(st.sym).get(d);
      if (p != null) lastPx.set(st.sym, p);
    }

    const activeSyms = selected.filter((st) => lastPx.has(st.sym));
    if (activeSyms.length < Math.max(1, Math.floor(selected.length * 0.5))) continue;

    if (units.size === 0) {
      const alloc = nav / activeSyms.length;
      for (const st of activeSyms) units.set(st.sym, alloc / lastPx.get(st.sym));
      lastRebalMonth = rebalKey;
    } else {
      let curNav = 0;
      for (const [sym, u] of units) {
        curNav += u * (lastPx.get(sym) || 0);
      }
      if (curNav > 0 && nav > 0) {
        dailyRets.push((curNav - nav) / nav);
        nav = curNav;
      }
      if (rebalance !== 'hold' && rebalKey !== lastRebalMonth) {
        const alloc = nav / activeSyms.length;
        units = new Map();
        for (const st of activeSyms) units.set(st.sym, alloc / lastPx.get(st.sym));
        lastRebalMonth = rebalKey;
      }
    }

    const rawB = benchByDay.get(d);
    const hasValidB = Number.isFinite(rawB) && rawB > 0;
    if (hasValidB && benchBase === null) benchBase = rawB;
    const benchNorm = hasValidB && benchBase ? (rawB / benchBase) * 100 : (curve.length ? curve[curve.length - 1].benchmark : 100);
    curve.push({ day: d, strategy: r2(nav), benchmark: r2(benchNorm) });
  }

  let peak = 0;
  let maxDd = 0;
  for (const pt of curve) {
    if (pt.strategy > peak) peak = pt.strategy;
    const dd = peak > 0 ? ((pt.strategy - peak) / peak) * 100 : 0;
    if (dd < maxDd) maxDd = dd;
  }

  const totalRet = curve.length >= 2 && curve[0].strategy > 0 ? r2(((curve[curve.length - 1].strategy / curve[0].strategy) - 1) * 100) : 0;
  const benchRet = curve.length >= 2 && curve[0].benchmark > 0 ? r2(((curve[curve.length - 1].benchmark / curve[0].benchmark) - 1) * 100) : 0;
  const alpha = r2(totalRet - benchRet);

  let sharpe = null;
  let annVol = null;
  if (dailyRets.length >= 20) {
    const mean = dailyRets.reduce((a, b) => a + b, 0) / dailyRets.length;
    const variance = dailyRets.reduce((a, b) => a + (b - mean) ** 2, 0) / (dailyRets.length - 1);
    const std = Math.sqrt(Math.max(0, variance));
    const rawAnnVol = std * Math.sqrt(252) * 100;
    if (Number.isFinite(rawAnnVol)) annVol = r2(rawAnnVol);
    if (Number.isFinite(std) && std > 0) {
      const rawSharpe = ((mean - 0.065 / 252) / std) * Math.sqrt(252);
      if (Number.isFinite(rawSharpe)) sharpe = r2(rawSharpe);
    }
  }

  const monthEnd = new Map();
  for (const pt of curve) monthEnd.set(pt.day.slice(0, 7), pt);
  const mPts = [...monthEnd.values()];
  let winMonths = 0;
  let beatBenchMonths = 0;
  for (let i = 1; i < mPts.length; i++) {
    const prevS = mPts[i - 1].strategy;
    const prevB = mPts[i - 1].benchmark;
    if (!(prevS > 0) || !(prevB > 0)) continue;
    const sr = (mPts[i].strategy - prevS) / prevS;
    const br = (mPts[i].benchmark - prevB) / prevB;
    if (sr > 0) winMonths += 1;
    if (sr > br) beatBenchMonths += 1;
  }

  const stockPerf = selected
    .map((st) => {
      const m = pxMaps.get(st.sym);
      const sortedDays = [...m.keys()].sort();
      const firstPx = sortedDays.length >= 2 ? m.get(sortedDays[0]) : 0;
      const lastP = sortedDays.length >= 2 ? m.get(sortedDays[sortedDays.length - 1]) : 0;
      const r1y = firstPx > 0 && lastP > 0 ? r1(((lastP / firstPx) - 1) * 100) : 0;
      return {
        sym: st.sym,
        name: st.name,
        sector: st.sector,
        ltp: st.ltp,
        score: st.score,
        signal: st.signal,
        pe: st.fundamentals?.pe || '-',
        roe: st.fundamentals?.roe || '-',
        ret1Y: r1y,
      };
    })
    .sort((a, b) => b.ret1Y - a.ret1Y);

  const step = Math.max(1, Math.floor(curve.length / 120));
  const compactCurve = curve.filter((_, i) => i % step === 0 || i === curve.length - 1);

  return {
    ok: true,
    matchedCount: matching.length,
    selectedCount: selected.length,
    rebalance,
    curve: compactCurve,
    metrics: {
      totalRet,
      benchRet,
      alpha,
      maxDd: r2(maxDd),
      annVol,
      sharpe,
      winMonths,
      beatBenchMonths,
      totalMonths: Math.max(0, mPts.length - 1),
      sessions: curve.length,
    },
    selectedStocks: stockPerf,
    note: 'Historical simulation using current constituent fundamentals and cached 1Y daily closes (subject to survivorship bias; for research only).',
  };
}
