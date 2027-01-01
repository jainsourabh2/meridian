import {
  DEFAULT_INTRADAY_STRATEGY_ID,
  INTRADAY_AUTO_SETTLE_HHMM,
  INTRADAY_BAR_SEC,
  INTRADAY_CLOSE_TICK_HHMM,
  INTRADAY_DEFAULT_CHART_DAYS,
  INTRADAY_FIRST_BAR_HHMM,
  INTRADAY_HARD_CAP_DAYS,
  INTRADAY_KITE_LOOKBACK_DAYS,
  INTRADAY_LAST_BAR_HHMM,
  INTRADAY_MAX_DAYS,
  INTRADAY_PULL_INTERVAL_MIN,
  INTRADAY_PULL_INTERVAL_MS,
  INTRADAY_PURGE_HHMM,
  INTRADAY_STRATEGY_VERSION,
  INTRADAY_TRADE_STATUSES,
  INTRADAY_WS_RECONCILE_MS,
  calcIntradayPnlPct,
  computeTradeBookStats,
  describeTradeSettlement,
  fmtIntradayInr,
  formatIntradayExitReason,
  isTradeTargetMet,
  isValidIntradayTradeStatus,
} from './intradayConstants.js';
import {
  CLEAN_RUNNER_RP,
  GAP_RUNNER_RP,
  INTRADAY_STRATEGIES,
  MACD_SL_RP,
  ORB_RUNNER_RP,
  RANGE_REV_RP,
  RISK_PROFILES,
  TREND_RUNNER_RP,
  VWAP_TRAIL_RP,
  isValidIntradayStrategy,
  resolveIntradayStrategy,
} from '../data/intradayStrategyCatalog.js';
import {
  computeIntradayIndicators,
  computeIntradayMarketBreadth,
  formatIstParts,
  getIstDateAndHhmm,
  getPurgeCutoffDate,
  pruneCandlesToMaxDays,
  round2,
  shouldPurgeTradeDate,
} from './intradayIndicators.js';
import { optNum } from './safePrimitives.js';

export {
  DEFAULT_INTRADAY_STRATEGY_ID,
  INTRADAY_AUTO_SETTLE_HHMM,
  INTRADAY_BAR_SEC,
  INTRADAY_CLOSE_TICK_HHMM,
  INTRADAY_DEFAULT_CHART_DAYS,
  INTRADAY_FIRST_BAR_HHMM,
  INTRADAY_HARD_CAP_DAYS,
  INTRADAY_KITE_LOOKBACK_DAYS,
  INTRADAY_LAST_BAR_HHMM,
  INTRADAY_MAX_DAYS,
  INTRADAY_PULL_INTERVAL_MIN,
  INTRADAY_PULL_INTERVAL_MS,
  INTRADAY_PURGE_HHMM,
  INTRADAY_STRATEGIES,
  INTRADAY_STRATEGY_VERSION,
  INTRADAY_TRADE_STATUSES,
  INTRADAY_WS_RECONCILE_MS,
  computeIntradayIndicators,
  computeIntradayMarketBreadth,
  computeTradeBookStats,
  describeTradeSettlement,
  formatIstParts,
  getIstDateAndHhmm,
  getPurgeCutoffDate,
  isTradeTargetMet,
  isValidIntradayStrategy,
  isValidIntradayTradeStatus,
  pruneCandlesToMaxDays,
  resolveIntradayStrategy,
  shouldPurgeTradeDate,
};

const MIN_REVERSAL_COOLDOWN_BARS = 8; // 40 min minimum hold if reversals are ever enabled
const MIS_SQUARE_OFF_HHMM = INTRADAY_AUTO_SETTLE_HHMM; // Auto-settle any open trade 10 mins before NSE 15:30 IST close (15:20 IST)
const MIN_ATR_PCT_COST_FLOOR = 0.16; // Minimum 5m ATR% needed to clear Zerodha MIS statutory charges (~0.082% round-trip)
const MAX_ADR_USED_EXHAUSTION = 0.85; // Skip late breakout/reversion entries once >85% of 5-day ADR is already expanded
const MAX_ORB_ADR_USED_EXHAUSTION = 0.95; // Skip 15m ORB failure traps once >95% of 5-day ADR is already spent

function buildLevels(side, price, atr, overrideSl, overrideTarget, riskProfile) {
  const safePrice = Number.isFinite(price) && price > 0 ? price : 1;
  const minTick = Math.max(0.05, Number((safePrice * 0.0005).toFixed(2)));
  const safeAtr = Math.max(Number.isFinite(atr) && atr > 0 ? atr : safePrice * 0.004, minTick * 2);
  const rp = riskProfile || RISK_PROFILES.vwap_ema;
  const defaultSlDist = Math.max(rp.slAtr * safeAtr, safePrice * (rp.minSlPct / 100));
  const defaultTgtDist = Math.max(rp.tgtAtr * safeAtr, safePrice * (rp.minTgtPct / 100));
  const isBuy = side === 'BUY';

  let sl = Number.isFinite(overrideSl) && overrideSl > 0
    ? overrideSl
    : (isBuy ? safePrice - defaultSlDist : safePrice + defaultSlDist);
  if (isBuy && sl >= safePrice - minTick) sl = safePrice - Math.max(defaultSlDist, minTick);
  if (!isBuy && sl <= safePrice + minTick) sl = safePrice + Math.max(defaultSlDist, minTick);

  let tgt = Number.isFinite(overrideTarget) && overrideTarget > 0
    ? overrideTarget
    : (isBuy ? safePrice + defaultTgtDist : safePrice - defaultTgtDist);
  if (isBuy && tgt <= safePrice + minTick) tgt = safePrice + Math.max(defaultTgtDist, minTick * 2);
  if (!isBuy && tgt >= safePrice - minTick) tgt = safePrice - Math.max(defaultTgtDist, minTick * 2);

  // Clamp below-price levels to a strictly positive floor (never negative or zero)
  const posFloor = safePrice > 0.05 ? Math.min(0.05, safePrice * 0.5) : safePrice * 0.5;
  if (isBuy) {
    sl = Math.max(posFloor, Math.min(sl, safePrice - minTick));
    tgt = Math.max(tgt, safePrice + minTick);
  } else {
    sl = Math.max(sl, safePrice + minTick);
    tgt = Math.max(posFloor, Math.min(tgt, safePrice - minTick));
  }

  let slR = round2(sl);
  let tgtR = round2(tgt);
  if (isBuy) {
    if (slR >= safePrice && safePrice > 0.05) slR = round2(Math.max(0.05, safePrice - minTick));
    if (tgtR <= safePrice) tgtR = round2(safePrice + minTick);
  } else {
    if (slR <= safePrice) slR = round2(safePrice + minTick);
    if (tgtR >= safePrice && safePrice > 0.05) tgtR = round2(Math.max(0.05, safePrice - minTick));
  }
  return { stopLoss: slR, target: tgtR };
}

function isBullCandle(bar, minRatio = 0.52) {
  return bar.c > bar.o && (bar.h > bar.l ? (bar.c - bar.l) / (bar.h - bar.l) >= minRatio : true);
}

function fmtPx(v) {
  return fmtIntradayInr(v, { fallback: '—', abs: true });
}

function isBearCandle(bar, minRatio = 0.52) {
  return bar.c < bar.o && (bar.h > bar.l ? (bar.h - bar.c) / (bar.h - bar.l) >= minRatio : true);
}

