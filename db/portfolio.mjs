import {
  db,
  emptyPortfolio,
  holdingRowToObj,
  parseJsonSafe,
  withWriteTx,
} from './connection.mjs';
import { getCanonicalInstrumentMapRef, hydrateWithCanonical } from './canonical.mjs';
import { cleanSym, isStrictIsoDate, parseMarketSymbol, safeFxRate, stripUnsafeKeys, UNSAFE_OBJ_KEYS } from './helpers.mjs';
import { getUsdInrMeta } from './market.mjs';
import { optNum } from '../src/utils/safePrimitives.js';
import { US_EXCHANGES } from '../src/utils/format.js';
export { getDataStats, getInstrumentTokenMap, listIndianPortfolioTargets, purgeAllData, searchInstruments } from './instrumentsAndPurge.mjs';
export { revalueAllPortfoliosForFx } from './portfolioFx.mjs';

const STATE_STRIP_OPTS = { maxDepth: 6, maxArr: 200, maxKeys: 120 };
const QUEUE_EXCH_ALLOWLIST = new Set(['NSE', 'BSE', 'NASDAQ', 'NYSE', 'AMEX', 'ARCA', 'BATS', 'US']);
const QUEUE_EXCH_ALIASES = { NMS: 'NASDAQ', NYQ: 'NYSE', OTC: 'US' };
const QUEUE_STATUS_ALLOWLIST = new Set(['queued', 'ready', 'done']);
const MAX_QUEUE_ITEM_BYTES = 4 * 1024;
const MAX_QUEUE_TOTAL_BYTES = 256 * 1024;
const WL_EXCH_ALLOWLIST = new Set(['NSE', 'BSE', 'NASDAQ', 'NYSE', 'AMEX', 'ARCA', 'BATS', 'US', 'OTC', 'NMS', 'NYQ']);
const WL_STATUS_ALLOWLIST = new Set(['pending_fetch', 'fetching', 'ready']);
const ISO_TS_RE = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

function cleanInlineStr(raw, maxLen) {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, maxLen);
}

function cleanIsoTs(raw, fallback = null) {
  if (typeof raw !== 'string') return fallback;
  const s = raw.trim();
  if (!s || s.length > 40 || !ISO_TS_RE.test(s)) return fallback;
  if (!isStrictIsoDate(s.slice(0, 10))) return fallback;
  const ms = Date.parse(s);
  return Number.isFinite(ms) ? s : fallback;
}

function boundedOptNum(raw, min, max) {
  const n = optNum(raw);
  return n != null && n >= min && n <= max ? n : null;
}

function normalizeQueueExch(raw) {
  if (typeof raw !== 'string') return 'NSE';
  const up = raw.trim().toUpperCase();
  if (QUEUE_EXCH_ALLOWLIST.has(up)) return up;
  if (Object.hasOwn(QUEUE_EXCH_ALIASES, up)) return QUEUE_EXCH_ALIASES[up];
  return 'NSE';
}

function sanitizeQueueItem(raw, updatedAt) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const hasRawSym = raw.sym !== undefined && raw.sym !== null && raw.sym !== '';
  const sym = hasRawSym ? (typeof raw.sym === 'string' ? cleanSym(raw.sym) : '') : '';
  if (hasRawSym && !sym) return null;
  const id = typeof raw.id === 'string'
    ? cleanInlineStr(raw.id, 80)
    : (typeof raw.id === 'number' && Number.isFinite(raw.id) ? String(raw.id) : '');
  if (!sym && !id) return null;

  const exch = normalizeQueueExch(raw.exch);
  const status = typeof raw.status === 'string' && QUEUE_STATUS_ALLOWLIST.has(raw.status)
    ? raw.status
    : 'queued';
  const action = cleanInlineStr(raw.action, 80);
  const note = cleanInlineStr(raw.note, 300);
  const reason = cleanInlineStr(raw.reason, 300);
  const createdAt = cleanIsoTs(raw.createdAt, updatedAt);

  const qty = boundedOptNum(raw.qty, 0, 1e9);
  const triggerPrice = boundedOptNum(raw.triggerPrice, 0, 1e9);
  const limitPrice = boundedOptNum(raw.limitPrice, 0, 1e9);
  const price = boundedOptNum(raw.price, 0, 1e9);
  const estProceeds = boundedOptNum(raw.estProceeds, -1e12, 1e12);
  const estPnl = boundedOptNum(raw.estPnl, -1e12, 1e12);
  const token = boundedOptNum(raw.token, 0, 1e12);

  const entry = {
    id,
    sym,
    exch,
    action,
    qty,
    triggerPrice,
    limitPrice,
    estProceeds,
    estPnl,
    note,
    status,
    createdAt,
  };
  if (reason) entry.reason = reason;
  if (price != null) entry.price = price;
  if (token != null) entry.token = Math.floor(token);
  if (raw.market === 'US' || US_EXCHANGES.has(exch)) entry.market = 'US';
  else if (raw.market === 'IN') entry.market = 'IN';

  const bytes = Buffer.byteLength(JSON.stringify(entry), 'utf8');
  if (bytes > MAX_QUEUE_ITEM_BYTES) return null;
  return { entry, bytes };
}

