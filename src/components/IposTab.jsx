import React, { useMemo, useState } from 'react';
import { Loader2, RefreshCw } from 'lucide-react';
import IpoCard from './IpoCard';
import { fmtDateTime } from '../utils/format';
import { effectiveIpoStatus as effectiveStatus } from '../utils/planningMath';

export default function IposTab({
  iposData,
  marketFilter = 'ALL',
  usCurrency = 'USD',
  fxRate = 86,
  autoFetch = false,
  refreshing = false,
  onRefresh,
}) {
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [boardFilter, setBoardFilter] = useState('ALL');
  const [localMarket, setLocalMarket] = useState('ALL');
  const [query, setQuery] = useState('');

  const items = iposData?.items || [];
  const activeMarket = marketFilter !== 'ALL' ? marketFilter : localMarket;

  const counts = useMemo(() => {
    let total = 0;
    let open = 0;
    let upcoming = 0;
    let closed = 0;
    let inCount = 0;
    let usCount = 0;
    for (const it of items) {
      if (it.market === 'US') usCount += 1;
      else inCount += 1;
      if (activeMarket !== 'ALL' && it.market !== activeMarket) continue;
      total += 1;
      const st = effectiveStatus(it);
      if (st === 'open') open += 1;
      else if (st === 'upcoming') upcoming += 1;
      else closed += 1;
    }
    return { total, open, upcoming, closed, inCount, usCount };
  }, [items, activeMarket]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((it) => {
      if (activeMarket !== 'ALL' && it.market !== activeMarket) return false;
      const st = effectiveStatus(it);
      if (statusFilter === 'closed') {
        if (st !== 'closed' && st !== 'listed') return false;
      } else if (statusFilter !== 'ALL' && st !== statusFilter) {
        return false;
      }
      if (activeMarket !== 'US' && boardFilter !== 'ALL') {
        if (it.market === 'US') return false;
        if ((it.board || '').toLowerCase() !== boardFilter.toLowerCase()) return false;
      }
      if (q) {
        const hay = `${it.name} ${it.sym} ${it.sector} ${it.exch} ${it.board} ${it.about}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [items, activeMarket, statusFilter, boardFilter, query]);

  const groups = useMemo(() => {
    const inMain = [];
    const inInvit = [];
    const inSme = [];
    const us = [];
    for (const it of filtered) {
      if (it.market === 'US') {
        us.push(it);
      } else {
        const b = (it.board || '').toLowerCase();
        if (b === 'sme') inSme.push(it);
        else if (b === 'invit') inInvit.push(it);
        else inMain.push(it);
      }
    }
    const splitByStatus = (list) => {
      const buckets = { open: [], upcoming: [], closed: [], listed: [] };
      for (const it of list) {
        const st = effectiveStatus(it);
        (buckets[st] || buckets.upcoming).push(it);
      }
      return [
        { id: 'open', label: 'Currently open', cls: 'ipo-st-open', items: buckets.open },
        { id: 'upcoming', label: 'Upcoming', cls: 'ipo-st-upcoming', items: buckets.upcoming },
        { id: 'closed', label: 'Closed (past 14 days)', cls: 'ipo-st-closed', items: buckets.closed },
        { id: 'listed', label: 'Listed (closed within 14 days)', cls: 'ipo-st-listed', items: buckets.listed },
      ].filter((s) => s.items.length > 0);
    };
    return [
      { id: 'in-main', title: 'India · Mainboard IPOs (NSE / BSE)', items: inMain },
      { id: 'in-invit', title: 'India · InvIT Public Issues (NSE / BSE)', items: inInvit },
      { id: 'in-sme', title: 'India · SME IPOs (NSE Emerge / BSE SME)', items: inSme },
      { id: 'us', title: 'US IPOs (NASDAQ / NYSE)', items: us },
    ]
      .filter((g) => g.items.length > 0)
      .map((g) => ({ ...g, subgroups: splitByStatus(g.items) }));
  }, [filtered]);

  return (
    <section className="sheet">
      <div className="sheet-head">
        <div>
          <h2 className="sheet-title">Upcoming &amp; open IPOs (India &amp; US)</h2>
          <p className="sheet-desc">
            Mainboard, InvIT, and SME issues across NSE/BSE alongside NASDAQ &amp; NYSE offerings and active S-1 filings. Closed IPOs stay visible for 14 days after close, then are removed automatically.
            {iposData?.updatedAt && (
              <>
                {' '}Updated{' '}
                <strong>{fmtDateTime(iposData.updatedAt)}</strong>
                .
              </>
            )}
          </p>
        </div>
        {autoFetch && onRefresh && (
          <button type="button" className="btn btn-primary" onClick={onRefresh} disabled={refreshing}>
            {refreshing ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />}
            {refreshing ? 'Refreshing...' : 'Refresh IPOs'}
          </button>
        )}
      </div>

      <div className="sheet-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div className="ipo-kpi-strip num">
          <div className="ipo-kpi">
            <span className="muted">Open now</span>
            <strong className="pos">{counts.open}</strong>
          </div>
          <div className="ipo-kpi">
            <span className="muted">Upcoming</span>
            <strong>{counts.upcoming}</strong>
          </div>
          <div className="ipo-kpi">
            <span className="muted">India (NSE/BSE)</span>
            <strong>{counts.inCount}</strong>
          </div>
          <div className="ipo-kpi">
            <span className="muted">US (NASDAQ/NYSE)</span>
            <strong>{counts.usCount}</strong>
          </div>
        </div>

        <div className="toolbar" style={{ padding: 0, border: 0 }}>
          <div className="toolbar-group" style={{ flexWrap: 'wrap' }}>
            <div className="segmented" role="tablist" aria-label="Filter IPO status">
              {[
                ['ALL', `All (${counts.total})`],
                ['open', `Open (${counts.open})`],
                ['upcoming', `Upcoming (${counts.upcoming})`],
                ...(counts.closed > 0 || statusFilter === 'closed' ? [['closed', `Closed (${counts.closed})`]] : []),
              ].map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  role="tab"
                  aria-selected={statusFilter === k}
                  className={`seg-btn ${statusFilter === k ? 'active' : ''}`}
                  onClick={() => setStatusFilter(k)}
                >
                  {label}
                </button>
              ))}
            </div>

            {marketFilter === 'ALL' && (
              <div className="segmented" role="tablist" aria-label="Filter IPO market">
                {[
                  ['ALL', 'Both markets'],
                  ['IN', `India (${counts.inCount})`],
                  ['US', `US (${counts.usCount})`],
                ].map(([k, label]) => (
                  <button
                    key={k}
                    type="button"
                    role="tab"
                    aria-selected={localMarket === k}
                    className={`seg-btn ${localMarket === k ? 'active' : ''}`}
                    onClick={() => setLocalMarket(k)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="toolbar-group">
            {activeMarket !== 'US' && (
              <select className="select" value={boardFilter} onChange={(e) => setBoardFilter(e.target.value)} aria-label="Filter India board">
                <option value="ALL">All India boards</option>
                <option value="Mainboard">Mainboard</option>
                <option value="InvIT">InvIT</option>
                <option value="SME">SME</option>
              </select>
            )}
            <input
              type="search"
              className="input"
              aria-label="Search IPO, ticker, or sector"
              placeholder="Search IPO, ticker, sector..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              style={{ width: 200 }}
            />
          </div>
        </div>

        {groups.length === 0 ? (
          <div className="empty-state">No IPOs match the selected filters.</div>
        ) : (
          groups.map((grp) => (
            <div key={grp.id} className="ipo-group">
              <h3 className="ipo-group-head">
                {grp.title} · {grp.items.length}
              </h3>
              <div className="ipo-subgroups">
                {grp.subgroups.map((sub) => (
                  <div key={`${grp.id}-${sub.id}`}>
                    <div className="ipo-sub-head">
                      <span className={`ipo-st ${sub.cls}`}>{sub.label}</span>
                      <span className="muted num" style={{ fontSize: 'var(--text-xs)' }}>
                        {sub.items.length}
                      </span>
                    </div>
                    <div className="ipo-grid">
                      {sub.items.map((ipo) => (
                        <IpoCard key={ipo.id} ipo={ipo} usCurrency={usCurrency} fxRate={fxRate} />
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))
        )}

        <div className="notice" style={{ fontSize: 'var(--text-xs)' }}>
          <strong>Note:</strong> Grey Market Premium (GMP) is unofficial, unregulated, and changes frequently. Always verify final price bands, lot sizes, and risks in the official RHP/DRHP (SEBI) or Form S-1 (SEC EDGAR) before applying.
        </div>
      </div>
    </section>
  );
}
