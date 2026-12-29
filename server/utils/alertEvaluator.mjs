import * as store from '../../db.mjs';
import { getIstDay } from '../../db/connection.mjs';
import { isUsExchange, isUsHolding, resolveFxRate } from '../config.mjs';
import { detectChartPatterns } from '../../src/utils/chartPatterns.js';
import { optNum } from '../../src/utils/safePrimitives.js';

export function computeTrailingStopLevel(ts, ltp, atr) {
  const rawLtp = optNum(ltp);
  const safeLtp = rawLtp != null && rawLtp > 0 ? rawLtp : 0;
  const rawPeak = optNum(ts?.peakPrice);
  const prevPeak = rawPeak != null && rawPeak > 0 ? rawPeak : 0;
  const isActive = ts?.active !== false;
  const freezePeak = !isActive || Boolean(ts?.triggeredAt);
  const peakPrice = !freezePeak ? Math.max(prevPeak, safeLtp) : (prevPeak > 0 ? prevPeak : safeLtp);
  const mode = ts?.mode === 'atr' ? 'atr' : 'pct';
  const rawParam = optNum(ts?.param);
  const param = rawParam != null && rawParam > 0
    ? Math.min(mode === 'atr' ? 20 : 95, rawParam)
    : (mode === 'atr' ? 2 : 10);
  const rawAtr = optNum(atr);
  const safeAtr = rawAtr != null && rawAtr > 0 ? rawAtr : null;

  let stopLevel = 0;
  let effectiveMode = mode;
  if (peakPrice > 0) {
    if (mode === 'atr' && safeAtr != null) {
      stopLevel = Math.max(0.05, peakPrice - param * safeAtr);
    } else {
      effectiveMode = 'pct';
      const pct = mode === 'atr' ? 10 : param;
      stopLevel = Math.max(0.05, peakPrice * (1 - pct / 100));
    }
  }
  const roundPct = (raw) => (Number.isFinite(raw) ? (Number(raw.toFixed(2)) || 0) : null);
  const distPct = safeLtp > 0 && stopLevel > 0 ? roundPct(((safeLtp - stopLevel) / safeLtp) * 100) : null;
  const drawdownPct = safeLtp > 0 && peakPrice > 0 ? roundPct(((safeLtp - peakPrice) / peakPrice) * 100) : null;
  const hit = isActive && safeLtp > 0 && stopLevel > 0 && safeLtp <= stopLevel;
  const status = !isActive
    ? 'paused'
    : (hit || Boolean(ts?.triggeredAt)
      ? 'triggered'
      : (distPct != null && distPct <= 3 ? 'near' : 'safe'));

  return {
    peakPrice: Number(peakPrice.toFixed(2)) || 0,
    stopLevel: Number(stopLevel.toFixed(2)) || 0,
    effectiveMode,
    distPct,
    drawdownPct,
    hit,
    status,
  };
}

