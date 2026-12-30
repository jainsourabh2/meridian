// Shared formatting, entity extraction, and snapshot builders for Meridian's portfolioBot.
// Pure ES module (zero external dependencies) so it runs in Node (server.mjs) and browser.

import {
  fmtInr as fmtInrBase,
  fmtInrExact as fmtInrExactBase,
  fmtPct as fmtPctBase,
  fmtUsd as fmtUsdBase,
  isUsHolding as isUs,
  parseMetricNum as parseNum,
  resolveUsPositionUsd,
  resolveUsdPrice,
} from './format.js';
import { comparableFundNum } from './indicatorFundamentals.js';
import { effectiveIpoStatus, lookupPatternsEntry, lookupPatternsForStock, safePositiveFx as safeFx } from './planningMath.js';
import { optNum } from './safePrimitives.js';

export { lookupPatternsEntry, lookupPatternsForStock, parseNum };

const asciiMinus = (s) => s.replace('−', '-');

export function fmtInr(v, sign = false) {
  return asciiMinus(fmtInrBase(v, sign));
}

export function fmtInrPrice(v, sign = false) {
  return asciiMinus(fmtInrExactBase(v, sign));
}

export function fmtLakh(v, sign = false) {
  if (v == null || !Number.isFinite(v)) return '-';
  const abs = Math.abs(v);
  const s = v < 0 ? '-' : sign && v > 0 ? '+' : '';
  if (abs >= 1e7) return `${s}₹${(abs / 1e7).toFixed(2)} Cr`;
  if (abs >= 1e5) return `${s}₹${(abs / 1e5).toFixed(2)}L`;
  return fmtInr(v, sign);
}

export function fmtUsd(v, sign = false) {
  return asciiMinus(fmtUsdBase(v, sign));
}

export function fmtPct(v, sign = true, dec = 1) {
  return asciiMinus(fmtPctBase(v, sign, dec));
}

export function fmtPrice(h, usCurrency, fxRate) {
  const ltp = optNum(h?.ltp);
  const fx = safeFx(fxRate);
  if (isUs(h)) {
    if (usCurrency === 'USD') {
      const usd = resolveUsdPrice(h?.ltpUsd, ltp, fx);
      return usd == null ? '-' : fmtUsd(usd);
    }
    if (ltp != null && ltp > 0) return fmtInrPrice(ltp);
    const usd = optNum(h?.ltpUsd);
    if (usd != null && usd > 0) return fmtInrPrice(usd * fx);
  }
  if (ltp == null) return '-';
  return fmtInrPrice(ltp);
}

export function fmtPriceVal(h, v, usCurrency, fxRate, sign = false) {
  const n = optNum(v);
  if (n == null) return '-';
  const fx = safeFx(fxRate);
  return isUs(h) && usCurrency === 'USD' ? fmtUsd(n / fx, sign) : fmtInrPrice(n, sign);
}

export function fmtVal(h, v, usCurrency, fxRate, sign = false) {
  const n = optNum(v);
  if (n == null) return '-';
  const fx = safeFx(fxRate);
  return isUs(h) && usCurrency === 'USD' ? fmtUsd(n / fx, sign) : fmtInr(n, sign);
}

export const PRIVACY_MASK = '••••';

export function maskMoney(formatted, privacyMode = false) {
  return privacyMode ? PRIVACY_MASK : formatted;
}

