import crypto from 'node:crypto';
import * as store from '../db.mjs';
import {
  GITHUB_CLIENT_ID,
  GITHUB_CLIENT_SECRET,
  GITHUB_ENABLED,
  GOOGLE_CLIENT_ID,
  LINKEDIN_CLIENT_ID,
  LINKEDIN_CLIENT_SECRET,
  LINKEDIN_ENABLED,
  OAUTH_COOKIE,
  OAUTH_TTL_SEC,
} from './config.mjs';
import {
  b64url,
  checkRateLimit,
  fetchWithTimeout,
  getClientIp,
  getSessionUser,
  isAdminSession,
  issueSessionCookie,
  parseCookies,
  safeEqualStr,
  sanitizeSub,
  serializeCookie,
  signToken,
  verifyToken,
} from './security.mjs';
import { exchangeKiteRequestToken, getKiteStatus } from './utils/kiteConnect.mjs';

let jwksCache = { keys: [], expiresAt: 0, lastFetchedAt: 0 };

function sanitizeAvatarUrl(raw) {
  if (typeof raw !== 'string') return '';
  const s = raw.trim();
  if (!s || s.length > 512 || /\s/.test(s)) return '';
  try {
    const u = new URL(s);
    return u.protocol === 'https:' && !u.username && !u.password ? u.toString() : '';
  } catch {
    return '';
  }
}

let inflightJwksPromise = null;

async function getGoogleJwks(forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && jwksCache.keys.length && now < jwksCache.expiresAt) {
    return jwksCache.keys;
  }
  // Enforce 15s cooldown on forced JWKS refreshes to prevent upstream fetch amplification via invalid kids
  if (forceRefresh && jwksCache.keys.length && now - jwksCache.lastFetchedAt < 15_000) {
    return jwksCache.keys;
  }
  if (inflightJwksPromise) return inflightJwksPromise;
  inflightJwksPromise = (async () => {
    const resp = await fetchWithTimeout('https://www.googleapis.com/oauth2/v3/certs', { redirect: 'error' }, 10_000);
    if (!resp.ok) throw new Error(`Failed to fetch Google signing keys (HTTP ${resp.status})`);
    const cc = resp.headers.get('cache-control') || '';
    const m = cc.match(/max-age=(\d+)/i);
    const ttlMs = (m ? Math.max(60, Math.min(86400, Number(m[1]))) : 3600) * 1000;
    const data = await resp.json().catch(() => null);
    const nextKeys = data && Array.isArray(data.keys) ? data.keys : [];
    if (nextKeys.length > 0) {
      jwksCache = { keys: nextKeys, expiresAt: Date.now() + ttlMs, lastFetchedAt: Date.now() };
    } else if (!jwksCache.keys.length) {
      jwksCache = { keys: [], expiresAt: Date.now() + 60_000, lastFetchedAt: Date.now() };
    }
    return jwksCache.keys;
  })().finally(() => {
    inflightJwksPromise = null;
  });
  return inflightJwksPromise;
}

