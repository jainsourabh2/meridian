import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Activity, AlertTriangle, Camera, Loader2, RefreshCw, Scale, TrendingUp } from 'lucide-react';
import { apiGet, apiPost, apiPut } from '../utils/api';
import MonthlyReturnsMatrix from './MonthlyReturnsMatrix';
import EquityCurveSvg from './EquityCurveSvg';
import LoadErrorBanner from './LoadErrorBanner';
import { fmtInr, fmtLakh, fmtPct, isUsHolding } from '../utils/format';
import { finiteOr } from '../utils/planningMath';
import { optNum } from '../utils/safePrimitives';
import { useSyncedSubTab } from '../hooks/useSyncedSubTab';
import { useMountedRef } from '../hooks/useMountedRef';

const PortfolioXrayCard = lazy(() => import('./PortfolioXrayCard'));
const VarAndStressPanel = lazy(() => import('./VarAndStressPanel'));

function corrColor(r) {
  if (r >= 0.85) return 'rgba(220, 38, 38, 0.55)';
  if (r >= 0.65) return 'rgba(234, 88, 12, 0.42)';
  if (r >= 0.4) return 'rgba(245, 158, 11, 0.25)';
  if (r >= 0.15) return 'rgba(148, 163, 184, 0.14)';
  if (r <= -0.3) return 'rgba(15, 118, 110, 0.35)';
  return 'transparent';
}

const VALID_ANALYTICS_TABS = new Set(['performance', 'xray', 'risk', 'rebalance']);

