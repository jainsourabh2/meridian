import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BarChart3, Loader2, RefreshCw } from 'lucide-react';
import NiftyBenchmarkStrip from './NiftyBenchmarkStrip';
import NiftyIndiaControls from './NiftyIndiaControls';
import NiftyIndiaTable from './NiftyIndiaTable';
import { applyScoringProfileToStocks, cmpNullableMetric, resolveScoringProfile } from '../utils/scoringProfiles';
import { getVisibleIndicators } from '../utils/indicatorCatalog';
import { comparableFundNum } from '../utils/indicatorFundamentals';
import { apiGet, apiPost } from '../utils/api';
import { fmtDateTime } from '../utils/format';
import { optNum } from '../utils/safePrimitives';
import { useSyncedSubTab } from '../hooks/useSyncedSubTab';
import { useMountedRef } from '../hooks/useMountedRef';
import { useBusyKeys } from '../hooks/useBusyKeys';
import LoadErrorBanner from './LoadErrorBanner';

const UsIndicesPanel = lazy(() => import('./UsIndicesPanel'));
const IndicesScannerPanel = lazy(() => import('./IndicesScannerPanel'));
const SectorRotationPanel = lazy(() => import('./SectorRotationPanel'));
const BacktesterPanel = lazy(() => import('./BacktesterPanel'));
const MarketBreadthPanel = lazy(() => import('./MarketBreadthPanel'));
const CustomScreenerPanel = lazy(() => import('./CustomScreenerPanel'));
const PortfolioTreemap = lazy(() => import('./PortfolioTreemap'));

const PAGE_SIZE = 50;

const VALID_INDICES_SECTIONS = new Set(['india', 'us', 'breadth', 'screener', 'scanner', 'rotation', 'backtest']);

