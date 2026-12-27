import { CORE_PAGE_GUIDES } from './pageGuidesCore.js';
import { ADVANCED_PAGE_GUIDES } from './pageGuidesAdvanced.js';
import { WEALTH_PAGE_GUIDES } from './pageGuidesWealth.js';
import { MARKETS_PAGE_GUIDES } from './pageGuidesMarkets.js';

const PAGE_GUIDES = Object.assign(
  Object.create(null),
  CORE_PAGE_GUIDES,
  ADVANCED_PAGE_GUIDES,
  WEALTH_PAGE_GUIDES,
  MARKETS_PAGE_GUIDES
);

const GUIDE_ORDER = [
  'overview',
  'holdings',
  'brief',
  'watchlist',
  'queue',
  'alerts',
  'fundamentals',
  'technicals',
  'compare',
  'losers',
  'sectors',
  'analytics',
  'intelligence',
  'pulse',
  'networth',
  'tax',
  'wealth',
  'globalcues',
  'intraday',
  'indices',
  'ipos',
  'actions',
  'earnings',
  'holidays',
  'learn',
  'profile',
  'admin',
];

export function getPageGuide(tabId, subTabId = null) {
  const key = typeof tabId === 'string' && Object.hasOwn(PAGE_GUIDES, tabId) ? tabId : 'overview';
  const base = PAGE_GUIDES[key];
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

export function listAllPageGuides({ includeAdmin = false } = {}) {
  return GUIDE_ORDER
    .filter((id) => (includeAdmin || id !== 'admin') && Object.hasOwn(PAGE_GUIDES, id))
    .map((id) => PAGE_GUIDES[id]);
}

export { PAGE_GUIDES, GUIDE_ORDER };
