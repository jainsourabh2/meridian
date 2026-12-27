import { db, getIstDay, parseJsonSafe, withWriteTx } from './connection.mjs';
import { checkRowCap, inferUntaggedMarketForSub, parseMarketSymbol, safeDate, safeNum, safeOptNum, safeStr, stripUnsafeKeys, uid, UNSAFE_OBJ_KEYS } from './helpers.mjs';
import { US_EXCHANGES } from '../src/utils/format.js';

const MIN_SNAPSHOT_DAY = '2000-01-01';

// --- Portfolio Snapshots ---
export function upsertPortfolioSnapshot(sub, snap = {}) {
  const today = getIstDay();
  let day = safeDate(snap.day, today);
  if (day > today) day = today;
  else if (day < MIN_SNAPSHOT_DAY) day = MIN_SNAPSHOT_DAY;
  const rawFx = safeNum(snap.usdInr, 86);
  const usdInr = rawFx > 0 ? rawFx : 86;
  return withWriteTx(() => {
    const existing = db.prepare('SELECT 1 FROM portfolio_snapshots WHERE sub = ? AND day = ?').get(sub, day);
    if (!existing) {
      const cap = checkRowCap('portfolio_snapshots', sub, 2000, 'portfolio snapshots');
      if (cap) return cap;
    }
    db.prepare(
      `INSERT INTO portfolio_snapshots
         (sub, day, invested, current, pnl, day_chg, in_current, us_current, usd_inr, nifty_close, sp500_close)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(sub, day) DO UPDATE SET
         invested = excluded.invested,
         current = excluded.current,
         pnl = excluded.pnl,
         day_chg = excluded.day_chg,
         in_current = excluded.in_current,
         us_current = excluded.us_current,
         usd_inr = excluded.usd_inr,
         nifty_close = COALESCE(excluded.nifty_close, portfolio_snapshots.nifty_close),
         sp500_close = COALESCE(excluded.sp500_close, portfolio_snapshots.sp500_close)`
    ).run(
      sub,
      day,
      safeNum(snap.invested, 0),
      safeNum(snap.current, 0),
      safeNum(snap.pnl, 0),
      safeNum(snap.dayChg, 0),
      safeNum(snap.inCurrent, 0),
      safeNum(snap.usCurrent, 0),
      usdInr,
      safeOptNum(snap.niftyClose),
      safeOptNum(snap.sp500Close)
    );
    return day;
  });
}

export function listAllPortfolioSnapshots(sub) {
  return db
    .prepare(
      `SELECT day, invested, current, pnl, day_chg, in_current, us_current, usd_inr, nifty_close, sp500_close
       FROM portfolio_snapshots
       WHERE sub = ?
       ORDER BY day ASC
       LIMIT 2000`
    )
    .all(sub)
    .map((r) => ({
      day: r.day,
      invested: Number(r.invested || 0),
      current: Number(r.current || 0),
      pnl: Number(r.pnl || 0),
      dayChg: Number(r.day_chg || 0),
      inCurrent: Number(r.in_current || 0),
      usCurrent: Number(r.us_current || 0),
      usdInr: Number(r.usd_inr || 86),
      niftyClose: r.nifty_close != null ? Number(r.nifty_close) : null,
      sp500Close: r.sp500_close != null ? Number(r.sp500_close) : null,
    }));
}

export function getPortfolioSnapshots(sub, daysRaw = 365) {
  const rawD = safeOptNum(daysRaw);
  const days = Math.min(1825, Math.max(7, rawD != null && rawD >= 1 ? Math.floor(rawD) : 365));
  const today = getIstDay();
  const cutoff = getIstDay(new Date(Date.now() - (days - 1) * 86400000));
  return db
    .prepare(
      `SELECT day, invested, current, pnl, day_chg, in_current, us_current, usd_inr, nifty_close, sp500_close
       FROM portfolio_snapshots
       WHERE sub = ? AND day >= ? AND day <= ?
       ORDER BY day ASC
       LIMIT 1825`
    )
    .all(sub, cutoff, today)
    .map((r) => ({
      day: r.day,
      invested: Number(r.invested || 0),
      current: Number(r.current || 0),
      pnl: Number(r.pnl || 0),
      dayChg: Number(r.day_chg || 0),
      inCurrent: Number(r.in_current || 0),
      usCurrent: Number(r.us_current || 0),
      usdInr: Number(r.usd_inr || 86),
      niftyClose: r.nifty_close != null ? Number(r.nifty_close) : null,
      sp500Close: r.sp500_close != null ? Number(r.sp500_close) : null,
    }));
}

