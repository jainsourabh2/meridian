import { isUsExchange, isUsHolding, lookupPatternsEntry, lookupPatternsForStock } from './format.js';
import { clamp, finiteOr, safePositiveFx } from './safePrimitives.js';

export const LTCG_EXEMPTION_INR = 125000;
export const US_WHT = 0.25;
export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export { safePositiveFx, finiteOr, clamp, lookupPatternsEntry, lookupPatternsForStock };
export const round1 = (v) => (typeof v === 'number' && Number.isFinite(v) ? (Number(v.toFixed(1)) || 0) : 0);
export const round2 = (v) => (typeof v === 'number' && Number.isFinite(v) ? (Number(v.toFixed(2)) || 0) : 0);

export function parseStrictIsoDateMs(raw) {
  if (typeof raw !== 'string') return NaN;
  const s = raw.trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return NaN;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return NaN;
  return dt.getTime();
}

export function parseDateOrIsoMs(raw) {
  if (typeof raw !== 'string') return NaN;
  const s = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return parseStrictIsoDateMs(s);
  if (/^\d{4}-\d{2}-\d{2}T/.test(s)) {
    if (!Number.isFinite(parseStrictIsoDateMs(s.slice(0, 10)))) return NaN;
    return Date.parse(s);
  }
  return NaN;
}

export function getIstToday(nowMs = Date.now()) {
  const ms = finiteOr(nowMs, Date.now());
  const d = new Date(ms + 5.5 * 3600_000);
  const safeDate = Number.isNaN(d.getTime()) ? new Date(Date.now() + 5.5 * 3600_000) : d;
  return safeDate.toISOString().slice(0, 10);
}

export function parseYieldPct(raw) {
  if (raw == null || typeof raw === 'boolean') return 0;
  if (typeof raw !== 'number' && typeof raw !== 'string') return 0;
  const s = String(raw).replace(/,/g, '').replace(/−/g, '-');
  const m = s.match(/-?(?:\d+\.?\d*|\.\d+)/);
  const n = m ? Number(m[0]) : 0;
  return Number.isFinite(n) && n > 0 && n < 25 ? n : 0;
}

const normTaxSym = (sym) => String(sym || '').trim().toUpperCase().replace(/\.(?:US|IN|NS|BO)$/i, '');

