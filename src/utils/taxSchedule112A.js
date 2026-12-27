/**
 * India ITR Capital Gains (Schedule CG / Schedule 112A & Section 211 Advance Tax).
 */

import { isUsHolding } from './format.js';
import { finiteOr, LTCG_EXEMPTION_INR, parseDateOrIsoMs, round2 } from './planningMath.js';

const BUDGET_2024_CUTOFF = '2024-07-23';
const GRANDFATHER_CUTOFF = '2018-01-31';

export function getFyBounds(fyStartYear) {
  const y = Math.max(2015, Math.min(2040, Math.round(finiteOr(fyStartYear, 2026))));
  return {
    fyStartYear: y,
    label: `FY ${y}-${String(y + 1).slice(-2)}`,
    ayLabel: `AY ${y + 1}-${String(y + 2).slice(-2)}`,
    start: `${y}-04-01`,
    end: `${y + 1}-03-31`,
  };
}

/**
 * Computes India Schedule CG / Schedule 112A realized equity capital gains
 * with Jan 31, 2018 grandfathering FMV rule, Sec 70 intra-year loss netting,
 * and Budget 2024 rate split.
 */
export function computeSchedule112A({
  closedTrades = [],
  fyStartYear = 2026,
  grandfatherFmvMap = {},
} = {}) {
  const fy = getFyBounds(fyStartYear);
  const fmvMap = Object.create(null);
  if (grandfatherFmvMap && typeof grandfatherFmvMap === 'object') {
    for (const [k, v] of Object.entries(grandfatherFmvMap)) {
      const key = String(k || '').trim().toUpperCase().replace(/\.(?:IN|NS|BO)$/i, '');
      if (key) fmvMap[key] = v;
    }
  }
  const inTrades = (Array.isArray(closedTrades) ? closedTrades : []).filter(
    (t) =>
      t &&
      typeof t === 'object' &&
      !isUsHolding(t) &&
      typeof t.sellDate === 'string' &&
      Number.isFinite(parseDateOrIsoMs(t.sellDate)) &&
      t.sellDate.trim().slice(0, 10) >= fy.start &&
      t.sellDate.trim().slice(0, 10) <= fy.end
  );

  let stcgPreBudget = 0;
  let stcgPostBudget = 0;
  let ltcgPreBudget = 0;
  let ltcgPostBudget = 0;
  const rows112A = [];
  const stcgRows = [];

  for (const t of inTrades) {
    const qty = Math.max(0, finiteOr(t.qty, 0));
    const buyPx = Math.max(0, finiteOr(t.buyPrice, 0));
    const sellPx = Math.max(0, finiteOr(t.sellPrice, 0));
    const charges = Math.max(0, finiteOr(t.charges, 0));
    const buyMs = parseDateOrIsoMs(t.buyDate);
    const sellMs = parseDateOrIsoMs(t.sellDate);
    const holdDays = Number.isFinite(buyMs) && Number.isFinite(sellMs) ? Math.max(0, Math.round((sellMs - buyMs) / 86400_000)) : 0;
    const isLtcg = holdDays >= 365;
    const sellDay = String(t.sellDate || '').trim().slice(0, 10);
    const buyDay = typeof t.buyDate === 'string' ? t.buyDate.trim().slice(0, 10) : '';
    const isPostBudget = sellDay >= BUDGET_2024_CUTOFF;
    const saleValue = sellPx * qty;
    let effectiveBuyPx = buyPx;
    let grandfathered = false;

    const symKey = String(t.sym || '').trim().toUpperCase().replace(/\.(?:IN|NS|BO)$/i, '');
    if (isLtcg && Number.isFinite(buyMs) && buyDay <= GRANDFATHER_CUTOFF && symKey && Object.hasOwn(fmvMap, symKey)) {
      const fmv = finiteOr(fmvMap[symKey], NaN);
      if (Number.isFinite(fmv) && fmv > 0) {
        // Section 55(2)(ac): CoA = max(actual cost, min(Jan 31 2018 FMV, sale price))
        effectiveBuyPx = Math.max(buyPx, Math.min(fmv, sellPx));
        grandfathered = effectiveBuyPx > buyPx;
      }
    }
    const costOfAcq = effectiveBuyPx * qty;
    const gain = saleValue - costOfAcq - charges;

    const row = {
      id: t.id,
      sym: t.sym,
      buyDate: t.buyDate,
      sellDate: t.sellDate,
      holdDays,
      qty,
      buyPrice: buyPx,
      effectiveBuyPx: round2(effectiveBuyPx),
      sellPrice: sellPx,
      saleValue: round2(saleValue),
      costOfAcq: round2(costOfAcq),
      charges: round2(charges),
      gain: round2(gain),
      grandfathered,
      regime: isPostBudget ? 'Post-Jul 23 2024' : 'Pre-Jul 23 2024',
    };

    if (isLtcg) {
      rows112A.push(row);
      if (isPostBudget) ltcgPostBudget += gain;
      else ltcgPreBudget += gain;
    } else {
      stcgRows.push(row);
      if (isPostBudget) stcgPostBudget += gain;
      else stcgPreBudget += gain;
    }
  }

  const totalStcg = stcgPreBudget + stcgPostBudget;
  const totalLtcg = ltcgPreBudget + ltcgPostBudget;

  // Section 70 intra-year loss netting across Pre/Post Budget buckets
  let netLtcgPost = Math.max(0, ltcgPostBudget);
  let netLtcgPre = Math.max(0, ltcgPreBudget);
  if (ltcgPostBudget < 0 && netLtcgPre > 0) {
    netLtcgPre = Math.max(0, netLtcgPre + ltcgPostBudget);
  } else if (ltcgPreBudget < 0 && netLtcgPost > 0) {
    netLtcgPost = Math.max(0, netLtcgPost + ltcgPreBudget);
  }

  let netStcgPost = Math.max(0, stcgPostBudget);
  let netStcgPre = Math.max(0, stcgPreBudget);
  if (stcgPostBudget < 0 && netStcgPre > 0) {
    netStcgPre = Math.max(0, netStcgPre + stcgPostBudget);
  } else if (stcgPreBudget < 0 && netStcgPost > 0) {
    netStcgPost = Math.max(0, netStcgPost + stcgPreBudget);
  }

  // Section 70(2): Net STCL can also offset positive LTCG (higher 12.5% rate first)
  let stclSetOff = 0;
  if (totalStcg < 0 && netLtcgPost + netLtcgPre > 0) {
    let remLoss = Math.abs(totalStcg);
    const usedPost = Math.min(netLtcgPost, remLoss);
    netLtcgPost -= usedPost;
    remLoss -= usedPost;
    const usedPre = Math.min(netLtcgPre, remLoss);
    netLtcgPre -= usedPre;
    stclSetOff = usedPost + usedPre;
  }

  const netLtcgBeforeExempt = netLtcgPost + netLtcgPre;
  // Finance (No. 2) Act 2024 raised Section 112A exemption from ₹1.00L to ₹1.25L starting FY 2024-25
  const exemptionLimit = fy.fyStartYear >= 2024 ? LTCG_EXEMPTION_INR : 100_000;
  const exemptionApplied = Math.min(exemptionLimit, netLtcgBeforeExempt);

  // Allocate ₹1.25L exemption optimally to higher-rate 12.5% LTCG first
  const remAfterPost = Math.max(0, netLtcgPost - exemptionApplied);
  const leftoverExempt = Math.max(0, exemptionApplied - netLtcgPost);
  const remPreLtcg = Math.max(0, netLtcgPre - leftoverExempt);

  const ltcgTax = remAfterPost * 0.125 + remPreLtcg * 0.10;
  const stcgTax = netStcgPost * 0.20 + netStcgPre * 0.15;
  const baseTax = ltcgTax + stcgTax;
  const cess4Pct = baseTax * 0.04;
  const totalTaxLiability = baseTax + cess4Pct;

  // Advance tax quarterly installment milestones (Section 211)
  const advanceTaxSchedule = [
    { dueDate: `${fy.fyStartYear}-06-15`, label: 'Q1 (Jun 15)', cumPct: 15, cumDue: Math.round(totalTaxLiability * 0.15) },
    { dueDate: `${fy.fyStartYear}-09-15`, label: 'Q2 (Sep 15)', cumPct: 45, cumDue: Math.round(totalTaxLiability * 0.45) },
    { dueDate: `${fy.fyStartYear}-12-15`, label: 'Q3 (Dec 15)', cumPct: 75, cumDue: Math.round(totalTaxLiability * 0.75) },
    { dueDate: `${fy.fyStartYear + 1}-03-15`, label: 'Q4 (Mar 15)', cumPct: 100, cumDue: Math.round(totalTaxLiability) },
  ];

  return {
    fy,
    tradeCount: inTrades.length,
    totalStcg: round2(totalStcg),
    totalLtcg: round2(totalLtcg),
    stclSetOff: round2(stclSetOff),
    exemptionApplied: round2(exemptionApplied),
    taxableLtcg: round2(remAfterPost + remPreLtcg),
    stcgTax: round2(stcgTax),
    ltcgTax: round2(ltcgTax),
    cess4Pct: round2(cess4Pct),
    totalTaxLiability: round2(totalTaxLiability),
    advanceTaxRequired: totalTaxLiability >= 10_000,
    advanceTaxSchedule,
    rows112A,
    stcgRows,
  };
}
