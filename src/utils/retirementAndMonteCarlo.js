/**
 * Monte Carlo Retirement/Goal Simulation & FIRE Stress-Testing Engine
 */

import { finiteOr } from './planningMath.js';

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const idx = (p / 100) * (sorted.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

export function runMonteCarloSimulation({
  currentCorpus = 2_500_000,
  monthlySip = 50_000,
  years = 15,
  expectedCagr = 12,
  annualVol = 16,
  inflationPct = 6,
  targetAmount = 30_000_000,
  paths = 1000,
  crashYear = 0, // 0 = no forced crash; 1..years = force sequence-of-returns shock in that year
  crashPct = -30,
  seed = 20261219,
} = {}) {
  const yrs = Math.max(1, Math.min(50, Math.round(finiteOr(years, 15))));
  const nPaths = Math.max(100, Math.min(2500, Math.round(finiteOr(paths, 1000))));
  const start = Math.min(1e14, Math.max(0, finiteOr(currentCorpus, 0)));
  const sipAnnual = Math.min(1e12, Math.max(0, finiteOr(monthlySip, 0))) * 12;
  const mu = Math.max(-0.5, Math.min(1.0, finiteOr(expectedCagr, 12) / 100));
  const sigma = Math.max(0.01, Math.min(2.0, finiteOr(annualVol, 16) / 100));
  const inf = Math.max(0, Math.min(0.5, finiteOr(inflationPct, 6) / 100));
  const target = Math.min(1e15, Math.max(1, finiteOr(targetAmount, 1)));
  const forceCrashYr = Math.max(0, Math.min(yrs, Math.round(finiteOr(crashYear, 0))));
  const crashShock = Math.max(-0.8, Math.min(0, finiteOr(crashPct, -30) / 100));

  const rand = mulberry32(Math.trunc(finiteOr(seed, 20261219)) >>> 0);
  const nextNormal = () => {
    const u1 = Math.max(1e-9, rand());
    const u2 = rand();
    return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  };

  // Store wealth across paths for every year 0..yrs
  const yearlyValues = Array.from({ length: yrs + 1 }, () => new Float64Array(nPaths));
  for (let p = 0; p < nPaths; p++) {
    let w = start;
    yearlyValues[0][p] = w;
    for (let y = 1; y <= yrs; y++) {
      let r;
      if (forceCrashYr > 0 && y === forceCrashYr) {
        r = crashShock;
      } else {
        // Log-normal GBM annual step: exp((mu - 0.5*sigma^2) + sigma*Z) - 1
        const drift = Math.log(1 + mu) - 0.5 * sigma * sigma;
        r = Math.exp(drift + sigma * nextNormal()) - 1;
      }
      w = Math.max(0, (w + sipAnnual * 0.5) * (1 + r) + sipAnnual * 0.5);
      yearlyValues[y][p] = w;
    }
  }

  const bands = [];
  for (let y = 0; y <= yrs; y++) {
    const arr = Array.from(yearlyValues[y]).sort((a, b) => a - b);
    const inflDiv = Math.pow(1 + inf, y);
    bands.push({
      year: y,
      p10: Math.round(percentile(arr, 10)),
      p25: Math.round(percentile(arr, 25)),
      p50: Math.round(percentile(arr, 50)),
      p75: Math.round(percentile(arr, 75)),
      p90: Math.round(percentile(arr, 90)),
      realP50: Math.round(percentile(arr, 50) / inflDiv),
    });
  }

  const finalArr = Array.from(yearlyValues[yrs]).sort((a, b) => a - b);
  const hits = finalArr.filter((v) => v >= target).length;
  const realTarget = target / Math.pow(1 + inf, yrs);
  const successRate = Number(((hits / nPaths) * 100).toFixed(1));
  const totalContributed = start + sipAnnual * yrs;

  return {
    years: yrs,
    paths: nPaths,
    targetAmount: target,
    totalContributed: Math.round(totalContributed),
    successRate,
    p10Final: bands[yrs].p10,
    p50Final: bands[yrs].p50,
    p90Final: bands[yrs].p90,
    realP50Final: bands[yrs].realP50,
    realTarget: Math.round(realTarget),
    bands,
  };
}

export function computeFireMetrics({
  currentCorpus = 2_500_000,
  monthlyExpense = 100_000,
  monthlySip = 50_000,
  expectedCagr = 12,
  inflationPct = 6,
  swrPct = 3.5,
  retirementHorizonYears = 20,
} = {}) {
  const cur = Math.min(1e14, Math.max(0, finiteOr(currentCorpus, 0)));
  const annExp = Math.min(1e13, Math.max(12_000, finiteOr(monthlyExpense, 100_000) * 12));
  const sip = Math.min(1e12, Math.max(0, finiteOr(monthlySip, 0)));
  const rNom = Math.max(-0.5, Math.min(1.0, finiteOr(expectedCagr, 12) / 100));
  const inf = Math.max(0, Math.min(0.5, finiteOr(inflationPct, 6) / 100));
  const realRate = (1 + rNom) / (1 + inf) - 1;
  const swr = Math.max(0.02, Math.min(0.08, finiteOr(swrPct, 3.5) / 100));
  const horizon = Math.max(1, Math.min(45, Math.round(finiteOr(retirementHorizonYears, 20))));

  const fireCorpusToday = Math.round(annExp / swr);
  const leanFireCorpus = Math.round((annExp * 0.75) / swr);
  const fatFireCorpus = Math.round((annExp * 1.5) / swr);
  const coastFireNow = realRate > 0 ? Math.round(fireCorpusToday / Math.pow(1 + realRate, horizon)) : fireCorpusToday;
  const progressPct = fireCorpusToday > 0 ? Number(Math.min(100, (cur / fireCorpusToday) * 100).toFixed(1)) : 0;

  // Solve years to FIRE in real (today's purchasing power) terms
  let yearsToFire = null;
  let w = cur;
  const annSip = sip * 12;
  if (w >= fireCorpusToday) {
    yearsToFire = 0;
  } else {
    for (let y = 1; y <= 60; y++) {
      w = Math.max(0, w * (1 + realRate) + annSip);
      if (w >= fireCorpusToday) {
        yearsToFire = y;
        break;
      }
    }
  }

  return {
    annualExpense: annExp,
    fireCorpusToday,
    leanFireCorpus,
    fatFireCorpus,
    coastFireNow,
    coastReached: cur >= coastFireNow,
    progressPct,
    yearsToFire,
    realReturnPct: Number((realRate * 100).toFixed(2)) || 0,
    safeMonthlyWithdrawalNow: Math.round((cur * swr) / 12),
  };
}
