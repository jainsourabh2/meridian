import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import AppHeader from './components/AppHeader';
import ErrorBoundary from './components/ErrorBoundary';
import MarketAndKpiBar from './components/MarketAndKpiBar';
import PageGuideBanner from './components/PageGuideBanner';
import TabRouter from './components/TabRouter';
import WorkspaceOverlays from './components/WorkspaceOverlays';
import { PreWorkbenchView, SharedRouteView, UnauthenticatedView } from './components/AuthGateView';
import { safePositiveFx } from './utils/safePrimitives';
import { prefetchTab, scheduleIdlePrefetch } from './utils/tabPreloader';
import { useAuthLifecycle, useOnboardingAutoOpen } from './hooks/useAuthLifecycle';
import { useDerivedPortfolioScope, usePortfolioPreferences } from './hooks/usePortfolioView';
import { useThemeAndSettings } from './hooks/useThemeAndSettings';
import { useUserState } from './hooks/useUserState';
import { useWatchlist } from './hooks/useWatchlist';
import { useMarketRefresh } from './hooks/useMarketRefresh';
import { useBrokerActions } from './hooks/useBrokerActions';
import { useStockSelection } from './hooks/useStockSelection';
import { useMarketClock } from './hooks/useMarketClock';
import { hasActiveEscapeLayer, hasTrappedEscapeLayer } from './hooks/useEscapeKey';
import { useWorkspaceNav } from './hooks/useWorkspaceNav';
import { useWorkspaceData } from './hooks/useWorkspaceData';
import { useKiteStream } from './hooks/useKiteStream';
import { useLivePortfolioOverlay } from './hooks/useLivePortfolioOverlay';
import { useIndicatorAndFxRefresh } from './hooks/useIndicatorAndFxRefresh';
import { applyLiveTicksToWatchlist } from './utils/portfolioLiveOverlay';

const ALLOWED_KITE_CALLBACK_ERRORS = new Set([
  'Too many Kite login attempts. Please wait a minute.',
  'Admin sign-in is required to connect Kite Connect.',
  'Kite API key is not configured.',
  'Add your Kite API secret in Connect Brokers before signing in.',
  'Too many Kite callback attempts. Please wait a minute.',
  'Admin session expired. Sign in to Meridian and retry Kite Connect.',
  'Zerodha Kite login was cancelled or denied.',
  'Invalid or expired Kite Connect login state. Please retry from Connect Brokers.',
  'Kite Connect session exchange failed.',
  'Kite Connect sign-in timed out. Please try again.',
]);

export default function App() {
  // Promote preloaded Inter font stylesheet asynchronously after mount (CSP-safe, zero FCP blocking)
  useEffect(() => {
    const link = document.getElementById('meridian-font-preload');
    if (link && link.getAttribute('rel') === 'preload') {
      link.setAttribute('rel', 'stylesheet');
    }
  }, []);

  if (window.location.pathname.toLowerCase().startsWith('/share/')) {
    return <SharedRouteView pathname={window.location.pathname} />;
  }
  return <WorkspaceApp />;
}

