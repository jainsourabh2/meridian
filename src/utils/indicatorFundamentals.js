/**
 * Fundamental indicator catalog (20 indicators) and exact algebraic derivations.
 * Re-exported via src/utils/indicatorCatalog.js.
 */
import { fmtPct, fmtPrice, fmtUsd, isUsHolding, parseMetricNum, resolveUsdPrice } from './format.js';
import { safePositiveFx } from './planningMath.js';
import { optNum } from './safePrimitives.js';

function cleanFundText(val) {
  if (val == null || typeof val === 'boolean' || typeof val === 'object' || typeof val === 'symbol') return '-';
  if (typeof val === 'number') return Number.isFinite(val) ? String(val) : '-';
  const s = String(val).trim();
  if (!s || /^(?:null|undefined|[+-]?(?:nan|infinity)[%x]?)$/i.test(s)) return '-';
  return s;
}

function isNegText(val) {
  const s = String(val || '').toLowerCase();
  return s.includes('neg') || s.includes('loss');
}

function isDistortedPeText(val) {
  return String(val || '').includes('*');
}

function isEtfStock(st) {
  return st?.tier === 'D' || st?.fundamentals?._typed?.pe?.status === 'etf' || /^etf$/i.test(String(st?.fundamentals?.pe || '').trim());
}

/**
 * Typed-first metric reader: consumes canonical fundamentals._typed[key] ({ val, status })
 * when present, falling back deterministically to display-string parsing for legacy/mock records.
 */
export function readTypedMetric(fundamentals, key) {
  const f = fundamentals && typeof fundamentals === 'object' ? fundamentals : {};
  const t = f._typed && typeof f._typed === 'object' && Object.hasOwn(f._typed, key) ? f._typed[key] : null;
  if (t && typeof t === 'object' && typeof t.status === 'string') {
    return { val: optNum(t.val), status: t.status };
  }
  const raw = f[key];
  if (raw == null || typeof raw === 'boolean' || typeof raw === 'object' || typeof raw === 'symbol') return { val: null, status: 'na' };
  const s = String(raw).trim();
  if (!s || /^(?:-|—|n\/a|na|null|undefined)$/i.test(s)) return { val: null, status: 'na' };
  const low = s.toLowerCase();
  const num = parseMetricNum(s);
  if (key === 'pe') {
    if (low === 'etf') return { val: null, status: 'etf' };
    if (isNegText(s) || (num != null && num <= 0)) return { val: null, status: 'loss' };
    if (isDistortedPeText(s)) return { val: num, status: 'distorted' };
    return { val: num, status: num != null && num > 0 ? 'ok' : 'na' };
  }
  if (key === 'pb') {
    if (low === 'etf') return { val: null, status: 'etf' };
    if (isNegText(s) || (num != null && num <= 0)) return { val: null, status: 'negative' };
    return { val: num, status: num != null && num > 0 ? 'ok' : 'na' };
  }
  if (key === 'patGrowth') {
    if (low.includes('loss')) return { val: null, status: 'loss' };
    if (isDistortedPeText(s)) return { val: num, status: 'distorted' };
    return { val: num, status: num != null ? 'ok' : 'na' };
  }
  if (key === 'roce') {
    if (isDistortedPeText(s)) return { val: num, status: 'bank' };
    return { val: num, status: num != null ? 'ok' : 'na' };
  }
  if (key === 'roe') {
    if (isNegText(s) && num == null) return { val: null, status: 'negative' };
    if (isDistortedPeText(s)) return { val: num, status: 'distorted' };
    return { val: num, status: num != null ? 'ok' : 'na' };
  }
  if (key === 'de') {
    if (low.includes('bank')) return { val: null, status: 'bank' };
    if (isNegText(s)) return { val: null, status: 'negative' };
    if (low.includes('nbfc')) return { val: num, status: 'nbfc' };
  }
  return { val: num, status: num != null ? 'ok' : 'na' };
}

