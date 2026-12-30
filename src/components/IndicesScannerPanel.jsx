import React, { useCallback, useEffect, useRef, useState } from 'react';
import { LineChart, Loader2, Radar, RefreshCw } from 'lucide-react';
import CompanyHoverCard from './CompanyHoverCard';
import { apiGet } from '../utils/api';
import { fmtPct, fmtPrice, signalClass } from '../utils/format';
import { optNum } from '../utils/safePrimitives';
import { useProgressiveSlice } from '../hooks/useProgressiveSlice';
import LoadErrorBanner from './LoadErrorBanner';

function MiniSpark({ values = [] }) {
  const clean = Array.isArray(values)
    ? values
        .filter((v) => v != null && v !== '' && typeof v !== 'boolean')
        .map(Number)
        .filter(Number.isFinite)
    : [];
  if (clean.length < 2) return <span className="muted">-</span>;
  const min = Math.min(...clean);
  const max = Math.max(...clean);
  const span = max - min || 1;
  const W = 72;
  const H = 22;
  const pts = clean
    .map((v, i) => `${((i / (clean.length - 1)) * W).toFixed(1)},${(H - ((v - min) / span) * (H - 4) - 2).toFixed(1)}`)
    .join(' ');
  const up = clean[clean.length - 1] >= clean[0];
  return (
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
      <polyline fill="none" stroke={up ? '#0f766e' : '#dc2626'} strokeWidth="1.6" points={pts} />
    </svg>
  );
}

const SETUPS = ['ALL', '52W High', 'R1 Breakout', 'BB Squeeze', 'Golden Cross', 'Strong Momentum', 'Oversold'];

