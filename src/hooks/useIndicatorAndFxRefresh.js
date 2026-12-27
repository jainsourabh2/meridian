import { useCallback, useEffect, useRef, useState } from 'react';
import { apiGet, apiPost, clearApiCache } from '../utils/api';
import { useSessionAbort } from './useSessionAbort';

/**
 * Coordinates USD/INR manual refresh, multi-market indicator sync + status polling,
 * and periodic indicator health badge hydration.
 */
export function useIndicatorAndFxRefresh({ authenticated, sessionEpochRef, loadWorkspaceData, showToast }) {
  const [indicatorHealth, setIndicatorHealth] = useState(null);
  const [fxRefreshing, setFxRefreshing] = useState(false);
  const [indicatorsRefreshing, setIndicatorsRefreshing] = useState(false);
  const indicatorPollRef = useRef(null);
  const fxInFlightRef = useRef(false);
  const indicatorsInFlightRef = useRef(false);

  const stopIndicatorPoll = useCallback(() => {
    if (indicatorPollRef.current) {
      clearInterval(indicatorPollRef.current);
      indicatorPollRef.current = null;
    }
    indicatorsInFlightRef.current = false;
    setIndicatorsRefreshing(false);
  }, []);

  const { mountedRef, getEpoch, makeTrackedController, releaseController } = useSessionAbort({
    authenticated,
    sessionEpochRef,
    onReset: () => {
      stopIndicatorPoll();
      fxInFlightRef.current = false;
    },
  });

  useEffect(() => () => {
    if (indicatorPollRef.current) clearInterval(indicatorPollRef.current);
    fxInFlightRef.current = false;
    indicatorsInFlightRef.current = false;
  }, []);

  useEffect(() => {
    if (!authenticated) {
      stopIndicatorPoll();
      setIndicatorHealth(null);
      fxInFlightRef.current = false;
      setFxRefreshing(false);
      return undefined;
    }
    let alive = true;
    const reqEpoch = getEpoch();
    const ac = makeTrackedController();
    apiGet('/api/market/indicators/health', { fresh: true, signal: ac.signal })
      .then((r) => {
        if (alive && mountedRef.current && !ac.signal.aborted && reqEpoch === getEpoch() && r?.ok && r.health) {
          setIndicatorHealth(r.health);
        }
      })
      .catch(() => {})
      .finally(() => releaseController(ac));
    return () => {
      alive = false;
      try { ac.abort(); } catch {}
      releaseController(ac);
    };
  }, [authenticated, indicatorsRefreshing, stopIndicatorPoll, getEpoch, makeTrackedController, releaseController, mountedRef]);

  const handleRefreshFx = useCallback(async () => {
    if (fxInFlightRef.current || !authenticated) return;
    fxInFlightRef.current = true;
    const startEpoch = getEpoch();
    const ac = makeTrackedController();
    setFxRefreshing(true);
    try {
      const r = await apiPost('/api/market/fx/refresh', { force: true }, { signal: ac.signal });
      if (!mountedRef.current || ac.signal.aborted || getEpoch() !== startEpoch) return;
      if (r?.ok && r.fx?.rate) {
        await loadWorkspaceData().catch(() => {});
        if (!mountedRef.current || getEpoch() !== startEpoch) return;
        showToast(`USD/INR updated to ₹${Number(r.fx.rate).toFixed(2)}${r.fx.source ? ` (${r.fx.source})` : ''}`);
      } else if (!r?.aborted) {
        showToast(r?.error || 'Could not refresh USD/INR rate');
      }
    } finally {
      releaseController(ac);
      if (getEpoch() === startEpoch) fxInFlightRef.current = false;
      if (mountedRef.current && getEpoch() === startEpoch) setFxRefreshing(false);
    }
  }, [authenticated, loadWorkspaceData, mountedRef, getEpoch, makeTrackedController, releaseController, showToast]);

  const handleRefreshIndicators = useCallback(async ({ market = 'ALL', includeIndices = false } = {}) => {
    if (indicatorsInFlightRef.current || !authenticated) return;
    indicatorsInFlightRef.current = true;
    const startEpoch = getEpoch();
    const ac = makeTrackedController();
    setIndicatorsRefreshing(true);
    const scopeLbl = market === 'IN' ? 'India' : market === 'US' ? 'US' : 'India + US';
    showToast(`Refreshing ${scopeLbl} fundamentals & 29 technical indicators...`);
    let keepPolling = false;
    try {
      const r = await apiPost('/api/market/indicators/refresh', { market, includeIndices }, { signal: ac.signal });
      if (!mountedRef.current || ac.signal.aborted || getEpoch() !== startEpoch) return;
      if (r?.alreadyRunning) {
        keepPolling = true;
        showToast('Indicator refresh is already running — waiting for completion...');
        if (indicatorPollRef.current) clearInterval(indicatorPollRef.current);
        let polls = 0;
        let pollInFlight = false;
        const pollId = setInterval(async () => {
          const stopThisPoll = ({ keepBusy = false } = {}) => {
            clearInterval(pollId);
            if (indicatorPollRef.current === pollId) indicatorPollRef.current = null;
            if (!keepBusy && getEpoch() === startEpoch) indicatorsInFlightRef.current = false;
          };
          if (!mountedRef.current || getEpoch() !== startEpoch) {
            stopThisPoll();
            return;
          }
          if (pollInFlight) return;
          pollInFlight = true;
          polls += 1;
          const pollAc = makeTrackedController();
          try {
            const st = await apiGet('/api/market/indicators/status', { fresh: true, signal: pollAc.signal });
            if (!mountedRef.current || pollAc.signal.aborted || getEpoch() !== startEpoch) {
              stopThisPoll();
              return;
            }
            if ((st?.ok && !st.running) || polls >= 40) {
              stopThisPoll({ keepBusy: true });
              clearApiCache({ broadcast: true });
              try {
                await loadWorkspaceData().catch(() => {});
              } finally {
                if (getEpoch() === startEpoch) indicatorsInFlightRef.current = false;
              }
              if (mountedRef.current && getEpoch() === startEpoch) {
                setIndicatorsRefreshing(false);
                if (st?.ok && !st.running) showToast(`Indicators refreshed (${scopeLbl})`);
              }
            }
          } catch {
            if (polls >= 40) {
              stopThisPoll();
              if (mountedRef.current && getEpoch() === startEpoch) setIndicatorsRefreshing(false);
            }
          } finally {
            releaseController(pollAc);
            pollInFlight = false;
          }
        }, 3000);
        indicatorPollRef.current = pollId;
      } else if (r?.ok) {
        if (indicatorPollRef.current) {
          clearInterval(indicatorPollRef.current);
          indicatorPollRef.current = null;
        }
        clearApiCache({ broadcast: true });
        await loadWorkspaceData().catch(() => {});
        if (!mountedRef.current || getEpoch() !== startEpoch) return;
        const parts = [];
        if (r.holdingsUpdated > 0) parts.push(`${r.holdingsUpdated} holdings`);
        if (r.screenerTiebreaks > 0) parts.push(`${r.screenerTiebreaks} Screener tie-breaks`);
        if (r.niftyUpdated > 0) parts.push(`${r.niftyUpdated} Nifty 500`);
        if (r.usUpdated > 0) parts.push(`${r.usUpdated} US index`);
        showToast(`Indicators refreshed (${parts.join(' · ') || scopeLbl})`);
      } else if (!r?.aborted) {
        showToast(r?.error || 'Could not refresh indicators');
      }
    } finally {
      releaseController(ac);
      if (!keepPolling && getEpoch() === startEpoch) indicatorsInFlightRef.current = false;
      if (!keepPolling && mountedRef.current && getEpoch() === startEpoch) setIndicatorsRefreshing(false);
    }
  }, [authenticated, loadWorkspaceData, mountedRef, getEpoch, makeTrackedController, releaseController, showToast]);

  return {
    indicatorHealth,
    setIndicatorHealth,
    fxRefreshing,
    indicatorsRefreshing,
    stopIndicatorPoll,
    handleRefreshFx,
    handleRefreshIndicators,
  };
}
