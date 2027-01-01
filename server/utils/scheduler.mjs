import * as store from '../../db.mjs';
import { computeMarketSplit, resolveFxRate } from '../config.mjs';
import { evaluateUserAlerts } from './riskEngine.mjs';
import { computeMarketBreadth, parseScreenerExpression, runCustomScreener } from './marketLabs.mjs';
import { buildUserGlobalCuesAlert, deliverNotificationText } from './channelDelivery.mjs';
import { refreshGlobalMarketCues } from './globalCuesFetcher.mjs';
import { DAILY_FX_UPDATE_HHMM, refreshUsdInrRate } from './fxRateSync.mjs';
import { getIndicatorEodSchedule, isIndicatorSyncRunning, runIndicatorSync } from './indicatorSync.mjs';
import {
  INTRADAY_POST_DAY_UNLOCK_HHMM,
  hasScheduledIntradayPostDayForDay,
  isIntradayPullDue,
  pullNifty50IntradayCandles,
  runScheduledIntradayPostDayFinalization,
} from './intradayFetcher.mjs';
import { DAILY_IPO_VIDEO_SCAN_HHMM, scanIpoVideos } from './ipoVideoScanner.mjs';
import { DAILY_MORNING_EVENTS_HHMM, triggerMorningEventsRefresh } from './morningEventsRefresher.mjs';
import {
  POST_CLOSE_OC_SIGNAL_HHMM,
  generateDualIndexNextDaySignals,
  hasScheduledNextDaySignalsForDay,
} from './optionChainFetcher.mjs';
import { syncKitePreMarketAutoHold } from './kiteTicker.mjs';
import { checkRateLimit } from '../security.mjs';
import { PREOPEN_UPDATE_HHMM, computeIndiaOpeningImpact } from '../../src/utils/globalCuesModel.js';
import { isTradingDayIso } from '../../src/utils/marketClock.js';
import { optNum } from '../../src/utils/safePrimitives.js';

const MAX_USER_DISPATCH_CONCURRENCY = 4;
const USER_DISPATCH_DEADLINE_MS = 20_000;
const GLOBAL_FETCH_DEADLINE_MS = 20_000;
const MAX_CUSTOM_SCREENS_PER_TICK = 20;

let bootTimer = null;
let timerHandle = null;
let globalTicking = false;
let userTicking = false;
const inFlightUsers = new Set();

const IST_CLOCK_FMT = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  weekday: 'short',
  hourCycle: 'h23',
});
const DOW_MAP = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export function getIstClock(date = new Date()) {
  const safeDate = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
  const parts = IST_CLOCK_FMT.formatToParts(safeDate);
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  const day = `${map.year}-${map.month}-${map.day}`;
  const hhmm = `${map.hour}:${map.minute}`;
  return { day, hhmm, dow: DOW_MAP[map.weekday] ?? 0 };
}

export function isDueWithinWindow(nowHhmm, targetHhmm, windowMins = 10) {
  const toMin = (s) => {
    const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec((typeof s === 'string' ? s : '').trim());
    return m ? Number(m[1]) * 60 + Number(m[2]) : -1;
  };
  const nowM = toMin(nowHhmm);
  const tgtM = toMin(targetHhmm);
  const rawWin = optNum(windowMins);
  const safeWin = rawWin != null && rawWin >= 0 ? rawWin : 10;
  if (nowM < 0 || tgtM < 0) return false;
  const diff = nowM - tgtM;
  return diff >= 0 && diff <= safeWin;
}

function fmtSignedPct(v) {
  const safe = optNum(v) ?? 0;
  const r = Number(safe.toFixed(2)) || 0;
  return `${r >= 0 ? '+' : ''}${r.toFixed(2)}%`;
}

async function ensureTodayGlobalSnapshot(today, isScheduledTick, fallbackTrigger) {
  let gSnap = store.getLatestGlobalMarketSnapshot();
  if (!gSnap || gSnap.day !== today) {
    const clk = getIstClock();
    const inPreOpenSlot =
      isScheduledTick &&
      isTradingDayIso(clk.day, clk.dow).ok &&
      isDueWithinWindow(clk.hhmm, PREOPEN_UPDATE_HHMM, 40);
    const refreshed = await refreshGlobalMarketCues({
      triggerSource: inPreOpenSlot ? 'scheduled_0815' : fallbackTrigger,
      force: inPreOpenSlot,
    }).catch(() => null);
    if (refreshed?.ok && refreshed.snapshot) gSnap = refreshed.snapshot;
  }
  return gSnap;
}

