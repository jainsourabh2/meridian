import React, { useEffect, useRef, useState } from 'react';
import { BookOpen, Calculator, Plus, Trash2 } from 'lucide-react';
import { apiDelete, apiGet, apiPost } from '../utils/api';
import { fmtInr, fmtInrExact, fmtUsd, isUsHolding } from '../utils/format';
import { computePositionSize } from '../utils/planningMath';
import { safePositiveFx } from '../utils/safePrimitives';
import { useMountedRef } from '../hooks/useMountedRef';
import LoadErrorBanner from './LoadErrorBanner';

const EMPTY_ENTRY = { entryType: 'thesis', title: '', body: '', conviction: 'med', reviewDate: '' };

const posNum = (v) => {
  if (v == null || v === '' || typeof v === 'boolean') return null;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};

export default function PositionSizerAndJournal({
  stock,
  activeSl,
  portfolioValue = 1000000,
  usCurrency = 'USD',
  fxRate = 86,
  onAddAction,
  onToast,
}) {
  const sym = stock?.sym || '';
  const isUs = isUsHolding(stock);
  const mkt = isUs ? 'US' : 'IN';
  const showUsd = Boolean(isUs && usCurrency === 'USD');
  const safeFx = safePositiveFx(fxRate, 86);
  const toDisp = (inrVal) => {
    const n = posNum(inrVal);
    if (n == null) return null;
    return showUsd ? n / safeFx : n;
  };
  const ltpInr = posNum(stock?.ltp) || 0;
  const ltp = showUsd ? (posNum(stock?.ltpUsd) ?? (ltpInr > 0 ? ltpInr / safeFx : 0)) : ltpInr;
  const defaultCap = () => {
    const pv = posNum(portfolioValue) || 1000000;
    return Math.round(showUsd ? pv / safeFx : pv);
  };
  const initSl = toDisp(activeSl) ?? (ltp > 0 ? ltp * 0.92 : null);
  const initTarget = toDisp(stock?.tech?.r1 ?? stock?.r1) ?? (ltp > 0 ? ltp * 1.15 : null);

  const [capital, setCapital] = useState(defaultCap);
  const capitalDirtyRef = useRef(false);
  const [riskPct, setRiskPct] = useState(1);
  const [entry, setEntry] = useState(() => (ltp > 0 ? Number(ltp.toFixed(2)) : ''));
  const [sl, setSl] = useState(() => (initSl != null ? Number(initSl.toFixed(2)) : ''));
  const [target, setTarget] = useState(() => (initTarget != null ? Number(initTarget.toFixed(2)) : ''));

  const [entries, setEntries] = useState([]);
  const [jForm, setJForm] = useState(EMPTY_ENTRY);
  const [saving, setSaving] = useState(false);
  const mountedRef = useMountedRef();
  const symRef = useRef(`${mkt}:${sym}`);
  symRef.current = `${mkt}:${sym}`;

  const latestDefaultsRef = useRef({ ltp, initSl, initTarget });
  latestDefaultsRef.current = { ltp, initSl, initTarget };

  // Sync capital when async portfolioValue arrives or display currency toggles (unless user edited capital)
  useEffect(() => {
    if (!capitalDirtyRef.current) {
      setCapital(defaultCap());
    }
  }, [portfolioValue, showUsd, safeFx]);

  // Reset user-editable Entry/SL/Target ONLY when stock or display currency changes (never on live LTP ticks)
  useEffect(() => {
    capitalDirtyRef.current = false;
    setCapital(defaultCap());
    const d = latestDefaultsRef.current;
    setEntry(d.ltp > 0 ? Number(d.ltp.toFixed(2)) : '');
    setSl(d.initSl != null ? Number(d.initSl.toFixed(2)) : '');
    setTarget(d.initTarget != null ? Number(d.initTarget.toFixed(2)) : '');
  }, [sym, isUs, showUsd]);

  const [loadError, setLoadError] = useState('');
  const [loadingJournal, setLoadingJournal] = useState(Boolean(sym));
  const [retrySeq, setRetrySeq] = useState(0);

  useEffect(() => {
    setEntries([]);
    setJForm(EMPTY_ENTRY);
    setLoadError('');
    if (!sym) {
      setLoadingJournal(false);
      return undefined;
    }
    setLoadingJournal(true);
    let alive = true;
    apiGet(
      `/api/analytics/journal?sym=${encodeURIComponent(sym)}&market=${encodeURIComponent(mkt)}`,
      retrySeq > 0 ? { fresh: true } : undefined
    ).then((r) => {
      if (!alive) return;
      if (r?.ok) setEntries(r.entries || []);
      else if (!r?.aborted) setLoadError(r?.error || 'Could not load journal entries.');
      setLoadingJournal(false);
    });
    return () => {
      alive = false;
    };
  }, [sym, mkt, retrySeq]);

  const { riskBudget, shares, outlay, rr } = computePositionSize({ capital, riskPct, entry, sl, target });
  const ccySym = showUsd ? '$' : '₹';
  const fmtAmt = (v) => (showUsd ? fmtUsd(v) : fmtInr(v));

  const handleAddJournal = async (e) => {
    e.preventDefault();
    if (saving || !sym) return;
    const reqSym = sym;
    const reqMkt = mkt;
    const reqKey = `${reqMkt}:${reqSym}`;
    setSaving(true);
    try {
      const r = await apiPost('/api/analytics/journal', { ...jForm, sym: reqSym, market: reqMkt, priceAtEntry: ltpInr || null });
      if (!mountedRef.current || symRef.current !== reqKey) return;
      if (r.ok) {
        setEntries(r.entries || []);
        setLoadError('');
        setJForm(EMPTY_ENTRY);
        onToast?.('Saved journal entry');
      } else if (!r?.aborted) {
        onToast?.(r?.error || 'Could not save journal entry');
      }
    } finally {
      if (mountedRef.current) setSaving(false);
    }
  };

  const handleDelJournal = async (id) => {
    if (saving || !sym) return;
    const reqSym = sym;
    const reqMkt = mkt;
    const reqKey = `${reqMkt}:${reqSym}`;
    setSaving(true);
    try {
      const r = await apiDelete(`/api/analytics/journal?id=${encodeURIComponent(id)}&sym=${encodeURIComponent(reqSym)}&market=${encodeURIComponent(reqMkt)}`);
      if (!mountedRef.current || symRef.current !== reqKey) return;
      if (r.ok) { setEntries(r.entries || []); setLoadError(''); }
      else if (!r?.aborted) onToast?.(r?.error || 'Could not delete journal entry');
    } finally {
      if (mountedRef.current) setSaving(false);
    }
  };

  if (!sym) return null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Position Sizer */}
      <div>
        <h4 style={{ margin: '0 0 8px', fontSize: 'var(--text-sm)', display: 'flex', alignItems: 'center', gap: 6 }}>
          <Calculator size={14} /> Position sizing calculator
        </h4>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(95px, 1fr))', gap: 6, marginBottom: 8 }}>
          <label style={{ fontSize: '0.68rem', display: 'flex', flexDirection: 'column', gap: 2 }}>
            <span className="muted">Capital ({ccySym})</span>
            <input
              className="input"
              type="number"
              min="0"
              style={{ padding: '4px 6px', fontSize: '0.76rem' }}
              value={capital}
              onChange={(e) => {
                capitalDirtyRef.current = true;
                setCapital(e.target.value);
              }}
            />
          </label>
          <label style={{ fontSize: '0.68rem', display: 'flex', flexDirection: 'column', gap: 2 }}>
            <span className="muted">Risk %</span>
            <input className="input" type="number" min="0" max="100" step="0.25" style={{ padding: '4px 6px', fontSize: '0.76rem' }} value={riskPct} onChange={(e) => setRiskPct(e.target.value)} />
          </label>
          <label style={{ fontSize: '0.68rem', display: 'flex', flexDirection: 'column', gap: 2 }}>
            <span className="muted">Entry ({ccySym})</span>
            <input className="input" type="number" min="0" step="any" style={{ padding: '4px 6px', fontSize: '0.76rem' }} value={entry} onChange={(e) => setEntry(e.target.value)} />
          </label>
          <label style={{ fontSize: '0.68rem', display: 'flex', flexDirection: 'column', gap: 2 }}>
            <span className="muted">Stop-loss ({ccySym})</span>
            <input className="input" type="number" min="0" step="any" style={{ padding: '4px 6px', fontSize: '0.76rem' }} value={sl} onChange={(e) => setSl(e.target.value)} />
          </label>
          <label style={{ fontSize: '0.68rem', display: 'flex', flexDirection: 'column', gap: 2 }}>
            <span className="muted">Target ({ccySym})</span>
            <input className="input" type="number" min="0" step="any" style={{ padding: '4px 6px', fontSize: '0.76rem' }} value={target} onChange={(e) => setTarget(e.target.value)} />
          </label>
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, padding: '8px 10px', borderRadius: 8, background: 'var(--surface-subtle)', fontSize: 'var(--text-xs)' }}>
          <span className="num">
            Buy <strong className="privacy-sensitive">{shares}</strong> shares · Outlay <strong className="privacy-sensitive">{fmtAmt(outlay)}</strong> · Risk <strong className="privacy-sensitive">{fmtAmt(riskBudget)}</strong> · R:R <strong>{rr}:1</strong>
          </span>
          {shares > 0 && onAddAction && (
            <button
              type="button"
              className="btn btn-primary"
              style={{ padding: '3px 9px', fontSize: '0.7rem' }}
              onClick={() => {
                const entryNum = Number(entry);
                const toInr = (v) => (Number.isFinite(v) && v > 0 ? Number((showUsd ? v * safeFx : v).toFixed(2)) : null);
                onAddAction({
                  sym,
                  exch: stock.exch || (isUsHolding(stock) ? 'NASDAQ' : 'NSE'),
                  action: 'Buy',
                  qty: shares,
                  limitPrice: toInr(entryNum),
                  triggerPrice: null,
                  estProceeds: 0,
                  note: `Sized for ${riskPct}% risk (SL ${showUsd ? fmtUsd(Number(sl)) : fmtInrExact(Number(sl))}, R:R ${rr}:1)`,
                });
              }}
            >
              Queue {shares}
            </button>
          )}
        </div>
      </div>

      {/* Trade Journal */}
      <div>
        <h4 style={{ margin: '0 0 8px', fontSize: 'var(--text-sm)', display: 'flex', alignItems: 'center', gap: 6 }}>
          <BookOpen size={14} /> Investment thesis &amp; journal ({entries.length})
        </h4>
        <LoadErrorBanner error={loadError} onRetry={() => setRetrySeq((n) => n + 1)} retrying={loadingJournal} style={{ marginBottom: 8 }} />
        <form onSubmit={handleAddJournal} style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 8 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(110px, 100%), 1fr))', gap: 6 }}>
            <select className="select" aria-label="Journal entry type" style={{ padding: '4px 6px', fontSize: '0.74rem', height: 30, minHeight: 30 }} value={jForm.entryType} onChange={(e) => setJForm((f) => ({ ...f, entryType: e.target.value }))}>
              <option value="thesis">Thesis</option>
              <option value="invalidation">Invalidation</option>
              <option value="buy">Buy note</option>
              <option value="sell">Sell note</option>
              <option value="review">Review</option>
            </select>
            <select className="select" aria-label="Journal conviction level" style={{ padding: '4px 6px', fontSize: '0.74rem', height: 30, minHeight: 30 }} value={jForm.conviction} onChange={(e) => setJForm((f) => ({ ...f, conviction: e.target.value }))}>
              <option value="high">High conviction</option>
              <option value="med">Med conviction</option>
              <option value="low">Low conviction</option>
            </select>
            <input className="input" type="date" aria-label="Next review date" style={{ padding: '4px 6px', fontSize: '0.74rem' }} value={jForm.reviewDate} onChange={(e) => setJForm((f) => ({ ...f, reviewDate: e.target.value }))} title="Next review date" />
          </div>
          <input className="input" style={{ padding: '5px 8px', fontSize: '0.78rem' }} aria-label="Journal entry headline" placeholder="Headline (e.g. Why I own this stock)" value={jForm.title} onChange={(e) => setJForm((f) => ({ ...f, title: e.target.value }))} required />
          <textarea className="input" rows={2} style={{ padding: '5px 8px', fontSize: '0.76rem', resize: 'vertical' }} aria-label="Journal entry details" placeholder="Key drivers, moat, valuation, or what would make you exit..." value={jForm.body} onChange={(e) => setJForm((f) => ({ ...f, body: e.target.value }))} />
          <button type="submit" className="btn" disabled={saving} style={{ alignSelf: 'flex-start', padding: '4px 10px', fontSize: '0.74rem' }}>
            <Plus size={13} /> Save entry
          </button>
        </form>
        {entries.map((en) => {
          const entryPx = posNum(en.priceAtEntry);
          return (
          <div key={en.id} style={{ padding: '8px 10px', border: '1px solid var(--border)', borderRadius: 8, marginBottom: 6, fontSize: 'var(--text-xs)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <span className="pat-pill pat-neut" style={{ textTransform: 'capitalize', fontSize: '0.62rem' }}>{en.entryType}</span>
                <strong>{en.title}</strong>
              </span>
              <span className="muted num" style={{ fontSize: '0.66rem', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                {String(en.createdAt || '').slice(0, 10)}
                {entryPx != null && ` · ${showUsd ? fmtUsd(entryPx / safeFx) : fmtInrExact(entryPx)}`}
                <button type="button" className="btn btn-ghost" style={{ padding: 2 }} onClick={() => handleDelJournal(en.id)} disabled={saving} aria-label={`Delete journal entry ${en.title || ''}`} title="Delete journal entry"><Trash2 size={11} /></button>
              </span>
            </div>
            {en.body && <p style={{ margin: '4px 0 0', whiteSpace: 'pre-wrap', color: 'var(--ink-secondary)' }}>{en.body}</p>}
            {en.reviewDate && <div className="muted" style={{ fontSize: '0.66rem', marginTop: 3 }}>Review on: {en.reviewDate}</div>}
          </div>
          );
        })}
      </div>
    </div>
  );
}
