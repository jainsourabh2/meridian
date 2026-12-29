import * as store from '../../db.mjs';
import {
  AGY_CSRF_TOKEN,
  AGY_LS_ADDRESS,
  BROKER_CATALOG,
} from '../config.mjs';
import {
  checkRateLimit,
  isAdminSession,
  patternsCache,
  readBody,
  sanitizeEmailLabel,
  unlinkTempFiles,
} from '../security.mjs';
import { publicUser } from '../auth.mjs';
import { buildFullRepullPrompt, createAntigravityConversation } from '../prompts.mjs';
import { isPlainObject, sendJson } from '../utils/http.mjs';
import { invalidateUserCaches } from '../utils/userCacheCleanup.mjs';
import { optNum } from '../../src/utils/safePrimitives.js';

export async function handleAccountRoutes(req, res, url, { session, sub }) {
  const p = url.pathname;

  if (req.method === 'GET' && p === '/api/capabilities') {
    return sendJson(res, { autoFetch: isAdminSession(session) && Boolean(AGY_LS_ADDRESS && AGY_CSRF_TOKEN) });
  }

  if (req.method === 'GET' && p === '/api/profile') {
    return sendJson(res, { user: publicUser(store.readUserProfile(sub)) });
  }

  if (req.method === 'PUT' && p === '/api/profile') {
    if (!checkRateLimit(`prof:${sub}`, 30)) {
      return sendJson(res, { ok: false, error: 'Rate limit exceeded' }, 429);
    }
    const body = await readBody(req, 16 * 1024).catch(() => null);
    if (!isPlainObject(body)) {
      return sendJson(res, { ok: false, error: 'Invalid JSON body' }, 400);
    }
    const hasName = body.name !== undefined;
    const hasSettings = body.settings !== undefined;
    if (!hasName && !hasSettings) {
      return sendJson(res, { ok: false, error: 'At least one profile field (name or settings) is required' }, 400);
    }
    if (hasName && (typeof body.name !== 'string' || !body.name.trim())) {
      return sendJson(res, { ok: false, error: 'name must be a non-empty string' }, 400);
    }
    if (hasSettings) {
      if (!isPlainObject(body.settings)) {
        return sendJson(res, { ok: false, error: 'settings must be an object' }, 400);
      }
      const s = body.settings;
      const STRING_ALLOW = {
        theme: ['light', 'dark', 'system'],
        accent: ['cobalt', 'emerald', 'violet', 'slate', 'amber'],
        density: ['comfortable', 'compact'],
        defaultMarket: ['ALL', 'IN', 'US'],
        defaultTab: ['overview', 'brief', 'holdings', 'networth', 'analytics', 'intelligence', 'wealth', 'pulse', 'losers', 'fundamentals', 'technicals', 'compare', 'sectors', 'tax', 'globalcues', 'intraday', 'indices', 'ipos', 'actions', 'earnings', 'watchlist', 'alerts', 'holidays', 'queue', 'learn'],
        usCurrency: ['USD', 'INR'],
        chartType: ['line', 'candles'],
        chartRange: ['1M', '3M', '6M', '1Y'],
      };
      for (const [k, allowed] of Object.entries(STRING_ALLOW)) {
        if (s[k] !== undefined && (typeof s[k] !== 'string' || !allowed.includes(s[k]))) {
          return sendJson(res, { ok: false, error: `Invalid settings.${k}` }, 400);
        }
      }
      const BOOL_KEYS = ['showFibonacci', 'showSrLevels', 'showSma50', 'showBollinger', 'privacyMode', 'showToasts', 'onboardingCompleted'];
      for (const k of BOOL_KEYS) {
        if (s[k] !== undefined && typeof s[k] !== 'boolean') {
          return sendJson(res, { ok: false, error: `settings.${k} must be a boolean` }, 400);
        }
      }
      if (s.priceIntervalMin !== undefined) {
        const iv = optNum(s.priceIntervalMin);
        if (iv == null || ![0, 2, 5, 10, 15].includes(iv)) {
          return sendJson(res, { ok: false, error: 'settings.priceIntervalMin must be one of 0, 2, 5, 10, 15' }, 400);
        }
      }
      if (s.hiddenIndicators !== undefined && !Array.isArray(s.hiddenIndicators)) {
        return sendJson(res, { ok: false, error: 'settings.hiddenIndicators must be an array' }, 400);
      }
      if (s.scoringProfile !== undefined && !isPlainObject(s.scoringProfile)) {
        return sendJson(res, { ok: false, error: 'settings.scoringProfile must be an object' }, 400);
      }
    }
    const updated = store.updateUserProfile(sub, {
      name: body.name,
      settings: body.settings,
    });
    if (!updated) {
      return sendJson(res, { ok: false, error: 'User not found' }, 404);
    }
    return sendJson(res, { ok: true, user: publicUser(updated) });
  }

  if (req.method === 'GET' && p === '/api/data/stats') {
    const isAdmin = isAdminSession(session);
    const stats = store.getDataStats(sub);
    return sendJson(res, {
      ...stats,
      enrichmentCache: isAdmin ? stats.enrichmentCache : null,
      autoFetch: isAdmin && Boolean(AGY_LS_ADDRESS && AGY_CSRF_TOKEN),
    });
  }

  if (req.method === 'POST' && p === '/api/data/purge') {
    if (!checkRateLimit(`purge:${sub}`, 5)) {
      return sendJson(res, { ok: false, error: 'Too many purge requests. Please wait a minute.' }, 429);
    }
    const body = await readBody(req, 8 * 1024).catch(() => null);
    if (!isPlainObject(body)) {
      return sendJson(res, { ok: false, error: 'Invalid JSON body' }, 400);
    }
    for (const flag of ['repull', 'clearCache', 'clearCorporateActions', 'clearWatchlist', 'clearState']) {
      if (body[flag] !== undefined && typeof body[flag] !== 'boolean') {
        return sendJson(res, { ok: false, error: `${flag} must be a boolean` }, 400);
      }
    }
    if (body.brokers !== undefined && body.brokers !== null && !Array.isArray(body.brokers)) {
      return sendJson(res, { ok: false, error: 'brokers must be an array of broker IDs' }, 400);
    }
    const repull = body.repull === true;
    const allowGlobal = isAdminSession(session);
    const clearCache = allowGlobal && body.clearCache !== false;
    const clearCorporateActions = allowGlobal && body.clearCorporateActions !== false;
    const clearWatchlist = body.clearWatchlist === true;
    const clearState = body.clearState === true;

    const prevProfile = store.readUserProfile(sub);
    const prevBrokers = prevProfile?.brokers || {};
    const prevWl = store.getWatchlist(sub);
    const watchlistSyms = clearWatchlist
      ? []
      : (prevWl.items || []).filter((it) => it?.sym).map((it) => ({ sym: it.sym, exch: it.exch || 'NSE' }));

    let targetBrokerIds = [];
    if (repull && allowGlobal) {
      if (Array.isArray(body.brokers)) {
        const mcpIds = new Set(BROKER_CATALOG.filter((b) => b.methods.includes('mcp')).map((b) => b.id));
        const seen = new Set();
        for (const entry of body.brokers) {
          if (typeof entry !== 'string') {
            return sendJson(res, { ok: false, error: 'Each broker ID must be a string' }, 400);
          }
          const id = entry.toLowerCase().trim();
          if (!id || !mcpIds.has(id)) {
            return sendJson(res, { ok: false, error: 'Unsupported MCP broker ID' }, 400);
          }
          seen.add(id);
        }
        targetBrokerIds = [...seen];
      } else {
        targetBrokerIds = Object.entries(prevBrokers)
          .filter(([id, st]) => st?.connected && st?.method === 'mcp' && BROKER_CATALOG.some((b) => b.id === id && b.methods.includes('mcp')))
          .map(([id]) => id);
      }
    }
    const targetMetas = targetBrokerIds
      .map((id) => BROKER_CATALOG.find((b) => b.id === id))
      .filter(Boolean);

    const deleted = store.purgeAllData(sub, {
      allowGlobal,
      clearCache,
      clearCorporateActions,
      clearWatchlist,
      clearState,
    });
    patternsCache.delete(sub);
    invalidateUserCaches(sub);

    let repullResult = { triggered: false, brokers: [], conversationId: null, error: null, prompt: null };
    const repullWatchlist = !clearWatchlist && clearCache ? watchlistSyms : [];
    if (repull && allowGlobal && (targetMetas.length > 0 || clearCorporateActions || repullWatchlist.length > 0)) {
      const now = new Date().toISOString();
      const tempFiles = [];
      const prompt = buildFullRepullPrompt({
        brokerMetas: targetMetas,
        userSub: sub,
        userEmail: prevProfile?.email,
        clearCache,
        clearCorporateActions,
        watchlistSyms: repullWatchlist,
        tempFiles,
      });
      const safeEmail = sanitizeEmailLabel(prevProfile?.email) || sub;
      let conv;
      try {
        conv = await createAntigravityConversation({
          title: `Meridian full repull: ${safeEmail}`,
          tags: ['meridian', 'repull'],
          prompt,
        });
      } catch (err) {
        unlinkTempFiles(...tempFiles);
        throw err;
      }
      if (!conv?.ok) unlinkTempFiles(...tempFiles);
      for (const meta of targetMetas) {
        store.upsertUserBroker(sub, meta.id, {
          label: meta.label,
          connected: Boolean(conv.ok),
          method: 'mcp',
          status: conv.ok ? 'syncing' : 'disconnected',
          holdingsCount: 0,
          loginUrl: null,
          error: conv.ok ? null : 'Auto-sync bridge is unavailable. Copy the prompt to run in Antigravity chat.',
          syncRequestedAt: now,
          conversationId: conv.conversationId || null,
          updatedAt: now,
        });
      }
      repullResult = {
        triggered: Boolean(conv.ok),
        brokers: targetMetas.map((m) => m.id),
        conversationId: conv.conversationId || null,
        error: conv.ok ? null : conv.error || 'Could not trigger repull',
        prompt: allowGlobal ? prompt : null,
      };
    }

    const updatedProfile = store.readUserProfile(sub);
    return sendJson(res, {
      ok: true,
      deleted,
      repull: repullResult,
      user: publicUser(updatedProfile),
    });
  }

  return false;
}
