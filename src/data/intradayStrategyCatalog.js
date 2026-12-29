// Static catalog & risk profiles for the 10 walk-forward optimized v5 Nifty 50 intraday strategies.
// Shared across Node server (intradayFetcher.mjs) and React frontend.

import { DEFAULT_INTRADAY_STRATEGY_ID } from '../utils/intradayConstants.js';

export const INTRADAY_STRATEGIES = [
  {
    id: 'alpha_consensus',
    name: 'Institutional Alpha Consensus',
    shortName: 'Alpha Consensus',
    category: '10-Pillar Alpha',
    badge: 'Top Net Return',
    overlays: ['vwap', 'ema9', 'ema200', 'supertrend', 'cpr', 'orb', 'pdc'],
    summary: 'Walk-forward & MIS-charge optimized 10-pillar flagship selecting the highest-edge setup per stock/day across Gap-Fill, 1-or-2-Bar PDH/PDL & 3D Swing Sweeps, 15m ORB Trap, Tight CPR, Fresh TTM Squeeze, AM SuperTrend, VWAP Reclaim, AM MACD, and BB/±2.05σ VWAP Exhaustion.',
    buyRule: '1/day A+ (ATR >= 0.16%): Gap-Down reclaim, OR PDL / 3D Swing Low liquidity sweep, OR 15m ORB Bear Trap, OR Tight CPR breakout, OR Fresh TTM Squeeze, OR AM SuperTrend flip, OR VWAP Reclaim, OR AM MACD cross, OR BB/±2.05σ VWAP bounce.',
    sellRule: '1/day A+ (ATR >= 0.16%): Gap-Up VWAP fade, OR PDH / 3D Swing High liquidity sweep, OR 15m ORB Bull Trap, OR Tight CPR breakdown, OR Fresh TTM Squeeze, OR AM SuperTrend flip, OR VWAP Rejection, OR AM MACD cross, OR BB/±2.05σ VWAP fade.',
  },
  {
    id: 'trend_sniper',
    name: 'Trend & Squeeze Sniper',
    shortName: 'Trend Sniper',
    category: 'Low-DD Alpha',
    badge: 'Low-DD Net+',
    overlays: ['vwap', 'ema9', 'ema200', 'supertrend', 'cpr', 'orb', 'bb'],
    summary: 'Low-drawdown 9-pillar intraday trend, liquidity-sweep & range composite (zero overnight gap-fade exposure) combining 1-or-2-Bar PDH/PDL & 3D Swing Sweeps, 15m ORB Trap, Narrow CPR, Fresh TTM Squeeze, AM SuperTrend, VWAP Reclaim, AM MACD, and BB/±2.05σ VWAP Exhaustion.',
    buyRule: '09:30–14:20 IST (1/day, ATR >= 0.16%): PDL or 3D Swing Low sweep, 15m ORB Bear Trap, Tight CPR breakout, Fresh TTM Squeeze, AM SuperTrend bull flip, VWAP Reclaim (> Daily EMA5), AM MACD cross, or BB/±2.05σ VWAP bounce.',
    sellRule: '09:30–14:20 IST (1/day, ATR >= 0.16%): PDH or 3D Swing High sweep, 15m ORB Bull Trap, Tight CPR breakdown, Fresh TTM Squeeze, AM SuperTrend bear flip, VWAP Rejection (< Daily EMA5), AM MACD cross, or BB/±2.05σ VWAP fade.',
  },
  {
    id: 'gap_fill_reversion',
    name: 'Opening Gap-Fill Mean Reversion',
    shortName: 'Gap-Fill',
    category: 'Gap Reversion',
    badge: 'High Edge',
    overlays: ['pdc', 'vwap'],
    summary: 'Breadth & trend-protected opening imbalance fade (09:20–10:30 IST) capturing 0.35%–2.8% overnight gaps with Daily EMA5 anti-knife guard (±1.5%), majority breadth alignment (>=50%/<=50%), ATR >= 0.16% cost floor, mega-index-gap protection, and breakeven-locked (+0.95% → +0.10%) 2.0% runner exits.',
    buyRule: '09:20–10:30 IST (ATR >= 0.16%): Gap-Down (-0.35% to -2.8% vs PDC, |Nifty gap| <= 1.25%) reclaiming VWAP or bullish bar below PDC, within 1.5% of Daily EMA5, breadth >= 50%, Nifty 15m mom >= -0.10%; breakeven-protected runner exit.',
    sellRule: '09:20–10:30 IST (ATR >= 0.16%): Gap-Up (+0.35% to +2.8% vs PDC, |Nifty gap| <= 1.25%) rejected < VWAP with bearish bar above PDC, within 1.5% of Daily EMA5, breadth <= 50%, Nifty 15m mom <= +0.10%; breakeven-protected runner exit.',
  },
  {
    id: 'ttm_squeeze_break',
    name: 'TTM Volatility Squeeze Breakout',
    shortName: 'TTM Squeeze',
    category: 'Volatility Coil',
    badge: 'Fresh Coil',
    overlays: ['bb', 'vwap', 'ema9', 'ema200'],
    summary: 'Post-open volatility-coil breakout (09:45–14:15 IST) firing when Bollinger(20,2) exits a tight Keltner squeeze with warmed-up ADX (12–28) near VWAP (<= 1.75 ATR), aligned with SuperTrend, 15m HTF, EMA9/21, EMA200, Daily EMA5, RVOL, breadth, and ADR <= 85%.',
    buyRule: '09:45–14:15 IST (ex-lunch, ATR >= 0.16%): Fresh squeeze release (ADX 12–28, <= 1.75 ATR from VWAP) with SuperTrend bull, 15m HTF >= 0, strong bull close > VWAP, EMA9 > EMA21, > EMA200 & Daily EMA5, RVOL >= 1.0x, breadth >= 52%, ADR <= 85%.',
    sellRule: '09:45–14:15 IST (ex-lunch, ATR >= 0.16%): Fresh squeeze breakdown (ADX 12–28, <= 1.75 ATR from VWAP) with SuperTrend bear, 15m HTF <= 0, strong bear close < VWAP, EMA9 < EMA21, < EMA200 & Daily EMA5, RVOL >= 1.0x, breadth <= 48%, ADR <= 85%.',
  },
  {
    id: 'supertrend_rsi',
    name: 'SuperTrend (10,3.5) + 15m HTF',
    shortName: 'SuperTrend',
    category: 'Multi-TF Trend',
    badge: 'AM + HTF',
    overlays: ['supertrend', 'vwap', 'ema200'],
    summary: 'Prime-session (09:40–12:45 IST, ex-lunch) ATR-adaptive SuperTrend(10,3.5) flips gated by causal 15m HTF trend, EMA(200), Daily EMA5, Session VWAP, RVOL >= 1.05x, ATR >= 0.16%, ADR <= 85% exhaustion guard, Nifty 15m tape momentum, and Nifty 50 breadth (52/48).',
    buyRule: '09:40–12:45 IST (ex-lunch, ATR >= 0.16%, ADR <= 85%): SuperTrend(10,3.5) bull flip > VWAP, EMA200 & Daily EMA5 with 15m HTF bullish, RVOL >= 1.05x, breadth >= 52%, Nifty 15m mom >= -0.05%, green close, RSI 50–74.',
    sellRule: '09:40–12:45 IST (ex-lunch, ATR >= 0.16%, ADR <= 85%): SuperTrend(10,3.5) bear flip < VWAP, EMA200 & Daily EMA5 with 15m HTF bearish, RVOL >= 1.05x, breadth <= 48%, Nifty 15m mom <= +0.05%, red close, RSI 26–50.',
  },
  {
    id: 'vwap_ema',
    name: 'VWAP Fair-Value Reclaim + EMA200',
    shortName: 'VWAP Reclaim',
    category: 'Fair Value',
    badge: 'High +Days',
    overlays: ['vwap', 'ema9', 'ema200'],
    summary: 'Prime-session (09:35–13:00 IST) fair-value turnaround catching fresh VWAP + EMA(9) pullback reclaims (15m VWAP slope turning, avoiding late 2nd-leg chases) aligned with EMA(200), Daily EMA5 trend, strong RVOL >= 1.35x, ATR >= 0.16%, and Nifty 50 breadth.',
    buyRule: '09:35–13:00 IST (ex-lunch, ATR >= 0.16%): Fresh pullback close from < VWAP to > VWAP & EMA9 (15m VWAP easing/flat, <= 1.2 ATR from VWAP), > EMA200 & Daily EMA5, RVOL >= 1.35x, breadth >= 52%, RSI 48–68.',
    sellRule: '09:35–13:00 IST (ex-lunch, ATR >= 0.16%): Fresh pullback close from > VWAP to < VWAP & EMA9 (15m VWAP rising/flat, <= 1.2 ATR from VWAP), < EMA200 & Daily EMA5, RVOL >= 1.35x, breadth <= 48%, RSI 32–52.',
  },
  {
    id: 'opening_drive_30m',
    name: 'CPR Structural Breakout + Daily Trend',
    shortName: 'CPR Breakout',
    category: 'Pivot Breakout',
    badge: 'Peak PF',
    overlays: ['cpr', 'vwap', 'supertrend'],
    summary: 'Post-open (09:45–13:00 IST) coiled Central Pivot Range (CPR <= 0.55%) breakout confirmed by RVOL >= 1.1x, ATR >= 0.16%, 5-day Daily EMA, Session VWAP, SuperTrend, strong Nifty 50 breadth (56/44), and ADR <= 85% exhaustion guard.',
    buyRule: '09:45–13:00 IST (ATR >= 0.16%): Tight CPR (<= 0.55%) breakout > CPR TC & VWAP, > Daily EMA5, SuperTrend Bullish, RVOL >= 1.1x, breadth >= 56%, ADR used <= 85%, strong bull bar.',
    sellRule: '09:45–13:00 IST (ATR >= 0.16%): Tight CPR (<= 0.55%) breakdown < CPR BC & VWAP, < Daily EMA5, SuperTrend Bearish, RVOL >= 1.1x, breadth <= 44%, ADR used <= 85%, strong bear bar.',
  },
  {
    id: 'orb_15m',
    name: '15-Min ORB Failure Trap (Stop-Hunt)',
    shortName: 'ORB Trap',
    category: 'Smart Trap',
    badge: 'Best OOS',
    overlays: ['orb', 'vwap'],
    summary: 'VWAP-confirmed institutional stop-hunt reversal fading failed 15m ORB breakouts when price snaps back inside range & across VWAP with majority breadth (>=50%/<=50%), ADR <= 95%, RVOL >= 1.05x, ATR >= 0.16%, Daily EMA5 alignment, and adaptive trap trailing.',
    buyRule: '09:35–12:30 IST (ATR >= 0.16%, ADR <= 95%): Prior bar breaks < 15m ORB Low, current strong bull bar reclaims > ORB Low & VWAP with RVOL >= 1.05x, Daily EMA5 support, breadth >= 50%, Nifty 15m mom >= -0.08%.',
    sellRule: '09:35–12:30 IST (ATR >= 0.16%, ADR <= 95%): Prior bar breaks > 15m ORB High, current strong bear bar slams < ORB High & VWAP with RVOL >= 1.05x, Daily EMA5 cap, breadth <= 50%, Nifty 15m mom <= +0.08%.',
  },
  {
    id: 'ema_macd_cross',
    name: 'Early MACD Signal + VWAP + RVOL',
    shortName: 'MACD + VWAP',
    category: 'Momentum Turn',
    badge: '60%+ WR',
    overlays: ['vwap', 'ema9', 'ema21', 'ema200'],
    summary: 'Prime-session (09:30–12:45 IST, ex-lunch) MACD(12,26,9) zero-line inflection right near Session VWAP (<= 1.4 ATR) with counter-gap guard (±0.25%), anchored to EMA200, Daily EMA5, RVOL >= 1.1x, ATR >= 0.16%, breadth (54/46), and ADR <= 85%.',
    buyRule: '09:30–12:45 IST (ex-lunch, ATR >= 0.16%): MACD Histogram turns > 0 near/above VWAP (<= 1.4 ATR, gap >= -0.25%), > EMA200 & Daily EMA5, RVOL >= 1.1x, breadth >= 54%, ADR <= 85%, strong bull bar, RSI 48–68.',
    sellRule: '09:30–12:45 IST (ex-lunch, ATR >= 0.16%): MACD Histogram turns < 0 near/below VWAP (<= 1.4 ATR, gap <= +0.25%), < EMA200 & Daily EMA5, RVOL >= 1.1x, breadth <= 46%, ADR <= 85%, strong bear bar, RSI 32–52.',
  },
  {
    id: 'bb_rsi_reversion',
    name: 'Range-Regime BB + VWAP-SD Reversion',
    shortName: 'BB + VWAP-SD',
    category: 'Mean Reversion',
    badge: 'Low DD',
    overlays: ['bb', 'vwap'],
    summary: 'Cost-cleared (ATR >= 0.20%, ADR <= 85%) side-aligned range mean-reversion snapping back from neutral-tape Bollinger(20,2) + 1.25σ VWAP (RSI 32/68, breadth >=42% BUY / <=58% SELL) OR extreme ±2.05σ VWAP exhaustion (RSI 35/65, ADX <= 32, >=40% / <=60% breadth).',
    buyRule: '09:40–14:20 IST (ATR >= 0.20%, ADR <= 85%): Neutral tape Lower BB & −1.25σ VWAP RSI(14) > 32 bounce (ADX <= 30, breadth 42%–65%), OR extreme −2.05σ VWAP RSI > 35 snapback (ADX <= 32, breadth 40%–70%).',
    sellRule: '09:40–14:20 IST (ATR >= 0.20%, ADR <= 85%): Neutral tape Upper BB & +1.25σ VWAP RSI(14) < 68 fade (ADX <= 30, breadth 35%–58%), OR extreme +2.05σ VWAP RSI < 65 snapback (ADX <= 32, breadth 30%–60%).',
  },
];

