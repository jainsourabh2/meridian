import React, { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, Layers, ListPlus } from 'lucide-react';
import { computeTranchePlan } from '../utils/tranchePlanner';
import { fmtInr, fmtPct, fmtPrice, fmtQty, fmtUsd, isUsHolding } from '../utils/format';
import { safePositiveFx } from '../utils/safePrimitives';

const SPLIT_PRESETS = [
  { id: '40-30-30', label: '40 / 30 / 30', values: [40, 30, 30] },
  { id: '50-30-20', label: '50 / 30 / 20', values: [50, 30, 20] },
  { id: '34-33-33', label: '34 / 33 / 33', values: [34, 33, 33] },
  { id: '25-35-40', label: '25 / 35 / 40', values: [25, 35, 40] },
];

function formatInitialExitQty(rawQty, isUs) {
  const n = Number(rawQty);
  if (isUs) {
    if (Number.isFinite(n) && n > 0) return String(Number(n.toFixed(4)));
    return '1';
  }
  return String(Math.max(1, Math.floor(n || 10)));
}

export default function TranchePlannerPanel({
  stock,
  activeSl,
  usCurrency = 'USD',
  fxRate = 86,
  defaultExpanded = false,
  onBatchQueue,
  onAddAction,
  onToast,
}) {
  const isUs = isUsHolding(stock);
  const showUsd = Boolean(isUs && usCurrency === 'USD');
  const safeFx = safePositiveFx(fxRate, 86);
  const hasHolding = Number(stock?.qty) > 0;

  const [expanded, setExpanded] = useState(defaultExpanded);
  const [direction, setDirection] = useState(hasHolding ? 'exit' : 'entry');
  const [budget, setBudget] = useState(showUsd ? '1500' : '100000');
  const [exitQty, setExitQty] = useState(() => formatInitialExitQty(stock?.qty, isUs));
  const [splitId, setSplitId] = useState('40-30-30');

  useEffect(() => {
    setDirection(Number(stock?.qty) > 0 ? 'exit' : 'entry');
    setExitQty(formatInitialExitQty(stock?.qty, isUs));
  }, [stock?.sym, stock?.qty, isUs]);

  useEffect(() => {
    setBudget(showUsd ? '1500' : '100000');
  }, [showUsd]);

  const ltpDisplay = useMemo(() => {
    const rawInr = Number(stock?.ltp) || 0;
    const rawUsd = Number(stock?.ltpUsd) || 0;
    if (showUsd) return rawUsd > 0 ? rawUsd : rawInr / safeFx;
    return rawInr;
  }, [stock?.ltp, stock?.ltpUsd, showUsd, safeFx]);

  const scale = useMemo(() => {
    if (!showUsd) return 1;
    const rawInr = Number(stock?.ltp) || 0;
    return rawInr > 0 && ltpDisplay > 0 ? ltpDisplay / rawInr : 1 / safeFx;
  }, [showUsd, stock?.ltp, ltpDisplay, safeFx]);

  const splits = useMemo(
    () => (SPLIT_PRESETS.find((p) => p.id === splitId) || SPLIT_PRESETS[0]).values,
    [splitId]
  );

  const plan = useMemo(() => {
    const s1 = Number(stock?.s1 ?? stock?.tech?.s1) || 0;
    const s2 = Number(stock?.s2 ?? stock?.tech?.s2) || 0;
    const r1 = Number(stock?.r1 ?? stock?.tech?.r1) || 0;
    const r2 = Number(stock?.r2 ?? stock?.tech?.r2) || 0;
    const atr = Number(stock?.atr ?? stock?.tech?.atr) || 0;
    const slInr = Number(activeSl) || 0;
    const avgInr = Number(stock?.avg) || 0;
    return computeTranchePlan({
      direction,
      budget: Number(budget) || 0,
      qtyOwned: Number(exitQty) || 0,
      avgCost: showUsd && Number(stock?.avgUsd) > 0 ? Number(stock.avgUsd) : avgInr * scale,
      ltp: ltpDisplay,
      s1: s1 > 0 ? s1 * scale : null,
      s2: s2 > 0 ? s2 * scale : null,
      r1: r1 > 0 ? r1 * scale : null,
      r2: r2 > 0 ? r2 * scale : null,
      sl: slInr > 0 ? slInr * scale : null,
      atr: atr > 0 ? atr * scale : null,
      splits,
      allowFractional: isUs,
    });
  }, [direction, budget, exitQty, stock, activeSl, showUsd, ltpDisplay, scale, splits, isUs]);

  const fmtPx = (v) => (showUsd ? fmtUsd(v) : fmtPrice(v));
  const fmtAmt = (v, sign = false) => (showUsd ? fmtUsd(v, sign) : fmtInr(v, sign));

  const handleStageLegs = () => {
    if ((!onBatchQueue && !onAddAction) || !plan.legs.length) return;
    const validLegs = plan.legs.filter((l) => l.qty > 0 && l.price > 0);
    if (!validLegs.length) {
      onToast?.(isUs ? 'Increase budget or quantity so at least one tranche has > 0 shares.' : 'Increase budget or quantity so at least one tranche has >= 1 share.');
      return;
    }
    const exch = stock?.exch || (isUs ? 'NASDAQ' : 'NSE');
    const items = [];
    for (const leg of validLegs) {
      const priceInr = showUsd ? leg.price * safeFx : leg.price;
      if (!(priceInr > 0)) continue;
      const avgInr = Number(stock?.avg) || 0;
      const isExit = direction === 'exit';
      const actionLabel = isExit ? `Partial Exit - ${leg.label}` : `Tranche Buy - ${leg.label}`;
      const noteText = `${leg.label} · ${leg.weightPct}% split @ ${fmtPx(leg.price)}`;
      items.push({
        sym: stock.sym,
        exch: exch,
        token: stock.token,
        action: actionLabel,
        qty: leg.qty,
        triggerPrice: Number(priceInr.toFixed(2)),
        limitPrice: Number((priceInr * (isExit ? 0.996 : 1.004)).toFixed(2)),
        estProceeds: isExit ? Math.round(leg.qty * priceInr) : 0,
        estPnl: isExit ? Math.round((priceInr - avgInr) * leg.qty) : 0,
        note: noteText,
      });
    }
    if (!items.length) return;
    if (onBatchQueue) {
      onBatchQueue(items);
    } else {
      for (const it of items) onAddAction(it);
      onToast?.(`Staged ${items.length} tranche leg(s) for ${stock.sym} into Action Queue`);
    }
  };

  return (
    <div className="adv-panel">
      <div className="adv-panel-head">
        <button
          type="button"
          className="adv-panel-toggle"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
        >
          <Layers size={14} />
          <strong>Multi-Tranche Entry &amp; Partial-Exit Pyramid</strong>
          <span className="muted num" style={{ fontSize: 'var(--text-xs)' }}>
            {direction === 'entry'
              ? `Blended ${fmtPx(plan.blendedPrice)} · ${plan.rrRatio}R`
              : `Blended ${fmtPx(plan.blendedPrice)} · ${fmtQty(plan.totalQty)} sh`}
          </span>
          <span style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center' }}>
            {expanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
          </span>
        </button>
      </div>

      {expanded && (
        <div className="adv-panel-body">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <div className="pill-row">
              <button type="button" className={`chip ${direction === 'entry' ? 'active' : ''}`} aria-pressed={direction === 'entry'} onClick={() => setDirection('entry')}>
                Entry Pyramid (LTP / S1 / S2)
              </button>
              <button type="button" className={`chip ${direction === 'exit' ? 'active' : ''}`} aria-pressed={direction === 'exit'} onClick={() => setDirection('exit')}>
                Partial Exit (R1 / R2 / 2×ATR)
              </button>
            </div>
            <div className="pill-row">
              {SPLIT_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className={`chip ${splitId === p.id ? 'active' : ''}`}
                  aria-pressed={splitId === p.id}
                  style={{ fontSize: '0.7rem' }}
                  onClick={() => setSplitId(p.id)}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <div className="adv-input-grid">
            {direction === 'entry' ? (
              <label className="adv-field">
                <span>Total Entry Budget ({showUsd ? 'USD' : 'INR'})</span>
                <input className="input num" type="number" min="100" step="1000" value={budget} onChange={(e) => setBudget(e.target.value)} />
              </label>
            ) : (
              <label className="adv-field">
                <span>Shares to Scale Out</span>
                <input className="input num" type="number" min={isUs ? '0.0001' : '1'} step={isUs ? 'any' : '1'} value={exitQty} onChange={(e) => setExitQty(e.target.value)} />
              </label>
            )}
            <div className="kv-item">
              <div className="kv-label">Blended Price</div>
              <div className="kv-val num">{fmtPx(plan.blendedPrice)}</div>
            </div>
            <div className="kv-item">
              <div className="kv-label">{direction === 'entry' ? 'Total Qty / Risk' : 'Est. Realized P&L'}</div>
              <div className={`kv-val num ${direction === 'exit' ? ((plan.estTotalPnl ?? 0) >= 0 ? 'pos' : 'neg') : ''}`}>
                {direction === 'entry'
                  ? <><span className="privacy-sensitive">{fmtQty(plan.totalQty)} sh · {fmtAmt(plan.riskAmount ?? 0)}</span> ({fmtPct(-(plan.riskPct ?? 0))})</>
                  : <span className="privacy-sensitive">{fmtAmt(plan.estTotalPnl ?? 0, true)}</span>}
              </div>
            </div>
            {direction === 'entry' && (
              <div className="kv-item">
                <div className="kv-label">Reward:Risk to R2</div>
                <div className={`kv-val num ${(plan.rrRatio ?? 0) >= 2 ? 'pos' : ''}`}>
                  {(Number.isFinite(plan.rrRatio) ? plan.rrRatio : 0).toFixed(2)}R ({fmtAmt(plan.rewardToR2 ?? 0)})
                </div>
              </div>
            )}
          </div>

          <div style={{ overflowX: 'auto' }}>
            <table className="table-compact num" style={{ width: '100%' }}>
              <thead>
                <tr>
                  <th style={{ textAlign: 'left' }}>Leg</th>
                  <th>Split</th>
                  <th>Price</th>
                  <th>Qty</th>
                  <th>Value</th>
                  <th>{direction === 'entry' ? 'vs LTP' : 'Est. P&L'}</th>
                </tr>
              </thead>
              <tbody>
                {plan.legs.map((leg) => (
                  <tr key={leg.leg}>
                    <td style={{ textAlign: 'left', fontWeight: 500 }}>{leg.label}</td>
                    <td>{leg.weightPct}%</td>
                    <td>{fmtPx(leg.price)}</td>
                    <td><strong>{fmtQty(leg.qty)}</strong></td>
                    <td className="privacy-sensitive">{fmtAmt(leg.value)}</td>
                    <td className={direction === 'entry' ? (leg.discountVsLtpPct <= 0 ? 'pos' : '') : (leg.estPnl >= 0 ? 'pos' : 'neg')}>
                      {direction === 'entry' ? fmtPct(leg.discountVsLtpPct) : <span className="privacy-sensitive">{fmtAmt(leg.estPnl, true)}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span className="muted" style={{ fontSize: 'var(--text-xs)' }}>
              Stop reference: {fmtPx(plan.stopLoss)}
            </span>
            {onAddAction && (
              <button type="button" className="btn btn-primary" style={{ padding: '5px 11px', fontSize: 'var(--text-xs)' }} onClick={handleStageLegs}>
                <ListPlus size={13} /> Stage {plan.legs.filter((l) => l.qty > 0).length} leg(s) in Action Queue
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
