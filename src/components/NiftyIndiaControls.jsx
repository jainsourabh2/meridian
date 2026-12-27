import React, { memo } from 'react';
import { Search } from 'lucide-react';
import IndicatorCustomizer from './IndicatorCustomizer';
import ScoringProfileBar from './ScoringProfileBar';
import { SIGNAL_FILTER_OPTIONS as SIGNALS } from '../utils/format';

const NiftyIndiaControls = memo(function NiftyIndiaControls({
  summary,
  activeIndex,
  scoringProfile,
  onUpdateScoringProfile,
  viewMode,
  setViewMode,
  visibleFundCount,
  visibleTechCount,
  hiddenIndicators,
  onUpdateHiddenIndicators,
  query,
  setQuery,
  sectorFilter,
  setSectorFilter,
  sectors,
  signalFilter,
  setSignalFilter,
  ownerFilter,
  setOwnerFilter,
  techQuick,
  setTechQuick,
  sortBy,
  setSortBy,
  onResetPage,
  displayedCount,
  filteredCount,
  totalCount,
}) {
  return (
    <>
      <div className="admin-kpis num">
        <div className="admin-kpi">
          <span>Advances / Declines</span>
          <strong>
            <span className="pos">{summary.advances ?? 0}</span> / <span className="neg">{summary.declines ?? 0}</span>
          </strong>
          <small>{summary.unchanged ?? 0} unchanged</small>
        </div>
        <div className="admin-kpi">
          <span>Strong Buy / Buy</span>
          <strong className="pos">{(summary.strongBuys ?? 0) + (summary.buys ?? 0)}</strong>
          <small>{summary.strongBuys ?? 0} Strong Buy · Avg score {summary.avgScore ?? '-'}</small>
        </div>
        <div className="admin-kpi">
          <span>Above SMA 200</span>
          <strong>{summary.aboveSma200 ?? 0} ({summary.aboveSma200Pct ?? 0}%)</strong>
          <small>{summary.oversold ?? 0} oversold · {summary.overbought ?? 0} overbought</small>
        </div>
        <div className="admin-kpi">
          <span>In your portfolio</span>
          <strong>{summary.ownedCount ?? 0} / {summary.total ?? 0}</strong>
          <small>Click any row for chart &amp; drawer</small>
        </div>
      </div>

      <ScoringProfileBar scoringProfile={scoringProfile} onSaveProfile={onUpdateScoringProfile} compact />

      <div className="toolbar" style={{ padding: 0, border: 'none', flexWrap: 'wrap', gap: 8 }}>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <div className="segmented" role="tablist" aria-label="Indicator view">
            <button type="button" role="tab" aria-selected={viewMode === 'overview'} className={`seg-btn ${viewMode === 'overview' ? 'active' : ''}`} onClick={() => setViewMode('overview')}>Overview</button>
            <button type="button" role="tab" aria-selected={viewMode === 'fundamentals'} className={`seg-btn ${viewMode === 'fundamentals' ? 'active' : ''}`} onClick={() => setViewMode('fundamentals')}>Fundamentals ({visibleFundCount})</button>
            <button type="button" role="tab" aria-selected={viewMode === 'technicals'} className={`seg-btn ${viewMode === 'technicals' ? 'active' : ''}`} onClick={() => setViewMode('technicals')}>Technicals ({visibleTechCount})</button>
            <button type="button" role="tab" aria-selected={viewMode === 'heatmap'} className={`seg-btn ${viewMode === 'heatmap' ? 'active' : ''}`} onClick={() => setViewMode('heatmap')}>Heatmap</button>
          </div>
          {(viewMode === 'fundamentals' || viewMode === 'technicals') && (
            <IndicatorCustomizer
              kind={viewMode === 'fundamentals' ? 'fundamental' : 'technical'}
              hiddenIndicators={hiddenIndicators}
              onChange={onUpdateHiddenIndicators}
              align="left"
            />
          )}
        </div>

        <div className="toolbar-group" style={{ flexWrap: 'wrap', gap: 6 }}>
          <div className="toolbar-search-wrap" style={{ position: 'relative', display: 'inline-flex', alignItems: 'center' }}>
            <Search size={13} className="muted" style={{ position: 'absolute', left: 9, pointerEvents: 'none' }} />
            <input
              type="search"
              className="input"
              aria-label={`Search ${activeIndex === 'NIFTY50' ? 'Nifty 50' : activeIndex === 'NIFTY100' ? 'Nifty 100' : 'Nifty 500'} stocks`}
              placeholder={`Search ${activeIndex === 'NIFTY50' ? 'Nifty 50' : activeIndex === 'NIFTY100' ? 'Nifty 100' : 'Nifty 500'}...`}
              value={query}
              onChange={(e) => { setQuery(e.target.value); onResetPage(); }}
              style={{ paddingLeft: 28, width: 195 }}
            />
          </div>

          <select className="select" aria-label="Filter by sector" value={sectorFilter} onChange={(e) => { setSectorFilter(e.target.value); onResetPage(); }}>
            <option value="ALL">All sectors ({sectors.length})</option>
            {sectors.map((s) => (
              <option key={s.sector} value={s.sector}>{s.sector} ({s.count})</option>
            ))}
          </select>

          <select className="select" aria-label="Filter by signal" value={signalFilter} onChange={(e) => { setSignalFilter(e.target.value); onResetPage(); }}>
            {SIGNALS.map((s) => (
              <option key={s} value={s}>{s === 'ALL' ? 'All signals' : s}</option>
            ))}
          </select>

          <select className="select" aria-label="Filter by ownership" value={ownerFilter} onChange={(e) => { setOwnerFilter(e.target.value); onResetPage(); }}>
            <option value="ALL">All stocks</option>
            <option value="OWNED">In my portfolio ({summary.ownedCount ?? 0})</option>
            <option value="NOT_OWNED">Not in portfolio</option>
            <option value="WATCH">In watchlist</option>
          </select>

          <select className="select" aria-label="Filter by technical setup" value={techQuick} onChange={(e) => { setTechQuick(e.target.value); onResetPage(); }}>
            <option value="ALL">All technical setups</option>
            <option value="OVERSOLD">Oversold (RSI &lt; 35)</option>
            <option value="OVERBOUGHT">Overbought (RSI ≥ 70)</option>
            <option value="GOLDEN">Golden Cross (50 &gt; 200)</option>
            <option value="SQUEEZE">Bollinger Squeeze</option>
            <option value="TTM_SQUEEZE">TTM Keltner Squeeze</option>
            <option value="ICHI_BULL">Above Ichimoku Cloud</option>
            <option value="NEAR_LOW">Near 52W Low (≤10%)</option>
          </select>

          <select className="select" aria-label="Sort Nifty stocks" value={sortBy} onChange={(e) => setSortBy(e.target.value)}>
            <option value="mcap_desc">Sort: Market Cap</option>
            <option value="score_desc">Sort: Score (High→Low)</option>
            <option value="score_asc">Sort: Score (Low→High)</option>
            <option value="day_desc">Sort: Day Gainers</option>
            <option value="day_asc">Sort: Day Losers</option>
            <option value="ret1y_desc">Sort: 1Y Return</option>
            <option value="pe_asc">Sort: P/E (Lowest)</option>
            <option value="roe_desc">Sort: ROE (Highest)</option>
            <option value="rsi_asc">Sort: RSI (Oversold)</option>
            <option value="rsi_desc">Sort: RSI (Overbought)</option>
            <option value="sym_asc">Sort: Symbol A–Z</option>
          </select>
        </div>
      </div>

      <div className="muted num" style={{ fontSize: 'var(--text-xs)', display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
        <span>Showing <strong>{displayedCount}</strong> of <strong>{filteredCount}</strong> matching stocks ({totalCount} total in {activeIndex})</span>
        <span>Click any row to open its full chart, Fibonacci, S/R levels, 29 technicals &amp; 20 fundamentals.</span>
      </div>
    </>
  );
});

export default NiftyIndiaControls;