function sliceScreenerUniverse(uni, in500, usAll) {
  if (uni === 'NIFTY50') return in500.filter((x) => x.inNifty50);
  if (uni === 'NIFTY100') return in500.filter((x) => x.inNifty100);
  if (uni === 'IN' || uni === 'NIFTY500') return in500;
  if (uni === 'NASDAQ100') return usAll.filter((x) => x.inNasdaq100);
  if (uni === 'SP500') return usAll.filter((x) => x.inSp500);
  if (uni === 'US') return usAll;
  if (uni === 'ALL') return [...in500, ...usAll];
  return null;
}

function finalizeDeliveredRun(sub, taskKey, isScheduledTick, delivered, emptySummary, { useJoinedSummary = false } = {}) {
  if (!delivered.length) {
    const res = { ok: true, summary: emptySummary, delivered };
    store.recordScheduleRun(sub, taskKey, { ...res, scheduled: isScheduledTick, manual: !isScheduledTick });
    return res;
  }
  const rateLimited = !isScheduledTick && delivered.some((d) => /rate limit exceeded/i.test(d));
  if (rateLimited) {
    return { ok: false, status: 429, error: delivered.join(' · '), delivered };
  }
  const sentOk = delivered.some((d) => /:\s*sent$/i.test(d));
  const joined = delivered.join(' · ');
  const isAuthFatal = !sentOk && /\b(401|403|unauth|invalid token|not configured)\b/i.test(joined);
  const res = {
    ok: sentOk,
    ...(sentOk ? {} : { status: 502 }),
    summary: useJoinedSummary ? joined : `${emptySummary} (${joined})`,
    delivered,
    ...(sentOk ? {} : { error: joined }),
  };
  store.recordScheduleRun(sub, taskKey, {
    ok: sentOk,
    scheduled: isScheduledTick,
    manual: !isScheduledTick,
    ...(isAuthFatal ? { fatal: true } : {}),
    summary: res.summary,
  });
  return res;
}

