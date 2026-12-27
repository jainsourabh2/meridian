import React, { useEffect, useMemo, useState } from 'react';
import { BarChart3, Compass } from 'lucide-react';
import { apiGet } from '../utils/api';
import {
  computeBrinsonAttribution,
  computeFiveFactorProfile,
} from '../utils/valuationAndFactors';
import { fmtPct } from '../utils/format';
import { safePositiveFx } from '../utils/planningMath';
import LoadErrorBanner from './LoadErrorBanner';

export default function FactorAndAttributionPanel({ holdings = [], marketFilter = 'ALL', fxRate = 86 }) {
  const safeFx = safePositiveFx(fxRate, 86);
  const [benchCode, setBenchCode] = useState(marketFilter === 'US' ? 'SP500' : 'NIFTY50');
  const [benchStocks, setBenchStocks] = useState([]);
  const [fxMovePct, setFxMovePct] = useState('3.0');
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [retrySeq, setRetrySeq] = useState(0);

  useEffect(() => {
    setBenchCode(marketFilter === 'US' ? 'SP500' : 'NIFTY50');
  }, [marketFilter]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setLoadError('');
    setBenchStocks([]);
    const endpoint = benchCode === 'SP500'
      ? '/api/indices/us?index=SP500'
      : '/api/indices?index=NIFTY50';
    apiGet(endpoint, retrySeq > 0 ? { fresh: true } : undefined)
      .then((r) => {
        if (!alive) return;
        if (r?.ok) {
          const rows = r.stocks || r.items || [];
          setBenchStocks(Array.isArray(rows) ? rows : []);
        } else if (!r?.aborted) {
          setLoadError(r?.error || `Could not load ${benchCode === 'SP500' ? 'S&P 500' : 'Nifty 50'} benchmark constituents (showing baseline fallback).`);
        }
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => { alive = false; };
  }, [benchCode, retrySeq]);

  const factorProfile = useMemo(
    () => computeFiveFactorProfile(holdings, benchStocks, safeFx),
    [holdings, benchStocks, safeFx]
  );

  const brinson = useMemo(
    () => computeBrinsonAttribution(holdings, benchStocks, fxMovePct === '' ? 0 : Number(fxMovePct)),
    [holdings, benchStocks, fxMovePct]
  );

  const benchLabel = benchCode === 'SP500' ? 'S&P 500' : 'Nifty 50';

  if (!holdings.length) return null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <LoadErrorBanner error={loadError} onRetry={() => setRetrySeq((n) => n + 1)} retrying={loading} />
      {/* 5-Factor Style Exposure */}
      <section className="card">
        <div className="section-head" style={{ marginBottom: 10 }}>
          <div>
            <h3 style={{ display: 'flex', alignItems: 'center', gap: 7, margin: 0 }}>
              <Compass size={16} /> 5-Factor Style Exposure vs {benchLabel}
            </h3>
            <p className="muted" style={{ fontSize: 'var(--text-xs)', margin: '3px 0 0' }}>
              Value-weighted factor tilts (0–100) across Value, Quality, Momentum, Low Volatility &amp; Size
              {loading ? ' · Loading benchmark...' : benchStocks.length >= 10 ? ` · ${benchStocks.length} benchmark stocks` : ' · Using baseline reference'}
            </p>
          </div>
          <div className="pill-row">
            <button
              type="button"
              className={`chip ${benchCode === 'NIFTY50' ? 'active' : ''}`}
              aria-pressed={benchCode === 'NIFTY50'}
              onClick={() => setBenchCode('NIFTY50')}
            >
              vs Nifty 50
            </button>
            <button
              type="button"
              className={`chip ${benchCode === 'SP500' ? 'active' : ''}`}
              aria-pressed={benchCode === 'SP500'}
              onClick={() => setBenchCode('SP500')}
            >
              vs S&amp;P 500
            </button>
          </div>
        </div>

        <div className="factor-grid">
          {factorProfile.factors.map((f) => {
            const tiltCls = f.tilt >= 3 ? 'pos' : f.tilt <= -3 ? 'neg' : 'muted';
            return (
              <div key={f.key} className="factor-row">
                <div className="factor-row-head">
                  <strong>{f.label}</strong>
                  <div className="num" style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 'var(--text-xs)' }}>
                    <span>Portfolio <strong>{f.portfolio}</strong></span>
                    <span className="muted">{benchLabel} {f.benchmark}</span>
                    <span className={tiltCls} style={{ fontWeight: 600 }}>
                      {f.tilt >= 0 ? `+${f.tilt}` : f.tilt} tilt
                    </span>
                  </div>
                </div>
                <div className="factor-bar-track" role="img" aria-label={`${f.label}: portfolio ${f.portfolio}, benchmark ${f.benchmark}`}>
                  <div
                    className="factor-bar-port"
                    style={{ width: `${Math.max(4, Math.min(100, f.portfolio))}%` }}
                  />
                  <div
                    className="factor-bar-bench"
                    style={{ left: `${Math.max(0, Math.min(99, f.benchmark))}%` }}
                    title={`${benchLabel}: ${f.benchmark}`}
                  />
                </div>
                {f.leaders.length > 0 && (
                  <div className="muted" style={{ fontSize: '0.7rem', marginTop: 3 }}>
                    Top contributors: {f.leaders.join(' · ')}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {factorProfile.dominant && factorProfile.weakest && (
          <div className="notice info" style={{ marginTop: 10, fontSize: 'var(--text-xs)' }}>
            Strongest factor tilt: <strong>{factorProfile.dominant.label} ({factorProfile.dominant.portfolio}/100)</strong>.
            Lightest exposure: <strong>{factorProfile.weakest.label} ({factorProfile.weakest.portfolio}/100)</strong>.
          </div>
        )}
      </section>

      {/* Brinson Performance Attribution */}
      <section className="card">
        <div className="section-head" style={{ marginBottom: 10 }}>
          <div>
            <h3 style={{ display: 'flex', alignItems: 'center', gap: 7, margin: 0 }}>
              <BarChart3 size={16} /> Brinson Performance Attribution (1Y)
            </h3>
            <p className="muted" style={{ fontSize: 'var(--text-xs)', margin: '3px 0 0' }}>
              Decomposes active return vs {benchLabel} into Sector Allocation, Stock Selection, Interaction &amp; USD-INR FX effect
            </p>
          </div>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 'var(--text-xs)' }}>
            <span className="muted">1Y USD/INR move %</span>
            <input
              className="input num"
              type="number"
              step="0.5"
              style={{ width: 68, padding: '4px 6px' }}
              value={fxMovePct}
              onChange={(e) => setFxMovePct(e.target.value)}
            />
          </label>
        </div>

        <div className="kpi-grid" style={{ marginBottom: 12 }}>
          <div className="kpi-card">
            <div className="kpi-label">Portfolio 1Y vs {benchLabel}</div>
            <div className={`kpi-val num ${brinson.activeRetPct >= 0 ? 'pos' : 'neg'}`}>
              {fmtPct(brinson.activeRetPct)} active
            </div>
            <div className="kpi-sub num">
              Port {fmtPct(brinson.portfolioRetPct)} · Bench {fmtPct(brinson.benchmarkRetPct)}
            </div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Sector Allocation Effect</div>
            <div className={`kpi-val num ${brinson.allocationEffect >= 0 ? 'pos' : 'neg'}`}>
              {fmtPct(brinson.allocationEffect)}
            </div>
            <div className="kpi-sub">Over/underweighting winning sectors</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Stock Selection Effect</div>
            <div className={`kpi-val num ${brinson.selectionEffect >= 0 ? 'pos' : 'neg'}`}>
              {fmtPct(brinson.selectionEffect)}
            </div>
            <div className="kpi-sub">Picking winners inside each sector</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Interaction + FX Effect</div>
            <div className={`kpi-val num ${(brinson.interactionEffect + brinson.fxEffect) >= 0 ? 'pos' : 'neg'}`}>
              {fmtPct(brinson.interactionEffect)} / {fmtPct(brinson.fxEffect)}
            </div>
            <div className="kpi-sub">
              US wt {brinson.usWeightPct || 0}% · FX tailwind/drag
            </div>
          </div>
        </div>

        {brinson.sectors.length > 0 && (
          <div className="table-wrap">
            <table className="num">
              <thead>
                <tr>
                  <th style={{ textAlign: 'left' }}>Sector</th>
                  <th>Port Wt</th>
                  <th>Bench Wt</th>
                  <th>Port 1Y</th>
                  <th>Bench 1Y</th>
                  <th>Allocation</th>
                  <th>Selection</th>
                  <th>Total Alpha</th>
                </tr>
              </thead>
              <tbody>
                {brinson.sectors.map((row) => (
                  <tr key={row.sector}>
                    <td style={{ textAlign: 'left', fontWeight: 500 }}>{row.sector}</td>
                    <td>{row.portWt.toFixed(1)}%</td>
                    <td className="muted">{row.benchWt.toFixed(1)}%</td>
                    <td className={row.portRet >= 0 ? 'pos' : 'neg'}>{fmtPct(row.portRet)}</td>
                    <td className="muted">{fmtPct(row.benchRet)}</td>
                    <td className={row.allocation >= 0 ? 'pos' : 'neg'}>{fmtPct(row.allocation)}</td>
                    <td className={row.selection >= 0 ? 'pos' : 'neg'}>{fmtPct(row.selection)}</td>
                    <td className={row.totalEffect >= 0 ? 'pos' : 'neg'} style={{ fontWeight: 600 }}>
                      {fmtPct(row.totalEffect)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
