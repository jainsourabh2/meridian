import { db, getDbVersionToken, getIstDay, noteIgnoredMetricsChanges, parseJsonSafe, withWriteTx } from './connection.mjs';
import { safeNum, sanitizeHttpsUrl } from './helpers.mjs';
import { optNum } from '../src/utils/safePrimitives.js';
export {
  getIndicatorHealthMeta,
  getIndicatorSyncMeta,
  getIndmoneyApiMeta,
  getIpoVideoScanMeta,
  getKiteConnectMeta,
  getLatestGlobalMarketSnapshot,
  getMorningEventsRefreshMeta,
  getOptionChainMeta,
  getUsdInrMeta,
  hasScheduledGlobalSnapshotForDay,
  hasScheduledIndicatorSyncForDay,
  hasScheduledIpoVideoScanForDay,
  hasScheduledMorningEventsRefreshForDay,
  hasScheduledUsdInrForDay,
  listGlobalMarketSnapshots,
  saveGlobalMarketSnapshot,
  saveIndicatorSyncMeta,
  saveIndmoneyApiMeta,
  saveIpoVideoScanMeta,
  saveKiteConnectMeta,
  saveMorningEventsRefreshMeta,
  saveOptionChainMeta,
  saveUsdInrMeta,
} from './marketGlobal.mjs';
import { getIpoVideoScanMeta } from './marketGlobal.mjs';

const VALID_YT_VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const VALID_VIDEO_TYPES = new Set(['review', 'comparison', 'listing_strategy']);
const VALID_VERDICT_CODES = new Set(['APPLY_BOTH', 'APPLY_LONG_TERM', 'APPLY_LISTING', 'WAIT_DAY3', 'NEUTRAL', 'AVOID']);
const VALID_ANALYSIS_SOURCES = new Set(['llm_transcript', 'auto_transcript']);

const ALLOWED_IPO_APPLY_HOSTS = new Set([
  'kite.zerodha.com',
  'zerodha.com',
  'www.nseindia.com',
  'www.bseindia.com',
]);

const IPO_PRUNE_INTERVAL_MS = 60 * 60 * 1000;
let lastIpoPruneAt = 0;
let lastIpoPruneDay = '';
let lastIpoPruneDbTok = '';

function allowlistIpoApplyUrl(safeUrl) {
  if (!safeUrl) return null;
  try {
    const u = new URL(safeUrl);
    if (u.port && u.port !== '443') return null;
    return ALLOWED_IPO_APPLY_HOSTS.has(u.hostname.toLowerCase()) ? u.toString() : null;
  } catch {
    return null;
  }
}

function sanitizeIpoTextArray(arr, maxItems = 20, maxItemLen = 300) {
  if (!Array.isArray(arr)) return [];
  const out = [];
  for (const item of arr) {
    if (typeof item !== 'string') continue;
    const clean = item.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, maxItemLen);
    if (!clean) continue;
    out.push(clean);
    if (out.length >= maxItems) break;
  }
  return out;
}

function sanitizeIpoTextList(rawJson, maxItems = 20, maxItemLen = 300) {
  return sanitizeIpoTextArray(parseJsonSafe(rawJson, []), maxItems, maxItemLen);
}

