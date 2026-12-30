import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initSchema } from './schema.mjs';
import { sanitizeHiddenIndicators } from '../src/utils/indicatorCatalog.js';
import { SCORING_PRESETS, resolveScoringProfile } from '../src/utils/valuationAndFactors.js';
import { optNum } from '../src/utils/safePrimitives.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DB_PATH = path.resolve(process.env.MERIDIAN_DB || path.join(ROOT, 'data', 'meridian.db'));
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true, mode: 0o700 });

export const db = new DatabaseSync(DB_PATH);
try { fs.chmodSync(DB_PATH, 0o600); } catch {}
initSchema(db);
for (const suf of ['', '-wal', '-shm']) {
  try {
    if (fs.existsSync(DB_PATH + suf)) fs.chmodSync(DB_PATH + suf, 0o600);
  } catch {}
}

export const ALLOWED_DEFAULT_TABS = [
  'overview', 'brief', 'holdings', 'networth', 'analytics', 'intelligence', 'wealth', 'pulse',
  'losers', 'fundamentals', 'technicals', 'compare', 'sectors', 'tax', 'globalcues', 'intraday',
  'optionchain', 'indices', 'ipos', 'actions', 'earnings', 'watchlist', 'alerts', 'holidays',
  'queue', 'learn',
];

export const DEFAULT_USER_SETTINGS = {
  theme: 'light',
  accent: 'cobalt',
  density: 'comfortable',
  defaultMarket: 'ALL',
  defaultTab: 'overview',
  usCurrency: 'USD',
  priceIntervalMin: 5,
  chartType: 'line',
  chartRange: '1Y',
  showFibonacci: true,
  showSrLevels: true,
  showSma50: true,
  showBollinger: false,
  privacyMode: false,
  showToasts: true,
  onboardingCompleted: false,
  hiddenIndicators: [],
  scoringProfile: { preset: 'balanced', weights: { ...SCORING_PRESETS.balanced.weights } },
};

function sanitizeSettings(raw) {
  const s = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const pick = (val, allowed, fallback) => (allowed.includes(val) ? val : fallback);
  const rawInterval = optNum(s.priceIntervalMin);
  return {
    theme: pick(s.theme, ['light', 'dark', 'system'], DEFAULT_USER_SETTINGS.theme),
    accent: pick(s.accent, ['cobalt', 'emerald', 'violet', 'slate', 'amber'], DEFAULT_USER_SETTINGS.accent),
    density: pick(s.density, ['comfortable', 'compact'], DEFAULT_USER_SETTINGS.density),
    defaultMarket: pick(s.defaultMarket, ['ALL', 'IN', 'US'], DEFAULT_USER_SETTINGS.defaultMarket),
    defaultTab: pick(
      s.defaultTab,
      ALLOWED_DEFAULT_TABS,
      DEFAULT_USER_SETTINGS.defaultTab
    ),
    usCurrency: pick(s.usCurrency, ['USD', 'INR'], DEFAULT_USER_SETTINGS.usCurrency),
    priceIntervalMin: pick(rawInterval, [0, 2, 5, 10, 15], DEFAULT_USER_SETTINGS.priceIntervalMin),
    chartType: pick(s.chartType, ['line', 'candles'], DEFAULT_USER_SETTINGS.chartType),
    chartRange: pick(s.chartRange, ['1M', '3M', '6M', '1Y'], DEFAULT_USER_SETTINGS.chartRange),
    showFibonacci: s.showFibonacci === undefined ? DEFAULT_USER_SETTINGS.showFibonacci : Boolean(s.showFibonacci),
    showSrLevels: s.showSrLevels === undefined ? DEFAULT_USER_SETTINGS.showSrLevels : Boolean(s.showSrLevels),
    showSma50: s.showSma50 === undefined ? DEFAULT_USER_SETTINGS.showSma50 : Boolean(s.showSma50),
    showBollinger: s.showBollinger === undefined ? DEFAULT_USER_SETTINGS.showBollinger : Boolean(s.showBollinger),
    privacyMode: Boolean(s.privacyMode),
    showToasts: s.showToasts === undefined ? DEFAULT_USER_SETTINGS.showToasts : Boolean(s.showToasts),
    onboardingCompleted: Boolean(s.onboardingCompleted),
    hiddenIndicators: sanitizeHiddenIndicators(s.hiddenIndicators),
    scoringProfile: (() => {
      const sp = resolveScoringProfile(s.scoringProfile);
      return { preset: sp.preset, weights: sp.weights };
    })(),
  };
}