export default function IndicesScannerPanel({ onSelectIndexStock, onOpenIndexChart, onToast }) {
  const [index, setIndex] = useState('NIFTY500');
  const [setup, setSetup] = useState('ALL');
  const [pattern, setPattern] = useState('ALL');
  const [bias, setBias] = useState('ALL');
  const [minScore, setMinScore] = useState('55');
  const [minRoe, setMinRoe] = useState('');
  const [maxPe, setMaxPe] = useState('');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const reqIdRef = useRef(0);

  const safeMinScore = minScore !== '' && Number.isFinite(Number(minScore))
    ? Math.max(0, Math.min(100, Number(minScore)))
    : 0;

  const load = useCallback(async (fresh = false) => {
    const id = ++reqIdRef.current;
    setLoading(true);
    setLoadError('');
    try {
      const params = new URLSearchParams({ index, setup, pattern, bias, minScore: String(safeMinScore) });
      if (minRoe !== '' && Number.isFinite(Number(minRoe))) params.set('minRoe', String(Number(minRoe)));
      if (maxPe !== '' && Number.isFinite(Number(maxPe))) params.set('maxPe', String(Number(maxPe)));
      const r = await apiGet(`/api/indices/scanner?${params.toString()}`, fresh ? { fresh: true } : undefined);
      if (reqIdRef.current !== id) return;
      if (r?.ok) setData(r);
      else if (!r?.aborted) {
        const msg = r?.error || 'Scanner failed';
        setLoadError(msg);
        onToast?.(msg);
      }
    } finally {
      if (reqIdRef.current === id) setLoading(false);
    }
  }, [index, setup, pattern, bias, safeMinScore, minRoe, maxPe, onToast]);

  useEffect(() => {
    load();
    return () => { reqIdRef.current += 1; };
  }, [load]);

  const items = data?.items || [];
  const visibleItems = useProgressiveSlice(items, 24, 36);
  const patternCounts = data?.patternCounts || [];
  const setupCounts = data?.setupCounts || [];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Radar size={16} />
          <strong style={{ fontSize: 'var(--text-sm)' }}>Nifty 500 Chart Pattern &amp; Technical Breakout Scanner</strong>
          {data && <span className="muted num" style={{ fontSize: 'var(--text-xs)' }}>({data.matchedCount} matches across {data.totalScanned} active setups)</span>}
        </div>
        <button type="button" className="btn" onClick={() => load(true)} disabled={loading}>
          {loading ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />} Rescan
        </button>
      </div>

      {/* Setup Pills */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        {SETUPS.map((s) => {
          const cnt = setupCounts.find((x) => x.name === s)?.count;
          return (
            <button
              key={s}
              type="button"
              className={`seg-btn ${setup === s ? 'active' : ''}`}
              aria-pressed={setup === s}
              style={{ border: '1px solid var(--border)', borderRadius: 20, padding: '4px 10px', fontSize: 'var(--text-xs)' }}
              onClick={() => setSetup(s)}
            >
              {s === 'ALL' ? 'All Setups' : s}{cnt != null ? ` (${cnt})` : ''}
            </button>
          );
        })}
      </div>

      {/* Filters */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(135px, 1fr))', gap: 8, padding: 10, border: '1px solid var(--border)', borderRadius: 10 }}>
        <label style={{ fontSize: 'var(--text-xs)', display: 'flex', flexDirection: 'column', gap: 3 }}>
          <span className="muted">Universe</span>
          <select className="select" value={index} onChange={(e) => setIndex(e.target.value)}>
            <option value="NIFTY50">Nifty 50</option>
            <option value="NIFTY100">Nifty 100</option>
            <option value="NIFTY500">Nifty 500</option>
          </select>
        </label>
        <label style={{ fontSize: 'var(--text-xs)', display: 'flex', flexDirection: 'column', gap: 3 }}>
          <span className="muted">Chart Pattern</span>
          <select className="select" value={pattern} onChange={(e) => setPattern(e.target.value)}>
            <option value="ALL">Any (Pattern or Setup)</option>
            <option value="ANY">Must have chart pattern</option>
            {pattern !== 'ALL' && pattern !== 'ANY' && !patternCounts.some((p) => p.name === pattern) && (
              <option value={pattern}>{pattern} (0)</option>
            )}
            {patternCounts.map((p) => (
              <option key={p.name} value={p.name}>{p.name} ({p.count})</option>
            ))}
          </select>
        </label>
        <label style={{ fontSize: 'var(--text-xs)', display: 'flex', flexDirection: 'column', gap: 3 }}>
          <span className="muted">Pattern Bias</span>
          <select className="select" value={bias} onChange={(e) => setBias(e.target.value)}>
            <option value="ALL">All Biases</option>
            <option value="Bullish">Bullish</option>
            <option value="Bearish">Bearish</option>
          </select>
        </label>
        <label style={{ fontSize: 'var(--text-xs)', display: 'flex', flexDirection: 'column', gap: 3 }}>
          <span className="muted">Min Score ({safeMinScore})</span>
          <input type="number" min="0" max="100" className="input" value={minScore} onChange={(e) => setMinScore(e.target.value)} />
        </label>
        <label style={{ fontSize: 'var(--text-xs)', display: 'flex', flexDirection: 'column', gap: 3 }}>
          <span className="muted">Min ROE %</span>
          <input type="number" className="input" placeholder="e.g. 15" value={minRoe} onChange={(e) => setMinRoe(e.target.value)} />
        </label>
        <label style={{ fontSize: 'var(--text-xs)', display: 'flex', flexDirection: 'column', gap: 3 }}>
          <span className="muted">Max P/E</span>
          <input type="number" className="input" placeholder="e.g. 30" value={maxPe} onChange={(e) => setMaxPe(e.target.value)} />
        </label>
      </div>

      <LoadErrorBanner error={loadError} onRetry={() => load(true)} retrying={loading} />

      {loading && !data ? (
        <div className="empty-state">Scanning all 500 Nifty 1Y OHLCV charts for patterns &amp; breakouts...</div>
      ) : items.length === 0 ? (
        loadError ? null : <div className="empty-state">No Nifty stocks matched these scanner filters. Try relaxing Min Score, ROE, or P/E.</div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Stock</th>
                <th className="r">LTP / Day</th>
                <th>Chart Patterns</th>
                <th>Breakout Setups</th>
                <th className="c">1Y Spark</th>
                <th className="r">Score</th>
                <th className="r">P/E · ROE</th>
                <th className="r">RSI</th>
                <th className="r">Chart</th>
              </tr>
            </thead>
            <tbody>
              {visibleItems.map((st) => {
                const dayPctN = optNum(st.dayPct);
                const rsiN = optNum(st.rsi);
                const patterns = Array.isArray(st.patterns) ? st.patterns : [];
                const setups = Array.isArray(st.setups) ? st.setups : [];
                return (
                <tr key={st.sym} className="clickable" onClick={() => onSelectIndexStock?.({ ...st, market: 'IN', exch: 'NSE' })}>
                  <td>
                    <div className="sym-row-inline">
                      <CompanyHoverCard stock={{ ...st, market: 'IN', exch: 'NSE' }}>
                        <button
                          type="button"
                          className="sym-link-btn"
                          onClick={(e) => { e.stopPropagation(); onSelectIndexStock?.({ ...st, market: 'IN', exch: 'NSE' }); }}
                        >
                          {st.sym}
                        </button>
                      </CompanyHoverCard>
                      {st.inNifty50 && <span className="mkt-tag mkt-tag-in" style={{ fontSize: '0.58rem' }}>N50</span>}
                    </div>
                    <div className="muted" style={{ fontSize: '0.68rem', maxWidth: 165, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{st.sector}</div>
                  </td>
                  <td className="r num">
                    <div><strong>{fmtPrice(st.ltp)}</strong></div>
                    <div className={dayPctN == null ? 'muted' : dayPctN >= 0 ? 'pos' : 'neg'} style={{ fontSize: '0.68rem' }}>{fmtPct(dayPctN, true, 2)}</div>
                  </td>
                  <td>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                      {patterns.length === 0 ? (
                        <span className="muted" style={{ fontSize: '0.7rem' }}>-</span>
                      ) : patterns.slice(0, 2).map((p, i) => (
                        <span key={i} className={`pat-pill ${p.bias === 'Bullish' ? 'pat-bull' : p.bias === 'Bearish' ? 'pat-bear' : 'pat-neut'}`} style={{ fontSize: '0.66rem' }}>
                          {p.name} · {p.confidence}%
                        </span>
                      ))}
                    </div>
                  </td>
                  <td>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                      {setups.map((s) => (
                        <span key={s} className="pat-pill pat-neut" style={{ fontSize: '0.64rem' }}>{s}</span>
                      ))}
                    </div>
                  </td>
                  <td className="c"><MiniSpark values={st.spark} /></td>
                  <td className="r num">
                    {st.score != null ? <span className={`sig-pill ${signalClass(st.signal)}`} style={{ fontSize: '0.66rem' }}>{st.score}</span> : '-'}
                  </td>
                  <td className="r num" style={{ fontSize: '0.74rem' }}>{st.pe} · {st.roe}</td>
                  <td className={`r num ${rsiN != null && rsiN < 35 ? 'neg' : rsiN != null && rsiN >= 60 ? 'pos' : ''}`}>{rsiN != null ? Math.round(rsiN) : '-'}</td>
                  <td className="r">
                    <button
                      type="button"
                      className="btn btn-ghost"
                      style={{ padding: 4 }}
                      aria-label={`Open ${st.sym} chart`}
                      title={`Open ${st.sym} chart`}
                      onClick={(e) => { e.stopPropagation(); onOpenIndexChart?.({ ...st, market: 'IN', exch: 'NSE' }); }}
                    >
                      <LineChart size={14} />
                    </button>
                  </td>
                </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
