import * as store from '../../db.mjs';
import { optNum } from '../../src/utils/safePrimitives.js';
import { isUsHolding } from '../config.mjs';

const ETF_BASKET_MAP = {
  // India Nifty 50 ETFs
  NIFTYBEES: { basket: 'NIFTY50', label: 'Nifty 50 ETF' },
  SETFNIF50: { basket: 'NIFTY50', label: 'Nifty 50 ETF' },
  UTINIFTETF: { basket: 'NIFTY50', label: 'Nifty 50 ETF' },
  HDFCNIFETF: { basket: 'NIFTY50', label: 'Nifty 50 ETF' },
  NIFTYIETF: { basket: 'NIFTY50', label: 'Nifty 50 ETF' },
  NIFTYETF: { basket: 'NIFTY50', label: 'Nifty 50 ETF' },
  ICICINIFTY: { basket: 'NIFTY50', label: 'Nifty 50 ETF' },
  BSLNIFTY: { basket: 'NIFTY50', label: 'Nifty 50 ETF' },
  KOTAKNIFTY: { basket: 'NIFTY50', label: 'Nifty 50 ETF' },
  // Nifty Next 50
  JUNIORBEES: { basket: 'NEXT50', label: 'Nifty Next 50 ETF' },
  SETFNN50: { basket: 'NEXT50', label: 'Nifty Next 50 ETF' },
  NEXT50IETF: { basket: 'NEXT50', label: 'Nifty Next 50 ETF' },
  UTINEXT50: { basket: 'NEXT50', label: 'Nifty Next 50 ETF' },
  // Nifty 100 & Midcap
  NIF100BEES: { basket: 'NIFTY100', label: 'Nifty 100 ETF' },
  NIF100IETF: { basket: 'NIFTY100', label: 'Nifty 100 ETF' },
  MID150BEES: { basket: 'MIDCAP150', label: 'Nifty Midcap 150 ETF' },
  MIDCAPIETF: { basket: 'MIDCAP150', label: 'Nifty Midcap 150 ETF' },
  HDFCMID150: { basket: 'MIDCAP150', label: 'Nifty Midcap 150 ETF' },
  // India Sector ETFs
  BANKBEES: { basket: 'BANK', label: 'Nifty Bank ETF' },
  SETFNIFBK: { basket: 'BANK', label: 'Nifty Bank ETF' },
  BANKIETF: { basket: 'BANK', label: 'Nifty Bank ETF' },
  ITBEES: { basket: 'IT', label: 'Nifty IT ETF' },
  ITIETF: { basket: 'IT', label: 'Nifty IT ETF' },
  PHARMABEES: { basket: 'PHARMA', label: 'Nifty Pharma ETF' },
  AUTOBEES: { basket: 'AUTO', label: 'Nifty Auto ETF' },
  FMCGIETF: { basket: 'FMCG', label: 'Nifty FMCG ETF' },
  // US ETFs (India-listed & US-listed)
  MON100: { basket: 'NASDAQ100', label: 'Nasdaq 100 ETF' },
  QQQ: { basket: 'NASDAQ100', label: 'Nasdaq 100 ETF' },
  QQQM: { basket: 'NASDAQ100', label: 'Nasdaq 100 ETF' },
  MAFANG: { basket: 'US_TECH10', label: 'US Mega-Cap Tech ETF' },
  FNGS: { basket: 'US_TECH10', label: 'US Mega-Cap Tech ETF' },
  SPY: { basket: 'SP500', label: 'S&P 500 ETF' },
  VOO: { basket: 'SP500', label: 'S&P 500 ETF' },
  IVV: { basket: 'SP500', label: 'S&P 500 ETF' },
  SPLG: { basket: 'SP500', label: 'S&P 500 ETF' },
  VTI: { basket: 'SP500', label: 'US Total Market Proxy' },
  MASPTOP50: { basket: 'SP500_TOP50', label: 'S&P 500 Top 50 ETF' },
};

const NON_EQUITY_ETFS = new Set([
  'GOLDBEES', 'GOLDCASE', 'SETFGOLD', 'GOLDIETF', 'HDFCGOLD',
  'SILVERBEES', 'SILVERIETF', 'LIQUIDBEES', 'LIQUIDCASE', 'LIQUIDIETF',
  'GILT5YBEES', 'LTGILTBEES', 'BHARATBOND', 'CPSEETF', 'SGBAUG28', 'GLD', 'SLV', 'TLT', 'SHY',
]);

