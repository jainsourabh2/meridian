import React, { useMemo, useState } from 'react';
import { Zap } from 'lucide-react';
import { fmtLakh, fmtPct, isUsHolding } from '../utils/format';
import { clamp, finiteOr, safePositiveFx } from '../utils/planningMath';

const PRESETS = [
  { label: 'NIFTY -15%', inShock: -15, usShock: 0, sector: 'ALL', secShock: 0, fxDelta: 0 },
  { label: 'IT -20%', inShock: 0, usShock: 0, sectorPattern: /\bIT\b|Information Technology|Technology/i, secShock: -20, fxDelta: 0 },
  { label: 'US Tech -25%', inShock: 0, usShock: -25, sector: 'ALL', secShock: 0, fxDelta: 0 },
  { label: 'Global crash -20%', inShock: -20, usShock: -20, sector: 'ALL', secShock: 0, fxDelta: 3 },
  { label: 'USD/INR +₹6', inShock: 0, usShock: 0, sector: 'ALL', secShock: 0, fxDelta: 6 },
];

export default function IntelligenceWhatIfSection({ holdings = [], safeFx: fxProp = 86 }) {
  const safeFx = safePositiveFx(fxProp, 86);
  const [inShock, setInShock] = useState(-10);
  const [usShock, setUsShock] = useState(0);
  const [shockSector, setShockSector] = useState('ALL');
  const [secShock, setSecShock] = useState(0);
  const [targetFx, setTargetFx] = useState(() => clamp(Number(safeFx.toFixed(1)), 60, 130));
  const [simSym, setSimSym] = useState('');
  const [simDeltaInr, setSimDeltaInr] = useState('');

  const cleanHoldings = useMemo(() => (Array.isArray(holdings) ? holdings.filter((h) => h && h.sym) : []), [holdings]);
  const sectors = useMemo(() => [...new Set(cleanHoldings.map((h) => h.sector).filter(Boolean))].sort(), [cleanHoldings]);

  const simResult = useMemo(() => {
    const baseTotal = cleanHoldings.reduce((a, h) => a + Math.max(0, finiteOr(h.cur, 0)), 0);
    const safeTargetFx = finiteOr(targetFx, safeFx);
    const fxMult = safeTargetFx > 0 ? safeTargetFx / safeFx : 1;
    const safeDelta = clamp(finiteOr(simDeltaInr, 0), -1e13, 1e13);
    let newTotal = 0;
    let newIn = 0;
    let newUs = 0;
    for (const h of cleanHoldings) {
      const us = isUsHolding(h);
      const key = `${us ? 'US' : 'IN'}:${h.sym}`;
      let val = Math.max(0, finiteOr(h.cur, 0));
      if (simSym && key === simSym) val = Math.max(0, val + safeDelta);
      const mktMult = us ? Math.max(0, 1 + usShock / 100) * fxMult : Math.max(0, 1 + inShock / 100);
      const secMult = shockSector !== 'ALL' && h.sector === shockSector ? Math.max(0, 1 + secShock / 100) : 1;
      const shocked = val * mktMult * secMult;
      newTotal += shocked;
      if (us) newUs += shocked; else newIn += shocked;
    }
    const diff = newTotal - baseTotal;
    const diffPct = baseTotal > 0 ? (diff / baseTotal) * 100 : 0;
    return {
      baseTotal,
      newTotal,
      diff,
      diffPct,
      inWt: newTotal > 0 ? (newIn / newTotal) * 100 : 0,
      usWt: newTotal > 0 ? (newUs / newTotal) * 100 : 0,
    };
  }, [cleanHoldings, inShock, usShock, shockSector, secShock, targetFx, safeFx, simSym, simDeltaInr]);

  return (
    <>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        {PRESETS.map((pr) => (
          <button
            key={pr.label}
            type="button"
            className="btn"
            style={{ padding: '4px 9px', fontSize: '0.74rem' }}
            onClick={() => {
              const matchedSector = pr.sectorPattern
                ? (sectors.find((s) => pr.sectorPattern.test(s)) || 'ALL')
                : (pr.sector || 'ALL');
              setInShock(pr.inShock);
              setUsShock(pr.usShock);
              setShockSector(matchedSector);
              setSecShock(matchedSector === 'ALL' && pr.sectorPattern ? 0 : pr.secShock);
              setTargetFx(clamp(Number((safeFx + pr.fxDelta).toFixed(1)), 60, 130));
            }}
          >
            <Zap size={12} /> {pr.label}
          </button>
        ))}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10, padding: 12, border: '1px solid var(--border)', borderRadius: 10 }}>
        <label style={{ fontSize: 'var(--text-xs)' }}>India shock: <strong>{inShock}%</strong><input type="range" min="-50" max="50" value={inShock} onChange={(e) => setInShock(Number(e.target.value))} style={{ width: '100%' }} /></label>
        <label style={{ fontSize: 'var(--text-xs)' }}>US shock: <strong>{usShock}%</strong><input type="range" min="-50" max="50" value={usShock} onChange={(e) => setUsShock(Number(e.target.value))} style={{ width: '100%' }} /></label>
        <label style={{ fontSize: 'var(--text-xs)' }}>USD/INR: <strong>₹{targetFx}</strong><input type="range" min="60" max="130" step="0.5" value={targetFx} onChange={(e) => setTargetFx(Number(e.target.value))} style={{ width: '100%' }} /></label>
        <div style={{ fontSize: 'var(--text-xs)', display: 'flex', flexDirection: 'column', gap: 3 }}>
          <span>Sector shock ({secShock}%)</span>
          <select className="select" aria-label="Sector to shock" style={{ height: 28, minHeight: 28, fontSize: '0.72rem' }} value={shockSector} onChange={(e) => setShockSector(e.target.value)}>
            <option value="ALL">None</option>
            {sectors.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
          <input type="range" aria-label="Sector shock percentage" min="-50" max="50" value={secShock} onChange={(e) => setSecShock(Number(e.target.value))} />
        </div>
        <div style={{ fontSize: 'var(--text-xs)', display: 'flex', flexDirection: 'column', gap: 3 }}>
          <span>Simulate trade (±₹)</span>
          <select className="select" aria-label="Stock to simulate trade" style={{ height: 28, minHeight: 28, fontSize: '0.72rem' }} value={simSym} onChange={(e) => setSimSym(e.target.value)}>
            <option value="">None</option>
            {cleanHoldings.map((h) => {
              const mkt = isUsHolding(h) ? 'US' : 'IN';
              const key = `${mkt}:${h.sym}`;
              return <option key={key} value={key}>{h.sym}{mkt === 'US' ? ' (US)' : ''}</option>;
            })}
          </select>
          <input className="input" type="number" aria-label="Simulated trade amount in INR" step="10000" value={simDeltaInr} onChange={(e) => setSimDeltaInr(e.target.value)} placeholder="+100000 or -50000" style={{ padding: '2px 6px', fontSize: '0.74rem' }} />
        </div>
      </div>
      <div className="admin-kpis num">
        <div className="admin-kpi"><span>Current value</span><strong>{fmtLakh(simResult.baseTotal)}</strong></div>
        <div className="admin-kpi"><span>Simulated value</span><strong>{fmtLakh(simResult.newTotal)}</strong></div>
        <div className="admin-kpi"><span>Impact</span><strong className={simResult.diff >= 0 ? 'pos' : 'neg'}>{fmtLakh(simResult.diff, true)} ({fmtPct(simResult.diffPct, true, 1)})</strong></div>
        <div className="admin-kpi"><span>New IN / US split</span><strong>{simResult.inWt.toFixed(1)}% / {simResult.usWt.toFixed(1)}%</strong></div>
      </div>
    </>
  );
}
