// Pure DCF & Reverse-DCF Intrinsic Valuation Calculator.
// Zero external dependencies — shared across browser and Node evals.

import { isUsHolding } from './format.js';
import { readTypedMetric } from './indicatorFundamentals.js';
import { clamp, finiteOr, round1, round2, safePositiveFx } from './planningMath.js';

export function deriveStockDcfInputs(stock, showUsd = false, fxRate = 86) {
  const safeFx = safePositiveFx(fxRate, 86);
  const isUs = isUsHolding(stock);
  const useUsd = Boolean(showUsd && isUs);
  const rawLtpInr = finiteOr(stock?.ltp, 0);
  const rawLtpUsd = finiteOr(stock?.ltpUsd, 0);
  const price = useUsd
    ? (rawLtpUsd > 0 ? rawLtpUsd : rawLtpInr / safeFx)
    : rawLtpInr;

  const f = stock?.fundamentals || {};
  const peM = readTypedMetric(f, 'pe');
  const pbM = readTypedMetric(f, 'pb');
  const roeM = readTypedMetric(f, 'roe');
  const patM = readTypedMetric(f, 'patGrowth');
  const revM = readTypedMetric(f, 'revGrowth');

  const isEtf = stock?.tier === 'D' || peM.status === 'etf';
  const pe = peM.status === 'ok' ? peM.val : null;
  const pb = pbM.status === 'ok' ? pbM.val : null;
  const roe = roeM.val;
  const patG = patM.val;
  const revG = revM.val;

  // Never fabricate EPS for ETFs, loss-making equities, or one-off distorted P/E (*)
  const isNegPe = peM.status === 'loss';
  const isDistortedPe = peM.status === 'distorted';
  let basePerShare = 0;
  if (!isEtf && !isNegPe && price > 0) {
    if (!isDistortedPe && pe != null && pe > 0 && pe < 400) {
      basePerShare = price / pe;
    } else if (pb != null && pb > 0 && roe != null && roe > 0) {
      basePerShare = (price / pb) * (roe / 100);
    }
  }

  const safePatG = (isNegPe || isDistortedPe || patM.status === 'loss' || patM.status === 'distorted') && patG != null && patG > 0 ? null : patG;
  const rawGrowth = safePatG != null ? safePatG : (revG != null ? revG : (isUs ? 12 : 14));
  const growthRatePct = clamp(round1(rawGrowth), 2, 30);
  const discountRatePct = isUs ? 9.5 : 12.0;
  const terminalGrowthPct = isUs ? 3.0 : 5.0;
  const terminalMultiple = isUs ? 18 : 16;

  return {
    price: round2(Math.max(0, price)),
    basePerShare: round2(Math.max(0, basePerShare)),
    growthRatePct,
    discountRatePct,
    terminalGrowthPct,
    terminalMultiple,
    years: 5,
    marginOfSafetyPct: 20,
    netDebtPerShare: 0,
    isUs,
    currency: useUsd ? 'USD' : 'INR',
  };
}

