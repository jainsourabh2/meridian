import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { Calculator, Cpu, Plus, Trash2 } from 'lucide-react';
import { apiDelete, apiGet, apiPost } from '../utils/api';
import { fmtInr, fmtInrExact, fmtLakh, fmtUsd } from '../utils/format';
import { computeXirr } from '../utils/xirr';
import { getIstToday, safePositiveFx } from '../utils/planningMath';
import IntelligenceWhatIfSection from './IntelligenceWhatIfSection';
import { useSyncedSubTab } from '../hooks/useSyncedSubTab';
import { useBusyKeys } from '../hooks/useBusyKeys';
import LoadErrorBanner from './LoadErrorBanner';

const BehavioralAnalyticsPanel = lazy(() => import('./BehavioralAnalyticsPanel'));
const PaperTradingPanel = lazy(() => import('./PaperTradingPanel'));
const OptionsHedgePanel = lazy(() => import('./OptionsHedgePanel'));
const FactorAndAttributionPanel = lazy(() => import('./FactorAndAttributionPanel'));
const IntelligenceStyleBoxSection = lazy(() => import('./IntelligenceStyleBoxSection'));

const EMPTY_TRADE = { sym: '', market: 'IN', buyDate: '', sellDate: '', qty: '', buyPrice: '', sellPrice: '', charges: '0', setup: '' };
const EMPTY_FLOW = { flowDate: '', amount: '', kind: 'deposit', market: 'IN', note: '' };

const VALID_INTEL_TABS = new Set(['whatif', 'factors', 'trades', 'behavior', 'paper', 'hedge', 'xirr', 'style']);

