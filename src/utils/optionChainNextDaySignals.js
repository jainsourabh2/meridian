/**
 * Next-Day Spot Movement Signal Engine for NIFTY 50 & BANKNIFTY.
 * Synthesizes post-close (16:00 IST, 30 min after NSE 15:30 close) or live Option Chain analytics
 * (OI PCR, Near-ATM PCR, Intraday OI Flow, Support/Resistance Walls, Max Pain, Dealer Net GEX,
 * Futures Basis, and 25-Delta IV Skew) into actionable next-day spot triggers and cross-index outlook.
 *
 * Pure deterministic module (zero I/O, shared by Node scheduler/server and React UI).
 */
import { isTradingDayIso } from './marketClock.js';
import { optNum } from './safePrimitives.js';

export const POST_CLOSE_OC_SIGNAL_HHMM = '16:00'; // 30 minutes post NSE 15:30 IST close

function roundN(v, digits = 2) {
  const n = optNum(v);
  if (n == null) return null;
  const f = 10 ** digits;
  const r = Math.round(n * f) / f;
  return Object.is(r, -0) ? 0 : r;
}

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}

function fmtPts(v, signed = false) {
  const n = optNum(v);
  if (n == null) return '—';
  const sign = n < 0 ? '−' : (signed && n > 0 ? '+' : '');
  return `${sign}${Math.abs(n).toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}

function fmtStrike(v) {
  const n = optNum(v);
  if (n == null) return '—';
  return Math.round(n).toLocaleString('en-IN');
}

function fmtOiShort(v) {
  const n = optNum(v);
  if (n == null) return '—';
  const abs = Math.abs(n);
  const sign = n < 0 ? '−' : '';
  if (abs >= 1e7) return `${sign}${(abs / 1e7).toFixed(2)} Cr`;
  if (abs >= 1e5) return `${sign}${(abs / 1e5).toFixed(2)} L`;
  if (abs >= 1e3) return `${sign}${(abs / 1e3).toFixed(1)} K`;
  return `${sign}${Math.round(abs)}`;
}

/**
 * Advance an ISO YYYY-MM-DD date to the next valid NSE trading day (skipping weekends & NSE holidays).
 */
export function getNextTradingDayIso(baseDayIso) {
  const s = typeof baseDayIso === 'string' ? baseDayIso.trim() : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return '';
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (Number.isNaN(dt.getTime())) return '';
  for (let step = 1; step <= 14; step += 1) {
    const cand = new Date(dt.getTime() + step * 86_400_000);
    const iso = cand.toISOString().slice(0, 10);
    const dow = cand.getUTCDay();
    if (isTradingDayIso(iso, dow).ok) return iso;
  }
  return new Date(dt.getTime() + 86_400_000).toISOString().slice(0, 10);
}

function classifySignal(score) {
  if (score >= 38) return { signal: 'STRONG BUY', tone: 'profit', openingBias: 'Gap-Up / Bullish Continuation', confidence: 'High' };
  if (score >= 16) return { signal: 'BUY ON DIPS', tone: 'profit', openingBias: 'Positive-to-Flat · Dip Buying Favored', confidence: score >= 26 ? 'High' : 'Moderate' };
  if (score <= -38) return { signal: 'STRONG SELL', tone: 'loss', openingBias: 'Gap-Down / Bearish Continuation', confidence: 'High' };
  if (score <= -16) return { signal: 'SELL ON RALLIES', tone: 'loss', openingBias: 'Soft-to-Flat · Supply on Rallies', confidence: score <= -26 ? 'High' : 'Moderate' };
  return { signal: 'NEUTRAL / RANGE', tone: 'warn', openingBias: 'Flat / Mean-Reverting Inside OI Walls', confidence: Math.abs(score) <= 8 ? 'High' : 'Moderate' };
}

/**
 * Derive next-day spot movement signal, key breakout/breakdown triggers, projected corridor,
 * and top option-chain drivers for a single index (NIFTY or BANKNIFTY).
 */
export function buildIndexNextDaySignal(analysis) {
  if (!analysis || !analysis.summary || !analysis.spot?.ltp) return null;
  const sym = String(analysis.symbol || 'NIFTY').toUpperCase() === 'BANKNIFTY' ? 'BANKNIFTY' : 'NIFTY';
  const label = analysis.label || (sym === 'BANKNIFTY' ? 'BANKNIFTY' : 'NIFTY 50');
  const step = optNum(analysis.strikeStep) || (sym === 'BANKNIFTY' ? 100 : 50);
  const sp = analysis.spot || {};
  const s = analysis.summary || {};
  const fut = analysis.future || null;
  const vix = analysis.vix || {};

  const spot = optNum(sp.ltp);
  const baseScore = optNum(s.compositeScore) ?? 0;
  const pcrOi = optNum(s.pcrOi);
  const pcrNear = optNum(s.pcrNear);
  const pcrChg = optNum(s.pcrChgOi);
  const totalCallChg = optNum(s.totalCallChgOi);
  const totalPutChg = optNum(s.totalPutChgOi);
  const maxPain = optNum(s.maxPainStrike);
  const mpDistPts = optNum(s.maxPainDistPts);
  const mpDistPct = optNum(s.maxPainDistPct);
  const resWall = s.resistanceWall?.strike != null ? optNum(s.resistanceWall.strike) : null;
  const resWall2 = s.secondaryResistance?.strike != null ? optNum(s.secondaryResistance.strike) : null;
  const supWall = s.supportWall?.strike != null ? optNum(s.supportWall.strike) : null;
  const supWall2 = s.secondarySupport?.strike != null ? optNum(s.secondarySupport.strike) : null;
  const netGex = optNum(s.totalNetGexCr) ?? 0;
  const gammaFlip = optNum(s.gammaFlipStrike);
  const ivSkew = optNum(s.ivSkewPts);
  const futBasisPts = optNum(fut?.basisPts);
  const futBasisPct = optNum(fut?.basisPct);
  const atmStrike = optNum(s.atmStrike) ?? (Math.round(spot / step) * step);
  const dailyMovePts = optNum(s.dailyImpliedMovePts)
    ?? (optNum(s.expectedMovePts) != null ? roundN(s.expectedMovePts / Math.sqrt(Math.max(1, optNum(analysis.daysToExpiry) || 1)), 0) : step * 3);
  const dailyMovePct = spot > 0 && dailyMovePts != null ? roundN((dailyMovePts / spot) * 100, 2) : null;

  // Next-day tactical adjustments on top of the 6-pillar composite score:
  // 1) Closing-session OI writing asymmetry (fresh Put writing vs Call writing)
  let flowAdj = 0;
  if (totalPutChg != null && totalCallChg != null && (Math.abs(totalPutChg) + Math.abs(totalCallChg)) > 0) {
    if (totalPutChg > 0 && totalCallChg < 0) flowAdj = 14;
    else if (totalCallChg > 0 && totalPutChg < 0) flowAdj = -14;
    else if (pcrChg != null && pcrChg >= 1.35) flowAdj = 8;
    else if (pcrChg != null && pcrChg > 0 && pcrChg <= 0.72) flowAdj = -8;
  }
  // 2) Close position in today's range (closing strong near day high vs weak near day low)
  let closeLocAdj = 0;
  const hi = optNum(sp.high);
  const lo = optNum(sp.low);
  const closePosPct = (hi != null && lo != null && hi > lo)
    ? roundN(((spot - lo) / (hi - lo)) * 100, 0)
    : null;
  if (closePosPct != null) {
    if (closePosPct >= 75) closeLocAdj = 6;
    else if (closePosPct <= 25) closeLocAdj = -6;
  }
  // 3) Mean-reversion pull toward Max Pain when spot is stretched
  let mpAdj = 0;
  if (mpDistPct != null) {
    if (mpDistPct >= 0.35 && mpDistPct <= 1.8) mpAdj = 5;
    else if (mpDistPct <= -0.35 && mpDistPct >= -1.8) mpAdj = -5;
  }

  const nextDayScore = Math.round(clamp(baseScore * 0.8 + flowAdj + closeLocAdj + mpAdj, -100, 100));
  const cls = classifySignal(nextDayScore);

  // Compute crisp next-day spot triggers & targets (snapped to strike step and bounded to realistic 1–2σ next-day distances)
  const snapStep = (v) => Math.round(v / step) * step;
  const effDailyMove = Math.max(step * 2, dailyMovePts ?? step * 3);
  const maxT1Dist = effDailyMove * 1.4;
  const maxT2Dist = effDailyMove * 2.4;

  const minBuf = Math.round(step * 0.5);
  const bullTrigger = snapStep(Math.max(spot + minBuf, hi != null && hi > spot && (hi - spot) <= step * 2 ? hi : atmStrike + step));
  const bullTarget1 = resWall != null && resWall > bullTrigger && (resWall - bullTrigger) <= maxT1Dist
    ? Math.round(resWall)
    : snapStep(bullTrigger + Math.max(step * 2, effDailyMove * 0.75));
  const bullTarget2 = resWall2 != null && resWall2 > bullTarget1 && (resWall2 - bullTrigger) <= maxT2Dist
    ? Math.round(resWall2)
    : (resWall != null && resWall > bullTarget1 && (resWall - bullTrigger) <= maxT2Dist
      ? Math.round(resWall)
      : snapStep(bullTarget1 + Math.max(step * 2, effDailyMove * 0.7)));
  const bullStop = supWall != null && supWall < spot && (spot - supWall) <= effDailyMove * 1.4
    ? Math.round(supWall)
    : snapStep(Math.min(spot - Math.max(step, effDailyMove * 0.55), atmStrike - step));

  const bearTrigger = snapStep(Math.min(spot - minBuf, lo != null && lo < spot && (spot - lo) <= step * 2 ? lo : atmStrike - step));
  const bearTarget1 = supWall != null && supWall < bearTrigger && (bearTrigger - supWall) <= maxT1Dist
    ? Math.round(supWall)
    : snapStep(bearTrigger - Math.max(step * 2, effDailyMove * 0.75));
  const bearTarget2 = supWall2 != null && supWall2 < bearTarget1 && (bearTrigger - supWall2) <= maxT2Dist
    ? Math.round(supWall2)
    : (supWall != null && supWall < bearTarget1 && (bearTrigger - supWall) <= maxT2Dist
      ? Math.round(supWall)
      : snapStep(bearTarget1 - Math.max(step * 2, effDailyMove * 0.7)));
  const bearStop = resWall != null && resWall > spot && (resWall - spot) <= effDailyMove * 1.4
    ? Math.round(resWall)
    : snapStep(Math.max(spot + Math.max(step, effDailyMove * 0.55), atmStrike + step));

  const projectedLow = Math.round(spot - (dailyMovePts ?? step * 3));
  const projectedHigh = Math.round(spot + (dailyMovePts ?? step * 3));

  const gexRegime = netGex >= 50
    ? 'Positive Gamma (Pinning / Mean-Reversion)'
    : netGex <= -50
    ? 'Negative Gamma (Trend Expansion / Volatile)'
    : 'Balanced Dealer Gamma';

  // Assemble concise, high-signal drivers
  const drivers = [];
  if (pcrNear != null || pcrOi != null) {
    const oiFlowPart = totalPutChg != null && totalCallChg != null
      ? ` · Chg OI: Put ${fmtOiShort(totalPutChg)} vs Call ${fmtOiShort(totalCallChg)}`
      : '';
    drivers.push(`PCR Near ±8: ${pcrNear != null ? pcrNear.toFixed(2) : '—'} (All ${pcrOi != null ? pcrOi.toFixed(2) : '—'})${oiFlowPart}.`);
  }
  if (supWall != null && resWall != null) {
    drivers.push(`OI Corridor: Put Support ${fmtStrike(supWall)} (${fmtOiShort(s.supportWall?.oi)}) ↔ Call Resistance ${fmtStrike(resWall)} (${fmtOiShort(s.resistanceWall?.oi)}).`);
  }
  if (maxPain != null) {
    drivers.push(`Max Pain at ${fmtStrike(maxPain)} (${fmtPts(mpDistPts, true)} pts vs close) acts as ${mpDistPts != null && Math.abs(mpDistPts) <= step ? 'an immediate expiry pin' : (mpDistPts > 0 ? 'an upside magnetic pull' : 'an overhead drag')}.`);
  }
  drivers.push(`Dealer GEX ${netGex >= 0 ? '+' : '−'}₹${Math.abs(netGex).toFixed(0)} Cr (${gexRegime})${gammaFlip ? ` · Flip ${fmtStrike(gammaFlip)}` : ''}.`);
  if (futBasisPts != null || ivSkew != null) {
    const futPart = futBasisPts != null ? `Futures basis ${fmtPts(futBasisPts, true)} pts (${futBasisPct != null ? `${futBasisPct >= 0 ? '+' : ''}${futBasisPct.toFixed(2)}%` : '—'})` : '';
    const skewPart = ivSkew != null ? `25Δ Skew ${ivSkew >= 0 ? '+' : ''}${ivSkew.toFixed(2)}%` : '';
    const vixPart = optNum(vix.ltp) != null ? `India VIX ${optNum(vix.ltp).toFixed(2)}` : '';
    drivers.push([futPart, skewPart, vixPart].filter(Boolean).join(' · ') + '.');
  }

  let preferredPlaybook = 'Defined-risk Iron Condor / range mean-reversion inside OI walls.';
  if (cls.signal === 'STRONG BUY' || cls.signal === 'BUY ON DIPS') {
    preferredPlaybook = `Buy-on-dips near ${fmtStrike(Math.max(supWall ?? bullStop, atmStrike - step))} or Bull Call Spread / Put Credit Spread defended below ${fmtStrike(bullStop)}.`;
  } else if (cls.signal === 'STRONG SELL' || cls.signal === 'SELL ON RALLIES') {
    preferredPlaybook = `Sell-on-rallies near ${fmtStrike(Math.min(resWall ?? bearStop, atmStrike + step))} or Bear Put Spread / Call Credit Spread capped above ${fmtStrike(bearStop)}.`;
  }

  return {
    symbol: sym,
    label,
    expiry: analysis.expiry || '',
    daysToExpiry: optNum(analysis.daysToExpiry),
    lotSize: optNum(analysis.lotSize),
    spot: roundN(spot, 2),
    spotChange: roundN(optNum(sp.change), 2),
    spotChangePct: roundN(optNum(sp.changePct), 2),
    dayHigh: roundN(hi, 2),
    dayLow: roundN(lo, 2),
    closePosPct,
    futureLtp: optNum(fut?.ltp),
    futureBasisPts: futBasisPts,
    futureBasisPct: futBasisPct,
    vixLtp: optNum(vix.ltp),
    signal: cls.signal,
    tone: cls.tone,
    confidence: cls.confidence,
    openingBias: cls.openingBias,
    score: nextDayScore,
    compositeScore: baseScore,
    pcrOi,
    pcrNear,
    totalCallChgOi: totalCallChg,
    totalPutChgOi: totalPutChg,
    maxPainStrike: maxPain,
    maxPainDistPts: mpDistPts,
    supportWall: supWall,
    supportWallOi: optNum(s.supportWall?.oi),
    resistanceWall: resWall,
    resistanceWallOi: optNum(s.resistanceWall?.oi),
    netGexCr: roundN(netGex, 1),
    gexRegime,
    gammaFlipStrike: gammaFlip,
    atmStrike,
    atmStraddle: optNum(s.atmStraddle),
    atmIvPct: optNum(s.atmIvPct),
    ivSkewPts: ivSkew,
    dailyMovePts: dailyMovePts != null ? Math.round(dailyMovePts) : null,
    dailyMovePct,
    projectedRange: { low: projectedLow, high: projectedHigh },
    levels: {
      bullTrigger,
      bullTarget1,
      bullTarget2,
      bullStop,
      bearTrigger,
      bearTarget1,
      bearTarget2,
      bearStop,
      pivot: maxPain ?? atmStrike,
    },
    preferredPlaybook,
    drivers,
  };
}

/**
 * Synthesize BOTH Nifty 50 and BankNifty Option Chain analyses into a unified Next-Day Brief
 * with cross-index relative strength and divergence guidance.
 */
export function buildDualIndexNextDayBrief({
  niftyAnalysis = null,
  bankNiftyAnalysis = null,
  sessionDay = '',
  nextTradingDay = '',
  generatedAt = new Date().toISOString(),
  triggerSource = 'manual',
} = {}) {
  const nifty = buildIndexNextDaySignal(niftyAnalysis);
  const banknifty = buildIndexNextDaySignal(bankNiftyAnalysis);
  const effNextDay = nextTradingDay || getNextTradingDayIso(sessionDay);

  let crossIndex = {
    leader: 'Balanced',
    tone: 'accent',
    headline: 'Awaiting both NIFTY 50 and BANKNIFTY chains for relative-strength read.',
    detail: '',
  };

  if (nifty && banknifty) {
    const scoreDiff = nifty.score - banknifty.score;
    const bothBull = nifty.score >= 16 && banknifty.score >= 16;
    const bothBear = nifty.score <= -16 && banknifty.score <= -16;
    const split = (nifty.score >= 16 && banknifty.score <= -16) || (nifty.score <= -16 && banknifty.score >= 16);

    if (bothBull) {
      const leader = scoreDiff >= 8 ? 'NIFTY 50' : (scoreDiff <= -8 ? 'BANKNIFTY' : 'Broad Aligned');
      crossIndex = {
        leader,
        tone: 'profit',
        headline: `Aligned Bullish Next-Day Bias (${leader} leading)`,
        detail: `Both indices carry positive derivatives positioning (NIFTY ${nifty.score >= 0 ? '+' : ''}${nifty.score}, BNF ${banknifty.score >= 0 ? '+' : ''}${banknifty.score}). Favor dip-buying above support walls (NIFTY ${fmtStrike(nifty.supportWall)} · BNF ${fmtStrike(banknifty.supportWall)}).`,
      };
    } else if (bothBear) {
      const leader = scoreDiff <= -8 ? 'NIFTY 50 (weaker)' : (scoreDiff >= 8 ? 'BANKNIFTY (weaker)' : 'Broad Bearish');
      crossIndex = {
        leader,
        tone: 'loss',
        headline: `Aligned Bearish Next-Day Bias (${leader})`,
        detail: `Both chains show overhead Call supply / bearish pressure (NIFTY ${nifty.score}, BNF ${banknifty.score}). Watch resistance walls for rally rejection (NIFTY ${fmtStrike(nifty.resistanceWall)} · BNF ${fmtStrike(banknifty.resistanceWall)}).`,
      };
    } else if (split) {
      const stronger = nifty.score > banknifty.score ? 'NIFTY 50' : 'BANKNIFTY';
      const weaker = stronger === 'NIFTY 50' ? 'BANKNIFTY' : 'NIFTY 50';
      crossIndex = {
        leader: `${stronger} > ${weaker}`,
        tone: 'warn',
        headline: `Cross-Index Divergence — ${stronger} stronger than ${weaker}`,
        detail: `NIFTY (${nifty.signal}, ${nifty.score >= 0 ? '+' : ''}${nifty.score}) and BANKNIFTY (${banknifty.signal}, ${banknifty.score >= 0 ? '+' : ''}${banknifty.score}) diverge. Expect choppy index rotation; prefer long setups in ${stronger} and stay selective on ${weaker} until both align.`,
      };
    } else {
      const leader = scoreDiff >= 10 ? 'NIFTY 50' : (scoreDiff <= -10 ? 'BANKNIFTY' : 'Balanced');
      crossIndex = {
        leader,
        tone: scoreDiff >= 10 || scoreDiff <= -10 ? 'accent' : 'warn',
        headline: leader === 'Balanced'
          ? 'Balanced / Range-Bound Next-Day Setup Across Both Indices'
          : `Mild Relative Strength in ${leader} (Range-Bound Tape)`,
        detail: `NIFTY (${nifty.signal}, ${nifty.score >= 0 ? '+' : ''}${nifty.score}) vs BANKNIFTY (${banknifty.signal}, ${banknifty.score >= 0 ? '+' : ''}${banknifty.score}). Watch opening breaks outside ATM pivots (NIFTY ${fmtStrike(nifty.levels.pivot)} · BNF ${fmtStrike(banknifty.levels.pivot)}) for directional confirmation.`,
      };
    }
  }

  return {
    version: 1,
    sessionDay: sessionDay || '',
    nextTradingDay: effNextDay,
    generatedAt,
    triggerSource,
    scheduledTimeIst: `${POST_CLOSE_OC_SIGNAL_HHMM} IST`,
    crossIndex,
    nifty,
    banknifty,
  };
}