export function computeTaxSummary({
  lots = [],
  holdings = [],
  assumeHolding = 'ltcg',
  defaultEntryFx = 83.5,
  fxRate = 86,
  nowMs = Date.now(),
}) {
  const safeFx = safePositiveFx(fxRate, 86);
  const safeDefaultFx = safePositiveFx(defaultEntryFx, safeFx);
  const hMap = new Map();
  const hBySym = new Map();
  for (const h of holdings || []) {
    if (!h?.sym) continue;
    const isUsH = isUsHolding(h);
    const mkt = isUsH ? 'US' : 'IN';
    const normS = normTaxSym(h.sym);
    hMap.set(`${mkt}:${normS}`, h);
    if (!hBySym.has(normS)) hBySym.set(normS, h);
    const rawS = String(h.sym).trim().toUpperCase();
    if (!hBySym.has(rawS)) hBySym.set(rawS, h);
  }

  let inStcg = 0;
  let inLtcg = 0;
  let usStcg = 0;
  let usLtcg = 0;
  const lotQtyByKey = new Map();

  const safeNowMs = finiteOr(nowMs, Date.now());
  for (const lot of lots || []) {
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
    const lotNormS = normTaxSym(lot.sym);
    const h = lotMkt ? hMap.get(`${lotMkt}:${lotNormS}`) : (hBySym.get(rawSymU) || hBySym.get(lotNormS));
    if (!h) continue;
    const qty = finiteOr(lot.qty, NaN);
    const buyPrice = finiteOr(lot.buyPrice, NaN);
    if (!Number.isFinite(qty) || qty <= 0 || !Number.isFinite(buyPrice) || buyPrice < 0) continue;

    const isUs = lotMkt ? lotMkt === 'US' : isUsHolding(h);
    const rawLtpInr = finiteOr(h.ltp, 0);
    const rawLtpUsd = finiteOr(h.ltpUsd, 0);
    const ltpInr = isUs
      ? (rawLtpUsd > 0 ? rawLtpUsd * safeFx : rawLtpInr)
      : rawLtpInr;
    if (!(ltpInr > 0)) continue;

    const key = `${isUs ? 'US' : 'IN'}:${lotNormS}`;
    lotQtyByKey.set(key, (lotQtyByKey.get(key) || 0) + qty);
    const buyMs = parseDateOrIsoMs(lot.buyDate || '');
    const heldDays = Number.isFinite(buyMs) ? (safeNowMs - buyMs) / 86400000 : 0;
    const isLong = isUs ? heldDays >= 730 : heldDays >= 365;
    const rawLotFx = finiteOr(lot.fxRateAtBuy, NaN);
    const lotFx = Number.isFinite(rawLotFx) && rawLotFx > 0 ? rawLotFx : safeDefaultFx;
    const gain = isUs ? (ltpInr - buyPrice * lotFx) * qty : (ltpInr - buyPrice) * qty;
    if (isUs) {
      if (isLong) usLtcg += gain; else usStcg += gain;
    } else if (isLong) inLtcg += gain; else inStcg += gain;
  }

  // Attribute un-lotted holdings (and uncovered share remainders when partial lots are entered)
  for (const h of holdings || []) {
    if (!h || !h.sym) continue;
    const isUs = isUsHolding(h);
    const hasExplicitPrice = h.ltp != null || h.ltpUsd != null;
    const rawLtpInr = finiteOr(h.ltp, 0);
    const rawLtpUsd = finiteOr(h.ltpUsd, 0);
    const ltpInr = isUs
      ? (rawLtpUsd > 0 ? rawLtpUsd * safeFx : rawLtpInr)
      : rawLtpInr;
    if (hasExplicitPrice && !(ltpInr > 0)) continue;
    const key = `${isUs ? 'US' : 'IN'}:${normTaxSym(h.sym)}`;
    const totalQty = finiteOr(h.qty, 0);
    const coveredQty = lotQtyByKey.get(key) || 0;
    let frac = 1;
    if (coveredQty > 0) {
      if (totalQty <= 0 || coveredQty >= totalQty) continue;
      frac = (totalQty - coveredQty) / totalQty;
    }
    const rawGain = finiteOr(h.pnl, NaN);
    if (!Number.isFinite(rawGain)) continue;
    const gain = rawGain * frac;
    const isLong = assumeHolding === 'ltcg';
    if (isUs) {
      if (isLong) usLtcg += gain; else usStcg += gain;
    } else if (isLong) inLtcg += gain; else inStcg += gain;
  }

  const taxableInLtcg = Math.max(0, inLtcg - LTCG_EXEMPTION_INR);
  const estInTax = Math.max(0, inStcg) * 0.2 + taxableInLtcg * 0.125;
  const estUsTax = Math.max(0, usLtcg) * 0.125 + Math.max(0, usStcg) * 0.3;
  const harvestCands = [...(holdings || [])]
    .filter((h) => {
      if (!h) return false;
      const isUs = isUsHolding(h);
      const hasExplicitPrice = h.ltp != null || h.ltpUsd != null;
      const ltpInr = isUs
        ? (finiteOr(h.ltpUsd, 0) > 0 ? finiteOr(h.ltpUsd, 0) * safeFx : finiteOr(h.ltp, 0))
        : finiteOr(h.ltp, 0);
      return (!hasExplicitPrice || ltpInr > 0) && finiteOr(h.pnl, 0) < -500;
    })
    .sort((a, b) => finiteOr(a?.pnl, 0) - finiteOr(b?.pnl, 0))
    .slice(0, 15);

  return { inStcg, inLtcg, usStcg, usLtcg, estInTax, estUsTax, harvestCands, lotCount: (lots || []).length };
}

