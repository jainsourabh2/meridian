import { useCallback, useEffect, useRef, useState } from 'react';
import { clearApiCache, notifyUnauthorized } from '../utils/api';
import { isUsHolding } from '../utils/format';
import { useSessionAbort } from './useSessionAbort';

export function useMarketRefresh({
  authenticated,
  portfolio,
  marketStatus,
  usMarketStatus,
  pricesRefreshing,
  setPricesRefreshing,
  pricesUpdatedAt,
  setPricesUpdatedAt,
  pricesMeta,
  setPricesMeta,
  priceIntervalMin,
  setPriceIntervalMin,
  savedPriceIntervalMin,
  onAutoDisabled,
  autoRefreshPaused,
  setAutoRefreshPaused,
  loadWorkspaceData,
  onPricesSynced,
  showToast,
  sessionEpochRef: externalSessionEpochRef = null,
}) {
  const [caRefreshing, setCaRefreshing] = useState(false);
  const [iposRefreshing, setIposRefreshing] = useState(false);
  const priceRefreshSilentRef = useRef(false);
  const pricesRefreshingRef = useRef(Boolean(pricesRefreshing));
  pricesRefreshingRef.current = Boolean(pricesRefreshing);
  const postInFlightRef = useRef(false);
  const iposInFlightRef = useRef(false);
  const caInFlightRef = useRef(false);
  const lastAutoAttemptRef = useRef(0);
  const { mountedRef, authRef, getEpoch, makeTrackedController, releaseController } = useSessionAbort({
    authenticated,
    sessionEpochRef: externalSessionEpochRef,
    onReset: () => {
      pricesRefreshingRef.current = false;
      postInFlightRef.current = false;
      iposInFlightRef.current = false;
      caInFlightRef.current = false;
      lastAutoAttemptRef.current = 0;
      setAutoRefreshPaused(false);
      setCaRefreshing(false);
      setIposRefreshing(false);
    },
  });

  useEffect(() => () => {
    iposInFlightRef.current = false;
    caInFlightRef.current = false;
  }, []);

  const handleRefreshIpos = useCallback(async () => {
    if (iposInFlightRef.current || !authRef.current) return;
    iposInFlightRef.current = true;
    setIposRefreshing(true);
    const reqEpoch = getEpoch();
    const ac = makeTrackedController();
    try {
      const r = await fetch('/api/ipos/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
        signal: ac.signal,
      });
      if (r.status === 401) {
        if (!ac.signal.aborted && reqEpoch === getEpoch()) notifyUnauthorized(r, '/api/ipos/refresh');
        return;
      }
      const data = await r.json().catch(() => ({}));
      if (!mountedRef.current || !authRef.current || reqEpoch !== getEpoch()) return;
      if (r.ok && data.ok) {
        showToast('Refreshing India & US IPO calendar in Antigravity...');
      } else {
        showToast(data.error || 'Could not trigger IPO refresh');
      }
    } catch (err) {
      if (err?.name === 'AbortError' || !mountedRef.current || !authRef.current || reqEpoch !== getEpoch()) return;
      showToast('Could not trigger IPO refresh');
    } finally {
      releaseController(ac);
      if (reqEpoch === getEpoch()) {
        iposInFlightRef.current = false;
        if (mountedRef.current) setIposRefreshing(false);
      }
    }
  }, [showToast, authRef, getEpoch, makeTrackedController, releaseController, mountedRef]);

  const handleRefreshCorporateActions = useCallback(async () => {
    if (caInFlightRef.current || !authRef.current) return;
    caInFlightRef.current = true;
    setCaRefreshing(true);
    const reqEpoch = getEpoch();
    const ac = makeTrackedController();
    try {
      const r = await fetch('/api/corporate-actions/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
        signal: ac.signal,
      });
      if (r.status === 401) {
        if (!ac.signal.aborted && reqEpoch === getEpoch()) notifyUnauthorized(r, '/api/corporate-actions/refresh');
        return;
      }
      const data = await r.json().catch(() => ({}));
      if (!mountedRef.current || !authRef.current || reqEpoch !== getEpoch()) return;
      if (r.ok && data.ok) {
        showToast('Refreshing corporate actions via Antigravity MCP');
      } else {
        showToast(data.error || 'Could not trigger refresh');
      }
    } catch (err) {
      if (err?.name === 'AbortError' || !mountedRef.current || !authRef.current || reqEpoch !== getEpoch()) return;
      showToast('Could not trigger corporate actions refresh');
    } finally {
      releaseController(ac);
      if (reqEpoch === getEpoch()) {
        caInFlightRef.current = false;
        if (mountedRef.current) setCaRefreshing(false);
      }
    }
  }, [showToast, authRef, getEpoch, makeTrackedController, releaseController, mountedRef]);

  const handleRefreshPrices = useCallback(
    async ({ silent = false, mode = 'manual', includeIn = true, includeUs = true, minAgeSec = 90, skipNifty = false } = {}) => {
      if (pricesRefreshingRef.current) return;
      if (!authRef.current) return;
      pricesRefreshingRef.current = true;
      postInFlightRef.current = true;
      const reqEpoch = getEpoch();
      const ac = makeTrackedController();
      const isStale = () => !mountedRef.current || !authRef.current || ac.signal.aborted || reqEpoch !== getEpoch();
      if (!silent) setAutoRefreshPaused(false);
      priceRefreshSilentRef.current = Boolean(silent);
      setPricesRefreshing(true);
      try {
        const r = await fetch('/api/prices/refresh', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mode, includeIn, includeUs, minAgeSec, skipNifty }),
          signal: ac.signal,
        });
        if (r.status === 401) {
          if (reqEpoch === getEpoch()) pricesRefreshingRef.current = false;
          if (!ac.signal.aborted && reqEpoch === getEpoch()) notifyUnauthorized(r, '/api/prices/refresh');
          return;
        }
        const data = await r.json().catch(() => ({}));
        if (isStale()) {
          if (reqEpoch === getEpoch()) pricesRefreshingRef.current = false;
          return;
        }
        if (r.ok && data.ok) {
          if (data.autoDisabled) {
            pricesRefreshingRef.current = false;
            setPricesRefreshing(false);
            setPriceIntervalMin?.(0);
            onAutoDisabled?.();
          } else if (data.skipped) {
            try {
              if (data.pricesUpdatedAt && data.pricesUpdatedAt !== pricesUpdatedAt) {
                setPricesUpdatedAt(data.pricesUpdatedAt);
                await loadWorkspaceData().catch(() => {});
              }
            } finally {
              if (reqEpoch === getEpoch()) pricesRefreshingRef.current = false;
              if (mountedRef.current && reqEpoch === getEpoch()) setPricesRefreshing(false);
            }
            if (isStale()) return;
          } else if (data.status?.state === 'ready') {
            clearApiCache();
            const changedTs = Boolean(data.pricesUpdatedAt && data.pricesUpdatedAt !== pricesUpdatedAt);
            if (data.pricesUpdatedAt) setPricesUpdatedAt(data.pricesUpdatedAt);
            setPricesMeta({
              inUpdatedAt: data.status?.inUpdatedAt || data.pricesUpdatedAt || null,
              usUpdatedAt: data.status?.usUpdatedAt || null,
              markets: Array.isArray(data.status?.markets) ? data.status.markets : [],
            });
            try {
              if (changedTs) {
                await loadWorkspaceData().catch(() => {});
              }
            } finally {
              if (reqEpoch === getEpoch()) pricesRefreshingRef.current = false;
              if (mountedRef.current && reqEpoch === getEpoch()) setPricesRefreshing(false);
            }
            if (isStale()) return;
            onPricesSynced?.();
            if (!silent) {
              const parts = [
                data.niftyUpdatedCount ? `${data.niftyUpdatedCount} Nifty` : '',
                data.usIndexUpdatedCount ? `${data.usIndexUpdatedCount} US` : '',
              ].filter(Boolean);
              showToast(parts.length ? `Live prices updated (${parts.join(' · ')} stocks)` : 'Live prices updated');
            }
          } else if (!silent && !data.alreadyRefreshing) {
            const mLbl = Array.isArray(data.status?.markets) && data.status.markets.length
              ? ` (${data.status.markets.join('/')})`
              : '';
            showToast(`Refreshing live prices${mLbl} via MCP...`);
          }
        } else {
          pricesRefreshingRef.current = false;
          setPricesRefreshing(false);
          if (mode === 'auto' && r.status === 429) {
            lastAutoAttemptRef.current = Date.now() + 60_000;
          }
          if (!silent) showToast(data.status?.error || 'Could not start price refresh');
        }
      } catch (err) {
        if (reqEpoch === getEpoch()) pricesRefreshingRef.current = false;
        if (err?.name === 'AbortError' || isStale()) return;
        setPricesRefreshing(false);
        if (mode === 'auto') {
          lastAutoAttemptRef.current = Date.now() + 30_000;
        }
        if (!silent) showToast('Could not start price refresh');
      } finally {
        if (reqEpoch === getEpoch()) postInFlightRef.current = false;
        releaseController(ac);
      }
    },
    [showToast, pricesUpdatedAt, loadWorkspaceData, onPricesSynced, setAutoRefreshPaused, setPricesRefreshing, setPricesUpdatedAt, setPricesMeta, setPriceIntervalMin, onAutoDisabled, getEpoch, makeTrackedController, releaseController, mountedRef]
  );

  useEffect(() => {
    if (!authenticated || !pricesRefreshing) return undefined;
    let cancelled = false;
    let settled = false;
    let inFlight = false;
    let polls = 0;
    const effectEpoch = getEpoch();
    const ac = new AbortController();
    const id = setInterval(async () => {
      if (settled || cancelled || inFlight || postInFlightRef.current || effectEpoch !== getEpoch()) return;
      inFlight = true;
      polls += 1;
      if (polls > 45) {
        settled = true;
        inFlight = false;
        clearInterval(id);
        if (effectEpoch === getEpoch()) pricesRefreshingRef.current = false;
        if (mountedRef.current && !cancelled && effectEpoch === getEpoch()) setPricesRefreshing(false);
        return;
      }
      try {
        const r = await fetch('/api/prices/status', { signal: ac.signal });
        if (r.status === 401) {
          settled = true;
          clearInterval(id);
          if (effectEpoch === getEpoch()) pricesRefreshingRef.current = false;
          if (!cancelled && !ac.signal.aborted && effectEpoch === getEpoch()) notifyUnauthorized(r, '/api/prices/status');
          return;
        }
        if (cancelled || settled || !r.ok || effectEpoch !== getEpoch()) return;
        const data = await r.json().catch(() => null);
        if (cancelled || settled || !data || effectEpoch !== getEpoch()) return;
        const st = data?.status?.state;
        if (st === 'ready') {
          settled = true;
          clearInterval(id);
          clearApiCache();
          setAutoRefreshPaused(false);
          setPricesUpdatedAt(data.pricesUpdatedAt || data.status?.updatedAt || null);
          setPricesMeta({
            inUpdatedAt: data.status?.inUpdatedAt || null,
            usUpdatedAt: data.status?.usUpdatedAt || null,
            markets: Array.isArray(data.status?.markets) ? data.status.markets : [],
          });
          await loadWorkspaceData().catch(() => {});
          if (cancelled || !mountedRef.current || !authRef.current || effectEpoch !== getEpoch()) return;
          pricesRefreshingRef.current = false;
          setPricesRefreshing(false);
          onPricesSynced?.();
          if (!priceRefreshSilentRef.current) {
            const mLbl = Array.isArray(data.status?.markets) && data.status.markets.length
              ? ` ${data.status.markets.join('/')}`
              : '';
            const cnt = data.status?.updatedCount;
            showToast(
              cnt != null
                ? `Live prices updated (${cnt}${mLbl} stocks)`
                : `Live prices updated${mLbl ? ` (${mLbl.trim()})` : ''}`
            );
          }
        } else if (st === 'error') {
          settled = true;
          clearInterval(id);
          pricesRefreshingRef.current = false;
          if (cancelled || !mountedRef.current || !authRef.current || effectEpoch !== getEpoch()) return;
          setPricesRefreshing(false);
          const msg = data.status?.error || 'Price refresh failed';
          if (/session expired|unauthenticated|reconnect/i.test(msg)) {
            setAutoRefreshPaused(true);
          }
          if (!priceRefreshSilentRef.current || /session expired|unauthenticated/i.test(msg)) {
            showToast(msg);
          }
        }
      } catch {
      } finally {
        inFlight = false;
      }
    }, 4000);
    return () => {
      cancelled = true;
      ac.abort();
      clearInterval(id);
    };
  }, [authenticated, pricesRefreshing, loadWorkspaceData, onPricesSynced, showToast, setPricesRefreshing, setAutoRefreshPaused, setPricesUpdatedAt, setPricesMeta, getEpoch, mountedRef]);

  useEffect(() => {
    if (!authenticated || (savedPriceIntervalMin === 0 && priceIntervalMin !== 0)) return;
    try {
      localStorage.setItem('meridian_price_interval_min', String(priceIntervalMin));
    } catch {}
  }, [authenticated, priceIntervalMin, savedPriceIntervalMin]);

  useEffect(() => {
    if (!authenticated || !priceIntervalMin || savedPriceIntervalMin === 0 || autoRefreshPaused) return undefined;

    const holdings = Array.isArray(portfolio?.holdings) ? portfolio.holdings : [];
    const hasIn = holdings.length === 0 || holdings.some((h) => h && !isUsHolding(h));
    const hasUs = holdings.some((h) => h && isUsHolding(h));
    const intervalMs = priceIntervalMin * 60 * 1000;

    const maybeRefresh = () => {
      if (document.visibilityState !== 'visible') return;
      if (pricesRefreshingRef.current) return;
      const nowMs = Date.now();
      // Enforce a minimum 60s backoff between auto attempts so skipped/429 responses can never spin
      if (nowMs - lastAutoAttemptRef.current < 60_000) return;
      const inOpen = hasIn && marketStatus?.state === 'open';
      const usOpen = hasUs && usMarketStatus?.state === 'open';
      if (!inOpen && !usOpen) return;
      const isDue = (iso) => {
        const ms = iso ? Date.parse(iso) : 0;
        return !ms || nowMs - ms >= intervalMs - 5000;
      };
      const inDue = inOpen && isDue(pricesMeta.inUpdatedAt || pricesUpdatedAt);
      const usDue = usOpen && isDue(pricesMeta.usUpdatedAt || pricesUpdatedAt);
      if (inDue || usDue) {
        lastAutoAttemptRef.current = nowMs;
        handleRefreshPrices({
          silent: true,
          mode: 'auto',
          includeIn: inDue,
          includeUs: usDue,
          minAgeSec: Math.max(60, Math.floor((priceIntervalMin * 60) * 0.75)),
        });
      }
    };

    const kick = setTimeout(maybeRefresh, 1500);
    const id = setInterval(maybeRefresh, 30000);
    document.addEventListener('visibilitychange', maybeRefresh);
    return () => {
      clearTimeout(kick);
      clearInterval(id);
      document.removeEventListener('visibilitychange', maybeRefresh);
    };
  }, [
    authenticated,
    portfolio?.holdings,
    priceIntervalMin,
    savedPriceIntervalMin,
    autoRefreshPaused,
    marketStatus?.state,
    usMarketStatus?.state,
    pricesUpdatedAt,
    pricesMeta.inUpdatedAt,
    pricesMeta.usUpdatedAt,
    handleRefreshPrices,
  ]);

  return {
    caRefreshing,
    iposRefreshing,
    handleRefreshIpos,
    handleRefreshCorporateActions,
    handleRefreshPrices,
  };
}
