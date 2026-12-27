import { useCallback, useEffect, useRef, useState } from 'react';
import { apiGet } from '../utils/api';
import { useSessionAbort } from './useSessionAbort';

const EMPTY_STREAM = {
  state: 'off', // 'off' | 'connecting' | 'connected' | 'error'
  subscribedCount: 0,
  ticksReceived: 0,
  lastTickAt: null,
  error: null,
};

/**
 * Opt-in real-time NSE/BSE live quote stream backed by Zerodha Kite Ticker WebSocket
 * multiplexed over Server-Sent Events (GET /api/kite/stream).
 * Defaults to OFF so Auto: Off preferences are strictly respected.
 */
export function useKiteStream({ authenticated = false, sessionEpochRef = null, onToast } = {}) {
  const [kiteSessionActive, setKiteSessionActive] = useState(false);
  const [liveEnabled, setLiveEnabled] = useState(false);
  const [streamStatus, setStreamStatus] = useState(EMPTY_STREAM);
  const [liveTicks, setLiveTicks] = useState(() => ({}));
  const esRef = useRef(null);
  const liveEnabledRef = useRef(false);
  liveEnabledRef.current = liveEnabled;
  const onToastRef = useRef(onToast);
  onToastRef.current = onToast;
  const statusSeqRef = useRef(0);
  const { mountedRef, authRef, getEpoch, makeTrackedController, releaseController } = useSessionAbort({
    authenticated,
    sessionEpochRef,
    onReset: () => {
      statusSeqRef.current += 1;
    },
  });

  useEffect(() => () => {
    statusSeqRef.current += 1;
  }, []);

  const refreshKiteStatus = useCallback(async () => {
    if (!authRef.current) {
      statusSeqRef.current += 1;
      setKiteSessionActive(false);
      return false;
    }
    const reqEpoch = getEpoch();
    const seq = ++statusSeqRef.current;
    const ac = makeTrackedController();
    try {
      const r = await apiGet('/api/kite/status', { fresh: true, signal: ac.signal });
      if (!mountedRef.current || !authRef.current || reqEpoch !== getEpoch() || seq !== statusSeqRef.current) return false;
      if (r?.aborted || !r?.ok) return false;
      const active = Boolean(r.kite?.sessionActive);
      setKiteSessionActive(active);
      if (!active) {
        setLiveEnabled(false);
        setLiveTicks({});
      }
      return active;
    } catch {
      return false;
    } finally {
      releaseController(ac);
    }
  }, [authRef, getEpoch, makeTrackedController, mountedRef, releaseController]);

  useEffect(() => {
    if (!authenticated) {
      setKiteSessionActive(false);
      setLiveEnabled(false);
      setLiveTicks({});
      setStreamStatus(EMPTY_STREAM);
      return;
    }
    refreshKiteStatus();
  }, [authenticated, refreshKiteStatus]);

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
        setStreamStatus((prev) => ({
          state: d.connected ? 'connected' : (d.state || 'connecting'),
          subscribedCount: Number(d.subscribedCount || 0),
          ticksReceived: Math.max(prev.ticksReceived, Number(d.ticksReceived || 0)),
          lastTickAt: d.lastTickAt || prev.lastTickAt || null,
          error: d.error || null,
        }));
      } catch {}
    };

    const onTicks = (ev) => {
      if (!active || esRef.current !== es) return;
      try {
        const d = JSON.parse(ev.data || '{}');
        if (!d.ticks || typeof d.ticks !== 'object') return;
        const nowIso = new Date().toISOString();
        setLiveTicks((prev) => ({ ...prev, ...d.ticks }));
        setStreamStatus((prev) => ({
          ...prev,
          state: 'connected',
          ticksReceived: d.ticksReceived != null
            ? Math.max(prev.ticksReceived, Number(d.ticksReceived))
            : prev.ticksReceived + Number(d.count || Object.keys(d.ticks).length),
          lastTickAt: nowIso,
          error: null,
        }));
      } catch {}
    };

    const onError = () => {
      if (!active || esRef.current !== es) return;
      if (es.readyState === EventSourceCtor.CLOSED) {
        try { es.close(); } catch {}
        if (esRef.current === es) esRef.current = null;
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
      es.onerror = null;
      es.removeEventListener('status', onStatus);
      es.removeEventListener('ticks', onTicks);
      try { es.close(); } catch {}
      if (esRef.current === es) esRef.current = null;
    };
  }, [authenticated, liveEnabled, kiteSessionActive, refreshKiteStatus]);

  const toggleLiveStream = useCallback(() => {
    if (!kiteSessionActive) {
      onToast?.('Sign in to Zerodha Kite Connect in Connected brokers first to enable live WebSocket streaming.');
      return;
    }
    if (liveEnabledRef.current) {
      setLiveEnabled(false);
      setLiveTicks({});
      setStreamStatus(EMPTY_STREAM);
    } else {
      setLiveEnabled(true);
    }
  }, [kiteSessionActive, onToast]);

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
