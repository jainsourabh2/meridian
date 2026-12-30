import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Globe, Loader2, RefreshCw, Search } from 'lucide-react';
import IndicatorCustomizer from './IndicatorCustomizer';
import UsIndicesTable from './UsIndicesTable';
import ScoringProfileBar from './ScoringProfileBar';
import { applyScoringProfileToStocks, cmpNullableMetric, resolveScoringProfile } from '../utils/scoringProfiles';
import { getVisibleIndicators } from '../utils/indicatorCatalog';
import { comparableFundNum } from '../utils/indicatorFundamentals';
import { apiGet, apiPost } from '../utils/api';
import { fmtDateTime, fmtPct, SIGNAL_FILTER_OPTIONS as SIGNALS } from '../utils/format';
import { safePositiveFx } from '../utils/planningMath';
import { optNum } from '../utils/safePrimitives';
import { useMountedRef } from '../hooks/useMountedRef';
import { useBusyKeys } from '../hooks/useBusyKeys';
import LoadErrorBanner from './LoadErrorBanner';

const PortfolioTreemap = lazy(() => import('./PortfolioTreemap'));

const PAGE_SIZE = 50;

export default function UsIndicesPanel({
  isAdmin = false,
  pricesEpoch = 0,
  usCurrency = 'USD',
  fxRate = 86,
  hiddenIndicators = [],
  onUpdateHiddenIndicators,
  scoringProfile,
  onUpdateScoringProfile,
  onSelectIndexStock,
  onOpenIndexChart,
  onAddWatchlist,
  onToast,
}) {
  const [activeIndex, setActiveIndex] = useState('NASDAQ100');
  const [viewMode, setViewMode] = useState('overview'); // 'overview' | 'fundamentals' | 'technicals'
  const [data, setData] = useState(null);
  const [dataMeta, setDataMeta] = useState({ index: '', full: false, epoch: -1 });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [rebuilding, setRebuilding] = useState(false);
  const [query, setQuery] = useState('');
  const [sectorFilter, setSectorFilter] = useState('ALL');
  const [signalFilter, setSignalFilter] = useState('ALL');
  const [ownerFilter, setOwnerFilter] = useState('ALL');
  const [sortBy, setSortBy] = useState('mcap_desc');
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [addedSyms, setAddedSyms] = useState(() => new Set());
  const { isBusy: isWatchBusy, runBusy: runWatchBusy } = useBusyKeys();
  const reqIdRef = useRef(0);
  const mountedRef = useMountedRef();

  const needsFullFields = useMemo(
    () => viewMode !== 'overview' || !resolveScoringProfile(scoringProfile).isDefault,
    [viewMode, scoringProfile]
  );
  const needsFullRef = useRef(needsFullFields);
  needsFullRef.current = needsFullFields;
  const dataMetaRef = useRef(dataMeta);
  dataMetaRef.current = dataMeta;

  const loadIndex = useCallback(async (idx, fresh = false, forceFull = false) => {
    const wantFull = forceFull || needsFullRef.current;
    const id = ++reqIdRef.current;
    setLoading(true);
    setLoadError('');
    try {
      const qs = wantFull
        ? `/api/indices/us?index=${encodeURIComponent(idx)}`
        : `/api/indices/us?index=${encodeURIComponent(idx)}&fields=overview`;
      const r = await apiGet(qs, fresh ? { fresh: true } : undefined);
      if (reqIdRef.current !== id) return;
      if (r?.ok) {
        setData(r);
        setDataMeta({ index: idx, full: wantFull, epoch: pricesEpoch });
        setAddedSyms((prev) => (prev.size ? new Set() : prev));
      }
      else if (!r?.aborted) {
        const msg = r?.error || 'Could not load US index data';
        setLoadError(msg);
        onToast?.(msg);
      }
    } finally {
      if (reqIdRef.current === id) setLoading(false);
    }
  }, [onToast, pricesEpoch]);

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
    setSectorFilter('ALL');
  }, [activeIndex]);

  const activeIndexRef = useRef(activeIndex);
  activeIndexRef.current = activeIndex;

  useEffect(() => {
    const cur = dataMetaRef.current;
    if (cur.index === activeIndex && cur.epoch === pricesEpoch && (cur.full || !needsFullFields)) {
      return undefined;
    }
    loadIndex(activeIndex, false, needsFullFields);
    return () => { reqIdRef.current += 1; };
  }, [activeIndex, pricesEpoch, needsFullFields, loadIndex]);

  const handleRefreshPrices = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      const r = await apiPost('/api/indices/us/refresh', { mode: 'prices' });
      if (!mountedRef.current) return;
      if (r.ok) {
        await loadIndex(activeIndexRef.current);
        if (mountedRef.current) {
          onToast?.(r.cached ? 'US index prices are already up to date' : `Refreshed live prices for ${r.updatedCount ?? 0} US stocks`);
        }
      } else if (!r?.aborted) {
        onToast?.(r?.error || 'Could not refresh US prices');
      }
    } finally {
      if (mountedRef.current) setRefreshing(false);
    }
  };

  const handleFullRebuild = async () => {
    if (rebuilding) return;
    setRebuilding(true);
    try {
      onToast?.('Syncing Nasdaq 100 & S&P 500 constituents, ratios, and 1Y charts (~20s)...');
      const r = await apiPost('/api/indices/us/refresh', { mode: 'full' });
      if (!mountedRef.current) return;
      if (r.ok) {
        await loadIndex(activeIndexRef.current);
        if (mountedRef.current) {
          onToast?.(`Synced ${r.totalStocks ?? 500} US stocks (${r.chartsSaved ?? 0} 1Y charts)`);
        }
      } else if (!r?.aborted) {
        onToast?.(r?.error || 'Full US sync failed');
      }
    } finally {
      if (mountedRef.current) setRebuilding(false);
    }
  };

  const rawItems = data?.items || [];
  const items = useMemo(
    () => applyScoringProfileToStocks(rawItems, scoringProfile),
    [rawItems, scoringProfile]
  );
  const summary = useMemo(() => {
    const base = data?.summary || {};
    if (!items.length) return base;
    let strongBuys = 0;
    let buys = 0;
    let holds = 0;
    let sells = 0;
    let scoreSum = 0;
    let scoreCount = 0;
    for (const st of items) {
      if (st.signal === 'Strong Buy') strongBuys += 1;
      else if (st.signal === 'Buy') buys += 1;
      else if (st.signal === 'Hold') holds += 1;
      else if (st.signal === 'Sell' || st.signal === 'Strong Sell') sells += 1;
      const sc = optNum(st.score);
      if (sc != null) {
        scoreSum += sc;
        scoreCount += 1;
      }
    }
    return {
      ...base,
      strongBuys,
      buys,
      holds,
      sells,
      avgScore: scoreCount > 0 ? Number((scoreSum / scoreCount).toFixed(1)) : (base.avgScore ?? null),
    };
  }, [data?.summary, items]);
  const sectors = data?.sectors || [];
  const benchmarks = data?.benchmarks || [];
  const effectiveFx = safePositiveFx(data?.fxRate, safePositiveFx(fxRate, 86));
  const showUsd = usCurrency === 'USD';
  const visibleFund = useMemo(
    () => getVisibleIndicators('fundamental', hiddenIndicators),
    [hiddenIndicators]
  );
  const visibleTech = useMemo(
    () => getVisibleIndicators('technical', hiddenIndicators),
    [hiddenIndicators]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items
      .filter((st) => {
        if (sectorFilter !== 'ALL' && st.sector !== sectorFilter) return false;
        if (signalFilter !== 'ALL' && st.signal !== signalFilter) return false;
        if (ownerFilter === 'OWNED' && !st.inPortfolio) return false;
        if (ownerFilter === 'NOT_OWNED' && st.inPortfolio) return false;
        if (ownerFilter === 'WATCH' && !st.inWatchlist && !addedSyms.has(st.sym)) return false;
        if (q && !(st.sym || '').toLowerCase().includes(q) && !(st.name || '').toLowerCase().includes(q) && !(st.sector || '').toLowerCase().includes(q)) return false;
        return true;
      })
      .sort((a, b) => {
        const cmpNullLast = (x, y, dir = 'desc') => cmpNullableMetric(x, y, a.sym, b.sym, dir);
        if (sortBy === 'mcap_desc') return cmpNullLast(a.mcapUsd, b.mcapUsd, 'desc');
        if (sortBy === 'score_desc') return cmpNullLast(a.score, b.score, 'desc');
        if (sortBy === 'day_desc') return cmpNullLast(a.dayPct, b.dayPct, 'desc');
        if (sortBy === 'day_asc') return cmpNullLast(a.dayPct, b.dayPct, 'asc');
        if (sortBy === 'ret1y_desc') return cmpNullLast(a.tech?.ret1Y, b.tech?.ret1Y, 'desc');
        if (sortBy === 'rsi_asc') return cmpNullLast(a.tech?.rsi, b.tech?.rsi, 'asc');
        if (sortBy === 'pe_asc') {
          const pa = comparableFundNum(a.fundamentals, 'pe');
          const pb = comparableFundNum(b.fundamentals, 'pe');
          const va = pa != null && pa > 0 ? pa : Infinity;
          const vb = pb != null && pb > 0 ? pb : Infinity;
          if (va === vb) return (a.sym || '').localeCompare(b.sym || '');
          return va - vb;
        }
        return (a.sym || '').localeCompare(b.sym || '');
      });
  }, [items, query, sectorFilter, signalFilter, ownerFilter, sortBy, addedSyms]);

  const displayed = useMemo(() => filtered.slice(0, visibleCount), [filtered, visibleCount]);
  const lastPriceTs = data?.status?.pricesUpdatedAt || data?.status?.updatedAt || null;

  const handleQuickWatch = useCallback((e, st) => {
    e.stopPropagation();
    if (!onAddWatchlist) return;
    runWatchBusy(st.sym, async () => {
      const ok = await onAddWatchlist([st.sym], st.exch || 'NASDAQ', st.tech?.s1 || null, `Added from ${activeIndexRef.current}`, { [st.sym]: st });
      if (ok !== false && mountedRef.current) setAddedSyms((prev) => new Set(prev).add(st.sym));
    });
  }, [onAddWatchlist, mountedRef, runWatchBusy]);

  const handleShowMore = useCallback(() => setVisibleCount((n) => n + PAGE_SIZE), []);
  const handleShowAll = useCallback(() => setVisibleCount(filtered.length), [filtered.length]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Globe size={15} className="muted" />
          <span className="muted" style={{ fontSize: 'var(--text-xs)' }}>
            Showing US prices in <strong>{showUsd ? 'USD ($)' : `INR (₹ @ ${effectiveFx.toFixed(2)})`}</strong>
            {lastPriceTs ? ` · Updated ${fmtDateTime(lastPriceTs)}` : ''}
          </span>
        </div>
        <div style={{ display: 'inline-flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-primary" onClick={handleRefreshPrices} disabled={refreshing || rebuilding}>
            {refreshing ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />}
            {refreshing ? 'Refreshing...' : 'Refresh US prices'}
          </button>
          {isAdmin && (
            <button type="button" className="btn" onClick={handleFullRebuild} disabled={rebuilding || refreshing}>
              {rebuilding ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />}
              {rebuilding ? 'Syncing...' : 'Sync US ratios & 1Y OHLCV'}
            </button>
          )}
        </div>
      </div>

      {/* US Benchmark Cards */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(220px, 100%), 1fr))', gap: 10 }}>
        {[
          { code: 'NASDAQ100', fallback: 'Nasdaq 100', count: data?.status?.nasdaq100 || 101 },
          { code: 'SP500', fallback: 'S&P 500 (SPY Proxy)', count: data?.status?.sp500 || 503 },
        ].map(({ code, fallback, count }) => {
          const b = benchmarks.find((x) => x.code === code);
          const active = activeIndex === code;
          const up = (b?.pctChange ?? 0) >= 0;
          return (
            <button
              key={code}
              type="button"
              aria-pressed={active}
              onClick={() => setActiveIndex(code)}
              style={{
                textAlign: 'left',
                padding: '12px 14px',
                borderRadius: 10,
                border: active ? '2px solid var(--accent)' : '1px solid var(--border)',
                background: active ? 'var(--accent-soft)' : 'var(--surface)',
                cursor: 'pointer',
                font: 'inherit',
                color: 'var(--ink)',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'stretch',
                gap: 4,
              }}
            >
              <span style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <strong style={{ fontSize: 'var(--text-sm)' }}>{b?.name || fallback}</strong>
                <span className="mkt-tag mkt-tag-us">{count} stocks</span>
              </span>
              <span className="num" style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
                <span style={{ fontSize: '1.15rem', fontWeight: 700 }}>
                  {b?.lastValue != null && b.lastValue !== '' && typeof b.lastValue !== 'boolean' && Number.isFinite(Number(b.lastValue)) && Number(b.lastValue) > 0
                    ? Number(b.lastValue).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
                    : '-'}
                </span>
                {b && (
                  <span className={up ? 'pos' : 'neg'} style={{ fontSize: 'var(--text-xs)', fontWeight: 600 }}>
                    {fmtPct(b.pctChange, true, 2)}
                  </span>
                )}
              </span>
            </button>
          );
        })}
      </div>

      <div className="admin-kpis num">
        <div className="admin-kpi">
          <span>Advances / Declines</span>
          <strong><span className="pos">{summary.advances ?? 0}</span> / <span className="neg">{summary.declines ?? 0}</span></strong>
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
          <span>In your US portfolio</span>
          <strong>{summary.ownedCount ?? 0} / {summary.total ?? 0}</strong>
          <small>1Y OHLCV for Nasdaq 100 &amp; megacaps</small>
        </div>
      </div>

      <ScoringProfileBar scoringProfile={scoringProfile} onSaveProfile={onUpdateScoringProfile} compact />

      <div className="toolbar" style={{ padding: 0, border: 'none', flexWrap: 'wrap', gap: 8 }}>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <div className="segmented" role="tablist" aria-label="US indicator view">
            <button type="button" role="tab" aria-selected={viewMode === 'overview'} className={`seg-btn ${viewMode === 'overview' ? 'active' : ''}`} onClick={() => setViewMode('overview')}>Overview</button>
            <button type="button" role="tab" aria-selected={viewMode === 'fundamentals'} className={`seg-btn ${viewMode === 'fundamentals' ? 'active' : ''}`} onClick={() => setViewMode('fundamentals')}>Fundamentals ({visibleFund.length})</button>
            <button type="button" role="tab" aria-selected={viewMode === 'technicals'} className={`seg-btn ${viewMode === 'technicals' ? 'active' : ''}`} onClick={() => setViewMode('technicals')}>Technicals ({visibleTech.length})</button>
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
            <input type="search" className="input" aria-label={`Search ${activeIndex === 'NASDAQ100' ? 'Nasdaq 100' : 'S&P 500'} stocks`} placeholder={`Search ${activeIndex === 'NASDAQ100' ? 'Nasdaq 100' : 'S&P 500'}...`} value={query} onChange={(e) => { setQuery(e.target.value); setVisibleCount(PAGE_SIZE); }} style={{ paddingLeft: 28, width: 190 }} />
          </div>
          <select className="select" aria-label="Filter US stocks by sector" value={sectorFilter} onChange={(e) => { setSectorFilter(e.target.value); setVisibleCount(PAGE_SIZE); }}>
            <option value="ALL">All sectors ({sectors.length})</option>
            {sectors.map((s) => <option key={s.sector} value={s.sector}>{s.sector} ({s.count})</option>)}
          </select>
          <select className="select" aria-label="Filter US stocks by signal" value={signalFilter} onChange={(e) => { setSignalFilter(e.target.value); setVisibleCount(PAGE_SIZE); }}>
            {SIGNALS.map((s) => <option key={s} value={s}>{s === 'ALL' ? 'All signals' : s}</option>)}
          </select>
          <select className="select" aria-label="Filter US stocks by ownership" value={ownerFilter} onChange={(e) => { setOwnerFilter(e.target.value); setVisibleCount(PAGE_SIZE); }}>
            <option value="ALL">All stocks</option>
            <option value="OWNED">In my portfolio ({summary.ownedCount ?? 0})</option>
            <option value="NOT_OWNED">Not owned</option>
            <option value="WATCH">In watchlist</option>
          </select>
          <select className="select" aria-label="Sort US stocks" value={sortBy} onChange={(e) => setSortBy(e.target.value)}>
            <option value="mcap_desc">Sort: Market Cap</option>
            <option value="score_desc">Sort: Score</option>
            <option value="day_desc">Sort: Day Gainers</option>
            <option value="day_asc">Sort: Day Losers</option>
            <option value="ret1y_desc">Sort: 1Y Return</option>
            <option value="pe_asc">Sort: P/E (Lowest)</option>
            <option value="rsi_asc">Sort: RSI (Oversold)</option>
            <option value="sym_asc">Sort: Symbol A–Z</option>
          </select>
        </div>
      </div>

      <LoadErrorBanner error={loadError} onRetry={() => loadIndex(activeIndex, true)} retrying={loading} />

      {loading && !data ? (
        <div className="empty-state">Loading {activeIndex} stocks...</div>
      ) : filtered.length === 0 ? (
        loadError && items.length === 0 ? null : <div className="empty-state">No US index stocks match your active filters.</div>
      ) : viewMode === 'heatmap' ? (
        <Suspense fallback={<div className="empty-state">Loading heatmap…</div>}>
          <PortfolioTreemap
            items={filtered}
            sizeBy="mcap"
            defaultColorBy="dayPct"
            title={`${activeIndex === 'NASDAQ100' ? 'Nasdaq 100' : 'S&P 500'} Market-Cap Heatmap`}
            subtitle="Sized by market capitalization, grouped by sector"
            usCurrency={usCurrency}
            fxRate={effectiveFx}
            onSelectStock={onSelectIndexStock}
          />
        </Suspense>
      ) : (
        <UsIndicesTable
          viewMode={viewMode}
          displayed={displayed}
          filteredCount={filtered.length}
          visibleCount={visibleCount}
          pageSize={PAGE_SIZE}
          addedSyms={addedSyms}
          isWatchBusy={isWatchBusy}
          usCurrency={usCurrency}
          showUsd={showUsd}
          effectiveFx={effectiveFx}
          visibleFund={visibleFund}
          visibleTech={visibleTech}
          onSelectIndexStock={onSelectIndexStock}
          onOpenIndexChart={onOpenIndexChart}
          onAddWatchlist={onAddWatchlist}
          onQuickWatch={handleQuickWatch}
          onShowMore={handleShowMore}
          onShowAll={handleShowAll}
        />
      )}
    </div>
  );
}
