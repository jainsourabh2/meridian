import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const ACTIONS_FILE = path.join(DATA_DIR, 'actions.json');
const WATCHLIST_FILE = path.join(DATA_DIR, 'watchlist.json');

const UNSAFE_JSON_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
function safeJsonReviver(key, value) {
  return UNSAFE_JSON_KEYS.has(key) ? undefined : value;
}

function readJson(file, fallback = {}) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf-8'), safeJsonReviver);
  } catch {
    return fallback;
  }
}

function writeJson(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(obj, null, 2), 'utf-8');
}

function readBody(req, maxBytes = 512 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalBytes = 0;
    let settled = false;
    const fail = (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    };
    req.on('data', (chunk) => {
      if (settled) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buf.length;
      if (totalBytes > maxBytes) {
        fail(new Error('Body too large'));
        req.destroy();
        return;
      }
      chunks.push(buf);
    });
    req.on('end', () => {
      if (settled) return;
      try {
        const text = Buffer.concat(chunks, totalBytes).toString('utf-8');
        const parsed = text ? JSON.parse(text, safeJsonReviver) : {};
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          fail(new Error('JSON body must be an object'));
          return;
        }
        settled = true;
        resolve(parsed);
      } catch (e) {
        fail(e);
      }
    });
    req.on('error', fail);
  });
}

function kiteDeskApiPlugin() {
  return {
    name: 'kitedesk-api',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = new URL(req.url || '/', 'http://localhost');
        if (!url.pathname.startsWith('/api/')) return next();

        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');

        const origin = String(req.headers.origin || '').trim().toLowerCase();
        const fetchSite = String(req.headers['sec-fetch-site'] || '').trim().toLowerCase();
        const allowed = new Set(['http://localhost:5179', 'http://127.0.0.1:5179']);
        if ((origin && !allowed.has(origin)) || (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none')) {
          res.statusCode = 403;
          res.end(JSON.stringify({ error: 'Cross-origin request rejected' }));
          return;
        }
        if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS') {
          const ct = String(req.headers['content-type'] || '').trim().toLowerCase();
          if (!origin && fetchSite !== 'same-origin') {
            res.statusCode = 403;
            res.end(JSON.stringify({ error: 'Missing same-origin header' }));
            return;
          }
          if (!ct.startsWith('application/json')) {
            res.statusCode = 415;
            res.end(JSON.stringify({ error: 'Content-Type must be application/json' }));
            return;
          }
        }

        try {
          if (req.method === 'GET' && url.pathname === '/api/portfolio') {
            res.end(fs.readFileSync(path.join(DATA_DIR, 'portfolio.json'), 'utf-8'));
            return;
          }
          if (req.method === 'GET' && url.pathname === '/api/losers') {
            res.end(fs.readFileSync(path.join(DATA_DIR, 'losers.json'), 'utf-8'));
            return;
          }
          if (req.method === 'GET' && url.pathname === '/api/chart') {
            const sym = url.searchParams.get('sym') || '';
            const all = readJson(path.join(DATA_DIR, 'charts.json'), {});
            const series = all && typeof all === 'object' && Object.hasOwn(all, sym) ? all[sym] : [];
            res.end(JSON.stringify(series));
            return;
          }
          if (req.method === 'GET' && url.pathname === '/api/state') {
            res.end(JSON.stringify(readJson(ACTIONS_FILE, { customSLs: {}, notes: {}, ipoStubs: [], queue: [] })));
            return;
          }
          if (req.method === 'PUT' && url.pathname === '/api/state') {
            const body = await readBody(req, 512 * 1024);
            const nextState = {
              updatedAt: new Date().toISOString(),
              customSLs: body.customSLs && typeof body.customSLs === 'object' && !Array.isArray(body.customSLs) ? body.customSLs : {},
              notes: body.notes && typeof body.notes === 'object' && !Array.isArray(body.notes) ? body.notes : {},
              ipoStubs: Array.isArray(body.ipoStubs) ? body.ipoStubs : [],
              queue: Array.isArray(body.queue) ? body.queue : [],
            };
            writeJson(ACTIONS_FILE, nextState);
            res.end(JSON.stringify(nextState));
            return;
          }
          if (req.method === 'GET' && url.pathname === '/api/watchlist') {
            res.end(JSON.stringify(readJson(WATCHLIST_FILE, { updatedAt: null, items: [] })));
            return;
          }
          if (req.method === 'PUT' && url.pathname === '/api/watchlist') {
            const body = await readBody(req, 512 * 1024);
            const nextWl = {
              updatedAt: new Date().toISOString(),
              items: Array.isArray(body.items) ? body.items : [],
            };
            writeJson(WATCHLIST_FILE, nextWl);
            res.end(JSON.stringify(nextWl));
            return;
          }
          res.statusCode = 404;
          res.end(JSON.stringify({ error: 'Not found' }));
        } catch (err) {
          console.error('[vite-api]', err);
          res.statusCode = 500;
          res.end(JSON.stringify({ error: 'Internal server error' }));
        }
      });
    },
  };
}

const ENABLE_DEV_MOCK_API = process.env.MERIDIAN_DEV_MOCK === '1';

export default defineConfig({
  plugins: ENABLE_DEV_MOCK_API ? [react(), kiteDeskApiPlugin()] : [react()],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules')) {
            if (id.includes('lucide-react')) return undefined;
            if (id.includes('/react/') || id.includes('/react-dom/') || id.includes('/scheduler/')) return 'vendor-react';
            return 'vendor';
          }
        },
      },
    },
  },
  server: {
    port: 5179,
    host: '127.0.0.1',
    cors: false,
    headers: {
      'X-Frame-Options': 'DENY',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
    },
    ...(ENABLE_DEV_MOCK_API
      ? {}
      : {
          proxy: {
            '/api': { target: process.env.MERIDIAN_API_ORIGIN || 'http://127.0.0.1:5180', changeOrigin: false },
            '/auth': { target: process.env.MERIDIAN_API_ORIGIN || 'http://127.0.0.1:5180', changeOrigin: false },
          },
        }),
  },
});
