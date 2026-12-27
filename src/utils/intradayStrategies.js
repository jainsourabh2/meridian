import {
  DEFAULT_INTRADAY_STRATEGY_ID,
  INTRADAY_BAR_SEC,
  INTRADAY_CLOSE_TICK_HHMM,
  INTRADAY_FIRST_BAR_HHMM,
  INTRADAY_LAST_BAR_HHMM,
  INTRADAY_MAX_DAYS,
  INTRADAY_PULL_INTERVAL_MIN,
  INTRADAY_PULL_INTERVAL_MS,
  INTRADAY_PURGE_HHMM,
  INTRADAY_STRATEGY_VERSION,
  INTRADAY_TRADE_STATUSES,
  computeTradeBookStats,
  isTradeTargetMet,
  isValidIntradayTradeStatus,
} from './intradayConstants.js';
import {
  computeIntradayIndicators,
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
  INTRADAY_BAR_SEC,
  INTRADAY_CLOSE_TICK_HHMM,
  INTRADAY_FIRST_BAR_HHMM,
  INTRADAY_LAST_BAR_HHMM,
  INTRADAY_MAX_DAYS,
  INTRADAY_PULL_INTERVAL_MIN,
  INTRADAY_PULL_INTERVAL_MS,
  INTRADAY_PURGE_HHMM,
  INTRADAY_STRATEGY_VERSION,
  INTRADAY_TRADE_STATUSES,
  computeIntradayIndicators,
  computeTradeBookStats,
  formatIstParts,
  getIstDateAndHhmm,
  getPurgeCutoffDate,
  isTradeTargetMet,
  isValidIntradayTradeStatus,
  pruneCandlesToMaxDays,
  shouldPurgeTradeDate,
};

const MIN_REVERSAL_COOLDOWN_BARS = 8; // 40 min minimum hold before opposite-side reversal
const MAX_SIGNALS_PER_SESSION = 2; // Cap signals per stock per session to eliminate midday chop
const MIS_SQUARE_OFF_HHMM = '15:15'; // Match NSE Indian broker MIS intraday auto-square-off

