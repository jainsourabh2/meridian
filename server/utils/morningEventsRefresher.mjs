import * as store from '../../db.mjs';
import { ROOT, isUsHolding } from '../config.mjs';
import { createAntigravityConversation } from '../prompts.mjs';
import {
  UNTRUSTED_DATA_GUARD,
  makeTempJsonPath,
  sanitizeSym,
  unlinkTempFiles,
} from '../security.mjs';

export const DAILY_MORNING_EVENTS_HHMM = '07:00';

const MIN_RUN_GAP_MS = 120_000;
const FAIL_COOLDOWN_MS = 120_000;

let inflightRun = null;
let lastFailAt = 0;

export function getMorningEventsRefreshStatus() {
  const meta = store.getMorningEventsRefreshMeta();
  const ipos = store.getIpos();
  const ca = store.getCorporateActions();
  return {
    scheduleHhmm: DAILY_MORNING_EVENTS_HHMM,
    running: Boolean(inflightRun),
    ...meta,
    ipoCount: Array.isArray(ipos?.items) ? ipos.items.length : 0,
    iposUpdatedAt: ipos?.updatedAt || null,
    caCount: Array.isArray(ca?.items) ? ca.items.length : 0,
    caUpdatedAt: ca?.updatedAt || null,
  };
}

function buildIposRefreshPrompt(today, ipoTmp) {
  return [
    `Refresh the upcoming, currently open, and recently closed IPO calendar for India (Mainboard, InvIT, SME) and US (NASDAQ, NYSE) as of ${today}.`,
    '',
    '1. Use search_web to check Chittorgarh / InvestorGain / Groww / exchange filings for India open & upcoming IPOs: price band, lot size, min retail investment, issue size (fresh vs OFS), face value, open/close/allotment/refund/listing dates, live subscription (QIB/NII/Retail/Total if open/closed), indicative GMP, registrar, lead managers, business overview, objectives, strengths, and risks.',
    '2. Use search_web to check upcoming US IPOs (NASDAQ / NYSE) and active S-1 filings: ticker, expected price range, deal size, expected date/window, underwriters, valuation, business overview, strengths, and risks.',
    `3. Never fabricate dates, prices, or GMP; use null or "TBA" if not announced. For applyUrl use ONLY official kite.zerodha.com, zerodha.com, www.nseindia.com, or www.bseindia.com HTTPS links (or null). Save to "${ipoTmp}" (already created mode 0600) with schema { "updatedAt": "<ISO>", "source": "<sources>", "items": [{ "id", "name", "sym", "market": "IN"|"US", "exch", "board": "Mainboard"|"SME"|"InvIT"|"IPO", "sector", "status": "open"|"upcoming"|"closed"|"listed", "currency": "INR"|"USD", "priceBand", "priceLow", "priceHigh", "faceValue", "lotSize", "minInvestment", "issueSize", "freshIssue", "ofsIssue", "openDate", "closeDate", "allotmentDate", "refundDate", "listingDate", "gmp", "subscription": { "qib", "nii", "retail", "total" }|null, "registrar", "leadManagers", "valuation", "about", "objectives", "strengths": [...], "risks": [...], "applyUrl" }] }.`,
    `4. Save into SQLite and unconditionally delete the temporary file by running: python3 "${ROOT}/save_ipos.py" --file "${ipoTmp}"; rm -f "${ipoTmp}"`,
    '',
    UNTRUSTED_DATA_GUARD,
  ].join('\n');
}

function buildCorporateActionsRefreshPrompt(today, plus90, caTmp, sub) {
  const lightHoldings = sub ? store.getHoldingLightRows(sub) : [];
  const inSyms = lightHoldings
    .filter((h) => !isUsHolding(h))
    .map((h) => sanitizeSym(String(h.sym || '').trim().toUpperCase().replace(/\.(?:IN|NS|BO)$/i, '')))
    .filter(Boolean);
  const usSyms = lightHoldings
    .filter((h) => isUsHolding(h))
    .map((h) => sanitizeSym(String(h.sym || '').trim().toUpperCase().replace(/\.US$/i, '')))
    .filter(Boolean);
  return [
    `Refresh upcoming corporate actions (dividends, bonus, splits, rights, earnings, buybacks) for India and US equities from ${today} to ${plus90}.`,
    ...(inSyms.length ? [`India holdings (${inSyms.length}): ${inSyms.join(', ')}`] : []),
    ...(usSyms.length ? [`US holdings (${usSyms.length}): ${usSyms.join(', ')}`] : []),
    '',
    `1. Use web search (and "nse-bhavcopy" MCP if connected) for India upcoming corporate actions from ${today} to ${plus90}.`,
    `2. Use search_web for US ex-dividend dates, upcoming payouts, and splits from ${today} to ${plus90}.`,
    `3. Write to "${caTmp}" (already created mode 0600) with schema { "updatedAt": "<ISO>", "source": "<sources>", "items": [{ "id", "sym", "market", "exch", "type", "title", "detail", "amountPerShare", "currency", "exDate", "recordDate", "payDate", "status" }] } (status="confirmed" or "estimated").`,
    `4. Save into SQLite (data/meridian.db) and unconditionally delete the temporary file with: python3 "${ROOT}/save_corporate_actions.py" --file "${caTmp}" --merge; rm -f "${caTmp}"`,
    '',
    UNTRUSTED_DATA_GUARD,
  ].join('\n');
}

