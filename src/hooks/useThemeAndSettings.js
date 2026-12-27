import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DEFAULT_SETTINGS } from '../utils/portfolioScope';
import { notifyUnauthorized } from '../utils/api';
import { useSessionAbort } from './useSessionAbort';

export function useThemeAndSettings({
  auth,
  setAuth,
  setTab,
  setMarketFilter,
  setUsCurrency,
  setPriceIntervalMin,
  setAutoRefreshPaused,
  setToast,
  sessionEpochRef: externalSessionEpochRef = null,
}) {
  const toastTimer = useRef(null);
  const settingsAppliedRef = useRef(false);
  const saveSeqRef = useRef(0);
  const writeChainRef = useRef(Promise.resolve());
  const pendingWritesRef = useRef(0);
  const isPreviewingRef = useRef(false);
  const { mountedRef, authRef, getEpoch, makeTrackedController, releaseController } = useSessionAbort({
    authenticated: Boolean(auth?.authenticated),
    sessionEpochRef: externalSessionEpochRef,
    onReset: () => {
      saveSeqRef.current += 1;
      writeChainRef.current = Promise.resolve();
      pendingWritesRef.current = 0;
      isPreviewingRef.current = false;
      confirmedUserRef.current = null;
    },
  });
  const authUserRef = useRef(auth?.user || null);
  authUserRef.current = auth?.user || null;
  const confirmedUserRef = useRef(auth?.user || null);
  if (pendingWritesRef.current === 0 && !isPreviewingRef.current) {
    confirmedUserRef.current = auth?.user || null;
  }
  const [resolvedDark, setResolvedDark] = useState(false);

  const userSettings = useMemo(
    () => ({ ...DEFAULT_SETTINGS, ...(auth.user?.settings || {}) }),
    [auth.user?.settings]
  );

  // Apply theme, accent, density & privacy mode to <html>
  useEffect(() => {
    const root = document.documentElement;
    const mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
    const apply = () => {
      const dark = userSettings.theme === 'dark' || (userSettings.theme === 'system' && Boolean(mq?.matches));
      setResolvedDark(dark);
      root.dataset.theme = dark ? 'dark' : 'light';
      root.dataset.accent = userSettings.accent || 'cobalt';
      root.dataset.density = userSettings.density || 'comfortable';
      root.dataset.privacy = userSettings.privacyMode ? 'true' : 'false';
      if (auth.authenticated) {
        try {
          localStorage.setItem('meridian_theme', userSettings.theme);
          localStorage.setItem('meridian_accent', userSettings.accent);
        } catch {}
      }
    };
    apply();
    if (userSettings.theme === 'system' && mq?.addEventListener) {
      mq.addEventListener('change', apply);
      return () => mq.removeEventListener('change', apply);
    }
    return undefined;
  }, [auth.authenticated, userSettings.theme, userSettings.accent, userSettings.density, userSettings.privacyMode]);

  // Apply saved default tab/market/currency/interval once after sign-in
  useEffect(() => {
    if (!auth.authenticated || !auth.user?.settings || settingsAppliedRef.current) return;
    settingsAppliedRef.current = true;
    const s = auth.user.settings;
    if (s.defaultTab && window.location.pathname !== '/admin') setTab(s.defaultTab);
    if (s.defaultMarket) setMarketFilter(s.defaultMarket);
    if (s.usCurrency) {
      setUsCurrency(s.usCurrency);
      try { localStorage.setItem('kitedesk_us_ccy', s.usCurrency); } catch {}
    }
    if (typeof s.priceIntervalMin === 'number') setPriceIntervalMin(s.priceIntervalMin);
  }, [auth.authenticated, auth.user?.settings, setTab, setMarketFilter, setUsCurrency, setPriceIntervalMin]);

  // Keep auto-refresh interval synchronized across all open Meridian browser tabs
  useEffect(() => {
    const onStorage = (e) => {
      if (e.key !== 'meridian_price_interval_min' || e.newValue == null || e.newValue === '') return;
      const n = Number(e.newValue);
      if (![0, 2, 5, 10, 15].includes(n)) return;
      setPriceIntervalMin(n);
      setAuth((prev) =>
        prev.user
          ? { ...prev, user: { ...prev.user, settings: { ...(prev.user.settings || {}), priceIntervalMin: n } } }
          : prev
      );
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [setAuth, setPriceIntervalMin]);

  useEffect(() => {
    if (!auth.authenticated) {
      saveSeqRef.current += 1;
      writeChainRef.current = Promise.resolve();
      pendingWritesRef.current = 0;
      isPreviewingRef.current = false;
      confirmedUserRef.current = null;
    }
  }, [auth.authenticated]);

  useEffect(() => () => {
    saveSeqRef.current += 1;
    writeChainRef.current = Promise.resolve();
    pendingWritesRef.current = 0;
    isPreviewingRef.current = false;
    if (toastTimer.current) clearTimeout(toastTimer.current);
  }, []);

  const showToast = useCallback(
    (msg) => {
      if (userSettings.showToasts === false) return;
      setToast(msg);
      if (toastTimer.current) clearTimeout(toastTimer.current);
      toastTimer.current = setTimeout(() => setToast(null), 2800);
    },
    [userSettings.showToasts, setToast]
  );

  const syncConfirmedLocalPrefs = useCallback(
    (userObj) => {
      const s = { ...DEFAULT_SETTINGS, ...(userObj?.settings || {}) };
      setUsCurrency(s.usCurrency || 'USD');
      try { localStorage.setItem('kitedesk_us_ccy', s.usCurrency || 'USD'); } catch {}
      const nextMin = typeof s.priceIntervalMin === 'number' ? s.priceIntervalMin : 0;
      setPriceIntervalMin(nextMin);
      try { localStorage.setItem('meridian_price_interval_min', String(nextMin)); } catch {}
      try { localStorage.setItem('meridian_chart_type', s.chartType || 'line'); } catch {}
    },
    [setUsCurrency, setPriceIntervalMin]
  );

  const handlePreviewSettings = useCallback(
    (draft) => {
      if (!authRef.current || !draft || typeof draft !== 'object') return;
      isPreviewingRef.current = true;
      setAuth((prev) =>
        prev.user ? { ...prev, user: { ...prev.user, settings: { ...(prev.user.settings || {}), ...draft } } } : prev
      );
    },
    [authRef, setAuth]
  );

  const handleSaveProfile = useCallback(
    async ({ name, settings: patchSettings } = {}) => {
      if (!authRef.current || !authUserRef.current) return false;
      const baseUser = authUserRef.current;
      const mergedSettings = patchSettings
        ? { ...DEFAULT_SETTINGS, ...(baseUser.settings || {}), ...patchSettings }
        : baseUser.settings;
      authUserRef.current = { ...baseUser, name: name ?? baseUser.name, settings: mergedSettings };
      setAuth((prev) => (prev.user ? { ...prev, user: { ...prev.user, name: name ?? prev.user.name, settings: mergedSettings } } : prev));
      if (patchSettings?.usCurrency) {
        setUsCurrency(patchSettings.usCurrency);
        try {
          localStorage.setItem('kitedesk_us_ccy', patchSettings.usCurrency);
        } catch {}
      }
      if (typeof patchSettings?.priceIntervalMin === 'number') {
        setAutoRefreshPaused(false);
        setPriceIntervalMin(patchSettings.priceIntervalMin);
        try {
          localStorage.setItem('meridian_price_interval_min', String(patchSettings.priceIntervalMin));
        } catch {}
      }
      if (patchSettings?.chartType) {
        try { localStorage.setItem('meridian_chart_type', patchSettings.chartType); } catch {}
      }
      const rollbackToConfirmed = () => {
        const snapshot = confirmedUserRef.current;
        if (!snapshot) return;
        isPreviewingRef.current = false;
        authUserRef.current = authUserRef.current
          ? { ...authUserRef.current, name: snapshot.name, settings: snapshot.settings }
          : snapshot;
        setAuth((prev) => (
          prev.authenticated && prev.user
            ? { ...prev, user: { ...prev.user, name: snapshot.name, settings: snapshot.settings } }
            : prev
        ));
        syncConfirmedLocalPrefs(snapshot);
      };
      const seq = ++saveSeqRef.current;
      const reqEpoch = getEpoch();
      pendingWritesRef.current += 1;
      const runPut = async () => {
        if (!mountedRef.current || !authRef.current || reqEpoch !== getEpoch()) {
          if (reqEpoch === getEpoch()) pendingWritesRef.current = Math.max(0, pendingWritesRef.current - 1);
          return false;
        }
        const ac = makeTrackedController();
        try {
          const r = await fetch('/api/profile', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name, settings: patchSettings }),
            signal: ac.signal,
          });
          if (r.status === 401) {
            if (reqEpoch === getEpoch()) notifyUnauthorized(r, '/api/profile');
            return false;
          }
          const data = await r.json().catch(() => ({}));
          if (!mountedRef.current || !authRef.current || reqEpoch !== getEpoch()) return false;
          if (r.ok && data.ok && data.user) {
            confirmedUserRef.current = data.user;
            isPreviewingRef.current = false;
            if (seq === saveSeqRef.current) {
              authUserRef.current = authUserRef.current
                ? { ...authUserRef.current, name: data.user.name, settings: data.user.settings }
                : data.user;
              setAuth((prev) => (
                prev.authenticated && prev.user
                  ? { ...prev, user: { ...prev.user, name: data.user.name, settings: data.user.settings } }
                  : prev
              ));
              syncConfirmedLocalPrefs(data.user);
            }
            if (name !== undefined && seq === saveSeqRef.current) {
              showToast('Profile name updated');
            }
            return true;
          }
          if (seq === saveSeqRef.current) {
            rollbackToConfirmed();
            showToast(data.error || 'Could not save settings');
          }
          return false;
        } catch (err) {
          if (err?.name !== 'AbortError' && mountedRef.current && authRef.current && reqEpoch === getEpoch() && seq === saveSeqRef.current) {
            rollbackToConfirmed();
            showToast('Network error while saving settings');
          }
          return false;
        } finally {
          releaseController(ac);
          if (reqEpoch === getEpoch()) {
            pendingWritesRef.current = Math.max(0, pendingWritesRef.current - 1);
          }
        }
      };
      const chained = writeChainRef.current.then(runPut, runPut);
      writeChainRef.current = chained.then(() => undefined, () => undefined);
      return chained;
    },
    [showToast, setAuth, setUsCurrency, setAutoRefreshPaused, setPriceIntervalMin, syncConfirmedLocalPrefs, authRef, getEpoch, makeTrackedController, releaseController, mountedRef]
  );

  return {
    userSettings,
    resolvedDark,
    settingsAppliedRef,
    showToast,
    handlePreviewSettings,
    handleSaveProfile,
  };
}
