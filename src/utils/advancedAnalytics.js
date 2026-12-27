/**
 * Shared Pure-JS Analytical Engines:
 * 1. Behavioral & Trade Execution Analytics ("Edge & Mistake Lab")
 * 2. Monte Carlo Retirement/Goal Simulation & FIRE Stress-Testing
 * 3. Mutual Fund Regular-vs-Direct Commission Drag & FD Maturity Ladder
 */

import { isUsHolding } from './format.js';
import { finiteOr, getIstToday, parseDateOrIsoMs, parseStrictIsoDateMs, safePositiveFx } from './planningMath.js';

// --- 1. Behavioral & Trade Execution Analytics ---

export function computeBehavioralAnalytics(trades = [], fxRate = 86) {
  const list = (Array.isArray(trades) ? trades : []).filter((t) => t && typeof t === 'object');
  const fx = safePositiveFx(fxRate, 86);
  let wins = 0;
  let losses = 0;
  let grossWin = 0;
  let grossLoss = 0;
  let winDaysSum = 0;
  let winDaysN = 0;
  let lossDaysSum = 0;
  let lossDaysN = 0;
  let totalCharges = 0;
  let totalTurnover = 0;
  let curWinStreak = 0;
  let maxWinStreak = 0;
  let curLossStreak = 0;
  let maxLossStreak = 0;

  const bySetup = new Map();
  const byMonth = new Map();

  // Sort chronologically by sellDate for streaks
  const ordered = [...list].sort((a, b) => String(a.sellDate || '').trim().localeCompare(String(b.sellDate || '').trim()));

  for (const t of ordered) {
    const mult = isUsHolding(t) ? fx : 1;
    const qty = Math.max(0, finiteOr(t.qty, 0));
    const bp = Math.max(0, finiteOr(t.buyPrice, 0));
    const sp = Math.max(0, finiteOr(t.sellPrice, 0));
    const chg = Math.max(0, finiteOr(t.charges, 0)) * mult;
    const gross = (sp - bp) * qty * mult;
    const net = gross - chg;
    totalCharges += chg;
    totalTurnover += (bp + sp) * qty * mult;

    const buyMs = parseDateOrIsoMs(t.buyDate);
    const sellMs = parseDateOrIsoMs(t.sellDate);
    const holdDays = Number.isFinite(buyMs) && Number.isFinite(sellMs) && sellMs >= buyMs
      ? Math.round((sellMs - buyMs) / 86400_000)
      : null;

    if (net >= 0) {
      wins += 1;
      grossWin += net;
      if (holdDays != null) { winDaysSum += holdDays; winDaysN += 1; }
      curWinStreak += 1;
      curLossStreak = 0;
      if (curWinStreak > maxWinStreak) maxWinStreak = curWinStreak;
    } else {
      losses += 1;
      grossLoss += Math.abs(net);
      if (holdDays != null) { lossDaysSum += holdDays; lossDaysN += 1; }
      curLossStreak += 1;
      curWinStreak = 0;
      if (curLossStreak > maxLossStreak) maxLossStreak = curLossStreak;
    }

    const setupKey = String(t.setup || 'Untagged').trim() || 'Untagged';
    const sb = bySetup.get(setupKey) || { setup: setupKey, trades: 0, wins: 0, net: 0, grossWin: 0, grossLoss: 0 };
    sb.trades += 1;
    sb.net += net;
    if (net >= 0) { sb.wins += 1; sb.grossWin += net; } else { sb.grossLoss += Math.abs(net); }
    bySetup.set(setupKey, sb);

    const ym = String(t.sellDate || '').trim().slice(0, 7);
    const mm = Number(ym.slice(5, 7));
    if (Number.isFinite(sellMs) && /^\d{4}-\d{2}$/.test(ym) && mm >= 1 && mm <= 12) {
      const mb = byMonth.get(ym) || { month: ym, trades: 0, wins: 0, net: 0 };
      mb.trades += 1;
      if (net >= 0) mb.wins += 1;
      mb.net += net;
      byMonth.set(ym, mb);
    }
  }

  const n = ordered.length;
  const winRate = n ? (wins / n) * 100 : 0;
  const avgWin = wins ? grossWin / wins : 0;
  const avgLoss = losses ? grossLoss / losses : 0;
  const payoffRatio = avgLoss > 0 ? avgWin / avgLoss : (avgWin > 0 ? Infinity : 0);
  const expectancy = n ? (grossWin - grossLoss) / n : 0;
  const expectancyR = avgLoss > 0 ? expectancy / avgLoss : (expectancy > 0 ? 1 : 0);
  const profitFactor = grossLoss > 0 ? grossWin / grossLoss : (grossWin > 0 ? Infinity : 0);
  const avgWinDays = winDaysN ? Math.round(winDaysSum / winDaysN) : 0;
  const avgLossDays = lossDaysN ? Math.round(lossDaysSum / lossDaysN) : 0;

  // Disposition Effect Ratio: > 1.5 means cutting winners early & holding losers too long
  const hasHoldData = winDaysN >= 2 && lossDaysN >= 2 && (avgWinDays > 0 || avgLossDays > 0);
  const dispositionRatio = hasHoldData
    ? (avgLossDays > 0 ? Number((avgLossDays / Math.max(1, avgWinDays)).toFixed(2)) : 0)
    : null;
  let dispositionVerdict = 'Insufficient dated trades to diagnose holding behavior.';
  let dispositionLevel = 'neutral';
  if (dispositionRatio != null) {
    if (dispositionRatio >= 1.8) {
      dispositionLevel = 'warn';
      dispositionVerdict = `Strong Disposition Effect detected (${dispositionRatio}x): you hold losers ${avgLossDays}d vs winners ${avgWinDays}d. Tighten stop-losses and let winners run.`;
    } else if (dispositionRatio >= 1.25) {
      dispositionLevel = 'caution';
      dispositionVerdict = `Mild Disposition Bias (${dispositionRatio}x): losers held ${avgLossDays}d vs winners ${avgWinDays}d.`;
    } else {
      dispositionLevel = 'good';
      dispositionVerdict = `Healthy Asymmetric Discipline (${dispositionRatio}x): winners held ${avgWinDays}d vs losers cut in ${avgLossDays}d.`;
    }
  }

  const setupLeaderboard = [...bySetup.values()]
    .map((s) => ({
      ...s,
      winRate: Number(((s.wins / Math.max(1, s.trades)) * 100).toFixed(1)) || 0,
      expectancy: Number((s.net / Math.max(1, s.trades)).toFixed(2)) || 0,
      profitFactor: s.grossLoss > 0 ? Number((s.grossWin / s.grossLoss).toFixed(2)) : (s.grossWin > 0 ? Infinity : 0),
    }))
    .sort((a, b) => b.net - a.net);

  const monthlyHeatmap = [...byMonth.values()]
    .map((m) => ({ ...m, net: Number(m.net.toFixed(2)) || 0, winRate: Number(((m.wins / Math.max(1, m.trades)) * 100).toFixed(0)) || 0 }))
    .sort((a, b) => a.month.localeCompare(b.month));

  return {
    totalTrades: n,
    wins,
    losses,
    netPnl: Number((grossWin - grossLoss).toFixed(2)) || 0,
    winRate: Number(winRate.toFixed(1)) || 0,
    avgWin: Number(avgWin.toFixed(2)) || 0,
    avgLoss: Number(avgLoss.toFixed(2)) || 0,
    payoffRatio: Number.isFinite(payoffRatio) ? Number(payoffRatio.toFixed(2)) : Infinity,
    expectancy: Number(expectancy.toFixed(2)) || 0,
    expectancyR: Number(expectancyR.toFixed(2)) || 0,
    profitFactor: Number.isFinite(profitFactor) ? Number(profitFactor.toFixed(2)) : Infinity,
    avgWinDays,
    avgLossDays,
    dispositionRatio,
    dispositionLevel,
    dispositionVerdict,
    maxWinStreak,
    maxLossStreak,
    totalCharges: Number(totalCharges.toFixed(2)),
    chargesDragPct: totalTurnover > 0 ? Number(((totalCharges / totalTurnover) * 100).toFixed(3)) : 0,
    setupLeaderboard,
    monthlyHeatmap,
  };
}