export function computeDividendProjection({
  holdings = [],
  corporateActions = null,
  totalInvested = 0,
  nowMonth = new Date().getMonth(),
}) {
  const monthly = Array(12).fill(0);
  const rows = [];
  let annualGross = 0;
  let annualNet = 0;
  const caDivs = (corporateActions?.items || []).filter((c) => /div/i.test(c?.type || ''));
  const curMonth = Number.isInteger(nowMonth) && nowMonth >= 0 && nowMonth <= 11 ? nowMonth : 0;

  for (const h of holdings || []) {
    if (!h) continue;
    const y = parseYieldPct(h.fundamentals?.divYield);
    const curVal = finiteOr(h.cur, 0);
    if (curVal <= 0 || y <= 0) continue;
    const gross = curVal * (y / 100);
    const isUs = isUsHolding(h);
    const net = isUs ? gross * (1 - US_WHT) : gross;
    annualGross += gross;
    annualNet += net;
    if (isUs) {
      [curMonth, (curMonth + 3) % 12, (curMonth + 6) % 12, (curMonth + 9) % 12].forEach((mi) => {
        monthly[mi] += net / 4;
      });
    } else {
      const up = caDivs.find((c) => normTaxSym(c.sym) === normTaxSym(h.sym) && c.exDate && !isUsHolding(c));
      let parsedMonth = NaN;
      if (typeof up?.exDate === 'string') {
        const ms = parseDateOrIsoMs(up.exDate);
        if (Number.isFinite(ms)) {
          parsedMonth = new Date(ms).getUTCMonth();
        } else if (!/^\d{4}-\d{2}-\d{2}/.test(up.exDate.trim())) {
          parsedMonth = new Date(up.exDate).getUTCMonth();
        }
      }
      const m1 = Number.isInteger(parsedMonth) && parsedMonth >= 0 && parsedMonth <= 11 ? parsedMonth : 7;
      monthly[m1] += net * 0.65;
      monthly[(m1 + 6) % 12] += net * 0.35;
    }
    rows.push({ sym: h.sym, market: isUs ? 'US' : 'IN', cur: curVal, y, gross, net });
  }

  rows.sort((a, b) => b.net - a.net);
  const inv = finiteOr(totalInvested, 0);
  const yoc = inv > 0 ? (annualNet / inv) * 100 : 0;
  const maxM = Math.max(1, ...monthly);
  return { monthly, maxM, rows, annualGross, annualNet, yoc };
}

export function computeFxAttribution({ holdings = [], lots = [], defaultEntryFx = 83.5, fxRate = 86 }) {
  const safeFx = safePositiveFx(fxRate, 86);
  const safeDefaultFx = safePositiveFx(defaultEntryFx, safeFx);
  const lotAcc = new Map();
  for (const l of lots || []) {
    if (!l || l.soldDate) continue;
    const rawSymU = String(l.sym || '').trim().toUpperCase();
    if (/\.(?:IN|NS|BO)$/i.test(rawSymU)) continue;
    const mktU = String(l.market || '').trim().toUpperCase();
    if (mktU && mktU !== 'US') continue;
    if (!mktU && !/\.US$/i.test(rawSymU) && l.exch && !isUsExchange(l.exch)) continue;
    const fx = finiteOr(l.fxRateAtBuy, NaN);
    const q = finiteOr(l.qty, NaN);
    if (Number.isFinite(fx) && fx > 0) {
      const w = Number.isFinite(q) && q > 0 ? q : 1;
      const symKey = normTaxSym(l.sym, true);
      const cur = lotAcc.get(symKey) || { wSum: 0, fxSum: 0 };
      cur.wSum += w;
      cur.fxSum += w * fx;
      lotAcc.set(symKey, cur);
    }
  }
  const lotFx = new Map();
  for (const [sym, { wSum, fxSum }] of lotAcc) {
    if (wSum > 0) lotFx.set(sym, fxSum / wSum);
  }
  const posFin = (v) => {
    const n = finiteOr(v, NaN);
    return Number.isFinite(n) && n > 0 ? n : 0;
  };
  return (holdings || [])
    .filter((h) => h && isUsHolding(h))
    .map((h) => {
      const entryFx = lotFx.get(normTaxSym(h.sym, true)) || safeDefaultFx;
      const avgUsd = posFin(h.avgUsd) || (posFin(h.avg) / entryFx);
      const ltpUsd = posFin(h.ltpUsd) || (posFin(h.ltp) / safeFx);
      const stockRetPct = avgUsd > 0 && ltpUsd > 0 ? ((ltpUsd - avgUsd) / avgUsd) * 100 : 0;
      const fxRetPct = ((safeFx - entryFx) / entryFx) * 100;
      const totalInrPct = ltpUsd > 0 ? ((1 + stockRetPct / 100) * (1 + fxRetPct / 100) - 1) * 100 : 0;
      const qty = posFin(h.qty);
      const invInr = avgUsd * entryFx * qty;
      const rawFxGain = invInr * (1 + stockRetPct / 100) * (fxRetPct / 100);
      const fxGainInr = ltpUsd > 0 && Number.isFinite(rawFxGain) ? rawFxGain : 0;
      return { ...h, entryFx, avgUsd, ltpUsd, stockRetPct, fxRetPct, totalInrPct, fxGainInr };
    })
    .sort((a, b) => Math.abs(b.fxGainInr) - Math.abs(a.fxGainInr));
}

