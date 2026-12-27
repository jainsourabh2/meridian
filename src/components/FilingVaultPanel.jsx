import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, FileText, Plus, Trash2 } from 'lucide-react';
import { apiDelete, apiGet, apiPost } from '../utils/api';
import { useMountedRef } from '../hooks/useMountedRef';
import LoadErrorBanner from './LoadErrorBanner';

const EMPTY = {
  filingType: 'quarterly',
  period: 'Q3 FY27',
  title: '',
  summary: '',
  promoterPct: '',
  pledgePct: '',
  cfoToPat: '',
  debtToEquity: '',
  guidanceStatus: 'maintained',
};

export default function FilingVaultPanel({ sym, market = '', onToast }) {
  const mkt = market === 'US' || market === 'IN' ? market : '';
  const [filings, setFilings] = useState([]);
  const [drift, setDrift] = useState(null);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(EMPTY);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(Boolean(sym));
  const [loadError, setLoadError] = useState('');
  const [retrySeq, setRetrySeq] = useState(0);
  const mountedRef = useMountedRef();
  const keyRef = useRef(`${mkt}:${sym}`);

  useEffect(() => {
    const curKey = `${mkt}:${sym}`;
    keyRef.current = curKey;
    setFilings([]);
    setDrift(null);
    setShowForm(false);
    setForm(EMPTY);
    setLoadError('');
    if (!sym) {
      setLoading(false);
      return;
    }
    setLoading(true);
    let alive = true;
    const qs = `sym=${encodeURIComponent(sym)}${mkt ? `&market=${encodeURIComponent(mkt)}` : ''}`;
    apiGet(`/api/labs/filings?${qs}`, retrySeq > 0 ? { fresh: true } : undefined).then((r) => {
      if (!alive || keyRef.current !== curKey) return;
      if (r?.ok) {
        setFilings(r.filings || []);
        setDrift(r.drift || null);
      } else if (!r?.aborted) {
        setLoadError(r?.error || 'Could not load filing notes.');
      }
      setLoading(false);
    });
    return () => { alive = false; };
  }, [sym, mkt, retrySeq]);

  const handleAdd = async (e) => {
    e.preventDefault();
    if (!sym || saving) return;
    const reqSym = sym;
    const reqMkt = mkt;
    const reqKey = `${reqMkt}:${reqSym}`;
    setSaving(true);
    try {
      const r = await apiPost('/api/labs/filings', { ...form, sym: reqSym, ...(reqMkt ? { market: reqMkt } : {}) });
      if (!mountedRef.current || keyRef.current !== reqKey) return;
      if (r?.ok) {
        setFilings(r.filings || []);
        setDrift(r.drift || null);
        setLoadError('');
        setForm(EMPTY);
        setShowForm(false);
        onToast?.(`Saved filing & forensic check for ${reqSym}`);
      } else if (!r?.aborted) {
        onToast?.(r?.error || 'Could not save filing');
      }
    } finally {
      if (mountedRef.current) setSaving(false);
    }
  };

  const handleDel = async (id) => {
    if (!sym || saving) return;
    const reqSym = sym;
    const reqMkt = mkt;
    const reqKey = `${reqMkt}:${reqSym}`;
    setSaving(true);
    try {
      const qs = `id=${encodeURIComponent(id)}&sym=${encodeURIComponent(reqSym)}${reqMkt ? `&market=${encodeURIComponent(reqMkt)}` : ''}`;
      const r = await apiDelete(`/api/labs/filings?${qs}`);
      if (!mountedRef.current || keyRef.current !== reqKey) return;
      if (r?.ok) {
        setFilings(r.filings || []);
        setDrift(r.drift || null);
        setLoadError('');
      } else if (!r?.aborted) {
        onToast?.(r?.error || 'Could not delete filing');
      }
    } finally {
      if (mountedRef.current) setSaving(false);
    }
  };

  return (
    <div style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <strong style={{ fontSize: 'var(--text-sm)', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <FileText size={14} /> Filing Vault &amp; Forensic Red-Flag Scanner ({filings.length})
        </strong>
        <button type="button" className="btn" aria-expanded={showForm} style={{ padding: '4px 9px', fontSize: '0.73rem' }} onClick={() => setShowForm((v) => !v)}>
          <Plus size={12} /> Log filing
        </button>
      </div>

      <LoadErrorBanner error={loadError} onRetry={() => setRetrySeq((n) => n + 1)} retrying={loading} />

      {drift && drift.status !== 'no_filing' && (
        <div
          style={{
            padding: '8px 10px',
            borderRadius: 8,
            fontSize: 'var(--text-xs)',
            display: 'flex',
            alignItems: 'flex-start',
            gap: 8,
            background: drift.status === 'drift_alert' ? 'rgba(220,38,38,0.09)' : drift.status === 'watch' ? 'rgba(217,119,6,0.1)' : 'rgba(15,118,110,0.09)',
            border: `1px solid ${drift.status === 'drift_alert' ? 'rgba(220,38,38,0.35)' : drift.status === 'watch' ? 'rgba(217,119,6,0.35)' : 'rgba(15,118,110,0.3)'}`,
          }}
        >
          {drift.status === 'aligned' ? <CheckCircle2 size={14} style={{ color: 'var(--profit)', flexShrink: 0, marginTop: 1 }} /> : <AlertTriangle size={14} style={{ color: drift.status === 'drift_alert' ? 'var(--loss)' : 'var(--warn)', flexShrink: 0, marginTop: 1 }} />}
          <div>
            <strong>Thesis Drift Status: {drift.status === 'drift_alert' ? 'Drift Alert' : drift.status === 'watch' ? 'Watch' : 'Aligned'}</strong>
            <div className="muted" style={{ marginTop: 2 }}>{drift.message}</div>
          </div>
        </div>
      )}

      {showForm && (
        <form onSubmit={handleAdd} style={{ display: 'flex', flexDirection: 'column', gap: 8, borderTop: '1px solid var(--border)', paddingTop: 10 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 6 }}>
            <select className="select" aria-label="Filing type" value={form.filingType} onChange={(e) => setForm((f) => ({ ...f, filingType: e.target.value }))}>
              <option value="quarterly">Quarterly Results</option>
              <option value="concall">Earnings Concall</option>
              <option value="annual_report">Annual Report</option>
              <option value="sec_10q">SEC 10-Q</option>
              <option value="sec_10k">SEC 10-K</option>
              <option value="credit_rating">Credit Rating</option>
            </select>
            <input className="input" aria-label="Filing period" placeholder="Period (e.g. Q3 FY27)" value={form.period} onChange={(e) => setForm((f) => ({ ...f, period: e.target.value }))} />
            <select className="select" aria-label="Guidance status" value={form.guidanceStatus} onChange={(e) => setForm((f) => ({ ...f, guidanceStatus: e.target.value }))}>
              <option value="raised">Guidance Raised</option>
              <option value="maintained">Guidance Maintained</option>
              <option value="cut">Guidance Cut</option>
              <option value="withdrawn">Guidance Withdrawn</option>
              <option value="none">No Guidance</option>
            </select>
          </div>
          <input className="input" aria-label="Filing headline or title" placeholder="Headline / Filing Title" value={form.title} onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))} required />
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(110px, 100%), 1fr))', gap: 6 }}>
            <input className="input num" type="number" min="0" max="100" step="any" aria-label="Promoter holding percentage" placeholder="Promoter %" value={form.promoterPct} onChange={(e) => setForm((f) => ({ ...f, promoterPct: e.target.value }))} />
            <input className="input num" type="number" min="0" max="100" step="any" aria-label="Promoter pledge percentage" placeholder="Pledge %" value={form.pledgePct} onChange={(e) => setForm((f) => ({ ...f, pledgePct: e.target.value }))} />
            <input className="input num" type="number" step="any" aria-label="CFO to PAT ratio" placeholder="CFO/PAT x" value={form.cfoToPat} onChange={(e) => setForm((f) => ({ ...f, cfoToPat: e.target.value }))} />
            <input className="input num" type="number" min="0" step="any" aria-label="Debt to equity ratio" placeholder="D/E x" value={form.debtToEquity} onChange={(e) => setForm((f) => ({ ...f, debtToEquity: e.target.value }))} />
          </div>
          <textarea className="input" rows={3} aria-label="Filing excerpts and remarks" placeholder="Key excerpts, management quotes, auditor remarks (auto-scanned for forensic red flags)..." value={form.summary} onChange={(e) => setForm((f) => ({ ...f, summary: e.target.value }))} />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
            <button type="button" className="btn btn-ghost" onClick={() => setShowForm(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Saving...' : 'Save & Scan'}</button>
          </div>
        </form>
      )}

      {filings.length === 0 && !showForm ? (
        <div className="muted" style={{ fontSize: 'var(--text-xs)' }}>
          Log quarterly filings, concall highlights, promoter pledge, and CFO/PAT ratios to run automated forensic red-flag checks and detect drift from your journal thesis.
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {filings.map((fl) => (
            <div key={fl.id} style={{ border: '1px solid var(--border)', borderRadius: 8, padding: 9, fontSize: 'var(--text-xs)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                <div>
                  <strong>{fl.title}</strong>
                  {fl.period && <span className="muted" style={{ marginLeft: 6 }}>({fl.period})</span>}
                  <span className={`pat-pill ${fl.guidanceStatus === 'raised' ? 'pat-bull' : fl.guidanceStatus === 'cut' || fl.guidanceStatus === 'withdrawn' ? 'pat-bear' : 'pat-neut'}`} style={{ marginLeft: 6, fontSize: '0.64rem' }}>
                    {fl.guidanceStatus}
                  </span>
                </div>
                <button type="button" className="btn btn-ghost" style={{ padding: 3 }} disabled={saving} onClick={() => handleDel(fl.id)} aria-label="Delete filing"><Trash2 size={12} /></button>
              </div>
              <div className="muted num" style={{ marginTop: 4, display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                {fl.promoterPct != null && <span>Promoter {fl.promoterPct}%</span>}
                {fl.pledgePct != null && <span>Pledge {fl.pledgePct}%</span>}
                {fl.cfoToPat != null && <span>CFO/PAT {fl.cfoToPat}x</span>}
                {fl.debtToEquity != null && <span>D/E {fl.debtToEquity}x</span>}
              </div>
              {fl.summary && <p style={{ margin: '5px 0 0', lineHeight: 1.4 }}>{fl.summary}</p>}
              {fl.redFlags?.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginTop: 6 }}>
                  {fl.redFlags.map((rf, i) => (
                    <span key={i} className={`pat-pill ${rf.severity === 'high' ? 'pat-bear' : 'pat-neut'}`} style={{ fontSize: '0.66rem' }}>
                      ⚠ {rf.label}
                    </span>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
