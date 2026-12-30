import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { clearApiCache, notifyUnauthorized } from '../utils/api';
import { US_EXCHANGES, isUsHolding } from '../utils/format';
import { useSessionAbort } from './useSessionAbort';

const EMPTY_WL = { updatedAt: null, items: [] };
const isUsExch = (exch) => US_EXCHANGES.has(String(exch || '').trim().toUpperCase());
const normWlSym = (rawSym, isUs) => {
  const up = String(rawSym || '').trim().toUpperCase();
  return isUs ? up.replace(/\.US$/i, '') : up.replace(/\.(?:IN|NS|BO)$/i, '');
};
const wlItemKey = (item) => {
  const us = isUsHolding(item);
  return `${us ? 'US' : 'IN'}:${normWlSym(item?.sym, us)}`;
};
const matchesWlItem = (i, sym, mkt) => {
  const iMkt = isUsHolding(i) ? 'US' : 'IN';
  if (mkt && iMkt !== mkt) return false;
  const normTarget = normWlSym(sym, iMkt === 'US');
  return normWlSym(i?.sym, iMkt === 'US') === normTarget;
};

export function useWatchlist({
  holdingsMap,
  autoFetchEnabled,
  showToast,
  authenticated = true,
  sessionEpochRef: externalSessionEpochRef = null,
}) {
  const [watchlist, setWatchlistRaw] = useState(EMPTY_WL);
  const wlRef = useRef(EMPTY_WL);
  const confirmedWlRef = useRef(EMPTY_WL);
  const saveSeqRef = useRef(0);
  const mutationSeqRef = useRef(0);
  const latestConfirmedSeqRef = useRef(0);
  const pendingWritesRef = useRef(0);
  const fetchingMetaRef = useRef(new Map());
  const fetchInFlightKeysRef = useRef(new Map());
  const fetchSeqRef = useRef(0);
  const writeChainRef = useRef(Promise.resolve());
  const { mountedRef, authRef, getEpoch, makeTrackedController, releaseController } = useSessionAbort({
    authenticated,
    sessionEpochRef: externalSessionEpochRef,
    onReset: () => {
      saveSeqRef.current += 1;
      mutationSeqRef.current += 1;
      latestConfirmedSeqRef.current = 0;
      pendingWritesRef.current = 0;
      fetchingMetaRef.current.clear();
      fetchInFlightKeysRef.current.clear();
      writeChainRef.current = Promise.resolve();
    },
  });

  const getWatchlistMutationSeq = useCallback(() => mutationSeqRef.current, []);

  const applyFetchingMeta = useCallback((wlObj) => {
    const meta = fetchingMetaRef.current;
    if (!wlObj || !Array.isArray(wlObj.items) || meta.size === 0) return wlObj;
    let changed = false;
    const items = wlObj.items.map((i) => {
      if (i?.status !== 'pending_fetch') return i;
      const hit = meta.get(wlItemKey(i));
      if (!hit) return i;
      changed = true;
      return { ...i, status: 'fetching', ...(hit.conversationId ? { conversationId: hit.conversationId } : {}) };
    });
    return changed ? { ...wlObj, items } : wlObj;
  }, []);

  const setWatchlist = useCallback((nextOrFn, opts = {}) => {
    if (opts?.fromServer && (pendingWritesRef.current > 0 || (opts.expectedSeq != null && opts.expectedSeq !== mutationSeqRef.current))) {
      return;
    }
    saveSeqRef.current += 1;
    const next = typeof nextOrFn === 'function' ? nextOrFn(wlRef.current) : nextOrFn;
    if (!opts?.fromServer) {
      fetchingMetaRef.current.clear();
    } else if (next && Array.isArray(next.items)) {
      const nextMap = new Map();
      for (const i of next.items) {
        if (i?.status === 'fetching') {
          nextMap.set(wlItemKey(i), { conversationId: i.conversationId || null });
        }
      }
      fetchingMetaRef.current = nextMap;
    }
    wlRef.current = next;
    confirmedWlRef.current = next;
    setWatchlistRaw(next);
  }, []);

  useEffect(() => () => {
    saveSeqRef.current += 1;
    mutationSeqRef.current += 1;
    latestConfirmedSeqRef.current = 0;
    pendingWritesRef.current = 0;
    fetchingMetaRef.current.clear();
    fetchInFlightKeysRef.current.clear();
    writeChainRef.current = Promise.resolve();
  }, []);

  const persistWatchlist = useCallback(
    async (updater, { clearFetchingKeys = null } = {}) => {
      if (!authRef.current) return false;
      const clearSet = Array.isArray(clearFetchingKeys) && clearFetchingKeys.length ? new Set(clearFetchingKeys) : null;
      if (clearSet) {
        for (const k of clearSet) {
          fetchingMetaRef.current.delete(k);
          fetchInFlightKeysRef.current.delete(k);
        }
      }
      const next = typeof updater === 'function' ? updater(wlRef.current) : updater;
      wlRef.current = next;
      setWatchlistRaw(next);
      mutationSeqRef.current += 1;
      const seq = ++saveSeqRef.current;
      const reqEpoch = getEpoch();
      pendingWritesRef.current += 1;
      const runPut = async () => {
        try {
          if (!mountedRef.current || !authRef.current || reqEpoch !== getEpoch()) return false;
          if (clearSet) {
            for (const k of clearSet) fetchingMetaRef.current.delete(k);
          }
          const payload = applyFetchingMeta(next);
          if (Array.isArray(payload?.items)) {
            const present = new Set(payload.items.map(wlItemKey));
            for (const k of fetchingMetaRef.current.keys()) {
              if (!present.has(k)) fetchingMetaRef.current.delete(k);
            }
          }
          const ac = makeTrackedController();
          try {
            const r = await fetch('/api/watchlist', {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(payload),
              signal: ac.signal,
            });
            if (r.status === 401) {
              if (!ac.signal.aborted && reqEpoch === getEpoch()) notifyUnauthorized(r, '/api/watchlist');
              return false;
            }
            const saved = await r.json().catch(() => null);
            if (!r.ok) throw new Error(saved?.error || `HTTP ${r.status}`);
            if (reqEpoch === getEpoch()) clearApiCache();
            const mergedConfirmed = applyFetchingMeta({
              ...payload,
              ...(saved && saved.updatedAt ? { updatedAt: saved.updatedAt } : {}),
              ...(saved && Array.isArray(saved.items) ? { items: saved.items } : {}),
            });
            if (reqEpoch === getEpoch() && seq >= latestConfirmedSeqRef.current) {
              latestConfirmedSeqRef.current = seq;
              confirmedWlRef.current = mergedConfirmed;
            }
            if (saved && saved.updatedAt && mountedRef.current && authRef.current && reqEpoch === getEpoch() && seq === saveSeqRef.current) {
              const withTs = applyFetchingMeta({
                ...wlRef.current,
                updatedAt: saved.updatedAt,
                ...(Array.isArray(saved.items) ? { items: saved.items } : {}),
              });
              wlRef.current = withTs;
              setWatchlistRaw(withTs);
            }
            return mountedRef.current && authRef.current && reqEpoch === getEpoch();
          } catch (err) {
            if (err?.name !== 'AbortError' && mountedRef.current && authRef.current && reqEpoch === getEpoch() && seq === saveSeqRef.current) {
              const prevWl = confirmedWlRef.current;
              wlRef.current = prevWl;
              setWatchlistRaw(prevWl);
              showToast('Could not save watchlist');
            }
            return false;
          } finally {
            releaseController(ac);
          }
        } finally {
          if (reqEpoch === getEpoch()) {
            pendingWritesRef.current = Math.max(0, pendingWritesRef.current - 1);
          }
        }
      };
      const chained = writeChainRef.current.then(runPut, runPut);
      writeChainRef.current = chained.then(() => undefined, () => undefined);
      return chained;
    },
    [showToast, authRef, getEpoch, makeTrackedController, releaseController, mountedRef, applyFetchingMeta]
  );

  const triggerWatchlistFetch = useCallback(
    async (symbols) => {
      if (!symbols.length || !authRef.current) return;
      const reqEpoch = getEpoch();
      const epochPrefix = `${reqEpoch}:`;
      const fetchToken = `${epochPrefix}${++fetchSeqRef.current}`;
      const seenInput = new Set();
      const queuedSymbols = [];
      for (const s of symbols) {
        const k = wlItemKey(s);
        if (!k || seenInput.has(k)) continue;
        const curTok = fetchInFlightKeysRef.current.get(k);
        if ((typeof curTok === 'string' && curTok.startsWith(epochPrefix)) || fetchingMetaRef.current.has(k)) continue;
        seenInput.add(k);
        queuedSymbols.push(s);
        fetchInFlightKeysRef.current.set(k, fetchToken);
      }
      if (!queuedSymbols.length) return;
      const runFetch = async () => {
        try {
          if (!mountedRef.current || !authRef.current || reqEpoch !== getEpoch()) return;
          const byKey = new Map((wlRef.current.items || []).map((i) => [wlItemKey(i), i]));
          const activeSymbols = queuedSymbols.filter((s) => {
            const k = wlItemKey(s);
            const cur = byKey.get(k);
            return fetchInFlightKeysRef.current.get(k) === fetchToken && cur && cur.status === 'pending_fetch' && !fetchingMetaRef.current.has(k);
          });
          if (!activeSymbols.length) return;
          const ac = makeTrackedController();
          try {
            const resp = await fetch('/api/watchlist/fetch', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ symbols: activeSymbols }),
              signal: ac.signal,
            });
            if (resp.status === 401) {
              if (!ac.signal.aborted && reqEpoch === getEpoch()) notifyUnauthorized(resp, '/api/watchlist/fetch');
              return;
            }
            const data = await resp.json().catch(() => ({}));
            if (!mountedRef.current || !authRef.current || ac.signal.aborted || reqEpoch !== getEpoch()) return;
            if (resp.ok && data.ok && data.directKite && data.watchlist) {
              clearApiCache();
              mutationSeqRef.current += 1;
              const nextWl = applyFetchingMeta(data.watchlist);
              wlRef.current = nextWl;
              confirmedWlRef.current = nextWl;
              setWatchlistRaw(nextWl);
              const fetchedSyms = Array.isArray(data.fetched) ? data.fetched : [];
              if (fetchedSyms.length) {
                showToast(`Fetched ${fetchedSyms.join(', ')} via Zerodha Kite Connect + Screener.in`);
              }
            }
            if (resp.ok && data.ok && data.autoTriggered) {
              const curByKey = new Map((wlRef.current.items || []).map((i) => [wlItemKey(i), i]));
              const liveSymbols = activeSymbols.filter((s) => {
                const k = wlItemKey(s);
                const cur = curByKey.get(k);
                return fetchInFlightKeysRef.current.get(k) === fetchToken && cur && cur.status === 'pending_fetch';
              });
              if (!liveSymbols.length) return;
              const liveKeySet = new Set(liveSymbols.map((s) => wlItemKey(s)));
              for (const k of liveKeySet) {
                fetchingMetaRef.current.set(k, { conversationId: data.conversationId || null });
              }
              const stampFetching = (prev) => ({
                ...prev,
                items: (prev.items || []).map((i) =>
                  i?.status === 'pending_fetch' && liveKeySet.has(wlItemKey(i))
                    ? { ...i, status: 'fetching', conversationId: data.conversationId }
                    : i
                ),
              });
              // Bump mutationSeqRef (not saveSeqRef) so stale GETs cannot revert fetching -> pending_fetch
              // while keeping saveSeqRef dedicated to persistWatchlist PUT confirmation/rollback.
              mutationSeqRef.current += 1;
              const nextWl = stampFetching(wlRef.current);
              wlRef.current = nextWl;
              confirmedWlRef.current = stampFetching(confirmedWlRef.current);
              setWatchlistRaw(nextWl);
              showToast(`Fetching ${liveSymbols.map((s) => s.sym).join(', ')} via Antigravity...`);
            } else if (!(resp.ok && data.ok && data.directKite)) {
              showToast('Auto-fetch unavailable — use Copy prompt below');
            }
          } catch (err) {
            if (err?.name === 'AbortError' || !mountedRef.current || !authRef.current || reqEpoch !== getEpoch()) return;
            showToast('Auto-fetch failed — use Copy prompt below');
          } finally {
            releaseController(ac);
          }
        } finally {
          if (reqEpoch === getEpoch()) {
            for (const s of queuedSymbols) {
              const k = wlItemKey(s);
              if (fetchInFlightKeysRef.current.get(k) === fetchToken) fetchInFlightKeysRef.current.delete(k);
            }
          }
        }
      };
      const chained = writeChainRef.current.then(runFetch, runFetch);
      writeChainRef.current = chained.then(() => undefined, () => undefined);
      return chained;
    },
    [showToast, authRef, getEpoch, makeTrackedController, releaseController, mountedRef]
  );

  const hasFetchingWl = useMemo(
    () => (watchlist.items || []).some((i) => i.status === 'fetching'),
    [watchlist.items]
  );

  useEffect(() => {
    if (!authenticated || !hasFetchingWl) return undefined;
    let alive = true;
    let inFlight = false;
    let polls = 0;
    const effectEpoch = getEpoch();
    const ac = new AbortController();
    const timer = setInterval(async () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (pendingWritesRef.current > 0) return;
      const pollSeq = mutationSeqRef.current;
      if (!alive || inFlight || !authRef.current || effectEpoch !== getEpoch()) return;
      polls += 1;
      if (polls > 45) {
        clearInterval(timer);
        return;
      }
      inFlight = true;
      try {
        const freshRes = await fetch('/api/watchlist', { signal: ac.signal });
        if (freshRes.status === 401) {
          if (!ac.signal.aborted && effectEpoch === getEpoch()) notifyUnauthorized(freshRes, '/api/watchlist');
          return;
        }
        if (!alive || !freshRes.ok || pendingWritesRef.current > 0 || pollSeq !== mutationSeqRef.current || effectEpoch !== getEpoch()) return;
        const fresh = await freshRes.json().catch(() => null);
        if (alive && mountedRef.current && authRef.current && pendingWritesRef.current === 0 && effectEpoch === getEpoch() && pollSeq === mutationSeqRef.current && fresh && Array.isArray(fresh.items)) {
          const prevItems = wlRef.current.items || [];
          const newlyReady = fresh.items.filter((fi) => {
            const fKey = wlItemKey(fi);
            const old = prevItems.find((oi) => wlItemKey(oi) === fKey);
            return old && old.status === 'fetching' && fi.status === 'ready';
          });
          const nextFetching = new Map();
          for (const fi of fresh.items) {
            if (fi?.status === 'fetching') {
              nextFetching.set(wlItemKey(fi), { conversationId: fi.conversationId || null });
            }
          }
          fetchingMetaRef.current = nextFetching;
          mutationSeqRef.current += 1;
          const next = { updatedAt: fresh.updatedAt, items: fresh.items };
          wlRef.current = next;
          confirmedWlRef.current = next;
          setWatchlistRaw(next);
          if (newlyReady.length) {
            showToast(`Updated ${newlyReady.map((x) => x.sym).join(', ')}!`);
          }
        }
      } catch {
        // ignore transient poll error
      } finally {
        inFlight = false;
      }
    }, 4000);
    return () => {
      alive = false;
      ac.abort();
      clearInterval(timer);
    };
  }, [authenticated, hasFetchingWl, showToast, authRef, getEpoch, mountedRef]);

  const handleAddWatchlist = useCallback(
    async (syms, exch, targetBuy, note, prefilledMap = null) => {
      if (!authRef.current) return false;
      const curItems = wlRef.current.items || [];
      const defaultIsUs = isUsExch(exch);
      const existing = new Set(curItems.map(wlItemKey));
      const newItems = [];
      const toFetch = [];

      syms.forEach((rawSym) => {
        const trimmedRaw = typeof rawSym === 'string' ? rawSym.trim() : '';
        const hasUsSuffix = /\.US$/i.test(trimmedRaw);
        const hasInSuffix = /\.(?:IN|NS|BO)$/i.test(trimmedRaw);
        const itemIsUs = hasUsSuffix ? true : (hasInSuffix ? false : defaultIsUs);
        const reqMkt = itemIsUs ? 'US' : 'IN';
        const inExchHint = /\.BO$/i.test(trimmedRaw) ? 'BSE' : (/\.NS$/i.test(trimmedRaw) ? 'NSE' : '');
        const itemExch = itemIsUs
          ? (isUsExch(exch) ? exch : 'NASDAQ')
          : (inExchHint || (!isUsExch(exch) && exch ? exch : 'NSE'));
        const sym = normWlSym(rawSym, itemIsUs);
        if (!sym) return;
        const mktKey = `${reqMkt}:${sym}`;
        if (existing.has(mktKey)) return;
        existing.add(mktKey);
        const prefilled = prefilledMap && Object.hasOwn(prefilledMap, mktKey)
          ? prefilledMap[mktKey]
          : (prefilledMap && Object.hasOwn(prefilledMap, sym)
            && (isUsHolding(prefilledMap[sym]) ? 'US' : 'IN') === reqMkt
            ? prefilledMap[sym]
            : null);
        const held = holdingsMap && Object.hasOwn(holdingsMap, mktKey)
          ? holdingsMap[mktKey]
          : (holdingsMap && Object.hasOwn(holdingsMap, sym)
            && (isUsHolding(holdingsMap[sym]) ? 'US' : 'IN') === reqMkt
            ? holdingsMap[sym]
            : null);
        const owned = prefilled || held;
        if (owned) {
          newItems.push({
            sym,
            market: owned.market || reqMkt,
            exch: owned.exch || itemExch,
            currency: owned.currency || (reqMkt === 'US' ? 'USD' : 'INR'),
            token: owned.token ?? null,
            name: owned.name,
            sector: owned.sector,
            ltp: owned.ltp,
            ltpUsd: owned.ltpUsd ?? null,
            close: owned.close,
            dayChg: owned.dayChg ?? null,
            dayPct: owned.dayPct,
            tier: owned.tier,
            fundScore: owned.fundScore,
            techScore: owned.techScore,
            score: owned.score,
            signal: owned.signal,
            signalReason: owned.signalReason,
            scoreBreakdown: owned.scoreBreakdown,
            fundamentals: owned.fundamentals,
            tech: owned.tech,
            targetBuy,
            note,
            status: 'ready',
            addedAt: new Date().toISOString(),
            fetchedAt: new Date().toISOString(),
          });
        } else {
          toFetch.push({ sym, exch: itemExch, market: reqMkt });
          newItems.push({
            sym,
            market: reqMkt,
            exch: itemExch,
            currency: reqMkt === 'US' ? 'USD' : 'INR',
            targetBuy,
            note,
            status: 'pending_fetch',
            addedAt: new Date().toISOString(),
            fetchedAt: null,
          });
        }
      });

      if (!newItems.length) {
        showToast('Symbol already in watchlist');
        return false;
      }

      const reqEpoch = getEpoch();
      const saveOk = await persistWatchlist((prev) => ({
        updatedAt: new Date().toISOString(),
        items: [...newItems, ...(prev.items || [])],
      }));
      if (!saveOk || !mountedRef.current || !authRef.current || reqEpoch !== getEpoch()) {
        return false;
      }

      const persistedReady = new Set(
        (confirmedWlRef.current.items || []).filter((i) => i.status === 'ready').map(wlItemKey)
      );
      const confirmedInstant = newItems.filter((i) => persistedReady.has(wlItemKey(i))).length;
      if (toFetch.length > 0 && autoFetchEnabled) {
        triggerWatchlistFetch(toFetch);
      } else if (confirmedInstant === newItems.length) {
        showToast(
          prefilledMap
            ? `Added ${newItems.map((x) => x.sym).join(', ')} to Watchlist with full analysis`
            : `Added ${confirmedInstant} (already analyzed from portfolio)`
        );
      } else {
        showToast(`Added ${newItems.length} — copy fetch prompt to pull data`);
      }
      return true;
    },
    [holdingsMap, autoFetchEnabled, persistWatchlist, triggerWatchlistFetch, showToast, authRef, getEpoch, mountedRef]
  );

  const handleRemoveWatchlist = useCallback(
    (sym, mkt = null) => {
      const removedKeys = (wlRef.current.items || []).filter((i) => matchesWlItem(i, sym, mkt)).map(wlItemKey);
      persistWatchlist(
        (prev) => ({
          ...prev,
          items: (prev.items || []).filter((i) => !matchesWlItem(i, sym, mkt)),
        }),
        { clearFetchingKeys: removedKeys }
      );
    },
    [persistWatchlist]
  );

  const handleUpdateWatchlistTarget = useCallback(
    (sym, val, mkt = null) => {
      persistWatchlist((prev) => ({
        ...prev,
        items: (prev.items || []).map((i) =>
          matchesWlItem(i, sym, mkt) ? { ...i, targetBuy: val } : i
        ),
      }));
    },
    [persistWatchlist]
  );

  const handleMarkWatchlistRefresh = useCallback(
    async (sym, mkt = null) => {
      const item = (wlRef.current.items || []).find((i) => matchesWlItem(i, sym, mkt));
      if (!item || !authRef.current || item.status === 'pending_fetch' || item.status === 'fetching') return;
      const reqEpoch = getEpoch();
      const savedOk = await persistWatchlist(
        (prev) => ({
          ...prev,
          items: (prev.items || []).map((i) =>
            matchesWlItem(i, sym, mkt) ? { ...i, status: 'pending_fetch' } : i
          ),
        }),
        { clearFetchingKeys: [wlItemKey(item)] }
      );
      if (!savedOk || !mountedRef.current || !authRef.current || reqEpoch !== getEpoch()) return;
      if (autoFetchEnabled) {
        triggerWatchlistFetch([{ sym: item.sym, exch: item.exch, market: isUsHolding(item) ? 'US' : 'IN' }]);
      } else {
        showToast(`Marked ${sym} for re-fetch`);
      }
    },
    [persistWatchlist, autoFetchEnabled, triggerWatchlistFetch, showToast, getEpoch, mountedRef]
  );

  return {
    watchlist,
    setWatchlist,
    getWatchlistMutationSeq,
    persistWatchlist,
    triggerWatchlistFetch,
    hasFetchingWl,
    handleAddWatchlist,
    handleRemoveWatchlist,
    handleUpdateWatchlistTarget,
    handleMarkWatchlistRefresh,
  };
}