async function verifyGoogleIdToken(idToken) {
  if (!idToken || typeof idToken !== 'string' || idToken.length > 8192) throw new Error('Missing credential');
  const parts = idToken.split('.');
  if (parts.length !== 3) throw new Error('Malformed Google ID token');
  const [headerB64, payloadB64, sigB64] = parts;
  let header;
  let payload;
  try {
    header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf-8'), store.safeJsonReviver);
    payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf-8'), store.safeJsonReviver);
  } catch {
    throw new Error('Could not decode Google ID token');
  }
  if (
    !header || typeof header !== 'object' || Array.isArray(header)
    || !payload || typeof payload !== 'object' || Array.isArray(payload)
    || header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid
  ) {
    throw new Error('Unsupported Google ID token algorithm');
  }

  const matchJwk = (list) => list.find(
    (k) => k && k.kid === header.kid && k.kty === 'RSA' && (!k.use || k.use === 'sig') && (!k.alg || k.alg === 'RS256')
  );
  let keys = await getGoogleJwks(false);
  let jwk = matchJwk(keys);
  if (!jwk) {
    keys = await getGoogleJwks(true);
    jwk = matchJwk(keys);
  }
  if (!jwk) throw new Error('Unknown Google signing key');

  const publicKey = crypto.createPublicKey({ key: jwk, format: 'jwk' });
  const sigBuf = Buffer.from(sigB64, 'base64url');
  const dataBuf = Buffer.from(`${headerB64}.${payloadB64}`, 'utf-8');
  const validSig = crypto.verify('RSA-SHA256', dataBuf, publicKey, sigBuf);
  if (!validSig) throw new Error('Invalid Google ID token signature');

  const now = Math.floor(Date.now() / 1000);
  if (payload.iss !== 'https://accounts.google.com' && payload.iss !== 'accounts.google.com') {
    throw new Error('Invalid token issuer');
  }
  if (payload.aud !== GOOGLE_CLIENT_ID) {
    throw new Error('Token audience mismatch');
  }
  const exp = typeof payload.exp === 'number' ? payload.exp : NaN;
  if (!Number.isFinite(exp) || now > exp + 60) {
    throw new Error('Google ID token expired');
  }
  if (payload.nbf !== undefined) {
    const nbf = typeof payload.nbf === 'number' ? payload.nbf : NaN;
    if (!Number.isFinite(nbf) || now + 60 < nbf) {
      throw new Error('Google ID token not yet valid');
    }
  }
  if (!payload.sub || !sanitizeSub(`google_${String(payload.sub).trim()}`)) {
    throw new Error('Missing Google account identifier');
  }
  if (payload.email_verified !== true) {
    throw new Error('Google email address is not verified');
  }
  return payload;
}

function redirect(res, location, cookies = []) {
  res.statusCode = 302;
  res.setHeader('Cache-Control', 'no-store');
  if (cookies.length) res.setHeader('Set-Cookie', cookies);
  res.setHeader('Location', location);
  res.end();
}

function publicUser(profile) {
  if (!profile || typeof profile !== 'object') return null;
  const brokers = profile.brokers && typeof profile.brokers === 'object' ? { ...profile.brokers } : {};
  if (!brokers.zerodha && profile.zerodha) {
    brokers.zerodha = { ...profile.zerodha, label: 'Zerodha Kite' };
  }
  return {
    sub: profile.sub,
    provider: profile.provider || 'email',
    email: profile.email,
    name: profile.name,
    picture: profile.picture,
    createdAt: profile.createdAt || null,
    lastLoginAt: profile.lastLoginAt || null,
    settings: profile.settings || store.DEFAULT_USER_SETTINGS,
    zerodha: profile.zerodha,
    brokers,
  };
}