export function pruneExpiredIpos(retentionDays = 14, { force = true } = {}) {
  const rawRet = optNum(retentionDays);
  const keepDays = Math.min(365, Math.max(1, rawRet != null && rawRet > 0 ? rawRet : 14));
  const nowMs = Date.now();
  const todayIso = getIstDay(new Date(nowMs));
  const cutoffIso = getIstDay(new Date(nowMs - keepDays * 86400_000));

  const curDbTok = getDbVersionToken();
  if (!force && lastIpoPruneDay === todayIso && lastIpoPruneDbTok === curDbTok && nowMs - lastIpoPruneAt < IPO_PRUNE_INTERVAL_MS) {
    return { flipped: 0, deleted: 0, todayIso, cutoffIso, skipped: true };
  }

  const needsWork = db.prepare(
    `SELECT 1 FROM ipos
     WHERE (
       status = 'upcoming'
       AND open_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
       AND open_date <= ?
       AND (
         close_date IS NULL OR close_date = ''
         OR (close_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND close_date >= ?)
       )
     ) OR (
       status IN ('open', 'upcoming', 'closed')
       AND (
         (close_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND close_date < ?)
         OR ((close_date IS NULL OR close_date = '') AND listing_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND listing_date <= ?)
       )
       AND status != CASE
         WHEN listing_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND listing_date <= ? THEN 'listed'
         ELSE 'closed'
       END
     ) OR (
       status IN ('closed', 'listed')
       AND (
         (close_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND close_date < ?)
         OR ((close_date IS NULL OR close_date = '') AND listing_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND listing_date < ?)
       )
     )
     LIMIT 1`
  ).get(todayIso, todayIso, todayIso, todayIso, todayIso, cutoffIso, cutoffIso);

  const dbTok = getDbVersionToken();
  if (!needsWork) {
    lastIpoPruneAt = nowMs;
    lastIpoPruneDay = todayIso;
    lastIpoPruneDbTok = dbTok;
    return { flipped: 0, deleted: 0, todayIso, cutoffIso };
  }

  let flipped = 0;
  let deleted = 0;
  // Use BEGIN IMMEDIATE via withWriteTx so concurrent IPO readers never race on stale transitions
  withWriteTx(() => {
    // Move past-close (or close-date-less past-listing) IPOs to 'closed' or 'listed' before opening, so already-listed upcoming rows transition once
    // Restrict lexicographic date comparison strictly to YYYY-MM-DD ISO dates so 'TBA' or '15 Dec 2026' are never mis-pruned
    const settled = db.prepare(
      `UPDATE ipos
       SET status = CASE
         WHEN listing_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND listing_date <= ? THEN 'listed'
         ELSE 'closed'
       END
       WHERE status IN ('open', 'upcoming', 'closed')
         AND (
           (close_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND close_date < ?)
           OR ((close_date IS NULL OR close_date = '') AND listing_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND listing_date <= ?)
         )
         AND status != CASE
           WHEN listing_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND listing_date <= ? THEN 'listed'
           ELSE 'closed'
         END`
    ).run(todayIso, todayIso, todayIso, todayIso).changes;

    // Move remaining 'upcoming' IPOs whose open_date has arrived (and close_date not yet passed) to 'open'
    flipped = settled + db.prepare(
      `UPDATE ipos
       SET status = 'open'
       WHERE status = 'upcoming'
         AND open_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
         AND open_date <= ?
         AND (
           close_date IS NULL OR close_date = ''
           OR (close_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND close_date >= ?)
         )`
    ).run(todayIso, todayIso).changes;

    // Delete closed/listed IPOs whose close_date (fallback listing_date) is older than retentionDays (14 days)
    deleted = db.prepare(
      `DELETE FROM ipos
       WHERE status IN ('closed', 'listed')
         AND (
           (close_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND close_date < ?)
           OR ((close_date IS NULL OR close_date = '') AND listing_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND listing_date < ?)
         )`
    ).run(cutoffIso, cutoffIso).changes;

    if (deleted > 0) {
      db.prepare('DELETE FROM ipo_video_analyses WHERE ipo_id NOT IN (SELECT id FROM ipos)').run();
    }
  });
  lastIpoPruneAt = nowMs;
  lastIpoPruneDay = todayIso;
  lastIpoPruneDbTok = getDbVersionToken();

  return { flipped, deleted, todayIso, cutoffIso };
}

function cleanVideoText(raw, maxLen = 1500) {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, maxLen);
}