export function resolveBotHoldingPnl(h, usCurrency, fxRate, privacyMode = false) {
  const fx = safeFx(fxRate);
  const us = isUs(h);
  const showUsd = us && usCurrency === 'USD';
  const rawCur = optNum(h?.cur);
  const rawInv = optNum(h?.inv);
  const rawPnl = optNum(h?.pnl);
  const rawPnlPct = optNum(h?.pnlPct);
  const qty = optNum(h?.qty);
  const ltpUsd = optNum(h?.ltpUsd);
  const avgUsd = optNum(h?.avgUsd);
  const hasNativeCur = us && ltpUsd != null && ltpUsd > 0 && qty != null && qty > 0;
  const hasNativeInv = us && avgUsd != null && avgUsd > 0 && qty != null && qty > 0;

  if (showUsd) {
    const u = resolveUsPositionUsd(h, fx);
    const hasCurSrc = hasNativeCur || rawCur != null;
    const hasInvSrc = hasNativeInv || rawInv != null;
    const cur = hasCurSrc ? u.curUsd : null;
    const inv = hasInvSrc ? u.invUsd : null;
    const hasDerivedPnl = hasCurSrc && hasInvSrc && (hasNativeCur || hasNativeInv || rawPnl != null || (rawCur > 0 && rawInv > 0));
    const pnl = hasDerivedPnl
      ? u.pnlUsd
      : (rawPnl != null ? rawPnl / fx : null);
    const pnlPct = (hasDerivedPnl && u.invUsd > 0)
      ? u.pnlPctUsd
      : rawPnlPct;
    return {
      pnl,
      pnlPct,
      cur,
      inv,
      fmtPnl: privacyMode ? PRIVACY_MASK : fmtUsd(pnl, true),
      fmtCur: privacyMode ? PRIVACY_MASK : fmtUsd(cur),
    };
  }

  if (us && (hasNativeCur || hasNativeInv)) {
    const u = resolveUsPositionUsd(h, fx);
    const useNativeCur = hasNativeCur && !(rawCur != null && rawCur > 0);
    const useNativeInv = hasNativeInv && !(rawInv != null && rawInv > 0);
    const cur = useNativeCur ? u.curUsd * fx : rawCur;
    const inv = useNativeInv ? u.invUsd * fx : rawInv;
    const derived = useNativeCur || useNativeInv;
    const pnl = (!derived && rawPnl != null) ? rawPnl : (cur != null && inv != null ? cur - inv : rawPnl);
    const pnlPct = (!derived && rawPnlPct != null) ? rawPnlPct : (pnl != null && inv != null && inv > 0 ? (pnl / inv) * 100 : rawPnlPct);
    return {
      pnl,
      pnlPct,
      cur,
      inv,
      fmtPnl: privacyMode ? PRIVACY_MASK : fmtInr(pnl, true),
      fmtCur: privacyMode ? PRIVACY_MASK : fmtInr(cur),
    };
  }

  return {
    pnl: rawPnl,
    pnlPct: rawPnlPct,
    cur: rawCur,
    inv: rawInv,
    fmtPnl: privacyMode ? PRIVACY_MASK : fmtInr(rawPnl, true),
    fmtCur: privacyMode ? PRIVACY_MASK : fmtInr(rawCur),
  };
}

export function extractCount(q, fallback = 5, max = 20) {
  const cleaned = String(q || '').replace(/\b(?:nifty(?:\s+(?:next|midcap|smallcap))?|nasdaq|sp|s\s*&\s*p)\s*(?:50|100|150|250|500)\b/gi, '');
  const m = cleaned.match(/\b(?:top|bottom|worst|best|first|last|show|lowest|highest|largest|biggest|cheapest)\s+(\d{1,2})\b/i)
    || cleaned.match(/\b(\d{1,2})\s+(?:stocks|holdings|gainers|losers|winners|peers|sectors)\b/i);
  if (!m) return fallback;
  return Math.max(1, Math.min(max, Number(m[1])));
}

const STOP_SYMS = new Set([
  'IN', 'US', 'IT', 'PE', 'PB', 'DE', 'SL', 'AI', 'ALL', 'TOP', 'BUY', 'LOW', 'NEW', 'RSI', 'ROE',
  'ONE', 'TWO', 'NOW', 'AND', 'FOR', 'THE', 'ARE', 'NOT', 'HAS', 'HOW', 'OUT', 'KEY', 'MAX', 'MIN',
  'ANY', 'CAN', 'SEE', 'SET', 'PAY', 'TAX', 'ADD', 'GET', 'DAY', 'USD', 'INR',
  'ON', 'BE', 'SO', 'WELL', 'COST', 'OIL', 'BSE', 'NSE', 'FAST',
]);

export const GENERIC_FIRST_WORDS = new Set([
  'india', 'indian', 'bharat', 'national', 'global', 'power', 'energy', 'metals', 'capital',
  'financial', 'nifty', 'nasdaq', 'group', 'united', 'first', 'american', 'general', 'bank', 'state',
  'realty', 'digital', 'solar', 'steel', 'target', 'housing', 'shipping', 'public', 'union',
  'international', 'southern', 'western', 'northern', 'royal', 'delta',
  'action', 'dollar', 'strategy', 'block', 'healthcare', 'quality', 'central', 'multi', 'asian',
]);

