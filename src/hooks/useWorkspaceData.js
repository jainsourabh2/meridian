import { useCallback, useEffect, useRef, useState } from 'react';
import { EMPTY_STATE } from '../utils/portfolioScope';
import { clearApiCache, notifyUnauthorized, resetApiSession } from '../utils/api';
import { consumeBootAuthPromise } from '../utils/bootPrefetch';
import { clearUserBrowserStorage } from './useAuthLifecycle';
import { useMountedRef } from './useMountedRef';

const EMPTY_FEED = { updatedAt: null, source: '', items: [] };
const EMPTY_PRICES_META = { inUpdatedAt: null, usUpdatedAt: null, markets: [] };

/**
 * Derives the losers list from portfolio.holdings matching db/portfolio.mjs:getLosers()
 * so initial boot avoids a redundant 83 KB /api/losers request.
 */
export function deriveLosersFromPortfolio(portfolio) {
  const holdings = Array.isArray(portfolio?.holdings) ? portfolio.holdings : [];
  return holdings
    .filter((h) => h && (h.isLoser === true || (h.isLoser == null && Number(h.pnl) < 0)))
    .sort((a, b) => (Number(a.pnl) || 0) - (Number(b.pnl) || 0))
    .map((h) => {
      const { tech, ...rest } = h;
      return {
        ...(tech || {}),
        ...rest,
        isEtf: h.tier === 'D',
      };
    });
}

