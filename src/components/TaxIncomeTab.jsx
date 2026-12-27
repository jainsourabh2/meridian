import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { Calendar, Coins, DollarSign, Plus, Receipt, Trash2 } from 'lucide-react';
import { apiDelete, apiGet, apiPost } from '../utils/api';
import { useSyncedSubTab } from '../hooks/useSyncedSubTab';
import { useBusyKeys } from '../hooks/useBusyKeys';
import LoadErrorBanner from './LoadErrorBanner';
import { computeDividendCalendar } from '../utils/dividendCalendar';
import { fmtInr, fmtInrExact, fmtLakh, fmtPct, fmtUsd, isUsHolding } from '../utils/format';
import { optNum } from '../utils/safePrimitives';
import {
  computeDividendProjection,
  computeFxAttribution,
  computeTaxSummary,
  LTCG_EXEMPTION_INR,
  MONTHS,
  safePositiveFx,
} from '../utils/planningMath';

const TradebookImportCard = lazy(() => import('./TradebookImportCard'));
const TaxCompliancePanel = lazy(() => import('./TaxCompliancePanel'));
const LtcgHarvestPanel = lazy(() => import('./LtcgHarvestPanel'));

const EMPTY_LOT = { sym: '', market: 'IN', buyDate: '', qty: '', buyPrice: '', fxRateAtBuy: '' };

const VALID_TAX_TABS = new Set(['tax', 'itr', 'dividends', 'fx']);

