import {
  DEFAULT_INTRADAY_STRATEGY_ID,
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
  computeTradeBookStats,
  isTradeTargetMet,
  isValidIntradayTradeStatus,
} from './intradayConstants.js';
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
  computeIntradayIndicators,
  computeIntradayMarketBreadth,
  computeTradeBookStats,
  formatIstParts,
  getIstDateAndHhmm,
  getPurgeCutoffDate,
  isTradeTargetMet,
  isValidIntradayTradeStatus,
  pruneCandlesToMaxDays,
  shouldPurgeTradeDate,
};

const MIN_REVERSAL_COOLDOWN_BARS = 8; // 40 min minimum hold if reversals are ever enabled
const MIS_SQUARE_OFF_HHMM = '15:15'; // Match NSE Indian broker MIS intraday auto-square-off

export const INTRADAY_STRATEGIES = [
  {
    id: 'alpha_consensus',
    name: 'Institutional Alpha Consensus',
    shortName: 'Alpha Consensus',
    category: 'Multi-Factor',
    badge: 'Top Edge',
    overlays: ['vwap', 'ema9', 'ema200', 'supertrend', 'pdc'],
    summary: 'Walk-forward optimized (39D Nifty 50) A+ composite engine selecting the single highest-edge setup per stock/day across Breadth-Aligned Gap-Fill, VWAP Fair-Value Reclaim, and Multi-Day SuperTrend.',
    buyRule: '1/day A+: Gap-Down (<= -0.35%) reclaim on breadth >= 42%, OR fresh VWAP+EMA9 reclaim > EMA200 with Slot RVOL >= 1.1x & breadth >= 52%, OR SuperTrend(10,3.5) bull flip > VWAP, EMA200 & Daily EMA5.',
    sellRule: '1/day A+: Gap-Up (>= +0.35%) VWAP fade on breadth <= 55%, OR fresh VWAP+EMA9 rejection < EMA200 with Slot RVOL >= 1.1x & breadth <= 48%, OR SuperTrend(10,3.5) bear flip < VWAP, EMA200 & Daily EMA5.',
  },
  {
    id: 'gap_fill_reversion',
    name: 'Opening Gap-Fill Mean Reversion',
    shortName: 'Gap-Fill',
    category: 'Gap Reversion',
    badge: 'High PF',
    overlays: ['pdc', 'vwap'],
    summary: 'Breadth-aligned overnight imbalance fade (09:25–10:20 IST) capturing 0.35%–3.5% opening gaps that revert toward & through Previous Day Close (PDC) with Nifty 50 tape confirmation.',
    buyRule: '09:25–10:20 IST: Gap-Down (-0.35% to -3.5% vs PDC) reclaiming VWAP or bullish bar below PDC with Nifty 50 breadth >= 42%; 1/day, volatility SL + trailing target beyond PDC.',
    sellRule: '09:25–10:20 IST: Gap-Up (+0.35% to +3.5% vs PDC) rejected below VWAP with bearish bar above PDC & Nifty 50 breadth <= 55%; 1/day, volatility SL + trailing target beyond PDC.',
  },
  {
    id: 'vwap_ema',
    name: 'VWAP Fair-Value Reclaim + EMA200',
    shortName: 'VWAP Reclaim',
    category: 'Fair Value',
    badge: 'Best OOS',
    overlays: ['vwap', 'ema9', 'ema200'],
    summary: 'Institutional fair-value entry catching fresh VWAP + EMA(9) reclaims aligned with 15-day EMA(200), time-of-day Slot RVOL >= 1.1x, and Nifty 50 breadth — eliminating extended chase entries.',
    buyRule: '09:35–14:00 IST (ex-lunch): Fresh close from < VWAP to > VWAP & EMA9 (<= 1.2 ATR from VWAP), > EMA200, Slot RVOL >= 1.1x, breadth >= 52%, RSI 48–68.',
    sellRule: '09:35–14:00 IST (ex-lunch): Fresh close from > VWAP to < VWAP & EMA9 (<= 1.2 ATR from VWAP), < EMA200, Slot RVOL >= 1.1x, breadth <= 48%, RSI 32–52.',
  },
  {
    id: 'supertrend_rsi',
    name: 'SuperTrend (10,3.5) + Multi-Day Trend',
    shortName: 'SuperTrend',
    category: 'Volatility Trend',
    overlays: ['supertrend', 'vwap', 'ema200'],
    summary: 'ATR-adaptive SuperTrend(10,3.5) regime flips strictly aligned with 15-day EMA(200), 5-day Daily EMA, Session VWAP, and Nifty 50 breadth (ex-lunch 11:15–12:30 IST).',
    buyRule: 'Ex-lunch: SuperTrend(10,3.5) flips Bullish with green close > VWAP & EMA200, >= Daily EMA5, breadth >= 48%, RSI 50–74 (1/day, ATR trailing profit lock).',
    sellRule: 'Ex-lunch: SuperTrend(10,3.5) flips Bearish with red close < VWAP & EMA200, <= Daily EMA5, breadth <= 52%, RSI 26–50 (1/day, ATR trailing profit lock).',
  },
  {
    id: 'ema_macd_cross',
    name: 'Early MACD Signal + VWAP + Daily EMA5',
    shortName: 'MACD + VWAP',
    category: 'Momentum Turn',
    overlays: ['vwap', 'ema9', 'ema21', 'ema200'],
    summary: 'Early MACD(12,26,9) signal-line inflection triggered right near Session VWAP (<= 1.6 ATR), anchored to 15-day EMA(200), 5-day Daily EMA, and Nifty 50 breadth.',
    buyRule: '09:30–14:15 IST (ex-lunch): MACD Histogram turns > 0 near/above VWAP (<= 1.6 ATR), > EMA200 & Daily EMA5, breadth >= 52%, bullish bar, RSI 48–68.',
    sellRule: '09:30–14:15 IST (ex-lunch): MACD Histogram turns < 0 near/below VWAP (<= 1.6 ATR), < EMA200 & Daily EMA5, breadth <= 48%, bearish bar, RSI 32–52.',
  },
  {
    id: 'opening_drive_30m',
    name: 'CPR Structural Breakout + Daily Trend',
    shortName: 'CPR Breakout',
    category: 'Pivot Breakout',
    overlays: ['cpr', 'vwap', 'supertrend'],
    summary: 'Institutional Central Pivot Range (CPR <= 0.65% coiled width) directional breakout aligned with 5-day Daily EMA, Session VWAP, SuperTrend, and EMA(9/21) stack (09:25–13:30 IST).',
    buyRule: '09:25–13:30 IST: Narrow/normal CPR (<= 0.65%) breakout above CPR TC & VWAP, > Daily EMA5, SuperTrend Bullish, EMA9 > EMA21, strong bullish bar.',
    sellRule: '09:25–13:30 IST: Narrow/normal CPR (<= 0.65%) breakdown below CPR BC & VWAP, < Daily EMA5, SuperTrend Bearish, EMA9 < EMA21, strong bearish bar.',
  },
  {
    id: 'orb_15m',
    name: '15-Min Morning ORB + EMA200 + RVOL',
    shortName: 'ORB 15m',
    category: 'Morning ORB',
    overlays: ['orb', 'vwap', 'ema200'],
    summary: 'Morning NSE breakout (09:30–11:15 IST) beyond 15m ORB + ATR buffer, filtered by 15-day EMA(200) structural trend, exact Time-of-Day Slot RVOL >= 1.1x, VWAP, and ADX >= 17.',
    buyRule: '09:30–11:15 IST: Bullish close > ORB High + 0.08×ATR, > VWAP & EMA200, EMA9 > EMA21, Slot RVOL >= 1.1x, ADX >= 17, RSI 52–76.',
    sellRule: '09:30–11:15 IST: Bearish close < ORB Low − 0.08×ATR, < VWAP & EMA200, EMA9 < EMA21, Slot RVOL >= 1.1x, ADX >= 17, RSI 24–48.',
  },
  {
    id: 'bb_rsi_reversion',
    name: 'Range-Regime BB + VWAP-SD Reversion',
    shortName: 'BB + VWAP-SD',
    category: 'Mean Reversion',
    overlays: ['bb', 'vwap'],
    summary: 'Trend-protected counter-trend reversion firing ONLY on neutral range tapes (35%–65% Nifty breadth, ADX <= 30) when RSI(14) hooks back from Bollinger(20,2) + 1.25σ VWAP extremes.',
    buyRule: '09:40–14:20 IST: Neutral tape (35%–65% breadth, ADX <= 30, CPR >= 0.25%), RSI(14) crosses up through 32 near Lower BB & <= VWAP − 1.25σ above PDL.',
    sellRule: '09:40–14:20 IST: Neutral tape (35%–65% breadth, ADX <= 30, CPR >= 0.25%), RSI(14) crosses down through 68 near Upper BB & >= VWAP + 1.25σ below PDH.',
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
  alpha_consensus: { maxPerDay: 1, allowReversal: false, slAtr: 4.8, minSlPct: 0.85, tgtAtr: 7.5, minTgtPct: 1.40, trailActAtr: 3.6, trailDistAtr: 2.2 },
  gap_fill_reversion: { maxPerDay: 1, allowReversal: false, slAtr: 4.8, minSlPct: 0.90, tgtAtr: 7.2, minTgtPct: 1.40, trailActAtr: 3.8, trailDistAtr: 2.3 },
  vwap_ema: { maxPerDay: 1, allowReversal: false, slAtr: 4.5, minSlPct: 0.80, tgtAtr: 7.5, minTgtPct: 1.40, trailActAtr: 3.5, trailDistAtr: 2.2 },
  supertrend_rsi: { maxPerDay: 1, allowReversal: false, slAtr: 4.8, minSlPct: 0.85, tgtAtr: 8.5, minTgtPct: 1.60, trailActAtr: 4.0, trailDistAtr: 2.5 },
  ema_macd_cross: { maxPerDay: 1, allowReversal: false, slAtr: 4.5, minSlPct: 0.80, tgtAtr: 7.5, minTgtPct: 1.40, trailActAtr: 3.5, trailDistAtr: 2.2 },
  opening_drive_30m: { maxPerDay: 1, allowReversal: false, slAtr: 4.5, minSlPct: 0.75, tgtAtr: 7.5, minTgtPct: 1.40, trailActAtr: 3.5, trailDistAtr: 2.2 },
  orb_15m: { maxPerDay: 1, allowReversal: false, slAtr: 4.5, minSlPct: 0.80, tgtAtr: 8.0, minTgtPct: 1.50, trailActAtr: 3.8, trailDistAtr: 2.3 },
  bb_rsi_reversion: { maxPerDay: 1, allowReversal: false, slAtr: 4.5, minSlPct: 0.85, tgtAtr: 6.0, minTgtPct: 1.10, trailActAtr: 3.4, trailDistAtr: 2.0 },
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
  return bar.c > bar.o && (bar.h > bar.l ? (bar.c - bar.l) / (bar.h - bar.l) >= 0.52 : true);
}

function isBearCandle(bar) {
  return bar.c < bar.o && (bar.h > bar.l ? (bar.h - bar.c) / (bar.h - bar.l) >= 0.52 : true);
}

const STRATEGY_EVALUATORS = {
  alpha_consensus(ctx) {
    const { b, p, sameDay, vw, pVw, e9, e200, de5, rsi, atr, slotRvol, pdc, dOp, stD, pStD, abVwapPct } = ctx;
    if (!sameDay || vw == null) return null;

    // Pillar 1 (09:25–10:15 IST): Breadth-Aligned Opening Gap-Fill Reversion (PF 1.43)
    if (b.istTime >= '09:25' && b.istTime <= '10:15' && pdc != null && pdc > 0 && dOp != null && dOp > 0) {
      const gapPct = ((dOp - pdc) / pdc) * 100;
      if (gapPct <= -0.35 && gapPct >= -3.5 && b.c < pdc - 0.2 * atr && (b.c > vw || isBullCandle(b)) && abVwapPct >= 42) {
        return {
          want: 'BUY',
          reason: `Alpha Gap-Down Reclaim (${gapPct.toFixed(2)}% vs PDC ₹${round2(pdc)}, breadth ${abVwapPct.toFixed(0)}%)`,
          customSl: b.c - Math.max(4.8 * atr, b.c * 0.009),
          customTgt: b.c + Math.max(Math.abs(pdc - b.c) * 1.4, 7.2 * atr, b.c * 0.014),
        };
      }
      if (gapPct >= 0.35 && gapPct <= 3.5 && b.c > pdc + 0.2 * atr && b.c < vw && isBearCandle(b) && abVwapPct <= 55) {
        return {
          want: 'SELL',
          reason: `Alpha Gap-Up Fade (+${gapPct.toFixed(2)}% vs PDC ₹${round2(pdc)}, breadth ${abVwapPct.toFixed(0)}%)`,
          customSl: b.c + Math.max(4.8 * atr, b.c * 0.009),
          customTgt: b.c - Math.max(Math.abs(b.c - pdc) * 1.4, 7.2 * atr, b.c * 0.014),
        };
      }
    }

    // Pillar 2 (09:35–14:00 IST ex-lunch): VWAP Fair-Value Reclaim + EMA9 + EMA200 + Slot RVOL (PF 1.47, OOS PF 1.65)
    if (b.istTime >= '09:35' && b.istTime <= '14:00' && !(b.istTime >= '11:30' && b.istTime < '12:30') && pVw != null && e9 != null) {
      const rvolOk = slotRvol >= 1.1 || !ctx.hasSlotRvolHist;
      if (p.c < pVw && b.c > vw && b.c > e9 && isBullCandle(b) && (b.c - vw) <= 1.2 * atr && rvolOk && abVwapPct >= 52 && (e200 == null || b.c > e200) && (rsi == null || (rsi >= 48 && rsi <= 68))) {
        return {
          want: 'BUY',
          reason: `Alpha VWAP Fair-Value Reclaim > ₹${round2(vw)} & EMA200 (RVOL ${slotRvol.toFixed(1)}x, breadth ${abVwapPct.toFixed(0)}%)`,
        };
      }
      if (p.c > pVw && b.c < vw && b.c < e9 && isBearCandle(b) && (vw - b.c) <= 1.2 * atr && rvolOk && abVwapPct <= 48 && (e200 == null || b.c < e200) && (rsi == null || (rsi <= 52 && rsi >= 32))) {
        return {
          want: 'SELL',
          reason: `Alpha VWAP Rejection < ₹${round2(vw)} & EMA200 (RVOL ${slotRvol.toFixed(1)}x, breadth ${abVwapPct.toFixed(0)}%)`,
        };
      }
    }

    // Pillar 3 (09:30–14:45 IST ex-lunch): Multi-Day SuperTrend(10,3.5) + EMA200 + DailyEMA5 + Breadth (PF 1.35)
    if (b.istTime >= '09:30' && !(b.istTime >= '11:15' && b.istTime < '12:30') && stD !== 0 && pStD !== 0 && stD !== pStD) {
      if (stD === 1 && abVwapPct >= 48 && b.c > b.o && b.c > vw && (e200 == null || b.c > e200) && (de5 == null || b.c >= de5 * 0.995) && (rsi == null || (rsi >= 50 && rsi <= 74))) {
        return {
          want: 'BUY',
          reason: `Alpha SuperTrend(10,3.5) bull flip > VWAP ₹${round2(vw)}, EMA200 & Daily EMA5 (RSI ${round2(rsi) ?? '—'})`,
        };
      }
      if (stD === -1 && abVwapPct <= 52 && b.c < b.o && b.c < vw && (e200 == null || b.c < e200) && (de5 == null || b.c <= de5 * 1.005) && (rsi == null || (rsi <= 50 && rsi >= 26))) {
        return {
          want: 'SELL',
          reason: `Alpha SuperTrend(10,3.5) bear flip < VWAP ₹${round2(vw)}, EMA200 & Daily EMA5 (RSI ${round2(rsi) ?? '—'})`,
        };
      }
    }

    return null;
  },

  gap_fill_reversion(ctx) {
    const { b, sameDay, vw, atr, pdc, dOp, abVwapPct } = ctx;
    if (!sameDay || b.istTime < '09:25' || b.istTime > '10:20' || pdc == null || pdc <= 0 || dOp == null || dOp <= 0 || vw == null) return null;
    const gapPct = ((dOp - pdc) / pdc) * 100;
    if (gapPct <= -0.35 && gapPct >= -3.5 && b.c < pdc - 0.2 * atr && (b.c > vw || isBullCandle(b)) && abVwapPct >= 42) {
      return {
        want: 'BUY',
        reason: `Gap-Down ${gapPct.toFixed(2)}% reclaimed below PDC ₹${round2(pdc)} (VWAP ₹${round2(vw)}, breadth ${abVwapPct.toFixed(0)}%)`,
        customSl: b.c - Math.max(4.8 * atr, b.c * 0.009),
        customTgt: b.c + Math.max(Math.abs(pdc - b.c) * 1.4, 7.2 * atr, b.c * 0.014),
      };
    }
    if (gapPct >= 0.35 && gapPct <= 3.5 && b.c > pdc + 0.2 * atr && b.c < vw && isBearCandle(b) && abVwapPct <= 55) {
      return {
        want: 'SELL',
        reason: `Gap-Up +${gapPct.toFixed(2)}% rejected < VWAP ₹${round2(vw)} above PDC ₹${round2(pdc)} (breadth ${abVwapPct.toFixed(0)}%)`,
        customSl: b.c + Math.max(4.8 * atr, b.c * 0.009),
        customTgt: b.c - Math.max(Math.abs(b.c - pdc) * 1.4, 7.2 * atr, b.c * 0.014),
      };
    }
    return null;
  },

  vwap_ema(ctx) {
    const { b, p, sameDay, vw, pVw, e9, e200, rsi, atr, slotRvol, hasSlotRvolHist, abVwapPct } = ctx;
    if (!sameDay || b.istTime < '09:35' || b.istTime > '14:00' || (b.istTime >= '11:30' && b.istTime < '12:30') || vw == null || pVw == null || e9 == null) return null;
    const rvolOk = slotRvol >= 1.1 || !hasSlotRvolHist;
    const reclaimUp = p.c < pVw && b.c > vw && b.c > e9 && isBullCandle(b) && (b.c - vw) <= 1.2 * atr && rvolOk;
    const rejectDn = p.c > pVw && b.c < vw && b.c < e9 && isBearCandle(b) && (vw - b.c) <= 1.2 * atr && rvolOk;
    if (reclaimUp && abVwapPct >= 52 && (e200 == null || b.c > e200) && (rsi == null || (rsi >= 48 && rsi <= 68))) {
      return {
        want: 'BUY',
        reason: `Fresh VWAP Reclaim > ₹${round2(vw)} & EMA9/200 (RVOL ${slotRvol.toFixed(1)}x, breadth ${abVwapPct.toFixed(0)}%, RSI ${round2(rsi) ?? '—'})`,
      };
    }
    if (rejectDn && abVwapPct <= 48 && (e200 == null || b.c < e200) && (rsi == null || (rsi <= 52 && rsi >= 32))) {
      return {
        want: 'SELL',
        reason: `Fresh VWAP Rejection < ₹${round2(vw)} & EMA9/200 (RVOL ${slotRvol.toFixed(1)}x, breadth ${abVwapPct.toFixed(0)}%, RSI ${round2(rsi) ?? '—'})`,
      };
    }
    return null;
  },

  supertrend_rsi(ctx) {
    const { b, sameDay, vw, e200, de5, rsi, stD, pStD, stVal, abVwapPct } = ctx;
    if (!sameDay || b.istTime < '09:30' || (b.istTime >= '11:15' && b.istTime < '12:30') || stD === 0 || pStD === 0 || stD === pStD || vw == null || stVal == null) return null;
    if (stD === 1 && abVwapPct >= 48 && b.c > b.o && b.c > vw && (e200 == null || b.c > e200) && (de5 == null || b.c >= de5 * 0.995) && (rsi == null || (rsi >= 50 && rsi <= 74))) {
      return {
        want: 'BUY',
        reason: `SuperTrend(10,3.5) bull flip > ₹${round2(stVal)}, VWAP & EMA200 (Daily EMA5 aligned, RSI ${round2(rsi) ?? '—'})`,
      };
    }
    if (stD === -1 && abVwapPct <= 52 && b.c < b.o && b.c < vw && (e200 == null || b.c < e200) && (de5 == null || b.c <= de5 * 1.005) && (rsi == null || (rsi <= 50 && rsi >= 26))) {
      return {
        want: 'SELL',
        reason: `SuperTrend(10,3.5) bear flip < ₹${round2(stVal)}, VWAP & EMA200 (Daily EMA5 aligned, RSI ${round2(rsi) ?? '—'})`,
      };
    }
    return null;
  },

  ema_macd_cross(ctx) {
    const { b, sameDay, vw, e200, de5, rsi, atr, ind, i, abVwapPct } = ctx;
    const mh = ind.macdHist[i];
    const pMh = ind.macdHist[i - 1];
    if (!sameDay || b.istTime < '09:30' || b.istTime > '14:15' || (b.istTime >= '11:30' && b.istTime < '12:30') || vw == null || mh == null || pMh == null) {
      return null;
    }
    if (pMh <= 0 && mh > 0 && abVwapPct >= 52 && b.c > vw && (b.c - vw) <= 1.6 * atr && (e200 == null || b.c > e200) && (de5 == null || b.c > de5) && isBullCandle(b) && (rsi == null || (rsi >= 48 && rsi <= 68))) {
      return {
        want: 'BUY',
        reason: `MACD Signal Cross > 0 near VWAP ₹${round2(vw)}, > EMA200 & Daily EMA5 (Hist +${mh.toFixed(2)}, RSI ${round2(rsi) ?? '—'})`,
      };
    }
    if (pMh >= 0 && mh < 0 && abVwapPct <= 48 && b.c < vw && (vw - b.c) <= 1.6 * atr && (e200 == null || b.c < e200) && (de5 == null || b.c < de5) && isBearCandle(b) && (rsi == null || (rsi <= 52 && rsi >= 32))) {
      return {
        want: 'SELL',
        reason: `MACD Signal Cross < 0 near VWAP ₹${round2(vw)}, < EMA200 & Daily EMA5 (Hist ${mh.toFixed(2)}, RSI ${round2(rsi) ?? '—'})`,
      };
    }
    return null;
  },

  opening_drive_30m(ctx) {
    const { b, p, sameDay, vw, e9, e21, de5, stD, cprTc, cprBc, cprW } = ctx;
    if (!sameDay || b.istTime < '09:25' || b.istTime > '13:30' || vw == null || cprTc == null || cprBc == null || cprW == null || cprW > 0.65) return null;
    if (b.c > cprTc && p.c <= cprTc && b.c > vw && (de5 == null || b.c > de5) && stD === 1 && (e9 == null || e21 == null || e9 > e21) && isBullCandle(b)) {
      return {
        want: 'BUY',
        reason: `CPR Breakout > TC ₹${round2(cprTc)} (width ${cprW.toFixed(2)}%) above VWAP, Daily EMA5 & SuperTrend`,
      };
    }
    if (b.c < cprBc && p.c >= cprBc && b.c < vw && (de5 == null || b.c < de5) && stD === -1 && (e9 == null || e21 == null || e9 < e21) && isBearCandle(b)) {
      return {
        want: 'SELL',
        reason: `CPR Breakdown < BC ₹${round2(cprBc)} (width ${cprW.toFixed(2)}%) below VWAP, Daily EMA5 & SuperTrend`,
      };
    }
    return null;
  },

  orb_15m(ctx) {
    const { b, p, sameDay, barNo, vw, e9, e21, e200, rsi, adx, atr, slotRvol, hasSlotRvolHist, volRatio, oHi, oLo } = ctx;
    if (!sameDay || barNo < 3 || b.istTime < '09:30' || b.istTime >= '11:15' || oHi == null || oLo == null || vw == null || e9 == null || e21 == null) return null;
    const orbRng = oHi - oLo;
    const validRange = orbRng >= 0.4 * atr && orbRng <= 6.0 * atr;
    const effRvol = hasSlotRvolHist ? slotRvol : volRatio;
    const trendOk = validRange && (adx == null || adx >= 17) && effRvol >= 1.1;
    const buf = 0.08 * atr;
    if (trendOk && b.c > oHi + buf && p.c <= oHi + buf && b.c > vw && e9 > e21 && (e200 == null || b.c > e200) && isBullCandle(b) && (rsi == null || (rsi >= 52 && rsi <= 76))) {
      return {
        want: 'BUY',
        reason: `15m ORB High Breakout > ₹${round2(oHi)} above VWAP & EMA200 (${effRvol.toFixed(1)}x RVOL, ADX ${round2(adx) ?? '—'})`,
      };
    }
    if (trendOk && b.c < oLo - buf && p.c >= oLo - buf && b.c < vw && e9 < e21 && (e200 == null || b.c < e200) && isBearCandle(b) && (rsi == null || (rsi <= 48 && rsi >= 24))) {
      return {
        want: 'SELL',
        reason: `15m ORB Low Breakdown < ₹${round2(oLo)} below VWAP & EMA200 (${effRvol.toFixed(1)}x RVOL, ADX ${round2(adx) ?? '—'})`,
      };
    }
    return null;
  },

  bb_rsi_reversion(ctx) {
    const { b, p, sameDay, barNo, vw, vwapSd, rsi, pRsi, adx, atr, cprW, pdh, pdl, abVwapPct, ind, i } = ctx;
    const up = ind.bbUp[i];
    const mid = ind.bbMid[i];
    const lo = ind.bbLo[i];
    const pUp = ind.bbUp[i - 1];
    const pLo = ind.bbLo[i - 1];
    if (!sameDay || barNo < 4 || b.istTime < '09:40' || b.istTime > '14:20' || up == null || mid == null || lo == null || vw == null || rsi == null || pRsi == null) return null;
    const bwPct = mid > 0 ? ((up - lo) / mid) * 100 : 0;
    const regimeOk = bwPct >= 0.35 && (adx == null || adx <= 30) && abVwapPct >= 35 && abVwapPct <= 65 && (cprW == null || cprW >= 0.25);
    if (!regimeOk) return null;
    const stretchedLo = (b.l <= lo + 0.3 * atr || (pLo != null && p.l <= pLo + 0.3 * atr)) && (vwapSd == null || b.c <= vw - 1.25 * vwapSd) && (pdl == null || b.c >= pdl * 0.996);
    const stretchedHi = (b.h >= up - 0.3 * atr || (pUp != null && p.h >= pUp - 0.3 * atr)) && (vwapSd == null || b.c >= vw + 1.25 * vwapSd) && (pdh == null || b.c <= pdh * 1.004);
    if (stretchedLo && pRsi < 32 && rsi >= 32 && isBullCandle(b)) {
      return {
        want: 'BUY',
        reason: `Range-Regime RSI(${round2(pRsi)}→${round2(rsi)}) bounce off Lower BB & −1.25σ VWAP (ADX ${round2(adx) ?? '—'})`,
        customSl: b.c - Math.max(4.5 * atr, b.c * 0.0085),
        customTgt: Math.max(vw, b.c + Math.max(5.2 * atr, b.c * 0.010)),
      };
    }
    if (stretchedHi && pRsi > 68 && rsi <= 68 && isBearCandle(b)) {
      return {
        want: 'SELL',
        reason: `Range-Regime RSI(${round2(pRsi)}→${round2(rsi)}) fade off Upper BB & +1.25σ VWAP (ADX ${round2(adx) ?? '—'})`,
        customSl: b.c + Math.max(4.5 * atr, b.c * 0.0085),
        customTgt: Math.min(vw, b.c - Math.max(5.2 * atr, b.c * 0.010)),
      };
    }
    return null;
  },
};

/**
 * Evaluate one of the 8 intraday v4 strategies across the retained multi-day 5-min candle series.
 *
 * Strictly causal execution contract (zero look-ahead bias):
 * - Entries occur on bar `i` close within the strategy's active IST window using strictly causal
 *   multi-day indicators (EMA200, Daily EMA5, CPR, PDH/PDL/PDC, Time-of-Day Slot RVOL, VWAP ±σ)
 *   and optional cross-sectional Nifty 50 breadth (`marketBreadthByTs`).
 * - On bars `k > entryIdx` within the same session, active positions are evaluated for:
 *   1) Hard Stop-Loss / Armed Trailing Stop (ALWAYS checked BEFORE target if both hit in the same bar;
 *      gaps through stop fill conservatively at min(open, stop) for BUY / max(open, stop) for SELL).
 *   2) Limit Take-Profit Target (fills at exact target limit price, never claiming free gap bonus).
 *   3) 15:15 IST MIS Intraday Square-Off (`CLOSED`).
 *   4) Causal Trailing Stop update AFTER current bar exit checks (applies from bar `k + 1` onward).
 */
export function evaluateIntradayStrategy(
  rawCandles,
  strategyId = DEFAULT_INTRADAY_STRATEGY_ID,
  precomputedIndicators = null,
  marketBreadthByTs = null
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
  const signals = [];
  const trades = [];

  const evalRule = STRATEGY_EVALUATORS[strategy.id];

  let curDay = '';
  let pos = null;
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
        const fill = isBuy ? Math.min(b.o, activeSl) : Math.max(b.o, activeSl);
        closeOpenPos(fill, b, i, pos.trailActive ? 'TRAIL' : 'STOP');
      } else if (tgtHit) {
        closeOpenPos(pos.target, b, i, 'TARGET');
      } else if (b.istTime >= MIS_SQUARE_OFF_HHMM) {
        closeOpenPos(b.c, b, i, 'CLOSED');
      } else if (rp.trailActAtr != null) {
        const rawBarAtr = ind.atr14[i] ?? ind.atr10[i];
        const barAtr = rawBarAtr != null && rawBarAtr > 0 ? rawBarAtr : Math.max(b.c * 0.004, 0.05);
        const actDist = Math.max(rp.trailActAtr * pos.entryAtr, pos.price * 0.0055);
        const trailDist = Math.max(rp.trailDistAtr * barAtr, pos.price * 0.0035);
        if (isBuy) {
          if (b.h > pos.peak) pos.peak = b.h;
          if (pos.peak - pos.price >= actDist) {
            const rawCand = Math.max(pos.price * 1.001, pos.peak - trailDist);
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

    // Avoid opening-bell auction noise (< 09:25 IST), late-session square-off chop (>= 14:45 IST),
    // and over-trading beyond strategy's per-session signal cap.
    if (b.istTime < '09:25' || b.istTime >= '14:45') continue;
    if (daySignalCount >= rp.maxPerDay) continue;

    const vw = ind.vwap[i];
    const pVw = sameDay ? ind.vwap[i - 1] : null;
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
    const volAvg = optNum(ind.volSma20[i]) ?? 0;
    const volRatio = volAvg > 0 ? b.v / volAvg : 1;
    const slotRvol = ind.slotRvol ? (optNum(ind.slotRvol[i]) ?? 1) : 1;
    const barNo = ind.sessionBarIdx[i];
    const pdh = ind.prevDayHigh ? ind.prevDayHigh[i] : null;
    const pdl = ind.prevDayLow ? ind.prevDayLow[i] : null;
    const pdc = ind.prevDayClose ? ind.prevDayClose[i] : null;
    const dOp = ind.dayOpen ? ind.dayOpen[i] : null;
    const oHi = ind.orbHigh[i];
    const oLo = ind.orbLow[i];
    const stD = ind.stDir[i];
    const pStD = ind.stDir[i - 1];
    const stVal = ind.stLine[i];
    const brRec = marketBreadthByTs && typeof marketBreadthByTs.get === 'function' ? marketBreadthByTs.get(b.ts) : null;
    const abVwapPct = brRec && Number.isFinite(brRec.aboveVwapPct) ? brRec.aboveVwapPct : 50;

    const evalHit = evalRule
      ? evalRule({
          b, p, sameDay, barNo, vw, pVw, vwapSd, e9, e21, e50, e200, de5,
          cprTc, cprBc, cprW, rsi, pRsi, adx, atr, volRatio, slotRvol, hasSlotRvolHist,
          pdh, pdl, pdc, dOp, oHi, oLo, stD, pStD, stVal, abVwapPct, ind, i,
        })
      : null;
    const want = evalHit?.want || null;
    const reason = evalHit?.reason || '';
    const customSl = evalHit?.customSl ?? null;
    const customTgt = evalHit?.customTgt ?? null;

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

  // Mark-to-market any final active position against the latest candle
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
  marketBreadthByTs = null
) {
  if (!symbol || !targetIstDate || !Array.isArray(candles) || !candles.length) return [];
  const evalRes = precomputedEval || evaluateIntradayStrategy(candles, strategyId, precomputedIndicators, marketBreadthByTs);
  const daySigs = evalRes.signals.filter((s) => s.istDate === targetIstDate);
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
