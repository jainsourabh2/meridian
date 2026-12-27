import { useCallback, useEffect, useRef, useState } from 'react';
import { EMPTY_STATE } from '../utils/portfolioScope';
import { clearApiCache, notifyUnauthorized } from '../utils/api';
import { useSessionAbort } from './useSessionAbort';

export function useUserState(showToast, { authenticated = true, sessionEpochRef: externalSessionEpochRef = null } = {}) {
  const [userState, setUserStateRaw] = useState(EMPTY_STATE);
  const stateRef = useRef(EMPTY_STATE);
  const confirmedStateRef = useRef(EMPTY_STATE);
  const saveSeqRef = useRef(0);
  const mutationSeqRef = useRef(0);
  const latestConfirmedSeqRef = useRef(0);
  const pendingWritesRef = useRef(0);
  const writeChainRef = useRef(Promise.resolve());
  const { mountedRef, authRef, getEpoch, makeTrackedController, releaseController } = useSessionAbort({
    authenticated,
    sessionEpochRef: externalSessionEpochRef,
    onReset: () => {
      saveSeqRef.current += 1;
      mutationSeqRef.current += 1;
      latestConfirmedSeqRef.current = 0;
      pendingWritesRef.current = 0;
      writeChainRef.current = Promise.resolve();
    },
  });

  useEffect(() => () => {
    saveSeqRef.current += 1;
    mutationSeqRef.current += 1;
    latestConfirmedSeqRef.current = 0;
    pendingWritesRef.current = 0;
    writeChainRef.current = Promise.resolve();
  }, []);

  const getStateMutationSeq = useCallback(() => mutationSeqRef.current, []);

  const setUserState = useCallback((nextOrFn, opts = {}) => {
    if (opts?.fromServer && (pendingWritesRef.current > 0 || (opts.expectedSeq != null && opts.expectedSeq !== mutationSeqRef.current))) {
      return;
    }
    saveSeqRef.current += 1;
    const next = typeof nextOrFn === 'function' ? nextOrFn(stateRef.current) : nextOrFn;
    stateRef.current = next;
    confirmedStateRef.current = next;
    setUserStateRaw(next);
  }, []);

  const persistState = useCallback(
    async (updater) => {
      if (!authRef.current) return false;
      const next = typeof updater === 'function' ? updater(stateRef.current) : updater;
      stateRef.current = next;
      setUserStateRaw(next);
      mutationSeqRef.current += 1;
      const seq = ++saveSeqRef.current;
      const reqEpoch = getEpoch();
      pendingWritesRef.current += 1;
      const runPut = async () => {
        try {
          if (!mountedRef.current || !authRef.current || reqEpoch !== getEpoch()) return false;
          const ac = makeTrackedController();
          try {
            const r = await fetch('/api/state', {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(next),
              signal: ac.signal,
            });
            if (r.status === 401) {
              if (!ac.signal.aborted && reqEpoch === getEpoch()) notifyUnauthorized(r, '/api/state');
              return false;
            }
            const saved = await r.json().catch(() => null);
            if (!r.ok) throw new Error(saved?.error || `HTTP ${r.status}`);
            if (reqEpoch === getEpoch()) clearApiCache();
            const confirmed = saved && saved.updatedAt ? { ...next, updatedAt: saved.updatedAt } : next;
            if (reqEpoch === getEpoch() && seq >= latestConfirmedSeqRef.current) {
              latestConfirmedSeqRef.current = seq;
              confirmedStateRef.current = confirmed;
            }
            if (saved && saved.updatedAt && mountedRef.current && authRef.current && reqEpoch === getEpoch() && seq === saveSeqRef.current) {
              const withTs = { ...stateRef.current, updatedAt: saved.updatedAt };
              stateRef.current = withTs;
              setUserStateRaw(withTs);
            }
            return mountedRef.current && authRef.current && reqEpoch === getEpoch();
          } catch (err) {
            if (err?.name !== 'AbortError' && mountedRef.current && authRef.current && reqEpoch === getEpoch() && seq === saveSeqRef.current) {
              const prev = confirmedStateRef.current;
              stateRef.current = prev;
              setUserStateRaw(prev);
              showToast('Could not save to disk');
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
    [showToast, authRef, getEpoch, makeTrackedController, releaseController, mountedRef]
  );

  const handleUpdateSl = useCallback(
    (sym, val) => {
      persistState((prev) => ({
        ...prev,
        customSLs: { ...prev.customSLs, [sym]: val },
      }));
    },
    [persistState]
  );

  const handleResetSl = useCallback(
    (sym) => {
      persistState((prev) => {
        const nextSls = { ...prev.customSLs };
        delete nextSls[sym];
        return { ...prev, customSLs: nextSls };
      });
      showToast(`Reset stop-loss for ${sym}`);
    },
    [persistState, showToast]
  );

  const handleUpdateNote = useCallback(
    (sym, text) => {
      persistState((prev) => ({
        ...prev,
        notes: { ...prev.notes, [sym]: text },
      }));
    },
    [persistState]
  );

  const handleToggleStub = useCallback(
    (sym) => {
      persistState((prev) => {
        const set = new Set(prev.ipoStubs || []);
        if (set.has(sym)) set.delete(sym);
        else set.add(sym);
        return { ...prev, ipoStubs: Array.from(set).sort() };
      });
    },
    [persistState]
  );

  const handleAddAction = useCallback(
    (item) => {
      const entry = {
        ...item,
        id: `${item.sym}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        status: 'queued',
        createdAt: new Date().toISOString(),
      };
      persistState((prev) => ({
        ...prev,
        queue: [entry, ...(prev.queue || [])],
      }));
      showToast(`Queued ${item.action} for ${item.sym}`);
    },
    [persistState, showToast]
  );

  const handleBatchQueue = useCallback(
    (items, message) => {
      if (!Array.isArray(items) || items.length === 0) return;
      const now = Date.now();
      const entries = items.map((item, idx) => ({
        ...item,
        id: `${item.sym}-${now + idx}-${Math.random().toString(36).slice(2, 6)}`,
        status: 'queued',
        createdAt: new Date().toISOString(),
      }));
      persistState((prev) => ({
        ...prev,
        queue: [...entries, ...(prev.queue || [])],
      }));
      showToast(message || `Queued ${entries.length} action${entries.length === 1 ? '' : 's'}`);
    },
    [persistState, showToast]
  );

  const handleUpdateItemStatus = useCallback(
    (id, status) => {
      persistState((prev) => ({
        ...prev,
        queue: (prev.queue || []).map((q) => (q.id === id ? { ...q, status } : q)),
      }));
    },
    [persistState]
  );

  const handleRemoveItem = useCallback(
    (id) => {
      persistState((prev) => ({
        ...prev,
        queue: (prev.queue || []).filter((q) => q.id !== id),
      }));
    },
    [persistState]
  );

  const handleClearDone = useCallback(() => {
    persistState((prev) => ({
      ...prev,
      queue: (prev.queue || []).filter((q) => q.status !== 'done'),
    }));
    showToast('Cleared completed items');
  }, [persistState, showToast]);

  return {
    userState,
    setUserState,
    getStateMutationSeq,
    persistState,
    handleUpdateSl,
    handleResetSl,
    handleUpdateNote,
    handleToggleStub,
    handleAddAction,
    handleBatchQueue,
    handleUpdateItemStatus,
    handleRemoveItem,
    handleClearDone,
  };
}