// --- Alerts ---
export const ALERT_KINDS = new Set(['price_above', 'price_below', 'sl_hit', 'rsi_below', 'rsi_above', 'target_buy', 'pattern']);

export function listAlerts(sub) {
  return db
    .prepare('SELECT * FROM user_alerts WHERE sub = ? ORDER BY active DESC, triggered_at DESC, created_at DESC')
    .all(sub)
    .map((r) => {
      const p = parseMarketSymbol(r.sym, r.market);
      return {
        id: r.id,
        sym: p.sym || r.sym,
        market: p.market || '',
        kind: r.kind,
        threshold: r.threshold != null ? Number(r.threshold) : null,
        note: r.note || '',
        active: Boolean(r.active),
        triggeredAt: r.triggered_at || null,
        lastValue: r.last_value != null ? Number(r.last_value) : null,
        createdAt: r.created_at,
      };
    });
}

export function createAlert(sub, { sym, market = '', kind, threshold, note, active = true, triggeredAt = null, lastValue = null }) {
  const parsed = parseMarketSymbol(sym, market);
  if (!parsed.sym) return { error: 'Valid symbol is required', status: 400 };
  const safeKind = ALERT_KINDS.has(kind) ? kind : 'price_below';
  const safeMkt = parsed.market || '';
  const cleanS = parsed.sym;
  const rawThr = safeOptNum(threshold);
  let thr = null;
  if (rawThr !== null) {
    if (safeKind === 'rsi_below' || safeKind === 'rsi_above') {
      thr = Math.min(100, Math.max(0, rawThr));
    } else if (safeKind !== 'pattern' && rawThr > 0) {
      thr = rawThr;
    }
  }
  const safeActive = active === false || active === 0 ? 0 : 1;
  const safeTrigAt = typeof triggeredAt === 'string' && triggeredAt.trim() ? triggeredAt.trim().slice(0, 64) : null;
  const safeLastVal = safeOptNum(lastValue);

  return withWriteTx(() => {
    if (safeActive === 1 && !safeTrigAt) {
      let dup = null;
      if (thr === null) {
        if (safeMkt === 'US') {
          dup = db.prepare(
            `SELECT id FROM user_alerts
             WHERE sub = ? AND ((sym = ? AND market = 'US') OR sym = ?) AND kind = ? AND threshold IS NULL AND active = 1 AND triggered_at IS NULL
             LIMIT 1`
          ).get(sub, cleanS, `${cleanS}.US`, safeKind);
        } else if (safeMkt === 'IN') {
          dup = db.prepare(
            `SELECT id FROM user_alerts
             WHERE sub = ? AND ((sym = ? AND market = 'IN') OR sym IN (?, ?, ?)) AND kind = ? AND threshold IS NULL AND active = 1 AND triggered_at IS NULL
             LIMIT 1`
          ).get(sub, cleanS, `${cleanS}.IN`, `${cleanS}.NS`, `${cleanS}.BO`, safeKind);
        } else {
          dup = db.prepare(
            `SELECT id FROM user_alerts
             WHERE sub = ? AND sym = ? AND market = ? AND kind = ? AND threshold IS NULL AND active = 1 AND triggered_at IS NULL
             LIMIT 1`
          ).get(sub, cleanS, safeMkt, safeKind);
        }
      } else if (safeMkt === 'US') {
        dup = db.prepare(
          `SELECT id FROM user_alerts
           WHERE sub = ? AND ((sym = ? AND market = 'US') OR sym = ?) AND kind = ? AND threshold = ? AND active = 1 AND triggered_at IS NULL
           LIMIT 1`
        ).get(sub, cleanS, `${cleanS}.US`, safeKind, thr);
      } else if (safeMkt === 'IN') {
        dup = db.prepare(
          `SELECT id FROM user_alerts
           WHERE sub = ? AND ((sym = ? AND market = 'IN') OR sym IN (?, ?, ?)) AND kind = ? AND threshold = ? AND active = 1 AND triggered_at IS NULL
           LIMIT 1`
        ).get(sub, cleanS, `${cleanS}.IN`, `${cleanS}.NS`, `${cleanS}.BO`, safeKind, thr);
      } else {
        dup = db.prepare(
          `SELECT id FROM user_alerts
           WHERE sub = ? AND sym = ? AND market = ? AND kind = ? AND threshold = ? AND active = 1 AND triggered_at IS NULL
           LIMIT 1`
        ).get(sub, cleanS, safeMkt, safeKind, thr);
      }
      if (dup?.id) return dup.id;
    }

    const cap = checkRowCap('user_alerts', sub, 500, 'alerts');
    if (cap) return cap;
    const id = uid('al');
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO user_alerts (id, sub, sym, market, kind, threshold, note, active, triggered_at, last_value, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, sub, cleanS, safeMkt, safeKind, thr, safeStr(note).slice(0, 200), safeActive, safeTrigAt, safeLastVal, now);
    return id;
  });
}

