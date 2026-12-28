import React from 'react';
import { TrendingDown, TrendingUp } from 'lucide-react';
import { fmtPct } from '../utils/format';
import { PAPER_CHECKPOINT_DEFS } from '../utils/paperSignalAnalytics';

export function VerdictPill({ verdict, compact = false }) {
  if (verdict === 'right') {
    return (
      <span
        className="pat-pill pat-bull"
        style={{ fontSize: compact ? '0.64rem' : '0.7rem', padding: compact ? '1px 5px' : '2px 7px' }}
      >
        Right ✓
      </span>
    );
  }
  if (verdict === 'wrong') {
    return (
      <span
        className="pat-pill pat-bear"
        style={{ fontSize: compact ? '0.64rem' : '0.7rem', padding: compact ? '1px 5px' : '2px 7px' }}
      >
        Wrong ✗
      </span>
    );
  }
  return (
    <span
      className="pat-pill pat-neut"
      style={{ fontSize: compact ? '0.64rem' : '0.7rem', padding: compact ? '1px 5px' : '2px 7px' }}
    >
      Flat
    </span>
  );
}

export function SidePill({ side }) {
  const isSell = String(side || '').toUpperCase() === 'SELL';
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 3,
        padding: '1px 6px',
        borderRadius: 4,
        fontSize: '0.66rem',
        fontWeight: 700,
        letterSpacing: '0.03em',
        background: isSell ? 'var(--loss-soft)' : 'var(--profit-soft)',
        color: isSell ? 'var(--loss)' : 'var(--profit)',
        border: `1px solid ${isSell ? 'var(--loss)' : 'var(--profit)'}`,
      }}
    >
      {isSell ? <TrendingDown size={10} /> : <TrendingUp size={10} />}
      {isSell ? 'SELL' : 'BUY'}
    </span>
  );
}

export function CheckpointPills({ checkpoints = {}, compact = true }) {
  return (
    <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
      {PAPER_CHECKPOINT_DEFS.map((def) => {
        const cp = checkpoints?.[def.key];
        if (!cp || cp.status === 'pending') {
          return (
            <span
              key={def.key}
              title={cp?.targetDate ? `${def.label} target date: ${cp.targetDate} (${cp.daysRemaining ?? '?'}d left)` : `${def.label} pending`}
              style={{
                padding: compact ? '1px 5px' : '3px 7px',
                borderRadius: 4,
                fontSize: compact ? '0.64rem' : '0.72rem',
                background: 'var(--surface-subtle)',
                color: 'var(--ink-muted)',
                border: '1px solid var(--border)',
              }}
            >
              {def.label}: {cp?.daysRemaining != null ? `${cp.daysRemaining}d` : '—'}
            </span>
          );
        }
        if (cp.status === 'closed_prior') {
          return (
            <span
              key={def.key}
              title={`Trade closed before ${def.label} (${cp.targetDate})`}
              style={{
                padding: compact ? '1px 5px' : '3px 7px',
                borderRadius: 4,
                fontSize: compact ? '0.64rem' : '0.72rem',
                background: 'var(--surface-2)',
                color: 'var(--ink-muted)',
                border: '1px dashed var(--border)',
              }}
            >
              {def.label}: closed
            </span>
          );
        }
        if (cp.status !== 'reached') {
          return (
            <span
              key={def.key}
              title={`No historical price bar near ${cp.targetDate || def.label}`}
              style={{
                padding: compact ? '1px 5px' : '3px 7px',
                borderRadius: 4,
                fontSize: compact ? '0.64rem' : '0.72rem',
                background: 'var(--surface-2)',
                color: 'var(--ink-muted)',
                border: '1px solid var(--border)',
              }}
            >
              {def.label}: n/a
            </span>
          );
        }
        const isRight = cp.verdict === 'right';
        const isWrong = cp.verdict === 'wrong';
        const bg = isRight ? 'var(--profit-soft)' : isWrong ? 'var(--loss-soft)' : 'var(--surface-subtle)';
        const fg = isRight ? 'var(--profit)' : isWrong ? 'var(--loss)' : 'var(--ink-secondary)';
        const mark = isRight ? '✓' : isWrong ? '✗' : '•';
        return (
          <span
            key={def.key}
            className="num"
            title={`${def.label} (${cp.actualDate}): close ${Number.isFinite(Number(cp.price)) ? Number(cp.price).toFixed(2) : cp.price} · directional ${fmtPct(cp.pnlPct, true)} (${cp.verdict})`}
            style={{
              padding: compact ? '1px 5px' : '3px 7px',
              borderRadius: 4,
              fontSize: compact ? '0.64rem' : '0.72rem',
              fontWeight: 600,
              background: bg,
              color: fg,
              border: `1px solid ${isRight || isWrong ? fg : 'var(--border)'}`,
            }}
          >
            {def.label} {fmtPct(cp.pnlPct, true, 1)} {mark}
          </span>
        );
      })}
    </div>
  );
}
