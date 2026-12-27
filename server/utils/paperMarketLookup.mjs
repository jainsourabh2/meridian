import * as store from '../../db.mjs';
import { optNum } from '../../src/utils/safePrimitives.js';
import { isUsHolding } from '../config.mjs';

const ACTIONABLE_SIGNALS = new Set(['Strong Buy', 'Buy', 'Sell', 'Strong Sell']);

/**
 * Build per-request snapshot & 1Y chart lookup helpers across holdings, watchlist,
 * Nifty 500, and US index caches for paper-trade valuation and checkpoint scoring.
 */
export function buildMarketSnapshotLookup(sub, port, fxRate) {
  const safeFx = optNum(fxRate) > 0 ? optNum(fxRate) : 86;
  const wl = store.getWatchlist(sub);
  const snapMap = new Map();
  const chartCache = new Map();

  const resolvePx = (item) => {
    const isUs = isUsHolding(item);
    const rawUsd = optNum(item?.ltpUsd);
    const rawInr = optNum(item?.ltp);
    if (isUs) {
      if (rawUsd != null && rawUsd > 0) return rawUsd;
      return rawInr != null && rawInr > 0 ? rawInr / safeFx : 0;
    }
    return rawInr != null && rawInr > 0 ? rawInr : 0;
  };

  const toNativeLevel = (val, isUs) => {
    const n = optNum(val);
    if (n == null || n <= 0) return null;
    return Number((isUs ? n / safeFx : n).toFixed(2));
  };

  const indexItem = (item, overwrite) => {
    const isUs = isUsHolding(item);
    const px = resolvePx(item);
    if (px <= 0) return;
    const mkt = isUs ? 'US' : 'IN';
    const entry = {
      price: Number(px.toFixed(2)),
      signal: item.signal || null,
      score: optNum(item.score),
      fundScore: optNum(item.fundScore),
      techScore: optNum(item.techScore),
      sl: toNativeLevel(item.tech?.sl ?? item.sl, isUs),
      target: toNativeLevel(item.tech?.r1 ?? item.r1, isUs),
    };
    const rawItemSym = String(item.sym || '').trim().toUpperCase();
    const bareItemSym = rawItemSym.replace(/\.(?:US|IN|NS|BO)$/i, '');
    const key = `${bareItemSym}:${mkt}`;
    if (bareItemSym && (overwrite || !snapMap.has(key))) snapMap.set(key, entry);
    if (rawItemSym && rawItemSym !== bareItemSym && (overwrite || !snapMap.has(`${rawItemSym}:${mkt}`))) {
      snapMap.set(`${rawItemSym}:${mkt}`, entry);
    }
  };

  for (const h of port?.holdings || []) indexItem(h, true);
  for (const w of wl?.items || []) {
    if (w && w.status === 'ready') indexItem(w, false);
  }

  const canonKey = (sym, market) => {
    const raw = String(sym || '').trim().toUpperCase();
    const mkt = /\.US$/i.test(raw) ? 'US' : (/\.(?:IN|NS|BO)$/i.test(raw) ? 'IN' : (market === 'US' ? 'US' : 'IN'));
    const bare = raw.replace(/\.(?:US|IN|NS|BO)$/i, '');
    return { bare, mkt, key: `${bare}:${mkt}` };
  };

  const getSnapshot = (sym, market) => {
    const { bare, mkt, key } = canonKey(sym, market);
    if (!bare) return null;
    if (snapMap.has(key)) return snapMap.get(key);
    const idxRow = mkt === 'US' ? store.getUsIndexStockBySym(bare, 1) : store.getIndexStockBySym(bare);
    const pxRaw = mkt === 'US' ? idxRow?.ltpUsd : idxRow?.ltp;
    if (idxRow && pxRaw > 0) {
      const entry = {
        price: Number(Number(pxRaw).toFixed(2)),
        signal: idxRow.signal || null,
        score: optNum(idxRow.score),
        fundScore: optNum(idxRow.fundScore),
        techScore: optNum(idxRow.techScore),
        sl: optNum(idxRow.tech?.sl ?? idxRow.sl),
        target: optNum(idxRow.tech?.r1 ?? idxRow.r1),
      };
      snapMap.set(key, entry);
      if (Array.isArray(idxRow.series) && idxRow.series.length) {
        chartCache.set(key, { series: idxRow.series, seriesPriceDivisor: 1 });
      }
      return entry;
    }
    snapMap.set(key, null);
    return null;
  };

  const getChartSeries = (sym, market) => {
    const { bare, mkt, key } = canonKey(sym, market);
    if (!bare) return { series: [], seriesPriceDivisor: 1 };
    if (chartCache.has(key)) return chartCache.get(key);
    let out = { series: [], seriesPriceDivisor: 1 };
    if (mkt === 'US') {
      const idxSeries = store.getUsIndexChart(bare, 1);
      if (Array.isArray(idxSeries) && idxSeries.length) {
        out = { series: idxSeries, seriesPriceDivisor: 1 };
      } else {
        const userSeries = store.resolveUserChartForMarket(sub, bare, 'US', {
          holdings: port?.holdings || [],
          wlItems: wl?.items || [],
        });
        if (Array.isArray(userSeries) && userSeries.length) {
          let lastClose = 0;
          for (let i = userSeries.length - 1; i >= 0; i -= 1) {
            const c = optNum(userSeries[i]?.[1]);
            if (c != null && c > 0) { lastClose = c; break; }
          }
          const matchedItem = (port?.holdings || []).find((h) => {
            if (!isUsHolding(h)) return false;
            return String(h.sym || '').trim().toUpperCase().replace(/\.US$/i, '') === bare;
          }) || (wl?.items || []).find((w) => {
            if (!w || w.status !== 'ready' || !isUsHolding(w)) return false;
            return String(w.sym || '').trim().toUpperCase().replace(/\.US$/i, '') === bare;
          });
          const ltpUsdNum = optNum(matchedItem?.ltpUsd);
          const ltpInrNum = optNum(matchedItem?.ltp);
          const looksUsd = ltpUsdNum > 0 && ltpInrNum > 0 && lastClose > 0 &&
            Math.abs(lastClose - ltpUsdNum) < Math.abs(lastClose - ltpInrNum);
          out = { series: userSeries, seriesPriceDivisor: looksUsd ? 1 : safeFx };
        }
      }
    } else {
      const userSeries = store.resolveUserChartForMarket(sub, bare, 'IN', {
        holdings: port?.holdings || [],
        wlItems: wl?.items || [],
      });
      if (Array.isArray(userSeries) && userSeries.length) {
        out = { series: userSeries, seriesPriceDivisor: 1 };
      } else {
        const idxSeries = store.getIndexChart(bare);
        if (Array.isArray(idxSeries) && idxSeries.length) {
          out = { series: idxSeries, seriesPriceDivisor: 1 };
        }
      }
    }
    chartCache.set(key, out);
    return out;
  };

  return { getSnapshot, getChartSeries };
}