function sanitizeFlatPrimObj(raw, maxKeys, maxStrLen) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out = Object.create(null);
  let count = 0;
  for (const [k, v] of Object.entries(raw)) {
    if (count >= maxKeys) break;
    const key = cleanInlineStr(k, 60);
    if (!key || UNSAFE_OBJ_KEYS.has(k) || UNSAFE_OBJ_KEYS.has(key)) continue;
    if (v === null) {
      out[key] = null;
      count += 1;
    } else if (typeof v === 'boolean') {
      out[key] = v;
      count += 1;
    } else if (typeof v === 'number') {
      if (Number.isFinite(v)) {
        out[key] = v;
        count += 1;
      }
    } else if (typeof v === 'string') {
      out[key] = cleanInlineStr(v, maxStrLen);
      count += 1;
    }
  }
  return { ...out };
}

function sanitizeFundamentalsObj(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const out = sanitizeFlatPrimObj(raw, 40, 240);
  if (raw._typed && typeof raw._typed === 'object' && !Array.isArray(raw._typed)) {
    const typedOut = Object.create(null);
    let tCount = 0;
    for (const [k, v] of Object.entries(raw._typed)) {
      if (tCount >= 30) break;
      const key = cleanInlineStr(k, 40);
      if (!key || UNSAFE_OBJ_KEYS.has(k) || UNSAFE_OBJ_KEYS.has(key)) continue;
      if (key === 'flags' && Array.isArray(v)) {
        typedOut.flags = v
          .filter((f) => typeof f === 'string')
          .map((f) => cleanInlineStr(f, 40))
          .filter(Boolean)
          .slice(0, 20);
        tCount += 1;
      } else if (typeof v === 'string') {
        typedOut[key] = cleanInlineStr(v, 40);
        tCount += 1;
      } else if (v && typeof v === 'object' && !Array.isArray(v)) {
        const status = cleanInlineStr(typeof v.status === 'string' ? v.status : '', 32);
        const val = optNum(v.val);
        if (status) {
          typedOut[key] = { val, status };
          tCount += 1;
        }
      }
    }
    if (Object.keys(typedOut).length) {
      out._typed = { ...typedOut };
    }
  }
  return out;
}

function sanitizeTechObj(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const out = sanitizeFlatPrimObj(raw, 120, 80);
  if (raw.techSub && typeof raw.techSub === 'object' && !Array.isArray(raw.techSub)) {
    out.techSub = sanitizeFlatPrimObj(raw.techSub, 40, 40);
  }
  return out;
}

function sanitizeScoreBreakdown(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out = {};
  if (raw.fundamental && typeof raw.fundamental === 'object' && !Array.isArray(raw.fundamental)) {
    out.fundamental = sanitizeFlatPrimObj(raw.fundamental, 40, 60);
  }
  if (raw.technical && typeof raw.technical === 'object' && !Array.isArray(raw.technical)) {
    out.technical = sanitizeFlatPrimObj(raw.technical, 40, 60);
  }
  return Object.keys(out).length ? out : null;
}

function sanitizeWatchlistItem(it, updatedAt) {
  if (!it || typeof it !== 'object' || Array.isArray(it) || typeof it.sym !== 'string') return null;
  const rawExchUp = typeof it.exch === 'string' ? it.exch.trim().toUpperCase() : '';
  const parsed = parseMarketSymbol(it.sym, it.market, rawExchUp, { defaultMarket: 'IN' });
  if (!parsed.sym) return null;
  const isUs = parsed.market === 'US';
  const exchU = isUs
    ? (US_EXCHANGES.has(rawExchUp) && WL_EXCH_ALLOWLIST.has(rawExchUp) ? rawExchUp : 'NASDAQ')
    : (parsed.exchHint || (rawExchUp === 'BSE' ? 'BSE' : 'NSE'));
  const mkt = isUs ? 'US' : 'IN';
  const symU = parsed.sym;

  const stripped = stripUnsafeKeys(it, 0, STATE_STRIP_OPTS);
  if (!stripped || typeof stripped !== 'object' || Array.isArray(stripped)) return null;
  if (JSON.stringify(stripped).length > 32_768) return null;

  const status = typeof stripped.status === 'string' && WL_STATUS_ALLOWLIST.has(stripped.status)
    ? stripped.status
    : 'pending_fetch';
  const addedAt = cleanIsoTs(stripped.addedAt, updatedAt);
  const fetchedAt = cleanIsoTs(stripped.fetchedAt, null);

  const out = {
    sym: symU,
    market: mkt,
    exch: exchU,
    currency: mkt === 'US' ? 'USD' : 'INR',
    status,
    addedAt,
    fetchedAt,
  };

  if (stripped.token !== undefined) out.token = boundedOptNum(stripped.token, 0, 1e12);
  if (stripped.name !== undefined) out.name = cleanInlineStr(stripped.name, 120);
  if (stripped.sector !== undefined) out.sector = cleanInlineStr(stripped.sector, 80);
  if (stripped.tier !== undefined) out.tier = cleanInlineStr(stripped.tier, 16);
  if (stripped.ltp !== undefined) out.ltp = boundedOptNum(stripped.ltp, 0, 1e9);
  if (stripped.ltpUsd !== undefined) out.ltpUsd = boundedOptNum(stripped.ltpUsd, 0, 1e9);
  if (stripped.close !== undefined) out.close = boundedOptNum(stripped.close, 0, 1e9);
  if (stripped.closeUsd !== undefined) out.closeUsd = boundedOptNum(stripped.closeUsd, 0, 1e9);
  if (stripped.dayChg !== undefined) out.dayChg = boundedOptNum(stripped.dayChg, -1e9, 1e9);
  if (stripped.dayChgUsd !== undefined) out.dayChgUsd = boundedOptNum(stripped.dayChgUsd, -1e9, 1e9);
  if (stripped.dayPct !== undefined) out.dayPct = boundedOptNum(stripped.dayPct, -1000, 1000);
  if (stripped.mcapCr !== undefined) out.mcapCr = boundedOptNum(stripped.mcapCr, 0, 1e12);
  if (stripped.mcapUsd !== undefined) out.mcapUsd = boundedOptNum(stripped.mcapUsd, 0, 1e15);
  if (stripped.targetBuy !== undefined) {
    const tb = boundedOptNum(stripped.targetBuy, 0, 1e9);
    out.targetBuy = tb != null && tb > 0 ? tb : null;
  }
  if (stripped.note !== undefined) out.note = cleanInlineStr(stripped.note, 500);
  if (stripped.fundScore !== undefined) out.fundScore = boundedOptNum(stripped.fundScore, 0, 100);
  if (stripped.techScore !== undefined) out.techScore = boundedOptNum(stripped.techScore, 0, 100);
  if (stripped.score !== undefined) out.score = boundedOptNum(stripped.score, 0, 100);
  if (stripped.signal !== undefined) out.signal = cleanInlineStr(stripped.signal, 32) || null;
  if (stripped.signalReason !== undefined) out.signalReason = cleanInlineStr(stripped.signalReason, 240);
  if (stripped.conversationId !== undefined) out.conversationId = cleanInlineStr(stripped.conversationId, 80) || null;
  if (stripped.error !== undefined) out.error = cleanInlineStr(stripped.error, 200) || null;
  if (stripped.scoreBreakdown !== undefined) out.scoreBreakdown = sanitizeScoreBreakdown(stripped.scoreBreakdown);
  if (stripped.fundamentals && typeof stripped.fundamentals === 'object' && !Array.isArray(stripped.fundamentals)) {
    out.fundamentals = sanitizeFundamentalsObj(stripped.fundamentals);
  }
  if (stripped.tech && typeof stripped.tech === 'object' && !Array.isArray(stripped.tech)) {
    out.tech = sanitizeTechObj(stripped.tech);
  }
  if (Array.isArray(stripped.patterns)) {
    out.patterns = stripped.patterns
      .filter((p) => p && typeof p === 'object' && !Array.isArray(p))
      .slice(0, 20)
      .map((p) => sanitizeFlatPrimObj(p, 12, 80));
  }

  if (JSON.stringify(out).length > 32_768) return null;
  return out;
}

