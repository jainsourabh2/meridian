import { optNum } from './safePrimitives.js';

export const INTRADAY_MAX_DAYS = 15;
export const INTRADAY_HARD_CAP_DAYS = 30;
export const INTRADAY_DEFAULT_CHART_DAYS = 3;
export const INTRADAY_KITE_LOOKBACK_DAYS = 25;
export const INTRADAY_WS_RECONCILE_MS = 15 * 60_000;
export const INTRADAY_WS_TRADEBOOK_SYNC_MS = 30_000;
export const INTRADAY_BAR_SEC = 300;
export const INTRADAY_FIRST_BAR_HHMM = '09:15';
export const INTRADAY_AUTO_SETTLE_HHMM = '15:20'; // Auto-settle any open trade 10 mins before NSE 15:30 IST close
export const INTRADAY_LAST_BAR_HHMM = '15:25';
export const INTRADAY_CLOSE_TICK_HHMM = '15:30';
export const INTRADAY_POST_DAY_UNLOCK_HHMM = '16:00'; // Post-Day Analysis unlocks 30 mins after NSE 15:30 IST close
export const INTRADAY_PULL_INTERVAL_MS = 120_000;
export const INTRADAY_PULL_INTERVAL_MIN = 2;
export const INTRADAY_PURGE_HHMM = '08:30';
export const INTRADAY_STRATEGY_VERSION = 'v5';
export const DEFAULT_INTRADAY_STRATEGY_ID = 'alpha_consensus';
export const DEFAULT_INTRADAY_TRADE_CAPITAL = 100_000;
export const INTRADAY_CAPITAL_PRESETS = Object.freeze([0, 25_000, 50_000, 100_000, 200_000, 500_000]);

/**
 * Official Zerodha NSE Equity Intraday (MIS) statutory & brokerage charge schedule:
 * - Brokerage: 0.03% or ₹20 per executed order (whichever is lower), per side (Buy & Sell)
 * - STT: 0.025% on sell-side turnover only
 * - NSE Exchange Transaction + IPFT: 0.00307% (0.00297% NSE txn + 0.0001% IPFT) on total turnover
 * - SEBI Turnover Fee: ₹10 / crore (0.0001%) on total turnover
 * - GST: 18% on (Brokerage + NSE Exchange Txn + SEBI)
 * - Stamp Duty: 0.003% on buy-side turnover only
 */
export const INTRADAY_CHARGES_SCHEDULE = Object.freeze({
  brokeragePct: 0.0003,
  brokerageMaxPerOrder: 20,
  sttSellPct: 0.00025,
  exchangeTxnPct: 0.0000307,
  sebiPct: 0.000001,
  gstPct: 0.18,
  stampDutyBuyPct: 0.00003,
});

