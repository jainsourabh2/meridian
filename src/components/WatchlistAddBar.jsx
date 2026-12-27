import React, { useEffect, useId, useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import { apiGet } from '../utils/api';
import { isUsExchange } from '../utils/format';
import { safePositiveFx } from '../utils/safePrimitives';

export default function WatchlistAddBar({ onAddSymbols, usCurrency = 'USD', fxRate = 86 }) {
  const safeFx = safePositiveFx(fxRate, 86);
  const [symInput, setSymInput] = useState('');
  const [exch, setExch] = useState('NSE');
  const [targetBuy, setTargetBuy] = useState('');
  const [note, setNote] = useState('');
  const [suggestions, setSuggestions] = useState([]);
  const [showSug, setShowSug] = useState(false);
  const [activeIdx, setActiveIdx] = useState(0);
  const [selectedExact, setSelectedExact] = useState(null);
  const [manualExch, setManualExch] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const listId = useId();
  const acTimer = useRef(null);
  const blurTimer = useRef(null);
  const searchReqRef = useRef(0);
  const submittingRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      searchReqRef.current += 1;
      clearTimeout(acTimer.current);
      clearTimeout(blurTimer.current);
    };
  }, []);

  useEffect(() => {
    const q = symInput.trim();
    const reqId = ++searchReqRef.current;
    if (!q || q.includes(',') || (selectedExact && selectedExact.sym === q.toUpperCase())) {
      setSuggestions([]);
      setShowSug(false);
      return undefined;
    }
    if (acTimer.current) clearTimeout(acTimer.current);
    acTimer.current = setTimeout(async () => {
      try {
        const res = await apiGet(`/api/instruments/search?q=${encodeURIComponent(q)}&limit=8&includeUs=1`);
        const list = Array.isArray(res) ? res : Array.isArray(res?.items) ? res.items : [];
        if (searchReqRef.current !== reqId) return;
        if (res?.ok !== false) {
          setSuggestions(list);
          setActiveIdx(0);
          setShowSug(list.length > 0);
        }
      } catch {
        if (searchReqRef.current === reqId) setSuggestions([]);
      }
    }, 90);
    return () => clearTimeout(acTimer.current);
  }, [symInput, selectedExact]);

  const pickSuggestion = (item) => {
    setSymInput(item.sym);
    setExch(item.exch || 'NSE');
    setSelectedExact(item);
    setManualExch(false);
    setSuggestions([]);
    setShowSug(false);
  };

  const targetInUsd = isUsExchange(exch) && usCurrency === 'USD';

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submittingRef.current) return;
    const trimmed = symInput.trim();
    if (!trimmed) return;
    const upperQ = trimmed.toUpperCase();
    const isCompanyQuery = trimmed.includes(' ') || !/^[A-Z0-9.&_-]+$/.test(upperQ);
    const displayedInUsd = isUsExchange(exch) && usCurrency === 'USD';
    const curIsUs = isUsExchange(exch);
    const resolveFromList = (list) => {
      const exacts = list.filter((it) => it?.sym && it.sym.toUpperCase() === upperQ);
      if (exacts.length) {
        const exactExch = exacts.find((it) => String(it.exch || '').toUpperCase() === exch.toUpperCase());
        if (exactExch) return { sym: exactExch.sym, exch: exactExch.exch || exch };
        const sameMkt = exacts.find((it) => isUsExchange(it.exch) === curIsUs);
        if (sameMkt) return { sym: sameMkt.sym, exch: manualExch ? exch : (sameMkt.exch || exch) };
        if (manualExch) return { sym: upperQ, exch };
        return { sym: exacts[0].sym, exch: exacts[0].exch || exch };
      }
      if (isCompanyQuery) {
        const best = list[activeIdx] || list[0];
        if (best?.sym) return { sym: best.sym, exch: best.exch || exch };
      }
      return null;
    };
    const cleanBare = () => upperQ.replace(/[^A-Z0-9.&_-]/g, '').replace(/^[^A-Z0-9]+/, '');

    submittingRef.current = true;
    setSubmitting(true);
    setShowSug(false);
    try {
      let syms = [];
      let chosenExch = exch;

      if (trimmed.includes(',')) {
        syms = trimmed
          .split(/[,\s]+/)
          .map((s) => s.trim().toUpperCase().replace(/[^A-Z0-9.&_-]/g, '').replace(/^[^A-Z0-9]+/, ''))
          .filter(Boolean);
      } else if (selectedExact && selectedExact.sym === upperQ) {
        syms = [selectedExact.sym];
        chosenExch = manualExch ? exch : (selectedExact.exch || chosenExch);
      } else if (isCompanyQuery || suggestions.length > 0) {
        const hit = resolveFromList(suggestions);
        if (hit) {
          syms = [hit.sym];
          chosenExch = hit.exch;
        } else {
          try {
            const res = await apiGet(`/api/instruments/search?q=${encodeURIComponent(trimmed)}&limit=8&includeUs=1`);
        if (res?.aborted) return;
            const list = Array.isArray(res) ? res : Array.isArray(res?.items) ? res.items : [];
            const remoteHit = res?.ok !== false ? resolveFromList(list) : null;
            if (remoteHit) {
              syms = [remoteHit.sym];
              chosenExch = remoteHit.exch;
            } else {
              syms = [cleanBare()];
            }
          } catch {
            syms = [cleanBare()];
          }
        }
      } else {
        syms = [cleanBare()];
      }

      if (!mountedRef.current || !syms.length || !syms[0]) return;
      const tbNum = targetBuy !== '' ? Number(targetBuy) : NaN;
      // Convert using the currency displayed in the input placeholder at submission time
      const safeTargetBuy = Number.isFinite(tbNum) && tbNum > 0
        ? Number((displayedInUsd ? tbNum * safeFx : tbNum).toFixed(2))
        : null;
      const ok = await onAddSymbols(syms, chosenExch, safeTargetBuy, note.trim());
      if (!mountedRef.current) return;
      if (ok !== false) {
        setSymInput('');
        setSelectedExact(null);
        setManualExch(false);
        setSuggestions([]);
        setTargetBuy('');
        setNote('');
      }
    } finally {
      submittingRef.current = false;
      if (mountedRef.current) setSubmitting(false);
    }
  };

  const handleKeyDown = (e) => {
    if (!showSug || !suggestions.length) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIdx((i) => (i + 1) % suggestions.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIdx((i) => (i - 1 + suggestions.length) % suggestions.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      pickSuggestion(suggestions[activeIdx] || suggestions[0]);
    } else if (e.key === 'Escape') {
      setShowSug(false);
    }
  };

  return (
    <form className="toolbar" onSubmit={handleSubmit}>
      <div className="toolbar-group" style={{ flex: 1 }}>
        <div className="ac-wrap">
          <input
            type="text"
            className="input"
            placeholder="Type India or US company/ticker (e.g. Infosys, NVDA)"
            value={symInput}
            autoComplete="off"
            role="combobox"
            aria-label="Search India or US company or ticker to add to watchlist"
            aria-autocomplete="list"
            aria-expanded={Boolean(showSug && suggestions.length > 0)}
            aria-controls={showSug && suggestions.length > 0 ? listId : undefined}
            aria-activedescendant={showSug && suggestions.length > 0 ? `${listId}-opt-${activeIdx}` : undefined}
            onChange={(e) => {
              setSymInput(e.target.value);
              setSelectedExact(null);
              if (!e.target.value.trim()) setManualExch(false);
            }}
            onFocus={() => {
              if (suggestions.length) setShowSug(true);
            }}
            onBlur={() => {
              clearTimeout(blurTimer.current);
              blurTimer.current = setTimeout(() => setShowSug(false), 140);
            }}
            onKeyDown={handleKeyDown}
            required
          />
          {showSug && suggestions.length > 0 && (
            <div id={listId} className="ac-list" role="listbox" aria-label="Matching stocks">
              {suggestions.map((item, idx) => (
                <button
                  key={`${item.exch}-${item.sym}-${item.token}`}
                  id={`${listId}-opt-${idx}`}
                  type="button"
                  role="option"
                  aria-selected={idx === activeIdx}
                  className={`ac-item ${idx === activeIdx ? 'active' : ''}`}
                  onMouseDown={(e) => {
                    e.preventDefault();
                  }}
                  onClick={() => pickSuggestion(item)}
                  onMouseEnter={() => setActiveIdx(idx)}
                >
                  <span style={{ display: 'block', minWidth: 0 }}>
                    <span className="ac-sym" style={{ display: 'block' }}>{item.sym}</span>
                    <span className="ac-name" style={{ display: 'block' }}>{item.name}</span>
                  </span>
                  <span className="ac-exch">{item.exch}</span>
                </button>
              ))}
            </div>
          )}
        </div>
        <select
          className="select"
          value={exch}
          onChange={(e) => {
            setExch(e.target.value);
            setManualExch(true);
            setSelectedExact(null);
          }}
          aria-label="Exchange"
        >
          <option value="NSE">NSE</option>
          <option value="BSE">BSE</option>
          <option value="NASDAQ">NASDAQ</option>
          <option value="NYSE">NYSE</option>
        </select>
        <input
          type="number"
          min="0.01"
          step="any"
          className="input num"
          aria-label="Optional target buy price"
          placeholder={`Target buy ${targetInUsd ? '$' : '₹'} (opt)`}
          value={targetBuy}
          onChange={(e) => setTargetBuy(e.target.value)}
          style={{ width: 145 }}
        />
        <input
          type="text"
          className="input"
          aria-label="Watchlist note"
          placeholder="Note / why watching (opt)"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          style={{ flex: 1, minWidth: 160 }}
        />
      </div>
      <button type="submit" className="btn btn-primary" disabled={submitting}>
        <Plus size={14} /> {submitting ? 'Adding...' : 'Add to watchlist'}
      </button>
    </form>
  );
}
