import React, { useEffect, useMemo, useRef, useState } from 'react';
import { FileBarChart2, Plus, Trash2 } from 'lucide-react';
import { apiDelete, apiGet, apiPost } from '../utils/api';
import { isUsHolding } from '../utils/format';
import { useBusyKeys } from '../hooks/useBusyKeys';
import LoadErrorBanner from './LoadErrorBanner';

const EMPTY_NOTE = { sym: '', market: '', quarter: 'Q3 FY27', resultDate: '', verdict: 'upcoming', revYoy: '', patYoy: '', notes: '' };

export default function EarningsTab({ portfolio, corporateActions, onSelectStock, onToast }) {
  const [notes, setNotes] = useState([]);
  const [form, setForm] = useState(EMPTY_NOTE);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [retrySeq, setRetrySeq] = useState(0);
  const { isBusy: isNoteBusy, runBusy: runNoteBusy } = useBusyKeys();
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    let alive = true;
    setLoading(true);
    setLoadError('');
    apiGet('/api/analytics/earnings', retrySeq > 0 ? { fresh: true } : undefined).then((r) => {
      if (!alive) return;
      if (r?.ok) setNotes(r.notes || []);
      else if (!r?.aborted) setLoadError(r?.error || 'Could not load earnings notes.');
      setLoading(false);
    });
    return () => { alive = false; mountedRef.current = false; };
  }, [retrySeq]);

  const upcomingFromCa = useMemo(() => {
    const caKeyOf = (x) => {
      const us = isUsHolding(x);
      const s = String(x?.sym || '').toUpperCase();
      return `${us ? 'US' : 'IN'}:${us ? s.replace(/\.US$/i, '') : s}`;
    };
    const hSet = new Set((portfolio?.holdings || []).filter((h) => h?.sym).map(caKeyOf));
    return (corporateActions?.items || []).filter(
      (c) => c?.sym && /earn|result|board/i.test(`${c.type} ${c.title}`) && hSet.has(caKeyOf(c))
    );
  }, [corporateActions, portfolio?.holdings]);

  const holdingMarketBySym = useMemo(() => {
    const map = new Map();
    for (const h of portfolio?.holdings || []) {
      if (!h?.sym) continue;
      const mkt = isUsHolding(h) ? 'US' : 'IN';
      const bare = String(h.sym).toUpperCase().replace(/\.US$/i, '');
      if (!map.has(bare)) map.set(bare, mkt);
      else if (map.get(bare) !== mkt) map.set(bare, 'BOTH');
    }
    return map;
  }, [portfolio?.holdings]);

  const resolveNoteMarket = (n) => {
    if (n?.market === 'US' || n?.market === 'IN') return n.market;
    const raw = String(n?.sym || '').toUpperCase();
    if (raw.endsWith('.US')) return 'US';
    const inferred = holdingMarketBySym.get(raw);
    return inferred === 'US' || inferred === 'IN' ? inferred : undefined;
  };

  const handleAdd = async (e) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      const inferred = resolveNoteMarket(form);
      const payload = { ...form, market: form.market || inferred || '' };
      const r = await apiPost('/api/analytics/earnings', payload);
      if (!mountedRef.current) return;
      if (r.ok) {
        setNotes(r.notes || []);
        setLoadError('');
        setForm(EMPTY_NOTE);
        onToast?.('Saved earnings entry');
      } else if (!r?.aborted) {
        onToast?.(r?.error || 'Could not save entry');
      }
    } finally {
      if (mountedRef.current) setSaving(false);
    }
  };

  const handleDelete = (id) => runNoteBusy(id, async () => {
    const r = await apiDelete(`/api/analytics/earnings?id=${encodeURIComponent(id)}`);
    if (!mountedRef.current) return;
    if (r.ok) { setNotes(r.notes || []); setLoadError(''); }
    else if (!r?.aborted) onToast?.(r?.error || 'Could not delete entry');
  });

  const pillCls = (v) => (v === 'beat' ? 'pat-bull' : v === 'miss' ? 'pat-bear' : 'pat-neut');

  return (
    <section className="sheet">
      <div className="sheet-head">
        <div>
          <h2 className="sheet-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <FileBarChart2 size={18} /> Earnings calendar &amp; post-results tracker
          </h2>
          <p className="sheet-desc">
            Track upcoming quarterly result dates from corporate actions and log beat/miss verdicts with YoY revenue &amp; PAT growth against your thesis.
          </p>
        </div>
      </div>

      <div className="sheet-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <LoadErrorBanner error={loadError} onRetry={() => setRetrySeq((n) => n + 1)} retrying={loading} />
        {upcomingFromCa.length > 0 && (
          <div style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 12 }}>
            <h3 style={{ fontSize: 'var(--text-sm)', margin: '0 0 8px' }}>Upcoming earnings from corporate actions ({upcomingFromCa.length})</h3>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {upcomingFromCa.map((c) => (
                <span key={c.id} className="pat-pill pat-neut" style={{ fontSize: '0.72rem' }}>
                  <button type="button" className="sym-link-btn" onClick={() => onSelectStock?.(c.sym, isUsHolding(c) ? 'US' : 'IN')}>{c.sym}</button> · {c.exDate || c.recordDate || 'TBA'}
                </span>
              ))}
            </div>
          </div>
        )}

        <form onSubmit={handleAdd} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 8, padding: 12, border: '1px solid var(--border)', borderRadius: 10 }}>
          <input className="input" aria-label="Earnings stock symbol" placeholder="Symbol" value={form.sym} onChange={(e) => setForm((f) => ({ ...f, sym: e.target.value.toUpperCase() }))} required />
          <select className="select" aria-label="Market" value={form.market} onChange={(e) => setForm((f) => ({ ...f, market: e.target.value }))}>
            <option value="">Market (Auto)</option>
            <option value="IN">India (IN)</option>
            <option value="US">US</option>
          </select>
          <input className="input" aria-label="Earnings quarter" placeholder="Quarter (Q3 FY27)" value={form.quarter} onChange={(e) => setForm((f) => ({ ...f, quarter: e.target.value }))} required />
          <input className="input" type="date" aria-label="Earnings result date" value={form.resultDate} onChange={(e) => setForm((f) => ({ ...f, resultDate: e.target.value }))} />
          <select className="select" aria-label="Earnings verdict" value={form.verdict} onChange={(e) => setForm((f) => ({ ...f, verdict: e.target.value }))}>
            <option value="upcoming">Upcoming</option>
            <option value="beat">Beat</option>
            <option value="inline">In-line</option>
            <option value="miss">Miss</option>
          </select>
          <input className="input" aria-label="Revenue YoY change" placeholder="Rev YoY (+18%)" value={form.revYoy} onChange={(e) => setForm((f) => ({ ...f, revYoy: e.target.value }))} />
          <input className="input" aria-label="PAT YoY change" placeholder="PAT YoY (+24%)" value={form.patYoy} onChange={(e) => setForm((f) => ({ ...f, patYoy: e.target.value }))} />
          <input className="input grid-span-2-wide" aria-label="Earnings takeaway or guidance" placeholder="Key takeaway / guidance" value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} />
          <button type="submit" className="btn btn-primary" disabled={saving}><Plus size={14} /> Log result</button>
        </form>

        {notes.length === 0 ? (
          <div className="empty-state">No earnings notes logged yet. Record a quarter above to track beat/miss history.</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Stock</th><th>Quarter</th><th>Date</th><th>Verdict</th><th className="r">Rev YoY</th><th className="r">PAT YoY</th><th>Notes</th><th className="r">Action</th></tr></thead>
              <tbody>
                {notes.map((n) => {
                  const noteMarket = resolveNoteMarket(n);
                  return (
                    <tr key={n.id}>
                      <td>
                        <button type="button" className="sym-link-btn" onClick={() => onSelectStock?.(n.sym, noteMarket)}>{n.sym}</button>
                        {noteMarket === 'US' && <span className="mkt-tag mkt-tag-us" style={{ marginLeft: 4, fontSize: '0.56rem' }}>US</span>}
                      </td>
                      <td>{n.quarter}</td>
                      <td className="num">{n.resultDate || '-'}</td>
                      <td><span className={`pat-pill ${pillCls(n.verdict)}`} style={{ textTransform: 'capitalize' }}>{n.verdict}</span></td>
                      <td className="r num">{n.revYoy || '-'}</td>
                      <td className="r num">{n.patYoy || '-'}</td>
                      <td style={{ fontSize: 'var(--text-xs)', maxWidth: 300 }}>{n.notes || '-'}</td>
                      <td className="r"><button type="button" className="btn btn-ghost" style={{ padding: 4 }} disabled={isNoteBusy(n.id)} aria-label={`Delete earnings note for ${n.sym}`} title="Delete earnings note" onClick={() => handleDelete(n.id)}><Trash2 size={13} /></button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
