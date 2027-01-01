import * as store from '../../db.mjs';
import {
  GLOBAL_CUE_SYMBOLS,
  PREOPEN_UPDATE_HHMM,
  computeIndiaOpeningImpact,
  getNextPreOpenSchedule,
} from '../../src/utils/globalCuesModel.js';
import { optNum } from '../../src/utils/safePrimitives.js';
import { getPinnedHttpsText } from './http.mjs';
import { fetchKiteIndexQuotesWithSparkline, isKiteSessionActive } from './kiteConnect.mjs';
import { fetchIndmoneyGlobalCuesIndianBenchmarks, isIndmoneySessionActive } from './indmoneyApi.mjs';
import { resolveYahooHostTargets } from './yahooHosts.mjs';

const KITE_INDIA_CUE_MAPPINGS = [
  { alias: '^NSEI', kiteKey: 'NSE:NIFTY 50' },
  { alias: '^NSEBANK', kiteKey: 'NSE:NIFTY BANK' },
  { alias: '^INDIAVIX', kiteKey: 'NSE:INDIA VIX' },
];

const MAX_CHART_BYTES = 512 * 1024;
const CONCURRENCY = 6;
const MIN_REFRESH_GAP_MS = 45_000;
const AUTO_FAIL_COOLDOWN_MS = 180_000;
const MIN_UNIX_SEC = 946_684_800; // 2000-01-01T00:00:00Z
const MAX_UNIX_SEC = 4_102_444_800; // 2100-01-01T00:00:00Z

let inflightRefresh = null;
let lastAutoFailAt = 0;
let lastAutoFailError = '';

const isValidUnixSec = (t) => t != null && t >= MIN_UNIX_SEC && t <= MAX_UNIX_SEC;

/**
 * Parse a Yahoo Finance v8 chart JSON payload into a clean 1-day quote + 5-day sparkline.
 * Deduplicates same-day intraday bars and computes true 1-day previous close from daily sessions.
 */
