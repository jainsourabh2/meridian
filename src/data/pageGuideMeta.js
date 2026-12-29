// Lightweight metadata mirror of PAGE_GUIDES (~3 KB) used by AppHeader and PageGuideBanner
// so the full 90 KB guidebook prose stays code-split inside lazy PageGuidebookDrawer.

const PAGE_GUIDE_META = Object.assign(Object.create(null), {
  overview: {
    id: 'overview',
    title: 'Portfolio Overview',
    group: 'Portfolio',
    stepCount: 5,
    benefitCount: 4,
    subGuides: {
      heatmap: { label: 'Treemap Heatmap', stepCount: 3, benefitCount: 3 },
      deploy: { label: 'Deploy Fresh Cash', stepCount: 4, benefitCount: 3 },
    },
  },
  holdings: { id: 'holdings', title: 'All Holdings', group: 'Portfolio', stepCount: 5, benefitCount: 3 },
  brief: { id: 'brief', title: 'Daily Brief', group: 'Portfolio', stepCount: 4, benefitCount: 3 },
  watchlist: { id: 'watchlist', title: 'Watchlist & Conviction Checklists', group: 'Portfolio', stepCount: 4, benefitCount: 3 },
  queue: { id: 'queue', title: 'Action Queue & Basket Export', group: 'Portfolio', stepCount: 5, benefitCount: 4 },
  alerts: { id: 'alerts', title: 'Alerts & Dynamic Trailing Stops', group: 'Portfolio', stepCount: 5, benefitCount: 4 },
  fundamentals: { id: 'fundamentals', title: 'Fundamentals & Custom Scoring', group: 'Research', stepCount: 5, benefitCount: 4 },
  technicals: { id: 'technicals', title: 'Technicals & 16-Pattern Scanner', group: 'Research', stepCount: 4, benefitCount: 3 },
  compare: { id: 'compare', title: 'Compare, Relative Strength & DCF', group: 'Research', stepCount: 5, benefitCount: 4 },
  losers: { id: 'losers', title: 'Loss Analyzer', group: 'Research', stepCount: 4, benefitCount: 3 },
  sectors: { id: 'sectors', title: 'Sector Peers', group: 'Research', stepCount: 3, benefitCount: 3 },
  analytics: {
    id: 'analytics',
    title: 'Analytics & Risk',
    group: 'Risk & Labs',
    stepCount: 4,
    benefitCount: 4,
    subGuides: {
      performance: { label: 'Monthly Matrix', stepCount: 3, benefitCount: 2 },
      xray: { label: 'Nifty X-Ray', stepCount: 3, benefitCount: 2 },
      risk: { label: 'VaR & Stress', stepCount: 3, benefitCount: 2 },
      rebalance: { label: 'Rebalancer', stepCount: 3, benefitCount: 2 },
    },
  },
  intelligence: {
    id: 'intelligence',
    title: 'Strategy & Quant Labs',
    group: 'Risk & Labs',
    stepCount: 4,
    benefitCount: 4,
    subGuides: {
      whatif: { label: 'What-If Shocks', stepCount: 3, benefitCount: 2 },
      factors: { label: '5-Factor & Brinson', stepCount: 3, benefitCount: 2 },
      trades: { label: 'Tradebook', stepCount: 3, benefitCount: 2 },
      behavior: { label: 'Edge & Behavior', stepCount: 3, benefitCount: 2 },
      paper: { label: 'Paper Lab', stepCount: 3, benefitCount: 2 },
      hedge: { label: 'Options Hedge', stepCount: 3, benefitCount: 2 },
      xirr: { label: 'XIRR', stepCount: 3, benefitCount: 2 },
      style: { label: 'Style Box', stepCount: 3, benefitCount: 2 },
    },
  },
  pulse: {
    id: 'pulse',
    title: 'Market Pulse',
    group: 'Risk & Labs',
    stepCount: 3,
    benefitCount: 2,
    subGuides: {
      health: { label: 'Health Check', stepCount: 3, benefitCount: 2 },
      news: { label: 'News Feed', stepCount: 3, benefitCount: 2 },
      deals: { label: 'Insider & Pledge', stepCount: 3, benefitCount: 2 },
    },
  },
  networth: { id: 'networth', title: 'Net Worth, Mutual Funds & Overlap', group: 'Wealth & Tax', stepCount: 4, benefitCount: 4 },
  tax: {
    id: 'tax',
    title: 'Tax & ITR Compliance',
    group: 'Wealth & Tax',
    stepCount: 5,
    benefitCount: 4,
    subGuides: {
      tax: { label: 'LTCG Harvester', stepCount: 3, benefitCount: 2 },
      itr: { label: 'ITR 112A & FA', stepCount: 3, benefitCount: 2 },
      dividends: { label: 'Dividends', stepCount: 3, benefitCount: 2 },
      fx: { label: 'FX Attribution', stepCount: 3, benefitCount: 2 },
    },
  },
  wealth: {
    id: 'wealth',
    title: 'Goals, Monte Carlo FIRE & Family',
    group: 'Wealth & Tax',
    stepCount: 4,
    benefitCount: 3,
    subGuides: {
      goals: { label: 'Goals', stepCount: 3, benefitCount: 2 },
      montecarlo: { label: 'Monte Carlo & FIRE', stepCount: 3, benefitCount: 2 },
      sips: { label: 'SIPs', stepCount: 3, benefitCount: 2 },
      family: { label: 'Household', stepCount: 3, benefitCount: 2 },
    },
  },
  globalcues: { id: 'globalcues', title: 'Global Cues & India Pre-Open Impact', group: 'Markets', stepCount: 5, benefitCount: 4 },
  intraday: { id: 'intraday', title: 'Intraday 5-Min Desk · Nifty 50', group: 'Markets', stepCount: 6, benefitCount: 5 },
  optionchain: { id: 'optionchain', title: 'Nifty & BankNifty Option Chain & Deep Analysis', group: 'Markets', stepCount: 5, benefitCount: 4 },
  indices: {
    id: 'indices',
    title: 'Indices & Market Scanners',
    group: 'Markets',
    stepCount: 5,
    benefitCount: 4,
    subGuides: {
      india: { label: 'Nifty 50/100/500', stepCount: 3, benefitCount: 2 },
      us: { label: 'Nasdaq & S&P 500', stepCount: 3, benefitCount: 2 },
      breadth: { label: 'Breadth & Regime', stepCount: 3, benefitCount: 2 },
      screener: { label: '41-Factor Screener', stepCount: 3, benefitCount: 2 },
      scanner: { label: 'Pattern Scanner', stepCount: 3, benefitCount: 2 },
      rotation: { label: 'Sector RRG', stepCount: 3, benefitCount: 2 },
      backtest: { label: '1Y Backtester', stepCount: 3, benefitCount: 2 },
    },
  },
  ipos: { id: 'ipos', title: 'IPO Calendar', group: 'Markets', stepCount: 3, benefitCount: 3 },
  actions: { id: 'actions', title: 'Corporate Actions', group: 'Markets', stepCount: 3, benefitCount: 2 },
  earnings: { id: 'earnings', title: 'Earnings Calendar & Log', group: 'Markets', stepCount: 3, benefitCount: 2 },
  holidays: { id: 'holidays', title: 'Market Holidays & Hours', group: 'Markets', stepCount: 3, benefitCount: 2 },
  learn: { id: 'learn', title: 'Market Academy', group: 'Learn', stepCount: 5, benefitCount: 3 },
  profile: { id: 'profile', title: 'Profile, Scoring & Settings', group: 'Workspace', stepCount: 5, benefitCount: 3 },
  admin: { id: 'admin', title: 'Admin Console', group: 'Admin', stepCount: 3, benefitCount: 2 },
  connect: { id: 'connect', title: 'Connect Brokers & Import Holdings', group: 'Getting Started', stepCount: 4, benefitCount: 3 },
  share: { id: 'share', title: 'Shared Redacted Snapshot', group: 'Public View', stepCount: 3, benefitCount: 2 },
  landing: { id: 'landing', title: 'Welcome to Meridian', group: 'Getting Started', stepCount: 3, benefitCount: 3 },
});

export function getPageGuideMeta(tabId, subTabId = null) {
  const key = typeof tabId === 'string' && Object.hasOwn(PAGE_GUIDE_META, tabId) ? tabId : 'overview';
  const base = PAGE_GUIDE_META[key];
  const subKey =
    typeof subTabId === 'string' && base.subGuides && Object.hasOwn(base.subGuides, subTabId)
      ? subTabId
      : null;
  const activeSubGuide = subKey ? base.subGuides[subKey] : null;
  return {
    ...base,
    activeSubTab: subKey,
    activeSubGuide,
  };
}

export { PAGE_GUIDE_META };
