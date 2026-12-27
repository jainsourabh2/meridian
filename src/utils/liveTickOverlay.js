import { INTRADAY_BAR_SEC, INTRADAY_FIRST_BAR_HHMM, INTRADAY_LAST_BAR_HHMM } from './intradayConstants.js';
import { formatIstParts } from './intradayStrategies.js';
import { isUsHolding } from './format.js';
import { recomputePortfolioAggregates } from './portfolioScope.js';
import { optNum } from './safePrimitives.js';

function resolveTickClose(tick, fallbackClose, ltp) {
  const tc = optNum(tick?.close);
  if (tc != null && tc > 0) return tc;
  const fc = optNum(fallbackClose);
  return fc != null && fc > 0 ? fc : ltp;
}

function resolveTickEpochSec(tick, nowMs) {
  const rawTs = optNum(tick?.ts);
  if (rawTs != null && rawTs > 0) {
    const sec = rawTs > 1e12 ? Math.floor(rawTs / 1000) : Math.floor(rawTs);
    if (sec >= 946_684_800 && sec <= 4_102_444_800) return sec;
  }
  return Math.floor(nowMs / 1000);
}

/**
 * Overlay live Kite WebSocket ticks onto Indian holdings and recompute portfolio summary + sector totals.
 * Returns the original portfolio reference unchanged when no Indian holding matches liveTicks.
 */
export function applyLiveTicksToPortfolio(portfolio, liveTicks) {
  if (!portfolio || !Array.isArray(portfolio.holdings) || !portfolio.holdings.length) return portfolio;
  if (!liveTicks || typeof liveTicks !== 'object') return portfolio;
  const tickKeys = Object.keys(liveTicks);
  if (!tickKeys.length) return portfolio;

  let changed = false;
  const nextHoldings = portfolio.holdings.map((h) => {
    if (!h || isUsHolding(h)) return h;
    const sym = String(h.sym || '').trim().toUpperCase().replace(/\.(?:IN|NS|BO)$/i, '');
    const tick = Object.hasOwn(liveTicks, sym) ? liveTicks[sym] : null;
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
 */
export function applyLiveTicksToWatchlist(watchlist, liveTicks) {
  if (!watchlist || !Array.isArray(watchlist.items) || !watchlist.items.length) return watchlist;
  if (!liveTicks || typeof liveTicks !== 'object' || !Object.keys(liveTicks).length) return watchlist;

  let changed = false;
  const items = watchlist.items.map((w) => {
    if (!w || w.status !== 'ready' || isUsHolding(w)) return w;
    const sym = String(w.sym || '').trim().toUpperCase().replace(/\.(?:IN|NS|BO)$/i, '');
    const tick = Object.hasOwn(liveTicks, sym) ? liveTicks[sym] : null;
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

/**
 * Overlay live Kite WebSocket ticks onto the Intraday Nifty 50 scanner & active 5-minute candle.
 * Strictly folds live ticks into the single active 5m NSE bucket (09:15–15:25) with zero interim bars.
 */
export function applyLiveTicksToIntraday(data, liveTicks, { isNseOpen = false, nowMs = Date.now() } = {}) {
  if (!data || !liveTicks || typeof liveTicks !== 'object' || !Object.keys(liveTicks).length) return data;

  let stocksChanged = false;
  const nextStocks = Array.isArray(data.stocks)
    ? data.stocks.map((s) => {
        if (!s?.sym) return s;
        const sym = String(s.sym).trim().toUpperCase().replace(/\.(?:IN|NS|BO)$/i, '');
        const tick = Object.hasOwn(liveTicks, sym) ? liveTicks[sym] : null;
        const ltp = optNum(tick?.ltp);
        if (ltp == null || ltp <= 0 || ltp === s.ltp) return s;
        stocksChanged = true;
        const prevClose = optNum(s.prevClose) || optNum(tick?.close) || 0;
        const dayChg = prevClose > 0 ? (Number((ltp - prevClose).toFixed(2)) || 0) : (optNum(tick?.dayChg) ?? s.dayChg);
        const dayPct = prevClose > 0 ? (Number(((dayChg / prevClose) * 100).toFixed(2)) || 0) : (optNum(tick?.dayPct) ?? s.dayPct);
        return { ...s, ltp, dayChg, dayPct };
      })
    : data.stocks;

  let nextSelected = data.selectedStock;
  const selSym = nextSelected?.sym ? String(nextSelected.sym).trim().toUpperCase().replace(/\.(?:IN|NS|BO)$/i, '') : '';
  if (selSym && Object.hasOwn(liveTicks, selSym)) {
    const tick = liveTicks[selSym];
    const ltp = optNum(tick?.ltp);
    if (ltp != null && ltp > 0) {
      const prevClose = optNum(nextSelected.prevClose) || optNum(tick?.close) || 0;
      const dayChg = prevClose > 0 ? (Number((ltp - prevClose).toFixed(2)) || 0) : (optNum(tick?.dayChg) ?? nextSelected.dayChg);
      const dayPct = prevClose > 0 ? (Number(((dayChg / prevClose) * 100).toFixed(2)) || 0) : (optNum(tick?.dayPct) ?? nextSelected.dayPct);
      let nextCandles = nextSelected.candles;

      // Update the single forming 5-minute candle in place during NSE live hours
      if (isNseOpen && Array.isArray(nextCandles) && nextCandles.length > 0) {
        const tickSec = resolveTickEpochSec(tick, nowMs);
        const bucketTs = Math.floor(tickSec / INTRADAY_BAR_SEC) * INTRADAY_BAR_SEC;
        const parts = formatIstParts(bucketTs);
        const last = nextCandles[nextCandles.length - 1];
        const lastTs = optNum(last?.ts);
        if (
          last &&
          lastTs != null &&
          parts.istDate &&
          parts.istDate === last.istDate &&
          parts.istTime >= INTRADAY_FIRST_BAR_HHMM &&
          parts.istTime <= INTRADAY_LAST_BAR_HHMM
        ) {
          if (bucketTs === lastTs) {
            const prevH = optNum(last.h) ?? ltp;
            const prevL = optNum(last.l) ?? ltp;
            const nextH = Math.max(prevH, ltp);
            const nextL = Math.min(prevL, ltp);
            if (nextH !== last.h || nextL !== last.l || ltp !== last.c) {
              nextCandles = nextCandles.slice();
              nextCandles[nextCandles.length - 1] = {
                ...last,
                h: nextH,
                l: nextL,
                c: ltp,
              };
            }
          } else if (bucketTs > lastTs && bucketTs - lastTs <= INTRADAY_BAR_SEC * 2) {
            nextCandles = [
              ...nextCandles,
              {
                ts: bucketTs,
                istDate: parts.istDate,
                istTime: parts.istTime,
                o: ltp,
                h: ltp,
                l: ltp,
                c: ltp,
                v: 0,
              },
            ];
          }
        }
      }

      if (ltp !== nextSelected.ltp || nextCandles !== nextSelected.candles) {
        nextSelected = {
          ...nextSelected,
          ltp,
          dayChg,
          dayPct,
          candles: nextCandles,
        };
      }
    }
  }

  if (!stocksChanged && nextSelected === data.selectedStock) return data;
  return {
    ...data,
    stocks: nextStocks,
    selectedStock: nextSelected,
  };
}
