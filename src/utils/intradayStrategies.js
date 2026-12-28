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
  computeTradeBookStats,
  describeTradeSettlement,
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
  computeIntradayIndicators,
  computeIntradayMarketBreadth,
  computeTradeBookStats,
  describeTradeSettlement,
  formatIstParts,
  getIstDateAndHhmm,
  getPurgeCutoffDate,
  isTradeTargetMet,
  isValidIntradayTradeStatus,
  pruneCandlesToMaxDays,
  shouldPurgeTradeDate,
};

const MIN_REVERSAL_COOLDOWN_BARS = 8; // 40 min minimum hold if reversals are ever enabled
const MIS_SQUARE_OFF_HHMM = INTRADAY_AUTO_SETTLE_HHMM; // Auto-settle any open trade 10 mins before NSE 15:30 IST close (15:20 IST)

export const INTRADAY_STRATEGIES = [
  {
    id: 'alpha_consensus',
    name: 'Institutional Alpha Consensus',
    shortName: 'Alpha Consensus',
    category: '6-Pillar Alpha',
    badge: 'Top Return',
    overlays: ['vwap', 'ema9', 'ema200', 'supertrend', 'cpr', 'pdc'],
    summary: 'Walk-forward optimized (64D Nifty 50) 6-pillar flagship selecting the highest-edge setup per stock/day across Gap-Fill, TTM Squeeze, Tight CPR, VWAP Reclaim, 15m-HTF SuperTrend, and MACD with per-pillar runner exits.',
    buyRule: '1/day A+: Gap-Down (-0.35% to -2.8%) reclaim (09:20–10:15), OR TTM Squeeze release > VWAP/EMA200/DailyEMA5, OR Narrow CPR breakout, OR VWAP Fair-Value Reclaim, OR 15m-HTF SuperTrend flip, OR Tight MACD cross.',
    sellRule: '1/day A+: Gap-Up (+0.35% to +2.8%) VWAP fade (09:20–10:15), OR TTM Squeeze breakdown < VWAP/EMA200/DailyEMA5, OR Narrow CPR breakdown, OR VWAP Rejection, OR 15m-HTF SuperTrend flip, OR Tight MACD cross.',
  },
  {
    id: 'trend_sniper',
    name: 'Trend & Squeeze Sniper',
    shortName: 'Trend Sniper',
    category: 'Low-DD Alpha',
    badge: '10× Ret/DD',
    overlays: ['vwap', 'ema9', 'ema200', 'supertrend', 'cpr', 'bb'],
    summary: 'Low-drawdown 5-pillar trend & volatility composite (zero gap-shock exposure) combining TTM Squeeze, Narrow CPR Breakout, VWAP Reclaim, 15m-HTF SuperTrend, and Tight MACD with 10× return-to-drawdown.',
    buyRule: '09:25–14:45 IST (1/day): TTM Squeeze expansion, Narrow CPR breakout, VWAP Reclaim, 15m-HTF SuperTrend bull flip, or Tight MACD cross — all breadth & ADR-exhaustion filtered.',
    sellRule: '09:25–14:45 IST (1/day): TTM Squeeze breakdown, Narrow CPR breakdown, VWAP Rejection, 15m-HTF SuperTrend bear flip, or Tight MACD cross — all breadth & ADR-exhaustion filtered.',
  },
  {
    id: 'gap_fill_reversion',
    name: 'Opening Gap-Fill Mean Reversion',
    shortName: 'Gap-Fill',
    category: 'Gap Reversion',
    badge: 'High Edge',
    overlays: ['pdc', 'vwap'],
    summary: 'Tape-protected opening imbalance fade (09:20–10:15 IST) capturing 0.35%–2.8% overnight gaps with mega-index-gap protection (|Nifty gap| <= 1.25%), Nifty 15m momentum check, and runner exits into 15:20 auto-settle.',
    buyRule: '09:20–10:15 IST: Gap-Down (-0.35% to -2.8% vs PDC, |Nifty gap| <= 1.25%) reclaiming VWAP or bullish bar below PDC, breadth >= 44%, Nifty 15m mom >= -0.10%; 1/day runner exit.',
    sellRule: '09:20–10:15 IST: Gap-Up (+0.35% to +2.8% vs PDC, |Nifty gap| <= 1.25%) rejected < VWAP with bearish bar above PDC, breadth <= 54%, Nifty 15m mom <= +0.10%; 1/day runner exit.',
  },
  {
    id: 'ttm_squeeze_break',
    name: 'TTM Volatility Squeeze Breakout',
    shortName: 'TTM Squeeze',
    category: 'Volatility Coil',
    badge: 'Peak PF',
    overlays: ['bb', 'vwap', 'ema9', 'ema200'],
    summary: 'Institutional volatility compression release firing when Bollinger(20,2) exits a tight Keltner (< 3.2×ATR) squeeze aligned with VWAP, EMA9/21, EMA200, Daily EMA5, Slot RVOL, breadth, and ADR room.',
    buyRule: '09:30–14:15 IST (ex-lunch): Squeeze releases with strong bullish close > VWAP, EMA9 > EMA21, > EMA200 & Daily EMA5, Slot RVOL >= 1.0x, breadth >= 52%, ADR used <= 85%.',
    sellRule: '09:30–14:15 IST (ex-lunch): Squeeze releases with strong bearish close < VWAP, EMA9 < EMA21, < EMA200 & Daily EMA5, Slot RVOL >= 1.0x, breadth <= 48%, ADR used <= 85%.',
  },
  {
    id: 'supertrend_rsi',
    name: 'SuperTrend (10,3.5) + 15m HTF',
    shortName: 'SuperTrend',
    category: 'Multi-TF Trend',
    badge: 'High PF',
    overlays: ['supertrend', 'vwap', 'ema200'],
    summary: 'ATR-adaptive SuperTrend(10,3.5) flips gated by causal 15-minute EMA(8/21) higher-timeframe trend, 15-day EMA(200), 5-day Daily EMA, Session VWAP, and Nifty 50 breadth (52/48) with runner trailing.',
    buyRule: 'Ex-lunch: SuperTrend(10,3.5) bull flip > VWAP, EMA200 & Daily EMA5 with 15m HTF bullish, breadth >= 52%, green close, RSI 50–74 (1/day, wide runner trail).',
    sellRule: 'Ex-lunch: SuperTrend(10,3.5) bear flip < VWAP, EMA200 & Daily EMA5 with 15m HTF bearish, breadth <= 48%, red close, RSI 26–50 (1/day, wide runner trail).',
  },
  {
    id: 'vwap_ema',
    name: 'VWAP Fair-Value Reclaim + EMA200',
    shortName: 'VWAP Reclaim',
    category: 'Fair Value',
    badge: '66% +Days',
    overlays: ['vwap', 'ema9', 'ema200'],
    summary: 'Institutional fair-value entry catching fresh VWAP + EMA(9) reclaims aligned with 15-day EMA(200), Time-of-Day Slot RVOL >= 1.1x, and Nifty 50 breadth — delivering 66% profitable sessions.',
    buyRule: '09:35–14:00 IST (ex-lunch): Fresh close from < VWAP to > VWAP & EMA9 (<= 1.2 ATR from VWAP), > EMA200, Slot RVOL >= 1.1x, breadth >= 52%, RSI 48–68.',
    sellRule: '09:35–14:00 IST (ex-lunch): Fresh close from > VWAP to < VWAP & EMA9 (<= 1.2 ATR from VWAP), < EMA200, Slot RVOL >= 1.1x, breadth <= 48%, RSI 32–52.',
  },
  {
    id: 'opening_drive_30m',
    name: 'CPR Structural Breakout + Daily Trend',
    shortName: 'CPR Breakout',
    category: 'Pivot Breakout',
    badge: 'Tight CPR',
    overlays: ['cpr', 'vwap', 'supertrend'],
    summary: 'Coiled Central Pivot Range (CPR <= 0.55% width) breakout aligned with 5-day Daily EMA, Session VWAP, SuperTrend, strong Nifty 50 breadth (56/44), and ADR <= 85% exhaustion guard.',
    buyRule: '09:25–13:30 IST: Tight CPR (<= 0.55%) breakout > CPR TC & VWAP, > Daily EMA5, SuperTrend Bullish, breadth >= 56%, ADR used <= 85%, strong bull bar.',
    sellRule: '09:25–13:30 IST: Tight CPR (<= 0.55%) breakdown < CPR BC & VWAP, < Daily EMA5, SuperTrend Bearish, breadth <= 44%, ADR used <= 85%, strong bear bar.',
  },
  {
    id: 'orb_15m',
    name: '15-Min ORB Failure Trap (Stop-Hunt)',
    shortName: 'ORB Trap',
    category: 'Smart Trap',
    badge: 'Best OOS',
    overlays: ['orb', 'vwap'],
    summary: 'Institutional stop-hunt reversal fading failed 15-minute ORB breakouts when price slams back inside the opening range aligned with Daily EMA5, Nifty breadth, and 15m index momentum.',
    buyRule: '09:35–12:30 IST: Prior bar breaks below 15m ORB Low, current strong bull bar reclaims > ORB Low with Daily EMA5 support, breadth >= 48%, Nifty 15m mom >= -0.08%.',
    sellRule: '09:35–12:30 IST: Prior bar breaks above 15m ORB High, current strong bear bar slams < ORB High with Daily EMA5 cap, breadth <= 52%, Nifty 15m mom <= +0.08%.',
  },
  {
    id: 'ema_macd_cross',
    name: 'Early MACD Signal + VWAP + RVOL',
    shortName: 'MACD + VWAP',
    category: 'Momentum Turn',
    badge: '61% WR',
    overlays: ['vwap', 'ema9', 'ema21', 'ema200'],
    summary: 'High-precision MACD(12,26,9) zero-line inflection triggered right near Session VWAP (<= 1.4 ATR), anchored to EMA200, Daily EMA5, Slot RVOL >= 1.1x, breadth (54/46), and ADR <= 85%.',
    buyRule: '09:30–14:15 IST (ex-lunch): MACD Histogram turns > 0 near/above VWAP (<= 1.4 ATR), > EMA200 & Daily EMA5, Slot RVOL >= 1.1x, breadth >= 54%, ADR <= 85%, strong bull bar, RSI 48–68.',
    sellRule: '09:30–14:15 IST (ex-lunch): MACD Histogram turns < 0 near/below VWAP (<= 1.4 ATR), < EMA200 & Daily EMA5, Slot RVOL >= 1.1x, breadth <= 46%, ADR <= 85%, strong bear bar, RSI 32–52.',
  },
  {
    id: 'bb_rsi_reversion',
    name: 'Range-Regime BB + VWAP-SD Reversion',
    shortName: 'BB + VWAP-SD',
    category: 'Mean Reversion',
    badge: 'Low DD',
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

const GAP_RUNNER_RP = { maxPerDay: 1, allowReversal: false, slAtr: 4.8, minSlPct: 0.90, tgtAtr: 14.0, minTgtPct: 2.60, trailActAtr: null, trailDistAtr: null };
const TREND_RUNNER_RP = { maxPerDay: 1, allowReversal: false, slAtr: 4.8, minSlPct: 0.85, tgtAtr: 12.5, minTgtPct: 2.20, trailActAtr: 5.5, trailDistAtr: 2.8 };
const CLEAN_RUNNER_RP = { maxPerDay: 1, allowReversal: false, slAtr: 4.5, minSlPct: 0.80, tgtAtr: 10.0, minTgtPct: 1.80, trailActAtr: 4.4, trailDistAtr: 2.4 };
const RANGE_REV_RP = { maxPerDay: 1, allowReversal: false, slAtr: 4.5, minSlPct: 0.85, tgtAtr: 7.5, minTgtPct: 1.30, trailActAtr: 4.0, trailDistAtr: 2.2 };

const RISK_PROFILES = {
  alpha_consensus: TREND_RUNNER_RP,
  trend_sniper: TREND_RUNNER_RP,
  gap_fill_reversion: GAP_RUNNER_RP,
  ttm_squeeze_break: TREND_RUNNER_RP,
  supertrend_rsi: TREND_RUNNER_RP,
  vwap_ema: CLEAN_RUNNER_RP,
  opening_drive_30m: TREND_RUNNER_RP,
  orb_15m: TREND_RUNNER_RP,
  ema_macd_cross: CLEAN_RUNNER_RP,
  bb_rsi_reversion: RANGE_REV_RP,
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

function isBullCandle(bar, minRatio = 0.52) {
  return bar.c > bar.o && (bar.h > bar.l ? (bar.c - bar.l) / (bar.h - bar.l) >= minRatio : true);
}

function fmtPx(v) {
  const n = optNum(v);
  if (n == null) return '—';
  const r = Math.round(n * 100) / 100;
  return `₹${Math.abs(r).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function isBearCandle(bar, minRatio = 0.52) {
  return bar.c < bar.o && (bar.h > bar.l ? (bar.h - bar.c) / (bar.h - bar.l) >= minRatio : true);
}

function evalGapFill(ctx, prefix = '') {
  const { b, sameDay, vw, atr, pdc, dOp, abVwapPct, niftyGapPct, nifty15mMomPct } = ctx;
  if (!sameDay || b.istTime < '09:20' || b.istTime > '10:15' || pdc == null || pdc <= 0 || dOp == null || dOp <= 0 || vw == null) return null;
  if (Math.abs(niftyGapPct) > 1.25) return null;
  const gapPct = ((dOp - pdc) / pdc) * 100;
  if (gapPct <= -0.35 && gapPct >= -2.8 && b.c < pdc - 0.2 * atr && (b.c > vw || isBullCandle(b, 0.52)) && abVwapPct >= 44 && nifty15mMomPct >= -0.10) {
    return {
      want: 'BUY',
      riskProfile: GAP_RUNNER_RP,
      reason: `${prefix}Gap-Down ${gapPct.toFixed(2)}% reclaimed below PDC ${fmtPx(pdc)} (VWAP ${fmtPx(vw)}, breadth ${abVwapPct.toFixed(0)}%)`,
    };
  }
  if (gapPct >= 0.35 && gapPct <= 2.8 && b.c > pdc + 0.2 * atr && b.c < vw && isBearCandle(b, 0.52) && abVwapPct <= 54 && nifty15mMomPct <= 0.10) {
    return {
      want: 'SELL',
      riskProfile: GAP_RUNNER_RP,
      reason: `${prefix}Gap-Up +${gapPct.toFixed(2)}% rejected < VWAP ${fmtPx(vw)} above PDC ${fmtPx(pdc)} (breadth ${abVwapPct.toFixed(0)}%)`,
    };
  }
  return null;
}

function evalTtmSqueeze(ctx, prefix = '') {
  const { b, sameDay, vw, e9, e21, e200, de5, slotRvol, hasSlotRvolHist, abVwapPct, adrUsed, bbSqueeze, pBbSqueeze } = ctx;
  if (!sameDay || b.istTime < '09:30' || b.istTime > '14:15' || (b.istTime >= '11:30' && b.istTime < '12:30')) return null;
  if (vw == null || e9 == null || e21 == null || !pBbSqueeze || bbSqueeze) return null;
  const rvolOk = slotRvol >= 1.0 || !hasSlotRvolHist;
  if (b.c > vw && e9 > e21 && (e200 == null || b.c > e200) && (de5 == null || b.c >= de5 * 0.995) && abVwapPct >= 52 && rvolOk && adrUsed <= 0.85 && isBullCandle(b, 0.55)) {
    return {
      want: 'BUY',
      riskProfile: TREND_RUNNER_RP,
      reason: `${prefix}TTM Volatility Squeeze expansion > VWAP ${fmtPx(vw)}, EMA200 & Daily EMA5 (RVOL ${slotRvol.toFixed(1)}x, breadth ${abVwapPct.toFixed(0)}%)`,
    };
  }
  if (b.c < vw && e9 < e21 && (e200 == null || b.c < e200) && (de5 == null || b.c <= de5 * 1.005) && abVwapPct <= 48 && rvolOk && adrUsed <= 0.85 && isBearCandle(b, 0.55)) {
    return {
      want: 'SELL',
      riskProfile: TREND_RUNNER_RP,
      reason: `${prefix}TTM Volatility Squeeze breakdown < VWAP ${fmtPx(vw)}, EMA200 & Daily EMA5 (RVOL ${slotRvol.toFixed(1)}x, breadth ${abVwapPct.toFixed(0)}%)`,
    };
  }
  return null;
}

function evalCprBreakout(ctx, prefix = '') {
  const { b, p, sameDay, vw, de5, stD, cprTc, cprBc, cprW, abVwapPct, adrUsed } = ctx;
  if (!sameDay || b.istTime < '09:25' || b.istTime > '13:30' || vw == null || cprTc == null || cprBc == null || cprW == null || cprW > 0.55) return null;
  if (b.c > cprTc && p.c <= cprTc && b.c > vw && (de5 == null || b.c > de5) && stD === 1 && abVwapPct >= 56 && adrUsed <= 0.85 && isBullCandle(b, 0.55)) {
    return {
      want: 'BUY',
      riskProfile: TREND_RUNNER_RP,
      reason: `${prefix}Tight CPR Breakout > TC ${fmtPx(cprTc)} (width ${cprW.toFixed(2)}%, breadth ${abVwapPct.toFixed(0)}%) above VWAP, Daily EMA5 & SuperTrend`,
    };
  }
  if (b.c < cprBc && p.c >= cprBc && b.c < vw && (de5 == null || b.c < de5) && stD === -1 && abVwapPct <= 44 && adrUsed <= 0.85 && isBearCandle(b, 0.55)) {
    return {
      want: 'SELL',
      riskProfile: TREND_RUNNER_RP,
      reason: `${prefix}Tight CPR Breakdown < BC ${fmtPx(cprBc)} (width ${cprW.toFixed(2)}%, breadth ${abVwapPct.toFixed(0)}%) below VWAP, Daily EMA5 & SuperTrend`,
    };
  }
  return null;
}

function evalVwapReclaim(ctx, prefix = '') {
  const { b, p, sameDay, vw, pVw, e9, e200, rsi, atr, slotRvol, hasSlotRvolHist, abVwapPct } = ctx;
  if (!sameDay || b.istTime < '09:35' || b.istTime > '14:00' || (b.istTime >= '11:30' && b.istTime < '12:30') || vw == null || pVw == null || e9 == null) return null;
  const rvolOk = slotRvol >= 1.1 || !hasSlotRvolHist;
  if (p.c < pVw && b.c > vw && b.c > e9 && isBullCandle(b, 0.52) && (b.c - vw) <= 1.2 * atr && rvolOk && abVwapPct >= 52 && (e200 == null || b.c > e200) && (rsi == null || (rsi >= 48 && rsi <= 68))) {
    return {
      want: 'BUY',
      riskProfile: CLEAN_RUNNER_RP,
      reason: `${prefix}Fresh VWAP Reclaim > ${fmtPx(vw)} & EMA9/200 (RVOL ${slotRvol.toFixed(1)}x, breadth ${abVwapPct.toFixed(0)}%, RSI ${round2(rsi) ?? '—'})`,
    };
  }
  if (p.c > pVw && b.c < vw && b.c < e9 && isBearCandle(b, 0.52) && (vw - b.c) <= 1.2 * atr && rvolOk && abVwapPct <= 48 && (e200 == null || b.c < e200) && (rsi == null || (rsi <= 52 && rsi >= 32))) {
    return {
      want: 'SELL',
      riskProfile: CLEAN_RUNNER_RP,
      reason: `${prefix}Fresh VWAP Rejection < ${fmtPx(vw)} & EMA9/200 (RVOL ${slotRvol.toFixed(1)}x, breadth ${abVwapPct.toFixed(0)}%, RSI ${round2(rsi) ?? '—'})`,
    };
  }
  return null;
}

function evalSuperTrendHtf(ctx, prefix = '') {
  const { b, sameDay, vw, e200, de5, rsi, stD, pStD, stVal, abVwapPct, bar15Trend } = ctx;
  if (!sameDay || b.istTime < '09:30' || (b.istTime >= '11:15' && b.istTime < '12:30') || stD === 0 || pStD === 0 || stD === pStD || vw == null || stVal == null) return null;
  if (stD === 1 && abVwapPct >= 52 && b.c > b.o && b.c > vw && (e200 == null || b.c > e200) && (de5 == null || b.c >= de5 * 0.995) && bar15Trend >= 0 && (rsi == null || (rsi >= 50 && rsi <= 74))) {
    return {
      want: 'BUY',
      riskProfile: TREND_RUNNER_RP,
      reason: `${prefix}SuperTrend(10,3.5) bull flip > ${fmtPx(stVal)}, VWAP, EMA200 & 15m HTF (breadth ${abVwapPct.toFixed(0)}%, RSI ${round2(rsi) ?? '—'})`,
    };
  }
  if (stD === -1 && abVwapPct <= 48 && b.c < b.o && b.c < vw && (e200 == null || b.c < e200) && (de5 == null || b.c <= de5 * 1.005) && bar15Trend <= 0 && (rsi == null || (rsi <= 50 && rsi >= 26))) {
    return {
      want: 'SELL',
      riskProfile: TREND_RUNNER_RP,
      reason: `${prefix}SuperTrend(10,3.5) bear flip < ${fmtPx(stVal)}, VWAP, EMA200 & 15m HTF (breadth ${abVwapPct.toFixed(0)}%, RSI ${round2(rsi) ?? '—'})`,
    };
  }
  return null;
}

function evalMacdTight(ctx, prefix = '') {
  const { b, sameDay, vw, e200, de5, rsi, atr, slotRvol, hasSlotRvolHist, adrUsed, ind, i, abVwapPct } = ctx;
  const mh = ind.macdHist[i];
  const pMh = ind.macdHist[i - 1];
  if (!sameDay || b.istTime < '09:30' || b.istTime > '14:15' || (b.istTime >= '11:30' && b.istTime < '12:30') || vw == null || mh == null || pMh == null) return null;
  const rvolOk = slotRvol >= 1.1 || !hasSlotRvolHist;
  if (pMh <= 0 && mh > 0 && abVwapPct >= 54 && b.c > vw && (b.c - vw) <= 1.4 * atr && (e200 == null || b.c > e200) && (de5 == null || b.c > de5) && rvolOk && adrUsed <= 0.85 && isBullCandle(b, 0.55) && (rsi == null || (rsi >= 48 && rsi <= 68))) {
    return {
      want: 'BUY',
      riskProfile: CLEAN_RUNNER_RP,
      reason: `${prefix}MACD Signal Cross > 0 near VWAP ${fmtPx(vw)}, > EMA200 & Daily EMA5 (RVOL ${slotRvol.toFixed(1)}x, Hist +${mh.toFixed(2)})`,
    };
  }
  if (pMh >= 0 && mh < 0 && abVwapPct <= 46 && b.c < vw && (vw - b.c) <= 1.4 * atr && (e200 == null || b.c < e200) && (de5 == null || b.c < de5) && rvolOk && adrUsed <= 0.85 && isBearCandle(b, 0.55) && (rsi == null || (rsi <= 52 && rsi >= 32))) {
    return {
      want: 'SELL',
      riskProfile: CLEAN_RUNNER_RP,
      reason: `${prefix}MACD Signal Cross < 0 near VWAP ${fmtPx(vw)}, < EMA200 & Daily EMA5 (RVOL ${slotRvol.toFixed(1)}x, Hist ${mh.toFixed(2)})`,
    };
  }
  return null;
}

const STRATEGY_EVALUATORS = {
  alpha_consensus(ctx) {
    return (
      evalGapFill(ctx, 'Alpha · ') ||
      evalTtmSqueeze(ctx, 'Alpha · ') ||
      evalCprBreakout(ctx, 'Alpha · ') ||
      evalVwapReclaim(ctx, 'Alpha · ') ||
      evalSuperTrendHtf(ctx, 'Alpha · ') ||
      evalMacdTight(ctx, 'Alpha · ')
    );
  },

  trend_sniper(ctx) {
    return (
      evalTtmSqueeze(ctx, 'Sniper · ') ||
      evalCprBreakout(ctx, 'Sniper · ') ||
      evalVwapReclaim(ctx, 'Sniper · ') ||
      evalSuperTrendHtf(ctx, 'Sniper · ') ||
      evalMacdTight(ctx, 'Sniper · ')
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
    const { b, p, sameDay, barNo, vw, de5, atr, oHi, oLo, abVwapPct, nifty15mMomPct } = ctx;
    if (!sameDay || barNo < 4 || b.istTime < '09:35' || b.istTime > '12:30' || oHi == null || oLo == null || vw == null) return null;
    const orbRng = oHi - oLo;
    if (orbRng < 0.35 * atr || orbRng > 6.5 * atr) return null;
    const bearTrap = p.l < oLo && p.c < oLo && b.c > oLo && isBullCandle(b, 0.55)
      && abVwapPct >= 48 && nifty15mMomPct >= -0.08 && (de5 == null || b.c >= de5 * 0.995);
    const bullTrap = p.h > oHi && p.c > oHi && b.c < oHi && isBearCandle(b, 0.55)
      && abVwapPct <= 52 && nifty15mMomPct <= 0.08 && (de5 == null || b.c <= de5 * 1.005);
    if (bearTrap) {
      return {
        want: 'BUY',
        riskProfile: TREND_RUNNER_RP,
        reason: `15m ORB Bear Trap reclaim > ORB Low ${fmtPx(oLo)} (Daily EMA5 support, breadth ${abVwapPct.toFixed(0)}%)`,
      };
    }
    if (bullTrap) {
      return {
        want: 'SELL',
        riskProfile: TREND_RUNNER_RP,
        reason: `15m ORB Bull Trap rejection < ORB High ${fmtPx(oHi)} (Daily EMA5 cap, breadth ${abVwapPct.toFixed(0)}%)`,
      };
    }
    return null;
  },

  ema_macd_cross(ctx) {
    return evalMacdTight(ctx, '');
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
    if (stretchedLo && pRsi < 32 && rsi >= 32 && isBullCandle(b, 0.52)) {
      return {
        want: 'BUY',
        riskProfile: RANGE_REV_RP,
        reason: `Range-Regime RSI(${round2(pRsi)}→${round2(rsi)}) bounce off Lower BB & −1.25σ VWAP (ADX ${round2(adx) ?? '—'})`,
      };
    }
    if (stretchedHi && pRsi > 68 && rsi <= 68 && isBearCandle(b, 0.52)) {
      return {
        want: 'SELL',
        riskProfile: RANGE_REV_RP,
        reason: `Range-Regime RSI(${round2(pRsi)}→${round2(rsi)}) fade off Upper BB & +1.25σ VWAP (ADX ${round2(adx) ?? '—'})`,
      };
    }
    return null;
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
  const signals = [];
  const trades = [];

  const evalRule = STRATEGY_EVALUATORS[strategy.id];

  let curDay = '';
  let pos = null;
  let daySignalCount = 0;

  const formatExitReason = (statusCode, exPx, exitTimeIst, pnlPct, closeTag = '') => {
    const pxLabel = `₹${Number(exPx).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    const timePart = exitTimeIst ? ` (${exitTimeIst} IST)` : '';
    if (statusCode === 'TARGET') return `Target hit @ ${pxLabel}${timePart}`;
    if (statusCode === 'STOP') return `Stop-Loss hit @ ${pxLabel}${timePart}`;
    if (statusCode === 'TRAIL') return `Trailing Stop hit @ ${pxLabel}${timePart} · profit locked`;
    if (statusCode === 'REVERSED') return `Settled on Reversal @ ${pxLabel}${timePart}`;
    const outcome = pnlPct > 0 ? 'Profit' : pnlPct < 0 ? 'Loss' : 'Flat';
    if (closeTag === 'AUTO_SETTLE_1520' || (exitTimeIst && exitTimeIst >= MIS_SQUARE_OFF_HHMM)) {
      return `Auto-settled 10m pre-close${timePart} @ current price ${pxLabel} (${outcome})`;
    }
    return `Auto-settled at session close${timePart} @ ${pxLabel} (${outcome})`;
  };

  const closeOpenPos = (exitPrice, exitBar, exitIdx, statusCode, closeTag = '', exitTimeOverride = '') => {
    if (!pos) return;
    const exPx = round2(exitPrice);
    const rawPct = pos.price > 0
      ? (pos.side === 'BUY'
          ? ((exPx - pos.price) / pos.price) * 100
          : ((pos.price - exPx) / pos.price) * 100)
      : 0;
    const pnlPct = Number(rawPct.toFixed(2)) || 0;
    const exitTimeIst = exitTimeOverride || exitBar.istTime;
    const exitReason = formatExitReason(statusCode, exPx, exitTimeIst, pnlPct, closeTag);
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
        } else if (posRp.trailActAtr != null) {
          const rawBarAtr = ind.atr14[i] ?? ind.atr10[i];
          const barAtr = rawBarAtr != null && rawBarAtr > 0 ? rawBarAtr : Math.max(b.c * 0.004, 0.05);
          const actDist = Math.max(posRp.trailActAtr * pos.entryAtr, pos.price * 0.0055);
          const trailDist = Math.max(posRp.trailDistAtr * barAtr, pos.price * 0.0035);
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
    }

    // Avoid opening-bell 09:15 auction noise (< 09:20 IST), late-session square-off chop (>= 14:45 IST),
    // and over-trading beyond strategy's per-session signal cap.
    if (b.istTime < '09:20' || b.istTime >= '14:45') continue;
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
          b, p, sameDay, barNo, vw, pVw, vwapSd, e9, e21, e50, e200, de5,
          cprTc, cprBc, cprW, rsi, pRsi, adx, atr, volRatio, slotRvol, hasSlotRvolHist,
          pdh, pdl, pdc, dOp, oHi, oLo, stD, pStD, stVal, adrUsed, bar15Trend, bbSqueeze, pBbSqueeze,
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
    const nowDate = opts?.nowDate instanceof Date && !Number.isNaN(opts.nowDate.getTime()) ? opts.nowDate : null;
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