function WorkspaceApp() {
  const {
    auth,
    setAuth,
    authError,
    setAuthError,
    authView,
    setAuthView,
    forceLanding,
    setForceLanding,
    skipConnect,
    setSkipConnect,
    showOnboarding,
    setShowOnboarding,
    onboardingCheckedRef,
    sessionEpochRef,
    registerSessionTeardown,
    performLogout,
  } = useAuthLifecycle();

  const [showZerodhaModal, setShowZerodhaModal] = useState(false);
  const [showPurgeModal, setShowPurgeModal] = useState(false);
  const [busyBroker, setBusyBroker] = useState(null);
  const [syncPrompts, setSyncPrompts] = useState({});
  const prevBrokerStatuses = useRef({});
  const [showCmdPalette, setShowCmdPalette] = useState(false);
  const [showGuidebook, setShowGuidebook] = useState(false);
  const [showDataSources, setShowDataSources] = useState(false);
  const [checklistsEpoch, setChecklistsEpoch] = useState(0);
  const handleChecklistSaved = useCallback(() => setChecklistsEpoch((n) => n + 1), []);
  const [paperEpoch, setPaperEpoch] = useState(0);
  const handlePaperTradeSaved = useCallback(() => setPaperEpoch((n) => n + 1), []);
  const [toast, setToast] = useState(null);

  const {
    tab,
    setTab,
    signalJump,
    sectorJump,
    compareJump,
    subTabJump,
    activeSubTab,
    selectTab,
    handleActiveSubTabChange,
    handleFilterSignal,
    handleOpenSector: openSectorTab,
    handleCompareSyms: openCompareTab,
    resetNavState,
  } = useWorkspaceNav();
  const { marketStatus, usMarketStatus } = useMarketClock();

  const {
    marketFilter,
    setMarketFilter,
    usCurrency,
    setUsCurrency,
    handleSetUsCurrency,
    pricesRefreshing,
    setPricesRefreshing,
    priceIntervalMin,
    setPriceIntervalMin,
    autoRefreshPaused,
    setAutoRefreshPaused,
    pricesEpoch,
    handlePricesSynced,
  } = usePortfolioPreferences();

  const {
    userSettings,
    resolvedDark,
    settingsAppliedRef,
    showToast,
    handlePreviewSettings,
    handleSaveProfile,
  } = useThemeAndSettings({
    auth,
    setAuth,
    setTab,
    setMarketFilter,
    setUsCurrency,
    setPriceIntervalMin,
    setAutoRefreshPaused,
    setToast,
    sessionEpochRef,
  });

  const {
    userState,
    setUserState,
    getStateMutationSeq,
    handleUpdateSl,
    handleResetSl,
    handleUpdateNote,
    handleToggleStub,
    handleAddAction,
    handleBatchQueue,
    handleUpdateItemStatus,
    handleRemoveItem,
    handleClearDone,
  } = useUserState(showToast, { authenticated: auth.authenticated, sessionEpochRef });

  const watchlistSetterRef = useRef(null);
  const watchlistMutationSeqRef = useRef(null);
  const {
    portfolio,
    losers,
    corporateActions,
    iposData,
    globalCues,
    setGlobalCues,
    patternsMap,
    triggeredAlertsCount,
    setTriggeredAlertsCount,
    pricesUpdatedAt,
    setPricesUpdatedAt,
    pricesMeta,
    setPricesMeta,
    autoFetchEnabled,
    error,
    anyBrokerSyncing,
    loadWorkspaceData,
    fetchBrokersStatus,
    cancelBrokersStatusFetch,
    retryLoad,
    handleSignedIn,
    resetWorkspaceData,
  } = useWorkspaceData({
    auth,
    setAuth,
    setAuthError,
    setUserState,
    getStateMutationSeq,
    watchlistSetterRef,
    watchlistMutationSeqRef,
    setSyncPrompts,
    prevBrokerStatuses,
    showZerodhaModal,
    showToast,
    deferLoad: forceLanding,
    sessionEpochRef,
  });

  const workbenchAuthenticated = Boolean(auth.authenticated && !forceLanding);

  const {
    kiteSessionActive,
    liveEnabled: liveStreamEnabled,
    toggleLiveStream,
    streamStatus: liveStreamStatus,
    liveTicks,
    refreshKiteStatus,
  } = useKiteStream({ authenticated: workbenchAuthenticated, marketStatus, usMarketStatus, sessionEpochRef, onToast: showToast });

  const {
    livePortfolio,
    liveLosers,
    holdingsMap,
  } = useLivePortfolioOverlay({ portfolio, losers, liveStreamEnabled, liveStreamStatus, liveTicks });

  const {
    watchlist,
    setWatchlist,
    getWatchlistMutationSeq,
    triggerWatchlistFetch,
    handleAddWatchlist,
    handleRemoveWatchlist,
    handleUpdateWatchlistTarget,
    handleMarkWatchlistRefresh,
  } = useWatchlist({
    holdingsMap,
    autoFetchEnabled,
    showToast,
    authenticated: auth.authenticated,
    sessionEpochRef,
  });
  watchlistSetterRef.current = setWatchlist;
  watchlistMutationSeqRef.current = getWatchlistMutationSeq;

  const liveWatchlist = useMemo(() => {
    const hasTicks = Boolean(liveTicks && Object.keys(liveTicks).length > 0);
    const active = Boolean(
      liveStreamEnabled && (liveStreamStatus?.state === 'connected' || (liveStreamStatus?.state === 'connecting' && hasTicks))
    );
    return active
      ? applyLiveTicksToWatchlist(watchlist, liveTicks, { pricesUpdatedAt: pricesMeta?.inUpdatedAt || '' })
      : watchlist;
  }, [watchlist, liveStreamEnabled, liveStreamStatus?.state, liveTicks, pricesMeta?.inUpdatedAt]);

  const {
    pendingCount,
    pendingWlCount,
    marketCounts,
    scopedPortfolio,
    scopedLosers,
  } = useDerivedPortfolioScope({ portfolio: livePortfolio, losers: liveLosers, userState, watchlist: liveWatchlist, marketFilter });

  const {
    setSelectedSym,
    setExternalStock,
    chartSym,
    chartMarket,
    setChartSym,
    externalChartStock,
    setExternalChartStock,
    selectedStock,
    openLoser,
    closeStock,
    handleSelectIndexStock,
    openChart,
    handleOpenIndexChart,
    resetStockSelection,
  } = useStockSelection({
    portfolio: livePortfolio,
    losers: liveLosers,
    watchlist: liveWatchlist,
    scoringProfile: userSettings?.scoringProfile,
    onNotFound: showToast,
    authenticated: auth.authenticated,
    sessionEpochRef,
  });

  const handlePersistUsCurrency = useCallback(
    (ccy) => {
      const next = ccy === 'INR' ? 'INR' : 'USD';
      handleSetUsCurrency(next);
      handleSaveProfile({ settings: { usCurrency: next } });
    },
    [handleSetUsCurrency, handleSaveProfile]
  );

  const handleChangeChartType = useCallback(
    (nextType) => {
      if (nextType === 'line' || nextType === 'candles') {
        handleSaveProfile({ settings: { chartType: nextType } });
      }
    },
    [handleSaveProfile]
  );

  const handleChangePriceInterval = useCallback(
    (nextMin) => {
      const safeMin = [0, 2, 5, 10, 15].includes(Number(nextMin)) ? Number(nextMin) : 0;
      handleSaveProfile({ settings: { priceIntervalMin: safeMin } });
      showToast(safeMin === 0 ? 'Auto price refresh turned off' : `Auto price refresh set to every ${safeMin}m`);
    },
    [handleSaveProfile, showToast]
  );

  const handleAutoRefreshDisabled = useCallback(() => {
    setAuth((prev) =>
      prev?.user
        ? { ...prev, user: { ...prev.user, settings: { ...(prev.user.settings || {}), priceIntervalMin: 0 } } }
        : prev
    );
  }, [setAuth]);

  const {
    caRefreshing,
    iposRefreshing,
    handleRefreshIpos,
    handleRefreshCorporateActions,
    handleRefreshPrices,
  } = useMarketRefresh({
    authenticated: auth.authenticated,
    portfolio,
    marketStatus,
    usMarketStatus,
    pricesRefreshing,
    setPricesRefreshing,
    pricesUpdatedAt,
    setPricesUpdatedAt,
    pricesMeta,
    setPricesMeta,
    priceIntervalMin,
    setPriceIntervalMin,
    savedPriceIntervalMin: userSettings?.priceIntervalMin,
    onAutoDisabled: handleAutoRefreshDisabled,
    autoRefreshPaused,
    setAutoRefreshPaused,
    loadWorkspaceData,
    onPricesSynced: handlePricesSynced,
    showToast,
    sessionEpochRef,
  });

  const {
    handleSyncMcp,
    handleImportCsv,
    handleDisconnectBroker,
    handlePurgeData,
  } = useBrokerActions({
    authenticated: auth.authenticated,
    sessionEpochRef,
    setBusyBroker,
    setSyncPrompts,
    setAuth,
    prevBrokerStatuses,
    resetStockSelection,
    setSelectedSym,
    setSkipConnect,
    loadWorkspaceData,
    cancelBrokersStatusFetch,
    showToast,
  });

  const {
    indicatorHealth,
    setIndicatorHealth,
    fxRefreshing,
    indicatorsRefreshing,
    stopIndicatorPoll,
    handleRefreshFx,
    handleRefreshIndicators,
  } = useIndicatorAndFxRefresh({
    authenticated: workbenchAuthenticated,
    sessionEpochRef,
    loadWorkspaceData,
    showToast,
  });

  const sessionTeardownDeps = useMemo(() => ({
    settingsAppliedRef,
    setShowZerodhaModal,
    setShowPurgeModal,
    setShowGuidebook,
    setShowCmdPalette,
    setShowDataSources,
    setSyncPrompts,
    setPricesRefreshing,
    stopIndicatorPoll,
    setToast,
    showToast,
    resetWorkspaceData,
    setUserState,
    setWatchlist,
    setMarketFilter,
    setUsCurrency,
    setPriceIntervalMin,
    setAutoRefreshPaused,
    resetStockSelection,
    resetNavState,
  }), [settingsAppliedRef, setPricesRefreshing, stopIndicatorPoll, showToast, resetWorkspaceData, setUserState, setWatchlist, setMarketFilter, setUsCurrency, setPriceIntervalMin, setAutoRefreshPaused, resetStockSelection, resetNavState]);

  useEffect(() => {
    registerSessionTeardown(sessionTeardownDeps);
  }, [registerSessionTeardown, sessionTeardownDeps]);

  const handleLogout = useCallback(
    () => performLogout(sessionTeardownDeps),
    [performLogout, sessionTeardownDeps]
  );

  const user = auth.user;
  const brokers = user?.brokers || (user?.zerodha ? { zerodha: user.zerodha } : {});
  const connectedBrokerCount = Object.values(brokers).filter((b) => b?.connected).length;
  const workbenchActive = Boolean(
    !error &&
    !auth.loading &&
    !forceLanding &&
    auth.authenticated &&
    portfolio &&
    !showOnboarding &&
    (connectedBrokerCount > 0 || skipConnect || tab === 'admin' || user?.provider === 'admin')
  );

  useEffect(() => {
    if (!workbenchActive) {
      setShowCmdPalette(false);
      setShowGuidebook(false);
      setShowDataSources(false);
      return undefined;
    }
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        if (hasTrappedEscapeLayer()) return;
        e.preventDefault();
        setShowCmdPalette((v) => !v);
        return;
      }
      if (!e.metaKey && !e.ctrlKey && !e.altKey && e.key === '?') {
        const el = e.target;
        const tag = el?.tagName?.toUpperCase?.() || '';
        const isEditable = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || Boolean(el?.isContentEditable);
        if (!isEditable && !hasActiveEscapeLayer()) {
          e.preventDefault();
          setShowGuidebook((v) => !v);
        }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [workbenchActive]);

  useEffect(() => {
    if (!workbenchActive) return undefined;
    return scheduleIdlePrefetch();
  }, [workbenchActive]);

  const handleCompleteOnboarding = useCallback(
    async ({ name, settings: nextSettings, action }) => {
      const reqEpoch = sessionEpochRef.current;
      setShowOnboarding(false);
      const savedOk = await handleSaveProfile({ name, settings: nextSettings });
      if (reqEpoch !== sessionEpochRef.current) return;
      if (nextSettings?.defaultMarket) setMarketFilter(nextSettings.defaultMarket);
      const curBrokers = auth.user?.brokers || (auth.user?.zerodha ? { zerodha: auth.user.zerodha } : {});
      const hasConnected = Object.values(curBrokers).some((b) => b?.connected);
      if (action === 'connect') {
        // Only pop the brokers modal when already past PreWorkbenchView; otherwise PreWorkbenchView shows full-page BrokerConnectView
        if (hasConnected || skipConnect || tab === 'admin' || auth.user?.provider === 'admin') setShowZerodhaModal(true);
      } else if (action === 'learn') {
        setSkipConnect(true);
        setTab('learn');
      } else if (action === 'explore' || action === 'skip') {
        setSkipConnect(true);
      }
      if (savedOk && action !== 'skip') showToast('Welcome to Meridian! Your preferences have been saved.');
    },
    [auth.user, skipConnect, tab, sessionEpochRef, handleSaveProfile, setMarketFilter, setShowOnboarding, setSkipConnect, setTab, showToast]
  );

  useOnboardingAutoOpen({ auth, portfolio, onboardingCheckedRef, setShowOnboarding });

  useEffect(() => {
    if (auth.loading) return;
    const p = new URLSearchParams(window.location.search);
    const kiteOk = p.get('kite');
    const kiteErr = p.get('kite_error');
    if (!kiteOk && !kiteErr) return;
    p.delete('kite');
    p.delete('kite_error');
    const nextSearch = p.toString();
    const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash || ''}`;
    try { window.history.replaceState(null, '', nextUrl); } catch {}
    if (kiteOk === 'connected' && auth.authenticated) {
      const reqEpoch = sessionEpochRef.current;
      refreshKiteStatus().then((active) => {
        if (active && reqEpoch === sessionEpochRef.current) {
          showToast('Zerodha Kite Connect session activated (official NSE live & 5m feeds active until 06:00 IST)');
        }
      });
    } else if (kiteErr) {
      const cleanErr = ALLOWED_KITE_CALLBACK_ERRORS.has(kiteErr.trim())
        ? kiteErr.trim()
        : 'Could not complete Zerodha Kite Connect sign-in. Please retry from Connect Brokers.';
      showToast(cleanErr);
    }
  }, [auth.loading, auth.authenticated, refreshKiteStatus, sessionEpochRef, showToast]);

  const handleOpenCommandPalette = useCallback(() => setShowCmdPalette(true), []);
  const handleToggleGuidebook = useCallback(() => setShowGuidebook((v) => !v), []);
  const handleOpenDataSources = useCallback(() => setShowDataSources(true), []);
  const handleToggleDataSources = useCallback(() => setShowDataSources((v) => !v), []);

  const handleOpenSector = useCallback((sector) => {
    openSectorTab(sector, closeStock);
  }, [openSectorTab, closeStock]);

  const handleCompareSyms = useCallback((syms) => {
    openCompareTab(syms, closeStock);
  }, [openCompareTab, closeStock]);

  const safeReloadWorkspace = useCallback(
    () => loadWorkspaceData().catch(() => {}),
    [loadWorkspaceData]
  );

  const handleDataSynced = useCallback(() => {
    refreshKiteStatus();
    return Promise.all([
      fetchBrokersStatus({ reloadOnFinish: false, notifyOnFinish: false }).catch(() => {}),
      safeReloadWorkspace(),
    ]);
  }, [refreshKiteStatus, fetchBrokersStatus, safeReloadWorkspace]);

  const handleUpdateHiddenIndicators = useCallback(
    (nextHidden) => handleSaveProfile({ settings: { hiddenIndicators: nextHidden } }),
    [handleSaveProfile]
  );
  const handleTogglePrivacy = useCallback(
    () => handleSaveProfile({ settings: { privacyMode: !userSettings?.privacyMode } }),
    [handleSaveProfile, userSettings?.privacyMode]
  );
  const handleToggleTheme = useCallback(
    () => handleSaveProfile({ settings: { theme: resolvedDark ? 'light' : 'dark' } }),
    [handleSaveProfile, resolvedDark]
  );

  const toastNode = toast ? (
    <div className="toast" role="status" aria-live="polite">
      {toast}
    </div>
  ) : null;

  if (error) {
    return (
      <>
        <div className="page">
          <div className="notice" style={{ display: 'flex', flexDirection: 'column', gap: 12, alignItems: 'flex-start' }}>
            <div>Failed to load portfolio data: {error}</div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-primary"
                onClick={retryLoad}
              >
                Retry
              </button>
              {auth.authenticated && (
                <button type="button" className="btn" onClick={handleLogout}>
                  Sign out
                </button>
              )}
            </div>
          </div>
        </div>
        {toastNode}
      </>
    );
  }

  if (auth.loading) {
    return (
      <>
        <div className="page">
          <div className="empty-state">Checking session...</div>
        </div>
        {toastNode}
      </>
    );
  }

  if (forceLanding || !auth.authenticated) {
    return (
      <>
        <UnauthenticatedView
          forceLanding={forceLanding}
          auth={auth}
          authView={authView}
          authError={authError}
          setForceLanding={setForceLanding}
          setAuthView={setAuthView}
          setAuthError={setAuthError}
          setTab={setTab}
          setSkipConnect={setSkipConnect}
          handleSignedIn={handleSignedIn}
        />
        {toastNode}
      </>
    );
  }

  const initials = (user?.name || user?.email || 'U')
    .split(/\s+/)
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  if (showOnboarding || (connectedBrokerCount === 0 && !skipConnect && tab !== 'admin' && user?.provider !== 'admin')) {
    return (
      <>
        <PreWorkbenchView
          showOnboarding={showOnboarding}
          user={user}
          userSettings={userSettings}
          onPreviewSettings={handlePreviewSettings}
          handleCompleteOnboarding={handleCompleteOnboarding}
          brokers={brokers}
          portfolio={portfolio}
          autoFetchEnabled={autoFetchEnabled}
          syncPrompts={syncPrompts}
          busyBroker={busyBroker}
          handleSyncMcp={handleSyncMcp}
          handleImportCsv={handleImportCsv}
          handleDisconnectBroker={handleDisconnectBroker}
          showPurgeModal={showPurgeModal}
          setShowPurgeModal={setShowPurgeModal}
          handlePurgeData={handlePurgeData}
          isAdmin={auth.isAdmin}
          setSkipConnect={setSkipConnect}
          setTab={setTab}
          handleLogout={handleLogout}
          onDataSynced={handleDataSynced}
          onToast={showToast}
        />
        {toastNode}
      </>
    );
  }

  if (!portfolio) {
    return (
      <>
        <div className="page">
          <div className="empty-state">Loading portfolio workbench...</div>
        </div>
        {toastNode}
      </>
    );
  }

  const activePortfolio = scopedPortfolio || livePortfolio;
  const { summary } = activePortfolio;
  const fxRate = safePositiveFx(livePortfolio.summary?.usdInr, 86);
  const isUsOnly = marketFilter === 'US';
  const showKpiUsd = isUsOnly && usCurrency === 'USD';

  return (
    <>
      <AppHeader
        resolvedDark={resolvedDark}
        connectedBrokerCount={connectedBrokerCount}
        user={user}
        initials={initials}
        isAdmin={auth.isAdmin}
        tab={tab}
        activeSubTab={activeSubTab?.tab === tab ? activeSubTab.subTab : null}
        selectTab={selectTab}
        pendingWlCount={pendingWlCount}
        pendingCount={pendingCount}
        triggeredAlertsCount={triggeredAlertsCount}
        marketStatus={marketStatus}
        usMarketStatus={usMarketStatus}
        setShowZerodhaModal={setShowZerodhaModal}
        setShowPurgeModal={setShowPurgeModal}
        onOpenCommandPalette={handleOpenCommandPalette}
        showGuidebook={showGuidebook}
        onOpenGuidebook={handleToggleGuidebook}
        onOpenDataSources={handleOpenDataSources}
        indicatorHealth={indicatorHealth}
        handleLogout={handleLogout}
      />

      <main className="page">
        <ErrorBoundary resetKey={`${tab}:${subTabJump?.seq || 0}`} label="this tab">
        <Suspense fallback={<div className="muted" style={{ padding: 24 }}>Loading…</div>}>
        <MarketAndKpiBar
          anyBrokerSyncing={anyBrokerSyncing}
          brokers={brokers}
          connectedBrokerCount={connectedBrokerCount}
          setShowZerodhaModal={setShowZerodhaModal}
          tab={tab}
          marketCounts={marketCounts}
          marketFilter={marketFilter}
          setMarketFilter={setMarketFilter}
          portfolio={livePortfolio}
          activePortfolio={activePortfolio}
          summary={summary}
          isUsOnly={isUsOnly}
          showKpiUsd={showKpiUsd}
          usCurrency={usCurrency}
          handleSetUsCurrency={handlePersistUsCurrency}
          fxRate={fxRate}
          fxUpdatedAt={livePortfolio.summary?.usdInrUpdatedAt || null}
          fxSource={livePortfolio.summary?.usdInrSource || ''}
          fxRefreshing={fxRefreshing}
          onRefreshFx={handleRefreshFx}
          openLoser={openLoser}
          autoFetchEnabled={autoFetchEnabled}
          marketStatus={marketStatus}
          usMarketStatus={usMarketStatus}
          handleRefreshPrices={handleRefreshPrices}
          pricesRefreshing={pricesRefreshing}
          pricesUpdatedAt={pricesUpdatedAt}
          pricesMeta={pricesMeta}
          priceIntervalMin={priceIntervalMin}
          onChangePriceInterval={handleChangePriceInterval}
          autoRefreshPaused={autoRefreshPaused}
          kiteSessionActive={kiteSessionActive}
          liveStreamEnabled={liveStreamEnabled}
          liveStreamStatus={liveStreamStatus}
          onToggleLiveStream={toggleLiveStream}
        />

        <PageGuideBanner
          tab={tab}
          activeSubTab={activeSubTab?.tab === tab ? activeSubTab.subTab : null}
          isOpen={showGuidebook}
          onOpen={handleToggleGuidebook}
          dataSourcesOpen={showDataSources}
          onOpenDataSources={handleToggleDataSources}
        />

        <TabRouter
          tab={tab}
          activePortfolio={activePortfolio}
          portfolio={livePortfolio}
          marketFilter={marketFilter}
          setMarketFilter={setMarketFilter}
          usCurrency={usCurrency}
          fxRate={fxRate}
          scopedLosers={scopedLosers}
          openLoser={openLoser}
          setTab={setTab}
          selectTab={selectTab}
          handleFilterSignal={handleFilterSignal}
          handleOpenSector={handleOpenSector}
          handleCompareSyms={handleCompareSyms}
          signalJump={signalJump}
          sectorJump={sectorJump}
          compareJump={compareJump}
          subTabJump={subTabJump}
          onActiveSubTabChange={handleActiveSubTabChange}
          userState={userState}
          handleUpdateSl={handleUpdateSl}
          handleAddAction={handleAddAction}
          handleBatchQueue={handleBatchQueue}
          handleUpdateItemStatus={handleUpdateItemStatus}
          handleRemoveItem={handleRemoveItem}
          handleClearDone={handleClearDone}
          setChartSym={openChart}
          patternsMap={patternsMap}
          watchlist={liveWatchlist}
          holdingsMap={holdingsMap}
          autoFetchEnabled={autoFetchEnabled}
          handleAddWatchlist={handleAddWatchlist}
          handleRemoveWatchlist={handleRemoveWatchlist}
          handleUpdateWatchlistTarget={handleUpdateWatchlistTarget}
          handleMarkWatchlistRefresh={handleMarkWatchlistRefresh}
          triggerWatchlistFetch={triggerWatchlistFetch}
          corporateActions={corporateActions}
          caRefreshing={caRefreshing}
          handleRefreshCorporateActions={handleRefreshCorporateActions}
          marketStatus={marketStatus}
          usMarketStatus={usMarketStatus}
          iposData={iposData}
          iposRefreshing={iposRefreshing}
          handleRefreshIpos={handleRefreshIpos}
          globalCues={globalCues}
          onGlobalCuesUpdated={setGlobalCues}
          isAdmin={auth.isAdmin}
          user={user}
          brokers={brokers}
          userSettings={userSettings}
          handleSaveProfile={handleSaveProfile}
          setShowZerodhaModal={setShowZerodhaModal}
          setShowPurgeModal={setShowPurgeModal}
          setShowOnboarding={setShowOnboarding}
          handleLogout={handleLogout}
          setTriggeredAlertsCount={setTriggeredAlertsCount}
          pricesEpoch={pricesEpoch}
          checklistsEpoch={checklistsEpoch}
          paperEpoch={paperEpoch}
          onDataRestored={safeReloadWorkspace}
          onFxUpdated={safeReloadWorkspace}
          pricesRefreshing={pricesRefreshing}
          handleRefreshPrices={handleRefreshPrices}
          indicatorsRefreshing={indicatorsRefreshing}
          handleRefreshIndicators={handleRefreshIndicators}
          handleSelectIndexStock={handleSelectIndexStock}
          handleOpenIndexChart={handleOpenIndexChart}
          kiteSessionActive={kiteSessionActive}
          liveStreamEnabled={liveStreamEnabled}
          liveStreamStatus={liveStreamStatus}
          liveTicks={liveTicks}
          onToggleLiveStream={toggleLiveStream}
          onOpenDataSources={handleOpenDataSources}
          showToast={showToast}
        />

        <footer className="footer-note">
          <span>
            Local workspace saved per account in SQLite (<code>data/meridian.db</code>). Ask Antigravity
            to sync Zerodha data or execute queued actions via Kite MCP.
            <button
              type="button"
              className="footer-data-btn"
              onMouseEnter={() => prefetchTab('dataSources')}
              onFocus={() => prefetchTab('dataSources')}
              onClick={() => setShowDataSources(true)}
            >
              Data sources &amp; validation
            </button>
          </span>
          <span>For portfolio analytics and education only, not SEBI-registered investment advice.</span>
        </footer>
        </Suspense>
        </ErrorBoundary>
      </main>

      <ErrorBoundary
        floating
        compact
        resetKey={`${selectedStock?.sym || ''}:${selectedStock?.market || ''}:${selectedStock?.exch || ''}:${chartSym || ''}:${chartMarket || ''}:${Number(showZerodhaModal)}:${Number(showPurgeModal)}:${Number(showCmdPalette)}:${Number(showGuidebook)}:${Number(showDataSources)}`}
        label="this overlay"
        onReset={() => {
          resetStockSelection?.();
          setShowZerodhaModal?.(false);
          setShowPurgeModal?.(false);
          setShowCmdPalette?.(false);
          setShowGuidebook?.(false);
          setShowDataSources?.(false);
        }}
      >
      <Suspense fallback={null}>
        <WorkspaceOverlays
          selectedStock={selectedStock}
          setSelectedSym={setSelectedSym}
          setExternalStock={setExternalStock}
          closeStock={closeStock}
          chartSym={chartSym}
          chartMarket={chartMarket}
          setChartSym={setChartSym}
          openChart={openChart}
          externalChartStock={externalChartStock}
          setExternalChartStock={setExternalChartStock}
          handleSelectIndexStock={handleSelectIndexStock}
          portfolio={livePortfolio}
          losers={liveLosers}
          watchlist={liveWatchlist}
          patternsMap={patternsMap}
          userState={userState}
          userSettings={userSettings}
          onUpdateHiddenIndicators={handleUpdateHiddenIndicators}
          usCurrency={usCurrency}
          fxRate={fxRate}
          handleUpdateSl={handleUpdateSl}
          handleResetSl={handleResetSl}
          handleUpdateNote={handleUpdateNote}
          handleToggleStub={handleToggleStub}
          handleBatchQueue={handleBatchQueue}
          handleAddAction={handleAddAction}
          onChangeChartType={handleChangeChartType}
          onChecklistSaved={handleChecklistSaved}
          onPaperTradeSaved={handlePaperTradeSaved}
          openLoser={openLoser}
          handleOpenSector={handleOpenSector}
          handleCompareSyms={handleCompareSyms}
          showToast={showToast}
          showZerodhaModal={showZerodhaModal}
          setShowZerodhaModal={setShowZerodhaModal}
          showPurgeModal={showPurgeModal}
          setShowPurgeModal={setShowPurgeModal}
          user={user}
          brokers={brokers}
          autoFetchEnabled={autoFetchEnabled}
          syncPrompts={syncPrompts}
          busyBroker={busyBroker}
          handleSyncMcp={handleSyncMcp}
          handleImportCsv={handleImportCsv}
          handleDisconnectBroker={handleDisconnectBroker}
          handlePurgeData={handlePurgeData}
          selectTab={selectTab}
          tab={tab}
          activeSubTab={activeSubTab?.tab === tab ? activeSubTab.subTab : null}
          showGuidebook={showGuidebook}
          setShowGuidebook={setShowGuidebook}
          showDataSources={showDataSources}
          setShowDataSources={setShowDataSources}
          onIndicatorHealthUpdated={setIndicatorHealth}
          onDataSynced={handleDataSynced}
          pricesUpdatedAt={pricesUpdatedAt}
          pricesMeta={pricesMeta}
          indicatorsRefreshing={indicatorsRefreshing}
          handleRefreshIndicators={handleRefreshIndicators}
          showCmdPalette={showCmdPalette}
          setShowCmdPalette={setShowCmdPalette}
          isAdmin={auth.isAdmin}
          marketFilter={marketFilter}
          setMarketFilter={setMarketFilter}
          handleTogglePrivacy={handleTogglePrivacy}
          handleToggleTheme={handleToggleTheme}
          handleRefreshPrices={handleRefreshPrices}
        />
      </Suspense>
      </ErrorBoundary>

      {toastNode}
    </>
  );
}