export function parseYahooChartQuote(sym, jsonText) {
  let parsed = jsonText;
  if (typeof jsonText === 'string') {
    try {
      parsed = JSON.parse(jsonText, store.safeJsonReviver);
    } catch {
      return null;
    }
  }
  const res = parsed?.chart?.result?.[0];
  if (!res || typeof res !== 'object') return null;
  const meta = res.meta || {};
  const ts = Array.isArray(res.timestamp) ? res.timestamp : [];
  const rawCloses = Array.isArray(res.indicators?.quote?.[0]?.close)
    ? res.indicators.quote[0].close
    : [];

  const rawGmtOffset = optNum(meta.gmtoffset);
  const gmtOffset = rawGmtOffset != null && rawGmtOffset >= -43200 && rawGmtOffset <= 50400 ? rawGmtOffset : 0;
  const isFutures = String(sym || '').endsWith('=F')
    || String(sym || '').endsWith('.NYB')
    || String(meta.instrumentType || '').toUpperCase() === 'FUTURE'
    || String(meta.exchangeName || '').toUpperCase() === 'NYB';
  const toLocalDay = (sec) => new Date((sec + gmtOffset) * 1000).toISOString().slice(0, 10);
  // CME/ICE Globex futures open the next trading day at 18:00 local (+6h shifts 18:00-23:59 onto the next trading day)
  const toSessionDay = (sec) => toLocalDay(isFutures ? sec + 6 * 3600 : sec);

  // Deduplicate by trading session day (keeping latest timestamp per session) so same-day intraday Yahoo bars,
  // multi-bar Globex evenings, and UTC-midnight-spanning FX quotes never collapse prevClose to live price.
  const byDay = new Map();
  for (let i = 0; i < Math.min(ts.length, rawCloses.length); i += 1) {
    const t = optNum(ts[i]);
    const c = optNum(rawCloses[i]);
    if (isValidUnixSec(t) && c != null && c > 0) {
      const day = toSessionDay(t);
      const prev = byDay.get(day);
      if (!prev || t >= prev.t) {
        byDay.set(day, { t, close: c, day });
      }
    }
  }
  const points = [...byDay.values()].sort((a, b) => a.t - b.t);

  const metaPrice = optNum(meta.regularMarketPrice);
  const price = metaPrice != null && metaPrice > 0
    ? metaPrice
    : (points.length ? points[points.length - 1].close : null);
  if (price == null || price <= 0) return null;

  const rawRegTime = optNum(meta.regularMarketTime);
  const regTime = isValidUnixSec(rawRegTime) ? rawRegTime : null;
  const regDay = regTime != null ? toSessionDay(regTime) : null;
  const isNewSessionAfter = (pt) =>
    regTime != null
    && regDay != null
    && regDay > pt.day
    && (isFutures ? regTime > pt.t : regTime - pt.t >= 16 * 3600);

  let prevClose = null;
  let newSessionOpen = false;
  if (points.length >= 2) {
    const lastPt = points[points.length - 1];
    // If regularMarketTime belongs to a newer session not yet appended to daily points,
    // use the latest daily close as prevClose; otherwise use the second-to-last daily close.
    if (isNewSessionAfter(lastPt)) {
      prevClose = lastPt.close;
      newSessionOpen = true;
    } else {
      prevClose = points[points.length - 2].close;
    }
  } else if (points.length === 1) {
    const lastPt = points[0];
    if (isNewSessionAfter(lastPt)) {
      prevClose = lastPt.close;
      newSessionOpen = true;
    }
  }

  if (prevClose == null || prevClose <= 0) {
    const fallbackPrev = optNum(meta.previousClose) ?? optNum(meta.chartPreviousClose);
    if (fallbackPrev != null && fallbackPrev > 0) prevClose = fallbackPrev;
  }

  const change = prevClose != null && prevClose > 0 ? price - prevClose : null;
  const changePct = prevClose != null && prevClose > 0 ? ((price - prevClose) / prevClose) * 100 : null;
  const firstClose = points.length ? points[0].close : null;
  const fiveDayPct = firstClose != null && firstClose > 0 ? ((price - firstClose) / firstClose) * 100 : null;
  const sparkline = points.map((pt) => Number(pt.close.toFixed(4)));
  const priceRounded = Number(price.toFixed(4));
  if (newSessionOpen) {
    sparkline.push(priceRounded);
  } else if (sparkline.length && Math.abs(sparkline[sparkline.length - 1] - price) / price > 0.0001) {
    sparkline[sparkline.length - 1] = priceRounded;
  }

  const asOf = regTime != null ? new Date(regTime * 1000).toISOString() : new Date().toISOString();
  const sessionDate = newSessionOpen
    ? (regDay || asOf.slice(0, 10))
    : (points.length ? points[points.length - 1].day : (regDay || asOf.slice(0, 10)));

  return {
    sym,
    price,
    prevClose,
    change,
    changePct,
    fiveDayPct,
    sparkline,
    asOf,
    sessionDate,
    currency: typeof meta.currency === 'string' ? meta.currency : null,
  };
}

async function fetchSingleYahooQuote(sym, hostTargets) {
  const path = `/v8/finance/chart/${encodeURIComponent(sym)}?range=5d&interval=1d`;
  for (const base of hostTargets) {
    try {
      const target = { ...base, path, url: `https://${base.hostname}${path}` };
      const text = await getPinnedHttpsText(target, 10_000, MAX_CHART_BYTES);
      const quote = parseYahooChartQuote(sym, text);
      if (quote) return quote;
    } catch {
      // Try secondary Yahoo host
    }
  }
  return null;
}

/**
 * Fetch all live global market benchmarks via pinned HTTPS, compute the India opening
 * impact model, and persist the snapshot into SQLite.
 */
