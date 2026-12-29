import * as store from '../../db.mjs';
import { computeIndiaOpeningImpact, getNextPreOpenSchedule } from '../../src/utils/globalCuesModel.js';
import { checkRateLimit, isAdminSession, readBody } from '../security.mjs';
import { buildUserGlobalCuesAlert, deliverNotificationText } from '../utils/channelDelivery.mjs';
import { getNextDailyFxSchedule, refreshUsdInrRate } from '../utils/fxRateSync.mjs';
import { refreshGlobalMarketCues } from '../utils/globalCuesFetcher.mjs';
import { isPlainObject, sendJson } from '../utils/http.mjs';
import { sendVersionedJson } from '../utils/responseCache.mjs';

function buildPersonalizedGlobalCues(sub, snap, extra = {}) {
  const holdings = store.getHoldingLightRows(sub);
  const impact = computeIndiaOpeningImpact(snap?.quotes || {}, {
    portfolioHoldings: holdings,
    updatedAt: snap?.fetchedAt || null,
    triggerSource: snap?.triggerSource || 'none',
  });
  return {
    ok: true,
    ...extra,
    snapshotDay: snap?.day || null,
    snapshotSlot: snap?.slot || null,
    ...impact,
    history: store.listGlobalMarketSnapshots(14),
  };
}