// --- 2. Monte Carlo Retirement & FIRE Stress-Testing (extracted to retirementAndMonteCarlo.js) ---
export { runMonteCarloSimulation, computeFireMetrics } from './retirementAndMonteCarlo.js';

// --- 3. Mutual Fund Regular-vs-Direct Commission Drag & FD Maturity Ladder ---

export function computeRegularVsDirectDrag(
  assets = [],
  { years = 10, expectedCagr = 12, defaultRegularEr = 1.55, defaultDirectEr = 0.65 } = {}
) {
  const mfs = (Array.isArray(assets) ? assets : []).filter((a) => a && typeof a === 'object' && a.category === 'mutual_fund');
  const regularFunds = mfs.filter((a) => {
    if (a.planType === 'regular') return true;
    if (a.planType === 'direct') return false;
    return /\bregular\b/i.test(a.name || '') && !/\bdirect\b/i.test(a.name || '');
  });
  const directFunds = mfs.filter((a) => !regularFunds.includes(a));
  const yrs = Math.max(1, Math.min(30, Math.round(finiteOr(years, 10))));
  const gross = Math.max(0, Math.min(1.0, finiteOr(expectedCagr, 12) / 100));
  const defReg = Math.max(0.05, Math.min(5, finiteOr(defaultRegularEr, 1.55)));
  const defDir = Math.max(0.05, Math.min(defReg, finiteOr(defaultDirectEr, 0.65)));

  let regularValue = 0;
  let annualCommissionDrag = 0;
  let drag5Y = 0;
  let drag10Y = 0;
  let dragHorizon = 0;
  const details = [];

  for (const f of regularFunds) {
    const val = Math.max(0, finiteOr(f.current, 0));
    regularValue += val;
    const rawEr = finiteOr(f.expenseRatio, NaN);
    const regEr = Number.isFinite(rawEr) && rawEr > 0 ? Math.min(5, rawEr) : defReg;
    const dirEr = Math.max(0.05, Math.min(regEr, defDir));
    const spread = Math.max(0, regEr - dirEr) / 100;
    const annDrag = val * spread;
    annualCommissionDrag += annDrag;

    const compDiff = (nY) => Math.max(0, val * Math.pow(1 + Math.max(0, gross - dirEr / 100), nY) - val * Math.pow(1 + Math.max(0, gross - regEr / 100), nY));
    const d5 = compDiff(5);
    const d10 = compDiff(10);
    const dH = compDiff(yrs);
    drag5Y += d5;
    drag10Y += d10;
    dragHorizon += dH;
    details.push({
      id: f.id,
      name: f.name,
      current: val,
      regEr: Number(regEr.toFixed(2)),
      dirEr: Number(dirEr.toFixed(2)),
      annualDrag: Math.round(annDrag),
      dragHorizon: Math.round(dH),
    });
  }

  return {
    totalMfCount: mfs.length,
    directCount: directFunds.length,
    regularCount: regularFunds.length,
    regularValue: Math.round(regularValue),
    annualCommissionDrag: Math.round(annualCommissionDrag),
    drag5Y: Math.round(drag5Y),
    drag10Y: Math.round(drag10Y),
    dragHorizon: Math.round(dragHorizon),
    years: yrs,
    details,
  };
}

