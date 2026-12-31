import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import * as store from '../../db.mjs';
import { optNum } from '../../src/utils/safePrimitives.js';
import { AGY_CSRF_TOKEN, AGY_LS_ADDRESS, BROKER_CATALOG, ROOT, SAMPLE_CSV } from '../config.mjs';
import { publicUser } from '../auth.mjs';
import { buildBrokerSyncPrompt, buildZerodhaSyncPrompt, createAntigravityConversation } from '../prompts.mjs';
import {
  buildSafeChildEnv,
  checkRateLimit,
  ensurePrivateTempDir,
  isAdminSession,
  isSessionStillValid,
  makeTempJsonPath,
  patternsCache,
  readBody,
  resolveOrigin,
  sanitizeEmailLabel,
  unlinkTempFiles,
} from '../security.mjs';
import { isPlainObject, parsePythonJsonTail, sendJson } from '../utils/http.mjs';
import { invalidateUserCaches } from '../utils/userCacheCleanup.mjs';
import {
  clearKiteSession,
  exchangeKiteRequestToken,
  fetchKiteHoldingsAndCash,
  getKiteStatus,
  isKiteSessionActive,
  saveKiteCredentials,
} from '../utils/kiteConnect.mjs';
import { attachKiteSseClient, getKiteTickerStatus, stopKiteTicker } from '../utils/kiteTicker.mjs';
import {
  activateIndmoneyToken,
  clearIndmoneySession,
  fetchIndmoneyHoldingsAndFunds,
  getIndmoneyStatus,
  isIndmoneySessionActive,
} from '../utils/indmoneyApi.mjs';
import {
  attachIndmoneySseClient,
  getIndmoneyTickerStatus,
  stopIndmoneyTicker,
} from '../utils/indmoneyTicker.mjs';
import { getUsMarketStatus, isNsePreMarketOrOpen } from '../../src/utils/marketClock.js';

const execFileAsync = promisify(execFile);

async function triggerBrokerMcpSync(sub, { brokerId, label, titlePrefix, tag, buildPrompt }) {
  const profile = store.readUserProfile(sub);
  const now = new Date().toISOString();
  const tempFiles = [];
  const prompt = buildPrompt(profile?.email, tempFiles);
  let result;
  try {
    result = await createAntigravityConversation({
      title: `${titlePrefix}: ${sanitizeEmailLabel(profile?.email) || sub}`,
      tags: ['meridian', tag],
      prompt,
    });
  } catch (err) {
    unlinkTempFiles(...tempFiles);
    throw err;
  }
  if (!result?.ok) unlinkTempFiles(...tempFiles);

  const nextState = store.upsertUserBroker(sub, brokerId, {
    label,
    method: 'mcp',
    status: result.ok ? 'syncing' : 'disconnected',
    loginUrl: null,
    error: result.ok ? null : 'Auto-sync bridge is unavailable. Copy the prompt below and run it in Antigravity chat.',
    syncRequestedAt: now,
    conversationId: result.conversationId || null,
    updatedAt: now,
  });
  const updatedProfile = store.readUserProfile(sub);
  return { result, nextState, updatedProfile, prompt };
}

async function runBrokerDisconnectScript(sub, brokerId) {
  const { stdout } = await execFileAsync('python3', [
    path.join(ROOT, 'sync_user_portfolio.py'),
    `--user-sub=${sub}`,
    '--action=disconnect',
    `--broker=${brokerId}`,
  ], { timeout: 20000, env: buildSafeChildEnv() });
  return stdout;
}

function finalizeBrokerDisconnect(sub) {
  patternsCache.delete(sub);
  invalidateUserCaches(sub);
  return store.readUserProfile(sub);
}

