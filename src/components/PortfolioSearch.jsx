import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';
import BrokerIcons from './BrokerIcons';
import { dayMoveInfo, fmtInr, fmtPct, fmtPrice, fmtQty, fmtUsd, isUsHolding as isUs, resolveUsPositionUsd, signalClass } from '../utils/format';
import { optNum, safePositiveFx } from '../utils/safePrimitives';
import { hasActiveEscapeLayer } from '../hooks/useEscapeKey';

export default function PortfolioSearch({ holdings = [], usCurrency = 'USD', fxRate = 86, onSelect }) {
  const safeFx = safePositiveFx(fxRate, 86);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [activeIdx, setActiveIdx] = useState(0);
  const listId = useId();
  const wrapRef = useRef(null);
  const inputRef = useRef(null);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const words = q.split(/\s+/).filter(Boolean);
    const scored = [];
    for (const h of holdings) {
      const sym = (h.sym || '').toLowerCase();
      const name = (h.name || '').toLowerCase();
      const sector = (h.sector || '').toLowerCase();
      const exch = (h.exch || '').toLowerCase();
      const isin = (h.isin || '').toLowerCase();
      const brokers = (h.brokers || []).join(' ').toLowerCase();
      const hay = `${sym} ${name} ${sector} ${exch} ${isin} ${brokers}`;

      let rank = -1;
      if (sym === q) rank = 0;
      else if (sym.startsWith(q)) rank = 10;
      else if (name.startsWith(q)) rank = 20;
      else if (words.every((w) => hay.includes(w))) rank = 30;
      if (rank < 0) continue;
      scored.push({ rank, h });
    }
    scored.sort((a, b) => a.rank - b.rank || (b.h.cur || 0) - (a.h.cur || 0));
    return scored.slice(0, 10).map((s) => s.h);
  }, [holdings, query]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query]);

  useEffect(() => {
    const onDocClick = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e) => {
      const tag = (e.target?.tagName || '').toLowerCase();
      const inEditable = tag === 'input' || tag === 'textarea' || tag === 'select' || e.target?.isContentEditable;
      if (e.key === '/' && !inEditable && !e.metaKey && !e.ctrlKey && !e.altKey && !hasActiveEscapeLayer()) {
        e.preventDefault();
        inputRef.current?.focus();
        setOpen(true);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const pick = (sym, market) => {
    setOpen(false);
    setQuery('');
    inputRef.current?.blur();
    onSelect(sym, market);
  };

  const clampedIdx = results.length > 0 ? Math.min(activeIdx, results.length - 1) : -1;

  const handleKeyDown = (e) => {
    if (e.key === 'Escape') {
      setOpen(false);
      inputRef.current?.blur();
      return;
    }
    if (!open && query.trim()) setOpen(true);
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (results.length) setActiveIdx((i) => ((Math.min(i, results.length - 1)) + 1) % results.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (results.length) setActiveIdx((i) => (Math.min(i, results.length - 1) - 1 + results.length) % results.length);
    } else if (e.key === 'Enter' && clampedIdx >= 0) {
      e.preventDefault();
      const hit = results[clampedIdx];
      pick(hit.sym, isUs(hit) ? 'US' : 'IN');
    }
  };

  const showDropdown = open && query.trim().length > 0;

  return (
    <div className="psearch" ref={wrapRef}>
      <div className={`psearch-box ${open ? 'focused' : ''}`}>
        <Search size={14} className="psearch-icon" aria-hidden="true" />
        <input
          ref={inputRef}
          type="text"
          className="psearch-input"
          placeholder={`Search ${holdings.length} holdings (symbol, name, sector)...`}
          value={query}
          aria-label="Search stocks in portfolio"
          aria-expanded={showDropdown && results.length > 0}
          aria-autocomplete="list"
          aria-controls={showDropdown && results.length > 0 ? listId : undefined}
          aria-activedescendant={showDropdown && results.length > 0 && clampedIdx >= 0 ? `${listId}-opt-${clampedIdx}` : undefined}
          role="combobox"
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          onKeyDown={handleKeyDown}
        />
        {query ? (
          <button
            type="button"
            className="psearch-clear"
            aria-label="Clear search"
            onClick={() => {
              setQuery('');
              inputRef.current?.focus();
            }}
          >
            <X size={13} />
          </button>
        ) : (
          <kbd className="psearch-kbd" aria-hidden="true">
            /
          </kbd>
        )}
      </div>

      {showDropdown && results.length === 0 && (
        <div className="psearch-menu">
          <div className="psearch-empty" role="status">
            No stock in your portfolio matches <strong>“{query.trim()}”</strong>.
          </div>
        </div>
      )}
      {showDropdown && results.length > 0 && (
        <div id={listId} className="psearch-menu" role="listbox" aria-label="Matching portfolio holdings">
          {results.map((h, idx) => {
              const us = isUs(h);
              const showUsd = us && usCurrency === 'USD';
              const usPos = showUsd ? resolveUsPositionUsd(h, safeFx) : null;
              const ltpN = optNum(h.ltp);
              const ltpDisp = ltpN == null
                ? '-'
                : showUsd
                ? fmtUsd(usPos.ltpUsd)
                : fmtPrice(ltpN);
              const dm = dayMoveInfo(h, showUsd, safeFx);
              const pnlVal = optNum(showUsd ? usPos.pnlUsd : h.pnl);
              const pnlPctVal = showUsd ? usPos.pnlPctUsd : h.pnlPct;
              const pnlDisp = pnlVal == null
                ? '-'
                : showUsd
                ? fmtUsd(pnlVal, true)
                : fmtInr(pnlVal, true);
              return (
                <button
                  key={`${h.market}:${h.sym}`}
                  id={`${listId}-opt-${idx}`}
                  type="button"
                  role="option"
                  aria-selected={idx === clampedIdx}
                  className={`psearch-item ${idx === clampedIdx ? 'active' : ''}`}
                  onMouseEnter={() => setActiveIdx(idx)}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => pick(h.sym, us ? 'US' : 'IN')}
                >
                  <span className="psearch-item-left" style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
                    <span className="psearch-item-title" style={{ display: 'flex' }}>
                      <BrokerIcons brokers={h.brokers} size={16} />
                      <strong>{h.sym}</strong>
                      <span className={`mkt-tag ${us ? 'mkt-tag-us' : 'mkt-tag-in'}`}>{h.exch}</span>
                      {h.signal && (
                        <span className={`sig-pill ${signalClass(h.signal)}`} style={{ fontSize: '0.65rem', padding: '1px 6px' }}>
                          {h.signal}
                        </span>
                      )}
                    </span>
                    <span className="psearch-item-sub" style={{ display: 'block' }}>
                      {h.name !== h.sym ? `${h.name} · ` : ''}{h.sector} · <span className="privacy-sensitive">{fmtQty(h.qty)} sh</span>
                    </span>
                  </span>
                  <span className="psearch-item-right num" style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end' }}>
                    <span style={{ display: 'block', fontWeight: 600 }}>{ltpDisp}</span>
                    {dm && (
                      <span className={dm.cls} style={{ display: 'block', fontSize: '0.7rem', whiteSpace: 'nowrap' }}>
                        {dm.text}
                      </span>
                    )}
                    <span className={pnlVal == null ? 'muted' : pnlVal >= 0 ? 'pos' : 'neg'} style={{ display: 'block', fontSize: '0.68rem', whiteSpace: 'nowrap' }}>
                      P&amp;L <span className="privacy-sensitive">{pnlDisp}</span> ({fmtPct(pnlPctVal)})
                    </span>
                  </span>
                </button>
              );
            })}
        </div>
      )}
    </div>
  );
}
