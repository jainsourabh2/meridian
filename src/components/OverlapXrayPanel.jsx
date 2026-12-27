import React, { useEffect, useState } from 'react';
import { AlertTriangle, Layers2 } from 'lucide-react';
import { apiGet } from '../utils/api';
import { fmtInr, fmtLakh } from '../utils/format';
import LoadErrorBanner from './LoadErrorBanner';

export default function OverlapXrayPanel({ refreshKey = 0, onSelectStock }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [retrySeq, setRetrySeq] = useState(0);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setLoadError('');
    apiGet('/api/analytics/overlap', retrySeq > 0 ? { fresh: true } : undefined)
      .then((r) => {
        if (!alive) return;
        if (r?.ok) setData(r);
        else if (!r?.aborted) setLoadError(r?.error || 'Could not load overlap X-ray.');
      })
      .catch(() => {
        if (alive) setLoadError('Could not load overlap X-ray.');
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => { alive = false; };
  }, [refreshKey, retrySeq]);

  if (loading && !data) return <div className="empty-state">Calculating Stock + ETF / Mutual Fund look-through overlap...</div>;
  if (!data && loadError) {
    return (
      <div className="empty-state neg" role="alert" style={{ marginTop: 18 }}>
        <div style={{ marginBottom: 8 }}>{loadError}</div>
        <button type="button" className="btn btn-sm" onClick={() => setRetrySeq((n) => n + 1)}>Retry</button>
      </div>
    );
  }
  if (!data) return null;

  const s = data.summary || {};
  const overlaps = data.overlaps || [];
  const topConc = data.topConcentrations || [];
  const matchedFunds = data.matchedFunds || [];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, marginTop: 18, paddingTop: 16, borderTop: '1px solid var(--border)' }}>
      <LoadErrorBanner error={loadError} onRetry={() => setRetrySeq((n) => n + 1)} retrying={loading} />
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        <div>
          <h3 style={{ margin: 0, fontSize: 'var(--text-sm)', display: 'flex', alignItems: 'center', gap: 6 }}>
            <Layers2 size={16} /> Stock + ETF / Mutual Fund Look-Through Overlap X-Ray
          </h3>
          <p className="muted" style={{ margin: '2px 0 0', fontSize: 'var(--text-xs)' }}>
            Combines your direct stocks with index ETFs (NIFTYBEES, MON100, QQQ, SPY...) and mutual funds using live Nifty 500 &amp; US constituent weights to uncover hidden single-stock concentration.
          </p>
        </div>
        {s.concentrationRisk && (
          <span className={`pat-pill ${s.concentrationRisk === 'High' ? 'pat-bear' : s.concentrationRisk === 'Moderate' ? 'pat-neut' : 'pat-bull'}`}>
            Concentration: {s.concentrationRisk} (Top: {s.topStockSym || '-'} {s.maxSingleStockWt}%)
          </span>
        )}
      </div>

      <div className="admin-kpis num">
        <div className="admin-kpi">
          <span>Look-Through Equity</span>
          <strong>{fmtLakh(s.totalLookthroughInr)}</strong>
          <small>Direct {fmtLakh(s.directEquityInr)} + Funds {fmtLakh(s.fundLookthroughInr)}</small>
        </div>
        <div className="admin-kpi">
          <span>Mapped ETFs &amp; MFs</span>
          <strong>{s.matchedFundCount ?? 0}</strong>
          <small>{s.unmappedFundCount ? `${s.unmappedFundCount} unmapped fund(s)` : 'All equity funds mapped'}</small>
        </div>
        <div className="admin-kpi">
          <span>Overlapping Stocks</span>
          <strong className={s.overlapCount > 0 ? 'warn-text' : ''}>{s.overlapCount ?? 0}</strong>
          <small>Held both directly &amp; inside funds</small>
        </div>
        <div className="admin-kpi">
          <span>Max Look-Through Wt</span>
          <strong className={s.maxSingleStockWt >= 12 ? 'neg' : ''}>{s.maxSingleStockWt ?? 0}%</strong>
          <small>{s.topStockSym || '-'}</small>
        </div>
      </div>

      {matchedFunds.length === 0 ? (
        <div className="empty-state">
          Add an Equity Mutual Fund above (e.g. <em>Nifty 50 Index Fund</em> or <em>Parag Parikh Flexi Cap</em>) or hold an index ETF (<em>NIFTYBEES, MON100, QQQ, VOO</em>) to see direct vs indirect stock overlaps.
        </div>
      ) : (
        <>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, fontSize: 'var(--text-xs)' }}>
            {matchedFunds.map((f, i) => (
              <span key={i} className="pat-pill pat-neut">
                <strong>{f.name}</strong> ({fmtLakh(f.amountInr)} → {f.proxyLabel})
              </span>
            ))}
          </div>

          {overlaps.length > 0 && (
            <div>
              <h4 style={{ margin: '0 0 8px', fontSize: 'var(--text-xs)', display: 'flex', alignItems: 'center', gap: 6 }}>
                <AlertTriangle size={13} style={{ color: '#d97706' }} /> Direct + Fund Overlapping Positions ({overlaps.length})
              </h4>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Stock</th>
                      <th className="r">Direct Holding</th>
                      <th className="r">Indirect via Funds</th>
                      <th className="r">True Total</th>
                      <th className="r">True Weight</th>
                      <th>Fund Sources</th>
                    </tr>
                  </thead>
                  <tbody>
                    {overlaps.slice(0, 20).map((o) => (
                      <tr key={`${o.market}:${o.sym}`} className="clickable" onClick={() => onSelectStock?.(o.sym, o.market)}>
                        <td>
                          <button
                            type="button"
                            className="sym-link-btn"
                            onClick={(e) => { e.stopPropagation(); onSelectStock?.(o.sym, o.market); }}
                          >
                            {o.sym}
                          </button>{' '}
                          <span className={`mkt-tag ${o.market === 'US' ? 'mkt-tag-us' : 'mkt-tag-in'}`} style={{ fontSize: '0.56rem' }}>{o.market}</span>
                        </td>
                        <td className="r num">{fmtInr(o.directInr)} <span className="muted" style={{ fontSize: '0.68rem' }}>({o.directWt}%)</span></td>
                        <td className="r num">{fmtInr(o.indirectInr)} <span className="muted" style={{ fontSize: '0.68rem' }}>({o.indirectWt}%)</span></td>
                        <td className="r num"><strong>{fmtInr(o.totalInr)}</strong></td>
                        <td className={`r num ${o.totalWt >= 10 ? 'neg' : ''}`}><strong>{o.totalWt}%</strong></td>
                        <td className="muted" style={{ fontSize: '0.7rem' }}>
                          {(o.sources || []).slice(0, 3).map((src) => `${String(src?.name || 'Fund').split('·')[0].trim()} (${fmtInr(src?.amountInr)})`).join(', ')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {topConc.length > 0 && overlaps.length === 0 && (
            <div>
              <h4 style={{ margin: '0 0 8px', fontSize: 'var(--text-xs)' }}>Top 10 Look-Through Single-Stock Exposures</h4>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr><th>Stock</th><th>Sector</th><th className="r">Direct</th><th className="r">Via Funds</th><th className="r">Total</th><th className="r">True Wt</th></tr>
                  </thead>
                  <tbody>
                    {topConc.slice(0, 10).map((o) => (
                      <tr key={`${o.market}:${o.sym}`} className="clickable" onClick={() => onSelectStock?.(o.sym, o.market)}>
                        <td>
                          <button
                            type="button"
                            className="sym-link-btn"
                            onClick={(e) => { e.stopPropagation(); onSelectStock?.(o.sym, o.market); }}
                          >
                            {o.sym}
                          </button>
                        </td>
                        <td className="muted" style={{ fontSize: '0.72rem' }}>{o.sector}</td>
                        <td className="r num">{fmtInr(o.directInr)}</td>
                        <td className="r num">{fmtInr(o.indirectInr)}</td>
                        <td className="r num"><strong>{fmtInr(o.totalInr)}</strong></td>
                        <td className="r num"><strong>{o.totalWt}%</strong></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
