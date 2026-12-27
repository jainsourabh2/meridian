import { useEffect, useRef } from 'react';

/**
 * Tracks live mount state across async handlers so post-unmount fetches never
 * invoke setState or fire stale toasts.
 */
export function useMountedRef() {
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  return mountedRef;
}
