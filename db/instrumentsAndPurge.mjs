import { db, emptyPortfolio, getDbVersionToken, withWriteTx } from './connection.mjs';
import { cleanSym } from './helpers.mjs';
import { reconcileUserChartsForSub } from './portfolio.mjs';
import { optNum } from '../src/utils/safePrimitives.js';
import { US_EXCHANGES } from '../src/utils/format.js';

const INDIAN_EXCH_ALLOWLIST = new Set(['', 'NSE', 'BSE', 'NSE / BSE']);
let instCache = { token: '', base: null, withUs: null, tokenMaps: new Map() };

function getInstrumentIndex(includeUs) {
  const token = getDbVersionToken();
  if (instCache.token !== token) {
    instCache = { token, base: null, withUs: null, tokenMaps: new Map() };
  }
  if (!instCache.base) {
    const rows = db
      .prepare('SELECT sym, name, exch, token, sym_u, name_u, clean FROM instruments')
      .all();
    instCache.base = rows.map((it) => ({
      sym: String(it.sym || ''),
      name: String(it.name || ''),
      exch: String(it.exch || 'NSE'),
      token: Number(it.token || 0),
      sym_u: String(it.sym_u || ''),
      name_u: String(it.name_u || ''),
      clean: Boolean(it.clean),
    }));
  }
  if (!includeUs) return instCache.base;
  if (!instCache.withUs) {
    const merged = instCache.base.slice();
    const seenExchSym = new Set(merged.map((it) => `${it.exch.toUpperCase()}:${it.sym_u}`));
    const appendRows = (rows, defaultExch) => {
      for (const r of rows) {
        const symStr = String(r.sym || '');
        if (!symStr) continue;
        const exchStr = String(r.exch || defaultExch).toUpperCase();
        const symU = symStr.toUpperCase();
        const key = `${exchStr}:${symU}`;
        if (seenExchSym.has(key)) continue;
        seenExchSym.add(key);
        const nameStr = String(r.name || symStr);
        merged.push({
          sym: symStr,
          name: nameStr,
          exch: exchStr,
          token: 0,
          sym_u: symU,
          name_u: nameStr.toUpperCase(),
          clean: true,
        });
      }
    };
    appendRows(db.prepare('SELECT sym, name, exch FROM us_index_stocks').all(), 'NASDAQ');
    appendRows(db.prepare('SELECT sym, name, exch FROM index_stocks').all(), 'NSE');
    instCache.withUs = merged;
  }
  return instCache.withUs;
}

export function getInstrumentTokenMap(exch = 'NSE') {
  const targetExch = String(exch || 'NSE').trim().toUpperCase();
  const token = getDbVersionToken();
  if (instCache.token !== token) {
    instCache = { token, base: null, withUs: null, tokenMaps: new Map() };
  }
  const cached = instCache.tokenMaps.get(targetExch);
  if (cached) return new Map(cached);
  const rows = db
    .prepare('SELECT sym, token FROM instruments WHERE exch = ? AND token > 0')
    .all(targetExch);
  const map = new Map();
  for (const r of rows) {
    const s = String(r.sym || '').trim().toUpperCase();
    const tok = Number(r.token || 0);
    if (s && Number.isInteger(tok) && tok > 0) map.set(s, tok);
  }
  instCache.tokenMaps.set(targetExch, map);
  return new Map(map);
}

/**
 * Atomically upsert NSE/BSE instrument tokens from official Zerodha Kite Connect /instruments/{exch}.
 */
export function upsertInstrumentsBatch(rows = []) {
  if (!Array.isArray(rows) || !rows.length) return { upserted: 0 };
  const clean = [];
  for (const r of rows) {
    const sym = String(r?.sym || '').trim().toUpperCase();
    const exch = String(r?.exch || '').trim().toUpperCase();
    const tok = Math.trunc(optNum(r?.token) ?? 0);
    if (!sym || sym.length > 40 || (exch !== 'NSE' && exch !== 'BSE') || !Number.isInteger(tok) || tok <= 0) continue;
    const name = String(r?.name || sym).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 160) || sym;
    const cleanFlag = r?.clean === false ? 0 : 1;
    clean.push({ sym, exch, name, token: tok, sym_u: sym, name_u: name.toUpperCase(), clean: cleanFlag });
  }
  if (!clean.length) return { upserted: 0 };
  withWriteTx(() => {
    const stmt = db.prepare(`
      INSERT INTO instruments (sym, exch, name, token, sym_u, name_u, clean)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(exch, sym) DO UPDATE SET
        name = CASE WHEN excluded.name != '' THEN excluded.name ELSE instruments.name END,
        token = excluded.token,
        sym_u = excluded.sym_u,
        name_u = excluded.name_u,
        clean = excluded.clean
    `);
    for (const r of clean) {
      stmt.run(r.sym, r.exch, r.name, r.token, r.sym_u, r.name_u, r.clean);
    }
  });
  instCache = { token: '', base: null, withUs: null, tokenMaps: new Map() };
  return { upserted: clean.length };
}

