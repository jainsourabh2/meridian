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
  optionchain: () => import('../components/OptionChainTab'),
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

const DEFAULT_IDLE_PREFETCH_ORDER = [
  'holdings',
  'fundamentals',
  'technicals',
  'intraday',
  'optionchain',
  'indices',
  'analytics',
  'globalcues',
  'networth',
  'profile',
  'brief',
  'ipos',
  'watchlist',
  'losers',
  'compare',
  'sectors',
  'intelligence',
  'pulse',
  'tax',
  'wealth',
  'alerts',
  'actions',
  'earnings',
  'queue',
  'holidays',
  'learn',
  'stockDrawer',
];

/**
 * Staggered idle-time prefetcher that warms lazy tab JS/CSS chunks after first paint
 * so clicking any tab opens immediately without Suspense loading flashes.
 * Skips automatically when the user enabled Save-Data or is on a slow 2G connection.
 */
export function scheduleIdlePrefetch(ids = DEFAULT_IDLE_PREFETCH_ORDER, { initialDelayMs = 450, batchSize = 3 } = {}) {
  if (typeof window === 'undefined') return () => {};
  try {
    const conn = navigator?.connection;
    if (conn?.saveData || conn?.effectiveType === '2g' || conn?.effectiveType === 'slow-2g') {
      return () => {};
    }
  } catch {}

  let cancelled = false;
  let timerId = null;
  let idleId = null;
  let idx = 0;

  const scheduleNext = (fn, delay) => {
    if (typeof window.requestIdleCallback === 'function') {
      idleId = window.requestIdleCallback(fn, { timeout: Math.max(800, delay * 4) });
    } else {
      timerId = setTimeout(fn, delay);
    }
  };

  const pump = () => {
    if (cancelled) return;
    let count = 0;
    while (idx < ids.length && count < batchSize) {
      const id = ids[idx++];
      if (!prefetched.has(id)) {
        prefetchTab(id);
        count += 1;
      }
    }
    if (idx < ids.length && !cancelled) {
      timerId = setTimeout(() => scheduleNext(pump, 180), 140);
    }
  };

  timerId = setTimeout(() => scheduleNext(pump, 200), initialDelayMs);

  return () => {
    cancelled = true;
    if (timerId != null) clearTimeout(timerId);
    if (idleId != null && typeof window.cancelIdleCallback === 'function') {
      try { window.cancelIdleCallback(idleId); } catch {}
    }
  };
}
