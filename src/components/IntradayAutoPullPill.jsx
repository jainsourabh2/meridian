import React, { memo, useEffect, useRef, useState } from 'react';
import {
  INTRADAY_AUTO_SETTLE_HHMM,
  INTRADAY_PULL_INTERVAL_MS,
  INTRADAY_WS_RECONCILE_MS,
  INTRADAY_WS_TRADEBOOK_SYNC_MS,
} from '../utils/intradayConstants';
import { getIstDateAndHhmm } from '../utils/intradayIndicators';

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
  onTradeBookLiveSync,
}) {
  const effIntervalMs = wsLive ? INTRADAY_WS_RECONCILE_MS : intervalMs;
  const intervalSec = Math.max(1, Math.round(effIntervalMs / 1000));
  const [countdownSec, setCountdownSec] = useState(intervalSec);
  const nextPullAtRef = useRef(Date.now() + effIntervalMs);
  const nextTbSyncAtRef = useRef(Date.now() + INTRADAY_WS_TRADEBOOK_SYNC_MS);
  const lastBarBucketRef = useRef(Math.floor((Date.now() - 4_000) / 300_000));
  const autoSettledDayRef = useRef('');
  const onAutoPullRef = useRef(onAutoPull);
  onAutoPullRef.current = onAutoPull;
  const onBarCloseSyncRef = useRef(onBarCloseSync);
  onBarCloseSyncRef.current = onBarCloseSync;
  const onTradeBookLiveSyncRef = useRef(onTradeBookLiveSync);
  onTradeBookLiveSyncRef.current = onTradeBookLiveSync;

  useEffect(() => {
    if (!isNseOpen) return undefined;
    const initNow = Date.now();
    nextPullAtRef.current = initNow + effIntervalMs;
    nextTbSyncAtRef.current = initNow + INTRADAY_WS_TRADEBOOK_SYNC_MS;
    lastBarBucketRef.current = Math.floor((initNow - 4_000) / 300_000);
    const initIst = getIstDateAndHhmm(new Date(initNow));
    if (initIst.hhmm >= INTRADAY_AUTO_SETTLE_HHMM) {
      autoSettledDayRef.current = initIst.day;
    }
    setCountdownSec(intervalSec);
    const tick = () => {
      if (document.visibilityState !== 'visible') return;
      const now = Date.now();
      const istNow = getIstDateAndHhmm(new Date(now));
      // Trigger immediate Trade Book live settlement sync the moment IST reaches 15:20 (10m pre-close)
      if (istNow.hhmm >= INTRADAY_AUTO_SETTLE_HHMM && autoSettledDayRef.current !== istNow.day) {
        autoSettledDayRef.current = istNow.day;
        nextTbSyncAtRef.current = now + INTRADAY_WS_TRADEBOOK_SYNC_MS;
        onTradeBookLiveSyncRef.current?.();
      }
      // In WebSocket live mode, sync full workspace 4s after each 5m bar closes AND refresh Trade Book every 30s
      if (wsLive) {
        const curBucket = Math.floor((now - 4_000) / 300_000);
        if (curBucket > lastBarBucketRef.current) {
          lastBarBucketRef.current = curBucket;
          nextTbSyncAtRef.current = now + INTRADAY_WS_TRADEBOOK_SYNC_MS;
          onBarCloseSyncRef.current?.();
        } else if (now >= nextTbSyncAtRef.current) {
          nextTbSyncAtRef.current = now + INTRADAY_WS_TRADEBOOK_SYNC_MS;
          onTradeBookLiveSyncRef.current?.();
        }
      }
      if (!autoPull) return;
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