const asObj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const asArr = (v) => (Array.isArray(v) ? v : []);

export function getPortfolioMeta(sub) {
  const pr = db.prepare('SELECT as_of, cash, prices_updated_at, summary_json FROM user_portfolios WHERE sub = ?').get(sub);
  const fxMeta = getUsdInrMeta();
  if (!pr) {
    const ep = emptyPortfolio();
    if (fxMeta?.rate) {
      ep.summary.usdInr = fxMeta.rate;
      ep.summary.usdInrUpdatedAt = fxMeta.updatedAt;
      ep.summary.usdInrSource = fxMeta.source;
    }
    return { asOf: ep.asOf, cash: ep.cash, pricesUpdatedAt: ep.pricesUpdatedAt, summary: ep.summary };
  }
  const summary = asObj(parseJsonSafe(pr.summary_json, {}));
  if (fxMeta?.rate) {
    const curFx = optNum(summary.usdInr);
    if (curFx == null || curFx < 40 || curFx > 200) summary.usdInr = fxMeta.rate;
    if (!summary.usdInrUpdatedAt && fxMeta.updatedAt) summary.usdInrUpdatedAt = fxMeta.updatedAt;
    if (!summary.usdInrSource && fxMeta.source) summary.usdInrSource = fxMeta.source;
  }
  return {
    asOf: pr.as_of,
    cash: Number(pr.cash || 0),
    pricesUpdatedAt: pr.prices_updated_at || null,
    summary,
  };
}

export function getHoldingLightRows(sub) {
  const rows = db
    .prepare(
      `SELECT sym, market, exch, currency, name, sector, tier, is_psu, is_loser, is_stub,
              qty, avg, ltp, close, avg_usd, ltp_usd, inv, cur, pnl, pnl_pct, day_chg, day_pct, wt, score, signal
       FROM holdings
       WHERE sub = ?
       ORDER BY sym`
    )
    .all(sub);
  return rows.map((r) => ({
    sym: r.sym,
    market: r.market || 'IN',
    exch: r.exch || 'NSE',
    currency: r.currency || (r.market === 'US' ? 'USD' : 'INR'),
    name: r.name || r.sym,
    sector: r.sector || 'Other',
    tier: r.tier || 'B',
    isPsu: Boolean(r.is_psu),
    isLoser: Boolean(r.is_loser),
    isStub: Boolean(r.is_stub),
    qty: Number(r.qty || 0),
    avg: Number(r.avg || 0),
    ltp: Number(r.ltp || 0),
    close: Number(r.close || 0),
    avgUsd: r.avg_usd == null || r.avg_usd === '' || !Number.isFinite(Number(r.avg_usd)) ? null : Number(r.avg_usd),
    ltpUsd: r.ltp_usd == null || r.ltp_usd === '' || !Number.isFinite(Number(r.ltp_usd)) ? null : Number(r.ltp_usd),
    inv: Number(r.inv || 0),
    cur: Number(r.cur || 0),
    pnl: Number(r.pnl || 0),
    pnlPct: Number(r.pnl_pct || 0),
    dayChg: Number(r.day_chg || 0),
    dayPct: Number(r.day_pct || 0),
    wt: Number(r.wt || 0),
    score: r.score,
    signal: r.signal || 'Hold',
  }));
}