export const INTRADAY_STRATEGIES = [
  {
    id: 'alpha_consensus',
    name: 'Institutional Alpha Consensus',
    shortName: 'Alpha Consensus',
    category: 'Multi-Factor',
    badge: 'Top Edge',
    overlays: ['vwap', 'ema9', 'ema21', 'supertrend', 'pdc'],
    summary: 'Zero flip-flop A+ composite engine selecting the single highest-edge setup per stock/day across Opening Gap-Fill, 30m Opening Drive, and SuperTrend + VWAP + DI Trend Confluence.',
    buyRule: '1/day A+: Gap-Down (<= -0.35%) reclaim toward PDC, OR 30m Opening Drive (>= +0.50%) > ORB/VWAP/ST, OR SuperTrend/EMA(9/21)+DI+VWAP trend confluence (ex-lunch) with ATR trailing lock.',
    sellRule: '1/day A+: Gap-Up (>= +0.35%) fade toward PDC, OR 30m Opening Drive (<= -0.50%) < ORB/VWAP/ST, OR SuperTrend/EMA(9/21)+DI+VWAP breakdown (ex-lunch) with ATR trailing lock.',
  },
  {
    id: 'gap_fill_reversion',
    name: 'Opening Gap-Fill Mean Reversion',
    shortName: 'Gap-Fill',
    category: 'Gap Reversion',
    badge: 'High WR',
    overlays: ['pdc', 'vwap'],
    summary: 'Institutional overnight imbalance fade (09:30–10:15 IST) capturing 0.35%–3.5% opening gaps that reject early and revert toward & through Previous Day Close (PDC).',
    buyRule: '09:30–10:15 IST: Gap-Down (-0.35% to -3.5% vs PDC) with bullish bar or VWAP reclaim while still below PDC; 1/day, volatility SL + trailing target beyond PDC.',
    sellRule: '09:30–10:15 IST: Gap-Up (+0.35% to +3.5% vs PDC) with bearish bar or VWAP rejection while still above PDC; 1/day, volatility SL + trailing target beyond PDC.',
  },
  {
    id: 'opening_drive_30m',
    name: '30-Min Opening Drive Momentum',
    shortName: 'Open Drive 30m',
    category: 'Opening Drive',
    overlays: ['orb', 'vwap', 'supertrend'],
    summary: 'Institutional first-30m order-flow continuation (09:45–10:30 IST) riding sustained directional drives (>= 0.45%) aligned with ORB 15m, Session VWAP, SuperTrend, and EMA(9/21).',
    buyRule: '09:45–10:30 IST: Drive +0.45% to +2.2% vs Open, bullish close > ORB High & VWAP, SuperTrend Bullish, EMA(9) > EMA(21), RSI 54–74 (1/day, trailing profit lock).',
    sellRule: '09:45–10:30 IST: Drive -0.45% to -2.2% vs Open, bearish close < ORB Low & VWAP, SuperTrend Bearish, EMA(9) < EMA(21), RSI 26–46 (1/day, trailing profit lock).',
  },
  {
    id: 'supertrend_rsi',
    name: 'SuperTrend (10,3.5) + VWAP Regime',
    shortName: 'SuperTrend',
    category: 'Volatility Trend',
    overlays: ['supertrend', 'vwap'],
    summary: 'Early ATR-adaptive SuperTrend(10,3.5) regime flips aligned with Session VWAP and momentum bands, skipping NSE lunch chop (11:00–12:15 IST) with volatility SL & trailing lock.',
    buyRule: '09:30–11:00 & 12:15–14:45 IST: SuperTrend(10,3.5) flips Bullish with green close near/above VWAP, RSI 48–74, noise-calibrated SL & trailing stop.',
    sellRule: '09:30–11:00 & 12:15–14:45 IST: SuperTrend(10,3.5) flips Bearish with red close near/below VWAP, RSI 26–52, noise-calibrated SL & trailing stop.',
  },
  {
    id: 'ema_macd_cross',
    name: 'EMA(9/21/50) + MACD Zero-Cross Impulse',
    shortName: 'EMA + MACD',
    category: 'Momentum Cross',
    overlays: ['ema9', 'ema21', 'vwap'],
    summary: 'High-conviction momentum impulse combining MACD(12,26,9) zero-line / histogram acceleration with EMA(9/21/50) stack, rising VWAP, ADX >= 18, and +DI/-DI directional alignment.',
    buyRule: 'Ex-lunch (11:15–12:45): MACD > 0 cross or EMA(9/21) cross with rising Hist > 0, close > VWAP & EMA(50), ADX >= 18, +DI > -DI, RSI 51–72, not extended > 3.4 ATR.',
    sellRule: 'Ex-lunch (11:15–12:45): MACD < 0 cross or EMA(9/21) cross with falling Hist < 0, close < VWAP & EMA(50), ADX >= 18, -DI > +DI, RSI 28–49, not extended > 3.4 ATR.',
  },
  {
    id: 'vwap_ema',
    name: 'VWAP + EMA(9/21/50) Trend Flow',
    shortName: 'VWAP + EMA',
    category: 'Trend & Flow',
    overlays: ['vwap', 'ema9', 'ema21'],
    summary: 'Anti-whipsaw institutional trend filter aligning EMA(9/21) crosses with sloping Session VWAP, EMA(50), ADX >= 18, +DI/-DI alignment, VWAP proximity guard, and trailing stop.',
    buyRule: 'Ex-lunch (11:15–12:45): Bullish close > sloping VWAP & EMA(50) (<= 3.4 ATR dist) on EMA(9/21) cross up, ADX >= 18, +DI > -DI, RSI 51–72.',
    sellRule: 'Ex-lunch (11:15–12:45): Bearish close < sloping VWAP & EMA(50) (<= 3.4 ATR dist) on EMA(9/21) cross down, ADX >= 18, -DI > +DI, RSI 28–49.',
  },
  {
    id: 'orb_15m',
    name: '15-Min Morning ORB Breakout',
    shortName: 'ORB 15m',
    category: 'Morning ORB',
    overlays: ['orb', 'vwap'],
    summary: 'Focused morning NSE breakout (09:30–11:00 IST only — eliminates midday fakeouts) beyond 15m ORB + ATR buffer, confirmed by VWAP, EMA(9/21), ADX >= 17, and volume.',
    buyRule: '09:30–11:00 IST: Bullish close > ORB High + 0.10×ATR, > VWAP, EMA(9) > EMA(21), ADX >= 17, vol >= 1.05x, RSI 52–74 with volatility SL & trail.',
    sellRule: '09:30–11:00 IST: Bearish close < ORB Low − 0.10×ATR, < VWAP, EMA(9) < EMA(21), ADX >= 17, vol >= 1.05x, RSI 26–48 with volatility SL & trail.',
  },
  {
    id: 'bb_rsi_reversion',
    name: 'Bollinger (20,2) + RSI(14) Hook Reversion',
    shortName: 'BB + RSI',
    category: 'Mean Reversion',
    overlays: ['bb'],
    summary: 'Knife-proof counter-trend reversion waiting for RSI(14) to cross back from <30 / >70 exhaustion at Bollinger(20,2) extremes with hard tail-risk stop (ADX <= 38).',
    buyRule: '09:30–14:45 IST: RSI(14) crosses up through 30 near Lower BB(20,2) (width >= 0.34%, ADX <= 38) with strong bullish close & volatility SL.',
    sellRule: '09:30–14:45 IST: RSI(14) crosses down through 70 near Upper BB(20,2) (width >= 0.34%, ADX <= 38) with strong bearish close & volatility SL.',
  },
];

const STRATEGY_MAP = new Map(INTRADAY_STRATEGIES.map((s) => [s.id, s]));

export function isValidIntradayStrategy(id) {
  return typeof id === 'string' && STRATEGY_MAP.has(id);
}

export function resolveIntradayStrategy(id) {
  return (typeof id === 'string' && STRATEGY_MAP.get(id)) || STRATEGY_MAP.get(DEFAULT_INTRADAY_STRATEGY_ID) || INTRADAY_STRATEGIES[0];
}

