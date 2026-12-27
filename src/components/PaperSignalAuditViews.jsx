import React, { useMemo, useState } from 'react';
import { Award, CalendarClock, CheckCircle2, ClipboardCheck, Sparkles } from 'lucide-react';
import { fmtInr, fmtInrExact, fmtPct, fmtUsd, signalClass } from '../utils/format';
import { optNum } from '../utils/safePrimitives';
import { computeSignalScorecard } from '../utils/paperSignalAnalytics';
import { CheckpointPills, SidePill, VerdictPill } from './PaperTradePills';

export { CheckpointPills, SidePill, VerdictPill };

const SIGNAL_FILTERS = ['ALL', 'Strong Buy', 'Buy', 'Sell', 'Strong Sell'];
const SOURCE_FILTERS = ['ALL', 'Holding', 'Nifty 500', 'US Index'];

function fmtNative(val, market) {
  const n = optNum(val);
  if (n == null) return '-';
  return market === 'US' ? fmtUsd(n) : fmtInrExact(n);
}

export function SignalPickerStrip({ candidates = [], onPickCandidate }) {
  const [sigFilter, setSigFilter] = useState('ALL');
  const [srcFilter, setSrcFilter] = useState('ALL');
  const [query, setQuery] = useState('');
  const [showAll, setShowAll] = useState(false);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (candidates || []).filter((c) => {
      if (sigFilter !== 'ALL' && c.signal !== sigFilter) return false;
      if (srcFilter !== 'ALL' && c.source !== srcFilter) return false;
      if (q && !c.sym.toLowerCase().includes(q) && !(c.name || '').toLowerCase().includes(q)) return false;
      return true;
    });
  }, [candidates, sigFilter, srcFilter, query]);

  const visible = showAll ? filtered : filtered.slice(0, 12);

  return (
    <div style={{ padding: 12, border: '1px solid var(--border)', borderRadius: 10, background: 'var(--surface-2)', display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6, fontSize: 'var(--text-sm)', fontWeight: 600 }}>
          <Sparkles size={14} style={{ color: 'var(--accent)' }} />
          1-Click Live Signal Picker
          <span className="muted" style={{ fontWeight: 400, fontSize: 'var(--text-xs)' }}>
            Click any stock to pre-fill side, date, live price, signal &amp; stop-loss
          </span>
        </div>
        <input
          className="input"
          aria-label="Filter signal picker by ticker or company"
          placeholder="Filter ticker or company..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          style={{ width: 'min(190px, 100%)', flex: '1 1 160px', padding: '4px 8px', fontSize: 'var(--text-xs)' }}
        />
      </div>

      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
        {SIGNAL_FILTERS.map((s) => (
          <button
            key={s}
            type="button"
            className={`btn ${sigFilter === s ? 'btn-primary' : ''}`}
            aria-pressed={sigFilter === s}
            style={{ padding: '3px 8px', fontSize: '0.72rem' }}
            onClick={() => setSigFilter(s)}
          >
            {s === 'ALL' ? 'All Signals' : s}
          </button>
        ))}
        <span style={{ width: 1, height: 16, background: 'var(--border)', margin: '0 2px' }} />
        {SOURCE_FILTERS.map((src) => (
          <button
            key={src}
            type="button"
            className={`btn ${srcFilter === src ? 'btn-primary' : 'btn-ghost'}`}
            aria-pressed={srcFilter === src}
            style={{ padding: '3px 8px', fontSize: '0.72rem' }}
            onClick={() => setSrcFilter(src)}
          >
            {src === 'ALL' ? 'All Sources' : src}
          </button>
        ))}
      </div>

      {visible.length === 0 ? (
        <div className="muted" style={{ fontSize: 'var(--text-xs)', padding: '6px 2px' }}>
          No matching live signals for this filter. You can still type any NSE/BSE or US symbol manually below.
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(210px, 100%), 1fr))', gap: 8 }}>
          {visible.map((c) => (
            <button
              key={`${c.sym}:${c.market}`}
              type="button"
              onClick={() => onPickCandidate(c)}
              style={{
                textAlign: 'left',
                padding: '8px 10px',
                borderRadius: 8,
                border: '1px solid var(--border)',
                background: 'var(--surface)',
                cursor: 'pointer',
                font: 'inherit',
                color: 'var(--ink)',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'stretch',
                gap: 4,
              }}
            >
              <span style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 4 }}>
                <strong style={{ fontSize: '0.8rem', color: 'var(--ink)' }}>
                  {c.sym}
                  {c.market === 'US' && <span className="mkt-tag mkt-tag-us" style={{ marginLeft: 4, fontSize: '0.54rem' }}>US</span>}
                </strong>
                <SidePill side={c.suggestedSide} />
              </span>
              <span className="muted btn-blk" style={{ fontSize: '0.7rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {c.name} · {c.source}
              </span>
              <span style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 2 }}>
                <span className={`sig-pill ${signalClass(c.signal)}`} style={{ fontSize: '0.64rem', padding: '1px 6px' }}>
                  {c.signal}{c.score != null ? ` · ${c.score}` : ''}
                </span>
                <span className="num" style={{ fontSize: '0.76rem', fontWeight: 600, color: 'var(--ink)' }}>
                  {fmtNative(c.price, c.market)}
                </span>
              </span>
            </button>
          ))}
        </div>
      )}

      {filtered.length > 12 && (
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-ghost" aria-expanded={showAll} style={{ fontSize: 'var(--text-xs)' }} onClick={() => setShowAll((v) => !v)}>
            {showAll ? 'Show top 12' : `Show all ${filtered.length} signals`}
          </button>
        </div>
      )}
    </div>
  );
}

