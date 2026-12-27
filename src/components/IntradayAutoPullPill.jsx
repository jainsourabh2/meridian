import React, { memo, useEffect, useRef, useState } from 'react';
import { INTRADAY_PULL_INTERVAL_MS } from '../utils/intradayConstants';

function fmtCountdown(sec) {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

/**
 * Self-contained 1-second countdown pill & 2-minute auto-pull scheduler.
 * Isolates the 1 Hz countdown tick so IntradayTab, the 50-stock scanner,
 * IntradayChart, and IntradayTradeBook never re-render every second.
 */
const IntradayAutoPullPill = memo(function IntradayAutoPullPill({
  autoPull,
  isNseOpen,
  intervalMs = INTRADAY_PULL_INTERVAL_MS,
  resetSeq = 0,
  onAutoPull,
}) {
  const intervalSec = Math.max(1, Math.round(intervalMs / 1000));
  const [countdownSec, setCountdownSec] = useState(intervalSec);
  const nextPullAtRef = useRef(Date.now() + intervalMs);
  const onAutoPullRef = useRef(onAutoPull);
  onAutoPullRef.current = onAutoPull;

  useEffect(() => {
    if (!autoPull || !isNseOpen) return undefined;
    nextPullAtRef.current = Date.now() + intervalMs;
    setCountdownSec(intervalSec);
    const tick = () => {
      if (document.visibilityState !== 'visible') return;
      const remaining = Math.ceil((nextPullAtRef.current - Date.now()) / 1000);
      if (remaining <= 0) {
        nextPullAtRef.current = Date.now() + intervalMs;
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
  }, [autoPull, isNseOpen, intervalMs, intervalSec, resetSeq]);

  const livePillClass = !autoPull ? 'paused' : isNseOpen ? 'live' : 'idle';
  const livePillText = !autoPull
    ? 'Auto-Pull Paused'
    : isNseOpen
      ? `Auto 2m · ${fmtCountdown(countdownSec)}`
      : 'NSE Closed · Auto 2m Ready';

  return (
    <span className={`intraday-live-pill ${livePillClass}`}>
      <span className="intraday-live-dot" />
      {livePillText}
    </span>
  );
});

export default IntradayAutoPullPill;
