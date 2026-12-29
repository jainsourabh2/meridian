import fs from 'node:fs';
import { UNSAFE_OBJ_KEYS, safeNum, safeOptNum, sanitizeHttpsUrl } from './helpers.mjs';
import {
  DB_PATH,
  brokerRowToObj,
  db,
  emptyBrokerState,
  emptyPortfolio,
  getDbVersionToken,
  parseJsonSafe,
  sanitizeSettings,
  withWriteTx,
} from './connection.mjs';

const knownUserProfiles = new Map();
const MAX_KNOWN_USER_CACHE = 512;

export function clearUserProfileCache(sub = '') {
  if (!sub) {
    knownUserProfiles.clear();
    return;
  }
  knownUserProfiles.delete(sub);
}

function cloneProfile(p) {
  if (!p) return null;
  const brokers = {};
  for (const [k, v] of Object.entries(p.brokers || {})) {
    brokers[k] = { ...v };
  }
  const sp = p.settings?.scoringProfile;
  const clonedSp = sp && typeof sp === 'object'
    ? { ...sp, ...(sp.weights && typeof sp.weights === 'object' ? { weights: { ...sp.weights } } : {}) }
    : sp;
  return {
    ...p,
    pricesStatus: p.pricesStatus ? structuredClone(p.pricesStatus) : null,
    settings: p.settings
      ? {
          ...p.settings,
          hiddenIndicators: [...(p.settings.hiddenIndicators || [])],
          ...(clonedSp !== undefined ? { scoringProfile: clonedSp } : {}),
        }
      : null,
    zerodha: brokers.zerodha || (p.zerodha ? { ...p.zerodha } : null),
    brokers,
  };
}

export function getUserBrokers(sub) {
  const rows = db.prepare('SELECT * FROM user_brokers WHERE sub = ?').all(sub);
  const map = {};
  for (const r of rows) {
    if (!r.broker_id || UNSAFE_OBJ_KEYS.has(r.broker_id)) continue;
    map[r.broker_id] = brokerRowToObj(r);
  }
  if (!map.zerodha) map.zerodha = emptyBrokerState('Zerodha Kite');
  return map;
}

export function readUserProfile(sub) {
  const row = db.prepare('SELECT * FROM users WHERE sub = ?').get(sub);
  if (!row) return null;
  const brokers = getUserBrokers(sub);
  return {
    sub: row.sub,
    provider: row.provider || 'google',
    email: row.email || '',
    name: row.name || row.email || 'User',
    picture: sanitizeHttpsUrl(row.picture || '', 512),
    createdAt: row.created_at || null,
    lastLoginAt: row.last_login_at || null,
    pricesStatus: parseJsonSafe(row.prices_status_json, null),
    settings: sanitizeSettings(parseJsonSafe(row.settings_json, null)),
    zerodha: brokers.zerodha,
    brokers,
  };
}

export function updateUserProfile(sub, patch = {}) {
  const profile = withWriteTx(() => {
    const existing = readUserProfile(sub);
    if (!existing) return null;
    const nextName =
      typeof patch.name === 'string' && patch.name.trim()
        ? patch.name.trim().slice(0, 80)
        : existing.name;
    const nextSettings =
      patch.settings && typeof patch.settings === 'object' && !Array.isArray(patch.settings)
        ? sanitizeSettings({ ...existing.settings, ...patch.settings })
        : existing.settings;
    db.prepare('UPDATE users SET name = ?, settings_json = ? WHERE sub = ?').run(
      nextName,
      JSON.stringify(nextSettings),
      sub
    );
    return readUserProfile(sub);
  });
  if (profile && typeof sub === 'string' && sub) {
    if (knownUserProfiles.size >= MAX_KNOWN_USER_CACHE) {
      knownUserProfiles.delete(knownUserProfiles.keys().next().value);
    }
    knownUserProfiles.set(sub, { token: getDbVersionToken(), profile });
  }
  return cloneProfile(profile);
}

