import React, { useEffect, useId, useState } from 'react';
import { Search, X } from 'lucide-react';
import BrokerIcons from './BrokerIcons';
import { COLORS, MAX_ITEMS, isUs, stockCompareKey } from '../utils/compareBasics';

export default function ComparePickerBar({
  selected,
  selectedSyms,
  wrapRef,
  query,
  setQuery,
  open,
  setOpen,
  suggestions,
  addSym,
  removeSym,
  applyPreset,
  topByVal,
  topByGain,
  topByLoss,
  usList,
}) {
  const [activeIdx, setActiveIdx] = useState(0);
  const listId = useId();

  useEffect(() => {
    setActiveIdx(0);
  }, [query, suggestions.length, open]);

  const handleKeyDown = (e) => {
    if (e.key === 'Escape') {
      if (open) {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
      }
      return;
    }
    if (!open || !suggestions.length) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIdx((i) => (i + 1) % suggestions.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIdx((i) => (i - 1 + suggestions.length) % suggestions.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const pick = suggestions[activeIdx] || suggestions[0];
      if (pick) addSym(stockCompareKey(pick));
    }
  };

  return (
    <div className="cmp-picker-row">
      <div className="cmp-chips">
        {selected.map((st, idx) => {
          const sk = stockCompareKey(st);
          return (
            <span key={sk} className="cmp-chip">
              <span className="cmp-chip-dot" style={{ background: COLORS[idx % COLORS.length] }} />
              <strong>{st.sym}</strong>
              <span className="muted" style={{ fontSize: '0.68rem' }}>{st.exch}</span>
              <button type="button" className="cmp-chip-x" onClick={() => removeSym(sk)} aria-label={`Remove ${st.sym} (${st.exch})`}>
                <X size={12} />
              </button>
            </span>
          );
        })}

        {selectedSyms.length < MAX_ITEMS && (
          <div
            className="cmp-ac"
            ref={wrapRef}
            onBlur={(e) => {
              if (!wrapRef?.current?.contains(e.relatedTarget)) setOpen(false);
            }}
          >
            <div className="cmp-ac-box">
              <Search size={13} className="muted" />
              <input
                type="text"
                className="cmp-ac-input"
                role="combobox"
                aria-label="Add stock to compare"
                aria-autocomplete="list"
                aria-expanded={Boolean(open)}
                aria-controls={open ? listId : undefined}
                aria-activedescendant={open && suggestions.length > 0 ? `${listId}-opt-${activeIdx}` : undefined}
                placeholder={`Add stock (${selectedSyms.length}/${MAX_ITEMS})...`}
                value={query}
                onFocus={() => setOpen(true)}
                onKeyDown={handleKeyDown}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setOpen(true);
                }}
              />
            </div>
            {open && (
              <div id={listId} className="cmp-ac-menu" role="listbox" aria-label="Stocks available to compare">
                {suggestions.length === 0 ? (
                  <div className="psearch-empty">No matching stocks available.</div>
                ) : (
                  suggestions.map((u, idx) => {
                    const uk = stockCompareKey(u);
                    return (
                      <button
                        key={uk}
                        id={`${listId}-opt-${idx}`}
                        type="button"
                        role="option"
                        aria-selected={idx === activeIdx}
                        className={`cmp-ac-item ${idx === activeIdx ? 'active' : ''}`}
                        onMouseEnter={() => setActiveIdx(idx)}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => addSym(uk)}
                      >
                      <span className="sym-row-inline">
                        <BrokerIcons brokers={u.brokers} size={15} />
                        <strong>{u.sym}</strong>
                        <span className={`mkt-tag ${isUs(u) ? 'mkt-tag-us' : 'mkt-tag-in'}`}>{u.exch}</span>
                        {u.isIndexStock && (
                          <span className="pat-pill pat-neut" style={{ fontSize: '0.58rem', padding: '1px 5px' }}>
                            {isUs(u) ? (u.inNasdaq100 ? 'NDX' : 'SP500') : (u.inNifty50 ? 'N50' : 'N500')}
                          </span>
                        )}
                      </span>
                      <span className="muted" style={{ fontSize: '0.72rem' }}>
                        {u.sector || u.name}
                      </span>
                    </button>
                    );
                  })
                )}
              </div>
            )}
          </div>
        )}
      </div>

      <div className="cmp-presets">
        <span className="muted" style={{ fontSize: '0.7rem' }}>Quick compare:</span>
        {topByVal.length >= 2 && (
          <button type="button" className="chart-range-btn" title="Load your 3 largest holdings by current value" onClick={() => applyPreset(topByVal)}>Top 3 holdings</button>
        )}
        {topByGain.length >= 2 && (
          <button type="button" className="chart-range-btn" title="Load your 3 biggest unrealized gainers" onClick={() => applyPreset(topByGain)}>Top 3 gainers</button>
        )}
        {topByLoss.length >= 2 && (
          <button type="button" className="chart-range-btn" title="Load your 3 biggest unrealized losers" onClick={() => applyPreset(topByLoss)}>Top 3 losers</button>
        )}
        {usList.length >= 2 && (
          <button type="button" className="chart-range-btn" title="Load your top US holdings" onClick={() => applyPreset(usList)}>US stocks</button>
        )}
      </div>
    </div>
  );
}