export function getWatchlistLightRows(sub) {
  const rows = db
    .prepare('SELECT sym, market, exch, status FROM watchlist_items WHERE sub = ? ORDER BY position ASC, added_at DESC')
    .all(sub);
  return rows.map((r) => ({
    sym: r.sym,
    market: r.market || 'IN',
    exch: r.exch || 'NSE',
    status: r.status || 'pending_fetch',
  }));
}

export function getPortfolio(sub) {
  const pr = db.prepare('SELECT * FROM user_portfolios WHERE sub = ?').get(sub);
  const fxMeta = getUsdInrMeta();
  if (!pr) {
    const ep = emptyPortfolio();
    if (fxMeta?.rate) {
      ep.summary.usdInr = fxMeta.rate;
      ep.summary.usdInrUpdatedAt = fxMeta.updatedAt;
      ep.summary.usdInrSource = fxMeta.source;
    }
    return ep;
  }
  const rows = db.prepare('SELECT * FROM holdings WHERE sub = ? ORDER BY sym').all(sub);
  const summary = asObj(parseJsonSafe(pr.summary_json, {}));
  if (fxMeta?.rate) {
    const curFx = optNum(summary.usdInr);
    if (curFx == null || curFx < 40 || curFx > 200) summary.usdInr = fxMeta.rate;
    if (!summary.usdInrUpdatedAt && fxMeta.updatedAt) summary.usdInrUpdatedAt = fxMeta.updatedAt;
    if (!summary.usdInrSource && fxMeta.source) summary.usdInrSource = fxMeta.source;
  }
  const cMap = getCanonicalInstrumentMapRef();
  const fx = safeFxRate(summary.usdInr, fxMeta?.rate ?? 86);
  return {
    asOf: pr.as_of,
    cash: Number(pr.cash || 0),
    pricesUpdatedAt: pr.prices_updated_at || null,
    summary,
    sectors: asArr(parseJsonSafe(pr.sectors_json, [])),
    holdings: rows.map((r) => hydrateWithCanonical(holdingRowToObj(r), { fxRate: fx, isHolding: true, map: cMap })),
  };
}

export function getLosers(sub) {
  const rows = db
    .prepare(
      `SELECT *
       FROM holdings
       WHERE sub = ? AND is_loser = 1
       ORDER BY pnl ASC`
    )
    .all(sub);
  const cMap = getCanonicalInstrumentMapRef();
  const fx = safeFxRate(getPortfolioMeta(sub).summary?.usdInr, 86);
  return rows.map((r) => {
    const h = hydrateWithCanonical(holdingRowToObj(r), { fxRate: fx, isHolding: true, map: cMap });
    const { tech, ...rest } = h;
    return {
      ...(tech || {}),
      ...rest,
      isEtf: h.tier === 'D',
    };
  });
}

export function getChartEntry(sub, sym) {
  const s = cleanSym(sym);
  if (!s) return { sym: '', market: '', series: [] };
  const r = db.prepare('SELECT sym, market, series_json FROM user_charts WHERE sub = ? AND sym = ?').get(sub, s);
  if (!r) return { sym: s, market: '', series: [] };
  return {
    sym: r.sym,
    market: r.market === 'US' || r.market === 'IN' ? r.market : '',
    series: asArr(parseJsonSafe(r.series_json, [])),
  };
}

export function getChart(sub, sym) {
  return getChartEntry(sub, sym).series;
}

export function getAllCharts(sub) {
  const rows = db.prepare('SELECT sym, market, series_json FROM user_charts WHERE sub = ?').all(sub);
  return rows.map((r) => ({
    sym: r.sym,
    market: r.market === 'US' || r.market === 'IN' ? r.market : '',
    series: asArr(parseJsonSafe(r.series_json, [])),
  }));
}

