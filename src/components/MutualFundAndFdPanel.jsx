import React, { useMemo, useState } from 'react';
import { AlertTriangle, CalendarClock, Loader2, RefreshCw, Search, Upload } from 'lucide-react';
import { apiGet, apiPost } from '../utils/api';
import { buildFdMaturityLadder, computeRegularVsDirectDrag } from '../utils/advancedAnalytics';
import { fmtInr, fmtLakh } from '../utils/format';
import { optNum } from '../utils/safePrimitives';
import { useMountedRef } from '../hooks/useMountedRef';

const MAX_CAS_BYTES = 512 * 1024;

export default function MutualFundAndFdPanel({ assets = [], onAssetsUpdated, onPickAmfiScheme, onToast }) {
  const [amfiQuery, setAmfiQuery] = useState('');
  const [amfiResults, setAmfiResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [syncingNav, setSyncingNav] = useState(false);

  const [showCas, setShowCas] = useState(false);
  const [casText, setCasText] = useState('');
  const [importingCas, setImportingCas] = useState(false);

  const [dragHorizon, setDragHorizon] = useState(10);
  const mountedRef = useMountedRef();

  const dragStats = useMemo(() => computeRegularVsDirectDrag(assets, { years: dragHorizon }), [assets, dragHorizon]);
  const fdLadder = useMemo(() => buildFdMaturityLadder(assets), [assets]);

  const handleSearchAmfi = async (e) => {
    e.preventDefault();
    if (amfiQuery.trim().length < 2 || searching) return;
    setSearching(true);
    try {
      const r = await apiGet(`/api/wealth/amfi/search?q=${encodeURIComponent(amfiQuery.trim())}`);
      if (!mountedRef.current) return;
      if (r?.ok) {
        setAmfiResults(r.schemes || []);
        if (!r.schemes?.length) onToast?.('No matching AMFI schemes found');
      } else if (!r?.aborted) {
        onToast?.(r?.error || 'AMFI search failed');
      }
    } finally {
      if (mountedRef.current) setSearching(false);
    }
  };

  const handleSyncAllNavs = async () => {
    if (syncingNav) return;
    setSyncingNav(true);
    try {
      const r = await apiPost('/api/wealth/amfi/sync', {});
      if (!mountedRef.current) return;
      if (r?.ok) {
        onAssetsUpdated?.(r.assets || []);
        onToast?.(`Synced live AMFI NAV for ${r.updated} linked mutual fund(s) (${r.catalogSize} schemes indexed)`);
      } else if (!r?.aborted) {
        onToast?.(r?.error || 'Could not sync AMFI NAVs');
      }
    } finally {
      if (mountedRef.current) setSyncingNav(false);
    }
  };

  const handleCasFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > MAX_CAS_BYTES) {
      onToast?.('CAS file is too large (max 512 KB CSV or JSON)');
      return;
    }
    try {
      const text = await file.text();
      if (mountedRef.current) setCasText(text);
    } catch {
      if (mountedRef.current) onToast?.('Could not read the selected CAS file');
    }
  };

  const handleCasImport = async () => {
    if (!casText.trim() || importingCas) return;
    setImportingCas(true);
    try {
      const r = await apiPost('/api/wealth/cas/import', { content: casText });
      if (!mountedRef.current) return;
      if (r?.ok) {
        onAssetsUpdated?.(r.assets || []);
        setCasText('');
        setShowCas(false);
        const skipNote = r.skipped > 0 ? ` (${r.skipped} skipped: ${r.warning || 'asset limit reached'})` : '';
        onToast?.(`Imported ${r.imported} mutual fund scheme(s) from CAS${skipNote}`);
      } else if (!r?.aborted) {
        onToast?.(r?.error || 'CAS import failed');
      }
    } finally {
      if (mountedRef.current) setImportingCas(false);
    }
  };

  const linkedMfCount = (Array.isArray(assets) ? assets : []).filter((a) => a && a.category === 'mutual_fund' && a.amfiCode).length;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Live AMFI NAV Sync & CAMS/KFintech CAS Import */}
      <div style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <div>
            <strong style={{ fontSize: 'var(--text-sm)' }}>Live AMFI Mutual Fund NAV Sync &amp; CAS Importer</strong>
            <div className="muted" style={{ fontSize: 'var(--text-xs)' }}>
              Search India AMFI schemes to auto-fill NAV &amp; scheme code, sync {linkedMfCount} linked fund(s), or bulk import CAMS / KFintech CAS CSV/JSON.
            </div>
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button type="button" className="btn" aria-expanded={showCas} onClick={() => setShowCas((v) => !v)}>
              <Upload size={13} /> Import CAS CSV/JSON
            </button>
            <button type="button" className="btn btn-primary" onClick={handleSyncAllNavs} disabled={syncingNav}>
              {syncingNav ? <Loader2 size={13} className="spin" /> : <RefreshCw size={13} />} Sync AMFI NAVs ({linkedMfCount})
            </button>
          </div>
        </div>

        <form onSubmit={handleSearchAmfi} style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <input
            className="input"
            aria-label="Search AMFI scheme name or code"
            placeholder="Search AMFI scheme name or code (e.g. Parag Parikh Flexi Cap Direct)"
            value={amfiQuery}
            onChange={(e) => setAmfiQuery(e.target.value)}
            style={{ flex: '1 1 260px' }}
          />
          <button type="submit" className="btn" disabled={searching || amfiQuery.trim().length < 2}>
            {searching ? <Loader2 size={13} className="spin" /> : <Search size={13} />} Search AMFI
          </button>
        </form>

        {amfiResults.length > 0 && (
          <div className="table-wrap" style={{ maxHeight: 240, border: '1px solid var(--border)', borderRadius: 8 }}>
            <table style={{ fontSize: 'var(--text-xs)', width: '100%' }}>
              <thead>
                <tr>
                  <th style={{ width: 76 }}>Code</th>
                  <th>Scheme Name</th>
                  <th style={{ width: 74 }}>Plan</th>
                  <th className="r" style={{ width: 118 }}>Latest NAV</th>
                  <th className="r" style={{ width: 64 }}>Pick</th>
                </tr>
              </thead>
              <tbody>
                {amfiResults.map((sc) => (
                  <tr key={sc.code}>
                    <td className="num">{sc.code}</td>
                    <td style={{ whiteSpace: 'normal', wordBreak: 'break-word', minWidth: 200, lineHeight: 1.35 }}>{sc.name}</td>
                    <td><span className={`pat-pill ${sc.planType === 'direct' ? 'pat-bull' : 'pat-bear'}`}>{sc.planType}</span></td>
                    <td className="r num">
                      {(() => {
                        const navNum = optNum(sc.nav);
                        return <div>{navNum != null ? `₹${navNum.toFixed(2)}` : '-'}</div>;
                      })()}
                      <div className="muted" style={{ fontSize: '0.66rem' }}>{sc.date || '-'}</div>
                    </td>
                    <td className="r">
                      <button
                        type="button"
                        className="btn"
                        style={{ padding: '2px 8px', fontSize: '0.7rem' }}
                        onClick={() => {
                          onPickAmfiScheme?.(sc);
                          setAmfiResults([]);
                        }}
                      >
                        Use
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {showCas && (
          <div style={{ borderTop: '1px solid var(--border)', paddingTop: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
              <span className="muted" style={{ fontSize: 'var(--text-xs)' }}>Upload or paste CAMS / KFintech / Kuvera CAS CSV or casparser JSON:</span>
              <input type="file" accept=".csv,.json,.txt" aria-label="Upload CAMS, KFintech, or Kuvera CAS file" onChange={handleCasFile} style={{ fontSize: 'var(--text-xs)' }} />
            </div>
            <textarea
              className="input"
              rows={4}
              aria-label="Paste CAS CSV or JSON holdings"
              value={casText}
              onChange={(e) => setCasText(e.target.value)}
              placeholder="Scheme Name,Folio,Units,Invested,Current Value,AMFI Code&#10;Parag Parikh Flexi Cap Direct Growth,123456,1200,650000,920000,122639"
              style={{ fontFamily: 'var(--font-mono)', fontSize: '0.74rem' }}
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" className="btn btn-ghost" onClick={() => setShowCas(false)}>Cancel</button>
              <button type="button" className="btn btn-primary" onClick={handleCasImport} disabled={importingCas || !casText.trim()}>
                {importingCas ? 'Importing...' : 'Import Mutual Funds'}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Regular vs Direct Commission Drag */}
      <div style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <div>
            <strong style={{ fontSize: 'var(--text-sm)' }}>Regular vs. Direct Mutual Fund Commission Drag</strong>
            <div className="muted" style={{ fontSize: 'var(--text-xs)' }}>
              {dragStats.totalMfCount} mutual fund(s): {dragStats.directCount} Direct · {dragStats.regularCount} Regular
            </div>
          </div>
          <label style={{ fontSize: 'var(--text-xs)', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <span className="muted">Horizon:</span>
            <select className="select" value={dragHorizon} onChange={(e) => setDragHorizon(Number(e.target.value))} style={{ height: 28, minHeight: 28 }}>
              <option value={5}>5 Years</option>
              <option value={10}>10 Years</option>
              <option value={15}>15 Years</option>
              <option value={20}>20 Years</option>
            </select>
          </label>
        </div>
        {dragStats.regularCount === 0 ? (
          <div className="muted" style={{ fontSize: 'var(--text-xs)' }}>
            All tracked mutual funds are Direct plans (zero trail commission leakage). Mark any fund as <strong>Regular</strong> to estimate switching savings.
          </div>
        ) : (
          <>
            <div className="admin-kpis num">
              <div className="admin-kpi"><span>Regular-Plan Corpus</span><strong>{fmtLakh(dragStats.regularValue)}</strong><small>{dragStats.regularCount} fund(s)</small></div>
              <div className="admin-kpi"><span>Annual Commission Drag</span><strong className="neg">{fmtInr(dragStats.annualCommissionDrag)}/yr</strong><small>Lost to distributor trail</small></div>
              <div className="admin-kpi"><span>5-Year Compounded Drag</span><strong className="neg">{fmtLakh(dragStats.drag5Y)}</strong><small>At 12% gross CAGR</small></div>
              <div className="admin-kpi"><span>{dragHorizon}-Year Savings Potential</span><strong className="pos">{fmtLakh(dragStats.dragHorizon)}</strong><small>By switching to Direct</small></div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 'var(--text-xs)', color: 'var(--warn)' }}>
              <AlertTriangle size={14} /> Switching these {dragStats.regularCount} Regular fund(s) to Direct could save {fmtLakh(dragStats.dragHorizon)} over {dragHorizon} years (check exit loads &amp; LTCG before switching).
            </div>
          </>
        )}
      </div>

      {/* FD & Debt Maturity Ladder */}
      <div style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <div>
            <strong style={{ fontSize: 'var(--text-sm)', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <CalendarClock size={15} /> Fixed Deposit &amp; Bond Maturity Ladder
            </strong>
            <div className="muted" style={{ fontSize: 'var(--text-xs)' }}>
              {fdLadder.totalCount} FD/Debt instrument(s) · Weighted rate {fdLadder.weightedRate}% · {fdLadder.maturingSoonCount} maturing within 60 days
            </div>
          </div>
          <strong className="num">{fmtLakh(fdLadder.totalPrincipal)}</strong>
        </div>

        {fdLadder.totalCount === 0 ? (
          <div className="muted" style={{ fontSize: 'var(--text-xs)' }}>Add Fixed Deposits or Bonds with Maturity Date &amp; Interest Rate above to visualize your liquidity ladder.</div>
        ) : (
          <>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(135px, 1fr))', gap: 8 }}>
              {fdLadder.buckets.map((b) => (
                <div key={b.label} style={{ border: '1px solid var(--border)', borderRadius: 8, padding: '8px 10px', background: 'var(--surface-subtle)' }}>
                  <div className="muted" style={{ fontSize: '0.7rem' }}>{b.label} ({b.count})</div>
                  <div className="num" style={{ fontWeight: 700, fontSize: '0.88rem', marginTop: 2 }}>{fmtLakh(b.totalMaturity)}</div>
                  <div className="muted num" style={{ fontSize: '0.67rem' }}>Principal {fmtLakh(b.totalPrincipal)}</div>
                </div>
              ))}
            </div>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Instrument</th><th>Maturity Date</th><th className="r">Days Left</th><th className="r">Rate %</th><th className="r">Current</th><th className="r">Est. Maturity</th></tr></thead>
                <tbody>
                  {fdLadder.items.map((it) => (
                    <tr key={it.id}>
                      <td><strong>{it.name}</strong>{it.folio ? <span className="muted" style={{ marginLeft: 6, fontSize: '0.7rem' }}>{it.folio}</span> : null}</td>
                      <td className="num">{it.maturityDate || 'Not set'}</td>
                      <td className={`r num ${it.daysLeft != null && it.daysLeft <= 60 ? 'warn-text' : ''}`}>{it.daysLeft != null ? (it.daysLeft < 0 ? 'Matured' : `${it.daysLeft}d`) : '-'}</td>
                      <td className="r num">{(optNum(it.interestRate) ?? 0).toFixed(2)}%</td>
                      <td className="r num">{fmtInr(it.principal)}</td>
                      <td className="r num pos"><strong>{fmtInr(it.estMaturityValue)}</strong></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