/**
 * List distinct Indian (NSE/BSE) holdings + ready watchlist symbols for Kite Connect daily candle prefetch.
 */
export function listIndianPortfolioTargets(userSub = '', maxSymbols = 200) {
  if (userSub != null && typeof userSub !== 'string') return [];
  const rawCap = optNum(maxSymbols);
  const cap = rawCap != null && rawCap >= 1 ? Math.min(600, Math.floor(rawCap)) : 200;
  const cleanSub = typeof userSub === 'string' ? userSub.trim() : '';
  const hRows = cleanSub
    ? db.prepare('SELECT sym, exch, market FROM holdings WHERE sub = ? ORDER BY sym ASC').all(cleanSub)
    : db.prepare('SELECT sym, exch, market FROM holdings ORDER BY sym ASC').all();
  const wRows = cleanSub
    ? db.prepare("SELECT sym, exch, market FROM watchlist_items WHERE sub = ? AND status = 'ready' ORDER BY sym ASC").all(cleanSub)
    : db.prepare("SELECT sym, exch, market FROM watchlist_items WHERE status = 'ready' ORDER BY sym ASC").all();

  const seenBare = new Set();
  const out = [];
  const pushRow = (r) => {
    if (out.length >= cap) return;
    const rawSym = cleanSym(r?.sym);
    if (!rawSym || rawSym.endsWith('.US')) return;
    const sym = rawSym.replace(/\.(?:IN|NS|BO)$/i, '');
    if (!sym) return;
    const bare = sym.endsWith('-BE') ? sym.slice(0, -3) : sym;
    if (seenBare.has(bare)) return;
    const exch = String(r?.exch || '').trim().toUpperCase();
    const mkt = String(r?.market || '').trim().toUpperCase();
    if (mkt && mkt !== 'IN') return;
    if (US_EXCHANGES.has(exch) || !INDIAN_EXCH_ALLOWLIST.has(exch)) return;
    seenBare.add(bare);
    out.push({ sym, exch: exch === 'BSE' ? 'BSE' : 'NSE' });
  };
  for (const r of hRows) pushRow(r);
  for (const r of wRows) pushRow(r);
  return out;
}

export function searchInstruments(qRaw, limit = 10, { includeUs = false } = {}) {
  const q = String(qRaw || '').trim().slice(0, 80).toUpperCase();
  if (!q) return [];
  const rawLim = optNum(limit);
  const safeLimit = rawLim != null && rawLim >= 1 ? Math.min(100, Math.floor(rawLim)) : 10;
  const words = q.split(/\s+/).map((w) => w.replace(/[%_]/g, '')).filter(Boolean).slice(0, 6);
  const cleanFirst = words[0] || '';
  if (!cleanFirst) return [];

  const pool = getInstrumentIndex(includeUs);
  const qHasEtf = q.includes('ETF');
  const qHasGold = q.includes('GOLD');
  const multiWord = words.length > 1;
  const scored = [];

  for (let i = 0; i < pool.length; i += 1) {
    const it = pool[i];
    const symU = it.sym_u;
    const nameU = it.name_u;
    if (!it.sym) continue;
    if (!symU.includes(cleanFirst) && !nameU.includes(cleanFirst)) continue;
    let rank = -1;
    if (symU === q) rank = 0;
    else if (symU.startsWith(q)) rank = 10;
    else if (nameU.startsWith(q)) rank = 20;
    else if (!multiWord || words.every((w) => symU.includes(w) || nameU.includes(w))) rank = 30;
    if (rank < 0) continue;
    if (it.exch === 'BSE') rank += 3;
    if (!it.clean) rank += 2;
    if (!qHasEtf && (nameU.includes('ETF') || symU.endsWith('ETF') || symU.endsWith('BEES'))) rank += 4;
    if (!qHasGold && nameU.includes('GOLD')) rank += 1;
    rank += Math.min(2, it.name.length / 40);
    scored.push({ rank, sym: it.sym, name: it.name, exch: it.exch, token: it.token });
  }
  scored.sort((a, b) => a.rank - b.rank || a.sym.length - b.sym.length || a.sym.localeCompare(b.sym));
  return scored.slice(0, safeLimit).map(({ sym, name, exch, token }) => ({ sym, name, exch, token }));
}

