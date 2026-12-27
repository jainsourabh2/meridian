import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Tracks per-item in-flight async operations to prevent duplicate submissions
 * (double-click delete/toggle/revoke races) both synchronously via a ref and
 * reactively via state so action buttons can render `disabled={isBusy(key)}`.
 */
export function useBusyKeys() {
  const busyRef = useRef(new Set());
  const mountedRef = useRef(true);
  const [busyKeys, setBusyKeys] = useState(() => new Set());

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      busyRef.current.clear();
    };
  }, []);

  const isBusy = useCallback((key) => busyKeys.has(String(key)), [busyKeys]);

  const runBusy = useCallback(async (key, fn) => {
    const k = String(key);
    if (busyRef.current.has(k)) return undefined;
    busyRef.current.add(k);
    setBusyKeys(new Set(busyRef.current));
    try {
      return await fn();
    } finally {
      busyRef.current.delete(k);
      if (mountedRef.current) setBusyKeys(new Set(busyRef.current));
    }
  }, []);

  return { isBusy, runBusy };
}