function evalGapFill(ctx, prefix = '') {
  const { b, sameDay, vw, atr, atrPct, pdc, dOp, de5, abVwapPct, niftyGapPct, nifty15mMomPct } = ctx;
  if (!sameDay || b.istTime < '09:20' || b.istTime > '10:30' || pdc == null || pdc <= 0 || dOp == null || dOp <= 0 || vw == null) return null;
  if (Math.abs(niftyGapPct) > 1.25 || atrPct < MIN_ATR_PCT_COST_FLOOR) return null;
  const gapPct = ((dOp - pdc) / pdc) * 100;
  if (
    gapPct <= -0.35 && gapPct >= -2.8 &&
    b.c < pdc - 0.2 * atr &&
    (b.c > vw || isBullCandle(b, 0.52)) &&
    abVwapPct >= 50 &&
    nifty15mMomPct >= -0.10 &&
    (de5 == null || b.c >= de5 * 0.985)
  ) {
    return {
      want: 'BUY',
      riskProfile: GAP_RUNNER_RP,
      reason: `${prefix}Gap-Down ${gapPct.toFixed(2)}% reclaimed below PDC ${fmtPx(pdc)} (VWAP ${fmtPx(vw)}, breadth ${abVwapPct.toFixed(0)}%)`,
    };
  }
  if (
    gapPct >= 0.35 && gapPct <= 2.8 &&
    b.c > pdc + 0.2 * atr &&
    b.c < vw &&
    isBearCandle(b, 0.52) &&
    abVwapPct <= 50 &&
    nifty15mMomPct <= 0.10 &&
    (de5 == null || b.c <= de5 * 1.015)
  ) {
    return {
      want: 'SELL',
      riskProfile: GAP_RUNNER_RP,
      reason: `${prefix}Gap-Up +${gapPct.toFixed(2)}% rejected < VWAP ${fmtPx(vw)} above PDC ${fmtPx(pdc)} (breadth ${abVwapPct.toFixed(0)}%)`,
    };
  }
  return null;
}

function evalPdhPdlTrap(ctx, prefix = '') {
  const { b, p, sameDay, vw, de5, pdh, pdl, atr, atrPct, abVwapPct, nifty15mMomPct } = ctx;
  if (!sameDay || b.istTime < '09:30' || b.istTime > '13:00' || pdh == null || pdl == null || vw == null) return null;
  if (atrPct < MIN_ATR_PCT_COST_FLOOR) return null;
  const sweptLo = (p.l < pdl && p.c < pdl) || (p.c >= pdl && b.l < pdl - 0.15 * atr);
  const sweptHi = (p.h > pdh && p.c > pdh) || (p.c <= pdh && b.h > pdh + 0.15 * atr);
  const bearTrap = sweptLo && b.c > pdl && isBullCandle(b, 0.55)
    && abVwapPct >= 50 && nifty15mMomPct >= -0.08 && (de5 == null || b.c >= de5 * 0.985);
  const bullTrap = sweptHi && b.c < pdh && isBearCandle(b, 0.55)
    && abVwapPct <= 50 && nifty15mMomPct <= 0.08 && (de5 == null || b.c <= de5 * 1.015);
  if (bearTrap) {
    return {
      want: 'BUY',
      riskProfile: GAP_RUNNER_RP,
      reason: `${prefix}PDL Liquidity Sweep reclaim > Prev-Day Low ${fmtPx(pdl)} (breadth ${abVwapPct.toFixed(0)}%, Daily EMA5 aligned)`,
    };
  }
  if (bullTrap) {
    return {
      want: 'SELL',
      riskProfile: GAP_RUNNER_RP,
      reason: `${prefix}PDH Liquidity Sweep rejection < Prev-Day High ${fmtPx(pdh)} (breadth ${abVwapPct.toFixed(0)}%, Daily EMA5 aligned)`,
    };
  }
  return null;
}

function evalSwing3dTrap(ctx, prefix = '') {
  const { b, p, sameDay, vw, de5, pdh, pdl, hi3d, lo3d, atr, atrPct, abVwapPct, nifty15mMomPct } = ctx;
  if (!sameDay || b.istTime < '09:30' || b.istTime > '13:00' || hi3d == null || lo3d == null || pdh == null || pdl == null || vw == null) return null;
  if (atrPct < MIN_ATR_PCT_COST_FLOOR) return null;
  const sweptLo = lo3d < pdl - 0.05 && ((p.l < lo3d && p.c < lo3d) || (p.c >= lo3d && b.l < lo3d - 0.15 * atr));
  const sweptHi = hi3d > pdh + 0.05 && ((p.h > hi3d && p.c > hi3d) || (p.c <= hi3d && b.h > hi3d + 0.15 * atr));
  if (sweptLo && b.c > lo3d && isBullCandle(b, 0.55) && abVwapPct >= 50 && nifty15mMomPct >= -0.08 && (de5 == null || b.c >= de5 * 0.985)) {
    return {
      want: 'BUY',
      riskProfile: GAP_RUNNER_RP,
      reason: `${prefix}3D Swing Low Sweep reclaim > ${fmtPx(lo3d)} (breadth ${abVwapPct.toFixed(0)}%, Daily EMA5 aligned)`,
    };
  }
  if (sweptHi && b.c < hi3d && isBearCandle(b, 0.55) && abVwapPct <= 50 && nifty15mMomPct <= 0.08 && (de5 == null || b.c <= de5 * 1.015)) {
    return {
      want: 'SELL',
      riskProfile: GAP_RUNNER_RP,
      reason: `${prefix}3D Swing High Sweep rejection < ${fmtPx(hi3d)} (breadth ${abVwapPct.toFixed(0)}%, Daily EMA5 aligned)`,
    };
  }
  return null;
}

function evalOrbTrap(ctx, prefix = '') {
  const { b, p, sameDay, barNo, vw, de5, atr, atrPct, oHi, oLo, effRvol, hasSlotRvolHist, abVwapPct, nifty15mMomPct, adrUsed } = ctx;
  if (!sameDay || barNo < 4 || b.istTime < '09:35' || b.istTime > '12:30' || oHi == null || oLo == null || vw == null) return null;
  if (atrPct < MIN_ATR_PCT_COST_FLOOR || adrUsed > MAX_ORB_ADR_USED_EXHAUSTION) return null;
  const orbRng = oHi - oLo;
  if (orbRng < 0.35 * atr || orbRng > 6.5 * atr) return null;
  const rvolOk = effRvol >= 1.05 || !hasSlotRvolHist;
  if (!rvolOk) return null;
  const bearTrap = p.l < oLo && p.c < oLo && b.c > oLo && b.c > vw && isBullCandle(b, 0.55)
    && abVwapPct >= 50 && nifty15mMomPct >= -0.08 && (de5 == null || b.c >= de5 * 0.995);
  const bullTrap = p.h > oHi && p.c > oHi && b.c < oHi && b.c < vw && isBearCandle(b, 0.55)
    && abVwapPct <= 50 && nifty15mMomPct <= 0.08 && (de5 == null || b.c <= de5 * 1.005);
  if (bearTrap) {
    return {
      want: 'BUY',
      riskProfile: ORB_RUNNER_RP,
      reason: `${prefix}15m ORB Bear Trap reclaim > ORB Low ${fmtPx(oLo)} & VWAP ${fmtPx(vw)} (RVOL ${effRvol.toFixed(1)}x, breadth ${abVwapPct.toFixed(0)}%)`,
    };
  }
  if (bullTrap) {
    return {
      want: 'SELL',
      riskProfile: ORB_RUNNER_RP,
      reason: `${prefix}15m ORB Bull Trap rejection < ORB High ${fmtPx(oHi)} & VWAP ${fmtPx(vw)} (RVOL ${effRvol.toFixed(1)}x, breadth ${abVwapPct.toFixed(0)}%)`,
    };
  }
  return null;
}

