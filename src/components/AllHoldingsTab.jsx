import React, { useEffect, useMemo, useState } from 'react';
import { LineChart } from 'lucide-react';
import InfoTip from './InfoTip';
import BrokerIcons from './BrokerIcons';
import CompanyHoverCard from './CompanyHoverCard';
import SavedScreensBar from './SavedScreensBar';
import { dayMoveInfo, fmtInr, fmtLakh, fmtPct, fmtPrice, fmtQty, fmtUsd, isUsHolding as isUs, resolveUsPositionUsd, signalClass } from '../utils/format';
import { formatStoredFund } from '../utils/indicatorFundamentals';
import { finiteOr, matchesSavedScreen } from '../utils/planningMath';
import { optNum, safePositiveFx } from '../utils/safePrimitives';
import { useProgressiveSlice } from '../hooks/useProgressiveSlice';

function AllHoldingsTab({ portfolio, marketFilter = 'ALL', usCurrency = 'USD', fxRate: fxProp, patternsMap = {}, onOpenLoser, onOpenChart, onToast }) {
  const { holdings, sectors } = portfolio;
  const [query, setQuery] = useState('');
  const [sector, setSector] = useState('ALL');
  const [pnlMode, setPnlMode] = useState('ALL');
  const [sortBy, setSortBy] = useState('cur_desc');
  const [activeScreen, setActiveScreen] = useState(null);

  const fxRate = safePositiveFx(fxProp, portfolio.summary?.usdInr || 86);
  const usInUsd = usCurrency === 'USD';
  const summaryInUsd = marketFilter === 'US' && usInUsd;

  const effInv = (h) => (isUs(h) && usInUsd ? finiteOr(resolveUsPositionUsd(h, fxRate).invUsd, 0) : finiteOr(h.inv, 0));
  const effPnl = (h) => (isUs(h) && usInUsd ? finiteOr(resolveUsPositionUsd(h, fxRate).pnlUsd, 0) : finiteOr(h.pnl, 0));
  const effPnlPct = (h) => (isUs(h) && usInUsd ? finiteOr(resolveUsPositionUsd(h, fxRate).pnlPctUsd, 0) : finiteOr(h.pnlPct, 0));

  const counts = useMemo(() => {
    let gain = 0;
    let loss = 0;
    let psu = 0;
    for (const h of holdings) {
      const p = isUs(h) && usInUsd ? finiteOr(resolveUsPositionUsd(h, fxRate).pnlUsd, 0) : finiteOr(h.pnl, 0);
      if (p > 0) gain += 1;
      else if (p < 0) loss += 1;
      if (h.isPsu) psu += 1;
    }
    return { gain, loss, psu };
  }, [holdings, usInUsd, fxRate]);

  // Reset stale sector / PSU filter when switching market scope (IN <-> US)
  useEffect(() => {
    if (sector !== 'ALL' && !(sectors || []).some((s) => s.sector === sector)) {
      setSector('ALL');
    }
  }, [sector, sectors]);

  useEffect(() => {
    if (pnlMode === 'PSU' && counts.psu === 0) {
      setPnlMode('ALL');
    }
  }, [pnlMode, counts.psu]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return holdings
      .filter((h) => {
        const p = effPnl(h);
        if (sector !== 'ALL' && h.sector !== sector) return false;
        if (pnlMode === 'GAIN' && p <= 0) return false;
        if (pnlMode === 'LOSS' && p >= 0) return false;
        if (pnlMode === 'PSU' && !h.isPsu) return false;
        if (q && !(h.sym || '').toLowerCase().includes(q) && !(h.name || '').toLowerCase().includes(q) && !(h.sector || '').toLowerCase().includes(q)) return false;
        if (activeScreen?.config && !matchesSavedScreen(h, activeScreen.config, patternsMap)) return false;
        return true;
      })
      .sort((a, b) => {
        if (sortBy === 'sym_asc') return (a.sym || '').localeCompare(b.sym || '');
        if (sortBy === 'sym_desc') return (b.sym || '').localeCompare(a.sym || '');
        if (sortBy === 'ltp_desc') return finiteOr(b.ltp, 0) - finiteOr(a.ltp, 0);
        if (sortBy === 'ltp_asc') return finiteOr(a.ltp, 0) - finiteOr(b.ltp, 0);
        if (sortBy === 'cur_desc') return finiteOr(b.cur, 0) - finiteOr(a.cur, 0);
        if (sortBy === 'cur_asc') return finiteOr(a.cur, 0) - finiteOr(b.cur, 0);
        if (sortBy === 'inv_desc') return summaryInUsd ? effInv(b) - effInv(a) : finiteOr(b.inv, 0) - finiteOr(a.inv, 0);
        if (sortBy === 'inv_asc') return summaryInUsd ? effInv(a) - effInv(b) : finiteOr(a.inv, 0) - finiteOr(b.inv, 0);
        if (sortBy === 'wt_desc') return finiteOr(b.wt, 0) - finiteOr(a.wt, 0);
        if (sortBy === 'wt_asc') return finiteOr(a.wt, 0) - finiteOr(b.wt, 0);
        if (sortBy === 'pnl_desc') return summaryInUsd ? effPnl(b) - effPnl(a) : finiteOr(b.pnl, 0) - finiteOr(a.pnl, 0);
        if (sortBy === 'pnl_asc') return summaryInUsd ? effPnl(a) - effPnl(b) : finiteOr(a.pnl, 0) - finiteOr(b.pnl, 0);
        if (sortBy === 'pct_desc') return effPnlPct(b) - effPnlPct(a);
        if (sortBy === 'pct_asc') return effPnlPct(a) - effPnlPct(b);
        if (sortBy === 'day_pct_desc') {
          const va = optNum(a.dayPct) ?? -Infinity;
          const vb = optNum(b.dayPct) ?? -Infinity;
          return va === vb ? (a.sym || '').localeCompare(b.sym || '') : vb - va;
        }
        if (sortBy === 'day_pct_asc') {
          const va = optNum(a.dayPct) ?? Infinity;
          const vb = optNum(b.dayPct) ?? Infinity;
          return va === vb ? (a.sym || '').localeCompare(b.sym || '') : va - vb;
        }
        if (sortBy === 'day_chg_desc') return finiteOr(b.dayChg, 0) - finiteOr(a.dayChg, 0);
        if (sortBy === 'day_chg_asc') return finiteOr(a.dayChg, 0) - finiteOr(b.dayChg, 0);
        if (sortBy === 'score_desc') return finiteOr(b.score, 0) - finiteOr(a.score, 0);
        if (sortBy === 'score_asc') return finiteOr(a.score, 0) - finiteOr(b.score, 0);
        return 0;
      });
  }, [holdings, query, sector, pnlMode, sortBy, activeScreen, patternsMap, usInUsd, summaryInUsd, fxRate]);

  const totals = useMemo(
    () =>
      filtered.reduce(
        (acc, h) => {
          acc.inv += finiteOr(h.inv, 0);
          acc.cur += finiteOr(h.cur, 0);
          acc.pnl += finiteOr(h.pnl, 0);
          acc.day += finiteOr(h.dayChg, 0);
          const u = resolveUsPositionUsd(h, fxRate);
          acc.invUsd += finiteOr(u.invUsd, 0);
          acc.curUsd += finiteOr(u.curUsd, 0);
          acc.pnlUsd += finiteOr(u.pnlUsd, 0);
          acc.dayUsd += finiteOr(u.dayChgUsd, 0);
          return acc;
        },
        { inv: 0, cur: 0, pnl: 0, day: 0, invUsd: 0, curUsd: 0, pnlUsd: 0, dayUsd: 0 }
      ),
    [filtered, fxRate]
  );
  const activeSummaryCur = summaryInUsd ? totals.curUsd : totals.cur;
  const activeSummaryDay = summaryInUsd ? totals.dayUsd : totals.day;
  const prevTotal = activeSummaryCur - activeSummaryDay;
  const totalsDayPct = prevTotal > 0 ? (activeSummaryDay / prevTotal) * 100 : 0;

  const visibleFiltered = useProgressiveSlice(filtered, 28, 40);

  const marketGroups = useMemo(() => {
    const inAll = filtered.filter((h) => !isUs(h));
    const usAll = filtered.filter((h) => isUs(h));
    if (marketFilter === 'ALL' && inAll.length > 0 && usAll.length > 0) {
      const sum = (list) =>
        list.reduce(
          (a, h) => {
            const u = resolveUsPositionUsd(h, fxRate);
            return {
              inv: a.inv + finiteOr(h.inv, 0),
              cur: a.cur + finiteOr(h.cur, 0),
              pnl: a.pnl + finiteOr(h.pnl, 0),
              day: a.day + finiteOr(h.dayChg, 0),
              invUsd: a.invUsd + finiteOr(u.invUsd, 0),
              curUsd: a.curUsd + finiteOr(u.curUsd, 0),
              pnlUsd: a.pnlUsd + finiteOr(u.pnlUsd, 0),
              dayUsd: a.dayUsd + finiteOr(u.dayChgUsd, 0),
            };
          },
          { inv: 0, cur: 0, pnl: 0, day: 0, invUsd: 0, curUsd: 0, pnlUsd: 0, dayUsd: 0 }
        );
      const visibleLimit = visibleFiltered.length;
      const inRows = inAll.slice(0, visibleLimit);
      const rem = Math.max(0, visibleLimit - inRows.length);
      const usRows = rem > 0 ? usAll.slice(0, rem) : [];
      const groups = [
        { id: 'IN', label: 'India equities (NSE / BSE)', totalRows: inAll.length, rows: inRows, ...sum(inAll) },
      ];
      if (usRows.length > 0 || visibleLimit >= filtered.length) {
        groups.push({ id: 'US', label: 'US equities (NASDAQ / NYSE)', totalRows: usAll.length, rows: usRows, ...sum(usAll) });
      }
      return groups;
    }
    return [{ id: marketFilter, label: null, totalRows: filtered.length, rows: visibleFiltered }];
  }, [filtered, visibleFiltered, marketFilter, fxRate]);

  return (
    <section className="sheet">
      <div className="sheet-head">
        <div>
          <h2 className="sheet-title">
            {marketFilter === 'IN'
              ? 'India equity and ETF holdings'
              : marketFilter === 'US'
              ? 'US equity and ETF holdings'
              : 'All equity and ETF holdings'}
          </h2>
          <p className="sheet-desc">
            {holdings.length}-stock portfolio snapshot. Click any stock to open its fundamentals,
            chart, and action drawer.
          </p>
        </div>
      </div>
      <div style={{ padding: '0 18px' }}>
        <SavedScreensBar kind="screen" activeId={activeScreen?.id} onApply={setActiveScreen} onToast={onToast} />
      </div>

      <div className="toolbar">
        <div className="segmented" role="tablist" aria-label="Filter holdings">
          {[
            ['ALL', `All (${holdings.length})`],
            ['GAIN', `Gainers (${counts.gain})`],
            ['LOSS', `Losers (${counts.loss})`],
            ...(counts.psu > 0 ? [['PSU', `PSUs (${counts.psu})`]] : []),
          ].map(([k, label]) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={pnlMode === k}
              className={`seg-btn ${pnlMode === k ? 'active' : ''}`}
              onClick={() => setPnlMode(k)}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="toolbar-group">
          <input
            type="search"
            className="input"
            aria-label="Search holdings by symbol"
            placeholder="Search symbol..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            style={{ width: 170 }}
          />
          <select className="select" value={sector} onChange={(e) => setSector(e.target.value)} aria-label="Filter by sector">
            <option value="ALL">All sectors</option>
            {sectors.map((s) => (
              <option key={s.sector} value={s.sector}>
                {s.sector} ({s.count})
              </option>
            ))}
          </select>
          <select className="select" value={sortBy} onChange={(e) => setSortBy(e.target.value)} aria-label="Sort">
            <option value="cur_desc">Sort: Current value (high → low)</option>
            <option value="cur_asc">Sort: Current value (low → high)</option>
            <option value="inv_desc">Sort: Invested value (high → low)</option>
            <option value="inv_asc">Sort: Invested value (low → high)</option>
            <option value="wt_desc">Sort: Weight (high → low)</option>
            <option value="wt_asc">Sort: Weight (low → high)</option>
            <option value="ltp_desc">Sort: LTP (high → low)</option>
            <option value="ltp_asc">Sort: LTP (low → high)</option>
            <option value="pnl_desc">Sort: Highest {summaryInUsd ? '$' : '₹'} gain</option>
            <option value="pnl_asc">Sort: Largest {summaryInUsd ? '$' : '₹'} loss</option>
            <option value="pct_desc">Sort: Highest % return</option>
            <option value="pct_asc">Sort: Lowest % return</option>
            <option value="day_pct_desc">Sort: Top day gainers (%)</option>
            <option value="day_pct_asc">Sort: Top day losers (%)</option>
            <option value="day_chg_desc">Sort: Highest day gain</option>
            <option value="day_chg_asc">Sort: Largest day loss</option>
            <option value="score_desc">Sort: Highest signal score</option>
            <option value="score_asc">Sort: Lowest signal score</option>
            <option value="sym_asc">Sort: Symbol (A–Z)</option>
            <option value="sym_desc">Sort: Symbol (Z–A)</option>
          </select>
        </div>
      </div>

      <div className="summary-bar">
        <div className="summary-metrics num">
          <span>Showing <strong>{filtered.length}</strong></span>
          <span>Invested <strong className="privacy-sensitive">{summaryInUsd ? fmtUsd(totals.invUsd) : fmtLakh(totals.inv)}</strong></span>
          <span>Current <strong className="privacy-sensitive">{summaryInUsd ? fmtUsd(totals.curUsd) : fmtLakh(totals.cur)}</strong></span>
          <span>
            Net P&amp;L{' '}
            <strong className={`${(summaryInUsd ? totals.pnlUsd : totals.pnl) >= 0 ? 'pos' : 'neg'} privacy-sensitive`}>
              {summaryInUsd ? fmtUsd(totals.pnlUsd, true) : fmtLakh(totals.pnl, true)}
            </strong>
          </span>
          <span>
            Day P&amp;L{' '}
            <strong className={activeSummaryDay >= 0 ? 'pos' : 'neg'}>
              <span className="privacy-sensitive">{summaryInUsd ? fmtUsd(totals.dayUsd, true) : fmtInr(totals.day, true)}</span>{' '}
              ({fmtPct(totalsDayPct, true, 2)})
            </strong>
          </span>
        </div>
      </div>

      <div className="table-wrap">
        <table className="holdings-table">
          <thead>
            <tr>
              <th aria-sort={sortBy === 'sym_asc' ? 'ascending' : sortBy === 'sym_desc' ? 'descending' : 'none'}>
                <button
                  type="button"
                  className={`th-sort-btn ${sortBy === 'sym_asc' || sortBy === 'sym_desc' ? 'active' : ''}`}
                  onClick={() => setSortBy((s) => (s === 'sym_asc' ? 'sym_desc' : 'sym_asc'))}
                >
                  Symbol
                  {sortBy === 'sym_asc' && <span className="th-sort-arrow">▲</span>}
                  {sortBy === 'sym_desc' && <span className="th-sort-arrow">▼</span>}
                </button>
              </th>
              <th>Sector</th>
              <th className="r">Qty</th>
              <th className="r"><InfoTip id="avgBuy">Avg</InfoTip></th>
              <th className="r" aria-sort={sortBy === 'ltp_asc' ? 'ascending' : sortBy === 'ltp_desc' ? 'descending' : 'none'}>
                <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'flex-end', gap: 3 }}>
                  <button
                    type="button"
                    className={`th-sort-btn ${sortBy === 'ltp_desc' || sortBy === 'ltp_asc' ? 'active' : ''}`}
                    onClick={() => setSortBy((s) => (s === 'ltp_desc' ? 'ltp_asc' : 'ltp_desc'))}
                  >
                    LTP
                    {sortBy === 'ltp_desc' && <span className="th-sort-arrow">▼</span>}
                    {sortBy === 'ltp_asc' && <span className="th-sort-arrow">▲</span>}
                  </button>
                  <InfoTip id="ltp" />
                </span>
              </th>
              <th className="r" aria-sort={sortBy === 'inv_asc' ? 'ascending' : sortBy === 'inv_desc' ? 'descending' : 'none'}>
                <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'flex-end', gap: 3 }}>
                  <button
                    type="button"
                    className={`th-sort-btn ${sortBy === 'inv_desc' || sortBy === 'inv_asc' ? 'active' : ''}`}
                    onClick={() => setSortBy((s) => (s === 'inv_desc' ? 'inv_asc' : 'inv_desc'))}
                  >
                    Invested
                    {sortBy === 'inv_desc' && <span className="th-sort-arrow">▼</span>}
                    {sortBy === 'inv_asc' && <span className="th-sort-arrow">▲</span>}
                  </button>
                  <InfoTip id="invested" />
                </span>
              </th>
              <th className="r" aria-sort={sortBy === 'cur_asc' ? 'ascending' : sortBy === 'cur_desc' ? 'descending' : 'none'}>
                <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'flex-end', gap: 3 }}>
                  <button
                    type="button"
                    className={`th-sort-btn ${sortBy === 'cur_desc' || sortBy === 'cur_asc' ? 'active' : ''}`}
                    onClick={() => setSortBy((s) => (s === 'cur_desc' ? 'cur_asc' : 'cur_desc'))}
                  >
                    Current
                    {sortBy === 'cur_desc' && <span className="th-sort-arrow">▼</span>}
                    {sortBy === 'cur_asc' && <span className="th-sort-arrow">▲</span>}
                  </button>
                  <InfoTip id="currentVal" />
                </span>
              </th>
              <th className="r" aria-sort={sortBy === 'wt_asc' ? 'ascending' : sortBy === 'wt_desc' ? 'descending' : 'none'}>
                <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'flex-end', gap: 3 }}>
                  <button
                    type="button"
                    className={`th-sort-btn ${sortBy === 'wt_desc' || sortBy === 'wt_asc' ? 'active' : ''}`}
                    onClick={() => setSortBy((s) => (s === 'wt_desc' ? 'wt_asc' : 'wt_desc'))}
                  >
                    Weight
                    {sortBy === 'wt_desc' && <span className="th-sort-arrow">▼</span>}
                    {sortBy === 'wt_asc' && <span className="th-sort-arrow">▲</span>}
                  </button>
                  <InfoTip id="weight" />
                </span>
              </th>
              <th className="r" aria-sort={sortBy === 'pnl_asc' ? 'ascending' : sortBy === 'pnl_desc' ? 'descending' : 'none'}>
                <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'flex-end', gap: 3 }}>
                  <button
                    type="button"
                    className={`th-sort-btn ${sortBy === 'pnl_desc' || sortBy === 'pnl_asc' ? 'active' : ''}`}
                    onClick={() => setSortBy((s) => (s === 'pnl_desc' ? 'pnl_asc' : 'pnl_desc'))}
                  >
                    P&amp;L
                    {sortBy === 'pnl_desc' && <span className="th-sort-arrow">▼</span>}
                    {sortBy === 'pnl_asc' && <span className="th-sort-arrow">▲</span>}
                  </button>
                  <InfoTip id="unrealizedPnl" />
                </span>
              </th>
              <th className="r"><InfoTip id="peRoe">P/E / ROE</InfoTip></th>
              <th aria-sort={sortBy === 'score_asc' ? 'ascending' : sortBy === 'score_desc' ? 'descending' : 'none'}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                  <button
                    type="button"
                    className={`th-sort-btn ${sortBy === 'score_desc' || sortBy === 'score_asc' ? 'active' : ''}`}
                    onClick={() => setSortBy((s) => (s === 'score_desc' ? 'score_asc' : 'score_desc'))}
                  >
                    Signal
                    {sortBy === 'score_desc' && <span className="th-sort-arrow">▼</span>}
                    {sortBy === 'score_asc' && <span className="th-sort-arrow">▲</span>}
                  </button>
                  <InfoTip id="signal" />
                </span>
              </th>
              <th className="r" aria-sort={sortBy === 'day_pct_asc' ? 'ascending' : sortBy === 'day_pct_desc' ? 'descending' : 'none'}>
                <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'flex-end', gap: 3 }}>
                  <button
                    type="button"
                    className={`th-sort-btn ${sortBy === 'day_pct_desc' || sortBy === 'day_pct_asc' ? 'active' : ''}`}
                    onClick={() => setSortBy((s) => (s === 'day_pct_desc' ? 'day_pct_asc' : 'day_pct_desc'))}
                  >
                    3M / Day
                    {sortBy === 'day_pct_desc' && <span className="th-sort-arrow">▼</span>}
                    {sortBy === 'day_pct_asc' && <span className="th-sort-arrow">▲</span>}
                  </button>
                  <InfoTip id="ret3mDay" />
                </span>
              </th>
              <th className="c">Chart</th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={13} className="empty-state">
                  No holdings match your active search or screen filters.
                </td>
              </tr>
            ) : (
            marketGroups.map((grp) => (
              <React.Fragment key={grp.id}>
                {grp.label && (
                  <tr className="group-row">
                    <td colSpan={13}>
                      <div className="group-row-inner">
                        <strong>
                          {grp.label} · {grp.totalRows ?? grp.rows.length}
                        </strong>
                        <span className="num muted" style={{ fontSize: 'var(--text-xs)' }}>
                          {grp.id === 'US' && usInUsd ? (
                            <>
                              Invested <span className="privacy-sensitive">{fmtUsd(grp.invUsd)}</span> · Current <span className="privacy-sensitive">{fmtUsd(grp.curUsd)} ({fmtLakh(grp.cur)})</span> ·{' '}
                              <span className={`${grp.pnlUsd >= 0 ? 'pos' : 'neg'} privacy-sensitive`}>
                                {fmtUsd(grp.pnlUsd, true)}
                              </span>{' '}
                              · Day{' '}
                              <span className={grp.dayUsd >= 0 ? 'pos' : 'neg'}>
                                <span className="privacy-sensitive">{fmtUsd(grp.dayUsd, true)}</span> ({fmtPct(grp.curUsd - grp.dayUsd > 0 ? (grp.dayUsd / (grp.curUsd - grp.dayUsd)) * 100 : 0, true, 2)})
                              </span>
                            </>
                          ) : (
                            <>
                              Invested <span className="privacy-sensitive">{fmtLakh(grp.inv)}</span> · Current <span className="privacy-sensitive">{fmtLakh(grp.cur)}
                              {grp.id === 'US' ? ` (${fmtUsd(grp.curUsd)})` : ''}</span> ·{' '}
                              <span className={`${grp.pnl >= 0 ? 'pos' : 'neg'} privacy-sensitive`}>
                                {fmtLakh(grp.pnl, true)}
                              </span>{' '}
                              · Day{' '}
                              <span className={grp.day >= 0 ? 'pos' : 'neg'}>
                                <span className="privacy-sensitive">{fmtInr(grp.day, true)}</span> ({fmtPct(grp.cur - grp.day > 0 ? (grp.day / (grp.cur - grp.day)) * 100 : 0, true, 2)})
                              </span>
                            </>
                          )}
                        </span>
                      </div>
                    </td>
                  </tr>
                )}
                {grp.rows.map((h) => {
                  const us = isUs(h);
                  const mkt = us ? 'US' : 'IN';
                  const showUsd = us && usInUsd;
                  const usPos = us ? resolveUsPositionUsd(h, fxRate) : null;
                  const avgUsd = usPos ? usPos.avgUsd : null;
                  const ltpUsd = usPos ? usPos.ltpUsd : null;
                  const ret3MN = optNum(h.tech?.ret3M);
                  const dayChgN = optNum(h.dayChg);
                  const wtN = optNum(h.wt) ?? 0;
                  const pnlToneVal = optNum(showUsd ? usPos.pnlUsd : h.pnl);
                  return (
                    <tr
                      key={`${grp.id}:${mkt}:${h.sym}`}
                      className="clickable"
                      onClick={() => onOpenLoser(h.sym, mkt)}
                    >
                      <td>
                        <div className="sym-row-inline">
                          <BrokerIcons brokers={h.brokers} size={17} />
                          <CompanyHoverCard stock={h}>
                            <button
                              type="button"
                              className="sym-link-btn"
                              onClick={(e) => { e.stopPropagation(); onOpenLoser(h.sym, mkt); }}
                            >
                              {h.sym}
                            </button>
                          </CompanyHoverCard>
                          <span className={`mkt-tag ${us ? 'mkt-tag-us' : 'mkt-tag-in'}`}>
                            {h.exch}
                          </span>
                        </div>
                        {h.name && h.name !== h.sym && (
                          <div className="muted" style={{ fontSize: '0.68rem', maxWidth: 185, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            <CompanyHoverCard stock={h}>{h.name}</CompanyHoverCard>
                          </div>
                        )}
                      </td>
                      <td className="muted holdings-sector-cell" title={h.sector}>{h.sector}</td>
                      <td className="r num privacy-sensitive">{fmtQty(h.qty)}</td>
                      <td className="r num">
                        <div>{showUsd ? fmtUsd(avgUsd) : fmtPrice(h.avg)}</div>
                        {us && (
                          <div className="muted" style={{ fontSize: '0.7rem' }}>
                            {showUsd ? fmtPrice(h.avg) : fmtUsd(avgUsd)}
                          </div>
                        )}
                      </td>
                      <td className="r num">
                        <div>{showUsd ? fmtUsd(ltpUsd) : fmtPrice(h.ltp)}</div>
                        {(() => {
                          const dm = dayMoveInfo(h, showUsd, fxRate);
                          return dm ? (
                            <div className={dm.cls} style={{ fontSize: '0.7rem', whiteSpace: 'nowrap' }}>
                              {dm.text}
                            </div>
                          ) : null;
                        })()}
                        {us && (
                          <div className="muted" style={{ fontSize: '0.68rem' }}>
                            {showUsd ? fmtPrice(h.ltp) : fmtUsd(ltpUsd)}
                          </div>
                        )}
                      </td>
                      <td className="r num privacy-sensitive">{showUsd ? fmtUsd(usPos.invUsd) : fmtInr(h.inv)}</td>
                      <td className="r num privacy-sensitive">{showUsd ? fmtUsd(usPos.curUsd) : fmtInr(h.cur)}</td>
                      <td className="r num muted">{wtN.toFixed(1)}%</td>
                      <td className={`r num ${pnlToneVal == null ? 'muted' : pnlToneVal >= 0 ? 'pos' : 'neg'}`}>
                        <span className="privacy-sensitive">{showUsd ? fmtUsd(usPos.pnlUsd, true) : fmtInr(h.pnl, true)}</span>{' '}
                        <span style={{ fontSize: 'var(--text-xs)' }}>({fmtPct(showUsd ? usPos.pnlPctUsd : h.pnlPct)})</span>
                      </td>
                      <td className="r num">
                        <div>{formatStoredFund('pe', h)}</div>
                        <div className="muted" style={{ fontSize: 'var(--text-xs)' }}>{formatStoredFund('roe', h)}</div>
                      </td>
                      <td>
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 2 }}>
                          <span className={`sig-pill ${signalClass(h.signal)}`}>{h.signal}</span>
                          <span className="muted num" style={{ fontSize: 'var(--text-xs)' }}>{h.score}/100</span>
                        </div>
                      </td>
                      <td className="r num" style={{ fontSize: 'var(--text-xs)' }}>
                        <div className={ret3MN == null ? '' : ret3MN >= 0 ? 'pos' : 'neg'}>
                          {ret3MN != null ? fmtPct(ret3MN) : '-'}
                        </div>
                        <div className={`${(dayChgN ?? 0) >= 0 ? 'pos' : 'neg'} privacy-sensitive`} title={`Day's P&L (${fmtPct(h.dayPct, true, 2)})`}>
                          {showUsd ? fmtUsd(usPos.dayChgUsd, true) : fmtInr(dayChgN ?? 0, true)}
                        </div>
                      </td>
                      <td className="c" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          className="btn btn-ghost"
                          title={`View ${h.sym} daily chart`}
                          aria-label={`View ${h.sym} daily chart`}
                          onClick={() => (onOpenChart ? onOpenChart(h.sym, mkt) : onOpenLoser(h.sym, mkt))}
                        >
                          <LineChart size={15} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </React.Fragment>
            ))
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export default React.memo(AllHoldingsTab);