export function getDataStats(sub) {
  const count = (sql, ...args) => Number(db.prepare(sql).get(...args)?.c || 0);
  const brokers = db
    .prepare('SELECT broker_id, label, connected, method, status, holdings_count FROM user_brokers WHERE sub = ? ORDER BY broker_id')
    .all(sub)
    .map((r) => ({
      id: r.broker_id,
      label: r.label || r.broker_id,
      connected: Boolean(r.connected),
      method: r.method || null,
      status: r.status || 'disconnected',
      holdingsCount: Number(r.holdings_count || 0),
    }));
  return {
    holdings: count('SELECT COUNT(*) AS c FROM holdings WHERE sub = ?', sub),
    brokerHoldings: count('SELECT COUNT(*) AS c FROM broker_holdings WHERE sub = ?', sub),
    charts: count('SELECT COUNT(*) AS c FROM user_charts WHERE sub = ?', sub),
    watchlist: count('SELECT COUNT(*) AS c FROM watchlist_items WHERE sub = ?', sub),
    enrichmentCache: count('SELECT COUNT(*) AS c FROM enrichment_cache'),
    corporateActions: count('SELECT COUNT(*) AS c FROM corporate_actions'),
    brokers,
  };
}

export function purgeAllData(sub, opts = {}) {
  const allowGlobal = opts.allowGlobal === true;
  const clearCache = allowGlobal && Boolean(opts.clearCache);
  const clearCorporateActions = allowGlobal && Boolean(opts.clearCorporateActions);
  const clearWatchlist = Boolean(opts.clearWatchlist);
  const clearState = Boolean(opts.clearState);
  if (!sub || typeof sub !== 'string') {
    return { holdings: 0, brokerHoldings: 0, charts: 0, enrichmentCache: 0, corporateActions: 0, watchlist: 0, stateCleared: false };
  }
  const userRow = db.prepare('SELECT sub FROM users WHERE sub = ?').get(sub);
  if (!userRow) {
    return { holdings: 0, brokerHoldings: 0, charts: 0, enrichmentCache: 0, corporateActions: 0, watchlist: 0, stateCleared: false };
  }
  const now = new Date().toISOString();
  const ep = emptyPortfolio();

  return withWriteTx(() => {
    const prevHeldRows = clearWatchlist
      ? []
      : db.prepare('SELECT sym, market, exch FROM holdings WHERE sub = ?').all(sub);
    const delHoldings = db.prepare('DELETE FROM holdings WHERE sub = ?').run(sub).changes;
    const delBrokerHoldings = db.prepare('DELETE FROM broker_holdings WHERE sub = ?').run(sub).changes;

    let delWl = 0;
    let delCharts = 0;
    if (clearWatchlist) {
      delWl = db.prepare('DELETE FROM watchlist_items WHERE sub = ?').run(sub).changes;
      delCharts = db.prepare('DELETE FROM user_charts WHERE sub = ?').run(sub).changes;
    } else {
      // Market-aware retention: keep only charts belonging to remaining watchlist items,
      // deleting deleted-holding charts (including opposite-market or untagged bare charts) and reconciling suffixes.
      const prevHeldBareMkt = new Map();
      for (const h of prevHeldRows) {
        const hs = String(h.sym || '').trim().toUpperCase();
        if (!hs || /\.(?:US|IN)$/i.test(hs)) continue;
        const hMkt = (h.market === 'US' || US_EXCHANGES.has(String(h.exch || '').toUpperCase())) ? 'US' : 'IN';
        prevHeldBareMkt.set(hs, hMkt);
      }
      const wlRows = db.prepare('SELECT sym, market, exch FROM watchlist_items WHERE sub = ?').all(sub);
      const wlMarketsByBare = new Map();
      for (const w of wlRows) {
        const s = String(w.sym || '').trim().toUpperCase();
        if (!s) continue;
        const bare = s.replace(/\.(?:US|IN|NS|BO)$/i, '');
        const mkt = /\.US$/i.test(s)
          ? 'US'
          : (/\.(?:IN|NS|BO)$/i.test(s) ? 'IN' : ((w.market === 'US' || US_EXCHANGES.has(String(w.exch || '').trim().toUpperCase())) ? 'US' : 'IN'));
        if (!wlMarketsByBare.has(bare)) wlMarketsByBare.set(bare, new Set());
        wlMarketsByBare.get(bare).add(mkt);
      }
      const chartRows = db.prepare('SELECT sym, market FROM user_charts WHERE sub = ?').all(sub);
      const delChartStmt = db.prepare('DELETE FROM user_charts WHERE sub = ? AND sym = ?');
      for (const cr of chartRows) {
        const symU = String(cr.sym || '').trim().toUpperCase();
        const isUsSuf = /\.US$/i.test(symU);
        const isInSuf = /\.(?:IN|NS|BO)$/i.test(symU);
        const bare = symU.replace(/\.(?:US|IN|NS|BO)$/i, '');
        const watchedMkts = wlMarketsByBare.get(bare);
        let keep = false;
        if (watchedMkts) {
          if (isUsSuf) {
            keep = watchedMkts.has('US') && cr.market !== 'IN';
          } else if (isInSuf) {
            keep = watchedMkts.has('IN') && cr.market !== 'US';
          } else if (cr.market === 'US' || cr.market === 'IN') {
            keep = watchedMkts.has(cr.market);
          } else {
            // Legacy untagged bare chart: only keep if a deleted holding did not own it for an unwatched market
            const prevOwner = prevHeldBareMkt.get(bare);
            keep = prevOwner ? watchedMkts.has(prevOwner) : true;
          }
        }
        if (!keep) {
          delCharts += Number(delChartStmt.run(sub, cr.sym).changes || 0);
        }
      }
      reconcileUserChartsForSub(sub);
    }

    db.prepare(
      `INSERT INTO user_portfolios (sub, as_of, cash, prices_updated_at, summary_json, sectors_json)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(sub) DO UPDATE SET
         as_of = excluded.as_of,
         cash = excluded.cash,
         prices_updated_at = NULL,
         summary_json = excluded.summary_json,
         sectors_json = excluded.sectors_json`
    ).run(sub, ep.asOf, 0, null, JSON.stringify(ep.summary), JSON.stringify(ep.sectors));

    db.prepare(
      `UPDATE user_brokers
       SET connected = 0,
           status = 'disconnected',
           method = NULL,
           user_id = NULL,
           user_name = NULL,
           file_name = NULL,
           cash = 0,
           usd_inr = NULL,
           holdings_count = 0,
           login_url = NULL,
           error = NULL,
           conversation_id = NULL,
           last_synced_at = NULL,
           sync_requested_at = NULL,
           updated_at = ?
       WHERE sub = ?`
    ).run(now, sub);

    db.prepare('UPDATE users SET prices_status_json = ? WHERE sub = ?').run(
      JSON.stringify({ state: 'idle', updatedAt: null, error: null }),
      sub
    );

    let delCache = 0;
    if (clearCache) {
      delCache = db.prepare('DELETE FROM enrichment_cache').run().changes;
    }

    let delCa = 0;
    if (clearCorporateActions) {
      delCa = db.prepare('DELETE FROM corporate_actions').run().changes;
      db.prepare("DELETE FROM meta WHERE key IN ('corporate_actions_updated_at', 'corporate_actions_source')").run();
    }

    if (clearState) {
      db.prepare(
        `INSERT INTO user_state (sub, updated_at, custom_sls_json, notes_json, ipo_stubs_json, queue_json)
         VALUES (?, ?, '{}', '{}', '[]', '[]')
         ON CONFLICT(sub) DO UPDATE SET
           updated_at = excluded.updated_at,
           custom_sls_json = '{}',
           notes_json = '{}',
           ipo_stubs_json = '[]',
           queue_json = '[]'`
      ).run(sub, now);
    }

    return {
      holdings: Number(delHoldings),
      brokerHoldings: Number(delBrokerHoldings),
      charts: Number(delCharts),
      enrichmentCache: Number(delCache),
      corporateActions: Number(delCa),
      watchlist: Number(delWl),
      stateCleared: clearState,
    };
  });
}
