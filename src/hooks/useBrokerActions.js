import { useCallback, useEffect, useRef } from 'react';
import { clearApiCache, notifyUnauthorized } from '../utils/api';
import { useSessionAbort } from './useSessionAbort';

export function useBrokerActions({
  authenticated = true,
  sessionEpochRef = null,
  setBusyBroker,
  setSyncPrompts,
  setAuth,
  prevBrokerStatuses,
  resetStockSelection,
  setSelectedSym,
  setSkipConnect,
  loadWorkspaceData,
  cancelBrokersStatusFetch = null,
  showToast,
}) {
  const inFlightBrokersRef = useRef(new Map());
  const purgeInFlightRef = useRef(false);
  const { mountedRef, authRef, getEpoch, makeTrackedController, releaseController } = useSessionAbort({
    authenticated,
    sessionEpochRef,
    onReset: () => {
      inFlightBrokersRef.current.clear();
      purgeInFlightRef.current = false;
      setBusyBroker(null);
    },
  });

  useEffect(() => () => {
    inFlightBrokersRef.current.clear();
    purgeInFlightRef.current = false;
  }, []);

  const applyBrokerUser = useCallback((nextUser) => {
    if (!nextUser) return;
    cancelBrokersStatusFetch?.();
    const nextBrokers = nextUser.brokers || {};
    const nextZerodha = nextUser.zerodha || nextBrokers.zerodha || { connected: false, status: 'disconnected' };
    setAuth((prev) =>
      prev.authenticated && prev.user
        ? { ...prev, user: { ...prev.user, brokers: nextBrokers, zerodha: nextZerodha } }
        : prev
    );
  }, [setAuth, cancelBrokersStatusFetch]);

  const syncPrevBrokerStatuses = useCallback((nextBrokers) => {
    const nextPrev = {};
    for (const [k, v] of Object.entries(nextBrokers || {})) {
      nextPrev[k] = v?.status || null;
    }
    prevBrokerStatuses.current = nextPrev;
  }, [prevBrokerStatuses]);

  const releaseBrokerBusy = useCallback((brokerKey, reqEpoch) => {
    if (inFlightBrokersRef.current.get(brokerKey) === reqEpoch) {
      inFlightBrokersRef.current.delete(brokerKey);
    }
    if (mountedRef.current && reqEpoch === getEpoch()) {
      const nextBusy = [...inFlightBrokersRef.current.entries()].find(([, ep]) => ep === reqEpoch)?.[0] ?? null;
      setBusyBroker((cur) => (cur === brokerKey ? nextBusy : cur));
    }
  }, [mountedRef, getEpoch, setBusyBroker]);

  const handleSyncMcp = useCallback(
    async (brokerId) => {
      if (!authRef.current) return;
      const reqEpoch = getEpoch();
      if (purgeInFlightRef.current || inFlightBrokersRef.current.get(brokerId) === reqEpoch) return;
      inFlightBrokersRef.current.set(brokerId, reqEpoch);
      const ac = makeTrackedController();
      setBusyBroker(brokerId);
      try {
        const r = await fetch('/api/brokers/sync-mcp', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ broker: brokerId }),
          signal: ac.signal,
        });
        if (r.status === 401) {
          if (!ac.signal.aborted && reqEpoch === getEpoch()) notifyUnauthorized(r, '/api/brokers/sync-mcp');
          return;
        }
        const data = await r.json().catch(() => ({}));
        if (!mountedRef.current || !authRef.current || reqEpoch !== getEpoch()) return;
        if (data.prompt) setSyncPrompts((prev) => ({ ...prev, [brokerId]: data.prompt }));
        if (data.user) applyBrokerUser(data.user);
        if (data.state?.status) {
          prevBrokerStatuses.current = { ...prevBrokerStatuses.current, [brokerId]: data.state.status };
        }
        if (r.ok && data.ok) {
          showToast(`${data.state?.label || brokerId} sync started in Antigravity`);
        } else if (!r.ok || !data.ok) {
          showToast(data.error || 'Could not start MCP sync');
        }
      } catch (err) {
        if (err?.name !== 'AbortError' && mountedRef.current && authRef.current && reqEpoch === getEpoch()) {
          showToast('Could not start MCP sync');
        }
      } finally {
        releaseController(ac);
        releaseBrokerBusy(brokerId, reqEpoch);
      }
    },
    [showToast, setBusyBroker, setSyncPrompts, applyBrokerUser, releaseBrokerBusy, prevBrokerStatuses, authRef, getEpoch, makeTrackedController, releaseController, mountedRef]
  );

  const handleImportCsv = useCallback(
    async ({ broker, csvText, cash, fileName }) => {
      if (!authRef.current) return { ok: false, error: 'Not signed in' };
      const reqEpoch = getEpoch();
      const brokerKey = broker || 'custom';
      if (purgeInFlightRef.current || inFlightBrokersRef.current.get(brokerKey) === reqEpoch) {
        return { ok: false, error: 'Broker operation already in progress' };
      }
      inFlightBrokersRef.current.set(brokerKey, reqEpoch);
      setBusyBroker(brokerKey);
      const ac = makeTrackedController();
      try {
        const r = await fetch('/api/brokers/import-csv', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ broker, csvText, cash, fileName }),
          signal: ac.signal,
        });
        if (r.status === 401) {
          if (!ac.signal.aborted && reqEpoch === getEpoch()) notifyUnauthorized(r, '/api/brokers/import-csv');
          return { ok: false, error: 'Session expired' };
        }
        const data = await r.json().catch(() => ({ ok: false, error: `HTTP ${r.status}` }));
        if (!mountedRef.current || !authRef.current || reqEpoch !== getEpoch()) return data;
        if (r.ok && data.ok) {
          clearApiCache({ broadcast: true });
          if (data.user) {
            applyBrokerUser(data.user);
            syncPrevBrokerStatuses(data.user.brokers);
          }
          const reloaded = await loadWorkspaceData().then(() => true, () => false);
          if (mountedRef.current && authRef.current && reqEpoch === getEpoch()) {
            showToast(`Imported ${data.importedCount ?? 0} holdings${reloaded ? '' : ' — refresh page to reload view'}`);
          }
        }
        return data;
      } catch (err) {
        if (err?.name === 'AbortError') return { ok: false, aborted: true };
        if (mountedRef.current && authRef.current && reqEpoch === getEpoch()) {
          showToast('Network error while importing CSV');
        }
        return { ok: false, error: 'Network error while importing CSV' };
      } finally {
        releaseController(ac);
        releaseBrokerBusy(brokerKey, reqEpoch);
      }
    },
    [loadWorkspaceData, showToast, applyBrokerUser, syncPrevBrokerStatuses, setBusyBroker, releaseBrokerBusy, authRef, getEpoch, makeTrackedController, releaseController, mountedRef]
  );

  const handleDisconnectBroker = useCallback(
    async (brokerId) => {
      if (!authRef.current) return;
      const reqEpoch = getEpoch();
      if (purgeInFlightRef.current || inFlightBrokersRef.current.get(brokerId) === reqEpoch) return;
      inFlightBrokersRef.current.set(brokerId, reqEpoch);
      const ac = makeTrackedController();
      setBusyBroker(brokerId);
      try {
        const r = await fetch('/api/brokers/disconnect', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ broker: brokerId }),
          signal: ac.signal,
        });
        if (r.status === 401) {
          if (!ac.signal.aborted && reqEpoch === getEpoch()) notifyUnauthorized(r, '/api/brokers/disconnect');
          return;
        }
        const data = await r.json().catch(() => ({}));
        if (!mountedRef.current || !authRef.current || reqEpoch !== getEpoch()) return;
        if (r.ok && data.ok) {
          clearApiCache({ broadcast: true });
          if (data.user) {
            applyBrokerUser(data.user);
            syncPrevBrokerStatuses(data.user.brokers);
          } else {
            prevBrokerStatuses.current = { ...prevBrokerStatuses.current, [brokerId]: 'disconnected' };
          }
          const reloaded = await loadWorkspaceData().then(() => true, () => false);
          if (mountedRef.current && authRef.current && reqEpoch === getEpoch()) {
            showToast(`Disconnected ${brokerId}${reloaded ? '' : ' — refresh page to reload view'}`);
          }
        } else {
          showToast(data.error || 'Could not disconnect broker');
        }
      } catch (err) {
        if (err?.name !== 'AbortError' && mountedRef.current && authRef.current && reqEpoch === getEpoch()) {
          showToast('Could not disconnect broker');
        }
      } finally {
        releaseController(ac);
        releaseBrokerBusy(brokerId, reqEpoch);
      }
    },
    [loadWorkspaceData, showToast, setBusyBroker, applyBrokerUser, syncPrevBrokerStatuses, releaseBrokerBusy, prevBrokerStatuses, authRef, getEpoch, makeTrackedController, releaseController, mountedRef]
  );

  const handlePurgeData = useCallback(
    async (opts) => {
      if (!authRef.current) return { ok: false, error: 'Not signed in' };
      const reqEpoch = getEpoch();
      if (purgeInFlightRef.current) return { ok: false, error: 'Purge already in progress' };
      if ([...inFlightBrokersRef.current.values()].includes(reqEpoch)) {
        return { ok: false, error: 'Wait for the active broker operation to finish before purging' };
      }
      purgeInFlightRef.current = true;
      const ac = makeTrackedController();
      try {
        const r = await fetch('/api/data/purge', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(opts),
          signal: ac.signal,
        });
        if (r.status === 401) {
          if (!ac.signal.aborted && reqEpoch === getEpoch()) notifyUnauthorized(r, '/api/data/purge');
          return { ok: false, error: 'Session expired' };
        }
        const data = await r.json().catch(() => ({ ok: false, error: `HTTP ${r.status}` }));
        if (!mountedRef.current || !authRef.current || reqEpoch !== getEpoch()) return data;
        if (r.ok && data.ok) {
          clearApiCache({ broadcast: true });
          if (data.user) {
            applyBrokerUser(data.user);
            const nextPrev = {};
            for (const [k, v] of Object.entries(data.user.brokers || {})) {
              nextPrev[k] = v?.status || null;
            }
            prevBrokerStatuses.current = nextPrev;
          }
          if (typeof resetStockSelection === 'function') resetStockSelection();
          else setSelectedSym?.(null);
          setSkipConnect(true);
          const reloaded = await loadWorkspaceData().then(() => true, () => false);
          if (!mountedRef.current || !authRef.current || reqEpoch !== getEpoch()) return data;
          const reloadSuffix = reloaded ? '' : ' Refresh page to reload view.';
          if (opts.repull && data.repull?.triggered) {
            const count = data.repull.brokers?.length || 0;
            showToast(
              (count > 0
                ? `Purged local data. Repulling ${count} broker${count > 1 ? 's' : ''} in the background...`
                : 'Purged local data. Repull started in the background...') + reloadSuffix
            );
          } else {
            showToast(`Purged ${data.deleted?.holdings ?? 0} holdings and local caches.${reloadSuffix}`);
          }
        }
        return data;
      } catch (err) {
        if (err?.name === 'AbortError') return { ok: false, aborted: true };
        if (mountedRef.current && authRef.current && reqEpoch === getEpoch()) {
          showToast('Network error while purging data');
        }
        return { ok: false, error: 'Network error while purging data' };
      } finally {
        releaseController(ac);
        if (reqEpoch === getEpoch()) purgeInFlightRef.current = false;
      }
    },
    [loadWorkspaceData, showToast, applyBrokerUser, prevBrokerStatuses, resetStockSelection, setSelectedSym, setSkipConnect, authRef, getEpoch, makeTrackedController, releaseController, mountedRef]
  );

  return {
    handleSyncMcp,
    handleImportCsv,
    handleDisconnectBroker,
    handlePurgeData,
  };
}