export function toggleAlert(sub, id, active) {
  return db
    .prepare('UPDATE user_alerts SET active = ?, triggered_at = CASE WHEN ? = 1 THEN NULL ELSE triggered_at END WHERE id = ? AND sub = ?')
    .run(active ? 1 : 0, active ? 1 : 0, id, sub).changes > 0;
}

export function updateAlertTrigger(sub, id, triggeredAt, lastValue) {
  db.prepare('UPDATE user_alerts SET triggered_at = ?, last_value = ? WHERE id = ? AND sub = ?')
    .run(triggeredAt, safeOptNum(lastValue), id, sub);
}

export function deleteAlert(sub, id) {
  return db.prepare('DELETE FROM user_alerts WHERE id = ? AND sub = ?').run(id, sub).changes > 0;
}

// --- Saved Views (Custom Watchlists, Smart Screens & Multi-Factor Screeners) ---
const SAVED_VIEW_KINDS = new Set(['screen', 'watchlist', 'custom_screen']);
export function listSavedViews(sub, kind = '') {
  if (kind != null && typeof kind !== 'string') return [];
  const k = typeof kind === 'string' ? kind.trim() : '';
  const rows = k
    ? db.prepare('SELECT * FROM saved_views WHERE sub = ? AND kind = ? ORDER BY created_at DESC').all(sub, k)
    : db.prepare('SELECT * FROM saved_views WHERE sub = ? ORDER BY created_at DESC').all(sub);
  return rows.map((r) => {
    const p = parseJsonSafe(r.config_json, {});
    const config = p && typeof p === 'object' && !Array.isArray(p) ? stripUnsafeKeys(p) : {};
    return { id: r.id, kind: r.kind, name: r.name, config, createdAt: r.created_at };
  });
}

