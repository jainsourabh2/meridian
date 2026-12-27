/**
 * 12-Month Projected Dividend Calendar, Yield-on-Cost Engine, and Formula-Safe CSV Builder.
 */

import { csvCell, isUsHolding } from './format.js';
import { finiteOr, getIstToday, MONTHS, parseStrictIsoDateMs, parseYieldPct, round2 } from './planningMath.js';

export function computeDividendCalendar({ holdings = [], corporateActions = [], todayStr = '' } = {}) {
  const today = Number.isFinite(parseStrictIsoDateMs(todayStr)) ? todayStr.trim() : getIstToday();
  const monthly = MONTHS.map((m, idx) => ({ month: m, monthIdx: idx, inInr: 0, usNetInr: 0, totalInr: 0, payers: [] }));
  const bySym = [];
  let totalInv = 0;
  let totalCur = 0;
  let totalAnnualNet = 0;
  let totalUsWht = 0;

  const rawActions = Array.isArray(corporateActions)
    ? corporateActions
    : Array.isArray(corporateActions?.items)
    ? corporateActions.items
    : [];
  const divActions = rawActions.filter(
    (a) => a && typeof a === 'object' && /div/i.test(String(a.type || a.action || a.purpose || ''))
  );
  const normInSym = (s) => String(s || '').trim().toUpperCase().replace(/\.(?:IN|NS|BO)$/i, '');
  const actionBySym = new Map();
  for (const act of divActions) {
    if (!act.sym || isUsHolding(act)) continue;
    const k = normInSym(act.sym);
    if (!k) continue;
    const arr = actionBySym.get(k) || [];
    arr.push(act);
    actionBySym.set(k, arr);
  }

  for (const h of Array.isArray(holdings) ? holdings : []) {
    if (!h || typeof h !== 'object') continue;
    const inv = Math.max(0, finiteOr(h.inv, 0));
    const cur = Math.max(0, finiteOr(h.cur, 0));
    totalInv += inv;
    totalCur += cur;
    const curYield = parseYieldPct(h.fundamentals?.divYield);
    if (curYield <= 0 || cur <= 0) continue;

    const us = isUsHolding(h);
    const grossAnnual = (cur * curYield) / 100;
    const wht = us ? grossAnnual * 0.25 : 0;
    const netAnnual = grossAnnual - wht;
    const yieldOnCost = inv > 0 ? (netAnnual / inv) * 100 : (us ? curYield * 0.75 : curYield);

    totalAnnualNet += netAnnual;
    totalUsWht += wht;

    bySym.push({
      sym: h.sym,
      name: h.name || h.sym,
      market: us ? 'US' : 'IN',
      curYield: round2(curYield),
      yieldOnCost: round2(yieldOnCost),
      grossAnnual: Math.round(grossAnnual),
      netAnnual: Math.round(netAnnual),
      wht: Math.round(wht),
    });

    // Distribute across months: US pays quarterly (Mar/Jun/Sep/Dec); India pays from known valid ex-date or Feb & Aug
    const symActs = !us ? (actionBySym.get(normInSym(h.sym)) || []) : [];
    let payMonths = us ? [2, 5, 8, 11] : [1, 7];
    if (!us && symActs.length > 0) {
      const parsedMs = [
        ...new Set(
          symActs
            .map((a) => {
              const ds = String(a.exDate || a.date || '').trim();
              return Number.isFinite(parseStrictIsoDateMs(ds)) ? Number(ds.slice(5, 7)) - 1 : -1;
            })
            .filter((m) => m >= 0 && m <= 11)
        ),
      ];
      if (parsedMs.length > 0) payMonths = parsedMs;
    }
    const perPay = netAnnual / payMonths.length;
    for (const mIdx of payMonths) {
      if (us) monthly[mIdx].usNetInr += perPay;
      else monthly[mIdx].inInr += perPay;
      monthly[mIdx].totalInr += perPay;
      monthly[mIdx].payers.push({ sym: h.sym, amount: Math.round(perPay), market: us ? 'US' : 'IN' });
    }
  }

  for (const m of monthly) {
    m.inInr = Math.round(m.inInr);
    m.usNetInr = Math.round(m.usNetInr);
    m.totalInr = Math.round(m.totalInr);
    m.payers.sort((a, b) => b.amount - a.amount);
  }

  const caKeyOf = (x) => {
    const us = isUsHolding(x);
    const s = String(x?.sym || '').trim().toUpperCase();
    return `${us ? 'US' : 'IN'}:${us ? s.replace(/\.US$/i, '') : s.replace(/\.(?:IN|NS|BO)$/i, '')}`;
  };
  const heldKeys = new Set(
    (Array.isArray(holdings) ? holdings : [])
      .filter((h) => h && typeof h === 'object' && h.sym)
      .map(caKeyOf)
  );

  const upcomingExDates = divActions
    .filter((a) => {
      if (!a.sym || !heldKeys.has(caKeyOf(a))) return false;
      const ds = String(a.exDate || a.date || '').trim();
      return Number.isFinite(parseStrictIsoDateMs(ds)) && ds >= today;
    })
    .sort((a, b) => String(a.exDate || a.date || '').trim().localeCompare(String(b.exDate || b.date || '').trim()))
    .slice(0, 12);

  bySym.sort((a, b) => b.netAnnual - a.netAnnual);

  return {
    totalAnnualNet: Math.round(totalAnnualNet),
    monthlyAverage: Math.round(totalAnnualNet / 12),
    totalUsWht: Math.round(totalUsWht),
    portfolioCurrentYield: totalCur > 0 ? round2((totalAnnualNet / totalCur) * 100) : 0,
    portfolioYieldOnCost: totalInv > 0 ? round2((totalAnnualNet / totalInv) * 100) : 0,
    monthly,
    payers: bySym,
    upcomingExDates,
  };
}

export function buildCsvDownloadText(headers, rows) {
  const esc = (v) => csvCell(v, { quoteAll: false });
  return [
    (Array.isArray(headers) ? headers : []).map(esc).join(','),
    ...(Array.isArray(rows) ? rows : []).map((r) => (Array.isArray(r) ? r : []).map(esc).join(',')),
  ].join('\n');
}
