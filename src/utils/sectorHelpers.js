// Lightweight sector family & peer lookup helpers (decoupled from SectorsTab so StockDrawer
// does not share a module dependency with SectorsTab).

export const SECTOR_FAMILY = {
  'US Technology': 'Technology & IT',
  'IT, Cloud & EMS': 'Technology & IT',
  'US Basic Materials': 'Metals & Materials',
  'Metals, Mining & Coal': 'Metals & Materials',
  'US Industrials': 'Industrials & Capital Goods',
  'Capital Goods & Industrials': 'Industrials & Capital Goods',
  'US Communication': 'Telecom & Communication',
  'Telecom & Digital': 'Telecom & Communication',
};

export function getRelatedSectorName(sector) {
  const fam = Object.hasOwn(SECTOR_FAMILY, sector) ? SECTOR_FAMILY[sector] : null;
  if (!fam) return null;
  return Object.keys(SECTOR_FAMILY).find((k) => k !== sector && SECTOR_FAMILY[k] === fam) || null;
}

export function getSectorPeers(stock, allStocks, includeRelated = false) {
  if (!stock?.sector) return [];
  const related = includeRelated ? getRelatedSectorName(stock.sector) : null;
  return (Array.isArray(allStocks) ? allStocks : [])
    .filter((s) => s && (s.sector === stock.sector || (related && s.sector === related)))
    .sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || (b.cur ?? 0) - (a.cur ?? 0));
}