export function firstNameToken(name) {
  const raw = String(name || '').toLowerCase().trim().split(/\s+/)[0] || '';
  return raw.replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '').replace(/\.com$/i, '');
}

export function normalizeBotQueryUpper(q) {
  const toks = String(q || '')
    .toUpperCase()
    .replace(/[^A-Z0-9.&-]+/g, ' ')
    .split(/\s+/)
    .map((t) => t.replace(/^\.+|\.+$/g, ''))
    .filter(Boolean);
  return ` ${toks.join(' ')} `;
}

export function botSymKey(h) {
  const us = isUs(h);
  const raw = String(h?.sym || '').trim().toUpperCase().replace(/\.(?:US|IN|NS|BO)$/i, '');
  return `${us ? 'US' : 'IN'}:${raw}`;
}

export function findMentionedStocks(q, holdings, watchlistItems, extraPools = []) {
  const mkKey = (h) => botSymKey(h);
  const heldKeys = new Set((holdings || []).filter((h) => h?.sym).map(mkKey));
  const wlOnly = (watchlistItems || [])
    .filter((w) => w?.status === 'ready' && w?.sym && !heldKeys.has(mkKey(w)))
    .map((w) => ({ ...w, isWatchlist: true }));
  const owned = [...(holdings || []), ...wlOnly];
  const seen = new Set();
  const hits = [];
  const matchedExactSyms = new Set();
  const qUpper = normalizeBotQueryUpper(q);
  const qLower = q.toLowerCase();
  const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  const isExactSymHit = (h, isExtra) => {
    if (!h?.sym) return null;
    const sym = h.sym.toUpperCase();
    const bareSym = sym.replace(/\.(?:US|IN|NS|BO)$/i, '');
    const hasExplicitMktTag = (isUs(h) && bareSym.length >= 1 && qUpper.includes(` ${bareSym}.US `))
      || (!isUs(h) && bareSym.length >= 1 && (qUpper.includes(` ${bareSym}.IN `) || qUpper.includes(` ${bareSym}.NS `) || qUpper.includes(` ${bareSym}.BO `)));
    if (STOP_SYMS.has(bareSym) && !hasExplicitMktTag) {
      if (isExtra) return null;
      const rawHasExactUpper =
        new RegExp(`(?:^|[^A-Za-z0-9&.-])${escRe(bareSym)}(?=$|[^A-Za-z0-9&.-])`).test(q) &&
        (/[a-z]/.test(q) || q.trim().toUpperCase() === bareSym);
      if (!rawHasExactUpper) return null;
    }
    const matchSym = (sym.length >= 2 && qUpper.includes(` ${sym} `))
      || (bareSym.length >= 2 && bareSym !== sym && qUpper.includes(` ${bareSym} `))
      || hasExplicitMktTag;
    return matchSym ? { sym, bareSym } : null;
  };

  // Pass 1: collect all exact-symbol tokens across all pools so weak first-word matching never fires on them,
  // while preserving owned-before-extraPools result ordering in Pass 2.
  const collectExactSyms = (pool, isExtra) => {
    for (const h of pool) {
      const hit = isExactSymHit(h, isExtra);
      if (hit) {
        matchedExactSyms.add(hit.sym.toLowerCase());
        matchedExactSyms.add(hit.bareSym.toLowerCase());
      }
    }
  };
  collectExactSyms(owned, false);
  for (const pool of extraPools) {
    if (Array.isArray(pool) && pool.length) collectExactSyms(pool, true);
  }

  let qLowerForFirst = qLower;
  for (const s of matchedExactSyms) {
    if (!s) continue;
    qLowerForFirst = qLowerForFirst.replace(
      new RegExp(`(^|[^a-z0-9&.-])\\.*${escRe(s)}(?:\\.(?:us|in|ns|bo))?(?=\\.*(?:$|[^a-z0-9&.-]))`, 'g'),
      '$1 '
    );
  }

  // Pass 2: scan each pool (symbols then names) in priority order
  const scanPool = (pool, isExtra) => {
    for (const h of pool) {
      if (!h?.sym) continue;
      const key = mkKey(h);
      if (seen.has(key)) continue;
      if (isExactSymHit(h, isExtra)) {
        seen.add(key);
        hits.push(isExtra ? { ...h, isIndexStock: true } : h);
      }
    }
    for (const h of pool) {
      if (!h?.name || !h?.sym) continue;
      const key = mkKey(h);
      if (seen.has(key)) continue;
      const nm = h.name.toLowerCase().trim();
      const first = firstNameToken(nm);
      if (nm.length >= 5 && new RegExp(`(?:^|[^a-z0-9])${escRe(nm)}(?=$|[^a-z0-9])`).test(qLower)) {
        seen.add(key);
        hits.push(isExtra ? { ...h, isIndexStock: true } : h);
      } else if (
        first &&
        first.length >= 5 &&
        !GENERIC_FIRST_WORDS.has(first) &&
        new RegExp(`(?:^|[^a-z0-9-])${escRe(first)}(?=$|[^a-z0-9-])`).test(qLowerForFirst)
      ) {
        seen.add(key);
        hits.push(isExtra ? { ...h, isIndexStock: true } : h);
      }
    }
  };

  scanPool(owned, false);
  for (const pool of extraPools) {
    if (Array.isArray(pool) && pool.length) scanPool(pool, true);
  }
  return hits;
}