export function saveView(sub, { id: existingId, kind, name, config }) {
  const safeKind = SAVED_VIEW_KINDS.has(kind) ? kind : 'screen';
  const now = new Date().toISOString();
  const safeName = safeStr(name).trim().slice(0, 60) || 'Untitled';
  const safeCfg = config && typeof config === 'object' && !Array.isArray(config) ? stripUnsafeKeys(config) : {};
  const cfgStr = JSON.stringify(safeCfg);
  if (Buffer.byteLength(cfgStr, 'utf8') > 16_384) throw new Error('Saved view config too large');
  if (existingId != null && typeof existingId !== 'string') {
    return { error: 'Saved view id must be a string', status: 400 };
  }
  if (existingId && existingId.startsWith('sv_')) {
    const upd = db
      .prepare('UPDATE saved_views SET name = ?, config_json = ? WHERE id = ? AND sub = ?')
      .run(safeName, cfgStr, existingId, sub);
    if (upd.changes > 0) return existingId;
    return { error: 'Saved view not found', status: 404 };
  }
  const cap = checkRowCap('saved_views', sub, 200, 'saved views');
  if (cap) return cap;
  const id = uid('sv');
  db.prepare(
    `INSERT INTO saved_views (id, sub, kind, name, config_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(id, sub, safeKind, safeName, cfgStr, now);
  return id;
}

export function deleteSavedView(sub, id) {
  return db.prepare('DELETE FROM saved_views WHERE id = ? AND sub = ?').run(id, sub).changes > 0;
}

// --- Rebalance Targets ---
export const DEFAULT_REBALANCE_TARGETS = Object.freeze({
  inPct: 80,
  usPct: 20,
  maxStockWt: 10,
  maxSectorWt: 25,
  sectors: Object.freeze({}),
});

export function getRebalanceTargets(sub) {
  const r = db.prepare('SELECT targets_json, updated_at FROM rebalance_targets WHERE sub = ?').get(sub);
  if (!r) return { ...DEFAULT_REBALANCE_TARGETS, sectors: {}, updatedAt: null };
  const rawParsed = parseJsonSafe(r.targets_json, null);
  const parsed = rawParsed && typeof rawParsed === 'object' && !Array.isArray(rawParsed)
    ? stripUnsafeKeys(rawParsed)
    : null;
  if (!parsed) {
    return { ...DEFAULT_REBALANCE_TARGETS, sectors: {}, updatedAt: r.updated_at || null };
  }
  const cleanSectors = {};
  if (parsed.sectors && typeof parsed.sectors === 'object' && !Array.isArray(parsed.sectors)) {
    let count = 0;
    for (const [k, v] of Object.entries(parsed.sectors)) {
      if (count >= 50) break;
      const sk = String(k || '').slice(0, 60);
      const n = safeOptNum(v);
      if (sk && !UNSAFE_OBJ_KEYS.has(sk) && n !== null && n >= 0 && n <= 100) {
        cleanSectors[sk] = n;
        count++;
      }
    }
  }
  return {
    inPct: Math.min(100, Math.max(0, safeNum(parsed.inPct, DEFAULT_REBALANCE_TARGETS.inPct))),
    usPct: Math.min(100, Math.max(0, safeNum(parsed.usPct, DEFAULT_REBALANCE_TARGETS.usPct))),
    maxStockWt: Math.min(100, Math.max(1, safeNum(parsed.maxStockWt, DEFAULT_REBALANCE_TARGETS.maxStockWt))),
    maxSectorWt: Math.min(100, Math.max(5, safeNum(parsed.maxSectorWt, DEFAULT_REBALANCE_TARGETS.maxSectorWt))),
    sectors: cleanSectors,
    updatedAt: r.updated_at || null,
  };
}

export function saveRebalanceTargets(sub, raw = {}) {
  const inPct = Number(Math.min(100, Math.max(0, safeNum(raw.inPct, 80))).toFixed(1));
  const usPct = Number((100 - inPct).toFixed(1));
  const maxStockWt = Math.min(100, Math.max(1, safeNum(raw.maxStockWt, 10)));
  const maxSectorWt = Math.min(100, Math.max(5, safeNum(raw.maxSectorWt, 25)));
  const sectors = Object.create(null);
  if (raw.sectors && typeof raw.sectors === 'object' && !Array.isArray(raw.sectors)) {
    let count = 0;
    for (const [k, v] of Object.entries(raw.sectors)) {
      if (count >= 50) break;
      const sk = String(k || '').slice(0, 60);
      const n = safeOptNum(v);
      if (sk && !UNSAFE_OBJ_KEYS.has(sk) && n !== null && n >= 0 && n <= 100) {
        sectors[sk] = n;
        count++;
      }
    }
  }
  const clean = { inPct, usPct, maxStockWt, maxSectorWt, sectors: { ...sectors } };
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO rebalance_targets (sub, targets_json, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(sub) DO UPDATE SET targets_json = excluded.targets_json, updated_at = excluded.updated_at`
  ).run(sub, JSON.stringify(clean), now);
  return { ...clean, updatedAt: now };
}

