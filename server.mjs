import http from 'node:http';
import * as store from './db.mjs';
import {
  GITHUB_ENABLED,
  GOOGLE_ENABLED,
  HOST,
  LINKEDIN_ENABLED,
  PORT,
} from './server/config.mjs';
import {
  getSessionUser,
  isSecureOrigin,
  resolveOrigin,
} from './server/security.mjs';
import {
  applySecurityHeaders,
  attachApiCompression,
  enforceApiCsrfAndJson,
  parseRequestUrl,
  serveStaticSpa,
} from './server/middleware.mjs';
import { handleOAuthRoutes } from './server/auth.mjs';
import { handleAuthRoutes } from './server/routes/authRoutes.mjs';
import { handleAccountRoutes } from './server/routes/account.mjs';
import { handleAdminRoutes } from './server/routes/admin.mjs';
import { handleBrokerRoutes } from './server/routes/brokers.mjs';
import { handlePortfolioRoutes } from './server/routes/portfolio.mjs';
import { handleAssistantRoutes } from './server/routes/assistant.mjs';
import { handleMarketRoutes } from './server/routes/market.mjs';
import { handleIndicesRoutes } from './server/routes/indices.mjs';
import { handleAnalyticsRoutes } from './server/routes/analytics.mjs';
import { handlePublicShareRoute, handleWealthRoutes } from './server/routes/wealth.mjs';
import { handleLabsRoutes } from './server/routes/labs.mjs';
import { startScheduler, stopScheduler } from './server/utils/scheduler.mjs';
import { stopKiteTicker } from './server/utils/kiteTicker.mjs';
import { stopIndmoneyTicker } from './server/utils/indmoneyTicker.mjs';
import { warmIntradayEvaluationCache } from './server/utils/intradayFetcher.mjs';
import { scanNiftyPatternsAndBreakouts } from './server/utils/niftyAnalytics.mjs';

const KNOWN_API_PATHS = new Set([
  '/api/admin/api-metrics',
  '/api/admin/export-csv',
  '/api/admin/users',
  '/api/admin/users/delete',
  '/api/analytics/alerts',
  '/api/analytics/alerts/auto',
  '/api/analytics/alerts/evaluate',
  '/api/analytics/alerts/toggle',
  '/api/analytics/assets',
  '/api/analytics/earnings',
  '/api/analytics/journal',
  '/api/analytics/overlap',
  '/api/analytics/risk',
  '/api/analytics/saved-views',
  '/api/analytics/snapshots',
  '/api/analytics/targets',
  '/api/analytics/tax-lots',
  '/api/analytics/tax-lots/adjust-action',
  '/api/analytics/trailing-stops',
  '/api/assistant/ask',
  '/api/assistant/deep',
  '/api/auth/admin',
  '/api/auth/google',
  '/api/auth/logout',
  '/api/auth/me',
  '/api/backup/export',
  '/api/backup/restore',
  '/api/brokers',
  '/api/brokers/disconnect',
  '/api/brokers/import-csv',
  '/api/brokers/sample-csv',
  '/api/brokers/sync-mcp',
  '/api/capabilities',
  '/api/chart',
  '/api/corporate-actions',
  '/api/corporate-actions/refresh',
  '/api/data/purge',
  '/api/data/stats',
  '/api/indices',
  '/api/indices/backtest',
  '/api/indices/breadth',
  '/api/indices/refresh',
  '/api/indices/rotation',
  '/api/indices/scanner',
  '/api/indices/screener',
  '/api/indices/stock',
  '/api/indices/upgrades',
  '/api/indices/us',
  '/api/indices/us/refresh',
  '/api/indices/us/stock',
  '/api/indices/xray',
  '/api/indmoney/disconnect',
  '/api/indmoney/session',
  '/api/indmoney/status',
  '/api/indmoney/stream',
  '/api/indmoney/sync-holdings',
  '/api/instruments/search',
  '/api/ipos',
  '/api/ipos/refresh',
  '/api/ipos/videos/scan',
  '/api/ipos/videos/status',
  '/api/kite/config',
  '/api/kite/disconnect',
  '/api/kite/session',
  '/api/kite/status',
  '/api/kite/stream',
  '/api/kite/sync-holdings',
  '/api/labs/checklists',
  '/api/labs/filings',
  '/api/labs/paper',
  '/api/labs/paper/checkin',
  '/api/labs/paper/close',
  '/api/labs/paper/order',
  '/api/labs/paper/trade',
  '/api/losers',
  '/api/market/fx',
  '/api/market/fx/refresh',
  '/api/market/global-cues',
  '/api/market/global-cues/refresh',
  '/api/market/global-cues/send-whatsapp',
  '/api/market/indicators/audit',
  '/api/market/indicators/health',
  '/api/market/indicators/refresh',
  '/api/market/indicators/status',
  '/api/market/intraday',
  '/api/market/intraday/post-day-analysis',
  '/api/market/intraday/refresh',
  '/api/market/intraday/stock',
  '/api/market/intraday/tradebook',
  '/api/market/intraday/tradebook/clear',
  '/api/market/morning-events/refresh',
  '/api/market/morning-events/status',
  '/api/market/option-chain',
  '/api/market/option-chain/next-day-signals',
  '/api/market/option-chain/next-day-signals/refresh',
  '/api/market/option-chain/refresh',
  '/api/patterns',
  '/api/portfolio',
  '/api/prices/refresh',
  '/api/prices/status',
  '/api/profile',
  '/api/share',
  '/api/state',
  '/api/watchlist',
  '/api/watchlist/fetch',
  '/api/wealth/amfi/search',
  '/api/wealth/amfi/sync',
  '/api/wealth/cas/import',
  '/api/wealth/cashflows',
  '/api/wealth/channels',
  '/api/wealth/channels/send',
  '/api/wealth/deals',
  '/api/wealth/family',
  '/api/wealth/goals',
  '/api/wealth/import-tradebook',
  '/api/wealth/news',
  '/api/wealth/scheduler',
  '/api/wealth/scheduler/run',
  '/api/wealth/shares',
  '/api/wealth/sips',
  '/api/wealth/sips/toggle',
  '/api/wealth/trades',
  '/api/zerodha/disconnect',
  '/api/zerodha/status',
  '/api/zerodha/sync',
]);

