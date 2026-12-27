import React, { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { hasActiveEscapeLayer } from '../hooks/useEscapeKey';
import { isUsHolding, lookupPatternsEntry } from '../utils/format';
import { TAB_LOADERS } from '../utils/tabPreloader';
import ErrorBoundary from './ErrorBoundary';

const StockDrawer = lazy(TAB_LOADERS.stockDrawer);
const ChartModal = lazy(TAB_LOADERS.chartModal);
const BrokerConnectView = lazy(() => import('./BrokerConnectView'));
const PurgeDataModal = lazy(() => import('./PurgeDataModal'));
const PortfolioBot = lazy(() => import('./PortfolioBot'));
const CommandPalette = lazy(TAB_LOADERS.commandPalette);
const PageGuidebookDrawer = lazy(TAB_LOADERS.guidebook);
const DataSourcesDrawer = lazy(TAB_LOADERS.dataSources);

function PortfolioBotShell(props) {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    if (mounted) return undefined;
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'j') {
        if (hasActiveEscapeLayer()) return;
        e.preventDefault();
        setMounted(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mounted]);

  if (mounted) {
    return (
      <ErrorBoundary floating compact resetKey="open" label="portfolio assistant" onReset={() => setMounted(false)}>
        <Suspense fallback={null}>
          <PortfolioBot {...props} initialOpen />
        </Suspense>
      </ErrorBoundary>
    );
  }

  const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent || '');
  return (
    <button
      type="button"
      className="bot-fab"
      onClick={() => setMounted(true)}
      aria-label="Open Meridian portfolio assistant"
      title={`Ask Meridian about your portfolio (${isMac ? '⌘J' : 'Ctrl+J'})`}
    >
      <Sparkles size={16} />
      <span>Ask Meridian</span>
    </button>
  );
}