export default function TaxIncomeTab({ portfolio, corporateActions, fxRate = 86, subTabJump = null, onSubTabChange, onSelectStock, onBatchQueue, onAddAction, onToast }) {
  const [subTab, setSubTab] = useSyncedSubTab('tax', 'tax', VALID_TAX_TABS, subTabJump, onSubTabChange);
  const [lots, setLots] = useState([]);
  const [assumeHolding, setAssumeHolding] = useState('ltcg'); // 'ltcg' | 'stcg' when no lots entered
  const [defaultEntryFxInput, setDefaultEntryFxInput] = useState('83.5');
  const [form, setForm] = useState(EMPTY_LOT);
  const [savingLot, setSavingLot] = useState(false);
  const [loadingLots, setLoadingLots] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [retrySeq, setRetrySeq] = useState(0);
  const { isBusy: isLotBusy, runBusy: runLotBusy } = useBusyKeys();
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    let alive = true;
    setLoadingLots(true);
    setLoadError('');
    apiGet('/api/analytics/tax-lots', retrySeq > 0 ? { fresh: true } : undefined).then((r) => {
      if (!alive) return;
      if (r?.ok) setLots(r.lots || []);
      else if (!r?.aborted) setLoadError(r?.error || 'Could not load saved tax lots.');
      setLoadingLots(false);
    });
    return () => { alive = false; mountedRef.current = false; };
  }, [retrySeq]);

  const holdings = portfolio?.holdings || [];
  const safeFx = safePositiveFx(fxRate, 86);
  const defaultEntryFx = safePositiveFx(defaultEntryFxInput, safeFx);

  const handleAddLot = async (e) => {
    e.preventDefault();
    if (savingLot) return;
    setSavingLot(true);
    try {
      const r = await apiPost('/api/analytics/tax-lots', form);
      if (!mountedRef.current) return;
      if (r.ok) {
        setLots(r.lots || []);
        setLoadError('');
        setForm(EMPTY_LOT);
        onToast?.('Saved purchase lot');
      } else if (!r?.aborted) {
        onToast?.(r?.error || 'Could not save lot');
      }
    } finally {
      if (mountedRef.current) setSavingLot(false);
    }
  };

  const handleDeleteLot = (id) => runLotBusy(id, async () => {
    const r = await apiDelete(`/api/analytics/tax-lots?id=${encodeURIComponent(id)}`);
    if (!mountedRef.current) return;
    if (r.ok) { setLots(r.lots || []); setLoadError(''); }
    else if (!r?.aborted) onToast?.(r?.error || 'Could not delete purchase lot');
  });

  const taxSummary = useMemo(
    () => computeTaxSummary({ lots, holdings, assumeHolding, defaultEntryFx, fxRate: safeFx }),
    [lots, holdings, assumeHolding, defaultEntryFx, safeFx]
  );

  const divData = useMemo(
    () => computeDividendProjection({ holdings, corporateActions, totalInvested: portfolio?.summary?.invested || 0 }),
    [holdings, corporateActions, portfolio?.summary?.invested]
  );

  const divCal = useMemo(
    () => computeDividendCalendar({ holdings, corporateActions: corporateActions?.items || [] }),
    [holdings, corporateActions]
  );

  const fxRows = useMemo(
    () => computeFxAttribution({ holdings, lots, defaultEntryFx, fxRate: safeFx }),
    [holdings, lots, defaultEntryFx, safeFx]
  );

  const exemptionPct = Math.min(100, Math.max(0, (Math.max(0, taxSummary.inLtcg) / LTCG_EXEMPTION_INR) * 100));

  return (
    <section className="sheet">
      <div className="sheet-head">
        <div>
          <h2 className="sheet-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Receipt size={18} /> Tax, dividend income &amp; FX attribution
          </h2>
          <p className="sheet-desc">
            STCG/LTCG planning (India ₹1.25L exemption &amp; US 24-month rule), tax-loss harvesting, 12-month projected dividends (net of 25% US WHT), and USD/INR impact.
          </p>
        </div>
        <div className="segmented" role="tablist" aria-label="Tax and income section" style={{ flexWrap: 'wrap' }}>
          <button type="button" role="tab" aria-selected={subTab === 'tax'} className={`seg-btn ${subTab === 'tax' ? 'active' : ''}`} onClick={() => setSubTab('tax')}>Tax &amp; harvesting</button>
          <button type="button" role="tab" aria-selected={subTab === 'itr'} className={`seg-btn ${subTab === 'itr' ? 'active' : ''}`} onClick={() => setSubTab('itr')}>ITR 112A &amp; Schedule FA</button>
          <button type="button" role="tab" aria-selected={subTab === 'dividends'} className={`seg-btn ${subTab === 'dividends' ? 'active' : ''}`} onClick={() => setSubTab('dividends')}>Dividend calendar</button>
          <button type="button" role="tab" aria-selected={subTab === 'fx'} className={`seg-btn ${subTab === 'fx' ? 'active' : ''}`} onClick={() => setSubTab('fx')}>FX attribution ({fxRows.length})</button>
        </div>
      </div>

      <div className="sheet-body" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <LoadErrorBanner error={loadError} onRetry={() => setRetrySeq((n) => n + 1)} retrying={loadingLots} />
        {subTab === 'tax' ? (
          <>
            <div className="admin-kpis num">
              <div className="admin-kpi"><span>India LTCG (≥12m)</span><strong className={taxSummary.inLtcg >= 0 ? 'pos' : 'neg'}>{fmtLakh(taxSummary.inLtcg, true)}</strong><small>12.5% above ₹1.25L</small></div>
              <div className="admin-kpi"><span>India STCG (&lt;12m)</span><strong className={taxSummary.inStcg >= 0 ? 'pos' : 'neg'}>{fmtLakh(taxSummary.inStcg, true)}</strong><small>20% flat</small></div>
              <div className="admin-kpi"><span>US LTCG / STCG</span><strong>{fmtInr(taxSummary.usLtcg + taxSummary.usStcg, true)}</strong><small>24m LTCG cutoff</small></div>
              <div className="admin-kpi"><span>Est. unrealized tax</span><strong className="warn-text">{fmtInr(taxSummary.estInTax + taxSummary.estUsTax)}</strong><small>If sold today (pre-cess)</small></div>
            </div>

            <div style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 6, fontSize: 'var(--text-xs)' }}>
                <span><strong>Annual ₹1.25L India LTCG exemption:</strong> {fmtInr(Math.min(LTCG_EXEMPTION_INR, Math.max(0, taxSummary.inLtcg)))} / ₹1,25,000 ({exemptionPct.toFixed(0)}%)</span>
                <label style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                  <span className="muted">Un-lotted stocks default:</span>
                  <select className="select" style={{ padding: '2px 6px', fontSize: '0.72rem', height: 26, minHeight: 26 }} value={assumeHolding} onChange={(e) => setAssumeHolding(e.target.value)}>
                    <option value="ltcg">Assume LTCG (≥12m / 24m)</option>
                    <option value="stcg">Assume STCG (&lt;12m / 24m)</option>
                  </select>
                </label>
              </div>
              <div style={{ height: 8, borderRadius: 6, background: 'var(--surface-subtle)', overflow: 'hidden' }}>
                <div style={{ width: `${exemptionPct}%`, height: '100%', background: exemptionPct >= 100 ? 'var(--warn)' : 'var(--profit)' }} />
              </div>
            </div>

            <Suspense fallback={<div className="muted" style={{ fontSize: 'var(--text-xs)' }}>Loading tradebook importer…</div>}>
              <TradebookImportCard
                onImported={() => {
                  apiGet('/api/analytics/tax-lots', { fresh: true }).then((r) => {
                    if (!mountedRef.current) return;
                    if (r?.ok) {
                      setLots(r.lots || []);
                      setLoadError('');
                    } else if (!r?.aborted) {
                      setLoadError(r?.error || 'Imported, but could not reload tax lots.');
                    }
                  });
                }}
                onToast={onToast}
              />
            </Suspense>

            <form onSubmit={handleAddLot} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 8, padding: 12, border: '1px solid var(--border)', borderRadius: 10 }}>
              <input className="input" aria-label="Tax lot symbol" placeholder="Symbol (e.g. TCS)" value={form.sym} onChange={(e) => setForm((f) => ({ ...f, sym: e.target.value.toUpperCase() }))} required />
              <select className="select" aria-label="Tax lot market" value={form.market} onChange={(e) => setForm((f) => ({ ...f, market: e.target.value, fxRateAtBuy: e.target.value === 'US' ? f.fxRateAtBuy : '' }))}>
                <option value="IN">India</option>
                <option value="US">US</option>
              </select>
              <input className="input" type="date" aria-label="Tax lot purchase date" value={form.buyDate} onChange={(e) => setForm((f) => ({ ...f, buyDate: e.target.value }))} required />
              <input className="input" type="number" min="0.0001" step="any" aria-label="Tax lot quantity" placeholder="Qty" value={form.qty} onChange={(e) => setForm((f) => ({ ...f, qty: e.target.value }))} required />
              <input className="input" type="number" min="0" step="any" aria-label="Tax lot buy price" placeholder={form.market === 'US' ? 'Buy USD' : 'Buy INR'} value={form.buyPrice} onChange={(e) => setForm((f) => ({ ...f, buyPrice: e.target.value }))} required />
              {form.market === 'US' && (
                <input className="input" type="number" min="1" step="any" aria-label="USD/INR FX rate at purchase" placeholder="FX at buy" value={form.fxRateAtBuy} onChange={(e) => setForm((f) => ({ ...f, fxRateAtBuy: e.target.value }))} />
              )}
              <button type="submit" className="btn btn-primary" disabled={savingLot}><Plus size={14} /> Add lot</button>
            </form>

            {lots.length > 0 && (
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Symbol</th><th>Market</th><th>Buy date</th><th className="r">Qty</th><th className="r">Buy price</th><th className="r">FX</th><th className="r">Action</th></tr></thead>
                  <tbody>
                    {lots.map((l) => (
                      <tr key={l.id}>
                        <td><strong>{l.sym}</strong></td>
                        <td>{l.market}</td>
                        <td className="num">{l.buyDate}</td>
                        <td className="r num">{l.qty}</td>
                        <td className="r num">
                          {(() => {
                            const bp = optNum(l.buyPrice);
                            if (bp == null) return '-';
                            return l.market === 'US' ? fmtUsd(bp) : fmtInrExact(bp);
                          })()}
                        </td>
                        <td className="r num">{l.fxRateAtBuy ? `₹${l.fxRateAtBuy}` : '-'}</td>
                        <td className="r"><button type="button" className="btn btn-ghost" style={{ padding: 4 }} disabled={isLotBusy(l.id)} aria-label={`Delete tax lot for ${l.sym}`} title="Delete tax lot" onClick={() => handleDeleteLot(l.id)}><Trash2 size={13} /></button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <Suspense fallback={<div className="muted" style={{ fontSize: 'var(--text-xs)' }}>Loading LTCG harvester…</div>}>
              <LtcgHarvestPanel
                lots={lots}
                holdings={holdings}
                fxRate={safeFx}
                realizedLtcgInr={0}
                onBatchQueue={onBatchQueue}
                onAddAction={onAddAction}
                onToast={onToast}
              />
            </Suspense>

            <div>
              <h3 style={{ fontSize: 'var(--text-sm)', margin: '0 0 8px' }}>Tax-loss harvesting candidates (largest unrealized losses)</h3>
              {taxSummary.harvestCands.length === 0 ? (
                <div className="empty-state">No holdings currently have unrealized losses exceeding ₹500.</div>
              ) : (
                <div className="table-wrap">
                  <table>
                    <thead><tr><th>Stock</th><th>Market</th><th className="r">Invested</th><th className="r">Current</th><th className="r">Unrealized loss</th><th className="r">Action</th></tr></thead>
                    <tbody>
                      {taxSummary.harvestCands.map((h) => (
                        <tr key={`${isUsHolding(h) ? 'US' : 'IN'}-${h.sym}`}>
                          <td><button type="button" className="sym-link-btn" onClick={() => onSelectStock?.(h.sym, isUsHolding(h) ? 'US' : 'IN')}>{h.sym}</button></td>
                          <td>{isUsHolding(h) ? 'US' : 'IN'}</td>
                          <td className="r num">{fmtInr(h.inv)}</td>
                          <td className="r num">{fmtInr(h.cur)}</td>
                          <td className="r num neg"><strong>{fmtInr(h.pnl, true)}</strong> ({fmtPct(h.pnlPct)})</td>
                          <td className="r">
                            <button
                              type="button"
                              className="btn"
                              style={{ padding: '3px 8px', fontSize: '0.72rem' }}
                              onClick={() => onAddAction?.({
                                sym: h.sym,
                                exch: h.exch || (isUsHolding(h) ? 'US' : 'NSE'),
                                action: 'Sell',
                                qty: h.qty,
                                triggerPrice: h.ltp || null,
                                estProceeds: Math.round(h.cur || 0),
                                estPnl: Math.round(h.pnl || 0),
                                note: `Tax-loss harvest (${fmtInr(h.pnl, true)} unrealized)`,
                              })}
                            >
                              Queue sell
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
            <p className="muted" style={{ fontSize: '0.7rem', margin: 0 }}>
              Note: Informational estimates only, not tax advice. For Indian residents holding US stocks, disclose peak/closing values and dividends in ITR Schedule FA (calendar year Jan–Dec).
            </p>
          </>
        ) : subTab === 'itr' ? (
          <Suspense fallback={<div className="empty-state">Loading ITR 112A &amp; Schedule FA tools…</div>}>
            <TaxCompliancePanel
              holdings={holdings}
              lots={lots}
              fxRate={safeFx}
              onLotsUpdated={(next) => { setLots(next); setLoadError(''); }}
              onToast={onToast}
            />
          </Suspense>
        ) : subTab === 'dividends' ? (
          <>
            <div className="admin-kpis num">
              <div className="admin-kpi"><span>Projected annual (net)</span><strong className="pos">{fmtInr(divData.annualNet)}</strong><small>After 25% US WHT ({fmtInr(divCal.totalUsWht)})</small></div>
              <div className="admin-kpi"><span>Projected annual (gross)</span><strong>{fmtInr(divData.annualGross)}</strong><small>Pre-withholding</small></div>
              <div className="admin-kpi"><span>Monthly average</span><strong>{fmtInr(divData.annualNet / 12)}</strong><small>Estimated passive cashflow</small></div>
              <div className="admin-kpi"><span>Yield on cost vs Current</span><strong>{divData.yoc.toFixed(2)}%</strong><small>Current yield {divCal.portfolioCurrentYield.toFixed(2)}% · {divData.rows.length} payers</small></div>
            </div>

            {divCal.upcomingExDates.length > 0 && (
              <div style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 12 }}>
                <div style={{ fontSize: 'var(--text-xs)', fontWeight: 700, marginBottom: 6 }}>Upcoming dividend ex-dates</div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {divCal.upcomingExDates.slice(0, 8).map((a, idx) => {
                    const amtPerSh = optNum(a.amountPerShare);
                    const amtLabel = a.amount
                      ? String(a.amount)
                      : amtPerSh != null && amtPerSh > 0
                        ? `${String(a.currency || '').toUpperCase() === 'USD' || isUsHolding(a)
                            ? fmtUsd(amtPerSh)
                            : fmtInrExact(amtPerSh)}/sh`
                        : '';
                    return (
                      <span key={idx} className="pat-pill pat-bull num" style={{ fontSize: '0.72rem' }}>
                        {a.sym} · Ex {a.exDate || a.date} {amtLabel ? `(${amtLabel})` : ''}
                      </span>
                    );
                  })}
                </div>
              </div>
            )}

            <div style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 14 }}>
              <div style={{ fontSize: 'var(--text-xs)', fontWeight: 700, marginBottom: 10, display: 'flex', alignItems: 'center', gap: 6 }}>
                <Calendar size={14} /> Estimated monthly dividend payout (INR, net)
              </div>
              <div style={{ overflowX: 'auto' }}>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(12, minmax(22px, 1fr))', gap: 4, alignItems: 'end', height: 120, minWidth: 300 }}>
                  {divData.monthly.map((val, i) => {
                    const hPct = Math.max(4, Math.round((val / divData.maxM) * 100));
                    return (
                      <div key={MONTHS[i]} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, height: '100%', justifyContent: 'flex-end', minWidth: 0 }} title={`${MONTHS[i]}: ${fmtInr(val)}`}>
                        <div style={{ width: '100%', height: `${hPct}%`, background: 'var(--accent)', borderRadius: '4px 4px 0 0', opacity: val > 0 ? 0.88 : 0.15 }} />
                        <span className="muted" style={{ fontSize: '0.66rem' }}>{MONTHS[i]}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            {divData.rows.length === 0 ? (
              <div className="empty-state">No dividend-yielding stocks found in your current holdings.</div>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Stock</th><th>Market</th><th className="r">Current value</th><th className="r">Div yield</th><th className="r">Est. annual (net)</th></tr></thead>
                  <tbody>
                    {divData.rows.slice(0, 25).map((r) => (
                      <tr key={`${r.market || 'IN'}-${r.sym}`}>
                        <td><button type="button" className="sym-link-btn" onClick={() => onSelectStock?.(r.sym, r.market || 'IN')}>{r.sym}</button></td>
                        <td>{r.market || 'IN'}</td>
                        <td className="r num">{fmtInr(r.cur)}</td>
                        <td className="r num">{r.y.toFixed(2)}%</td>
                        <td className="r num pos"><strong>{fmtInr(r.net)}</strong></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        ) : (
          <>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <span className="muted" style={{ fontSize: 'var(--text-xs)' }}>
                <DollarSign size={13} style={{ verticalAlign: '-2px' }} /> Current FX: <strong>₹{safeFx.toFixed(2)} / USD</strong>
              </span>
              <label style={{ fontSize: 'var(--text-xs)', display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                <span className="muted">Default entry FX (for un-lotted US stocks):</span>
                <input type="number" min="1" step="any" className="input" style={{ width: 76, padding: '3px 6px' }} value={defaultEntryFxInput} onChange={(e) => setDefaultEntryFxInput(e.target.value)} />
              </label>
            </div>

            {fxRows.length === 0 ? (
              <div className="empty-state"><Coins size={18} style={{ opacity: 0.5, marginBottom: 6 }} /><div>No US stocks in your current portfolio.</div></div>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead><tr><th>US stock</th><th className="r">Entry FX</th><th className="r">Stock return (USD)</th><th className="r">FX impact (₹/$)</th><th className="r">Total return (INR)</th><th className="r">FX gain/loss (₹)</th></tr></thead>
                  <tbody>
                    {fxRows.map((r) => (
                      <tr key={`${r.market || 'US'}-${r.sym}`}>
                        <td><button type="button" className="sym-link-btn" onClick={() => onSelectStock?.(r.sym, r.market || 'US')}>{r.sym}</button></td>
                        <td className="r num">₹{r.entryFx.toFixed(2)}</td>
                        <td className={`r num ${r.stockRetPct >= 0 ? 'pos' : 'neg'}`}>{fmtPct(r.stockRetPct, true, 2)}</td>
                        <td className={`r num ${r.fxRetPct >= 0 ? 'pos' : 'neg'}`}>{fmtPct(r.fxRetPct, true, 2)}</td>
                        <td className={`r num ${r.totalInrPct >= 0 ? 'pos' : 'neg'}`}><strong>{fmtPct(r.totalInrPct, true, 2)}</strong></td>
                        <td className={`r num ${r.fxGainInr >= 0 ? 'pos' : 'neg'}`}>{fmtInr(r.fxGainInr, true)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}