export function detectIndexUniverse(ql, indexStocks = [], usIndexStocks = []) {
  if (/\bnifty\s*500\b|\bnifty500\b/.test(ql)) {
    return { code: 'NIFTY500', label: 'Nifty 500', items: indexStocks };
  }
  if (/\bnifty\s*100\b|\bnifty100\b/.test(ql)) {
    return { code: 'NIFTY100', label: 'Nifty 100', items: indexStocks.filter((s) => s.inNifty100) };
  }
  if (/\bnifty\s*50\b|\bnifty50\b/.test(ql)) {
    return { code: 'NIFTY50', label: 'Nifty 50', items: indexStocks.filter((s) => s.inNifty50) };
  }
  if (/\bnasdaq\s*100\b|\bnasdaq100\b|\bndx\b/.test(ql)) {
    return { code: 'NASDAQ100', label: 'Nasdaq 100', items: usIndexStocks.filter((s) => s.inNasdaq100) };
  }
  if (/\bs\s*&\s*p\s*500\b|\bsp\s*500\b|\bsp500\b/.test(ql)) {
    return { code: 'SP500', label: 'S&P 500', items: usIndexStocks.filter((s) => s.inSp500) };
  }
  return null;
}

export function extractNumericClauses(ql) {
  const re = /\b(p\/?e|p\/?b|roe|roce|d\/?e|rsi|score)\s*(<=|>=|<|>|below|under|above|over|less than|more than)\s*(-?(?:\d+(?:\.\d+)?|\.\d+))/g;
  const keyMap = { pe: 'pe', 'p/e': 'pe', pb: 'pb', 'p/b': 'pb', roe: 'roe', roce: 'roce', de: 'de', 'd/e': 'de', rsi: 'rsi', score: 'score' };
  const clauses = [];
  let m;
  while ((m = re.exec(ql)) !== null) {
    const field = keyMap[m[1]];
    const dir = /^(>|>=|above|over|more)/.test(m[2]) ? 'gt' : 'lt';
    const inclusive = /^(<=|>=)/.test(m[2]);
    const thr = Number(m[3]);
    if (field && Number.isFinite(thr)) {
      clauses.push({ field, dir, inclusive, thr, opLabel: dir === 'lt' ? (inclusive ? '<=' : '<') : (inclusive ? '>=' : '>') });
    }
  }
  return clauses;
}

export function readClauseVal(h, field) {
  if (field === 'rsi') return optNum(h.tech?.rsi);
  if (field === 'score') return optNum(h.score);
  return comparableFundNum(h.fundamentals, field);
}

export function matchesClause(h, c) {
  const n = readClauseVal(h, c.field);
  if (n === null) return false;
  if (c.field === 'pe' && c.dir === 'lt') return n > 0 && (c.inclusive ? n <= c.thr : n < c.thr);
  if (c.dir === 'lt') return c.inclusive ? n <= c.thr : n < c.thr;
  return c.inclusive ? n >= c.thr : n > c.thr;
}

