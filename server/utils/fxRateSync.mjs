import * as store from '../../db.mjs';
import { optNum } from '../../src/utils/safePrimitives.js';
import { parseYahooChartQuote } from './globalCuesFetcher.mjs';
import { getPinnedHttpsText, resolvePublicHttpsTarget } from './http.mjs';
import { invalidateUserCaches } from './userCacheCleanup.mjs';

export const DAILY_FX_UPDATE_HHMM = '08:00';
export const MIN_VALID_USD_INR = 40;
export const MAX_VALID_USD_INR = 200;

const YAHOO_FX_HOSTS = ['query1.finance.yahoo.com', 'query2.finance.yahoo.com'];
const ALLOWED_FX_HOSTS = new Set([
  ...YAHOO_FX_HOSTS,
  'api.frankfurter.app',
  'open.er-api.com',
]);
const MAX_FX_BYTES = 256 * 1024;
const MIN_REFRESH_GAP_MS = 60_000;
const AUTO_FAIL_COOLDOWN_MS = 180_000;

let inflightFxRefresh = null;
let inflightFxScope = null; // 'all' | 'user'
let inflightFxSub = null;
let lastAutoFailAt = 0;
let lastAutoFailError = '';

export function isValidUsdInr(v) {
  const n = optNum(v);
  return n != null && n >= MIN_VALID_USD_INR && n <= MAX_VALID_USD_INR;
}

export function parseFrankfurterUsdInr(jsonText) {
  let parsed = jsonText;
  if (typeof jsonText === 'string') {
    try {
      parsed = JSON.parse(jsonText, store.safeJsonReviver);
    } catch {
      return null;
    }
  }
  const rate = optNum(parsed?.rates?.INR);
  if (!isValidUsdInr(rate)) return null;
  return {
    rate: Number(rate.toFixed(4)),
    prevClose: null,
    changePct: null,
    source: 'ECB / Frankfurter',
    asOf: typeof parsed?.date === 'string' && parsed.date ? parsed.date : null,
  };
}

export function parseErApiUsdInr(jsonText) {
  let parsed = jsonText;
  if (typeof jsonText === 'string') {
    try {
      parsed = JSON.parse(jsonText, store.safeJsonReviver);
    } catch {
      return null;
    }
  }
  if (parsed?.result && parsed.result !== 'success') return null;
  const rate = optNum(parsed?.rates?.INR);
  if (!isValidUsdInr(rate)) return null;
  return {
    rate: Number(rate.toFixed(4)),
    prevClose: null,
    changePct: null,
    source: 'Open Exchange Rates',
    asOf: typeof parsed?.time_last_update_utc === 'string' ? parsed.time_last_update_utc : null,
  };
}

const IST_FX_FMT = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

export function getNextDailyFxSchedule(nowDate = new Date()) {
  const safeDate = nowDate instanceof Date && !Number.isNaN(nowDate.getTime()) ? nowDate : new Date();
  const parts = IST_FX_FMT.formatToParts(safeDate);
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  const istDate = `${map.year}-${map.month}-${map.day}`;
  const istHhmm = `${map.hour}:${map.minute}`;
  const dueToday = istHhmm >= DAILY_FX_UPDATE_HHMM;
  return {
    scheduleHhmm: DAILY_FX_UPDATE_HHMM,
    timezone: 'IST',
    istDate,
    istHhmm,
    dueToday,
    label: `Every morning at ${DAILY_FX_UPDATE_HHMM} IST`,
  };
}

async function fetchYahooUsdInr() {
  const path = '/v8/finance/chart/INR%3DX?range=5d&interval=1d';
  for (const host of YAHOO_FX_HOSTS) {
    try {
      const target = await resolvePublicHttpsTarget(`https://${host}${path}`);
      if (!target || !ALLOWED_FX_HOSTS.has(target.hostname)) continue;
      const text = await getPinnedHttpsText(target, 10_000, MAX_FX_BYTES);
      const q = parseYahooChartQuote('INR=X', text);
      if (q && isValidUsdInr(q.price)) {
        return {
          rate: Number(q.price.toFixed(4)),
          prevClose: isValidUsdInr(q.prevClose) ? Number(q.prevClose.toFixed(4)) : null,
          changePct: optNum(q.changePct) != null ? (Number(q.changePct.toFixed(2)) || 0) : null,
          source: 'Yahoo Finance (INR=X)',
          asOf: q.asOf || null,
        };
      }
    } catch {
      // Try next Yahoo host
    }
  }
  return null;
}

async function fetchFallbackUsdInr(url, parser) {
  try {
    const target = await resolvePublicHttpsTarget(url);
    if (!target || !ALLOWED_FX_HOSTS.has(target.hostname)) return null;
    const text = await getPinnedHttpsText(target, 10_000, MAX_FX_BYTES);
    return parser(text);
  } catch {
    return null;
  }
}

export async function fetchLiveUsdInrQuote() {
  const yahoo = await fetchYahooUsdInr();
  if (yahoo) return yahoo;
  const frankfurter = await fetchFallbackUsdInr(
    'https://api.frankfurter.app/latest?from=USD&to=INR',
    parseFrankfurterUsdInr
  );
  if (frankfurter) return frankfurter;
  const erApi = await fetchFallbackUsdInr(
    'https://open.er-api.com/v6/latest/USD',
    parseErApiUsdInr
  );
  if (erApi) return erApi;
  return null;
}

/**
 * Fetch live USD/INR via pinned HTTPS, persist to SQLite meta, and revalue
 * US equity holdings & watchlists (scoped to `onlySub` when provided, or full fleet for admin/scheduled runs).
 */
