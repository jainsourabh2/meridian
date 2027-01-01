import { db, getIstDay, parseJsonSafe, withWriteTx } from './connection.mjs';
import { isStrictIsoDate, safeDate, stripUnsafeKeys } from './helpers.mjs';
import { optNum, safeNum } from '../src/utils/safePrimitives.js';

const FX_META_KEY = 'fx_usd_inr_json';
const INDICATOR_SYNC_META_KEY = 'indicator_eod_sync_json';
const INDICATOR_HEALTH_META_KEY = 'indicator_health_json';
const KITE_CONNECT_META_KEY = 'kite_connect_config_json';
const INDMONEY_API_META_KEY = 'indmoney_api_config_json';
const IPO_VIDEO_SCAN_META_KEY = 'ipo_video_scan_json';
const MORNING_EVENTS_META_KEY = 'morning_events_refresh_json';
const OPTION_CHAIN_META_KEYS = new Set([
  'option_chain_nfo_master_json',
  'option_chain_indmoney_nfo_master_json',
  'option_chain_snap_nifty_json',
  'option_chain_snap_banknifty_json',
  'option_chain_prevoi_json',
  'option_chain_next_day_signals_json',
]);

function mapGlobalSnapshotRow(r) {
  if (!r) return null;
  const parsed = parseJsonSafe(r.payload_json, {});
  const quotes = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? stripUnsafeKeys(parsed) : {};
  return {
    day: r.day,
    slot: r.slot || 'live',
    fetchedAt: r.fetched_at,
    triggerSource: r.trigger_source || 'manual',
    score: safeNum(r.score, 0),
    verdict: r.verdict || '',
    estGapPct: safeNum(r.est_gap_pct, 0),
    niftyPrevClose: optNum(r.nifty_prev_close),
    quotes,
  };
}

export function saveGlobalMarketSnapshot({
  day,
  slot = 'live',
  fetchedAt,
  triggerSource = 'manual',
  score = 0,
  verdict = '',
  estGapPct = 0,
  niftyPrevClose = null,
  quotes = {},
} = {}) {
  const safeDay = safeDate(day);
  const safeFetchedAt = typeof fetchedAt === 'string'
    && fetchedAt.trim()
    && isStrictIsoDate(fetchedAt.trim().slice(0, 10))
    && Number.isFinite(Date.parse(fetchedAt))
    ? fetchedAt.trim().slice(0, 40)
    : new Date().toISOString();
  const safeSlot = slot === '08:15' ? '08:15' : 'live';
  const safeTrigger = String(triggerSource || 'manual').slice(0, 40);
  const safeScore = safeNum(score, 0);
  const safeVerdict = String(verdict || '').slice(0, 80);
  const safeGap = safeNum(estGapPct, 0);
  const safeNifty = optNum(niftyPrevClose);
  let payload = '{}';
  if (quotes && typeof quotes === 'object' && !Array.isArray(quotes)) {
    try {
      payload = JSON.stringify(stripUnsafeKeys(quotes));
    } catch {
      payload = '{}';
    }
  }

  return withWriteTx(() => {
    db.prepare(
      `INSERT INTO global_market_snapshots (day, slot, fetched_at, trigger_source, score, verdict, est_gap_pct, nifty_prev_close, payload_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(day) DO UPDATE SET
         slot = CASE WHEN excluded.slot = '08:15' THEN '08:15' ELSE global_market_snapshots.slot END,
         fetched_at = excluded.fetched_at,
         trigger_source = excluded.trigger_source,
         score = excluded.score,
         verdict = excluded.verdict,
         est_gap_pct = excluded.est_gap_pct,
         nifty_prev_close = excluded.nifty_prev_close,
         payload_json = excluded.payload_json`
    ).run(safeDay, safeSlot, safeFetchedAt, safeTrigger, safeScore, safeVerdict, safeGap, safeNifty, payload);

    db.prepare(
      `DELETE FROM global_market_snapshots
       WHERE day NOT IN (SELECT day FROM global_market_snapshots ORDER BY day DESC LIMIT 45)`
    ).run();

    return mapGlobalSnapshotRow(db.prepare('SELECT * FROM global_market_snapshots WHERE day = ?').get(safeDay));
  });
}