export function buildFdMaturityLadder(assets = [], todayStr = '') {
  const parsedToday = parseStrictIsoDateMs(todayStr);
  const todayMs = Number.isFinite(parsedToday) ? parsedToday : parseStrictIsoDateMs(getIstToday());
  const fds = (Array.isArray(assets) ? assets : []).filter((a) => a && typeof a === 'object' && (a.category === 'fd' || a.category === 'debt'));
  const items = fds
    .map((a) => {
      const mat = String(a.maturityDate || '').trim();
      const matMs = parseStrictIsoDateMs(mat);
      const daysLeft = Number.isFinite(matMs) ? Math.round((matMs - todayMs) / 86400_000) : null;
      const rawRate = finiteOr(a.interestRate, NaN);
      const rate = Number.isFinite(rawRate) && rawRate > 0 ? Math.min(30, rawRate) : 7.0;
      const rawCur = finiteOr(a.current, NaN);
      const rawInv = finiteOr(a.invested, 0);
      const principal = Math.min(1e14, Math.max(0, Number.isFinite(rawCur) && rawCur > 0 ? rawCur : rawInv));
      const yearsRem = daysLeft != null && daysLeft > 0 ? Math.min(50, daysLeft / 365.25) : 0;
      const rawEstMat = principal * Math.pow(1 + rate / 400, 4 * yearsRem);
      const estMaturityValue = Number.isFinite(rawEstMat) ? Math.round(rawEstMat) : Math.round(principal);
      let bucket = 'Undated';
      if (daysLeft != null) {
        if (daysLeft < 0) bucket = 'Matured';
        else if (daysLeft <= 90) bucket = '0–3 Months';
        else if (daysLeft <= 180) bucket = '3–6 Months';
        else if (daysLeft <= 365) bucket = '6–12 Months';
        else if (daysLeft <= 730) bucket = '1–2 Years';
        else bucket = '2+ Years';
      }
      return {
        id: a.id,
        name: a.name,
        folio: a.folio || '',
        category: a.category,
        principal,
        interestRate: rate,
        maturityDate: Number.isFinite(matMs) ? mat : '',
        daysLeft,
        estMaturityValue,
        bucket,
      };
    })
    .sort((a, b) => (a.daysLeft ?? 999999) - (b.daysLeft ?? 999999));

  const bucketOrder = ['Matured', '0–3 Months', '3–6 Months', '6–12 Months', '1–2 Years', '2+ Years', 'Undated'];
  const buckets = bucketOrder
    .map((label) => {
      const matching = items.filter((i) => i.bucket === label);
      return {
        label,
        count: matching.length,
        totalPrincipal: matching.reduce((s, i) => s + i.principal, 0),
        totalMaturity: matching.reduce((s, i) => s + i.estMaturityValue, 0),
      };
    })
    .filter((b) => b.count > 0);

  const totalPrincipal = items.reduce((s, i) => s + i.principal, 0);
  const weightedRate = totalPrincipal > 0
    ? Number((items.reduce((s, i) => s + i.principal * i.interestRate, 0) / totalPrincipal).toFixed(2))
    : 0;

  return {
    totalCount: items.length,
    totalPrincipal,
    weightedRate,
    maturingSoonCount: items.filter((i) => i.daysLeft != null && i.daysLeft >= 0 && i.daysLeft <= 60).length,
    buckets,
    items,
  };
}