function evalTtmSqueeze(ctx, prefix = '') {
  const { b, sameDay, vw, e9, e21, e200, de5, adx, atr, atrPct, effRvol, hasSlotRvolHist, abVwapPct, adrUsed, bbSqueeze, pBbSqueeze, stD, bar15Trend } = ctx;
  if (!sameDay || b.istTime < '09:45' || b.istTime > '14:15' || (b.istTime >= '11:30' && b.istTime < '12:30')) return null;
  if (vw == null || e9 == null || e21 == null || !pBbSqueeze || bbSqueeze || atrPct < MIN_ATR_PCT_COST_FLOOR) return null;
  const rvolOk = effRvol >= 1.0 || !hasSlotRvolHist;
  if (!rvolOk || adx == null || adx < 12 || adx > 28 || Math.abs(b.c - vw) > 1.75 * atr) return null;
  if (b.c > vw && e9 > e21 && stD === 1 && bar15Trend >= 0 && (e200 == null || b.c > e200) && (de5 == null || b.c >= de5 * 0.995) && abVwapPct >= 52 && adrUsed <= MAX_ADR_USED_EXHAUSTION && isBullCandle(b, 0.55)) {
    return {
      want: 'BUY',
      riskProfile: CLEAN_RUNNER_RP,
      reason: `${prefix}Fresh TTM Squeeze expansion > VWAP ${fmtPx(vw)}, SuperTrend, 15m HTF & EMA200 (RVOL ${effRvol.toFixed(1)}x, ADX ${round2(adx) ?? '—'})`,
    };
  }
  if (b.c < vw && e9 < e21 && stD === -1 && bar15Trend <= 0 && (e200 == null || b.c < e200) && (de5 == null || b.c <= de5 * 1.005) && abVwapPct <= 48 && adrUsed <= MAX_ADR_USED_EXHAUSTION && isBearCandle(b, 0.55)) {
    return {
      want: 'SELL',
      riskProfile: CLEAN_RUNNER_RP,
      reason: `${prefix}Fresh TTM Squeeze breakdown < VWAP ${fmtPx(vw)}, SuperTrend, 15m HTF & EMA200 (RVOL ${effRvol.toFixed(1)}x, ADX ${round2(adx) ?? '—'})`,
    };
  }
  return null;
}

function evalCprBreakout(ctx, prefix = '') {
  const { b, p, sameDay, vw, de5, stD, cprTc, cprBc, cprW, atrPct, effRvol, hasSlotRvolHist, abVwapPct, adrUsed } = ctx;
  if (!sameDay || b.istTime < '09:45' || b.istTime > '13:00' || vw == null || cprTc == null || cprBc == null || cprW == null || cprW > 0.55) return null;
  if (atrPct < MIN_ATR_PCT_COST_FLOOR || (hasSlotRvolHist && effRvol < 1.1)) return null;
  if (b.c > cprTc && p.c <= cprTc && b.c > vw && (de5 == null || b.c > de5) && stD === 1 && abVwapPct >= 56 && adrUsed <= MAX_ADR_USED_EXHAUSTION && isBullCandle(b, 0.55)) {
    return {
      want: 'BUY',
      riskProfile: TREND_RUNNER_RP,
      reason: `${prefix}Tight CPR Breakout > TC ${fmtPx(cprTc)} (width ${cprW.toFixed(2)}%, RVOL ${effRvol.toFixed(1)}x, breadth ${abVwapPct.toFixed(0)}%) above VWAP & Daily EMA5`,
    };
  }
  if (b.c < cprBc && p.c >= cprBc && b.c < vw && (de5 == null || b.c < de5) && stD === -1 && abVwapPct <= 44 && adrUsed <= MAX_ADR_USED_EXHAUSTION && isBearCandle(b, 0.55)) {
    return {
      want: 'SELL',
      riskProfile: TREND_RUNNER_RP,
      reason: `${prefix}Tight CPR Breakdown < BC ${fmtPx(cprBc)} (width ${cprW.toFixed(2)}%, RVOL ${effRvol.toFixed(1)}x, breadth ${abVwapPct.toFixed(0)}%) below VWAP & Daily EMA5`,
    };
  }
  return null;
}

function evalVwapReclaim(ctx, prefix = '') {
  const { b, p, sameDay, vw, pVw, vw3, e9, e200, de5, rsi, atr, atrPct, effRvol, hasSlotRvolHist, abVwapPct } = ctx;
  if (!sameDay || b.istTime < '09:35' || b.istTime > '13:00' || (b.istTime >= '11:30' && b.istTime < '12:30') || vw == null || pVw == null || e9 == null) return null;
  if (atrPct < MIN_ATR_PCT_COST_FLOOR) return null;
  const rvolOk = effRvol >= 1.35 || !hasSlotRvolHist;
  // Require a true pullback turnaround (15m VWAP slope easing/flat against signal rather than chasing an already-sloping 2nd-leg extension)
  if (p.c < pVw && b.c > vw && b.c > e9 && (vw3 == null || vw <= vw3) && isBullCandle(b, 0.52) && (b.c - vw) <= 1.2 * atr && rvolOk && abVwapPct >= 52 && (e200 == null || b.c > e200) && (de5 == null || b.c >= de5) && (rsi == null || (rsi >= 48 && rsi <= 68))) {
    return {
      want: 'BUY',
      riskProfile: VWAP_TRAIL_RP,
      reason: `${prefix}Fresh VWAP Pullback Reclaim > ${fmtPx(vw)} & EMA9/200/DailyEMA5 (RVOL ${effRvol.toFixed(1)}x, breadth ${abVwapPct.toFixed(0)}%, RSI ${round2(rsi) ?? '—'})`,
    };
  }
  if (p.c > pVw && b.c < vw && b.c < e9 && (vw3 == null || vw >= vw3) && isBearCandle(b, 0.52) && (vw - b.c) <= 1.2 * atr && rvolOk && abVwapPct <= 48 && (e200 == null || b.c < e200) && (de5 == null || b.c <= de5) && (rsi == null || (rsi <= 52 && rsi >= 32))) {
    return {
      want: 'SELL',
      riskProfile: VWAP_TRAIL_RP,
      reason: `${prefix}Fresh VWAP Pullback Rejection < ${fmtPx(vw)} & EMA9/200/DailyEMA5 (RVOL ${effRvol.toFixed(1)}x, breadth ${abVwapPct.toFixed(0)}%, RSI ${round2(rsi) ?? '—'})`,
    };
  }
  return null;
}