export function resolveDirectionalLevels(side, price, rawSl, rawS1, rawR1, divisor = 1) {
  const div = divisor > 0 ? divisor : 1;
  const toVal = (v) => {
    const n = optNum(v);
    return n != null && n > 0 ? Number((n / div).toFixed(2)) : null;
  };
  const slLong = toVal(rawSl);
  const s1 = toVal(rawS1);
  const r1 = toVal(rawR1);
  if (side === 'SELL') {
    const sellSl = r1 != null && r1 > price ? r1 : null;
    const sellTgt = s1 != null && s1 < price ? s1 : (slLong != null && slLong < price ? slLong : null);
    return { sl: sellSl, target: sellTgt };
  }
  const buySl = slLong != null && slLong < price ? slLong : (s1 != null && s1 < price ? s1 : null);
  const buyTgt = r1 != null && r1 > price ? r1 : null;
  return { sl: buySl, target: buyTgt };
}

function appendIndexCandidates(rows, { market, source, buyLimit, sellLimit, priceField, pushCand }) {
  const actionable = rows.filter((s) => s && s[priceField] > 0 && ACTIONABLE_SIGNALS.has(s.signal));
  const buys = actionable
    .filter((s) => s.signal === 'Strong Buy' || s.signal === 'Buy')
    .sort((a, b) => (optNum(b.score) ?? 0) - (optNum(a.score) ?? 0))
    .slice(0, buyLimit);
  const sells = actionable
    .filter((s) => s.signal === 'Strong Sell' || s.signal === 'Sell')
    .sort((a, b) => (optNum(a.score) ?? 100) - (optNum(b.score) ?? 100))
    .slice(0, sellLimit);
  for (const s of [...buys, ...sells]) {
    const suggestedSide = s.signal === 'Sell' || s.signal === 'Strong Sell' ? 'SELL' : 'BUY';
    const px = Number(Number(s[priceField]).toFixed(2));
    const lvl = resolveDirectionalLevels(suggestedSide, px, s.tech?.sl, s.tech?.s1, s.tech?.r1, 1);
    pushCand({
      sym: s.sym,
      name: String(s.name || s.sym).slice(0, 60),
      market,
      source,
      price: px,
      signal: s.signal,
      suggestedSide,
      score: optNum(s.score),
      fundScore: optNum(s.fundScore),
      techScore: optNum(s.techScore),
      sl: lvl.sl,
      target: lvl.target,
    });
  }
}