export async function refreshUsdInrRate({ triggerSource = 'manual', force = false, onlySub = null } = {}) {
  if (onlySub !== undefined && onlySub !== null && (typeof onlySub !== 'string' || !onlySub.trim())) {
    return { ok: false, error: 'Invalid user scope for FX refresh.' };
  }
  const cleanOnlySub = typeof onlySub === 'string' ? onlySub.trim() : null;

  if (inflightFxRefresh) {
    if (!cleanOnlySub && inflightFxScope === 'user') {
      const prevRes = await inflightFxRefresh.catch(() => null);
      if (prevRes?.ok && prevRes.fx?.rate) {
        const revalued = store.revalueAllPortfoliosForFx(prevRes.fx.rate, {
          updatedAt: prevRes.fx.updatedAt,
          source: prevRes.fx.source,
        });
        invalidateUserCaches();
        const nowDate = new Date();
        const sched = getNextDailyFxSchedule(nowDate);
        const isScheduledMorning = triggerSource === 'scheduled_0800' || sched.dueToday;
        const fx = isScheduledMorning
          ? (store.saveUsdInrMeta({
              ...prevRes.fx,
              day: sched.istDate,
              slot: DAILY_FX_UPDATE_HHMM,
              triggerSource,
            }) || prevRes.fx)
          : prevRes.fx;
        return { ok: true, cached: false, fx, revalued };
      }
    } else if (cleanOnlySub && inflightFxScope === 'user' && inflightFxSub !== cleanOnlySub) {
      const prevRes = await inflightFxRefresh.catch(() => null);
      if (prevRes?.ok && prevRes.fx?.rate) {
        const revalued = store.revalueAllPortfoliosForFx(prevRes.fx.rate, {
          updatedAt: prevRes.fx.updatedAt,
          source: prevRes.fx.source,
          onlySub: cleanOnlySub,
        });
        invalidateUserCaches(cleanOnlySub);
        return { ok: true, cached: true, fx: prevRes.fx, revalued };
      }
      return prevRes || { ok: false, error: 'USD/INR refresh failed.' };
    } else {
      const joinedScope = inflightFxScope;
      const prevRes = await inflightFxRefresh.catch(() => null);
      if (cleanOnlySub && joinedScope === 'all') {
        if (!prevRes) return { ok: false, error: 'USD/INR refresh failed.' };
        return {
          ok: Boolean(prevRes.ok),
          cached: true,
          fx: prevRes.fx || null,
          ...(prevRes.error ? { error: prevRes.error } : {}),
        };
      }
      return prevRes || { ok: false, error: 'USD/INR refresh failed.' };
    }
  }

  const bypassFailureCooldown = triggerSource === 'manual' && force === true;
  if (!bypassFailureCooldown && lastAutoFailAt > 0 && Date.now() - lastAutoFailAt < AUTO_FAIL_COOLDOWN_MS) {
    return {
      ok: false,
      cooldown: true,
      error: lastAutoFailError || 'USD/INR rate feeds are temporarily unavailable.',
    };
  }

  const existing = store.getUsdInrMeta();
  if (force !== true && existing?.updatedAt) {
    const ageMs = Date.now() - Date.parse(existing.updatedAt);
    if (Number.isFinite(ageMs) && ageMs >= 0 && ageMs < MIN_REFRESH_GAP_MS) {
      const revalued = isValidUsdInr(existing.rate)
        ? store.revalueAllPortfoliosForFx(existing.rate, {
            updatedAt: existing.updatedAt,
            source: existing.source,
            onlySub: cleanOnlySub,
          })
        : { updatedUsers: 0, updatedHoldings: 0, updatedWatchlist: 0 };
      if (revalued.updatedHoldings > 0 || revalued.updatedWatchlist > 0) {
        if (cleanOnlySub) invalidateUserCaches(cleanOnlySub);
        else invalidateUserCaches();
      }
      return {
        ok: true,
        cached: true,
        fx: existing,
        revalued,
      };
    }
  }

  inflightFxScope = cleanOnlySub ? 'user' : 'all';
  inflightFxSub = cleanOnlySub;
  inflightFxRefresh = (async () => {
    const quote = await fetchLiveUsdInrQuote();
    if (!quote || !isValidUsdInr(quote.rate)) {
      const errMsg = 'Could not fetch live USD/INR exchange rate right now.';
      lastAutoFailAt = Date.now();
      lastAutoFailError = errMsg;
      return { ok: false, error: errMsg };
    }

    lastAutoFailAt = 0;
    lastAutoFailError = '';
    const nowDate = new Date();
    const updatedAt = nowDate.toISOString();
    const sched = getNextDailyFxSchedule(nowDate);
    const isScheduledMorning = !cleanOnlySub && (triggerSource === 'scheduled_0800' || sched.dueToday);
    const saved = store.saveUsdInrMeta({
      rate: quote.rate,
      prevClose: quote.prevClose,
      changePct: quote.changePct,
      day: sched.istDate,
      slot: isScheduledMorning ? DAILY_FX_UPDATE_HHMM : 'live',
      updatedAt,
      source: quote.source,
      triggerSource,
    });

    const revalued = store.revalueAllPortfoliosForFx(saved.rate, {
      updatedAt: saved.updatedAt,
      source: saved.source,
      onlySub: cleanOnlySub,
    });
    if (cleanOnlySub) invalidateUserCaches(cleanOnlySub);
    else invalidateUserCaches();

    return {
      ok: true,
      cached: false,
      fx: saved,
      revalued,
    };
  })().finally(() => {
    inflightFxRefresh = null;
    inflightFxScope = null;
    inflightFxSub = null;
  });

  return inflightFxRefresh;
}