export function getLatestGlobalMarketSnapshot() {
  const row = db.prepare('SELECT * FROM global_market_snapshots ORDER BY day DESC, fetched_at DESC LIMIT 1').get();
  return mapGlobalSnapshotRow(row);
}

export function hasScheduledGlobalSnapshotForDay(day) {
  const safeDay = day == null ? getIstDay() : safeDate(day, '');
  if (!safeDay) return false;
  const row = db.prepare("SELECT day FROM global_market_snapshots WHERE day = ? AND slot = '08:15'").get(safeDay);
  return Boolean(row);
}

export function listGlobalMarketSnapshots(limit = 14) {
  const limRaw = optNum(limit);
  const n = Math.min(45, Math.max(1, limRaw != null ? Math.floor(limRaw) : 14));
  const rows = db
    .prepare(
      `SELECT day, slot, fetched_at, trigger_source, score, verdict, est_gap_pct, nifty_prev_close
       FROM global_market_snapshots
       ORDER BY day DESC
       LIMIT ?`
    )
    .all(n);
  return rows.map((r) => ({
    day: r.day,
    slot: r.slot || 'live',
    fetchedAt: r.fetched_at,
    triggerSource: r.trigger_source || 'manual',
    score: safeNum(r.score, 0),
    verdict: r.verdict || '',
    estGapPct: safeNum(r.est_gap_pct, 0),
    niftyPrevClose: optNum(r.nifty_prev_close),
  }));
}

export function getUsdInrMeta() {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(FX_META_KEY);
  const parsed = parseJsonSafe(row?.value, null);
  const rate = optNum(parsed?.rate);
  if (rate == null || rate < 40 || rate > 200) return null;
  const pc = optNum(parsed?.prevClose);
  const chg = optNum(parsed?.changePct);
  return {
    rate: Number(rate.toFixed(4)),
    prevClose: pc != null && pc >= 40 && pc <= 200 ? Number(pc.toFixed(4)) : null,
    changePct: chg != null ? Number(chg.toFixed(2)) : null,
    day: isStrictIsoDate(parsed?.day) ? parsed.day : null,
    slot: parsed?.slot === '08:00' ? '08:00' : 'live',
    updatedAt: typeof parsed?.updatedAt === 'string' && parsed.updatedAt ? parsed.updatedAt : null,
    source: typeof parsed?.source === 'string' ? parsed.source.slice(0, 80) : '',
    triggerSource: typeof parsed?.triggerSource === 'string' ? parsed.triggerSource.slice(0, 40) : 'manual',
  };
}

export function saveUsdInrMeta({
  rate,
  prevClose = null,
  changePct = null,
  day = null,
  slot = 'live',
  updatedAt = null,
  source = '',
  triggerSource = 'manual',
} = {}) {
  const rateNum = optNum(rate);
  if (rateNum == null || rateNum < 40 || rateNum > 200) return null;
  const safeDay = safeDate(day);
  const pcNum = optNum(prevClose);
  const chgNum = optNum(changePct);
  return withWriteTx(() => {
    const existing = getUsdInrMeta();
    const keepMorningSlot = existing && existing.day === safeDay && existing.slot === '08:00';
    const safeSlot = slot === '08:00' || keepMorningSlot ? '08:00' : 'live';
    const rec = {
      rate: Number(rateNum.toFixed(4)),
      prevClose: pcNum != null && pcNum >= 40 && pcNum <= 200 ? Number(pcNum.toFixed(4)) : null,
      changePct: chgNum != null ? Number(chgNum.toFixed(2)) : null,
      day: safeDay,
      slot: safeSlot,
      updatedAt: typeof updatedAt === 'string' && updatedAt ? updatedAt : new Date().toISOString(),
      source: String(source || '').slice(0, 80),
      triggerSource: String(triggerSource || 'manual').slice(0, 40),
    };
    db.prepare(
      'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
    ).run(FX_META_KEY, JSON.stringify(rec));
    return rec;
  });
}

export function hasScheduledUsdInrForDay(day) {
  const safeDay = day == null ? getIstDay() : safeDate(day, '');
  if (!safeDay) return false;
  const cur = getUsdInrMeta();
  return Boolean(cur && cur.day === safeDay && cur.slot === '08:00' && cur.rate >= 40 && cur.rate <= 200);
}

