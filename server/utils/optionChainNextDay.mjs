/**
 * Post-Close (16:00 IST, 30m after NSE 15:30 close) Dual-Index Option Chain Next-Day Signal Store & Runner.
 * Coordinates single-flight NIFTY 50 + BANKNIFTY chain analysis, SQLite persistence, and schedule metadata.
 */
import * as store from '../../db.mjs';
import { getIstDateAndHhmm } from '../../src/utils/intradayStrategies.js';
import { isTradingDayIso } from '../../src/utils/marketClock.js';
import {
  POST_CLOSE_OC_SIGNAL_HHMM,
  buildDualIndexNextDayBrief,
  getNextTradingDayIso,
} from '../../src/utils/optionChainNextDaySignals.js';

const NEXT_DAY_SIGNALS_META_KEY = 'option_chain_next_day_signals_json';
const VALID_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

let inflightNextDayBrief = null;
let lastScheduledNextDayFail = { day: '', atMs: 0, attempts: 0 };

export { POST_CLOSE_OC_SIGNAL_HHMM };

function getNextScheduledPostCloseSlot(now = new Date()) {
  const { day, hhmm } = getIstDateAndHhmm(now);
  const dow = new Date(`${day}T12:00:00Z`).getUTCDay();
  const isTodayTrading = isTradingDayIso(day, dow).ok;
  if (isTodayTrading && hhmm < POST_CLOSE_OC_SIGNAL_HHMM) {
    return `${day} ${POST_CLOSE_OC_SIGNAL_HHMM} IST`;
  }
  const nextDay = getNextTradingDayIso(day);
  return nextDay ? `${nextDay} ${POST_CLOSE_OC_SIGNAL_HHMM} IST` : `${POST_CLOSE_OC_SIGNAL_HHMM} IST`;
}

export function hasScheduledNextDaySignalsForDay(day) {
  const targetDay = String(day || '').trim();
  if (!VALID_DAY_RE.test(targetDay)) return false;
  if (
    lastScheduledNextDayFail.day === targetDay &&
    (lastScheduledNextDayFail.attempts >= 3 || (Date.now() - lastScheduledNextDayFail.atMs) < 10 * 60_000)
  ) {
    return true;
  }
  const saved = typeof store.getOptionChainMeta === 'function' ? store.getOptionChainMeta(NEXT_DAY_SIGNALS_META_KEY) : null;
  return Boolean(saved && saved.scheduledDay === targetDay && saved.brief?.nifty && saved.brief?.banknifty);
}

export function getStoredNextDaySignals() {
  const now = new Date();
  const { day: todayIst, hhmm } = getIstDateAndHhmm(now);
  const saved = typeof store.getOptionChainMeta === 'function' ? store.getOptionChainMeta(NEXT_DAY_SIGNALS_META_KEY) : null;
  const brief = saved?.brief || null;
  return {
    ok: true,
    brief,
    schedule: {
      scheduledTimeIst: `${POST_CLOSE_OC_SIGNAL_HHMM} IST`,
      ruleLabel: 'Runs automatically 30 min post NSE close (16:00 IST on trading days)',
      lastScheduledDay: saved?.scheduledDay || null,
      lastGeneratedAt: brief?.generatedAt || null,
      nextScheduledRunIst: getNextScheduledPostCloseSlot(now),
      ranTodayScheduled: Boolean(saved?.scheduledDay && saved.scheduledDay === todayIst),
      currentIstHhmm: hhmm,
    },
  };
}

/**
 * Create a single-flight dual-index next-day signal generator backed by `getOptionChainAnalysis`.
 */
export function createNextDaySignalGenerator(getOptionChainAnalysis) {
  return async function generateDualIndexNextDaySignals({ triggerSource = 'manual', force = false } = {}) {
    if (inflightNextDayBrief) return inflightNextDayBrief;

    inflightNextDayBrief = (async () => {
      const now = new Date();
      const { day: sessionDay } = getIstDateAndHhmm(now);
      const isScheduled = triggerSource === 'scheduled_1600';

      const [niftyRes, bnfRes] = await Promise.all([
        getOptionChainAnalysis({ symbol: 'NIFTY', strikes: 25, force }),
        getOptionChainAnalysis({ symbol: 'BANKNIFTY', strikes: 25, force }),
      ]);

      const niftyAnalysis = niftyRes?.ok ? niftyRes.analysis : null;
      const bankNiftyAnalysis = bnfRes?.ok ? bnfRes.analysis : null;

      if (!niftyAnalysis && !bankNiftyAnalysis) {
        if (isScheduled) {
          lastScheduledNextDayFail = {
            day: sessionDay,
            atMs: Date.now(),
            attempts: lastScheduledNextDayFail.day === sessionDay ? lastScheduledNextDayFail.attempts + 1 : 1,
          };
        }
        return {
          ok: false,
          code: niftyRes?.code || bnfRes?.code || 'UNAVAILABLE',
          error: niftyRes?.error || bnfRes?.error || 'Could not load NIFTY or BANKNIFTY option chains for next-day signal generation.',
        };
      }

      const brief = buildDualIndexNextDayBrief({
        niftyAnalysis,
        bankNiftyAnalysis,
        sessionDay,
        nextTradingDay: getNextTradingDayIso(sessionDay),
        generatedAt: now.toISOString(),
        triggerSource,
      });
      brief.sources = {
        nifty: niftyRes?.source || null,
        banknifty: bnfRes?.source || null,
        isLive: Boolean(niftyRes?.isLive || bnfRes?.isLive),
      };

      const prevSaved = typeof store.getOptionChainMeta === 'function' ? store.getOptionChainMeta(NEXT_DAY_SIGNALS_META_KEY) : null;
      const scheduledDay = isScheduled && niftyAnalysis && bankNiftyAnalysis
        ? sessionDay
        : (prevSaved?.scheduledDay || null);

      if (typeof store.saveOptionChainMeta === 'function') {
        try {
          store.saveOptionChainMeta(NEXT_DAY_SIGNALS_META_KEY, {
            scheduledDay,
            updatedAt: now.toISOString(),
            brief,
          });
        } catch {}
      }

      if (isScheduled && niftyAnalysis && bankNiftyAnalysis) {
        lastScheduledNextDayFail = { day: '', atMs: 0, attempts: 0 };
      }

      return {
        ...getStoredNextDaySignals(),
        ok: true,
        brief,
      };
    })().finally(() => {
      inflightNextDayBrief = null;
    });

    return inflightNextDayBrief;
  };
}