export default function AnalyticsTab({ portfolio, subTabJump = null, onSubTabChange, onSelectStock, onAddAction, onToast }) {
  const [subTab, setSubTab] = useSyncedSubTab('analytics', 'performance', VALID_ANALYTICS_TABS, subTabJump, onSubTabChange);
  const [riskData, setRiskData] = useState(null);
  const [riskError, setRiskError] = useState('');
  const [loading, setLoading] = useState(true);
  const [targets, setTargets] = useState({ inPct: 80, usPct: 20, maxStockWt: 10, maxSectorWt: 25, sectors: {} });
  const [targetsLoaded, setTargetsLoaded] = useState(false);
  const [targetsError, setTargetsError] = useState('');
  const [freshCash, setFreshCash] = useState('100000');
  const [showNifty, setShowNifty] = useState(true);
  const [showSp, setShowSp] = useState(true);
  const [niftyCagr, setNiftyCagr] = useState('12');
  const [spCagr, setSpCagr] = useState('14');
  const [savingTargets, setSavingTargets] = useState(false);
  const [savingSnap, setSavingSnap] = useState(false);
  const [xrayKey, setXrayKey] = useState(0);
  const reqIdRef = useRef(0);
  const mountedRef = useMountedRef();

  const load = useCallback(async (fresh = false) => {
    const id = ++reqIdRef.current;
    setLoading(true);
    setRiskError('');
    setTargetsError('');
    try {
      const opts = fresh ? { fresh: true } : undefined;
      const [rRisk, rTg] = await Promise.all([apiGet('/api/analytics/risk', opts), apiGet('/api/analytics/targets', opts)]);
      if (reqIdRef.current !== id) return;
      if (rRisk?.ok) setRiskData(rRisk);
      else if (!rRisk?.aborted) setRiskError(rRisk?.error || 'Could not load portfolio analytics.');
      if (rTg?.ok && rTg.targets) {
        setTargets(rTg.targets);
        setTargetsLoaded(true);
      } else if (!rTg?.aborted) {
        setTargetsError(rTg?.error || 'Could not load saved targets.');
      }
    } finally {
      if (reqIdRef.current === id) setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    return () => { reqIdRef.current += 1; };
  }, [load]);

  const safeInPct = Math.min(100, Math.max(0, finiteOr(targets.inPct, 80)));
  const safeMaxStockWt = Math.min(100, Math.max(1, finiteOr(targets.maxStockWt, 10)));
  const safeMaxSectorWt = Math.min(100, Math.max(5, finiteOr(targets.maxSectorWt, 25)));
  const safeFreshCash = Math.min(1e12, Math.max(0, finiteOr(freshCash, 0)));
  const safeNiftyCagr = Math.min(100, Math.max(-50, finiteOr(niftyCagr, 12)));
  const safeSpCagr = Math.min(100, Math.max(-50, finiteOr(spCagr, 14)));

  const handleSaveSnapshot = async () => {
    if (savingSnap) return;
    setSavingSnap(true);
    try {
      const r = await apiPost('/api/analytics/snapshots', {});
      if (!mountedRef.current) return;
      if (r.ok) {
        onToast?.(`Saved portfolio snapshot for ${r.day}`);
        load(true);
      } else if (!r?.aborted) {
        onToast?.(r?.error || 'Could not save portfolio snapshot');
      }
    } finally {
      if (mountedRef.current) setSavingSnap(false);
    }
  };

  const handleSaveTargets = async () => {
    if (savingTargets || !targetsLoaded) return;
    setSavingTargets(true);
    try {
      const cleanTargets = { inPct: safeInPct, usPct: Number((100 - safeInPct).toFixed(1)), maxStockWt: safeMaxStockWt, maxSectorWt: safeMaxSectorWt };
      const r = await apiPut('/api/analytics/targets', cleanTargets);
      if (!mountedRef.current) return;
      if (r?.ok) {
        setTargets(r.targets);
        setTargetsError('');
        onToast?.('Saved target allocation & concentration caps');
      } else if (!r?.aborted) {
        onToast?.(r?.error || 'Could not save target allocation');
      }
    } finally {
      if (mountedRef.current) setSavingTargets(false);
    }
  };

  const holdings = portfolio?.holdings || [];
  const totalCur = portfolio?.summary?.current || 0;
  const inCur = useMemo(() => holdings.filter((h) => !isUsHolding(h)).reduce((a, h) => a + (h.cur || 0), 0), [holdings]);
  const usCur = useMemo(() => holdings.filter((h) => isUsHolding(h)).reduce((a, h) => a + (h.cur || 0), 0), [holdings]);
  const inWt = totalCur > 0 ? (inCur / totalCur) * 100 : 0;
  const usWt = totalCur > 0 ? (usCur / totalCur) * 100 : 0;

  const stockBreaches = useMemo(
    () => holdings.filter((h) => (h.wt || 0) > safeMaxStockWt).sort((a, b) => b.wt - a.wt),
    [holdings, safeMaxStockWt]
  );
  const sectorBreaches = useMemo(
    () => (portfolio?.sectors || []).filter((s) => (s.wt || 0) > safeMaxSectorWt).sort((a, b) => b.wt - a.wt),
    [portfolio?.sectors, safeMaxSectorWt]
  );

  const postCashTotal = totalCur + safeFreshCash;
  const inDelta = (postCashTotal * safeInPct) / 100 - inCur;
  const usDelta = (postCashTotal * (100 - safeInPct)) / 100 - usCur;

  const m = riskData?.metrics || {};
  const corr = riskData?.correlation || { syms: [], matrix: [], highPairs: [] };
  const resolveCorrMarket = useCallback((sym, idx) => {
    const fromMarkets = Array.isArray(corr.markets) ? corr.markets[idx] : null;
    if (fromMarkets === 'US' || fromMarkets === 'IN') return fromMarkets;
    const fromItem = Array.isArray(corr.items) ? corr.items[idx]?.market : null;
    if (fromItem === 'US' || fromItem === 'IN') return fromItem;
    const fromMap = corr.symMarkets && corr.symMarkets[sym];
    if (fromMap === 'US' || fromMap === 'IN') return fromMap;
    const match = holdings.find((h) => h.sym === sym);
    return match ? (isUsHolding(match) ? 'US' : 'IN') : undefined;
  }, [corr, holdings]);

  return (
    <section className="sheet">
      <div className="sheet-head">
        <div>
          <h2 className="sheet-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <TrendingUp size={18} /> Analytics, risk &amp; rebalancer
          </h2>
          <p className="sheet-desc">
            Indexed equity curve vs benchmarks, correlation heatmap, drawdown/Sharpe/Sortino risk ratios, and target allocation rebalancing.
          </p>
        </div>
        <div style={{ display: 'inline-flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <div className="segmented" role="tablist" aria-label="Analytics section">
            <button type="button" role="tab" aria-selected={subTab === 'performance'} className={`seg-btn ${subTab === 'performance' ? 'active' : ''}`} onClick={() => setSubTab('performance')}>Performance</button>
            <button type="button" role="tab" aria-selected={subTab === 'xray'} className={`seg-btn ${subTab === 'xray' ? 'active' : ''}`} onClick={() => setSubTab('xray')}>Nifty X-Ray</button>
            <button type="button" role="tab" aria-selected={subTab === 'risk'} className={`seg-btn ${subTab === 'risk' ? 'active' : ''}`} onClick={() => setSubTab('risk')}>
              Risk &amp; correlation {(stockBreaches.length + sectorBreaches.length) > 0 && `(${stockBreaches.length + sectorBreaches.length})`}
            </button>
            <button type="button" role="tab" aria-selected={subTab === 'rebalance'} className={`seg-btn ${subTab === 'rebalance' ? 'active' : ''}`} onClick={() => setSubTab('rebalance')}>Rebalancer</button>
          </div>
          <button type="button" className="btn" onClick={handleSaveSnapshot} disabled={savingSnap} title="Record today's exact portfolio snapshot">
            <Camera size={14} /> {savingSnap ? 'Saving...' : 'Snapshot'}
          </button>
          <button type="button" className="btn btn-primary" onClick={() => { if (subTab === 'xray') setXrayKey((n) => n + 1); load(true); }} disabled={loading}>
            {loading ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />} Refresh
          </button>
        </div>
      </div>

      <div className="sheet-body" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        {subTab === 'xray' ? (
          <Suspense fallback={<div className="empty-state">Loading Nifty X-Ray…</div>}>
            <PortfolioXrayCard refreshSeq={xrayKey} onSelectStock={onSelectStock} onToast={onToast} />
          </Suspense>
        ) : loading && !riskData ? (
          <div className="empty-state">Computing portfolio curve &amp; correlation matrix...</div>
        ) : subTab === 'performance' ? (
          <>
            <LoadErrorBanner error={riskError} onRetry={() => load(true)} retrying={loading} />
            <div className="admin-kpis num">
              <div className="admin-kpi"><span>Annualized return</span><strong className={(m.annRet ?? 0) >= 0 ? 'pos' : 'neg'}>{m.annRet != null ? fmtPct(m.annRet, true, 1) : '-'}</strong><small>{m.sessions || 0} sessions (backcast)</small></div>
              <div className="admin-kpi"><span>Annual volatility</span><strong>{m.annVol != null ? `${m.annVol}%` : '-'}</strong><small>Daily std × √252</small></div>
              <div className="admin-kpi"><span>Max drawdown</span><strong className="neg">{m.maxDd != null ? `${m.maxDd}%` : '-'}</strong><small>{m.maxDdDay || '-'}</small></div>
              <div className="admin-kpi"><span>Sharpe / Sortino</span><strong>{m.sharpe ?? '-'} / {m.sortino ?? '-'}</strong><small>Rf = 6.5% p.a.</small></div>
              <div className="admin-kpi"><span>Best / worst day</span><strong><span className="pos">{m.bestDay ? `+${m.bestDay.pct}%` : '-'}</span> / <span className="neg">{m.worstDay ? `${m.worstDay.pct}%` : '-'}</span></strong><small>{m.bestDay?.day || ''}</small></div>
              <div className="admin-kpi"><span>Daily snapshots</span><strong>{riskData?.snapshots?.length || 0}</strong><small>Auto-saved in SQLite</small></div>
            </div>

            <div style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 14, background: 'var(--surface)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
                <strong style={{ fontSize: 'var(--text-sm)' }}>Equity curve (indexed to 100 · {riskData?.coveredCount || 0}/{riskData?.totalHoldings || 0} stocks with history)</strong>
                <div style={{ display: 'inline-flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', fontSize: 'var(--text-xs)' }}>
                  <div style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>
                    <label style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>
                      <input type="checkbox" checked={showNifty} onChange={(e) => setShowNifty(e.target.checked)} />
                      <span style={{ color: 'var(--accent)', fontWeight: 600 }}>NIFTY 50</span>
                    </label>
                    <input type="number" min="-50" max="100" aria-label="Nifty 50 benchmark CAGR percentage" className="input" style={{ width: 52, padding: '2px 4px', fontSize: '0.72rem' }} value={niftyCagr} onChange={(e) => setNiftyCagr(e.target.value)} />%
                  </div>
                  <div style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>
                    <label style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>
                      <input type="checkbox" checked={showSp} onChange={(e) => setShowSp(e.target.checked)} />
                      <span style={{ color: 'var(--warn)', fontWeight: 600 }}>S&amp;P 500</span>
                    </label>
                    <input type="number" min="-50" max="100" aria-label="S&P 500 benchmark CAGR percentage" className="input" style={{ width: 52, padding: '2px 4px', fontSize: '0.72rem' }} value={spCagr} onChange={(e) => setSpCagr(e.target.value)} />%
                  </div>
                </div>
              </div>
              <EquityCurveSvg series={riskData?.backcast || []} niftyCagr={safeNiftyCagr} spCagr={safeSpCagr} showNifty={showNifty} showSp={showSp} />
              <p className="muted" style={{ fontSize: '0.7rem', margin: '8px 0 0' }}>
                Backcast reflects current share quantities applied to stored 1-year daily OHLCV closes (constant-weight TWRR estimate). Exact daily snapshots accumulate automatically each day you open Meridian.
              </p>
            </div>

            <MonthlyReturnsMatrix monthlyMatrix={riskData?.monthlyMatrix} />
          </>
        ) : subTab === 'risk' ? (
          <>
            <LoadErrorBanner error={riskError} onRetry={() => load(true)} retrying={loading} />
            {(stockBreaches.length > 0 || sectorBreaches.length > 0) ? (
              <div style={{ border: '1px solid rgba(217, 119, 6, 0.4)', background: 'rgba(217, 119, 6, 0.08)', borderRadius: 10, padding: 12 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, fontSize: 'var(--text-sm)', marginBottom: 6 }}>
                  <AlertTriangle size={15} style={{ color: 'var(--warn)' }} /> Concentration cap warnings
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, fontSize: 'var(--text-xs)' }}>
                  {stockBreaches.map((h) => (
                    <button key={`${isUsHolding(h) ? 'US' : 'IN'}:${h.sym}`} type="button" className="btn" style={{ padding: '3px 8px', fontSize: '0.72rem' }} onClick={() => onSelectStock?.(h.sym, isUsHolding(h) ? 'US' : 'IN')}>
                      <strong>{h.sym}</strong> {(optNum(h.wt) ?? 0).toFixed(1)}% &gt; {safeMaxStockWt}%
                    </button>
                  ))}
                  {sectorBreaches.map((s) => (
                    <span key={s.sector} className="pat-pill pat-bear">{s.sector}: {(optNum(s.wt) ?? 0).toFixed(1)}% &gt; {safeMaxSectorWt}%</span>
                  ))}
                </div>
              </div>
            ) : (
              <div className="muted" style={{ fontSize: 'var(--text-xs)' }}>
                <Activity size={13} style={{ verticalAlign: '-2px', marginRight: 4 }} />
                All stocks are within your {safeMaxStockWt}% cap and all sectors are within {safeMaxSectorWt}%.
              </div>
            )}

            <Suspense fallback={<div className="empty-state">Loading VaR &amp; stress models…</div>}>
              <VarAndStressPanel
                varAndStress={riskData?.varAndStress}
                holdings={holdings}
                onSelectStock={(st) => onSelectStock?.(st.sym, isUsHolding(st) ? 'US' : 'IN')}
              />
            </Suspense>

            {corr.highPairs.length > 0 && (
              <div>
                <h3 style={{ fontSize: 'var(--text-sm)', margin: '0 0 8px' }}>Highly correlated pairs (r ≥ 0.65)</h3>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {corr.highPairs.map((p, idx) => {
                    const cVal = optNum(p.corr);
                    const aMkt = p.aMarket || resolveCorrMarket(p.a, corr.syms.indexOf(p.a));
                    const bMkt = p.bMarket || resolveCorrMarket(p.b, corr.syms.indexOf(p.b));
                    return (
                      <span key={`${p.aMarket || ''}:${p.a}-${p.bMarket || ''}:${p.b}-${idx}`} className="pat-pill pat-neut num" style={{ fontSize: '0.72rem' }}>
                        <button type="button" className="sym-link-btn" onClick={() => onSelectStock?.(p.a, aMkt)}>{p.a}</button>
                        {' ↔ '}
                        <button type="button" className="sym-link-btn" onClick={() => onSelectStock?.(p.b, bMkt)}>{p.b}</button>
                        {' · '}r = {cVal != null ? cVal.toFixed(2) : '-'}
                      </span>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="table-wrap">
              <table style={{ fontSize: '0.68rem' }}>
                <thead>
                  <tr>
                    <th>Top 14 holdings</th>
                    {corr.syms.map((s, idx) => {
                      const colMkt = resolveCorrMarket(s, idx);
                      return (
                        <th key={`${colMkt || 'IN'}:${s}:${idx}`} className="c" style={{ padding: '4px 5px' }}>
                          {s.slice(0, 7)}
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody>
                  {corr.syms.map((rowSym, i) => {
                    const rowMkt = resolveCorrMarket(rowSym, i);
                    return (
                      <tr key={`${rowMkt || 'IN'}:${rowSym}:${i}`}>
                        <td>
                          <button type="button" className="sym-link-btn" onClick={() => onSelectStock?.(rowSym, rowMkt)}>{rowSym}</button>
                          {rowMkt === 'US' && <span className="mkt-tag mkt-tag-us" style={{ marginLeft: 4, fontSize: '0.54rem' }}>US</span>}
                        </td>
                        {(corr.matrix[i] || []).map((val, j) => {
                          const numVal = optNum(val);
                          const okVal = numVal != null;
                          return (
                            <td key={j} className="c num" style={{ padding: '4px 5px', background: i === j ? 'var(--surface-subtle)' : (okVal ? corrColor(numVal) : 'transparent'), fontWeight: i === j ? 700 : 400 }} title={`${rowSym} vs ${corr.syms[j]}: ${okVal ? numVal : '-'}`}>
                              {i === j ? '1.0' : okVal ? numVal.toFixed(2) : '-'}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          <>
            <LoadErrorBanner error={targetsError} onRetry={() => load(true)} retrying={loading} />
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10, padding: 12, border: '1px solid var(--border)', borderRadius: 10 }}>
              <label style={{ fontSize: 'var(--text-xs)', display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span className="muted">Target India % (US = {Number((100 - safeInPct).toFixed(1))}%)</span>
                <input type="number" min="0" max="100" className="input" value={targets.inPct} onChange={(e) => setTargets((t) => ({ ...t, inPct: e.target.value }))} />
              </label>
              <label style={{ fontSize: 'var(--text-xs)', display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span className="muted">Max single stock weight %</span>
                <input type="number" min="1" max="100" className="input" value={targets.maxStockWt} onChange={(e) => setTargets((t) => ({ ...t, maxStockWt: e.target.value }))} />
              </label>
              <label style={{ fontSize: 'var(--text-xs)', display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span className="muted">Max sector weight %</span>
                <input type="number" min="5" max="100" className="input" value={targets.maxSectorWt} onChange={(e) => setTargets((t) => ({ ...t, maxSectorWt: e.target.value }))} />
              </label>
              <label style={{ fontSize: 'var(--text-xs)', display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span className="muted">Fresh cash to deploy (₹)</span>
                <input type="number" min="0" step="10000" className="input" value={freshCash} onChange={(e) => setFreshCash(e.target.value)} />
              </label>
              <div style={{ display: 'flex', alignItems: 'flex-end' }}>
                <button type="button" className="btn btn-primary" onClick={handleSaveTargets} disabled={savingTargets || !targetsLoaded} style={{ width: '100%' }}>
                  <Scale size={14} /> {savingTargets ? 'Saving...' : 'Save caps'}
                </button>
              </div>
            </div>

            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Market</th>
                    <th className="r">Current</th>
                    <th className="r">Actual %</th>
                    <th className="r">Target %</th>
                    <th className="r">Action (+{fmtInr(safeFreshCash)} cash)</th>
                    <th className="r">Queue</th>
                  </tr>
                </thead>
                <tbody>
                  {[
                    { name: 'India (NSE / BSE)', sym: 'NIFTYBEES', exch: 'NSE', cur: inCur, wt: inWt, tgt: safeInPct, delta: inDelta },
                    { name: 'US (NASDAQ / NYSE)', sym: 'US-EQUITY', exch: 'US', cur: usCur, wt: usWt, tgt: 100 - safeInPct, delta: usDelta },
                  ].map((row) => (
                    <tr key={row.name}>
                      <td><strong>{row.name}</strong></td>
                      <td className="r num">{fmtLakh(row.cur)}</td>
                      <td className="r num">{row.wt.toFixed(1)}%</td>
                      <td className="r num">{row.tgt.toFixed(1)}%</td>
                      <td className={`r num ${row.delta >= 0 ? 'pos' : 'neg'}`}>
                        <strong>{row.delta >= 0 ? `Buy ${fmtInr(row.delta)}` : `Trim ${fmtInr(Math.abs(row.delta))}`}</strong>
                      </td>
                      <td className="r">
                        <button
                          type="button"
                          className="btn"
                          style={{ padding: '3px 8px', fontSize: '0.72rem' }}
                          onClick={() => onAddAction?.({
                            sym: row.sym,
                            exch: row.exch,
                            action: row.delta >= 0 ? 'Buy' : 'Trim',
                            qty: 1,
                            estProceeds: row.delta < 0 ? Math.round(Math.abs(row.delta || 0)) : 0,
                            note: `Rebalance ${row.name} from ${row.wt.toFixed(1)}% toward ${row.tgt}% (${row.delta >= 0 ? 'add' : 'trim'} ${fmtInr(Math.abs(row.delta))})`,
                          })}
                        >
                          Queue
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