export function projectGoal(current, monthlySip, years, cagrPct) {
  const cur = Math.min(1e14, Math.max(0, finiteOr(current, 0)));
  const sip = Math.min(1e12, Math.max(0, finiteOr(monthlySip, 0)));
  const yrs = Math.min(100, Math.max(0, finiteOr(years, 0)));
  const cagr = Math.min(100, Math.max(-95, finiteOr(cagrPct, 0)));
  const n = yrs * 12;
  const r = cagr / 100 / 12;
  if (n === 0) return cur;
  if (Math.abs(r) < 1e-12) return cur + sip * n;
  const factor = Math.pow(1 + r, n);
  if (!Number.isFinite(factor)) return cur + sip * n;
  const fvLump = cur * factor;
  const fvSip = sip * ((factor - 1) / r) * (1 + r);
  const total = fvLump + fvSip;
  return Number.isFinite(total) ? Math.max(0, total) : cur;
}

export function computePositionSize({ capital, riskPct, entry, sl, target }) {
  const cap = Math.min(1e14, Math.max(0, finiteOr(capital, 0)));
  const rp = Math.min(100, Math.max(0, finiteOr(riskPct, 0)));
  const ent = Math.min(1e9, finiteOr(entry, 0));
  const stop = Math.min(1e9, finiteOr(sl, 0));
  const tgt = Math.min(1e9, finiteOr(target, 0));
  const riskBudget = cap * (rp / 100);
  const riskPerShare = ent > 0 && stop >= 0 && ent > stop ? ent - stop : 0;
  const rawShares = riskPerShare > 0 ? Math.floor(riskBudget / riskPerShare) : 0;
  const shares = Number.isFinite(rawShares) && rawShares > 0 ? Math.min(1e9, rawShares) : 0;
  const rawOutlay = shares * (ent > 0 ? ent : 0);
  const outlay = Number.isFinite(rawOutlay) ? rawOutlay : 0;
  const rewardPerShare = ent > 0 && tgt > ent ? tgt - ent : 0;
  const rr = riskPerShare > 0 && rewardPerShare > 0 ? (rewardPerShare / riskPerShare).toFixed(2) : '-';
  return { riskBudget, riskPerShare, shares, outlay, rewardPerShare, rr };
}

export function computeEquityCurveData(series, { niftyCagr = 12, spCagr = 14, showNifty = true, showSp = true } = {}) {
  const valid = (series || []).filter((p) => p && Number.isFinite(finiteOr(p.value, NaN)) && finiteOr(p.value, 0) > 0);
  if (valid.length < 2) return null;
  const base = Number(valid[0].value);
  const n = valid.length;
  const clampCagr = (v) => Math.min(200, Math.max(-99, finiteOr(v, 0)));
  const safeNifty = clampCagr(niftyCagr);
  const safeSp = clampCagr(spCagr);
  const portIdx = valid.map((p) => (Number(p.value) / base) * 100);
  const yearsTotal = Math.max(0.05, (n - 1) / 252);
  const niftyIdx = showNifty ? valid.map((_, i) => 100 * Math.pow(1 + safeNifty / 100, (i / (n - 1)) * yearsTotal)) : [];
  const spIdx = showSp ? valid.map((_, i) => 100 * Math.pow(1 + safeSp / 100, (i / (n - 1)) * yearsTotal)) : [];
  const allVals = [...portIdx, ...niftyIdx, ...spIdx, 100].filter(Number.isFinite);
  const minV = Math.min(...allVals) * 0.985;
  const maxV = Math.max(...allVals) * 1.015;
  const span = Math.max(1, maxV - minV);
  return { valid, n, portIdx, niftyIdx, spIdx, minV, maxV, span };
}