export function useWorkspaceData({
  auth,
  setAuth,
  setAuthError,
  setUserState,
  getStateMutationSeq = null,
  watchlistSetterRef,
  watchlistMutationSeqRef = null,
  setSyncPrompts,
  prevBrokerStatuses,
  showZerodhaModal,
  showToast,
  deferLoad = false,
  sessionEpochRef: externalSessionEpochRef = null,
}) {
  const [portfolio, setPortfolio] = useState(null);
  const [losers, setLosers] = useState([]);
  const [corporateActions, setCorporateActions] = useState(EMPTY_FEED);
  const [iposData, setIposData] = useState(EMPTY_FEED);
  const [globalCues, setGlobalCues] = useState(null);
  const [patternsMap, setPatternsMap] = useState({});
  const [triggeredAlertsCount, setTriggeredAlertsCount] = useState(0);
  const [pricesUpdatedAt, setPricesUpdatedAt] = useState(null);
  const [pricesMeta, setPricesMeta] = useState(EMPTY_PRICES_META);
  const bootstrapSeqRef = useRef(0);
  const [autoFetchEnabled, setAutoFetchEnabled] = useState(false);
  const [error, setError] = useState(null);
  const localEpochRef = useRef(0);
  const sessionEpochRef = externalSessionEpochRef || localEpochRef;
  const loadReqRef = useRef(0);
  const loadAbortRef = useRef(null);
  const brokerAbortRef = useRef(null);
  const brokerReqRef = useRef(0);
  const deferLoadRef = useRef(deferLoad);
  deferLoadRef.current = deferLoad;
  const mountedRef = useMountedRef();

  const loadWorkspaceData = useCallback(async () => {
    clearApiCache({ broadcast: false });
    if (loadAbortRef.current) {
      try { loadAbortRef.current.abort(); } catch {}
    }
    const ac = new AbortController();
    loadAbortRef.current = ac;
    const { signal } = ac;
    const epoch = sessionEpochRef.current;
    const reqId = ++loadReqRef.current;
    const isStale = () => !mountedRef.current || signal.aborted || epoch !== sessionEpochRef.current || reqId !== loadReqRef.current;
    const fetchCheck = (url) => fetch(url, { signal }).then((r) => {
      if (r.status === 401 && !signal.aborted && epoch === sessionEpochRef.current) notifyUnauthorized(r, url);
      return r;
    });

    // Tier 1 FIRST: Claim HTTP/1.1 sockets #1 & #2 for critical first-paint payload
    // (losers is derived directly from portfolio.holdings; capabilities comes from /api/auth/me).
    const stateSeqBefore = typeof getStateMutationSeq === 'function' ? getStateMutationSeq() : null;
    let p;
    let s;
    try {
      [p, s] = await Promise.all([
        fetchCheck('/api/portfolio').then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`)))),
        fetchCheck('/api/state').then((r) => (r.ok ? r.json() : null)).catch(() => null),
      ]);
    } catch (err) {
      if (isStale() || err?.name === 'AbortError') return;
      throw err;
    }
    if (isStale()) return;
    setError(null);
    setPortfolio(p);
    setPricesUpdatedAt(p?.pricesUpdatedAt || null);
    setLosers(deriveLosersFromPortfolio(p));
    if (s && typeof s === 'object') {
      setUserState({ ...EMPTY_STATE, ...s }, { fromServer: true, expectedSeq: stateSeqBefore });
    }

    // Tier 2 AFTER Tier-1 settles: Hydrate secondary feeds without contending for first-paint sockets
    const wlSeqBefore = typeof watchlistMutationSeqRef?.current === 'function' ? watchlistMutationSeqRef.current() : null;
    Promise.all([
      fetchCheck('/api/watchlist').then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetchCheck('/api/corporate-actions').then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetchCheck('/api/ipos').then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetchCheck('/api/prices/status').then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetchCheck('/api/patterns').then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetchCheck('/api/analytics/alerts').then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetchCheck('/api/market/global-cues').then((r) => (r.ok ? r.json() : null)).catch(() => null),
    ]).then(([w, ca, ipos, pst, pats, alRes, gcRes]) => {
      if (isStale()) return;
      if (pats && typeof pats === 'object') setPatternsMap(pats);
      if (gcRes?.ok && gcRes.verdict) setGlobalCues(gcRes);
      if (alRes?.ok && Array.isArray(alRes.alerts)) {
        setTriggeredAlertsCount(alRes.alerts.filter((a) => a.active && a.triggeredAt).length);
      }
      if (pst?.status) {
        const statusTs = pst.status.updatedAt || pst.pricesUpdatedAt || null;
        const statusMs = statusTs ? Date.parse(statusTs) : NaN;
        const portMs = p?.pricesUpdatedAt ? Date.parse(p.pricesUpdatedAt) : NaN;
        if (statusTs && (!p?.pricesUpdatedAt || (Number.isFinite(statusMs) && (!Number.isFinite(portMs) || statusMs > portMs)))) {
          setPricesUpdatedAt(statusTs);
        }
        setPricesMeta({
          inUpdatedAt: pst.status.inUpdatedAt || null,
          usUpdatedAt: pst.status.usUpdatedAt || null,
          markets: Array.isArray(pst.status.markets) ? pst.status.markets : [],
        });
      }
      if (w && Array.isArray(w.items)) {
        watchlistSetterRef?.current?.({ updatedAt: null, items: [], ...w }, { fromServer: true, expectedSeq: wlSeqBefore });
      }
      if (ca && typeof ca === 'object') setCorporateActions({ ...EMPTY_FEED, ...ca });
      if (ipos && typeof ipos === 'object') setIposData({ ...EMPTY_FEED, ...ipos });
    }).catch(() => {});
  }, [mountedRef, sessionEpochRef, setUserState, getStateMutationSeq, watchlistSetterRef, watchlistMutationSeqRef]);

  useEffect(() => () => {
    if (loadAbortRef.current) {
      try { loadAbortRef.current.abort(); } catch {}
    }
    if (brokerAbortRef.current) {
      try { brokerAbortRef.current.abort(); } catch {}
    }
  }, []);

  const bootstrapAuth = useCallback(async () => {
    const reqId = ++bootstrapSeqRef.current;
    const epoch = sessionEpochRef.current;
    setError(null);
    setAuth((prev) => (prev.loading ? prev : { ...prev, loading: true }));
    try {
      const bootP = consumeBootAuthPromise();
      const data = bootP
        ? await bootP
        : await fetch('/api/auth/me').then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))));
      if (!mountedRef.current || reqId !== bootstrapSeqRef.current || epoch !== sessionEpochRef.current) return;
      if (data?.authenticated && data?.user?.sub) {
        clearUserBrowserStorage({ keepSub: data.user.sub });
      } else if (!data?.authenticated) {
        clearUserBrowserStorage();
      }
      setAuth({ loading: false, ...data });
      setAutoFetchEnabled(Boolean(data?.autoFetch));
      const initStatuses = {};
      for (const [k, v] of Object.entries(data?.user?.brokers || {})) {
        initStatuses[k] = v?.status || null;
      }
      prevBrokerStatuses.current = initStatuses;
      if (data?.authenticated && !deferLoadRef.current) {
        loadWorkspaceData().catch((err) => {
          if (mountedRef.current && reqId === bootstrapSeqRef.current && epoch === sessionEpochRef.current) {
            setError(err.message);
          }
        });
      }
    } catch (err) {
      if (mountedRef.current && reqId === bootstrapSeqRef.current && epoch === sessionEpochRef.current) {
        setAuth((prev) => ({ ...prev, loading: false }));
        setError(err.message);
      }
    }
  }, [loadWorkspaceData, mountedRef, prevBrokerStatuses, sessionEpochRef, setAuth]);

  const retryLoad = useCallback(() => {
    if (!auth.authenticated) {
      bootstrapAuth().catch(() => {});
      return;
    }
    setError(null);
    const epoch = sessionEpochRef.current;
    loadWorkspaceData().catch((err) => {
      if (mountedRef.current && epoch === sessionEpochRef.current) {
        setError(err.message);
      }
    });
  }, [auth.authenticated, bootstrapAuth, loadWorkspaceData, mountedRef, sessionEpochRef]);

  // Initial auth bootstrap
  useEffect(() => {
    bootstrapAuth();
    return () => {
      bootstrapSeqRef.current += 1;
    };
  }, [bootstrapAuth]);

  // If initial boot was deferred on /welcome, hydrate workspace as soon as user enters workbench
  useEffect(() => {
    if (!deferLoad && !auth.loading && auth.authenticated && !portfolio && !error && loadReqRef.current === 0) {
      const epoch = sessionEpochRef.current;
      loadWorkspaceData().catch((err) => {
        if (mountedRef.current && epoch === sessionEpochRef.current) setError(err.message);
      });
    }
  }, [deferLoad, auth.loading, auth.authenticated, portfolio, error, loadWorkspaceData, mountedRef, sessionEpochRef]);

  const cancelBrokersStatusFetch = useCallback(() => {
    brokerReqRef.current += 1;
    if (brokerAbortRef.current) {
      try { brokerAbortRef.current.abort(); } catch {}
      brokerAbortRef.current = null;
    }
  }, []);

  const fetchBrokersStatus = useCallback(async ({ reloadOnFinish = true, notifyOnFinish = true } = {}) => {
    const epoch = sessionEpochRef.current;
    const reqId = ++brokerReqRef.current;
    if (brokerAbortRef.current) {
      try { brokerAbortRef.current.abort(); } catch {}
    }
    const ac = new AbortController();
    brokerAbortRef.current = ac;
    const isStale = () => ac.signal.aborted || !mountedRef.current || epoch !== sessionEpochRef.current || reqId !== brokerReqRef.current;
    let r;
    try {
      r = await fetch('/api/brokers', { signal: ac.signal });
    } catch (err) {
      if (err?.name === 'AbortError' || ac.signal.aborted) return;
      throw err;
    }
    if (isStale()) return;
    if (r.status === 401) {
      notifyUnauthorized(r, '/api/brokers');
      return;
    }
    if (!r.ok) return;
    const data = await r.json().catch(() => null);
    if (isStale() || !data || typeof data !== 'object') return;
    if (data.prompts) setSyncPrompts(data.prompts);
    setAutoFetchEnabled(Boolean(data.autoFetch));
    const nextBrokers = data?.brokers || {};
    const nextZerodha = nextBrokers.zerodha || { connected: false, status: 'disconnected' };
    setAuth((prev) =>
      prev.user ? { ...prev, user: { ...prev.user, brokers: nextBrokers, zerodha: nextZerodha } } : prev
    );
    let finishedLabel = null;
    const updatedPrev = { ...prevBrokerStatuses.current };
    for (const [k, v] of Object.entries(nextBrokers)) {
      if (prevBrokerStatuses.current[k] === 'syncing' && v?.status === 'ready') {
        finishedLabel = v?.label || k;
      }
      updatedPrev[k] = v?.status || null;
    }
    prevBrokerStatuses.current = updatedPrev;
    if (finishedLabel && (reloadOnFinish || notifyOnFinish)) {
      const reloaded = reloadOnFinish ? await loadWorkspaceData().then(() => true, () => false) : true;
      if (notifyOnFinish && !isStale()) {
        showToast(`Synced ${finishedLabel} · ${data.holdingsCount ?? 0} total holdings${reloaded ? '' : ' — refresh page to reload view'}`);
      }
    }
  }, [loadWorkspaceData, mountedRef, prevBrokerStatuses, sessionEpochRef, setAuth, setSyncPrompts, showToast]);

  const anyBrokerSyncing = Object.values(auth.user?.brokers || {}).some((b) => b?.status === 'syncing');
  const anyBrokerConnected = Object.values(auth.user?.brokers || {}).some((b) => b?.connected);

  useEffect(() => {
    if (!auth.authenticated || !anyBrokerSyncing) return undefined;
    let inFlight = false;
    const id = setInterval(() => {
      if (inFlight) return;
      inFlight = true;
      fetchBrokersStatus().catch(() => {}).finally(() => {
        inFlight = false;
      });
    }, 4000);
    return () => clearInterval(id);
  }, [auth.authenticated, anyBrokerSyncing, fetchBrokersStatus]);

  useEffect(() => {
    if (auth.authenticated && !deferLoad && (showZerodhaModal || !anyBrokerConnected)) {
      fetchBrokersStatus().catch(() => {});
    }
  }, [auth.authenticated, deferLoad, showZerodhaModal, anyBrokerConnected, fetchBrokersStatus]);

  const handleSignedIn = useCallback(
    async (signedInUser, isAdminFlag = false) => {
      sessionEpochRef.current += 1;
      const epoch = sessionEpochRef.current;
      resetApiSession();
      clearUserBrowserStorage({ keepSub: signedInUser?.sub || '' });
      setError(null);
      try {
        if ('caches' in window) {
          const keys = await window.caches.keys();
          await Promise.all(keys.filter((k) => k.startsWith('meridian-')).map((k) => window.caches.delete(k)));
        }
      } catch {}
      try { navigator.serviceWorker?.controller?.postMessage('CLEAR_CACHE'); } catch {}
      if (!mountedRef.current || epoch !== sessionEpochRef.current) return;
      setAuthError('');
      setAutoFetchEnabled(false);
      setAuth((prev) => ({ ...prev, authenticated: true, isAdmin: Boolean(isAdminFlag), user: signedInUser }));
      const initStatuses = {};
      for (const [k, v] of Object.entries(signedInUser?.brokers || {})) {
        initStatuses[k] = v?.status || null;
      }
      prevBrokerStatuses.current = initStatuses;
      if (Boolean(isAdminFlag)) {
        fetchBrokersStatus().catch(() => {});
      }
      loadWorkspaceData().catch((err) => {
        if (mountedRef.current && epoch === sessionEpochRef.current) setError(err.message);
      });
    },
    [fetchBrokersStatus, loadWorkspaceData, mountedRef, prevBrokerStatuses, sessionEpochRef, setAuth, setAuthError]
  );

  const resetWorkspaceData = useCallback(() => {
    clearApiCache({ broadcast: false });
    sessionEpochRef.current += 1;
    loadReqRef.current += 1;
    if (loadAbortRef.current) {
      try { loadAbortRef.current.abort(); } catch {}
      loadAbortRef.current = null;
    }
    cancelBrokersStatusFetch();
    prevBrokerStatuses.current = {};
    setAutoFetchEnabled(false);
    setPricesUpdatedAt(null);
    setPricesMeta(EMPTY_PRICES_META);
    setError(null);
    setPortfolio(null);
    setLosers([]);
    setPatternsMap({});
    setGlobalCues(null);
    setTriggeredAlertsCount(0);
    setCorporateActions(EMPTY_FEED);
    setIposData(EMPTY_FEED);
  }, [cancelBrokersStatusFetch, prevBrokerStatuses, sessionEpochRef]);

  return {
    portfolio,
    losers,
    corporateActions,
    iposData,
    globalCues,
    setGlobalCues,
    patternsMap,
    triggeredAlertsCount,
    setTriggeredAlertsCount,
    pricesUpdatedAt,
    setPricesUpdatedAt,
    pricesMeta,
    setPricesMeta,
    autoFetchEnabled,
    error,
    anyBrokerSyncing,
    loadWorkspaceData,
    fetchBrokersStatus,
    cancelBrokersStatusFetch,
    retryLoad,
    handleSignedIn,
    resetWorkspaceData,
  };
}
