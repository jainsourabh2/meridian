import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Download, FileSpreadsheet, Globe, Split } from 'lucide-react';
import { apiGet, apiPost } from '../utils/api';
import { downloadFile, fmtInr, fmtLakh, fmtUsd } from '../utils/format';
import { getIstToday, safePositiveFx } from '../utils/planningMath';
import { buildCsvDownloadText, computeSchedule112A, computeScheduleFAAndForm67 } from '../utils/taxCompliance';
import LoadErrorBanner from './LoadErrorBanner';

const downloadCsv = (filename, csvText) => downloadFile(filename, csvText, 'text/csv;charset=utf-8;');

function getDefaultTaxYears() {
  const iso = getIstToday();
  const y = Number(iso.slice(0, 4)) || 2026;
  const m = Number(iso.slice(5, 7)) || 4;
  const fyStart = m >= 4 ? y : y - 1;
  return {
    fyStart,
    cy: y,
    fyOptions: [fyStart - 3, fyStart - 2, fyStart - 1, fyStart],
    cyOptions: [y - 2, y - 1, y],
  };
}

export default function TaxCompliancePanel({ holdings = [], lots = [], fxRate = 86, onLotsUpdated, onToast }) {
  const yearDefaults = useMemo(() => getDefaultTaxYears(), []);
  const [closedTrades, setClosedTrades] = useState([]);
  const [fyStartYear, setFyStartYear] = useState(yearDefaults.fyStart);
  const [calendarYear, setCalendarYear] = useState(yearDefaults.cy);
  const [sbiTtbr, setSbiTtbr] = useState(() => String(Math.max(1, safePositiveFx(fxRate, 86) - 0.5).toFixed(2)));
  const [fmvInput, setFmvInput] = useState(''); // e.g. "RELIANCE:960, TCS:1550"

  // Corporate action lot adjuster
  const [caForm, setCaForm] = useState({ sym: '', market: 'IN', actionType: 'split', ratioNew: '2', ratioOld: '1', effectiveDate: '', costRetentionPct: '85' });
  const [adjusting, setAdjusting] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [retrySeq, setRetrySeq] = useState(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    let alive = true;
    setLoading(true);
    setLoadError('');
    apiGet('/api/wealth/trades', retrySeq > 0 ? { fresh: true } : undefined).then((r) => {
      if (!alive) return;
      if (r?.ok) setClosedTrades(r.trades || []);
      else if (!r?.aborted) setLoadError(r?.error || 'Could not load closed trades.');
      setLoading(false);
    });
    return () => { alive = false; mountedRef.current = false; };
  }, [retrySeq]);

  const grandfatherMap = useMemo(() => {
    const map = Object.create(null);
    for (const part of String(fmvInput || '').split(',')) {
      const [s, v] = part.split(':').map((x) => x.trim());
      const key = (s || '').toUpperCase();
      const numV = v != null && v !== '' ? Number(v) : NaN;
      if (key && key !== '__PROTO__' && key !== 'CONSTRUCTOR' && key !== 'PROTOTYPE' && Number.isFinite(numV) && numV > 0 && numV <= 1e7) {
        map[key] = numV;
      }
    }
    return map;
  }, [fmvInput]);

  const itr = useMemo(
    () => computeSchedule112A({ closedTrades, fyStartYear, grandfatherFmvMap: grandfatherMap }),
    [closedTrades, fyStartYear, grandfatherMap]
  );

  const fa = useMemo(
    () => computeScheduleFAAndForm67({ holdings, taxLots: lots, closedTrades, calendarYear, sbiTtbrFx: Number(sbiTtbr), fxRate }),
    [holdings, lots, closedTrades, calendarYear, sbiTtbr, fxRate]
  );

  const export112ACsv = () => {
    const csv = buildCsvDownloadText(
      ['Symbol', 'Buy Date', 'Sell Date', 'Hold Days', 'Qty', 'Actual Buy Px', 'Effective CoA Px (112A)', 'Sell Px', 'Sale Value (INR)', 'CoA (INR)', 'Charges', 'Capital Gain (INR)', 'Bucket', 'Grandfathered'],
      [
        ...itr.rows112A.map((r) => [r.sym, r.buyDate, r.sellDate, r.holdDays, r.qty, r.buyPrice, r.effectiveBuyPx, r.sellPrice, r.saleValue, r.costOfAcq, r.charges, r.gain, 'LTCG 112A', r.grandfathered ? 'Yes' : 'No']),
        ...itr.stcgRows.map((r) => [r.sym, r.buyDate, r.sellDate, r.holdDays, r.qty, r.buyPrice, r.effectiveBuyPx, r.sellPrice, r.saleValue, r.costOfAcq, r.charges, r.gain, 'STCG 111A', 'No']),
      ]
    );
    downloadCsv(`meridian-schedule-112A-FY${fyStartYear}-${String(fyStartYear + 1).slice(-2)}.csv`, csv);
    onToast?.('Downloaded India ITR Schedule 112A / STCG CSV');
  };

  const exportFaCsv = () => {
    const csv = buildCsvDownloadText(
      ['Country', 'Country Code', 'Ticker', 'Entity Name', 'Exchange', 'Date Acquired', 'Qty', 'Initial Value (INR)', 'Peak Value (INR)', 'Closing Value (INR)', 'Gross Dividend (INR)', 'US 25% WHT Credit (INR)', 'Sale Proceeds (INR)', 'SBI TTBR FX'],
      fa.rows.map((r) => [r.country, r.countryCode, r.sym, r.entityName, r.exch, r.dateAcquired, r.qty, r.initialInr, r.peakInr, r.closingInr, r.grossDivInr, r.whtInr, r.saleProceedsInr, fa.sbiTtbrFx])
    );
    downloadCsv(`meridian-schedule-FA-Form67-CY${calendarYear}.csv`, csv);
    onToast?.('Downloaded Schedule FA & Form 67 CSV');
  };

  const handleAdjustLots = async (e) => {
    e.preventDefault();
    if (adjusting) return;
    if (!caForm.effectiveDate) {
      onToast?.('Select the corporate-action ex-date');
      return;
    }
    setAdjusting(true);
    try {
      const r = await apiPost('/api/analytics/tax-lots/adjust-action', caForm);
      if (!mountedRef.current) return;
      if (r?.ok) {
        onLotsUpdated?.(r.lots || []);
        onToast?.(`Adjusted ${r.adjustedCount} lot(s) for ${caForm.sym.toUpperCase()} (${caForm.actionType})`);
      } else if (!r?.aborted) {
        onToast?.(r?.error || 'Could not adjust lots');
      }
    } finally {
      if (mountedRef.current) setAdjusting(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <LoadErrorBanner error={loadError} onRetry={() => setRetrySeq((n) => n + 1)} retrying={loading} />
      {/* 1. India ITR Schedule 112A & Advance Tax */}
      <div style={{ border: '1px solid var(--border)', borderRadius: 12, padding: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <div>
            <h3 style={{ margin: 0, fontSize: 'var(--text-sm)', display: 'flex', alignItems: 'center', gap: 6 }}>
              <FileSpreadsheet size={15} /> India ITR Capital Gains Pack (Schedule 112A &amp; Section 111A)
            </h3>
            <div className="muted" style={{ fontSize: 'var(--text-xs)' }}>
              {itr.fy.label} ({itr.fy.ayLabel}) · Budget 2024 rates (20% STCG / 12.5% LTCG above ₹1.25L + 4% cess) &amp; Jan 31, 2018 grandfathering FMV.
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <select className="select" aria-label="India financial year" value={fyStartYear} onChange={(e) => setFyStartYear(Number(e.target.value))} style={{ height: 30, minHeight: 30 }}>
              {yearDefaults.fyOptions.map((y) => <option key={y} value={y}>FY {y}-{String(y + 1).slice(-2)}</option>)}
            </select>
            <button type="button" className="btn btn-primary" onClick={export112ACsv} disabled={itr.tradeCount === 0}>
              <Download size={13} /> Export 112A CSV
            </button>
          </div>
        </div>

        <div className="admin-kpis num">
          <div className="admin-kpi"><span>Realized STCG (&lt;12m)</span><strong className={itr.totalStcg >= 0 ? 'pos' : 'neg'}>{fmtInr(itr.totalStcg, true)}</strong><small>Est. tax {fmtInr(itr.stcgTax)}</small></div>
          <div className="admin-kpi"><span>Realized LTCG (≥12m)</span><strong className={itr.totalLtcg >= 0 ? 'pos' : 'neg'}>{fmtInr(itr.totalLtcg, true)}</strong><small>Exemption {fmtInr(itr.exemptionApplied)} · Tax {fmtInr(itr.ltcgTax)}</small></div>
          <div className="admin-kpi"><span>Total Tax + 4% Cess</span><strong className="warn-text">{fmtInr(itr.totalTaxLiability)}</strong><small>Cess {fmtInr(itr.cess4Pct)} · {itr.tradeCount} IN trades</small></div>
          <div className="admin-kpi"><span>Advance Tax (Sec 211)</span><strong>{itr.advanceTaxRequired ? 'Applicable (≥₹10k)' : 'Not triggered'}</strong><small>Quarterly cumulative schedule below</small></div>
        </div>

        <input
          className="input"
          aria-label="Jan 31, 2018 grandfathering FMV overrides"
          placeholder="Optional Jan 31, 2018 Grandfathering FMV override (format: RELIANCE:960, TCS:1550)"
          value={fmvInput}
          onChange={(e) => setFmvInput(e.target.value)}
          style={{ fontSize: 'var(--text-xs)' }}
        />

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8 }}>
          {itr.advanceTaxSchedule.map((q) => (
            <div key={q.dueDate} style={{ border: '1px solid var(--border)', borderRadius: 8, padding: '8px 10px', background: 'var(--surface-subtle)' }}>
              <div className="muted" style={{ fontSize: '0.7rem' }}>{q.label} · {q.cumPct}% cumulative</div>
              <div className="num" style={{ fontWeight: 700, fontSize: '0.9rem', marginTop: 2 }}>{fmtInr(q.cumDue)}</div>
            </div>
          ))}
        </div>

        {itr.tradeCount === 0 && (
          <div className="muted" style={{ fontSize: 'var(--text-xs)' }}>
            No Indian realized trades found in {itr.fy.label}. Import your broker tradebook CSV on the <strong>Tax &amp; harvesting</strong> tab or log closed trades in <strong>Intelligence → Tradebook</strong>.
          </div>
        )}
      </div>

      {/* 2. US Foreign Assets: Schedule FA & Form 67 */}
      <div style={{ border: '1px solid var(--border)', borderRadius: 12, padding: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <div>
            <h3 style={{ margin: 0, fontSize: 'var(--text-sm)', display: 'flex', alignItems: 'center', gap: 6 }}>
              <Globe size={15} /> US Foreign Assets: Schedule FA (Table A3) &amp; Form 67 (DTAA FTC)
            </h3>
            <div className="muted" style={{ fontSize: 'var(--text-xs)' }}>
              Calendar Year Jan 1 – Dec 31 disclosure for Indian residents holding US equities, converted using SBI TTBR FX rate.
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <select className="select" aria-label="US disclosure calendar year" value={calendarYear} onChange={(e) => setCalendarYear(Number(e.target.value))} style={{ height: 30, minHeight: 30 }}>
              {yearDefaults.cyOptions.map((y) => <option key={y} value={y}>CY {y}</option>)}
            </select>
            <label style={{ fontSize: 'var(--text-xs)', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <span className="muted">SBI TTBR ₹</span>
              <input className="input num" type="number" step="any" min="50" max="150" value={sbiTtbr} onChange={(e) => setSbiTtbr(e.target.value)} style={{ width: 72, height: 30 }} />
            </label>
            <button type="button" className="btn btn-primary" onClick={exportFaCsv} disabled={fa.assetCount === 0}>
              <Download size={13} /> Export Schedule FA CSV
            </button>
          </div>
        </div>

        <div className="admin-kpis num">
          <div className="admin-kpi"><span>Foreign Equities (USA)</span><strong>{fa.assetCount}</strong><small>Schedule FA Table A3</small></div>
          <div className="admin-kpi"><span>Peak / Closing Value</span><strong>{fmtLakh(fa.totalClosingInr)}</strong><small>Peak est. {fmtLakh(fa.totalPeakInr)}</small></div>
          <div className="admin-kpi"><span>Est. Gross US Dividends</span><strong>{fmtInr(fa.totalGrossDivInr)}</strong><small>{fmtUsd(fa.totalGrossDivUsd)}</small></div>
          <div className="admin-kpi"><span>Form 67 DTAA FTC (25% WHT)</span><strong className="pos">{fmtInr(fa.totalWhtInr)}</strong><small>Claimable US tax credit ({fmtUsd(fa.totalWhtUsd)})</small></div>
        </div>

        {fa.rows.length > 0 ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>US Ticker</th>
                  <th>Acq. Date</th>
                  <th className="r">Qty</th>
                  <th className="r">Initial (INR)</th>
                  <th className="r">Peak Est. (INR)</th>
                  <th className="r">Closing (INR)</th>
                  <th className="r">Div / 25% WHT</th>
                </tr>
              </thead>
              <tbody>
                {fa.rows.map((r) => (
                  <tr key={r.sym}>
                    <td><strong>{r.sym}</strong> <span className="muted" style={{ fontSize: '0.68rem' }}>{r.exch}</span></td>
                    <td className="num">{r.dateAcquired}</td>
                    <td className="r num">{r.qty}</td>
                    <td className="r num">{fmtInr(r.initialInr)}</td>
                    <td className="r num">{fmtInr(r.peakInr)}</td>
                    <td className="r num"><strong>{fmtInr(r.closingInr)}</strong></td>
                    <td className="r num">{fmtInr(r.grossDivInr)} / <span className="pos">{fmtInr(r.whtInr)}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="muted" style={{ fontSize: 'var(--text-xs)' }}>No US equities currently in portfolio. Sync INDmoney or upload a US CSV to populate Schedule FA.</div>
        )}
      </div>

      {/* 3. Corporate Action Cost-Basis Lot Adjuster */}
      <div style={{ border: '1px solid var(--border)', borderRadius: 12, padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div>
          <h3 style={{ margin: 0, fontSize: 'var(--text-sm)', display: 'flex', alignItems: 'center', gap: 6 }}>
            <Split size={15} /> Corporate-Action Cost-Basis Adjuster (Split / Bonus / Demerger)
          </h3>
          <div className="muted" style={{ fontSize: 'var(--text-xs)' }}>
            Atomically scales quantity and cost basis across open tax lots bought strictly before the ex-date (e.g. 5:1 Split, 1:1 Bonus, or 85% Parent Cost Retention Demerger).
          </div>
        </div>
        <form onSubmit={handleAdjustLots} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 8 }}>
          <input className="input" aria-label="Corporate action symbol" placeholder="Symbol (e.g. ITC)" value={caForm.sym} onChange={(e) => setCaForm((f) => ({ ...f, sym: e.target.value.toUpperCase() }))} required />
          <select className="select" aria-label="Corporate action market" value={caForm.market} onChange={(e) => setCaForm((f) => ({ ...f, market: e.target.value }))}>
            <option value="IN">India</option>
            <option value="US">US</option>
          </select>
          <select className="select" aria-label="Corporate action type" value={caForm.actionType} onChange={(e) => setCaForm((f) => ({ ...f, actionType: e.target.value }))}>
            <option value="split">Stock Split (New : Old)</option>
            <option value="bonus">Bonus Issue (Free : Held)</option>
            <option value="demerger">Demerger (Parent Cost %)</option>
          </select>
          {caForm.actionType === 'demerger' ? (
            <input className="input num" type="number" min="0.01" max="100" step="any" aria-label="Parent cost retention percentage" placeholder="Parent CoA %" value={caForm.costRetentionPct} onChange={(e) => setCaForm((f) => ({ ...f, costRetentionPct: e.target.value }))} required />
          ) : (
            <>
              <input className="input num" type="number" min="0.1" step="any" aria-label={caForm.actionType === 'bonus' ? 'Free bonus shares' : 'New split shares'} placeholder={caForm.actionType === 'bonus' ? 'Free shares' : 'New shares'} value={caForm.ratioNew} onChange={(e) => setCaForm((f) => ({ ...f, ratioNew: e.target.value }))} required />
              <input className="input num" type="number" min="0.1" step="any" aria-label={caForm.actionType === 'bonus' ? 'Shares held for bonus' : 'Old split shares'} placeholder={caForm.actionType === 'bonus' ? 'For held' : 'Old shares'} value={caForm.ratioOld} onChange={(e) => setCaForm((f) => ({ ...f, ratioOld: e.target.value }))} required />
            </>
          )}
          <input className="input" type="date" aria-label="Corporate action ex-date" value={caForm.effectiveDate} onChange={(e) => setCaForm((f) => ({ ...f, effectiveDate: e.target.value }))} title="Ex-date (lots bought strictly before this date are adjusted)" required />
          <button type="submit" className="btn btn-primary" disabled={adjusting}>{adjusting ? 'Adjusting...' : 'Adjust tax lots'}</button>
        </form>
      </div>
    </div>
  );
}