export function emptyPortfolio() {
  return {
    asOf: getIstDay(),
    cash: 0,
    pricesUpdatedAt: null,
    summary: {
      count: 0,
      inCount: 0,
      usCount: 0,
      usCur: 0,
      usWt: 0,
      usdInr: null,
      nseCount: 0,
      bseCount: 0,
      invested: 0,
      current: 0,
      pnl: 0,
      pnlPct: 0,
      dayChg: 0,
      dayPct: 0,
      winnersCount: 0,
      winnersInv: 0,
      winnersCur: 0,
      winnersPnl: 0,
      losersCount: 0,
      losersInv: 0,
      losersCur: 0,
      losersPnl: 0,
      psuCount: 0,
      psuCur: 0,
      psuWt: 0,
      financialsWt: 0,
      top2PnlShare: 0,
      top5Wt: 0,
      top10Wt: 0,
      signalCounts: {
        'Strong Buy': 0,
        Buy: 0,
        Hold: 0,
        Sell: 0,
        'Strong Sell': 0,
      },
    },
    sectors: [],
    holdings: [],
  };
}

export function emptyBrokerState(label = '') {
  return {
    connected: false,
    status: 'disconnected',
    label,
    method: null,
    userId: null,
    userName: null,
    fileName: null,
    cash: 0,
    usdInr: null,
    loginUrl: null,
    error: null,
    holdingsCount: 0,
    lastSyncedAt: null,
    syncRequestedAt: null,
    conversationId: null,
  };
}

export const UNSAFE_OBJ_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function sanitizeHttpsUrl(raw, maxLen = 1024) {
  if (typeof raw !== 'string') return '';
  const s = raw.trim();
  if (!s || s.length > maxLen || /\s/.test(s)) return '';
  try {
    const u = new URL(s);
    return u.protocol === 'https:' && !u.username && !u.password ? u.toString().slice(0, maxLen) : '';
  } catch {
    return '';
  }
}

function brokerRowToObj(r) {
  return {
    connected: Boolean(r.connected),
    status: r.status || 'disconnected',
    label: r.label || r.broker_id,
    method: r.method || null,
    userId: r.user_id || null,
    userName: r.user_name || null,
    fileName: r.file_name || null,
    cash: numOrZero(r.cash),
    usdInr: optNum(r.usd_inr),
    loginUrl: sanitizeHttpsUrl(r.login_url, 2048) || null,
    error: r.error || null,
    holdingsCount: Math.max(0, Math.round(numOrZero(r.holdings_count))),
    lastSyncedAt: r.last_synced_at || null,
    syncRequestedAt: r.sync_requested_at || null,
    conversationId: r.conversation_id || null,
    updatedAt: r.updated_at || null,
  };
}

export function safeJsonReviver(key, value) {
  return UNSAFE_OBJ_KEYS.has(key) ? undefined : value;
}

function parseJsonSafe(raw, fallback) {
  if (typeof raw !== 'string' || !raw) return fallback;
  try {
    const hasUnsafe =
      raw.includes('__proto__') ||
      raw.includes('constructor') ||
      raw.includes('prototype') ||
      raw.includes('\\u');
    const v = hasUnsafe ? JSON.parse(raw, safeJsonReviver) : JSON.parse(raw);
    if (Array.isArray(fallback)) return Array.isArray(v) ? v : fallback;
    return v && typeof v === 'object' && !Array.isArray(v) ? v : fallback;
  } catch {
    return fallback;
  }
}