const SECTOR_ALIASES = [
  ['Banking & NBFC', ['bank', 'banking', 'nbfc', 'banks', 'finance', 'financial']],
  ['Capital Markets & Wealth', ['capital market', 'capital markets', 'broker', 'wealth', 'exchange', 'amc']],
  ['Auto & Auto Ancillaries', ['auto', 'autos', 'automobile', 'ev', 'car']],
  ['Capital Goods & Industrials', ['capital goods', 'industrial', 'industrials', 'engineering']],
  ['Metals, Mining & Coal', ['metal', 'metals', 'mining', 'coal', 'steel', 'copper', 'zinc', 'silver']],
  ['Consumer & Retail', ['consumer', 'retail', 'fmcg']],
  ['Power & Renewables', ['power', 'renewable', 'renewables', 'solar', 'wind', 'electricity']],
  ['Defence & Aerospace', ['defence', 'defense', 'aerospace', 'shipbuilding']],
  ['Oil, Gas & Energy', ['oil', 'gas', 'energy', 'petroleum', 'refinery']],
  ['Real Estate & Building Mat.', ['real estate', 'realty', 'cement', 'building']],
  ['IT, Cloud & EMS', ['it', 'software', 'cloud', 'ems', 'tech', 'technology']],
  ['Infra, Ports & Railways', ['infra', 'infrastructure', 'port', 'ports', 'railway', 'railways']],
  ['Pharma & Healthcare', ['pharma', 'healthcare', 'hospital', 'health']],
  ['Telecom & Digital', ['telecom', 'digital', 'communication']],
  ['Chemicals', ['chemical', 'chemicals']],
  ['US Technology', ['us tech', 'us technology', 'semiconductor', 'ai', 'tech', 'technology', 'software']],
  ['US Basic Materials', ['us material', 'us materials', 'us mining', 'us metals', 'material', 'materials', 'mining', 'metals', 'silver']],
  ['US Industrials', ['us industrial', 'us industrials', 'industrial', 'industrials']],
  ['US Communication', ['us communication', 'us telecom', 'communication', 'telecom']],
  ['Gold ETF', ['gold', 'gold etf']],
  // NSE & GICS index sector taxonomies (only match when present in scope)
  ['Information Technology', ['it', 'software', 'cloud', 'tech', 'technology', 'semiconductor', 'ai']],
  ['Technology', ['it', 'software', 'cloud', 'tech', 'technology', 'semiconductor', 'ai']],
  ['Financial Services', ['bank', 'banking', 'nbfc', 'banks', 'finance', 'financial', 'financials']],
  ['Financials', ['bank', 'banking', 'nbfc', 'banks', 'finance', 'financial']],
  ['Healthcare', ['pharma', 'healthcare', 'health care', 'hospital', 'health', 'biotech']],
  ['Health Care', ['pharma', 'healthcare', 'hospital', 'health', 'biotech']],
  ['Automobile and Auto Components', ['auto', 'autos', 'automobile', 'ev', 'car']],
  ['Fast Moving Consumer Goods', ['fmcg', 'consumer', 'staples', 'retail']],
  ['Consumer Discretionary', ['consumer', 'retail', 'discretionary', 'auto', 'autos']],
  ['Consumer Staples', ['fmcg', 'staples', 'consumer staples']],
  ['Consumer Services', ['consumer services', 'retail']],
  ['Consumer Durables', ['durables', 'consumer durables']],
  ['Oil Gas & Consumable Fuels', ['oil', 'gas', 'energy', 'petroleum', 'refinery', 'fuel']],
  ['Energy', ['oil', 'gas', 'energy', 'petroleum', 'refinery']],
  ['Metals & Mining', ['metal', 'metals', 'mining', 'coal', 'steel', 'copper', 'zinc', 'silver']],
  ['Materials', ['metal', 'metals', 'mining', 'steel', 'material', 'materials', 'chemicals']],
  ['Capital Goods', ['capital goods', 'industrial', 'industrials', 'engineering', 'defence', 'defense']],
  ['Industrials', ['industrial', 'industrials', 'capital goods', 'aerospace', 'defence', 'defense']],
  ['Power', ['power', 'renewable', 'renewables', 'solar', 'wind', 'electricity', 'utilities']],
  ['Utilities', ['utilities', 'utility', 'power', 'electricity', 'renewable']],
  ['Realty', ['real estate', 'realty', 'property']],
  ['Real Estate', ['real estate', 'realty', 'reit', 'property']],
  ['Construction Materials', ['cement', 'building materials']],
  ['Construction', ['infra', 'infrastructure', 'construction']],
  ['Telecommunication', ['telecom', 'digital', 'communication']],
  ['Communication Services', ['telecom', 'communication', 'media', 'digital']],
  ['Media Entertainment & Publication', ['media', 'entertainment']],
  ['Textiles', ['textile', 'textiles', 'apparel']],
];