export async function runScheduledTaskForUser(sub, taskKey, { isScheduledTick = false, isAdmin = false } = {}) {
  const port = store.getPortfolio(sub);
  const holdings = port?.holdings || [];
  const s = port?.summary || {};
  const today = store.getIstDay();

  if (taskKey === 'auto_snapshot') {
    if (!holdings.length) {
      const res = { ok: true, summary: 'Skipped (no holdings)' };
      store.recordScheduleRun(sub, taskKey, { ...res, scheduled: isScheduledTick, manual: !isScheduledTick });
      return res;
    }
    const { inCur, usCur } = computeMarketSplit(holdings);
    const benchmarks = store.getIndexBenchmarks('IN');
    const nifty = benchmarks.find((b) => b.code === 'NIFTY50');
    const usBms = store.getIndexBenchmarks('US');
    const sp = usBms.find((b) => b.code === 'SP500');
    const out = store.upsertPortfolioSnapshot(sub, {
      day: today,
      invested: s.invested || 0,
      current: s.current || 0,
      pnl: s.pnl || 0,
      dayChg: s.dayChg || 0,
      inCurrent: inCur,
      usCurrent: usCur,
      usdInr: resolveFxRate(port),
      niftyClose: nifty?.lastValue || null,
      sp500Close: sp?.lastValue || null,
    });
    if (out?.error) {
      const res = { ok: false, error: out.error, summary: out.error };
      store.recordScheduleRun(sub, taskKey, { ...res, scheduled: isScheduledTick, manual: !isScheduledTick, fatal: true });
      return res;
    }
    const res = { ok: true, summary: `Recorded snapshot for ${out} (₹${Math.round(s.current || 0).toLocaleString('en-IN')})` };
    store.recordScheduleRun(sub, taskKey, { ...res, scheduled: isScheduledTick, manual: !isScheduledTick });
    return res;
  }

  if (taskKey === 'evaluate_alerts') {
    const evalRes = evaluateUserAlerts(sub);
    const nAlerts = (evalRes.newlyTriggered || []).length;
    const nStops = (evalRes.trailingTriggered || []).length;
    let delivered = [];
    if (nAlerts > 0 || nStops > 0) {
      const lines = [
        `Meridian Alert Trigger (${today})`,
        ...(evalRes.newlyTriggered || []).slice(0, 8).map((a) => `• ${a.sym}: ${a.kind} hit (val ${a.lastValue})`),
        ...(evalRes.trailingTriggered || []).slice(0, 8).map((ts) => `• ${ts.sym}: Trailing stop triggered at ₹${ts.stopLevel}`),
      ];
      delivered = await deliverNotificationText(sub, 'alerts', lines.join('\n'), { skipRateCheck: isScheduledTick });
    }
    return finalizeDeliveredRun(sub, taskKey, isScheduledTick, delivered, `Alerts hit: ${nAlerts}, Trailing stops hit: ${nStops}`);
  }

  if (taskKey === 'custom_screens') {
    const views = store.listSavedViews(sub, 'custom_screen')
      .filter((v) => v.config?.alertEnabled === true)
      .slice(0, MAX_CUSTOM_SCREENS_PER_TICK);
    if (!views.length) {
      const res = { ok: true, summary: 'No alert-enabled custom screens' };
      store.recordScheduleRun(sub, taskKey, { ...res, scheduled: isScheduledTick, manual: !isScheduledTick });
      return res;
    }
    const fxRate = resolveFxRate(port);
    const in500 = store.getIndexStocks('NIFTY500').map((x) => ({ ...x, market: 'IN' }));
    const usAll = store.getUsIndexStocks('ALL', fxRate).map((x) => ({ ...x, market: 'US' }));
    const matchesSummary = [];
    for (const v of views) {
      const rawUni = v.config?.universe;
      if (rawUni != null && typeof rawUni !== 'string') continue;
      const uni = (rawUni || '').trim().toUpperCase() || 'ALL';
      const universe = sliceScreenerUniverse(uni, in500, usAll);
      if (!universe) continue;

      let rules = Array.isArray(v.config?.rules) ? [...v.config.rules] : [];
      if (typeof v.config?.expression === 'string' && v.config.expression.trim()) {
        const parsed = parseScreenerExpression(v.config.expression);
        if (parsed.error) continue;
        rules = [...rules, ...parsed.rules];
      }
      if (!rules.length) continue;
      const out = runCustomScreener(universe, rules, { limit: 10 });
      if (out.rulesApplied.length > 0 && out.matchedCount > 0) {
        const syms = out.items.slice(0, 6).map((x) => x.sym).join(', ');
        matchesSummary.push(`• ${v.name}: ${out.matchedCount} match(es) (${syms})`);
      }
    }
    let delivered = [];
    if (matchesSummary.length) {
      delivered = await deliverNotificationText(sub, 'screener', `Meridian Custom Screen Matches (${today})\n${matchesSummary.join('\n')}`, { skipRateCheck: isScheduledTick });
    }
    return finalizeDeliveredRun(sub, taskKey, isScheduledTick, delivered, `Evaluated ${views.length} screen(s); ${matchesSummary.length} matched`);
  }

  if (taskKey === 'pre_market' || taskKey === 'post_close' || taskKey === 'weekly_review') {
    const inStocks = store.getIndexStocks('NIFTY500');
    const breadth = computeMarketBreadth(inStocks, { universe: 'NIFTY500' });
    const finiteDayPct = (h) => optNum(h?.dayPct);
    const withDay = holdings.map((h) => ({ h, pct: finiteDayPct(h) })).filter((x) => x.pct !== null);
    const sorted = [...withDay].sort((a, b) => b.pct - a.pct);
    const topGain = sorted.filter((x) => x.pct > 0).slice(0, 3).map((x) => `${x.h.sym} ${fmtSignedPct(x.pct)}`).join(', ');
    const topDrop = sorted.filter((x) => x.pct < 0).slice(-3).reverse().map((x) => `${x.h.sym} ${fmtSignedPct(x.pct)}`).join(', ');
    const label = taskKey === 'pre_market' ? 'Pre-Market Brief' : taskKey === 'weekly_review' ? 'Weekly Review' : 'Post-Close Digest';
    let globalCueLine = '';
    if (taskKey === 'pre_market') {
      try {
        const gSnap = await ensureTodayGlobalSnapshot(today, isScheduledTick, 'pre_market_digest');
        if (gSnap?.quotes) {
          const gImpact = computeIndiaOpeningImpact(gSnap.quotes, { updatedAt: gSnap.fetchedAt, triggerSource: gSnap.triggerSource });
          if (gImpact.availableGlobal > 0) {
            const gapSign = gImpact.niftyProjection.estGapPct >= 0 ? '+' : '';
            const ptsPart = gImpact.niftyProjection.estGapPts != null
              ? ` (~${gImpact.niftyProjection.estGapPts >= 0 ? '+' : ''}${gImpact.niftyProjection.estGapPts} pts)`
              : '';
            globalCueLine = `India Open Cue: ${gImpact.verdict.label} (Score ${gImpact.compositeScore >= 0 ? '+' : ''}${gImpact.compositeScore}, Est. Nifty ${gapSign}${gImpact.niftyProjection.estGapPct}%${ptsPart})`;
          }
        }
      } catch {}
    }
    const lines = [
      `Meridian ${label} (${today})`,
      globalCueLine,
      `Holdings: ${s.count || 0} (${s.winnersCount || 0} up / ${s.losersCount || 0} down)`,
      `Day Move: ${fmtSignedPct(s.dayPct)} · Overall P&L: ${fmtSignedPct(s.pnlPct)}`,
      `Nifty 500 Regime: ${breadth.regime} (${breadth.healthScore}/100, ${breadth.above200Pct}% > 200DMA)`,
      topGain ? `Top movers: ${topGain}` : '',
      topDrop ? `Laggards: ${topDrop}` : '',
    ].filter(Boolean);
    const delivered = await deliverNotificationText(sub, taskKey, lines.join('\n'), { skipRateCheck: isScheduledTick });
    return finalizeDeliveredRun(sub, taskKey, isScheduledTick, delivered, 'Compiled digest (no channel configured)', { useJoinedSummary: true });
  }

  if (taskKey === 'global_cues_whatsapp') {
    const gSnap = await ensureTodayGlobalSnapshot(today, isScheduledTick, 'whatsapp_alert');
    const { text } = buildUserGlobalCuesAlert(sub, gSnap, { port, fallbackDay: today });
    const delivered = await deliverNotificationText(sub, 'global_cues', text, {
      skipRateCheck: isScheduledTick,
      onlyChannel: 'whatsapp',
    });
    if (!delivered.length) {
      const res = { ok: false, error: 'Configure WhatsApp alerts first (Meta Cloud API or Twilio).' };
      if (isScheduledTick) store.recordScheduleRun(sub, taskKey, { ok: false, scheduled: true, fatal: true, summary: 'Skipped (WhatsApp not configured)' });
      return res;
    }
    return finalizeDeliveredRun(sub, taskKey, isScheduledTick, delivered, '', { useJoinedSummary: true });
  }

  if (taskKey === 'fx_rate') {
    if (!isScheduledTick && !isAdmin && !checkRateLimit('fxref:global', 20)) {
      return { ok: false, status: 429, error: 'Too many USD/INR refresh requests. Please wait a minute.' };
    }
    const fxRes = await refreshUsdInrRate({
      triggerSource: isScheduledTick ? 'scheduled_0800' : 'manual',
      force: Boolean(isScheduledTick || isAdmin),
      onlySub: isScheduledTick || isAdmin ? null : sub,
    });
    const res = fxRes?.ok
      ? {
          ok: true,
          summary: `${fxRes.cached ? 'USD/INR current at' : 'USD/INR updated to'} ₹${Number(fxRes.fx.rate).toFixed(2)} (${fxRes.fx.source})`,
        }
      : { ok: false, status: 502, error: fxRes?.error || 'Could not update USD/INR rate' };
    if (res.ok) store.recordScheduleRun(sub, taskKey, { ...res, scheduled: isScheduledTick, manual: !isScheduledTick });
    return res;
  }

  if (taskKey === 'indicators_in' || taskKey === 'indicators_us') {
    const mkt = taskKey === 'indicators_in' ? 'IN' : 'US';
    if (!isScheduledTick && !isAdmin && (!checkRateLimit(`indref:${sub}`, 3) || !checkRateLimit('indref:global', 6))) {
      return { ok: false, status: 429, error: 'Too many indicator refresh requests. Please wait a minute.' };
    }
    const indRes = await runIndicatorSync({
      market: mkt,
      triggerSource: isScheduledTick ? (mkt === 'IN' ? 'scheduled_1930' : 'scheduled_0630') : 'manual',
      includeIndices: Boolean(isScheduledTick || isAdmin),
      userSub: isScheduledTick || isAdmin ? '' : sub,
    });
    const parts = [];
    if (indRes.holdingsUpdated > 0) parts.push(`${indRes.holdingsUpdated} holdings`);
    if (indRes.niftyUpdated > 0) parts.push(`${indRes.niftyUpdated} Nifty 500`);
    if (indRes.usUpdated > 0) parts.push(`${indRes.usUpdated} US index`);
    const res = indRes.ok
      ? {
          ok: true,
          summary: indRes.alreadyRunning
            ? 'Indicator sync already running in background'
            : `${mkt} EOD indicators refreshed (${parts.join(' · ') || 'up to date'})`,
        }
      : {
          ok: false,
          busy: Boolean(indRes.busy),
          status: indRes.busy ? 429 : 500,
          error: indRes.error || `Could not refresh ${mkt} indicators`,
        };
    store.recordScheduleRun(sub, taskKey, { ...res, scheduled: isScheduledTick, manual: !isScheduledTick });
    return res;
  }

  if (taskKey === 'ipo_video_scan') {
    if (!isScheduledTick && !isAdmin && (!checkRateLimit(`ipovid:${sub}`, 4) || !checkRateLimit('ipovid:global', 8))) {
      return { ok: false, status: 429, error: 'Too many IPO video scan requests. Please wait a minute.' };
    }
    const scanRes = await scanIpoVideos({
      triggerSource: isScheduledTick ? 'scheduled_0820' : 'manual',
      force: false,
      dispatchDeepAnalysis: Boolean(isScheduledTick || isAdmin),
    });
    const res = scanRes?.ok
      ? {
          ok: true,
          summary: scanRes.alreadyRunning
            ? 'IPO YouTube scan already running'
            : `Scanned ${scanRes.videosChecked} video(s) · ${scanRes.matchedIpos} IPO(s) analyzed (${scanRes.newVideosFound} new${scanRes.deepAnalysisTriggered ? ', AI analysis dispatched' : ''})`,
        }
      : { ok: false, status: 502, error: scanRes?.error || 'Could not scan IPO videos' };
    store.recordScheduleRun(sub, taskKey, { ...res, scheduled: isScheduledTick, manual: !isScheduledTick });
    return res;
  }

  return { ok: false, error: 'Unknown scheduled task' };
}

