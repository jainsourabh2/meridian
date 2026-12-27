import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Eye, EyeOff, RotateCcw, Search, SlidersHorizontal, X } from 'lucide-react';
import { useEscapeKey } from '../hooks/useEscapeKey';
import {
  FUNDAMENTAL_GROUPS,
  FUNDAMENTAL_INDICATORS,
  FUNDAMENTAL_PRESETS,
  TECHNICAL_GROUPS,
  TECHNICAL_INDICATORS,
  TECHNICAL_PRESETS,
  applyIndicatorPreset,
  toggleIndicatorHidden,
} from '../utils/indicatorCatalog';

/**
 * Reusable Fundamental / Technical indicator visibility control.
 * Supports two modes:
 *  - "popover" (default): compact button + dropdown dialog for tab toolbars and drawers
 *  - "inline": embedded panel for Profile settings
 */
export default function IndicatorCustomizer({
  kind = 'fundamental', // 'fundamental' | 'technical'
  hiddenIndicators = [],
  onChange,
  mode = 'popover',
  align = 'right',
  compact = false,
  label,
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [effectiveAlign, setEffectiveAlign] = useState(align);
  const wrapRef = useRef(null);

  const computeAlignment = () => {
    if (!wrapRef.current || typeof window === 'undefined') return align;
    const rect = wrapRef.current.getBoundingClientRect();
    const popW = Math.min(440, window.innerWidth - 28);
    const spaceLeft = rect.right - 14;
    const spaceRight = window.innerWidth - rect.left - 14;
    if (align === 'right' && spaceLeft < popW && spaceRight > spaceLeft) return 'left';
    if (align === 'left' && spaceRight < popW && spaceLeft > spaceRight) return 'right';
    return align;
  };

  const isFund = kind === 'fundamental';
  const catalog = isFund ? FUNDAMENTAL_INDICATORS : TECHNICAL_INDICATORS;
  const groups = isFund ? FUNDAMENTAL_GROUPS : TECHNICAL_GROUPS;
  const presets = isFund ? FUNDAMENTAL_PRESETS : TECHNICAL_PRESETS;
  const allIds = useMemo(() => catalog.map((i) => i.id), [catalog]);

  const hiddenSet = useMemo(
    () => new Set(Array.isArray(hiddenIndicators) ? hiddenIndicators : []),
    [hiddenIndicators]
  );

  const visibleCount = useMemo(
    () => catalog.reduce((acc, item) => acc + (hiddenSet.has(item.id) ? 0 : 1), 0),
    [catalog, hiddenSet]
  );
  const hiddenCount = catalog.length - visibleCount;

  useEscapeKey(() => setOpen(false), mode === 'popover' && open);

  useEffect(() => {
    if (mode !== 'popover' || !open) return undefined;
    setEffectiveAlign(computeAlignment());
    const onDocClick = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false);
    };
    const onResize = () => setEffectiveAlign(computeAlignment());
    document.addEventListener('mousedown', onDocClick);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      window.removeEventListener('resize', onResize);
    };
  }, [mode, open, align]);

  const groupedItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    return groups
      .map((grp) => ({
        group: grp,
        items: catalog.filter(
          (item) =>
            item.group === grp &&
            (!q ||
              item.label.toLowerCase().includes(q) ||
              item.shortLabel.toLowerCase().includes(q) ||
              item.id.toLowerCase().includes(q))
        ),
      }))
      .filter((g) => g.items.length > 0);
  }, [catalog, groups, query]);

  const handleToggle = (id) => {
    onChange?.(toggleIndicatorHidden(hiddenIndicators, id));
  };

  const handlePreset = (keepIds) => {
    onChange?.(applyIndicatorPreset(hiddenIndicators, kind, keepIds));
  };

  const isPresetActive = (keepIds) => {
    const keepSet = new Set(keepIds);
    return catalog.every((i) => keepSet.has(i.id) === !hiddenSet.has(i.id));
  };

  const body = (
    <div className="ind-panel-inner">
      <div className="ind-panel-head">
        <div>
          <strong style={{ fontSize: 'var(--text-sm)' }}>
            {isFund ? 'Fundamental indicators' : 'Technical indicators'}
          </strong>
          <div className="muted num" style={{ fontSize: '0.7rem' }}>
            Showing {visibleCount} of {catalog.length} · click any pill to keep or hide
          </div>
        </div>
        {mode === 'popover' && (
          <button
            type="button"
            className="btn btn-ghost"
            style={{ padding: 4 }}
            onClick={() => setOpen(false)}
            aria-label="Close indicator customizer"
          >
            <X size={14} />
          </button>
        )}
      </div>

      <div className="ind-preset-row">
        {presets.map((pr) => {
          const active = isPresetActive(pr.keep);
          return (
            <button
              key={pr.id}
              type="button"
              className={`ind-preset-btn ${active ? 'active' : ''}`}
              aria-pressed={active}
              onClick={() => handlePreset(pr.keep)}
            >
              {pr.label}
            </button>
          );
        })}
        {hiddenCount > 0 && (
          <button
            type="button"
            className="ind-preset-btn"
            onClick={() => handlePreset(allIds)}
            title="Show all indicators in this section"
          >
            <RotateCcw size={11} /> Reset
          </button>
        )}
      </div>

      <div className="ind-search-row">
        <div style={{ position: 'relative', flex: 1 }}>
          <Search size={12} className="muted" style={{ position: 'absolute', left: 8, top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }} />
          <input
            type="search"
            className="input"
            aria-label={`Filter ${isFund ? 'fundamental' : 'technical'} indicators`}
            placeholder={`Filter ${isFund ? 'fundamental' : 'technical'} indicators...`}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            style={{ width: '100%', paddingLeft: 26, height: 28, fontSize: '0.74rem' }}
          />
        </div>
        <button
          type="button"
          className="btn btn-ghost"
          style={{ padding: '3px 7px', fontSize: '0.7rem' }}
          onClick={() => handlePreset(allIds)}
        >
          Show all
        </button>
        <button
          type="button"
          className="btn btn-ghost"
          style={{ padding: '3px 7px', fontSize: '0.7rem' }}
          onClick={() => handlePreset([])}
        >
          Hide all
        </button>
      </div>

      <div className="ind-groups-scroll">
        {groupedItems.length === 0 ? (
          <div className="muted" style={{ fontSize: 'var(--text-xs)', padding: '10px 4px', textAlign: 'center' }}>
            No indicators match &ldquo;{query}&rdquo;.
          </div>
        ) : (
          groupedItems.map(({ group, items }) => (
            <div key={group} className="ind-group">
              <div className="ind-group-title">{group}</div>
              <div className="ind-pill-grid">
                {items.map((item) => {
                  const kept = !hiddenSet.has(item.id);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className={`ind-toggle-pill ${kept ? 'kept' : 'hidden'}`}
                      aria-pressed={kept}
                      title={kept ? `Click to hide ${item.label}` : `Click to show ${item.label}`}
                      onClick={() => handleToggle(item.id)}
                    >
                      {kept ? <Eye size={12} /> : <EyeOff size={12} />}
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );

  if (mode === 'inline') {
    return <div className="ind-inline-box">{body}</div>;
  }

  return (
    <div className="ind-customizer" ref={wrapRef}>
      <button
        type="button"
        className={`btn ind-trigger ${hiddenCount > 0 ? 'has-hidden' : ''}`}
        style={compact ? { padding: '3px 8px', fontSize: '0.7rem' } : undefined}
        aria-expanded={open}
        aria-haspopup="dialog"
        title={`Choose which ${isFund ? 'fundamental' : 'technical'} indicators to keep or hide`}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => {
            if (!v) setEffectiveAlign(computeAlignment());
            return !v;
          });
        }}
      >
        <SlidersHorizontal size={compact ? 11 : 13} />
        <span>{label || 'Indicators'}</span>
        <span className="ind-count-badge num">
          {visibleCount}/{catalog.length}
        </span>
      </button>

      {open && (
        <div
          className={`ind-popover ${effectiveAlign === 'left' ? 'ind-popover-left' : 'ind-popover-right'}`}
          role="dialog"
          aria-label={`Customize ${isFund ? 'fundamental' : 'technical'} indicators`}
          onClick={(e) => e.stopPropagation()}
        >
          {body}
        </div>
      )}
    </div>
  );
}