export function isItSectorMention(rawQ) {
  const s = String(rawQ || '');
  const sl = s.toLowerCase();
  return /\bIT\b(?!['’])/.test(s)
    || /\b(?:it\s+(?:sector|stocks?|holdings?|peers?|companies|names|portfolio|exposure)|(?:my|top|best|worst)\s+it(?!['’])\b)/.test(sl);
}

export function findMentionedSector(q, holdings) {
  const rawQ = String(q || '');
  const qLower = rawQ.toLowerCase();
  const sectors = [...new Set((Array.isArray(holdings) ? holdings : []).map((h) => h?.sector).filter(Boolean))];
  const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const matchesItSector = () => isItSectorMention(rawQ);
  for (const sec of [...sectors].sort((a, b) => b.length - a.length)) {
    const sl = sec.toLowerCase();
    if (sl === 'other' && !/\bother\s+sector\b/.test(qLower)) continue;
    if (sl === 'it') {
      if (matchesItSector()) return sec;
      continue;
    }
    if (new RegExp(`(?:^|[^a-z0-9])${escRe(sl)}(?=$|[^a-z0-9])`).test(qLower)) return sec;
  }
  for (const [sec, words] of SECTOR_ALIASES) {
    if (sectors.includes(sec) && words.some((w) => (w === 'it' ? matchesItSector() : new RegExp(`\\b${w}\\b`).test(qLower)))) {
      return sec;
    }
  }
  return null;
}

export function stockTable(list, usCurrency, fxRate, extraCol = null) {
  const isIndexList = list.length > 0 && list.every((h) => h.isIndexStock);
  const headers = ['Stock', 'LTP', 'Day', 'Signal', extraCol ? extraCol.label : (isIndexList ? '1Y %' : 'P&L %')];
  const rows = list.map((h) => {
    const hp = !isIndexList && !h.isWatchlist ? resolveBotHoldingPnl(h, usCurrency, fxRate) : null;
    const dayN = optNum(h.dayPct);
    const ret1YN = optNum(h.tech?.ret1Y);
    return [
      { sym: h.sym, exch: h.exch, market: isUs(h) ? 'US' : 'IN' },
      fmtPrice(h, usCurrency, fxRate),
      { text: fmtPct(dayN, true, 2), cls: dayN == null ? 'muted' : dayN >= 0 ? 'pos' : 'neg' },
      h.signal ? `${h.signal} (${h.score ?? '-'})` : '-',
      extraCol
        ? extraCol.fn(h)
        : (isIndexList
          ? { text: ret1YN != null ? fmtPct(ret1YN) : '-', cls: ret1YN == null ? 'muted' : ret1YN >= 0 ? 'pos' : 'neg' }
          : { text: h.isWatchlist ? 'Watchlist' : fmtPct(hp.pnlPct), cls: h.isWatchlist || hp.pnlPct == null ? 'muted' : hp.pnlPct >= 0 ? 'pos' : 'neg' }),
    ];
  });
  return { headers, rows };
}

const MAX_SNAPSHOT_HOLDINGS = 100;
const MAX_SNAPSHOT_BYTES = 60 * 1024;

function utf8ByteLength(str) {
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(str).length;
  return str.length * 2;
}

function capStr(val, maxLen) {
  if (typeof val !== 'string') return val;
  return val.length > maxLen ? val.slice(0, maxLen) : val;
}

export function buildCompactPortfolioSnapshot(ctx = {}) {
  const { portfolio, corporateActions, ipos, patternsMap = {}, fxRate: rawFxRate = 86 } = ctx || {};
  const fxRate = safeFx(rawFxRate, 86);
  const rawHoldings = Array.isArray(portfolio?.holdings) ? portfolio.holdings : [];
  const ranked = [...rawHoldings]
    .sort((a, b) => ((optNum(b?.wt) ?? 0) - (optNum(a?.wt) ?? 0)) || ((optNum(b?.cur) ?? 0) - (optNum(a?.cur) ?? 0)))
    .slice(0, MAX_SNAPSHOT_HOLDINGS);

  const holdings = ranked.map((h) => ({
    sym: capStr(h.sym, 32),
    mkt: capStr(h.market, 8),
    sec: capStr(h.sector, 64),
    qty: h.qty,
    avg: h.avg,
    ltp: h.ltp,
    ltpUsd: h.ltpUsd,
    cur: Math.round(optNum(h.cur) ?? 0) || 0,
    pnl: Math.round(optNum(h.pnl) ?? 0) || 0,
    pnlPct: h.pnlPct,
    dayPct: h.dayPct,
    wt: h.wt,
    sig: capStr(h.signal, 24),
    score: h.score,
    tier: capStr(h.tier, 8),
    pe: capStr(h.fundamentals?.pe, 24),
    roe: capStr(h.fundamentals?.roe, 24),
    roce: capStr(h.fundamentals?.roce, 24),
    rsi: optNum(h.tech?.rsi) != null ? Math.round(optNum(h.tech?.rsi)) : null,
    trend: capStr(h.tech?.trend, 32),
    s1: h.tech?.s1,
    r1: h.tech?.r1,
    sl: h.tech?.sl,
    ret1Y: h.tech?.ret1Y,
    pats: lookupPatternsForStock(patternsMap, h).slice(0, 5).map((p) => capStr(`${p.name}(${p.status})`, 48)),
  }));

  const snap = {
    asOf: portfolio?.asOf,
    usdInr: fxRate,
    cash: portfolio?.cash,
    summary: portfolio?.summary,
    holdings,
    ...(rawHoldings.length > holdings.length ? { holdingsTruncated: true, totalHoldingsCount: rawHoldings.length } : {}),
    upcomingCorporateActions: (corporateActions?.items || []).slice(0, 15).map((c) => ({
      sym: capStr(c.sym, 32),
      type: capStr(c.type, 24),
      detail: capStr(c.detail, 140),
      date: capStr(c.exDate || c.payDate, 24),
    })),
    openIpos: (ipos?.items || [])
      .filter((i) => effectiveIpoStatus(i) === 'open')
      .slice(0, 20)
      .map((i) => ({
        name: capStr(i.name, 80),
        board: capStr(i.board, 24),
        closeDate: capStr(i.closeDate, 24),
        priceBand: capStr(i.priceBand, 48),
      })),
  };

  let serialized = JSON.stringify(snap);
  if (utf8ByteLength(serialized) > MAX_SNAPSHOT_BYTES) {
    snap.upcomingCorporateActions = snap.upcomingCorporateActions.slice(0, 5);
    snap.openIpos = snap.openIpos.slice(0, 5);
    if (snap.summary && typeof snap.summary === 'object' && utf8ByteLength(JSON.stringify(snap.summary)) > 4096) {
      snap.summary = {
        count: snap.summary.count,
        invested: snap.summary.invested,
        current: snap.summary.current,
        pnl: snap.summary.pnl,
        pnlPct: snap.summary.pnlPct,
      };
    }
    serialized = JSON.stringify(snap);
  }
  if (utf8ByteLength(serialized) > MAX_SNAPSHOT_BYTES) {
    snap.holdings = snap.holdings.map(({ pats: _pats, ...rest }) => rest);
    serialized = JSON.stringify(snap);
  }
  while (snap.holdings.length > 0 && utf8ByteLength(serialized) > MAX_SNAPSHOT_BYTES) {
    const drop = Math.max(1, Math.floor(snap.holdings.length / 4));
    snap.holdings = snap.holdings.slice(0, Math.max(0, snap.holdings.length - drop));
    snap.holdingsTruncated = true;
    serialized = JSON.stringify(snap);
  }
  if (utf8ByteLength(serialized) > MAX_SNAPSHOT_BYTES) {
    snap.upcomingCorporateActions = [];
    snap.openIpos = [];
    if (snap.summary && typeof snap.summary === 'object') {
      snap.summary = {
        count: snap.summary.count,
        invested: snap.summary.invested,
        current: snap.summary.current,
        pnl: snap.summary.pnl,
        pnlPct: snap.summary.pnlPct,
      };
    }
  }
  return snap;
}
