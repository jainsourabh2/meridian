/**
 * Technical indicator catalog (29 OHLCV indicators) & presets.
 * Re-exported via src/utils/indicatorCatalog.js.
 */
import { fmtPct, fmtPrice, fmtUsd, parseMetricNum } from './format.js';
import { safePositiveFx } from './planningMath.js';
import { optNum as finiteNum } from './safePrimitives.js';

export function getTech(stock) {
  if (!stock || typeof stock !== 'object') return {};
  return stock.tech && typeof stock.tech === 'object' ? { ...stock, ...stock.tech } : stock;
}

function fmtTechPrice(val, showUsd, safeFx) {
  const n = finiteNum(val);
  if (n == null || n <= 0) return '-';
  const fx = safePositiveFx(safeFx, 86);
  return showUsd ? fmtUsd(n / fx) : fmtPrice(n);
}

function numTech(id, key, label, shortLabel, group, { core = false, fmt, toneFn, subFn } = {}) {
  return {
    id,
    label,
    shortLabel,
    tipId: id,
    group,
    core,
    align: 'r',
    format: (st, ctx) => {
      const t = getTech(st);
      const n = finiteNum(t[key]);
      if (n == null) return '-';
      return fmt ? fmt(n, t, ctx) : String(Math.round(n));
    },
    ...(subFn ? { subText: (st, ctx) => subFn(getTech(st), ctx) } : {}),
    ...(toneFn
      ? {
          tone: (st) => {
            const t = getTech(st);
            const n = finiteNum(t[key]);
            return n == null ? '' : toneFn(n, t);
          },
        }
      : {}),
    numVal: (st) => parseMetricNum(getTech(st)[key]),
  };
}

function biasTech(id, dirKey, label, shortLabel, group, { core = false, bull = 'Bullish', bear = 'Bearish', fmtDir, subFn } = {}) {
  return {
    id,
    label,
    shortLabel,
    tipId: id,
    group,
    core,
    align: 'l',
    format: (st) => {
      const v = getTech(st)[dirKey];
      if (typeof v !== 'string' || !v || v === 'N/A') return '-';
      return fmtDir ? fmtDir(v) : v;
    },
    ...(subFn ? { subText: (st, ctx) => subFn(getTech(st), ctx) } : {}),
    tone: (st) => {
      const v = getTech(st)[dirKey];
      return v === bull ? 'pos' : v === bear ? 'neg' : 'muted';
    },
  };
}

function pricePairTech(id, k1, k2, label, shortLabel, group, { core = true, subFn } = {}) {
  return {
    id,
    label,
    shortLabel,
    tipId: id,
    group,
    core,
    align: 'r',
    format: (st, ctx) => {
      const t = getTech(st);
      const fx = safePositiveFx(ctx?.safeFx, 86);
      const a = fmtTechPrice(t[k1], ctx?.showUsd, fx);
      const b = fmtTechPrice(t[k2], ctx?.showUsd, fx);
      if (a === '-' && b === '-') return '-';
      return `${a} / ${b}`;
    },
    ...(subFn ? { subText: (st, ctx) => subFn(getTech(st), ctx) } : {}),
  };
}

export const TECHNICAL_GROUPS = ['Trend', 'Momentum', 'Volatility', 'Volume & Levels'];

