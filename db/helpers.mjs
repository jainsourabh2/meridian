import crypto from 'node:crypto';
import { UNSAFE_OBJ_KEYS, db, getIstDay, sanitizeHttpsUrl } from './connection.mjs';
import { optNum as safeOptNum, safeNum } from '../src/utils/safePrimitives.js';
import { US_EXCHANGES } from '../src/utils/format.js';

export { UNSAFE_OBJ_KEYS, safeNum, safeOptNum, sanitizeHttpsUrl };

export const SYM_RE = /^[A-Z0-9][A-Z0-9._&-]{0,23}$/;

const ROW_CAP_TABLES = new Set([
  'closed_trades', 'cashflows', 'financial_goals', 'sips',
  'family_members', 'news_items', 'insider_deals', 'shared_snapshots',
  'user_alerts', 'trade_journal', 'earnings_notes', 'other_assets',
  'saved_views', 'tax_lots', 'trailing_stops', 'portfolio_snapshots',
  'paper_portfolios', 'paper_trades', 'filing_notes', 'conviction_checklists',
]);

export function checkRowCap(table, sub, max, label) {
  if (!ROW_CAP_TABLES.has(table)) {
    throw new Error(`Invalid row-cap table: ${String(table)}`);
  }
  const row = db.prepare(`SELECT count(*) AS n FROM ${table} WHERE sub = ?`).get(sub);
  return row && row.n >= max ? { error: `Maximum ${max} ${label} reached`, status: 400 } : null;
}

export function safeStr(v, fallback = '') {
  return typeof v === 'string' ? v : fallback;
}

export function cleanSym(raw) {
  if (typeof raw !== 'string') return '';
  const s = raw.toUpperCase().trim();
  if (!SYM_RE.test(s) || /\.(?:US|IN|NS|BO)\.(?:US|IN|NS|BO)$/i.test(s)) return '';
  return s;
}

export function parseMarketSymbol(rawSym, market = '', exch = '', { defaultMarket = '' } = {}) {
  const raw = cleanSym(rawSym);
  if (!raw) return { sym: '', raw: '', market: '', hasUs: false, hasIn: false, exchHint: '' };
  const hasUs = /\.US$/i.test(raw);
  const hasIn = /\.(?:IN|NS|BO)$/i.test(raw);
  const exchHint = /\.BO$/i.test(raw) ? 'BSE' : (/\.NS$/i.test(raw) ? 'NSE' : '');
  const sym = raw.replace(/\.(?:US|IN|NS|BO)$/i, '');
  if (!sym || /\.(?:US|IN|NS|BO)$/i.test(sym)) {
    return { sym: '', raw: '', market: '', hasUs: false, hasIn: false, exchHint: '' };
  }
  const mktIn = typeof market === 'string' ? market.trim().toUpperCase() : '';
  const exchU = typeof exch === 'string' ? exch.trim().toUpperCase() : '';
  let resolved = defaultMarket;
  if (hasUs) resolved = 'US';
  else if (hasIn) resolved = 'IN';
  else if (mktIn === 'US' || mktIn === 'IN') resolved = mktIn;
  else if (exchU && US_EXCHANGES.has(exchU)) resolved = 'US';
  return { sym, raw, market: resolved, hasUs, hasIn, exchHint };
}

/**
 * Infer 'IN' or 'US' for an untagged bare symbol using the user's holdings (exact bare match first),
 * then watchlist_items, then index_stocks vs us_index_stocks, defaulting to 'IN'.
 */
export function inferUntaggedMarketForSub(sub, normSym) {
  const symU = cleanSym(normSym);
  if (!symU) return 'IN';
  const hRow = db.prepare(
    `SELECT market, exch FROM holdings
     WHERE sub = ? AND UPPER(sym) IN (?, ?, ?, ?, ?)
     ORDER BY CASE WHEN UPPER(sym) = ? THEN 0 ELSE 1 END
     LIMIT 1`
  ).get(sub, symU, `${symU}.US`, `${symU}.IN`, `${symU}.NS`, `${symU}.BO`, symU);
  if (hRow) {
    return (hRow.market === 'US' || US_EXCHANGES.has(String(hRow.exch || '').trim().toUpperCase())) ? 'US' : 'IN';
  }
  const wRows = db.prepare(
    'SELECT DISTINCT market FROM watchlist_items WHERE sub = ? AND UPPER(sym) IN (?, ?, ?, ?, ?)'
  ).all(sub, symU, `${symU}.US`, `${symU}.IN`, `${symU}.NS`, `${symU}.BO`);
  if (wRows.length === 1 && (wRows[0].market === 'US' || wRows[0].market === 'IN')) {
    return wRows[0].market;
  }
  const inUsIdx = db.prepare('SELECT 1 FROM us_index_stocks WHERE UPPER(sym) = ? LIMIT 1').get(symU);
  const inInIdx = db.prepare('SELECT 1 FROM index_stocks WHERE UPPER(sym) = ? LIMIT 1').get(symU);
  if (inUsIdx && !inInIdx) return 'US';
  return 'IN';
}

