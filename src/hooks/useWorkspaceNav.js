import { useCallback, useEffect, useRef, useState } from 'react';
import { hasActiveEscapeLayer } from './useEscapeKey';

/**
 * Isolated topbar dropdown/account menu state owned by AppHeader so hovering
 * navigation menus or toggling the account menu never re-renders WorkspaceApp or active tabs.
 */
function supportsDesktopHover() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return true;
  return window.matchMedia('(hover: hover) and (pointer: fine)').matches;
}

export function useHeaderMenus() {
  const [openMenu, setOpenMenuRaw] = useState(null);
  const openMenuRef = useRef(null);
  const setOpenMenu = useCallback((nextOrFn) => {
    const next = typeof nextOrFn === 'function' ? nextOrFn(openMenuRef.current) : nextOrFn;
    openMenuRef.current = next;
    setOpenMenuRaw(next);
  }, []);
  const [accountOpen, setAccountOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const navRef = useRef(null);
  const accountRef = useRef(null);
  const closeMenuTimer = useRef(null);
  const hoverOpenedRef = useRef({ id: null, ts: 0 });

  const clearCloseTimer = useCallback(() => {
    if (closeMenuTimer.current) {
      clearTimeout(closeMenuTimer.current);
      closeMenuTimer.current = null;
    }
  }, []);

  useEffect(() => {
    const onDocClick = (e) => {
      if (navRef.current && !navRef.current.contains(e.target)) setOpenMenu(null);
      if (accountRef.current && !accountRef.current.contains(e.target)) setAccountOpen(false);
    };
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        if (e.defaultPrevented || hasActiveEscapeLayer()) return;
        setOpenMenu((prev) => (prev ? null : prev));
        setAccountOpen((prev) => (prev ? false : prev));
        setMobileNavOpen((prev) => (prev ? false : prev));
      }
    };
    const onResize = () => {
      if (typeof window !== 'undefined' && window.innerWidth > 680) {
        setMobileNavOpen((prev) => (prev ? false : prev));
      }
    };
    document.addEventListener('pointerdown', onDocClick);
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('pointerdown', onDocClick);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', onResize);
      clearCloseTimer();
    };
  }, [clearCloseTimer]);

  const setOpenMenuSafe = useCallback((next) => {
    clearCloseTimer();
    setOpenMenu(next);
  }, [clearCloseTimer]);

  const handleMenuEnter = useCallback((id) => {
    if (!supportsDesktopHover()) return;
    clearCloseTimer();
    if (openMenuRef.current !== id) {
      hoverOpenedRef.current = { id, ts: Date.now() };
    }
    setOpenMenu(id);
  }, [clearCloseTimer, setOpenMenu]);

  const handleMenuToggle = useCallback((id) => {
    clearCloseTimer();
    if (openMenuRef.current === id) {
      if (hoverOpenedRef.current.id === id && Date.now() - hoverOpenedRef.current.ts < 500) {
        hoverOpenedRef.current = { id: null, ts: 0 };
        setOpenMenu(id);
        return;
      }
      setOpenMenu(null);
      return;
    }
    hoverOpenedRef.current = { id: null, ts: 0 };
    setOpenMenu(id);
  }, [clearCloseTimer, setOpenMenu]);

  const handleMenuLeave = useCallback(() => {
    if (!supportsDesktopHover()) return;
    clearCloseTimer();
    closeMenuTimer.current = setTimeout(() => {
      hoverOpenedRef.current = { id: null, ts: 0 };
      setOpenMenu(null);
    }, 130);
  }, [clearCloseTimer, setOpenMenu]);

  const closeAllMenus = useCallback(() => {
    clearCloseTimer();
    hoverOpenedRef.current = { id: null, ts: 0 };
    setOpenMenu(null);
    setAccountOpen(false);
    setMobileNavOpen(false);
  }, [clearCloseTimer, setOpenMenu]);

  return {
    openMenu,
    setOpenMenu: setOpenMenuSafe,
    accountOpen,
    setAccountOpen,
    mobileNavOpen,
    setMobileNavOpen,
    navRef,
    accountRef,
    handleMenuEnter,
    handleMenuToggle,
    handleMenuLeave,
    closeAllMenus,
  };
}

/**
 * Manages workspace tab navigation, sub-tab deep-links,
 * and cross-tab jump triggers (signal, sector, compare).
 */
export function useWorkspaceNav() {
  const [tab, setTab] = useState(() => (window.location.pathname === '/admin' ? 'admin' : 'overview'));
  const [signalJump, setSignalJump] = useState(null);
  const [sectorJump, setSectorJump] = useState('');
  const [compareJump, setCompareJump] = useState(null);
  const [subTabJump, setSubTabJump] = useState(null);
  const [activeSubTab, setActiveSubTab] = useState(null);
  const subTabSeqRef = useRef(0);
  const compareSeqRef = useRef(0);

  const selectTab = useCallback((nextTab, nextSubTab = null) => {
    setSignalJump(null);
    setSectorJump('');
    setTab(nextTab);
    if (nextSubTab) {
      subTabSeqRef.current += 1;
      setSubTabJump({ tab: nextTab, subTab: nextSubTab, seq: subTabSeqRef.current });
      setActiveSubTab({ tab: nextTab, subTab: nextSubTab });
    } else {
      setSubTabJump(null);
      setActiveSubTab((prev) => (prev && prev.tab === nextTab ? prev : null));
    }
  }, []);

  const handleActiveSubTabChange = useCallback((ownerTab, nextSubTab) => {
    setActiveSubTab({ tab: ownerTab, subTab: nextSubTab });
  }, []);

  const handleFilterSignal = useCallback((sig) => {
    setSignalJump(sig);
    setTab('fundamentals');
  }, []);

  const handleOpenSector = useCallback((sector, onClearSelection) => {
    setSectorJump(sector || '');
    onClearSelection?.();
    setTab('sectors');
  }, []);

  const handleCompareSyms = useCallback((syms, onClearSelection) => {
    if (!Array.isArray(syms) || syms.length === 0) return;
    const cleaned = [...new Set(syms.filter((s) => typeof s === 'string' && s.trim()))].slice(0, 5);
    if (!cleaned.length) return;
    compareSeqRef.current += 1;
    setCompareJump({ syms: cleaned, seq: compareSeqRef.current });
    onClearSelection?.();
    setTab('compare');
  }, []);

  const resetNavState = useCallback(() => {
    setSignalJump(null);
    setSectorJump('');
    setCompareJump(null);
    setSubTabJump(null);
    setActiveSubTab(null);
    setTab('overview');
  }, []);

  return {
    tab,
    setTab,
    signalJump,
    sectorJump,
    compareJump,
    subTabJump,
    activeSubTab,
    selectTab,
    handleActiveSubTabChange,
    handleFilterSignal,
    handleOpenSector,
    handleCompareSyms,
    resetNavState,
  };
}
