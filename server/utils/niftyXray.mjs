import * as store from '../../db.mjs';
import { isUsHolding } from '../config.mjs';
import { optNum } from '../../src/utils/safePrimitives.js';

const r2 = (n) => (Number.isFinite(n) ? (Number(n.toFixed(2)) || 0) : 0);
const r1 = (n) => (Number.isFinite(n) ? (Number(n.toFixed(1)) || 0) : 0);
const numOpt = optNum;

const XRAY_CACHE_TTL_MS = 300_000;
const MAX_XRAY_CACHE = 32;
const xrayCache = new Map();

/**
 * Portfolio vs Nifty 50 / Nifty 500 X-Ray, Active Share, Sector Deltas,
 * Missing Heavyweight Leaders, and Beta / Alpha / Capture Ratios.
 */
export function computePortfolioXrayImpl(sub, getCachedIndexChartsAndBench) {
  const portMeta = store.getPortfolioMeta(sub);
  const allLightHoldings = store.getHoldingLightRows(sub);
  const holdings = allLightHoldings.filter((h) => {
    const cur = numOpt(h?.cur);
    return !isUsHolding(h) && cur !== null && cur > 0;
  });
  const inSt = store.getIndexStatus();
  const chartMeta = store.db
    .prepare('SELECT COUNT(*) AS n, COALESCE(SUM(LENGTH(series_json)), 0) AS b FROM user_charts WHERE sub = ?')
    .get(sub);
  const hSig = holdings.map((h) => `${h.sym}:${h.cur}:${h.score ?? ''}:${h.sector || ''}`).join(',');
  const cacheKey = `${store.getDbVersionToken()}|${sub}|${portMeta?.pricesUpdatedAt || ''}|${inSt.updatedAt || ''}:${inSt.pricesUpdatedAt || ''}:${inSt.total || 0}|${chartMeta?.n || 0}:${chartMeta?.b || 0}|${hSig}`;
  const cached = xrayCache.get(sub);
  if (cached && cached.key === cacheKey && Date.now() - cached.ts < XRAY_CACHE_TTL_MS) {
    return cached.data;
  }
  const n500 = store.getIndexStocks('NIFTY500');
  const bySym = new Map(n500.map((s) => [s.sym, s]));
  const n50 = n500.filter((s) => s.inNifty50);

  const totalInCur = holdings.reduce((a, h) => a + Math.max(0, numOpt(h.cur) ?? 0), 0);
  const buckets = {
    nifty50: { label: 'Nifty 50', count: 0, cur: 0, wt: 0, scoreSum: 0, scoreCnt: 0 },
    next50: { label: 'Nifty Next 50', count: 0, cur: 0, wt: 0, scoreSum: 0, scoreCnt: 0 },
    midSmall400: { label: 'Nifty Mid/Small 400', count: 0, cur: 0, wt: 0, scoreSum: 0, scoreCnt: 0 },
    offIndex: { label: 'Off-Index / ETFs', count: 0, cur: 0, wt: 0, scoreSum: 0, scoreCnt: 0 },
  };

  const portWtBySym = new Map();
  const portSectorWt = new Map();
  for (const h of holdings) {
    const cur = Math.max(0, numOpt(h.cur) ?? 0);
    const wt = totalInCur > 0 ? (cur / totalInCur) * 100 : 0;
    portWtBySym.set(h.sym, (portWtBySym.get(h.sym) || 0) + wt);
    const idxSt = bySym.get(h.sym);
    const bKey = idxSt?.inNifty50
      ? 'nifty50'
      : idxSt?.inNifty100
      ? 'next50'
      : idxSt?.inNifty500
      ? 'midSmall400'
      : 'offIndex';
    const b = buckets[bKey];
    b.count += 1;
    b.cur += cur;
    const hScore = numOpt(h.score);
    if (hScore != null) {
      b.scoreSum += hScore;
      b.scoreCnt += 1;
    }
    const sec = idxSt?.sector || h.sector || 'Other';
    portSectorWt.set(sec, (portSectorWt.get(sec) || 0) + wt);
  }

  for (const b of Object.values(buckets)) {
    b.cur = Math.round(b.cur);
    b.wt = totalInCur > 0 ? r1((b.cur / totalInCur) * 100) : 0;
    b.avgScore = b.scoreCnt > 0 ? r1(b.scoreSum / b.scoreCnt) : null;
    delete b.scoreSum;
    delete b.scoreCnt;
  }

  const calcBenchWeights = (list) => {
    const posMcap = (s) => {
      const m = numOpt(s.mcapCr);
      return m != null && m > 0 ? m : 0;
    };
    const totMcap = list.reduce((a, s) => a + posMcap(s), 0);
    const symWt = new Map();
    const secWt = new Map();
    for (const s of list) {
      const w = totMcap > 0
        ? (posMcap(s) / totMcap) * 100
        : (list.length > 0 ? 100 / list.length : 0);
      symWt.set(s.sym, w);
      const sec = s.sector || 'Other';
      secWt.set(sec, (secWt.get(sec) || 0) + w);
    }
    return { symWt, secWt };
  };

  const n50W = calcBenchWeights(n50);
  const n500W = calcBenchWeights(n500);

  const calcActiveShare = (benchSymWt) => {
    if (!totalInCur || benchSymWt.size === 0) return null;
    const allSyms = new Set([...portWtBySym.keys(), ...benchSymWt.keys()]);
    let diffSum = 0;
    for (const s of allSyms) {
      diffSum += Math.abs((portWtBySym.get(s) || 0) - (benchSymWt.get(s) || 0));
    }
    return r1(Math.min(100, diffSum / 2));
  };

  const activeShareN50 = calcActiveShare(n50W.symWt);
  const activeShareN500 = calcActiveShare(n500W.symWt);

  const allSectors = new Set([...portSectorWt.keys(), ...n50W.secWt.keys(), ...n500W.secWt.keys()]);
  const sectorDeltas = [...allSectors]
    .map((sector) => {
      const portWt = r1(portSectorWt.get(sector) || 0);
      const n50Wt = r1(n50W.secWt.get(sector) || 0);
      const n500Wt = r1(n500W.secWt.get(sector) || 0);
      return {
        sector,
        portWt,
        n50Wt,
        n500Wt,
        deltaN50: r1(portWt - n50Wt),
        deltaN500: r1(portWt - n500Wt),
      };
    })
    .filter((x) => x.portWt >= 0.5 || x.n50Wt >= 1.5 || x.n500Wt >= 2)
    .sort((a, b) => Math.abs(b.deltaN50) - Math.abs(a.deltaN50))
    .slice(0, 14);

  const missingLeaders = n500
    .filter((s) => s.inNifty100 && !portWtBySym.has(s.sym))
    .sort((a, b) => (b.mcapCr || 0) - (a.mcapCr || 0))
    .slice(0, 12)
    .map((s) => ({
      sym: s.sym,
      name: s.name,
      sector: s.sector,
      inNifty50: s.inNifty50,
      n50Wt: r2(n50W.symWt.get(s.sym) || 0),
      ltp: s.ltp,
      dayPct: s.dayPct,
      score: s.score,
      signal: s.signal,
      pe: s.fundamentals?.pe || '-',
      roe: s.fundamentals?.roe || '-',
      ret1Y: s.tech?.ret1Y ?? null,
    }));

  let beta = null;
  let alphaAnn = null;
  let upCapture = null;
  let downCapture = null;
  let rSquared = null;

  if (holdings.length > 0 && n50.length > 0) {
    const { map: idxChartMap, n50Bench: benchCurve } = getCachedIndexChartsAndBench();
    const wlItems = store.getWatchlistLightRows(sub);
    const chartCtx = store.buildUserChartResolverContext(sub, { holdings: allLightHoldings, wlItems });
    const benchRet = new Map();
    for (let i = 1; i < benchCurve.length; i++) {
      const p0 = benchCurve[i - 1].val;
      const p1 = benchCurve[i].val;
      if (p0 > 0 && p1 > 0) benchRet.set(benchCurve[i].day, (p1 - p0) / p0);
    }

    const hSeries = [];
    for (const h of holdings) {
      const isUsH = isUsHolding(h);
      const userSer = store.resolveUserChartForMarket(sub, h.sym, isUsH ? 'US' : 'IN', chartCtx);
      const ser = (userSer.length ? userSer : null) || (!isUsH ? idxChartMap.get(h.sym) : null);
      if (!Array.isArray(ser) || ser.length < 30) continue;
      const rm = new Map();
      for (let i = 1; i < ser.length; i++) {
        const p0 = numOpt(ser[i - 1]?.[1]);
        const p1 = numOpt(ser[i]?.[1]);
        if (ser[i]?.[0] && p0 != null && p1 != null && p0 > 0 && p1 > 0) {
          rm.set(String(ser[i][0]).slice(0, 10), (p1 - p0) / p0);
        }
      }
      if (rm.size >= 20) hSeries.push({ w: Math.max(0, numOpt(h.cur) ?? 0), rm });
    }

    const xs = [];
    const ys = [];
    let upPort = 1;
    let upBench = 1;
    let dnPort = 1;
    let dnBench = 1;
    for (const [d, rb] of benchRet) {
      let wSum = 0;
      let rSum = 0;
      for (const hs of hSeries) {
        if (hs.rm.has(d)) {
          wSum += hs.w;
          rSum += hs.w * hs.rm.get(d);
        }
      }
      if (wSum > totalInCur * 0.35) {
        const rp = rSum / wSum;
        xs.push(rb);
        ys.push(rp);
        if (rb > 0) {
          upPort *= 1 + rp;
          upBench *= 1 + rb;
        } else if (rb < 0) {
          dnPort *= 1 + rp;
          dnBench *= 1 + rb;
        }
      }
    }

    if (xs.length >= 30) {
      const mx = xs.reduce((a, v) => a + v, 0) / xs.length;
      const my = ys.reduce((a, v) => a + v, 0) / ys.length;
      let cov = 0;
      let varX = 0;
      let varY = 0;
      for (let i = 0; i < xs.length; i++) {
        const dx = xs[i] - mx;
        const dy = ys[i] - my;
        cov += dx * dy;
        varX += dx * dx;
        varY += dy * dy;
      }
      if (varX > 0 && Number.isFinite(varX)) {
        const rawBeta = cov / varX;
        if (Number.isFinite(rawBeta)) {
          beta = r2(rawBeta);
          const rfDaily = 0.065 / 252;
          const dailyAlpha = (my - rfDaily) - beta * (mx - rfDaily);
          if (Number.isFinite(dailyAlpha)) alphaAnn = r2(dailyAlpha * 252 * 100);
        }
        if (varY > 0 && Number.isFinite(varY)) {
          const corr = cov / Math.sqrt(varX * varY);
          if (Number.isFinite(corr)) rSquared = r1(Math.min(100, Math.max(0, corr * corr * 100)));
        }
      }
      if (Number.isFinite(upPort) && Number.isFinite(upBench) && upBench > 1.001) {
        const uc = ((upPort - 1) / (upBench - 1)) * 100;
        if (Number.isFinite(uc)) upCapture = r1(uc);
      }
      if (Number.isFinite(dnPort) && Number.isFinite(dnBench) && dnBench < 0.999) {
        const dc = ((dnPort - 1) / (dnBench - 1)) * 100;
        if (Number.isFinite(dc)) downCapture = r1(dc);
      }
    }
  }

  const result = {
    totalInCur: Math.round(totalInCur),
    inHoldingsCount: holdings.length,
    buckets: Object.values(buckets),
    activeShareN50,
    activeShareN500,
    beta,
    alphaAnn,
    rSquared,
    upCapture,
    downCapture,
    sectorDeltas,
    missingLeaders,
  };
  if (xrayCache.size >= MAX_XRAY_CACHE) {
    xrayCache.delete(xrayCache.keys().next().value);
  }
  xrayCache.set(sub, { key: cacheKey, ts: Date.now(), data: result });
  return result;
}

export function clearXrayCache(sub) {
  if (sub) xrayCache.delete(sub);
  else xrayCache.clear();
}