const AUTHENTICATED_ROUTERS = [
  handleAdminRoutes,
  handleAccountRoutes,
  handleBrokerRoutes,
  handlePortfolioRoutes,
  handleAssistantRoutes,
  handleMarketRoutes,
  handleIndicesRoutes,
  handleAnalyticsRoutes,
  handleLabsRoutes,
  handleWealthRoutes,
];

const server = http.createServer(async (req, res) => {
  const origin = resolveOrigin(req);
  const secure = isSecureOrigin(origin);
  applySecurityHeaders(res, secure);

  let url;
  try {
    url = parseRequestUrl(req, origin);
  } catch {
    res.statusCode = 400;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: 'Invalid request URL' }));
    return;
  }

  try {
    if (await handleOAuthRoutes(req, res, url, { origin, secure })) return;

    // --- API routes ---
    if (url.pathname.startsWith('/api/')) {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      attachApiCompression(req, res, url.pathname);
      if (req.method !== 'OPTIONS') {
        res.on('finish', () => {
          try {
            const ep = KNOWN_API_PATHS.has(url.pathname) && res.statusCode !== 404
              ? url.pathname
              : '/api/* (unknown)';
            store.recordApiHit(req.method, ep, res.statusCode);
          } catch {}
        });
      }

      if (enforceApiCsrfAndJson(req, res)) return;

      // Public auth status, login/logout & redacted share endpoints
      if (await handlePublicShareRoute(req, res, url)) return;
      if (await handleAuthRoutes(req, res, url, { origin, secure })) return;

      // Require authenticated session for all remaining API endpoints
      const session = getSessionUser(req);
      if (!session) {
        res.statusCode = 401;
        res.end(JSON.stringify({ error: 'Authentication required' }));
        return;
      }
      const { sub } = session;
      store.ensureUser(sub);

      const ctx = { session, sub };
      for (const routeHandler of AUTHENTICATED_ROUTERS) {
        if (await routeHandler(req, res, url, ctx)) return;
      }

      res.statusCode = 404;
      res.end(JSON.stringify({ error: 'Not found' }));
      return;
    }

    serveStaticSpa(req, res, url);
  } catch (err) {
    console.error('[server]', err);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ error: 'Internal server error' }));
    } else if (!res.writableEnded && !res.destroyed) {
      res.destroy();
    }
  }
});

server.headersTimeout = 15_000;
server.keepAliveTimeout = 10_000;
server.requestTimeout = 180_000;

server.listen(PORT, HOST, () => {
  startScheduler();
  const active = [
    GOOGLE_ENABLED && 'google',
    GITHUB_ENABLED && 'github',
    LINKEDIN_ENABLED && 'linkedin',
  ].filter(Boolean);
  console.log(`Meridian running at http://${HOST}:${PORT} (auth: ${active.join(', ') || 'none'})`);

  // Non-blocking staggered warmup of heavy read-only market caches after startup
  // so first clicks on Intraday 5m, Nifty 500, US Indices, and Pattern Scanner hit warm memory (<2ms).
  const warmupSteps = [
    () => store.getIndexStocks('NIFTY500'),
    () => store.getUsIndexStocks('ALL', store.getUsdInrMeta()?.rate || 86),
    () => warmIntradayEvaluationCache(),
    () => scanNiftyPatternsAndBreakouts({ index: 'NIFTY500', minScore: 55 }),
  ];
  const runWarmup = (idx) => {
    if (shuttingDown || idx >= warmupSteps.length) return;
    try { warmupSteps[idx](); } catch {}
    const t = setTimeout(() => runWarmup(idx + 1), 80);
    if (typeof t.unref === 'function') t.unref();
  };
  const warmupTimer = setTimeout(() => runWarmup(0), 600);
  if (typeof warmupTimer.unref === 'function') warmupTimer.unref();
});

let shuttingDown = false;
function gracefulShutdown(sig) {
  if (shuttingDown) return;
  shuttingDown = true;
  try { stopScheduler(); } catch {}
  try { stopKiteTicker(`Server shutting down (${sig}).`); } catch {}
  try { stopIndmoneyTicker(`Server shutting down (${sig}).`); } catch {}
  try { store.flushApiHits(); } catch {}
  server.close(() => {
    process.exit(0);
  });
  const forceExit = setTimeout(() => process.exit(0), 5_000);
  if (typeof forceExit.unref === 'function') forceExit.unref();
}
process.once('SIGINT', () => gracefulShutdown('SIGINT'));
process.once('SIGTERM', () => gracefulShutdown('SIGTERM'));
