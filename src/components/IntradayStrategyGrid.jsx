import React from 'react';
import { optNum } from '../utils/safePrimitives';

export default function IntradayStrategyGrid({ strategies = [], strategyId, activeStrategy, daysCount = 15, onSelectStrategy }) {
  const onRadioKey = (idx) => (e) => {
    if (!strategies.length) return;
    let nextIdx = -1;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') nextIdx = (idx + 1) % strategies.length;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') nextIdx = (idx - 1 + strategies.length) % strategies.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = strategies.length - 1;
    if (nextIdx < 0) return;
    e.preventDefault();
    const next = strategies[nextIdx];
    if (next) onSelectStrategy?.(next.id);
    const group = e.currentTarget.closest('[role="radiogroup"]');
    const radios = group ? group.querySelectorAll('[role="radio"]') : null;
    if (radios && radios[nextIdx]) radios[nextIdx].focus();
  };

  return (
    <>
      <div className="intraday-strategy-bar" role="radiogroup" aria-label="Select intraday strategy">
        {strategies.map((s, idx) => {
          const active = s.id === strategyId;
          const b = s.bench;
          const netPnl = optNum(b?.netPnlPct);
          const pf = optNum(b?.profitFactor);
          return (
            <button
              key={s.id}
              type="button"
              role="radio"
              aria-checked={active}
              className={`intraday-strat-card ${active ? 'active' : ''}`}
              onKeyDown={onRadioKey(idx)}
              onClick={() => onSelectStrategy?.(s.id)}
            >
              <span className="intraday-strat-card-top">
                <strong className="intraday-strat-title-wrap">
                  {s.shortName}
                  {s.badge && <span className="intraday-strat-badge">{s.badge}</span>}
                </strong>
                <span className="intraday-strat-cat">{s.category}</span>
              </span>
              <span className="intraday-strat-card-desc">{s.summary}</span>
              {b && b.trades > 0 && (
                <span className="intraday-strat-metrics num">
                  <span className={netPnl == null ? 'muted' : netPnl >= 0 ? 'pos' : 'neg'}>
                    {daysCount || 15}D {netPnl == null ? '—' : `${netPnl >= 0 ? '+' : ''}${netPnl.toFixed(1)}%`}
                  </span>
                  <span>WR {b.winRatePct != null ? `${b.winRatePct}%` : '—'}</span>
                  <span>PF {pf != null ? pf.toFixed(2) : '—'}</span>
                </span>
              )}
            </button>
          );
        })}
      </div>

      {activeStrategy && (
        <div className="intraday-rules-strip">
          <span><strong className="pos">BUY Rule:</strong> {activeStrategy.buyRule}</span>
          <span><strong className="neg">SELL Rule:</strong> {activeStrategy.sellRule}</span>
        </div>
      )}
    </>
  );
}