const NON_LENDER_FIN_NAME_RE = /visa|mastercard|paypal|fiserv|global payments|exchange|depository|asset management|mutual fund|blackrock|t\.\s*rowe|franklin resources|invesco|blackstone|kkr|apollo|ares management|ameriprise/i;
const NON_LENDER_FIN_SYM_RE = /^(V|MA|PYPL|FI|GPN|CME|ICE|NDAQ|CBOE|BSE|MCX|NSE|CDSL|BLK|TROW|BEN|IVZ|BX|KKR|APO|ARES|AMP)$/;
const LENDER_FIN_TEXT_RE = /bank|bancorp|bancshares|nbfc|housing fin|jpmorgan|citigroup|wells fargo|goldman sachs|morgan stanley|pnc financial|truist|state street|northern trust|charles schwab|citizens financial|regions financial|keycorp|m&t|capital one|synchrony|american express|ally financial/i;
const LENDER_FIN_SYM_RE = /^(SBIN|PNB|IOB|INDIANB|CUB|PSB|CENTRALBK|UCOBANK|MAHABANK|IDBI|KOTAKBANK|HDFCBANK|ICICIBANK|AXISBANK|INDUSINDBK|FEDERALBNK|IDFCFIRSTB|BANDHANBNK|AUBANK|RBLBANK|YESBANK|BANKBARODA|CANBK|UNIONBANK|BANKINDIA|KARURVYSYA|J&KBANK|DCBBANK|SOUTHBANK|CSBBANK|CITYUNION|EQUITASBNK|UJJIVANSFB|ESAFSFB|SURYODAY|UTKARSHBNK|JSFB|CAPITALSFB|JPM|BAC|C|WFC|GS|MS|PNC|USB|TFC|FITB|CFG|HBAN|KEY|RF|MTB|STT|NTRS|BK|SCHW|COF|SYF|AXP|ALLY)$/;

/** Canonical bank / NBFC / lender classifier shared by custom scoring profiles and 5-factor quality scoring. */
export function isLenderFinancial(stock) {
  const symU = String(stock?.sym || '').trim().toUpperCase().replace(/\.(?:US|IN|NS|BO)$/i, '');
  if (NON_LENDER_FIN_NAME_RE.test(String(stock?.name || '')) || NON_LENDER_FIN_SYM_RE.test(symU)) {
    return false;
  }
  const f = stock?.fundamentals || {};
  const deM = readTypedMetric(f, 'de');
  const roceM = readTypedMetric(f, 'roce');
  if (deM.status === 'bank' || deM.status === 'nbfc') return true;
  if (LENDER_FIN_TEXT_RE.test(`${f.de || ''} ${f.opm || ''} ${stock?.name || ''}`)) return true;
  if (symU.endsWith('BANK') || LENDER_FIN_SYM_RE.test(symU)) return true;
  return /financ/i.test(String(stock?.sector || ''))
    && (roceM.status === 'bank' || String(f.roce || '').includes('*') || (deM.val != null && deM.val >= 2.0));
}

export function formatStoredFund(id, st) {
  const f = st?.fundamentals;
  const raw = f?.[id];
  const txt = cleanFundText(raw);
  if (txt === '-') {
    return isEtfStock(st) ? 'N/A' : '-';
  }
  const peM = readTypedMetric(f, 'pe');
  if (id === 'pe' && (peM.status === 'loss' || /^negative$/i.test(txt))) return 'Neg (loss)';
  if (id === 'pb' && (readTypedMetric(f, 'pb').status === 'negative' || /^neg$/i.test(txt))) return 'Negative';
  if (id === 'patGrowth') {
    const pgM = readTypedMetric(f, 'patGrowth');
    if (pgM.status === 'loss' || (peM.status === 'loss' && pgM.val != null && pgM.val > 0)) return 'Loss';
  }
  return txt;
}

const NON_COMPARABLE_STATUSES = new Set(['distorted', 'bank', 'nbfc', 'loss', 'etf', 'na']);

/**
 * Canonical comparable numeric reader for fundamental metrics.
 * Returns null for non-comparable statuses (distorted `*` P/E or PAT, Bank ROCE `*`,
 * NBFC/Bank D/E, loss-maker P/E or suppressed +PAT growth, negative equity D/E or P/B, ETFs, N/A)
 * so tables, medians, sorts, screeners, and peer "Best" highlights stay 100% consistent.
 */
