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
export const INTRADAY_PULL_INTERVAL_MS = 120_000;
export const INTRADAY_PULL_INTERVAL_MIN = 2;
export const INTRADAY_PURGE_HHMM = '08:30';
export const INTRADAY_STRATEGY_VERSION = 'v5';
export const DEFAULT_INTRADAY_STRATEGY_ID = 'alpha_consensus';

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
  const pxText = exitPx != null ? `₹${exitPx.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '';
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
    const outcomeWord = pnl == null ? 'Settled' : pnl >= 0 ? 'Profit' : 'Loss';
    return {
      code: 'CLOSED',
      badge: isPreCloseAuto ? 'AUTO-SETTLED 15:20' : 'AUTO-SETTLED',
      shortBadge: isPreCloseAuto ? '15:20' : 'EOD',
      subLabel: row.exitTimeIst ? `10m pre-close · ${row.exitTimeIst}` : '10m pre-close',
      detail: row.exitReason || `Auto-settled 10m pre-close${exitTime ? ` (${exitTime})` : ''}${pxText ? ` @ ${pxText}` : ''}${pnlTag ? ` · ${outcomeWord} (${pnlTag})` : ''}`,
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
