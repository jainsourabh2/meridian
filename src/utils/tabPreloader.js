// Centralized dynamic import map & hover-intent prefetcher for lazy tabs and overlays.
// Keeping loaders in one place lets React.lazy and nav hover-prefetch share the exact same chunks.

export const TAB_LOADERS = {
  holdings: () => import('../components/AllHoldingsTab'),
  brief: () => import('../components/DailyBriefTab'),
  watchlist: () => import('../components/WatchlistTab'),
  queue: () => import('../components/ActionQueueTab'),
  alerts: () => import('../components/AlertsTab'),
  fundamentals: () => import('../components/FundamentalsTab'),
  technicals: () => import('../components/TechnicalsTab'),
  compare: () => import('../components/CompareTab'),
  losers: () => import('../components/LossAnalyzerTab'),
  sectors: () => import('../components/SectorsTab'),
  analytics: () => import('../components/AnalyticsTab'),
  intelligence: () => import('../components/IntelligenceTab'),
  pulse: () => import('../components/PulseTab'),
  networth: () => import('../components/NetWorthTab'),
  tax: () => import('../components/TaxIncomeTab'),
  wealth: () => import('../components/WealthTab'),
  globalcues: () => import('../components/GlobalCuesTab'),
  intraday: () => import('../components/IntradayTab'),
  indices: () => import('../components/NiftyIndicesTab'),
  ipos: () => import('../components/IposTab'),
  actions: () => import('../components/CorporateActionsTab'),
  earnings: () => import('../components/EarningsTab'),
  holidays: () => import('../components/MarketHolidaysTab'),
  learn: () => import('../components/LearnTab'),
  profile: () => import('../components/ProfileTab'),
  admin: () => import('../components/AdminTab'),
  stockDrawer: () => import('../components/StockDrawer'),
  chartModal: () => import('../components/ChartModal'),
  guidebook: () => import('../components/PageGuidebookDrawer'),
  dataSources: () => import('../components/DataSourcesDrawer'),
  commandPalette: () => import('../components/CommandPalette'),
};

const prefetched = new Set();

export function prefetchTab(id) {
  if (!id || prefetched.has(id) || !Object.hasOwn(TAB_LOADERS, id)) return;
  prefetched.add(id);
  try {
    TAB_LOADERS[id]().catch(() => {
      prefetched.delete(id);
    });
  } catch {
    prefetched.delete(id);
  }
}

export function prefetchTabs(ids) {
  if (!Array.isArray(ids)) return;
  for (const id of ids) prefetchTab(id);
}