export function reconcileUserChartsForSub(sub) {
  const hRows = db.prepare('SELECT sym, market, exch FROM holdings WHERE sub = ?').all(sub);
  const wRows = db.prepare('SELECT sym, market, exch FROM watchlist_items WHERE sub = ?').all(sub);
  const heldIn = new Set();
  const heldUs = new Set();
  const heldBareUs = new Set();
  for (const h of hRows) {
    const sym = String(h.sym || '').toUpperCase();
    if (!sym) continue;
    const isUs = /\.US$/i.test(sym) ? true : (/\.(?:IN|NS|BO)$/i.test(sym) ? false : (h.market === 'US' || US_EXCHANGES.has(String(h.exch || '').trim().toUpperCase())));
    const bareH = sym.replace(/\.(?:US|IN|NS|BO)$/i, '');
    if (!bareH) continue;
    if (isUs) {
      heldUs.add(bareH);
      if (sym === bareH) heldBareUs.add(bareH);
    } else {
      heldIn.add(bareH);
    }
  }
  const wlIn = new Set();
  const wlUs = new Set();
  for (const w of wRows) {
    const sym = String(w.sym || '').toUpperCase();
    if (!sym) continue;
    const isUs = /\.US$/i.test(sym) ? true : (/\.(?:IN|NS|BO)$/i.test(sym) ? false : (w.market === 'US' || US_EXCHANGES.has(String(w.exch || '').trim().toUpperCase())));
    const bareW = sym.replace(/\.(?:US|IN|NS|BO)$/i, '');
    if (!bareW) continue;
    if (isUs) wlUs.add(bareW);
    else wlIn.add(bareW);
  }

  const cRows = db.prepare('SELECT sym, market, series_json FROM user_charts WHERE sub = ?').all(sub);
  const byBare = new Map();
  for (const r of cRows) {
    const sym = String(r.sym || '').toUpperCase();
    const bare = sym.replace(/\.(?:US|IN)$/i, '');
    if (!bare) continue;
    if (!byBare.has(bare)) byBare.set(bare, {});
    const bucket = byBare.get(bare);
    if (/\.US$/i.test(sym)) bucket.us = r;
    else if (/\.IN$/i.test(sym)) bucket.in = r;
    else bucket.bare = r;
  }

  const delStmt = db.prepare('DELETE FROM user_charts WHERE sub = ? AND sym = ?');
  const upsertStmt = db.prepare(
    `INSERT INTO user_charts (sub, sym, market, series_json) VALUES (?, ?, ?, ?)
     ON CONFLICT(sub, sym) DO UPDATE SET market = excluded.market, series_json = excluded.series_json`
  );

  for (const [bare, b] of byBare.entries()) {
    const hasIn = heldIn.has(bare) || wlIn.has(bare);
    const hasUs = heldUs.has(bare) || wlUs.has(bare);
    if (!hasIn && !hasUs) {
      if (b.bare) delStmt.run(sub, b.bare.sym);
      if (b.in) delStmt.run(sub, b.in.sym);
      if (b.us) delStmt.run(sub, b.us.sym);
    } else if (hasIn && !hasUs) {
      if (b.us) delStmt.run(sub, b.us.sym);
      if (b.in) {
        upsertStmt.run(sub, bare, 'IN', b.in.series_json);
        delStmt.run(sub, b.in.sym);
      } else if (b.bare && b.bare.market === 'US') {
        delStmt.run(sub, b.bare.sym);
      }
    } else if (hasUs && !hasIn) {
      if (b.in) delStmt.run(sub, b.in.sym);
      if (b.us) {
        upsertStmt.run(sub, bare, 'US', b.us.series_json);
        delStmt.run(sub, b.us.sym);
      } else if (b.bare && b.bare.market === 'IN') {
        delStmt.run(sub, b.bare.sym);
      }
    } else {
      // Both IN and US exist: relocate bare charts to match active holding owner & eliminate duplicate tagged shadows
      if (heldIn.has(bare)) {
        let bareOccupiedByIn = Boolean(b.bare && b.bare.market === 'IN');
        // Untagged bare chart alongside verified HAL.IN (and no HAL.US) belongs to US — relocate it before promoting HAL.IN
        if (b.bare && (b.bare.market === 'US' || (!b.bare.market && b.in && !b.us))) {
          if (!b.us) upsertStmt.run(sub, `${bare}.US`, 'US', b.bare.series_json);
          delStmt.run(sub, b.bare.sym);
          bareOccupiedByIn = false;
        }
        if (b.in) {
          if (!bareOccupiedByIn) {
            upsertStmt.run(sub, bare, 'IN', b.in.series_json);
            bareOccupiedByIn = true;
          }
          delStmt.run(sub, b.in.sym);
        }
        if (b.bare && !b.bare.market && b.us && !b.in) {
          upsertStmt.run(sub, bare, 'IN', b.bare.series_json);
        }
      } else if (heldBareUs.has(bare) || heldUs.has(bare)) {
        const promoteToBare = heldBareUs.has(bare);
        let bareOccupiedByUs = Boolean(b.bare && b.bare.market === 'US');
        // Untagged bare chart alongside verified HAL.US (and no HAL.IN) belongs to IN — relocate it before promoting HAL.US
        if (b.bare && (b.bare.market === 'IN' || (!b.bare.market && b.us && !b.in))) {
          if (!b.in) upsertStmt.run(sub, `${bare}.IN`, 'IN', b.bare.series_json);
          delStmt.run(sub, b.bare.sym);
          bareOccupiedByUs = false;
        }
        if (promoteToBare && b.us) {
          if (!bareOccupiedByUs) {
            upsertStmt.run(sub, bare, 'US', b.us.series_json);
            bareOccupiedByUs = true;
          }
          delStmt.run(sub, b.us.sym);
        } else if (!promoteToBare && b.us && b.bare && (b.bare.market === 'US' || (!b.bare.market && b.in))) {
          delStmt.run(sub, b.bare.sym);
        }
        if (promoteToBare && b.bare && !b.bare.market && b.in && !b.us) {
          upsertStmt.run(sub, bare, 'US', b.bare.series_json);
        }
      } else {
        // Watchlist-only collision: drop redundant or untagged bare chart once tagged chart(s) supersede it
        if (b.bare && ((b.in && b.bare.market === 'IN') || (b.us && b.bare.market === 'US') || (b.in && b.us && !b.bare.market))) {
          delStmt.run(sub, b.bare.sym);
        }
      }
    }
  }
}