export async function handleBrokerRoutes(req, res, url, { session, sub }) {
  // --- Multi-broker portfolio integration routes ---
  if (req.method === 'GET' && url.pathname === '/api/brokers/sample-csv') {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="meridian-sample-holdings.csv"');
    res.setHeader('X-Download-Options', 'noopen');
    res.end(SAMPLE_CSV);
    return true;
  }

  if (req.method === 'GET' && url.pathname === '/api/brokers') {
    const profile = store.readUserProfile(sub);
    const portMeta = store.getPortfolioMeta(sub);
    const holdingsCount = store.getHoldingLightRows(sub).length;
    const userBrokers = profile?.brokers || {};
    const catalog = BROKER_CATALOG.map((b) => ({
      ...b,
      state: { ...store.emptyBrokerState(b.label), ...(userBrokers[b.id] || {}), label: b.label },
    }));
    const isAdmin = isAdminSession(session);
    const prompts = {};
    if (isAdmin) {
      for (const b of BROKER_CATALOG) {
        if (b.methods.includes('mcp')) {
          prompts[b.id] = buildBrokerSyncPrompt(b, sub, profile?.email, { allocateTemp: false });
        }
      }
    }
    return sendJson(res, {
      catalog,
      brokers: userBrokers,
      holdingsCount,
      asOf: portMeta.asOf || null,
      autoFetch: isAdmin && Boolean(AGY_LS_ADDRESS && AGY_CSRF_TOKEN),
      zerodhaPrompt: isAdmin ? prompts.zerodha : null,
      prompts,
    });
  }

      if (req.method === 'POST' && url.pathname === '/api/brokers/import-csv') {
        if (!checkRateLimit(`csv:${sub}`, 10)) {
          res.statusCode = 429;
          res.end(JSON.stringify({ ok: false, error: 'Too many CSV imports. Please wait a minute.' }));
          return true;
        }
        let body;
        try {
          body = await readBody(req, 6 * 1024 * 1024);
        } catch (e) {
          res.statusCode = 400;
          res.end(JSON.stringify({ ok: false, error: e?.message || 'Invalid JSON body' }));
          return true;
        }
        if (!isPlainObject(body)) {
          res.statusCode = 400;
          res.end(JSON.stringify({ ok: false, error: 'Invalid JSON body' }));
          return true;
        }
        let meta;
        if (body.broker === undefined || body.broker === null || body.broker === '') {
          meta = BROKER_CATALOG[BROKER_CATALOG.length - 1];
        } else if (typeof body.broker !== 'string') {
          res.statusCode = 400;
          res.end(JSON.stringify({ ok: false, error: 'Unknown broker ID' }));
          return true;
        } else {
          const brokerId = body.broker.trim().toLowerCase();
          meta = brokerId ? BROKER_CATALOG.find((b) => b.id === brokerId) : BROKER_CATALOG[BROKER_CATALOG.length - 1];
          if (!meta) {
            res.statusCode = 400;
            res.end(JSON.stringify({ ok: false, error: 'Unknown broker ID' }));
            return true;
          }
        }
        const csvText = typeof body.csvText === 'string' ? body.csvText : '';
        let cash = 0;
        if (body.cash !== undefined && body.cash !== null && body.cash !== '') {
          const rawCash = optNum(body.cash);
          if (rawCash == null || rawCash < 0 || rawCash > 1e13) {
            res.statusCode = 400;
            res.end(JSON.stringify({ ok: false, error: 'Cash balance must be between 0 and 1e13' }));
            return true;
          }
          cash = rawCash;
        }
        const fileName = (typeof body.fileName === 'string' ? body.fileName : 'holdings.csv')
          .replace(/[\u0000-\u001f\u007f]/g, ' ')
          .trim()
          .replace(/^-+/, '')
          .slice(0, 120) || 'holdings.csv';
        if (!csvText.trim()) {
          res.statusCode = 400;
          res.end(JSON.stringify({ ok: false, error: 'CSV file is empty.' }));
          return true;
        }
        const tmpFile = path.join(ensurePrivateTempDir(), `kitedesk-${crypto.randomBytes(16).toString('hex')}.csv`);
        fs.writeFileSync(tmpFile, csvText, { encoding: 'utf-8', mode: 0o600, flag: 'wx' });
        try {
          const { stdout } = await execFileAsync('python3', [
            path.join(ROOT, 'sync_user_portfolio.py'),
            `--user-sub=${sub}`,
            `--broker=${meta.id}`,
            `--label=${meta.label}`,
            '--method=csv',
            '--status=ready',
            `--csv-file=${tmpFile}`,
            `--cash=${cash}`,
            `--file-name=${fileName}`,
          ], { timeout: 30000, env: buildSafeChildEnv() });
          const tail = parsePythonJsonTail(stdout, store.safeJsonReviver);
          const parsed = tail.ok ? tail.data : null;
          if (!parsed || parsed.ok !== true) {
            throw new Error(parsed?.error || 'Could not parse CSV import output');
          }
          patternsCache.delete(sub);
          invalidateUserCaches(sub);
          const updatedProfile = store.readUserProfile(sub);
          res.end(JSON.stringify({ ...parsed, user: publicUser(updatedProfile) }));
        } catch (err) {
          const lastLine = (err.stderr || '').toString().trim().split('\n').pop() || '';
          const userMsg = lastLine.startsWith('ValueError:')
            ? lastLine.replace(/^ValueError:\s*/, '').slice(0, 240)
            : 'CSV import failed. Please verify the file format and try again.';
          if (!lastLine.startsWith('ValueError:')) console.error('[import-csv]', err);
          res.statusCode = 400;
          res.end(JSON.stringify({ ok: false, error: userMsg }));
        } finally {
          fs.rmSync(tmpFile, { force: true });
        }
        return true;
      }

      if (req.method === 'POST' && url.pathname === '/api/brokers/sync-mcp') {
        if (!isAdminSession(session)) {
          res.statusCode = 403;
          res.end(JSON.stringify({ ok: false, error: 'Host-level MCP sync is restricted to admin accounts. Use CSV upload to import your holdings.' }));
          return true;
        }
        if (!checkRateLimit(`mcp:${sub}`, 10)) {
          res.statusCode = 429;
          res.end(JSON.stringify({ ok: false, error: 'Too many sync requests. Please wait a minute.' }));
          return true;
        }
        const body = await readBody(req, 16 * 1024).catch(() => null);
        if (!isPlainObject(body)) {
          res.statusCode = 400;
          res.end(JSON.stringify({ ok: false, error: 'Invalid JSON body' }));
          return true;
        }
        const brokerId = typeof body.broker === 'string' ? body.broker.toLowerCase() : '';
        const meta = BROKER_CATALOG.find((b) => b.id === brokerId && b.methods.includes('mcp'));
        if (!meta) {
          res.statusCode = 400;
          res.end(JSON.stringify({ ok: false, error: 'MCP sync is not supported for this broker.' }));
          return true;
        }
        const { result, nextState, updatedProfile, prompt } = await triggerBrokerMcpSync(sub, {
          brokerId,
          label: meta.label,
          titlePrefix: `Meridian ${meta.label} sync`,
          tag: `${brokerId}-sync`,
          buildPrompt: (email, tempFiles) => buildBrokerSyncPrompt(meta, sub, email, { tempFiles }),
        });

        return sendJson(res, {
          ok: result.ok,
          broker: brokerId,
          autoTriggered: result.autoTriggered,
          conversationId: result.conversationId || null,
          state: nextState,
          user: publicUser(updatedProfile),
          prompt,
        });
      }

      if (req.method === 'POST' && url.pathname === '/api/brokers/disconnect') {
        if (!checkRateLimit(`disc:${sub}`, 10)) {
          return sendJson(res, { ok: false, error: 'Too many disconnect requests. Please wait a minute.' }, 429);
        }
        const body = await readBody(req, 8 * 1024).catch(() => null);
        if (!isPlainObject(body)) {
          return sendJson(res, { ok: false, error: 'Invalid JSON body' }, 400);
        }
        const brokerId = typeof body.broker === 'string' ? body.broker.trim().toLowerCase() : '';
        const meta = BROKER_CATALOG.find((b) => b.id === brokerId);
        if (!meta) {
          return sendJson(res, { ok: false, error: 'Unknown or invalid broker id' }, 400);
        }
        try {
          const stdout = await runBrokerDisconnectScript(sub, brokerId);
          const tail = parsePythonJsonTail(stdout, store.safeJsonReviver);
          const parsed = tail.ok ? tail.data : null;
          if (!parsed || parsed.ok !== true) {
            throw new Error(parsed?.error || 'Could not parse broker disconnect output');
          }
          const updatedProfile = finalizeBrokerDisconnect(sub);
          return sendJson(res, { ...parsed, user: publicUser(updatedProfile) });
        } catch (err) {
          console.error('[disconnect]', err);
          return sendJson(res, { ok: false, error: 'Failed to disconnect broker' }, 500);
        }
      }

      // --- Zerodha Kite MCP integration routes ---
      if (req.method === 'GET' && url.pathname === '/api/zerodha/status') {
        const profile = store.readUserProfile(sub);
        const portMeta = store.getPortfolioMeta(sub);
        const holdingsCount = store.getHoldingLightRows(sub).length;
        const isAdmin = isAdminSession(session);
        return sendJson(res, {
          zerodha: profile?.zerodha || store.emptyBrokerState('Zerodha Kite'),
          holdingsCount,
          asOf: portMeta.asOf || null,
          autoFetch: isAdmin && Boolean(AGY_LS_ADDRESS && AGY_CSRF_TOKEN),
          prompt: isAdmin ? buildZerodhaSyncPrompt(sub, profile?.email, { allocateTemp: false }) : null,
        });
      }

      if (req.method === 'POST' && url.pathname === '/api/zerodha/sync') {
        if (!isAdminSession(session)) {
          return sendJson(res, { ok: false, error: 'Host-level MCP sync is restricted to admin accounts. Use CSV upload to import your holdings.' }, 403);
        }
        if (!checkRateLimit(`mcp:${sub}`, 10)) {
          return sendJson(res, { ok: false, error: 'Too many sync requests. Please wait a minute.' }, 429);
        }
        const { result, nextState, updatedProfile, prompt } = await triggerBrokerMcpSync(sub, {
          brokerId: 'zerodha',
          label: 'Zerodha Kite',
          titlePrefix: 'Meridian Zerodha sync',
          tag: 'zerodha-sync',
          buildPrompt: (email, tempFiles) => buildZerodhaSyncPrompt(sub, email, { tempFiles }),
        });

        return sendJson(res, {
          ok: result.ok,
          autoTriggered: result.autoTriggered,
          conversationId: result.conversationId || null,
          zerodha: nextState,
          user: publicUser(updatedProfile),
          prompt,
        });
      }

      if (req.method === 'POST' && url.pathname === '/api/zerodha/disconnect') {
        if (!checkRateLimit(`disc:${sub}`, 10)) {
          return sendJson(res, { ok: false, error: 'Too many disconnect requests. Please wait a minute.' }, 429);
        }
        const body = await readBody(req, 8 * 1024).catch(() => null);
        if (!isPlainObject(body)) {
          return sendJson(res, { ok: false, error: 'Invalid JSON body' }, 400);
        }
        try {
          const stdout = await runBrokerDisconnectScript(sub, 'zerodha');
          const tail = parsePythonJsonTail(stdout, store.safeJsonReviver);
          const parsed = tail.ok ? tail.data : null;
          if (!parsed || parsed.ok !== true) {
            throw new Error(parsed?.error || 'Failed to disconnect Zerodha');
          }
          const updatedProfile = finalizeBrokerDisconnect(sub);
          const nextZerodha = updatedProfile?.brokers?.zerodha || store.emptyBrokerState('Zerodha Kite');
          return sendJson(res, { ok: true, zerodha: nextZerodha, user: publicUser(updatedProfile) });
        } catch (err) {
          console.error('[zerodha:disconnect]', err);
          return sendJson(res, { ok: false, error: 'Failed to disconnect Zerodha' }, 500);
        }
      }

      // --- Zerodha Kite Connect REST & WebSocket Ticker SSE routes ---
      if (req.method === 'GET' && url.pathname === '/api/kite/status') {
        if (!checkRateLimit(`kitest:${sub}`, 60)) {
          res.statusCode = 429;
          res.end(JSON.stringify({ ok: false, error: 'Too many Kite status requests. Please wait a minute.' }));
          return true;
        }
        const isAdmin = isAdminSession(session);
        const origin = resolveOrigin(req);
        const kite = getKiteStatus({ origin, isAdmin });
        const indActive = isIndmoneySessionActive();
        const inOpen = isNsePreMarketOrOpen();
        const usSt = getUsMarketStatus()?.state || 'closed';
        const usOpen = usSt === 'open' || usSt === 'preopen' || usSt === 'afterhours';
        const liveStreamActive = Boolean(kite.sessionActive || indActive);
        const useInd = indActive && (!kite.sessionActive || (usOpen && !inOpen));
        const liveProvider = useInd ? 'indmoney' : (kite.sessionActive ? 'kite' : 'none');
        const ticker = useInd ? getIndmoneyTickerStatus({ isAdmin }) : getKiteTickerStatus({ isAdmin });
        const liveMarkets = {
          in: Boolean(kite.sessionActive || indActive),
          us: Boolean(indActive),
        };
        res.end(JSON.stringify({ ok: true, isAdmin, kite, ticker, liveStreamActive, liveProvider, liveMarkets }));
        return true;
      }

      if (req.method === 'GET' && url.pathname === '/api/kite/stream') {
        if (!checkRateLimit(`kitess:${sub}`, 20)) {
          res.statusCode = 429;
          res.end(JSON.stringify({ ok: false, error: 'Too many live stream connection attempts. Please wait a minute.' }));
          return true;
        }
        const isAdmin = isAdminSession(session);
        const kiteActive = isKiteSessionActive();
        const indActive = isIndmoneySessionActive();
        const inOpen = isNsePreMarketOrOpen();
        const usSt = getUsMarketStatus()?.state || 'closed';
        const usOpen = usSt === 'open' || usSt === 'preopen' || usSt === 'afterhours';
        const useInd = indActive && (!kiteActive || (usOpen && !inOpen));
        const attachFn = useInd ? attachIndmoneySseClient : attachKiteSseClient;
        attachFn(req, res, sub, {
          isAdmin,
          validateSession: () => isSessionStillValid(session, { expectedAdmin: isAdmin }),
        });
        return true;
      }

      if (req.method === 'POST' && url.pathname === '/api/kite/config') {
        if (!isAdminSession(session)) {
          res.statusCode = 403;
          res.end(JSON.stringify({ ok: false, error: 'Kite Connect API credentials are restricted to admin accounts.' }));
          return true;
        }
        if (!checkRateLimit(`kitecfg:${sub}`, 15)) {
          res.statusCode = 429;
          res.end(JSON.stringify({ ok: false, error: 'Too many Kite configuration requests. Please wait a minute.' }));
          return true;
        }
        const body = await readBody(req, 8 * 1024).catch(() => null);
        if (!isPlainObject(body)) {
          res.statusCode = 400;
          res.end(JSON.stringify({ ok: false, error: 'Invalid JSON body' }));
          return true;
        }
        if (body.clearSecret !== undefined && typeof body.clearSecret !== 'boolean') {
          res.statusCode = 400;
          res.end(JSON.stringify({ ok: false, error: 'clearSecret must be a boolean' }));
          return true;
        }
        if (body.clearApiKey !== undefined && typeof body.clearApiKey !== 'boolean') {
          res.statusCode = 400;
          res.end(JSON.stringify({ ok: false, error: 'clearApiKey must be a boolean' }));
          return true;
        }
        const out = saveKiteCredentials({
          apiKey: body.apiKey,
          apiSecret: body.apiSecret,
          clearSecret: body.clearSecret === true,
          clearApiKey: body.clearApiKey === true,
        });
        if (!out.ok) {
          res.statusCode = 400;
          res.end(JSON.stringify({ ok: false, error: out.error }));
          return true;
        }
        const origin = resolveOrigin(req);
        res.end(JSON.stringify({ ok: true, kite: getKiteStatus({ origin, isAdmin: true }) }));
        return true;
      }

      if (req.method === 'POST' && url.pathname === '/api/kite/session') {
        if (!isAdminSession(session)) {
          res.statusCode = 403;
          res.end(JSON.stringify({ ok: false, error: 'Kite Connect session activation requires admin access.' }));
          return true;
        }
        if (!checkRateLimit(`kitesess:${sub}`, 10)) {
          res.statusCode = 429;
          res.end(JSON.stringify({ ok: false, error: 'Too many Kite session requests. Please wait a minute.' }));
          return true;
        }
        const body = await readBody(req, 8 * 1024).catch(() => null);
        if (!isPlainObject(body)) {
          res.statusCode = 400;
          res.end(JSON.stringify({ ok: false, error: 'Invalid JSON body' }));
          return true;
        }
        const exch = await exchangeKiteRequestToken(body.requestToken || body.callbackUrl || '');
        if (!exch.ok) {
          res.statusCode = 400;
          res.end(JSON.stringify({ ok: false, error: exch.error || 'Could not activate Kite Connect session.' }));
          return true;
        }
        const origin = resolveOrigin(req);
        res.end(JSON.stringify({ ok: true, kite: getKiteStatus({ origin, isAdmin: true }) }));
        return true;
      }

      if (req.method === 'POST' && url.pathname === '/api/kite/disconnect') {
        if (!isAdminSession(session)) {
          res.statusCode = 403;
          res.end(JSON.stringify({ ok: false, error: 'Admin access required.' }));
          return true;
        }
        if (!checkRateLimit(`kitedisc:${sub}`, 15)) {
          res.statusCode = 429;
          res.end(JSON.stringify({ ok: false, error: 'Too many Kite disconnect requests. Please wait a minute.' }));
          return true;
        }
        const body = await readBody(req, 4 * 1024).catch(() => null);
        if (!isPlainObject(body)) {
          res.statusCode = 400;
          res.end(JSON.stringify({ ok: false, error: 'Invalid JSON body' }));
          return true;
        }
        if (body.clearCredentials !== undefined && typeof body.clearCredentials !== 'boolean') {
          res.statusCode = 400;
          res.end(JSON.stringify({ ok: false, error: 'clearCredentials must be a boolean' }));
          return true;
        }
        clearKiteSession({ clearCredentials: body.clearCredentials === true });
        stopKiteTicker('Kite Connect session ended.');
        const origin = resolveOrigin(req);
        res.end(JSON.stringify({ ok: true, kite: getKiteStatus({ origin, isAdmin: true }), ticker: getKiteTickerStatus({ isAdmin: true }) }));
        return true;
      }

      if (req.method === 'POST' && url.pathname === '/api/kite/sync-holdings') {
        if (!isAdminSession(session)) {
          res.statusCode = 403;
          res.end(JSON.stringify({ ok: false, error: 'Kite Connect API holdings sync requires admin access.' }));
          return true;
        }
        if (!checkRateLimit(`kitesync:${sub}`, 8)) {
          res.statusCode = 429;
          res.end(JSON.stringify({ ok: false, error: 'Too many Kite holdings sync requests. Please wait a minute.' }));
          return true;
        }
        const body = await readBody(req, 4 * 1024).catch(() => null);
        if (!isPlainObject(body)) {
          res.statusCode = 400;
          res.end(JSON.stringify({ ok: false, error: 'Invalid JSON body' }));
          return true;
        }
        const fetched = await fetchKiteHoldingsAndCash();
        if (!fetched.ok) {
          res.statusCode = fetched.tokenExpired ? 409 : 502;
          res.end(JSON.stringify({
            ok: false,
            tokenExpired: Boolean(fetched.tokenExpired),
            error: fetched.error || 'Could not fetch holdings from Kite Connect.',
            kite: getKiteStatus({ origin: resolveOrigin(req), isAdmin: true }),
          }));
          return true;
        }
        const existingCashOpt = optNum(store.readUserProfile(sub)?.brokers?.zerodha?.cash);
        const existingCash = existingCashOpt != null && existingCashOpt >= 0
          ? Number(existingCashOpt.toFixed(2))
          : 0;
        const cashToSave = fetched.cashKnown && typeof fetched.cash === 'number' ? fetched.cash : existingCash;
        const cashPreserved = !fetched.cashKnown;
        const holdingsTmp = makeTempJsonPath('meridian-kite-holdings');
        const metaTmp = makeTempJsonPath('meridian-kite-meta');
        try {
          fs.writeFileSync(holdingsTmp, JSON.stringify(fetched.holdings), { encoding: 'utf8', mode: 0o600 });
          fs.writeFileSync(metaTmp, JSON.stringify({ user_id: fetched.userId || '', user_name: fetched.userName || '' }), { encoding: 'utf8', mode: 0o600 });
          const { stdout } = await execFileAsync('python3', [
            path.join(ROOT, 'sync_user_portfolio.py'),
            `--user-sub=${sub}`,
            '--broker=zerodha',
            '--label=Zerodha Kite',
            '--method=api',
            '--status=ready',
            `--holdings-file=${holdingsTmp}`,
            `--meta-file=${metaTmp}`,
            `--cash=${cashToSave}`,
          ], { timeout: 30_000, env: buildSafeChildEnv() });
          const tail = parsePythonJsonTail(stdout, store.safeJsonReviver);
          const parsed = tail.ok ? tail.data : null;
          if (!parsed || parsed.ok !== true) {
            throw new Error(parsed?.error || 'Could not parse Kite holdings import output');
          }
          patternsCache.delete(sub);
          invalidateUserCaches(sub);
          const updatedProfile = store.readUserProfile(sub);
          res.end(JSON.stringify({
            ...parsed,
            ok: true,
            source: 'kite_connect',
            cash: cashToSave,
            cashPreserved,
            user: publicUser(updatedProfile),
            kite: getKiteStatus({ origin: resolveOrigin(req), isAdmin: true }),
          }));
        } catch (err) {
          console.error('[kite:sync-holdings]', err?.message || err);
          res.statusCode = 500;
          res.end(JSON.stringify({ ok: false, error: 'Failed to import holdings from Kite Connect.' }));
        } finally {
          unlinkTempFiles(holdingsTmp, metaTmp);
        }
        return true;
      }

      if (req.method === 'GET' && url.pathname === '/api/indmoney/status') {
        const isAdmin = isAdminSession(session);
        res.end(JSON.stringify({
          ok: true,
          isAdmin,
          indmoney: getIndmoneyStatus({ isAdmin }),
          ticker: getIndmoneyTickerStatus({ isAdmin }),
        }));
        return true;
      }

      if (req.method === 'GET' && url.pathname === '/api/indmoney/stream') {
        if (!checkRateLimit(`indmss:${sub}`, 20)) {
          res.statusCode = 429;
          res.end(JSON.stringify({ ok: false, error: 'Too many live stream connection attempts. Please wait a minute.' }));
          return true;
        }
        const isAdmin = isAdminSession(session);
        attachIndmoneySseClient(req, res, sub, {
          isAdmin,
          validateSession: () => isSessionStillValid(session, { expectedAdmin: isAdmin }),
        });
        return true;
      }

      if (req.method === 'POST' && url.pathname === '/api/indmoney/session') {
        if (!isAdminSession(session)) {
          res.statusCode = 403;
          res.end(JSON.stringify({ ok: false, error: 'INDmoney API token activation requires admin access.' }));
          return true;
        }
        if (!checkRateLimit(`indmsess:${sub}`, 10)) {
          res.statusCode = 429;
          res.end(JSON.stringify({ ok: false, error: 'Too many INDmoney session requests. Please wait a minute.' }));
          return true;
        }
        const body = await readBody(req, 8 * 1024).catch(() => null);
        if (!isPlainObject(body)) {
          res.statusCode = 400;
          res.end(JSON.stringify({ ok: false, error: 'Invalid JSON body' }));
          return true;
        }
        const act = await activateIndmoneyToken(body.accessToken || body.token || '');
        if (!act.ok) {
          res.statusCode = 400;
          res.end(JSON.stringify({ ok: false, error: act.error || 'Could not activate INDmoney API token.' }));
          return true;
        }
        res.end(JSON.stringify({ ok: true, indmoney: act.indmoney }));
        return true;
      }

      if (req.method === 'POST' && url.pathname === '/api/indmoney/disconnect') {
        if (!isAdminSession(session)) {
          res.statusCode = 403;
          res.end(JSON.stringify({ ok: false, error: 'Disconnecting INDmoney API requires admin access.' }));
          return true;
        }
        stopIndmoneyTicker('INDmoney API disconnected.');
        const out = clearIndmoneySession();
        res.end(JSON.stringify({ ok: true, indmoney: out.indmoney, ticker: getIndmoneyTickerStatus({ isAdmin: true }) }));
        return true;
      }

      if (req.method === 'POST' && url.pathname === '/api/indmoney/sync-holdings') {
        if (!isAdminSession(session)) {
          res.statusCode = 403;
          res.end(JSON.stringify({ ok: false, error: 'Syncing INDmoney API holdings requires admin access.' }));
          return true;
        }
        if (!checkRateLimit(`indmsync:${sub}`, 6)) {
          res.statusCode = 429;
          res.end(JSON.stringify({ ok: false, error: 'Too many INDmoney sync requests. Please wait a minute.' }));
          return true;
        }
        const fetched = await fetchIndmoneyHoldingsAndFunds();
        if (!fetched.ok) {
          res.statusCode = 502;
          res.end(JSON.stringify({
            ok: false,
            error: fetched.error || 'Could not fetch holdings from INDmoney API.',
            indmoney: getIndmoneyStatus({ isAdmin: true }),
          }));
          return true;
        }
        if (!fetched.holdings.length) {
          res.end(JSON.stringify({
            ok: true,
            source: 'indmoney_api',
            importedCount: 0,
            cash: fetched.cash,
            note: 'No Indian equity holdings found in INDstocks Demat (existing US holdings preserved).',
            indmoney: getIndmoneyStatus({ isAdmin: true }),
          }));
          return true;
        }
        const existingUs = (store.getHoldingLightRows(sub) || [])
          .filter((h) => h.market === 'US' && Array.isArray(h.brokers) && h.brokers.includes('indmoney'))
          .map((h) => ({
            tradingsymbol: String(h.sym || '').replace(/\.US$/i, ''),
            exchange: h.exch || 'US',
            market: 'US',
            currency: 'USD',
            name: h.name || h.sym,
            quantity: h.qty,
            average_price: h.avgUsd || 0,
            last_price: h.ltpUsd || 0,
            close_price: h.ltpUsd || 0,
          }));
        const combined = [...fetched.holdings, ...existingUs];
        const holdingsTmp = makeTempJsonPath('meridian-indmoney-api-holdings');
        const metaTmp = makeTempJsonPath('meridian-indmoney-api-meta');
        try {
          fs.writeFileSync(holdingsTmp, JSON.stringify(combined), { encoding: 'utf8', mode: 0o600 });
          fs.writeFileSync(metaTmp, JSON.stringify({ user_id: fetched.userId || '', user_name: fetched.userName || '' }), { encoding: 'utf8', mode: 0o600 });
          const { stdout } = await execFileAsync('python3', [
            path.join(ROOT, 'sync_user_portfolio.py'),
            `--user-sub=${sub}`,
            '--broker=indmoney',
            '--label=INDmoney',
            '--method=api',
            '--status=ready',
            `--holdings-file=${holdingsTmp}`,
            `--meta-file=${metaTmp}`,
            `--cash=${fetched.cash}`,
          ], { timeout: 30_000, env: buildSafeChildEnv() });
          const tail = parsePythonJsonTail(stdout, store.safeJsonReviver);
          const parsed = tail.ok ? tail.data : null;
          if (!parsed || parsed.ok !== true) {
            throw new Error(parsed?.error || 'Could not parse INDmoney holdings import output');
          }
          patternsCache.delete(sub);
          invalidateUserCaches(sub);
          const updatedProfile = store.readUserProfile(sub);
          res.end(JSON.stringify({
            ...parsed,
            ok: true,
            source: 'indmoney_api',
            cash: fetched.cash,
            user: publicUser(updatedProfile),
            indmoney: getIndmoneyStatus({ isAdmin: true }),
          }));
        } catch (err) {
          console.error('[indmoney:sync-holdings]', err?.message || err);
          res.statusCode = 500;
          res.end(JSON.stringify({ ok: false, error: 'Failed to import holdings from INDmoney API.' }));
        } finally {
          unlinkTempFiles(holdingsTmp, metaTmp);
        }
        return true;
      }

  return false;
}
