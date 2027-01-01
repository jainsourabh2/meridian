import React, { lazy, useCallback, useMemo } from 'react';
import OverviewTab from './OverviewTab';
import { TAB_LOADERS } from '../utils/tabPreloader';
import { isUsHolding } from '../utils/format';

const SectorsTab = lazy(TAB_LOADERS.sectors);
const LossAnalyzerTab = lazy(TAB_LOADERS.losers);
const FundamentalsTab = lazy(TAB_LOADERS.fundamentals);
const TechnicalsTab = lazy(TAB_LOADERS.technicals);
const WatchlistTab = lazy(TAB_LOADERS.watchlist);
const AllHoldingsTab = lazy(TAB_LOADERS.holdings);
const MarketHolidaysTab = lazy(TAB_LOADERS.holidays);
const IposTab = lazy(TAB_LOADERS.ipos);
const CorporateActionsTab = lazy(TAB_LOADERS.actions);
const CompareTab = lazy(TAB_LOADERS.compare);
const LearnTab = lazy(TAB_LOADERS.learn);
const ActionQueueTab = lazy(TAB_LOADERS.queue);
const AdminTab = lazy(TAB_LOADERS.admin);
const ProfileTab = lazy(TAB_LOADERS.profile);
const AnalyticsTab = lazy(TAB_LOADERS.analytics);
const TaxIncomeTab = lazy(TAB_LOADERS.tax);
const DailyBriefTab = lazy(TAB_LOADERS.brief);
const AlertsTab = lazy(TAB_LOADERS.alerts);
const EarningsTab = lazy(TAB_LOADERS.earnings);
const NetWorthTab = lazy(TAB_LOADERS.networth);
const IntelligenceTab = lazy(TAB_LOADERS.intelligence);
const PulseTab = lazy(TAB_LOADERS.pulse);
const WealthTab = lazy(TAB_LOADERS.wealth);
const GlobalCuesTab = lazy(TAB_LOADERS.globalcues);
const IntradayTab = lazy(TAB_LOADERS.intraday);
const OptionChainTab = lazy(TAB_LOADERS.optionchain);
const NiftyIndicesTab = lazy(TAB_LOADERS.indices);

