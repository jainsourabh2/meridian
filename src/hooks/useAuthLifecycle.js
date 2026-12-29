import { useCallback, useEffect, useRef, useState } from 'react';
import { EMPTY_STATE } from '../utils/portfolioScope';
import { notifyCrossTabLogout, resetApiSession } from '../utils/api';

const ALLOWED_AUTH_ERRORS = new Set([
  'Too many sign-in attempts. Please wait a minute.',
  'GitHub login is not configured',
  'GitHub sign-in was cancelled or denied.',
  'Invalid or expired GitHub sign-in state. Please try again.',
  'GitHub token exchange failed',
  'Could not fetch GitHub profile',
  'Missing GitHub account identifier',
  'Could not verify GitHub email address. Please try again.',
  'GitHub sign-in timed out or failed. Please try again.',
  'LinkedIn login is not configured',
  'LinkedIn sign-in was cancelled or denied.',
  'Invalid or expired LinkedIn sign-in state. Please try again.',
  'LinkedIn token exchange failed',
  'Could not fetch LinkedIn profile',
  'Missing LinkedIn account identifier',
  'LinkedIn sign-in timed out or failed. Please try again.',
]);

function sanitizeAuthErrorParam(raw) {
  if (!raw || typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  return ALLOWED_AUTH_ERRORS.has(trimmed) ? trimmed : 'Sign-in could not be completed. Please try again.';
}

function purgePrefixedKeys(storage, prefixes, keepKey = '') {
  if (!storage) return;
  try {
    const toDelete = [];
    for (let i = 0; i < storage.length; i += 1) {
      const k = storage.key(i);
      if (!k || (keepKey && k === keepKey)) continue;
      if (prefixes.some((p) => k === p || k.startsWith(`${p}:`))) {
        toDelete.push(k);
      }
    }
    for (const k of toDelete) {
      try { storage.removeItem(k); } catch {}
    }
  } catch {}
}

/**
 * Clears user-scoped and legacy un-scoped browser storage keys for Compare & Learn.
 * On logout/401 (keepSub === ''), clears ALL meridian_compare_syms* and meridian_learn_done*.
 * On handleSignedIn (keepSub set), always clears all meridian_compare_syms*, un-scoped
 * meridian_learn_done, and any other user's scoped meridian_learn_done:*.
 */
function readStorageSafe(getter) {
  try {
    return getter() || null;
  } catch {
    return null;
  }
}

export function clearUserBrowserStorage({ keepSub = '' } = {}) {
  const ls = readStorageSafe(() => (typeof localStorage !== 'undefined' ? localStorage : null));
  const ss = readStorageSafe(() => (typeof sessionStorage !== 'undefined' ? sessionStorage : null));
  for (const key of ['meridian_compare_syms', 'meridian_learn_done', 'meridian_guidebook_progress_v1', 'meridian_intraday_tb_capital']) {
    try { ls?.removeItem(key); } catch {}
    try { ss?.removeItem(key); } catch {}
  }
  if (!keepSub) {
    for (const key of ['kitedesk_us_ccy', 'meridian_price_interval_min', 'meridian_chart_type', 'meridian_theme', 'meridian_accent']) {
      try { ls?.removeItem(key); } catch {}
      try { ss?.removeItem(key); } catch {}
    }
  }
  purgePrefixedKeys(ls, ['meridian_compare_syms']);
  purgePrefixedKeys(ss, ['meridian_compare_syms']);
  const keepLearnKey = keepSub ? `meridian_learn_done:${keepSub}` : '';
  purgePrefixedKeys(ls, ['meridian_learn_done'], keepLearnKey);
  purgePrefixedKeys(ss, ['meridian_learn_done'], keepLearnKey);
  const keepGuideKey = keepSub ? `meridian_guidebook_progress_v1:${keepSub}` : '';
  purgePrefixedKeys(ls, ['meridian_guidebook_progress_v1'], keepGuideKey);
  purgePrefixedKeys(ss, ['meridian_guidebook_progress_v1'], keepGuideKey);
  const keepCapitalKey = keepSub ? `meridian_intraday_tb_capital:${keepSub}` : '';
  purgePrefixedKeys(ls, ['meridian_intraday_tb_capital'], keepCapitalKey);
  purgePrefixedKeys(ss, ['meridian_intraday_tb_capital'], keepCapitalKey);
}

/**
 * Manages authentication view state, initial route detection,
 * onboarding flags, session-expiry / cross-tab logout sync, and clean session logout.
 */
export function useAuthLifecycle() {
  const [auth, setAuth] = useState({ loading: true, authenticated: false, providers: null, origin: '', user: null });
  const [authError, setAuthError] = useState(() => {
    const p = new URLSearchParams(window.location.search);
    return sanitizeAuthErrorParam(p.get('auth_error'));
  });
  const [authView, setAuthView] = useState(() => {
    const p = new URLSearchParams(window.location.search);
    if (window.location.pathname === '/admin') return 'admin';
    if (p.get('auth_error') || window.location.pathname === '/login') return 'login';
    return 'landing'; // 'landing' | 'login' | 'admin'
  });

  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    if (p.has('auth_error')) {
      p.delete('auth_error');
      const nextSearch = p.toString();
      const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash || ''}`;
      try { window.history.replaceState(null, '', nextUrl); } catch {}
    }
  }, []);
  const [forceLanding, setForceLanding] = useState(() => window.location.pathname === '/welcome');
  const [skipConnect, setSkipConnect] = useState(false);
  const [showOnboarding, setShowOnboarding] = useState(false);
  const onboardingCheckedRef = useRef(false);
  const sessionEpochRef = useRef(0);
  const authRef = useRef(auth);
  authRef.current = auth;
  const teardownDepsRef = useRef(null);
  const teardownBusyRef = useRef(false);
  const pendingTeardownReasonRef = useRef(null);

  const registerSessionTeardown = useCallback((deps) => {
    teardownDepsRef.current = deps;
  }, []);

  const teardownLocalSession = useCallback(async (deps, { reason = 'logout' } = {}) => {
    pendingTeardownReasonRef.current = null;
    const d = deps || teardownDepsRef.current || {};
    sessionEpochRef.current += 1;
    if (d.settingsAppliedRef) d.settingsAppliedRef.current = false;
    onboardingCheckedRef.current = false;
    try { resetApiSession(); } catch {}
    try {
      if ('caches' in window) {
        const keys = await window.caches.keys();
        await Promise.all(keys.filter((k) => k.startsWith('meridian-')).map((k) => window.caches.delete(k)));
      }
    } catch {}
    try { navigator.serviceWorker?.controller?.postMessage('CLEAR_CACHE'); } catch {}
    try { clearUserBrowserStorage(); } catch {}
    d.setToast?.(null);
    d.setShowZerodhaModal?.(false);
    d.setShowPurgeModal?.(false);
    d.setShowCmdPalette?.(false);
    d.setShowDataSources?.(false);
    setShowOnboarding(false);
    d.setShowGuidebook?.(false);
    setSkipConnect(false);
    if (d.setSyncPrompts) d.setSyncPrompts({});
    if (d.setPricesRefreshing) d.setPricesRefreshing(false);
    d.stopIndicatorPoll?.();
    d.resetWorkspaceData?.();
    d.setUserState?.(EMPTY_STATE);
    d.setWatchlist?.({ updatedAt: null, items: [] });
    d.setMarketFilter?.('ALL');
    d.setUsCurrency?.('USD');
    d.setPriceIntervalMin?.(5);
    d.setAutoRefreshPaused?.(false);
    d.resetStockSelection?.();
    d.resetNavState?.();
    if (reason === 'unauthorized') {
      setAuthError('Your session expired. Please sign in again.');
      setAuthView('login');
    } else {
      setAuthError('');
      setAuthView('landing');
    }
    setForceLanding(false);
    setAuth((prev) => ({ ...prev, authenticated: false, isAdmin: false, user: null }));
  }, []);

  useEffect(() => {
    const handleUnauthorized = () => {
      if (!authRef.current?.authenticated) return;
      if (teardownBusyRef.current) {
        if (!pendingTeardownReasonRef.current) pendingTeardownReasonRef.current = 'unauthorized';
        return;
      }
      teardownBusyRef.current = true;
      teardownLocalSession(teardownDepsRef.current, { reason: 'unauthorized' }).finally(() => {
        pendingTeardownReasonRef.current = null;
        teardownBusyRef.current = false;
      });
    };
    const handleCrossTabLogout = () => {
      if (!authRef.current?.authenticated) return;
      if (teardownBusyRef.current) {
        pendingTeardownReasonRef.current = 'cross_tab_logout';
        return;
      }
      teardownBusyRef.current = true;
      teardownLocalSession(teardownDepsRef.current, { reason: 'cross_tab_logout' }).finally(() => {
        pendingTeardownReasonRef.current = null;
        teardownBusyRef.current = false;
      });
    };
    window.addEventListener('meridian:unauthorized', handleUnauthorized);
    window.addEventListener('meridian:logout', handleCrossTabLogout);
    return () => {
      window.removeEventListener('meridian:unauthorized', handleUnauthorized);
      window.removeEventListener('meridian:logout', handleCrossTabLogout);
    };
  }, [teardownLocalSession]);

  const performLogout = useCallback(async (deps) => {
    if (teardownBusyRef.current) return false;
    teardownBusyRef.current = true;
    pendingTeardownReasonRef.current = null;
    try {
      const attemptLogout = async () => {
        try {
          const res = await fetch('/api/auth/logout', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: '{}',
          });
          return { ok: Boolean(res?.ok), status: res?.status || 0 };
        } catch {
          return { ok: false, status: 0 };
        }
      };

      let result = await attemptLogout();
      if (!result.ok) {
        await new Promise((resolve) => setTimeout(resolve, 250));
        result = await attemptLogout();
      }
      if (!result.ok) {
        if (pendingTeardownReasonRef.current) {
          const pendingReason = pendingTeardownReasonRef.current;
          await teardownLocalSession(deps, { reason: pendingReason });
          return true;
        }
        const msg = result.status === 429
          ? 'Sign-out is temporarily rate-limited. Please wait a moment and try again.'
          : 'Sign-out failed on the server. Your session may still be active — please retry.';
        deps?.showToast?.(msg);
        return false;
      }

      notifyCrossTabLogout();
      await teardownLocalSession(deps, { reason: 'logout' });
      return true;
    } finally {
      pendingTeardownReasonRef.current = null;
      teardownBusyRef.current = false;
    }
  }, [teardownLocalSession]);

  return {
    auth,
    setAuth,
    authError,
    setAuthError,
    authView,
    setAuthView,
    forceLanding,
    setForceLanding,
    skipConnect,
    setSkipConnect,
    showOnboarding,
    setShowOnboarding,
    onboardingCheckedRef,
    sessionEpochRef,
    registerSessionTeardown,
    performLogout,
  };
}

/**
 * Auto-opens the onboarding wizard once for brand-new users
 * with zero connected brokers and zero holdings.
 */
export function useOnboardingAutoOpen({ auth, portfolio, onboardingCheckedRef, setShowOnboarding }) {
  useEffect(() => {
    if (!auth.authenticated || !portfolio || onboardingCheckedRef.current) return;
    onboardingCheckedRef.current = true;
    const brokerList = Object.values(auth.user?.brokers || {});
    const hasBroker = brokerList.some((b) => b?.connected);
    const hasHoldings = (portfolio.holdings || []).length > 0;
    if (!auth.user?.settings?.onboardingCompleted && !hasBroker && !hasHoldings) {
      setShowOnboarding(true);
    }
  }, [auth.authenticated, auth.user?.brokers, auth.user?.settings?.onboardingCompleted, onboardingCheckedRef, portfolio, setShowOnboarding]);
}
