import { useCallback, useMemo, useState } from 'react';
import { buildScopedPortfolio, getHoldingMarket } from '../utils/portfolioScope';

/**
 * Persisted display & refresh preferences for the portfolio workbench.
 */
export function usePortfolioPreferences() {
  const [marketFilter, setMarketFilter] = useState('ALL'); // 'ALL' | 'IN' | 'US'
  const [usCurrency, setUsCurrency] = useState(() => {
    try {
      return localStorage.getItem('kitedesk_us_ccy') === 'INR' ? 'INR' : 'USD';
    } catch {
      return 'USD';
    }
  });
  const handleSetUsCurrency = useCallback((ccy) => {
    setUsCurrency(ccy);
    try {
      localStorage.setItem('kitedesk_us_ccy', ccy);
    } catch {}
  }, []);

  const [pricesRefreshing, setPricesRefreshing] = useState(false);
  const [priceIntervalMin, setPriceIntervalMin] = useState(() => {
    try {
      const saved = localStorage.getItem('meridian_price_interval_min');
      if (saved !== null && saved !== '' && [0, 2, 5, 10, 15].includes(Number(saved))) return Number(saved);
    } catch {}
    return 5;
  });
  const [autoRefreshPaused, setAutoRefreshPaused] = useState(false);
  const [pricesEpoch, setPricesEpoch] = useState(0);

  const handlePricesSynced = useCallback(() => {
    setPricesEpoch((n) => n + 1);
  }, []);

  return {
    marketFilter,
    setMarketFilter,
    usCurrency,
    setUsCurrency,
    handleSetUsCurrency,
    pricesRefreshing,
    setPricesRefreshing,
    priceIntervalMin,
    setPriceIntervalMin,
    autoRefreshPaused,
    setAutoRefreshPaused,
    pricesEpoch,
    handlePricesSynced,
  };
}

/**
 * Derived scoped portfolio views and header badge counts.
 */
export function useDerivedPortfolioScope({ portfolio, losers, userState, watchlist, marketFilter }) {
  const pendingCount = useMemo(
    () => (userState.queue || []).filter((q) => q.status === 'queued' || q.status === 'ready').length,
    [userState.queue]
  );

  const pendingWlCount = useMemo(
    () => (watchlist.items || []).filter((i) => i.status === 'pending_fetch' || i.status === 'fetching').length,
    [watchlist.items]
  );

  const marketCounts = useMemo(() => {
    const all = portfolio?.holdings || [];
    let inCount = 0;
    let usCount = 0;
    for (const h of all) {
      if (getHoldingMarket(h) === 'US') usCount += 1;
      else inCount += 1;
    }
    return { all: all.length, inCount, usCount };
  }, [portfolio]);

  const scopedPortfolio = useMemo(
    () => buildScopedPortfolio(portfolio, marketFilter),
    [portfolio, marketFilter]
  );

  const scopedLosers = useMemo(() => {
    if (marketFilter === 'ALL') return losers;
    return losers.filter((l) => getHoldingMarket(l) === marketFilter);
  }, [losers, marketFilter]);

  return {
    pendingCount,
    pendingWlCount,
    marketCounts,
    scopedPortfolio,
    scopedLosers,
  };
}
