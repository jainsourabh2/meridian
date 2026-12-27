import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Plus, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react';
import { apiDelete, apiGet, apiPost } from '../utils/api';
import { fmtPct, fmtPrice, fmtUsd, isUsHolding } from '../utils/format';
import { safePositiveFx } from '../utils/planningMath';
import { useBusyKeys } from '../hooks/useBusyKeys';
import LoadErrorBanner from './LoadErrorBanner';

const EMPTY_FORM = { sym: '', market: 'IN', mode: 'pct', param: '10', peakPrice: '', note: '' };

export default function TrailingStopsPanel({
  holdings = [],
  usCurrency = 'USD',
  fxRate = 86,
  refreshKey = 0,
  onSelectStock,
  onToast,
}) {
  const [stops, setStops] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const { isBusy: isStopBusy, runBusy: runStopBusy } = useBusyKeys();
  const reqIdRef = useRef(0);
  const mountedRef = useRef(true);
  const safeFx = safePositiveFx(fxRate, 86);
  const fp = (s, val) => {
    const n = Number(val);
    if (!Number.isFinite(n) || n <= 0) return '-';
    return s.market === 'US' && usCurrency === 'USD' ? fmtUsd(n / safeFx) : fmtPrice(n);
  };

  const load = useCallback(async (fresh = false) => {
    const id = ++reqIdRef.current;
    setLoading(true);
    setLoadError('');
    try {
      const r = await apiGet('/api/analytics/trailing-stops', fresh ? { fresh: true } : undefined);
      if (reqIdRef.current !== id) return;
      if (r?.ok) setStops(r.trailingStops || []);
      else if (!r?.aborted) setLoadError(r?.error || 'Could not load trailing stops.');
    } finally {
      if (reqIdRef.current === id) setLoading(false);
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    load();
    return () => { reqIdRef.current += 1; mountedRef.current = false; };
  }, [load, refreshKey]);

  const hasUsSuffix = /\.US$/i.test(String(form.sym || '').trim());
  const isFormUs = form.market === 'US' || hasUsSuffix;
  const formUsesUsd = isFormUs && usCurrency === 'USD';

  const handleSave = async (e) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      const rawSym = String(form.sym || '').trim().toUpperCase();
      const effectiveMarket = /\.US$/i.test(rawSym) ? 'US' : form.market;
      const cleanSym = effectiveMarket === 'US' ? rawSym.replace(/\.US$/i, '') : rawSym;
      const payload = { ...form, sym: cleanSym, market: effectiveMarket };
      if (effectiveMarket === 'US' && usCurrency === 'USD' && payload.peakPrice !== '' && payload.peakPrice != null) {
        const pk = Number(payload.peakPrice);
        if (Number.isFinite(pk) && pk > 0) {
          payload.peakPrice = Number((pk * safeFx).toFixed(2));
        }
      }
      const r = await apiPost('/api/analytics/trailing-stops', payload);
      if (!mountedRef.current) return;
      if (r.ok) {
        setStops(r.trailingStops || []);
        setLoadError('');
        setForm(EMPTY_FORM);
        onToast?.('Dynamic trailing stop saved');
      } else if (!r?.aborted) {
        onToast?.(r?.error || 'Could not save trailing stop');
      }
    } finally {
      if (mountedRef.current) setSaving(false);
    }
  };

  const handleDelete = (id) => runStopBusy(id, async () => {
    const r = await apiDelete(`/api/analytics/trailing-stops?id=${encodeURIComponent(id)}`);
    if (!mountedRef.current) return;
    if (r.ok) {
      setStops(r.trailingStops || []);
      setLoadError('');
      onToast?.('Removed trailing stop');
    } else if (!r?.aborted) {
      onToast?.(r?.error || 'Could not remove trailing stop');
    }
  });

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 18, paddingTop: 16, borderTop: '1px solid var(--border)' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        <div>
          <h3 style={{ margin: 0, fontSize: 'var(--text-sm)', display: 'flex', alignItems: 'center', gap: 6 }}>
            <ShieldCheck size={16} /> Dynamic Trailing Stop-Loss Tracker ({stops.length})
          </h3>
          <p className="muted" style={{ margin: '2px 0 0', fontSize: 'var(--text-xs)' }}>
            Automatically tracks each stock&apos;s high-water peak price and ratchets your trailing stop up by Peak − X% or Peak − N×ATR.
          </p>
        </div>
        <button type="button" className="btn" onClick={() => load(true)} disabled={loading}>
          <RefreshCw size={13} /> Sync peaks
        </button>
      </div>

      <LoadErrorBanner error={loadError} onRetry={() => load(true)} retrying={loading} />

      <form onSubmit={handleSave} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(126px, 1fr))', gap: 8, padding: 12, border: '1px solid var(--border)', borderRadius: 10 }}>
        <div>
          <input
            className="input"
            list="trailing-stop-syms"
            aria-label="Trailing stop symbol"
            placeholder="Symbol (e.g. RELIANCE)"
            value={form.sym}
            onChange={(e) => {
              const sym = e.target.value.toUpperCase();
              const trimmed = sym.trim();
              const suffixedUs = /\.US$/i.test(trimmed);
              const bare = suffixedUs ? trimmed.replace(/\.US$/i, '') : trimmed;
              const hasIn = !suffixedUs && holdings.some((h) => h?.sym === bare && !isUsHolding(h));
              const hasUs = holdings.some((h) => String(h?.sym || '').toUpperCase().replace(/\.US$/i, '') === bare && isUsHolding(h));
              setForm((f) => ({
                ...f,
                sym,
                market: suffixedUs ? 'US' : (hasUs && !hasIn ? 'US' : hasIn && !hasUs ? 'IN' : f.market),
              }));
            }}
            required
            style={{ width: '100%' }}
          />
          <datalist id="trailing-stop-syms">
            {holdings.slice(0, 120).map((h) => <option key={`${isUsHolding(h) ? 'US' : 'IN'}:${h.sym}`} value={h.sym}>{h.name} ({isUsHolding(h) ? 'US' : 'IN'})</option>)}
          </datalist>
        </div>
        <select
          className="select"
          aria-label="Trailing stop market"
          value={form.market}
          onChange={(e) => setForm((f) => ({ ...f, market: e.target.value }))}
        >
          <option value="IN">IN (₹)</option>
          <option value="US">US ($)</option>
        </select>
        <select className="select" aria-label="Trailing stop mode" value={form.mode} onChange={(e) => setForm((f) => ({ ...f, mode: e.target.value, param: e.target.value === 'atr' ? '2' : '10' }))}>
          <option value="pct">Trail by % below peak</option>
          <option value="atr">Trail by N × ATR(14)</option>
        </select>
        <input
          className="input"
          type="number"
          step="any"
          aria-label={form.mode === 'atr' ? 'ATR multiplier' : 'Trail percentage'}
          min={form.mode === 'atr' ? '0.5' : '1'}
          max={form.mode === 'atr' ? '8' : '50'}
          placeholder={form.mode === 'atr' ? 'ATR mult (e.g. 2)' : 'Trail % (e.g. 10)'}
          value={form.param}
          onChange={(e) => setForm((f) => ({ ...f, param: e.target.value }))}
          required
        />
        <input
          className="input"
          type="number"
          step="any"
          min="0"
          aria-label="Optional peak price override"
          placeholder={formUsesUsd ? 'Peak override ($ USD, opt.)' : 'Peak override (₹ INR, opt.)'}
          value={form.peakPrice}
          onChange={(e) => setForm((f) => ({ ...f, peakPrice: e.target.value }))}
        />
        <input
          className="input"
          aria-label="Trailing stop note"
          placeholder="Note (optional)"
          value={form.note}
          onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))}
        />
        <button type="submit" className="btn btn-primary" disabled={saving}><Plus size={14} /> Track stop</button>
      </form>

      {stops.length === 0 ? (
        <div className="empty-state">No trailing stops configured yet. Add any holding above to lock in gains automatically as price makes new highs.</div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Stock</th>
                <th>Rule</th>
                <th className="r">LTP</th>
                <th className="r">High-Water Peak</th>
                <th className="r">Dynamic Stop</th>
                <th className="r">Buffer</th>
                <th>Status</th>
                <th className="r">Action</th>
              </tr>
            </thead>
            <tbody>
              {stops.map((s) => (
                <tr key={s.id}>
                  <td>
                    <button type="button" className="sym-link-btn" onClick={() => onSelectStock?.(s.sym, s.market)}>{s.sym}</button>
                    {s.market === 'US' && <span className="mkt-tag mkt-tag-us" style={{ marginLeft: 5, fontSize: '0.56rem' }}>US</span>}
                    {s.note && <div className="muted" style={{ fontSize: '0.68rem' }}>{s.note}</div>}
                  </td>
                  <td className="num" style={{ fontSize: 'var(--text-xs)' }}>
                    {s.mode === 'atr'
                      ? `${s.param}× ATR${s.atr ? ` (${fp(s, s.atr)})` : (s.effectiveMode === 'pct' ? ' (10% fallback)' : '')}`
                      : `${s.param}% trail`}
                  </td>
                  <td className="r num"><strong>{fp(s, s.ltp)}</strong></td>
                  <td className="r num">
                    <div>{fp(s, s.peakPrice)}</div>
                    {s.peakDate && <div className="muted" style={{ fontSize: '0.66rem' }}>{s.peakDate}</div>}
                  </td>
                  <td className="r num"><strong>{fp(s, s.stopLevel)}</strong></td>
                  <td className={`r num ${s.distPct == null ? 'muted' : s.distPct <= 0 ? 'neg' : s.distPct <= 3 ? 'warn-text' : 'pos'}`}>
                    {s.distPct != null ? fmtPct(s.distPct, true, 1) : '-'}
                  </td>
                  <td>
                    {s.status === 'paused' ? (
                      <span className="pat-pill pat-neut">Paused</span>
                    ) : s.status === 'triggered' ? (
                      <span className="pat-pill pat-bear">Triggered</span>
                    ) : s.status === 'near' ? (
                      <span className="pat-pill pat-neut">Near Stop</span>
                    ) : (
                      <span className="pat-pill pat-bull">Protecting</span>
                    )}
                  </td>
                  <td className="r">
                    <button type="button" className="btn btn-ghost" style={{ padding: 4 }} disabled={isStopBusy(s.id)} onClick={() => handleDelete(s.id)} title="Delete trailing stop" aria-label={`Delete trailing stop for ${s.sym}`}>
                      <Trash2 size={13} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