export default function IntelligenceTab({ portfolio, marketFilter = 'ALL', fxRate = 86, subTabJump = null, onSubTabChange, paperEpoch = 0, onToast }) {
  const [subTab, setSubTab] = useSyncedSubTab('intelligence', 'whatif', VALID_INTEL_TABS, subTabJump, onSubTabChange);
  const safeFx = safePositiveFx(fxRate, 86);

  // Realized P&L & XIRR
  const [trades, setTrades] = useState([]);
  const [tForm, setTForm] = useState(EMPTY_TRADE);
  const [flows, setFlows] = useState([]);
  const [fForm, setFForm] = useState(EMPTY_FLOW);
  const [savingTrade, setSavingTrade] = useState(false);
  const [savingFlow, setSavingFlow] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [retrySeq, setRetrySeq] = useState(0);
  const { isBusy: isRowBusy, runBusy: runRowBusy } = useBusyKeys();
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    let alive = true;
    setLoading(true);
    setLoadError('');
    const opts = retrySeq > 0 ? { fresh: true } : undefined;
    Promise.all([apiGet('/api/wealth/trades', opts), apiGet('/api/wealth/cashflows', opts)]).then(([rt, rf]) => {
      if (!alive) return;
      const errs = [];
      if (rt?.ok) setTrades(rt.trades || []);
      else if (!rt?.aborted) errs.push('closed trades');
      if (rf?.ok) setFlows(rf.cashflows || []);
      else if (!rf?.aborted) errs.push('cashflows');
      if (errs.length) setLoadError(`Could not load ${errs.join(' and ')}.`);
      setLoading(false);
    });
    return () => { alive = false; mountedRef.current = false; };
  }, [retrySeq]);

  const holdings = portfolio?.holdings || [];

  const tradeStats = useMemo(() => {
    let wins = 0;
    let losses = 0;
    let grossWin = 0;
    let grossLoss = 0;
    let totalCharges = 0;
    let totalDays = 0;
    let datedCount = 0;
    for (const t of trades) {
      const mult = t.market === 'US' ? safeFx : 1;
      const net = ((t.sellPrice - t.buyPrice) * t.qty - (t.charges || 0)) * mult;
      totalCharges += (t.charges || 0) * mult;
      const d = Math.max(0, (Date.parse(t.sellDate) - Date.parse(t.buyDate)) / 86400000);
      if (Number.isFinite(d)) { totalDays += d; datedCount++; }
      if (net >= 0) { wins++; grossWin += net; } else { losses++; grossLoss += Math.abs(net); }
    }
    const n = trades.length;
    const winRate = n ? (wins / n) * 100 : 0;
    const avgWin = wins ? grossWin / wins : 0;
    const avgLoss = losses ? grossLoss / losses : 0;
    const expectancy = n ? (grossWin - grossLoss) / n : 0;
    const profitFactor = grossLoss > 0 ? grossWin / grossLoss : (grossWin > 0 ? Infinity : 0);
    return { n, wins, losses, net: grossWin - grossLoss, winRate, avgWin, avgLoss, expectancy, profitFactor, totalCharges, avgDays: datedCount ? Math.round(totalDays / datedCount) : 0 };
  }, [trades, safeFx]);

  const xirrStats = useMemo(() => {
    const curVal = portfolio?.summary?.current || 0;
    const today = getIstToday();
    const list = flows.map((f) => ({ date: f.flowDate, amount: f.market === 'US' ? f.amount * safeFx : f.amount }));
    if (curVal > 0) list.push({ date: today, amount: curVal });
    const xirr = computeXirr(list);
    const netInvested = flows.reduce((a, f) => a - (f.market === 'US' ? f.amount * safeFx : f.amount), 0);
    return { xirr, netInvested, curVal };
  }, [flows, portfolio?.summary?.current, safeFx]);

  const addTrade = async (e) => {
    e.preventDefault();
    if (savingTrade) return;
    setSavingTrade(true);
    try {
      const r = await apiPost('/api/wealth/trades', tForm);
      if (!mountedRef.current) return;
      if (r.ok) { setTrades(r.trades || []); setTForm(EMPTY_TRADE); onToast?.('Logged closed trade'); }
      else if (!r?.aborted) onToast?.(r?.error || 'Could not log closed trade');
    } finally {
      if (mountedRef.current) setSavingTrade(false);
    }
  };
  const delTrade = (id) => runRowBusy(`trade:${id}`, async () => {
    const r = await apiDelete(`/api/wealth/trades?id=${encodeURIComponent(id)}`);
    if (!mountedRef.current) return;
    if (r.ok) setTrades(r.trades || []);
    else if (!r?.aborted) onToast?.(r?.error || 'Could not delete closed trade');
  });
  const addFlow = async (e) => {
    e.preventDefault();
    if (savingFlow) return;
    setSavingFlow(true);
    try {
      const r = await apiPost('/api/wealth/cashflows', fForm);
      if (!mountedRef.current) return;
      if (r.ok) { setFlows(r.cashflows || []); setFForm(EMPTY_FLOW); onToast?.('Added cashflow'); }
      else if (!r?.aborted) onToast?.(r?.error || 'Could not add cashflow');
    } finally {
      if (mountedRef.current) setSavingFlow(false);
    }
  };
  const delFlow = (id) => runRowBusy(`flow:${id}`, async () => {
    const r = await apiDelete(`/api/wealth/cashflows?id=${encodeURIComponent(id)}`);
    if (!mountedRef.current) return;
    if (r.ok) setFlows(r.cashflows || []);
    else if (!r?.aborted) onToast?.(r?.error || 'Could not delete cashflow');
  });

  return (
    <section className="sheet">
      <div className="sheet-head">
        <div>
          <h2 className="sheet-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Cpu size={18} /> Portfolio intelligence
          </h2>
          <p className="sheet-desc">
            What-if stress tests, realized tradebook &amp; behavioral edge diagnostics, paper-trading sandboxes, read-only options hedging, XIRR, and Style Box.
          </p>
        </div>
        <div className="segmented" role="tablist" aria-label="Intelligence section" style={{ flexWrap: 'wrap' }}>
          <button type="button" role="tab" aria-selected={subTab === 'whatif'} className={`seg-btn ${subTab === 'whatif' ? 'active' : ''}`} onClick={() => setSubTab('whatif')}>What-if</button>
          <button type="button" role="tab" aria-selected={subTab === 'factors'} className={`seg-btn ${subTab === 'factors' ? 'active' : ''}`} onClick={() => setSubTab('factors')}>5-Factor &amp; Brinson</button>
          <button type="button" role="tab" aria-selected={subTab === 'trades'} className={`seg-btn ${subTab === 'trades' ? 'active' : ''}`} onClick={() => setSubTab('trades')}>Tradebook ({trades.length})</button>
          <button type="button" role="tab" aria-selected={subTab === 'behavior'} className={`seg-btn ${subTab === 'behavior' ? 'active' : ''}`} onClick={() => setSubTab('behavior')}>Edge &amp; behavior</button>
          <button type="button" role="tab" aria-selected={subTab === 'paper'} className={`seg-btn ${subTab === 'paper' ? 'active' : ''}`} onClick={() => setSubTab('paper')}>Paper lab</button>
          <button type="button" role="tab" aria-selected={subTab === 'hedge'} className={`seg-btn ${subTab === 'hedge' ? 'active' : ''}`} onClick={() => setSubTab('hedge')}>Options &amp; hedge</button>
          <button type="button" role="tab" aria-selected={subTab === 'xirr'} className={`seg-btn ${subTab === 'xirr' ? 'active' : ''}`} onClick={() => setSubTab('xirr')}>XIRR</button>
          <button type="button" role="tab" aria-selected={subTab === 'style'} className={`seg-btn ${subTab === 'style' ? 'active' : ''}`} onClick={() => setSubTab('style')}>Style box</button>
        </div>
      </div>

      <div className="sheet-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <LoadErrorBanner error={loadError} onRetry={() => setRetrySeq((n) => n + 1)} retrying={loading} />
        {subTab === 'whatif' ? (
          <IntelligenceWhatIfSection holdings={holdings} safeFx={safeFx} />
        ) : subTab === 'trades' ? (
          <>
            <div className="admin-kpis num">
              <div className="admin-kpi"><span>Net realized P&amp;L</span><strong className={tradeStats.net >= 0 ? 'pos' : 'neg'}>{fmtInr(tradeStats.net, true)}</strong><small>{tradeStats.wins}W / {tradeStats.losses}L</small></div>
              <div className="admin-kpi"><span>Win rate</span><strong>{tradeStats.winRate.toFixed(1)}%</strong><small>Avg hold {tradeStats.avgDays}d</small></div>
              <div className="admin-kpi"><span>Profit factor</span><strong>{Number.isFinite(tradeStats.profitFactor) ? tradeStats.profitFactor.toFixed(2) : '∞'}</strong><small>Expectancy {fmtInr(tradeStats.expectancy, true)}</small></div>
              <div className="admin-kpi"><span>Charges / STT drag</span><strong className="neg">{fmtInr(tradeStats.totalCharges)}</strong><small>Brokerage &amp; taxes</small></div>
            </div>
            <form onSubmit={addTrade} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(105px, 1fr))', gap: 6, padding: 10, border: '1px solid var(--border)', borderRadius: 10 }}>
              <input className="input" aria-label="Closed trade symbol" placeholder="Symbol" value={tForm.sym} onChange={(e) => setTForm((f) => ({ ...f, sym: e.target.value.toUpperCase() }))} required />
              <select className="select" aria-label="Closed trade market" value={tForm.market} onChange={(e) => setTForm((f) => ({ ...f, market: e.target.value }))} title="Market currency">
                <option value="IN">IN (₹)</option>
                <option value="US">US ($)</option>
              </select>
              <input className="input" type="date" aria-label="Trade buy date" value={tForm.buyDate} onChange={(e) => setTForm((f) => ({ ...f, buyDate: e.target.value }))} required title="Buy date" />
              <input className="input" type="date" aria-label="Trade sell date" value={tForm.sellDate} onChange={(e) => setTForm((f) => ({ ...f, sellDate: e.target.value }))} required title="Sell date" />
              <input className="input" type="number" min="0.0001" step="any" aria-label="Trade quantity" placeholder="Qty" value={tForm.qty} onChange={(e) => setTForm((f) => ({ ...f, qty: e.target.value }))} required />
              <input className="input" type="number" min="0" step="any" aria-label="Trade buy price" placeholder="Buy px" value={tForm.buyPrice} onChange={(e) => setTForm((f) => ({ ...f, buyPrice: e.target.value }))} required />
              <input className="input" type="number" min="0" step="any" aria-label="Trade sell price" placeholder="Sell px" value={tForm.sellPrice} onChange={(e) => setTForm((f) => ({ ...f, sellPrice: e.target.value }))} required />
              <input className="input" type="number" min="0" step="any" aria-label="Trade charges" placeholder="Charges" value={tForm.charges} onChange={(e) => setTForm((f) => ({ ...f, charges: e.target.value }))} />
              <input className="input" aria-label="Trade setup tag" placeholder="Setup tag" value={tForm.setup} onChange={(e) => setTForm((f) => ({ ...f, setup: e.target.value }))} />
              <button type="submit" className="btn btn-primary" disabled={savingTrade}><Plus size={14} /> Log trade</button>
            </form>
            {trades.length > 0 && (
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Stock</th><th>Buy → Sell</th><th className="r">Qty</th><th className="r">Buy / Sell</th><th className="r">Charges</th><th className="r">Net P&amp;L</th><th>Setup</th><th className="r" /></tr></thead>
                  <tbody>
                    {trades.map((t) => {
                      const net = (t.sellPrice - t.buyPrice) * t.qty - (t.charges || 0);
                      const isUsT = t.market === 'US';
                      return (
                        <tr key={t.id}>
                          <td>
                            <strong>{t.sym}</strong>
                            {isUsT && <span className="mkt-tag mkt-tag-us" style={{ marginLeft: 4, fontSize: '0.56rem' }}>US</span>}
                          </td>
                          <td className="num" style={{ fontSize: 'var(--text-xs)' }}>{t.buyDate} → {t.sellDate}</td>
                          <td className="r num">{t.qty}</td>
                          <td className="r num">{isUsT ? `${fmtUsd(t.buyPrice)} / ${fmtUsd(t.sellPrice)}` : `${fmtInrExact(t.buyPrice)} / ${fmtInrExact(t.sellPrice)}`}</td>
                          <td className="r num muted">{isUsT ? fmtUsd(t.charges) : fmtInr(t.charges)}</td>
                          <td className={`r num ${net >= 0 ? 'pos' : 'neg'}`}><strong>{isUsT ? fmtUsd(net, true) : fmtInr(net, true)}</strong></td>
                          <td className="muted" style={{ fontSize: 'var(--text-xs)' }}>{t.setup || '-'}</td>
                          <td className="r"><button type="button" className="btn btn-ghost" style={{ padding: 4 }} disabled={isRowBusy(`trade:${t.id}`)} aria-label={`Delete trade ${t.sym}`} title="Delete trade" onClick={() => delTrade(t.id)}><Trash2 size={13} /></button></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </>
        ) : subTab === 'xirr' ? (
          <>
            <div className="admin-kpis num">
              <div className="admin-kpi"><span>Money-weighted XIRR</span><strong className={(xirrStats.xirr ?? 0) >= 0 ? 'pos' : 'neg'}>{xirrStats.xirr != null ? `${xirrStats.xirr}% p.a.` : 'Add cashflows'}</strong><small>Newton-Raphson exact</small></div>
              <div className="admin-kpi"><span>Net cash deposited</span><strong>{fmtLakh(xirrStats.netInvested)}</strong><small>{flows.length} entries</small></div>
              <div className="admin-kpi"><span>Current portfolio</span><strong>{fmtLakh(xirrStats.curVal)}</strong><small>Used as terminal value</small></div>
            </div>
            <form onSubmit={addFlow} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 8, padding: 10, border: '1px solid var(--border)', borderRadius: 10 }}>
              <input className="input" type="date" aria-label="Cashflow date" value={fForm.flowDate} onChange={(e) => setFForm((f) => ({ ...f, flowDate: e.target.value }))} required />
              <select className="select" aria-label="Cashflow type" value={fForm.kind} onChange={(e) => setFForm((f) => ({ ...f, kind: e.target.value }))}>
                <option value="deposit">Deposit (inflow)</option>
                <option value="withdrawal">Withdrawal</option>
                <option value="dividend">Dividend received</option>
              </select>
              <select className="select" aria-label="Cashflow currency" value={fForm.market} onChange={(e) => setFForm((f) => ({ ...f, market: e.target.value }))} title="Cashflow currency">
                <option value="IN">IN (₹)</option>
                <option value="US">US ($)</option>
              </select>
              <input className="input" type="number" min="0.01" step="any" aria-label="Cashflow amount" placeholder={fForm.market === 'US' ? 'Amount ($)' : 'Amount (₹)'} value={fForm.amount} onChange={(e) => setFForm((f) => ({ ...f, amount: e.target.value }))} required />
              <input className="input" aria-label="Cashflow optional note" placeholder="Note (optional)" value={fForm.note} onChange={(e) => setFForm((f) => ({ ...f, note: e.target.value }))} />
              <button type="submit" className="btn btn-primary" disabled={savingFlow}><Calculator size={14} /> Add</button>
            </form>
            {flows.length > 0 && (
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Date</th><th>Type</th><th className="r">Amount</th><th>Note</th><th className="r" /></tr></thead>
                  <tbody>
                    {flows.map((f) => (
                      <tr key={f.id}>
                        <td className="num">{f.flowDate}</td>
                        <td style={{ textTransform: 'capitalize' }}>
                          {f.kind}
                          {f.market === 'US' && <span className="mkt-tag mkt-tag-us" style={{ marginLeft: 4, fontSize: '0.56rem' }}>US</span>}
                        </td>
                        <td className={`r num ${f.amount >= 0 ? 'pos' : ''}`}>{f.market === 'US' ? fmtUsd(f.amount, true) : fmtInr(f.amount, true)}</td>
                        <td className="muted" style={{ fontSize: 'var(--text-xs)' }}>{f.note || '-'}</td>
                        <td className="r"><button type="button" className="btn btn-ghost" style={{ padding: 4 }} disabled={isRowBusy(`flow:${f.id}`)} aria-label={`Delete ${f.kind} cashflow on ${f.flowDate}`} title="Delete cashflow" onClick={() => delFlow(f.id)}><Trash2 size={13} /></button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        ) : (
          <Suspense fallback={<div className="empty-state">Loading quant lab…</div>}>
            {subTab === 'factors' ? (
              <FactorAndAttributionPanel holdings={holdings} marketFilter={marketFilter} fxRate={safeFx} />
            ) : subTab === 'behavior' ? (
              <BehavioralAnalyticsPanel trades={trades} fxRate={safeFx} />
            ) : subTab === 'paper' ? (
              <PaperTradingPanel holdings={holdings} fxRate={safeFx} refreshEpoch={paperEpoch} onToast={onToast} />
            ) : subTab === 'hedge' ? (
              <OptionsHedgePanel portfolio={portfolio} />
            ) : (
              <IntelligenceStyleBoxSection holdings={holdings} fxRate={safeFx} />
            )}
          </Suspense>
        )}
      </div>
    </section>
  );
}