export function buildUserChartResolverContext(sub, ctx = {}) {
  const holdings = Array.isArray(ctx.holdings) ? ctx.holdings : getHoldingLightRows(sub);
  const wlItems = Array.isArray(ctx.wlItems) ? ctx.wlItems : getWatchlistLightRows(sub);
  const isUsItem = (x) => {
    const s = String(x?.sym || '').toUpperCase();
    if (/\.US$/i.test(s)) return true;
    if (/\.(?:IN|NS|BO)$/i.test(s)) return false;
    return x?.market === 'US' || US_EXCHANGES.has(String(x?.exch || '').trim().toUpperCase());
  };
  const bareOf = (x) => String(x?.sym || '').toUpperCase().replace(/\.(?:US|IN|NS|BO)$/i, '');

  const heldIn = new Set();
  const heldUs = new Set();
  const heldBareUs = new Set();
  for (const h of holdings) {
    if (!h?.sym) continue;
    const bare = bareOf(h);
    if (!bare) continue;
    if (isUsItem(h)) {
      heldUs.add(bare);
      if (String(h.sym).toUpperCase() === bare) heldBareUs.add(bare);
    } else {
      heldIn.add(bare);
    }
  }
  const watchIn = new Set();
  const watchUs = new Set();
  for (const w of wlItems) {
    if (!w?.sym) continue;
    const bare = bareOf(w);
    if (!bare) continue;
    if (isUsItem(w)) watchUs.add(bare);
    else watchIn.add(bare);
  }

  const allCharts = getAllCharts(sub);
  const bySym = new Map();
  for (const c of allCharts) {
    if (c.sym && Array.isArray(c.series) && c.series.length) {
      bySym.set(String(c.sym).toUpperCase(), c);
    }
  }
  return { _batch: true, heldIn, heldUs, heldBareUs, watchIn, watchUs, bySym };
}

export function resolveUserChartForMarket(sub, rawSym, market, ctx = {}) {
  const mkt = market === 'US' ? 'US' : market === 'IN' ? 'IN' : '';
  const bare = cleanSym(rawSym).replace(/\.(?:US|IN|NS|BO)$/i, '');
  if (!bare || !mkt) return [];

  if (ctx && ctx._batch) {
    const { heldIn, heldUs, heldBareUs, watchIn, watchUs, bySym } = ctx;
    const hasIn = heldIn.has(bare) || watchIn.has(bare);
    const hasUs = heldUs.has(bare) || watchUs.has(bare);
    if (mkt === 'US' && !hasUs) return [];
    if (mkt === 'IN' && !hasIn) return [];

    const tagged = bySym.get(`${bare}.${mkt}`);
    if (tagged?.series?.length) return tagged.series;

    const bareEntry = bySym.get(bare);
    if (!bareEntry?.series?.length) return [];
    if (bareEntry.market) {
      return bareEntry.market === mkt ? bareEntry.series : [];
    }
    if (mkt === 'US') {
      const inOwnsBare = heldIn.has(bare) || (!heldBareUs.has(bare) && watchIn.has(bare) && !bySym.has(`${bare}.IN`));
      return inOwnsBare ? [] : bareEntry.series;
    }
    const usOwnsBare = heldBareUs.has(bare) || (!heldIn.has(bare) && watchUs.has(bare) && !bySym.has(`${bare}.US`));
    return usOwnsBare ? [] : bareEntry.series;
  }

  const holdings = Array.isArray(ctx.holdings) ? ctx.holdings : getHoldingLightRows(sub);
  const wlItems = Array.isArray(ctx.wlItems) ? ctx.wlItems : getWatchlistLightRows(sub);
  const isUsItem = (x) => {
    const s = String(x?.sym || '').toUpperCase();
    if (/\.US$/i.test(s)) return true;
    if (/\.(?:IN|NS|BO)$/i.test(s)) return false;
    return x?.market === 'US' || US_EXCHANGES.has(String(x?.exch || '').trim().toUpperCase());
  };
  const bareOf = (x) => String(x?.sym || '').toUpperCase().replace(/\.(?:US|IN|NS|BO)$/i, '');

  const holdsIn = holdings.some((h) => h?.sym && !isUsItem(h) && bareOf(h) === bare);
  const holdsUs = holdings.some((h) => h?.sym && isUsItem(h) && bareOf(h) === bare);
  const holdsBareUs = holdings.some((h) => h?.sym && isUsItem(h) && String(h.sym).toUpperCase() === bare);
  const watchesIn = wlItems.some((w) => w?.sym && !isUsItem(w) && bareOf(w) === bare);
  const watchesUs = wlItems.some((w) => w?.sym && isUsItem(w) && bareOf(w) === bare);

  const hasIn = holdsIn || watchesIn;
  const hasUs = holdsUs || watchesUs;

  // Never serve user_charts for a market the user neither holds nor watches (prevents orphaned chart bleed onto index lookups)
  if (mkt === 'US' && !hasUs) return [];
  if (mkt === 'IN' && !hasIn) return [];

  const tagged = getChartEntry(sub, `${bare}.${mkt}`);
  if (tagged.series.length) return tagged.series;

  const bareEntry = getChartEntry(sub, bare);
  if (!bareEntry.series.length) return [];
  if (bareEntry.market) {
    return bareEntry.market === mkt ? bareEntry.series : [];
  }
  // Legacy untagged row (market === ''): guard against opposite-market ownership (holdings take priority over watchlist)
  if (mkt === 'US') {
    const inOwnsBare = holdsIn || (!holdsBareUs && watchesIn && !getChartEntry(sub, `${bare}.IN`).series.length);
    return inOwnsBare ? [] : bareEntry.series;
  }
  const usOwnsBare = holdsBareUs || (!holdsIn && watchesUs && !getChartEntry(sub, `${bare}.US`).series.length);
  return usOwnsBare ? [] : bareEntry.series;
}