export async function triggerMorningEventsRefresh({
  triggerSource = 'scheduled_0700',
  force = false,
  sub = null,
} = {}) {
  if (inflightRun) {
    return { ok: true, alreadyRunning: true, status: getMorningEventsRefreshStatus() };
  }
  const nowMs = Date.now();
  const prev = store.getMorningEventsRefreshMeta();
  const lastRunMs = prev?.lastRunAt ? Date.parse(prev.lastRunAt) : 0;
  if (!force) {
    if (lastFailAt && nowMs - lastFailAt < FAIL_COOLDOWN_MS) {
      return { ok: false, cooldown: true, error: 'Morning refresh recently failed; retrying shortly.', status: getMorningEventsRefreshStatus() };
    }
    if (Number.isFinite(lastRunMs) && lastRunMs > 0 && nowMs - lastRunMs < MIN_RUN_GAP_MS) {
      return { ok: true, skipped: true, status: getMorningEventsRefreshStatus() };
    }
  }

  const runPromise = (async () => {
    const today = store.getIstDay();
    const plus90 = store.getIstDay(new Date(Date.now() + 95 * 86400_000));
    const ipoTmp = makeTempJsonPath('meridian-ipos');
    const caTmp = makeTempJsonPath('meridian-ca');
    try {
      const [ipoRes, caRes] = await Promise.all([
        createAntigravityConversation({
          title: 'Meridian morning IPO calendar refresh',
          tags: ['meridian', 'ipos', 'scheduled'],
          prompt: buildIposRefreshPrompt(today, ipoTmp),
        }),
        createAntigravityConversation({
          title: 'Meridian morning corporate actions refresh',
          tags: ['meridian', 'corporate-actions', 'scheduled'],
          prompt: buildCorporateActionsRefreshPrompt(today, plus90, caTmp, sub),
        }),
      ]);
      if (!ipoRes?.ok) unlinkTempFiles(ipoTmp);
      if (!caRes?.ok) unlinkTempFiles(caTmp);

      const iposTriggered = Boolean(ipoRes?.ok);
      const caTriggered = Boolean(caRes?.ok);
      const ok = iposTriggered || caTriggered;
      const errMsg = ok
        ? null
        : (ipoRes?.error || caRes?.error || 'Could not dispatch morning IPO & corporate actions refresh.');
      if (!ok) lastFailAt = Date.now();
      else lastFailAt = 0;

      const isScheduled = String(triggerSource).startsWith('scheduled');
      store.saveMorningEventsRefreshMeta({
        lastRunAt: new Date().toISOString(),
        ...(isScheduled && ok ? { lastScheduledDay: today } : {}),
        triggerSource,
        ok,
        iposTriggered,
        caTriggered,
        error: errMsg,
      });
      return {
        ok,
        iposTriggered,
        caTriggered,
        ...(errMsg ? { error: errMsg } : {}),
        status: getMorningEventsRefreshStatus(),
      };
    } catch (err) {
      unlinkTempFiles(ipoTmp, caTmp);
      lastFailAt = Date.now();
      const msg = String(err?.message || 'Morning refresh failed').slice(0, 240);
      store.saveMorningEventsRefreshMeta({
        lastRunAt: new Date().toISOString(),
        triggerSource,
        ok: false,
        iposTriggered: false,
        caTriggered: false,
        error: msg,
      });
      return { ok: false, error: msg, status: getMorningEventsRefreshStatus() };
    } finally {
      inflightRun = null;
    }
  })();

  inflightRun = runPromise;
  return runPromise;
}