function mapIpoVideoRow(r) {
  if (!r || !VALID_YT_VIDEO_ID_RE.test(String(r.video_id || ''))) return null;
  const videoId = String(r.video_id);
  const verdictCode = VALID_VERDICT_CODES.has(r.verdict_code) ? r.verdict_code : 'NEUTRAL';
  const videoType = VALID_VIDEO_TYPES.has(r.video_type) ? r.video_type : 'review';
  return {
    ipoId: String(r.ipo_id || ''),
    videoId,
    channelId: cleanVideoText(r.channel_id || 'UCZ56bfzgD7hIYGZ2k5SEtbA', 64),
    channelHandle: cleanVideoText(r.channel_handle || '@VibhorVarshney', 64),
    channelName: cleanVideoText(r.channel_name || 'Vibhor Varshney', 80),
    videoTitle: cleanVideoText(r.video_title || '', 260),
    videoUrl: `https://www.youtube.com/watch?v=${videoId}`,
    videoType,
    publishedAt: cleanVideoText(r.published_at || '', 40) || null,
    durationSec: Math.max(0, Math.floor(safeNum(r.duration_sec, 0))),
    verdictCode,
    verdictLabel: cleanVideoText(r.verdict_label || '', 120),
    expectedListingGain: cleanVideoText(r.expected_listing_gain || '', 80) || null,
    expectedSubscription: cleanVideoText(r.expected_subscription || '', 120) || null,
    gmpMentioned: cleanVideoText(r.gmp_mentioned || '', 100) || null,
    summary: cleanVideoText(r.summary || '', 2000),
    listingStrategy: cleanVideoText(r.listing_strategy || '', 1800) || null,
    keyPositives: sanitizeIpoTextList(r.key_positives_json, 10, 320),
    keyRisks: sanitizeIpoTextList(r.key_risks_json, 10, 320),
    analysisSource: VALID_ANALYSIS_SOURCES.has(r.analysis_source) ? r.analysis_source : 'llm_transcript',
    analyzedAt: cleanVideoText(r.analyzed_at || '', 40) || null,
  };
}

export function buildIpoVideoSummary(analyses) {
  if (!Array.isArray(analyses) || !analyses.length) return null;
  const ranked = [...analyses].sort((a, b) => {
    const srcScore = (x) => (x.analysisSource === 'llm_transcript' ? 1 : 0);
    if (srcScore(b) !== srcScore(a)) return srcScore(b) - srcScore(a);
    const typeScore = (x) => (x.videoType === 'comparison' ? 2 : x.videoType === 'review' ? 1 : 0);
    if (typeScore(b) !== typeScore(a)) return typeScore(b) - typeScore(a);
    return String(b.publishedAt || b.analyzedAt || '').localeCompare(String(a.publishedAt || a.analyzedAt || ''));
  });
  const primary = ranked[0];
  const listingVid = analyses.find((a) => a.videoType === 'listing_strategy' && a.listingStrategy)
    || analyses.find((a) => a.listingStrategy);
  const latestWithSub = analyses.find((a) => a.videoType === 'listing_strategy' && a.expectedSubscription)
    || primary;
  const dedup = (lists, maxItems = 6) => {
    const out = [];
    const seen = new Set();
    for (const arr of lists) {
      for (const item of arr || []) {
        const key = item.toLowerCase().slice(0, 64);
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(item);
        if (out.length >= maxItems) return out;
      }
    }
    return out;
  };
  return {
    channelName: primary.channelName,
    channelHandle: primary.channelHandle,
    verdictCode: primary.verdictCode,
    verdictLabel: primary.verdictLabel,
    expectedListingGain: primary.expectedListingGain || listingVid?.expectedListingGain || null,
    expectedSubscription: latestWithSub?.expectedSubscription || primary.expectedSubscription || null,
    gmpMentioned: primary.gmpMentioned || null,
    summary: primary.summary,
    listingStrategy: listingVid?.listingStrategy || primary.listingStrategy || null,
    keyPositives: dedup(ranked.map((a) => a.keyPositives), 6),
    keyRisks: dedup(ranked.map((a) => a.keyRisks), 6),
    primaryVideoId: primary.videoId,
    primaryVideoUrl: primary.videoUrl,
    primaryVideoTitle: primary.videoTitle,
    videoCount: analyses.length,
    latestPublishedAt: analyses
      .map((a) => a.publishedAt)
      .filter(Boolean)
      .sort()
      .pop() || null,
    analyzedAt: primary.analyzedAt,
    analysisSource: primary.analysisSource,
  };
}

export function listIpoVideoAnalyses(ipoId = null) {
  const rows = ipoId
    ? db.prepare("SELECT * FROM ipo_video_analyses WHERE ipo_id = ? ORDER BY COALESCE(published_at, '') DESC, analyzed_at DESC").all(String(ipoId))
    : db.prepare("SELECT * FROM ipo_video_analyses ORDER BY COALESCE(published_at, '') DESC, analyzed_at DESC").all();
  return rows.map(mapIpoVideoRow).filter(Boolean);
}