export default function NiftyIndicesTab({
  isAdmin = false,
  pricesEpoch = 0,
  pricesRefreshing = false,
  usCurrency = 'USD',
  fxRate = 86,
  subTabJump = null,
  onSubTabChange,
  hiddenIndicators = [],
  onUpdateHiddenIndicators,
  scoringProfile,
  onUpdateScoringProfile,
  onRefreshAllPrices,
  onSelectIndexStock,
  onOpenIndexChart,
  onAddWatchlist,
  onToast,
}) {
  const [section, setSection] = useSyncedSubTab('indices', 'india', VALID_INDICES_SECTIONS, subTabJump, onSubTabChange);
  const [activeIndex, setActiveIndex] = useState('NIFTY50');
  const [viewMode, setViewMode] = useState('overview'); // 'overview' | 'fundamentals' | 'technicals'
  const [data, setData] = useState(null);
  const [dataMeta, setDataMeta] = useState({ index: '', full: false, epoch: -1 });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [refreshingLocal, setRefreshingLocal] = useState(false);
  const [rebuilding, setRebuilding] = useState(false);

  const [query, setQuery] = useState('');
  const [sectorFilter, setSectorFilter] = useState('ALL');
  const [signalFilter, setSignalFilter] = useState('ALL');
  const [ownerFilter, setOwnerFilter] = useState('ALL'); // 'ALL' | 'OWNED' | 'NOT_OWNED' | 'WATCH'
  const [techQuick, setTechQuick] = useState('ALL'); // 'ALL' | 'OVERSOLD' | 'OVERBOUGHT' | 'GOLDEN' | 'SQUEEZE' | 'NEAR_LOW'
  const [sortBy, setSortBy] = useState('mcap_desc');
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [addedSyms, setAddedSyms] = useState(() => new Set());
  const { isBusy: isWatchBusy, runBusy: runWatchBusy } = useBusyKeys();
  const reqIdRef = useRef(0);
  const mountedRef = useMountedRef();
  const activeIndexRef = useRef(activeIndex);
  activeIndexRef.current = activeIndex;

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
        ? `/api/indices?index=${encodeURIComponent(idx)}`
        : `/api/indices?index=${encodeURIComponent(idx)}&fields=overview`;
      const r = await apiGet(qs, fresh ? { fresh: true } : undefined);
      if (!mountedRef.current || reqIdRef.current !== id) return;
      if (r?.ok) {
        setData(r);
        setDataMeta({ index: idx, full: wantFull, epoch: pricesEpoch });
        setAddedSyms((prev) => (prev.size ? new Set() : prev));
      }
      else if (!r?.aborted) {
        const msg = r?.error || 'Could not load Nifty index data';
        setLoadError(msg);
        onToast?.(msg);
      }
    } finally {
      if (mountedRef.current && reqIdRef.current === id) setLoading(false);
    }
  }, [mountedRef, onToast, pricesEpoch]);

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
    setSectorFilter('ALL');
  }, [activeIndex]);

  useEffect(() => {
    if (section !== 'india') return () => { reqIdRef.current += 1; };
    const cur = dataMetaRef.current;
    // Skip refetch if we already hold full fields for the active index at this pricesEpoch
    if (cur.index === activeIndex && cur.epoch === pricesEpoch && (cur.full || !needsFullFields)) {
      return undefined;
    }
    loadIndex(activeIndex, false, needsFullFields);
    return () => { reqIdRef.current += 1; };
  }, [section, activeIndex, pricesEpoch, needsFullFields, loadIndex]);

  const handleRefreshPrices = async () => {
    if (refreshingLocal || rebuilding) return;
    setRefreshingLocal(true);
    try {
      const r = await apiPost('/api/indices/refresh', { mode: 'prices' });
      if (!mountedRef.current) return;
      if (r.ok) {
        await loadIndex(activeIndexRef.current);
        if (!mountedRef.current) return;
        onToast?.(
          r.cached
            ? 'Nifty 500 prices are already up to date'
            : `Refreshed live prices for ${r.updatedCount ?? 0} Nifty 500 stocks`
        );
        // Also kick off portfolio price refresh if caller provided unified handler
        if (onRefreshAllPrices) {
          onRefreshAllPrices({ silent: true, mode: 'manual', includeIn: true, includeUs: true, skipNifty: true });
        }
      } else if (!r?.aborted) {
        onToast?.(r?.error || 'Could not refresh Nifty prices');
      }
    } finally {
      if (mountedRef.current) setRefreshingLocal(false);
    }
  };

  const handleFullRebuild = async () => {
    if (rebuilding || refreshingLocal) return;
    setRebuilding(true);
    try {
      onToast?.('Rebuilding Nifty 50 / 100 / 500 fundamentals & 1Y technicals (~15–20s)...');
      const r = await apiPost('/api/indices/refresh', { mode: 'full' });
      if (!mountedRef.current) return;
      if (r.ok) {
        await loadIndex(activeIndexRef.current);
        if (!mountedRef.current) return;
        onToast?.(`Rebuilt ${r.totalStocks ?? 500} Nifty stocks (${r.chartsSaved ?? 0} 1Y charts)`);
      } else if (!r?.aborted) {
        onToast?.(r?.error || 'Full rebuild failed');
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

  const visibleFundCount = useMemo(
    () => getVisibleIndicators('fundamental', hiddenIndicators).length,
    [hiddenIndicators]
  );
  const visibleTechCount = useMemo(
    () => getVisibleIndicators('technical', hiddenIndicators).length,
    [hiddenIndicators]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items
      .filter((st) => {
        const t = st.tech || {};
        if (sectorFilter !== 'ALL' && st.sector !== sectorFilter) return false;
        if (signalFilter !== 'ALL' && st.signal !== signalFilter) return false;
        if (ownerFilter === 'OWNED' && !st.inPortfolio) return false;
        if (ownerFilter === 'NOT_OWNED' && st.inPortfolio) return false;
        if (ownerFilter === 'WATCH' && !st.inWatchlist && !addedSyms.has(st.sym)) return false;
        const rsiN = optNum(t.rsi);
        const fromLoN = optNum(t.fromLo);
        if (techQuick === 'OVERSOLD' && (rsiN == null || rsiN >= 35)) return false;
        if (techQuick === 'OVERBOUGHT' && (rsiN == null || rsiN < 70)) return false;
        if (techQuick === 'GOLDEN' && t.cross !== 'Golden') return false;
        if (techQuick === 'SQUEEZE' && !t.bbSqueeze) return false;
        if (techQuick === 'TTM_SQUEEZE' && !t.kcSqueeze) return false;
        if (techQuick === 'ICHI_BULL' && t.ichimokuBias !== 'Above Cloud') return false;
        if (techQuick === 'NEAR_LOW' && (fromLoN == null || fromLoN > 10)) return false;
        if (
          q &&
          !(st.sym || '').toLowerCase().includes(q) &&
          !(st.name || '').toLowerCase().includes(q) &&
          !(st.sector || '').toLowerCase().includes(q)
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        const cmpNullLast = (x, y, dir = 'desc') => cmpNullableMetric(x, y, a.sym, b.sym, dir);
        if (sortBy === 'mcap_desc') return cmpNullLast(a.mcapCr, b.mcapCr, 'desc');
        if (sortBy === 'score_desc') return cmpNullLast(a.score, b.score, 'desc');
        if (sortBy === 'score_asc') return cmpNullLast(a.score, b.score, 'asc');
        if (sortBy === 'day_desc') return cmpNullLast(a.dayPct, b.dayPct, 'desc');
        if (sortBy === 'day_asc') return cmpNullLast(a.dayPct, b.dayPct, 'asc');
        if (sortBy === 'ret1y_desc') return cmpNullLast(a.tech?.ret1Y, b.tech?.ret1Y, 'desc');
        if (sortBy === 'rsi_asc') return cmpNullLast(a.tech?.rsi, b.tech?.rsi, 'asc');
        if (sortBy === 'rsi_desc') return cmpNullLast(a.tech?.rsi, b.tech?.rsi, 'desc');
        if (sortBy === 'pe_asc') {
          const pa = comparableFundNum(a.fundamentals, 'pe');
          const pb = comparableFundNum(b.fundamentals, 'pe');
          const va = pa != null && pa > 0 ? pa : Infinity;
          const vb = pb != null && pb > 0 ? pb : Infinity;
          if (va === vb) return (a.sym || '').localeCompare(b.sym || '');
          return va - vb;
        }
        if (sortBy === 'roe_desc') {
          return cmpNullLast(comparableFundNum(a.fundamentals, 'roe'), comparableFundNum(b.fundamentals, 'roe'), 'desc');
        }
        if (sortBy === 'sym_asc') return (a.sym || '').localeCompare(b.sym || '');
        return 0;
      });
  }, [items, query, sectorFilter, signalFilter, ownerFilter, techQuick, sortBy, addedSyms]);

  const displayed = useMemo(() => filtered.slice(0, visibleCount), [filtered, visibleCount]);
  const isBusy = refreshingLocal || pricesRefreshing;
  const lastPriceTs = data?.status?.pricesUpdatedAt || data?.status?.updatedAt || null;

  const handleQuickWatch = useCallback((e, st) => {
    e.stopPropagation();
    if (!onAddWatchlist) return;
    runWatchBusy(st.sym, async () => {
      const ok = await onAddWatchlist(
        [st.sym],
        'NSE',
        st.tech?.s1 || null,
        `Added from ${activeIndexRef.current}`,
        { [st.sym]: st }
      );
      if (ok !== false && mountedRef.current) {
        setAddedSyms((prev) => new Set(prev).add(st.sym));
      }
    });
  }, [onAddWatchlist, mountedRef, runWatchBusy]);

  const openStock = useCallback((st) => {
    if (onSelectIndexStock) onSelectIndexStock(st);
  }, [onSelectIndexStock]);

  const openChart = useCallback((e, st) => {
    e.stopPropagation();
    if (onOpenIndexChart) onOpenIndexChart(st);
  }, [onOpenIndexChart]);

  const handleResetPage = useCallback(() => setVisibleCount(PAGE_SIZE), []);
  const handleShowMore = useCallback(() => setVisibleCount((n) => n + PAGE_SIZE), []);
  const handleShowAll = useCallback(() => setVisibleCount(filtered.length), [filtered.length]);

  return (
    <section className="sheet">
      <div className="sheet-head">
        <div>
          <h2 className="sheet-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <BarChart3 size={18} /> Market indices, scanners &amp; backtester
          </h2>
          <p className="sheet-desc">
            Monitor India Nifty 50/100/500 and US Nasdaq 100/S&amp;P 500 stocks, scan 500 charts for patterns &amp; breakouts, track sector rotation (RRG), and backtest multi-factor screens.
          </p>
        </div>
        {section === 'india' && (
          <div style={{ display: 'inline-flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            {lastPriceTs && (
              <span className="muted num" style={{ fontSize: 'var(--text-xs)' }}>
                Prices {fmtDateTime(lastPriceTs)}
              </span>
            )}
            <button type="button" className="btn btn-primary" onClick={handleRefreshPrices} disabled={isBusy || rebuilding}>
              {isBusy ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />}
              {isBusy ? 'Refreshing...' : 'Refresh prices'}
            </button>
            {isAdmin && (
              <button type="button" className="btn" onClick={handleFullRebuild} disabled={rebuilding || isBusy} title="Re-fetch official NSE index lists, 10 fundamental ratios, and 1-year daily OHLCV technicals for all 500 stocks">
                {rebuilding ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />}
                {rebuilding ? 'Rebuilding...' : 'Sync ratios & 1Y OHLCV'}
              </button>
            )}
          </div>
        )}
      </div>

      <div className="sheet-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div className="segmented segmented-scroll" role="tablist" aria-label="Indices workspace mode" style={{ alignSelf: 'flex-start' }}>
          <button type="button" role="tab" aria-selected={section === 'india'} className={`seg-btn ${section === 'india' ? 'active' : ''}`} onClick={() => setSection('india')}>Nifty 50 / 100 / 500</button>
          <button type="button" role="tab" aria-selected={section === 'us'} className={`seg-btn ${section === 'us' ? 'active' : ''}`} onClick={() => setSection('us')}>US: Nasdaq 100 / S&amp;P 500</button>
          <button type="button" role="tab" aria-selected={section === 'breadth'} className={`seg-btn ${section === 'breadth' ? 'active' : ''}`} onClick={() => setSection('breadth')}>Breadth &amp; Regime</button>
          <button type="button" role="tab" aria-selected={section === 'screener'} className={`seg-btn ${section === 'screener' ? 'active' : ''}`} onClick={() => setSection('screener')}>Custom Screener</button>
          <button type="button" role="tab" aria-selected={section === 'scanner'} className={`seg-btn ${section === 'scanner' ? 'active' : ''}`} onClick={() => setSection('scanner')}>Pattern Scanner</button>
          <button type="button" role="tab" aria-selected={section === 'rotation'} className={`seg-btn ${section === 'rotation' ? 'active' : ''}`} onClick={() => setSection('rotation')}>Sector Rotation (RRG)</button>
          <button type="button" role="tab" aria-selected={section === 'backtest'} className={`seg-btn ${section === 'backtest' ? 'active' : ''}`} onClick={() => setSection('backtest')}>1Y Backtester</button>
        </div>

        {section !== 'india' ? (
          <Suspense fallback={<div className="empty-state">Loading section…</div>}>
            {section === 'us' ? (
              <UsIndicesPanel
                isAdmin={isAdmin}
                pricesEpoch={pricesEpoch}
                usCurrency={usCurrency}
                fxRate={fxRate}
                hiddenIndicators={hiddenIndicators}
                onUpdateHiddenIndicators={onUpdateHiddenIndicators}
                scoringProfile={scoringProfile}
                onUpdateScoringProfile={onUpdateScoringProfile}
                onSelectIndexStock={onSelectIndexStock}
                onOpenIndexChart={onOpenIndexChart}
                onAddWatchlist={onAddWatchlist}
                onToast={onToast}
              />
            ) : section === 'breadth' ? (
              <MarketBreadthPanel pricesEpoch={pricesEpoch} onToast={onToast} />
            ) : section === 'screener' ? (
              <CustomScreenerPanel
                usCurrency={usCurrency}
                fxRate={fxRate}
                onSelectIndexStock={onSelectIndexStock}
                onAddWatchlist={onAddWatchlist}
                onToast={onToast}
              />
            ) : section === 'scanner' ? (
              <IndicesScannerPanel
                onSelectIndexStock={onSelectIndexStock}
                onOpenIndexChart={onOpenIndexChart}
                onToast={onToast}
              />
            ) : section === 'rotation' ? (
              <SectorRotationPanel
                onSelectIndexStock={onSelectIndexStock}
                onToast={onToast}
              />
            ) : (
              <BacktesterPanel
                onSelectIndexStock={onSelectIndexStock}
                onToast={onToast}
              />
            )}
          </Suspense>
        ) : (
        <>
        <NiftyBenchmarkStrip
          benchmarks={benchmarks}
          activeIndex={activeIndex}
          onSelectIndex={setActiveIndex}
        />

        <NiftyIndiaControls
          summary={summary}
          activeIndex={activeIndex}
          scoringProfile={scoringProfile}
          onUpdateScoringProfile={onUpdateScoringProfile}
          viewMode={viewMode}
          setViewMode={setViewMode}
          visibleFundCount={visibleFundCount}
          visibleTechCount={visibleTechCount}
          hiddenIndicators={hiddenIndicators}
          onUpdateHiddenIndicators={onUpdateHiddenIndicators}
          query={query}
          setQuery={setQuery}
          sectorFilter={sectorFilter}
          setSectorFilter={setSectorFilter}
          sectors={sectors}
          signalFilter={signalFilter}
          setSignalFilter={setSignalFilter}
          ownerFilter={ownerFilter}
          setOwnerFilter={setOwnerFilter}
          techQuick={techQuick}
          setTechQuick={setTechQuick}
          sortBy={sortBy}
          setSortBy={setSortBy}
          onResetPage={handleResetPage}
          displayedCount={displayed.length}
          filteredCount={filtered.length}
          totalCount={items.length}
        />

        <LoadErrorBanner error={loadError} onRetry={() => loadIndex(activeIndex, true)} retrying={loading} />

        {loading && !data ? (
          <div className="empty-state">Loading {activeIndex} constituents, fundamentals &amp; technicals...</div>
        ) : filtered.length === 0 ? (
          loadError && items.length === 0 ? null : (
            <div className="empty-state">
              {items.length === 0
                ? 'No Nifty index data cached yet. Click "Refresh prices" or ask an admin to run "Sync ratios & 1Y OHLCV".'
                : 'No stocks match the active filters.'}
            </div>
          )
        ) : viewMode === 'heatmap' ? (
          <Suspense fallback={<div className="empty-state">Loading heatmap…</div>}>
            <PortfolioTreemap
              items={filtered}
              sizeBy="mcap"
              defaultColorBy="dayPct"
              title={`${activeIndex} Market-Cap Treemap Heatmap`}
              subtitle="Sized by market capitalization, grouped by sector"
              usCurrency={usCurrency}
              fxRate={fxRate}
              onSelectStock={openStock}
            />
          </Suspense>
        ) : (
          <NiftyIndiaTable
            viewMode={viewMode}
            activeIndex={activeIndex}
            displayed={displayed}
            filteredCount={filtered.length}
            visibleCount={visibleCount}
            pageSize={PAGE_SIZE}
            addedSyms={addedSyms}
            isWatchBusy={isWatchBusy}
            hiddenIndicators={hiddenIndicators}
            onAddWatchlist={onAddWatchlist}
            onQuickWatch={handleQuickWatch}
            onOpenStock={openStock}
            onOpenChart={openChart}
            onShowMore={handleShowMore}
            onShowAll={handleShowAll}
          />
        )}
        </>
        )}
      </div>
    </section>
  );
}
