import React, { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, ListPlus, Wallet } from 'lucide-react';
import { fmtInr, fmtPrice, fmtUsd, isUsHolding, signalClass } from '../utils/format';
import { safePositiveFx } from '../utils/safePrimitives';
import LoadErrorBanner from './LoadErrorBanner';

let cachedPlanner = null;
let plannerPromise = null;
function loadCashPlanner() {
  if (cachedPlanner) return Promise.resolve(cachedPlanner);
  if (!plannerPromise) {
    plannerPromise = import('../utils/cashDeployment')
      .then((m) => {
        cachedPlanner = m.planFreshCashDeployment;
        return cachedPlanner;
      })
      .catch(() => {
        plannerPromise = null;
        return null;
      });
  }
  return plannerPromise;
}

const EMPTY_PLAN = {
  orders: [],
  deployableInr: 0,
  allocatedInr: 0,
  reserveCashInr: 0,
  unallocatedInr: 0,
};

const MODES = [
  { id: 'rebalance', label: 'Rebalance Underweights', desc: 'Fills underweight sectors & positions first' },
  { id: 'conviction', label: 'Top Conviction', desc: 'Concentrates in highest-scoring Buy/Strong Buy stocks' },
  { id: 'dip_buy', label: 'Buy the Dip', desc: 'Adds to high-quality holdings trading below SMA 50 / low RSI' },
  { id: 'equal', label: 'Equal Split', desc: 'Spreads cash evenly across non-Sell holdings' },
];