export function upsertIpoVideoAnalyses(entries, { overwriteLlm = false } = {}) {
  if (!Array.isArray(entries) || !entries.length) return { written: 0 };
  const nowIso = new Date().toISOString();
  const stmt = db.prepare(
    `INSERT INTO ipo_video_analyses (
       ipo_id, video_id, channel_id, channel_handle, channel_name,
       video_title, video_url, video_type, published_at, duration_sec,
       verdict_code, verdict_label, expected_listing_gain, expected_subscription,
       gmp_mentioned, summary, listing_strategy, key_positives_json, key_risks_json,
       analysis_source, analyzed_at
     ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT(ipo_id, video_id) DO UPDATE SET
       channel_id = excluded.channel_id,
       channel_handle = excluded.channel_handle,
       channel_name = excluded.channel_name,
       video_title = excluded.video_title,
       video_url = excluded.video_url,
       video_type = excluded.video_type,
       published_at = COALESCE(excluded.published_at, ipo_video_analyses.published_at),
       duration_sec = CASE WHEN excluded.duration_sec > 0 THEN excluded.duration_sec ELSE ipo_video_analyses.duration_sec END,
       verdict_code = CASE WHEN (? = 1 OR excluded.analysis_source = 'llm_transcript' OR ipo_video_analyses.analysis_source != 'llm_transcript') THEN excluded.verdict_code ELSE ipo_video_analyses.verdict_code END,
       verdict_label = CASE WHEN (? = 1 OR excluded.analysis_source = 'llm_transcript' OR ipo_video_analyses.analysis_source != 'llm_transcript') THEN excluded.verdict_label ELSE ipo_video_analyses.verdict_label END,
       expected_listing_gain = CASE WHEN (? = 1 OR excluded.analysis_source = 'llm_transcript' OR ipo_video_analyses.analysis_source != 'llm_transcript') THEN excluded.expected_listing_gain ELSE ipo_video_analyses.expected_listing_gain END,
       expected_subscription = CASE WHEN (? = 1 OR excluded.analysis_source = 'llm_transcript' OR ipo_video_analyses.analysis_source != 'llm_transcript') THEN excluded.expected_subscription ELSE ipo_video_analyses.expected_subscription END,
       gmp_mentioned = CASE WHEN (? = 1 OR excluded.analysis_source = 'llm_transcript' OR ipo_video_analyses.analysis_source != 'llm_transcript') THEN excluded.gmp_mentioned ELSE ipo_video_analyses.gmp_mentioned END,
       summary = CASE WHEN (? = 1 OR excluded.analysis_source = 'llm_transcript' OR ipo_video_analyses.analysis_source != 'llm_transcript') THEN excluded.summary ELSE ipo_video_analyses.summary END,
       listing_strategy = CASE WHEN (? = 1 OR excluded.analysis_source = 'llm_transcript' OR ipo_video_analyses.analysis_source != 'llm_transcript') THEN excluded.listing_strategy ELSE ipo_video_analyses.listing_strategy END,
       key_positives_json = CASE WHEN (? = 1 OR excluded.analysis_source = 'llm_transcript' OR ipo_video_analyses.analysis_source != 'llm_transcript') THEN excluded.key_positives_json ELSE ipo_video_analyses.key_positives_json END,
       key_risks_json = CASE WHEN (? = 1 OR excluded.analysis_source = 'llm_transcript' OR ipo_video_analyses.analysis_source != 'llm_transcript') THEN excluded.key_risks_json ELSE ipo_video_analyses.key_risks_json END,
       analysis_source = CASE WHEN (? = 1 OR excluded.analysis_source = 'llm_transcript' OR ipo_video_analyses.analysis_source != 'llm_transcript') THEN excluded.analysis_source ELSE ipo_video_analyses.analysis_source END,
       analyzed_at = CASE WHEN (? = 1 OR excluded.analysis_source = 'llm_transcript' OR ipo_video_analyses.analysis_source != 'llm_transcript') THEN excluded.analyzed_at ELSE ipo_video_analyses.analyzed_at END`
  );
  const forceFlag = overwriteLlm ? 1 : 0;
  let written = 0;
  withWriteTx(() => {
    for (const raw of entries) {
      if (!raw || typeof raw !== 'object') continue;
      const ipoId = cleanVideoText(raw.ipoId || raw.ipo_id || '', 120);
      const videoId = String(raw.videoId || raw.video_id || '').trim();
      if (!ipoId || !VALID_YT_VIDEO_ID_RE.test(videoId)) continue;
      const videoTitle = cleanVideoText(raw.videoTitle || raw.video_title || '', 260) || `IPO Review (${videoId})`;
      const videoUrl = `https://www.youtube.com/watch?v=${videoId}`;
      const videoType = VALID_VIDEO_TYPES.has(raw.videoType || raw.video_type)
        ? (raw.videoType || raw.video_type)
        : 'review';
      const verdictCode = VALID_VERDICT_CODES.has(raw.verdictCode || raw.verdict_code)
        ? (raw.verdictCode || raw.verdict_code)
        : 'NEUTRAL';
      const verdictLabel = cleanVideoText(raw.verdictLabel || raw.verdict_label || verdictCode, 120);
      const analysisSource = VALID_ANALYSIS_SOURCES.has(raw.analysisSource || raw.analysis_source)
        ? (raw.analysisSource || raw.analysis_source)
        : 'llm_transcript';
      const posList = sanitizeIpoTextArray(raw.keyPositives, 10, 320);
      const riskList = sanitizeIpoTextArray(raw.keyRisks, 10, 320);
      const dur = Math.max(0, Math.min(86_400, Math.floor(safeNum(raw.durationSec ?? raw.duration_sec, 0))));
      stmt.run(
        ipoId,
        videoId,
        cleanVideoText(raw.channelId || raw.channel_id || 'UCZ56bfzgD7hIYGZ2k5SEtbA', 64),
        cleanVideoText(raw.channelHandle || raw.channel_handle || '@VibhorVarshney', 64),
        cleanVideoText(raw.channelName || raw.channel_name || 'Vibhor Varshney', 80),
        videoTitle,
        videoUrl,
        videoType,
        cleanVideoText(raw.publishedAt || raw.published_at || '', 40) || null,
        dur,
        verdictCode,
        verdictLabel,
        cleanVideoText(raw.expectedListingGain || raw.expected_listing_gain || '', 80) || null,
        cleanVideoText(raw.expectedSubscription || raw.expected_subscription || '', 120) || null,
        cleanVideoText(raw.gmpMentioned || raw.gmp_mentioned || '', 100) || null,
        cleanVideoText(raw.summary || '', 2000),
        cleanVideoText(raw.listingStrategy || raw.listing_strategy || '', 1800) || null,
        JSON.stringify(posList),
        JSON.stringify(riskList),
        analysisSource,
        cleanVideoText(raw.analyzedAt || raw.analyzed_at || nowIso, 40) || nowIso,
        forceFlag, forceFlag, forceFlag, forceFlag, forceFlag, forceFlag, forceFlag, forceFlag, forceFlag, forceFlag, forceFlag
      );
      written += 1;
    }
  });
  return { written };
}

