import React, { useEffect, useMemo, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import IndicatorCustomizer from './IndicatorCustomizer';
import FundamentalsCard from './FundamentalsCard';
import FundamentalsTable from './FundamentalsTable';
import ScoringProfileBar from './ScoringProfileBar';
import { applyScoringProfileToStocks } from '../utils/scoringProfiles';
import {
  FUNDAMENTAL_INDICATORS,
  deriveFundamentals,
  getVisibleIndicators,
} from '../utils/indicatorCatalog';
import { daysFromToday, fmtLakh, fmtUsd, isIpoStub, isUsHolding, parseMetricNum, resolveUsPositionUsd, SIGNAL_OPTIONS as SIGNALS } from '../utils/format';
import { safeNum, safePositiveFx } from '../utils/safePrimitives';
import { useProgressiveSlice } from '../hooks/useProgressiveSlice';

function cmpNumNullLast(a, b, dir = 'desc') {
  const va = a != null && Number.isFinite(a) ? a : null;
  const vb = b != null && Number.isFinite(b) ? b : null;
  if (va === null && vb === null) return 0;
  if (va === null) return 1;
  if (vb === null) return -1;
  return dir === 'asc' ? va - vb : vb - va;
}

export default function FundamentalsTab({
  holdings = [],
  marketFilter = 'ALL',
  usCurrency = 'USD',
  fxRate = 86,
  corporateActions,
  userState = {},
  initialSignal,
  hiddenIndicators = [],
  onUpdateHiddenIndicators,
  scoringProfile,
  onUpdateScoringProfile,
  indicatorsRefreshing = false,
  onRefreshIndicators,
  onSelectStock,
}) {
  const [signalFilter, setSignalFilter] = useState(initialSignal || 'ALL');
  const [tierFilter, setTierFilter] = useState('ALL');
  const [pnlFilter, setPnlFilter] = useState('ALL');
  const [viewMode, setViewMode] = useState('cards');
  const [query, setQuery] = useState('');
  const [sortBy, setSortBy] = useState('score_desc');
  const [hideStubs, setHideStubs] = useState(false);

  useEffect(() => {
    if (initialSignal) setSignalFilter(initialSignal);
  }, [initialSignal]);

  const safeFx = safePositiveFx(fxRate, 86);
  const ipoSet = useMemo(() => new Set(userState?.ipoStubs || []), [userState?.ipoStubs]);
  const scoredHoldings = useMemo(
    () => applyScoringProfileToStocks(holdings, scoringProfile),
    [holdings, scoringProfile]
  );
  const visibleIndicators = useMemo(
    () => getVisibleIndicators('fundamental', hiddenIndicators),
    [hiddenIndicators]
  );
  const usInUsd = usCurrency === 'USD';
  const summaryInUsd = marketFilter === 'US' && usInUsd;
  const effPnl = (h) => (isUsHolding(h) && usInUsd ? resolveUsPositionUsd(h, safeFx).pnlUsd : h.pnl);

  const pnlCounts = useMemo(() => {
    let gain = 0;
    let loss = 0;
    for (const h of scoredHoldings) {
      const p = isUsHolding(h) && usInUsd ? resolveUsPositionUsd(h, safeFx).pnlUsd : h.pnl;
      if (p > 0) gain += 1;
      else if (p < 0) loss += 1;
    }
    return { gain, loss };
  }, [scoredHoldings, usInUsd, safeFx]);

  const sigCounts = useMemo(() => {
    const c = { ALL: scoredHoldings.length, 'Strong Buy': 0, Buy: 0, Hold: 0, Sell: 0, 'Strong Sell': 0 };
    scoredHoldings.forEach((h) => {
      if (c[h.signal] !== undefined) c[h.signal] += 1;
    });
    return c;
  }, [scoredHoldings]);

  const derivedByKey = useMemo(() => {
    const map = new Map();
    const opts = { usCurrency, fxRate: safeFx };
    for (const h of scoredHoldings) {
      const mktKey = `${isUsHolding(h) ? 'US' : 'IN'}:${h.sym}`;
      map.set(mktKey, deriveFundamentals(h, opts));
    }
    return map;
  }, [scoredHoldings, usCurrency, safeFx]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const getDerived = (h) => derivedByKey.get(`${isUsHolding(h) ? 'US' : 'IN'}:${h.sym}`) || {};
    return scoredHoldings
      .filter((h) => {
        if (hideStubs && isIpoStub(h, ipoSet)) return false;
        if (signalFilter !== 'ALL' && h.signal !== signalFilter) return false;
        if (tierFilter !== 'ALL' && h.tier !== tierFilter) return false;
        if (pnlFilter === 'GAIN' && effPnl(h) <= 0) return false;
        if (pnlFilter === 'LOSS' && effPnl(h) >= 0) return false;
        if (
          q &&
          !(h.sym || '').toLowerCase().includes(q) &&
          !(h.name || '').toLowerCase().includes(q) &&
          !(h.sector || '').toLowerCase().includes(q) &&
          !(h.fundamentals?.summary || '').toLowerCase().includes(q)
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (sortBy === 'score_desc') return cmpNumNullLast(a.score, b.score, 'desc');
        if (sortBy === 'score_asc') return cmpNumNullLast(a.score, b.score, 'asc');
        if (sortBy === 'cur_desc') return cmpNumNullLast(a.cur, b.cur, 'desc');
        if (sortBy === 'pnl_desc') return cmpNumNullLast(summaryInUsd ? effPnl(a) : a.pnl, summaryInUsd ? effPnl(b) : b.pnl, 'desc');
        if (sortBy === 'pnl_asc') return cmpNumNullLast(summaryInUsd ? effPnl(a) : a.pnl, summaryInUsd ? effPnl(b) : b.pnl, 'asc');
        if (sortBy === 'pe_asc') {
          return cmpNumNullLast(getDerived(a).pe, getDerived(b).pe, 'asc');
        }
        if (sortBy === 'roe_desc') {
          return cmpNumNullLast(parseMetricNum(a.fundamentals?.roe), parseMetricNum(b.fundamentals?.roe), 'desc');
        }
        if (sortBy === 'dy_desc') {
          return cmpNumNullLast(parseMetricNum(a.fundamentals?.divYield), parseMetricNum(b.fundamentals?.divYield), 'desc');
        }
        if (sortBy === 'peg_asc') {
          return cmpNumNullLast(getDerived(a).peg, getDerived(b).peg, 'asc');
        }
        if (sortBy === 'ey_desc') {
          return cmpNumNullLast(getDerived(a).earningsYield, getDerived(b).earningsYield, 'desc');
        }
        if (sortBy === 'graham_desc') {
          return cmpNumNullLast(getDerived(a).grahamMos, getDerived(b).grahamMos, 'desc');
        }
        if (sortBy === 'oplev_desc') {
          return cmpNumNullLast(getDerived(a).opLeverage, getDerived(b).opLeverage, 'desc');
        }
        return 0;
      });
  }, [scoredHoldings, derivedByKey, signalFilter, tierFilter, pnlFilter, query, sortBy, hideStubs, ipoSet, safeFx, usInUsd, summaryInUsd]);

  const visibleFiltered = useProgressiveSlice(filtered, 24, 36);

  const totals = useMemo(() => {
    return filtered.reduce(
      (acc, h) => {
        acc.inv += safeNum(h.inv, 0);
        acc.cur += safeNum(h.cur, 0);
        acc.pnl += safeNum(h.pnl, 0);
        const u = resolveUsPositionUsd(h, safeFx);
        acc.invUsd += u.invUsd;
        acc.curUsd += u.curUsd;
        acc.pnlUsd += u.pnlUsd;
        return acc;
      },
      { inv: 0, cur: 0, pnl: 0, invUsd: 0, curUsd: 0, pnlUsd: 0 }
    );
  }, [filtered, safeFx]);

  const normCaKey = (x) => {
    const us = isUsHolding(x);
    const s = String(x?.sym || '').trim().toUpperCase();
    return `${us ? 'US' : 'IN'}:${us ? s.replace(/\.US$/i, '') : s}`;
  };

  const holdingBySym = useMemo(() => {
    const m = new Map();
    for (const h of holdings) m.set(normCaKey(h), h);
    return m;
  }, [holdings]);

  const actionsBySym = useMemo(() => {
    const raw = corporateActions?.items || [];
    const m = new Map();
    const matched = [];
    for (const item of raw) {
      const mktKey = normCaKey(item);
      if (!holdingBySym.has(mktKey) || item.status !== 'confirmed') continue;
      const exDays = daysFromToday(item.exDate);
      const keyDate = (item.exDate && exDays !== null && exDays >= 0) ? item.exDate : (item.payDate || item.exDate);
      const days = daysFromToday(keyDate);
      if (days === null || days < 0) continue;
      matched.push({ ...item, mktKey, keyDate, days });
    }
    matched.sort((a, b) => (a.keyDate || '9999').localeCompare(b.keyDate || '9999'));
    for (const a of matched) {
      if (!m.has(a.mktKey)) m.set(a.mktKey, a);
    }
    return m;
  }, [corporateActions, holdingBySym]);

  return (
    <section className="sheet">
      <div className="sheet-head">
        <div>
          <h2 className="sheet-title">Fundamentals and model signals (all {holdings.length})</h2>
          <p className="sheet-desc">
            {FUNDAMENTAL_INDICATORS.length} fundamental indicators (showing {visibleIndicators.length}) plus 1M/3M/6M/1Y price momentum combined into a transparent
            100-point rule-based signal (60 fundamental + 40 technical). Use Indicators to keep or hide metrics.
          </p>
        </div>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {onRefreshIndicators && (
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              disabled={indicatorsRefreshing}
              onClick={() => onRefreshIndicators({ market: marketFilter === 'IN' || marketFilter === 'US' ? marketFilter : 'ALL' })}
              title="Recompute all 49 fundamental & technical indicators from NSE Bhavcopy, TickerTape, Screener.in & Yahoo Finance (also auto-runs daily EOD: India 19:30 IST · US 06:30 IST)"
            >
              <RefreshCw size={13} className={indicatorsRefreshing ? 'spin' : ''} />
              <span>{indicatorsRefreshing ? 'Refreshing...' : 'Refresh indicators'}</span>
            </button>
          )}
          <IndicatorCustomizer
            kind="fundamental"
            hiddenIndicators={hiddenIndicators}
            onChange={onUpdateHiddenIndicators}
          />
          <div className="segmented" role="tablist" aria-label="View mode">
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'cards'}
              className={`seg-btn ${viewMode === 'cards' ? 'active' : ''}`}
              onClick={() => setViewMode('cards')}
            >
              Cards
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'table'}
              className={`seg-btn ${viewMode === 'table' ? 'active' : ''}`}
              onClick={() => setViewMode('table')}
            >
              Table
            </button>
          </div>
        </div>
      </div>

      <div style={{ padding: '10px 20px 0' }}>
        <ScoringProfileBar scoringProfile={scoringProfile} onSaveProfile={onUpdateScoringProfile} compact />
      </div>

      <div className="toolbar">
        <div className="segmented" role="tablist" aria-label="Filter by recommendation signal">
          <button
            type="button"
            role="tab"
            aria-selected={signalFilter === 'ALL'}
            className={`seg-btn ${signalFilter === 'ALL' ? 'active' : ''}`}
            onClick={() => setSignalFilter('ALL')}
          >
            All ({sigCounts.ALL})
          </button>
          {SIGNALS.map((sig) => (
            <button
              key={sig}
              type="button"
              role="tab"
              aria-selected={signalFilter === sig}
              className={`seg-btn ${signalFilter === sig ? 'active' : ''}`}
              onClick={() => setSignalFilter(sig)}
            >
              {sig} ({sigCounts[sig]})
            </button>
          ))}
        </div>

        <div className="toolbar-group">
          <select className="select" value={tierFilter} onChange={(e) => setTierFilter(e.target.value)} aria-label="Filter by tier">
            <option value="ALL">All tiers</option>
            <option value="A">Tier A: Strong</option>
            <option value="B">Tier B: Rich / Capex</option>
            <option value="C">Tier C: Red flag</option>
            <option value="D">Tier D: ETFs</option>
          </select>
          <select className="select" value={pnlFilter} onChange={(e) => setPnlFilter(e.target.value)} aria-label="Filter by profit or loss">
            <option value="ALL">Gainers &amp; losers</option>
            <option value="GAIN">Gainers ({pnlCounts.gain})</option>
            <option value="LOSS">Losers ({pnlCounts.loss})</option>
          </select>
          <input
            type="search"
            className="input"
            aria-label="Search symbol or investment thesis"
            placeholder="Search symbol or thesis..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            style={{ width: 175 }}
          />
          <select className="select" value={sortBy} onChange={(e) => setSortBy(e.target.value)} aria-label="Sort">
            <option value="score_desc">Sort: Highest score</option>
            <option value="score_asc">Sort: Lowest score</option>
            <option value="cur_desc">Sort: Current value</option>
            <option value="pnl_desc">Sort: Highest {summaryInUsd ? '$' : '₹'} gain</option>
            <option value="pnl_asc">Sort: Largest {summaryInUsd ? '$' : '₹'} loss</option>
            <option value="pe_asc">Sort: Lowest P/E</option>
            <option value="peg_asc">Sort: Lowest PEG</option>
            <option value="ey_desc">Sort: Highest Earnings Yield</option>
            <option value="graham_desc">Sort: Best Graham MoS</option>
            <option value="roe_desc">Sort: Highest ROE</option>
            <option value="oplev_desc">Sort: Best Op. Leverage</option>
            <option value="dy_desc">Sort: Highest Div. Yield</option>
          </select>
        </div>
      </div>

      <div className="summary-bar">
        <label className="check-label">
          <input type="checkbox" checked={hideStubs} onChange={(e) => setHideStubs(e.target.checked)} />
          Hide 1-share stubs
        </label>
        <div className="summary-metrics num">
          <span>Showing <strong>{filtered.length}</strong></span>
          {marketFilter === 'US' && usCurrency === 'USD' ? (
            <>
              <span>Invested <strong className="privacy-sensitive">{fmtUsd(totals.invUsd)}</strong></span>
              <span>Current <strong className="privacy-sensitive">{fmtUsd(totals.curUsd)}</strong></span>
              <span>
                Net P&amp;L{' '}
                <strong className={`${totals.pnlUsd >= 0 ? 'pos' : 'neg'} privacy-sensitive`}>
                  {fmtUsd(totals.pnlUsd, true)}
                </strong>
              </span>
            </>
          ) : (
            <>
              <span>Invested <strong className="privacy-sensitive">{fmtLakh(totals.inv)}</strong></span>
              <span>Current <strong className="privacy-sensitive">{fmtLakh(totals.cur)}</strong></span>
              <span>
                Net P&amp;L{' '}
                <strong className={`${totals.pnl >= 0 ? 'pos' : 'neg'} privacy-sensitive`}>
                  {fmtLakh(totals.pnl, true)}
                </strong>
              </span>
            </>
          )}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="empty-state">No holdings match the selected filters.</div>
      ) : viewMode === 'cards' ? (
        <div className="fund-grid">
          {visibleFiltered.map((h) => {
            const mktKey = `${isUsHolding(h) ? 'US' : 'IN'}:${h.sym}`;
            const caKey = normCaKey(h);
            return (
              <FundamentalsCard
                key={mktKey}
                holding={h}
                derived={derivedByKey.get(mktKey)}
                userState={userState}
                usCurrency={usCurrency}
                safeFx={safeFx}
                nextCa={actionsBySym.get(caKey)}
                visibleIndicators={visibleIndicators}
                hiddenIndicators={hiddenIndicators}
                onUpdateHiddenIndicators={onUpdateHiddenIndicators}
                onSelectStock={onSelectStock}
              />
            );
          })}
        </div>
      ) : (
        <FundamentalsTable
          rows={visibleFiltered}
          derivedByKey={derivedByKey}
          visibleIndicators={visibleIndicators}
          usCurrency={usCurrency}
          safeFx={safeFx}
          onSelectStock={onSelectStock}
        />
      )}
    </section>
  );
}