// --- Dynamic Trailing Stop-Losses ---
const TRAILING_MODES = new Set(['pct', 'atr']);

export function listTrailingStops(sub) {
  const rows = db
    .prepare('SELECT * FROM trailing_stops WHERE sub = ? ORDER BY active DESC, updated_at DESC')
    .all(sub);
  const seen = new Set();
  const out = [];
  for (const r of rows) {
    const p = parseMarketSymbol(r.sym, r.market);
    const normSym = p.sym || r.sym;
    const normMkt = p.market || '';
    const key = `${normMkt}:${normSym}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      id: r.id,
      sym: normSym,
      market: normMkt,
      mode: TRAILING_MODES.has(r.mode) ? r.mode : 'pct',
      param: Number(r.param || 10),
      peakPrice: Number(r.peak_price || 0),
      peakDate: r.peak_date || null,
      active: Boolean(r.active),
      triggeredAt: r.triggered_at || null,
      note: r.note || '',
      updatedAt: r.updated_at,
      createdAt: r.created_at,
    });
  }
  return out;
}

export function upsertTrailingStop(
  sub,
  { sym, market = '', mode = 'pct', param = 10, peakPrice = 0, peakDate = '', note = '', active = true, triggeredAt = null }
) {
  const parsed = parseMarketSymbol(sym, market);
  if (!parsed.sym) return { error: 'Valid symbol is required', status: 400 };
  const cleanS = parsed.sym;
  return withWriteTx(() => {
    const inferredMkt = inferUntaggedMarketForSub(sub, cleanS);
    const safeMkt = parsed.market || inferredMkt;
    const oppMkt = safeMkt === 'US' ? 'IN' : 'US';
    const legacyTags = safeMkt === 'US' ? [`${cleanS}.US`] : [`${cleanS}.IN`, `${cleanS}.NS`, `${cleanS}.BO`];
    const exactExisting = db.prepare('SELECT id, peak_price, peak_date FROM trailing_stops WHERE sub = ? AND sym = ? AND market = ?').get(sub, cleanS, safeMkt);
    // Upgrade any legacy suffixed (<SYM>.US / <SYM>.IN / .NS / .BO) or matching-market untagged (market = '') trailing stop in-place
    const legacySuffixed = !exactExisting
      ? (safeMkt === 'US'
        ? db.prepare('SELECT id, peak_price, peak_date FROM trailing_stops WHERE sub = ? AND sym = ? ORDER BY active DESC, updated_at DESC LIMIT 1').get(sub, legacyTags[0])
        : db.prepare('SELECT id, peak_price, peak_date FROM trailing_stops WHERE sub = ? AND sym IN (?, ?, ?) ORDER BY active DESC, updated_at DESC LIMIT 1').get(sub, ...legacyTags))
      : null;
    const oppExists = Boolean(db.prepare('SELECT 1 FROM trailing_stops WHERE sub = ? AND sym = ? AND market = ?').get(sub, cleanS, oppMkt));
    const canClaimUntagged = inferredMkt === safeMkt || oppExists;
    const legacyUntagged = !exactExisting && !legacySuffixed && canClaimUntagged
      ? db.prepare("SELECT id, peak_price, peak_date FROM trailing_stops WHERE sub = ? AND sym = ? AND market = ''").get(sub, cleanS)
      : null;
    const legacyExisting = legacySuffixed || legacyUntagged;
    const existing = exactExisting || legacyExisting;
    if (!existing) {
      const cap = checkRowCap('trailing_stops', sub, 300, 'trailing stops');
      if (cap) return cap;
    }
    const safeMode = TRAILING_MODES.has(mode) ? mode : 'pct';
    const rawParam = safeOptNum(param);
    const safeParam = safeMode === 'atr'
      ? Math.min(8, Math.max(0.5, rawParam != null && rawParam > 0 ? rawParam : 2))
      : Math.min(50, Math.max(1, rawParam != null && rawParam > 0 ? rawParam : 10));
    const rawPeak = safeOptNum(peakPrice);
    const safePeak = Math.max(0, rawPeak != null ? rawPeak : Number(existing?.peak_price || 0));
    const safePeakDate = safeDate(peakDate, existing?.peak_date || getIstDay());
    const safeTrigAt = typeof triggeredAt === 'string' && triggeredAt.trim() ? triggeredAt.trim().slice(0, 64) : null;
    const now = new Date().toISOString();
    const id = existing ? existing.id : uid('ts');
    const cleanNote = safeStr(note).trim().slice(0, 200);
    // Clean up any duplicate legacy suffixed or same-market untagged rows before updating/upserting so no shadow row survives
    if (safeMkt === 'US') {
      db.prepare('DELETE FROM trailing_stops WHERE sub = ? AND sym = ? AND id != ?').run(sub, legacyTags[0], id);
    } else {
      db.prepare('DELETE FROM trailing_stops WHERE sub = ? AND sym IN (?, ?, ?) AND id != ?').run(sub, ...legacyTags, id);
    }
    if (canClaimUntagged) {
      db.prepare("DELETE FROM trailing_stops WHERE sub = ? AND sym = ? AND market = '' AND id != ?").run(sub, cleanS, id);
    }
    if (legacyExisting) {
      db.prepare(
        `UPDATE trailing_stops
         SET sym = ?,
             market = ?,
             mode = ?,
             param = ?,
             peak_price = CASE WHEN ? > 0 THEN ? ELSE peak_price END,
             peak_date = ?,
             active = ?,
             triggered_at = CASE WHEN ? IS NOT NULL THEN ? WHEN ? = 1 THEN NULL ELSE triggered_at END,
             note = ?,
             updated_at = ?
         WHERE id = ? AND sub = ?`
      ).run(
        cleanS,
        safeMkt,
        safeMode,
        safeParam,
        safePeak,
        safePeak,
        safePeakDate,
        active ? 1 : 0,
        safeTrigAt,
        safeTrigAt,
        active ? 1 : 0,
        cleanNote,
        now,
        id,
        sub
      );
      return id;
    }
    db.prepare(
      `INSERT INTO trailing_stops (id, sub, sym, market, mode, param, peak_price, peak_date, active, triggered_at, note, updated_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(sub, sym, market) DO UPDATE SET
         mode = excluded.mode,
         param = excluded.param,
         peak_price = CASE WHEN excluded.peak_price > 0 THEN excluded.peak_price ELSE trailing_stops.peak_price END,
         peak_date = excluded.peak_date,
         active = excluded.active,
         triggered_at = CASE WHEN excluded.triggered_at IS NOT NULL THEN excluded.triggered_at WHEN excluded.active = 1 THEN NULL ELSE trailing_stops.triggered_at END,
         note = excluded.note,
         updated_at = excluded.updated_at`
    ).run(
      id,
      sub,
      cleanS,
      safeMkt,
      safeMode,
      safeParam,
      safePeak,
      safePeakDate,
      active ? 1 : 0,
      safeTrigAt,
      cleanNote,
      now,
      now
    );
    return id;
  });
}

export function updateTrailingStopPeak(sub, id, peakPrice, peakDate, triggeredAt = undefined) {
  const now = new Date().toISOString();
  if (triggeredAt !== undefined) {
    const safeTrig = typeof triggeredAt === 'string' && triggeredAt.trim() ? triggeredAt.trim().slice(0, 64) : null;
    db.prepare('UPDATE trailing_stops SET peak_price = ?, peak_date = ?, triggered_at = ?, updated_at = ? WHERE id = ? AND sub = ?')
      .run(Math.max(0, safeNum(peakPrice, 0)), safeDate(peakDate, getIstDay()), safeTrig, now, id, sub);
  } else {
    db.prepare('UPDATE trailing_stops SET peak_price = ?, peak_date = ?, updated_at = ? WHERE id = ? AND sub = ?')
      .run(Math.max(0, safeNum(peakPrice, 0)), safeDate(peakDate, getIstDay()), now, id, sub);
  }
}

export function deleteTrailingStop(sub, id) {
  return db.prepare('DELETE FROM trailing_stops WHERE id = ? AND sub = ?').run(id, sub).changes > 0;
}
