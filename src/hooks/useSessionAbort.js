import { useCallback, useEffect, useRef } from 'react';
import { useMountedRef } from './useMountedRef';

/**
 * Shared session-epoch + AbortController lifecycle tracker for authenticated hooks.
 * Aborts all tracked in-flight requests and advances the local epoch on logout or unmount.
 */
export function useSessionAbort({
  authenticated = true,
  sessionEpochRef: externalSessionEpochRef = null,
  onReset = null,
} = {}) {
  const mountedRef = useMountedRef();
  const authRef = useRef(Boolean(authenticated));
  authRef.current = Boolean(authenticated);
  const localEpochRef = useRef(0);
  const sessionEpochRef = externalSessionEpochRef || localEpochRef;
  const abortCtrlsRef = useRef(new Set());
  const onResetRef = useRef(onReset);
  onResetRef.current = onReset;

  const abortAllInFlight = useCallback(() => {
    for (const ctrl of abortCtrlsRef.current) {
      try { ctrl.abort(); } catch {}
    }
    abortCtrlsRef.current.clear();
  }, []);

  const getEpoch = useCallback(
    () => `${sessionEpochRef.current}:${localEpochRef.current}`,
    [sessionEpochRef]
  );

  const makeTrackedController = useCallback(() => {
    const ac = new AbortController();
    abortCtrlsRef.current.add(ac);
    return ac;
  }, []);

  const releaseController = useCallback((ac) => {
    abortCtrlsRef.current.delete(ac);
  }, []);

  useEffect(() => {
    if (!authenticated) {
      localEpochRef.current += 1;
      abortAllInFlight();
      onResetRef.current?.();
    }
  }, [authenticated, abortAllInFlight]);

  useEffect(() => () => {
    localEpochRef.current += 1;
    abortAllInFlight();
  }, [abortAllInFlight]);

  return {
    mountedRef,
    authRef,
    localEpochRef,
    sessionEpochRef,
    abortAllInFlight,
    getEpoch,
    makeTrackedController,
    releaseController,
  };
}
