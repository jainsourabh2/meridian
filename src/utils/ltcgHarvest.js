// LTCG Crossover Countdown Calendar & ₹1.25L Annual Tax-Gain Harvester. Zero external dependencies.

import { isUsExchange, isUsHolding, resolveUsdPrice } from './format.js';
import { clamp, finiteOr, getIstToday, parseStrictIsoDateMs, round2, safePositiveFx } from './planningMath.js';

export function computeLtcgCountdownAndHarvest({
  lots = [],
  holdings = [],
  fxRate = 86,
  todayStr = null,
  windowDays = 60,
  annualExemptionInr = 125_000,
  realizedLtcgInr = 0,
} = {}) {
  const safeFx = safePositiveFx(fxRate, 86);
  const today = todayStr && Number.isFinite(parseStrictIsoDateMs(todayStr)) ? todayStr : getIstToday();
  const todayMs = parseStrictIsoDateMs(today);
  const win = clamp(Math.round(finiteOr(windowDays, 60)), 7, 365);
  const exemption = Math.max(0, finiteOr(annualExemptionInr, 125_000));
  const usedLtcg = Math.max(0, finiteOr(realizedLtcgInr, 0));
  const remainingExemption = Math.max(0, exemption - usedLtcg);

  const normSymForMkt = (s) => String(s || '').trim().toUpperCase().replace(/\.(?:US|IN|NS|BO)$/i, '');
  const hMap = new Map();
  const hBySym = new Map();
  for (const h of Array.isArray(holdings) ? holdings : []) {
    if (!h?.sym) continue;
    const isUsH = isUsHolding(h);
    const mkt = isUsH ? 'US' : 'IN';
    const symU = normSymForMkt(h.sym);
    hMap.set(`${symU}:${mkt}`, h);
    if (!hBySym.has(symU)) hBySym.set(symU, h);
    const rawU = String(h.sym).trim().toUpperCase();
    if (!hBySym.has(rawU)) hBySym.set(rawU, h);
  }

  const countdown = [];
  const harvestPool = [];

  for (const lot of Array.isArray(lots) ? lots : []) {
    if (!lot || lot.soldDate || !lot.sym) continue;
    const rawSymU = String(lot.sym).trim().toUpperCase();
    const normLotMkt = String(lot.market || '').trim().toUpperCase();
    const exchU = String(lot.exch || '').trim().toUpperCase();
    const lotMkt = /\.US$/i.test(rawSymU)
      ? 'US'
      : (/\.(?:IN|NS|BO)$/i.test(rawSymU)
        ? 'IN'
        : (normLotMkt === 'US' || normLotMkt === 'IN'
          ? normLotMkt
          : (isUsExchange(exchU) ? 'US' : (exchU === 'NSE' || exchU === 'BSE' ? 'IN' : null))));
    const sym = normSymForMkt(lot.sym);
    const h = lotMkt ? hMap.get(`${sym}:${lotMkt}`) : (hBySym.get(rawSymU) || hBySym.get(sym));
    const qty = finiteOr(lot.qty, 0);
    const buyPrice = finiteOr(lot.buyPrice, 0);
    if (!(qty > 0) || !(buyPrice >= 0)) continue;

    const buyMs = parseStrictIsoDateMs(lot.buyDate);
    if (!Number.isFinite(buyMs)) continue;

    const isUs = lotMkt ? lotMkt === 'US' : Boolean(h && isUsHolding(h));
    const ltcgDays = isUs ? 730 : 365;
    const heldDays = Math.floor((todayMs - buyMs) / 86_400_000);
    const daysLeft = ltcgDays - heldDays;

    const ltpInr = h ? finiteOr(h.ltp, 0) : 0;
    const curPrice = isUs ? resolveUsdPrice(h?.ltpUsd, ltpInr > 0 ? ltpInr : null, safeFx) : (ltpInr > 0 ? ltpInr : null);
    if (!(curPrice > 0)) continue;
    const entryFx = isUs ? safePositiveFx(lot.fxRateAtBuy, safeFx) : 1;
    const gainPerUnitInr = isUs ? (curPrice * safeFx - buyPrice * entryFx) : (curPrice - buyPrice);
    const gainInr = gainPerUnitInr * qty;

    if (daysLeft > 0 && daysLeft <= win) {
      const ltcgDt = new Date(buyMs + ltcgDays * 86_400_000);
      if (Number.isNaN(ltcgDt.getTime()) || ltcgDt.getUTCFullYear() > 9999) continue;
      const ltcgDate = ltcgDt.toISOString().slice(0, 10);
      const taxRateDiff = isUs ? 0.175 : 0.075;
      const taxSavedByWaiting = gainInr > 0 ? Math.round(gainInr * taxRateDiff) : 0;
      countdown.push({
        id: lot.id || `${sym}-${lot.buyDate}`,
        sym,
        market: isUs ? 'US' : 'IN',
        exch: h?.exch || (isUs ? 'NASDAQ' : 'NSE'),
        buyDate: lot.buyDate,
        ltcgDate,
        heldDays,
        daysLeft,
        qty: round2(qty),
        buyPrice: round2(buyPrice),
        curPrice: round2(curPrice),
        unrealizedGainInr: Math.round(gainInr) || 0,
        taxSavedByWaiting,
      });
    }

    if (!isUs && daysLeft <= 0 && gainPerUnitInr > 0.5) {
      harvestPool.push({
        id: lot.id || `${sym}-${lot.buyDate}`,
        sym,
        exch: h?.exch || 'NSE',
        buyDate: lot.buyDate,
        heldDays,
        totalQty: qty,
        buyPrice: round2(buyPrice),
        curPrice: round2(curPrice),
        gainPerUnitInr,
        totalGainInr: gainInr,
      });
    }
  }

  countdown.sort((a, b) => a.daysLeft - b.daysLeft || b.taxSavedByWaiting - a.taxSavedByWaiting);
  harvestPool.sort((a, b) => b.totalGainInr - a.totalGainInr);

  const harvestPlan = [];
  let budgetLeft = remainingExemption;
  let totalHarvestGain = 0;
  // Never recommend harvesting more shares than currently held in portfolio for each India symbol
  const remainingHeldBySym = new Map();
  for (const [k, h] of hMap.entries()) {
    if (!k.endsWith(':IN')) continue;
    const sym = k.slice(0, -3);
    const heldQty = finiteOr(h.qty, NaN);
    if (Number.isFinite(heldQty) && heldQty >= 0) {
      remainingHeldBySym.set(sym, Math.floor(heldQty));
    }
  }

  for (const item of harvestPool) {
    if (!(budgetLeft > 0)) break;
    if (budgetLeft < item.gainPerUnitInr) continue;
    const heldCap = remainingHeldBySym.has(item.sym) ? remainingHeldBySym.get(item.sym) : Math.floor(item.totalQty);
    const maxWholeQty = Math.min(Math.floor(item.totalQty), heldCap, Math.floor(budgetLeft / item.gainPerUnitInr));
    if (maxWholeQty <= 0) continue;
    if (remainingHeldBySym.has(item.sym)) {
      remainingHeldBySym.set(item.sym, Math.max(0, heldCap - maxWholeQty));
    }
    const bookedGain = maxWholeQty * item.gainPerUnitInr;
    budgetLeft -= bookedGain;
    totalHarvestGain += bookedGain;
    harvestPlan.push({
      id: item.id,
      sym: item.sym,
      exch: item.exch,
      buyDate: item.buyDate,
      heldDays: item.heldDays,
      qtyToHarvest: maxWholeQty,
      totalLotQty: round2(item.totalQty),
      buyPrice: item.buyPrice,
      curPrice: item.curPrice,
      bookedGainInr: Math.round(bookedGain),
      futureTaxSavedInr: Math.round(bookedGain * 0.125),
      turnoverInr: Math.round(maxWholeQty * item.curPrice),
    });
  }

  return {
    today,
    windowDays: win,
    countdown,
    totalCountdownTaxSavedInr: countdown.reduce((a, c) => a + c.taxSavedByWaiting, 0),
    annualExemptionInr: exemption,
    realizedLtcgInr: Math.round(usedLtcg),
    remainingExemptionInr: Math.round(remainingExemption),
    harvestableTotalInr: Math.round(harvestPool.reduce((a, x) => a + x.totalGainInr, 0)),
    harvestPlan,
    plannedHarvestGainInr: Math.round(totalHarvestGain),
    futureTaxSavedInr: Math.round(totalHarvestGain * 0.125),
  };
}