export function buildKiteBasketOrders(queue = []) {
  return (queue || [])
    .filter((q) => {
      if (!q || (q.status !== 'queued' && q.status !== 'ready')) return false;
      const sym = String(q.sym || '').toUpperCase().replace(/[^A-Z0-9._&-]/g, '');
      if (!sym || sym === 'US-EQUITY') return false;
      const exch = String(q.exch || 'NSE').toUpperCase();
      if (isUsHolding(q) || isUsExchange(exch)) return false; // Zerodha Kite CNC only supports Indian exchanges
      const act = String(q.action || '').toLowerCase();
      if (!act || /\balert\b/.test(act)) return false; // Never convert price alerts into live buy/sell orders
      return /\b(buy|rebuy|add|accumulate|sell|harvest|trim|exit|sl|stop|gtt)\b/.test(act);
    })
    .map((q) => {
      const act = String(q.action || '').toLowerCase();
      const isBuyExplicit = /\b(buy|rebuy|add|accumulate)\b/.test(act) && !/\b(sell|trim|exit)\b/.test(act);
      const isSell = !isBuyExplicit && /\b(sell|harvest|trim|exit|sl|stop)\b/.test(act);
      const rawPrice = finiteOr(q.limitPrice ?? q.price, NaN);
      const rawTrig = finiteOr(q.triggerPrice, NaN);
      const price = Number.isFinite(rawPrice) && rawPrice > 0 ? rawPrice : 0;
      const triggerPrice = Number.isFinite(rawTrig) && rawTrig > 0 ? rawTrig : 0;
      const orderType = triggerPrice > 0 ? (price > 0 ? 'SL' : 'SL-M') : (price > 0 ? 'LIMIT' : 'MARKET');
      const rawQty = finiteOr(q.qty, NaN);
      const rawSym = String(q.sym || '').trim().toUpperCase().replace(/[^A-Z0-9._&-]/g, '');
      const tradingsymbol = rawSym.replace(/\.(?:IN|NS|BO)$/i, '');
      const exchRaw = String(q.exch || '').trim().toUpperCase();
      return {
        tradingsymbol,
        exchange: exchRaw === 'BSE' || (!exchRaw && /\.BO$/i.test(rawSym)) ? 'BSE' : 'NSE',
        transaction_type: isSell ? 'SELL' : 'BUY',
        order_type: orderType,
        quantity: Number.isFinite(rawQty) && rawQty >= 1 ? Math.round(rawQty) : 1,
        product: 'CNC',
        price,
        trigger_price: triggerPrice,
      };
    });
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function effectiveIpoStatus(ipo, todayIso = getIstToday()) {
  if (!ipo) return 'upcoming';
  if (ipo.status === 'listed') return 'listed';
  const openMs = parseStrictIsoDateMs(ipo.openDate);
  const closeMs = parseStrictIsoDateMs(ipo.closeDate);
  const todayMs = parseStrictIsoDateMs(todayIso);
  if (Number.isFinite(openMs) && Number.isFinite(closeMs) && Number.isFinite(todayMs)) {
    if (todayMs >= openMs && todayMs <= closeMs) return 'open';
    if (todayMs > closeMs) {
      const listMs = parseStrictIsoDateMs(ipo.listingDate);
      return Number.isFinite(listMs) && todayMs >= listMs ? 'listed' : 'closed';
    }
    return 'upcoming';
  }
  return ipo.status || 'upcoming';
}

export function matchesSavedScreen(holding, config, patternsMap = {}) {
  if (!config || typeof config !== 'object') return true;
  const minScore = finiteOr(config.minScore, NaN);
  const hScore = finiteOr(holding?.score, -1);
  if (Number.isFinite(minScore) && hScore < minScore) return false;
  const maxRsi = finiteOr(config.maxRsi, NaN);
  const hRsi = finiteOr(holding?.tech?.rsi, NaN);
  if (Number.isFinite(maxRsi) && (!Number.isFinite(hRsi) || hRsi > maxRsi)) return false;
  if (config.bullPattern) {
    const pats = lookupPatternsForStock(patternsMap, holding);
    if (!pats.some((p) => String(p?.bias || '').toLowerCase() === 'bullish')) return false;
  }
  return true;
}
