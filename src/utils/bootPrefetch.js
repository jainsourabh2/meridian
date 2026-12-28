// Kick off /api/auth/me immediately during module evaluation (before React mounts)
// so the auth RTT overlaps with bundle parsing and root creation.
// Strictly read-only, single-use, and bypassed on public /share/* routes.

let bootAuthPromise = null;

export function startBootAuthPrefetch() {
  if (bootAuthPromise || typeof window === 'undefined' || typeof fetch !== 'function') return;
  try {
    if (window.location.pathname.toLowerCase().startsWith('/share/')) return;
    bootAuthPromise = fetch('/api/auth/me').then(async (r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json();
    });
    // Suppress unhandled rejection if unmounted before consumption
    bootAuthPromise.catch(() => {});
  } catch {
    bootAuthPromise = null;
  }
}

export function consumeBootAuthPromise() {
  const p = bootAuthPromise;
  bootAuthPromise = null;
  return p;
}