function TabRouter({
  tab,
  activePortfolio,
  portfolio,
  marketFilter,
  setMarketFilter,
  usCurrency,
  fxRate,
  scopedLosers,
  openLoser,
  setTab,
  selectTab,
  handleFilterSignal,
  handleOpenSector,
  handleCompareSyms,
  signalJump,
  sectorJump,
  compareJump,
  subTabJump,
  onActiveSubTabChange,
  userState,
  handleUpdateSl,
  handleAddAction,
  handleBatchQueue,
  handleUpdateItemStatus,
  handleRemoveItem,
  handleClearDone,
  setChartSym,
  patternsMap,
  watchlist,
  holdingsMap,
  autoFetchEnabled,
  handleAddWatchlist,
  handleRemoveWatchlist,
  handleUpdateWatchlistTarget,
  handleMarkWatchlistRefresh,
  triggerWatchlistFetch,
  corporateActions,
  caRefreshing,
  handleRefreshCorporateActions,
  marketStatus,
  usMarketStatus,
  iposData,
  iposRefreshing,
  handleRefreshIpos,
  globalCues = null,
  onGlobalCuesUpdated = null,
  isAdmin,
  user,
  brokers,
  userSettings,
  handleSaveProfile,
  setShowZerodhaModal,
  setShowPurgeModal,
  setShowOnboarding,
  handleLogout,
  setTriggeredAlertsCount,
  pricesEpoch,
  checklistsEpoch = 0,
  paperEpoch = 0,
  onDataRestored,
  onFxUpdated,
  pricesRefreshing,
  handleRefreshPrices,
  indicatorsRefreshing = false,
  handleRefreshIndicators,
  handleSelectIndexStock,
  handleOpenIndexChart,
  kiteSessionActive = false,
  liveStreamEnabled = false,
  liveStreamStatus = null,
  liveTicks = null,
  onToggleLiveStream = null,
  onOpenDataSources = null,
  showToast,
}) {
  const hiddenIndicators = userSettings?.hiddenIndicators || [];
  const handleUpdateHiddenIndicators = useCallback(
    (nextHidden) => handleSaveProfile({ settings: { hiddenIndicators: nextHidden } }),
    [handleSaveProfile]
  );
  const handleUpdateScoringProfile = useCallback(
    (nextProf) => handleSaveProfile({ settings: { scoringProfile: nextProf } }),
    [handleSaveProfile]
  );
  const handleAlertsChanged = useCallback(
    (list) => setTriggeredAlertsCount((list || []).filter((a) => a.active && a.triggeredAt).length),
    [setTriggeredAlertsCount]
  );
  const scopedWatchlist = useMemo(() => {
    if (marketFilter === 'ALL') return watchlist;
    const wantUs = marketFilter === 'US';
    return {
      ...watchlist,
      items: (watchlist?.items || []).filter((w) => isUsHolding(w) === wantUs),
    };
  }, [watchlist, marketFilter]);

  return (
    <>
        {tab === 'overview' && (
          <OverviewTab
            portfolio={activePortfolio}
            fullPortfolio={portfolio}
            marketFilter={marketFilter}
            usCurrency={usCurrency}
            fxRate={fxRate}
            onSelectMarket={(mkt) => {
              setMarketFilter(mkt);
              if (mkt !== 'ALL') setTab('holdings');
            }}
            losers={scopedLosers}
            onOpenLoser={openLoser}
            onGoTab={selectTab}
            subTabJump={subTabJump}
            onSubTabChange={(st) => onActiveSubTabChange?.('overview', st)}
            onFilterSignal={handleFilterSignal}
            onOpenSector={handleOpenSector}
            onBatchQueue={handleBatchQueue}
            onAddAction={handleAddAction}
            onOpenBrokers={() => setShowZerodhaModal?.(true)}
            onOpenDataSources={onOpenDataSources}
            globalCues={globalCues}
            onToast={showToast}
          />
        )}

        {tab === 'losers' && (
          <LossAnalyzerTab
            losers={scopedLosers}
            totalCount={activePortfolio.holdings.length}
            marketFilter={marketFilter}
            usCurrency={usCurrency}
            fxRate={fxRate}
            onViewAllHoldings={() => setTab('holdings')}
            userState={userState}
            onSelectStock={openLoser}
            onUpdateSl={handleUpdateSl}
            onBatchQueue={handleBatchQueue}
            onCompareSyms={handleCompareSyms}
            onToast={showToast}
          />
        )}

        {tab === 'fundamentals' && (
          <FundamentalsTab
            holdings={activePortfolio.holdings}
            marketFilter={marketFilter}
            usCurrency={usCurrency}
            fxRate={fxRate}
            corporateActions={corporateActions}
            userState={userState}
            initialSignal={signalJump}
            hiddenIndicators={hiddenIndicators}
            onUpdateHiddenIndicators={handleUpdateHiddenIndicators}
            scoringProfile={userSettings?.scoringProfile}
            onUpdateScoringProfile={handleUpdateScoringProfile}
            indicatorsRefreshing={indicatorsRefreshing}
            onRefreshIndicators={handleRefreshIndicators}
            onSelectStock={openLoser}
          />
        )}

        {tab === 'technicals' && (
          <TechnicalsTab
            holdings={activePortfolio.holdings}
            marketFilter={marketFilter}
            usCurrency={usCurrency}
            fxRate={fxRate}
            userState={userState}
            patternsMap={patternsMap}
            hiddenIndicators={hiddenIndicators}
            onUpdateHiddenIndicators={handleUpdateHiddenIndicators}
            indicatorsRefreshing={indicatorsRefreshing}
            onRefreshIndicators={handleRefreshIndicators}
            onSelectStock={openLoser}
            onOpenChart={setChartSym}
          />
        )}

        {tab === 'watchlist' && (
          <WatchlistTab
            watchlist={scopedWatchlist}
            holdingsMap={holdingsMap}
            autoFetchEnabled={autoFetchEnabled}
            usCurrency={usCurrency}
            fxRate={fxRate}
            onAddSymbols={handleAddWatchlist}
            onRemoveSymbol={handleRemoveWatchlist}
            onUpdateTarget={handleUpdateWatchlistTarget}
            onMarkRefresh={handleMarkWatchlistRefresh}
            onTriggerFetch={triggerWatchlistFetch}
            onSelectStock={openLoser}
            onToast={showToast}
            checklistsEpoch={checklistsEpoch}
          />
        )}

        {tab === 'holdings' && (
          <AllHoldingsTab
            portfolio={activePortfolio}
            marketFilter={marketFilter}
            usCurrency={usCurrency}
            fxRate={fxRate}
            patternsMap={patternsMap}
            onOpenLoser={openLoser}
            onOpenChart={setChartSym}
            onToast={showToast}
          />
        )}

        {tab === 'brief' && (
          <DailyBriefTab
            portfolio={portfolio}
            userState={userState}
            patternsMap={patternsMap}
            corporateActions={corporateActions}
            iposData={iposData}
            globalCues={globalCues}
            usCurrency={usCurrency}
            fxRate={fxRate}
            onSelectStock={openLoser}
            onGoTab={selectTab}
          />
        )}

        {tab === 'analytics' && (
          <AnalyticsTab
            portfolio={portfolio}
            subTabJump={subTabJump}
            onSubTabChange={(st) => onActiveSubTabChange?.('analytics', st)}
            onSelectStock={openLoser}
            onAddAction={handleAddAction}
            onToast={showToast}
          />
        )}

        {tab === 'tax' && (
          <TaxIncomeTab
            portfolio={portfolio}
            corporateActions={corporateActions}
            fxRate={fxRate}
            subTabJump={subTabJump}
            onSubTabChange={(st) => onActiveSubTabChange?.('tax', st)}
            onSelectStock={openLoser}
            onBatchQueue={handleBatchQueue}
            onAddAction={handleAddAction}
            onToast={showToast}
          />
        )}

        {tab === 'networth' && (
          <NetWorthTab portfolio={portfolio} onSelectStock={openLoser} onToast={showToast} />
        )}

        {tab === 'intelligence' && (
          <IntelligenceTab
            portfolio={portfolio}
            marketFilter={marketFilter}
            fxRate={fxRate}
            subTabJump={subTabJump}
            onSubTabChange={(st) => onActiveSubTabChange?.('intelligence', st)}
            paperEpoch={paperEpoch}
            onToast={showToast}
          />
        )}

        {tab === 'pulse' && (
          <PulseTab
            portfolio={portfolio}
            subTabJump={subTabJump}
            onSubTabChange={(st) => onActiveSubTabChange?.('pulse', st)}
            onSelectStock={openLoser}
            onToast={showToast}
          />
        )}

        {tab === 'wealth' && (
          <WealthTab
            portfolio={portfolio}
            subTabJump={subTabJump}
            onSubTabChange={(st) => onActiveSubTabChange?.('wealth', st)}
            onToast={showToast}
          />
        )}

        {tab === 'earnings' && (
          <EarningsTab
            portfolio={portfolio}
            corporateActions={corporateActions}
            onSelectStock={openLoser}
            onToast={showToast}
          />
        )}

        {tab === 'alerts' && (
          <AlertsTab
            portfolio={portfolio}
            watchlist={watchlist}
            usCurrency={usCurrency}
            fxRate={fxRate}
            onSelectStock={openLoser}
            onAlertsChanged={handleAlertsChanged}
            onToast={showToast}
          />
        )}

        {tab === 'compare' && (
          <CompareTab
            holdings={portfolio.holdings || []}
            watchlistItems={watchlist.items || []}
            usCurrency={usCurrency}
            fxRate={fxRate}
            userSub={user?.sub || ''}
            privacyMode={Boolean(userSettings?.privacyMode)}
            compareJump={compareJump}
            hiddenIndicators={hiddenIndicators}
            onUpdateHiddenIndicators={handleUpdateHiddenIndicators}
            onSelectStock={openLoser}
            onOpenChart={setChartSym}
            onToast={showToast}
          />
        )}

        {tab === 'sectors' && (
          <SectorsTab
            holdings={activePortfolio.holdings}
            watchlistItems={scopedWatchlist.items || []}
            usCurrency={usCurrency}
            fxRate={fxRate}
            initialSector={sectorJump}
            onSelectStock={openLoser}
            onOpenChart={setChartSym}
            onCompareSyms={handleCompareSyms}
          />
        )}

        {tab === 'actions' && (
          <CorporateActionsTab
            holdings={activePortfolio.holdings}
            marketFilter={marketFilter}
            usCurrency={usCurrency}
            fxRate={fxRate}
            corporateActions={corporateActions}
            caRefreshing={caRefreshing}
            autoFetchEnabled={autoFetchEnabled}
            onRefreshCorporateActions={handleRefreshCorporateActions}
            onSelectStock={openLoser}
          />
        )}

        {tab === 'holidays' && (
          <MarketHolidaysTab marketStatus={marketStatus} usMarketStatus={usMarketStatus} />
        )}

        {tab === 'globalcues' && (
          <GlobalCuesTab
            initialData={globalCues}
            onDataUpdated={onGlobalCuesUpdated}
            onSelectStock={openLoser}
            onToast={showToast}
          />
        )}

        {tab === 'intraday' && (
          <IntradayTab
            userSub={user?.sub || ''}
            marketStatus={marketStatus}
            onToast={showToast}
            kiteSessionActive={kiteSessionActive}
            liveStreamEnabled={liveStreamEnabled}
            liveStreamStatus={liveStreamStatus}
            liveTicks={liveTicks}
            onToggleLiveStream={onToggleLiveStream}
          />
        )}

        {tab === 'optionchain' && (
          <OptionChainTab
            marketStatus={marketStatus}
            onToast={showToast}
            kiteSessionActive={kiteSessionActive}
            liveStreamEnabled={liveStreamEnabled}
            liveStreamStatus={liveStreamStatus}
            liveTicks={liveTicks}
            onToggleLiveStream={onToggleLiveStream}
          />
        )}

        {tab === 'indices' && (
          <NiftyIndicesTab
            isAdmin={isAdmin}
            pricesEpoch={pricesEpoch}
            pricesRefreshing={pricesRefreshing}
            usCurrency={usCurrency}
            fxRate={fxRate}
            subTabJump={subTabJump}
            onSubTabChange={(st) => onActiveSubTabChange?.('indices', st)}
            hiddenIndicators={hiddenIndicators}
            onUpdateHiddenIndicators={handleUpdateHiddenIndicators}
            scoringProfile={userSettings?.scoringProfile}
            onUpdateScoringProfile={handleUpdateScoringProfile}
            onRefreshAllPrices={autoFetchEnabled ? handleRefreshPrices : undefined}
            onSelectIndexStock={handleSelectIndexStock}
            onOpenIndexChart={handleOpenIndexChart}
            onAddWatchlist={handleAddWatchlist}
            onToast={showToast}
          />
        )}

        {tab === 'ipos' && (
          <IposTab
            iposData={iposData}
            marketFilter={marketFilter}
            usCurrency={usCurrency}
            fxRate={fxRate}
            autoFetch={autoFetchEnabled}
            refreshing={iposRefreshing}
            onRefresh={handleRefreshIpos}
            onIposUpdated={onFxUpdated}
            onToast={showToast}
          />
        )}

        {tab === 'learn' && (
          <LearnTab
            holdings={portfolio?.holdings || []}
            patternsMap={patternsMap}
            usCurrency={usCurrency}
            fxRate={fxRate}
            userSub={user?.sub || ''}
            onGoTab={selectTab}
            onSelectStock={openLoser}
            onOpenChart={setChartSym}
          />
        )}

        {tab === 'admin' && (isAdmin ? <AdminTab onToast={showToast} /> : <div className="empty-state">Administrator access required.</div>)}

        {tab === 'profile' && (
          <ProfileTab
            isAdmin={isAdmin}
            user={user}
            brokers={brokers}
            holdingsCount={portfolio?.summary?.count ?? 0}
            settings={userSettings}
            onSaveProfile={handleSaveProfile}
            onOpenBrokers={() => setShowZerodhaModal(true)}
            onOpenPurge={() => setShowPurgeModal(true)}
            onReplayOnboarding={() => setShowOnboarding(true)}
            onLogout={handleLogout}
            portfolio={portfolio}
            onDataRestored={onDataRestored}
            onFxUpdated={onFxUpdated}
            indicatorsRefreshing={indicatorsRefreshing}
            onToast={showToast}
          />
        )}

        {tab === 'queue' && (
          <ActionQueueTab
            userState={userState}
            portfolio={activePortfolio}
            marketFilter={marketFilter}
            usCurrency={usCurrency}
            fxRate={fxRate}
            onUpdateItemStatus={handleUpdateItemStatus}
            onRemoveItem={handleRemoveItem}
            onClearDone={handleClearDone}
            onBatchQueue={handleBatchQueue}
            onAddAction={handleAddAction}
            onSelectStock={openLoser}
            onOpenChart={setChartSym}
            onToast={showToast}
          />
        )}

    </>
  );
}

export default React.memo(TabRouter);