function evalSuperTrendHtf(ctx, prefix = '') {
  const { b, sameDay, vw, e200, de5, rsi, stD, pStD, stVal, atrPct, effRvol, hasSlotRvolHist, abVwapPct, adrUsed, bar15Trend, nifty15mMomPct } = ctx;
  if (!sameDay || b.istTime < '09:40' || b.istTime > '12:45' || (b.istTime >= '11:15' && b.istTime < '12:30') || stD === 0 || pStD === 0 || stD === pStD || vw == null || stVal == null) return null;
  if (atrPct < MIN_ATR_PCT_COST_FLOOR || adrUsed > MAX_ADR_USED_EXHAUSTION || (hasSlotRvolHist && effRvol < 1.05)) return null;
  if (stD === 1 && abVwapPct >= 52 && nifty15mMomPct >= -0.05 && b.c > b.o && b.c > vw && (e200 == null || b.c > e200) && (de5 == null || b.c >= de5 * 0.995) && bar15Trend >= 0 && (rsi == null || (rsi >= 50 && rsi <= 74))) {
    return {
      want: 'BUY',
      riskProfile: TREND_RUNNER_RP,
      reason: `${prefix}SuperTrend(10,3.5) bull flip > ${fmtPx(stVal)}, VWAP, EMA200 & 15m HTF (RVOL ${effRvol.toFixed(1)}x, breadth ${abVwapPct.toFixed(0)}%)`,
    };
  }
  if (stD === -1 && abVwapPct <= 48 && nifty15mMomPct <= 0.05 && b.c < b.o && b.c < vw && (e200 == null || b.c < e200) && (de5 == null || b.c <= de5 * 1.005) && bar15Trend <= 0 && (rsi == null || (rsi <= 50 && rsi >= 26))) {
    return {
      want: 'SELL',
      riskProfile: TREND_RUNNER_RP,
      reason: `${prefix}SuperTrend(10,3.5) bear flip < ${fmtPx(stVal)}, VWAP, EMA200 & 15m HTF (RVOL ${effRvol.toFixed(1)}x, breadth ${abVwapPct.toFixed(0)}%)`,
    };
  }
  return null;
}

function evalMacdTight(ctx, prefix = '') {
  const { b, sameDay, vw, e200, de5, rsi, atr, atrPct, effRvol, hasSlotRvolHist, adrUsed, ind, i, abVwapPct, dOp, pdc } = ctx;
  const mh = ind.macdHist[i];
  const pMh = ind.macdHist[i - 1];
  if (!sameDay || b.istTime < '09:30' || b.istTime > '12:45' || (b.istTime >= '11:30' && b.istTime < '12:30') || vw == null || mh == null || pMh == null) return null;
  if (atrPct < MIN_ATR_PCT_COST_FLOOR) return null;
  const rvolOk = effRvol >= 1.1 || !hasSlotRvolHist;
  const gapPct = pdc != null && pdc > 0 && dOp != null && dOp > 0 ? ((dOp - pdc) / pdc) * 100 : 0;
  if (pMh <= 0 && mh > 0 && gapPct >= -0.25 && abVwapPct >= 54 && b.c > vw && (b.c - vw) <= 1.4 * atr && (e200 == null || b.c > e200) && (de5 == null || b.c > de5) && rvolOk && adrUsed <= MAX_ADR_USED_EXHAUSTION && isBullCandle(b, 0.55) && (rsi == null || (rsi >= 48 && rsi <= 68))) {
    return {
      want: 'BUY',
      riskProfile: MACD_SL_RP,
      reason: `${prefix}MACD Signal Cross > 0 near VWAP ${fmtPx(vw)}, > EMA200 & Daily EMA5 (RVOL ${effRvol.toFixed(1)}x, Hist +${mh.toFixed(2)})`,
    };
  }
  if (pMh >= 0 && mh < 0 && gapPct <= 0.25 && abVwapPct <= 46 && b.c < vw && (vw - b.c) <= 1.4 * atr && (e200 == null || b.c < e200) && (de5 == null || b.c < de5) && rvolOk && adrUsed <= MAX_ADR_USED_EXHAUSTION && isBearCandle(b, 0.55) && (rsi == null || (rsi <= 52 && rsi >= 32))) {
    return {
      want: 'SELL',
      riskProfile: MACD_SL_RP,
      reason: `${prefix}MACD Signal Cross < 0 near VWAP ${fmtPx(vw)}, < EMA200 & Daily EMA5 (RVOL ${effRvol.toFixed(1)}x, Hist ${mh.toFixed(2)})`,
    };
  }
  return null;
}

function evalBbRangeReversion(ctx, prefix = '') {
  const { b, p, sameDay, barNo, vw, vwapSd, rsi, pRsi, adx, atr, atrPct, cprW, pdh, pdl, abVwapPct, adrUsed, ind, i } = ctx;
  const up = ind.bbUp[i];
  const mid = ind.bbMid[i];
  const lo = ind.bbLo[i];
  const pUp = ind.bbUp[i - 1];
  const pLo = ind.bbLo[i - 1];
  if (!sameDay || barNo < 4 || b.istTime < '09:40' || b.istTime > '14:20' || up == null || mid == null || lo == null || vw == null || rsi == null || pRsi == null) return null;
  if (atrPct < 0.20 || adrUsed > MAX_ADR_USED_EXHAUSTION) return null;
  const bwPct = mid > 0 ? ((up - lo) / mid) * 100 : 0;
  const regimeOk = bwPct >= 0.50 && (adx == null || adx <= 30) && abVwapPct >= 35 && abVwapPct <= 65 && (cprW == null || cprW >= 0.25);
  if (regimeOk) {
    const stretchedLo = (b.l <= lo + 0.3 * atr || (pLo != null && p.l <= pLo + 0.3 * atr)) && (vwapSd == null || b.c <= vw - 1.25 * vwapSd) && (pdl == null || b.c >= pdl * 0.996);
    const stretchedHi = (b.h >= up - 0.3 * atr || (pUp != null && p.h >= pUp - 0.3 * atr)) && (vwapSd == null || b.c >= vw + 1.25 * vwapSd) && (pdh == null || b.c <= pdh * 1.004);
    if (stretchedLo && abVwapPct >= 42 && pRsi < 32 && rsi >= 32 && isBullCandle(b, 0.52)) {
      return {
        want: 'BUY',
        riskProfile: RANGE_REV_RP,
        reason: `${prefix}Range-Regime RSI(${round2(pRsi)}→${round2(rsi)}) bounce off Lower BB & −1.25σ VWAP (ADX ${round2(adx) ?? '—'}, breadth ${abVwapPct.toFixed(0)}%)`,
      };
    }
    if (stretchedHi && abVwapPct <= 58 && pRsi > 68 && rsi <= 68 && isBearCandle(b, 0.52)) {
      return {
        want: 'SELL',
        riskProfile: RANGE_REV_RP,
        reason: `${prefix}Range-Regime RSI(${round2(pRsi)}→${round2(rsi)}) fade off Upper BB & +1.25σ VWAP (ADX ${round2(adx) ?? '—'}, breadth ${abVwapPct.toFixed(0)}%)`,
      };
    }
  }
  // Extreme ±2.05σ VWAP exhaustion snapback on non-runaway tapes (side-aligned breadth >=40% BUY / <=60% SELL)
  if (barNo >= 5 && b.istTime >= '09:45' && b.istTime <= '14:00' && vwapSd != null && (adx == null || adx <= 32) && abVwapPct >= 30 && abVwapPct <= 70) {
    if (b.c <= vw - 2.05 * vwapSd && abVwapPct >= 40 && pRsi < 35 && rsi >= 35 && isBullCandle(b, 0.52)) {
      return {
        want: 'BUY',
        riskProfile: RANGE_REV_RP,
        reason: `${prefix}Extreme −2.05σ VWAP Exhaustion RSI(${round2(pRsi)}→${round2(rsi)}) bounce (ADX ${round2(adx) ?? '—'}, breadth ${abVwapPct.toFixed(0)}%)`,
      };
    }
    if (b.c >= vw + 2.05 * vwapSd && abVwapPct <= 60 && pRsi > 65 && rsi <= 65 && isBearCandle(b, 0.52)) {
      return {
        want: 'SELL',
        riskProfile: RANGE_REV_RP,
        reason: `${prefix}Extreme +2.05σ VWAP Exhaustion RSI(${round2(pRsi)}→${round2(rsi)}) fade (ADX ${round2(adx) ?? '—'}, breadth ${abVwapPct.toFixed(0)}%)`,
      };
    }
  }
  return null;
}

