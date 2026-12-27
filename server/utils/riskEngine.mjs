import * as store from '../../db.mjs';
import { isUsHolding, resolveFxRate } from '../config.mjs';
import { computeVarAndStress } from '../../src/utils/valuationAndFactors.js';
import { computeMonthlyReturnsMatrix } from '../../src/utils/planningAdvanced.js';
import { optNum } from '../../src/utils/safePrimitives.js';
import { computeTrailingStopLevel, evaluateTrailingStops, evaluateUserAlerts } from './alertEvaluator.mjs';

const RISK_CACHE_TTL_MS = 300_000;
const MAX_RISK_CACHE = 32;
const riskCache = new Map();

function computeRiskAndBackcast(sub) {
  const portMeta = store.getPortfolioMeta(sub);
  const lightHoldings = store.getHoldingLightRows(sub);
  const fxRate = resolveFxRate(portMeta);
  const chartMeta = store.db
    .prepare('SELECT COUNT(*) AS n, COALESCE(SUM(LENGTH(series_json)), 0) AS b FROM user_charts WHERE sub = ?')
    .get(sub);
  const snapMeta = store.db
    .prepare('SELECT COUNT(*) AS n, MAX(day) AS d, COALESCE(SUM(current), 0) AS s FROM portfolio_snapshots WHERE sub = ?')
    .get(sub);
  const hSig = lightHoldings.map((h) => `${h.market || ''}:${h.sym}:${h.qty}:${h.cur}:${h.sector || ''}`).join(',');
  const cacheKey = `${sub}|${portMeta?.pricesUpdatedAt || ''}|${fxRate}|${chartMeta?.n || 0}:${chartMeta?.b || 0}|${snapMeta?.n || 0}:${snapMeta?.d || ''}:${snapMeta?.s || 0}|${hSig}`;
  const cached = riskCache.get(sub);
  if (cached && cached.key === cacheKey && Date.now() - cached.ts < RISK_CACHE_TTL_MS) {
    return cached.data;
  }

  const port = store.getPortfolio(sub);
  const holdings = port?.holdings || [];
  const wlItems = store.getWatchlistLightRows(sub);
  const holdingMarket = (h) => (isUsHolding(h) ? 'US' : 'IN');
  const holdingBare = (h) => String(h?.sym || '').trim().toUpperCase().replace(/\.(?:US|IN|NS|BO)$/i, '');
  const holdingKey = (h) => `${holdingMarket(h)}:${holdingBare(h)}`;

  const chartCtx = store.buildUserChartResolverContext(sub, { holdings, wlItems });
  const holdingSeries = new Map();
  const dateSet = new Set();
  for (const h of holdings) {
    const qty = optNum(h.qty);
    if (qty == null || qty <= 0) continue;
    const mkt = holdingMarket(h);
    const hk = holdingKey(h);
    const s = store.resolveUserChartForMarket(sub, h.sym, mkt, chartCtx);
    if (!Array.isArray(s) || s.length < 2) continue;
    holdingSeries.set(hk, s);
    for (const pt of s) {
      if (pt && pt[0]) dateSet.add(String(pt[0]).slice(0, 10));
    }
  }
  const allDates = [...dateSet].sort();

  // Build lookup: `${market}:${sym}` -> Map(date -> closeInr) for positive-qty holdings only
  const priceByKey = new Map();
  for (const h of holdings) {
    const qty = optNum(h.qty);
    if (qty == null || qty <= 0) continue;
    const s = holdingSeries.get(holdingKey(h));
    if (!s) continue;
    const isUs = isUsHolding(h);
    // Infer if series is in USD (close near ltpUsd) or already INR (scan backward for last valid close)
    let lastClose = 0;
    for (let i = s.length - 1; i >= 0; i--) {
      const c = optNum(s[i]?.[1]);
      if (c != null && c > 0) {
        lastClose = c;
        break;
      }
    }
    const ltpUsdNum = optNum(h.ltpUsd);
    const ltpInrNum = optNum(h.ltp);
    const mult = isUs && ltpUsdNum != null && ltpUsdNum > 0 && ltpInrNum != null && ltpInrNum > 0 && lastClose > 0 && Math.abs(lastClose - ltpUsdNum) < Math.abs(lastClose - ltpInrNum) ? fxRate : 1;
    const m = new Map();
    for (const pt of s) {
      const c = optNum(pt?.[1]);
      if (pt?.[0] && c != null && c > 0) m.set(String(pt[0]).slice(0, 10), c * mult);
    }
    priceByKey.set(holdingKey(h), m);
  }

  // Chain-linked daily portfolio NAV (eliminates phantom seam jumps when shorter-history/IPO holdings enter mid-series)
  const lastKnown = new Map();
  const navPoints = [];
  let prevDayKnown = null;
  let nav = 1;
  let endTotal = 0;
  for (const d of allDates) {
    let total = 0;
    let covered = 0;
    let prevOverlapVal = 0;
    let curOverlapVal = 0;
    const curSnapshot = new Map();
    for (const h of holdings) {
      const hk = holdingKey(h);
      const m = priceByKey.get(hk);
      const qty = optNum(h.qty);
      if (!m || qty == null || qty <= 0) continue;
      if (m.has(d)) lastKnown.set(hk, m.get(d));
      const px = lastKnown.get(hk);
      if (px != null) {
        curSnapshot.set(hk, px);
        total += px * qty;
        covered += 1;
        if (prevDayKnown && prevDayKnown.has(hk)) {
          prevOverlapVal += prevDayKnown.get(hk) * qty;
          curOverlapVal += px * qty;
        }
      }
    }
    if (covered >= Math.max(1, Math.floor(priceByKey.size * 0.5)) && total > 0) {
      if (navPoints.length > 0 && prevOverlapVal > 0 && curOverlapVal > 0) {
        const dayRet = (curOverlapVal - prevOverlapVal) / prevOverlapVal;
        if (Number.isFinite(dayRet) && dayRet > -0.99) {
          nav *= 1 + dayRet;
        }
      }
      navPoints.push({ day: d, nav });
      endTotal = total;
      prevDayKnown = curSnapshot;
    }
  }
  const endNav = navPoints.length ? navPoints[navPoints.length - 1].nav : 1;
  const backcast = navPoints.map((pt) => ({
    day: pt.day,
    value: Math.max(1, Math.round(endNav > 0 ? endTotal * (pt.nav / endNav) : endTotal)),
  }));

  // Daily returns, max drawdown, volatility, Sharpe, Sortino
  const rets = [];
  let peak = 0;
  let maxDd = 0;
  let maxDdDay = null;
  let bestDay = null;
  let worstDay = null;
  for (let i = 0; i < backcast.length; i++) {
    const v = backcast[i].value;
    if (v > peak) peak = v;
    const dd = peak > 0 ? ((v - peak) / peak) * 100 : 0;
    if (dd < maxDd) {
      maxDd = dd;
      maxDdDay = backcast[i].day;
    }
    if (i > 0) {
      const prev = backcast[i - 1].value;
      const r = prev > 0 ? (v - prev) / prev : 0;
      rets.push(r);
      const pct = r * 100;
      if (!bestDay || pct > bestDay.pct) bestDay = { day: backcast[i].day, pct: Number(pct.toFixed(2)) || 0 };
      if (!worstDay || pct < worstDay.pct) worstDay = { day: backcast[i].day, pct: Number(pct.toFixed(2)) || 0 };
    }
  }

  let annVol = null;
  let annRet = null;
  let sharpe = null;
  let sortino = null;
  if (rets.length >= 20) {
    const rf = 0.065;
    const rfDaily = rf / 252;
    const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
    const variance = rets.reduce((a, b) => a + (b - mean) ** 2, 0) / (rets.length - 1);
    const std = Math.sqrt(variance);
    // Standard Sortino downside deviation over all N observations relative to daily risk-free MAR
    const downSqSum = rets.reduce((acc, r) => {
      const d = Math.min(0, r - rfDaily);
      return acc + d * d;
    }, 0);
    const downStd = Math.sqrt(downSqSum / rets.length);
    const rawAnnVol = std * Math.sqrt(252) * 100;
    annVol = Number.isFinite(rawAnnVol) ? (Number(rawAnnVol.toFixed(2)) || 0) : null;
    const totalMult = backcast[backcast.length - 1].value / backcast[0].value;
    const years = Math.max(0.08, rets.length / 252);
    const rawAnn = (Math.pow(totalMult, 1 / years) - 1) * 100;
    annRet = Number.isFinite(rawAnn) ? (Number(rawAnn.toFixed(2)) || 0) : null;
    if (std > 0 && Number.isFinite(std)) {
      const rawSharpe = ((mean - rfDaily) / std) * Math.sqrt(252);
      if (Number.isFinite(rawSharpe)) sharpe = Number(rawSharpe.toFixed(2)) || 0;
    }
    if (downStd > 0 && Number.isFinite(downStd)) {
      const rawSortino = ((mean - rfDaily) / downStd) * Math.sqrt(252);
      if (Number.isFinite(rawSortino)) sortino = Number(rawSortino.toFixed(2)) || 0;
    }
  }

  // Correlation matrix for top 14 holdings by current value (market-scoped to avoid IN/US bare-symbol collisions)
  const topHoldings = [...holdings]
    .filter((h) => priceByKey.has(holdingKey(h)))
    .sort((a, b) => (optNum(b.cur) ?? 0) - (optNum(a.cur) ?? 0))
    .slice(0, 14);
  const topItems = [];
  const retMaps = new Map();
  for (const h of topHoldings) {
    const hk = holdingKey(h);
    if (retMaps.has(hk)) continue;
    const s = holdingSeries.get(hk);
    if (!Array.isArray(s) || s.length < 2) continue;
    const mkt = holdingMarket(h);
    const sym = holdingBare(h) || h.sym;
    topItems.push({ sym, market: mkt, key: hk });
    const rm = new Map();
    for (let i = 1; i < s.length; i++) {
      const p0 = optNum(s[i - 1]?.[1]);
      const p1 = optNum(s[i]?.[1]);
      if (s[i]?.[0] && p0 != null && p1 != null && p0 > 0 && p1 > 0) {
        rm.set(String(s[i][0]).slice(0, 10), Math.log(p1 / p0));
      }
    }
    retMaps.set(hk, rm);
  }

  const topSyms = topItems.map((it) => it.sym);
  const topMarkets = topItems.map((it) => it.market);
  const matrix = topItems.map(() => topItems.map(() => 1));
  const highPairs = [];
  for (let i = 0; i < topItems.length; i++) {
    for (let j = i + 1; j < topItems.length; j++) {
      const a = retMaps.get(topItems[i].key);
      const b = retMaps.get(topItems[j].key);
      const xs = [];
      const ys = [];
      for (const [d, vx] of a) {
        if (b.has(d)) {
          xs.push(vx);
          ys.push(b.get(d));
        }
      }
      let corr = 0;
      if (xs.length >= 20) {
        const mx = xs.reduce((s, v) => s + v, 0) / xs.length;
        const my = ys.reduce((s, v) => s + v, 0) / ys.length;
        let num = 0;
        let dx = 0;
        let dy = 0;
        for (let k = 0; k < xs.length; k++) {
          const ax = xs[k] - mx;
          const ay = ys[k] - my;
          num += ax * ay;
          dx += ax * ax;
          dy += ay * ay;
        }
        const rawCorr = dx > 0 && dy > 0 ? num / Math.sqrt(dx * dy) : 0;
        corr = Number.isFinite(rawCorr) ? (Number(Math.max(-1, Math.min(1, rawCorr)).toFixed(2)) || 0) : 0;
      }
      matrix[i][j] = corr;
      matrix[j][i] = corr;
      if (corr >= 0.65) {
        highPairs.push({
          a: topItems[i].sym,
          aMarket: topItems[i].market,
          b: topItems[j].sym,
          bMarket: topItems[j].market,
          corr,
        });
      }
    }
  }
  highPairs.sort((x, y) => y.corr - x.corr);

  const rawPortCur = optNum(port?.summary?.current);
  const totalVal = rawPortCur != null && rawPortCur > 0
    ? rawPortCur
    : (backcast.length ? backcast[backcast.length - 1].value : 0);
  const varAndStress = computeVarAndStress({
    holdings,
    dailyReturns: rets,
    totalValue: totalVal,
    fxRate,
  });

  // Use constant-qty backcast for monthly calendar so capital inflows/outflows in daily snapshots don't create seam jumps.
  // Fall back to saved daily snapshots only when backcast history is unavailable (< 2 points).
  const snaps = store.getPortfolioSnapshots(sub, 1825) || [];
  const calendarSeries = backcast.length >= 2
    ? backcast
    : snaps
        .filter((sn) => {
          const v = optNum(sn?.current);
          return Boolean(sn?.day) && v != null && v > 0;
        })
        .map((sn) => ({ day: String(sn.day).slice(0, 10), value: optNum(sn.current) }));
  const monthlyMatrix = computeMonthlyReturnsMatrix(calendarSeries);

  const result = {
    backcast,
    coveredCount: priceByKey.size,
    totalHoldings: holdings.length,
    metrics: {
      annRet,
      annVol,
      maxDd: Number(maxDd.toFixed(2)) || 0,
      maxDdDay,
      sharpe,
      sortino,
      bestDay,
      worstDay,
      sessions: rets.length,
    },
    correlation: { syms: topSyms, markets: topMarkets, items: topItems, matrix, highPairs: highPairs.slice(0, 12) },
    varAndStress,
    monthlyMatrix,
  };
  if (riskCache.size >= MAX_RISK_CACHE) {
    riskCache.delete(riskCache.keys().next().value);
  }
  riskCache.set(sub, { key: cacheKey, ts: Date.now(), data: result });
  return result;
}

function clearRiskCache(sub) {
  if (sub) riskCache.delete(sub);
  else riskCache.clear();
}

export { computeRiskAndBackcast, computeTrailingStopLevel, evaluateTrailingStops, evaluateUserAlerts, clearRiskCache };
