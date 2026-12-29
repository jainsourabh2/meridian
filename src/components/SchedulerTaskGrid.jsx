import React from 'react';
import { Play } from 'lucide-react';
import { fmtDateTime } from '../utils/format';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const TIME_TASKS = [
  {
    task: 'auto_snapshot',
    enabledKey: 'autoSnapshotEnabled',
    timeKey: 'autoSnapshotTime',
    defaultTime: '',
    label: 'Daily Equity Snapshot',
    ariaLabel: 'Daily Equity Snapshot time (IST)',
    desc: 'Records daily portfolio value & benchmark close (Mon–Fri IST).',
    runLabel: 'Run now',
  },
  {
    task: 'global_cues_whatsapp',
    enabledKey: 'globalCuesWhatsappEnabled',
    timeKey: 'globalCuesWhatsappTime',
    defaultTime: '08:15',
    label: 'Morning Global Cues (WhatsApp)',
    ariaLabel: 'Morning Global Cues WhatsApp time (IST)',
    desc: 'Auto-sends India pre-open score, est. Nifty gap, global cues & portfolio skew to WhatsApp on NSE trading mornings.',
    runLabel: 'Send now',
  },
  {
    task: 'pre_market',
    enabledKey: 'preMarketDigest',
    timeKey: 'preMarketTime',
    defaultTime: '',
    label: 'Pre-Market Brief',
    ariaLabel: 'Pre-Market Brief time (IST)',
    desc: 'Pushes 08:15 IST Global Cues opening outlook, Nifty 500 regime & overnight brief to Telegram/Webhook.',
    runLabel: 'Run now',
  },
  {
    task: 'post_close',
    enabledKey: 'postCloseDigest',
    timeKey: 'postCloseTime',
    defaultTime: '',
    label: 'Post-Close Summary',
    ariaLabel: 'Post-Close Summary time (IST)',
    desc: 'Daily P&L movers, alerts & breadth summary after 15:30 IST close.',
    runLabel: 'Run now',
  },
];

export default function SchedulerTaskGrid({ cfg, lastRuns, runningTask, onPatch, onRunNow }) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(230px, 100%), 1fr))', gap: 10 }}>
      {TIME_TASKS.map((t) => (
        <div key={t.task} style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 10 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6, fontSize: 'var(--text-xs)', fontWeight: 600 }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <input
                type="checkbox"
                checked={Boolean(cfg[t.enabledKey])}
                onChange={(e) => onPatch({ [t.enabledKey]: e.target.checked })}
              />
              {t.label}
            </label>
            <input
              className="input num"
              type="time"
              aria-label={t.ariaLabel}
              value={cfg[t.timeKey] || t.defaultTime}
              onChange={(e) => onPatch({ [t.timeKey]: e.target.value })}
              style={{ width: 105, padding: '2px 6px' }}
            />
          </div>
          <div className="muted" style={{ fontSize: '0.7rem', marginTop: 4 }}>{t.desc}</div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 8 }}>
            <span className="muted" style={{ fontSize: '0.68rem' }}>
              {lastRuns[t.task]?.at ? `Last: ${fmtDateTime(lastRuns[t.task].at)}` : 'Never run'}
            </span>
            <button
              type="button"
              className="btn btn-ghost"
              style={{ padding: '2px 7px', fontSize: '0.7rem' }}
              disabled={Boolean(runningTask)}
              onClick={() => onRunNow(t.task)}
            >
              <Play size={11} aria-hidden="true" /> {t.runLabel}
            </button>
          </div>
        </div>
      ))}

      <div style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 10 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', fontSize: 'var(--text-xs)', fontWeight: 600, gap: 6 }}>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <input
              type="checkbox"
              checked={Boolean(cfg.weeklyReviewDigest)}
              onChange={(e) => onPatch({ weeklyReviewDigest: e.target.checked })}
            />
            Weekly Review
          </label>
          <select
            className="select input-compact"
            aria-label="Weekly Review day of week"
            value={cfg.weeklyReviewDay}
            onChange={(e) => onPatch({ weeklyReviewDay: Number(e.target.value) })}
            style={{ fontSize: '0.7rem' }}
          >
            {DAYS.map((d, i) => <option key={d} value={i}>{d.slice(0, 3)}</option>)}
          </select>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 6 }}>
          <input
            className="input num"
            type="time"
            aria-label="Weekly Review time (IST)"
            value={cfg.weeklyReviewTime}
            onChange={(e) => onPatch({ weeklyReviewTime: e.target.value })}
            style={{ width: 105, padding: '2px 6px' }}
          />
          <button
            type="button"
            className="btn btn-ghost"
            style={{ padding: '2px 7px', fontSize: '0.7rem' }}
            disabled={Boolean(runningTask)}
            onClick={() => onRunNow('weekly_review')}
          >
            <Play size={11} aria-hidden="true" /> Run now
          </button>
        </div>
        <div className="muted" style={{ fontSize: '0.68rem', marginTop: 6 }}>
          {lastRuns.weekly_review?.at ? `Last: ${fmtDateTime(lastRuns.weekly_review.at)}` : 'Never run'}
        </div>
      </div>
    </div>
  );
}
