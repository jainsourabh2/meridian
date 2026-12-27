import * as store from '../../db.mjs';
import {
  ADMIN_PASSWORD_ENABLED,
  ADMIN_USERNAME,
  AGY_CSRF_TOKEN,
  AGY_LS_ADDRESS,
  GITHUB_ENABLED,
  GOOGLE_CLIENT_ID,
  GOOGLE_ENABLED,
  LINKEDIN_ENABLED,
  SESSION_COOKIE,
} from '../config.mjs';
import {
  adminPwVersion,
  checkRateLimit,
  getClientIp,
  getSessionUser,
  isAdminSession,
  issueSessionCookie,
  readBody,
  safeEqualStr,
  sanitizeSub,
  serializeCookie,
  verifyAdminPassword,
} from '../security.mjs';
import { publicUser, sanitizeAvatarUrl, verifyGoogleIdToken } from '../auth.mjs';
import { disconnectKiteSseClientsForUser } from '../utils/kiteTicker.mjs';

const SAFE_GOOGLE_AUTH_ERRS = new Set([
  'Missing credential',
  'Malformed Google ID token',
  'Could not decode Google ID token',
  'Unsupported Google ID token algorithm',
  'Unknown Google signing key',
  'Invalid Google ID token signature',
  'Invalid token issuer',
  'Token audience mismatch',
  'Google ID token expired',
  'Google ID token not yet valid',
  'Missing Google account identifier',
  'Google email address is not verified',
]);

export async function handleAuthRoutes(req, res, url, { origin, secure }) {
  if (req.method === 'GET' && url.pathname === '/api/auth/me') {
    const session = getSessionUser(req);
    const isAdmin = Boolean(session && isAdminSession(session));
    res.end(
      JSON.stringify({
        authenticated: Boolean(session),
        providers: {
          google: { enabled: GOOGLE_ENABLED, clientId: GOOGLE_CLIENT_ID },
          github: { enabled: GITHUB_ENABLED },
          linkedin: { enabled: LINKEDIN_ENABLED },
        },
        origin,
        autoFetch: isAdmin && Boolean(AGY_LS_ADDRESS && AGY_CSRF_TOKEN),
        isAdmin,
        adminPasswordEnabled: ADMIN_PASSWORD_ENABLED,
        user: session ? publicUser(session.profile) : null,
      })
    );
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/api/auth/google') {
    if (!checkRateLimit(`auth:${getClientIp(req)}`, 20)) {
      res.statusCode = 429;
      res.end(JSON.stringify({ ok: false, error: 'Too many sign-in attempts. Please wait a minute.' }));
      return true;
    }
    if (!GOOGLE_ENABLED) {
      res.statusCode = 503;
      res.end(JSON.stringify({ ok: false, error: 'Google sign-in is not enabled on this server.' }));
      return true;
    }
    const body = await readBody(req, 16 * 1024).catch(() => ({}));
    try {
      const info = await verifyGoogleIdToken(body.credential);
      const userKey = sanitizeSub(`google_${String(info.sub || '').trim()}`);
      if (!userKey) throw new Error('Missing Google account identifier');
      const profile = store.ensureUser(userKey, {
        provider: 'google',
        email: typeof info.email === 'string' ? info.email : '',
        name: info.name,
        picture: sanitizeAvatarUrl(info.picture),
      });
      res.setHeader('Set-Cookie', issueSessionCookie(userKey, secure));
      const isAdmin = isAdminSession({ sub: userKey, profile, isAdminFlag: false, pwv: '' });
      res.end(JSON.stringify({ ok: true, isAdmin, user: publicUser(profile) }));
    } catch (err) {
      const msg = SAFE_GOOGLE_AUTH_ERRS.has(err?.message) ? err.message : 'Invalid Google sign-in token';
      if (!SAFE_GOOGLE_AUTH_ERRS.has(err?.message)) console.error('[auth:google]', err?.message || err);
      res.statusCode = 401;
      res.end(JSON.stringify({ ok: false, error: msg }));
    }
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/api/auth/admin') {
    if (!checkRateLimit(`admin-auth:${getClientIp(req)}`, 10)) {
      res.statusCode = 429;
      res.end(JSON.stringify({ ok: false, error: 'Too many admin sign-in attempts. Please wait a minute.' }));
      return true;
    }
    if (!ADMIN_PASSWORD_ENABLED) {
      res.statusCode = 503;
      res.end(JSON.stringify({ ok: false, error: 'Admin password login is not enabled on this server.' }));
      return true;
    }
    const body = await readBody(req, 8 * 1024).catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      res.statusCode = 400;
      res.end(JSON.stringify({ ok: false, error: 'Invalid JSON body' }));
      return true;
    }
    const username = typeof body.username === 'string' ? body.username.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    // Evaluate both username and password without short-circuiting to prevent username timing oracle
    const userOk = safeEqualStr(username.toLowerCase(), ADMIN_USERNAME.toLowerCase());
    const passOk = verifyAdminPassword(password || 'meridian-dummy-timing-pad');
    if (!userOk || !passOk || !password) {
      res.statusCode = 401;
      res.end(JSON.stringify({ ok: false, error: 'Invalid admin credentials.' }));
      return true;
    }
    const profile = store.ensureUser('admin_local', {
      provider: 'admin',
      email: ADMIN_USERNAME,
      name: 'Administrator',
      picture: '',
    });
    store.updateUserProfile('admin_local', { settings: { ...(profile.settings || {}), onboardingCompleted: true } });
    const fresh = store.readUserProfile('admin_local');
    res.setHeader('Set-Cookie', issueSessionCookie('admin_local', secure, { isAdmin: true, pwv: adminPwVersion() }));
    res.end(JSON.stringify({ ok: true, isAdmin: true, user: publicUser(fresh) }));
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/api/auth/logout') {
    const cur = getSessionUser(req);
    if (cur?.sub) {
      // Rate-limit authenticated revocation BEFORE clearing cookie so a 429 retry still carries the cookie to revoke server-side sessions
      if (!checkRateLimit(`logout:${cur.sub}`, 20)) {
        res.statusCode = 429;
        res.end(JSON.stringify({ ok: false, error: 'Too many logout requests. Please wait a minute.' }));
        return true;
      }
      store.revokeUserSessions(cur.sub, Math.max(Date.now(), cur.iat || 0));
      disconnectKiteSseClientsForUser(cur.sub, 'Signed out.');
    }
    res.setHeader('Set-Cookie', serializeCookie(SESSION_COOKIE, '', { maxAge: 0, secure }));
    res.end(JSON.stringify({ ok: true }));
    return true;
  }

  return false;
}
