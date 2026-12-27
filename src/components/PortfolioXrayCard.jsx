import React, { useEffect, useState } from 'react';
import { Crosshair, Loader2 } from 'lucide-react';
import { apiGet } from '../utils/api';
import { fmtLakh, fmtPct, fmtPrice, signalClass } from '../utils/format';
import { optNum } from '../utils/safePrimitives';
import LoadErrorBanner from './LoadErrorBanner';

const BUCKET_COLORS = ['#1d4ed8', '#0d9488', '#d97706', '#64748b'];

export default function PortfolioXrayCard({ refreshSeq = 0, onSelectStock, onToast }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [retrySeq, setRetrySeq] = useState(0);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setLoadError('');
    apiGet('/api/indices/xray', (refreshSeq > 0 || retrySeq > 0) ? { fresh: true } : undefined).then((r) => {
      if (!alive) return;
      if (r?.ok) setData(r);
      else if (!r?.aborted) {
        const msg = r?.error || 'Could not load Nifty Benchmark X-Ray';
        setLoadError(msg);
        onToast?.(msg);
      }
      setLoading(false);
    });
    return () => { alive = false; };
  }, [refreshSeq, retrySeq, onToast]);

  if (loading && !data) return <div className="empty-state"><Loader2 size={16} className="spin" /> Computing Portfolio vs Nifty 50 / 500 X-Ray...</div>;
  if ((!data || !data.inHoldingsCount) && loadError) return <LoadErrorBanner error={loadError} onRetry={() => setRetrySeq((n) => n + 1)} retrying={loading} />;
  if (!data || !data.inHoldingsCount) {
    return <div className="empty-state">Add or sync Indian equity holdings to run the Nifty 50 / Nifty 500 Benchmark X-Ray.</div>;
  }

  const buckets = data.buckets || [];
  const sectorDeltas = data.sectorDeltas || [];
  const missingLeaders = data.missingLeaders || [];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <LoadErrorBanner error={loadError} onRetry={() => setRetrySeq((n) => n + 1)} retrying={loading} />
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <Crosshair size={16} />
        <strong style={{ fontSize: 'var(--text-sm)' }}>Portfolio vs Nifty 50 / Nifty 500 Benchmark X-Ray ({data.inHoldingsCount} Indian holdings · {fmtLakh(data.totalInCur)})</strong>
      </div>

      <div className="admin-kpis num">
        <div className="admin-kpi">
          <span>Active Share vs Nifty 50</span>
          <strong>{data.activeShareN50 != null ? `${data.activeShareN50}%` : '-'}</strong>
          <small>vs Nifty 500: {data.activeShareN500 != null ? `${data.activeShareN500}%` : '-'}</small>
        </div>
        <div className="admin-kpi">
          <span>Portfolio Beta / R²</span>
          <strong>{data.beta ?? '-'}</strong>
          <small>R² {data.rSquared != null ? `${data.rSquared}%` : '-'} vs Nifty 50 (1Y)</small>
        </div>
        <div className="admin-kpi">
          <span>Annualized Alpha</span>
          <strong className={optNum(data.alphaAnn) == null ? 'muted' : optNum(data.alphaAnn) >= 0 ? 'pos' : 'neg'}>{data.alphaAnn != null ? fmtPct(data.alphaAnn, true, 2) : '-'}</strong>
          <small>Jensen&apos;s Alpha (Rf = 6.5%)</small>
        </div>
        <div className="admin-kpi">
          <span>Up / Down Capture</span>
          <strong>
            <span className={optNum(data.upCapture) == null ? 'muted' : 'pos'}>{data.upCapture != null ? `${data.upCapture}%` : '-'}</span>
            {' / '}
            <span className={optNum(data.downCapture) == null ? 'muted' : optNum(data.downCapture) <= 100 ? 'pos' : 'neg'}>{data.downCapture != null ? `${data.downCapture}%` : '-'}</span>
          </strong>
          <small>Higher Up, lower Down is better</small>
        </div>
      </div>

      {/* Index Cap-Tier Buckets */}
      <div style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 12 }}>
        <div style={{ fontSize: 'var(--text-xs)', fontWeight: 700, marginBottom: 8 }}>Index Weight Breakdown</div>
        <div style={{ display: 'flex', height: 12, borderRadius: 6, overflow: 'hidden', gap: 1, marginBottom: 10 }}>
          {buckets.map((b, i) => b.wt > 0 && (
            <div key={b.label} style={{ width: `${b.wt}%`, background: BUCKET_COLORS[i % BUCKET_COLORS.length] }} title={`${b.label}: ${b.wt}% (${b.count} stocks)`} />
          ))}
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8, fontSize: 'var(--text-xs)' }}>
          {buckets.map((b, i) => (
            <div key={b.label} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span style={{ width: 9, height: 9, borderRadius: 2, background: BUCKET_COLORS[i % BUCKET_COLORS.length], flexShrink: 0 }} />
              <div>
                <strong>{b.label}</strong> · <span className="num">{b.wt}%</span>
                <div className="muted num" style={{ fontSize: '0.68rem' }}>{b.count} stocks · {fmtLakh(b.cur)}{b.avgScore != null ? ` · Avg ${b.avgScore}` : ''}</div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Sector Overweight / Underweight Deltas */}
      {sectorDeltas.length > 0 && (
        <div>
          <h3 style={{ fontSize: 'var(--text-sm)', margin: '0 0 8px' }}>Sector Active Weights (Overweight / Underweight vs Nifty 50 &amp; Nifty 500)</h3>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Sector</th>
                  <th className="r">Your Wt</th>
                  <th className="r">Nifty 50 Wt</th>
                  <th className="r">Delta vs N50</th>
                  <th className="r">Nifty 500 Wt</th>
                  <th className="r">Delta vs N500</th>
                </tr>
              </thead>
              <tbody>
                {sectorDeltas.map((s) => (
                  <tr key={s.sector}>
                    <td><strong>{s.sector}</strong></td>
                    <td className="r num">{s.portWt.toFixed(1)}%</td>
                    <td className="r num muted">{s.n50Wt.toFixed(1)}%</td>
                    <td className={`r num ${s.deltaN50 >= 0 ? 'pos' : 'neg'}`} style={{ fontWeight: 600 }}>
                      {s.deltaN50 >= 0 ? `+${s.deltaN50.toFixed(1)}%` : `${s.deltaN50.toFixed(1)}%`}
                    </td>
                    <td className="r num muted">{s.n500Wt.toFixed(1)}%</td>
                    <td className={`r num ${s.deltaN500 >= 0 ? 'pos' : 'neg'}`}>
                      {s.deltaN500 >= 0 ? `+${s.deltaN500.toFixed(1)}%` : `${s.deltaN500.toFixed(1)}%`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Missing Heavyweight Leaders */}
      {missingLeaders.length > 0 && (
        <div>
          <h3 style={{ fontSize: 'var(--text-sm)', margin: '0 0 8px' }}>Top Missing Nifty Heavyweights (Not Held in Your Portfolio)</h3>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Stock</th>
                  <th>Sector</th>
                  <th className="r">N50 Wt</th>
                  <th className="r">LTP / Day</th>
                  <th className="r">Score</th>
                  <th className="r">P/E · ROE</th>
                  <th className="r">1Y</th>
                </tr>
              </thead>
              <tbody>
                {missingLeaders.map((st) => (
                  <tr key={st.sym} className="clickable" onClick={() => onSelectStock?.(st.sym, 'IN')}>
                    <td>
                      <button
                        type="button"
                        className="sym-link-btn"
                        onClick={(e) => { e.stopPropagation(); onSelectStock?.(st.sym, 'IN'); }}
                      >
                        {st.sym}
                      </button>{' '}
                      {st.inNifty50 && <span className="mkt-tag mkt-tag-in" style={{ fontSize: '0.58rem' }}>N50</span>}
                      <div className="muted" style={{ fontSize: '0.68rem' }}>{st.name}</div>
                    </td>
                    <td className="muted" style={{ fontSize: '0.72rem' }}>{st.sector}</td>
                    <td className="r num">{st.n50Wt > 0 ? `${st.n50Wt}%` : '-'}</td>
                    <td className="r num">
                      <div>{fmtPrice(st.ltp)}</div>
                      <div className={st.dayPct == null ? 'muted' : st.dayPct >= 0 ? 'pos' : 'neg'} style={{ fontSize: '0.68rem' }}>{fmtPct(st.dayPct, true, 2)}</div>
                    </td>
                    <td className="r num">{st.score != null ? <span className={`sig-pill ${signalClass(st.signal)}`} style={{ fontSize: '0.66rem' }}>{st.score} · {st.signal}</span> : '-'}</td>
                    <td className="r num" style={{ fontSize: '0.74rem' }}>{st.pe} · {st.roe}</td>
                    <td className={`r num ${st.ret1Y == null ? 'muted' : st.ret1Y >= 0 ? 'pos' : 'neg'}`}>{st.ret1Y != null ? fmtPct(st.ret1Y) : '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
