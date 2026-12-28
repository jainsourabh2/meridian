import React from 'react';
import { CalendarClock, CheckCircle2, ClipboardCheck, Trash2 } from 'lucide-react';
import { fmtInr, fmtInrExact, fmtPct, fmtUsd, signalClass } from '../utils/format';
import { optNum } from '../utils/safePrimitives';
import { CheckpointPills, SidePill, VerdictPill } from './PaperTradePills';

const TRADE_FILTERS = [
  ['ALL', 'All'],
  ['OPEN', 'Open'],
  ['CLOSED', 'Closed'],
  ['BUY', 'BUY'],
  ['SELL', 'SELL'],
  ['RIGHT', 'Right ✓'],
  ['WRONG', 'Wrong ✗'],
  ['DUE', 'Due Review'],
];

export default function PaperPositionsTable({
  activePfName,
  pfTrades,
  filteredTrades,
  tradeFilter,
  setTradeFilter,
  busy,
  onOpenCheckin,
  onOpenClose,
  onRemoveTrade,
}) {
  return (
    <>
      {pfTrades.length > 0 && (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          {TRADE_FILTERS.map(([k, lbl]) => (
            <button
              key={k}
              type="button"
              className={`btn ${tradeFilter === k ? 'btn-primary' : 'btn-ghost'}`}
              aria-pressed={tradeFilter === k}
              style={{ padding: '3px 9px', fontSize: '0.72rem' }}
              onClick={() => setTradeFilter(k)}
            >
              {lbl}
            </button>
          ))}
        </div>
      )}

      {pfTrades.length === 0 ? (
        <div className="empty-state">
          No paper trades in &ldquo;{activePfName}&rdquo; yet. Pick a live BUY or SELL signal above (or backdate an entry date) to track automatic 1W / 2W / 1M / 3M checkpoints and whether the signal was Right or Wrong.
        </div>
      ) : filteredTrades.length === 0 ? (
        <div className="empty-state">No paper trades match the current filter.</div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Stock &amp; Side</th>
                <th>Signal @ Entry</th>
                <th className="r">Entry → Live / Exit</th>
                <th>1W / 2W / 1M / 3M Checkpoints</th>
                <th className="r">Directional P&amp;L</th>
                <th>Verdict &amp; Review</th>
                <th className="r">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredTrades.map((t) => {
                const fp = (v) => (v == null ? '-' : t.market === 'US' ? fmtUsd(v) : fmtInrExact(v));
                const pnlNum = optNum(t.pnlInr);
                const alertBadge =
                  t.alertState === 'sl_hit'
                    ? <span className="pat-pill pat-bear" style={{ fontSize: '0.64rem' }}>SL Hit</span>
                    : t.alertState === 'target_hit'
                    ? <span className="pat-pill pat-bull" style={{ fontSize: '0.64rem' }}>Target Hit</span>
                    : t.status === 'closed'
                    ? <span className="pat-pill pat-neut" style={{ fontSize: '0.64rem' }}>Closed {t.exitDate || ''}</span>
                    : null;
                return (
                  <tr key={t.id}>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
                        <SidePill side={t.side} />
                        <strong>{t.sym}</strong>
                        {t.market === 'US' && <span className="mkt-tag mkt-tag-us" style={{ fontSize: '0.54rem' }}>US</span>}
                      </div>
                      <div className="muted num" style={{ fontSize: '0.68rem', marginTop: 2 }}>
                        {t.entryDate} · {t.daysHeld}d · Qty {t.qty}
                      </div>
                    </td>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
                        <span className={`sig-pill ${signalClass(t.signalAtEntry)}`} style={{ fontSize: '0.66rem', padding: '1px 6px' }}>
                          {t.signalAtEntry}{t.scoreAtEntry != null ? ` · ${t.scoreAtEntry}` : ''}
                        </span>
                      </div>
                      {t.currentSignal && t.currentSignal !== t.signalAtEntry && (
                        <div className="muted" style={{ fontSize: '0.66rem', marginTop: 2 }}>
                          Now: {t.currentSignal}{t.currentScore != null ? ` (${t.currentScore})` : ''}
                        </div>
                      )}
                      {t.note && (
                        <div className="muted" style={{ fontSize: '0.66rem', marginTop: 2, maxWidth: 165, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={t.note}>
                          {t.note}
                        </div>
                      )}
                    </td>
                    <td className="r num">
                      <div>{fp(t.entryPrice)} → <strong>{fp(t.livePrice)}</strong></div>
                      <div className="muted" style={{ fontSize: '0.66rem' }}>
                        SL {fp(t.sl)} / Tgt {fp(t.target)}
                      </div>
                    </td>
                    <td style={{ minWidth: 210 }}>
                      <CheckpointPills checkpoints={t.checkpoints} compact />
                      {Array.isArray(t.checkins) && t.checkins.length > 0 && (
                        <div className="muted" style={{ fontSize: '0.64rem', marginTop: 3 }}>
                          {t.checkins.length} check-in{t.checkins.length > 1 ? 's' : ''} (last {t.checkins[t.checkins.length - 1].date})
                        </div>
                      )}
                    </td>
                    <td className={`r num ${pnlNum == null ? 'muted' : pnlNum >= 0 ? 'pos' : 'neg'}`}>
                      <strong>{fmtInr(t.pnlInr, true)}</strong>
                      <div style={{ fontSize: '0.68rem' }}>{fmtPct(t.pnlPct, true)}</div>
                    </td>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
                        <VerdictPill verdict={t.verdict} compact />
                        {alertBadge}
                      </div>
                      {t.status === 'open' && (
                        <div style={{ fontSize: '0.66rem', marginTop: 3 }} className={t.reviewDue ? 'warn-text' : 'muted'}>
                          {t.reviewDue ? (
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3, fontWeight: 600 }}>
                              <CalendarClock size={11} aria-hidden="true" /> Due ({t.reviewCadence})
                            </span>
                          ) : (
                            <span>Next {t.reviewCadence}: {t.nextReviewDate || '—'}</span>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="r" style={{ whiteSpace: 'nowrap' }}>
                      {t.status === 'open' && (
                        <>
                          <button
                            type="button"
                            className="btn"
                            style={{ padding: '3px 7px', fontSize: '0.68rem', marginRight: 4 }}
                            disabled={busy}
                            onClick={() => onOpenCheckin(t)}
                            title="Record weekly or monthly follow-up check-in"
                          >
                            <ClipboardCheck size={11} aria-hidden="true" /> Check-in
                          </button>
                          <button
                            type="button"
                            className="btn"
                            style={{ padding: '3px 7px', fontSize: '0.68rem', marginRight: 4 }}
                            disabled={busy}
                            onClick={() => onOpenClose(t)}
                            title="Close trade with exit date & price"
                          >
                            <CheckCircle2 size={11} aria-hidden="true" /> Close
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        className="btn btn-ghost"
                        style={{ padding: 4 }}
                        disabled={busy}
                        onClick={() => onRemoveTrade(t.id)}
                        aria-label={`Delete paper trade ${t.sym}`}
                      >
                        <Trash2 size={12} aria-hidden="true" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