function buildMarketItemLookup(port, wl, fxRate, quoteCache = new Map()) {
  const readyWlItems = (wl?.items || []).filter((w) => w && w.status === 'ready');
  const hMap = new Map((port?.holdings || []).map((h) => [String(h.sym || '').trim().toUpperCase(), h]));
  const wMap = new Map(readyWlItems.map((w) => [String(w.sym || '').trim().toUpperCase(), w]));
  const hByMkt = new Map();
  for (const h of port?.holdings || []) {
    const rawH = String(h.sym || '').trim().toUpperCase();
    const mkt = /\.US$/i.test(rawH) ? 'US' : (/\.(?:IN|NS|BO)$/i.test(rawH) ? 'IN' : (h.market === 'US' || isUsExchange(h.exch) ? 'US' : 'IN'));
    const bare = rawH.replace(/\.(?:US|IN|NS|BO)$/i, '');
    hByMkt.set(`${mkt}:${rawH}`, h);
    if (bare) hByMkt.set(`${mkt}:${bare}`, h);
  }
  const wByMkt = new Map();
  for (const w of readyWlItems) {
    const rawW = String(w.sym || '').trim().toUpperCase();
    const mkt = /\.US$/i.test(rawW) ? 'US' : (/\.(?:IN|NS|BO)$/i.test(rawW) ? 'IN' : (w.market === 'US' || isUsExchange(w.exch) ? 'US' : 'IN'));
    const bare = rawW.replace(/\.(?:US|IN|NS|BO)$/i, '');
    wByMkt.set(`${mkt}:${rawW}`, w);
    if (bare) wByMkt.set(`${mkt}:${bare}`, w);
  }
  const getMemoIndexQuote = (mkt, bareSym) => {
    const key = `${mkt}:${bareSym}`;
    if (quoteCache.has(key)) return quoteCache.get(key);
    const val = mkt === 'US'
      ? store.getUsIndexQuoteBySym(bareSym, fxRate)
      : store.getIndexQuoteBySym(bareSym);
    quoteCache.set(key, val || null);
    return val || null;
  };
  const resolveParts = (rawSym, rawMkt) => {
    const rawS = String(rawSym || '').trim().toUpperCase();
    const hasUsDot = /\.US$/i.test(rawS);
    const hasInDot = /\.(?:IN|NS|BO)$/i.test(rawS);
    const bareSym = rawS.replace(/\.(?:US|IN|NS|BO)$/i, '');
    const mkt = hasUsDot ? 'US' : (hasInDot ? 'IN' : (rawMkt === 'US' || rawMkt === 'IN' ? rawMkt : ''));
    const heldItem = mkt === 'US'
      ? (hByMkt.get(`US:${rawS}`) || hByMkt.get(`US:${bareSym}`) || null)
      : mkt === 'IN'
        ? (hByMkt.get(`IN:${rawS}`) || hByMkt.get(`IN:${bareSym}`) || null)
        : (hMap.get(rawS) || hMap.get(`${bareSym}.US`) || hMap.get(bareSym) || null);
    const item = heldItem || (mkt === 'US'
      ? (wByMkt.get(`US:${rawS}`) || wByMkt.get(`US:${bareSym}`) || getMemoIndexQuote('US', bareSym))
      : mkt === 'IN'
        ? (wByMkt.get(`IN:${rawS}`) || wByMkt.get(`IN:${bareSym}`) || getMemoIndexQuote('IN', bareSym))
        : (wMap.get(rawS) || wMap.get(`${bareSym}.US`) || wMap.get(bareSym)
          || getMemoIndexQuote('IN', bareSym)
          || getMemoIndexQuote('US', bareSym)));
    return { bareSym, mkt, heldItem, item };
  };
  return { quoteCache, resolveParts };
}

export function evaluateTrailingStops(sub, preloaded = null) {
  const stops = store.listTrailingStops(sub);
  if (!stops.length) return { trailingStops: [], newlyTriggered: [] };
  const port = preloaded?.port || store.getPortfolio(sub);
  const wl = preloaded?.wl || store.getWatchlist(sub);
  const fxRate = resolveFxRate(port);
  const lookup = preloaded?.lookup || buildMarketItemLookup(port, wl, fxRate, preloaded?.quoteCache instanceof Map ? preloaded.quoteCache : new Map());
  const now = new Date().toISOString();
  const today = getIstDay();
  const newlyTriggered = [];
  const enriched = [];

  for (const ts of stops) {
    const { mkt, item } = lookup.resolveParts(ts.sym, ts.market);
    const ltpOpt = optNum(item?.ltp);
    const ltp = ltpOpt != null && ltpOpt > 0 ? ltpOpt : 0;
    const atrOpt = optNum(item?.tech?.atr ?? item?.atr);
    const atr = atrOpt != null && atrOpt > 0 ? atrOpt : null;
    const prevStoredPeak = optNum(ts.peakPrice) ?? 0;
    // Freeze peakPrice once a stop has already triggered (until re-armed via edit)
    const alreadyTriggered = Boolean(ts.triggeredAt);
    const calc = computeTrailingStopLevel(ts, ltp, atr);
    const resolvedMkt = mkt || (item && isUsHolding(item) ? 'US' : 'IN');

    let peakDate = ts.peakDate || today;
    let triggeredAt = ts.triggeredAt || null;
    let dirty = false;
    if (ts.active && !alreadyTriggered && ltp > 0 && ltp > prevStoredPeak) {
      peakDate = today;
      dirty = true;
    }
    if (!alreadyTriggered && calc.hit && !triggeredAt) {
      triggeredAt = now;
      dirty = true;
      newlyTriggered.push({ ...ts, market: resolvedMkt, ltp, peakPrice: calc.peakPrice, stopLevel: calc.stopLevel, triggeredAt });
    }
    if (dirty) {
      store.updateTrailingStopPeak(sub, ts.id, calc.peakPrice, peakDate, triggeredAt);
    }

    const effPeak = alreadyTriggered && prevStoredPeak > 0 ? prevStoredPeak : calc.peakPrice;
    const rawEffDd = effPeak > 0 && ltp > 0 ? ((ltp - effPeak) / effPeak) * 100 : null;
    const effDrawdown = rawEffDd != null && Number.isFinite(rawEffDd) ? (Number(rawEffDd.toFixed(2)) || 0) : calc.drawdownPct;

    enriched.push({
      ...ts,
      name: item?.name || ts.sym,
      market: resolvedMkt,
      ltp,
      atr,
      qty: Math.max(0, optNum(item?.qty) ?? 0),
      peakPrice: effPeak,
      peakDate,
      stopLevel: calc.stopLevel,
      effectiveMode: calc.effectiveMode,
      distPct: calc.distPct,
      drawdownPct: effDrawdown,
      status: !ts.active ? 'paused' : (calc.hit || Boolean(triggeredAt) ? 'triggered' : calc.status),
      triggeredAt,
    });
  }
  return { trailingStops: enriched, newlyTriggered };
}

