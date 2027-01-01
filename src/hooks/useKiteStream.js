import { useCallback, useEffect, useRef, useState } from 'react';
import { apiGet } from '../utils/api';
import { optNum } from '../utils/safePrimitives';
import { useSessionAbort } from './useSessionAbort';

const EMPTY_STREAM = {
  state: 'off', // 'off' | 'connecting' | 'connected' | 'error'
  subscribedCount: 0,
  ticksReceived: 0,
  lastTickAt: null,
  error: null,
};

/**
 * Real-time NSE/BSE live quote stream backed by Zerodha Kite Ticker WebSocket
 * multiplexed over Server-Sent Events (GET /api/kite/stream).
 * Automatically turns ON when NSE pre-market begins (09:00 IST) through closing-bell flush
 * (15:35 IST) whenever a Kite Connect daily session is active, while respecting manual
 * user toggles (turning WS off manually stays off for the rest of the current IST session).
 */
export function useKiteStream({ authenticated = false, marketStatus = null, usMarketStatus = null, sessionEpochRef = null, onToast } = {}) {
  const [kiteSessionActive, setKiteSessionActive] = useState(false);
  const [kiteNativeActive, setKiteNativeActive] = useState(false);
  const [liveMarkets, setLiveMarkets] = useState({ in: false, us: false });
  const [liveEnabled, setLiveEnabled] = useState(false);
  const [streamStatus, setStreamStatus] = useState(EMPTY_STREAM);
  const [liveTicks, setLiveTicks] = useState(() => ({}));
  const [reconnectSeq, setReconnectSeq] = useState(0);
  const esRef = useRef(null);
  const reconnectTimerRef = useRef(null);
  const reconnectAttemptsRef = useRef(0);
  const liveEnabledRef = useRef(false);
  liveEnabledRef.current = liveEnabled;
  const streamStateRef = useRef(EMPTY_STREAM.state);
  streamStateRef.current = streamStatus.state;
  const streamProviderRef = useRef('');
  streamProviderRef.current = streamStatus.provider || '';
  const wsAutoWindowRef = useRef(false);
  const manualOffDayRef = useRef('');
  const autoActivatedRef = useRef(false);
  const prevWsAutoWindowRef = useRef(null);
  const prevInAutoWindowRef = useRef(null);
  const prevMarketDayRef = useRef('');
  const onToastRef = useRef(onToast);
  onToastRef.current = onToast;
  const statusSeqRef = useRef(0);
  const inAutoWindow = Boolean(
    (marketStatus?.wsAutoWindow ||
      marketStatus?.state === 'preopen' ||
      marketStatus?.state === 'open') &&
    liveMarkets.in
  );
  const usAutoWindow = Boolean(
    (usMarketStatus?.state === 'open' || usMarketStatus?.state === 'preopen') &&
    liveMarkets.us
  );
  const wsAutoWindow = inAutoWindow || usAutoWindow;
  wsAutoWindowRef.current = wsAutoWindow;
  const marketDayIst = marketStatus?.istDate || '';
  const marketState = usAutoWindow && !inAutoWindow ? (usMarketStatus?.state || 'open') : (marketStatus?.state || 'closed');
  const { mountedRef, authRef, getEpoch, makeTrackedController, releaseController } = useSessionAbort({
    authenticated,
    sessionEpochRef,
    onReset: () => {
      statusSeqRef.current += 1;
      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      reconnectAttemptsRef.current = 0;
      manualOffDayRef.current = '';
      autoActivatedRef.current = false;
      prevWsAutoWindowRef.current = null;
      prevInAutoWindowRef.current = null;
      prevMarketDayRef.current = '';
    },
  });

  useEffect(() => () => {
    statusSeqRef.current += 1;
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
  }, []);

  const refreshKiteStatusDetailed = useCallback(async () => {
    if (!authRef.current) {
      statusSeqRef.current += 1;
      setKiteSessionActive(false);
      return 'inactive';
    }
    const reqEpoch = getEpoch();
    const seq = ++statusSeqRef.current;
    const ac = makeTrackedController();
    try {
      const r = await apiGet('/api/kite/status', { fresh: true, signal: ac.signal });
      if (!mountedRef.current || !authRef.current || reqEpoch !== getEpoch() || seq !== statusSeqRef.current) return 'aborted';
      if (r?.aborted) return 'aborted';
      if (!r?.ok) return 'error';
      const active = Boolean(r.kite?.sessionActive || r.liveStreamActive);
      setKiteSessionActive(active);
      setKiteNativeActive(Boolean(r.kite?.sessionActive));
      setLiveMarkets({
        in: Boolean(r.liveMarkets?.in ?? (r.kite?.sessionActive || r.liveStreamActive)),
        us: Boolean(r.liveMarkets?.us),
      });
      if (!active) {
        setLiveEnabled(false);
        setLiveTicks({});
      }
      return active ? 'active' : 'inactive';
    } catch {
      return 'error';
    } finally {
      releaseController(ac);
    }
  }, [authRef, getEpoch, makeTrackedController, mountedRef, releaseController]);

  const refreshKiteStatus = useCallback(async () => (
    (await refreshKiteStatusDetailed()) === 'active'
  ), [refreshKiteStatusDetailed]);

  useEffect(() => {
    if (!authenticated) {
      setKiteSessionActive(false);
      setKiteNativeActive(false);
      setLiveEnabled(false);
      setLiveTicks({});
      setStreamStatus(EMPTY_STREAM);
      manualOffDayRef.current = '';
      autoActivatedRef.current = false;
      prevWsAutoWindowRef.current = null;
      prevInAutoWindowRef.current = null;
      return;
    }
    refreshKiteStatus();
  }, [authenticated, refreshKiteStatus]);

  // Automatically enable Kite WebSocket when NSE pre-market begins (09:00 IST) through 15:35 IST close buffer,
  // and cleanly reset prior-day error/auto state across session boundaries so next morning 09:00 IST always re-arms.
  useEffect(() => {
    if (!authenticated) return;
    const prevWin = prevWsAutoWindowRef.current;
    const prevDay = prevMarketDayRef.current;
    prevWsAutoWindowRef.current = wsAutoWindow;
    if (marketDayIst) prevMarketDayRef.current = marketDayIst;

    // Clear stale error/auto latch whenever a new IST trading day starts
    const isNewDay = Boolean(marketDayIst && prevDay && prevDay !== marketDayIst);
    if (isNewDay) {
      autoActivatedRef.current = false;
      if (streamStateRef.current === 'error') {
        streamStateRef.current = EMPTY_STREAM.state;
        setStreamStatus(EMPTY_STREAM);
      }
    }

    if (wsAutoWindow) {
      if ((prevWin === false || isNewDay) && !kiteSessionActive) {
        // Tab stayed open or woke across 09:00 IST / new trading day — re-check if Kite session was activated elsewhere
        refreshKiteStatus();
        return;
      }
      if (!kiteSessionActive) return;
      if (liveEnabledRef.current) return;
      if (manualOffDayRef.current && manualOffDayRef.current === marketDayIst) return;
      if (streamStateRef.current === 'error' && prevWin !== false) return;
      autoActivatedRef.current = true;
      setLiveEnabled(true);
      if (prevWin === false) {
        onToastRef.current?.(
          usAutoWindow && !inAutoWindow
            ? 'US market live — WebSocket stream auto-connected.'
            : marketState === 'preopen'
            ? 'NSE pre-market started (09:00 IST) — WebSocket stream auto-connected.'
            : 'Market live — WebSocket stream auto-connected.'
        );
      }
      return;
    }

    if (prevWin === true) {
      const wasAutoLive = liveEnabledRef.current && autoActivatedRef.current;
      autoActivatedRef.current = false;
      if (wasAutoLive) {
        setLiveEnabled(false);
        setLiveTicks({});
        setStreamStatus(EMPTY_STREAM);
      } else if (streamStateRef.current === 'error') {
        streamStateRef.current = EMPTY_STREAM.state;
        setStreamStatus(EMPTY_STREAM);
      }
    }
  }, [authenticated, kiteSessionActive, wsAutoWindow, marketDayIst, marketState, refreshKiteStatus]);

  // Seamless provider handoff when NSE closes at 15:35 IST while US market is active (Kite -> INDmoney US),
  // or when NSE pre-market opens at 09:00 IST while connected to INDmoney (INDmoney -> Kite IN).
  const usAnyLiveWindow = Boolean(
    liveMarkets.us &&
    (usMarketStatus?.state === 'open' || usMarketStatus?.state === 'preopen' || usMarketStatus?.state === 'afterhours')
  );
  useEffect(() => {
    const prevIn = prevInAutoWindowRef.current;
    prevInAutoWindowRef.current = inAutoWindow;
    if (!authenticated || !kiteSessionActive || !liveEnabledRef.current || prevIn === null || prevIn === inAutoWindow) {
      return;
    }
    if (prevIn === true && !inAutoWindow && usAnyLiveWindow && streamProviderRef.current !== 'indmoney') {
      setReconnectSeq((n) => n + 1);
      onToastRef.current?.('NSE closed — switched WebSocket stream to US market (INDmoney).');
    } else if (prevIn === false && inAutoWindow && kiteNativeActive && streamProviderRef.current === 'indmoney') {
      setReconnectSeq((n) => n + 1);
      onToastRef.current?.('NSE pre-market open — switched WebSocket stream to Zerodha Kite.');
    }
  }, [authenticated, kiteSessionActive, inAutoWindow, usAnyLiveWindow, kiteNativeActive]);

  useEffect(() => {
    if (!authenticated || !liveEnabled || !kiteSessionActive) {
      if (esRef.current) {
        try { esRef.current.close(); } catch {}
        esRef.current = null;
      }
      setLiveTicks((prev) => (Object.keys(prev).length ? {} : prev));
      setStreamStatus((prev) => {
        if (!authenticated || !kiteSessionActive) return EMPTY_STREAM;
        return prev.state === 'error' ? prev : EMPTY_STREAM;
      });
      return undefined;
    }
    const EventSourceCtor = typeof window !== 'undefined' ? window.EventSource : undefined;
    if (typeof EventSourceCtor !== 'function') {
      setStreamStatus({ ...EMPTY_STREAM, state: 'error', error: 'Browser does not support Server-Sent Events.' });
      setLiveEnabled(false);
      return undefined;
    }

    let active = true;
    setStreamStatus({ ...EMPTY_STREAM, state: 'connecting', error: null });
    const es = new EventSourceCtor('/api/kite/stream');
    esRef.current = es;

    const onStatus = (ev) => {
      if (!active || esRef.current !== es) return;
      try {
        const d = JSON.parse(ev.data || '{}');
        if (d.sessionActive === false) {
          active = false;
          statusSeqRef.current += 1;
          es.onerror = null;
          es.removeEventListener('status', onStatus);
          es.removeEventListener('ticks', onTicks);
          try { es.close(); } catch {}
          if (esRef.current === es) esRef.current = null;
          setKiteSessionActive(false);
          setLiveEnabled(false);
          setLiveTicks({});
          setStreamStatus(EMPTY_STREAM);
          onToastRef.current?.('Kite Connect session ended — live WebSocket stream stopped.');
          return;
        }
        const isConn = Boolean(d.connected);
        if (isConn) reconnectAttemptsRef.current = 0;
        const subCnt = optNum(d.subscribedCount) ?? 0;
        const ticksCnt = optNum(d.ticksReceived) ?? 0;
        setStreamStatus((prev) => ({
          state: isConn ? 'connected' : (d.state || 'connecting'),
          subscribedCount: subCnt,
          optionChainSubscribedCount: optNum(d.optionChainSubscribedCount) ?? prev.optionChainSubscribedCount ?? 0,
          optionChainSymbol: d.optionChainSymbol ?? prev.optionChainSymbol ?? null,
          mode: d.mode || prev.mode || 'quote',
          ticksReceived: Math.max(prev.ticksReceived, ticksCnt),
          lastTickAt: d.lastTickAt || prev.lastTickAt || null,
          activeMarkets: Array.isArray(d.activeMarkets) ? d.activeMarkets : (d.provider === 'indmoney' ? prev.activeMarkets : ['IN']),
          provider: d.provider || prev.provider || 'kite',
          error: d.error || null,
        }));
      } catch {}
    };

    const onTicks = (ev) => {
      if (!active || esRef.current !== es) return;
      try {
        const d = JSON.parse(ev.data || '{}');
        if (!d.ticks || typeof d.ticks !== 'object') return;
        reconnectAttemptsRef.current = 0;
        const nowIso = new Date().toISOString();
        setLiveTicks((prev) => ({ ...prev, ...d.ticks }));
        setStreamStatus((prev) => ({
          ...prev,
          state: 'connected',
          ticksReceived: optNum(d.ticksReceived) != null
            ? Math.max(prev.ticksReceived, optNum(d.ticksReceived))
            : prev.ticksReceived + (optNum(d.count) ?? Object.keys(d.ticks).length),
          lastTickAt: nowIso,
          error: null,
        }));
      } catch {}
    };

    const scheduleReconnectAttempt = (schedEpoch) => {
      const delays = [2_500, 5_000, 10_000, 15_000, 25_000, 30_000];
      if (!wsAutoWindowRef.current || !liveEnabledRef.current || reconnectAttemptsRef.current >= delays.length) {
        setLiveTicks({});
        setStreamStatus({ ...EMPTY_STREAM, state: 'error', error: 'Live stream disconnected.' });
        setLiveEnabled(false);
        refreshKiteStatus();
        return;
      }
      const delayMs = delays[reconnectAttemptsRef.current];
      reconnectAttemptsRef.current += 1;
      setStreamStatus((prev) => ({ ...prev, state: 'connecting', error: null }));
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = setTimeout(() => {
        reconnectTimerRef.current = null;
        if (!mountedRef.current || !authRef.current || !liveEnabledRef.current || schedEpoch !== getEpoch()) return;
        refreshKiteStatusDetailed().then((outcome) => {
          if (!mountedRef.current || !authRef.current || schedEpoch !== getEpoch()) return;
          if (outcome === 'active' && liveEnabledRef.current) {
            setReconnectSeq((n) => n + 1);
          } else if ((outcome === 'error' || outcome === 'aborted') && liveEnabledRef.current && !esRef.current) {
            // Transient server blip or superseded status check: continue bounded backoff instead of freezing in 'connecting'
            scheduleReconnectAttempt(schedEpoch);
          } else if (outcome === 'inactive') {
            setStreamStatus(EMPTY_STREAM);
          }
        });
      }, delayMs);
    };

    const onError = () => {
      if (!active || esRef.current !== es) return;
      if (es.readyState === EventSourceCtor.CLOSED) {
        try { es.close(); } catch {}
        if (esRef.current === es) esRef.current = null;
        // Self-heal transient SSE/server restarts during live market hours with bounded backoff
        if (wsAutoWindowRef.current && liveEnabledRef.current && reconnectAttemptsRef.current < 6) {
          scheduleReconnectAttempt(getEpoch());
          return;
        }
        setLiveTicks({});
        setStreamStatus({ ...EMPTY_STREAM, state: 'error', error: 'Live stream disconnected.' });
        setLiveEnabled(false);
        refreshKiteStatus();
      } else {
        setStreamStatus((prev) => ({ ...prev, state: 'connecting' }));
      }
    };

    es.addEventListener('status', onStatus);
    es.addEventListener('ticks', onTicks);
    es.onerror = onError;

    return () => {
      active = false;
      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      es.onerror = null;
      es.removeEventListener('status', onStatus);
      es.removeEventListener('ticks', onTicks);
      try { es.close(); } catch {}
      if (esRef.current === es) esRef.current = null;
    };
  }, [authenticated, liveEnabled, kiteSessionActive, reconnectSeq, refreshKiteStatus, refreshKiteStatusDetailed, mountedRef, authRef, getEpoch]);

  const toggleLiveStream = useCallback(() => {
    if (!kiteSessionActive) {
      onToast?.('Sign in to Zerodha Kite Connect in Connected brokers first to enable live WebSocket streaming.');
      return;
    }
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    reconnectAttemptsRef.current = 0;
    if (liveEnabledRef.current) {
      if (wsAutoWindow && marketDayIst) {
        manualOffDayRef.current = marketDayIst;
      }
      autoActivatedRef.current = false;
      setLiveEnabled(false);
      setLiveTicks({});
      setStreamStatus(EMPTY_STREAM);
    } else {
      manualOffDayRef.current = '';
      autoActivatedRef.current = false;
      setLiveEnabled(true);
    }
  }, [kiteSessionActive, wsAutoWindow, marketDayIst, onToast]);

  return {
    kiteSessionActive,
    liveEnabled,
    setLiveEnabled,
    toggleLiveStream,
    streamStatus,
    liveTicks,
    refreshKiteStatus,
  };
}