function buildWeights(stocks, mcapField, market, limit = 60, capSingle = 0.14) {
  const valid = stocks
    .filter((s) => {
      const v = optNum(s?.[mcapField]);
      return v != null && v > 0;
    })
    .sort((a, b) => (optNum(b[mcapField]) ?? 0) - (optNum(a[mcapField]) ?? 0))
    .slice(0, limit);
  if (!valid.length) return [];
  const totalMcap = valid.reduce((sum, s) => sum + (optNum(s[mcapField]) ?? 0), 0);
  if (!Number.isFinite(totalMcap) || totalMcap <= 0) return [];
  // Apply single-stock weight cap (SEBI/RIC-like index capping) and re-normalize
  const raw = valid.map((s) => ({
    sym: s.sym,
    name: s.name,
    sector: s.sector || 'Other',
    market,
    wt: Math.min(capSingle, (optNum(s[mcapField]) ?? 0) / totalMcap),
  }));
  const wtSum = raw.reduce((sum, x) => sum + x.wt, 0);
  return wtSum > 0 ? raw.map((x) => ({ ...x, wt: x.wt / wtSum })) : [];
}

let basketsCache = { ts: 0, key: '', baskets: null };

function getCachedBaskets() {
  const inSt = store.getIndexStatus();
  const usSt = store.getUsIndexStatus();
  const key = `${store.getDbVersionToken()}:${inSt.updatedAt || ''}:${inSt.pricesUpdatedAt || ''}:${inSt.total || 0}:${usSt.updatedAt || ''}:${usSt.pricesUpdatedAt || ''}:${usSt.total || 0}`;
  if (basketsCache.baskets && basketsCache.key === key && Date.now() - basketsCache.ts < 300_000) {
    return basketsCache.baskets;
  }
  const baskets = buildBaskets(86);
  basketsCache = { ts: Date.now(), key, baskets };
  return baskets;
}

function buildBaskets(fxRate) {
  const n50 = store.getIndexStocks('NIFTY50');
  const n100 = store.getIndexStocks('NIFTY100');
  const n500 = store.getIndexStocks('NIFTY500');
  const ndx = store.getUsIndexStocks('NASDAQ100', fxRate);
  const sp500 = store.getUsIndexStocks('SP500', fxRate);

  const n50Set = new Set(n50.map((s) => s.sym));
  const next50 = n100.filter((s) => !n50Set.has(s.sym));
  const n100Set = new Set(n100.map((s) => s.sym));
  const nonLarge = n500.filter((s) => !n100Set.has(s.sym));
  const midcap150 = nonLarge.slice(0, 150);
  const smallcap250 = nonLarge.slice(150, 400);

  const filterSector = (list, re) => list.filter((s) => re.test(`${s.sector || ''} ${s.name || ''}`));

  const n50W = buildWeights(n50, 'mcapCr', 'IN', 50, 0.13);
  const n100W = buildWeights(n100, 'mcapCr', 'IN', 100, 0.10);
  const usTechTop = buildWeights(
    ndx.filter((s) => ['GOOGL', 'MSFT', 'META', 'AMZN', 'AAPL', 'NVDA', 'AVGO', 'NFLX', 'TSLA', 'AMD'].includes(s.sym)),
    'mcapUsd',
    'US',
    10,
    0.15
  );

  // Parag Parikh / Global Flexi-cap style proxy (~80% Indian quality large-cap + ~20% US mega-tech)
  const usTop5 = usTechTop.slice(0, 5);
  const usTop5Sum = usTop5.reduce((s, x) => s + x.wt, 0);
  const ppfas = [
    ...buildWeights(n100, 'mcapCr', 'IN', 25, 0.10).map((x) => ({ ...x, wt: x.wt * 0.80 })),
    ...(usTop5Sum > 0 ? usTop5.map((x) => ({ ...x, wt: (x.wt / usTop5Sum) * 0.20 })) : []),
  ];
  const ppfasSum = ppfas.reduce((s, x) => s + x.wt, 0);

  return {
    NIFTY50: n50W,
    NEXT50: buildWeights(next50, 'mcapCr', 'IN', 50, 0.08),
    NIFTY100: n100W,
    NIFTY500: buildWeights(n500, 'mcapCr', 'IN', 120, 0.09),
    MIDCAP150: buildWeights(midcap150, 'mcapCr', 'IN', 80, 0.05),
    SMALLCAP250: buildWeights(smallcap250, 'mcapCr', 'IN', 80, 0.04),
    BANK: buildWeights(filterSector(n500, /bank|financial/i), 'mcapCr', 'IN', 12, 0.26),
    IT: buildWeights(filterSector(n500, /information tech|\bit\b|software/i), 'mcapCr', 'IN', 10, 0.25),
    PHARMA: buildWeights(filterSector(n500, /pharma|health/i), 'mcapCr', 'IN', 15, 0.18),
    AUTO: buildWeights(filterSector(n500, /auto/i), 'mcapCr', 'IN', 15, 0.18),
    FMCG: buildWeights(filterSector(n500, /fmcg|fast moving|consumer/i), 'mcapCr', 'IN', 15, 0.22),
    NASDAQ100: buildWeights(ndx, 'mcapUsd', 'US', 60, 0.11),
    US_TECH10: usTechTop,
    SP500: buildWeights(sp500, 'mcapUsd', 'US', 100, 0.08),
    SP500_TOP50: buildWeights(sp500, 'mcapUsd', 'US', 50, 0.11),
    PPFAS_FLEXI: ppfasSum > 0 ? ppfas.map((x) => ({ ...x, wt: x.wt / ppfasSum })) : n50W,
  };
}