export default function DeployCashPanel({
  holdings = [],
  sectorTargets = {},
  marketFilter = 'ALL',
  usCurrency = 'USD',
  fxRate = 86,
  onBatchQueue,
  onAddAction,
  onSelectStock,
  onToast,
  defaultExpanded = false,
  expandSeq = 0,
}) {
  const safeFx = safePositiveFx(fxRate, 86);
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [plannerFn, setPlannerFn] = useState(() => cachedPlanner);
  const [loadError, setLoadError] = useState('');
  const [retrySeq, setRetrySeq] = useState(0);
  useEffect(() => {
    if (expandSeq > 0) setExpanded(true);
  }, [expandSeq]);
  useEffect(() => {
    if (!expanded || plannerFn) return undefined;
    let alive = true;
    setLoadError('');
    loadCashPlanner().then((fn) => {
      if (!alive) return;
      if (fn) setPlannerFn(() => fn);
      else setLoadError('Could not load allocation planner.');
    });
    return () => { alive = false; };
  }, [expanded, plannerFn, retrySeq]);

  const [amount, setAmount] = useState('100000');
  const [mode, setMode] = useState('rebalance');
  const [cashBufferPct, setCashBufferPct] = useState('5');
  const [maxStockWtPct, setMaxStockWtPct] = useState('10');
  const [maxPicks, setMaxPicks] = useState('6');

  const plan = useMemo(() => {
    if (!expanded || !plannerFn) return EMPTY_PLAN;
    return plannerFn({
      amountInr: amount === '' ? 0 : Number(amount),
      mode,
      holdings,
      sectorTargets,
      cashBufferPct: cashBufferPct === '' ? undefined : Number(cashBufferPct),
      maxStockWtPct: maxStockWtPct === '' ? undefined : Number(maxStockWtPct),
      maxPicks: maxPicks === '' ? undefined : Number(maxPicks),
      marketScope: marketFilter,
      fxRate: safeFx,
    });
  }, [expanded, plannerFn, amount, mode, holdings, sectorTargets, cashBufferPct, maxStockWtPct, maxPicks, marketFilter, safeFx]);

  const { hMap, hBySym } = useMemo(() => {
    if (!expanded) return { hMap: new Map(), hBySym: new Map() };
    const byKey = new Map();
    const bySym = new Map();
    for (const h of holdings || []) {
      if (!h?.sym) continue;
      byKey.set(`${h.sym}:${isUsHolding(h) ? 'US' : 'IN'}`, h);
      if (!bySym.has(h.sym)) bySym.set(h.sym, h);
    }
    return { hMap: byKey, hBySym: bySym };
  }, [expanded, holdings]);

  const handleStageAll = () => {
    if (!plan.orders.length) {
      onToast?.('No eligible buys under current budget and weight cap.');
      return;
    }
    const items = plan.orders.map((o) => ({
      sym: o.sym,
      exch: o.exch,
      action: 'Buy (Deploy Cash)',
      qty: o.qty,
      triggerPrice: o.ltp,
      limitPrice: null,
      estProceeds: 0,
      estPnl: 0,
      note: `${o.reason} · Wt ${o.curWtPct}% → ${o.newWtPct}%`,
    }));
    if (onBatchQueue) {
      onBatchQueue(items);
    } else if (onAddAction) {
      for (const it of items) onAddAction(it);
    }
    onToast?.(`Staged ${items.length} buy order(s) totaling ${fmtInr(plan.allocatedInr)} into Action Queue`);
  };

  if (!holdings.length) return null;

  return (
    <section className="card">
      <div className="adv-panel-head" style={{ padding: 0, border: 'none', background: 'transparent' }}>
        <button
          type="button"
          className="adv-panel-toggle"
          style={{ padding: 0 }}
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
        >
          <Wallet size={16} />
          <strong>Deploy Fresh Cash — Smart Allocation Planner</strong>
          <span className="pill-badge num">
            {expanded && plannerFn ? (
              <>{plan.orders.length} picks · <span className="privacy-sensitive">{fmtInr(plan.allocatedInr)}</span> allocated</>
            ) : (
              'Rebalance · Conviction · Dip Buy'
            )}
          </span>
          <span style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center' }}>
            {expanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
          </span>
        </button>
      </div>

      {expanded && (
        <div style={{ marginTop: 12, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="pill-row">
            {MODES.map((m) => (
              <button
                key={m.id}
                type="button"
                className={`chip ${mode === m.id ? 'active' : ''}`}
                aria-pressed={mode === m.id}
                title={m.desc}
                onClick={() => setMode(m.id)}
              >
                {m.label}
              </button>
            ))}
          </div>

          <div className="adv-input-grid">
            <label className="adv-field">
              <span>Fresh Cash to Deploy (₹)</span>
              <input className="input num" type="number" min="1000" step="10000" value={amount} onChange={(e) => setAmount(e.target.value)} />
            </label>
            <label className="adv-field">
              <span>Max Single-Stock Cap (%)</span>
              <input className="input num" type="number" min="2" max="100" step="1" value={maxStockWtPct} onChange={(e) => setMaxStockWtPct(e.target.value)} />
            </label>
            <label className="adv-field">
              <span>Cash Reserve Buffer (%)</span>
              <input className="input num" type="number" min="0" max="50" step="1" value={cashBufferPct} onChange={(e) => setCashBufferPct(e.target.value)} />
            </label>
            <label className="adv-field">
              <span>Max Stocks to Buy</span>
              <input className="input num" type="number" min="1" max="20" step="1" value={maxPicks} onChange={(e) => setMaxPicks(e.target.value)} />
            </label>
          </div>

          <div className="kv-grid">
            <div className="kv-item">
              <div className="kv-label">Deployable Budget</div>
              <div className="kv-val num privacy-sensitive">{fmtInr(plan.deployableInr)}</div>
            </div>
            <div className="kv-item">
              <div className="kv-label">Allocated (Whole Shares)</div>
              <div className="kv-val num pos privacy-sensitive">{fmtInr(plan.allocatedInr)}</div>
            </div>
            <div className="kv-item">
              <div className="kv-label">Cash Reserve Held</div>
              <div className="kv-val num privacy-sensitive">{fmtInr(plan.reserveCashInr)}</div>
            </div>
            <div className="kv-item">
              <div className="kv-label">Unallocated Remainder</div>
              <div className="kv-val num muted privacy-sensitive">{fmtInr(plan.unallocatedInr)}</div>
            </div>
          </div>

          {!plannerFn ? (
            loadError ? (
              <LoadErrorBanner error={loadError} onRetry={() => setRetrySeq((n) => n + 1)} />
            ) : (
              <div className="muted" style={{ fontSize: 'var(--text-xs)', padding: '8px 0' }}>Loading allocation planner…</div>
            )
          ) : plan.orders.length === 0 ? (
            <div className="notice info" style={{ fontSize: 'var(--text-xs)' }}>
              No stocks matched under the current mode and single-stock weight cap ({maxStockWtPct}%). Try raising the weight cap, increasing the budget, or switching to Equal Split.
            </div>
          ) : (
            <>
              <div className="table-wrap">
                <table className="num">
                  <thead>
                    <tr>
                      <th style={{ textAlign: 'left' }}>Stock</th>
                      <th style={{ textAlign: 'left' }}>Signal</th>
                      <th>LTP</th>
                      <th>Buy Qty</th>
                      <th>Est. Cost</th>
                      <th>Weight Shift</th>
                      <th style={{ textAlign: 'left' }}>Rationale</th>
                    </tr>
                  </thead>
                  <tbody>
                    {plan.orders.map((o) => {
                      const st = hMap.get(`${o.sym}:${o.market || 'IN'}`) || hBySym.get(o.sym);
                      return (
                        <tr key={`${o.market || ''}-${o.sym}`}>
                          <td style={{ textAlign: 'left' }}>
                            <button
                              type="button"
                              className="link-btn"
                              style={{ fontWeight: 600 }}
                              onClick={() => st && onSelectStock?.(st)}
                            >
                              {o.sym}
                            </button>
                            <div className="muted" style={{ fontSize: '0.68rem' }}>{o.sector}</div>
                          </td>
                          <td style={{ textAlign: 'left' }}>
                            <span className={`sig-pill ${signalClass(o.signal)}`} style={{ fontSize: '0.68rem' }}>
                              {o.signal} · {o.score}
                            </span>
                          </td>
                          <td>{o.market === 'US' && usCurrency === 'USD' && o.ltpUsd != null ? fmtUsd(o.ltpUsd) : fmtPrice(o.ltp)}</td>
                          <td className="privacy-sensitive"><strong>{o.qty}</strong></td>
                          <td className="privacy-sensitive"><strong>{fmtInr(o.estCostInr)}</strong></td>
                          <td>{o.curWtPct}% → <strong>{o.newWtPct}%</strong></td>
                          <td style={{ textAlign: 'left', fontSize: 'var(--text-xs)' }} className="muted">{o.reason}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {(onBatchQueue || onAddAction) && (
                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <button type="button" className="btn btn-primary" onClick={handleStageAll}>
                    <ListPlus size={14} /> Stage {plan.orders.length} buy order(s) in Action Queue
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