export function comparableFundNum(fundamentals, id) {
  const f = fundamentals && typeof fundamentals === 'object' ? fundamentals : {};
  const m = readTypedMetric(f, id);
  if (NON_COMPARABLE_STATUSES.has(m.status)) return null;
  if (id === 'pe' || id === 'pb') {
    return m.status === 'ok' && m.val != null && m.val > 0 ? m.val : null;
  }
  if (id === 'de') {
    return m.status === 'negative' || m.val == null || m.val < 0 ? null : m.val;
  }
  if (id === 'patGrowth') {
    const peM = readTypedMetric(f, 'pe');
    if (peM.status === 'loss' && m.val != null && m.val > 0) return null;
  }
  return m.val;
}

function fmtMoneyVal(val, showUsd) {
  const n = optNum(val);
  if (n == null) return '-';
  return showUsd ? fmtUsd(n) : fmtPrice(n);
}

function storedFund(id, label, shortLabel, group, compareBest, core = true) {
  return {
    id,
    label,
    shortLabel,
    tipId: id,
    group,
    core,
    compareBest,
    format: (st) => formatStoredFund(id, st),
    numVal: (st) => comparableFundNum(st?.fundamentals, id),
  };
}

function derivedFund(id, label, shortLabel, group, { compareBest, fmt, toneFn } = {}) {
  const get = (st, ctx) => (ctx?.derived || deriveFundamentals(st, ctx))[id];
  return {
    id,
    label,
    shortLabel,
    tipId: id,
    group,
    core: false,
    ...(compareBest ? { compareBest } : {}),
    format: (st, ctx) => {
      const d = ctx?.derived || deriveFundamentals(st, ctx);
      return fmt(d[id], d);
    },
    ...(toneFn
      ? {
          tone: (st, ctx) => {
            const v = get(st, ctx);
            return v == null ? '' : toneFn(v);
          },
        }
      : {}),
    numVal: get,
  };
}

/**
 * Computes exact algebraic derived fundamental ratios from stored fundamentals + LTP.
 * Never fabricates numbers — returns null whenever source inputs are missing/non-positive.
 */
