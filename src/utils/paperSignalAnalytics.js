/**
 * Directional Paper Trading & Weekly/Monthly Signal Follow-Up Analytics.
 * Pure, zero-dependency math shared between Node backend enrichment, browser UI, and evals.
 */
import { optNum } from './safePrimitives.js';
import { safePositiveFx } from './planningMath.js';

export const PAPER_CHECKPOINT_DEFS = [
  { key: 'w1', label: '1W', days: 7 },
  { key: 'w2', label: '2W', days: 14 },
  { key: 'm1', label: '1M', days: 30 },
  { key: 'm3', label: '3M', days: 90 },
];

export const SIGNAL_TIER_ORDER = ['Strong Buy', 'Buy', 'Hold', 'Sell', 'Strong Sell', 'Manual'];

const FLAT_BAND_PCT = 0.25;

function parseIsoUtcMs(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || '').trim());
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const ms = Date.UTC(y, mo - 1, d);
  const dt = new Date(ms);
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return ms;
}

export function addDaysIso(iso, deltaDays) {
  const ms = parseIsoUtcMs(iso);
  const dNum = optNum(deltaDays);
  if (ms == null || dNum == null) return null;
  const dt = new Date(ms + dNum * 86_400_000);
  if (Number.isNaN(dt.getTime())) return null;
  const y = dt.getUTCFullYear();
  if (y < 100 || y > 9999) return null;
  const mo = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${String(y).padStart(4, '0')}-${mo}-${d}`;
}

export function diffDaysIso(startIso, endIso) {
  const a = parseIsoUtcMs(startIso);
  const b = parseIsoUtcMs(endIso);
  if (a == null || b == null) return 0;
  return Math.round((b - a) / 86_400_000);
}

/**
 * Returns the Monday ISO date (YYYY-MM-DD) of the week containing isoDate.
 */
export function isoWeekStart(isoDate) {
  const ms = parseIsoUtcMs(isoDate);
  if (ms == null) return null;
  const dt = new Date(ms);
  const dow = dt.getUTCDay(); // 0=Sun..6=Sat
  const shift = dow === 0 ? -6 : 1 - dow;
  return addDaysIso(isoDate, shift);
}

/**
 * Computes directional P&L and Right/Wrong verdict for a BUY or SELL paper trade.
 * - BUY: profit when comparePrice > entryPrice (signal RIGHT when price rises).
 * - SELL: profit / loss avoided when comparePrice < entryPrice (signal RIGHT when price falls).
 */
export function computeDirectionalPnl({
  side = 'BUY',
  qty = 0,
  entryPrice = 0,
  comparePrice = 0,
  market = 'IN',
  fxRate = 86,
} = {}) {
  const safeFx = safePositiveFx(fxRate, 86);
  const mult = market === 'US' ? safeFx : 1;
  const q = Math.max(0, optNum(qty) ?? 0);
  const entry = Math.max(0, optNum(entryPrice) ?? 0);
  const cmp = Math.max(0, optNum(comparePrice) ?? entry);
  const isSell = String(side || '').toUpperCase() === 'SELL';

  const invInr = q * entry * mult;
  const rawMovePct = entry > 0 ? ((cmp - entry) / entry) * 100 : 0;
  const pnlPct = isSell ? -rawMovePct : rawMovePct;
  const pnlInr = (isSell ? entry - cmp : cmp - entry) * q * mult;
  // Keep SELL mark-to-market equity unclamped so losses > 100% reconcile identically with equity & P&L
  const curInr = isSell ? invInr + pnlInr : q * cmp * mult;

  let verdict = 'flat';
  if (pnlPct > FLAT_BAND_PCT) verdict = 'right';
  else if (pnlPct < -FLAT_BAND_PCT) verdict = 'wrong';

  return {
    isSell,
    invInr: Number(invInr.toFixed(2)) || 0,
    curInr: Number(curInr.toFixed(2)) || 0,
    pnlInr: Number(pnlInr.toFixed(2)) || 0,
    pnlPct: Number(pnlPct.toFixed(2)) || 0,
    rawMovePct: Number(rawMovePct.toFixed(2)) || 0,
    verdict,
  };
}

/**
 * Finds the trading-day close in OHLCV series closest to targetIso (preferring on or after targetIso,
 * falling back to up to 5 calendar days before targetIso for weekends/holidays).
 */
export function lookupCloseNearDate(series, targetIso, priceDivisor = 1) {
  if (!Array.isArray(series) || !series.length || !targetIso) return null;
  const targetMs = parseIsoUtcMs(targetIso);
  if (targetMs == null) return null;
  const div = priceDivisor > 0 ? priceDivisor : 1;

  let onOrAfter = null;
  let before = null;
  for (const pt of series) {
    if (!Array.isArray(pt) || typeof pt[0] !== 'string') continue;
    const dStr = pt[0].slice(0, 10);
    const close = optNum(pt[1]);
    if (close == null || close <= 0) continue;
    const ms = parseIsoUtcMs(dStr);
    if (ms == null) continue;
    const diffDays = Math.round((ms - targetMs) / 86_400_000);
    if (diffDays >= 0 && diffDays <= 5) {
      if (!onOrAfter || diffDays < onOrAfter.diffDays) {
        onOrAfter = { date: dStr, price: Number((close / div).toFixed(2)), diffDays };
      }
    } else if (diffDays < 0 && diffDays >= -5) {
      if (!before || diffDays > before.diffDays) {
        before = { date: dStr, price: Number((close / div).toFixed(2)), diffDays };
      }
    }
  }
  const hit = onOrAfter || before;
  return hit ? { date: hit.date, price: hit.price } : null;
}

function resolveEntryDate(trade) {
  const rawEntry = typeof trade?.entryDate === 'string' ? trade.entryDate.trim() : '';
  return parseIsoUtcMs(rawEntry) != null ? rawEntry : String(trade?.openedAt || '').trim().slice(0, 10);
}

/**
 * Evaluates 1W / 2W / 1M / 3M follow-up checkpoints and review-due status for a paper trade.
 */
export function computeTradeCheckpoints(trade, series, { livePrice = null, todayIso = '', fxRate = 86, seriesPriceDivisor = 1 } = {}) {
  const entryDate = resolveEntryDate(trade);
  const rawExit = typeof trade?.exitDate === 'string' ? trade.exitDate.trim() : '';
  const exitDateStr = parseIsoUtcMs(rawExit) != null ? rawExit : '';
  const rawToday = typeof todayIso === 'string' ? todayIso.trim() : '';
  const todayStr = parseIsoUtcMs(rawToday) != null ? rawToday : '';
  const endDate = trade?.status === 'closed' && exitDateStr ? exitDateStr : todayStr;
  const daysHeld = Math.max(0, diffDaysIso(entryDate, endDate));
  const checkpoints = {};

  for (const def of PAPER_CHECKPOINT_DEFS) {
    const targetDate = addDaysIso(entryDate, def.days);
    if (!targetDate) {
      checkpoints[def.key] = { key: def.key, label: def.label, days: def.days, status: 'pending' };
      continue;
    }
    if (trade?.status === 'closed' && exitDateStr && targetDate > exitDateStr) {
      checkpoints[def.key] = { key: def.key, label: def.label, days: def.days, targetDate, status: 'closed_prior' };
      continue;
    }
    if (!todayStr) {
      checkpoints[def.key] = { key: def.key, label: def.label, days: def.days, targetDate, status: 'pending' };
      continue;
    }
    const daysToTarget = diffDaysIso(todayStr, targetDate);
    if (daysToTarget > 0) {
      checkpoints[def.key] = {
        key: def.key,
        label: def.label,
        days: def.days,
        targetDate,
        daysRemaining: daysToTarget,
        status: 'pending',
      };
      continue;
    }
    // Past or reached targetDate: prefer historical OHLCV close near targetDate, fallback to livePrice if within 3 days of today
    let hit = lookupCloseNearDate(series, targetDate, seriesPriceDivisor);
    if (!hit && Math.abs(daysToTarget) <= 3 && optNum(livePrice) > 0) {
      hit = { date: todayStr, price: Number(optNum(livePrice).toFixed(2)) };
    }
    if (!hit) {
      checkpoints[def.key] = { key: def.key, label: def.label, days: def.days, targetDate, status: 'no_data' };
      continue;
    }
    const calc = computeDirectionalPnl({
      side: trade.side,
      qty: trade.qty,
      entryPrice: trade.entryPrice,
      comparePrice: hit.price,
      market: trade.market,
      fxRate,
    });
    checkpoints[def.key] = {
      key: def.key,
      label: def.label,
      days: def.days,
      targetDate,
      actualDate: hit.date,
      price: hit.price,
      pnlPct: calc.pnlPct,
      pnlInr: calc.pnlInr,
      verdict: calc.verdict,
      status: 'reached',
    };
  }

  // Review cadence schedule (weekly = every 7d, monthly = every 30d from last check-in or entryDate)
  const cadenceDays = trade?.reviewCadence === 'monthly' ? 30 : 7;
  const checkins = Array.isArray(trade?.checkins) ? trade.checkins : [];
  const validCheckinDates = checkins
    .filter((c) => c && typeof c === 'object' && typeof c.date === 'string' && parseIsoUtcMs(c.date) != null)
    .map((c) => c.date.trim())
    .sort();
  const lastTouchDate = validCheckinDates.length ? validCheckinDates[validCheckinDates.length - 1] : entryDate;
  const nextReviewDate = addDaysIso(lastTouchDate, cadenceDays);
  const daysSinceTouch = diffDaysIso(lastTouchDate, todayStr);
  const reviewDue = trade?.status === 'open' && Boolean(todayStr) && daysSinceTouch >= cadenceDays;

  return {
    daysHeld,
    checkpoints,
    nextReviewDate,
    reviewDue,
  };
}

function summarizeGroup(list) {
  let right = 0;
  let wrong = 0;
  let flat = 0;
  let retSum = 0;
  let pnlSum = 0;
  let buyCount = 0;
  let sellCount = 0;
  for (const t of list) {
    if (t.side === 'SELL') sellCount += 1;
    else buyCount += 1;
    if (t.verdict === 'right') right += 1;
    else if (t.verdict === 'wrong') wrong += 1;
    else flat += 1;
    retSum += optNum(t.pnlPct) ?? 0;
    pnlSum += optNum(t.pnlInr) ?? 0;
  }
  const decided = right + wrong;
  return {
    total: list.length,
    buyCount,
    sellCount,
    right,
    wrong,
    flat,
    hitRatePct: decided > 0 ? (Number(((right / decided) * 100).toFixed(1)) || 0) : null,
    avgReturnPct: list.length > 0 ? (Number((retSum / list.length).toFixed(2)) || 0) : 0,
    totalPnlInr: Number(pnlSum.toFixed(2)) || 0,
  };
}

/**
 * Computes overall signal accuracy, BUY vs SELL breakdown, per-signal-tier hit rates,
 * and Weekly / Monthly cohort follow-up summaries.
 */
export function computeSignalScorecard(trades = [], { groupBy = 'weekly' } = {}) {
  const list = Array.isArray(trades) ? trades.filter((t) => t && typeof t === 'object') : [];
  const overall = summarizeGroup(list);
  const buys = summarizeGroup(list.filter((t) => t.side !== 'SELL'));
  const sells = summarizeGroup(list.filter((t) => t.side === 'SELL'));
  const dueCount = list.filter((t) => t.reviewDue).length;

  const bySignalMap = new Map();
  for (const sig of SIGNAL_TIER_ORDER) bySignalMap.set(sig, []);
  for (const t of list) {
    const sig = SIGNAL_TIER_ORDER.includes(t.signalAtEntry) ? t.signalAtEntry : 'Manual';
    bySignalMap.get(sig).push(t);
  }
  const bySignal = SIGNAL_TIER_ORDER
    .map((sig) => ({ signal: sig, ...summarizeGroup(bySignalMap.get(sig)) }))
    .filter((row) => row.total > 0);

  // Weekly or Monthly cohorts by entryDate
  const cohortMap = new Map();
  for (const t of list) {
    const rawD = resolveEntryDate(t);
    const key = groupBy === 'monthly'
      ? (parseIsoUtcMs(rawD) != null ? rawD.slice(0, 7) : 'Unknown')
      : (isoWeekStart(rawD) || 'Unknown');
    if (!cohortMap.has(key)) cohortMap.set(key, []);
    cohortMap.get(key).push(t);
  }
  const cohorts = [...cohortMap.entries()]
    .sort((a, b) => {
      if (a[0] === 'Unknown') return 1;
      if (b[0] === 'Unknown') return -1;
      return b[0].localeCompare(a[0]);
    })
    .map(([key, items]) => ({
      periodKey: key,
      label: key === 'Unknown' ? 'Unknown' : (groupBy === 'monthly' ? key : `Week of ${key}`),
      ...summarizeGroup(items),
      tradeIds: items.map((x) => x.id),
    }));

  const sortedByRet = [...list].sort((a, b) => (optNum(b.pnlPct) ?? 0) - (optNum(a.pnlPct) ?? 0));
  const bestTrade = sortedByRet.length ? { sym: sortedByRet[0].sym, side: sortedByRet[0].side, signalAtEntry: sortedByRet[0].signalAtEntry, pnlPct: sortedByRet[0].pnlPct, pnlInr: sortedByRet[0].pnlInr } : null;
  const worstTrade = sortedByRet.length ? { sym: sortedByRet[sortedByRet.length - 1].sym, side: sortedByRet[sortedByRet.length - 1].side, signalAtEntry: sortedByRet[sortedByRet.length - 1].signalAtEntry, pnlPct: sortedByRet[sortedByRet.length - 1].pnlPct, pnlInr: sortedByRet[sortedByRet.length - 1].pnlInr } : null;

  return {
    groupBy,
    overall,
    buys,
    sells,
    dueCount,
    bySignal,
    cohorts,
    bestTrade,
    worstTrade,
  };
}