export async function handleGlobalCuesRoutes(req, res, url, { session, sub }) {
  const isAdmin = isAdminSession(session);
  if (req.method === 'GET' && url.pathname === '/api/market/global-cues') {
    if (!checkRateLimit(`gcget:${sub}`, 60)) {
      return sendJson(res, { ok: false, error: 'Rate limit exceeded' }, 429);
    }
    let snap = store.getLatestGlobalMarketSnapshot();
    const sched = getNextPreOpenSchedule();
    const needsPreOpenSync =
      !snap ||
      (sched.phase === 'pre_open_ready' && !store.hasScheduledGlobalSnapshotForDay(sched.istDate)) ||
      (sched.phase === 'live_session' && snap.day < sched.istDate);
    if (needsPreOpenSync) {
      const trigger = sched.phase === 'pre_open_ready' ? 'scheduled_0815' : 'auto_init';
      const fresh = await refreshGlobalMarketCues({
        triggerSource: trigger,
        force: sched.phase === 'pre_open_ready',
      }).catch(() => null);
      if (fresh?.ok && fresh.snapshot) snap = fresh.snapshot;
    }
    // Include minute bucket in cache key so countdown labels (nextUpdateIn / istTime) stay fresh while avoiding redundant recomputes
    const minuteBucket = Math.floor(Date.now() / 60_000);
    return sendVersionedJson(req, res, {
      cacheKey: `globalcues|${sub}|${snap?.fetchedAt || ''}|${sched.phase}|${minuteBucket}`,
      compute: () => buildPersonalizedGlobalCues(sub, snap),
    });
  }

  if (req.method === 'POST' && url.pathname === '/api/market/global-cues/refresh') {
    if (!checkRateLimit(`globalcues:${sub}`, 12) || (!isAdmin && !checkRateLimit('globalcues:global', 30))) {
      return sendJson(res, { ok: false, error: 'Too many global cues refresh requests. Please wait a minute.' }, 429);
    }
    const body = await readBody(req, 4 * 1024).catch(() => null);
    if (!isPlainObject(body)) return sendJson(res, { ok: false, error: 'Invalid JSON body' }, 400);
    if (body.force !== undefined && typeof body.force !== 'boolean') {
      return sendJson(res, { ok: false, error: 'force must be a boolean' }, 400);
    }
    const force = isAdmin && body.force === true;
    const ref = await refreshGlobalMarketCues({ triggerSource: 'manual', force });
    if (!ref?.ok) {
      return sendJson(res, { ok: false, error: ref?.error || 'Could not refresh global market cues.' }, 502);
    }
    const snap = ref.snapshot || store.getLatestGlobalMarketSnapshot();
    return sendJson(res, buildPersonalizedGlobalCues(sub, snap, { cached: Boolean(ref.cached) }));
  }

  if (req.method === 'POST' && url.pathname === '/api/market/global-cues/send-whatsapp') {
    if (!checkRateLimit(`gcwa:${sub}`, 6)) {
      return sendJson(res, { ok: false, error: 'Too many WhatsApp alert sends. Please wait a minute.' }, 429);
    }
    const body = await readBody(req, 4 * 1024).catch(() => null);
    if (!isPlainObject(body)) return sendJson(res, { ok: false, error: 'Invalid JSON body' }, 400);
    if (body.refresh !== undefined && typeof body.refresh !== 'boolean') {
      return sendJson(res, { ok: false, error: 'refresh must be a boolean' }, 400);
    }
    const wantsRefresh = body.refresh === true;
    let snap = store.getLatestGlobalMarketSnapshot();
    if (!snap || wantsRefresh) {
      const fresh = await refreshGlobalMarketCues({
        triggerSource: 'whatsapp_alert',
        force: isAdmin && wantsRefresh,
      }).catch(() => null);
      if (fresh?.ok && fresh.snapshot) snap = fresh.snapshot;
    }
    const { text: messageText } = buildUserGlobalCuesAlert(sub, snap);
    const ch = store.getNotificationChannels(sub, true);
    if (!ch.whatsappConfigured) {
      return sendJson(
        res,
        {
          ok: false,
          configured: false,
          messageText,
          error: 'Configure WhatsApp alerts first (Meta Cloud API or Twilio) or use Open in WhatsApp.',
        },
        400
      );
    }
    const results = await deliverNotificationText(sub, 'global_cues', messageText, {
      onlyChannel: 'whatsapp',
    });
    const rateLimited = results.some((r) => /rate limit exceeded/i.test(r));
    const sentOk = results.some((r) => /:\s*sent$/i.test(r));
    if (!rateLimited) {
      store.recordScheduleRun(sub, 'global_cues_whatsapp', {
        ok: sentOk,
        manual: true,
        summary: results.join(' · ') || 'WhatsApp delivery attempted',
      });
    }
    return sendJson(
      res,
      {
        ok: sentOk,
        configured: true,
        results,
        messageText,
        ...(sentOk ? {} : { error: results.join(' · ') || 'WhatsApp delivery failed' }),
      },
      sentOk ? 200 : (rateLimited ? 429 : 502)
    );
  }

  if (req.method === 'GET' && url.pathname === '/api/market/fx') {
    if (!checkRateLimit(`fxget:${sub}`, 60)) {
      return sendJson(res, { ok: false, error: 'Rate limit exceeded' }, 429);
    }
    const sched = getNextDailyFxSchedule();
    let fx = store.getUsdInrMeta();
    const needsSync = !fx || (sched.dueToday && !store.hasScheduledUsdInrForDay(sched.istDate));
    if (needsSync) {
      const trigger = sched.dueToday ? 'scheduled_0800' : 'auto_init';
      const fresh = await refreshUsdInrRate({
        triggerSource: trigger,
        force: Boolean(isAdmin && sched.dueToday),
        onlySub: isAdmin ? null : sub,
      }).catch(() => null);
      if (fresh?.ok && fresh.fx) fx = fresh.fx;
    }
    return sendJson(res, { ok: true, fx, schedule: sched });
  }

  if (req.method === 'POST' && url.pathname === '/api/market/fx/refresh') {
    if (!checkRateLimit(`fxref:${sub}`, 12) || (!isAdmin && !checkRateLimit('fxref:global', 20))) {
      return sendJson(res, { ok: false, error: 'Too many USD/INR refresh requests. Please wait a minute.' }, 429);
    }
    const body = await readBody(req, 4 * 1024).catch(() => null);
    if (!isPlainObject(body)) return sendJson(res, { ok: false, error: 'Invalid JSON body' }, 400);
    if (body.force !== undefined && typeof body.force !== 'boolean') {
      return sendJson(res, { ok: false, error: 'force must be a boolean' }, 400);
    }
    const force = isAdmin && body.force === true;
    const ref = await refreshUsdInrRate({
      triggerSource: 'manual',
      force,
      onlySub: isAdmin ? null : sub,
    });
    if (!ref?.ok) {
      return sendJson(res, { ok: false, error: ref?.error || 'Could not refresh USD/INR exchange rate.' }, 502);
    }
    return sendJson(res, {
      ok: true,
      cached: Boolean(ref.cached),
      fx: ref.fx,
      ...(isAdmin ? { revalued: ref.revalued } : {}),
      schedule: getNextDailyFxSchedule(),
    });
  }

  return false;
}
