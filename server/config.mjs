import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import net from 'node:net';
import { optNum } from '../src/utils/safePrimitives.js';

const BROKER_CATALOG = [
  {
    id: 'zerodha',
    label: 'Zerodha Kite',
    short: 'ZK',
    color: '#C8370B',
    methods: ['mcp', 'csv'],
    mcpServer: 'kite',
    mcpUrl: 'https://mcp.kite.trade/mcp',
    mcpOfficial: true,
    modeLabel: 'Live MCP or CSV',
    exportHint: 'In Kite Console, open Portfolio → Holdings → Download CSV, or sync live via Antigravity Kite MCP.',
  },
  {
    id: 'indmoney',
    label: 'INDmoney',
    short: 'IM',
    color: '#0F172A',
    methods: ['mcp', 'csv'],
    mcpServer: 'indmoney',
    mcpUrl: 'https://mcp.indmoney.com/mcp',
    mcpOfficial: true,
    modeLabel: 'Live MCP or CSV',
    exportHint: 'Sync live via Antigravity INDmoney MCP (Indian and US stocks), or export Holdings → Download CSV.',
  },
  {
    id: 'groww',
    label: 'Groww',
    short: 'GR',
    color: '#007A5C',
    methods: ['mcp', 'csv'],
    mcpServer: 'groww',
    mcpUrl: 'https://mcp.groww.in/mcp',
    mcpOfficial: true,
    modeLabel: 'Live MCP or CSV',
    exportHint: 'Sync live via official Groww MCP (mcp.groww.in/mcp), or go to Profile → Reports → Holdings Statement → Download CSV.',
  },
  {
    id: 'upstox',
    label: 'Upstox',
    short: 'UP',
    color: '#5A298B',
    methods: ['mcp', 'csv'],
    mcpServer: 'upstox',
    mcpUrl: 'https://mcp.upstox.com/mcp',
    mcpOfficial: true,
    modeLabel: 'Live MCP or CSV',
    exportHint: 'Sync live via official Upstox MCP (mcp.upstox.com/mcp), or open Account → Reports → Holdings → Download CSV.',
  },
  {
    id: 'dhan',
    label: 'Dhan',
    short: 'DH',
    color: '#0F766E',
    methods: ['mcp', 'csv'],
    mcpServer: 'dhan',
    mcpUrl: 'https://mcp.dhan.co/mcp',
    mcpOfficial: true,
    modeLabel: 'Live MCP or CSV',
    exportHint: 'Sync live via official Dhan MCP (mcp.dhan.co/mcp), or open Money → Portfolio → Holdings → Export CSV.',
  },
  {
    id: 'angelone',
    label: 'Angel One',
    short: 'AO',
    color: '#2563EB',
    methods: ['mcp', 'csv'],
    mcpServer: 'angelone',
    mcpUrl: null,
    mcpOfficial: false,
    modeLabel: 'CSV or local MCP',
    exportHint: 'Angel One has no official hosted MCP server yet. Upload Portfolio → Equity → CSV, or attach a local SmartAPI MCP server named "angelone".',
  },
  {
    id: 'icicidirect',
    label: 'ICICI Direct',
    short: 'IC',
    color: '#B45309',
    methods: ['mcp', 'csv'],
    mcpServer: 'icicidirect',
    mcpUrl: null,
    mcpOfficial: false,
    modeLabel: 'CSV or local MCP',
    exportHint: 'ICICI Direct has no official hosted MCP server yet. Upload Portfolio → Equity → CSV, or attach a local Breeze MCP server named "icicidirect".',
  },
  {
    id: 'custom',
    label: 'Other broker',
    short: 'CSV',
    color: '#475569',
    methods: ['csv'],
    mcpServer: null,
    mcpUrl: null,
    mcpOfficial: false,
    modeLabel: 'Generic CSV',
    exportHint: 'Upload any CSV with columns such as Symbol, Qty, Avg. cost, and LTP (auto-detected).',
  },
];

const SAMPLE_CSV = [
  'Symbol,Exchange,ISIN,Qty,Avg. cost,LTP,Prev. close',
  'TCS,NSE,INE467B01029,10,3420.50,3680.00,3650.00',
  'INFY,NSE,INE009A01021,15,1580.00,1510.25,1525.00',
  'HDFCBANK,NSE,INE040A01034,20,1610.00,1725.40,1712.00',
  '',
].join('\n');

const ROOT = process.cwd();

function loadDotEnv(filePath) {
  if (!fs.existsSync(filePath)) return;
  const lines = fs.readFileSync(filePath, 'utf-8').split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!(key in process.env)) {
      process.env[key] = val;
    }
  }
}
loadDotEnv(path.join(ROOT, '.env'));

