import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isUsHolding } from '../utils/format';
import { applyScoringProfileToStocks } from '../utils/scoringProfiles';
import { notifyUnauthorized } from '../utils/api';
import { useSessionAbort } from './useSessionAbort';

function parseIndexResp(r, url, { signal, isCurrent }) {
  if (r.status === 401) {
    if (!signal?.aborted && isCurrent()) notifyUnauthorized(r, url);
    return { __unauth: true };
  }
  return r.ok ? r.json().catch(() => null) : null;
}

/**
 * Manages stock drawer & full-screen chart selection across portfolio holdings,
 * watchlist items, and external Nifty 500 / US index stocks with race-safe async hydration.
 */
export function useStockSelection({
  portfolio,
  losers,
  watchlist,
  scoringProfile = null,
  onNotFound,
  authenticated = true,
  sessionEpochRef: externalSessionEpochRef = null,
}) {
  const [selectedSym, setSelectedSym] = useState(null);
  const [selectedMarket, setSelectedMarket] = useState('');
  const [externalStock, setExternalStock] = useState(null);
  const extFetchSeqRef = useRef(0);
  const [chartSym, setChartSym] = useState(null);
  const [chartMarket, setChartMarket] = useState('');
  const [externalChartStock, setExternalChartStock] = useState(null);
  const chartFetchSeqRef = useRef(0);
  const { mountedRef, getEpoch, makeTrackedController, releaseController } = useSessionAbort({
    authenticated,
    sessionEpochRef: externalSessionEpochRef,
    onReset: () => {
      ++extFetchSeqRef.current;
      ++chartFetchSeqRef.current;
    },
  });

  useEffect(() => () => {
    ++extFetchSeqRef.current;
    ++chartFetchSeqRef.current;
  }, []);

  const loserMap = useMemo(
    () => Object.fromEntries((losers || []).filter((l) => l?.sym).map((l) => [`${isUsHolding(l) ? 'US' : 'IN'}:${l.sym}`, l])),
    [losers]
  );

  const inferMarketFromSym = (rawSym, marketHint = '') => {
    const s = String(rawSym || '').trim().toUpperCase();
    if (/\.US$/i.test(s)) return 'US';
    if (/\.(?:IN|NS|BO)$/i.test(s)) return 'IN';
    const normMkt = String(marketHint || '').trim().toUpperCase();
    return normMkt === 'US' || normMkt === 'IN' ? normMkt : '';
  };

  const stripMktSuffix = (rawSym, isUsItem) => {
    const up = String(rawSym || '').trim().toUpperCase();
    return isUsItem ? up.replace(/\.US$/i, '') : up.replace(/\.(?:IN|NS|BO)$/i, '');
  };

  const symMatches = (item, targetSym, wantMkt = '') => {
    if (!item?.sym || !targetSym) return false;
    const itemIsUs = isUsHolding(item);
    const itemMkt = itemIsUs ? 'US' : 'IN';
    const effMkt = inferMarketFromSym(targetSym, wantMkt);
    if (effMkt && itemMkt !== effMkt) return false;
    const tUp = String(targetSym).trim().toUpperCase();
    const iUp = String(item.sym).trim().toUpperCase();
    if (iUp === tUp) return true;
    return stripMktSuffix(iUp, itemIsUs) === stripMktSuffix(tUp, itemIsUs);
  };

  const selectedStock = useMemo(() => {
    if (!selectedSym || !portfolio) return null;
    const wantMkt = selectedMarket === 'US' || selectedMarket === 'IN' ? selectedMarket : '';
    let base = null;
    const h = (portfolio.holdings || []).find((x) => symMatches(x, selectedSym, wantMkt))
      || (!wantMkt ? (portfolio.holdings || []).find((x) => symMatches(x, selectedSym, '')) : null);
    if (h) {
      const hMkt = isUsHolding(h) ? 'US' : 'IN';
      const l = loserMap[`${hMkt}:${h.sym}`];
      base = l ? { ...l, ...h } : (h.tech ? { ...h.tech, ...h } : h);
    } else {
      const w = (watchlist?.items || []).find((x) => x.status === 'ready' && symMatches(x, selectedSym, wantMkt))
        || (!wantMkt ? (watchlist?.items || []).find((x) => x.status === 'ready' && symMatches(x, selectedSym, '')) : null);
      if (w) {
        base = { ...(w.tech || {}), ...w, isWatchlist: true, qty: 0, pnl: 0, pnlPct: 0, avg: w.ltp, cur: 0 };
      } else if (externalStock && symMatches(externalStock, selectedSym, wantMkt)) {
        base = externalStock;
      }
    }
    if (!base) return null;
    if (scoringProfile && !base.scoringProfileLabel) {
      return applyScoringProfileToStocks([base], scoringProfile)[0] || base;
    }
    return base;
  }, [selectedSym, selectedMarket, portfolio, loserMap, watchlist, externalStock, scoringProfile]);

  const openLoser = useCallback(
    (sym, marketHint = '') => {
      if (!sym) return;
      const seq = ++extFetchSeqRef.current;
      const wantMkt = inferMarketFromSym(sym, marketHint);
      const inPort = (portfolio?.holdings || []).some((h) => symMatches(h, sym, wantMkt));
      const inWl = (watchlist?.items || []).some((w) => w.status === 'ready' && symMatches(w, sym, wantMkt));
      setSelectedMarket(wantMkt);
      if (inPort || inWl) {
        setExternalStock(null);
        setSelectedSym(sym);
        return;
      }
      setExternalStock(null);
      setSelectedSym(sym);
      const preferUs = wantMkt === 'US';
      const firstEp = preferUs ? '/api/indices/us/stock' : '/api/indices/stock';
      const fallbackEp = preferUs ? '/api/indices/stock' : '/api/indices/us/stock';
      const firstUrl = `${firstEp}?sym=${encodeURIComponent(sym)}`;
      const fallbackUrl = `${fallbackEp}?sym=${encodeURIComponent(sym)}`;
      const reqEpoch = getEpoch();
      const ac = makeTrackedController();
      const isCurrent = () => mountedRef.current && !ac.signal.aborted && reqEpoch === getEpoch() && extFetchSeqRef.current === seq;
      fetch(firstUrl, { signal: ac.signal })
        .then((r) => parseIndexResp(r, firstUrl, { signal: ac.signal, isCurrent }))
        .then((firstData) => {
          if (!isCurrent()) return null;
          if (firstData?.__unauth) return firstData;
          if (firstData?.ok && firstData.stock) return firstData;
          if (!wantMkt) {
            return fetch(fallbackUrl, { signal: ac.signal }).then((r2) => parseIndexResp(r2, fallbackUrl, { signal: ac.signal, isCurrent }));
          }
          return null;
        })
        .then((data) => {
          if (!isCurrent()) return;
          if (data?.__unauth) {
            setSelectedSym(null);
            return;
          }
          if (data?.ok && data.stock) {
            setSelectedMarket(isUsHolding(data.stock) ? 'US' : 'IN');
            setExternalStock({ ...data.stock, isIndexStock: true });
          } else {
            setSelectedSym(null);
            onNotFound?.(`${sym} is not in your portfolio, watchlist, or index datasets yet. Add it to Watchlist to analyze.`);
          }
        })
        .catch((err) => {
          if (err?.name !== 'AbortError' && isCurrent()) {
            setSelectedSym(null);
            onNotFound?.(`Could not load details for ${sym}.`);
          }
        })
        .finally(() => releaseController(ac));
    },
    [portfolio?.holdings, watchlist?.items, onNotFound, getEpoch, makeTrackedController, releaseController, mountedRef]
  );

  const handleSelectIndexStock = useCallback(
    (st) => {
      if (!st?.sym) return;
      const seq = ++extFetchSeqRef.current;
      const isUsStock = isUsHolding(st);
      const stMkt = isUsStock ? 'US' : 'IN';
      const inPort = (portfolio?.holdings || []).some((h) => symMatches(h, st.sym, stMkt));
      const inWl = (watchlist?.items || []).some((w) => w.status === 'ready' && symMatches(w, st.sym, stMkt));
      setSelectedMarket(stMkt);
      if (inPort || inWl) {
        setExternalStock(null);
        setSelectedSym(st.sym);
        return;
      }
      const immediate = {
        ...(st.tech || {}),
        ...st,
        exch: st.exch || (isUsStock ? 'NASDAQ' : 'NSE'),
        market: isUsStock ? 'US' : 'IN',
        currency: isUsStock ? 'USD' : 'INR',
        isWatchlist: true,
        isIndexStock: true,
        qty: 0,
        avg: st.ltp || 0,
        inv: 0,
        cur: 0,
        pnl: 0,
        pnlPct: 0,
      };
      setExternalStock(immediate);
      setSelectedSym(st.sym);
      if (!st.fundamentals || !st.tech || !st.scoreBreakdown || !st.indicatorMeta) {
        const ep = isUsStock ? '/api/indices/us/stock' : '/api/indices/stock';
        const epUrl = `${ep}?sym=${encodeURIComponent(st.sym)}`;
        const reqEpoch = getEpoch();
        const ac = makeTrackedController();
        const isCurrent = () => mountedRef.current && !ac.signal.aborted && reqEpoch === getEpoch() && extFetchSeqRef.current === seq;
        fetch(epUrl, { signal: ac.signal })
          .then((r) => parseIndexResp(r, epUrl, { signal: ac.signal, isCurrent }))
          .then((data) => {
            if (isCurrent() && data?.ok && data.stock) {
              setExternalStock({ ...data.stock, isIndexStock: true });
            }
          })
          .catch(() => {})
          .finally(() => releaseController(ac));
      }
    },
    [portfolio?.holdings, watchlist?.items, getEpoch, makeTrackedController, releaseController, mountedRef]
  );

  const openChart = useCallback(
    (sym, marketHint = '') => {
      if (!sym) {
        ++chartFetchSeqRef.current;
        setExternalChartStock(null);
        setChartMarket('');
        setChartSym(null);
        return;
      }
      const seq = ++chartFetchSeqRef.current;
      const wantMkt = inferMarketFromSym(sym, marketHint);
      const inPort = (portfolio?.holdings || []).some((h) => symMatches(h, sym, wantMkt));
      const inWl = (watchlist?.items || []).some((w) => w.status === 'ready' && symMatches(w, sym, wantMkt));
      setChartMarket(wantMkt);
      if (inPort || inWl) {
        setExternalChartStock(null);
        setChartSym(sym);
        return;
      }
      if (externalStock && symMatches(externalStock, sym, wantMkt)) {
        setExternalChartStock(externalStock);
        setChartSym(sym);
        return;
      }
      const preferUs = wantMkt === 'US';
      setExternalChartStock(
        preferUs
          ? { sym, exch: 'NASDAQ', market: 'US', currency: 'USD', name: sym, ltp: 0 }
          : null
      );
      setChartSym(sym);
      const firstEp = preferUs ? '/api/indices/us/stock' : '/api/indices/stock';
      const fallbackEp = preferUs ? '/api/indices/stock' : '/api/indices/us/stock';
      const firstUrl = `${firstEp}?sym=${encodeURIComponent(sym)}`;
      const fallbackUrl = `${fallbackEp}?sym=${encodeURIComponent(sym)}`;
      const reqEpoch = getEpoch();
      const ac = makeTrackedController();
      const isCurrent = () => mountedRef.current && !ac.signal.aborted && reqEpoch === getEpoch() && chartFetchSeqRef.current === seq;
      fetch(firstUrl, { signal: ac.signal })
        .then((r) => parseIndexResp(r, firstUrl, { signal: ac.signal, isCurrent }))
        .then((firstData) => {
          if (!isCurrent()) return null;
          if (firstData?.__unauth) return firstData;
          if (firstData?.ok && firstData.stock) return firstData;
          if (!wantMkt) {
            return fetch(fallbackUrl, { signal: ac.signal }).then((r2) => parseIndexResp(r2, fallbackUrl, { signal: ac.signal, isCurrent }));
          }
          return null;
        })
        .then((data) => {
          if (isCurrent() && data?.ok && data.stock) {
            setChartMarket(isUsHolding(data.stock) ? 'US' : 'IN');
            setExternalChartStock({ ...data.stock, isIndexStock: true });
          }
        })
        .catch(() => {})
        .finally(() => releaseController(ac));
    },
    [portfolio?.holdings, watchlist?.items, externalStock, getEpoch, makeTrackedController, releaseController, mountedRef]
  );

  const handleOpenIndexChart = useCallback(
    (st) => {
      if (!st?.sym) return;
      const seq = ++chartFetchSeqRef.current;
      const isUsStock = isUsHolding(st);
      const stMkt = isUsStock ? 'US' : 'IN';
      const inPort = (portfolio?.holdings || []).some((h) => symMatches(h, st.sym, stMkt));
      const inWl = (watchlist?.items || []).some((w) => w.status === 'ready' && symMatches(w, st.sym, stMkt));
      setChartMarket(stMkt);
      if (inPort || inWl) {
        setExternalChartStock(null);
        setChartSym(st.sym);
        return;
      }
      setExternalChartStock({
        ...st,
        exch: st.exch || (isUsStock ? 'NASDAQ' : 'NSE'),
        market: stMkt,
        currency: isUsStock ? 'USD' : 'INR',
        isIndexStock: true,
      });
      setChartSym(st.sym);
      if (!st.tech) {
        const ep = isUsStock ? '/api/indices/us/stock' : '/api/indices/stock';
        const epUrl = `${ep}?sym=${encodeURIComponent(st.sym)}`;
        const reqEpoch = getEpoch();
        const ac = makeTrackedController();
        const isCurrent = () => mountedRef.current && !ac.signal.aborted && reqEpoch === getEpoch() && chartFetchSeqRef.current === seq;
        fetch(epUrl, { signal: ac.signal })
          .then((r) => parseIndexResp(r, epUrl, { signal: ac.signal, isCurrent }))
          .then((data) => {
            if (isCurrent() && data?.ok && data.stock) {
              setExternalChartStock({ ...data.stock, isIndexStock: true });
            }
          })
          .catch(() => {})
          .finally(() => releaseController(ac));
      }
    },
    [portfolio?.holdings, watchlist?.items, getEpoch, makeTrackedController, releaseController, mountedRef]
  );

  const closeStock = useCallback(() => {
    ++extFetchSeqRef.current;
    setSelectedSym(null);
    setSelectedMarket('');
    setExternalStock(null);
  }, []);

  const resetStockSelection = useCallback(() => {
    ++extFetchSeqRef.current;
    ++chartFetchSeqRef.current;
    setSelectedSym(null);
    setSelectedMarket('');
    setExternalStock(null);
    setChartSym(null);
    setChartMarket('');
    setExternalChartStock(null);
  }, []);

  return {
    selectedSym,
    setSelectedSym,
    externalStock,
    setExternalStock,
    chartSym,
    chartMarket,
    setChartSym,
    externalChartStock,
    setExternalChartStock,
    selectedStock,
    openLoser,
    closeStock,
    handleSelectIndexStock,
    openChart,
    handleOpenIndexChart,
    resetStockSelection,
  };
}