const RISK_PROFILES = {
  alpha_consensus: { maxPerDay: 1, allowReversal: false, slAtr: 5.0, minSlPct: 0.90, tgtAtr: 8.2, minTgtPct: 1.55, trailActAtr: 4.5, trailDistAtr: 2.8 },
  gap_fill_reversion: { maxPerDay: 1, allowReversal: false, slAtr: 5.0, minSlPct: 1.00, tgtAtr: 8.0, minTgtPct: 1.60, trailActAtr: 4.5, trailDistAtr: 2.8 },
  opening_drive_30m: { maxPerDay: 1, allowReversal: false, slAtr: 5.0, minSlPct: 0.85, tgtAtr: 8.5, minTgtPct: 1.60, trailActAtr: 4.5, trailDistAtr: 2.8 },
  supertrend_rsi: { maxPerDay: MAX_SIGNALS_PER_SESSION, allowReversal: true, slAtr: 5.0, minSlPct: 0.85, tgtAtr: 8.5, minTgtPct: 1.50, trailActAtr: 4.5, trailDistAtr: 2.8 },
  ema_macd_cross: { maxPerDay: MAX_SIGNALS_PER_SESSION, allowReversal: true, slAtr: 5.0, minSlPct: 0.85, tgtAtr: 8.0, minTgtPct: 1.50, trailActAtr: 4.5, trailDistAtr: 2.8 },
  vwap_ema: { maxPerDay: MAX_SIGNALS_PER_SESSION, allowReversal: true, slAtr: 5.0, minSlPct: 0.85, tgtAtr: 8.0, minTgtPct: 1.50, trailActAtr: 4.5, trailDistAtr: 2.8 },
  orb_15m: { maxPerDay: MAX_SIGNALS_PER_SESSION, allowReversal: true, slAtr: 5.0, minSlPct: 0.85, tgtAtr: 8.5, minTgtPct: 1.50, trailActAtr: 4.5, trailDistAtr: 2.8 },
  bb_rsi_reversion: { maxPerDay: MAX_SIGNALS_PER_SESSION, allowReversal: true, slAtr: 4.8, minSlPct: 0.90, tgtAtr: 6.5, minTgtPct: 1.15, trailActAtr: 4.0, trailDistAtr: 2.4 },
};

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

function isBullCandle(bar) {
  return bar.c > bar.o && (bar.h > bar.l ? (bar.c - bar.l) / (bar.h - bar.l) >= 0.55 : true);
}

function isBearCandle(bar) {
  return bar.c < bar.o && (bar.h > bar.l ? (bar.h - bar.c) / (bar.h - bar.l) >= 0.55 : true);
}

