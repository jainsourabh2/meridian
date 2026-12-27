import { useEffect, useRef } from 'react';

// Global LIFO stack so pressing Escape closes only the topmost open modal/drawer.
const escapeStack = [];

function dispatchTopEscape(e) {
  if (e.key !== 'Escape' || e.defaultPrevented || escapeStack.length === 0) return;
  const top = escapeStack[escapeStack.length - 1];
  if (!top) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  if (top.enabledRef.current) {
    top.cbRef.current?.();
  }
}

let listenerAttached = false;
function syncListener() {
  if (typeof window === 'undefined') return;
  if (escapeStack.length > 0 && !listenerAttached) {
    window.addEventListener('keydown', dispatchTopEscape);
    listenerAttached = true;
  } else if (escapeStack.length === 0 && listenerAttached) {
    window.removeEventListener('keydown', dispatchTopEscape);
    listenerAttached = false;
  }
}

export function hasActiveEscapeLayer() {
  return escapeStack.length > 0;
}

export function hasTrappedEscapeLayer() {
  return escapeStack.some((entry) => !entry.enabledRef.current);
}

export function useEscapeKey(onEscape, enabled = true, { trapWhenDisabled = false } = {}) {
  const cbRef = useRef(onEscape);
  const enabledRef = useRef(Boolean(enabled));
  cbRef.current = onEscape;
  enabledRef.current = Boolean(enabled);

  const active = Boolean(enabled || trapWhenDisabled);
  useEffect(() => {
    if (!active) return undefined;
    const entry = { cbRef, enabledRef };
    escapeStack.push(entry);
    syncListener();
    return () => {
      const idx = escapeStack.lastIndexOf(entry);
      if (idx >= 0) escapeStack.splice(idx, 1);
      syncListener();
    };
  }, [active]);
}
