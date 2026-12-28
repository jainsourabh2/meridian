// Static catalog & risk profiles for the 10 walk-forward optimized v5 Nifty 50 intraday strategies.
// Shared across Node server (intradayFetcher.mjs) and React frontend.

import { DEFAULT_INTRADAY_STRATEGY_ID } from '../utils/intradayConstants.js';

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

export const GAP_RUNNER_RP = { maxPerDay: 1, allowReversal: false, slAtr: 4.8, minSlPct: 0.90, tgtAtr: 14.0, minTgtPct: 2.60, trailActAtr: null, trailDistAtr: null };
export const TREND_RUNNER_RP = { maxPerDay: 1, allowReversal: false, slAtr: 4.8, minSlPct: 0.85, tgtAtr: 12.5, minTgtPct: 2.20, trailActAtr: 5.5, trailDistAtr: 2.8 };
export const CLEAN_RUNNER_RP = { maxPerDay: 1, allowReversal: false, slAtr: 4.5, minSlPct: 0.80, tgtAtr: 10.0, minTgtPct: 1.80, trailActAtr: 4.4, trailDistAtr: 2.4 };
export const RANGE_REV_RP = { maxPerDay: 1, allowReversal: false, slAtr: 4.5, minSlPct: 0.85, tgtAtr: 7.5, minTgtPct: 1.30, trailActAtr: 4.0, trailDistAtr: 2.2 };

export const RISK_PROFILES = {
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
