const CACHE = 'meridian-v11';
// All /api/* endpoints in Meridian require an authenticated session — never cache authenticated API payloads offline.
const SAFE_GET_APIS = [];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(['/', '/index.html', '/favicon.svg'])).catch(() => {}));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
  );
  self.clients.claim();
});

self.addEventListener('message', (e) => {
  if (e.data === 'CLEAR_CACHE') {
    e.waitUntil(caches.delete(CACHE));
  }
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  const pLower = url.pathname.toLowerCase();

  // Never cache private per-user, auth, admin, backup, wealth, analytics, labs, or expiring share endpoints
  if (
    pLower.startsWith('/auth/') ||
    pLower.startsWith('/api/auth/') ||
    pLower.startsWith('/api/admin/') ||
    pLower.startsWith('/api/backup/') ||
    pLower.startsWith('/api/wealth/') ||
    pLower.startsWith('/api/analytics/') ||
    pLower.startsWith('/api/labs/') ||
    pLower.startsWith('/api/market/intraday') ||
    pLower.startsWith('/api/market/option-chain') ||
    pLower.startsWith('/api/kite/') ||
    pLower === '/api/portfolio' ||
    pLower === '/api/watchlist' ||
    pLower === '/api/losers' ||
    pLower === '/api/state' ||
    pLower === '/api/profile' ||
    pLower === '/api/brokers' ||
    pLower === '/api/share' ||
    pLower.startsWith('/share/')
  ) {
    return;
  }

  // Network-first with offline cache fallback for explicitly unauthenticated public endpoints only (currently empty)
  if (SAFE_GET_APIS.includes(url.pathname)) {
    e.respondWith(
      fetch(req)
        .then((res) => {
          const ct = (res.headers.get('content-type') || '').toLowerCase();
          if (res.ok && !res.redirected && res.type === 'basic' && ct.includes('application/json')) {
            const copy = res.clone();
            e.waitUntil(caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {}));
          } else if (res.status === 401 || res.status === 403) {
            e.waitUntil(caches.delete(CACHE).catch(() => {}));
          }
          return res;
        })
        .catch(() =>
          caches.match(req).then(
            (cached) =>
              cached ||
              new Response(JSON.stringify({ ok: false, error: 'Offline' }), {
                status: 503,
                headers: { 'Content-Type': 'application/json' },
              })
          )
        )
    );
    return;
  }

  // Network-first with offline app-shell fallback for SPA navigation requests (excluding /share/* & /api/*)
  if (req.mode === 'navigate' && !pLower.startsWith('/api/')) {
    e.respondWith(
      fetch(req)
        .then((res) => {
          const ct = (res.headers.get('content-type') || '').toLowerCase();
          if (res.ok && !res.redirected && res.type === 'basic' && ct.includes('text/html') && (url.pathname === '/' || url.pathname === '/index.html')) {
            const copy = res.clone();
            e.waitUntil(caches.open(CACHE).then((c) => c.put('/index.html', copy)).catch(() => {}));
          }
          return res;
        })
        .catch(() =>
          caches.match('/index.html').then(
            (cached) => cached || caches.match('/').then((rootCached) => rootCached || new Response('Offline', { status: 503, headers: { 'Content-Type': 'text/plain' } }))
          )
        )
    );
    return;
  }

  // Cache-first for hashed static assets & precached favicon
  if (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/logos/') || url.pathname === '/favicon.svg') {
    e.respondWith(
      caches.match(req).then((cached) =>
        cached ||
        fetch(req)
          .then((res) => {
            const ct = (res.headers.get('content-type') || '').toLowerCase();
            if (res.ok && !res.redirected && res.type === 'basic' && !ct.includes('text/html')) {
              const copy = res.clone();
              e.waitUntil(caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {}));
            }
            return res;
          })
          .catch(() => new Response('', { status: 503 }))
      )
    );
  }
});