export function getIpos() {
  pruneExpiredIpos(14, { force: false });
  const upd = db.prepare("SELECT value FROM meta WHERE key = 'ipos_updated_at'").get()?.value || null;
  const src = db.prepare("SELECT value FROM meta WHERE key = 'ipos_source'").get()?.value || '';
  const rows = db.prepare(`SELECT * FROM ipos ORDER BY CASE status WHEN 'open' THEN 0 WHEN 'upcoming' THEN 1 WHEN 'closed' THEN 2 ELSE 3 END, COALESCE(NULLIF(open_date, ''), '9999-12-31') ASC, name ASC`).all();
  const vidRows = listIpoVideoAnalyses();
  const vidsByIpo = new Map();
  for (const v of vidRows) {
    if (!vidsByIpo.has(v.ipoId)) vidsByIpo.set(v.ipoId, []);
    vidsByIpo.get(v.ipoId).push(v);
  }
  return {
    updatedAt: upd,
    source: src,
    videoScan: getIpoVideoScanMeta(),
    items: rows.map((r) => {
      const videoAnalyses = vidsByIpo.get(r.id) || [];
      return {
        id: r.id,
        name: r.name,
        sym: r.sym || '',
        market: r.market || 'IN',
        exch: r.exch || (r.market === 'US' ? 'US' : 'NSE / BSE'),
        board: r.board || (r.market === 'US' ? 'IPO' : 'Mainboard'),
        sector: r.sector || '',
        status: r.status || 'upcoming',
        currency: r.currency || (r.market === 'US' ? 'USD' : 'INR'),
        priceBand: r.price_band || 'TBA',
        priceLow: r.price_low,
        priceHigh: r.price_high,
        faceValue: r.face_value || null,
        lotSize: r.lot_size,
        minInvestment: r.min_investment || null,
        issueSize: r.issue_size || 'TBA',
        freshIssue: r.fresh_issue || null,
        ofsIssue: r.ofs_issue || null,
        openDate: r.open_date || null,
        closeDate: r.close_date || null,
        allotmentDate: r.allotment_date || null,
        refundDate: r.refund_date || null,
        listingDate: r.listing_date || null,
        gmp: r.gmp || null,
        subscription: (() => {
          const subObj = parseJsonSafe(r.subscription_json, null);
          return subObj && typeof subObj === 'object' && !Array.isArray(subObj) ? subObj : null;
        })(),
        registrar: r.registrar || null,
        leadManagers: r.lead_managers || null,
        valuation: r.valuation || null,
        about: r.about || '',
        objectives: r.objectives || '',
        strengths: sanitizeIpoTextList(r.strengths_json),
        risks: sanitizeIpoTextList(r.risks_json),
        applyUrl: allowlistIpoApplyUrl(sanitizeHttpsUrl(r.apply_url, 1024)),
        videoAnalyses,
        videoSummary: buildIpoVideoSummary(videoAnalyses),
      };
    }),
  };
}

