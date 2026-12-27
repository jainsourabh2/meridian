// "Deploy Fresh Cash" Smart Allocation Planner. Zero external dependencies.

import { isUsHolding, resolveUsdPrice } from './format.js';
import { clamp, finiteOr, round1, round2, safePositiveFx } from './planningMath.js';

export function planFreshCashDeployment({
  amountInr = 0,
  mode = 'rebalance', // 'rebalance' | 'conviction' | 'dip_buy' | 'equal'
  holdings = [],
  sectorTargets = {},
  cashBufferPct = 5,
  maxStockWtPct = 10,
  maxPicks = 8,
  marketScope = 'ALL', // 'ALL' | 'IN' | 'US'
  fxRate = 86,
} = {}) {
  const safeFx = safePositiveFx(fxRate, 86);
  const gross = Math.max(0, finiteOr(amountInr, 0));
  const bufPct = clamp(finiteOr(cashBufferPct, 5), 0, 50);
  const capPct = clamp(finiteOr(maxStockWtPct, 10), 2, 100);
  const pickCap = clamp(Math.round(finiteOr(maxPicks, 8)), 1, 20);
  const deployable = gross * (1 - bufPct / 100);
  const reserveCash = gross - deployable;

  const scoped = (Array.isArray(holdings) ? holdings : []).filter((h) => {
    if (!h?.sym) return false;
    const ltp = finiteOr(h.ltp, 0);
    if (!(ltp > 0)) return false;
    if (marketScope === 'IN' && isUsHolding(h)) return false;
    if (marketScope === 'US' && !isUsHolding(h)) return false;
    return true;
  });

  if (!(deployable > 0) || scoped.length === 0) {
    return {
      grossInr: round2(gross),
      reserveCashInr: round2(reserveCash),
      deployableInr: round2(deployable),
      allocatedInr: 0,
      unallocatedInr: round2(deployable),
      postTotalInr: round2(scoped.reduce((a, h) => a + finiteOr(h.cur, 0), 0) + gross),
      orders: [],
    };
  }

  const curTotal = scoped.reduce((a, h) => a + Math.max(0, finiteOr(h.cur, 0)), 0);
  const postTotal = curTotal + deployable;
  const maxPerStockInr = (postTotal * capPct) / 100;

  const secCur = new Map();
  for (const h of scoped) {
    const s = h.sector || 'Other';
    secCur.set(s, (secCur.get(s) || 0) + Math.max(0, finiteOr(h.cur, 0)));
  }

  const candidates = scoped
    .map((h) => {
      const cur = Math.max(0, finiteOr(h.cur, 0));
      const ltp = finiteOr(h.ltp, 0);
      const headroom = Math.max(0, maxPerStockInr - cur);
      const score = finiteOr(h.score, 50);
      const sec = h.sector || 'Other';
      const secWtNow = curTotal > 0 ? ((secCur.get(sec) || 0) / curTotal) * 100 : 0;
      const targetWt = finiteOr(sectorTargets?.[sec], NaN);
      const secGap = Number.isFinite(targetWt) && targetWt > 0 ? Math.max(0, targetWt - secWtNow) : 0;
      const rsi = finiteOr(h.tech?.rsi, 50);
      const s50 = finiteOr(h.tech?.s50, 0);
      const dipBonus = (s50 > 0 && ltp < s50 ? 15 : 0) + (rsi < 45 ? (45 - rsi) * 0.8 : 0);

      let priority = 0;
      let reason = '';
      if (mode === 'rebalance') {
        const equalTarget = curTotal / Math.max(1, scoped.length);
        const underwt = Math.max(0, equalTarget - cur) / Math.max(1, equalTarget);
        priority = secGap * 3.5 + underwt * 40 + (score >= 55 ? score * 0.45 : score * 0.15);
        reason = secGap > 0.5
          ? `${sec} underweight by ${round1(secGap)}% (Score ${Math.round(score)})`
          : `Underweight position · Model Score ${Math.round(score)}`;
      } else if (mode === 'conviction') {
        priority = score >= 55 ? Math.pow(score, 1.4) : 0;
        reason = `Top conviction · ${h.signal || 'Buy'} (${Math.round(score)}/100)`;
      } else if (mode === 'dip_buy') {
        priority = score >= 50 && dipBonus > 0 ? score + dipBonus * 1.6 : 0;
        reason = `Quality pullback · Score ${Math.round(score)}, RSI ${Math.round(rsi)}`;
      } else {
        priority = h.signal === 'Strong Sell' || h.signal === 'Sell' ? 0 : 100;
        reason = `Equal-weight addition · ${h.signal || 'Hold'}`;
      }

      return { h, cur, ltp, headroom, score, priority, reason };
    })
    .filter((c) => c.headroom >= c.ltp && c.priority > 0)
    .sort((a, b) => b.priority - a.priority || b.score - a.score)
    .slice(0, pickCap);

  if (!candidates.length) {
    return {
      grossInr: round2(gross),
      reserveCashInr: round2(reserveCash),
      deployableInr: round2(deployable),
      allocatedInr: 0,
      unallocatedInr: round2(deployable),
      postTotalInr: round2(postTotal),
      orders: [],
    };
  }

  const sumPrio = candidates.reduce((a, c) => a + c.priority, 0) || 1;
  let remaining = deployable;
  const allocQty = new Map();
  const remHeadroom = new Map();

  // Pass 1: priority-proportional initial allocation
  for (const c of candidates) {
    const shareBudget = mode === 'equal'
      ? deployable / candidates.length
      : deployable * (c.priority / sumPrio);
    const cappedBudget = Math.min(shareBudget, c.headroom, remaining);
    const qty = Math.floor(cappedBudget / c.ltp);
    allocQty.set(c, qty);
    const spent = qty * c.ltp;
    remaining -= spent;
    remHeadroom.set(c, Math.max(0, c.headroom - spent));
  }

  // Pass 2: redistribute cash stranded by single-stock caps across candidates with remaining headroom
  for (const c of candidates) {
    const extraBudget = Math.min(remHeadroom.get(c) || 0, remaining);
    const extraQty = Math.floor(extraBudget / c.ltp);
    if (extraQty > 0) {
      allocQty.set(c, (allocQty.get(c) || 0) + extraQty);
      const spent = extraQty * c.ltp;
      remaining -= spent;
      remHeadroom.set(c, Math.max(0, (remHeadroom.get(c) || 0) - spent));
    }
  }

  const orders = [];
  for (const c of candidates) {
    const qty = allocQty.get(c) || 0;
    if (qty <= 0) continue;
    const estCostInr = qty * c.ltp;
    const isUs = isUsHolding(c.h);
    const priceUsd = isUs ? resolveUsdPrice(c.h.ltpUsd, c.ltp, safeFx) : null;
    const curWtPct = curTotal > 0 ? (c.cur / curTotal) * 100 : 0;
    const newWtPct = postTotal > 0 ? ((c.cur + estCostInr) / postTotal) * 100 : 0;
    orders.push({
      sym: c.h.sym,
      name: c.h.name || c.h.sym,
      exch: c.h.exch || (isUs ? 'NASDAQ' : 'NSE'),
      market: isUs ? 'US' : 'IN',
      sector: c.h.sector || 'Other',
      score: Math.round(c.score),
      signal: c.h.signal || '-',
      ltp: round2(c.ltp),
      ltpUsd: priceUsd != null ? round2(priceUsd) : null,
      qty,
      estCostInr: round2(estCostInr),
      estCostUsd: round2(estCostInr / safeFx),
      curWtPct: round1(curWtPct),
      newWtPct: round1(newWtPct),
      reason: c.reason,
    });
  }

  const allocatedInr = orders.reduce((a, o) => a + o.estCostInr, 0);
  return {
    grossInr: round2(gross),
    reserveCashInr: round2(reserveCash),
    deployableInr: round2(deployable),
    allocatedInr: round2(allocatedInr),
    unallocatedInr: round2(Math.max(0, deployable - allocatedInr)),
    postTotalInr: round2(postTotal),
    orders,
  };
}