const STRATEGY_EVALUATORS = {
  alpha_consensus(ctx) {
    const { b, sameDay, barNo, vw, pVw3, e9, pE9, e21, pE21, e50, rsi, adx, pdi, mdi, atr, pdc, dOp, oHi, oLo, stD, pStD } = ctx;
    if (!sameDay || barNo < 3 || vw == null) return null;
    // Pillar 1: Opening Gap-Fill Reversion (strictly 09:30–10:15 IST)
    if (b.istTime >= '09:30' && b.istTime <= '10:15' && pdc != null && pdc > 0 && dOp != null && dOp > 0) {
      const gapPct = ((dOp - pdc) / pdc) * 100;
      if (gapPct >= 0.35 && gapPct <= 3.5 && b.c > pdc + 0.25 * atr && (b.c < b.o || b.c < vw)) {
        return {
          want: 'SELL',
          reason: `Alpha Gap-Up Fade (+${gapPct.toFixed(2)}% vs PDC ₹${round2(pdc)}) targeting gap fill`,
          customSl: b.c + Math.max(5.0 * atr, b.c * 0.010),
          customTgt: b.c - Math.max(Math.abs(b.c - pdc) * 1.4, 7.5 * atr, b.c * 0.015),
        };
      }
      if (gapPct <= -0.35 && gapPct >= -3.5 && b.c < pdc - 0.25 * atr && (b.c > b.o || b.c > vw)) {
        return {
          want: 'BUY',
          reason: `Alpha Gap-Down Reclaim (${gapPct.toFixed(2)}% vs PDC ₹${round2(pdc)}) targeting gap fill`,
          customSl: b.c - Math.max(5.0 * atr, b.c * 0.010),
          customTgt: b.c + Math.max(Math.abs(pdc - b.c) * 1.4, 7.5 * atr, b.c * 0.015),
        };
      }
    }
    // Pillar 2: 30m Opening Drive aligned with ORB 15m + VWAP + SuperTrend + EMA9/21 (strictly 09:45–10:30 IST)
    if (b.istTime >= '09:45' && b.istTime <= '10:30' && dOp != null && dOp > 0 && oHi != null && oLo != null) {
      const drivePct = ((b.c - dOp) / dOp) * 100;
      if (drivePct >= 0.50 && drivePct <= 2.2 && b.c > oHi && b.c > vw && stD === 1 && (e9 == null || e21 == null || e9 > e21) && isBullCandle(b) && (rsi == null || (rsi >= 54 && rsi <= 74))) {
        return { want: 'BUY', reason: `Alpha 30m Open Drive (+${drivePct.toFixed(2)}%) > ORB ₹${round2(oHi)}, VWAP & SuperTrend` };
      }
      if (drivePct <= -0.50 && drivePct >= -2.2 && b.c < oLo && b.c < vw && stD === -1 && (e9 == null || e21 == null || e9 < e21) && isBearCandle(b) && (rsi == null || (rsi <= 46 && rsi >= 26))) {
        return { want: 'SELL', reason: `Alpha 30m Open Drive (${drivePct.toFixed(2)}%) < ORB ₹${round2(oLo)}, VWAP & SuperTrend` };
      }
    }
    // Pillar 3: Trend Confluence (SuperTrend Flip OR EMA9/21 + VWAP slope + EMA50 + DI outside lunch chop)
    if (!(b.istTime >= '11:15' && b.istTime < '12:45') && e9 != null && e21 != null && Math.abs(b.c - vw) / atr <= 3.4) {
      const stUp = stD === 1 && pStD === -1 && b.c > vw && b.c > b.o && (rsi == null || (rsi >= 48 && rsi <= 72));
      const stDn = stD === -1 && pStD === 1 && b.c < vw && b.c < b.o && (rsi == null || (rsi <= 52 && rsi >= 28));
      const emaUp = pE9 != null && pE21 != null && pE9 <= pE21 && e9 > e21 && stD === 1 && b.c > vw && (pVw3 == null || vw >= pVw3 * 0.9998) && (e50 == null || b.c > e50) && (adx == null || adx >= 18) && (pdi == null || mdi == null || pdi > mdi) && isBullCandle(b) && (rsi == null || (rsi >= 51 && rsi <= 72));
      const emaDn = pE9 != null && pE21 != null && pE9 >= pE21 && e9 < e21 && stD === -1 && b.c < vw && (pVw3 == null || vw <= pVw3 * 1.0002) && (e50 == null || b.c < e50) && (adx == null || adx >= 18) && (pdi == null || mdi == null || mdi > pdi) && isBearCandle(b) && (rsi == null || (rsi <= 49 && rsi >= 28));
      if (stUp || emaUp) {
        return {
          want: 'BUY',
          reason: stUp
            ? `Alpha SuperTrend(10,3.5) bullish regime > VWAP ₹${round2(vw)} (RSI ${round2(rsi) ?? '—'})`
            : `Alpha EMA(9/21/50) + DI + VWAP trend confluence (ADX ${round2(adx) ?? '—'}, RSI ${round2(rsi) ?? '—'})`,
        };
      }
      if (stDn || emaDn) {
        return {
          want: 'SELL',
          reason: stDn
            ? `Alpha SuperTrend(10,3.5) bearish regime < VWAP ₹${round2(vw)} (RSI ${round2(rsi) ?? '—'})`
            : `Alpha EMA(9/21/50) + DI + VWAP bearish confluence (ADX ${round2(adx) ?? '—'}, RSI ${round2(rsi) ?? '—'})`,
        };
      }
    }
    return null;
  },

  gap_fill_reversion(ctx) {
    const { b, sameDay, vw, atr, pdc, dOp } = ctx;
    if (!sameDay || b.istTime < '09:30' || b.istTime > '10:15' || pdc == null || pdc <= 0 || dOp == null || dOp <= 0) return null;
    const gapPct = ((dOp - pdc) / pdc) * 100;
    if (gapPct >= 0.35 && gapPct <= 3.5 && b.c > pdc + 0.25 * atr && (b.c < b.o || (vw != null && b.c < vw))) {
      return {
        want: 'SELL',
        reason: `Gap-Up +${gapPct.toFixed(2)}% rejected above PDC ₹${round2(pdc)} (VWAP ₹${round2(vw) ?? '—'})`,
        customSl: b.c + Math.max(5.0 * atr, b.c * 0.010),
        customTgt: b.c - Math.max(Math.abs(b.c - pdc) * 1.4, 7.5 * atr, b.c * 0.015),
      };
    }
    if (gapPct <= -0.35 && gapPct >= -3.5 && b.c < pdc - 0.25 * atr && (b.c > b.o || (vw != null && b.c > vw))) {
      return {
        want: 'BUY',
        reason: `Gap-Down ${gapPct.toFixed(2)}% reclaimed below PDC ₹${round2(pdc)} (VWAP ₹${round2(vw) ?? '—'})`,
        customSl: b.c - Math.max(5.0 * atr, b.c * 0.010),
        customTgt: b.c + Math.max(Math.abs(pdc - b.c) * 1.4, 7.5 * atr, b.c * 0.015),
      };
    }
    return null;
  },

  opening_drive_30m(ctx) {
    const { b, sameDay, vw, e9, e21, rsi, dOp, oHi, oLo, stD } = ctx;
    if (!sameDay || b.istTime < '09:45' || b.istTime > '10:30' || dOp == null || dOp <= 0 || vw == null || oHi == null || oLo == null) return null;
    const drivePct = ((b.c - dOp) / dOp) * 100;
    if (drivePct >= 0.45 && drivePct <= 2.2 && b.c > oHi && b.c > vw && stD === 1 && (e9 == null || e21 == null || e9 > e21) && isBullCandle(b) && (rsi == null || (rsi >= 54 && rsi <= 74))) {
      return { want: 'BUY', reason: `30m Bullish Opening Drive +${drivePct.toFixed(2)}% > ORB ₹${round2(oHi)}, VWAP & SuperTrend` };
    }
    if (drivePct <= -0.45 && drivePct >= -2.2 && b.c < oLo && b.c < vw && stD === -1 && (e9 == null || e21 == null || e9 < e21) && isBearCandle(b) && (rsi == null || (rsi <= 46 && rsi >= 26))) {
      return { want: 'SELL', reason: `30m Bearish Opening Drive ${drivePct.toFixed(2)}% < ORB ₹${round2(oLo)}, VWAP & SuperTrend` };
    }
    return null;
  },

  vwap_ema(ctx) {
    const { b, vw, pVw3, e9, pE9, e21, pE21, e50, rsi, adx, pdi, mdi, atr } = ctx;
    if ((b.istTime >= '11:15' && b.istTime < '12:45') || vw == null || e9 == null || pE9 == null || e21 == null || pE21 == null) return null;
    const trendOk = (adx == null || adx >= 18) && Math.abs(b.c - vw) / atr <= 3.4;
    const emaCrossUp = pE9 <= pE21 && e9 > e21;
    const emaCrossDn = pE9 >= pE21 && e9 < e21;
    const rsiOkBuy = rsi == null || (rsi >= 51 && rsi <= 72);
    const rsiOkSell = rsi == null || (rsi <= 49 && rsi >= 28);
    const macroUp = e50 == null || b.c > e50;
    const macroDn = e50 == null || b.c < e50;
    const diBuy = pdi == null || mdi == null || pdi > mdi;
    const diSell = pdi == null || mdi == null || mdi > pdi;
    if (trendOk && emaCrossUp && b.c > vw && (pVw3 == null || vw >= pVw3 * 0.9998) && macroUp && diBuy && isBullCandle(b) && rsiOkBuy) {
      return { want: 'BUY', reason: `EMA9 > EMA21 above sloping VWAP ₹${round2(vw)} & EMA50 (+DI > -DI, ADX ${round2(adx) ?? '—'}, RSI ${round2(rsi) ?? '—'})` };
    }
    if (trendOk && emaCrossDn && b.c < vw && (pVw3 == null || vw <= pVw3 * 1.0002) && macroDn && diSell && isBearCandle(b) && rsiOkSell) {
      return { want: 'SELL', reason: `EMA9 < EMA21 below sloping VWAP ₹${round2(vw)} & EMA50 (-DI > +DI, ADX ${round2(adx) ?? '—'}, RSI ${round2(rsi) ?? '—'})` };
    }
    return null;
  },

  supertrend_rsi(ctx) {
    const { b, vw, rsi, atr, stD, pStD, stVal } = ctx;
    if ((b.istTime >= '11:00' && b.istTime < '12:15') || stD === 0 || pStD === 0 || stD === pStD || stVal == null) return null;
    if (stD === 1 && b.c > b.o && (vw == null || b.c >= vw - 0.3 * atr) && (rsi == null || (rsi >= 48 && rsi <= 74))) {
      const slDist = Math.max(Math.abs(b.c - stVal) + 0.5 * atr, 4.8 * atr, b.c * 0.0085);
      return {
        want: 'BUY',
        reason: `SuperTrend(10,3.5) flipped Bullish > ₹${round2(stVal)} near/above VWAP (RSI ${round2(rsi) ?? '—'})`,
        customSl: b.c - slDist,
        customTgt: b.c + Math.max(1.8 * slDist, b.c * 0.015),
      };
    }
    if (stD === -1 && b.c < b.o && (vw == null || b.c <= vw + 0.3 * atr) && (rsi == null || (rsi <= 52 && rsi >= 26))) {
      const slDist = Math.max(Math.abs(stVal - b.c) + 0.5 * atr, 4.8 * atr, b.c * 0.0085);
      return {
        want: 'SELL',
        reason: `SuperTrend(10,3.5) flipped Bearish < ₹${round2(stVal)} near/below VWAP (RSI ${round2(rsi) ?? '—'})`,
        customSl: b.c + slDist,
        customTgt: b.c - Math.max(1.8 * slDist, b.c * 0.015),
      };
    }
    return null;
  },

  orb_15m(ctx) {
    const { b, p, sameDay, barNo, vw, e9, e21, rsi, adx, atr, volRatio, oHi, oLo } = ctx;
    if (!sameDay || barNo < 3 || b.istTime >= '11:00' || oHi == null || oLo == null || vw == null || e9 == null || e21 == null) return null;
    const orbRng = oHi - oLo;
    const validRange = orbRng >= 0.4 * atr && orbRng <= 6.0 * atr;
    const trendOk = validRange && (adx == null || adx >= 17) && volRatio >= 1.05;
    const buf = 0.10 * atr;
    if (trendOk && b.c > oHi + buf && p.c <= oHi + buf && b.c > vw && e9 > e21 && isBullCandle(b) && (rsi == null || (rsi >= 52 && rsi <= 74))) {
      const slDist = Math.max(orbRng * 0.85, 4.8 * atr, b.c * 0.0085);
      return {
        want: 'BUY',
        reason: `Morning 15m ORB High breakout > ₹${round2(oHi)} above VWAP & EMA9/21 (${volRatio.toFixed(1)}x vol, ADX ${round2(adx) ?? '—'})`,
        customSl: b.c - slDist,
        customTgt: b.c + Math.max(1.8 * slDist, b.c * 0.015),
      };
    }
    if (trendOk && b.c < oLo - buf && p.c >= oLo - buf && b.c < vw && e9 < e21 && isBearCandle(b) && (rsi == null || (rsi <= 48 && rsi >= 26))) {
      const slDist = Math.max(orbRng * 0.85, 4.8 * atr, b.c * 0.0085);
      return {
        want: 'SELL',
        reason: `Morning 15m ORB Low breakdown < ₹${round2(oLo)} below VWAP & EMA9/21 (${volRatio.toFixed(1)}x vol, ADX ${round2(adx) ?? '—'})`,
        customSl: b.c + slDist,
        customTgt: b.c - Math.max(1.8 * slDist, b.c * 0.015),
      };
    }
    return null;
  },

  bb_rsi_reversion(ctx) {
    const { b, p, sameDay, barNo, rsi, pRsi, adx, atr, ind, i } = ctx;
    const up = ind.bbUp[i];
    const mid = ind.bbMid[i];
    const lo = ind.bbLo[i];
    const pUp = ind.bbUp[i - 1];
    const pLo = ind.bbLo[i - 1];
    if (!sameDay || barNo < 4 || up == null || mid == null || lo == null || rsi == null || pRsi == null) return null;
    const bwPct = mid > 0 ? ((up - lo) / mid) * 100 : 0;
    const regimeOk = bwPct >= 0.34 && (adx == null || adx <= 38);
    const recentLo = b.l <= lo + 0.5 * atr || (pLo != null && p.l <= pLo + 0.5 * atr);
    const recentUp = b.h >= up - 0.5 * atr || (pUp != null && p.h >= pUp - 0.5 * atr);
    if (regimeOk && pRsi < 30 && rsi >= 30 && recentLo && isBullCandle(b)) {
      return {
        want: 'BUY',
        reason: `RSI(14) recovered >30 (${round2(pRsi)}→${round2(rsi)}) off Lower BB ₹${round2(lo)} (ADX ${round2(adx) ?? '—'})`,
        customSl: b.c - Math.max(4.8 * atr, b.c * 0.009),
        customTgt: Math.max(mid, b.c + Math.max(5.5 * atr, b.c * 0.011)),
      };
    }
    if (regimeOk && pRsi > 70 && rsi <= 70 && recentUp && isBearCandle(b)) {
      return {
        want: 'SELL',
        reason: `RSI(14) rejected <70 (${round2(pRsi)}→${round2(rsi)}) off Upper BB ₹${round2(up)} (ADX ${round2(adx) ?? '—'})`,
        customSl: b.c + Math.max(4.8 * atr, b.c * 0.009),
        customTgt: Math.min(mid, b.c - Math.max(5.5 * atr, b.c * 0.011)),
      };
    }
    return null;
  },

  ema_macd_cross(ctx) {
    const { b, sameDay, vw, pVw3, e9, pE9, e21, pE21, e50, rsi, adx, pdi, mdi, atr, ind, i } = ctx;
    const mh = ind.macdHist[i];
    const pMh = ind.macdHist[i - 1];
    const ml = ind.macd[i];
    const pMl = ind.macd[i - 1];
    if (!sameDay || (b.istTime >= '11:15' && b.istTime < '12:45') || e9 == null || pE9 == null || e21 == null || pE21 == null || vw == null || ml == null || pMl == null || mh == null || pMh == null) {
      return null;
    }
    const trendOk = (adx == null || adx >= 18) && Math.abs(b.c - vw) / atr <= 3.4;
    const trigUp = (pMl <= 0 && ml > 0 && mh > 0) || (pE9 <= pE21 && e9 > e21 && mh > 0 && mh > pMh);
    const trigDn = (pMl >= 0 && ml < 0 && mh < 0) || (pE9 >= pE21 && e9 < e21 && mh < 0 && mh < pMh);
    const diBuy = pdi == null || mdi == null || pdi > mdi;
    const diSell = pdi == null || mdi == null || mdi > pdi;
    if (trendOk && trigUp && e9 > e21 && (e50 == null || b.c > e50) && b.c > vw && (pVw3 == null || vw >= pVw3 * 0.9998) && diBuy && isBullCandle(b) && (rsi == null || (rsi >= 51 && rsi <= 72))) {
      return {
        want: 'BUY',
        reason: pMl <= 0 && ml > 0
          ? `MACD crossed > 0 above VWAP & EMA(9/21/50) (+DI > -DI, ADX ${round2(adx) ?? '—'})`
          : `EMA9 > EMA21 with expanding MACD Hist (+${mh.toFixed(2)}) > VWAP & EMA50 (ADX ${round2(adx) ?? '—'})`,
      };
    }
    if (trendOk && trigDn && e9 < e21 && (e50 == null || b.c < e50) && b.c < vw && (pVw3 == null || vw <= pVw3 * 1.0002) && diSell && isBearCandle(b) && (rsi == null || (rsi <= 49 && rsi >= 28))) {
      return {
        want: 'SELL',
        reason: pMl >= 0 && ml < 0
          ? `MACD crossed < 0 below VWAP & EMA(9/21/50) (-DI > +DI, ADX ${round2(adx) ?? '—'})`
          : `EMA9 < EMA21 with expanding MACD Hist (${mh.toFixed(2)}) < VWAP & EMA50 (ADX ${round2(adx) ?? '—'})`,
      };
    }
    return null;
  },
};