function sanitizeRunRecord(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const at = typeof raw.at === 'string' && raw.at ? raw.at.slice(0, 40) : null;
  const day = isStrictIsoDate(raw.day) ? raw.day : null;
  const market = raw.market === 'IN' || raw.market === 'US' ? raw.market : 'ALL';
  return {
    at,
    day,
    market,
    trigger: typeof raw.trigger === 'string' ? raw.trigger.slice(0, 40) : 'manual',
    ok: Boolean(raw.ok),
    holdingsUpdated: Math.max(0, Math.floor(safeNum(raw.holdingsUpdated, 0))),
    screenerTiebreaks: Math.max(0, Math.floor(safeNum(raw.screenerTiebreaks, 0))),
    niftyUpdated: Math.max(0, Math.floor(safeNum(raw.niftyUpdated, 0))),
    usUpdated: Math.max(0, Math.floor(safeNum(raw.usUpdated, 0))),
    durationMs: Math.max(0, Math.floor(safeNum(raw.durationMs, 0))),
    error: typeof raw.error === 'string' && raw.error ? raw.error.slice(0, 200) : null,
  };
}

export function getIndicatorSyncMeta() {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(INDICATOR_SYNC_META_KEY);
  const parsed = parseJsonSafe(row?.value, null);
  const isoOrNull = (v) => (isStrictIsoDate(v) ? v : null);
  return {
    inLastScheduledDay: isoOrNull(parsed?.inLastScheduledDay),
    usLastScheduledDay: isoOrNull(parsed?.usLastScheduledDay),
    inLastRun: sanitizeRunRecord(parsed?.inLastRun),
    usLastRun: sanitizeRunRecord(parsed?.usLastRun),
    lastManualRun: sanitizeRunRecord(parsed?.lastManualRun),
  };
}

export function saveIndicatorSyncMeta(patch = {}) {
  return withWriteTx(() => {
    const cur = getIndicatorSyncMeta();
    const isoOrKeep = (v, prev) => (isStrictIsoDate(v) ? v : prev);
    const next = {
      inLastScheduledDay: isoOrKeep(patch.inLastScheduledDay, cur.inLastScheduledDay),
      usLastScheduledDay: isoOrKeep(patch.usLastScheduledDay, cur.usLastScheduledDay),
      inLastRun: patch.inLastRun ? sanitizeRunRecord(patch.inLastRun) : cur.inLastRun,
      usLastRun: patch.usLastRun ? sanitizeRunRecord(patch.usLastRun) : cur.usLastRun,
      lastManualRun: patch.lastManualRun ? sanitizeRunRecord(patch.lastManualRun) : cur.lastManualRun,
    };
    db.prepare(
      'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
    ).run(INDICATOR_SYNC_META_KEY, JSON.stringify(next));
    return next;
  });
}

export function hasScheduledIndicatorSyncForDay(market, day) {
  const safeDay = day == null ? getIstDay() : safeDate(day, '');
  if (!safeDay) return false;
  const cur = getIndicatorSyncMeta();
  const m = String(market || '').toUpperCase();
  if (m === 'IN') return cur.inLastScheduledDay === safeDay;
  if (m === 'US') return cur.usLastScheduledDay === safeDay;
  return false;
}

export function getIndicatorHealthMeta() {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(INDICATOR_HEALTH_META_KEY);
  const parsed = parseJsonSafe(row?.value, null);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  return {
    status: parsed.status === 'verified' ? 'verified' : 'anomalies',
    checkedAt: typeof parsed.checkedAt === 'string' ? parsed.checkedAt : null,
    anomalyCount: Math.max(0, Math.floor(safeNum(parsed.anomalyCount, 0))),
    quarantinedCount: Math.max(0, Math.floor(safeNum(parsed.quarantinedCount, 0))),
    totalInstruments: Math.max(0, Math.floor(safeNum(parsed.totalInstruments, 0))),
    inCount: Math.max(0, Math.floor(safeNum(parsed.inCount, 0))),
    usCount: Math.max(0, Math.floor(safeNum(parsed.usCount, 0))),
    holdingsCount: Math.max(0, Math.floor(safeNum(parsed.holdingsCount, 0))),
    asOfIn: typeof parsed.asOfIn === 'string' ? parsed.asOfIn : null,
    asOfUs: typeof parsed.asOfUs === 'string' ? parsed.asOfUs : null,
    flagCounts: parsed.flagCounts && typeof parsed.flagCounts === 'object' && !Array.isArray(parsed.flagCounts) ? parsed.flagCounts : {},
    checks: Array.isArray(parsed.checks) ? parsed.checks : [],
    guardedSymbols: Array.isArray(parsed.guardedSymbols) ? parsed.guardedSymbols : [],
  };
}

