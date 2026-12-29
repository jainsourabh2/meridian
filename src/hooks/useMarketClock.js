import { useEffect, useState } from 'react';
import { getMarketStatus, getUsMarketStatus } from '../utils/marketClock';

function isSameMarketStatus(prev, next) {
  if (!prev || !next) return false;
  return (
    prev.state === next.state &&
    prev.wsAutoWindow === next.wsAutoWindow &&
    prev.label === next.label &&
    prev.shortLabel === next.shortLabel &&
    prev.shortDetail === next.shortDetail &&
    prev.nextOpenText === next.nextOpenText &&
    prev.reason === next.reason &&
    prev.istDate === next.istDate &&
    prev.istTime === next.istTime &&
    prev.etDate === next.etDate &&
    prev.etTime === next.etTime &&
    prev.tzAbbr === next.tzAbbr
  );
}

/**
 * Tracks live India (NSE/BSE) and US (NYSE/NASDAQ) market open/pre-open/closed
 * status, refreshing every 30 seconds without triggering re-renders when status is unchanged.
 */
export function useMarketClock() {
  const [marketStatus, setMarketStatus] = useState(() => getMarketStatus());
  const [usMarketStatus, setUsMarketStatus] = useState(() => getUsMarketStatus());

  useEffect(() => {
    const refresh = () => {
      const nextIn = getMarketStatus();
      const nextUs = getUsMarketStatus();
      setMarketStatus((prev) => (isSameMarketStatus(prev, nextIn) ? prev : nextIn));
      setUsMarketStatus((prev) => (isSameMarketStatus(prev, nextUs) ? prev : nextUs));
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    const tick = setInterval(refresh, 30000);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearInterval(tick);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  return { marketStatus, usMarketStatus };
}
