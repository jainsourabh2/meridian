import { isStrictIsoDate } from '../../db/helpers.mjs';
import { getIstDateAndHhmm, pruneCandlesToMaxDays } from '../../src/utils/intradayStrategies.js';
import { INTRADAY_MAX_DAYS } from '../../src/utils/intradayConstants.js';
import { optNum } from '../../src/utils/safePrimitives.js';

export const KITE_API_KEY_RE = /^[A-Za-z0-9]{8,40}$/;
export const KITE_SECRET_RE = /^[A-Za-z0-9]{12,80}$/;
export const KITE_REQ_TOKEN_RE = /^[A-Za-z0-9]{12,80}$/;
export const KITE_INSTRUMENT_RE = /^[A-Z]{2,10}:[A-Z0-9][A-Z0-9._&-]{0,23}$/;
export const KITE_QUOTE_INSTRUMENT_RE = /^[A-Z]{2,10}:[A-Z0-9](?:[A-Z0-9._&-]| [A-Z0-9]){0,28}$/;
const KITE_RESET_HHMM_IST = '06:00';
const ISO_TS_WITH_TZ_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:?\d{2})$/;
const ISO_NAIVE_TS_RE = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?$/;

export function shiftIsoDate(isoDay, deltaDays) {
  if (!isStrictIsoDate(isoDay)) return '';
  const delta = optNum(deltaDays);
  if (delta == null) return '';
  const [y, mo, d] = isoDay.split('-').map(Number);
  const dt = new Date(Date.UTC(y, mo - 1, d + Math.trunc(delta)));
  if (Number.isNaN(dt.getTime())) return '';
  const yy = dt.getUTCFullYear();
  if (yy < 100 || yy > 9999) return '';
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${String(yy).padStart(4, '0')}-${mm}-${dd}`;
}

/**
 * Zerodha Kite Connect access tokens expire around 06:00 IST every morning.
 * Return the active Kite session day (previous IST date before 06:00 IST, current IST date at/after 06:00 IST).
 */
export function getKiteSessionDay(now = new Date()) {
  const { day, hhmm } = getIstDateAndHhmm(now);
  if (!day) return '';
  return hhmm < KITE_RESET_HHMM_IST ? shiftIsoDate(day, -1) : day;
}

export function getKiteExpiresHint(now = new Date()) {
  const { hhmm } = getIstDateAndHhmm(now);
  return hhmm && hhmm < KITE_RESET_HHMM_IST
    ? 'Valid until 06:00 IST today'
    : 'Valid until 06:00 IST tomorrow';
}

export function maskKiteKey(raw) {
  const s = (typeof raw === 'string' ? raw : '').trim();
  if (!s) return '';
  if (s.length <= 8) return `${s.slice(0, 2)}••••`;
  return `${s.slice(0, 4)}••••••••${s.slice(-3)}`;
}

export function extractKiteRequestToken(rawInput) {
  if (typeof rawInput !== 'string') return '';
  const s = rawInput.trim();
  if (!s || s.length > 2048) return '';
  if (KITE_REQ_TOKEN_RE.test(s)) return s;
  try {
    const u = new URL(s);
    const rt = String(u.searchParams.get('request_token') || '').trim();
    if (KITE_REQ_TOKEN_RE.test(rt)) return rt;
  } catch {
    const m = /[?&]request_token=([A-Za-z0-9]{12,80})\b/.exec(s);
    if (m && KITE_REQ_TOKEN_RE.test(m[1])) return m[1];
  }
  return '';
}

/**
 * Parse a Kite ISO timestamp string into epoch milliseconds, interpreting timezone-less
 * Kite strings explicitly as IST (+05:30) rather than host local time.
 */
export function parseKiteTimestampMs(rawTs) {
  const s = (typeof rawTs === 'string' ? rawTs : '').trim();
  if (!s || s.length < 10) return NaN;
  const datePart = s.slice(0, 10);
  if (!isStrictIsoDate(datePart)) return NaN;
  if (ISO_TS_WITH_TZ_RE.test(s)) return Date.parse(s);
  if (ISO_NAIVE_TS_RE.test(s)) {
    const norm = s.replace(' ', 'T');
    return Date.parse(norm.length === 16 ? `${norm}:00+05:30` : `${norm}+05:30`);
  }
  if (s.length === 10) return Date.parse(`${s}T00:00:00+05:30`);
  return NaN;
}

/**
 * Shared day-change summary computation for pruned 5-minute intraday candles (Kite & Yahoo).
 */
export function computeIntradayDayMetrics(candles, days, fallbackPrevClose = null, liveLtp = null) {
  const latestDay = days[days.length - 1];
  const prevDay = days.length >= 2 ? days[days.length - 2] : null;
  let prevClose = null;
  if (prevDay) {
    for (let i = candles.length - 1; i >= 0; i -= 1) {
      if (candles[i].istDate === prevDay) {
        prevClose = candles[i].c;
        break;
      }
    }
  }
  if (prevClose == null || prevClose <= 0) {
    const fb = optNum(fallbackPrevClose);
    if (fb != null && fb > 0) prevClose = fb;
  }
  const lastCandle = candles[candles.length - 1];
  const ltpOverride = optNum(liveLtp);
  const ltp = ltpOverride != null && ltpOverride > 0
    ? (Number(ltpOverride.toFixed(2)) || 0)
    : (Number(lastCandle.c.toFixed(2)) || 0);
  const dayChg = prevClose && prevClose > 0 ? (Number((ltp - prevClose).toFixed(2)) || 0) : 0;
  const dayPct = prevClose && prevClose > 0 ? (Number(((dayChg / prevClose) * 100).toFixed(2)) || 0) : 0;
  return { latestDay, ltp, prevClose: prevClose ?? 0, dayChg, dayPct };
}

/**
 * Parse Kite Connect historical 5-minute candles [[isoTimestamp, o, h, l, c, v], ...]
 * into Meridian's canonical strictly-pruned 15-day NSE 5-minute payload.
 */
export function parseKite5mCandles(sym, kiteCandles, metaFallback = {}) {
  if (!Array.isArray(kiteCandles) || !kiteCandles.length) return null;
  const raw = [];
  for (let i = 0; i < kiteCandles.length; i += 1) {
    const bar = kiteCandles[i];
    if (!Array.isArray(bar) || bar.length < 5) continue;
    const ms = parseKiteTimestampMs(bar[0]);
    const o = optNum(bar[1]);
    const h = optNum(bar[2]);
    const l = optNum(bar[3]);
    const c = optNum(bar[4]);
    const v = optNum(bar[5]) ?? 0;
    if (!Number.isFinite(ms) || o == null || h == null || l == null || c == null) continue;
    if (o <= 0 || h <= 0 || l <= 0 || c <= 0) continue;
    const hi = Math.max(h, o, c, l);
    const lo = Math.min(l, o, c, h);
    raw.push({ ts: Math.floor(ms / 1000), o, h: hi, l: lo, c, v: Math.max(0, v) });
  }
  if (!raw.length) return null;

  const fullPruned = pruneCandlesToMaxDays(raw, INTRADAY_MAX_DAYS);
  if (!fullPruned.candles.length) return null;

  const { candles, days } = fullPruned;
  const { latestDay, ltp, prevClose, dayChg, dayPct } = computeIntradayDayMetrics(
    candles,
    days,
    metaFallback.prevCloseHint
  );

  return {
    sym,
    name: metaFallback.name || sym,
    sector: metaFallback.sector || 'Nifty 50',
    candles,
    rawCandles: raw,
    days,
    latestDay,
    ltp,
    prevClose,
    dayChg,
    dayPct,
  };
}

/**
 * Parse Kite Connect official split-adjusted daily candles [[isoTimestamp, o, h, l, c, v], ...]
 * into sorted, deduplicated daily OHLCV objects compatible with refresh_portfolio_indicators.py.
 */
export function parseKiteDailyCandles(kiteCandles) {
  if (!Array.isArray(kiteCandles) || !kiteCandles.length) return [];
  const byDate = new Map();
  for (let i = 0; i < kiteCandles.length; i += 1) {
    const bar = kiteCandles[i];
    if (!Array.isArray(bar) || bar.length < 5) continue;
    const ms = parseKiteTimestampMs(bar[0]);
    if (!Number.isFinite(ms)) continue;
    const isoDate = getIstDateAndHhmm(new Date(ms)).day;
    if (!isStrictIsoDate(isoDate)) continue;
    const o = optNum(bar[1]);
    const h = optNum(bar[2]);
    const l = optNum(bar[3]);
    const c = optNum(bar[4]);
    const v = optNum(bar[5]) ?? 0;
    if (o == null || h == null || l == null || c == null) continue;
    if (o <= 0 || h <= 0 || l <= 0 || c <= 0) continue;
    const hi = Math.max(h, o, c, l);
    const lo = Math.min(l, o, c, h);
    byDate.set(isoDate, {
      date: isoDate,
      open: Number(o.toFixed(4)),
      high: Number(hi.toFixed(4)),
      low: Number(lo.toFixed(4)),
      close: Number(c.toFixed(4)),
      volume: Math.max(0, Math.round(v)),
    });
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}
