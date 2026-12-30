import React, { useEffect, useMemo, useRef, useState } from 'react';
import { GitCompareArrows, Layers, Search } from 'lucide-react';
import SectorPeersTable from './SectorPeersTable';
import {
  SECTOR_FAMILY,
  bestSymSet,
  buildSectorPeerColumns,
  fmtMed,
  getRelatedSectorName,
  getSectorPeers,
  medianOf,
  rowKeyOf,
} from './SectorPeersColumns';
import { fmtInr, fmtUsd, isUsHolding as isUs, parseMetricNum, resolveUsPositionUsd } from '../utils/format';
import { comparableFundNum } from '../utils/indicatorFundamentals';
import { safePositiveFx } from '../utils/safePrimitives';
export { SECTOR_FAMILY, getRelatedSectorName, getSectorPeers, parseMetricNum };

export default function SectorsTab({
  holdings = [],
  watchlistItems = [],
  usCurrency = 'USD',
  fxRate = 86,
  initialSector = '',
  onSelectStock,
  onOpenChart,
  onCompareSyms,
}) {
  const universe = useMemo(() => {
    const map = new Map();
    for (const h of holdings) {
      map.set(rowKeyOf(h), { ...h, isWatchlist: false });
    }
    for (const w of watchlistItems) {
      const k = rowKeyOf(w);
      if (w?.status === 'ready' && !map.has(k) && w.sector) {
        map.set(k, { ...w, isWatchlist: true, qty: 0, avg: 0, inv: 0, cur: 0, pnl: 0, pnlPct: 0, wt: 0 });
      }
    }
    return [...map.values()];
  }, [holdings, watchlistItems]);

  const sectors = useMemo(() => {
    const map = new Map();
    for (const s of universe) {
      const key = s.sector || 'Other';
      const entry = map.get(key) || { sector: key, count: 0, cur: 0, inv: 0, pnl: 0, hasUs: false, hasIn: false };
      entry.count += 1;
      entry.cur += s.cur || 0;
      entry.inv += s.inv || 0;
      entry.pnl += s.pnl || 0;
      if (isUs(s)) entry.hasUs = true;
      else entry.hasIn = true;
      map.set(key, entry);
    }
    return [...map.values()].sort((a, b) => b.count - a.count || b.cur - a.cur);
  }, [universe]);

  const [selectedSector, setSelectedSector] = useState(() => initialSector || sectors[0]?.sector || '');
  const [includeRelated, setIncludeRelated] = useState(false);
  const [view, setView] = useState('all'); // 'all' | 'fundamentals' | 'technicals'
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState({ key: 'score', dir: 'desc' });
  const [checked, setChecked] = useState([]);

  const appliedJumpRef = useRef('');
  useEffect(() => {
    if (initialSector && initialSector !== appliedJumpRef.current && sectors.some((s) => s.sector === initialSector)) {
      appliedJumpRef.current = initialSector;
      setSelectedSector(initialSector);
      setChecked([]);
      setIncludeRelated(false);
    } else if (!initialSector) {
      appliedJumpRef.current = '';
    }
    if ((!selectedSector || !sectors.some((s) => s.sector === selectedSector)) && sectors.length) {
      setSelectedSector(sectors[0].sector);
      setChecked([]);
      setIncludeRelated(false);
    } else if (!sectors.length && selectedSector) {
      setSelectedSector('');
      setChecked([]);
      setIncludeRelated(false);
    }
  }, [initialSector, sectors]);

  const relatedSector = useMemo(() => {
    const rel = getRelatedSectorName(selectedSector);
    return rel && universe.some((u) => u.sector === rel) ? rel : null;
  }, [selectedSector, universe]);

  const matchingSectors = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return sectors;
    return sectors.filter((sec) => {
      if (sec.sector.toLowerCase().includes(q)) return true;
      return universe.some(
        (u) => u.sector === sec.sector && ((u.sym || '').toLowerCase().includes(q) || (u.name || '').toLowerCase().includes(q))
      );
    });
  }, [sectors, universe, search]);

  const rawRows = useMemo(() => {
    if (!selectedSector) return [];
    return universe.filter(
      (u) => u.sector === selectedSector || (includeRelated && relatedSector && u.sector === relatedSector)
    );
  }, [universe, selectedSector, includeRelated, relatedSector]);

  // Prune hidden checked rows whenever visible rows shrink (e.g. unchecking Include <relatedSector>)
  useEffect(() => {
    const visibleKeys = new Set(rawRows.map(rowKeyOf));
    setChecked((prev) => {
      const next = prev.filter((k) => visibleKeys.has(k));
      return next.length === prev.length ? prev : next;
    });
  }, [rawRows]);

  const safeFx = safePositiveFx(fxRate, 86);
  const techMax = rawRows[0]?.techMax ?? 40;
  const columns = useMemo(
    () => buildSectorPeerColumns(view, usCurrency, safeFx, techMax),
    [view, usCurrency, safeFx, techMax]
  );

  const sortedRows = useMemo(() => {
    const col = columns.find((c) => c.key === sort.key);
    const list = [...rawRows];
    list.sort((a, b) => {
      if (sort.key === 'sym') return sort.dir === 'asc' ? (a.sym || '').localeCompare(b.sym || '') : (b.sym || '').localeCompare(a.sym || '');
      const va = col ? col.get(a) : a.score;
      const vb = col ? col.get(b) : b.score;
      const na = parseMetricNum(va);
      const nb = parseMetricNum(vb);
      if (na !== null && nb !== null) return sort.dir === 'asc' ? na - nb : nb - na;
      if (na !== null) return -1;
      if (nb !== null) return 1;
      const sa = String(va || '');
      const sb = String(vb || '');
      return sort.dir === 'asc' ? sa.localeCompare(sb) : sb.localeCompare(sa);
    });
    return list;
  }, [rawRows, columns, sort]);

  const winnersByKey = useMemo(() => {
    const m = {};
    for (const c of columns) {
      if (c.best) m[c.key] = bestSymSet(sortedRows, c.get, c.best);
    }
    return m;
  }, [columns, sortedRows]);

  const medians = useMemo(() => {
    let curUsd = 0;
    let pnlUsd = 0;
    for (const s of sortedRows) {
      if (isUs(s)) {
        const u = resolveUsPositionUsd(s, safeFx);
        curUsd += u.curUsd;
        pnlUsd += u.pnlUsd;
      }
    }
    return {
      score: medianOf(sortedRows.map((s) => parseMetricNum(s.score))),
      pe: medianOf(sortedRows.map((s) => comparableFundNum(s.fundamentals, 'pe'))),
      roe: medianOf(sortedRows.map((s) => comparableFundNum(s.fundamentals, 'roe'))),
      rsi: medianOf(sortedRows.map((s) => parseMetricNum(s.tech?.rsi))),
      ret1Y: medianOf(sortedRows.map((s) => parseMetricNum(s.tech?.ret1Y))),
      cur: sortedRows.reduce((a, s) => a + (s.cur || 0), 0),
      pnl: sortedRows.reduce((a, s) => a + (s.pnl || 0), 0),
      curUsd,
      pnlUsd,
    };
  }, [sortedRows, safeFx]);

  const allUs = sortedRows.length > 0 && sortedRows.every(isUs);
  const toggleSort = (key) => setSort((prev) => ({ key, dir: prev.key === key && prev.dir === 'desc' ? 'asc' : 'desc' }));

  const toggleCheck = (key) => {
    setChecked((prev) => {
      if (prev.includes(key)) return prev.filter((x) => x !== key);
      if (prev.length >= 5) return prev;
      return [...prev, key];
    });
  };

  const handleCompare = () => {
    if (!onCompareSyms) return;
    const keys = checked.length >= 2 ? checked : sortedRows.slice(0, 5).map(rowKeyOf);
    if (keys.length >= 1) onCompareSyms(keys);
  };

  return (
    <section className="sheet">
      <div className="sheet-head">
        <div>
          <h2 className="sheet-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Layers size={18} /> Sector peers
          </h2>
          <p className="sheet-desc">
            Inspect stocks in the same or related sector side by side across fundamentals, technicals, and sector medians. Green highlights mark the best value in the sector.
          </p>
        </div>
        {sortedRows.length >= 2 && onCompareSyms && (
          <button type="button" className="btn btn-primary" title="Open selected stocks (or top 5 by current sort) in Compare stocks" onClick={handleCompare}>
            <GitCompareArrows size={14} />
            {checked.length >= 2 ? `Compare selected (${checked.length})` : `Compare top ${Math.min(5, sortedRows.length)}`}
          </button>
        )}
      </div>

      <div className="toolbar">
        <div className="cmp-ac-box" style={{ minWidth: 'min(220px, 100%)' }}>
          <Search size={13} className="muted" />
          <input
            type="text"
            className="cmp-ac-input"
            aria-label="Filter sector or find stock"
            placeholder="Filter sector or find stock..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <div className="segmented" role="tablist" aria-label="Indicator view">
          {[
            ['all', 'All (Overview)'],
            ['fundamentals', 'Fundamentals (10)'],
            ['technicals', 'Technicals & levels'],
          ].map(([k, lbl]) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={view === k}
              className={`seg-btn ${view === k ? 'active' : ''}`}
              onClick={() => setView(k)}
            >
              {lbl}
            </button>
          ))}
        </div>
        {relatedSector && (
          <label className="check-label" style={{ fontSize: 'var(--text-xs)' }} title={`Also include stocks from the related cross-market sector (${relatedSector})`}>
            <input
              type="checkbox"
              checked={includeRelated}
              onChange={(e) => setIncludeRelated(e.target.checked)}
            />
            <span>Include {relatedSector}</span>
          </label>
        )}
      </div>

      <div className="sec-pills" role="tablist" aria-label="Select sector">
        {matchingSectors.map((sec) => (
          <button
            key={sec.sector}
            type="button"
            role="tab"
            aria-selected={selectedSector === sec.sector}
            className={`sec-pill ${selectedSector === sec.sector ? 'active' : ''}`}
            onClick={() => {
              setSelectedSector(sec.sector);
              setChecked([]);
              setIncludeRelated(false);
            }}
          >
            <span>{sec.sector}</span>
            <span className="sec-pill-cnt num">{sec.count}</span>
          </button>
        ))}
        {matchingSectors.length === 0 && (
          <span className="muted" style={{ fontSize: 'var(--text-xs)' }}>No sectors match "{search}".</span>
        )}
      </div>

      {sortedRows.length > 0 && (
        <div className="summary-bar">
          <div className="summary-metrics num">
            <span><strong>{selectedSector}{includeRelated && relatedSector ? ` + ${relatedSector}` : ''}</strong> ({sortedRows.length})</span>
            <span>Med. Score <strong>{fmtMed(medians.score, '/100', 0)}</strong></span>
            <span>Med. P/E <strong>{fmtMed(medians.pe, 'x', 1)}</strong></span>
            <span>Med. ROE <strong>{fmtMed(medians.roe, '%', 1)}</strong></span>
            <span>Med. RSI <strong>{fmtMed(medians.rsi, '', 0)}</strong></span>
            <span>Med. 1Y <strong className={medians.ret1Y != null ? (medians.ret1Y >= 0 ? 'pos' : 'neg') : ''}>{fmtMed(medians.ret1Y, '%', 1, true)}</strong></span>
            {medians.cur > 0 && (
              <span>
                Held value{' '}
                <strong className="privacy-sensitive">{allUs && usCurrency === 'USD' ? fmtUsd(medians.curUsd) : fmtInr(medians.cur)}</strong>{' '}
                <span className={`${(allUs && usCurrency === 'USD' ? medians.pnlUsd : medians.pnl) >= 0 ? 'pos' : 'neg'} privacy-sensitive`}>
                  ({allUs && usCurrency === 'USD' ? fmtUsd(medians.pnlUsd, true) : fmtInr(medians.pnl, true)})
                </span>
              </span>
            )}
          </div>
          <span className="muted" style={{ fontSize: 'var(--text-xs)' }}>
            Tick up to 5 rows to compare, or click a column header to sort.
          </span>
        </div>
      )}

      {sortedRows.length === 0 ? (
        <div className="empty-state">Select a sector above to inspect its stocks and indicators.</div>
      ) : (
        <SectorPeersTable
          columns={columns}
          sortedRows={sortedRows}
          winnersByKey={winnersByKey}
          sort={sort}
          onToggleSort={toggleSort}
          checked={checked}
          onToggleCheck={toggleCheck}
          includeRelated={includeRelated}
          selectedSector={selectedSector}
          onSelectStock={onSelectStock}
          onOpenChart={onOpenChart}
          medianOf={medianOf}
        />
      )}
    </section>
  );
}
