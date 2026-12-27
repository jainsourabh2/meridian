// Multi-Tranche Entry & Partial-Exit Pyramid Planner. Zero external dependencies.

import { finiteOr, round1, round2 } from './planningMath.js';

const round4 = (v) => (typeof v === 'number' && Number.isFinite(v) ? Number(v.toFixed(4)) : 0);

export function computeTranchePlan({
  direction = 'entry', // 'entry' | 'exit'
  budget = 100_000,
  qtyOwned = 0,
  avgCost = 0,
  ltp = 0,
  s1 = null,
  s2 = null,
  r1 = null,
  r2 = null,
  sl = null,
  atr = null,
  splits = null,
  allowFractional = false,
} = {}) {
  const safeLtp = Math.max(0, finiteOr(ltp, 0));
  if (!(safeLtp > 0)) {
    return {
      direction,
      legs: [],
      totalQty: 0,
      blendedPrice: 0,
      totalValue: 0,
      unallocated: 0,
      estTotalPnl: 0,
      stopLoss: 0,
      riskAmount: 0,
      riskPct: 0,
      rewardToR1: 0,
      rewardToR2: 0,
      rrRatio: 0,
    };
  }

  const safeS1 = finiteOr(s1, 0) > 0 && finiteOr(s1, 0) < safeLtp ? finiteOr(s1, 0) : safeLtp * 0.96;
  const safeS2 = finiteOr(s2, 0) > 0 && finiteOr(s2, 0) < safeS1 ? finiteOr(s2, 0) : safeS1 * 0.95;
  const safeR1 = finiteOr(r1, 0) > safeLtp ? finiteOr(r1, 0) : safeLtp * 1.08;
  const safeR2 = finiteOr(r2, 0) > safeR1 ? finiteOr(r2, 0) : safeR1 * 1.08;
  const safeAtr = finiteOr(atr, 0) > 0 ? finiteOr(atr, 0) : safeLtp * 0.025;
  const safeSl = finiteOr(sl, 0) > 0 && finiteOr(sl, 0) < safeS2 ? finiteOr(sl, 0) : safeS2 * 0.96;

  const defaultSplits = direction === 'entry' ? [40, 30, 30] : [35, 35, 30];
  const candidateSplits = Array.isArray(splits) && splits.length === 3
    ? splits.map((x) => Math.max(0, finiteOr(x, 0)))
    : defaultSplits;
  const candidateSum = candidateSplits.reduce((a, b) => a + b, 0);
  const rawSplits = candidateSum > 0 ? candidateSplits : defaultSplits;
  const splitSum = rawSplits.reduce((a, b) => a + b, 0);
  const pcts = rawSplits.map((x) => (x / splitSum) * 100);

  if (direction === 'exit') {
    const rawOwned = Math.max(0, finiteOr(qtyOwned, 0));
    const owned = allowFractional ? round4(rawOwned) : Math.floor(rawOwned);
    const cost = Math.max(0, finiteOr(avgCost, safeLtp));
    const trailPx = Math.max(safeLtp * 0.85, safeLtp - 2 * safeAtr);
    const legSpecs = [
      { label: 'Tranche 1 · Book at R1', price: safeR1, pct: pcts[0], orderType: 'GTT_TARGET' },
      { label: 'Tranche 2 · Book at R2', price: safeR2, pct: pcts[1], orderType: 'GTT_TARGET' },
      { label: 'Tranche 3 · 2×ATR Trail', price: trailPx, pct: pcts[2], orderType: 'TRAILING_STOP' },
    ];
    let lastActiveIdx = 2;
    for (let i = legSpecs.length - 1; i >= 0; i -= 1) {
      if (legSpecs[i].pct > 0) {
        lastActiveIdx = i;
        break;
      }
    }
    let assigned = 0;
    const legs = legSpecs.map((spec, idx) => {
      const qty = spec.pct <= 0
        ? 0
        : (idx === lastActiveIdx
          ? (allowFractional ? round4(Math.max(0, owned - assigned)) : Math.max(0, owned - assigned))
          : (allowFractional ? round4((owned * spec.pct) / 100) : Math.floor((owned * spec.pct) / 100)));
      assigned += qty;
      const value = qty * spec.price;
      const estPnl = qty * (spec.price - cost);
      return {
        leg: idx + 1,
        label: spec.label,
        orderType: spec.orderType,
        weightPct: round1(spec.pct),
        price: round2(spec.price),
        qty,
        value: round2(value),
        estPnl: round2(estPnl),
      };
    });
    const totalQty = allowFractional
      ? round4(legs.reduce((a, l) => a + l.qty, 0))
      : legs.reduce((a, l) => a + l.qty, 0);
    const totalValue = legs.reduce((a, l) => a + l.value, 0);
    const blendedPrice = totalQty > 0 ? totalValue / totalQty : 0;
    const totalPnl = legs.reduce((a, l) => a + l.estPnl, 0);
    return {
      direction: 'exit',
      legs,
      totalQty,
      blendedPrice: round2(blendedPrice),
      totalValue: round2(totalValue),
      estTotalPnl: round2(totalPnl),
      stopLoss: round2(trailPx),
    };
  }

  const safeBudget = Math.max(0, finiteOr(budget, 0));
  const legSpecs = [
    { label: 'Tranche 1 · Starter at LTP', price: safeLtp, pct: pcts[0], orderType: 'LIMIT' },
    { label: 'Tranche 2 · Pullback to S1', price: safeS1, pct: pcts[1], orderType: 'GTT_BUY' },
    { label: 'Tranche 3 · Deep Support S2', price: safeS2, pct: pcts[2], orderType: 'GTT_BUY' },
  ];
  const legs = legSpecs.map((spec, idx) => {
    const legBudget = (safeBudget * spec.pct) / 100;
    const qty = spec.price > 0
      ? (allowFractional ? round4(legBudget / spec.price) : Math.floor(legBudget / spec.price))
      : 0;
    const value = qty * spec.price;
    return {
      leg: idx + 1,
      label: spec.label,
      orderType: spec.orderType,
      weightPct: round1(spec.pct),
      price: round2(spec.price),
      qty,
      value: round2(value),
      discountVsLtpPct: round1(((spec.price - safeLtp) / safeLtp) * 100),
    };
  });
  const totalQty = allowFractional
    ? round4(legs.reduce((a, l) => a + l.qty, 0))
    : legs.reduce((a, l) => a + l.qty, 0);
  const totalValue = legs.reduce((a, l) => a + l.value, 0);
  const blendedPrice = totalQty > 0 ? totalValue / totalQty : 0;
  const riskPerShare = Math.max(0, blendedPrice - safeSl);
  const riskAmount = totalQty * riskPerShare;
  const rewardToR1 = totalQty * Math.max(0, safeR1 - blendedPrice);
  const rewardToR2 = totalQty * Math.max(0, safeR2 - blendedPrice);
  const rrRatio = riskAmount > 0 ? rewardToR2 / riskAmount : 0;

  return {
    direction: 'entry',
    legs,
    totalQty,
    blendedPrice: round2(blendedPrice),
    totalValue: round2(totalValue),
    unallocated: round2(Math.max(0, safeBudget - totalValue)),
    stopLoss: round2(safeSl),
    targetR1: round2(safeR1),
    targetR2: round2(safeR2),
    riskAmount: round2(riskAmount),
    riskPct: totalValue > 0 ? round2((riskAmount / totalValue) * 100) : 0,
    rewardToR1: round2(rewardToR1),
    rewardToR2: round2(rewardToR2),
    rrRatio: round2(rrRatio),
  };
}