/**
 * Evaluate one of the 8 intraday strategies across the pruned 5-min candle series.
 *
 * Strictly causal execution contract (zero look-ahead bias):
 * - Entries occur on bar `i` close within the strategy's active IST window.
 * - On bars `k > entryIdx` within the same session, active positions are evaluated for:
 *   1) Hard Stop-Loss / Armed Trailing Stop (ALWAYS checked BEFORE target if both hit in the same bar;
 *      gaps through stop fill conservatively at min(open, stop) for BUY / max(open, stop) for SELL).
 *   2) Limit Take-Profit Target (fills at exact target limit price, never claiming free gap bonus).
 *   3) 15:15 IST MIS Intraday Square-Off (`CLOSED`).
 *   4) Causal Trailing Stop update AFTER current bar exit checks (applies from bar `k + 1` onward).
 * - Opposite-side reversals (for strategies with `allowReversal: true`) respect >= 40m cooldown.
 */
export function evaluateIntradayStrategy(rawCandles, strategyId = DEFAULT_INTRADAY_STRATEGY_ID, precomputedIndicators = null) {
  const strategy = resolveIntradayStrategy(strategyId);
  const rp = RISK_PROFILES[strategy.id] || RISK_PROFILES.vwap_ema;
  const { candles, days } = precomputedIndicators && Array.isArray(rawCandles)
    ? {
        candles: rawCandles,
        days: [...new Set(rawCandles.map((b) => b.istDate).filter(Boolean))].sort().slice(-INTRADAY_MAX_DAYS),
      }
    : pruneCandlesToMaxDays(rawCandles, INTRADAY_MAX_DAYS);

  const ind = precomputedIndicators || computeIntradayIndicators(candles);
  const signals = [];
  const trades = [];

  const evalRule = STRATEGY_EVALUATORS[strategy.id];

  let curDay = '';
  let pos = null; // null | { sigObj, side, price, stopLoss, target, trailSl, trailActive, peak, entryAtr, idx, ts, istDate, istTime }
  let daySignalCount = 0;

  const closeOpenPos = (exitPrice, exitBar, exitIdx, statusCode) => {
    if (!pos) return;
    const exPx = round2(exitPrice);
    const rawPct = pos.price > 0
      ? (pos.side === 'BUY'
          ? ((exPx - pos.price) / pos.price) * 100
          : ((pos.price - exPx) / pos.price) * 100)
      : 0;
    const pnlPct = Number(rawPct.toFixed(2)) || 0;
    pos.sigObj.status = statusCode;
    pos.sigObj.exitPrice = exPx;
    pos.sigObj.exitIdx = exitIdx;
    pos.sigObj.exitTs = exitBar.ts;
    pos.sigObj.exitTimeIst = exitBar.istTime;
    pos.sigObj.pnlPct = pnlPct;
    pos.sigObj.trailActivated = pos.trailActive;

    trades.push({
      side: pos.side,
      entryIdx: pos.idx,
      exitIdx,
      entryPrice: pos.price,
      exitPrice: exPx,
      entryTime: `${pos.istDate} ${pos.istTime}`,
      exitTime: `${exitBar.istDate} ${exitBar.istTime}`,
      exitType: statusCode,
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
      const isBuy = pos.side === 'BUY';
      const activeSl = pos.trailSl != null
        ? (isBuy ? Math.max(pos.stopLoss, pos.trailSl) : Math.min(pos.stopLoss, pos.trailSl))
        : pos.stopLoss;

      // Conservative ordering: Stop-Loss / Trailing Stop ALWAYS checked BEFORE Take-Profit if both fall in bar [l, h]
      const slHit = isBuy ? b.l <= activeSl : b.h >= activeSl;
      const tgtHit = isBuy ? b.h >= pos.target : b.l <= pos.target;

      if (slHit) {
        // Conservative gap-slippage fill on stops
        const fill = isBuy ? Math.min(b.o, activeSl) : Math.max(b.o, activeSl);
        closeOpenPos(fill, b, i, pos.trailActive ? 'TRAIL' : 'STOP');
      } else if (tgtHit) {
        // Honest limit-order fill at exact target (no free favorable gap bonus)
        closeOpenPos(pos.target, b, i, 'TARGET');
      } else if (b.istTime >= MIS_SQUARE_OFF_HHMM) {
        closeOpenPos(b.c, b, i, 'CLOSED');
      } else if (rp.trailActAtr != null) {
        // Strictly causal: update peak & trailing stop AFTER bar i exit checks so it applies from bar i+1 onward
        const rawBarAtr = ind.atr14[i] ?? ind.atr10[i];
        const barAtr = rawBarAtr != null && rawBarAtr > 0 ? rawBarAtr : Math.max(b.c * 0.004, 0.05);
        const actDist = Math.max(rp.trailActAtr * pos.entryAtr, pos.price * 0.0065);
        const trailDist = Math.max(rp.trailDistAtr * barAtr, pos.price * 0.004);
        if (isBuy) {
          if (b.h > pos.peak) pos.peak = b.h;
          if (pos.peak - pos.price >= actDist) {
            const rawCand = Math.max(pos.price * 1.001, pos.peak - trailDist);
            // Cap armed trailing stop against bar close so wick spikes never arm a stop above market
            const cand = Math.min(rawCand, b.c);
            if (cand >= pos.price * 1.001) {
              pos.trailActive = true;
              pos.trailSl = pos.trailSl == null ? cand : Math.max(pos.trailSl, cand);
            }
          }
        } else {
          if (b.l < pos.peak) pos.peak = b.l;
          if (pos.price - pos.peak >= actDist) {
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

    // Avoid opening-bell volatility noise (< 09:30 IST), late-session square-off chop (>= 14:45 IST),
    // and over-trading beyond strategy's per-session signal cap.
    if (b.istTime < '09:30' || b.istTime >= '14:45') continue;
    if (daySignalCount >= rp.maxPerDay) continue;

    const vw = ind.vwap[i];
    const pVw3 = i >= 3 && candles[i - 3].istDate === b.istDate ? ind.vwap[i - 3] : (sameDay ? ind.vwap[i - 1] : null);
    const e9 = ind.ema9[i];
    const pE9 = ind.ema9[i - 1];
    const e21 = ind.ema21[i];
    const pE21 = ind.ema21[i - 1];
    const e50 = ind.ema50[i];
    const rsi = ind.rsi14[i];
    const pRsi = ind.rsi14[i - 1];
    const adx = ind.adx14 ? ind.adx14[i] : null;
    const pdi = ind.plusDi14 ? ind.plusDi14[i] : null;
    const mdi = ind.minusDi14 ? ind.minusDi14[i] : null;
    const rawAtr = ind.atr14[i] ?? ind.atr10[i];
    const atr = rawAtr != null && rawAtr > 0 ? rawAtr : Math.max(b.c * 0.004, 0.05);
    const volAvg = optNum(ind.volSma20[i]) ?? 0;
    const volRatio = volAvg > 0 ? b.v / volAvg : 1;
    const barNo = ind.sessionBarIdx[i];
    const pdc = ind.prevDayClose ? ind.prevDayClose[i] : null;
    const dOp = ind.dayOpen ? ind.dayOpen[i] : null;
    const oHi = ind.orbHigh[i];
    const oLo = ind.orbLow[i];
    const stD = ind.stDir[i];
    const pStD = ind.stDir[i - 1];
    const stVal = ind.stLine[i];

    const evalHit = evalRule
      ? evalRule({ b, p, sameDay, barNo, vw, pVw3, e9, pE9, e21, pE21, e50, rsi, pRsi, adx, pdi, mdi, atr, volRatio, pdc, dOp, oHi, oLo, stD, pStD, stVal, ind, i })
      : null;
    const want = evalHit?.want || null;
    const reason = evalHit?.reason || '';
    const customSl = evalHit?.customSl ?? null;
    const customTgt = evalHit?.customTgt ?? null;

    // Emit signal only on fresh entry or allowed opposite-side reversal (after minimum 40m cooldown)
    if (want && pos?.side !== want) {
      const isReversal = Boolean(pos && pos.side !== want);
      if (isReversal && (!rp.allowReversal || (i - pos.idx) < MIN_REVERSAL_COOLDOWN_BARS)) continue;
      if (isReversal) {
        closeOpenPos(b.c, b, i, 'REVERSED');
      }
      const { stopLoss, target } = buildLevels(want, b.c, atr, customSl, customTgt, rp);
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
        idx: i,
        ts: b.ts,
        istDate: b.istDate,
        istTime: b.istTime,
      };
    }
  }

  // Mark-to-market any final active position against the latest candle (only OPEN if latest bar < 15:15 IST)
  const lastIdx = candles.length - 1;
  const lastBar = lastIdx >= 0 ? candles[lastIdx] : null;
  let openMtmPct = null;
  if (pos && lastBar) {
    const rawPct = pos.price > 0
      ? (pos.side === 'BUY'
          ? ((lastBar.c - pos.price) / pos.price) * 100
          : ((pos.price - lastBar.c) / pos.price) * 100)
      : 0;
    openMtmPct = Number(rawPct.toFixed(2)) || 0;
    pos.sigObj.status = 'OPEN';
    pos.sigObj.exitPrice = round2(lastBar.c);
    pos.sigObj.exitIdx = lastIdx;
    pos.sigObj.exitTs = lastBar.ts;
    pos.sigObj.exitTimeIst = lastBar.istTime;
    pos.sigObj.pnlPct = openMtmPct;
    pos.sigObj.trailActivated = pos.trailActive;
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

  const latestDay = days.length ? days[days.length - 1] : '';
  const todaySignals = latestDay ? signals.filter((s) => s.istDate === latestDay) : [];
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
    },
  };
}

/**
 * Convert strategy signals for a given `targetIstDate` into persistent Trade Book entries,
 * preserving exact causal execution outcomes (TARGET, TRAIL, STOP, REVERSED, CLOSED, OPEN)
 * scoped strictly to `targetIstDate`.
 */
export function buildTradeBookEntriesForDay(symbol, candles, strategyId, targetIstDate, precomputedIndicators = null, precomputedEval = null) {
  if (!symbol || !targetIstDate || !Array.isArray(candles) || !candles.length) return [];
  const evalRes = precomputedEval || evaluateIntradayStrategy(candles, strategyId, precomputedIndicators);
  const daySigs = evalRes.signals.filter((s) => s.istDate === targetIstDate);
  if (!daySigs.length) return [];

  const dayBars = candles.filter((b) => b && b.istDate === targetIstDate);
  const lastDayBar = dayBars.length ? dayBars[dayBars.length - 1] : null;
  const latestOverallDay = evalRes.days.length ? evalRes.days[evalRes.days.length - 1] : targetIstDate;
  const isHistoricalDay = targetIstDate < latestOverallDay;
  const strategy = evalRes.strategy;

  return daySigs.map((sig) => {
    // Map engine exitType ('REVERSAL' -> 'REVERSED' for trade book consistency)
    let status = sig.status === 'REVERSAL' ? 'REVERSED' : (sig.status || 'OPEN');
    if (status === 'OPEN' && isHistoricalDay) status = 'CLOSED';
    if (!isValidIntradayTradeStatus(status)) status = 'OPEN';

    const refExit = sig.exitPrice != null
      ? sig.exitPrice
      : (lastDayBar && lastDayBar.c > 0 ? lastDayBar.c : sig.price);
    const pnlPct = sig.pnlPct != null
      ? (sig.pnlPct || 0)
      : (Number((sig.price > 0
          ? (sig.signal === 'BUY'
              ? ((refExit - sig.price) / sig.price) * 100
              : ((sig.price - refExit) / sig.price) * 100)
          : 0).toFixed(2)) || 0);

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