const STRATEGY_MAP = new Map(INTRADAY_STRATEGIES.map((s) => [s.id, s]));

export function isValidIntradayStrategy(id) {
  return typeof id === 'string' && STRATEGY_MAP.has(id);
}

export function resolveIntradayStrategy(id) {
  return (typeof id === 'string' && STRATEGY_MAP.get(id)) || STRATEGY_MAP.get(DEFAULT_INTRADAY_STRATEGY_ID) || INTRADAY_STRATEGIES[0];
}

export const GAP_RUNNER_RP = { maxPerDay: 1, allowReversal: false, slAtr: 4.8, minSlPct: 0.90, tgtAtr: 10.0, minTgtPct: 2.00, beActPct: 0.95, trailActAtr: null, trailDistAtr: null };
export const ORB_RUNNER_RP = { maxPerDay: 1, allowReversal: false, slAtr: 4.2, minSlPct: 0.80, tgtAtr: 8.5, minTgtPct: 1.60, trailActAtr: 3.5, trailDistAtr: 1.8 };
export const TREND_RUNNER_RP = { maxPerDay: 1, allowReversal: false, slAtr: 4.8, minSlPct: 0.85, tgtAtr: 12.5, minTgtPct: 2.20, trailActAtr: 5.5, trailDistAtr: 2.8 };
export const CLEAN_RUNNER_RP = { maxPerDay: 1, allowReversal: false, slAtr: 4.5, minSlPct: 0.80, tgtAtr: 10.0, minTgtPct: 1.80, trailActAtr: 4.4, trailDistAtr: 2.4 };
export const VWAP_TRAIL_RP = { maxPerDay: 1, allowReversal: false, slAtr: 4.5, minSlPct: 0.80, tgtAtr: 10.0, minTgtPct: 1.80, trailActAtr: 3.2, trailDistAtr: 1.8, trailActMinPct: 0.45, trailDistMinPct: 0.25 };
export const MACD_SL_RP = { maxPerDay: 1, allowReversal: false, slAtr: 3.6, minSlPct: 0.68, tgtAtr: 10.0, minTgtPct: 1.80, trailActAtr: 4.4, trailDistAtr: 2.4 };
export const RANGE_REV_RP = { maxPerDay: 1, allowReversal: false, slAtr: 4.5, minSlPct: 0.85, tgtAtr: 7.5, minTgtPct: 1.30, trailActAtr: 4.0, trailDistAtr: 2.2 };

export const RISK_PROFILES = {
  alpha_consensus: TREND_RUNNER_RP,
  trend_sniper: TREND_RUNNER_RP,
  gap_fill_reversion: GAP_RUNNER_RP,
  ttm_squeeze_break: CLEAN_RUNNER_RP,
  supertrend_rsi: TREND_RUNNER_RP,
  vwap_ema: VWAP_TRAIL_RP,
  opening_drive_30m: TREND_RUNNER_RP,
  orb_15m: ORB_RUNNER_RP,
  ema_macd_cross: MACD_SL_RP,
  bb_rsi_reversion: RANGE_REV_RP,
};