function numOrZero(v) {
  const n = optNum(v);
  return n != null ? n : 0;
}

function holdingRowToObj(r) {
  const qty = numOrZero(r.qty);
  return {
    sym: r.sym,
    market: r.market || 'IN',
    exch: r.exch || 'NSE',
    currency: r.currency || (r.market === 'US' ? 'USD' : 'INR'),
    token: numOrZero(r.token),
    isin: r.isin || '',
    name: r.name || r.sym,
    sector: r.sector || 'Other',
    tier: r.tier || 'B',
    isPsu: Boolean(r.is_psu),
    isLoser: Boolean(r.is_loser),
    isStub: Boolean(r.is_stub),
    qty,
    avg: numOrZero(r.avg),
    ltp: numOrZero(r.ltp),
    close: numOrZero(r.close),
    avgUsd: optNum(r.avg_usd),
    ltpUsd: optNum(r.ltp_usd),
    inv: numOrZero(r.inv),
    cur: numOrZero(r.cur),
    pnl: numOrZero(r.pnl),
    pnlPct: numOrZero(r.pnl_pct),
    dayChg: numOrZero(r.day_chg),
    dayPct: numOrZero(r.day_pct),
    wt: numOrZero(r.wt),
    brokers: parseJsonSafe(r.brokers_json, []),
    fundScore: optNum(r.fund_score),
    techScore: optNum(r.tech_score),
    score: optNum(r.score),
    signal: r.signal || 'Hold',
    signalReason: r.signal_reason || '',
    scoreBreakdown: parseJsonSafe(r.score_breakdown_json, {}),
    fundamentals: parseJsonSafe(r.fundamentals_json, {}),
    tech: parseJsonSafe(r.tech_json, {}),
  };
}

export { sanitizeSettings, brokerRowToObj, holdingRowToObj, parseJsonSafe };

let _txDepth = 0;

let _rollbackEpoch = 0;

/**
 * Nesting-safe SQLite write transaction helper (BEGIN IMMEDIATE at top level, SAVEPOINT when nested).
 */
export function withWriteTx(fn) {
  const depth = _txDepth;
  if (depth === 0) db.exec('BEGIN IMMEDIATE');
  else db.exec('SAVEPOINT meridian_nested_tx');
  _txDepth += 1;
  try {
    const out = fn();
    if (depth === 0) db.exec('COMMIT');
    else db.exec('RELEASE SAVEPOINT meridian_nested_tx');
    return out;
  } catch (err) {
    _rollbackEpoch += 1;
    try {
      if (depth === 0) db.exec('ROLLBACK');
      else {
        db.exec('ROLLBACK TO SAVEPOINT meridian_nested_tx');
        db.exec('RELEASE SAVEPOINT meridian_nested_tx');
      }
    } catch {}
    throw err;
  } finally {
    _txDepth = Math.max(0, _txDepth - 1);
  }
}

const _dataVersionStmt = db.prepare('PRAGMA data_version');
const _totalChangesStmt = db.prepare('SELECT total_changes() AS tc');
let _ignoredMetricsChanges = 0;

/**
 * Exclude high-frequency internal api_metrics flushes from invalidating market/instrument read caches.
 */
export function noteIgnoredMetricsChanges(delta) {
  const n = Math.floor(Number(delta) || 0);
  if (n > 0) _ignoredMetricsChanges += n;
}

/**
 * Cheap (~0.5us) monotonic token combining SQLite's cross-process `data_version`
 * and in-process `total_changes()` (net of api_metrics flushes) so in-memory read caches
 * stay 100% coherent across both Node writes and external Python ETL commits without thrashing.
 */
export function getDbVersionToken() {
  const dv = _dataVersionStmt.get()?.data_version ?? 0;
  const tc = (_totalChangesStmt.get()?.tc ?? 0) - _ignoredMetricsChanges;
  return `${dv}:${tc}:${_rollbackEpoch}`;
}

const IST_DAY_FMT = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' });

export function getIstDay(date = new Date()) {
  const safe = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
  return IST_DAY_FMT.format(safe);
}
