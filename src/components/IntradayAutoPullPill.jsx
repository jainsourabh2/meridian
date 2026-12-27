import React, { memo, useEffect, useRef, useState } from 'react';
import { INTRADAY_PULL_INTERVAL_MS, INTRADAY_WS_RECONCILE_MS } from '../utils/intradayConstants';

function fmtCountdown(sec) {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

/**
 * Self-contained live feed status pill & periodic sync scheduler.
 * - When Kite WebSocket is connected (`wsLive === true`), displays `WS Live · Realtime 5m`
 *   and runs a calm 15-minute historical REST reconciliation + automatic 5m bar-close refresh.
 * - When WebSocket is off/unavailable, runs the 2-minute REST 5m auto-pull during live NSE hours.
 */
const IntradayAutoPullPill = memo(function IntradayAutoPullPill({
  autoPull,
  isNseOpen,
  isNsePreOpen = false,
  kiteSessionActive = false,
  wsLive = false,
  wsConnecting = false,
  intervalMs = INTRADAY_PULL_INTERVAL_MS,
  resetSeq = 0,
  onAutoPull,
  onBarCloseSync,
}) {
  const effIntervalMs = wsLive ? INTRADAY_WS_RECONCILE_MS : intervalMs;
  const intervalSec = Math.max(1, Math.round(effIntervalMs / 1000));
  const [countdownSec, setCountdownSec] = useState(intervalSec);
  const nextPullAtRef = useRef(Date.now() + effIntervalMs);
  const lastBarBucketRef = useRef(Math.floor((Date.now() - 4_000) / 300_000));
  const onAutoPullRef = useRef(onAutoPull);
  onAutoPullRef.current = onAutoPull;
  const onBarCloseSyncRef = useRef(onBarCloseSync);
  onBarCloseSyncRef.current = onBarCloseSync;

  useEffect(() => {
    if (!autoPull || !isNseOpen) return undefined;
    nextPullAtRef.current = Date.now() + effIntervalMs;
    lastBarBucketRef.current = Math.floor((Date.now() - 4_000) / 300_000);
    setCountdownSec(intervalSec);
    const tick = () => {
      if (document.visibilityState !== 'visible') return;
      const now = Date.now();
      // In WebSocket live mode, trigger a lightweight workspace/Trade Book sync 4s after each 5m bar closes
      if (wsLive) {
        const curBucket = Math.floor((now - 4_000) / 300_000);
        if (curBucket > lastBarBucketRef.current) {
          lastBarBucketRef.current = curBucket;
          onBarCloseSyncRef.current?.();
        }
      }
      const remaining = Math.ceil((nextPullAtRef.current - now) / 1000);
      if (remaining <= 0) {
        nextPullAtRef.current = now + effIntervalMs;
        setCountdownSec(intervalSec);
        onAutoPullRef.current?.();
      } else {
        setCountdownSec(remaining);
      }
    };
    const timer = setInterval(tick, 1000);
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [autoPull, isNseOpen, wsLive, effIntervalMs, intervalSec, resetSeq]);

  const livePillClass = wsLive
    ? 'live'
    : wsConnecting
    ? 'live'
    : !autoPull
    ? 'paused'
    : isNseOpen || isNsePreOpen
    ? 'live'
    : 'idle';

  const livePillText = wsLive
    ? (isNseOpen
        ? (autoPull ? 'WS Live · Realtime 5m' : 'WS Live · Sync Paused')
        : isNsePreOpen
        ? 'WS Live · Pre-Market (09:00–09:15)'
        : 'WS Connected · Ready for NSE Open')
    : wsConnecting
    ? 'WS Connecting...'
    : !autoPull
    ? 'Auto-Pull Paused'
    : isNseOpen
    ? `Auto 2m · ${fmtCountdown(countdownSec)}`
    : isNsePreOpen
    ? 'Pre-Market · Opens 09:15 IST'
    : kiteSessionActive
    ? 'NSE Closed · WS Auto 09:00 IST'
    : 'NSE Closed · 15D Ready';

  return (
    <span className={`intraday-live-pill ${livePillClass}`}>
      <span className="intraday-live-dot" />
      {livePillText}
    </span>
  );
});

export default IntradayAutoPullPill;
