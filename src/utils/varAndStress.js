// Portfolio Value-at-Risk (VaR / CVaR) & Historical Crisis Stress Tester.
// Zero external dependencies — shared across browser and Node.

import { isUsHolding, parseMetricNum } from './format.js';
import { finiteOr, round1, round2, safePositiveFx } from './planningMath.js';

const CRISIS_SCENARIOS = [
  {
    id: 'covid_2020',
    name: '2020 Liquidity Crash',
    desc: 'Broad equity selloff (-32% Nifty, -28% S&P), defensives hold better, cyclicals hit harder',
    shockFn: (h) => {
      const sec = String(h.sector || '').toLowerCase();
      if (/pharma|health|consumer|fmcg|\bit\b|software|tech/.test(sec)) return isUsHolding(h) ? -0.22 : -0.18;
      if (/bank|nbfc|real estate|\brealty\b|auto|metal|infra|capital/.test(sec)) return -0.38;
      return isUsHolding(h) ? -0.28 : -0.31;
    },
  },
  {
    id: 'tech_2022',
    name: '2022 Rate-Hike / Tech Drawdown',
    desc: 'Long-duration growth & IT/US Tech drop -32%, banks/energy/value resilient',
    shockFn: (h) => {
      const sec = String(h.sector || '').toLowerCase();
      if (/tech|\bit\b|software|cloud|digital|telecom/.test(sec)) return -0.32;
      if (/oil|gas|energy|power|bank|defence|metal/.test(sec)) return -0.06;
      return isUsHolding(h) ? -0.22 : -0.12;
    },
  },
  {
    id: 'india_corr',
    name: 'India Domestic Correction (-15%)',
    desc: 'Nifty -15% domestic pullback, mid/small-caps -22%, US equities flat',
    shockFn: (h) => {
      if (isUsHolding(h)) return 0.0;
      return h.inNifty50 ? -0.14 : -0.21;
    },
  },
  {
    id: 'inr_depreciation',
    name: 'INR -10% Currency Shock',
    desc: 'USD/INR weakens +10% (US equities & Indian IT/Pharma export earners gain; importers slip)',
    shockFn: (h) => {
      if (isUsHolding(h)) return 0.10;
      const sec = String(h.sector || '').toLowerCase();
      if (/\bit\b|information technology|software|pharma|health/.test(sec)) return 0.05;
      if (/oil|gas|auto|aviation|bank/.test(sec)) return -0.04;
      return -0.02;
    },
  },
  {
    id: 'rate_hike_100',
    name: 'Surprise +100 bps Rate Hike',
    desc: 'Bond yields spike; realty, NBFCs & high-P/E growth contract',
    shockFn: (h) => {
      const sec = String(h.sector || '').toLowerCase();
      const pe = parseMetricNum(h.fundamentals?.pe);
      const isBankEntity =
        h.fundamentals?._typed?.de?.status === 'bank' ||
        /^bank$/i.test(String(h.fundamentals?.de || '').trim()) ||
        (/\bbank\b/i.test(String(h.name || '')) && !/\bnbfc\b/i.test(String(h.name || '')));
      if (/real estate|\brealty\b|infra|power/.test(sec) || (/\bnbfc\b/.test(sec) && !isBankEntity)) return -0.14;
      if (pe != null && pe > 45) return -0.13;
      if (/bank|insurance/.test(sec)) return -0.04;
      return -0.07;
    },
  },
  {
    id: 'global_stagflation',
    name: 'Global Risk-Off & Commodity Spike',
    desc: 'Equities -18%, metals/energy/gold hedge +6%',
    shockFn: (h) => {
      const sec = String(h.sector || '').toLowerCase();
      const symName = `${h.sym || ''} ${h.name || ''}`;
      if (
        /metal|mining|oil|gas|energy|commodity|\b(?:gold|silver|bullion)\b/.test(sec) ||
        /\b(?:gold|silver|bullion)\b|goldbees|goldcase|setfgold|goldietf|hdfcgold|silverbees/i.test(symName)
      ) return 0.06;
      return isUsHolding(h) ? -0.19 : -0.16;
    },
  },
];