function classifyMutualFund(name) {
  const n = String(name || '').toLowerCase();
  if (!n) return { kind: 'unmapped' };
  if (!/\bequity\b/.test(n) && /\b(liquid|overnight|money market|ultra short|short duration|corporate bond|gilt|debt|arbitrage|gold|silver|fd|fixed deposit|ppf|epf)\b/.test(n)) {
    return { kind: 'non_equity' };
  }
  if (/parag\s*parikh|ppfas/.test(n)) return { kind: 'equity', basket: 'PPFAS_FLEXI', label: 'Global Flexi Cap Proxy' };
  if (/nasdaq|fang|us tech/.test(n)) return { kind: 'equity', basket: 'NASDAQ100', label: 'Nasdaq 100 Proxy' };
  if (/s&p\s*500|sp\s*500|us equity|us bluechip/.test(n)) return { kind: 'equity', basket: 'SP500', label: 'S&P 500 Proxy' };
  if (/next\s*50|junior/.test(n)) return { kind: 'equity', basket: 'NEXT50', label: 'Nifty Next 50 Proxy' };
  if (/nifty\s*100|top\s*100/.test(n)) return { kind: 'equity', basket: 'NIFTY100', label: 'Nifty 100 Proxy' };
  if (/nifty\s*500|total market/.test(n)) return { kind: 'equity', basket: 'NIFTY500', label: 'Nifty 500 Proxy' };
  if (/large.*mid/.test(n)) return { kind: 'equity', basket: 'NIFTY100', label: 'Large & Mid Cap Proxy (Nifty 100)' };
  if (/nifty\s*50|nifty50|sensex|large\s*cap|largecap|bluechip|focused/.test(n)) return { kind: 'equity', basket: 'NIFTY50', label: 'Large Cap / Nifty 50 Proxy' };
  if (/mid\s*cap|midcap|mid-cap|emerging/.test(n)) return { kind: 'equity', basket: 'MIDCAP150', label: 'Midcap 150 Proxy' };
  if (/small\s*cap|smallcap|small-cap/.test(n)) return { kind: 'equity', basket: 'SMALLCAP250', label: 'Smallcap 250 Proxy' };
  if (/bank|bfsi|financial/.test(n)) return { kind: 'equity', basket: 'BANK', label: 'Banking & Financial Proxy' };
  if (/\bit\b|tech|digital|infotech/.test(n)) return { kind: 'equity', basket: 'IT', label: 'IT Sector Proxy' };
  if (/pharma|health/.test(n)) return { kind: 'equity', basket: 'PHARMA', label: 'Pharma & Healthcare Proxy' };
  if (/auto|ev\b|mobility/.test(n)) return { kind: 'equity', basket: 'AUTO', label: 'Auto Sector Proxy' };
  if (/fmcg|consumption/.test(n)) return { kind: 'equity', basket: 'FMCG', label: 'FMCG & Consumption Proxy' };
  if (/flexi\s*cap|flexicap|multi\s*cap|multicap|elss|tax\s*saver|contra|value|equity|growth|opportunities|index/.test(n)) {
    return { kind: 'equity', basket: 'NIFTY100', label: 'Diversified Equity Proxy (Nifty 100)' };
  }
  return { kind: 'unmapped' };
}

