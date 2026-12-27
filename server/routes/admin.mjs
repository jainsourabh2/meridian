import * as store from '../../db.mjs';
import { optNum } from '../../src/utils/safePrimitives.js';
import { ADMIN_EMAILS, ADMIN_PASSWORD_ENABLED } from '../config.mjs';
import { checkRateLimit, isAdminSession, patternsCache, readBody, sanitizeSub } from '../security.mjs';
import { isPlainObject } from '../utils/http.mjs';
import { disconnectKiteSseClientsForUser } from '../utils/kiteTicker.mjs';
import { invalidateUserCaches } from '../utils/userCacheCleanup.mjs';

export async function handleAdminRoutes(req, res, url, { session, sub }) {
      // --- Admin console routes (strictly gated) ---
      if (url.pathname.startsWith('/api/admin/')) {
        if (!isAdminSession(session)) {
          res.statusCode = 403;
          res.end(JSON.stringify({ ok: false, error: 'Admin access required' }));
          return true;
        }
        if (req.method === 'GET' && url.pathname === '/api/admin/users') {
          const users = store.listAllUsers().map((u) => ({
            ...u,
            isAdmin: (u.sub === 'admin_local' && ADMIN_PASSWORD_ENABLED) || (u.sub !== 'admin_local' && Boolean(u.email && ADMIN_EMAILS.has(u.email.trim().toLowerCase()))),
            isSelf: u.sub === sub,
          }));
          const stats = store.getAdminStats(users);
          res.end(JSON.stringify({ ok: true, stats, users, adminPasswordEnabled: ADMIN_PASSWORD_ENABLED }));
          return true;
        }
        if (req.method === 'GET' && url.pathname === '/api/admin/export-csv') {
          if (!checkRateLimit(`admcsv:${sub}`, 10)) {
            res.statusCode = 429;
            res.end(JSON.stringify({ ok: false, error: 'Rate limit exceeded' }));
            return true;
          }
          const fsSite = String(req.headers['sec-fetch-site'] || '').trim().toLowerCase();
          if (fsSite && fsSite !== 'same-origin' && fsSite !== 'none') {
            res.statusCode = 403;
            res.end(JSON.stringify({ ok: false, error: 'Cross-origin download rejected' }));
            return true;
          }
          const users = store.listAllUsers();
          const q = (v) => {
            let s = String(v ?? '');
            if (/^[\s\uFEFF\x00-\x1f]*[=@|]|^[\t\r\n]/.test(s) || (/^[\s\uFEFF\x00-\x1f]*[+-]/.test(s) && !/^[+-]\d+(\.\d+)?$/.test(s.trim()))) s = `'${s}`;
            return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
          };
          const header = ['Name', 'Email', 'Provider', 'Signed Up', 'Last Login', 'Brokers', 'Holdings (Total)', 'India', 'US', 'Current Value (INR)', 'Watchlist', 'Onboarding'].map(q).join(',');
          const rows = users.map((u) =>
            [u.name, u.email, u.provider, u.createdAt || '', u.lastLoginAt || '', u.connectedBrokers.join('|'), u.holdingsCount, u.inCount, u.usCount, Math.round(u.totalCurrentInr), u.watchlistCount, u.onboardingCompleted ? 'Done' : 'Pending'].map(q).join(',')
          );
          res.setHeader('Content-Type', 'text/csv; charset=utf-8');
          res.setHeader('Content-Disposition', 'attachment; filename="meridian-users.csv"');
          res.setHeader('X-Download-Options', 'noopen');
          res.end([header, ...rows].join('\n'));
          return true;
        }
        if (req.method === 'POST' && url.pathname === '/api/admin/users/delete') {
          if (!checkRateLimit(`admdel:${sub}`, 20)) {
            res.statusCode = 429;
            res.end(JSON.stringify({ ok: false, error: 'Rate limit exceeded' }));
            return true;
          }
          const body = await readBody(req, 8 * 1024).catch(() => null);
          if (!isPlainObject(body)) {
            res.statusCode = 400;
            res.end(JSON.stringify({ ok: false, error: 'Invalid JSON body' }));
            return true;
          }
          const targetSub = sanitizeSub(typeof body.sub === 'string' ? body.sub : '');
          if (!targetSub) {
            res.statusCode = 400;
            res.end(JSON.stringify({ ok: false, error: 'Invalid or missing user sub' }));
            return true;
          }
          if (targetSub === sub) {
            res.statusCode = 400;
            res.end(JSON.stringify({ ok: false, error: 'You cannot delete your own active account.' }));
            return true;
          }
          const deleted = store.deleteUserAccount(targetSub);
          if (deleted) {
            disconnectKiteSseClientsForUser(targetSub, 'Account removed.');
            patternsCache.delete(targetSub);
            invalidateUserCaches(targetSub);
          }
          res.end(JSON.stringify({ ok: deleted }));
          return true;
        }
        if (req.method === 'GET' && url.pathname === '/api/admin/api-metrics') {
          const daysRaw = optNum(url.searchParams.get('days'));
          const days = daysRaw != null && daysRaw > 0 ? Math.min(365, Math.floor(daysRaw)) : 14;
          res.end(JSON.stringify({ ok: true, ...store.getApiMetrics(days) }));
          return true;
        }
        res.statusCode = 404;
        res.end(JSON.stringify({ error: 'Not found' }));
        return true;
      }

  return false;
}