export function evaluateUserAlerts(sub) {
  const alerts = store.listAlerts(sub);
  const port = store.getPortfolio(sub);
  const wl = store.getWatchlist(sub);
  const state = store.getState(sub);
  const fxRate = resolveFxRate(port);
  const lookup = buildMarketItemLookup(port, wl, fxRate);
  const now = new Date().toISOString();
  const newlyTriggered = [];
  const chartCache = new Map();
  const patternCache = new Map();

  const getMemoChart = (targetMkt, bareSym) => {
    const key = `${targetMkt}:${bareSym}`;
    if (chartCache.has(key)) return chartCache.get(key);
    let series = store.resolveUserChartForMarket(sub, bareSym, targetMkt, {
      holdings: port?.holdings || [],
      wlItems: wl?.items || [],
    });
    if (!series.length) {
      series = targetMkt === 'US' ? store.getUsIndexChart(bareSym, fxRate) : store.getIndexChart(bareSym);
    }
    const safeSer = Array.isArray(series) ? series : [];
    chartCache.set(key, safeSer);
    return safeSer;
  };

  const getMemoPatterns = (targetMkt, bareSym) => {
    const key = `${targetMkt}:${bareSym}`;
    if (patternCache.has(key)) return patternCache.get(key);
    const series = getMemoChart(targetMkt, bareSym);
    const pats = series.length ? detectChartPatterns(series) : [];
    patternCache.set(key, pats);
    return pats;
  };

  for (const al of alerts) {
    if (!al.active || al.triggeredAt) continue;
    const { bareSym, mkt, heldItem, item } = lookup.resolveParts(al.sym, al.market);
    if (!item) continue;
    const isOwnedHolding = Boolean(heldItem && Number(heldItem.qty) > 0);
    const ltp = optNum(item.ltp);
    const validLtp = ltp != null && ltp > 0;
    const rsi = optNum(item.tech?.rsi);
    const thr = optNum(al.threshold);
    const targetIsUs = mkt === 'US' || (!mkt && isUsHolding(item));
    const slMap = state?.customSLs;
    const taggedKey = `${bareSym}.${targetIsUs ? 'US' : 'IN'}`;
    // Match StockDrawer & ChartModal key contract: owned holdings use item.sym; non-holdings strictly use market-tagged key
    const slKey = isOwnedHolding ? item.sym : taggedKey;
    const rawCustomSl = slMap && Object.hasOwn(slMap, slKey) ? optNum(slMap[slKey]) : null;
    const customSl = rawCustomSl != null && rawCustomSl > 0 ? rawCustomSl : null;
    const techSl = optNum(item.tech?.sl);
    const sl = thr != null && thr > 0
      ? thr
      : (customSl != null && customSl > 0
        ? customSl
        : (techSl != null && techSl > 0 ? techSl : null));
    let hit = false;
    let val = validLtp ? ltp : 0;

    if (al.kind === 'price_above' && thr != null && thr > 0 && validLtp && ltp >= thr) hit = true;
    else if (al.kind === 'price_below' && thr != null && thr > 0 && validLtp && ltp <= thr) hit = true;
    else if (al.kind === 'target_buy' && thr != null && thr > 0 && validLtp && ltp <= thr) hit = true;
    else if (al.kind === 'sl_hit' && sl != null && sl > 0 && validLtp && ltp <= sl) hit = true;
    else if (al.kind === 'rsi_below' && rsi != null && thr != null && rsi <= thr) { hit = true; val = rsi; }
    else if (al.kind === 'rsi_above' && rsi != null && thr != null && rsi >= thr) { hit = true; val = rsi; }
    else if (al.kind === 'pattern') {
      const targetMkt = targetIsUs ? 'US' : 'IN';
      const pats = getMemoPatterns(targetMkt, bareSym);
      if (pats.length > 0) hit = true;
    }

    if (hit && !al.triggeredAt) {
      store.updateAlertTrigger(sub, al.id, now, val);
      newlyTriggered.push({ ...al, triggeredAt: now, lastValue: val });
    }
  }
  const trailing = evaluateTrailingStops(sub, { port, wl, lookup });
  return { alerts: store.listAlerts(sub), newlyTriggered, trailingStops: trailing.trailingStops, trailingTriggered: trailing.newlyTriggered };
}