export function computeDcfValuation({
  price = 0,
  basePerShare = 0,
  growthRatePct = 12,
  terminalGrowthPct = 4.5,
  discountRatePct = 12,
  years = 5,
  terminalMultiple = 16,
  terminalMethod = 'blend', // 'gordon' | 'multiple' | 'blend'
  netDebtPerShare = 0,
  marginOfSafetyPct = 20,
} = {}) {
  const safePrice = Math.max(0, finiteOr(price, 0));
  const base = Math.max(0, finiteOr(basePerShare, 0));
  const g = clamp(finiteOr(growthRatePct, 12), -30, 80) / 100;
  const wacc = clamp(finiteOr(discountRatePct, 12), 4, 30) / 100;
  const tg = clamp(finiteOr(terminalGrowthPct, 4.5), 0, Math.min(8, wacc * 100 - 1)) / 100;
  const nYears = clamp(Math.round(finiteOr(years, 5)), 3, 15);
  const mult = clamp(finiteOr(terminalMultiple, 16), 4, 50);
  const netDebt = finiteOr(netDebtPerShare, 0);
  const mos = clamp(finiteOr(marginOfSafetyPct, 20), 0, 60) / 100;

  const evalSingle = (rWacc, rTg, rG) => {
    if (base <= 0) return 0;
    if (terminalMethod !== 'multiple' && rWacc <= rTg + 0.0025) return 0;
    let pvFlows = 0;
    let cf = base;
    for (let t = 1; t <= nYears; t += 1) {
      const fade = t > Math.ceil(nYears / 2) ? 0.85 : 1;
      cf *= (1 + rG * fade);
      pvFlows += cf / Math.pow(1 + rWacc, t);
    }
    const gordonTv = rWacc > rTg + 0.0025 ? (cf * (1 + rTg)) / (rWacc - rTg) : 0;
    const multipleTv = cf * mult;
    const tv = terminalMethod === 'gordon'
      ? gordonTv
      : terminalMethod === 'multiple'
      ? multipleTv
      : (gordonTv + multipleTv) / 2;
    const pvTv = tv / Math.pow(1 + rWacc, nYears);
    return Math.max(0, pvFlows + pvTv - netDebt);
  };

  let pvCashflows = 0;
  let curCf = base;
  const projections = [];
  for (let t = 1; t <= nYears; t += 1) {
    const fade = t > Math.ceil(nYears / 2) ? 0.85 : 1;
    curCf *= (1 + g * fade);
    const pv = curCf / Math.pow(1 + wacc, t);
    pvCashflows += pv;
    projections.push({ year: t, cf: round2(curCf), pv: round2(pv) });
  }
  const gordonTv = base > 0 && wacc > tg + 0.0025 ? (curCf * (1 + tg)) / (wacc - tg) : 0;
  const multipleTv = curCf * mult;
  const tvUsed = terminalMethod === 'gordon'
    ? gordonTv
    : terminalMethod === 'multiple'
    ? multipleTv
    : (gordonTv + multipleTv) / 2;
  const pvTerminal = tvUsed / Math.pow(1 + wacc, nYears);
  const intrinsicValue = Math.max(0, pvCashflows + pvTerminal - netDebt);
  const buyBelowPrice = intrinsicValue * (1 - mos);
  const upsidePct = safePrice > 0 ? ((intrinsicValue - safePrice) / safePrice) * 100 : 0;
  const verdict = upsidePct >= 15 ? 'Undervalued' : upsidePct <= -15 ? 'Overvalued' : 'Fairly Valued';

  const waccSteps = [-0.02, -0.01, 0, 0.01, 0.02].map((d) => clamp(wacc + d, 0.04, 0.30));
  const tgSteps = [-0.01, -0.005, 0, 0.005, 0.01].map((d) => clamp(tg + d, 0, 0.08));
  const sensitivity = waccSteps.map((rw) => ({
    waccPct: round1(rw * 100),
    cells: tgSteps.map((rt) => {
      const validCell = terminalMethod === 'multiple' || rw > rt + 0.0025;
      const val = validCell ? evalSingle(rw, rt, g) : 0;
      const up = safePrice > 0 && val > 0 ? ((val - safePrice) / safePrice) * 100 : 0;
      return { tgPct: round1(rt * 100), value: round2(val), upsidePct: round1(up) };
    }),
  }));

  return {
    intrinsicValue: round2(intrinsicValue),
    pvCashflows: round2(pvCashflows),
    pvTerminal: round2(pvTerminal),
    gordonFairValue: round2(Math.max(0, pvCashflows + gordonTv / Math.pow(1 + wacc, nYears) - netDebt)),
    multipleFairValue: round2(Math.max(0, pvCashflows + multipleTv / Math.pow(1 + wacc, nYears) - netDebt)),
    buyBelowPrice: round2(buyBelowPrice),
    upsidePct: round1(upsidePct),
    verdict,
    projections,
    tgHeaders: tgSteps.map((rt) => round1(rt * 100)),
    sensitivity,
  };
}

export function solveReverseDcf({
  price = 0,
  basePerShare = 0,
  discountRatePct = 12,
  terminalGrowthPct = 4.5,
  years = 5,
  terminalMultiple = 16,
  terminalMethod = 'blend',
  netDebtPerShare = 0,
} = {}) {
  const target = finiteOr(price, 0);
  const base = finiteOr(basePerShare, 0);
  if (!(target > 0) || !(base > 0)) return { impliedGrowthPct: null, feasible: false };

  let lo = -30;
  let hi = 80;
  const f = (gPct) => computeDcfValuation({
    price: target,
    basePerShare: base,
    growthRatePct: gPct,
    terminalGrowthPct,
    discountRatePct,
    years,
    terminalMultiple,
    terminalMethod,
    netDebtPerShare,
  }).intrinsicValue - target;

  const fLo = f(lo);
  const fHi = f(hi);
  if (fLo > 0) return { impliedGrowthPct: lo, feasible: true, clamped: 'low' };
  if (fHi < 0) return { impliedGrowthPct: hi, feasible: true, clamped: 'high' };

  for (let i = 0; i < 32; i += 1) {
    const mid = (lo + hi) / 2;
    if (f(mid) >= 0) hi = mid;
    else lo = mid;
  }
  return { impliedGrowthPct: round1((lo + hi) / 2), feasible: true, clamped: null };
}