const intradayInrFmt = new Intl.NumberFormat('en-IN', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function round2ZeroSafe(v) {
  const n = optNum(v);
  if (n == null) return 0;
  return Number(n.toFixed(2)) || 0;
}

export function fmtIntradayInr(v, { fallback = '—', abs = false } = {}) {
  const n = optNum(v);
  if (n == null) return fallback;
  const r = Math.round(n * 100) / 100;
  if (r === 0) return `₹${intradayInrFmt.format(0)}`;
  const prefix = !abs && r < 0 ? '−' : '';
  return `${prefix}₹${intradayInrFmt.format(Math.abs(r))}`;
}

export function calcIntradayPnlPct(signal, entryPx, exitPx) {
  if (!(entryPx > 0) || !(exitPx > 0)) return 0;
  const raw = signal === 'BUY'
    ? ((exitPx - entryPx) / entryPx) * 100
    : ((entryPx - exitPx) / entryPx) * 100;
  return Number(raw.toFixed(2)) || 0;
}

export function formatIntradayExitReason(statusCode, exitPrice, exitTimeIst, pnlPct, closeTag = '') {
  const pxLabel = fmtIntradayInr(exitPrice, { fallback: '₹0.00' });
  const timePart = exitTimeIst ? ` (${exitTimeIst} IST)` : '';
  if (statusCode === 'TARGET') return `Target hit @ ${pxLabel}${timePart}`;
  if (statusCode === 'STOP') return `Stop-Loss hit @ ${pxLabel}${timePart}`;
  if (statusCode === 'TRAIL') return `Trailing Stop hit @ ${pxLabel}${timePart} · profit locked`;
  if (statusCode === 'REVERSED') return `Settled on Reversal @ ${pxLabel}${timePart}`;
  const outcome = pnlPct > 0 ? 'Profit' : pnlPct < 0 ? 'Loss' : 'Flat';
  if (closeTag === 'AUTO_SETTLE_1520' || (exitTimeIst && exitTimeIst >= INTRADAY_AUTO_SETTLE_HHMM)) {
    return `Auto-settled 10m pre-close${timePart} @ current price ${pxLabel} (${outcome})`;
  }
  return `Auto-settled at session close${timePart} @ ${pxLabel} (${outcome})`;
}

/**
 * Compute exact Zerodha NSE Equity Intraday (MIS) brokerage, statutory taxes/levies,
 * gross P&L, and final net profit/loss (₹ and %) for a Trade Book signal row.
 */
export function computeIntradayTradeCosts(row, { capitalPerTrade = DEFAULT_INTRADAY_TRADE_CAPITAL, qty: qtyOverride = null } = {}) {
  if (!row || typeof row !== 'object') return null;
  const entryPx = optNum(row.price);
  const exitPx = optNum(row.exitPrice);
  const signal = row.signal === 'BUY' || row.signal === 'SELL' ? row.signal : '';
  if (!signal || entryPx == null || entryPx <= 0 || exitPx == null || exitPx <= 0) return null;

  const rawQty = optNum(qtyOverride);
  const rawCap = optNum(capitalPerTrade);
  let qty = 1;
  if (rawQty != null && rawQty >= 1) {
    qty = Math.floor(rawQty);
  } else if (rawCap != null && rawCap > 0) {
    qty = Math.max(1, Math.floor(rawCap / entryPx));
  }

  const entryValue = entryPx * qty;
  const exitValue = exitPx * qty;
  const buyValue = signal === 'BUY' ? entryValue : exitValue;
  const sellValue = signal === 'BUY' ? exitValue : entryValue;
  const turnover = buyValue + sellValue;

  const s = INTRADAY_CHARGES_SCHEDULE;
  const buyBrok = Math.min(buyValue * s.brokeragePct, s.brokerageMaxPerOrder);
  const sellBrok = Math.min(sellValue * s.brokeragePct, s.brokerageMaxPerOrder);
  const buyBrokerage = round2ZeroSafe(buyBrok);
  const sellBrokerage = round2ZeroSafe(sellBrok);
  const brokerage = round2ZeroSafe(buyBrokerage + sellBrokerage);
  const stt = round2ZeroSafe(sellValue * s.sttSellPct);
  const exchangeTxn = round2ZeroSafe(turnover * s.exchangeTxnPct);
  const sebi = round2ZeroSafe(turnover * s.sebiPct);
  const gst = round2ZeroSafe((brokerage + exchangeTxn + sebi) * s.gstPct);
  const stampDuty = round2ZeroSafe(buyValue * s.stampDutyBuyPct);
  const totalCharges = round2ZeroSafe(brokerage + stt + exchangeTxn + sebi + gst + stampDuty);

  const grossPnlInr = round2ZeroSafe(sellValue - buyValue);
  const netPnlInr = round2ZeroSafe(grossPnlInr - totalCharges);
  const grossPnlPct = entryValue > 0 ? round2ZeroSafe((grossPnlInr / entryValue) * 100) : 0;
  const chargesPct = entryValue > 0 ? (Number(((totalCharges / entryValue) * 100).toFixed(3)) || 0) : 0;
  const netPnlPct = entryValue > 0 ? round2ZeroSafe((netPnlInr / entryValue) * 100) : 0;

  const fmtR = (n) => fmtIntradayInr(n, { fallback: '₹0.00' });
  const breakdownText = [
    `Qty: ${qty} sh (Entry ${fmtR(entryValue)})`,
    `Brokerage: ${fmtR(brokerage)}`,
    `STT (0.025% sell): ${fmtR(stt)}`,
    `NSE Txn+IPFT (0.00307%): ${fmtR(exchangeTxn)}`,
    `SEBI (0.0001%): ${fmtR(sebi)}`,
    `GST (18%): ${fmtR(gst)}`,
    `Stamp Duty (0.003% buy): ${fmtR(stampDuty)}`,
    `Total Charges & Tax: ${fmtR(totalCharges)} (${chargesPct.toFixed(2)}%)`,
  ].join(' · ');

  return {
    qty,
    entryValue: round2ZeroSafe(entryValue),
    exitValue: round2ZeroSafe(exitValue),
    buyValue: round2ZeroSafe(buyValue),
    sellValue: round2ZeroSafe(sellValue),
    turnover: round2ZeroSafe(turnover),
    buyBrokerage,
    sellBrokerage,
    brokerage,
    stt,
    exchangeTxn,
    sebi,
    gst,
    stampDuty,
    totalCharges,
    chargesPct,
    grossPnlInr,
    grossPnlPct,
    netPnlInr,
    netPnlPct,
    breakdownText,
  };
}

/**
 * Aggregate total Gross P&L, Brokerage & Tax paid, and Final Net P&L across Trade Book items.
 */
export function computeTradeBookNetSummary(items, { capitalPerTrade = DEFAULT_INTRADAY_TRADE_CAPITAL } = {}) {
  const list = Array.isArray(items) ? items : [];
  let pricedCount = 0;
  let totalCapital = 0;
  let totalBuyValue = 0;
  let totalSellValue = 0;
  let totalTurnover = 0;
  let totalBrokerage = 0;
  let totalStt = 0;
  let totalExchangeTxn = 0;
  let totalSebi = 0;
  let totalGst = 0;
  let totalStampDuty = 0;
  let totalGrossPnlInr = 0;
  let totalChargesInr = 0;
  let totalNetPnlInr = 0;
  let grossPctSum = 0;
  let netPctSum = 0;
  let grossWinners = 0;
  let grossLosers = 0;
  let grossFlat = 0;
  let grossWinInr = 0;
  let grossLossInr = 0;
  let netWinners = 0;
  let netGrossWinInr = 0;
  let netGrossLossInr = 0;

  for (let i = 0; i < list.length; i += 1) {
    const c = computeIntradayTradeCosts(list[i], { capitalPerTrade });
    if (!c) continue;
    pricedCount += 1;
    totalCapital += c.entryValue;
    totalBuyValue += c.buyValue;
    totalSellValue += c.sellValue;
    totalTurnover += c.turnover;
    totalBrokerage += c.brokerage;
    totalStt += c.stt;
    totalExchangeTxn += c.exchangeTxn;
    totalSebi += c.sebi;
    totalGst += c.gst;
    totalStampDuty += c.stampDuty;
    totalGrossPnlInr += c.grossPnlInr;
    totalChargesInr += c.totalCharges;
    totalNetPnlInr += c.netPnlInr;
    grossPctSum += c.grossPnlPct;
    netPctSum += c.netPnlPct;
    if (c.grossPnlInr > 0) {
      grossWinners += 1;
      grossWinInr += c.grossPnlInr;
    } else if (c.grossPnlInr < 0) {
      grossLosers += 1;
      grossLossInr += Math.abs(c.grossPnlInr);
    } else {
      grossFlat += 1;
    }
    if (c.netPnlInr > 0) {
      netWinners += 1;
      netGrossWinInr += c.netPnlInr;
    } else if (c.netPnlInr < 0) {
      netGrossLossInr += Math.abs(c.netPnlInr);
    }
  }

  return {
    pricedCount,
    totalCapital: round2ZeroSafe(totalCapital),
    totalBuyValue: round2ZeroSafe(totalBuyValue),
    totalSellValue: round2ZeroSafe(totalSellValue),
    totalTurnover: round2ZeroSafe(totalTurnover),
    totalBrokerage: round2ZeroSafe(totalBrokerage),
    totalStt: round2ZeroSafe(totalStt),
    totalExchangeTxn: round2ZeroSafe(totalExchangeTxn),
    totalSebi: round2ZeroSafe(totalSebi),
    totalGst: round2ZeroSafe(totalGst),
    totalStampDuty: round2ZeroSafe(totalStampDuty),
    totalGrossPnlInr: round2ZeroSafe(totalGrossPnlInr),
    totalChargesInr: round2ZeroSafe(totalChargesInr),
    totalNetPnlInr: round2ZeroSafe(totalNetPnlInr),
    grossWinners,
    grossLosers,
    grossFlat,
    grossWinInr: round2ZeroSafe(grossWinInr),
    grossLossInr: round2ZeroSafe(grossLossInr),
    totalGrossPnlPct: pricedCount && totalCapital > 0 ? round2ZeroSafe((totalGrossPnlInr / totalCapital) * 100) : null,
    totalNetPnlPct: pricedCount && totalCapital > 0 ? round2ZeroSafe((totalNetPnlInr / totalCapital) * 100) : null,
    grossPnlPctSum: pricedCount ? round2ZeroSafe(grossPctSum) : null,
    netPnlPctSum: pricedCount ? round2ZeroSafe(netPctSum) : null,
    avgNetPnlPct: pricedCount ? round2ZeroSafe(netPctSum / pricedCount) : null,
    netWinRatePct: pricedCount ? Number(((netWinners / pricedCount) * 100).toFixed(1)) : null,
    netProfitFactor: netGrossLossInr > 0
      ? round2ZeroSafe(netGrossWinInr / netGrossLossInr)
      : (netGrossWinInr > 0 ? 99 : null),
  };
}

export const INTRADAY_TRADE_STATUSES = Object.freeze([
  'OPEN',
  'TARGET',
  'TRAIL',
  'STOP',
  'REVERSED',
  'CLOSED',
]);
const VALID_TRADE_STATUS_SET = new Set(INTRADAY_TRADE_STATUSES);

export function isValidIntradayTradeStatus(status) {
  return typeof status === 'string' && VALID_TRADE_STATUS_SET.has(status);
}

/**
 * Determine whether an intraday Trade Book record met its target price and closed successfully
 * (either via direct `TARGET` status or a closed exit at/beyond the set target).
 */
export function isTradeTargetMet(row) {
  if (!row || typeof row !== 'object') return false;
  if (row.status === 'TARGET') return true;
  if (row.status === 'OPEN' || row.status === 'STOP') return false;
  const tgt = optNum(row.target);
  const exitPx = optNum(row.exitPrice);
  if (tgt == null || exitPx == null || tgt <= 0 || exitPx <= 0) return false;
  if (row.signal === 'BUY') return exitPx >= tgt;
  if (row.signal === 'SELL') return exitPx <= tgt;
  return false;
}

/**
 * Describe clearly how an intraday trade settled (or its active open state) for Trade Book,
 * Chart tooltips, Scanner rows, and CSV exports.
 */
export function describeTradeSettlement(row) {
  if (!row || typeof row !== 'object') {
    return { code: 'OPEN', badge: 'OPEN', shortBadge: 'OPEN', subLabel: 'Active', detail: 'Open', tone: 'open', isSettled: false, targetMet: false };
  }
  const targetMet = isTradeTargetMet(row);
  const status = String(row.status || 'OPEN').toUpperCase();
  const exitPx = optNum(row.exitPrice);
  const pxText = fmtIntradayInr(exitPx, { fallback: '' });
  const exitTime = row.exitTimeIst ? `${row.exitTimeIst} IST` : '';
  const pnl = optNum(row.pnlPct);
  const pnlTag = pnl != null ? `${pnl >= 0 ? '+' : ''}${pnl.toFixed(2)}%` : '';

  if (targetMet || status === 'TARGET') {
    return {
      code: 'TARGET',
      badge: 'TARGET HIT',
      shortBadge: 'TGT ✓',
      subLabel: row.exitTimeIst ? `Target met · ${row.exitTimeIst}` : 'Target met',
      detail: row.exitReason || `Target hit${pxText ? ` @ ${pxText}` : ''}${exitTime ? ` (${exitTime})` : ''}`,
      tone: 'target',
      isSettled: true,
      targetMet: true,
    };
  }
  if (status === 'STOP') {
    return {
      code: 'STOP',
      badge: 'SL HIT',
      shortBadge: 'SL ✕',
      subLabel: row.exitTimeIst ? `Stop-Loss · ${row.exitTimeIst}` : 'Stop-Loss hit',
      detail: row.exitReason || `Stop-Loss hit${pxText ? ` @ ${pxText}` : ''}${exitTime ? ` (${exitTime})` : ''}`,
      tone: 'stop',
      isSettled: true,
      targetMet: false,
    };
  }
  if (status === 'TRAIL') {
    return {
      code: 'TRAIL',
      badge: 'TRAIL SL',
      shortBadge: 'TRAIL',
      subLabel: row.exitTimeIst ? `Profit locked · ${row.exitTimeIst}` : 'Trailing stop',
      detail: row.exitReason || `Trailing Stop hit${pxText ? ` @ ${pxText}` : ''}${exitTime ? ` (${exitTime})` : ''}`,
      tone: 'trail',
      isSettled: true,
      targetMet: false,
    };
  }
  if (status === 'CLOSED') {
    const isPreCloseAuto = !row.exitTimeIst || row.exitTimeIst >= INTRADAY_AUTO_SETTLE_HHMM;
    const outcomeWord = pnl == null ? 'Settled' : pnl > 0 ? 'Profit' : pnl < 0 ? 'Loss' : 'Flat';
    const closePrefix = isPreCloseAuto ? '10m pre-close' : 'Session close';
    const closeDetailPrefix = isPreCloseAuto ? 'Auto-settled 10m pre-close' : 'Auto-settled at session close';
    return {
      code: 'CLOSED',
      badge: isPreCloseAuto ? 'AUTO-SETTLED 15:20' : 'AUTO-SETTLED',
      shortBadge: isPreCloseAuto ? '15:20' : 'EOD',
      subLabel: row.exitTimeIst ? `${closePrefix} · ${row.exitTimeIst}` : closePrefix,
      detail: row.exitReason || `${closeDetailPrefix}${exitTime ? ` (${exitTime})` : ''}${pxText ? ` @ ${pxText}` : ''}${pnlTag ? ` · ${outcomeWord} (${pnlTag})` : ''}`,
      tone: pnl == null ? 'closed' : pnl >= 0 ? 'closed-pos' : 'closed-neg',
      isSettled: true,
      targetMet: false,
    };
  }
  if (status === 'REVERSED' || status === 'REVERSAL') {
    return {
      code: 'REVERSED',
      badge: 'REVERSED',
      shortBadge: 'REV',
      subLabel: row.exitTimeIst ? `Reversed · ${row.exitTimeIst}` : 'Reversed',
      detail: row.exitReason || `Settled on reversal${pxText ? ` @ ${pxText}` : ''}${exitTime ? ` (${exitTime})` : ''}`,
      tone: 'reversed',
      isSettled: true,
      targetMet: false,
    };
  }
  return {
    code: 'OPEN',
    badge: 'OPEN',
    shortBadge: 'OPEN',
    subLabel: `Auto-settles ${INTRADAY_AUTO_SETTLE_HHMM}`,
    detail: row.exitReason || `Open leg · Auto-settles at ${INTRADAY_AUTO_SETTLE_HHMM} IST (10m pre-close) if Target/SL not hit`,
    tone: 'open',
    isSettled: false,
    targetMet: false,
  };
}

/**
 * Compute Trade Book KPI summary stats in a single O(N) pass, keeping mutually exclusive
 * status buckets aligned with `isTradeTargetMet()` across backend and UI.
 */
export function computeTradeBookStats(items) {
  const list = Array.isArray(items) ? items : [];
  let buys = 0;
  let sells = 0;
  let reversals = 0;
  let openLegs = 0;
  let targetLegs = 0;
  let trailLegs = 0;
  let stopLegs = 0;
  let reversedLegs = 0;
  let closedLegs = 0;
  let withPnlCount = 0;
  let winners = 0;
  let pnlSum = 0;
  let grossWin = 0;
  let grossLoss = 0;

  for (const x of list) {
    if (!x || typeof x !== 'object') continue;
    if (x.signal === 'BUY') buys += 1;
    else if (x.signal === 'SELL') sells += 1;
    if (x.isReversal) reversals += 1;

    const met = isTradeTargetMet(x);
    if (met) targetLegs += 1;
    else if (x.status === 'OPEN') openLegs += 1;
    else if (x.status === 'TRAIL') trailLegs += 1;
    else if (x.status === 'STOP') stopLegs += 1;
    else if (x.status === 'REVERSED') reversedLegs += 1;
    else if (x.status === 'CLOSED') closedLegs += 1;

    const pnl = optNum(x.pnlPct);
    if (pnl != null) {
      withPnlCount += 1;
      pnlSum += pnl;
      if (pnl > 0) {
        winners += 1;
        grossWin += pnl;
      } else if (pnl < 0) {
        grossLoss += Math.abs(pnl);
      }
    }
  }

  const netPnlPct = withPnlCount ? (Number(pnlSum.toFixed(2)) || 0) : null;
  const profitFactor = grossLoss > 0
    ? (Number((grossWin / grossLoss).toFixed(2)) || 0)
    : (grossWin > 0 ? 99 : null);
  const avgPnlPct = withPnlCount ? (Number((pnlSum / withPnlCount).toFixed(2)) || 0) : null;

  return {
    total: list.length,
    buys,
    sells,
    reversals,
    openLegs,
    targetLegs,
    trailLegs,
    stopLegs,
    reversedLegs,
    closedLegs,
    winRatePct: withPnlCount ? Number(((winners / withPnlCount) * 100).toFixed(1)) : null,
    avgPnlPct,
    netPnlPct,
    profitFactor,
  };
}