export function buildSignalCandidates(port, fxRate) {
  const safeFx = optNum(fxRate) > 0 ? optNum(fxRate) : 86;
  const seen = new Set();
  const candidates = [];

  const pushCand = (item) => {
    const key = `${item.sym}:${item.market}`;
    if (!item.sym || item.price <= 0 || seen.has(key)) return;
    seen.add(key);
    candidates.push(item);
  };

  // 1. User holdings with Buy / Strong Buy / Sell / Strong Sell signals
  const holdingList = (port?.holdings || [])
    .filter((h) => h && ACTIONABLE_SIGNALS.has(h.signal))
    .sort((a, b) => Math.abs((optNum(b.score) ?? 50) - 50) - Math.abs((optNum(a.score) ?? 50) - 50));

  for (const h of holdingList) {
    const isUs = isUsHolding(h);
    const rawUsd = optNum(h.ltpUsd);
    const rawInr = optNum(h.ltp);
    const px = isUs
      ? (rawUsd != null && rawUsd > 0 ? rawUsd : (rawInr != null && rawInr > 0 ? rawInr / safeFx : 0))
      : (rawInr != null && rawInr > 0 ? rawInr : 0);
    if (px <= 0) continue;
    const suggestedSide = h.signal === 'Sell' || h.signal === 'Strong Sell' ? 'SELL' : 'BUY';
    const lvl = resolveDirectionalLevels(
      suggestedSide,
      px,
      h.tech?.sl ?? h.sl,
      h.tech?.s1 ?? h.s1,
      h.tech?.r1 ?? h.r1,
      isUs ? safeFx : 1
    );
    const symClean = String(h.sym || '').trim().toUpperCase().replace(/\.(?:US|IN|NS|BO)$/i, '');
    pushCand({
      sym: symClean,
      name: String(h.name || symClean).slice(0, 60),
      market: isUs ? 'US' : 'IN',
      source: 'Holding',
      price: Number(px.toFixed(2)),
      signal: h.signal,
      suggestedSide,
      score: optNum(h.score),
      fundScore: optNum(h.fundScore),
      techScore: optNum(h.techScore),
      sl: lvl.sl,
      target: lvl.target,
    });
  }

  // 2. Top Nifty 500 & US index signal picks
  appendIndexCandidates(store.getIndexStocks('NIFTY500'), {
    market: 'IN',
    source: 'Nifty 500',
    buyLimit: 12,
    sellLimit: 8,
    priceField: 'ltp',
    pushCand,
  });
  appendIndexCandidates(store.getUsIndexStocks('ALL', 1), {
    market: 'US',
    source: 'US Index',
    buyLimit: 10,
    sellLimit: 6,
    priceField: 'ltpUsd',
    pushCand,
  });

  return candidates.slice(0, 60);
}
