import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';

const BASE = (process.env.EVAL_BASE_URL || 'http://127.0.0.1:5179').replace(/\/+$/, '');
const REQUIRE = process.env.EVAL_REQUIRE_SERVER === '1';

async function isUp() {
  try {
    const r = await fetch(`${BASE}/api/auth/me`, { signal: AbortSignal.timeout(2000) });
    return r.ok;
  } catch {
    return false;
  }
}

const serverReachable = await isUp();

describe(`Live HTTP API smoke tests (${BASE})`, { skip: !serverReachable && !REQUIRE ? 'Server not running (set EVAL_REQUIRE_SERVER=1 to enforce)' : false }, () => {
  it('serves SPA routes with baseline security headers', async () => {
    for (const p of ['/', '/welcome']) {
      const r = await fetch(`${BASE}${p}`);
      assert.equal(r.status, 200, `Expected 200 for ${p}`);
      assert.equal(r.headers.get('x-frame-options'), 'DENY');
      assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(r.headers.get('cross-origin-resource-policy'), 'same-origin');
      assert.equal(r.headers.get('x-permitted-cross-domain-policies'), 'none');
      assert.ok(r.headers.get('content-security-policy')?.includes("default-src 'self'"));
      assert.ok(r.headers.get('content-security-policy')?.includes("object-src 'none'"));
    }

    const postStatic = await fetch(`${BASE}/`, { method: 'POST' });
    assert.equal(postStatic.status, 405, 'Static SPA route must reject non-GET/HEAD with 405');
    assert.equal(postStatic.headers.get('allow'), 'GET, HEAD');
  });

  it('hardens /share/* HTML and public /api/share against caching, indexing, and referrer leaks', async () => {
    for (const sp of ['/share/invalid', '/SHARE/invalid', '/%73hare/invalid']) {
      const html = await fetch(`${BASE}${sp}`);
      assert.equal(html.status, 200, `Expected 200 for ${sp}`);
      assert.equal(html.headers.get('referrer-policy'), 'no-referrer', `Expected no-referrer for ${sp}`);
      assert.equal(html.headers.get('cache-control'), 'no-store', `Expected no-store for ${sp}`);
      assert.equal(html.headers.get('x-robots-tag'), 'noindex, nofollow', `Expected noindex for ${sp}`);
      assert.equal(html.headers.get('etag'), null, `Expected no ETag on no-store ${sp}`);
    }

    const api = await fetch(`${BASE}/api/share?token=invalid`);
    assert.equal(api.status, 404);
    assert.equal(api.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(api.headers.get('cache-control'), 'no-store');
    assert.equal(api.headers.get('x-robots-tag'), 'noindex, nofollow');
  });

  it('returns public auth status when signed out', async () => {
    const r = await fetch(`${BASE}/api/auth/me`);
    assert.equal(r.status, 200);
    const j = await r.json();
    assert.equal(j.authenticated, false);
    assert.equal(j.user, null);
  });

  it('returns 401 on all protected endpoints when unauthenticated', async () => {
    const gets = [
      '/api/portfolio', '/api/losers', '/api/state', '/api/brokers',
      '/api/analytics/alerts', '/api/analytics/earnings', '/api/analytics/assets',
      '/api/analytics/tax-lots', '/api/analytics/journal', '/api/analytics/saved-views',
      '/api/analytics/targets', '/api/analytics/snapshots', '/api/analytics/risk',
      '/api/analytics/trailing-stops', '/api/analytics/overlap',
      '/api/wealth/trades', '/api/wealth/cashflows', '/api/wealth/goals',
      '/api/wealth/sips', '/api/wealth/family', '/api/wealth/news',
      '/api/wealth/deals', '/api/wealth/channels', '/api/wealth/shares',
      '/api/indices', '/api/indices/stock?sym=RELIANCE',
      '/api/indices/xray', '/api/indices/scanner', '/api/indices/upgrades', '/api/indices/rotation',
      '/api/indices/us?index=NASDAQ100', '/api/indices/us/stock?sym=NVDA',
      '/api/market/indicators/status',
      '/api/market/intraday',
      '/api/market/intraday/post-day-analysis',
      '/api/market/intraday/stock?sym=RELIANCE',
      '/api/market/intraday/tradebook',
      '/api/ipos/videos/status',
      '/api/admin/users', '/api/admin/api-metrics',
    ];
    for (const ep of gets) {
      const r = await fetch(`${BASE}${ep}`);
      assert.equal(r.status, 401, `Expected 401 for GET ${ep}, got ${r.status}`);
    }
    for (const [method, ep] of [
      ['PUT', '/api/profile'],
      ['PUT', '/api/state'],
      ['POST', '/api/backup/export'],
      ['POST', '/api/indices/refresh'],
      ['POST', '/api/indices/us/refresh'],
      ['POST', '/api/market/indicators/refresh'],
      ['POST', '/api/market/intraday/refresh'],
      ['POST', '/api/market/intraday/tradebook/clear'],
      ['POST', '/api/ipos/videos/scan'],
      ['POST', '/api/indices/backtest'],
      ['POST', '/api/analytics/trailing-stops'],
      ['POST', '/api/wealth/import-tradebook'],
    ]) {
      const r = await fetch(`${BASE}${ep}`, { method, headers: { 'Content-Type': 'application/json' }, body: '{}' });
      assert.equal(r.status, 401, `Expected 401 for ${method} ${ep}, got ${r.status}`);
    }
  });

  it('enforces CSRF Origin, Sec-Fetch-Site, and JSON Content-Type', async () => {
    const xOrig = await fetch(`${BASE}/api/wealth/goals`, {
      method: 'POST',
      headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(xOrig.status, 403);

    const xSite = await fetch(`${BASE}/api/wealth/goals`, {
      method: 'POST',
      headers: { 'Sec-Fetch-Site': 'cross-site', 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(xSite.status, 403);

    const badCt = await fetch(`${BASE}/api/wealth/goals`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: 'hello',
    });
    assert.equal(badCt.status, 415);

    const forgedCt = await fetch(`${BASE}/api/wealth/goals`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/jsonx' },
      body: '{}',
    });
    assert.equal(forgedCt.status, 415, 'Media type application/jsonx must be rejected with 415');

    const noCt = await fetch(`${BASE}/api/wealth/goals`, {
      method: 'POST',
      body: '{}',
    });
    assert.equal(noCt.status, 415);

    const badRef = await fetch(`${BASE}/api/wealth/goals`, {
      method: 'POST',
      headers: { Referer: 'https://evil.example/csrf', 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(badRef.status, 403);

    // Non-object JSON (null / array) must never trigger HTTP 500
    for (const ep of ['/api/auth/google', '/api/auth/admin']) {
      for (const rawBody of ['null', '[]']) {
        const r = await fetch(`${BASE}${ep}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: rawBody,
        });
        assert.ok(r.status !== 500 && [400, 401, 429, 503].includes(r.status), `Expected 400/401/503 (never 500) for POST ${ep} with ${rawBody}, got ${r.status}`);
      }
    }
  });

  it('handles HEAD / cleanly and returns 400 without crashing on malformed request URLs', async () => {
    const head = await fetch(`${BASE}/`, { method: 'HEAD' });
    assert.equal(head.status, 200);

    // Send raw malformed and protocol-relative request targets; both must return HTTP 400
    const u = new URL(BASE);
    const sendRaw = (target) => new Promise((resolve, reject) => {
      const sock = net.createConnection({ host: u.hostname, port: Number(u.port) }, () => {
        sock.write(`GET ${target} HTTP/1.1\r\nHost: ${u.host}\r\nConnection: close\r\n\r\n`);
      });
      let data = '';
      sock.setTimeout(3000, () => { sock.destroy(); reject(new Error('timeout')); });
      sock.on('data', (c) => { data += c.toString('utf8'); });
      sock.on('end', () => resolve(data.split('\r\n')[0] || ''));
      sock.on('error', reject);
    });
    for (const badTarget of ['//[::1', '//evil.example/api/auth/me']) {
      const statusLine = await sendRaw(badTarget);
      assert.ok(statusLine.includes('400'), `Expected HTTP 400 for ${badTarget}, got: ${statusLine}`);
    }

    // Verify server is still healthy afterward and new labs endpoints require auth
    const after = await fetch(`${BASE}/api/auth/me`);
    assert.equal(after.status, 200);
    for (const ep of ['/api/market/fx', '/api/market/global-cues', '/api/market/option-chain', '/api/indices/breadth', '/api/labs/paper', '/api/labs/filings', '/api/wealth/scheduler', '/api/wealth/amfi/search?q=parag']) {
      const r = await fetch(`${BASE}${ep}`);
      assert.equal(r.status, 401, `Expected 401 for unauthenticated ${ep}, got ${r.status}`);
    }
    for (const ep of [
      '/api/market/fx/refresh',
      '/api/market/global-cues/refresh',
      '/api/market/global-cues/send-whatsapp',
      '/api/market/option-chain/refresh',
      '/api/indices/screener',
      '/api/analytics/tax-lots/adjust-action',
      '/api/labs/paper',
      '/api/labs/paper/order',
      '/api/labs/paper/close',
      '/api/labs/paper/checkin',
      '/api/labs/filings',
      '/api/wealth/scheduler',
      '/api/wealth/scheduler/run',
      '/api/wealth/amfi/sync',
      '/api/wealth/cas/import',
    ]) {
      const r = await fetch(`${BASE}${ep}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      assert.equal(r.status, 401, `Expected 401 for unauthenticated POST ${ep}, got ${r.status}`);
    }
  });

  it('serves compressed immutable hashed assets with ETag/304 and no-cache HTML shell', async () => {
    const htmlRes = await fetch(`${BASE}/`);
    assert.equal(htmlRes.status, 200);
    assert.equal(htmlRes.headers.get('cache-control'), 'no-cache');
    const html = await htmlRes.text();
    const assetMatch = html.match(/\/assets\/index-[A-Za-z0-9_-]+\.js/);
    assert.ok(assetMatch, 'Expected hashed /assets/index-*.js script tag in index.html');
    const assetUrl = `${BASE}${assetMatch[0]}`;

    const a1 = await fetch(assetUrl, { headers: { 'Accept-Encoding': 'br, gzip' } });
    assert.equal(a1.status, 200);
    assert.equal(a1.headers.get('cache-control'), 'public, max-age=31536000, immutable');
    const etag = a1.headers.get('etag');
    assert.ok(etag, 'Expected ETag header on static JS asset');
    const enc = a1.headers.get('content-encoding');
    assert.ok(enc === 'br' || enc === 'gzip', `Expected br/gzip Content-Encoding on static JS asset, got ${enc}`);
    assert.ok(a1.headers.get('vary')?.toLowerCase().includes('accept-encoding'));

    const a304 = await fetch(assetUrl, { headers: { 'If-None-Match': etag } });
    assert.equal(a304.status, 304, 'Expected 304 Not Modified for matching ETag');

    // Static SVGs must carry restrictive sandbox CSP
    const svgRes = await fetch(`${BASE}/favicon.svg`);
    assert.equal(svgRes.status, 200);
    const svgCsp = svgRes.headers.get('content-security-policy') || '';
    assert.ok(svgCsp.includes("default-src 'none'") && svgCsp.includes('sandbox'), `Expected sandbox CSP on /favicon.svg, got: ${svgCsp}`);

    // /share/* must never emit an ETag header alongside Cache-Control: no-store
    const shareRes = await fetch(`${BASE}/share/invalid`);
    assert.equal(shareRes.headers.get('etag'), null, 'Expected no ETag on no-store /share/* response');

    // Sensitive /api/auth/* responses must skip gzip compression (BREACH defense-in-depth)
    const authRes = await fetch(`${BASE}/api/auth/me`, { headers: { 'Accept-Encoding': 'gzip' } });
    assert.equal(authRes.headers.get('content-encoding'), null, 'Expected /api/auth/me to skip gzip compression');
  });

  it('enforces M3 logout cookie clearing, H1 admin_local cookie rejection, and L2/L11 auth gates', async () => {
    // M3: POST /api/auth/logout clears session cookie unconditionally with Max-Age=0 and is never IP-blocked
    for (let i = 0; i < 3; i += 1) {
      const lo = await fetch(`${BASE}/api/auth/logout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      assert.equal(lo.status, 200, 'POST /api/auth/logout must succeed cleanly without unauthenticated IP rate-limit block');
      const sc = lo.headers.get('set-cookie') || '';
      assert.ok(sc.includes('kitedesk_session=') && sc.includes('Max-Age=0'), `Expected clearing Set-Cookie on logout, got: ${sc}`);
    }

    // H1: forged / invalid admin_local cookie must be rejected across /api/auth/me and protected routes
    const fakePayload = Buffer.from(JSON.stringify({ sub: 'admin_local', isAdmin: true, pwv: '0000000000000000', exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url');
    const fakeCookie = `kitedesk_session=${fakePayload}.invalid_sig`;
    const meForged = await fetch(`${BASE}/api/auth/me`, { headers: { Cookie: fakeCookie } });
    assert.equal(meForged.status, 200);
    const meJson = await meForged.json();
    assert.equal(meJson.authenticated, false);
    assert.equal(meJson.isAdmin, false);
    const portForged = await fetch(`${BASE}/api/portfolio`, { headers: { Cookie: fakeCookie } });
    assert.equal(portForged.status, 401);

    // L2 & L11: GET /api/ipos and POST /api/brokers/disconnect require authentication
    assert.equal((await fetch(`${BASE}/api/ipos`)).status, 401);
    const discUnauth = await fetch(`${BASE}/api/brokers/disconnect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ broker: 'unknown_broker' }),
    });
    assert.equal(discUnauth.status, 401);
  });
});