export function getState(sub) {
  const r = db.prepare('SELECT * FROM user_state WHERE sub = ?').get(sub);
  if (!r) return { updatedAt: null, customSLs: {}, notes: {}, ipoStubs: [], queue: [] };
  return {
    updatedAt: r.updated_at || null,
    customSLs: asObj(parseJsonSafe(r.custom_sls_json, {})),
    notes: asObj(parseJsonSafe(r.notes_json, {})),
    ipoStubs: asArr(parseJsonSafe(r.ipo_stubs_json, [])),
    queue: asArr(parseJsonSafe(r.queue_json, [])),
  };
}

export function saveState(sub, body) {
  const src = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  const updatedAt = new Date().toISOString();
  const cleanSLs = Object.create(null);
  if (src.customSLs && typeof src.customSLs === 'object' && !Array.isArray(src.customSLs)) {
    let n = 0;
    for (const [k, v] of Object.entries(src.customSLs)) {
      if (n >= 500) break;
      const sym = !UNSAFE_OBJ_KEYS.has(k) ? cleanSym(k) : '';
      const num = optNum(v);
      if (sym && num != null && num > 0 && num <= 1e9) {
        cleanSLs[sym] = num;
        n++;
      }
    }
  }
  const cleanNotes = Object.create(null);
  if (src.notes && typeof src.notes === 'object' && !Array.isArray(src.notes)) {
    let n = 0;
    for (const [k, v] of Object.entries(src.notes)) {
      if (n >= 500) break;
      const sym = !UNSAFE_OBJ_KEYS.has(k) ? cleanSym(k) : '';
      if (sym && typeof v === 'string') {
        cleanNotes[sym] = v.slice(0, 2000);
        n++;
      }
    }
  }
  const cleanStubs = Array.isArray(src.ipoStubs)
    ? [...new Set(src.ipoStubs.map((s) => cleanSym(s)).filter(Boolean))].slice(0, 500)
    : [];
  const cleanQueue = [];
  if (Array.isArray(src.queue)) {
    let totalBytes = 2; // "[]"
    for (const q of src.queue) {
      if (cleanQueue.length >= 500) break;
      const sanitized = sanitizeQueueItem(q, updatedAt);
      if (!sanitized) continue;
      const addedBytes = sanitized.bytes + (cleanQueue.length > 0 ? 1 : 0);
      if (totalBytes + addedBytes > MAX_QUEUE_TOTAL_BYTES) break;
      cleanQueue.push(sanitized.entry);
      totalBytes += addedBytes;
    }
  }
  const next = {
    updatedAt,
    customSLs: { ...cleanSLs },
    notes: { ...cleanNotes },
    ipoStubs: cleanStubs,
    queue: cleanQueue,
  };
  db.prepare(
    `INSERT INTO user_state (sub, updated_at, custom_sls_json, notes_json, ipo_stubs_json, queue_json)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(sub) DO UPDATE SET
       updated_at = excluded.updated_at,
       custom_sls_json = excluded.custom_sls_json,
       notes_json = excluded.notes_json,
       ipo_stubs_json = excluded.ipo_stubs_json,
       queue_json = excluded.queue_json`
  ).run(
    sub,
    updatedAt,
    JSON.stringify(next.customSLs),
    JSON.stringify(next.notes),
    JSON.stringify(next.ipoStubs),
    JSON.stringify(next.queue)
  );
  return next;
}

export function getWatchlist(sub) {
  const rows = db
    .prepare('SELECT data_json, updated_at FROM watchlist_items WHERE sub = ? ORDER BY position ASC, added_at DESC')
    .all(sub);
  let updatedAt = null;
  const items = [];
  const cMap = getCanonicalInstrumentMapRef();
  const fx = safeFxRate(getPortfolioMeta(sub).summary?.usdInr, 86);
  for (const r of rows) {
    if (r.updated_at && (!updatedAt || r.updated_at > updatedAt)) updatedAt = r.updated_at;
    const parsed = parseJsonSafe(r.data_json, null);
    if (parsed && parsed.sym) {
      items.push(parsed.status === 'ready' ? hydrateWithCanonical(parsed, { fxRate: fx, isHolding: false, map: cMap }) : parsed);
    }
  }
  return { updatedAt, items };
}

