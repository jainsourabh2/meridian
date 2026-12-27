// On-demand chapter loader for PageGuidebookDrawer so opening a single page's guidebook
// dynamically imports only its chapter chunk (~15-37 KB) instead of all 98 KB at once.

export const GUIDE_ORDER = [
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

const CHAPTER_BY_TAB = Object.assign(Object.create(null), {
  analytics: 'advanced',
  intelligence: 'advanced',
  pulse: 'advanced',
  networth: 'wealth',
  tax: 'wealth',
  wealth: 'wealth',
  globalcues: 'markets',
  intraday: 'markets',
  indices: 'markets',
  ipos: 'markets',
  actions: 'markets',
  earnings: 'markets',
  holidays: 'markets',
});

const CHAPTER_LOADERS = {
  core: () => import('./pageGuidesCore.js').then((m) => m.CORE_PAGE_GUIDES),
  advanced: () => import('./pageGuidesAdvanced.js').then((m) => m.ADVANCED_PAGE_GUIDES),
  wealth: () => import('./pageGuidesWealth.js').then((m) => m.WEALTH_PAGE_GUIDES),
  markets: () => import('./pageGuidesMarkets.js').then((m) => m.MARKETS_PAGE_GUIDES),
};

const loadedChapters = Object.create(null);
const loadedGuides = Object.create(null);
const chapterPromises = Object.create(null);

export function getGuideChapterForTab(tabId) {
  if (typeof tabId !== 'string') return 'core';
  return Object.hasOwn(CHAPTER_BY_TAB, tabId) ? CHAPTER_BY_TAB[tabId] : 'core';
}

export function getLoadedGuide(tabId, subTabId = null) {
  if (typeof tabId === 'string' && Object.hasOwn(loadedGuides, tabId)) {
    const base = loadedGuides[tabId];
    const subKey =
      typeof subTabId === 'string' && base.subGuides && Object.hasOwn(base.subGuides, subTabId)
        ? subTabId
        : null;
    return {
      ...base,
      activeSubTab: subKey,
      activeSubGuide: subKey ? base.subGuides[subKey] : null,
    };
  }
  const chapter = getGuideChapterForTab(tabId);
  if (!loadedChapters[chapter]) return null;
  if (!Object.hasOwn(loadedGuides, 'overview')) return null;
  const base = loadedGuides.overview;
  return {
    ...base,
    activeSubTab: null,
    activeSubGuide: null,
  };
}

export function areAllChaptersLoaded() {
  return Boolean(
    loadedChapters.core &&
    loadedChapters.advanced &&
    loadedChapters.wealth &&
    loadedChapters.markets
  );
}

export function listLoadedPageGuides({ includeAdmin = false } = {}) {
  return GUIDE_ORDER
    .filter((id) => (includeAdmin || id !== 'admin') && Object.hasOwn(loadedGuides, id))
    .map((id) => loadedGuides[id]);
}

export async function loadPageGuideChapter(tabId) {
  const chapter = getGuideChapterForTab(tabId);
  if (loadedChapters[chapter]) return loadedChapters[chapter];
  if (!chapterPromises[chapter]) {
    chapterPromises[chapter] = CHAPTER_LOADERS[chapter]()
      .then((map) => {
        loadedChapters[chapter] = map;
        Object.assign(loadedGuides, map);
        return map;
      })
      .catch((err) => {
        delete chapterPromises[chapter];
        throw err;
      });
  }
  return chapterPromises[chapter];
}

export async function loadAllPageGuides() {
  await Promise.all(Object.keys(CHAPTER_LOADERS).map((ch) => {
    if (loadedChapters[ch]) return loadedChapters[ch];
    if (!chapterPromises[ch]) {
      chapterPromises[ch] = CHAPTER_LOADERS[ch]()
        .then((map) => {
          loadedChapters[ch] = map;
          Object.assign(loadedGuides, map);
          return map;
        })
        .catch((err) => {
          delete chapterPromises[ch];
          throw err;
        });
    }
    return chapterPromises[ch];
  }));
  return loadedGuides;
}