const STRATEGY_EVALUATORS = {
  alpha_consensus(ctx) {
    return (
      evalGapFill(ctx, 'Alpha · ') ||
      evalPdhPdlTrap(ctx, 'Alpha · ') ||
      evalSwing3dTrap(ctx, 'Alpha · ') ||
      evalOrbTrap(ctx, 'Alpha · ') ||
      evalCprBreakout(ctx, 'Alpha · ') ||
      evalTtmSqueeze(ctx, 'Alpha · ') ||
      evalSuperTrendHtf(ctx, 'Alpha · ') ||
      evalVwapReclaim(ctx, 'Alpha · ') ||
      evalMacdTight(ctx, 'Alpha · ') ||
      evalBbRangeReversion(ctx, 'Alpha · ')
    );
  },

  trend_sniper(ctx) {
    return (
      evalPdhPdlTrap(ctx, 'Sniper · ') ||
      evalSwing3dTrap(ctx, 'Sniper · ') ||
      evalOrbTrap(ctx, 'Sniper · ') ||
      evalCprBreakout(ctx, 'Sniper · ') ||
      evalTtmSqueeze(ctx, 'Sniper · ') ||
      evalSuperTrendHtf(ctx, 'Sniper · ') ||
      evalVwapReclaim(ctx, 'Sniper · ') ||
      evalMacdTight(ctx, 'Sniper · ') ||
      evalBbRangeReversion(ctx, 'Sniper · ')
    );
  },

  gap_fill_reversion(ctx) {
    return evalGapFill(ctx, '');
  },

  ttm_squeeze_break(ctx) {
    return evalTtmSqueeze(ctx, '');
  },

  supertrend_rsi(ctx) {
    return evalSuperTrendHtf(ctx, '');
  },

  vwap_ema(ctx) {
    return evalVwapReclaim(ctx, '');
  },

  opening_drive_30m(ctx) {
    return evalCprBreakout(ctx, '');
  },

  orb_15m(ctx) {
    return evalOrbTrap(ctx, '');
  },

  ema_macd_cross(ctx) {
    return evalMacdTight(ctx, '');
  },

  bb_rsi_reversion(ctx) {
    return evalBbRangeReversion(ctx, '');
  },
};

/**
 * Evaluate one of the 10 intraday v5 strategies across the retained multi-day 5-min candle series.
 *
 * Strictly causal execution contract (zero look-ahead bias):
 * - Entries occur on bar `i` close within the strategy's active IST window using strictly causal
 *   multi-day indicators (EMA200, Daily EMA5, CPR, PDH/PDL/PDC, Time-of-Day Slot RVOL, VWAP ±σ)
 *   and optional cross-sectional Nifty 50 breadth (`marketBreadthByTs`).
 * - On bars `k > entryIdx` within the same session, active positions are evaluated for:
 *   1) Hard Stop-Loss / Armed Trailing Stop (ALWAYS checked BEFORE target if both hit in the same bar;
 *      gaps through stop fill conservatively at min(open, stop) for BUY / max(open, stop) for SELL).
 *   2) Limit Take-Profit Target (fills at exact target limit price, never claiming free gap bonus).
 *   3) 15:20 IST Auto-Settlement (10 mins before 15:30 NSE close) at current price irrespective of profit or loss (`CLOSED`).
 *   4) Causal Trailing Stop update AFTER current bar exit checks (applies from bar `k + 1` onward).
 */