export function getCorporateActions() {
  const upd = db.prepare("SELECT value FROM meta WHERE key = 'corporate_actions_updated_at'").get()?.value || null;
  const src = db.prepare("SELECT value FROM meta WHERE key = 'corporate_actions_source'").get()?.value || '';
  const rows = db.prepare('SELECT * FROM corporate_actions ORDER BY ex_date ASC, pay_date ASC').all();
  return {
    updatedAt: upd,
    source: src,
    items: rows.map((r) => ({
      id: r.id,
      sym: r.sym,
      market: r.market || 'IN',
      exch: r.exch || 'NSE',
      type: r.type,
      title: r.title,
      detail: r.detail,
      amountPerShare: r.amount_per_share,
      currency: r.currency || 'INR',
      exDate: r.ex_date,
      recordDate: r.record_date,
      payDate: r.pay_date,
      status: r.status || 'confirmed',
    })),
  };
}



const VALID_METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD']);
const API_HIT_FLUSH_INTERVAL_MS = 15_000;
const API_HIT_FAIL_BACKOFF_MS = 10_000;
const MAX_BUFFERED_API_KEYS = 2000;
const pendingApiHits = new Map();
let lastApiFlushFailAt = 0;

export function flushApiHits() {
  if (!pendingApiHits.size) return 0;
  const batch = [...pendingApiHits.values()];
  pendingApiHits.clear();
  const stmt = db.prepare(
    `INSERT INTO api_metrics (day, method, endpoint, hits, ok_count, err_count, last_hit_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(day, method, endpoint) DO UPDATE SET
       hits = hits + excluded.hits,
       ok_count = ok_count + excluded.ok_count,
       err_count = err_count + excluded.err_count,
       last_hit_at = CASE WHEN excluded.last_hit_at > api_metrics.last_hit_at THEN excluded.last_hit_at ELSE api_metrics.last_hit_at END`
  );
  try {
    let totalChanges = 0;
    withWriteTx(() => {
      for (const item of batch) {
        totalChanges += Number(stmt.run(item.day, item.method, item.endpoint, item.hits, item.ok, item.err, item.lastHitAt)?.changes || 0);
      }
    });
    if (totalChanges > 0) noteIgnoredMetricsChanges(totalChanges);
    lastApiFlushFailAt = 0;
    return batch.length;
  } catch {
    lastApiFlushFailAt = Date.now();
    // Re-queue failed batch so hits are not silently dropped under transient lock contention
    for (const item of batch) {
      const k = `${item.day}|${item.method}|${item.endpoint}`;
      const cur = pendingApiHits.get(k);
      if (cur) {
        cur.hits += item.hits;
        cur.ok += item.ok;
        cur.err += item.err;
        if (item.lastHitAt > cur.lastHitAt) cur.lastHitAt = item.lastHitAt;
      } else if (pendingApiHits.size < MAX_BUFFERED_API_KEYS) {
        pendingApiHits.set(k, item);
      }
    }
    return 0;
  }
}

const apiHitFlushTimer = setInterval(() => {
  try { flushApiHits(); } catch {}
}, API_HIT_FLUSH_INTERVAL_MS);
if (typeof apiHitFlushTimer.unref === 'function') apiHitFlushTimer.unref();
process.once('beforeExit', () => {
  try { flushApiHits(); } catch {}
});