export default function WorkspaceOverlays({
  selectedStock,
  setSelectedSym,
  setExternalStock,
  closeStock,
  chartSym,
  chartMarket = '',
  setChartSym,
  openChart,
  externalChartStock,
  setExternalChartStock,
  handleSelectIndexStock,
  portfolio,
  losers,
  watchlist,
  patternsMap,
  userState,
  userSettings,
  onUpdateHiddenIndicators,
  usCurrency,
  fxRate,
  handleUpdateSl,
  handleResetSl,
  handleUpdateNote,
  handleToggleStub,
  handleBatchQueue,
  handleAddAction,
  onChangeChartType,
  onChecklistSaved,
  onPaperTradeSaved,
  openLoser,
  handleOpenSector,
  handleCompareSyms,
  showToast,
  showZerodhaModal,
  setShowZerodhaModal,
  showPurgeModal,
  setShowPurgeModal,
  user,
  brokers,
  autoFetchEnabled,
  syncPrompts,
  busyBroker,
  handleSyncMcp,
  handleImportCsv,
  handleDisconnectBroker,
  handlePurgeData,
  selectTab,
  tab,
  activeSubTab = null,
  showGuidebook = false,
  setShowGuidebook,
  showDataSources = false,
  setShowDataSources,
  onIndicatorHealthUpdated,
  onDataSynced,
  pricesUpdatedAt = null,
  pricesMeta = null,
  indicatorsRefreshing = false,
  handleRefreshIndicators,
  showCmdPalette,
  setShowCmdPalette,
  isAdmin,
  marketFilter,
  setMarketFilter,
  handleTogglePrivacy,
  handleToggleTheme,
  handleRefreshPrices,
}) {
  const rawChartSymU = String(chartSym || '').trim().toUpperCase();
  const wantChartMkt = /\.US$/i.test(rawChartSymU)
    ? 'US'
    : (/\.(?:IN|NS|BO)$/i.test(rawChartSymU) ? 'IN' : (chartMarket === 'US' || chartMarket === 'IN' ? chartMarket : ''));
  const symMatchesChart = (x) => {
    if (!x?.sym || !chartSym) return false;
    const xIsUs = isUsHolding(x);
    const xMkt = xIsUs ? 'US' : 'IN';
    if (wantChartMkt && xMkt !== wantChartMkt) return false;
    const tUp = rawChartSymU;
    const xUp = String(x.sym).trim().toUpperCase();
    if (xUp === tUp) return true;
    const strip = (s) => (xIsUs ? s.replace(/\.US$/i, '') : s.replace(/\.(?:IN|NS|BO)$/i, ''));
    return strip(xUp) === strip(tUp);
  };
  const chartTarget = chartSym
    ? (externalChartStock && symMatchesChart(externalChartStock) ? externalChartStock : null) ||
      (portfolio?.holdings || []).find(symMatchesChart) ||
      (losers || []).find(symMatchesChart) ||
      (watchlist?.items || []).find((w) => w?.status === 'ready' && symMatchesChart(w)) ||
      (selectedStock && symMatchesChart(selectedStock) ? selectedStock : null) ||
      { sym: chartSym, exch: wantChartMkt === 'US' ? 'NASDAQ' : 'NSE', market: wantChartMkt === 'US' ? 'US' : 'IN', name: chartSym, ltp: 0 }
    : null;
  const chartSlKey = (() => {
    if (!chartTarget?.sym) return '';
    const isOwnedChart = !chartTarget.isWatchlist && !chartTarget.isIndexStock && Number(chartTarget.qty) > 0;
    if (isOwnedChart) return chartTarget.sym;
    const cUs = isUsHolding(chartTarget);
    const bare = String(chartTarget.sym).trim().toUpperCase().replace(/\.(?:US|IN|NS|BO)$/i, '');
    return `${bare}.${cUs ? 'US' : 'IN'}`;
  })();
  const drawerPatterns = (() => {
    if (!selectedStock) return undefined;
    const ent = lookupPatternsEntry(patternsMap, selectedStock);
    if (ent && Array.isArray(ent.patterns) && ent.patterns.length > 0) return ent.patterns;
    return Array.isArray(selectedStock.patterns) && selectedStock.patterns.length > 0
      ? selectedStock.patterns
      : undefined;
  })();

  const allStocks = useMemo(() => {
    const seen = new Set();
    const out = [];
    const keyOf = (x) => {
      const us = isUsHolding(x);
      const sym = String(x?.sym || '').trim().toUpperCase();
      return `${us ? 'US' : 'IN'}:${us ? sym.replace(/\.US$/i, '') : sym.replace(/\.(?:IN|NS|BO)$/i, '')}`;
    };
    for (const h of portfolio?.holdings || []) {
      if (!h?.sym) continue;
      const k = keyOf(h);
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(h);
    }
    for (const w of watchlist?.items || []) {
      if (!w?.sym || w.status !== 'ready') continue;
      const k = keyOf(w);
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(w);
    }
    return out;
  }, [portfolio?.holdings, watchlist?.items]);

  const dismissStock = () => {
    if (closeStock) closeStock();
    else {
      setSelectedSym?.(null);
      setExternalStock?.(null);
    }
  };
  const dismissChart = () => {
    if (openChart) openChart(null);
    else {
      setChartSym?.(null);
      setExternalChartStock?.(null);
    }
  };

  return (
    <>
        {selectedStock && (
          <ErrorBoundary
            floating
            compact
            resetKey={`${selectedStock.sym || ''}:${selectedStock.market || ''}:${selectedStock.exch || ''}`}
            label="stock details"
            onReset={dismissStock}
          >
          <Suspense fallback={null}>
          <StockDrawer
            stock={selectedStock}
            usCurrency={usCurrency}
            fxRate={fxRate}
            userState={userState}
            onClose={dismissStock}
            onUpdateSl={handleUpdateSl}
            onResetSl={handleResetSl}
            onUpdateNote={handleUpdateNote}
            onToggleStub={handleToggleStub}
            onBatchQueue={handleBatchQueue}
            onAddAction={handleAddAction}
            onOpenChart={openChart || setChartSym}
            onChangeChartType={onChangeChartType}
            onChecklistSaved={onChecklistSaved}
            onPaperTradeSaved={onPaperTradeSaved}
            chartPrefs={userSettings}
            hiddenIndicators={userSettings?.hiddenIndicators || []}
            onUpdateHiddenIndicators={onUpdateHiddenIndicators}
            allStocks={allStocks}
            onSelectStock={openLoser}
            onOpenSector={handleOpenSector}
            onCompareSyms={handleCompareSyms}
            patterns={drawerPatterns}
            portfolioValue={portfolio?.summary?.current}
            onToast={showToast}
          />
          </Suspense>
          </ErrorBoundary>
        )}

        {chartTarget && (
          <ErrorBoundary
            floating
            compact
            resetKey={`${chartSym || ''}:${chartMarket || ''}`}
            label="chart"
            onReset={dismissChart}
          >
          <Suspense fallback={null}>
          <ChartModal
            stock={chartTarget}
            customSl={chartSlKey && userState.customSLs && Object.hasOwn(userState.customSLs, chartSlKey) ? userState.customSLs[chartSlKey] : undefined}
            usCurrency={usCurrency}
            fxRate={fxRate}
            chartPrefs={userSettings}
            onChangeChartType={onChangeChartType}
            onOpenDetails={(sym, mkt) => {
              if (externalChartStock?.isIndexStock && symMatchesChart(externalChartStock) && handleSelectIndexStock) {
                handleSelectIndexStock(externalChartStock);
              } else {
                openLoser(sym, mkt);
              }
            }}
            onClose={dismissChart}
          />
          </Suspense>
          </ErrorBoundary>
        )}

        {showZerodhaModal && (
          <ErrorBoundary floating compact resetKey="open" label="connected brokers" onReset={() => setShowZerodhaModal?.(false)}>
          <Suspense fallback={null}>
          <BrokerConnectView
            user={user}
            brokers={brokers}
            holdingsCount={portfolio?.summary?.count ?? 0}
            autoFetch={autoFetchEnabled}
            syncPrompts={syncPrompts}
            busyBroker={busyBroker}
            isAdmin={Boolean(isAdmin)}
            isModal
            onSyncMcp={handleSyncMcp}
            onImportCsv={handleImportCsv}
            onDisconnectBroker={handleDisconnectBroker}
            onOpenPurge={() => setShowPurgeModal(true)}
            onDataSynced={onDataSynced}
            onToast={showToast}
            onClose={() => setShowZerodhaModal(false)}
          />
          </Suspense>
          </ErrorBoundary>
        )}

        {showPurgeModal && (
          <ErrorBoundary floating compact resetKey="open" label="data purge dialog" onReset={() => setShowPurgeModal?.(false)}>
          <Suspense fallback={null}>
          <PurgeDataModal
            isAdmin={Boolean(isAdmin)}
            onPurge={handlePurgeData}
            onClose={() => setShowPurgeModal(false)}
          />
          </Suspense>
          </ErrorBoundary>
        )}

        <PortfolioBotShell
          usCurrency={usCurrency}
          autoFetchEnabled={autoFetchEnabled}
          privacyMode={Boolean(userSettings?.privacyMode)}
          onSelectStock={openLoser}
          onOpenChart={openChart || setChartSym}
          onGoTab={selectTab}
          onOpenSector={handleOpenSector}
          onCompareSyms={handleCompareSyms}
          onToast={showToast}
        />

        {showCmdPalette && (
          <ErrorBoundary floating compact resetKey="open" label="command palette" onReset={() => setShowCmdPalette?.(false)}>
          <Suspense fallback={null}>
          <CommandPalette
            open
            onClose={() => setShowCmdPalette?.(false)}
            holdings={portfolio?.holdings || []}
            watchlist={watchlist?.items || []}
            isAdmin={Boolean(isAdmin)}
            marketFilter={marketFilter}
            privacyMode={Boolean(userSettings?.privacyMode)}
            onGoTab={(...args) => {
              setShowGuidebook?.(false);
              setShowDataSources?.(false);
              setShowZerodhaModal?.(false);
              setShowPurgeModal?.(false);
              if (closeStock) closeStock();
              else {
                setSelectedSym?.(null);
                setExternalStock?.(null);
              }
              if (openChart) openChart(null);
              else {
                setChartSym?.(null);
                setExternalChartStock?.(null);
              }
              selectTab?.(...args);
            }}
            onSelectStock={(...args) => {
              setShowGuidebook?.(false);
              setShowDataSources?.(false);
              setShowZerodhaModal?.(false);
              setShowPurgeModal?.(false);
              if (openChart) openChart(null);
              else {
                setChartSym?.(null);
                setExternalChartStock?.(null);
              }
              openLoser?.(...args);
            }}
            onSetMarketFilter={setMarketFilter}
            onTogglePrivacy={handleTogglePrivacy}
            onToggleTheme={handleToggleTheme}
            onRefreshPrices={handleRefreshPrices}
            onOpenBrokers={() => {
              setShowGuidebook?.(false);
              setShowDataSources?.(false);
              setShowPurgeModal?.(false);
              setShowZerodhaModal?.(true);
            }}
            onOpenGuidebook={() => {
              setShowDataSources?.(false);
              setShowGuidebook?.(true);
            }}
            onOpenDataSources={() => {
              setShowGuidebook?.(false);
              setShowDataSources?.(true);
            }}
          />
          </Suspense>
          </ErrorBoundary>
        )}

        {showGuidebook && (
          <ErrorBoundary floating compact resetKey="open" label="page guidebook" onReset={() => setShowGuidebook?.(false)}>
          <Suspense fallback={null}>
          <PageGuidebookDrawer
            open={Boolean(showGuidebook)}
            onClose={() => setShowGuidebook?.(false)}
            tab={tab}
            activeSubTab={activeSubTab}
            isAdmin={Boolean(isAdmin)}
            userSub={user?.sub || ''}
            onGoTab={selectTab}
            onOpenDataSources={() => {
              setShowGuidebook?.(false);
              setShowDataSources?.(true);
            }}
          />
          </Suspense>
          </ErrorBoundary>
        )}

        {showDataSources && (
          <ErrorBoundary floating compact resetKey="open" label="data sources" onReset={() => setShowDataSources?.(false)}>
          <Suspense fallback={null}>
          <DataSourcesDrawer
            open={Boolean(showDataSources)}
            isAdmin={Boolean(isAdmin)}
            onClose={() => setShowDataSources?.(false)}
            onHealthUpdated={onIndicatorHealthUpdated}
            portfolio={portfolio}
            fxRate={fxRate}
            pricesUpdatedAt={pricesUpdatedAt}
            pricesMeta={pricesMeta}
            indicatorsRefreshing={indicatorsRefreshing}
            onRefreshIndicators={handleRefreshIndicators}
          />
          </Suspense>
          </ErrorBoundary>
        )}
    </>
  );
}
