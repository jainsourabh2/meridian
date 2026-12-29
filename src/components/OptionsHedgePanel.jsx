import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Shield } from 'lucide-react';
import { computePortfolioBetaHedge, computeStrategyPayoff } from '../utils/optionsMath';
import { fmtInr, fmtInrExact, fmtLakh, fmtPct, isUsHolding } from '../utils/format';
import { finiteOr } from '../utils/planningMath';

export default function OptionsHedgePanel({ portfolio }) {
  const holdings = portfolio?.holdings || [];
  const rawPortVal = finiteOr(portfolio?.summary?.current, 0);
  const totalPortfolioVal = rawPortVal > 0 ? rawPortVal : 1_000_000;
  const isDemoVal = !(rawPortVal > 0);

  const holdingKey = (h) => (h?.sym ? `${isUsHolding(h) ? 'US' : 'IN'}:${h.sym}` : '');
  const [mode, setMode] = useState('stock'); // 'stock' | 'portfolio'
  const [selectedKey, setSelectedKey] = useState(() => holdingKey(holdings[0]));
  const activeStock = useMemo(() => holdings.find((h) => holdingKey(h) === selectedKey) || holdings[0] || null, [holdings, selectedKey]);

  const [strategy, setStrategy] = useState('covered_call');
  const [spot, setSpot] = useState(() => {
    const v = finiteOr(activeStock?.ltp, 0);
    return v > 0 ? Number(v.toFixed(2)) : 1000;
  });
  const [qty, setQty] = useState(() => {
    const q = finiteOr(activeStock?.qty, 0);
    return q > 0 ? Math.max(1, Math.round(q)) : 100;
  });
  const hydratedRef = useRef(Boolean(holdings[0]?.sym));
  const [callOtmPct, setCallOtmPct] = useState(6);
  const [putOtmPct, setPutOtmPct] = useState(6);
  const [dte, setDte] = useState(30);
  const [ivPct, setIvPct] = useState(24);

  // Portfolio beta hedge controls
  const [beta, setBeta] = useState(1.05);
  const [idxSpot, setIdxSpot] = useState('24500');
  const [idxLotSize, setIdxLotSize] = useState('75');
  const [hedgePutOtm, setHedgePutOtm] = useState(5);
  const [hedgeDte, setHedgeDte] = useState(60);
  const [idxIvPct, setIdxIvPct] = useState(15);

  useEffect(() => {
    if (hydratedRef.current || !holdings.length) return;
    const first = holdings[0];
    if (!first?.sym) return;
    hydratedRef.current = true;
    setSelectedKey(holdingKey(first));
    const px = finiteOr(first.ltp, 0);
    const q = finiteOr(first.qty, 0);
    if (px > 0) setSpot(Number(px.toFixed(2)));
    if (q > 0) setQty(Math.max(1, Math.round(q)));
  }, [holdings]);

  const onPickStock = (key) => {
    hydratedRef.current = true;
    setSelectedKey(key);
    const st = holdings.find((h) => holdingKey(h) === key);
    if (st) {
      const px = finiteOr(st.ltp, 0);
      const q = finiteOr(st.qty, 0);
      setSpot(px > 0 ? Number(px.toFixed(2)) : 1000);
      setQty(q > 0 ? Math.max(1, Math.round(q)) : 100);
    }
  };

  const safeSpot = Math.min(1e7, Math.max(1, finiteOr(spot, 1000)));
  const safeQty = Math.min(1e7, Math.max(1, Math.round(finiteOr(qty, 100))));
  const safeIdxSpot = Math.min(1e7, Math.max(100, finiteOr(idxSpot, 24500)));
  const safeIdxLotSize = Math.min(100_000, Math.max(1, Math.round(finiteOr(idxLotSize, 75))));
  const callStrike = Number((safeSpot * (1 + callOtmPct / 100)).toFixed(2));
  const putStrike = Number((safeSpot * (1 - putOtmPct / 100)).toFixed(2));

  const stockSim = useMemo(
    () =>
      computeStrategyPayoff({
        strategy,
        spot: safeSpot,
        qty: safeQty,
        callStrike,
        putStrike,
        daysToExpiry: dte,
        vol: ivPct / 100,
      }),
    [strategy, safeSpot, safeQty, callStrike, putStrike, dte, ivPct]
  );

  const greekSummary = useMemo(() => {
    if (strategy === 'protective_put') {
      return {
        label: 'Put',
        delta: stockSim.putBs.delta,
        theta: stockSim.putBs.thetaPerDay,
        gamma: stockSim.putBs.gamma,
        vega: stockSim.putBs.vegaPerPct,
      };
    }
    if (strategy === 'collar') {
      return {
        label: 'Net Collar',
        delta: stockSim.putBs.delta - stockSim.callBs.delta,
        theta: stockSim.putBs.thetaPerDay - stockSim.callBs.thetaPerDay,
        gamma: stockSim.putBs.gamma - stockSim.callBs.gamma,
        vega: stockSim.putBs.vegaPerPct - stockSim.callBs.vegaPerPct,
      };
    }
    return {
      label: 'Call',
      delta: stockSim.callBs.delta,
      theta: stockSim.callBs.thetaPerDay,
      gamma: stockSim.callBs.gamma,
      vega: stockSim.callBs.vegaPerPct,
    };
  }, [strategy, stockSim]);

  const portHedge = useMemo(
    () =>
      computePortfolioBetaHedge({
        portfolioValue: totalPortfolioVal,
        portfolioBeta: beta,
        indexSpot: safeIdxSpot,
        indexLotSize: safeIdxLotSize,
        putOtmPct: hedgePutOtm,
        daysToExpiry: hedgeDte,
        indexVol: idxIvPct / 100,
      }),
    [totalPortfolioVal, beta, safeIdxSpot, safeIdxLotSize, hedgePutOtm, hedgeDte, idxIvPct]
  );

  // SVG Payoff chart math
  const svgW = 560;
  const svgH = 200;
  const pad = { l: 56, r: 16, t: 16, b: 26 };
  const pts = Array.isArray(stockSim?.points) ? stockSim.points : [];
  const allY = pts.length ? pts.flatMap((p) => [p.stockOnlyPnl, p.hedgedPnl, 0]) : [0];
  const minY = Math.min(...allY);
  const maxY = Math.max(...allY);
  const spanY = Math.max(1, maxY - minY);
  const sx = (i) => pad.l + (i / Math.max(1, pts.length - 1)) * (svgW - pad.l - pad.r);
  const sy = (v) => pad.t + ((maxY - v) / spanY) * (svgH - pad.t - pad.b);
  const stockPath = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${sx(i).toFixed(1)},${sy(p.stockOnlyPnl).toFixed(1)}`).join(' ');
  const hedgedPath = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${sx(i).toFixed(1)},${sy(p.hedgedPnl).toFixed(1)}`).join(' ');
  const zeroY = sy(0);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        <div className="segmented" role="tablist" aria-label="Options hedge mode">
          <button type="button" role="tab" aria-selected={mode === 'stock'} className={`seg-btn ${mode === 'stock' ? 'active' : ''}`} onClick={() => setMode('stock')}>Single-Stock Payoff &amp; Greeks</button>
          <button type="button" role="tab" aria-selected={mode === 'portfolio'} className={`seg-btn ${mode === 'portfolio' ? 'active' : ''}`} onClick={() => setMode('portfolio')}>Portfolio Beta Crash Hedge</button>
        </div>
        <span className="muted" style={{ fontSize: 'var(--text-xs)', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
          <Shield size={13} /> Analytical Black-Scholes model · Read-only (no order execution)
        </span>
      </div>

      {mode === 'stock' ? (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8, padding: 12, border: '1px solid var(--border)', borderRadius: 10 }}>
            <label style={{ fontSize: 'var(--text-xs)', display: 'flex', flexDirection: 'column', gap: 3 }}>
              <span className="muted">Prefill holding</span>
              <select className="select" value={selectedKey} onChange={(e) => onPickStock(e.target.value)} style={{ width: '100%' }}>
                <option value="">Custom stock</option>
                {holdings.map((h) => {
                  const k = holdingKey(h);
                  return <option key={k} value={k}>{h.sym} ({isUsHolding(h) ? 'US' : 'IN'} · {fmtInrExact(finiteOr(h.ltp, 0))})</option>;
                })}
              </select>
            </label>
            <label style={{ fontSize: 'var(--text-xs)', display: 'flex', flexDirection: 'column', gap: 3 }}>
              <span className="muted">Strategy</span>
              <select className="select" value={strategy} onChange={(e) => setStrategy(e.target.value)} style={{ width: '100%' }}>
                <option value="covered_call">Covered Call (Income)</option>
                <option value="protective_put">Protective Put (Insurance)</option>
                <option value="collar">Collar (Put + Short Call)</option>
              </select>
            </label>
            <label style={{ fontSize: 'var(--text-xs)', display: 'flex', flexDirection: 'column', gap: 3 }}>
              <span className="muted">Spot Price (₹)</span>
              <input className="input num" type="number" min="1" step="any" value={spot} onChange={(e) => { hydratedRef.current = true; setSpot(e.target.value); }} />
            </label>
            <label style={{ fontSize: 'var(--text-xs)', display: 'flex', flexDirection: 'column', gap: 3 }}>
              <span className="muted">Shares (Qty)</span>
              <input className="input num" type="number" min="1" value={qty} onChange={(e) => { hydratedRef.current = true; setQty(e.target.value); }} />
            </label>
            <label style={{ fontSize: 'var(--text-xs)' }}>
              Call OTM: <strong>+{callOtmPct}% ({fmtInrExact(callStrike)})</strong>
              <input type="range" min="1" max="20" value={callOtmPct} onChange={(e) => setCallOtmPct(Number(e.target.value))} style={{ width: '100%' }} />
            </label>
            <label style={{ fontSize: 'var(--text-xs)' }}>
              Put OTM: <strong>-{putOtmPct}% ({fmtInrExact(putStrike)})</strong>
              <input type="range" min="1" max="20" value={putOtmPct} onChange={(e) => setPutOtmPct(Number(e.target.value))} style={{ width: '100%' }} />
            </label>
            <label style={{ fontSize: 'var(--text-xs)' }}>
              Expiry: <strong>{dte} days</strong>
              <input type="range" min="7" max="120" value={dte} onChange={(e) => setDte(Number(e.target.value))} style={{ width: '100%' }} />
            </label>
            <label style={{ fontSize: 'var(--text-xs)' }}>
              Implied Vol (IV): <strong>{ivPct}%</strong>
              <input type="range" min="10" max="70" value={ivPct} onChange={(e) => setIvPct(Number(e.target.value))} style={{ width: '100%' }} />
            </label>
          </div>

          <div className="admin-kpis num">
            <div className="admin-kpi">
              <span>Net Option Cashflow</span>
              <strong className={stockSim.netOptionCashflow >= 0 ? 'pos' : 'neg'}>{fmtInr(stockSim.netOptionCashflow, true)}</strong>
              <small>{stockSim.costOrCreditPct >= 0 ? '+' : ''}{stockSim.costOrCreditPct}% of {fmtLakh(stockSim.positionVal)}</small>
            </div>
            <div className="admin-kpi">
              <span>Breakeven Price</span>
              <strong>{fmtInrExact(stockSim.breakeven)}</strong>
              <small>{stockSim.annualizedYieldPct != null ? `Ann. call yield ${stockSim.annualizedYieldPct}%` : `Spot ${fmtInrExact(safeSpot)}`}</small>
            </div>
            <div className="admin-kpi">
              <span>Max Profit / Max Loss</span>
              <strong className="pos">{stockSim.maxProfit != null ? fmtInr(stockSim.maxProfit, true) : 'Uncapped'}</strong>
              <small className="neg">Floor {stockSim.maxLoss != null ? fmtInr(stockSim.maxLoss, true) : 'Stock risk'}</small>
            </div>
            <div className="admin-kpi">
              <span>Option Greeks ({greekSummary.label})</span>
              <strong>Δ {greekSummary.delta.toFixed(2)} · Θ {greekSummary.theta.toFixed(2)}/d</strong>
              <small>Γ {greekSummary.gamma.toFixed(4)} · Vega ₹{greekSummary.vega.toFixed(2)}</small>
            </div>
          </div>

          <div style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6, fontSize: 'var(--text-xs)' }}>
              <strong>Expiry Payoff Curve (−25% to +25% Stock Move)</strong>
              <span className="muted">Dashed = Unhedged stock · Solid = Hedged strategy</span>
            </div>
            <svg viewBox={`0 0 ${svgW} ${svgH}`} style={{ width: '100%', maxHeight: 220, display: 'block' }} role="img" aria-label="Options payoff curve at expiry">
              <line x1={pad.l} y1={zeroY} x2={svgW - pad.r} y2={zeroY} stroke="var(--border-strong)" strokeDasharray="3 3" />
              <path d={stockPath} fill="none" stroke="var(--ink-muted)" strokeWidth="1.6" strokeDasharray="5 4" />
              <path d={hedgedPath} fill="none" stroke="var(--accent)" strokeWidth="2.4" />
              <text x={pad.l - 6} y={zeroY + 4} textAnchor="end" fontSize="10" fill="var(--ink-muted)">₹0</text>
              <text x={pad.l - 6} y={pad.t + 8} textAnchor="end" fontSize="10" fill="var(--profit)">{fmtLakh(maxY, true)}</text>
              <text x={pad.l - 6} y={svgH - pad.b} textAnchor="end" fontSize="10" fill="var(--loss)">{fmtLakh(minY, true)}</text>
              {[-20, -10, 0, 10, 20].map((mv) => {
                const idx = pts.findIndex((p) => p.movePct === mv);
                if (idx < 0) return null;
                return <text key={mv} x={sx(idx)} y={svgH - 6} textAnchor="middle" fontSize="10" fill="var(--ink-muted)">{mv > 0 ? `+${mv}%` : `${mv}%`}</text>;
              })}
            </svg>
          </div>
        </>
      ) : (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(155px, 1fr))', gap: 10, padding: 12, border: '1px solid var(--border)', borderRadius: 10 }}>
            <label style={{ fontSize: 'var(--text-xs)' }}>
              Portfolio Beta: <strong>{beta.toFixed(2)}</strong>
              <input type="range" min="0.5" max="1.8" step="0.05" value={beta} onChange={(e) => setBeta(Number(e.target.value))} style={{ width: '100%' }} />
            </label>
            <label style={{ fontSize: 'var(--text-xs)', display: 'flex', flexDirection: 'column', gap: 3 }}>
              <span className="muted">Nifty 50 Spot</span>
              <input className="input num" type="number" min="100" step="100" value={idxSpot} onChange={(e) => setIdxSpot(e.target.value)} style={{ height: 30 }} />
            </label>
            <label style={{ fontSize: 'var(--text-xs)', display: 'flex', flexDirection: 'column', gap: 3 }}>
              <span className="muted">Lot Size</span>
              <input className="input num" type="number" min="1" value={idxLotSize} onChange={(e) => setIdxLotSize(e.target.value)} style={{ height: 30 }} />
            </label>
            <label style={{ fontSize: 'var(--text-xs)' }}>
              Put OTM: <strong>{hedgePutOtm === 0 ? 'ATM (0%)' : `-${hedgePutOtm}%`} ({portHedge.strike} PE)</strong>
              <input type="range" min="0" max="15" value={hedgePutOtm} onChange={(e) => setHedgePutOtm(Number(e.target.value))} style={{ width: '100%' }} />
            </label>
            <label style={{ fontSize: 'var(--text-xs)' }}>
              Horizon: <strong>{hedgeDte} days</strong>
              <input type="range" min="15" max="180" value={hedgeDte} onChange={(e) => setHedgeDte(Number(e.target.value))} style={{ width: '100%' }} />
            </label>
            <label style={{ fontSize: 'var(--text-xs)' }}>
              India VIX / IV: <strong>{idxIvPct}%</strong>
              <input type="range" min="10" max="40" value={idxIvPct} onChange={(e) => setIdxIvPct(Number(e.target.value))} style={{ width: '100%' }} />
            </label>
          </div>

          <div className="admin-kpis num">
            <div className="admin-kpi"><span>Hedged Portfolio{isDemoVal ? ' (Sample)' : ''}</span><strong>{fmtLakh(portHedge.portfolioValue)}</strong><small>Beta {portHedge.portfolioBeta}</small></div>
            <div className="admin-kpi"><span>Nifty Put Hedge Sizing</span><strong>{portHedge.lotsNeeded} lot{portHedge.lotsNeeded === 1 ? '' : 's'} ({portHedge.strike} PE)</strong><small>Est. {fmtInrExact(portHedge.putPrice)}/unit · Δ {portHedge.putDelta}</small></div>
            <div className="admin-kpi"><span>Insurance Cost</span><strong className="warn-text">{fmtInr(portHedge.totalPremium)}</strong><small>{portHedge.premiumPct}% of portfolio ({portHedge.annualizedCostPct}% ann.)</small></div>
          </div>

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Crash Scenario</th>
                  <th className="r">Unhedged P&amp;L</th>
                  <th className="r">Put Payoff</th>
                  <th className="r">Hedged P&amp;L</th>
                  <th className="r">Saved</th>
                </tr>
              </thead>
              <tbody>
                {portHedge.shockScenarios.map((sc) => (
                  <tr key={sc.idxDrop}>
                    <td><strong>Nifty {sc.idxDrop}%</strong></td>
                    <td className="r num neg">{fmtLakh(sc.unhedgedPnl, true)} ({fmtPct(sc.unhedgedPct, true, 1)})</td>
                    <td className={`r num ${sc.putPayoff >= 0 ? 'pos' : 'neg'}`}>{fmtLakh(sc.putPayoff, true)}</td>
                    <td className={`r num ${sc.hedgedPnl >= 0 ? 'pos' : 'neg'}`}><strong>{fmtLakh(sc.hedgedPnl, true)}</strong> ({fmtPct(sc.hedgedPct, true, 1)})</td>
                    <td className="r num pos">{sc.putPayoff > 0 ? `+${fmtLakh(sc.putPayoff)}` : '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