async function handleOAuthRoutes(req, res, url, { origin, secure }) {
    const ip = getClientIp(req);
    // --- GitHub OAuth 2.0 browser routes ---
    if (req.method === 'GET' && url.pathname === '/auth/github') {
      if (!checkRateLimit(`oauth:${ip}`, 30)) {
        redirect(res, '/?auth_error=' + encodeURIComponent('Too many sign-in attempts. Please wait a minute.'));
        return true;
      }
      if (!GITHUB_ENABLED) {
        redirect(res, '/?auth_error=' + encodeURIComponent('GitHub login is not configured'));
        return true;
      }
      const state = b64url(crypto.randomBytes(24));
      const codeVerifier = b64url(crypto.randomBytes(32));
      const codeChallenge = b64url(crypto.createHash('sha256').update(codeVerifier).digest());
      const redirectUri = `${origin}/auth/github/callback`;
      const oauthToken = signToken({
        typ: 'oauth',
        provider: 'github',
        state,
        redirectUri,
        codeVerifier,
        exp: Math.floor(Date.now() / 1000) + OAUTH_TTL_SEC,
      });
      const params = new URLSearchParams({
        client_id: GITHUB_CLIENT_ID,
        redirect_uri: redirectUri,
        scope: 'read:user user:email',
        state,
        code_challenge: codeChallenge,
        code_challenge_method: 'S256',
      });
      redirect(res, `https://github.com/login/oauth/authorize?${params.toString()}`, [
        serializeCookie(OAUTH_COOKIE, oauthToken, { maxAge: OAUTH_TTL_SEC, secure }),
      ]);
      return true;
    }

    if (req.method === 'GET' && url.pathname === '/auth/github/callback') {
      const clearOauth = serializeCookie(OAUTH_COOKIE, '', { maxAge: 0, secure });
      if (!checkRateLimit(`oauth:${ip}`, 30)) {
        redirect(res, '/?auth_error=' + encodeURIComponent('Too many sign-in attempts. Please wait a minute.'), [clearOauth]);
        return true;
      }
      if (!GITHUB_ENABLED) {
        redirect(res, '/?auth_error=' + encodeURIComponent('GitHub login is not configured'), [clearOauth]);
        return true;
      }
      const oauthErr = url.searchParams.get('error');
      if (oauthErr) {
        redirect(res, '/?auth_error=' + encodeURIComponent('GitHub sign-in was cancelled or denied.'), [clearOauth]);
        return true;
      }
      const code = url.searchParams.get('code') || '';
      const state = url.searchParams.get('state') || '';
      const saved = verifyToken(parseCookies(req)[OAUTH_COOKIE]);
      if (!saved || saved.typ !== 'oauth' || saved.provider !== 'github' || !state || !safeEqualStr(saved.state, state) || !code) {
        redirect(res, '/?auth_error=' + encodeURIComponent('Invalid or expired GitHub sign-in state. Please try again.'), [clearOauth]);
        return true;
      }
      try {
        const tokenResp = await fetchWithTimeout('https://github.com/login/oauth/access_token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            client_id: GITHUB_CLIENT_ID,
            client_secret: GITHUB_CLIENT_SECRET,
            code,
            redirect_uri: saved.redirectUri,
            ...(typeof saved.codeVerifier === 'string' && saved.codeVerifier ? { code_verifier: saved.codeVerifier } : {}),
          }),
          redirect: 'error',
        }, 10_000);
        const tokenData = await tokenResp.json().catch(() => ({}));
        if (!tokenResp.ok || !tokenData.access_token) {
          redirect(res, '/?auth_error=' + encodeURIComponent('GitHub token exchange failed'), [clearOauth]);
          return true;
        }
        const ghHeaders = {
          Authorization: `Bearer ${tokenData.access_token}`,
          Accept: 'application/vnd.github+json',
          'User-Agent': 'KiteDesk',
        };
        const userResp = await fetchWithTimeout('https://api.github.com/user', { headers: ghHeaders, redirect: 'error' }, 10_000);
        if (!userResp.ok) {
          redirect(res, '/?auth_error=' + encodeURIComponent('Could not fetch GitHub profile'), [clearOauth]);
          return true;
        }
        const ghUser = await userResp.json().catch(() => null);
        const ghId = ghUser && (typeof ghUser.id === 'number' || typeof ghUser.id === 'string') ? String(ghUser.id).trim() : '';
        const userKey = ghId && /^[A-Za-z0-9._-]+$/.test(ghId) ? sanitizeSub(`github_${ghId}`) : '';
        if (!userKey) {
          redirect(res, '/?auth_error=' + encodeURIComponent('Missing GitHub account identifier'), [clearOauth]);
          return true;
        }
        const emResp = await fetchWithTimeout('https://api.github.com/user/emails', { headers: ghHeaders, redirect: 'error' }, 10_000);
        if (!emResp.ok) {
          redirect(res, '/?auth_error=' + encodeURIComponent('Could not verify GitHub email address. Please try again.'), [clearOauth]);
          return true;
        }
        const emails = await emResp.json().catch(() => null);
        if (!Array.isArray(emails)) {
          redirect(res, '/?auth_error=' + encodeURIComponent('Could not verify GitHub email address. Please try again.'), [clearOauth]);
          return true;
        }
        const primary = emails.find((e) => e?.primary && e?.verified) || emails.find((e) => e?.verified);
        const email = primary && typeof primary.email === 'string' ? primary.email.trim() : '';
        store.ensureUser(userKey, {
          provider: 'github',
          email,
          name: ghUser.name || ghUser.login || 'GitHub User',
          picture: sanitizeAvatarUrl(ghUser.avatar_url),
        });
        redirect(res, '/', [clearOauth, issueSessionCookie(userKey, secure)]);
        return true;
      } catch {
        redirect(res, '/?auth_error=' + encodeURIComponent('GitHub sign-in timed out or failed. Please try again.'), [clearOauth]);
        return true;
      }
    }

    // --- LinkedIn OpenID Connect browser routes ---
    if (req.method === 'GET' && url.pathname === '/auth/linkedin') {
      if (!checkRateLimit(`oauth:${ip}`, 30)) {
        redirect(res, '/?auth_error=' + encodeURIComponent('Too many sign-in attempts. Please wait a minute.'));
        return true;
      }
      if (!LINKEDIN_ENABLED) {
        redirect(res, '/?auth_error=' + encodeURIComponent('LinkedIn login is not configured'));
        return true;
      }
      const state = b64url(crypto.randomBytes(24));
      const redirectUri = `${origin}/auth/linkedin/callback`;
      const oauthToken = signToken({ typ: 'oauth', provider: 'linkedin', state, redirectUri, exp: Math.floor(Date.now() / 1000) + OAUTH_TTL_SEC });
      const params = new URLSearchParams({
        response_type: 'code',
        client_id: LINKEDIN_CLIENT_ID,
        redirect_uri: redirectUri,
        scope: 'openid profile email',
        state,
      });
      redirect(res, `https://www.linkedin.com/oauth/v2/authorization?${params.toString()}`, [
        serializeCookie(OAUTH_COOKIE, oauthToken, { maxAge: OAUTH_TTL_SEC, secure }),
      ]);
      return true;
    }

    if (req.method === 'GET' && url.pathname === '/auth/linkedin/callback') {
      const clearOauth = serializeCookie(OAUTH_COOKIE, '', { maxAge: 0, secure });
      if (!checkRateLimit(`oauth:${ip}`, 30)) {
        redirect(res, '/?auth_error=' + encodeURIComponent('Too many sign-in attempts. Please wait a minute.'), [clearOauth]);
        return true;
      }
      if (!LINKEDIN_ENABLED) {
        redirect(res, '/?auth_error=' + encodeURIComponent('LinkedIn login is not configured'), [clearOauth]);
        return true;
      }
      const oauthErr = url.searchParams.get('error');
      if (oauthErr) {
        redirect(res, '/?auth_error=' + encodeURIComponent('LinkedIn sign-in was cancelled or denied.'), [clearOauth]);
        return true;
      }
      const code = url.searchParams.get('code') || '';
      const state = url.searchParams.get('state') || '';
      const saved = verifyToken(parseCookies(req)[OAUTH_COOKIE]);
      if (!saved || saved.typ !== 'oauth' || saved.provider !== 'linkedin' || !state || !safeEqualStr(saved.state, state) || !code) {
        redirect(res, '/?auth_error=' + encodeURIComponent('Invalid or expired LinkedIn sign-in state. Please try again.'), [clearOauth]);
        return true;
      }
      try {
        const tokenResp = await fetchWithTimeout('https://www.linkedin.com/oauth/v2/accessToken', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            grant_type: 'authorization_code',
            code,
            redirect_uri: saved.redirectUri,
            client_id: LINKEDIN_CLIENT_ID,
            client_secret: LINKEDIN_CLIENT_SECRET,
          }).toString(),
          redirect: 'error',
        }, 10_000);
        const tokenData = await tokenResp.json().catch(() => ({}));
        if (!tokenResp.ok || !tokenData.access_token) {
          redirect(res, '/?auth_error=' + encodeURIComponent('LinkedIn token exchange failed'), [clearOauth]);
          return true;
        }
        const infoResp = await fetchWithTimeout('https://api.linkedin.com/v2/userinfo', {
          headers: { Authorization: `Bearer ${tokenData.access_token}` },
          redirect: 'error',
        }, 10_000);
        if (!infoResp.ok) {
          redirect(res, '/?auth_error=' + encodeURIComponent('Could not fetch LinkedIn profile'), [clearOauth]);
          return true;
        }
        const li = await infoResp.json().catch(() => null);
        const liSub = li && typeof li.sub === 'string' ? li.sub.trim() : '';
        const userKey = liSub ? sanitizeSub(`linkedin_${liSub}`) : '';
        if (!userKey) {
          redirect(res, '/?auth_error=' + encodeURIComponent('Missing LinkedIn account identifier'), [clearOauth]);
          return true;
        }
        store.ensureUser(userKey, {
          provider: 'linkedin',
          email: li.email_verified === true ? (li.email || '') : '',
          name: li.name || [li.given_name, li.family_name].filter(Boolean).join(' ') || 'LinkedIn User',
          picture: sanitizeAvatarUrl(li.picture),
        });
        redirect(res, '/', [clearOauth, issueSessionCookie(userKey, secure)]);
        return true;
      } catch {
        redirect(res, '/?auth_error=' + encodeURIComponent('LinkedIn sign-in timed out or failed. Please try again.'), [clearOauth]);
        return true;
      }
    }

    // --- Zerodha Kite Connect daily OAuth routes (admin-only host credentials) ---
    if (req.method === 'GET' && url.pathname === '/auth/kite/login') {
      if (!checkRateLimit(`oauth:${ip}`, 30)) {
        redirect(res, '/?kite_error=' + encodeURIComponent('Too many Kite login attempts. Please wait a minute.'));
        return true;
      }
      const session = getSessionUser(req);
      if (!session || !isAdminSession(session)) {
        redirect(res, '/?kite_error=' + encodeURIComponent('Admin sign-in is required to connect Kite Connect.'));
        return true;
      }
      const kst = getKiteStatus({ origin, isAdmin: true });
      if (!kst.configured || !kst.loginUrl) {
        redirect(res, '/?kite_error=' + encodeURIComponent('Kite API key is not configured.'));
        return true;
      }
      if (!kst.hasSecret) {
        redirect(res, '/?kite_error=' + encodeURIComponent('Add your Kite API secret in Connect Brokers before signing in.'));
        return true;
      }
      const state = b64url(crypto.randomBytes(24));
      const oauthToken = signToken({
        typ: 'kite_connect',
        sub: session.sub,
        state,
        exp: Math.floor(Date.now() / 1000) + OAUTH_TTL_SEC,
      });
      const loginTarget = `${kst.loginUrl}&redirect_params=${encodeURIComponent(`state=${state}`)}`;
      redirect(res, loginTarget, [
        serializeCookie(OAUTH_COOKIE, oauthToken, { maxAge: OAUTH_TTL_SEC, secure }),
      ]);
      return true;
    }

    if (req.method === 'GET' && url.pathname === '/auth/kite/callback') {
      const clearOauth = serializeCookie(OAUTH_COOKIE, '', { maxAge: 0, secure });
      if (!checkRateLimit(`oauth:${ip}`, 30)) {
        redirect(res, '/?kite_error=' + encodeURIComponent('Too many Kite callback attempts. Please wait a minute.'), [clearOauth]);
        return true;
      }
      const session = getSessionUser(req);
      if (!session || !isAdminSession(session)) {
        redirect(res, '/?kite_error=' + encodeURIComponent('Admin session expired. Sign in to Meridian and retry Kite Connect.'), [clearOauth]);
        return true;
      }
      const kiteStatus = String(url.searchParams.get('status') || '').toLowerCase();
      if (kiteStatus && kiteStatus !== 'success') {
        redirect(res, '/?kite_error=' + encodeURIComponent('Zerodha Kite login was cancelled or denied.'), [clearOauth]);
        return true;
      }
      const reqToken = url.searchParams.get('request_token') || '';
      const state = url.searchParams.get('state') || '';
      const saved = verifyToken(parseCookies(req)[OAUTH_COOKIE]);
      if (
        !saved ||
        saved.typ !== 'kite_connect' ||
        saved.sub !== session.sub ||
        !state ||
        !safeEqualStr(saved.state, state) ||
        !reqToken
      ) {
        redirect(res, '/?kite_error=' + encodeURIComponent('Invalid or expired Kite Connect login state. Please retry from Connect Brokers.'), [clearOauth]);
        return true;
      }
      try {
        const exchRes = await exchangeKiteRequestToken(reqToken);
        if (!exchRes.ok) {
          redirect(res, '/?kite_error=' + encodeURIComponent(exchRes.error || 'Kite Connect session exchange failed.'), [clearOauth]);
          return true;
        }
        redirect(res, '/?kite=connected', [clearOauth]);
        return true;
      } catch {
        redirect(res, '/?kite_error=' + encodeURIComponent('Kite Connect sign-in timed out. Please try again.'), [clearOauth]);
        return true;
      }
    }

  return false;
}

export { getGoogleJwks, verifyGoogleIdToken, redirect, publicUser, sanitizeAvatarUrl, handleOAuthRoutes };
