import React, { useMemo } from 'react';
import { AlertTriangle, Award, Brain, CheckCircle2 } from 'lucide-react';
import { computeBehavioralAnalytics } from '../utils/advancedAnalytics';
import { fmtInr } from '../utils/format';

export default function BehavioralAnalyticsPanel({ trades = [], fxRate = 86 }) {
  const stats = useMemo(() => computeBehavioralAnalytics(trades, fxRate), [trades, fxRate]);

  if (!stats.totalTrades) {
    return (
      <div className="empty-state">
        Log closed trades in the <strong>Tradebook</strong> tab (or import your broker tradebook CSV in <strong>Tax &amp; income</strong>) to unlock Win Rate, Expectancy (R), Setup Leaderboards, Monthly Heatmaps, and Disposition Effect diagnostics.
      </div>
    );
  }

  const maxAbsMonth = Math.max(1, ...stats.monthlyHeatmap.map((m) => Math.abs(m.net)));

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="admin-kpis num">
        <div className="admin-kpi">
          <span>Expectancy / Trade</span>
          <strong className={stats.expectancy >= 0 ? 'pos' : 'neg'}>{fmtInr(stats.expectancy, true)}</strong>
          <small>{stats.expectancyR > 0 ? '+' : ''}{stats.expectancyR}R per trade</small>
        </div>
        <div className="admin-kpi">
          <span>Win Rate &amp; Payoff</span>
          <strong>{stats.winRate}%</strong>
          <small>Payoff {Number.isFinite(stats.payoffRatio) ? `${stats.payoffRatio}x` : '∞'} · PF {Number.isFinite(stats.profitFactor) ? stats.profitFactor : '∞'}</small>
        </div>
        <div className="admin-kpi">
          <span>Avg Winner vs Loser</span>
          <strong className="pos">{fmtInr(stats.avgWin)}</strong>
          <small className="neg">Avg loss {fmtInr(stats.avgLoss)}</small>
        </div>
        <div className="admin-kpi">
          <span>Streaks &amp; Cost Drag</span>
          <strong>{stats.maxWinStreak}W / {stats.maxLossStreak}L</strong>
          <small>Charges {stats.chargesDragPct}% of turnover</small>
        </div>
      </div>

      {/* Disposition Effect Behavioral Diagnostic */}
      <div
        style={{
          border: '1px solid var(--border)',
          borderLeft: `4px solid ${stats.dispositionLevel === 'warn' ? 'var(--loss)' : stats.dispositionLevel === 'good' ? 'var(--profit)' : 'var(--warn)'}`,
          borderRadius: 10,
          padding: 12,
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 10,
          background: 'var(--surface-subtle)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, maxWidth: 680 }}>
          {stats.dispositionLevel === 'warn' ? <AlertTriangle size={18} style={{ color: 'var(--loss)', flexShrink: 0, marginTop: 2 }} /> : stats.dispositionLevel === 'good' ? <CheckCircle2 size={18} style={{ color: 'var(--profit)', flexShrink: 0, marginTop: 2 }} /> : <Brain size={18} style={{ color: 'var(--warn)', flexShrink: 0, marginTop: 2 }} />}
          <div>
            <div style={{ fontWeight: 600, fontSize: 'var(--text-sm)' }}>Disposition Effect &amp; Holding Discipline</div>
            <div className="muted" style={{ fontSize: 'var(--text-xs)', marginTop: 2 }}>{stats.dispositionVerdict}</div>
          </div>
        </div>
        <div className="num" style={{ display: 'flex', flexWrap: 'wrap', gap: 14, fontSize: 'var(--text-xs)' }}>
          <div><div className="muted">Avg Winner Hold</div><strong className="pos">{stats.avgWinDays} days</strong></div>
          <div><div className="muted">Avg Loser Hold</div><strong className="neg">{stats.avgLossDays} days</strong></div>
        </div>
      </div>

      {/* Setup Tag Leaderboard */}
      {stats.setupLeaderboard.length > 0 && (
        <div>
          <h3 style={{ fontSize: 'var(--text-sm)', margin: '0 0 8px', display: 'flex', alignItems: 'center', gap: 6 }}>
            <Award size={15} /> Setup Tag Edge Leaderboard
          </h3>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Setup Tag</th>
                  <th className="r">Trades</th>
                  <th className="r">Win Rate</th>
                  <th className="r">Profit Factor</th>
                  <th className="r">Expectancy</th>
                  <th className="r">Net P&amp;L</th>
                </tr>
              </thead>
              <tbody>
                {stats.setupLeaderboard.map((s) => (
                  <tr key={s.setup}>
                    <td><strong>{s.setup}</strong></td>
                    <td className="r num">{s.trades} ({s.wins}W)</td>
                    <td className="r num">{s.winRate}%</td>
                    <td className="r num">{Number.isFinite(s.profitFactor) ? s.profitFactor.toFixed(2) : '∞'}</td>
                    <td className={`r num ${s.expectancy >= 0 ? 'pos' : 'neg'}`}>{fmtInr(s.expectancy, true)}</td>
                    <td className={`r num ${s.net >= 0 ? 'pos' : 'neg'}`}><strong>{fmtInr(s.net, true)}</strong></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Monthly P&L Calendar Heatmap */}
      {stats.monthlyHeatmap.length > 0 && (
        <div>
          <h3 style={{ fontSize: 'var(--text-sm)', margin: '0 0 8px' }}>Monthly Realized P&amp;L Heatmap</h3>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(122px, 1fr))', gap: 8 }}>
            {stats.monthlyHeatmap.map((m) => {
              const intensity = 0.04 + 0.08 * (Math.abs(m.net) / maxAbsMonth);
              const bg = m.net >= 0 ? `rgba(15, 118, 110, ${intensity.toFixed(2)})` : `rgba(220, 38, 38, ${intensity.toFixed(2)})`;
              return (
                <div key={m.month} style={{ border: '1px solid var(--border)', borderRadius: 8, padding: '8px 10px', background: bg }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.7rem' }}>
                    <strong className="num">{m.month}</strong>
                    <span className="muted num">{m.trades}T</span>
                  </div>
                  <div className={`num ${m.net >= 0 ? 'pos' : 'neg'}`} style={{ fontWeight: 700, fontSize: '0.84rem', marginTop: 4 }}>
                    {fmtInr(m.net, true)}
                  </div>
                  <div className="muted num" style={{ fontSize: '0.67rem' }}>{m.winRate}% wins</div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
