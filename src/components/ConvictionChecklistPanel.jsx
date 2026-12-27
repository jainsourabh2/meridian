import React, { useEffect, useRef, useState } from 'react';
import { CheckSquare, ChevronDown, ChevronUp, Save, Square, Trash2 } from 'lucide-react';
import { apiDelete, apiGet, apiPut } from '../utils/api';
import { computeChecklistVerdict, createBlankChecklistItems } from '../utils/checklistSpec';
import { isUsHolding } from '../utils/format';
import { useMountedRef } from '../hooks/useMountedRef';
import LoadErrorBanner from './LoadErrorBanner';

export default function ConvictionChecklistPanel({ stock, defaultExpanded = false, onToast, onSaved }) {
  const market = isUsHolding(stock) ? 'US' : 'IN';
  const rawSym = String(stock?.sym || '').trim().toUpperCase();
  const sym = market === 'US' ? rawSym.replace(/\.US$/i, '') : rawSym;

  const [expanded, setExpanded] = useState(defaultExpanded);
  const [items, setItems] = useState(() => createBlankChecklistItems());
  const [thesisNote, setThesisNote] = useState('');
  const [invalidation, setInvalidation] = useState('');
  const [savedAt, setSavedAt] = useState(null);
  const [saving, setSaving] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useState(Boolean(sym));
  const [loadError, setLoadError] = useState('');
  const [retrySeq, setRetrySeq] = useState(0);

  const mountedRef = useMountedRef();
  const keyRef = useRef(`${sym}:${market}`);

  useEffect(() => {
    const curKey = `${sym}:${market}`;
    keyRef.current = curKey;
    setItems(createBlankChecklistItems());
    setThesisNote('');
    setInvalidation('');
    setSavedAt(null);
    setLoaded(false);
    setLoadError('');
    if (!sym) {
      setLoading(false);
      return;
    }
    setLoading(true);
    let alive = true;
    apiGet(
      `/api/labs/checklists?sym=${encodeURIComponent(sym)}&market=${encodeURIComponent(market)}`,
      retrySeq > 0 ? { fresh: true } : undefined
    ).then((r) => {
      if (!alive || !mountedRef.current || keyRef.current !== curKey) return;
      setLoading(false);
      if (!r?.ok) {
        if (!r?.aborted) setLoadError(r?.error || 'Could not load saved checklist.');
        return;
      }
      const match = (r.checklists || []).find((c) => c.market === market)
        || (r.checklist && r.checklist.market === market ? r.checklist : null);
      if (match) {
        setItems(Array.isArray(match.items) && match.items.length ? match.items : createBlankChecklistItems());
        setThesisNote(match.thesisNote || '');
        setInvalidation(match.invalidation || '');
        setSavedAt(match.updatedAt || null);
      }
      setLoaded(true);
    });
    return () => { alive = false; };
  }, [sym, market, retrySeq, mountedRef]);

  const score = items.filter((i) => i.checked).length;
  const maxScore = items.length || 8;
  const verdict = computeChecklistVerdict(score, maxScore);
  const pct = Math.round((score / maxScore) * 100);
  const verdictCls = verdict === 'High Conviction' ? 'pat-bull' : verdict === 'Moderate' ? 'pat-neut' : 'pat-bear';

  const toggleItem = (id) => {
    setItems((prev) => prev.map((it) => (it.id === id ? { ...it, checked: !it.checked } : it)));
  };

  const handleSave = async () => {
    if (!sym || saving || !loaded) return;
    const reqSym = sym;
    const reqKey = `${reqSym}:${market}`;
    setSaving(true);
    try {
      const r = await apiPut('/api/labs/checklists', {
        sym: reqSym,
        market,
        items,
        thesisNote,
        invalidation,
      });
      if (!mountedRef.current || keyRef.current !== reqKey) return;
      if (r?.ok && r.checklist) {
        setSavedAt(r.checklist.updatedAt || new Date().toISOString());
        onToast?.(`Saved conviction checklist for ${reqSym} (${r.checklist.score}/${r.checklist.maxScore})`);
        onSaved?.(r.checklist);
      } else if (!r?.aborted) {
        onToast?.(r?.error || 'Could not save checklist');
      }
    } finally {
      if (mountedRef.current) setSaving(false);
    }
  };

  const handleClear = async () => {
    if (!sym || saving) return;
    const reqSym = sym;
    const reqKey = `${reqSym}:${market}`;
    setSaving(true);
    try {
      const r = await apiDelete(`/api/labs/checklists?sym=${encodeURIComponent(reqSym)}&market=${market}`);
      if (!mountedRef.current || keyRef.current !== reqKey) return;
      if (r?.ok) {
        setItems(createBlankChecklistItems());
        setThesisNote('');
        setInvalidation('');
        setSavedAt(null);
        onToast?.(`Cleared checklist for ${reqSym}`);
        onSaved?.(null);
      } else if (!r?.aborted) {
        onToast?.(r?.error || 'Could not clear checklist');
      }
    } finally {
      if (mountedRef.current) setSaving(false);
    }
  };

  return (
    <div className="adv-panel">
      <div className="adv-panel-head">
        <button
          type="button"
          className="adv-panel-toggle"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
        >
          <CheckSquare size={14} />
          <strong>Pre-Trade Conviction Checklist</strong>
          <span className={`pat-pill ${verdictCls}`} style={{ fontSize: '0.68rem' }}>
            {score}/{maxScore} · {verdict}
          </span>
          <span style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center' }}>
            {expanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
          </span>
        </button>
      </div>

      {expanded && (
        <div className="adv-panel-body">
          <LoadErrorBanner error={loadError} onRetry={() => setRetrySeq((n) => n + 1)} retrying={loading} style={{ marginBottom: 8 }} />
          <div className="chk-progress-wrap">
            <div className="chk-progress-bar">
              <div
                className="chk-progress-fill"
                style={{
                  width: `${pct}%`,
                  background: verdict === 'High Conviction' ? 'var(--profit)' : verdict === 'Moderate' ? 'var(--warn)' : 'var(--loss)',
                }}
              />
            </div>
            <span className="num muted" style={{ fontSize: 'var(--text-xs)' }}>
              {score}/{maxScore} checks ({pct}%)
            </span>
          </div>

          <div className="chk-list" role="group" aria-label="Conviction checklist items">
            {items.map((it) => (
              <button
                key={it.id}
                type="button"
                role="checkbox"
                aria-checked={Boolean(it.checked)}
                className={`chk-row ${it.checked ? 'checked' : ''}`}
                onClick={() => toggleItem(it.id)}
              >
                {it.checked ? <CheckSquare size={15} style={{ color: 'var(--profit)', flexShrink: 0 }} /> : <Square size={15} style={{ color: 'var(--ink-muted)', flexShrink: 0 }} />}
                <span>{it.label}</span>
              </button>
            ))}
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <label className="adv-field">
              <span>Core Buy / Hold Thesis</span>
              <textarea
                className="input"
                rows={2}
                placeholder="Why this business compounds over the next 2–3 years..."
                value={thesisNote}
                onChange={(e) => setThesisNote(e.target.value)}
              />
            </label>
            <label className="adv-field">
              <span>Thesis Invalidation Rule (When to Exit)</span>
              <input
                className="input"
                placeholder="e.g. Revenue growth drops below 12% for 2 quarters or close below 200-DMA"
                value={invalidation}
                onChange={(e) => setInvalidation(e.target.value)}
              />
            </label>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span className="muted" style={{ fontSize: 'var(--text-xs)' }}>
              {savedAt ? `Saved ${String(savedAt).slice(0, 10)}` : 'Unsaved draft'}
            </span>
            <div style={{ display: 'flex', gap: 6 }}>
              {savedAt && (
                <button type="button" className="btn btn-ghost" style={{ padding: '4px 8px', fontSize: 'var(--text-xs)' }} disabled={saving} onClick={handleClear}>
                  <Trash2 size={12} /> Clear
                </button>
              )}
              <button type="button" className="btn btn-primary" style={{ padding: '5px 11px', fontSize: 'var(--text-xs)' }} disabled={saving || !loaded} onClick={handleSave}>
                <Save size={12} /> {saving ? 'Saving...' : 'Save scorecard'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