export function computeVarAndStress({
  holdings = [],
  dailyReturns = [],
  totalValue = 0,
  fxRate = 86,
} = {}) {
  const safeFx = safePositiveFx(fxRate, 86);
  const list = (Array.isArray(holdings) ? holdings : []).filter((h) => h && finiteOr(h.cur, 0) > 0);
  const listSum = list.reduce((a, h) => a + finiteOr(h.cur, 0), 0);
  const curVal = finiteOr(totalValue, 0) > 0
    ? finiteOr(totalValue, 0)
    : listSum;

  const cleanRets = (Array.isArray(dailyReturns) ? dailyReturns : [])
    .map((r) => finiteOr(r, NaN))
    .filter((r) => Number.isFinite(r) && r > -1 && r < 10);
  let var95Pct = 0;
  let var99Pct = 0;
  let cvar95Pct = 0;
  let cvar99Pct = 0;
  let dailyStd = 0;
  let method = cleanRets.length >= 20 ? 'historical' : 'parametric';

  if (cleanRets.length >= 20) {
    const sorted = [...cleanRets].sort((a, b) => a - b);
    const idx95 = Math.max(0, Math.floor(sorted.length * 0.05));
    const idx99 = Math.max(0, Math.floor(sorted.length * 0.01));
    var95Pct = Math.abs(Math.min(0, sorted[idx95])) * 100;
    var99Pct = Math.abs(Math.min(0, sorted[idx99])) * 100;
    const tail95 = sorted.slice(0, Math.max(1, idx95 + 1));
    const tail99 = sorted.slice(0, Math.max(1, idx99 + 1));
    cvar95Pct = Math.abs(Math.min(0, tail95.reduce((a, b) => a + b, 0) / tail95.length)) * 100;
    cvar99Pct = Math.abs(Math.min(0, tail99.reduce((a, b) => a + b, 0) / tail99.length)) * 100;
    const mean = cleanRets.reduce((a, b) => a + b, 0) / cleanRets.length;
    const variance = cleanRets.reduce((a, b) => a + (b - mean) ** 2, 0) / (cleanRets.length - 1);
    const rawStd = Math.sqrt(Math.max(0, variance));
    dailyStd = Number.isFinite(rawStd) ? rawStd : 0;
  } else if (list.length > 0 && curVal > 0) {
    method = 'parametric';
    const wtDenom = Math.max(curVal, listSum);
    let wtAnnualVol = 0;
    for (const h of list) {
      const w = finiteOr(h.cur, 0) / wtDenom;
      const hv = finiteOr(h.tech?.hv20, NaN);
      const atrP = finiteOr(h.tech?.atrPct, NaN);
      const estVol = Number.isFinite(hv) && hv > 0 ? hv : (Number.isFinite(atrP) && atrP > 0 ? atrP * 11 : 22);
      wtAnnualVol += w * estVol;
    }
    const divFactor = list.length >= 10 ? 0.75 : list.length >= 4 ? 0.85 : 1;
    dailyStd = ((wtAnnualVol * divFactor) / 100) / Math.sqrt(252);
    var95Pct = dailyStd * 1.645 * 100;
    var99Pct = dailyStd * 2.326 * 100;
    cvar95Pct = dailyStd * 2.063 * 100;
    cvar99Pct = dailyStd * 2.665 * 100;
  }

  const sqrt10 = Math.sqrt(10);
  const nonNeg = (n) => (Number.isFinite(n) && n > 0 ? n : 0);
  const packMetrics = (v95, v99, cv95, cv99, std) => {
    const s95 = nonNeg(v95);
    const s99 = nonNeg(v99);
    const sc95 = nonNeg(cv95);
    const sc99 = nonNeg(cv99);
    const sStd = nonNeg(std);
    return {
      annVolPct: round2(sStd * Math.sqrt(252) * 100),
      var95_1dPct: round2(s95),
      var95_1dInr: Math.round((curVal * s95) / 100),
      cvar95_1dPct: round2(sc95),
      cvar95_1dInr: Math.round((curVal * sc95) / 100),
      var99_1dPct: round2(s99),
      var99_1dInr: Math.round((curVal * s99) / 100),
      cvar99_1dPct: round2(sc99),
      cvar99_1dInr: Math.round((curVal * sc99) / 100),
      var95_10dPct: round2(s95 * sqrt10),
      var95_10dInr: Math.round((curVal * s95 * sqrt10) / 100),
      var99_10dPct: round2(s99 * sqrt10),
      var99_10dInr: Math.round((curVal * s99 * sqrt10) / 100),
    };
  };

  const paramV95 = dailyStd * 1.645 * 100;
  const paramV99 = dailyStd * 2.326 * 100;
  const paramCv95 = dailyStd * 2.063 * 100;
  const paramCv99 = dailyStd * 2.665 * 100;
  const parametric = packMetrics(paramV95, paramV99, paramCv95, paramCv99, dailyStd);
  const historical = method === 'historical' ? packMetrics(var95Pct, var99Pct, cvar95Pct, cvar99Pct, dailyStd) : null;

  const varMetrics = {
    method,
    sessions: cleanRets.length,
    totalValue: round2(curVal),
    ...packMetrics(var95Pct, var99Pct, cvar95Pct, cvar99Pct, dailyStd),
    historical,
    parametric,
  };

  const scenarios = CRISIS_SCENARIOS.map((sc) => {
    let impactInr = 0;
    const stockImpacts = [];
    for (const h of list) {
      const cur = finiteOr(h.cur, 0);
      const shock = sc.shockFn(h);
      const delta = cur * shock;
      impactInr += delta;
      stockImpacts.push({
        sym: h.sym,
        market: isUsHolding(h) ? 'US' : 'IN',
        shockPct: round1(shock * 100),
        deltaInr: Math.round(delta) || 0,
        deltaUsd: round2(delta / safeFx),
      });
    }
    stockImpacts.sort((a, b) => a.deltaInr - b.deltaInr);
    return {
      id: sc.id,
      name: sc.name,
      desc: sc.desc,
      impactInr: Math.round(impactInr) || 0,
      impactPct: curVal > 0 ? round2((impactInr / curVal) * 100) : 0,
      worstHit: stockImpacts.filter((x) => x.deltaInr < 0).slice(0, 4),
      bestHedges: [...stockImpacts].sort((a, b) => b.deltaInr - a.deltaInr).filter((x) => x.deltaInr > 0).slice(0, 3),
    };
  });

  return { varMetrics, scenarios };
}