function withDeadline(promise, ms, label = 'task') {
  let timer = null;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    if (typeof timer.unref === 'function') timer.unref();
  });
  return Promise.race([Promise.resolve(promise), timeoutPromise]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

async function tickGlobalTasks() {
  if (globalTicking) return;
  globalTicking = true;
  try {
    const { day, hhmm, dow } = getIstClock();
    const isNseTradingDay = isTradingDayIso(day, dow).ok;

    // Automatic morning IPO calendar & corporate actions refresh (07:00 IST daily, with catch-up if server starts later in the day).
    if (hhmm >= DAILY_MORNING_EVENTS_HHMM && !store.hasScheduledMorningEventsRefreshForDay(day)) {
      triggerMorningEventsRefresh({ triggerSource: 'scheduled_0700', force: false })
        .then((r) => {
          if (r?.ok && !r.alreadyRunning && !r.skipped) {
            console.log(`[scheduler:morning_events] Dispatched morning refresh (IPOs: ${r.iposTriggered ? 'yes' : 'no'}, Corporate Actions: ${r.caTriggered ? 'yes' : 'no'})`);
          }
        })
        .catch((err) => console.error('[scheduler:morning_events]', err?.message || err));
    }

    // Automatic daily USD/INR exchange-rate refresh every morning at 08:00 IST (with catch-up if server starts after 08:00 IST).
    if (hhmm >= DAILY_FX_UPDATE_HHMM && !store.hasScheduledUsdInrForDay(day)) {
      try {
        const fxWork = refreshUsdInrRate({ triggerSource: 'scheduled_0800', force: true });
        fxWork.catch(() => {});
        const fxRes = await withDeadline(fxWork, GLOBAL_FETCH_DEADLINE_MS, 'scheduler:fx');
        if (fxRes?.ok && fxRes.fx?.rate) {
          console.log(`[scheduler:fx] USD/INR updated to ₹${fxRes.fx.rate.toFixed(2)} (${fxRes.fx.source})`);
        }
      } catch (err) {
        console.error('[scheduler:fx]', err?.message || err);
      }
    }

    // Automatic global markets pre-open impact update 1 hour before NSE 09:15 IST open (08:15 IST, 40m catch-up window).
    if (isNseTradingDay && isDueWithinWindow(hhmm, PREOPEN_UPDATE_HHMM, 40) && !store.hasScheduledGlobalSnapshotForDay(day)) {
      try {
        const gcWork = refreshGlobalMarketCues({ triggerSource: 'scheduled_0815', force: true });
        gcWork.catch(() => {});
        await withDeadline(gcWork, GLOBAL_FETCH_DEADLINE_MS, 'scheduler:global_cues');
      } catch (err) {
        console.error('[scheduler:global_cues]', err?.message || err);
      }
    }

    // Automatic morning IPO YouTube video scan (08:20 IST daily, with catch-up if server starts later in the day).
    if (hhmm >= DAILY_IPO_VIDEO_SCAN_HHMM && !store.hasScheduledIpoVideoScanForDay(day)) {
      scanIpoVideos({ triggerSource: 'scheduled_0820', force: false, dispatchDeepAnalysis: true })
        .then((r) => {
          if (r?.ok && !r.alreadyRunning) {
            console.log(`[scheduler:ipo_videos] Scanned ${r.videosChecked} video(s), matched ${r.matchedVideos} across ${r.matchedIpos} IPO(s), ${r.newVideosFound} new`);
          }
        })
        .catch((err) => console.error('[scheduler:ipo_videos]', err?.message || err));
    }

    // Automatic next-morning Intraday Trade Book purge (08:30 IST daily, plus catch-up for older dates).
    try {
      const purgeRes = store.purgeExpiredIntradayTradeBook();
      if (purgeRes?.purgedCount > 0) {
        console.log(`[scheduler:intraday] Purged ${purgeRes.purgedCount} prior-day intraday trade book signal(s) (< ${purgeRes.cutoffExclusive})`);
      }
    } catch (err) {
      console.error('[scheduler:intraday:purge]', err?.message || err);
    }

    // Auto-start Kite WebSocket when NSE pre-market begins (09:00 IST) through 15:35 IST closing-bell flush,
    // and run 15m REST reconciliation (or 2m REST fallback when Kite session is inactive) during 09:15–15:35 IST.
    syncKitePreMarketAutoHold();
    const nseIntradayLive = isNseTradingDay && hhmm >= '09:15' && hhmm <= '15:35';
    if (nseIntradayLive && isIntradayPullDue()) {
      pullNifty50IntradayCandles({ triggerSource: 'scheduled_2m', force: false })
        .catch((err) => console.error('[scheduler:intraday:pull]', err?.message || err));
    }

    // Automatic Post-Day Intraday finalization 30 minutes after NSE 15:30 IST close (16:00 IST on trading days).
    if (isNseTradingDay && hhmm >= INTRADAY_POST_DAY_UNLOCK_HHMM && !hasScheduledIntradayPostDayForDay(day)) {
      runScheduledIntradayPostDayFinalization(day)
        .then((r) => {
          if (r?.ok) {
            console.log(`[scheduler:intraday:post_day] Finalized post-close 5m candles for ${day} (Post-Day Analysis unlocked at ${INTRADAY_POST_DAY_UNLOCK_HHMM} IST)`);
          }
        })
        .catch((err) => console.error('[scheduler:intraday:post_day]', err?.message || err));
    }

    // Automatic Post-Close Option Chain Next-Day Signal generation 30 minutes after NSE 15:30 IST close
    // (16:00 IST on NSE trading days, with catch-up if server starts after 16:00 IST).
    if (isNseTradingDay && hhmm >= POST_CLOSE_OC_SIGNAL_HHMM && !hasScheduledNextDaySignalsForDay(day)) {
      generateDualIndexNextDaySignals({ triggerSource: 'scheduled_1600', force: true })
        .then((r) => {
          if (r?.ok && r.brief) {
            console.log(
              `[scheduler:option_chain_signals] Generated next-day signals for ${r.brief.nextTradingDay} ` +
              `(NIFTY: ${r.brief.nifty?.signal || '—'}, BANKNIFTY: ${r.brief.banknifty?.signal || '—'})`
            );
          }
        })
        .catch((err) => console.error('[scheduler:option_chain_signals]', err?.message || err));
    }

    // Automatic EOD full indicator refreshes (non-blocking):
    // • India EOD at 19:30 IST on NSE trading days (Bhavcopy + TickerTape/Screener.in + Nifty 500)
    // • US EOD at 06:30 IST on mornings after a US trading day (Yahoo 1Y OHLCV + TTM quoteSummary + Nasdaq 100/S&P 500)
    if (!isIndicatorSyncRunning()) {
      const eodSched = getIndicatorEodSchedule();
      if (eodSched.inDueNow && !store.hasScheduledIndicatorSyncForDay('IN', day)) {
        runIndicatorSync({ market: 'IN', triggerSource: 'scheduled_1930', includeIndices: true })
          .then((r) => {
            if (r?.ok) console.log(`[scheduler:indicators:IN] Refreshed ${r.holdingsUpdated} holdings + ${r.niftyUpdated} Nifty 500`);
          })
          .catch((err) => console.error('[scheduler:indicators:IN]', err?.message || err));
      } else if (eodSched.usDueNow && !store.hasScheduledIndicatorSyncForDay('US', day)) {
        runIndicatorSync({ market: 'US', triggerSource: 'scheduled_0630', includeIndices: true })
          .then((r) => {
            if (r?.ok) console.log(`[scheduler:indicators:US] Refreshed ${r.holdingsUpdated} holdings + ${r.usUpdated} US index stocks`);
          })
          .catch((err) => console.error('[scheduler:indicators:US]', err?.message || err));
      }
    }
  } finally {
    globalTicking = false;
  }
}

async function dispatchUserScheduleEntry(entry, { day, hhmm, dow, isWeekday, isNseTradingDay }) {
  const { sub, config, lastRuns } = entry;
  const ranToday = (k) => {
    const r = lastRuns?.[k];
    if (!r || typeof r !== 'object') return false;
    if (r.scheduledDay === day) return true;
    // Backoff / stop retrying after fatal auth/config errors or >=2 failed scheduled attempts today (10m cooldown between retries)
    if (r.ok === false && r.failDay === day && (r.scheduled || Number(r.failAttempts || 0) > 0)) {
      if (r.fatal || Number(r.failAttempts || 0) >= 2) return true;
      const lastMs = Date.parse(r.at || '');
      if (Number.isFinite(lastMs) && Date.now() - lastMs < 10 * 60_000) return true;
    }
    if (r.scheduledDay) return false;
    if (r.manual || r.ok === false) return false;
    if (r.day) return r.day === day;
    if (r.at) {
      const ms = Date.parse(r.at);
      if (Number.isFinite(ms)) return store.getIstDay(new Date(ms)) === day;
    }
    return false;
  };
  // Morning Global Cues WhatsApp alert runs on NSE trading mornings whenever enabled (independent of master scheduler toggle)
  if (
    isNseTradingDay &&
    config.globalCuesWhatsappEnabled &&
    isDueWithinWindow(hhmm, config.globalCuesWhatsappTime, 40) &&
    !ranToday('global_cues_whatsapp')
  ) {
    await runScheduledTaskForUser(sub, 'global_cues_whatsapp', { isScheduledTick: true });
  }
  if (!config.enabled) return;
  if (isWeekday && config.autoSnapshotEnabled && isDueWithinWindow(hhmm, config.autoSnapshotTime) && !ranToday('auto_snapshot')) {
    await runScheduledTaskForUser(sub, 'auto_snapshot', { isScheduledTick: true });
  }
  const runAlertEvalSlot = async (runKey) => {
    const evalRes = await runScheduledTaskForUser(sub, 'evaluate_alerts', { isScheduledTick: true });
    const evalOk = Boolean(evalRes?.ok);
    const evalFatal = !evalOk && /\b(401|403|unauth|invalid token|not configured)\b/i.test(evalRes?.error || '');
    store.recordScheduleRun(sub, runKey, { ok: evalOk, scheduled: true, day, ...(evalFatal ? { fatal: true } : {}) });
  };
  if (isWeekday && config.evaluateAlerts && isDueWithinWindow(hhmm, config.preMarketTime) && !ranToday('eval_pre')) {
    await runAlertEvalSlot('eval_pre');
  }
  if (isWeekday && config.evaluateAlerts && isDueWithinWindow(hhmm, config.postCloseTime) && !ranToday('eval_post')) {
    await runAlertEvalSlot('eval_post');
  }
  if (isWeekday && config.preMarketDigest && isDueWithinWindow(hhmm, config.preMarketTime) && !ranToday('pre_market')) {
    await runScheduledTaskForUser(sub, 'pre_market', { isScheduledTick: true });
  }
  if (isWeekday && config.postCloseDigest && isDueWithinWindow(hhmm, config.postCloseTime) && !ranToday('post_close')) {
    await runScheduledTaskForUser(sub, 'post_close', { isScheduledTick: true });
  }
  if (isWeekday && config.evaluateScreens && isDueWithinWindow(hhmm, config.postCloseTime) && !ranToday('custom_screens')) {
    await runScheduledTaskForUser(sub, 'custom_screens', { isScheduledTick: true });
  }
  if (config.weeklyReviewDigest && dow === config.weeklyReviewDay && isDueWithinWindow(hhmm, config.weeklyReviewTime) && !ranToday('weekly_review')) {
    await runScheduledTaskForUser(sub, 'weekly_review', { isScheduledTick: true });
  }
}

async function tickUserSchedules() {
  if (userTicking) return;
  userTicking = true;
  try {
    const { day, hhmm, dow } = getIstClock();
    const isWeekday = dow >= 1 && dow <= 5;
    const isNseTradingDay = isTradingDayIso(day, dow).ok;
    const active = store.listActiveSchedules();
    if (!active.length) return;
    let cursor = 0;
    const worker = async () => {
      while (cursor < active.length) {
        const entry = active[cursor++];
        const { sub } = entry;
        if (inFlightUsers.has(sub)) continue;
        inFlightUsers.add(sub);
        const userWork = dispatchUserScheduleEntry(entry, { day, hhmm, dow, isWeekday, isNseTradingDay })
          .finally(() => { inFlightUsers.delete(sub); });
        // Attach handler so a post-deadline rejection never becomes unhandledRejection
        userWork.catch(() => {});
        try {
          await withDeadline(userWork, USER_DISPATCH_DEADLINE_MS, `scheduler:${sub}`);
        } catch (err) {
          console.error(`[scheduler:${sub}]`, err?.message || err);
        }
      }
    };
    const workers = Array.from(
      { length: Math.min(MAX_USER_DISPATCH_CONCURRENCY, active.length) },
      () => worker()
    );
    await Promise.all(workers);
  } finally {
    userTicking = false;
  }
}

async function tickScheduler() {
  await Promise.allSettled([
    tickGlobalTasks(),
    tickUserSchedules(),
  ]);
}

export function startScheduler() {
  if (timerHandle) return;
  bootTimer = setTimeout(() => {
    bootTimer = null;
    tickScheduler().catch(() => {});
  }, 2_000);
  if (typeof bootTimer.unref === 'function') bootTimer.unref();
  timerHandle = setInterval(() => {
    tickScheduler().catch(() => {});
  }, 30_000);
  if (typeof timerHandle.unref === 'function') timerHandle.unref();
}

export function stopScheduler() {
  if (bootTimer) {
    clearTimeout(bootTimer);
    bootTimer = null;
  }
  if (timerHandle) {
    clearInterval(timerHandle);
    timerHandle = null;
  }
}
