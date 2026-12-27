import { cleanSym } from '../../db/helpers.mjs';
import { US_EXCHANGES } from '../config.mjs';

export const MAX_CSV_ROWS = 10000;
export const MAX_CSV_CHARS = 2 * 1024 * 1024;
const MAX_COLS = 64;
const MAX_CELL_LEN = 256;
export const MIN_QTY = 1e-5;
export const MAX_QTY = 1e9;
export const MAX_PRICE = 1e8;

export const BUY_SIDES = new Set(['BUY', 'B', 'BOUGHT', 'PURCHASE', 'PURCHASED', 'LONG']);
export const SELL_SIDES = new Set(['SELL', 'S', 'SOLD', 'SALE']);
const NON_EQUITY_SEGMENTS = new Set(['FO', 'NFO', 'BFO', 'CDS', 'MCX', 'FUT', 'OPT']);
const NON_EQUITY_EXCH = new Set(['NFO', 'BFO', 'CDS', 'MCX']);

const MONTHS = {
  jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06',
  jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12',
};

export function cleanNoteText(raw, maxLen = 200) {
  return String(raw || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, maxLen);
}

export function isNonEquitySegment(seg, exchRaw) {
  return Boolean((seg && NON_EQUITY_SEGMENTS.has(seg)) || NON_EQUITY_EXCH.has(exchRaw));
}

export function parseCsvRows(text) {
  const clean = String(text || '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          if (field.length < MAX_CELL_LEN) field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else if (field.length < MAX_CELL_LEN) {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      if (row.length < MAX_COLS) row.push(field.trim());
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && clean[i + 1] === '\n') i++;
      if (row.length < MAX_COLS) row.push(field.trim());
      field = '';
      if (row.some((cell) => cell !== '')) rows.push(row);
      row = [];
      if (rows.length >= MAX_CSV_ROWS) break;
    } else if (field.length < MAX_CELL_LEN) {
      field += ch;
    }
  }
  if ((field !== '' || row.length > 0) && rows.length < MAX_CSV_ROWS) {
    if (row.length < MAX_COLS) row.push(field.trim());
    if (row.some((cell) => cell !== '')) rows.push(row);
  }
  return rows;
}

export function normalizeHeader(h) {
  return String(h || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function validateCalendarDate(y, mo, d) {
  if (y < 1990 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() + 1 !== mo || dt.getUTCDate() !== d) return null;
  return `${String(y).padStart(4, '0')}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export function parseDateFlexible(raw) {
  const s = (typeof raw === 'string' ? raw : '').trim();
  if (!s) return null;
  let m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (m) return validateCalendarDate(Number(m[1]), Number(m[2]), Number(m[3]));

  m = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
  if (m) {
    const d = Number(m[1]);
    const mo = Number(m[2]);
    const y = Number(m[3]);
    if (mo > 12 && d <= 12) return validateCalendarDate(y, d, mo);
    return validateCalendarDate(y, mo, d);
  }

  m = s.match(/^(\d{1,2})[-\s]([A-Za-z]{3})[A-Za-z]*[-\s](\d{2,4})/);
  if (m) {
    const moStr = MONTHS[m[2].toLowerCase()];
    const yRaw = Number(m[3]);
    const y = yRaw < 100 ? 2000 + yRaw : yRaw;
    if (moStr) return validateCalendarDate(y, Number(moStr), Number(m[1]));
  }

  m = s.match(/^([A-Za-z]{3})[A-Za-z]*[\s-]+(\d{1,2}),?[\s-]+(\d{2,4})/);
  if (m) {
    const moStr = MONTHS[m[1].toLowerCase()];
    const yRaw = Number(m[3]);
    const y = yRaw < 100 ? 2000 + yRaw : yRaw;
    if (moStr) return validateCalendarDate(y, Number(moStr), Number(m[2]));
  }
  return null;
}

export function parseCsvNum(raw) {
  if (raw == null || raw === '' || typeof raw === 'boolean' || (typeof raw !== 'string' && typeof raw !== 'number')) return NaN;
  const s = String(raw)
    .replace(/\u2212/g, '-')
    .replace(/^(?:rs\.?|inr|usd)\s*/i, '')
    .replace(/[₹$,\s]/g, '')
    .replace(/^\((.+)\)$/, '-$1');
  if (!s) return NaN;
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
}

export function normalizeSymbol(raw, market) {
  let s = (typeof raw === 'string' ? raw : '').trim().toUpperCase();
  if (!s) return '';
  if (market === 'US') {
    s = s.replace(/\.US$/i, '');
  } else {
    s = s.replace(/\.(IN|NS|BO)$/i, '').replace(/-(EQ|BE|BZ|SM|ST|IL|BL)$/i, '');
  }
  return cleanSym(s);
}

export function parseExecSeconds(raw) {
  const s = (typeof raw === 'string' ? raw : '').trim();
  if (!s) return -1;
  const m = s.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?/i);
  if (!m) return -1;
  let hh = Number(m[1]);
  const mm = Number(m[2]);
  const ss = Number(m[3] || 0);
  const ampm = m[4] ? m[4].toUpperCase() : '';
  if (ampm === 'PM' && hh >= 1 && hh <= 11) hh += 12;
  else if (ampm === 'AM' && hh === 12) hh = 0;
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59 || ss < 0 || ss > 59) return -1;
  return hh * 3600 + mm * 60 + ss;
}

export function detectMarket(exchRaw, defaultMarket = 'IN', symRaw = '') {
  const s = (typeof symRaw === 'string' ? symRaw : '').trim().toUpperCase();
  if (/\.US$/i.test(s)) return 'US';
  if (/\.(?:IN|NS|BO)$/i.test(s)) return 'IN';
  const e = (typeof exchRaw === 'string' ? exchRaw : '').trim().toUpperCase();
  if (!e) return defaultMarket === 'US' ? 'US' : 'IN';
  if (US_EXCHANGES.has(e)) return 'US';
  if (e === 'NSE' || e === 'BSE' || e === 'IN') return 'IN';
  return defaultMarket === 'US' ? 'US' : 'IN';
}

export function pickCol(headers, aliases) {
  for (const a of aliases) {
    const idx = headers.indexOf(a);
    if (idx !== -1) return idx;
  }
  for (const a of aliases) {
    const idx = headers.findIndex((h) => h.includes(a));
    if (idx !== -1) return idx;
  }
  return -1;
}

export function findHeaderRow(rows) {
  const scanLimit = Math.min(rows.length, 15);
  for (let i = 0; i < scanLimit; i++) {
    const norm = rows[i].map(normalizeHeader);
    const hasSym = norm.some((h) =>
      ['symbol', 'sym', 'tradingsymbol', 'trading_symbol', 'scrip', 'scrip_name', 'stock', 'ticker', 'instrument'].includes(h)
    );
    const hasQtyOrPrice = norm.some(
      (h) => h.includes('qty') || h.includes('quantity') || h.includes('price') || h.includes('date')
    );
    if (hasSym && hasQtyOrPrice) return { headerIdx: i, headers: norm };
  }
  return null;
}