export function recordApiHit(methodRaw, endpointRaw, statusCode) {
  const method = String(methodRaw || 'GET').toUpperCase();
  if (!VALID_METHODS.has(method)) return;
  const endpoint = String(endpointRaw || '/api/').trim().slice(0, 100);
  if (!endpoint.startsWith('/api/')) return;
  const code = Number(statusCode || 0);
  const isErr = code >= 400 ? 1 : 0;
  const isOk = isErr ? 0 : 1;
  const now = new Date();
  const day = getIstDay(now);
  const lastHitAt = now.toISOString();
  const key = `${day}|${method}|${endpoint}`;
  const cur = pendingApiHits.get(key);
  if (cur) {
    cur.hits += 1;
    cur.ok += isOk;
    cur.err += isErr;
    cur.lastHitAt = lastHitAt;
  } else {
    if (pendingApiHits.size >= MAX_BUFFERED_API_KEYS) {
      if (Date.now() - lastApiFlushFailAt >= API_HIT_FAIL_BACKOFF_MS) {
        flushApiHits();
      }
      if (pendingApiHits.size >= MAX_BUFFERED_API_KEYS) {
        // Evict oldest key so pendingApiHits stays strictly bounded under persistent DB failure
        pendingApiHits.delete(pendingApiHits.keys().next().value);
      }
    }
    pendingApiHits.set(key, { day, method, endpoint, hits: 1, ok: isOk, err: isErr, lastHitAt });
  }
}

export function getApiMetrics(daysRaw = 14) {
  flushApiHits();
  const rawD = optNum(daysRaw);
  const windowDays = Math.min(90, Math.max(1, rawD != null && rawD >= 1 ? Math.floor(rawD) : 14));
  const pruneCutoff = getIstDay(new Date(Date.now() - 90 * 86400000));
  if (db.prepare('SELECT 1 FROM api_metrics WHERE day < ? LIMIT 1').get(pruneCutoff)) {
    db.prepare('DELETE FROM api_metrics WHERE day < ?').run(pruneCutoff);
  }

  const cutoff = getIstDay(new Date(Date.now() - (windowDays - 1) * 86400000));
  const rows = db
    .prepare(
      `SELECT day, method, endpoint, hits, ok_count, err_count, last_hit_at
       FROM api_metrics
       WHERE day >= ?
       ORDER BY day DESC, hits DESC, endpoint ASC`
    )
    .all(cutoff);

  const byDay = {};
  const epMap = new Map();
  let totalHits = 0;
  let totalOk = 0;
  let totalErr = 0;

  for (const r of rows) {
    const hits = Number(r.hits || 0);
    const ok = Number(r.ok_count || 0);
    const err = Number(r.err_count || 0);
    totalHits += hits;
    totalOk += ok;
    totalErr += err;

    if (!byDay[r.day]) byDay[r.day] = { day: r.day, total: 0, ok: 0, err: 0, endpoints: [] };
    byDay[r.day].total += hits;
    byDay[r.day].ok += ok;
    byDay[r.day].err += err;
    byDay[r.day].endpoints.push({
      method: r.method,
      endpoint: r.endpoint,
      hits,
      ok,
      err,
      lastHitAt: r.last_hit_at,
    });

    const key = `${r.method} ${r.endpoint}`;
    const cur = epMap.get(key) || {
      key,
      method: r.method,
      endpoint: r.endpoint,
      hits: 0,
      ok: 0,
      err: 0,
      lastHitAt: r.last_hit_at,
      daily: {},
    };
    cur.hits += hits;
    cur.ok += ok;
    cur.err += err;
    if (r.last_hit_at && (!cur.lastHitAt || r.last_hit_at > cur.lastHitAt)) cur.lastHitAt = r.last_hit_at;
    cur.daily[r.day] = hits;
    epMap.set(key, cur);
  }

  const days = Object.keys(byDay).sort((a, b) => b.localeCompare(a));
  const endpointsSummary = [...epMap.values()].sort((a, b) => b.hits - a.hits || a.endpoint.localeCompare(b.endpoint));

  return {
    windowDays,
    days,
    byDay,
    totals: { hits: totalHits, ok: totalOk, err: totalErr, uniqueEndpoints: endpointsSummary.length },
    endpointsSummary,
  };
}