export function uid(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(5).toString('hex')}`;
}

export function isStrictIsoDate(raw, { minYear = 1900, maxYear = 2100 } = {}) {
  if (typeof raw !== 'string') return false;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (!m) return false;
  const [, y, mo, d] = m.map(Number);
  if (y < minYear || y > maxYear || mo < 1 || mo > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

export function safeDate(raw, fallback = null) {
  if (typeof raw === 'string') {
    const s = raw.trim();
    if (isStrictIsoDate(s)) return s;
  }
  return fallback ?? getIstDay();
}

export function safeFxRate(raw, fallback = 86, { min = 40, max = 200, allowUnity = false } = {}) {
  const n = safeOptNum(raw);
  if (n == null) return fallback;
  if (allowUnity && n === 1) return 1;
  return n >= min && n <= max ? n : fallback;
}

export const US_TECH_PRICE_KEYS = [
  's1', 's2', 'r1', 'r2', 'sl', 's20', 's50', 's200', 'hi52', 'lo52',
  'atr', 'pivot', 'bbUp', 'bbMid', 'bbLo', 'ema9', 'ema20', 'ema21',
  'stVal', 'superTrend', 'vwap', 'vwap20', 'psar',
  'kcUp', 'kcLo', 'dcUp', 'dcLo', 'ichimokuTenkan', 'ichimokuKijun',
  'ichiSpanTop', 'ichiSpanBot', 'hh14', 'll14',
  'refC14', 'refC1M', 'refC3M', 'refC6M', 'refC1Y',
];
export const US_TECH_SIGNED_PRICE_KEYS = ['macd', 'macdSig', 'macdHist'];
const TECH_4DEC_PRICE_KEYS = new Set(['refC14', 'refC1M', 'refC3M', 'refC6M', 'refC1Y', 'hh14', 'll14']);

/**
 * Scale USD-denominated technical price/MACD fields by a positive finite factor (e.g. USD/INR FX).
 * Always returns a fresh shallow clone (including cloned `techSub`) so shared caches are never mutated.
 */
export function scaleTechPrices(rawTech, factor) {
  if (!rawTech || typeof rawTech !== 'object' || Array.isArray(rawTech)) return {};
  const f = safeOptNum(factor);
  const out = { ...rawTech };
  if (rawTech.techSub && typeof rawTech.techSub === 'object' && !Array.isArray(rawTech.techSub)) {
    out.techSub = { ...rawTech.techSub };
  }
  if (f == null || f <= 0 || Math.abs(f - 1) < 1e-9) return out;
  for (const k of US_TECH_PRICE_KEYS) {
    const v = safeOptNum(out[k]);
    if (v != null && v > 0) {
      const raw = v * f;
      const dec = TECH_4DEC_PRICE_KEYS.has(k) || Math.abs(raw) < 1 ? 4 : 2;
      const scaled = Number(raw.toFixed(dec));
      out[k] = scaled === 0 ? 0 : scaled;
    }
  }
  for (const k of US_TECH_SIGNED_PRICE_KEYS) {
    const v = safeOptNum(out[k]);
    if (v != null) {
      const raw = v * f;
      const dec = Math.abs(raw) < 1 ? 4 : 2;
      const scaled = Number(raw.toFixed(dec));
      out[k] = scaled === 0 ? 0 : scaled;
    }
  }
  return out;
}

export function stripUnsafeKeys(val, depth = 0, { maxDepth = 8, maxArr = 500, maxKeys = 200 } = {}, seen = new Set()) {
  if (val === null || typeof val !== 'object') return val;
  if (seen.has(val)) throw new TypeError('Circular reference in object');
  if (depth > maxDepth) return null;
  seen.add(val);
  try {
    if (Array.isArray(val)) {
      return val.slice(0, maxArr).map((item) => stripUnsafeKeys(item, depth + 1, { maxDepth, maxArr, maxKeys }, seen));
    }
    const out = {};
    let keys = 0;
    for (const [k, v] of Object.entries(val)) {
      if (UNSAFE_OBJ_KEYS.has(k)) continue;
      if (++keys > maxKeys) break;
      out[k] = stripUnsafeKeys(v, depth + 1, { maxDepth, maxArr, maxKeys }, seen);
    }
    return out;
  } finally {
    seen.delete(val);
  }
}