export function ensureUser(sub, userInfo = null) {
  if (!userInfo && typeof sub === 'string' && sub) {
    const cached = knownUserProfiles.get(sub);
    if (cached && cached.token === getDbVersionToken()) {
      return cloneProfile(cached.profile);
    }
  }
  const now = new Date().toISOString();
  withWriteTx(() => {
    const existing = db.prepare('SELECT sub FROM users WHERE sub = ?').get(sub);
    if (!existing) {
      const initEmail = typeof userInfo?.email === 'string' ? userInfo.email.trim() : '';
      db.prepare(
        `INSERT OR IGNORE INTO users (sub, provider, email, name, picture, created_at, last_login_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(
        sub,
        userInfo?.provider || 'google',
        initEmail,
        userInfo?.name || initEmail || 'User',
        sanitizeHttpsUrl(userInfo?.picture || '', 512),
        now,
        now
      );
    } else if (userInfo) {
      const hasEmail = Object.hasOwn(userInfo, 'email') && userInfo.email !== undefined;
      if (hasEmail) {
        const nextEmail = typeof userInfo.email === 'string' ? userInfo.email.trim() : '';
        db.prepare(
          `UPDATE users SET
             provider = COALESCE(NULLIF(?, ''), provider),
             email = ?,
             name = COALESCE(NULLIF(?, ''), name),
             picture = COALESCE(NULLIF(?, ''), picture),
             last_login_at = ?
           WHERE sub = ?`
        ).run(
          userInfo.provider || '',
          nextEmail,
          userInfo.name || '',
          sanitizeHttpsUrl(userInfo.picture || '', 512),
          now,
          sub
        );
      } else {
        db.prepare(
          `UPDATE users SET
             provider = COALESCE(NULLIF(?, ''), provider),
             name = COALESCE(NULLIF(?, ''), name),
             picture = COALESCE(NULLIF(?, ''), picture),
             last_login_at = ?
           WHERE sub = ?`
        ).run(
          userInfo.provider || '',
          userInfo.name || '',
          sanitizeHttpsUrl(userInfo.picture || '', 512),
          now,
          sub
        );
      }
    }
    const ep = emptyPortfolio();
    db.prepare(
      `INSERT OR IGNORE INTO user_portfolios (sub, as_of, cash, prices_updated_at, summary_json, sectors_json)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(sub, ep.asOf, ep.cash, ep.pricesUpdatedAt, JSON.stringify(ep.summary), JSON.stringify(ep.sectors));
    db.prepare(
      `INSERT OR IGNORE INTO user_state (sub, updated_at, custom_sls_json, notes_json, ipo_stubs_json, queue_json)
       VALUES (?, NULL, '{}', '{}', '[]', '[]')`
    ).run(sub);
  });
  const profile = readUserProfile(sub);
  if (profile && typeof sub === 'string' && sub) {
    if (knownUserProfiles.size >= MAX_KNOWN_USER_CACHE) {
      knownUserProfiles.delete(knownUserProfiles.keys().next().value);
    }
    knownUserProfiles.set(sub, { token: getDbVersionToken(), profile });
  }
  return cloneProfile(profile);
}

export function upsertUserBroker(sub, brokerId, rawPatch = {}) {
  const patch = rawPatch && typeof rawPatch === 'object' && !Array.isArray(rawPatch) ? rawPatch : {};
  return withWriteTx(() => {
    const existing = db.prepare('SELECT * FROM user_brokers WHERE sub = ? AND broker_id = ?').get(sub, brokerId);
    const cur = existing ? brokerRowToObj(existing) : emptyBrokerState(patch.label || brokerId);
    const next = { ...cur, ...patch };
    const nextCash = patch.cash !== undefined
      ? (() => { const n = safeOptNum(patch.cash); return n != null && n >= 0 ? n : 0; })()
      : (existing ? safeNum(existing.cash, 0) : 0);
    const nextUsdInr = patch.usdInr !== undefined
      ? (patch.usdInr == null ? null : (() => { const n = safeOptNum(patch.usdInr); return n != null && n > 0 ? n : null; })())
      : (existing ? safeOptNum(existing.usd_inr) : null);
    const nextHoldingsCount = Math.max(0, Math.round(safeNum(next.holdingsCount, 0)));
    const cleanLoginUrl = sanitizeHttpsUrl(next.loginUrl, 2048) || null;
    const nextUpdatedAt = typeof patch.updatedAt === 'string' && patch.updatedAt.trim()
      ? patch.updatedAt.trim()
      : new Date().toISOString();
    db.prepare(
      `INSERT INTO user_brokers
         (sub, broker_id, label, connected, status, method, user_id, user_name, file_name,
          cash, usd_inr, holdings_count, login_url, error, conversation_id,
          last_synced_at, sync_requested_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(sub, broker_id) DO UPDATE SET
         label = excluded.label,
         connected = excluded.connected,
         status = excluded.status,
         method = excluded.method,
         user_id = excluded.user_id,
         user_name = excluded.user_name,
         file_name = excluded.file_name,
         cash = excluded.cash,
         usd_inr = excluded.usd_inr,
         holdings_count = excluded.holdings_count,
         login_url = excluded.login_url,
         error = excluded.error,
         conversation_id = excluded.conversation_id,
         last_synced_at = excluded.last_synced_at,
         sync_requested_at = excluded.sync_requested_at,
         updated_at = excluded.updated_at`
    ).run(
      sub,
      brokerId,
      next.label || brokerId,
      next.connected ? 1 : 0,
      next.status || 'disconnected',
      next.method || null,
      next.userId || null,
      next.userName || null,
      next.fileName || null,
      nextCash,
      nextUsdInr,
      nextHoldingsCount,
      cleanLoginUrl,
      next.error || null,
      next.conversationId || null,
      next.lastSyncedAt || null,
      next.syncRequestedAt || null,
      nextUpdatedAt
    );
    return { ...next, cash: nextCash, usdInr: nextUsdInr, holdingsCount: nextHoldingsCount, loginUrl: cleanLoginUrl, updatedAt: nextUpdatedAt };
  });
}

export function setUserPricesStatus(sub, statusObj) {
  db.prepare('UPDATE users SET prices_status_json = ? WHERE sub = ?').run(JSON.stringify(statusObj), sub);
}


export function listAllUsers() {
  const users = db
    .prepare(
      `SELECT sub, provider, email, name, picture, created_at, last_login_at, settings_json
       FROM users
       ORDER BY COALESCE(created_at, last_login_at, '') DESC`
    )
    .all();

  const hStats = new Map();
  for (const r of db
    .prepare(
      `SELECT sub,
              COUNT(*) AS cnt,
              SUM(CASE WHEN market = 'US' OR UPPER(COALESCE(exch, '')) IN ('NASDAQ','NYSE','AMEX','ARCA','BATS','OTC','NMS','NYQ','US') THEN 1 ELSE 0 END) AS us_cnt,
              SUM(CASE WHEN market = 'US' OR UPPER(COALESCE(exch, '')) IN ('NASDAQ','NYSE','AMEX','ARCA','BATS','OTC','NMS','NYQ','US') THEN 0 ELSE 1 END) AS in_cnt,
              SUM(COALESCE(cur, 0)) AS total_cur
       FROM holdings
       GROUP BY sub`
    )
    .all()) {
    hStats.set(r.sub, r);
  }

  const bMap = new Map();
  for (const r of db
    .prepare(`SELECT sub, broker_id FROM user_brokers WHERE connected = 1`)
    .all()) {
    const arr = bMap.get(r.sub) || [];
    arr.push(r.broker_id);
    bMap.set(r.sub, arr);
  }

  const wlMap = new Map();
  for (const r of db
    .prepare(`SELECT sub, COUNT(*) AS cnt FROM watchlist_items GROUP BY sub`)
    .all()) {
    wlMap.set(r.sub, Number(r.cnt || 0));
  }

  return users.map((u) => {
    const hs = hStats.get(u.sub);
    const settings = parseJsonSafe(u.settings_json, {});
    return {
      sub: u.sub,
      provider: u.provider || 'google',
      email: u.email || '',
      name: u.name || u.email || u.sub,
      picture: sanitizeHttpsUrl(u.picture || '', 512),
      createdAt: u.created_at || null,
      lastLoginAt: u.last_login_at || null,
      holdingsCount: Number(hs?.cnt || 0),
      inCount: Number(hs?.in_cnt || 0),
      usCount: Number(hs?.us_cnt || 0),
      totalCurrentInr: Number(hs?.total_cur || 0),
      connectedBrokers: bMap.get(u.sub) || [],
      watchlistCount: wlMap.get(u.sub) || 0,
      onboardingCompleted: Boolean(settings.onboardingCompleted),
    };
  });
}

export function getAdminStats(usersList) {
  const now = Date.now();
  const dayMs = 86400_000;
  let active24h = 0;
  let active7d = 0;
  let new7d = 0;
  let totalHoldings = 0;
  let totalBrokers = 0;
  let usersWithHoldings = 0;
  for (const u of usersList) {
    if (u.lastLoginAt && now - Date.parse(u.lastLoginAt) <= dayMs) active24h += 1;
    if (u.lastLoginAt && now - Date.parse(u.lastLoginAt) <= 7 * dayMs) active7d += 1;
    if (u.createdAt && now - Date.parse(u.createdAt) <= 7 * dayMs) new7d += 1;
    totalHoldings += u.holdingsCount;
    totalBrokers += u.connectedBrokers.length;
    if (u.holdingsCount > 0) usersWithHoldings += 1;
  }
  const iposCount = Number(db.prepare('SELECT COUNT(*) AS c FROM ipos').get()?.c || 0);
  const caCount = Number(db.prepare('SELECT COUNT(*) AS c FROM corporate_actions').get()?.c || 0);
  let dbBytes = 0;
  try { dbBytes = fs.statSync(DB_PATH).size; } catch {}
  return {
    totalUsers: usersList.length,
    usersWithHoldings,
    active24h,
    active7d,
    new7d,
    totalHoldings,
    totalBrokers,
    iposCount,
    caCount,
    dbBytes,
  };
}

const REVOCATION_KEY_PREFIX = 'session_revoked_at:';
let revocationCache = { token: '', map: new Map() };

export function getUserSessionRevokedAt(sub) {
  if (!sub || typeof sub !== 'string') return 0;
  const tok = getDbVersionToken();
  if (revocationCache.token !== tok) {
    revocationCache = { token: tok, map: new Map() };
  }
  if (revocationCache.map.has(sub)) return revocationCache.map.get(sub);
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(`${REVOCATION_KEY_PREFIX}${sub}`);
  const parsed = row && row.value != null ? Number(row.value) : 0;
  const ts = Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  if (revocationCache.map.size > 2000) revocationCache.map.clear();
  revocationCache.map.set(sub, ts);
  return ts;
}

export function revokeUserSessions(sub, atMs) {
  if (!sub || typeof sub !== 'string') return 0;
  const explicitNum = safeOptNum(atMs);
  const explicit = explicitNum != null && explicitNum > 0;
  const ts = withWriteTx(() => {
    const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(`${REVOCATION_KEY_PREFIX}${sub}`);
    const parsed = row && row.value != null ? Number(row.value) : 0;
    const cur = Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
    const candidate = explicit ? Math.floor(explicitNum) : Date.now();
    const nextTs = explicit ? Math.max(candidate, cur) : Math.max(candidate, cur > 0 ? cur + 1 : candidate);
    db.prepare(
      'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
    ).run(`${REVOCATION_KEY_PREFIX}${sub}`, String(nextTs));
    return nextTs;
  });
  revocationCache = { token: getDbVersionToken(), map: new Map([[sub, ts]]) };
  return ts;
}

export function deleteUserAccount(targetSub) {
  if (!targetSub || typeof targetSub !== 'string') return false;
  const deleted = withWriteTx(() => {
    db.prepare('DELETE FROM holdings WHERE sub = ?').run(targetSub);
    db.prepare('DELETE FROM broker_holdings WHERE sub = ?').run(targetSub);
    db.prepare('DELETE FROM user_charts WHERE sub = ?').run(targetSub);
    db.prepare('DELETE FROM user_portfolios WHERE sub = ?').run(targetSub);
    db.prepare('DELETE FROM user_brokers WHERE sub = ?').run(targetSub);
    db.prepare('DELETE FROM user_state WHERE sub = ?').run(targetSub);
    db.prepare('DELETE FROM watchlist_items WHERE sub = ?').run(targetSub);
    db.prepare('DELETE FROM portfolio_snapshots WHERE sub = ?').run(targetSub);
    db.prepare('DELETE FROM user_alerts WHERE sub = ?').run(targetSub);
    db.prepare('DELETE FROM trade_journal WHERE sub = ?').run(targetSub);
    db.prepare('DELETE FROM earnings_notes WHERE sub = ?').run(targetSub);
    db.prepare('DELETE FROM other_assets WHERE sub = ?').run(targetSub);
    db.prepare('DELETE FROM saved_views WHERE sub = ?').run(targetSub);
    db.prepare('DELETE FROM tax_lots WHERE sub = ?').run(targetSub);
    db.prepare('DELETE FROM trailing_stops WHERE sub = ?').run(targetSub);
    db.prepare('DELETE FROM rebalance_targets WHERE sub = ?').run(targetSub);
    db.prepare('DELETE FROM closed_trades WHERE sub = ?').run(targetSub);
    db.prepare('DELETE FROM cashflows WHERE sub = ?').run(targetSub);
    db.prepare('DELETE FROM financial_goals WHERE sub = ?').run(targetSub);
    db.prepare('DELETE FROM sips WHERE sub = ?').run(targetSub);
    db.prepare('DELETE FROM family_members WHERE sub = ?').run(targetSub);
    db.prepare('DELETE FROM news_items WHERE sub = ?').run(targetSub);
    db.prepare('DELETE FROM insider_deals WHERE sub = ?').run(targetSub);
    db.prepare('DELETE FROM notification_channels WHERE sub = ?').run(targetSub);
    db.prepare('DELETE FROM shared_snapshots WHERE sub = ?').run(targetSub);
    db.prepare('DELETE FROM user_schedules WHERE sub = ?').run(targetSub);
    db.prepare('DELETE FROM paper_trades WHERE sub = ?').run(targetSub);
    db.prepare('DELETE FROM paper_portfolios WHERE sub = ?').run(targetSub);
    db.prepare('DELETE FROM filing_notes WHERE sub = ?').run(targetSub);
    db.prepare('DELETE FROM conviction_checklists WHERE sub = ?').run(targetSub);
    db.prepare('DELETE FROM intraday_trade_book WHERE sub = ?').run(targetSub);
    db.prepare('DELETE FROM meta WHERE key = ?').run(`intraday_tb_cleared:${targetSub}`);
    const res = db.prepare('DELETE FROM users WHERE sub = ?').run(targetSub);
    if (res.changes > 0) revokeUserSessions(targetSub);
    return res.changes > 0;
  });
  knownUserProfiles.delete(targetSub);
  return deleted;
}

