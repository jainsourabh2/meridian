import { db, getIstDay, parseJsonSafe, withWriteTx } from './connection.mjs';
import { UNSAFE_OBJ_KEYS, safeOptNum, safeStr, stripUnsafeKeys } from './helpers.mjs';

export {
  listPaperPortfolios,
  createPaperPortfolio,
  ensureDefaultPaperPortfolio,
  deletePaperPortfolio,
  reconcilePaperPortfolioCash,
  listPaperTrades,
  openPaperTrade,
  closePaperTrade,
  addPaperCheckin,
  deletePaperTrade,
} from './labsPaper.mjs';

export {
  DEFAULT_CHECKLIST_ITEMS,
  detectFilingRedFlags,
  listFilingNotes,
  createFilingNote,
  deleteFilingNote,
  listConvictionChecklists,
  upsertConvictionChecklist,
  deleteConvictionChecklist,
} from './labsResearch.mjs';

export const DEFAULT_SCHEDULE_CONFIG = {
  enabled: false,
  autoSnapshotTime: '15:40',
  autoSnapshotEnabled: true,
  preMarketTime: '08:15',
  preMarketDigest: false,
  globalCuesWhatsappTime: '08:15',
  globalCuesWhatsappEnabled: false,
  postCloseTime: '15:45',
  postCloseDigest: false,
  weeklyReviewDay: 0, // 0 = Sunday
  weeklyReviewTime: '18:00',
  weeklyReviewDigest: false,
  evaluateAlerts: true,
  evaluateScreens: false,
};

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const safeTime = (v, fb) => {
  const s = safeStr(v).trim();
  return TIME_RE.test(s) ? s : fb;
};

export function sanitizeScheduleConfig(raw) {
  const s = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const dayRaw = safeOptNum(s.weeklyReviewDay);
  return {
    enabled: Boolean(s.enabled),
    autoSnapshotTime: safeTime(s.autoSnapshotTime, DEFAULT_SCHEDULE_CONFIG.autoSnapshotTime),
    autoSnapshotEnabled: s.autoSnapshotEnabled !== false,
    preMarketTime: safeTime(s.preMarketTime, DEFAULT_SCHEDULE_CONFIG.preMarketTime),
    preMarketDigest: Boolean(s.preMarketDigest),
    globalCuesWhatsappTime: safeTime(s.globalCuesWhatsappTime, DEFAULT_SCHEDULE_CONFIG.globalCuesWhatsappTime),
    globalCuesWhatsappEnabled: Boolean(s.globalCuesWhatsappEnabled),
    postCloseTime: safeTime(s.postCloseTime, DEFAULT_SCHEDULE_CONFIG.postCloseTime),
    postCloseDigest: Boolean(s.postCloseDigest),
    weeklyReviewDay: dayRaw != null && Number.isInteger(dayRaw) && dayRaw >= 0 && dayRaw <= 6 ? dayRaw : 0,
    weeklyReviewTime: safeTime(s.weeklyReviewTime, DEFAULT_SCHEDULE_CONFIG.weeklyReviewTime),
    weeklyReviewDigest: Boolean(s.weeklyReviewDigest),
    evaluateAlerts: s.evaluateAlerts !== false,
    evaluateScreens: Boolean(s.evaluateScreens),
  };
}

const parsePlainObj = (raw) => {
  const parsed = parseJsonSafe(raw, {});
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
};

export function getUserSchedule(sub) {
  const row = db.prepare('SELECT config_json, last_runs_json, updated_at FROM user_schedules WHERE sub = ?').get(sub);
  if (!row) {
    return { config: { ...DEFAULT_SCHEDULE_CONFIG }, lastRuns: {}, updatedAt: null };
  }
  return {
    config: sanitizeScheduleConfig(parsePlainObj(row.config_json)),
    lastRuns: parsePlainObj(row.last_runs_json),
    updatedAt: row.updated_at || null,
  };
}

export function saveUserSchedule(sub, rawConfig) {
  const config = sanitizeScheduleConfig(rawConfig);
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO user_schedules (sub, config_json, last_runs_json, updated_at)
     VALUES (?, ?, '{}', ?)
     ON CONFLICT(sub) DO UPDATE SET config_json = excluded.config_json, updated_at = excluded.updated_at`
  ).run(sub, JSON.stringify(config), now);
  return getUserSchedule(sub);
}

export function recordScheduleRun(sub, taskKey, runInfo) {
  const cleanKey = String(taskKey || '').trim().slice(0, 40);
  if (!cleanKey || UNSAFE_OBJ_KEYS.has(cleanKey)) return getUserSchedule(sub).lastRuns;
  const safeInfo = runInfo && typeof runInfo === 'object' && !Array.isArray(runInfo) ? stripUnsafeKeys(runInfo) : {};
  return withWriteTx(() => {
    const cur = getUserSchedule(sub);
    const nextRuns = { ...(cur.lastRuns || {}) };
    const prevEntry = nextRuns[cleanKey] && typeof nextRuns[cleanKey] === 'object' ? nextRuns[cleanKey] : {};
    const day = safeInfo?.day || getIstDay();
    const scheduledDay = safeInfo?.scheduled && safeInfo?.ok !== false
      ? day
      : (prevEntry.scheduledDay || null);
    const sameFailDay = prevEntry.failDay === day;
    const failAttempts = safeInfo?.scheduled && safeInfo?.ok === false
      ? (sameFailDay ? Number(prevEntry.failAttempts || 0) + 1 : 1)
      : (safeInfo?.ok !== false ? 0 : (sameFailDay ? Number(prevEntry.failAttempts || 0) : 0));
    const failDay = failAttempts > 0 ? day : null;
    nextRuns[cleanKey] = {
      ...safeInfo,
      day,
      ...(scheduledDay ? { scheduledDay } : {}),
      ...(failAttempts > 0 ? { failAttempts, failDay } : {}),
      at: new Date().toISOString(),
    };
    const keys = Object.keys(nextRuns);
    if (keys.length > 30) {
      keys.sort((a, b) => String(nextRuns[b]?.at || '').localeCompare(String(nextRuns[a]?.at || '')));
      for (const oldKey of keys.slice(30)) delete nextRuns[oldKey];
    }
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO user_schedules (sub, config_json, last_runs_json, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(sub) DO UPDATE SET last_runs_json = excluded.last_runs_json, updated_at = excluded.updated_at`
    ).run(sub, JSON.stringify(cur.config), JSON.stringify(nextRuns), now);
    return nextRuns;
  });
}

export function listActiveSchedules() {
  return db
    .prepare('SELECT sub, config_json, last_runs_json, updated_at FROM user_schedules')
    .all()
    .map((r) => ({
      sub: r.sub,
      config: sanitizeScheduleConfig(parsePlainObj(r.config_json)),
      lastRuns: parsePlainObj(r.last_runs_json),
      updatedAt: r.updated_at || null,
    }))
    .filter((s) => s.config.enabled || s.config.globalCuesWhatsappEnabled);
}
