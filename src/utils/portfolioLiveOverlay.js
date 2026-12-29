import { isUsHolding } from './format.js';
import { recomputePortfolioAggregates } from './portfolioScope.js';
import { optNum } from './safePrimitives.js';

export function posNum(v, fb) {
  const n = optNum(v);
  return n != null && n > 0 ? n : fb;
}

export function resolveTickClose(tick, fallbackClose, ltp) {
  const tc = optNum(tick?.close);
  if (tc != null && tc > 0) return tc;
  const fc = optNum(fallbackClose);
  return fc != null && fc > 0 ? fc : ltp;
}

export function resolveTickEpochSec(tick, nowMs) {
  const exTs = optNum(tick?.exchangeTs);
  if (exTs != null && exTs >= 946_684_800 && exTs <= 4_102_444_800) return Math.floor(exTs);
  const rawTs = optNum(tick?.ts);
  if (rawTs != null && rawTs > 0) {
    const sec = rawTs > 1e12 ? Math.floor(rawTs / 1000) : Math.floor(rawTs);
    if (sec >= 946_684_800 && sec <= 4_102_444_800) return sec;
  }
  return Math.floor(nowMs / 1000);
}

export function resolveTickTimeMs(tick) {
  const rawTs = optNum(tick?.ts);
  if (rawTs != null && rawTs > 0) {
    return rawTs > 1e12 ? rawTs : rawTs * 1000;
  }
  const exTs = optNum(tick?.exchangeTs);
  if (exTs != null && exTs >= 946_684_800 && exTs <= 4_102_444_800) return exTs * 1000;
  return null;
}

export function isTickStaleAgainstBase(tick, baseUpdatedAtMs) {
  if (!Number.isFinite(baseUpdatedAtMs) || baseUpdatedAtMs <= 0) return false;
  const tickMs = resolveTickTimeMs(tick);
  // Allow a small 5-second clock skew tolerance; skip ticks strictly older than the REST snapshot
  return tickMs != null && tickMs + 5_000 < baseUpdatedAtMs;
}

/**
 * Overlay live Kite WebSocket ticks onto Indian holdings and recompute portfolio summary + sector totals.
 * Skips ticks older than portfolio.pricesUpdatedAt so stale WS snapshots never overwrite newer REST refreshes.
 */
export function applyLiveTicksToPortfolio(portfolio, liveTicks) {
  if (!portfolio || !Array.isArray(portfolio.holdings) || !portfolio.holdings.length) return portfolio;
  if (!liveTicks || typeof liveTicks !== 'object') return portfolio;
  const tickKeys = Object.keys(liveTicks);
  if (!tickKeys.length) return portfolio;
  const baseUpdatedAtMs = Date.parse(portfolio.pricesUpdatedAt || '');

  let changed = false;
  const nextHoldings = portfolio.holdings.map((h) => {
    if (!h || isUsHolding(h)) return h;
    const sym = String(h.sym || '').trim().toUpperCase().replace(/\.(?:IN|NS|BO)$/i, '');
    const tick = Object.hasOwn(liveTicks, sym) ? liveTicks[sym] : null;
    if (!tick || isTickStaleAgainstBase(tick, baseUpdatedAtMs)) return h;
    const ltp = optNum(tick?.ltp);
    if (ltp == null || ltp <= 0) return h;
    const close = resolveTickClose(tick, h.close, ltp);
    if (ltp === h.ltp && close === h.close) return h;
    changed = true;
    const qty = optNum(h.qty) ?? 0;
    const inv = optNum(h.inv) ?? 0;
    const cur = Number((ltp * qty).toFixed(2)) || 0;
    const pnl = Number((cur - inv).toFixed(2)) || 0;
    const pnlPct = inv > 0 ? (Number(((pnl / inv) * 100).toFixed(2)) || 0) : 0;
    const dayChg = close > 0 ? (Number(((ltp - close) * qty).toFixed(2)) || 0) : (optNum(h.dayChg) ?? 0);
    const dayPct = close > 0 ? (Number((((ltp - close) / close) * 100).toFixed(2)) || 0) : (optNum(h.dayPct) ?? 0);
    return {
      ...h,
      ltp,
      close,
      cur,
      pnl,
      pnlPct,
      dayChg,
      dayPct,
      isLoser: pnl < 0,
    };
  });

  if (!changed) return portfolio;
  return recomputePortfolioAggregates(nextHoldings, portfolio, 'ALL');
}

/**
 * Overlay live Kite WebSocket ticks onto ready Indian watchlist items.
 * Compares tick timestamps against each item's actual quote timestamp (fetchedAt / pricesUpdatedAt),
 * NOT watchlist.updatedAt (which changes on target/note metadata edits without refreshing quotes).
 */
export function applyLiveTicksToWatchlist(watchlist, liveTicks, { pricesUpdatedAt = '' } = {}) {
  if (!watchlist || !Array.isArray(watchlist.items) || !watchlist.items.length) return watchlist;
  if (!liveTicks || typeof liveTicks !== 'object' || !Object.keys(liveTicks).length) return watchlist;
  const globalQuoteMs = Date.parse(pricesUpdatedAt || '') || 0;

  let changed = false;
  const items = watchlist.items.map((w) => {
    if (!w || w.status !== 'ready' || isUsHolding(w)) return w;
    const sym = String(w.sym || '').trim().toUpperCase().replace(/\.(?:IN|NS|BO)$/i, '');
    const tick = Object.hasOwn(liveTicks, sym) ? liveTicks[sym] : null;
    const itemQuoteMs = Math.max(Date.parse(w.fetchedAt || '') || 0, globalQuoteMs);
    if (!tick || isTickStaleAgainstBase(tick, itemQuoteMs)) return w;
    const ltp = optNum(tick?.ltp);
    if (ltp == null || ltp <= 0) return w;
    const close = resolveTickClose(tick, w.close, ltp);
    if (ltp === w.ltp && close === w.close) return w;
    changed = true;
    const dayChg = close > 0 ? (Number((ltp - close).toFixed(2)) || 0) : (optNum(w.dayChg) ?? 0);
    const dayPct = close > 0 ? (Number((((ltp - close) / close) * 100).toFixed(2)) || 0) : (optNum(w.dayPct) ?? 0);
    return { ...w, ltp, close, dayChg, dayPct };
  });

  return changed ? { ...watchlist, items } : watchlist;
}
