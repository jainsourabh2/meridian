import React, { useEffect, useRef, useState } from 'react';
import { FlaskConical, Loader2, Play } from 'lucide-react';
import { apiPost } from '../utils/api';
import { fmtPct, fmtPrice, signalClass } from '../utils/format';
import { optNum } from '../utils/safePrimitives';
import LoadErrorBanner from './LoadErrorBanner';

const PRESETS = [
  {
    name: 'Quality Compounders',
    cfg: { index: 'NIFTY500', minScore: 68, minRoe: 18, maxPe: 40, maxDe: 0.6, aboveSma200: true, topN: 15, rebalance: 'quarterly', rankBy: 'score' },
  },
  {
    name: 'Value + Momentum',
    cfg: { index: 'NIFTY500', minScore: 60, minRoe: 12, maxPe: 22, maxDe: 1.0, aboveSma200: true, topN: 15, rebalance: 'monthly', rankBy: 'ret1y' },
  },
  {
    name: 'Nifty 50 Leaders',
    cfg: { index: 'NIFTY50', minScore: 60, minRoe: 15, maxPe: '', maxDe: '', aboveSma200: true, topN: 10, rebalance: 'quarterly', rankBy: 'score' },
  },
  {
    name: 'High-ROE Growth',
    cfg: { index: 'NIFTY100', minScore: 55, minRoe: 20, maxPe: '', maxDe: 0.5, aboveSma200: false, topN: 12, rebalance: 'hold', rankBy: 'roe' },
  },
];

function BacktestCurveSvg({ curve = [] }) {
  const clean = Array.isArray(curve)
    ? curve.filter((c) => c && optNum(c.strategy) !== null && optNum(c.benchmark) !== null)
    : [];
  if (clean.length < 2) return null;
  const W = 740;
  const H = 215;
  const padL = 46;
  const padR = 16;
  const padT = 14;
  const padB = 26;
  const vals = clean.flatMap((c) => [Number(c.strategy), Number(c.benchmark)]);
  const minV = Math.min(...vals, 95);
  const maxV = Math.max(...vals, 105);
  const span = maxV - minV || 1;
  const xAt = (i) => padL + (i / (clean.length - 1)) * (W - padL - padR);
  const yAt = (v) => padT + ((maxV - v) / span) * (H - padT - padB);
  const sPath = clean.map((c, i) => `${i === 0 ? 'M' : 'L'}${xAt(i).toFixed(1)} ${yAt(Number(c.strategy)).toFixed(1)}`).join(' ');
  const bPath = clean.map((c, i) => `${i === 0 ? 'M' : 'L'}${xAt(i).toFixed(1)} ${yAt(Number(c.benchmark)).toFixed(1)}`).join(' ');
  const last = clean[clean.length - 1];
  const color = Number(last.strategy) >= 100 ? 'var(--profit)' : 'var(--loss)';

  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 'auto', display: 'block' }} role="img" aria-label="Backtest strategy vs Nifty 50 curve">
      {[minV, (minV + maxV) / 2, maxV].map((v, idx) => (
        <g key={idx}>
          <line x1={padL} y1={yAt(v)} x2={W - padR} y2={yAt(v)} stroke="var(--border)" strokeDasharray="3 3" />
          <text x={padL - 6} y={yAt(v) + 3} textAnchor="end" fontSize="9.5" fill="var(--ink-muted)">{v.toFixed(0)}</text>
        </g>
      ))}
      <line x1={padL} y1={yAt(100)} x2={W - padR} y2={yAt(100)} stroke="var(--ink-muted)" strokeDasharray="4 4" opacity="0.5" />
      <path d={bPath} fill="none" stroke="var(--accent)" strokeWidth="1.5" strokeDasharray="5 3" />
      <path d={sPath} fill="none" stroke={color} strokeWidth="2.2" />
      <text x={padL} y={H - 6} fontSize="9.5" fill="var(--ink-muted)">{clean[0].day}</text>
      <text x={W - padR} y={H - 6} textAnchor="end" fontSize="9.5" fill="var(--ink-muted)">{last.day}</text>
    </svg>
  );
}