export async function refreshGlobalMarketCues({ triggerSource = 'manual', force = false } = {}) {
  if (inflightRefresh) return inflightRefresh;

  const bypassFailureCooldown = triggerSource === 'manual' && force === true;
  if (!bypassFailureCooldown && lastAutoFailAt > 0 && Date.now() - lastAutoFailAt < AUTO_FAIL_COOLDOWN_MS) {
    return {
      ok: false,
      cooldown: true,
      error: lastAutoFailError || 'Global market feeds are temporarily unavailable.',
    };
  }

  const latest = store.getLatestGlobalMarketSnapshot();
  if (force !== true && latest?.fetchedAt) {
    const ageMs = Date.now() - Date.parse(latest.fetchedAt);
    if (Number.isFinite(ageMs) && ageMs >= 0 && ageMs < MIN_REFRESH_GAP_MS) {
      return { ok: true, cached: true, snapshot: latest };
    }
  }

  inflightRefresh = (async () => {
    const quotesMap = Object.create(null);

    // Pull Indian reference benchmarks (^NSEI, ^NSEBANK, ^INDIAVIX) from Kite Connect first,
    // then fill any missing benchmarks via INDmoney API before falling back to Yahoo Finance.
    if (isKiteSessionActive()) {
      try {
        const kRes = await fetchKiteIndexQuotesWithSparkline(KITE_INDIA_CUE_MAPPINGS);
        if (kRes?.ok && kRes.quotes) {
          for (const [k, v] of Object.entries(kRes.quotes)) {
            if (v) quotesMap[k] = v;
          }
        }
      } catch (err) {
        console.error('[global-cues:kite]', err?.message || err);
      }
    }
    if (isIndmoneySessionActive() && (!quotesMap['^NSEI'] || !quotesMap['^INDIAVIX'])) {
      try {
        const iRes = await fetchIndmoneyGlobalCuesIndianBenchmarks();
        if (iRes?.ok && iRes.quotes) {
          for (const [k, v] of Object.entries(iRes.quotes)) {
            if (v && !quotesMap[k]) quotesMap[k] = v;
          }
        }
      } catch (err) {
        console.error('[global-cues:indmoney]', err?.message || err);
      }
    }

    const yahooSymbols = GLOBAL_CUE_SYMBOLS.filter((sym) => !quotesMap[sym]);
    const hostTargets = yahooSymbols.length ? await resolveYahooHostTargets() : [];
    if (!hostTargets.length && !Object.keys(quotesMap).length) {
      const errMsg = 'Could not resolve global market data host safely.';
      lastAutoFailAt = Date.now();
      lastAutoFailError = errMsg;
      return { ok: false, error: errMsg };
    }

    if (hostTargets.length && yahooSymbols.length) {
      let idx = 0;
      const worker = async () => {
        while (idx < yahooSymbols.length) {
          const myIdx = idx;
          idx += 1;
          const sym = yahooSymbols[myIdx];
          const q = await fetchSingleYahooQuote(sym, hostTargets);
          if (q) quotesMap[sym] = q;
        }
      };

      const workers = Array.from({ length: Math.min(CONCURRENCY, yahooSymbols.length) }, () => worker());
      await Promise.all(workers);
    }

    const quotes = { ...quotesMap };
    const fetchedCount = Object.keys(quotes).length;
    if (fetchedCount < 4) {
      const errMsg = 'Global market feeds are temporarily unavailable. Please retry shortly.';
      lastAutoFailAt = Date.now();
      lastAutoFailError = errMsg;
      return { ok: false, error: errMsg };
    }

    lastAutoFailAt = 0;
    lastAutoFailError = '';
    const nowDate = new Date();
    const fetchedAt = nowDate.toISOString();
    const model = computeIndiaOpeningImpact(quotes, {
      updatedAt: fetchedAt,
      triggerSource,
      now: nowDate,
    });
    const day = store.getIstDay(nowDate);
    const sched = getNextPreOpenSchedule(nowDate);
    const isPreOpenSlot = triggerSource === 'scheduled_0815' || sched.phase === 'pre_open_ready';
    const saved = store.saveGlobalMarketSnapshot({
      day,
      slot: isPreOpenSlot ? PREOPEN_UPDATE_HHMM : 'live',
      fetchedAt,
      triggerSource,
      score: model.compositeScore,
      verdict: model.verdict.label,
      estGapPct: model.niftyProjection.estGapPct,
      niftyPrevClose: model.niftyProjection.prevClose,
      quotes,
    });

    return { ok: true, cached: false, fetchedCount, snapshot: saved };
  })().finally(() => {
    inflightRefresh = null;
  });

  return inflightRefresh;
}
