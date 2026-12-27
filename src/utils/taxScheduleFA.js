/**
 * India ITR Schedule FA (Table A3 - Foreign Equity Interests, Jan-Dec calendar year)
 * and Form 67 (India-US DTAA Article 25 Foreign Tax Credit on 25% US dividend WHT).
 */

import { isUsHolding } from './format.js';
import { finiteOr, parseDateOrIsoMs, parseYieldPct, round2, safePositiveFx } from './planningMath.js';

export function computeScheduleFAAndForm67({
  holdings = [],
  taxLots = [],
  closedTrades = [],
  calendarYear = 2026,
  sbiTtbrFx = 85.5,
  fxRate = 86,
} = {}) {
  const cy = Math.max(2018, Math.min(2040, Math.round(finiteOr(calendarYear, 2026))));
  const liveFx = safePositiveFx(fxRate, 86);
  const ttbr = safePositiveFx(sbiTtbrFx, liveFx);

  const normSym = (s) => String(s || '').trim().toUpperCase().replace(/\.US$/i, '');
  const usHoldings = (Array.isArray(holdings) ? holdings : []).filter((h) => h && typeof h === 'object' && isUsHolding(h) && normSym(h.sym));
  const usLotsBySym = new Map();
  for (const l of Array.isArray(taxLots) ? taxLots : []) {
    if (!l || typeof l !== 'object' || l.soldDate) continue;
    const sk = normSym(l.sym);
    if (sk && isUsHolding(l)) {
      const arr = usLotsBySym.get(sk) || [];
      arr.push(l);
      usLotsBySym.set(sk, arr);
    }
  }
  const usClosedCy = (Array.isArray(closedTrades) ? closedTrades : []).filter(
    (t) => t && typeof t === 'object' && normSym(t.sym) && isUsHolding(t) && typeof t.sellDate === 'string' && t.sellDate.trim().startsWith(`${cy}-`) && Number.isFinite(parseDateOrIsoMs(t.sellDate))
  );
  const proceedsBySym = new Map();
  const closedInfoBySym = new Map();
  for (const t of usClosedCy) {
    const sk = normSym(t.sym);
    const q = Math.max(0, finiteOr(t.qty, 0));
    const sp = Math.max(0, finiteOr(t.sellPrice, 0));
    const bp = Math.max(0, finiteOr(t.buyPrice, 0));
    proceedsBySym.set(sk, (proceedsBySym.get(sk) || 0) + sp * q);
    const prev = closedInfoBySym.get(sk) || { sym: sk, initialUsd: 0, peakUsd: 0, earliestBuy: '' };
    prev.initialUsd += bp * q;
    prev.peakUsd += Math.max(bp, sp) * q;
    const bDay = typeof t.buyDate === 'string' && Number.isFinite(parseDateOrIsoMs(t.buyDate)) ? t.buyDate.trim().slice(0, 10) : '';
    if (bDay && (!prev.earliestBuy || bDay < prev.earliestBuy)) prev.earliestBuy = bDay;
    closedInfoBySym.set(sk, prev);
  }

  const rows = [];
  const seenSyms = new Set();
  let totalClosingInr = 0;
  let totalPeakInr = 0;
  let totalGrossDivUsd = 0;
  let totalWhtUsd = 0;
  let totalSaleProceedsInr = 0;

  for (const h of usHoldings) {
    const qty = Math.max(0, finiteOr(h.qty, 0));
    if (qty <= 0) continue;
    const sk = normSym(h.sym);
    seenSyms.add(sk);
    const rawLtpUsd = finiteOr(h.ltpUsd, NaN);
    const rawAvgUsd = finiteOr(h.avgUsd, NaN);
    const ltpUsd = Number.isFinite(rawLtpUsd) && rawLtpUsd > 0 ? rawLtpUsd : Math.max(0, finiteOr(h.ltp, 0)) / liveFx;
    const avgUsd = Number.isFinite(rawAvgUsd) && rawAvgUsd > 0 ? rawAvgUsd : Math.max(0, finiteOr(h.avg, 0)) / liveFx;
    const rawHi52 = finiteOr(h.tech?.hi52, NaN);
    const hi52Usd = Number.isFinite(rawHi52) && rawHi52 > 0 ? rawHi52 / liveFx : ltpUsd;
    const peakUsd = Math.max(ltpUsd, avgUsd, hi52Usd) * qty;
    const initialUsd = avgUsd * qty;
    const closingUsd = ltpUsd * qty;

    const divPct = parseYieldPct(h.fundamentals?.divYield);
    const grossDivUsd = (closingUsd * divPct) / 100;
    const whtUsd = grossDivUsd * 0.25; // India-US DTAA 25% withholding
    const saleProceedsUsd = proceedsBySym.get(sk) || 0;

    const lotDays = (usLotsBySym.get(sk) || [])
      .filter((l) => typeof l.buyDate === 'string' && Number.isFinite(parseDateOrIsoMs(l.buyDate)))
      .map((l) => l.buyDate.trim().slice(0, 10))
      .sort((a, b) => a.localeCompare(b));
    const earliestAcq = lotDays.length ? lotDays[0] : `${cy}-01-01`;

    const initialInr = Math.round(initialUsd * ttbr);
    const peakInr = Math.round(peakUsd * ttbr);
    const closingInr = Math.round(closingUsd * ttbr);
    const grossDivInr = Math.round(grossDivUsd * ttbr);
    const whtInr = Math.round(whtUsd * ttbr);
    const saleProceedsInr = Math.round(saleProceedsUsd * ttbr);

    totalClosingInr += closingInr;
    totalPeakInr += peakInr;
    totalGrossDivUsd += grossDivUsd;
    totalWhtUsd += whtUsd;
    totalSaleProceedsInr += saleProceedsInr;

    rows.push({
      country: 'United States of America (USA)',
      countryCode: '2',
      sym: h.sym,
      entityName: h.name || h.sym,
      exch: h.exch || 'NASDAQ',
      dateAcquired: earliestAcq,
      qty,
      initialUsd: round2(initialUsd),
      peakUsd: round2(peakUsd),
      closingUsd: round2(closingUsd),
      initialInr,
      peakInr,
      closingInr,
      grossDivUsd: round2(grossDivUsd),
      grossDivInr,
      whtUsd: round2(whtUsd),
      whtInr,
      saleProceedsInr,
    });
  }

  // Also include US positions fully exited during the calendar year (mandatory under ITR Schedule FA)
  for (const [sym, info] of closedInfoBySym.entries()) {
    if (seenSyms.has(sym)) continue;
    const saleProceedsUsd = proceedsBySym.get(sym) || 0;
    const initialInr = Math.round(info.initialUsd * ttbr);
    const peakInr = Math.round(info.peakUsd * ttbr);
    const saleProceedsInr = Math.round(saleProceedsUsd * ttbr);
    totalPeakInr += peakInr;
    totalSaleProceedsInr += saleProceedsInr;
    rows.push({
      country: 'United States of America (USA)',
      countryCode: '2',
      sym,
      entityName: `${sym} (Exited in ${cy})`,
      exch: 'US',
      dateAcquired: info.earliestBuy || `${cy}-01-01`,
      qty: 0,
      initialUsd: round2(info.initialUsd),
      peakUsd: round2(info.peakUsd),
      closingUsd: 0,
      initialInr,
      peakInr,
      closingInr: 0,
      grossDivUsd: 0,
      grossDivInr: 0,
      whtUsd: 0,
      whtInr: 0,
      saleProceedsInr,
    });
  }

  return {
    calendarYear: cy,
    sbiTtbrFx: ttbr,
    assetCount: rows.length,
    totalClosingInr,
    totalPeakInr,
    totalGrossDivUsd: round2(totalGrossDivUsd),
    totalGrossDivInr: Math.round(totalGrossDivUsd * ttbr),
    totalWhtUsd: round2(totalWhtUsd),
    totalWhtInr: Math.round(totalWhtUsd * ttbr),
    totalSaleProceedsInr,
    rows,
  };
}
