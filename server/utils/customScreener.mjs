/**
 * Safe Declarative Multi-Factor Stock Screener (41+ factors).
 * Zero eval() / Function() — pure declarative rule parsing & evaluation.
 */

import { parseMetricNum as parseNum } from '../../src/utils/format.js';
import { deriveFundamentals } from '../../src/utils/indicatorCatalog.js';
import { comparableFundNum } from '../../src/utils/indicatorFundamentals.js';
import { optNum } from '../../src/utils/safePrimitives.js';
import { getVsSmaPct } from './marketBreadth.mjs';

const derivedFundamentalsCache = new WeakMap();
function getDerivedFundamentals(s) {
  if (!s || typeof s !== 'object') return deriveFundamentals(s);
  let d = derivedFundamentalsCache.get(s);
  if (!d) {
    d = deriveFundamentals(s);
    derivedFundamentalsCache.set(s, d);
  }
  return d;
}

export const SCREENER_FIELDS = {
  score: { label: 'Composite Score', type: 'num', get: (s) => parseNum(s.score) },
  fundScore: { label: 'Fundamental Score', type: 'num', get: (s) => parseNum(s.fundScore) },
  techScore: { label: 'Technical Score', type: 'num', get: (s) => parseNum(s.techScore) },
  ltp: { label: 'Price (INR)', type: 'num', get: (s) => parseNum(s.ltp) },
  dayPct: { label: 'Day Change %', type: 'num', get: (s) => parseNum(s.dayPct) },
  mcapCr: { label: 'Market Cap (Cr)', type: 'num', get: (s) => parseNum(s.mcapCr) },
  pe: { label: 'P/E Ratio', type: 'num', get: (s) => comparableFundNum(s.fundamentals, 'pe') },
  pb: { label: 'P/B Ratio', type: 'num', get: (s) => comparableFundNum(s.fundamentals, 'pb') },
  peg: { label: 'PEG Ratio', type: 'num', get: (s) => getDerivedFundamentals(s).peg },
  earningsYield: { label: 'Earnings Yield %', type: 'num', get: (s) => getDerivedFundamentals(s).earningsYield },
  grahamMos: { label: 'Graham Margin of Safety %', type: 'num', get: (s) => getDerivedFundamentals(s).grahamMos },
  peToRoe: { label: 'P/E to ROE', type: 'num', get: (s) => getDerivedFundamentals(s).peToRoe },
  roe: { label: 'ROE %', type: 'num', get: (s) => comparableFundNum(s.fundamentals, 'roe') },
  roce: { label: 'ROCE %', type: 'num', get: (s) => comparableFundNum(s.fundamentals, 'roce') },
  opm: { label: 'Operating Margin %', type: 'num', get: (s) => comparableFundNum(s.fundamentals, 'opm') },
  npm: { label: 'Net Profit Margin %', type: 'num', get: (s) => comparableFundNum(s.fundamentals, 'npm') },
  promoter: { label: 'Promoter Holding %', type: 'num', get: (s) => comparableFundNum(s.fundamentals, 'promoter') },
  divYield: { label: 'Div Yield %', type: 'num', get: (s) => comparableFundNum(s.fundamentals, 'divYield') },
  payoutRatio: { label: 'Div. Payout Ratio %', type: 'num', get: (s) => getDerivedFundamentals(s).payoutRatio },
  debtEq: { label: 'Debt / Equity', type: 'num', get: (s) => comparableFundNum(s.fundamentals, 'de') ?? parseNum(s.fundamentals?.debtEq) },
  revGrowth: { label: 'Rev Growth %', type: 'num', get: (s) => comparableFundNum(s.fundamentals, 'revGrowth') },
  epsGrowth: { label: 'PAT / EPS Growth %', type: 'num', get: (s) => comparableFundNum(s.fundamentals, 'patGrowth') ?? parseNum(s.fundamentals?.epsGrowth) },
  opLeverage: { label: 'Op. Leverage (PAT−Rev %)', type: 'num', get: (s) => getDerivedFundamentals(s).opLeverage },
  rsi: { label: 'RSI (14)', type: 'num', get: (s) => parseNum(s.tech?.rsi) },
  stochRsi: { label: 'StochRSI (14)', type: 'num', get: (s) => parseNum(s.tech?.stochRsi) },
  roc14: { label: 'ROC (14D) %', type: 'num', get: (s) => parseNum(s.tech?.roc14) },
  uo: { label: 'Ultimate Osc. (7/14/28)', type: 'num', get: (s) => parseNum(s.tech?.uo) },
  adx: { label: 'ADX (14)', type: 'num', get: (s) => parseNum(s.tech?.adx) },
  aroonOsc: { label: 'Aroon (25) Oscillator', type: 'num', get: (s) => parseNum(s.tech?.aroonOsc) },
  dcPos: { label: 'Donchian 20D % Pos', type: 'num', get: (s) => parseNum(s.tech?.dcPos) },
  hv20: { label: 'Hist. Volatility 20D %', type: 'num', get: (s) => parseNum(s.tech?.hv20) },
  cmf20: { label: 'Chaikin Money Flow (20)', type: 'num', get: (s) => parseNum(s.tech?.cmf20) },
  ret1Y: { label: '1Y Return %', type: 'num', get: (s) => parseNum(s.tech?.ret1Y) },
  fromHi: { label: '% From 52W High', type: 'num', get: (s) => parseNum(s.tech?.fromHi) },
  fromLo: { label: '% From 52W Low', type: 'num', get: (s) => parseNum(s.tech?.fromLo) },
  vsSma20: { label: '% vs SMA 20', type: 'num', get: (s) => getVsSmaPct(s, 's20', 'sma20', 'vsSma20') },
  vsSma50: { label: '% vs SMA 50', type: 'num', get: (s) => getVsSmaPct(s, 's50', 'sma50', 'vsSma50') },
  vsSma200: { label: '% vs SMA 200', type: 'num', get: (s) => getVsSmaPct(s, 's200', 'sma200', 'vsSma200') },
  aboveSma50: {
    label: 'Above SMA 50 (1/0)',
    type: 'num',
    get: (s) => {
      const v = getVsSmaPct(s, 's50', 'sma50', 'vsSma50');
      return v != null ? (v >= 0 ? 1 : 0) : null;
    },
  },
  aboveSma200: {
    label: 'Above SMA 200 (1/0)',
    type: 'num',
    get: (s) => {
      const v = getVsSmaPct(s, 's200', 'sma200', 'vsSma200');
      return v != null ? (v >= 0 ? 1 : 0) : null;
    },
  },
  goldenCross: { label: 'Golden Cross (1/0)', type: 'num', get: (s) => (s.tech?.cross === 'Golden' ? 1 : 0) },
  bbSqueeze: { label: 'BB Squeeze (1/0)', type: 'num', get: (s) => (s.tech?.bbSqueeze ? 1 : 0) },
  kcSqueeze: { label: 'TTM Keltner Squeeze (1/0)', type: 'num', get: (s) => (s.tech?.kcSqueeze ? 1 : 0) },
  ichimokuBull: { label: 'Above Ichimoku Cloud (1/0)', type: 'num', get: (s) => (s.tech?.ichimokuBias === 'Above Cloud' ? 1 : 0) },
  sector: { label: 'Sector', type: 'str', get: (s) => String(s.sector || '') },
  signal: { label: 'Signal', type: 'str', get: (s) => String(s.signal || '') },
  market: { label: 'Market (IN/US)', type: 'str', get: (s) => String(s.market || 'IN') },
};