export default function BacktesterPanel({ onSelectIndexStock, onToast }) {
  const [cfg, setCfg] = useState(PRESETS[0].cfg);
  const [result, setResult] = useState(null);
  const [running, setRunning] = useState(false);
  const [runError, setRunError] = useState('');
  const reqIdRef = useRef(0);

  const runTest = async (nextCfg = cfg) => {
    const id = ++reqIdRef.current;
    setRunning(true);
    setRunError('');
    try {
      const r = await apiPost('/api/indices/backtest', nextCfg);
      if (reqIdRef.current !== id) return;
      if (r?.ok) setResult(r);
      else if (!r?.aborted) {
        const msg = r?.error || 'Backtest failed';
        setRunError(msg);
        onToast?.(msg);
      }
    } finally {
      if (reqIdRef.current === id) setRunning(false);
    }
  };

  useEffect(() => {
    runTest(PRESETS[0].cfg);
    return () => { reqIdRef.current += 1; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const m = result?.metrics;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <FlaskConical size={16} />
          <strong style={{ fontSize: 'var(--text-sm)' }}>Multi-Factor Screener &amp; 1-Year Historical Strategy Backtester</strong>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {PRESETS.map((p) => (
            <button
              key={p.name}
              type="button"
              className="btn"
              style={{ padding: '4px 9px', fontSize: 'var(--text-xs)' }}
              onClick={() => { setCfg(p.cfg); runTest(p.cfg); }}
            >
              {p.name}
            </button>
          ))}
        </div>
      </div>

      {/* Factor Rule Builder */}
      <form
        onSubmit={(e) => { e.preventDefault(); runTest(cfg); }}
        style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(125px, 1fr))', gap: 8, padding: 12, border: '1px solid var(--border)', borderRadius: 10 }}
      >
        <label style={{ fontSize: 'var(--text-xs)', display: 'flex', flexDirection: 'column', gap: 3 }}>
          <span className="muted">Universe</span>
          <select className="select" value={cfg.index} onChange={(e) => setCfg((c) => ({ ...c, index: e.target.value }))}>
            <option value="NIFTY50">Nifty 50</option>
            <option value="NIFTY100">Nifty 100</option>
            <option value="NIFTY500">Nifty 500</option>
          </select>
        </label>
        <label style={{ fontSize: 'var(--text-xs)', display: 'flex', flexDirection: 'column', gap: 3 }}>
          <span className="muted">Min Score</span>
          <input type="number" min="0" max="100" className="input" value={cfg.minScore} onChange={(e) => setCfg((c) => ({ ...c, minScore: e.target.value }))} />
        </label>
        <label style={{ fontSize: 'var(--text-xs)', display: 'flex', flexDirection: 'column', gap: 3 }}>
          <span className="muted">Min ROE %</span>
          <input type="number" step="any" className="input" placeholder="e.g. 15" value={cfg.minRoe} onChange={(e) => setCfg((c) => ({ ...c, minRoe: e.target.value }))} />
        </label>
        <label style={{ fontSize: 'var(--text-xs)', display: 'flex', flexDirection: 'column', gap: 3 }}>
          <span className="muted">Max P/E</span>
          <input type="number" step="any" className="input" placeholder="e.g. 35" value={cfg.maxPe} onChange={(e) => setCfg((c) => ({ ...c, maxPe: e.target.value }))} />
        </label>
        <label style={{ fontSize: 'var(--text-xs)', display: 'flex', flexDirection: 'column', gap: 3 }}>
          <span className="muted">Max D/E</span>
          <input type="number" min="0" step="any" className="input" placeholder="e.g. 0.8" value={cfg.maxDe} onChange={(e) => setCfg((c) => ({ ...c, maxDe: e.target.value }))} />
        </label>
        <label style={{ fontSize: 'var(--text-xs)', display: 'flex', flexDirection: 'column', gap: 3 }}>
          <span className="muted">Top N Stocks</span>
          <input type="number" min="3" max="30" className="input" value={cfg.topN} onChange={(e) => setCfg((c) => ({ ...c, topN: e.target.value }))} />
        </label>
        <label style={{ fontSize: 'var(--text-xs)', display: 'flex', flexDirection: 'column', gap: 3 }}>
          <span className="muted">Rank By</span>
          <select className="select" value={cfg.rankBy} onChange={(e) => setCfg((c) => ({ ...c, rankBy: e.target.value }))}>
            <option value="score">Model Score</option>
            <option value="roe">Highest ROE</option>
            <option value="ret1y">1Y Momentum</option>
            <option value="mcap">Market Cap</option>
          </select>
        </label>
        <label style={{ fontSize: 'var(--text-xs)', display: 'flex', flexDirection: 'column', gap: 3 }}>
          <span className="muted">Rebalance</span>
          <select className="select" value={cfg.rebalance} onChange={(e) => setCfg((c) => ({ ...c, rebalance: e.target.value }))}>
            <option value="quarterly">Quarterly</option>
            <option value="monthly">Monthly</option>
            <option value="hold">Buy &amp; Hold</option>
          </select>
        </label>
        <label style={{ fontSize: 'var(--text-xs)', display: 'flex', alignItems: 'center', gap: 6, paddingTop: 14 }}>
          <input type="checkbox" checked={Boolean(cfg.aboveSma200)} onChange={(e) => setCfg((c) => ({ ...c, aboveSma200: e.target.checked }))} />
          <span>Above SMA 200</span>
        </label>
        <div style={{ display: 'flex', alignItems: 'flex-end' }}>
          <button type="submit" className="btn btn-primary" disabled={running} style={{ width: '100%' }}>
            {running ? <Loader2 size={14} className="spin" /> : <Play size={14} />} Run Backtest
          </button>
        </div>
      </form>

      <LoadErrorBanner error={runError} onRetry={() => runTest(cfg)} retrying={running} />

      {running && !result ? (
        <div className="empty-state">Running 1-year historical simulation...</div>
      ) : result && !m ? (
        <div className="empty-state">{result.note || 'No stocks matched your rules.'}</div>
      ) : result && m ? (
        <>
          <div className="admin-kpis num">
            <div className="admin-kpi">
              <span>1Y Strategy Return</span>
              <strong className={optNum(m.totalRet) == null ? 'muted' : optNum(m.totalRet) >= 0 ? 'pos' : 'neg'}>{fmtPct(m.totalRet, true, 2)}</strong>
              <small>{result.selectedCount} stocks selected ({result.matchedCount} matched)</small>
            </div>
            <div className="admin-kpi">
              <span>Nifty 50 Benchmark</span>
              <strong className={optNum(m.benchRet) == null ? 'muted' : optNum(m.benchRet) >= 0 ? 'pos' : 'neg'}>{fmtPct(m.benchRet, true, 2)}</strong>
              <small>Alpha: <strong className={optNum(m.alpha) == null ? 'muted' : optNum(m.alpha) >= 0 ? 'pos' : 'neg'}>{fmtPct(m.alpha, true, 2)}</strong></small>
            </div>
            <div className="admin-kpi">
              <span>Max Drawdown / Vol</span>
              <strong className="neg">{m.maxDd}%</strong>
              <small>Ann. Vol {m.annVol ?? '-'}%</small>
            </div>
            <div className="admin-kpi">
              <span>Sharpe / Monthly Win</span>
              <strong>{m.sharpe ?? '-'}</strong>
              <small>{m.winMonths}/{m.totalMonths} positive · {m.beatBenchMonths}/{m.totalMonths} beat N50</small>
            </div>
          </div>

          <div style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 12, background: 'var(--surface)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 'var(--text-xs)', marginBottom: 6 }}>
              <strong>Equal-Weight Strategy vs Nifty 50 (Indexed to 100 · {result.rebalance})</strong>
              <span>
                <span style={{ color: (optNum(m.totalRet) ?? 0) >= 0 ? 'var(--profit)' : 'var(--loss)', fontWeight: 700 }}>● Strategy</span>
                {' · '}
                <span style={{ color: 'var(--accent)', fontWeight: 700 }}>--- Nifty 50</span>
              </span>
            </div>
            <BacktestCurveSvg curve={result.curve} />
            <p className="muted" style={{ fontSize: '0.68rem', margin: '6px 0 0' }}>{result.note}</p>
          </div>

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Selected Basket ({result.selectedCount})</th>
                  <th>Sector</th>
                  <th className="r">LTP</th>
                  <th className="r">Score</th>
                  <th className="r">P/E</th>
                  <th className="r">ROE</th>
                  <th className="r">1Y Return</th>
                </tr>
              </thead>
              <tbody>
                {(result.selectedStocks || []).map((st) => {
                  const ret1YN = optNum(st.ret1Y);
                  return (
                  <tr key={st.sym} className="clickable" onClick={() => onSelectIndexStock?.({ ...st, market: 'IN', exch: 'NSE' })}>
                    <td>
                      <button
                        type="button"
                        className="sym-link-btn"
                        onClick={(e) => { e.stopPropagation(); onSelectIndexStock?.({ ...st, market: 'IN', exch: 'NSE' }); }}
                      >
                        {st.sym}
                      </button>{' '}
                      <span className="muted" style={{ fontSize: '0.7rem' }}>{st.name}</span>
                    </td>
                    <td className="muted" style={{ fontSize: '0.72rem' }}>{st.sector}</td>
                    <td className="r num">{fmtPrice(st.ltp)}</td>
                    <td className="r num"><span className={`sig-pill ${signalClass(st.signal)}`} style={{ fontSize: '0.66rem' }}>{st.score}</span></td>
                    <td className="r num">{st.pe}</td>
                    <td className="r num">{st.roe}</td>
                    <td className={`r num ${ret1YN == null ? 'muted' : ret1YN >= 0 ? 'pos' : 'neg'}`}><strong>{fmtPct(ret1YN)}</strong></td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      ) : null}
    </div>
  );
}