export function getKiteConnectMeta() {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(KITE_CONNECT_META_KEY);
  const parsed = parseJsonSafe(row?.value, null);
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
}

export function saveKiteConnectMeta(nextObj) {
  const safeObj = nextObj && typeof nextObj === 'object' && !Array.isArray(nextObj) ? nextObj : {};
  db.prepare(
    'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run(KITE_CONNECT_META_KEY, JSON.stringify(safeObj));
  return getKiteConnectMeta();
}

export function getIpoVideoScanMeta() {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(IPO_VIDEO_SCAN_META_KEY);
  const parsed = parseJsonSafe(row?.value, null);
  const base = {
    channelId: 'UCZ56bfzgD7hIYGZ2k5SEtbA',
    channelHandle: '@VibhorVarshney',
    channelName: 'Vibhor Varshney',
    channelUrl: 'https://www.youtube.com/@VibhorVarshney/videos',
    scheduleHhmm: '08:20',
    scheduleTz: 'IST',
    lastScanAt: null,
    lastScheduledDay: null,
    triggerSource: null,
    ok: true,
    videosChecked: 0,
    matchedIpos: 0,
    matchedVideos: 0,
    newVideosFound: 0,
    deepAnalysisTriggered: false,
    unmatchedIndiaIpos: [],
    error: null,
  };
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return base;
  const unmatched = Array.isArray(parsed.unmatchedIndiaIpos)
    ? parsed.unmatchedIndiaIpos
        .filter((s) => typeof s === 'string' && s.trim())
        .map((s) => s.trim().slice(0, 120))
        .slice(0, 40)
    : [];
  return {
    ...base,
    lastScanAt: typeof parsed.lastScanAt === 'string' && parsed.lastScanAt ? parsed.lastScanAt.slice(0, 40) : null,
    lastScheduledDay: isStrictIsoDate(parsed.lastScheduledDay) ? parsed.lastScheduledDay : null,
    triggerSource: typeof parsed.triggerSource === 'string' && parsed.triggerSource ? parsed.triggerSource.slice(0, 40) : null,
    ok: parsed.ok !== false,
    videosChecked: Math.max(0, Math.floor(safeNum(parsed.videosChecked, 0))),
    matchedIpos: Math.max(0, Math.floor(safeNum(parsed.matchedIpos, 0))),
    matchedVideos: Math.max(0, Math.floor(safeNum(parsed.matchedVideos, 0))),
    newVideosFound: Math.max(0, Math.floor(safeNum(parsed.newVideosFound, 0))),
    deepAnalysisTriggered: Boolean(parsed.deepAnalysisTriggered),
    unmatchedIndiaIpos: unmatched,
    error: typeof parsed.error === 'string' && parsed.error ? parsed.error.slice(0, 240) : null,
  };
}

export function saveIpoVideoScanMeta(patch = {}) {
  return withWriteTx(() => {
    const cur = getIpoVideoScanMeta();
    const next = {
      ...cur,
      lastScanAt: typeof patch.lastScanAt === 'string' && patch.lastScanAt ? patch.lastScanAt.slice(0, 40) : (cur.lastScanAt || new Date().toISOString()),
      lastScheduledDay: isStrictIsoDate(patch.lastScheduledDay) ? patch.lastScheduledDay : cur.lastScheduledDay,
      triggerSource: typeof patch.triggerSource === 'string' && patch.triggerSource ? patch.triggerSource.slice(0, 40) : cur.triggerSource,
      ok: patch.ok === undefined ? cur.ok : Boolean(patch.ok),
      videosChecked: patch.videosChecked === undefined ? cur.videosChecked : Math.max(0, Math.floor(safeNum(patch.videosChecked, 0))),
      matchedIpos: patch.matchedIpos === undefined ? cur.matchedIpos : Math.max(0, Math.floor(safeNum(patch.matchedIpos, 0))),
      matchedVideos: patch.matchedVideos === undefined ? cur.matchedVideos : Math.max(0, Math.floor(safeNum(patch.matchedVideos, 0))),
      newVideosFound: patch.newVideosFound === undefined ? cur.newVideosFound : Math.max(0, Math.floor(safeNum(patch.newVideosFound, 0))),
      deepAnalysisTriggered: patch.deepAnalysisTriggered === undefined ? cur.deepAnalysisTriggered : Boolean(patch.deepAnalysisTriggered),
      unmatchedIndiaIpos: Array.isArray(patch.unmatchedIndiaIpos)
        ? patch.unmatchedIndiaIpos.filter((s) => typeof s === 'string' && s.trim()).map((s) => s.trim().slice(0, 120)).slice(0, 40)
        : cur.unmatchedIndiaIpos,
      error: patch.error === undefined ? null : (typeof patch.error === 'string' && patch.error ? patch.error.slice(0, 240) : null),
    };
    db.prepare(
      'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
    ).run(IPO_VIDEO_SCAN_META_KEY, JSON.stringify(next));
    return next;
  });
}

export function hasScheduledIpoVideoScanForDay(day) {
  const safeDay = day == null ? getIstDay() : safeDate(day, '');
  if (!safeDay) return false;
  const cur = getIpoVideoScanMeta();
  return cur.lastScheduledDay === safeDay;
}

export function getMorningEventsRefreshMeta() {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(MORNING_EVENTS_META_KEY);
  const parsed = parseJsonSafe(row?.value, null);
  const base = {
    lastRunAt: null,
    lastScheduledDay: null,
    triggerSource: null,
    ok: true,
    iposTriggered: false,
    caTriggered: false,
    error: null,
  };
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return base;
  return {
    ...base,
    lastRunAt: typeof parsed.lastRunAt === 'string' && parsed.lastRunAt ? parsed.lastRunAt.slice(0, 40) : null,
    lastScheduledDay: isStrictIsoDate(parsed.lastScheduledDay) ? parsed.lastScheduledDay : null,
    triggerSource: typeof parsed.triggerSource === 'string' && parsed.triggerSource ? parsed.triggerSource.slice(0, 40) : null,
    ok: parsed.ok !== false,
    iposTriggered: Boolean(parsed.iposTriggered),
    caTriggered: Boolean(parsed.caTriggered),
    error: typeof parsed.error === 'string' && parsed.error ? parsed.error.slice(0, 240) : null,
  };
}

export function saveMorningEventsRefreshMeta(patch = {}) {
  return withWriteTx(() => {
    const cur = getMorningEventsRefreshMeta();
    const next = {
      ...cur,
      lastRunAt: typeof patch.lastRunAt === 'string' && patch.lastRunAt ? patch.lastRunAt.slice(0, 40) : (cur.lastRunAt || new Date().toISOString()),
      lastScheduledDay: isStrictIsoDate(patch.lastScheduledDay) ? patch.lastScheduledDay : cur.lastScheduledDay,
      triggerSource: typeof patch.triggerSource === 'string' && patch.triggerSource ? patch.triggerSource.slice(0, 40) : cur.triggerSource,
      ok: patch.ok === undefined ? cur.ok : Boolean(patch.ok),
      iposTriggered: patch.iposTriggered === undefined ? cur.iposTriggered : Boolean(patch.iposTriggered),
      caTriggered: patch.caTriggered === undefined ? cur.caTriggered : Boolean(patch.caTriggered),
      error: patch.error === undefined ? null : (typeof patch.error === 'string' && patch.error ? patch.error.slice(0, 240) : null),
    };
    db.prepare(
      'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
    ).run(MORNING_EVENTS_META_KEY, JSON.stringify(next));
    return next;
  });
}

export function hasScheduledMorningEventsRefreshForDay(day) {
  const safeDay = day == null ? getIstDay() : safeDate(day, '');
  if (!safeDay) return false;
  const cur = getMorningEventsRefreshMeta();
  return cur.lastScheduledDay === safeDay;
}

export function getIndmoneyApiMeta() {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(INDMONEY_API_META_KEY);
  const parsed = parseJsonSafe(row?.value, null);
  const base = {
    accessTokenEnc: '',
    expiresAt: null,
    clientId: '',
    userId: '',
    userName: '',
    email: '',
    ucc: '',
    connectedAt: null,
    lastSyncedAt: null,
  };
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return base;
  return {
    ...base,
    accessTokenEnc: typeof parsed.accessTokenEnc === 'string' ? parsed.accessTokenEnc.slice(0, 4096) : '',
    expiresAt: typeof parsed.expiresAt === 'string' && parsed.expiresAt ? parsed.expiresAt.slice(0, 40) : null,
    clientId: typeof parsed.clientId === 'string' ? parsed.clientId.slice(0, 64) : '',
    userId: typeof parsed.userId === 'string' ? parsed.userId.slice(0, 64) : '',
    userName: typeof parsed.userName === 'string' ? parsed.userName.slice(0, 120) : '',
    email: typeof parsed.email === 'string' ? parsed.email.slice(0, 160) : '',
    ucc: typeof parsed.ucc === 'string' ? parsed.ucc.slice(0, 64) : '',
    connectedAt: typeof parsed.connectedAt === 'string' && parsed.connectedAt ? parsed.connectedAt.slice(0, 40) : null,
    lastSyncedAt: typeof parsed.lastSyncedAt === 'string' && parsed.lastSyncedAt ? parsed.lastSyncedAt.slice(0, 40) : null,
  };
}

export function saveIndmoneyApiMeta(patch = {}) {
  return withWriteTx(() => {
    const cur = getIndmoneyApiMeta();
    const next = {
      ...cur,
      accessTokenEnc: patch.accessTokenEnc !== undefined
        ? (typeof patch.accessTokenEnc === 'string' ? patch.accessTokenEnc.slice(0, 4096) : '')
        : cur.accessTokenEnc,
      expiresAt: patch.expiresAt !== undefined
        ? (typeof patch.expiresAt === 'string' && patch.expiresAt ? patch.expiresAt.slice(0, 40) : null)
        : cur.expiresAt,
      clientId: patch.clientId !== undefined
        ? (typeof patch.clientId === 'string' ? patch.clientId.slice(0, 64) : '')
        : cur.clientId,
      userId: patch.userId !== undefined
        ? (typeof patch.userId === 'string' ? patch.userId.slice(0, 64) : '')
        : cur.userId,
      userName: patch.userName !== undefined
        ? (typeof patch.userName === 'string' ? patch.userName.slice(0, 120) : '')
        : cur.userName,
      email: patch.email !== undefined
        ? (typeof patch.email === 'string' ? patch.email.slice(0, 160) : '')
        : cur.email,
      ucc: patch.ucc !== undefined
        ? (typeof patch.ucc === 'string' ? patch.ucc.slice(0, 64) : '')
        : cur.ucc,
      connectedAt: patch.connectedAt !== undefined
        ? (typeof patch.connectedAt === 'string' && patch.connectedAt ? patch.connectedAt.slice(0, 40) : null)
        : cur.connectedAt,
      lastSyncedAt: patch.lastSyncedAt !== undefined
        ? (typeof patch.lastSyncedAt === 'string' && patch.lastSyncedAt ? patch.lastSyncedAt.slice(0, 40) : null)
        : cur.lastSyncedAt,
    };
    db.prepare(
      'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
    ).run(INDMONEY_API_META_KEY, JSON.stringify(next));
    return next;
  });
}

const OPTION_CHAIN_STRIP_OPTS = { maxDepth: 8, maxArr: 2500, maxKeys: 1200 };

export function getOptionChainMeta(metaKey) {
  if (!OPTION_CHAIN_META_KEYS.has(metaKey)) return null;
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(metaKey);
  const parsed = parseJsonSafe(row?.value, null);
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
    ? stripUnsafeKeys(parsed, 0, OPTION_CHAIN_STRIP_OPTS)
    : null;
}

export function saveOptionChainMeta(metaKey, payload) {
  if (!OPTION_CHAIN_META_KEYS.has(metaKey)) return null;
  const safeObj = payload && typeof payload === 'object' && !Array.isArray(payload)
    ? stripUnsafeKeys(payload, 0, OPTION_CHAIN_STRIP_OPTS)
    : {};
  db.prepare(
    'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run(metaKey, JSON.stringify(safeObj));
  return safeObj;
}