export function evaluateIntradayStrategy(
  rawCandles,
  strategyId = DEFAULT_INTRADAY_STRATEGY_ID,
  precomputedIndicators = null,
  marketBreadthByTs = null,
  opts = null
) {
  const strategy = resolveIntradayStrategy(strategyId);
  const rp = RISK_PROFILES[strategy.id] || RISK_PROFILES.vwap_ema;
  const { candles, days } = precomputedIndicators && Array.isArray(rawCandles)
    ? {
        candles: rawCandles,
        days: [...new Set(rawCandles.map((b) => b.istDate).filter(Boolean))].sort().slice(-INTRADAY_MAX_DAYS),
      }
    : pruneCandlesToMaxDays(rawCandles, INTRADAY_MAX_DAYS);

  const ind = precomputedIndicators || computeIntradayIndicators(candles);
  const hasSlotRvolHist = days.length >= 4;
  const dayIndexByDate = new Map(days.map((d, idx) => [d, idx]));
  const signals = [];
  const trades = [];

  const evalRule = STRATEGY_EVALUATORS[strategy.id];
  const nowDate = opts?.nowDate instanceof Date && !Number.isNaN(opts.nowDate.getTime()) ? opts.nowDate : null;
  const confirmedBarsOnly = Boolean(opts?.confirmedBarsOnly && nowDate);
  const nowSec = nowDate ? Math.floor(nowDate.getTime() / 1000) : null;

  let curDay = '';
  let pos = null;
  let daySignalCount = 0;

  const closeOpenPos = (exitPrice, exitBar, exitIdx, statusCode, closeTag = '', exitTimeOverride = '') => {
    if (!pos) return;
    const exPx = round2(exitPrice);
    const pnlPct = calcIntradayPnlPct(pos.side, pos.price, exPx);
    const exitTimeIst = exitTimeOverride || exitBar.istTime;
    const exitReason = formatIntradayExitReason(statusCode, exPx, exitTimeIst, pnlPct, closeTag);
    pos.sigObj.status = statusCode;
    pos.sigObj.exitPrice = exPx;
    pos.sigObj.exitIdx = exitIdx;
    pos.sigObj.exitTs = exitBar.ts;
    pos.sigObj.exitTimeIst = exitTimeIst;
    pos.sigObj.pnlPct = pnlPct;
    pos.sigObj.trailActivated = pos.trailActive;
    pos.sigObj.exitReason = exitReason;

    trades.push({
      side: pos.side,
      entryIdx: pos.idx,
      exitIdx,
      entryPrice: pos.price,
      exitPrice: exPx,
      entryTime: `${pos.istDate} ${pos.istTime}`,
      exitTime: `${exitBar.istDate} ${exitTimeIst}`,
      exitType: statusCode,
      exitReason,
      pnlPct,
    });
    pos = null;
  };

  for (let i = 1; i < candles.length; i += 1) {
    const b = candles[i];
    const p = candles[i - 1];
    const sameDay = b.istDate === p.istDate;

    // Intraday square-off at session rollover (never carry overnight positions)
    if (b.istDate !== curDay) {
      if (pos) closeOpenPos(p.c, p, i - 1, 'CLOSED');
      curDay = b.istDate;
      pos = null;
      daySignalCount = 0;
    }

    // 1. Strictly causal bar-by-bar risk & exit execution on active position
    if (pos) {
      const posRp = pos.riskProfile || rp;
      const isBuy = pos.side === 'BUY';
      const activeSl = pos.trailSl != null
        ? (isBuy ? Math.max(pos.stopLoss, pos.trailSl) : Math.min(pos.stopLoss, pos.trailSl))
        : pos.stopLoss;

      // Auto-settle any still-open trade at 15:20 IST (10 mins before 15:30 NSE close) at the 15:20 open price
      // BEFORE evaluating post-15:20 intra-bar high/low so live 15:20 clock auto-settlement and bar replay always agree.
      if (b.istTime >= MIS_SQUARE_OFF_HHMM) {
        closeOpenPos(b.o, b, i, 'CLOSED', 'AUTO_SETTLE_1520');
      } else {
        // Conservative ordering: Stop-Loss / Trailing Stop ALWAYS checked BEFORE Take-Profit if both fall in bar [l, h]
        const slHit = isBuy ? b.l <= activeSl : b.h >= activeSl;
        const tgtHit = isBuy ? b.h >= pos.target : b.l <= pos.target;

        if (slHit) {
          const fill = isBuy ? Math.min(b.o, activeSl) : Math.max(b.o, activeSl);
          closeOpenPos(fill, b, i, pos.trailActive ? 'TRAIL' : 'STOP');
        } else if (tgtHit) {
          closeOpenPos(pos.target, b, i, 'TARGET');
        } else {
          if (isBuy) {
            if (b.h > pos.peak) pos.peak = b.h;
          } else if (b.l < pos.peak) {
            pos.peak = b.l;
          }
          // Causal breakeven-plus-charges lock (armed on bar k close -> active strictly from bar k + 1)
          if (posRp.beActPct != null) {
            const beAct = Math.max((posRp.beActAtr || 0) * pos.entryAtr, pos.price * (posRp.beActPct / 100));
            const fav = isBuy ? (pos.peak - pos.price) : (pos.price - pos.peak);
            if (fav >= beAct) {
              if (isBuy) {
                const cand = Math.min(pos.price * 1.001, b.c);
                if (cand >= pos.price * 1.0005) {
                  pos.trailActive = true;
                  pos.trailSl = pos.trailSl == null ? cand : Math.max(pos.trailSl, cand);
                }
              } else {
                const cand = Math.max(pos.price * 0.999, b.c);
                if (cand <= pos.price * 0.9995) {
                  pos.trailActive = true;
                  pos.trailSl = pos.trailSl == null ? cand : Math.min(pos.trailSl, cand);
                }
              }
            }
          }
          // Causal ATR trailing stop (armed on bar k close -> active strictly from bar k + 1)
          if (posRp.trailActAtr != null) {
            const rawBarAtr = ind.atr14[i] ?? ind.atr10[i];
            const barAtr = rawBarAtr != null && rawBarAtr > 0 ? rawBarAtr : Math.max(b.c * 0.004, 0.05);
            const actDist = Math.max(posRp.trailActAtr * pos.entryAtr, pos.price * ((posRp.trailActMinPct ?? 0.55) / 100));
            const trailDist = Math.max(posRp.trailDistAtr * barAtr, pos.price * ((posRp.trailDistMinPct ?? 0.35) / 100));
            if (isBuy) {
              if (pos.peak - pos.price >= actDist) {
                const rawCand = Math.max(pos.price * 1.001, pos.peak - trailDist);
                const cand = Math.min(rawCand, b.c);
                if (cand >= pos.price * 1.001) {
                  pos.trailActive = true;
                  pos.trailSl = pos.trailSl == null ? cand : Math.max(pos.trailSl, cand);
                }
              }
            } else if (pos.price - pos.peak >= actDist) {
              const rawCand = Math.min(pos.price * 0.999, pos.peak + trailDist);
              const cand = Math.max(rawCand, b.c);
              if (cand <= pos.price * 0.999) {
                pos.trailActive = true;
                pos.trailSl = pos.trailSl == null ? cand : Math.min(pos.trailSl, cand);
              }
            }
          }
        }
      }
    }

    // Avoid opening-bell 09:15 auction noise (< 09:20 IST), late-session square-off chop (>= 14:45 IST),
    // and over-trading beyond strategy's per-session signal cap.
    if (b.istTime < '09:20' || b.istTime >= '14:45') continue;
    if (daySignalCount >= rp.maxPerDay) continue;
    // In confirmed-bars-only mode, never fire new entries or reversals on a still-forming 5m candle
    // so Scanner, Chart markers, and Trade Book stay 1:1 (open confirmed positions still track live exits & MTM above).
    if (confirmedBarsOnly && Number.isFinite(b.ts) && (b.ts + INTRADAY_BAR_SEC) > nowSec) continue;

    const vw = ind.vwap[i];
    const pVw = sameDay ? ind.vwap[i - 1] : null;
    const vw3 = i >= 3 && candles[i - 3].istDate === b.istDate ? ind.vwap[i - 3] : null;
    const vwapSd = ind.vwapStd ? ind.vwapStd[i] : null;
    const e9 = ind.ema9[i];
    const e21 = ind.ema21[i];
    const e50 = ind.ema50[i];
    const e200 = ind.ema200 ? ind.ema200[i] : null;
    const de5 = ind.dailyEma5 ? ind.dailyEma5[i] : null;
    const cprTc = ind.cprTc ? ind.cprTc[i] : null;
    const cprBc = ind.cprBc ? ind.cprBc[i] : null;
    const cprW = ind.cprWidthPct ? ind.cprWidthPct[i] : null;
    const rsi = ind.rsi14[i];
    const pRsi = ind.rsi14[i - 1];
    const adx = ind.adx14 ? ind.adx14[i] : null;
    const rawAtr = ind.atr14[i] ?? ind.atr10[i];
    const atr = rawAtr != null && rawAtr > 0 ? rawAtr : Math.max(b.c * 0.004, 0.05);
    const atrPct = b.c > 0 ? (atr / b.c) * 100 : 0;
    const volAvg = optNum(ind.volSma20[i]) ?? 0;
    const volRatio = volAvg > 0 ? b.v / volAvg : 1;
    const slotRvol = ind.slotRvol ? (optNum(ind.slotRvol[i]) ?? 1) : 1;
    const sessionDayIdx = dayIndexByDate.get(b.istDate) ?? 0;
    const effRvol = sessionDayIdx >= 3 ? slotRvol : volRatio;
    const barNo = ind.sessionBarIdx[i];
    const pdh = ind.prevDayHigh ? ind.prevDayHigh[i] : null;
    const pdl = ind.prevDayLow ? ind.prevDayLow[i] : null;
    const pdc = ind.prevDayClose ? ind.prevDayClose[i] : null;
    const hi3d = ind.prev3dHigh ? ind.prev3dHigh[i] : null;
    const lo3d = ind.prev3dLow ? ind.prev3dLow[i] : null;
    const dOp = ind.dayOpen ? ind.dayOpen[i] : null;
    const oHi = ind.orbHigh[i];
    const oLo = ind.orbLow[i];
    const stD = ind.stDir[i];
    const pStD = ind.stDir[i - 1];
    const stVal = ind.stLine[i];
    const adrUsed = ind.adrUsed && Number.isFinite(ind.adrUsed[i]) ? ind.adrUsed[i] : 0.5;
    const bar15Trend = ind.bar15Trend ? (ind.bar15Trend[i] || 0) : 0;
    const bbSqueeze = ind.bbSqueeze ? Boolean(ind.bbSqueeze[i]) : false;
    const pBbSqueeze = sameDay && ind.bbSqueeze ? Boolean(ind.bbSqueeze[i - 1]) : false;
    const brRec = marketBreadthByTs && typeof marketBreadthByTs.get === 'function' ? marketBreadthByTs.get(b.ts) : null;
    const abVwapPct = brRec && Number.isFinite(brRec.aboveVwapPct) ? brRec.aboveVwapPct : 50;
    const niftyGapPct = brRec && Number.isFinite(brRec.niftyGapPct) ? brRec.niftyGapPct : 0;
    const nifty15mMomPct = brRec && Number.isFinite(brRec.nifty15mMomPct) ? brRec.nifty15mMomPct : 0;

    const evalHit = evalRule
      ? evalRule({
          b, p, sameDay, barNo, vw, pVw, vw3, vwapSd, e9, e21, e50, e200, de5,
          cprTc, cprBc, cprW, rsi, pRsi, adx, atr, atrPct, volRatio, slotRvol, effRvol, hasSlotRvolHist,
          pdh, pdl, pdc, hi3d, lo3d, dOp, oHi, oLo, stD, pStD, stVal, adrUsed, bar15Trend, bbSqueeze, pBbSqueeze,
          abVwapPct, niftyGapPct, nifty15mMomPct, ind, i,
        })
      : null;
    const want = evalHit?.want || null;
    const reason = evalHit?.reason || '';
    const customSl = evalHit?.customSl ?? null;
    const customTgt = evalHit?.customTgt ?? null;
    const activeRp = evalHit?.riskProfile || rp;

    if (want && pos?.side !== want) {
      const isReversal = Boolean(pos && pos.side !== want);
      if (isReversal && (!activeRp.allowReversal || (i - pos.idx) < MIN_REVERSAL_COOLDOWN_BARS)) continue;
      if (isReversal) {
        closeOpenPos(b.c, b, i, 'REVERSED');
      }
      const { stopLoss, target } = buildLevels(want, b.c, atr, customSl, customTgt, activeRp);
      const sigObj = {
        idx: i,
        ts: b.ts,
        istDate: b.istDate,
        istTime: b.istTime,
        signal: want,
        isReversal,
        price: b.c,
        stopLoss,
        target,
        atr: round2(atr),
        adx: round2(adx),
        vwap: round2(vw),
        rsi: round2(rsi),
        reason: isReversal ? `Reversal · ${reason}` : reason,
        status: 'OPEN',
        exitPrice: null,
        exitIdx: null,
        exitTs: null,
        exitTimeIst: '',
        pnlPct: null,
        trailActivated: false,
      };
      signals.push(sigObj);
      daySignalCount += 1;
      pos = {
        sigObj,
        side: want,
        price: b.c,
        stopLoss,
        target,
        trailSl: null,
        trailActive: false,
        peak: b.c,
        entryAtr: atr,
        riskProfile: activeRp,
        idx: i,
        ts: b.ts,
        istDate: b.istDate,
        istTime: b.istTime,
      };
    }
  }

  // Auto-settle any still-open trade when wall-clock IST has reached 15:20 (10 mins before 15:30 close)
  // or moved past the candle's trading date; otherwise mark-to-market the active OPEN leg cleanly.
  const lastIdx = candles.length - 1;
  const lastBar = lastIdx >= 0 ? candles[lastIdx] : null;
  let openMtmPct = null;
  if (pos && lastBar) {
    const nowParts = nowDate ? getIstDateAndHhmm(nowDate) : null;
    const shouldClockAutoSettle = Boolean(
      nowParts &&
      (lastBar.istDate < nowParts.day || (lastBar.istDate === nowParts.day && nowParts.hhmm >= MIS_SQUARE_OFF_HHMM))
    );
    if (shouldClockAutoSettle) {
      const isSameDayClock = lastBar.istDate === nowParts.day;
      const settleTime = isSameDayClock
        ? (nowParts.hhmm > INTRADAY_CLOSE_TICK_HHMM ? MIS_SQUARE_OFF_HHMM : nowParts.hhmm)
        : lastBar.istTime;
      const closeTag = isSameDayClock || settleTime >= MIS_SQUARE_OFF_HHMM ? 'AUTO_SETTLE_1520' : '';
      closeOpenPos(lastBar.c, lastBar, lastIdx, 'CLOSED', closeTag, settleTime);
    } else {
      openMtmPct = calcIntradayPnlPct(pos.side, pos.price, lastBar.c);
      pos.sigObj.status = 'OPEN';
      pos.sigObj.exitPrice = round2(lastBar.c);
      pos.sigObj.exitIdx = lastIdx;
      pos.sigObj.exitTs = lastBar.ts;
      pos.sigObj.exitTimeIst = lastBar.istTime;
      pos.sigObj.pnlPct = openMtmPct;
      pos.sigObj.trailActivated = pos.trailActive;
      pos.sigObj.exitReason = `Open · Auto-settles at ${MIS_SQUARE_OFF_HHMM} IST (10m pre-close) if Target/SL not hit`;
    }
  }

  const allEvalTrades = [
    ...trades,
    ...(pos && lastBar
      ? [{
          side: pos.side,
          entryIdx: pos.idx,
          exitIdx: lastIdx,
          entryPrice: pos.price,
          exitPrice: round2(lastBar.c),
          entryTime: `${pos.istDate} ${pos.istTime}`,
          exitTime: `${lastBar.istDate} ${lastBar.istTime}`,
          exitType: 'OPEN',
          pnlPct: openMtmPct ?? 0,
        }]
      : []),
  ];

  const wins = allEvalTrades.filter((t) => t.pnlPct > 0).length;
  const grossProfitPct = Number(allEvalTrades.reduce((a, t) => a + (t.pnlPct > 0 ? t.pnlPct : 0), 0).toFixed(2));
  const grossLossPct = Number(allEvalTrades.reduce((a, t) => a + (t.pnlPct < 0 ? Math.abs(t.pnlPct) : 0), 0).toFixed(2));
  const profitFactor = grossLossPct > 0
    ? Number((grossProfitPct / grossLossPct).toFixed(2))
    : (grossProfitPct > 0 ? 99 : null);
  const rawPnlSum = allEvalTrades.reduce((a, t) => a + t.pnlPct, 0);
  const netPnlPct = Number(rawPnlSum.toFixed(2)) || 0;
  const bestTradePct = allEvalTrades.length ? Math.max(...allEvalTrades.map((t) => t.pnlPct)) : null;
  const worstTradePct = allEvalTrades.length ? Math.min(...allEvalTrades.map((t) => t.pnlPct)) : null;
  const targetHits = allEvalTrades.filter((t) => t.exitType === 'TARGET').length;
  const trailHits = allEvalTrades.filter((t) => t.exitType === 'TRAIL').length;
  const stopHits = allEvalTrades.filter((t) => t.exitType === 'STOP').length;
  const autoSettledHits = allEvalTrades.filter((t) => t.exitType === 'CLOSED').length;

  const latestDay = days.length ? days[days.length - 1] : '';
  // Respect the 08:30 IST morning reset boundary whenever wall-clock nowDate is supplied so prior-day
  // signals never bleed into Today's scanner menu, BUY/SELL bias counts, or Today filter before NSE open.
  const sessionCutoffDay = nowDate ? getPurgeCutoffDate(nowDate).cutoffExclusive : latestDay;
  const activeSessionDay = latestDay && latestDay >= sessionCutoffDay ? latestDay : '';
  const todaySignals = activeSessionDay ? signals.filter((s) => s.istDate === activeSessionDay) : [];
  const latestSignal = signals.length ? signals[signals.length - 1] : null;
  const latestTodaySignal = todaySignals.length ? todaySignals[todaySignals.length - 1] : null;
  const sessionBias = pos ? pos.side : (latestTodaySignal ? latestTodaySignal.signal : 'FLAT');

  const latestSnapshot = lastBar
    ? {
        ts: lastBar.ts,
        istDate: lastBar.istDate,
        istTime: lastBar.istTime,
        open: lastBar.o,
        high: lastBar.h,
        low: lastBar.l,
        close: lastBar.c,
        volume: lastBar.v,
        vwap: round2(ind.vwap[lastIdx]),
        ema9: round2(ind.ema9[lastIdx]),
        ema21: round2(ind.ema21[lastIdx]),
        ema200: ind.ema200 ? round2(ind.ema200[lastIdx]) : null,
        dailyEma5: ind.dailyEma5 ? round2(ind.dailyEma5[lastIdx]) : null,
        cprTc: ind.cprTc ? round2(ind.cprTc[lastIdx]) : null,
        cprBc: ind.cprBc ? round2(ind.cprBc[lastIdx]) : null,
        cprWidthPct: ind.cprWidthPct ? round2(ind.cprWidthPct[lastIdx]) : null,
        adr5Pct: ind.adr5Pct ? round2(ind.adr5Pct[lastIdx]) : null,
        slotRvol: ind.slotRvol ? round2(ind.slotRvol[lastIdx]) : null,
        rsi14: round2(ind.rsi14[lastIdx]),
        adx14: ind.adx14 ? round2(ind.adx14[lastIdx]) : null,
        atr14: round2(ind.atr14[lastIdx] ?? ind.atr10[lastIdx]),
        stLine: round2(ind.stLine[lastIdx]),
        stDir: ind.stDir[lastIdx] || 0,
        orbHigh: round2(ind.orbHigh[lastIdx]),
        orbLow: round2(ind.orbLow[lastIdx]),
        bbUp: round2(ind.bbUp[lastIdx]),
        bbMid: round2(ind.bbMid[lastIdx]),
        bbLo: round2(ind.bbLo[lastIdx]),
        prevDayClose: ind.prevDayClose ? round2(ind.prevDayClose[lastIdx]) : null,
      }
    : null;

  return {
    strategy,
    days,
    indicators: ind,
    signals,
    trades: allEvalTrades,
    todaySignals,
    latestSignal,
    latestTodaySignal,
    activePosition: pos ? pos.side : 'FLAT',
    sessionBias,
    activeEntry: pos
      ? {
          side: pos.side,
          price: pos.price,
          stopLoss: pos.stopLoss,
          target: pos.target,
          trailStop: pos.trailSl != null ? round2(pos.trailSl) : null,
          istDate: pos.istDate,
          istTime: pos.istTime,
          mtmPct: openMtmPct,
        }
      : null,
    latestSnapshot,
    stats: {
      totalSignals: signals.length,
      todayCount: todaySignals.length,
      buyCount: signals.filter((s) => s.signal === 'BUY').length,
      sellCount: signals.filter((s) => s.signal === 'SELL').length,
      reversalCount: signals.filter((s) => s.isReversal).length,
      completedTrades: allEvalTrades.length,
      wins,
      winRatePct: allEvalTrades.length ? Number(((wins / allEvalTrades.length) * 100).toFixed(1)) : null,
      grossProfitPct,
      grossLossPct,
      profitFactor,
      netPnlPct,
      avgPnlPct: allEvalTrades.length ? (Number((rawPnlSum / allEvalTrades.length).toFixed(2)) || 0) : null,
      bestTradePct,
      worstTradePct,
      targetHits,
      trailHits,
      stopHits,
      autoSettledHits,
    },
  };
}