const FIELD_ALIASES = {
  score: 'score',
  fund: 'fundScore',
  fundscore: 'fundScore',
  tech: 'techScore',
  techscore: 'techScore',
  price: 'ltp',
  ltp: 'ltp',
  daypct: 'dayPct',
  mcap: 'mcapCr',
  mcapcr: 'mcapCr',
  pe: 'pe',
  pb: 'pb',
  peg: 'peg',
  earningsyield: 'earningsYield',
  ey: 'earningsYield',
  grahammos: 'grahamMos',
  mos: 'grahamMos',
  petoroe: 'peToRoe',
  roe: 'roe',
  roce: 'roce',
  opm: 'opm',
  npm: 'npm',
  promoter: 'promoter',
  div: 'divYield',
  divyield: 'divYield',
  payout: 'payoutRatio',
  payoutratio: 'payoutRatio',
  de: 'debtEq',
  debteq: 'debtEq',
  revgrowth: 'revGrowth',
  patgrowth: 'epsGrowth',
  epsgrowth: 'epsGrowth',
  opleverage: 'opLeverage',
  rsi: 'rsi',
  stochrsi: 'stochRsi',
  roc: 'roc14',
  roc14: 'roc14',
  uo: 'uo',
  ultimateosc: 'uo',
  adx: 'adx',
  aroon: 'aroonOsc',
  aroonosc: 'aroonOsc',
  donchian: 'dcPos',
  dcpos: 'dcPos',
  hv: 'hv20',
  hv20: 'hv20',
  cmf: 'cmf20',
  cmf20: 'cmf20',
  ret1y: 'ret1Y',
  fromhi: 'fromHi',
  fromlo: 'fromLo',
  vssma20: 'vsSma20',
  vssma50: 'vsSma50',
  vssma200: 'vsSma200',
  abovesma50: 'aboveSma50',
  abovesma200: 'aboveSma200',
  goldencross: 'goldenCross',
  bbsqueeze: 'bbSqueeze',
  kcsqueeze: 'kcSqueeze',
  ttmsqueeze: 'kcSqueeze',
  ichimoku: 'ichimokuBull',
  ichimokubull: 'ichimokuBull',
  sector: 'sector',
  signal: 'signal',
  market: 'market',
};