export function deriveFundamentals(stock, { usCurrency = 'USD', fxRate = 86 } = {}) {
  const f = (stock && typeof stock.fundamentals === 'object' && stock.fundamentals) || {};
  const safeFx = safePositiveFx(fxRate, 86);
  const showUsd = Boolean(stock && isUsHolding(stock) && usCurrency === 'USD');

  const peM = readTypedMetric(f, 'pe');
  const pbM = readTypedMetric(f, 'pb');
  const roeM = readTypedMetric(f, 'roe');
  const roceM = readTypedMetric(f, 'roce');
  const deM = readTypedMetric(f, 'de');
  const isNegPe = peM.status === 'loss';
  const isDistortedPe = peM.status === 'distorted';
  const peSnap = peM.status === 'ok' && peM.val != null && peM.val > 0 ? peM.val : null;
  const pbSnap = pbM.status === 'ok' && pbM.val != null && pbM.val > 0 ? pbM.val : null;
  const roe = roeM.status === 'distorted' ? null : roeM.val;
  const roce = roceM.status === 'bank' || roceM.status === 'distorted' ? null : roceM.val;
  const de = deM.status === 'bank' || deM.status === 'nbfc' ? null : deM.val;
  const divYieldSnap = readTypedMetric(f, 'divYield').val;
  const opm = readTypedMetric(f, 'opm').val;
  const npm = readTypedMetric(f, 'npm').val;
  const promoter = readTypedMetric(f, 'promoter').val;
  const revGrowth = readTypedMetric(f, 'revGrowth').val;
  const patM = readTypedMetric(f, 'patGrowth');
  const patGrowth =
    patM.status === 'distorted'
    || isDistortedPe
    || ((isNegPe || patM.status === 'loss') && (patM.val == null || patM.val > 0))
      ? null
      : patM.val;

  const rawLtp = optNum(stock?.ltp);
  const ltpInr = rawLtp != null && rawLtp > 0 ? rawLtp : null;
  const px = showUsd
    ? (() => {
        const u = resolveUsdPrice(stock?.ltpUsd, stock?.ltp, safeFx);
        return Number.isFinite(u) && u > 0 ? u : null;
      })()
    : ltpInr;

  // When live Kite WS ticks move ltp away from the REST snapshot price (_baseLtp), keep trailing
  // EPS / BVPS / Graham Number anchored to _baseLtp and scale P/E, P/B, and Dividend Yield live.
  const rawBaseInr = optNum(stock?._baseLtp);
  const basePx = rawBaseInr != null && rawBaseInr > 0
    ? (showUsd ? rawBaseInr / safeFx : rawBaseInr)
    : px;
  const liveScale = basePx != null && basePx > 0 && px != null && px > 0 ? px / basePx : 1;
  const pe = peSnap != null ? Number((peSnap * liveScale).toFixed(2)) : null;
  const pb = pbSnap != null ? Number((pbSnap * liveScale).toFixed(2)) : null;
  const divYield = divYieldSnap != null && liveScale > 0
    ? Number((divYieldSnap / liveScale).toFixed(2))
    : divYieldSnap;

  const peg = pe != null && patGrowth != null && patGrowth > 0 ? Number((pe / patGrowth).toFixed(2)) : null;
  const earningsYield = pe != null ? Number((100 / pe).toFixed(2)) : null;
  const rawEps = basePx != null && peSnap != null ? basePx / peSnap : null;
  const rawBvps = basePx != null && pbSnap != null ? basePx / pbSnap : null;
  const eps = rawEps != null ? Number(rawEps.toFixed(2)) : null;
  const bvps = rawBvps != null ? Number(rawBvps.toFixed(2)) : null;
  const rawGraham = rawEps != null && rawEps > 0 && rawBvps != null && rawBvps > 0
    ? Math.sqrt(22.5 * rawEps * rawBvps)
    : null;
  const grahamNum = rawGraham != null ? Number(rawGraham.toFixed(2)) : null;
  // Benjamin Graham Margin of Safety: (Graham Number − Price) ÷ Graham Number × 100 (bounded < 100%)
  const grahamMos = rawGraham != null && rawGraham > 0 && px != null && px > 0
    ? (Number((((rawGraham - px) / rawGraham) * 100).toFixed(1)) || 0)
    : null;
  const peToRoe = pe != null && roe != null && roe > 0 ? Number((pe / roe).toFixed(2)) : null;
  const rawPayout = divYield != null && divYield >= 0 && pe != null ? divYield * pe : null;
  const payoutRatio = rawPayout != null && Number.isFinite(rawPayout) && rawPayout >= 0
    ? Number(Math.min(rawPayout, 999).toFixed(1))
    : null;
  const opLeverage = patGrowth != null && revGrowth != null
    ? (Number((patGrowth - revGrowth).toFixed(1)) || 0)
    : null;

  return {
    showUsd,
    px,
    pe,
    pb,
    roe,
    roce,
    de,
    divYield,
    opm,
    npm,
    promoter,
    revGrowth,
    patGrowth,
    peg,
    earningsYield,
    eps,
    bvps,
    grahamNum,
    grahamMos,
    peToRoe,
    payoutRatio,
    opLeverage,
  };
}

export const FUNDAMENTAL_GROUPS = ['Valuation', 'Profitability', 'Growth', 'Balance Sheet & Income'];