export const TECHNICAL_INDICATORS = [
  // Momentum
  numTech('rsi', 'rsi', 'RSI (14)', 'RSI', 'Momentum', {
    core: true,
    toneFn: (v) => (v < 35 ? 'neg' : v >= 60 ? 'pos' : ''),
  }),
  numTech('macd', 'macdHist', 'MACD Hist', 'MACD', 'Momentum', {
    core: true,
    fmt: (v, _t, ctx) => {
      const fx = safePositiveFx(ctx?.safeFx, 86);
      const val = ctx?.showUsd ? v / fx : v;
      const rounded = Number(val.toFixed(2));
      return `${rounded >= 0 ? '+' : ''}${rounded.toFixed(2)}`;
    },
    subFn: (t, ctx) => {
      const m = finiteNum(t.macd);
      if (m == null) return '';
      const fx = safePositiveFx(ctx?.safeFx, 86);
      const val = ctx?.showUsd ? m / fx : m;
      return `L ${Number(val.toFixed(2)).toFixed(2)}`;
    },
    toneFn: (v) => (v >= 0 ? 'pos' : 'neg'),
  }),
  numTech('stoch', 'stochK', 'Stoch %K / %D', 'Stoch', 'Momentum', {
    core: true,
    fmt: (v, t) => {
      const d = finiteNum(t.stochD);
      return `${Math.round(v)}${d != null ? `/${Math.round(d)}` : ''}`;
    },
    toneFn: (v) => (v < 20 ? 'neg' : v > 80 ? 'pos' : ''),
  }),
  numTech('stochRsi', 'stochRsi', 'StochRSI (14)', 'StochRSI', 'Momentum', {
    toneFn: (v) => (v <= 20 ? 'neg' : v >= 80 ? 'pos' : ''),
  }),
  numTech('roc14', 'roc14', 'ROC (14D)', 'ROC 14', 'Momentum', {
    fmt: (v) => fmtPct(v, true, 1),
    toneFn: (v) => (v > 0 ? 'pos' : v < 0 ? 'neg' : ''),
  }),
  numTech('uo', 'uo', 'Ultimate Osc.', 'Ult Osc', 'Momentum', {
    toneFn: (v) => (v < 30 ? 'neg' : v > 70 ? 'pos' : ''),
  }),
  numTech('cci', 'cci', 'CCI (20)', 'CCI', 'Momentum', {
    core: true,
    toneFn: (v) => (v < -100 ? 'neg' : v > 100 ? 'pos' : ''),
  }),
  numTech('willr', 'willR', 'Williams %R', 'Will %R', 'Momentum', {
    toneFn: (v) => (v <= -80 ? 'neg' : v >= -20 ? 'pos' : ''),
  }),

  // Trend
  biasTech('supertrend', 'stDir', 'SuperTrend (10,3)', 'SuperTrend', 'Trend', {
    core: true,
    subFn: (t, ctx) => (finiteNum(t.superTrend) > 0 ? fmtTechPrice(t.superTrend, ctx?.showUsd, ctx?.safeFx) : ''),
  }),
  numTech('adx', 'adx', 'ADX (14)', 'ADX', 'Trend', {
    core: true,
    subFn: (t) => {
      const dp = finiteNum(t.diPlus);
      const dm = finiteNum(t.diMinus);
      return dp != null && dm != null ? (dp > dm ? 'DI+' : dp < dm ? 'DI−' : 'Flat') : '';
    },
  }),
  biasTech('psar', 'psarDir', 'Parabolic SAR', 'PSAR', 'Trend', {
    subFn: (t, ctx) => (finiteNum(t.psar) > 0 ? fmtTechPrice(t.psar, ctx?.showUsd, ctx?.safeFx) : ''),
  }),
  biasTech('ichimoku', 'ichimokuBias', 'Ichimoku Cloud', 'Ichimoku', 'Trend', {
    bull: 'Above Cloud',
    bear: 'Below Cloud',
    fmtDir: (v) => v.replace(' Cloud', ''),
    subFn: (t, ctx) => (finiteNum(t.ichimokuTenkan) > 0 && finiteNum(t.ichimokuKijun) > 0 ? `T ${fmtTechPrice(t.ichimokuTenkan, ctx?.showUsd, ctx?.safeFx)}` : ''),
  }),
  numTech('aroon', 'aroonOsc', 'Aroon (25) Osc', 'Aroon', 'Trend', {
    fmt: (v) => {
      const r = Math.round(v);
      return `${r > 0 ? '+' : ''}${r}`;
    },
    subFn: (t) => {
      const up = finiteNum(t.aroonUp);
      const dn = finiteNum(t.aroonDown);
      return up != null && dn != null ? `${Math.round(up)}/${Math.round(dn)}` : '';
    },
    toneFn: (v) => (v >= 40 ? 'pos' : v <= -40 ? 'neg' : ''),
  }),
  numTech('donchian', 'dcPos', 'Donchian (20D)', 'Donch. %', 'Trend', {
    fmt: (v) => `${Math.round(v)}%`,
    subFn: (t, ctx) => (finiteNum(t.dcUp) > 0 ? `Hi ${fmtTechPrice(t.dcUp, ctx?.showUsd, ctx?.safeFx)}` : ''),
    toneFn: (v) => (v >= 85 ? 'pos' : v <= 15 ? 'neg' : ''),
  }),
  biasTech('ema', 'emaBias', 'EMA 9 / 21', 'EMA 9/21', 'Trend', {
    core: true,
    subFn: (t, ctx) => (finiteNum(t.ema9) > 0 && finiteNum(t.ema21) > 0 ? `${fmtTechPrice(t.ema9, ctx?.showUsd, ctx?.safeFx)} / ${fmtTechPrice(t.ema21, ctx?.showUsd, ctx?.safeFx)}` : ''),
  }),
  pricePairTech('sma', 's50', 's200', 'SMA 50 / 200 (20D)', 'SMA 50/200', 'Trend', {
    core: true,
    subFn: (t, ctx) => (finiteNum(t.s20) > 0 ? `20D ${fmtTechPrice(t.s20, ctx?.showUsd, ctx?.safeFx)}` : ''),
  }),
  biasTech('cross', 'cross', '50/200 Cross', 'Cross', 'Trend', { bull: 'Golden', bear: 'Death' }),

  // Volatility
  {
    id: 'bb',
    label: 'BB %B / Width',
    shortLabel: 'BB %B',
    tipId: 'bb',
    group: 'Volatility',
    core: true,
    align: 'r',
    format: (st) => {
      const pctB = finiteNum(getTech(st).bbPctB);
      return pctB != null ? `${Math.round(pctB)}%` : '-';
    },
    subText: (st) => {
      const t = getTech(st);
      const bw = finiteNum(t.bbBw);
      return bw != null ? `${bw}%${t.bbSqueeze ? ' SQ' : ''}` : '';
    },
    tone: (st) => (getTech(st).bbSqueeze ? 'warn-text' : ''),
    numVal: (st) => parseMetricNum(getTech(st).bbBw),
  },
  {
    id: 'keltner',
    label: 'Keltner / TTM Sq',
    shortLabel: 'Keltner',
    tipId: 'keltner',
    group: 'Volatility',
    core: false,
    align: 'l',
    format: (st) => {
      const t = getTech(st);
      if (finiteNum(t.kcUp) == null || finiteNum(t.kcLo) == null) return '-';
      return t.kcSqueeze ? 'TTM Squeeze' : 'Normal';
    },
    subText: (st, ctx) => {
      const t = getTech(st);
      const lo = finiteNum(t.kcLo);
      const up = finiteNum(t.kcUp);
      return lo > 0 && up > 0 ? `${fmtTechPrice(lo, ctx?.showUsd, ctx?.safeFx)}–${fmtTechPrice(up, ctx?.showUsd, ctx?.safeFx)}` : '';
    },
    tone: (st) => (getTech(st).kcSqueeze ? 'warn-text' : 'muted'),
  },
  numTech('atr', 'atrPct', 'ATR% (14)', 'ATR%', 'Volatility', {
    fmt: (v) => `${v}%`,
  }),
  numTech('hv20', 'hv20', 'Hist. Volatility (20D)', 'HV 20D', 'Volatility', {
    fmt: (v) => `${v}%`,
    toneFn: (v) => (v >= 45 ? 'neg' : v <= 20 ? 'pos' : ''),
  }),

  // Volume & Levels
  numTech('mfi', 'mfi', 'MFI (14)', 'MFI', 'Volume & Levels', {
    core: true,
    toneFn: (v) => (v < 25 ? 'neg' : v > 75 ? 'pos' : ''),
  }),
  numTech('cmf20', 'cmf20', 'Chaikin Money Flow', 'CMF 20', 'Volume & Levels', {
    fmt: (v) => {
      const r = Math.round(v * 100) / 100 || 0;
      return `${r > 0 ? '+' : ''}${r.toFixed(2)}`;
    },
    toneFn: (v) => (v >= 0.1 ? 'pos' : v <= -0.1 ? 'neg' : ''),
  }),
  biasTech('obv', 'obvTrend', 'OBV (20D)', 'OBV', 'Volume & Levels', {
    core: true,
    bull: 'Accumulation',
    bear: 'Distribution',
  }),
  numTech('vrat', 'vrat', 'Vol Ratio (5D/20D)', 'Vol', 'Volume & Levels', {
    core: true,
    fmt: (v) => `${v}x`,
    toneFn: (v) => (v >= 1.5 ? 'warn-text' : ''),
  }),
  {
    id: 'vwap',
    label: 'VWAP (20D)',
    shortLabel: 'VWAP',
    tipId: 'vwap',
    group: 'Volume & Levels',
    core: true,
    align: 'r',
    format: (st, ctx) => {
      const v = finiteNum(getTech(st).vwap20);
      return v != null && v > 0 ? fmtTechPrice(v, ctx?.showUsd, ctx?.safeFx) : '-';
    },
  },
  {
    id: 'pivot',
    label: '20D Pivot',
    shortLabel: 'Pivot',
    tipId: 'pivot',
    group: 'Volume & Levels',
    core: false,
    align: 'r',
    format: (st, ctx) => {
      const v = finiteNum(getTech(st).pivot);
      return v != null && v > 0 ? fmtTechPrice(v, ctx?.showUsd, ctx?.safeFx) : '-';
    },
  },
  pricePairTech('support', 's1', 's2', 'Support S1 / S2', 'S1 / S2', 'Volume & Levels'),
  pricePairTech('resistance', 'r1', 'r2', 'Resistance R1 / R2', 'R1 / R2', 'Volume & Levels'),
];

export const TECHNICAL_IDS = TECHNICAL_INDICATORS.map((i) => i.id);
const CORE_TECH_IDS = TECHNICAL_INDICATORS.filter((i) => i.core).map((i) => i.id);

export const TECHNICAL_PRESETS = [
  { id: 'all', label: `All (${TECHNICAL_IDS.length})`, keep: TECHNICAL_IDS },
  { id: 'core', label: `Core (${CORE_TECH_IDS.length})`, keep: CORE_TECH_IDS },
  {
    id: 'momentum',
    label: 'Swing / Momentum',
    keep: ['rsi', 'macd', 'stoch', 'stochRsi', 'roc14', 'uo', 'cci', 'willr', 'mfi', 'cmf20', 'vrat'],
  },
  {
    id: 'trend',
    label: 'Trend & Breakout',
    keep: ['supertrend', 'psar', 'ichimoku', 'adx', 'aroon', 'donchian', 'ema', 'sma', 'cross', 'bb', 'keltner', 'hv20', 'atr', 'support', 'resistance'],
  },
];