/**
 * Convert strategy signals for a given `targetIstDate` into persistent Trade Book entries,
 * preserving exact causal execution outcomes (TARGET, TRAIL, STOP, REVERSED, CLOSED, OPEN)
 * scoped strictly to `targetIstDate`.
 */
export function buildTradeBookEntriesForDay(
  symbol,
  candles,
  strategyId,
  targetIstDate,
  precomputedIndicators = null,
  precomputedEval = null,
  marketBreadthByTs = null,
  opts = null
) {
  if (!symbol || !targetIstDate || !Array.isArray(candles) || !candles.length) return [];
  const evalRes = precomputedEval || evaluateIntradayStrategy(candles, strategyId, precomputedIndicators, marketBreadthByTs, opts);
  let daySigs = evalRes.signals.filter((s) => s.istDate === targetIstDate);
  if (opts?.confirmedBarsOnly) {
    const refNow = opts.nowDate instanceof Date && !Number.isNaN(opts.nowDate.getTime())
      ? opts.nowDate
      : new Date();
    const nowSec = Math.floor(refNow.getTime() / 1000);
    // Only log signals whose 5-minute candle has fully closed (prevents mid-bar forming repaints)
    daySigs = daySigs.filter((s) => Number.isFinite(s.ts) && (s.ts + INTRADAY_BAR_SEC) <= nowSec);
  }
  if (!daySigs.length) return [];

  const dayBars = candles.filter((b) => b && b.istDate === targetIstDate);
  const lastDayBar = dayBars.length ? dayBars[dayBars.length - 1] : null;
  const latestOverallDay = evalRes.days.length ? evalRes.days[evalRes.days.length - 1] : targetIstDate;
  const isHistoricalDay = targetIstDate < latestOverallDay;
  const strategy = evalRes.strategy;

  return daySigs.map((sig) => {
    let status = sig.status === 'REVERSAL' ? 'REVERSED' : (sig.status || 'OPEN');
    if (status === 'OPEN' && isHistoricalDay) status = 'CLOSED';
    if (!isValidIntradayTradeStatus(status)) status = 'OPEN';

    const refExit = sig.exitPrice != null
      ? sig.exitPrice
      : (lastDayBar && lastDayBar.c > 0 ? lastDayBar.c : sig.price);
    const pnlPct = sig.pnlPct != null
      ? (sig.pnlPct || 0)
      : calcIntradayPnlPct(sig.signal, sig.price, refExit);

    return {
      tradeDate: targetIstDate,
      symbol,
      strategyId: strategy.id,
      strategyName: strategy.name,
      signal: sig.signal,
      isReversal: sig.isReversal,
      candleTs: sig.ts,
      candleTimeIst: sig.istTime,
      price: sig.price,
      stopLoss: sig.stopLoss,
      target: sig.target,
      reason: sig.reason,
      status,
      exitPrice: round2(refExit),
      exitTs: sig.exitTs ?? (lastDayBar?.ts ?? sig.ts),
      exitTimeIst: sig.exitTimeIst || (lastDayBar?.istTime ?? sig.istTime),
      pnlPct,
    };
  });
}