const OVERLAP_CACHE_TTL_MS = 300_000;
const MAX_OVERLAP_CACHE = 32;
const overlapCache = new Map();

export function computeStockFundOverlap(sub) {
  const portMeta = store.getPortfolioMeta(sub);
  const holdings = store.getHoldingLightRows(sub);
  const otherAssets = store.listOtherAssets(sub);
  const inSt = store.getIndexStatus();
  const usSt = store.getUsIndexStatus();
  const hSig = holdings.map((h) => `${h.market || ''}:${h.sym}:${h.cur}:${h.sector || ''}`).join(',');
  const aSig = otherAssets.map((a) => `${a.id}:${a.category}:${a.name}:${a.current}`).join(',');
  const cacheKey = `${store.getDbVersionToken()}|${sub}|${portMeta?.pricesUpdatedAt || ''}|${inSt.updatedAt || ''}:${inSt.pricesUpdatedAt || ''}:${inSt.total || 0}|${usSt.updatedAt || ''}:${usSt.pricesUpdatedAt || ''}:${usSt.total || 0}|${hSig}|${aSig}`;
  const cached = overlapCache.get(sub);
  if (cached && cached.key === cacheKey && Date.now() - cached.ts < OVERLAP_CACHE_TTL_MS) {
    return cached.data;
  }
  // Lazy-load 16 index baskets ONLY when the user holds at least one mapped ETF or equity mutual fund
  let baskets = null;

  const stockMap = new Map(); // key = `${market}:${sym}`
  const ensureStock = (market, sym, name, sector) => {
    const key = `${market}:${sym}`;
    if (!stockMap.has(key)) {
      stockMap.set(key, {
        key,
        sym,
        market,
        name: name || sym,
        sector: sector || 'Other',
        directInr: 0,
        indirectInr: 0,
        sources: [],
      });
    }
    return stockMap.get(key);
  };

  let directEquityInr = 0;
  let fundLookthroughInr = 0;
  const matchedFunds = [];
  const unmappedFunds = [];
  const nonEquityFunds = [];

  const applyFundBasket = (fundName, kind, amountInr, basketKey, proxyLabel) => {
    if (!baskets) baskets = getCachedBaskets();
    const constituents = baskets[basketKey] || [];
    if (!constituents.length) {
      unmappedFunds.push({ name: fundName, kind, amountInr: Math.round(amountInr), reason: `No constituent data for ${basketKey}` });
      return;
    }
    if (!Number.isFinite(fundLookthroughInr + amountInr)) {
      unmappedFunds.push({ name: fundName, kind, amountInr: Number.isFinite(amountInr) ? Math.round(amountInr) : 0, reason: 'Value exceeds numeric range' });
      return;
    }
    fundLookthroughInr += amountInr;
    matchedFunds.push({
      name: fundName,
      kind,
      amountInr: Math.round(amountInr),
      basket: basketKey,
      proxyLabel,
      constituentCount: constituents.length,
    });
    for (const c of constituents) {
      const alloc = amountInr * c.wt;
      if (!Number.isFinite(alloc) || alloc < 1) continue;
      const entry = ensureStock(c.market, c.sym, c.name, c.sector);
      if (Number.isFinite(entry.indirectInr + alloc)) entry.indirectInr += alloc;
      entry.sources.push({
        name: fundName,
        kind,
        amountInr: Math.round(alloc),
        weightInFund: Number((c.wt * 100).toFixed(2)),
      });
    }
  };

  const posNum = (v) => {
    const n = optNum(v);
    return n != null && n > 0 ? n : 0;
  };
  for (const h of holdings) {
    const cur = posNum(h?.cur);
    if (cur <= 0) continue;
    const sym = String(h.sym || '').trim().toUpperCase();
    if (!sym) continue;
    const normSym = sym.replace(/\.(NS|BO|IN|US)$/i, '').replace(/-(EQ|BE|BZ|BL|SM)$/i, '');
    const market = isUsHolding(h) ? 'US' : 'IN';
    if (NON_EQUITY_ETFS.has(sym) || NON_EQUITY_ETFS.has(normSym)) {
      nonEquityFunds.push({ name: `${sym} (${h.name || 'ETF'})`, kind: 'ETF', amountInr: Math.round(cur) });
      continue;
    }
    const etfMatch = Object.hasOwn(ETF_BASKET_MAP, sym)
      ? ETF_BASKET_MAP[sym]
      : (Object.hasOwn(ETF_BASKET_MAP, normSym) ? ETF_BASKET_MAP[normSym] : null);
    if (etfMatch) {
      applyFundBasket(`${sym} · ${h.name || etfMatch.label}`, 'ETF', cur, etfMatch.basket, etfMatch.label);
      continue;
    }
    if (Number.isFinite(directEquityInr + cur)) directEquityInr += cur;
    const entry = ensureStock(market, normSym || sym, h.name, h.sector);
    if (Number.isFinite(entry.directInr + cur)) entry.directInr += cur;
  }

  for (const a of otherAssets) {
    const cur = posNum(a?.current);
    if (cur <= 0) continue;
    if (a.category !== 'mutual_fund') continue;
    const fundName = String(a.name || '').trim() || 'Unnamed Fund';
    const cls = classifyMutualFund(fundName);
    if (cls.kind === 'equity') {
      applyFundBasket(fundName, 'Mutual Fund', cur, cls.basket, cls.label);
    } else if (cls.kind === 'non_equity') {
      nonEquityFunds.push({ name: fundName, kind: 'Mutual Fund', amountInr: Math.round(cur) });
    } else {
      unmappedFunds.push({ name: fundName, kind: 'Mutual Fund', amountInr: Math.round(cur), reason: 'Category not auto-mapped to an index proxy' });
    }
  }

  const rawTotalLookthrough = directEquityInr + fundLookthroughInr;
  const totalLookthroughInr = Number.isFinite(rawTotalLookthrough) ? rawTotalLookthrough : 0;
  const safeWt = (part) => {
    if (!(totalLookthroughInr > 0) || !Number.isFinite(part)) return 0;
    const pct = (part / totalLookthroughInr) * 100;
    return Number.isFinite(pct) ? (Number(pct.toFixed(2)) || 0) : 0;
  };
  const safeRound = (v) => (Number.isFinite(v) ? Math.round(v) : 0);
  const allRows = [...stockMap.values()].map((s) => {
    const rawTotal = s.directInr + s.indirectInr;
    const totalInr = Number.isFinite(rawTotal) ? rawTotal : 0;
    return {
      sym: s.sym,
      market: s.market,
      name: s.name,
      sector: s.sector,
      directInr: safeRound(s.directInr),
      indirectInr: safeRound(s.indirectInr),
      totalInr: safeRound(totalInr),
      directWt: safeWt(s.directInr),
      indirectWt: safeWt(s.indirectInr),
      totalWt: safeWt(totalInr),
      sources: s.sources.sort((a, b) => b.amountInr - a.amountInr).slice(0, 6),
    };
  });

  const overlaps = allRows
    .filter((r) => r.directInr > 0 && r.indirectInr >= 100)
    .sort((a, b) => b.totalInr - a.totalInr);

  const topConcentrations = [...allRows]
    .sort((a, b) => b.totalInr - a.totalInr)
    .slice(0, 20);

  const maxSingleStockWt = topConcentrations[0]?.totalWt || 0;
  const concentrationRisk = maxSingleStockWt >= 12 ? 'High' : (maxSingleStockWt >= 7 ? 'Moderate' : 'Low');

  const result = {
    summary: {
      totalLookthroughInr: Math.round(totalLookthroughInr),
      directEquityInr: Math.round(directEquityInr),
      fundLookthroughInr: Math.round(fundLookthroughInr),
      matchedFundCount: matchedFunds.length,
      unmappedFundCount: unmappedFunds.length,
      overlapCount: overlaps.length,
      maxSingleStockWt,
      topStockSym: topConcentrations[0]?.sym || null,
      concentrationRisk,
    },
    overlaps: overlaps.slice(0, 40),
    topConcentrations,
    matchedFunds,
    unmappedFunds,
    nonEquityFunds,
  };
  if (overlapCache.size >= MAX_OVERLAP_CACHE) {
    overlapCache.delete(overlapCache.keys().next().value);
  }
  overlapCache.set(sub, { key: cacheKey, ts: Date.now(), data: result });
  return result;
}

export function clearOverlapCache(sub) {
  if (sub) overlapCache.delete(sub);
  else overlapCache.clear();
}