const rawPort = Number(process.env.PORT);
const PORT = Number.isInteger(rawPort) && rawPort > 0 && rawPort <= 65535 ? rawPort : 5179;
const HOST = '127.0.0.1';
const DIST = path.join(ROOT, 'dist');
const DATA_DIR = path.join(ROOT, 'data');
const SECRET_FILE = path.join(DATA_DIR, '.session-secret');
const CHANNEL_KEY_FILE = process.env.CHANNEL_KEY_FILE
  ? path.resolve(process.env.CHANNEL_KEY_FILE)
  : path.join(os.homedir(), '.meridian-channel-key');

const rawTrustProxy = String(process.env.TRUST_PROXY || '').trim().toLowerCase();
const TRUST_PROXY = rawTrustProxy === '1' || rawTrustProxy === 'true';
function normalizeIp(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (s.startsWith('::ffff:')) {
    const v4 = s.slice(7);
    if (net.isIPv4(v4)) return v4;
  }
  return net.isIP(s) ? s.toLowerCase() : '';
}
const TRUSTED_PROXY_IPS = new Set(
  String(process.env.TRUSTED_PROXY_IPS || '127.0.0.1,::1,::ffff:127.0.0.1')
    .split(',')
    .map((s) => normalizeIp(s) || s.trim().toLowerCase())
    .filter(Boolean)
);

const GOOGLE_CLIENT_ID = (process.env.GOOGLE_CLIENT_ID || '').trim();
const GOOGLE_ENABLED = Boolean(GOOGLE_CLIENT_ID);

const GITHUB_CLIENT_ID = (process.env.GITHUB_CLIENT_ID || '').trim();
const GITHUB_CLIENT_SECRET = (process.env.GITHUB_CLIENT_SECRET || '').trim();
const GITHUB_ENABLED = Boolean(GITHUB_CLIENT_ID && GITHUB_CLIENT_SECRET);

const LINKEDIN_CLIENT_ID = (process.env.LINKEDIN_CLIENT_ID || '').trim();
const LINKEDIN_CLIENT_SECRET = (process.env.LINKEDIN_CLIENT_SECRET || '').trim();
const LINKEDIN_ENABLED = Boolean(LINKEDIN_CLIENT_ID && LINKEDIN_CLIENT_SECRET);

const AGY_LS_ADDRESS = process.env.ANTIGRAVITY_LS_ADDRESS || '';
const AGY_CSRF_TOKEN = process.env.ANTIGRAVITY_CSRF_TOKEN || '';
const AGY_PROJECT_ID = process.env.ANTIGRAVITY_PROJECT_ID || '';

const ADMIN_EMAILS = new Set(
  String(process.env.ADMIN_EMAILS || '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean)
);
const ADMIN_USERNAME = (process.env.ADMIN_USERNAME || '').trim();
const ADMIN_PASSWORD = (process.env.ADMIN_PASSWORD || '').trim();
const ADMIN_PASSWORD_HASH = (process.env.ADMIN_PASSWORD_HASH || '').trim(); // optional: scrypt:<salt>:<hex>
const ADMIN_PASSWORD_ENABLED = Boolean(ADMIN_USERNAME && (ADMIN_PASSWORD || ADMIN_PASSWORD_HASH));

const SESSION_COOKIE = 'kitedesk_session';
const OAUTH_COOKIE = 'kitedesk_oauth';
const SESSION_TTL_SEC = 14 * 24 * 3600;
const OAUTH_TTL_SEC = 10 * 60;

fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
try { fs.chmodSync(DATA_DIR, 0o700); } catch {}

function getSessionSecret() {
  const envSecret = typeof process.env.SESSION_SECRET === 'string' ? process.env.SESSION_SECRET.trim() : '';
  if (envSecret.length >= 32) {
    return envSecret;
  }
  if (envSecret.length > 0) {
    console.warn('[security] SESSION_SECRET is shorter than 32 characters; ignoring weak value and using a 32-byte generated secret.');
  }
  try {
    if (fs.existsSync(SECRET_FILE)) {
      const st = fs.lstatSync(SECRET_FILE);
      if (st.isFile() && !st.isSymbolicLink()) {
        const existing = fs.readFileSync(SECRET_FILE, 'utf-8').trim();
        if (existing.length >= 32) {
          try { fs.chmodSync(SECRET_FILE, 0o600); } catch {}
          return existing;
        }
      }
    }
    const generated = crypto.randomBytes(32).toString('hex');
    fs.mkdirSync(path.dirname(SECRET_FILE), { recursive: true, mode: 0o700 });
    const fd = fs.openSync(SECRET_FILE, 'wx', 0o600);
    try {
      fs.writeSync(fd, generated + '\n', null, 'utf-8');
    } finally {
      fs.closeSync(fd);
    }
    try { fs.chmodSync(SECRET_FILE, 0o600); } catch {}
    return generated;
  } catch {
    try {
      if (fs.existsSync(SECRET_FILE)) {
        const st = fs.lstatSync(SECRET_FILE);
        if (st.isFile() && !st.isSymbolicLink()) {
          const existing = fs.readFileSync(SECRET_FILE, 'utf-8').trim();
          if (existing.length >= 32) return existing;
        }
      }
    } catch {}
    return crypto.randomBytes(32).toString('hex');
  }
}
const SESSION_SECRET = getSessionSecret();

function getChannelEncryptionKey() {
  const envKey = typeof process.env.CHANNEL_ENCRYPTION_KEY === 'string' ? process.env.CHANNEL_ENCRYPTION_KEY.trim() : '';
  if (envKey.length >= 32) {
    return envKey;
  }
  if (envKey.length > 0) {
    console.warn('[security] CHANNEL_ENCRYPTION_KEY is shorter than 32 characters; ignoring weak value and using a 32-byte generated key.');
  }
  try {
    if (fs.existsSync(CHANNEL_KEY_FILE)) {
      const st = fs.lstatSync(CHANNEL_KEY_FILE);
      if (st.isFile() && !st.isSymbolicLink()) {
        const existing = fs.readFileSync(CHANNEL_KEY_FILE, 'utf-8').trim();
        if (existing.length >= 32) {
          try { fs.chmodSync(CHANNEL_KEY_FILE, 0o600); } catch {}
          return existing;
        }
      }
    }
    const generated = crypto.randomBytes(32).toString('hex');
    fs.mkdirSync(path.dirname(CHANNEL_KEY_FILE), { recursive: true, mode: 0o700 });
    const fd = fs.openSync(CHANNEL_KEY_FILE, 'wx', 0o600);
    try {
      fs.writeSync(fd, generated + '\n', null, 'utf-8');
    } finally {
      fs.closeSync(fd);
    }
    try { fs.chmodSync(CHANNEL_KEY_FILE, 0o600); } catch {}
    return generated;
  } catch {
    try {
      if (fs.existsSync(CHANNEL_KEY_FILE)) {
        const st = fs.lstatSync(CHANNEL_KEY_FILE);
        if (st.isFile() && !st.isSymbolicLink()) {
          const existing = fs.readFileSync(CHANNEL_KEY_FILE, 'utf-8').trim();
          if (existing.length >= 32) return existing;
        }
      }
    } catch {}
    console.warn('[security] Could not persist CHANNEL_ENCRYPTION_KEY outside data/; using ephemeral 32-byte key.');
    return crypto.randomBytes(32).toString('hex');
  }
}
const CHANNEL_ENCRYPTION_KEY = getChannelEncryptionKey();

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};