export const VALID_OPS = new Set(['>', '>=', '<', '<=', '==', '!=', 'contains']);
export const VALID_STR_OPS = new Set(['==', '!=', 'contains']);
export const VALID_SCREENER_UNIVERSES = new Set(['ALL', 'IN', 'NIFTY50', 'NIFTY100', 'NIFTY500', 'US', 'NASDAQ100', 'SP500']);

function splitScreenerAndClauses(raw) {
  const clauses = [];
  let quote = '';
  let start = 0;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (quote) {
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      const m = /^\s+AND\s+/i.exec(raw.slice(i));
      if (m) {
        clauses.push(raw.slice(start, i).trim());
        i += m[0].length - 1;
        start = i + 1;
      }
    }
  }
  if (quote) return { clauses: [], error: 'Unclosed quote in expression' };
  clauses.push(raw.slice(start).trim());
  return { clauses: clauses.filter(Boolean), error: null };
}

export function parseScreenerExpression(expr) {
  const raw = (typeof expr === 'string' ? expr : '').trim();
  if (!raw) return { rules: [], error: null };
  if (raw.length > 600) return { rules: [], error: 'Expression too long (max 600 chars)' };
  const splitRes = splitScreenerAndClauses(raw);
  if (splitRes.error) return { rules: [], error: splitRes.error };
  const clauses = splitRes.clauses;
  if (clauses.length > 12) return { rules: [], error: 'Maximum 12 conditions allowed' };
  const rules = [];
  for (const clause of clauses) {
    const m = clause.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*(>=|<=|!=|==|=|>|<|~)\s*(.+)$/);
    if (!m) return { rules: [], error: `Invalid condition: "${clause}". Example: ROE > 18 AND PE < 25` };
    const aliasKey = m[1].toLowerCase().replace(/_/g, '');
    const fieldKey = Object.hasOwn(FIELD_ALIASES, aliasKey) ? FIELD_ALIASES[aliasKey] : null;
    if (!fieldKey || !Object.hasOwn(SCREENER_FIELDS, fieldKey)) {
      return { rules: [], error: `Unknown metric "${m[1]}". Try ROE, PE, PB, RSI, SCORE, RET1Y, ABOVE_SMA200.` };
    }
    let op = m[2];
    if (op === '=') op = '==';
    if (op === '~') op = 'contains';
    const rawVal = m[3].trim().replace(/^['"]|['"]$/g, '').trim();
    const spec = SCREENER_FIELDS[fieldKey];
    if (spec.type === 'num') {
      const cleaned = rawVal.replace(/[−–]/g, '-').replace(/(%|[xX])$/, '').trim();
      const numVal = cleaned === '' ? NaN : Number(cleaned);
      if (!Number.isFinite(numVal)) {
        return { rules: [], error: `Metric "${m[1]}" requires a number (got "${rawVal}")` };
      }
      if (op === 'contains') {
        return { rules: [], error: `Operator "${m[2]}" is not valid for numeric metric "${m[1]}"` };
      }
      rules.push({ field: fieldKey, op, value: numVal });
    } else {
      if (!rawVal) return { rules: [], error: `Metric "${m[1]}" requires a non-empty value` };
      if (!VALID_STR_OPS.has(op)) return { rules: [], error: `Operator "${m[2]}" is not valid for text metric "${m[1]}"` };
      rules.push({ field: fieldKey, op, value: rawVal });
    }
  }
  return { rules, error: null };
}

function evalRule(stock, rule) {
  if (!rule || typeof rule.field !== 'string' || !Object.hasOwn(SCREENER_FIELDS, rule.field)) return false;
  const spec = SCREENER_FIELDS[rule.field];
  const actual = spec.get(stock);
  if (actual == null) return false;
  if (spec.type === 'num') {
    const target = optNum(rule.value);
    if (target == null) return false;
    switch (rule.op) {
      case '>': return actual > target;
      case '>=': return actual >= target;
      case '<': return actual < target;
      case '<=': return actual <= target;
      case '==': return Math.abs(actual - target) < 1e-6;
      case '!=': return Math.abs(actual - target) >= 1e-6;
      default: return false;
    }
  }
  if (typeof rule.value !== 'string') return false;
  const aStr = String(actual).toLowerCase();
  const tStr = rule.value.trim().toLowerCase();
  switch (rule.op) {
    case '==': return aStr === tStr;
    case '!=': return aStr !== tStr;
    case 'contains': return tStr.length > 0 && aStr.includes(tStr);
    default: return false;
  }
}

export function runCustomScreener(stocks = [], rawRules = [], { sortBy = 'score', sortDir = 'desc', limit = 100 } = {}) {
  const list = Array.isArray(stocks) ? stocks.filter((s) => s && typeof s === 'object') : [];
  const recognized = (Array.isArray(rawRules) ? rawRules : [])
    .slice(0, 20)
    .filter((r) => r && typeof r.field === 'string' && Object.hasOwn(SCREENER_FIELDS, r.field) && VALID_OPS.has(r.op));
  const rules = recognized.filter((r) => {
    const spec = SCREENER_FIELDS[r.field];
    if (spec.type === 'str') {
      return VALID_STR_OPS.has(r.op) && typeof r.value === 'string' && r.value.trim().length > 0;
    }
    return r.op !== 'contains' && optNum(r.value) != null;
  });
  // Fail closed when a recognized field rule has a type-mismatched operator or invalid value
  if (rules.length < recognized.length) {
    return {
      totalScanned: list.length,
      matchedCount: 0,
      rulesApplied: [],
      items: [],
    };
  }

  const matched = [];
  for (const st of list) {
    let pass = true;
    for (const rule of rules) {
      if (!evalRule(st, rule)) {
        pass = false;
        break;
      }
    }
    if (pass) matched.push(st);
  }

  const sortSpec = typeof sortBy === 'string' && Object.hasOwn(SCREENER_FIELDS, sortBy) ? SCREENER_FIELDS[sortBy] : SCREENER_FIELDS.score;
  const dir = sortDir === 'asc' ? 1 : -1;
  matched.sort((a, b) => {
    const va = sortSpec.get(a);
    const vb = sortSpec.get(b);
    if (va == null && vb == null) return String(a.sym || '').localeCompare(String(b.sym || ''));
    if (va == null) return 1;
    if (vb == null) return -1;
    if (sortSpec.type === 'str') {
      return dir * String(va).localeCompare(String(vb)) || String(a.sym || '').localeCompare(String(b.sym || ''));
    }
    return dir * (Number(va) - Number(vb)) || String(a.sym || '').localeCompare(String(b.sym || ''));
  });

  const rawLim = optNum(limit);
  const cap = rawLim != null ? Math.max(1, Math.min(250, Math.round(rawLim))) : 100;
  return {
    totalScanned: list.length,
    matchedCount: matched.length,
    rulesApplied: rules,
    items: matched.slice(0, cap),
  };
}
