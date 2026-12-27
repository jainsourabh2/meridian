import React, { useMemo, useState } from 'react';
import { Flame, ShieldAlert } from 'lucide-react';
import { fmtInr, fmtPct, isUsHolding } from '../utils/format';
import { optNum } from '../utils/safePrimitives';

const fmtRiskInr = (val) => {
  const n = optNum(val) ?? 0;
  return n > 0 ? `-${fmtInr(n)}` : fmtInr(0);
};
const fmtRiskPct = (val) => {
  const n = optNum(val) ?? 0;
  return n > 0 ? `-${n}%` : '0%';
};

export default function VarAndStressPanel({ varAndStress, holdings = [], onSelectStock }) {
  const [varView, setVarView] = useState('auto');
  const { hMap, hBySym } = useMemo(() => {
    const byKey = new Map();
    const bySym = new Map();
    for (const h of holdings || []) {
      if (!h?.sym) continue;
      byKey.set(`${h.sym}:${isUsHolding(h) ? 'US' : 'IN'}`, h);
      if (!bySym.has(h.sym)) bySym.set(h.sym, h);
    }
    return { hMap: byKey, hBySym: bySym };
  }, [holdings]);

  if (!varAndStress || !varAndStress.varMetrics) return null;
  const { varMetrics: v, scenarios = [] } = varAndStress;
  const hasHistorical = Boolean(v.historical || v.method === 'historical');
  const hasParametric = Boolean(v.parametric);
  const activeMethod =
    varView === 'parametric' && hasParametric
      ? 'parametric'
      : varView === 'historical' && hasHistorical
        ? 'historical'
        : v.method;
  const active =
    activeMethod === 'parametric' && v.parametric
      ? v.parametric
      : activeMethod === 'historical' && v.historical
        ? v.historical
        : v;
  const other =
    activeMethod === 'historical' && v.parametric
      ? { label: 'Parametric', data: v.parametric }
      : activeMethod === 'parametric' && (v.historical || v.method === 'historical')
        ? { label: 'Historical', data: v.historical || v }
        : null;
  const lookupStock = (item) => hMap.get(`${item.sym}:${item.market || 'IN'}`) || hBySym.get(item.sym);

  return (
    <section className="card">
      <div className="section-head" style={{ marginBottom: 10, flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h3 style={{ display: 'flex', alignItems: 'center', gap: 7, margin: 0 }}>
            <ShieldAlert size={16} /> Value-at-Risk (VaR / CVaR) &amp; Historical Crisis Stress Tester
          </h3>
          <p className="muted" style={{ fontSize: 'var(--text-xs)', margin: '3px 0 0' }}>
            Tail-risk estimates ({activeMethod === 'historical' ? `historical empirical from ${v.sessions} sessions` : v.sessions >= 20 ? `parametric Gaussian (1.645σ / 2.326σ) from ${v.sessions} sessions` : 'parametric HV20/ATR estimate'}) and 6 shock replays across your holdings
          </p>
        </div>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {hasHistorical && hasParametric && (
            <div className="segmented" role="group" aria-label="VaR methodology">
              <button
                type="button"
                aria-pressed={activeMethod === 'historical'}
                className={`seg-btn ${activeMethod === 'historical' ? 'active' : ''}`}
                onClick={() => setVarView('historical')}
              >
                Historical VaR
              </button>
              <button
                type="button"
                aria-pressed={activeMethod === 'parametric'}
                className={`seg-btn ${activeMethod === 'parametric' ? 'active' : ''}`}
                onClick={() => setVarView('parametric')}
              >
                Parametric VaR
              </button>
            </div>
          )}
          <span className="pill-badge">
            {activeMethod === 'historical' ? 'Historical VaR' : 'Parametric VaR'} · Ann. Vol {optNum(active.annVolPct) ?? 0}%
          </span>
        </div>
      </div>

      <div className="kpi-grid" style={{ marginBottom: 14 }}>
        <div className="kpi-card">
          <div className="kpi-label">95% 1-Day VaR</div>
          <div className={`kpi-val num ${(optNum(active.var95_1dInr) ?? 0) > 0 ? 'neg' : ''}`}>{fmtRiskInr(active.var95_1dInr)}</div>
          <div className="kpi-sub num">
            {fmtRiskPct(active.var95_1dPct)} · 1 in 20 worst days
            {other ? ` · ${other.label}: ${fmtRiskPct(other.data.var95_1dPct)}` : ''}
          </div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">95% Expected Shortfall (CVaR)</div>
          <div className={`kpi-val num ${(optNum(active.cvar95_1dInr) ?? 0) > 0 ? 'neg' : ''}`}>{fmtRiskInr(active.cvar95_1dInr)}</div>
          <div className="kpi-sub num">
            {fmtRiskPct(active.cvar95_1dPct)} · avg loss beyond VaR
            {other ? ` · ${other.label}: ${fmtRiskPct(other.data.cvar95_1dPct)}` : ''}
          </div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">99% 1-Day VaR / CVaR</div>
          <div className={`kpi-val num ${(optNum(active.var99_1dInr) ?? 0) > 0 ? 'neg' : ''}`}>{fmtRiskInr(active.var99_1dInr)}</div>
          <div className="kpi-sub num">{fmtRiskPct(active.var99_1dPct)} VaR · {fmtRiskPct(active.cvar99_1dPct)} CVaR</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">10-Day Shock VaR (95% / 99%)</div>
          <div className={`kpi-val num ${(optNum(active.var95_10dInr) ?? 0) > 0 ? 'neg' : ''}`}>{fmtRiskInr(active.var95_10dInr)}</div>
          <div className="kpi-sub num">{fmtRiskPct(active.var95_10dPct)} (95%) · {fmtRiskPct(active.var99_10dPct)} (99%)</div>
        </div>
      </div>

      <div style={{ fontSize: 'var(--text-sm)', fontWeight: 600, marginBottom: 8, display: 'flex', alignItems: 'center', gap: 6 }}>
        <Flame size={14} style={{ color: 'var(--warn)' }} /> Historical &amp; Macro Crisis Stress Scenarios
      </div>

      <div className="stress-grid">
        {scenarios.map((sc) => {
          const impVal = optNum(sc.impactInr) ?? 0;
          const impCls = impVal < 0 ? 'neg' : impVal > 0 ? 'pos' : 'muted';
          return (
            <div key={sc.id} className="stress-card">
              <div className="stress-card-head">
                <strong>{sc.name}</strong>
                <span className={`num ${impCls}`} style={{ fontWeight: 700, fontSize: 'var(--text-sm)' }}>
                  {fmtPct(sc.impactPct)}
                </span>
              </div>
              <div className="muted" style={{ fontSize: 'var(--text-xs)', lineHeight: 1.4, margin: '4px 0 8px' }}>
                {sc.desc}
              </div>
              <div className={`num ${impCls}`} style={{ fontWeight: 600, fontSize: 'var(--text-md)', marginBottom: 8 }}>
                {fmtInr(impVal, true)}
              </div>

              {sc.worstHit?.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginBottom: sc.bestHedges?.length ? 6 : 0 }}>
                  <span className="muted" style={{ fontSize: '0.68rem', width: '100%' }}>Most impacted:</span>
                  {sc.worstHit.map((w) => {
                    const st = lookupStock(w);
                    return (
                      <button
                        key={`${w.market || ''}-${w.sym}`}
                        type="button"
                        className="stress-tag neg"
                        onClick={() => st && onSelectStock?.(st)}
                        disabled={!st}
                      >
                        {w.sym} {fmtPct(w.shockPct)}
                      </button>
                    );
                  })}
                </div>
              )}

              {sc.bestHedges?.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                  <span className="muted" style={{ fontSize: '0.68rem', width: '100%' }}>Offsetting hedges:</span>
                  {sc.bestHedges.map((b) => {
                    const st = lookupStock(b);
                    return (
                      <button
                        key={`${b.market || ''}-${b.sym}`}
                        type="button"
                        className="stress-tag pos"
                        onClick={() => st && onSelectStock?.(st)}
                        disabled={!st}
                      >
                        {b.sym} {fmtPct(b.shockPct)}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
