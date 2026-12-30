import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Activity, Loader2, RefreshCw } from 'lucide-react';
import { apiGet } from '../utils/api';
import { fmtDateTime, fmtPct } from '../utils/format';
import { clamp, finiteOr, safePositiveFx } from '../utils/planningMath';
import { useMountedRef } from '../hooks/useMountedRef';
import LoadErrorBanner from './LoadErrorBanner';

const UNIVERSES = [
  ['india500', 'India: Nifty 500'],
  ['india50', 'India: Nifty 50'],
  ['usAll', 'US: All 518 (S&P 500 + N100)'],
  ['usNasdaq100', 'US: Nasdaq 100'],
];

function GaugeRow({ label, pct, detail }) {
  const safe = clamp(finiteOr(pct, 0), 0, 100);
  const color = safe >= 60 ? '#0f766e' : safe >= 42 ? '#d97706' : '#dc2626';
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 'var(--text-xs)' }}>
        <span><strong>{label}</strong></span>
        <span className="num"><strong>{safe.toFixed(1)}%</strong> {detail ? <span className="muted">({detail})</span> : null}</span>
      </div>
      <div style={{ height: 8, borderRadius: 6, background: 'var(--surface-subtle)', overflow: 'hidden' }}>
        <div style={{ width: `${safe}%`, height: '100%', background: color, transition: 'width 0.3s ease' }} />
      </div>
    </div>
  );
}

