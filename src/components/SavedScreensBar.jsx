import React, { useEffect, useRef, useState } from 'react';
import { Filter, Plus, X } from 'lucide-react';
import { apiDelete, apiGet, apiPost } from '../utils/api';
import { useBusyKeys } from '../hooks/useBusyKeys';
import LoadErrorBanner from './LoadErrorBanner';

const PRESET_SCREENS = [
  { id: 'pre_qd', name: 'Quality dip', config: { minScore: 70, maxRsi: 45 } },
  { id: 'pre_os', name: 'Oversold (RSI < 35)', config: { maxRsi: 35 } },
  { id: 'pre_sb', name: 'Strong Buy (74+)', config: { minScore: 74 } },
  { id: 'pre_bull', name: 'Bullish pattern', config: { bullPattern: true } },
];

export default function SavedScreensBar({ kind = 'screen', activeId, onApply, onToast }) {
  const [views, setViews] = useState([]);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [minScore, setMinScore] = useState('');
  const [maxRsi, setMaxRsi] = useState('');
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [retrySeq, setRetrySeq] = useState(0);
  const { isBusy: isDeleting, runBusy: runDeleteBusy } = useBusyKeys();
  const mountedRef = useRef(true);
  const kindRef = useRef(kind);
  kindRef.current = kind;

  useEffect(() => {
    mountedRef.current = true;
    let alive = true;
    setLoading(true);
    setLoadError('');
    apiGet(`/api/analytics/saved-views?kind=${encodeURIComponent(kind)}`, retrySeq > 0 ? { fresh: true } : undefined).then((r) => {
      if (!alive) return;
      if (r?.ok) setViews(r.views || []);
      else if (!r?.aborted) setLoadError(r?.error || `Could not load saved ${kind === 'watchlist' ? 'lists' : 'screens'}.`);
      setLoading(false);
    });
    return () => { alive = false; mountedRef.current = false; };
  }, [kind, retrySeq]);

  const handleSave = async (e) => {
    e.preventDefault();
    if (saving) return;
    const reqKind = kind;
    setSaving(true);
    try {
      const config = reqKind === 'watchlist'
        ? { syms: [] }
        : {
            minScore: minScore !== '' && Number.isFinite(Number(minScore)) ? Number(minScore) : null,
            maxRsi: maxRsi !== '' && Number.isFinite(Number(maxRsi)) ? Number(maxRsi) : null,
          };
      const r = await apiPost('/api/analytics/saved-views', { kind: reqKind, name, config });
      if (!mountedRef.current || kindRef.current !== reqKind) return;
      if (r.ok) {
        setViews(r.views || []);
        setLoadError('');
        setName('');
        setMinScore('');
        setMaxRsi('');
        setAdding(false);
        onToast?.(`Saved ${reqKind} "${name.trim()}"`);
      } else if (!r?.aborted) {
        onToast?.(r?.error || `Could not save ${reqKind}`);
      }
    } finally {
      if (mountedRef.current) setSaving(false);
    }
  };

  const handleDelete = (id) => runDeleteBusy(id, async () => {
    const reqKind = kind;
    const r = await apiDelete(`/api/analytics/saved-views?id=${encodeURIComponent(id)}&kind=${encodeURIComponent(reqKind)}`);
    if (!mountedRef.current || kindRef.current !== reqKind) return;
    if (r.ok) {
      setViews(r.views || []);
      setLoadError('');
      if (activeId === id) onApply?.(null);
    } else if (!r?.aborted) {
      onToast?.(r?.error || `Could not delete ${reqKind}`);
    }
  });

  const allItems = kind === 'screen' ? [...PRESET_SCREENS, ...views] : views;

  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', marginBottom: 8 }}>
      <LoadErrorBanner error={loadError} onRetry={() => setRetrySeq((n) => n + 1)} retrying={loading} style={{ width: '100%' }} />
      <span className="muted" style={{ fontSize: '0.7rem', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
        <Filter size={11} /> {kind === 'watchlist' ? 'Lists:' : 'Screens:'}
      </span>
      <button type="button" className={`btn ${!activeId ? 'btn-primary' : ''}`} aria-pressed={!activeId} style={{ padding: '2px 8px', fontSize: '0.7rem' }} onClick={() => onApply?.(null)}>
        All
      </button>
      {allItems.map((v) => (
        <span key={v.id} style={{ display: 'inline-flex', alignItems: 'center' }}>
          <button
            type="button"
            className={`btn ${activeId === v.id ? 'btn-primary' : ''}`}
            aria-pressed={activeId === v.id}
            style={{ padding: '2px 8px', fontSize: '0.7rem', borderRadius: String(v.id || '').startsWith('sv_') ? '6px 0 0 6px' : 6 }}
            onClick={() => onApply?.(v)}
          >
            {v.name}
          </button>
          {String(v.id || '').startsWith('sv_') && (
            <button
              type="button"
              className="btn"
              style={{ padding: '2px 4px', fontSize: '0.7rem', borderRadius: '0 6px 6px 0', borderLeft: 0 }}
              disabled={isDeleting(v.id) || saving}
              onClick={() => handleDelete(v.id)}
              title={`Delete ${v.name}`}
              aria-label={`Delete ${v.name}`}
            >
              <X size={10} />
            </button>
          )}
        </span>
      ))}
      {adding ? (
        <form onSubmit={handleSave} style={{ display: 'inline-flex', gap: 4, alignItems: 'center', flexWrap: 'wrap' }}>
          <input className="input" aria-label={kind === 'watchlist' ? 'Watchlist name' : 'Saved screen name'} placeholder={kind === 'watchlist' ? 'List name' : 'Screen name'} value={name} onChange={(e) => setName(e.target.value)} style={{ width: 132, padding: '2px 6px', fontSize: '0.7rem' }} required />
          {kind === 'screen' && (
            <>
              <input className="input" type="number" min="0" max="100" aria-label="Minimum score" placeholder="Min score" value={minScore} onChange={(e) => setMinScore(e.target.value)} style={{ width: 92, padding: '2px 6px', fontSize: '0.7rem' }} />
              <input className="input" type="number" min="0" max="100" aria-label="Maximum RSI" placeholder="Max RSI" value={maxRsi} onChange={(e) => setMaxRsi(e.target.value)} style={{ width: 88, padding: '2px 6px', fontSize: '0.7rem' }} />
            </>
          )}
          <button type="submit" className="btn btn-primary" disabled={saving} style={{ padding: '2px 7px', fontSize: '0.7rem' }}>Save</button>
          <button type="button" className="btn btn-ghost" style={{ padding: '2px 5px', fontSize: '0.7rem' }} onClick={() => setAdding(false)} aria-label="Cancel new screen"><X size={11} /></button>
        </form>
      ) : (
        <button type="button" className="btn btn-ghost" style={{ padding: '2px 6px', fontSize: '0.7rem' }} onClick={() => setAdding(true)}>
          <Plus size={11} /> New
        </button>
      )}
    </div>
  );
}