export function WeeklyMonthlyFollowUpView({ trades = [], todayIso = '', busy = false, onOpenCheckin }) {
  const [cohortMode, setCohortMode] = useState('weekly');
  const scorecard = useMemo(
    () => computeSignalScorecard(trades, { groupBy: cohortMode }),
    [trades, cohortMode]
  );
  const dueTrades = useMemo(() => trades.filter((t) => t.reviewDue), [trades]);

  if (!trades.length) {
    return (
      <div className="empty-state">
        Log at least one BUY or SELL paper trade (with today&apos;s date or a past signal date) to track weekly and monthly follow-up cohorts and auto OHLCV checkpoints.
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {dueTrades.length > 0 && (
        <div
          style={{
            padding: '10px 12px',
            borderRadius: 10,
            border: '1px solid var(--warn)',
            background: 'var(--warn-soft)',
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, fontSize: 'var(--text-sm)', color: 'var(--warn)' }}>
            <CalendarClock size={15} />
            {dueTrades.length} open paper trade{dueTrades.length > 1 ? 's are' : ' is'} due for scheduled follow-up review (as of {todayIso || 'today'})
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {dueTrades.map((t) => (
              <div
                key={t.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '5px 8px',
                  borderRadius: 6,
                  background: 'var(--surface)',
                  border: '1px solid var(--border)',
                  fontSize: 'var(--text-xs)',
                }}
              >
                <SidePill side={t.side} />
                <strong>{t.sym}</strong>
                <span className="muted">({t.reviewCadence}, due {t.nextReviewDate})</span>
                <span className={`num ${optNum(t.pnlPct) == null ? 'muted' : optNum(t.pnlPct) >= 0 ? 'pos' : 'neg'}`}>{fmtPct(t.pnlPct, true, 1)}</span>
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ padding: '2px 7px', fontSize: '0.68rem' }}
                  disabled={busy}
                  onClick={() => onOpenCheckin?.(t)}
                >
                  <ClipboardCheck size={11} /> Log review
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        <div>
          <strong style={{ fontSize: 'var(--text-sm)' }}>Cohort Performance by Entry {cohortMode === 'weekly' ? 'Week' : 'Month'}</strong>
          <div className="muted" style={{ fontSize: 'var(--text-xs)' }}>
            Groups your signal calls by the week or month you logged them to audit whether signals held up.
          </div>
        </div>
        <div className="segmented" role="tablist" aria-label="Signal cohort granularity">
          <button type="button" role="tab" aria-selected={cohortMode === 'weekly'} className={`seg-btn ${cohortMode === 'weekly' ? 'active' : ''}`} onClick={() => setCohortMode('weekly')}>
            Weekly Cohorts
          </button>
          <button type="button" role="tab" aria-selected={cohortMode === 'monthly'} className={`seg-btn ${cohortMode === 'monthly' ? 'active' : ''}`} onClick={() => setCohortMode('monthly')}>
            Monthly Cohorts
          </button>
        </div>
      </div>

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Cohort Period</th>
              <th className="r">Trades (BUY / SELL)</th>
              <th className="r">Right ✓</th>
              <th className="r">Wrong ✗</th>
              <th className="r">Flat</th>
              <th className="r">Signal Hit Rate</th>
              <th className="r">Avg Return</th>
              <th className="r">Net P&amp;L (INR)</th>
            </tr>
          </thead>
          <tbody>
            {scorecard.cohorts.map((c) => (
              <tr key={c.periodKey}>
                <td><strong>{c.label}</strong></td>
                <td className="r num">{c.total} <span className="muted">({c.buyCount}B / {c.sellCount}S)</span></td>
                <td className="r num pos">{c.right}</td>
                <td className="r num neg">{c.wrong}</td>
                <td className="r num muted">{c.flat}</td>
                <td className="r num">
                  {c.hitRatePct != null ? (
                    <strong className={c.hitRatePct >= 50 ? 'pos' : 'neg'}>{c.hitRatePct}%</strong>
                  ) : (
                    <span className="muted">—</span>
                  )}
                </td>
                <td className={`r num ${optNum(c.avgReturnPct) == null ? 'muted' : optNum(c.avgReturnPct) >= 0 ? 'pos' : 'neg'}`}>{fmtPct(c.avgReturnPct, true)}</td>
                <td className={`r num ${optNum(c.totalPnlInr) == null ? 'muted' : optNum(c.totalPnlInr) >= 0 ? 'pos' : 'neg'}`}><strong>{fmtInr(c.totalPnlInr, true)}</strong></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div>
        <strong style={{ fontSize: 'var(--text-sm)' }}>Per-Trade 1W / 2W / 1M / 3M Checkpoints &amp; Manual Check-Ins</strong>
        <div className="muted" style={{ fontSize: 'var(--text-xs)', marginBottom: 8 }}>
          Automatic OHLCV closes at +7d, +14d, +30d, and +90d from entry date, plus every manual weekly/monthly check-in you log.
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {trades.map((t) => (
            <div
              key={t.id}
              style={{
                padding: '10px 12px',
                borderRadius: 8,
                border: '1px solid var(--border)',
                background: 'var(--surface)',
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <SidePill side={t.side} />
                  <strong>{t.sym}</strong>
                  {t.market === 'US' && <span className="mkt-tag mkt-tag-us" style={{ fontSize: '0.56rem' }}>US</span>}
                  <span className={`sig-pill ${signalClass(t.signalAtEntry)}`} style={{ fontSize: '0.66rem', padding: '1px 6px' }}>
                    {t.signalAtEntry}{t.scoreAtEntry != null ? ` · ${t.scoreAtEntry}` : ''}
                  </span>
                  <span className="muted num" style={{ fontSize: 'var(--text-xs)' }}>
                    Entry {t.entryDate} @ {fmtNative(t.entryPrice, t.market)} ({t.daysHeld}d)
                  </span>
                  <span className="muted" style={{ fontSize: 'var(--text-xs)', textTransform: 'capitalize' }}>
                    · {t.reviewCadence} review
                  </span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span className={`num ${optNum(t.pnlInr) == null ? 'muted' : optNum(t.pnlInr) >= 0 ? 'pos' : 'neg'}`} style={{ fontWeight: 600, fontSize: 'var(--text-sm)' }}>
                    {fmtInr(t.pnlInr, true)} ({fmtPct(t.pnlPct, true)})
                  </span>
                  <VerdictPill verdict={t.verdict} />
                  {t.status === 'open' && (
                    <button
                      type="button"
                      className="btn"
                      style={{ padding: '2px 8px', fontSize: '0.7rem' }}
                      disabled={busy}
                      onClick={() => onOpenCheckin?.(t)}
                    >
                      <ClipboardCheck size={11} /> Check-in
                    </button>
                  )}
                </div>
              </div>

              <CheckpointPills checkpoints={t.checkpoints} compact={false} />

              {Array.isArray(t.checkins) && t.checkins.length > 0 && (
                <div style={{ marginTop: 2, paddingTop: 6, borderTop: '1px dashed var(--border)', display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <span className="muted" style={{ fontSize: '0.7rem', fontWeight: 600 }}>Manual Follow-Up Log ({t.checkins.length})</span>
                  {t.checkins.map((c) => (
                    <div key={c.id} style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 'var(--text-xs)' }}>
                      <span className="num muted">{c.date}</span>
                      <span className="num">Price: <strong>{fmtNative(c.price, t.market)}</strong></span>
                      <span className={`num ${optNum(c.pnlPct) == null ? 'muted' : optNum(c.pnlPct) >= 0 ? 'pos' : 'neg'}`}>{fmtPct(c.pnlPct, true)} ({fmtInr(c.pnlInr, true)})</span>
                      <VerdictPill verdict={c.verdict} compact />
                      {c.note && <span className="muted">— {c.note}</span>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function SignalAccuracyScorecardView({ trades = [] }) {
  const sc = useMemo(() => computeSignalScorecard(trades, { groupBy: 'monthly' }), [trades]);

  if (!trades.length) {
    return (
      <div className="empty-state">
        No paper trades logged yet. Add BUY and SELL signal calls to build your personal Signal Accuracy Scorecard.
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="admin-kpis num">
        <div className="admin-kpi">
          <span>Overall Signal Accuracy</span>
          <strong className={sc.overall.hitRatePct != null && sc.overall.hitRatePct >= 50 ? 'pos' : sc.overall.hitRatePct != null ? 'neg' : ''}>
            {sc.overall.hitRatePct != null ? `${sc.overall.hitRatePct}%` : '—'}
          </strong>
          <small>{sc.overall.right} Right ✓ · {sc.overall.wrong} Wrong ✗ · {sc.overall.flat} Flat</small>
        </div>
        <div className="admin-kpi">
          <span>BUY Signals ({sc.buys.total})</span>
          <strong className={sc.buys.hitRatePct != null && sc.buys.hitRatePct >= 50 ? 'pos' : sc.buys.hitRatePct != null ? 'neg' : ''}>
            {sc.buys.hitRatePct != null ? `${sc.buys.hitRatePct}% hit` : '—'}
          </strong>
          <small>Avg {fmtPct(sc.buys.avgReturnPct, true)} · {fmtInr(sc.buys.totalPnlInr, true)}</small>
        </div>
        <div className="admin-kpi">
          <span>SELL Signals ({sc.sells.total})</span>
          <strong className={sc.sells.hitRatePct != null && sc.sells.hitRatePct >= 50 ? 'pos' : sc.sells.hitRatePct != null ? 'neg' : ''}>
            {sc.sells.hitRatePct != null ? `${sc.sells.hitRatePct}% hit` : '—'}
          </strong>
          <small>Avg {fmtPct(sc.sells.avgReturnPct, true)} · {fmtInr(sc.sells.totalPnlInr, true)}</small>
        </div>
        <div className="admin-kpi">
          <span>Best / Worst Call</span>
          <strong className="pos" style={{ fontSize: '0.88rem' }}>
            {sc.bestTrade ? `${sc.bestTrade.sym} (${sc.bestTrade.side}) ${fmtPct(sc.bestTrade.pnlPct, true, 1)}` : '—'}
          </strong>
          <small className="neg">
            {sc.worstTrade ? `Worst: ${sc.worstTrade.sym} (${sc.worstTrade.side}) ${fmtPct(sc.worstTrade.pnlPct, true, 1)}` : '—'}
          </small>
        </div>
      </div>

      <div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8 }}>
          <Award size={15} style={{ color: 'var(--accent)' }} />
          <strong style={{ fontSize: 'var(--text-sm)' }}>Accuracy Breakdown by Signal Tier</strong>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Signal at Entry</th>
                <th className="r">Trades</th>
                <th className="r">BUY / SELL</th>
                <th className="r">Right ✓</th>
                <th className="r">Wrong ✗</th>
                <th className="r">Flat</th>
                <th>Hit Rate</th>
                <th className="r">Avg Return</th>
                <th className="r">Net P&amp;L (INR)</th>
              </tr>
            </thead>
            <tbody>
              {sc.bySignal.map((row) => {
                const hr = row.hitRatePct ?? 0;
                return (
                  <tr key={row.signal}>
                    <td>
                      <span className={`sig-pill ${signalClass(row.signal)}`}>{row.signal}</span>
                    </td>
                    <td className="r num">{row.total}</td>
                    <td className="r num muted">{row.buyCount}B / {row.sellCount}S</td>
                    <td className="r num pos">{row.right}</td>
                    <td className="r num neg">{row.wrong}</td>
                    <td className="r num muted">{row.flat}</td>
                    <td style={{ minWidth: 140 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <div style={{ flex: 1, height: 6, borderRadius: 4, background: 'var(--surface-subtle)', overflow: 'hidden' }}>
                          <div
                            style={{
                              width: `${row.hitRatePct != null ? Math.min(100, Math.max(0, hr)) : 0}%`,
                              height: '100%',
                              background: hr >= 50 ? 'var(--profit)' : 'var(--loss)',
                            }}
                          />
                        </div>
                        <span className="num" style={{ fontSize: 'var(--text-xs)', fontWeight: 600, minWidth: 40, textAlign: 'right' }}>
                          {row.hitRatePct != null ? `${row.hitRatePct}%` : '—'}
                        </span>
                      </div>
                    </td>
                    <td className={`r num ${optNum(row.avgReturnPct) == null ? 'muted' : optNum(row.avgReturnPct) >= 0 ? 'pos' : 'neg'}`}>{fmtPct(row.avgReturnPct, true)}</td>
                    <td className={`r num ${optNum(row.totalPnlInr) == null ? 'muted' : optNum(row.totalPnlInr) >= 0 ? 'pos' : 'neg'}`}><strong>{fmtInr(row.totalPnlInr, true)}</strong></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <div className="notice info" style={{ fontSize: 'var(--text-xs)' }}>
        <CheckCircle2 size={14} style={{ verticalAlign: 'middle', marginRight: 6 }} />
        <strong>How verdicts are judged:</strong> A <strong>BUY</strong> paper call is marked <strong>Right ✓</strong> when price rises more than +0.25% above entry (and <strong>Wrong ✗</strong> below −0.25%). A <strong>SELL</strong> paper call is marked <strong>Right ✓</strong> when price falls more than 0.25% below entry (proving the sell signal protected capital) and <strong>Wrong ✗</strong> if the stock rallies more than +0.25% after your sell signal. Moves within ±0.25% are marked <strong>Flat</strong>.
      </div>
    </div>
  );
}