export function saveWatchlist(sub, items, { enforceVerifiedReady = false } = {}) {
  const updatedAt = new Date().toISOString();
  const rawList = Array.isArray(items) ? items : [];
  // Deduplicate by (market, normalized symbol) so IN:HAL and US:HAL can coexist cleanly without HAL/HAL.US duplicates
  const seen = new Set();
  const list = [];
  for (const it of rawList) {
    if (list.length >= 500) break;
    const cleaned = sanitizeWatchlistItem(it, updatedAt);
    if (!cleaned) continue;
    const key = `${cleaned.market}:${cleaned.sym}`;
    if (seen.has(key)) continue;
    seen.add(key);
    list.push(cleaned);
  }
  return withWriteTx(() => {
    // Capture prior watchlist + holding ownership so legacy untagged bare charts get stamped with their true original owner when a colliding peer is added
    const prevWlRows = db.prepare('SELECT sym, market, exch, status, data_json FROM watchlist_items WHERE sub = ?').all(sub);
    const prevRowByKey = new Map();
    for (const r of prevWlRows) {
      const s = String(r.sym || '').toUpperCase();
      const isUsR = /\.US$/i.test(s) ? true : (/\.(?:IN|NS|BO)$/i.test(s) ? false : (r.market === 'US' || US_EXCHANGES.has(String(r.exch || '').trim().toUpperCase())));
      const mktR = isUsR ? 'US' : 'IN';
      const symR = s.replace(/\.(?:US|IN|NS|BO)$/i, '');
      if (symR) {
        const parsedPrev = parseJsonSafe(r.data_json, null);
        prevRowByKey.set(`${mktR}:${symR}`, {
          status: r.status || 'pending_fetch',
          data: parsedPrev && typeof parsedPrev === 'object' ? parsedPrev : null,
        });
      }
    }
    if (enforceVerifiedReady) {
      const SERVER_MANAGED_WL_KEYS = [
        'fetchedAt', 'ltp', 'ltpUsd', 'close', 'closeUsd', 'dayChg', 'dayChgUsd', 'dayPct',
        'mcapCr', 'mcapUsd', 'tier', 'fundScore', 'techScore', 'score', 'signal', 'signalReason',
        'scoreBreakdown', 'fundamentals', 'tech', 'patterns', 'conversationId', 'error',
      ];
      for (const it of list) {
        const key = `${it.market}:${it.sym}`;
        const prev = prevRowByKey.get(key) || null;
        const prevSt = prev?.status || null;
        const prevData = prev?.data || null;
        if (prevSt === 'ready' && prevData) {
          it.status = 'ready';
          if (prevData.name) it.name = prevData.name;
          if (prevData.sector) it.sector = prevData.sector;
          if (prevData.token != null) it.token = prevData.token;
          for (const k of SERVER_MANAGED_WL_KEYS) {
            if (Object.hasOwn(prevData, k) && prevData[k] !== undefined) it[k] = prevData[k];
            else delete it[k];
          }
        } else {
          it.status = it.status === 'fetching' && prevSt === 'fetching' ? 'fetching' : 'pending_fetch';
          for (const k of SERVER_MANAGED_WL_KEYS) delete it[k];
          it.fetchedAt = null;
        }
      }
    }
    const heldRows = db.prepare('SELECT sym, market, exch FROM holdings WHERE sub = ?').all(sub);
    const heldInSet = new Set();
    const heldBareUsSet = new Set();
    for (const h of heldRows) {
      const s = String(h.sym || '').toUpperCase();
      if (!s) continue;
      const isUsH = /\.US$/i.test(s) ? true : (/\.(?:IN|NS|BO)$/i.test(s) ? false : (h.market === 'US' || US_EXCHANGES.has(String(h.exch || '').trim().toUpperCase())));
      const bareH = s.replace(/\.(?:US|IN|NS|BO)$/i, '');
      if (!bareH) continue;
      if (!isUsH) heldInSet.add(bareH);
      else if (!/\.US$/i.test(s)) heldBareUsSet.add(bareH);
    }
    const prevIn = new Set();
    const prevUs = new Set();
    for (const r of prevWlRows) {
      const s = String(r.sym || '').toUpperCase();
      const isUsR = /\.US$/i.test(s) ? true : (/\.(?:IN|NS|BO)$/i.test(s) ? false : (r.market === 'US' || US_EXCHANGES.has(String(r.exch || '').trim().toUpperCase())));
      const bareR = s.replace(/\.(?:US|IN|NS|BO)$/i, '');
      if (!bareR) continue;
      if (isUsR) prevUs.add(bareR);
      else prevIn.add(bareR);
    }
    const nextIn = new Set(list.filter((x) => x.market === 'IN').map((x) => x.sym));
    const nextUs = new Set(list.filter((x) => x.market === 'US').map((x) => x.sym));
    const hasChartStmt = db.prepare('SELECT 1 FROM user_charts WHERE sub = ? AND sym = ? LIMIT 1');
    const tagBareStmt = db.prepare("UPDATE user_charts SET market = ? WHERE sub = ? AND sym = ? AND market = ''");
    const allSyms = new Set([...prevIn, ...prevUs, ...nextIn, ...nextUs]);
    for (const sym of allSyms) {
      const onlyPrevIn = prevIn.has(sym) && !prevUs.has(sym);
      const onlyPrevUs = prevUs.has(sym) && !prevIn.has(sym);
      if (heldInSet.has(sym)) {
        if (!hasChartStmt.get(sub, `${sym}.IN`)) tagBareStmt.run('IN', sub, sym);
      } else if (heldBareUsSet.has(sym)) {
        if (!hasChartStmt.get(sub, `${sym}.US`)) tagBareStmt.run('US', sub, sym);
      } else if (onlyPrevUs && !hasChartStmt.get(sub, `${sym}.US`)) {
        tagBareStmt.run('US', sub, sym);
      } else if (onlyPrevIn && !hasChartStmt.get(sub, `${sym}.IN`)) {
        tagBareStmt.run('IN', sub, sym);
      }
    }

    db.prepare('DELETE FROM watchlist_items WHERE sub = ?').run(sub);
    const ins = db.prepare(
      `INSERT OR REPLACE INTO watchlist_items (sub, sym, market, exch, position, status, added_at, updated_at, data_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    list.forEach((it, idx) => {
      ins.run(
        sub,
        it.sym,
        it.market,
        it.exch,
        idx,
        it.status,
        it.addedAt,
        updatedAt,
        JSON.stringify(it)
      );
    });
    reconcileUserChartsForSub(sub);
    return { updatedAt, items: list };
  });
}