export default function MarketBreadthPanel({ pricesEpoch = 0, onToast }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [uniKey, setUniKey] = useState('india500');
  const mountedRef = useMountedRef();
  const reqIdRef = useRef(0);

  const load = useCallback(async (fresh = false) => {
    const reqId = ++reqIdRef.current;
    setLoading(true);
    setLoadError('');
    try {
      const r = await apiGet('/api/indices/breadth', fresh ? { fresh: true } : undefined);
      if (!mountedRef.current || reqId !== reqIdRef.current) return;
      if (r?.ok) setData(r);
      else if (!r?.aborted) {
        const msg = r?.error || 'Could not load market breadth';
        setLoadError(msg);
        onToast?.(msg);
      }
    } finally {
      if (mountedRef.current && reqId === reqIdRef.current) setLoading(false);
    }
  }, [onToast, mountedRef]);

  useEffect(() => {
    load();
  }, [load, pricesEpoch]);

  const active = data?.[uniKey] || null;
  const toneClass = active?.regimeTone === 'bull' ? 'pat-bull' : active?.regimeTone === 'bear' ? 'pat-bear' : 'pat-neut';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        <div className="segmented" role="tablist" aria-label="Breadth universe">
          {UNIVERSES.map(([k, lbl]) => (
            <button key={k} type="button" role="tab" aria-selected={uniKey === k} className={`seg-btn ${uniKey === k ? 'active' : ''}`} onClick={() => setUniKey(k)}>
              {lbl}
            </button>
          ))}
        </div>
        <div style={{ display: 'inline-flex', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          {data?.updatedAt && <span className="muted num" style={{ fontSize: 'var(--text-xs)' }}>As of {fmtDateTime(data.updatedAt)} · USD/INR ₹{safePositiveFx(data.fxRate, 86).toFixed(2)}</span>}
          <button type="button" className="btn" onClick={() => load(true)} disabled={loading} style={{ padding: '5px 10px' }}>
            {loading ? <Loader2 size={13} className="spin" /> : <RefreshCw size={13} />} Refresh
          </button>
        </div>
      </div>

      <LoadErrorBanner error={loadError} onRetry={() => load(true)} retrying={loading} />

      {loading && !active ? (
        <div className="empty-state">Computing market breadth across Nifty 500 &amp; US indices...</div>
      ) : (!active || active.total === 0) ? (
        loadError ? null : <div className="empty-state">No index data available yet. Sync Nifty 500 or US indices first.</div>
      ) : (
        <>
          <div style={{ border: '1px solid var(--border)', borderRadius: 12, padding: 14, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12, background: 'var(--surface-subtle)' }}>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 4 }}>
                <Activity size={16} />
                <strong style={{ fontSize: 'var(--text-md)' }}>Market Regime:</strong>
                <span className={`pat-pill ${toneClass}`} style={{ fontSize: '0.76rem' }}>{active.regime}</span>
              </div>
              <div className="muted" style={{ fontSize: 'var(--text-xs)' }}>{active.regimeSummary}</div>
            </div>
            <div style={{ textAlign: 'right' }}>
              <div className="muted" style={{ fontSize: '0.7rem' }}>Breadth Health Score</div>
              <div className="num" style={{ fontSize: '1.5rem', fontWeight: 700, color: active.healthScore >= 60 ? 'var(--profit)' : active.healthScore < 42 ? 'var(--loss)' : 'var(--warn)' }}>
                {active.healthScore} <span className="muted" style={{ fontSize: '0.8rem', fontWeight: 400 }}>/ 100</span>
              </div>
            </div>
          </div>

          <div className="admin-kpis num">
            <div className="admin-kpi">
              <span>Advance / Decline</span>
              <strong className={active.advancers >= active.decliners ? 'pos' : 'neg'}>{active.advancers} / {active.decliners}</strong>
              <small>A/D Ratio {active.adRatio}x · {active.advPct}% up</small>
            </div>
            <div className="admin-kpi">
              <span>52W Highs vs Lows</span>
              <strong className={active.near52wHigh >= active.near52wLow ? 'pos' : 'neg'}>{active.near52wHigh} / {active.near52wLow}</strong>
              <small>Within 3% Hi / 5% Lo · {active.hlRatio}x</small>
            </div>
            <div className="admin-kpi">
              <span>Momentum &amp; Crosses</span>
              <strong>{active.goldenCross} Golden</strong>
              <small>{active.deathCross} Death · {active.bbSqueeze} BB Squeeze</small>
            </div>
            <div className="admin-kpi">
              <span>Median RSI &amp; Score</span>
              <strong>RSI {active.medianRsi ?? '-'}</strong>
              <small>{active.overbought} OB (≥70) · {active.oversold} OS (&lt;35) · Avg {active.avgScore ?? '-'}</small>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(220px, 100%), 1fr))', gap: 12, padding: 12, border: '1px solid var(--border)', borderRadius: 10 }}>
            <GaugeRow label="Above 20 DMA (Short-term)" pct={active.above20Pct} detail={`${active.aboveSma20}/${active.sma20Denom ?? active.total}`} />
            <GaugeRow label="Above 50 DMA (Intermediate)" pct={active.above50Pct} detail={`${active.aboveSma50}/${active.sma50Denom ?? active.total}`} />
            <GaugeRow label="Above 200 DMA (Primary Trend)" pct={active.above200Pct} detail={`${active.aboveSma200}/${active.sma200Denom ?? active.total}`} />
          </div>

          <div>
            <h3 style={{ fontSize: 'var(--text-sm)', margin: '0 0 8px' }}>Sector Breadth Heatmap ({(active.sectorHeatmap || []).length} sectors)</h3>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Sector</th>
                    <th className="r">Stocks</th>
                    <th className="r">Advancers</th>
                    <th className="r">Avg Day %</th>
                    <th className="r">% &gt; 50 DMA</th>
                    <th className="r">% &gt; 200 DMA</th>
                    <th className="r">Near 52W Hi</th>
                    <th className="r">Avg Score</th>
                  </tr>
                </thead>
                <tbody>
                  {(active.sectorHeatmap || []).map((s) => (
                    <tr key={s.sector}>
                      <td><strong>{s.sector}</strong></td>
                      <td className="r num">{s.count}</td>
                      <td className={`r num ${s.advPct >= 50 ? 'pos' : 'neg'}`}>{s.advPct}%</td>
                      <td className={`r num ${s.avgDayPct >= 0 ? 'pos' : 'neg'}`}>{fmtPct(s.avgDayPct, true)}</td>
                      <td className="r num">
                        <span className={`pat-pill ${s.above50Pct >= 60 ? 'pat-bull' : s.above50Pct < 40 ? 'pat-bear' : 'pat-neut'}`}>{s.above50Pct}%</span>
                      </td>
                      <td className="r num">
                        <span className={`pat-pill ${s.above200Pct >= 60 ? 'pat-bull' : s.above200Pct < 40 ? 'pat-bear' : 'pat-neut'}`}>{s.above200Pct}%</span>
                      </td>
                      <td className="r num">{s.nearHi}</td>
                      <td className="r num"><strong>{s.avgScore ?? '-'}</strong></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