const US_EXCHANGES = new Set(['NASDAQ', 'NYSE', 'AMEX', 'ARCA', 'BATS', 'US', 'OTC', 'NMS', 'NYQ']);
const isUsExchange = (exch) => typeof exch === 'string' && US_EXCHANGES.has(exch.trim().toUpperCase());
const isUsHolding = (h) => {
  if (!h) return false;
  const s = typeof h.sym === 'string' ? h.sym.trim().toUpperCase() : '';
  if (/\.US$/i.test(s)) return true;
  if (/\.(?:IN|NS|BO)$/i.test(s)) return false;
  return h.market === 'US' || isUsExchange(h.exch);
};

function resolveFxRate(port, fallback = 86) {
  const raw = optNum(port?.summary?.usdInr);
  if (raw != null && raw > 0) return raw;
  const fb = optNum(fallback);
  return fb != null && fb > 0 ? fb : 86;
}

function computeMarketSplit(holdings = []) {
  let inCur = 0;
  let usCur = 0;
  for (const h of holdings || []) {
    const raw = optNum(h?.cur);
    const val = raw != null && raw > 0 ? raw : 0;
    if (isUsHolding(h)) usCur += val;
    else inCur += val;
  }
  return { inCur, usCur, totalCur: inCur + usCur };
}

export {
  normalizeIp,
  US_EXCHANGES,
  isUsExchange,
  isUsHolding,
  resolveFxRate,
  computeMarketSplit,
  BROKER_CATALOG,
  SAMPLE_CSV,
  ROOT,
  PORT,
  HOST,
  DIST,
  DATA_DIR,
  SECRET_FILE,
  CHANNEL_KEY_FILE,
  CHANNEL_ENCRYPTION_KEY,
  TRUST_PROXY,
  TRUSTED_PROXY_IPS,
  GOOGLE_CLIENT_ID,
  GOOGLE_ENABLED,
  GITHUB_CLIENT_ID,
  GITHUB_CLIENT_SECRET,
  GITHUB_ENABLED,
  LINKEDIN_CLIENT_ID,
  LINKEDIN_CLIENT_SECRET,
  LINKEDIN_ENABLED,
  AGY_LS_ADDRESS,
  AGY_CSRF_TOKEN,
  AGY_PROJECT_ID,
  ADMIN_EMAILS,
  ADMIN_USERNAME,
  ADMIN_PASSWORD,
  ADMIN_PASSWORD_HASH,
  ADMIN_PASSWORD_ENABLED,
  SESSION_COOKIE,
  OAUTH_COOKIE,
  SESSION_TTL_SEC,
  OAUTH_TTL_SEC,
  SESSION_SECRET,
  MIME,
};