export const FUNDAMENTAL_INDICATORS = [
  // Valuation
  storedFund('pe', 'P/E Ratio', 'P/E', 'Valuation', 'low_pos', true),
  storedFund('pb', 'P/B Ratio', 'P/B', 'Valuation', 'low_pos', true),
  derivedFund('peg', 'PEG Ratio', 'PEG', 'Valuation', {
    compareBest: 'low_pos',
    fmt: (v) => (v != null ? `${v.toFixed(2)}x` : '-'),
    toneFn: (v) => (v <= 1.2 ? 'pos' : v > 2.5 ? 'neg' : ''),
  }),
  derivedFund('earningsYield', 'Earnings Yield', 'Earn. Yld', 'Valuation', {
    compareBest: 'high',
    fmt: (v) => (v != null ? `${v.toFixed(1)}%` : '-'),
    toneFn: (v) => (v >= 6 ? 'pos' : v < 2 ? 'neg' : ''),
  }),
  derivedFund('eps', 'Implied EPS', 'EPS', 'Valuation', { fmt: (v, d) => fmtMoneyVal(v, d.showUsd) }),
  derivedFund('bvps', 'Book Value / Sh', 'BVPS', 'Valuation', { fmt: (v, d) => fmtMoneyVal(v, d.showUsd) }),
  derivedFund('grahamNum', 'Graham Number', 'Graham #', 'Valuation', { fmt: (v, d) => fmtMoneyVal(v, d.showUsd) }),
  derivedFund('grahamMos', 'Graham MoS %', 'Graham MoS', 'Valuation', {
    compareBest: 'high',
    fmt: (v) => (v != null ? fmtPct(v, true, 1) : '-'),
    toneFn: (v) => (v >= 10 ? 'pos' : v < -35 ? 'neg' : ''),
  }),
  derivedFund('peToRoe', 'P/E to ROE', 'P/E÷ROE', 'Valuation', {
    compareBest: 'low_pos',
    fmt: (v) => (v != null ? `${v.toFixed(2)}x` : '-'),
    toneFn: (v) => (v <= 1.25 ? 'pos' : v > 3.0 ? 'neg' : ''),
  }),

  // Profitability
  storedFund('roe', 'ROE', 'ROE', 'Profitability', 'high', true),
  storedFund('roce', 'ROCE', 'ROCE', 'Profitability', 'high', true),
  storedFund('opm', 'Operating Margin', 'OPM', 'Profitability', 'high', true),
  storedFund('npm', 'Net Profit Margin', 'NPM', 'Profitability', 'high', false),

  // Growth
  storedFund('revGrowth', 'Rev. Growth', 'Rev Gr', 'Growth', 'high', true),
  storedFund('patGrowth', 'PAT Growth', 'PAT Gr', 'Growth', 'high', true),
  derivedFund('opLeverage', 'Op. Leverage Spread', 'PAT−Rev', 'Growth', {
    compareBest: 'high',
    fmt: (v) => (v != null ? fmtPct(v, true, 1) : '-'),
    toneFn: (v) => (v >= 3 ? 'pos' : v <= -5 ? 'neg' : ''),
  }),

  // Balance Sheet & Income
  storedFund('de', 'Debt / Equity', 'D/E', 'Balance Sheet & Income', 'low_nonneg', true),
  storedFund('promoter', 'Promoter Holding', 'Prom.', 'Balance Sheet & Income', 'high', true),
  storedFund('divYield', 'Div. Yield', 'Yield', 'Balance Sheet & Income', 'high', true),
  derivedFund('payoutRatio', 'Div. Payout (est.)', 'Payout', 'Balance Sheet & Income', {
    fmt: (v) => (v != null ? (v > 200 ? '>200%' : `${Math.round(v)}%`) : '-'),
    toneFn: (v) => (v > 95 ? 'neg' : v >= 20 && v <= 75 ? 'pos' : ''),
  }),
];

export const FUNDAMENTAL_IDS = FUNDAMENTAL_INDICATORS.map((i) => i.id);
const CORE_FUND_IDS = FUNDAMENTAL_INDICATORS.filter((i) => i.core).map((i) => i.id);

export const FUNDAMENTAL_PRESETS = [
  { id: 'all', label: `All (${FUNDAMENTAL_IDS.length})`, keep: FUNDAMENTAL_IDS },
  { id: 'core', label: `Core (${CORE_FUND_IDS.length})`, keep: CORE_FUND_IDS },
  {
    id: 'value',
    label: 'Deep Value',
    keep: ['pe', 'pb', 'peg', 'earningsYield', 'eps', 'bvps', 'grahamNum', 'grahamMos', 'de', 'divYield', 'payoutRatio', 'roe'],
  },
  {
    id: 'growth',
    label: 'Quality Growth',
    keep: ['pe', 'peg', 'peToRoe', 'roe', 'roce', 'opm', 'npm', 'revGrowth', 'patGrowth', 'opLeverage', 'promoter'],
  },
];
