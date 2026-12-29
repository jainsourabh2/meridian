import * as store from '../../db.mjs';
import { optNum } from '../../src/utils/safePrimitives.js';
import { getPinnedHttpsText, resolvePublicHttpsTarget } from './http.mjs';

const AMFI_URLS = [
  'https://portal.amfiindia.com/spages/NAVAll.txt',
  'https://www.amfiindia.com/spages/NAVAll.txt',
];
const ALLOWED_AMFI_HOSTS = new Set(['portal.amfiindia.com', 'www.amfiindia.com']);
const CACHE_TTL_MS = 6 * 3600_000;
const FAIL_COOLDOWN_MS = 120_000;
const MAX_BODY_BYTES = 14 * 1024 * 1024;

let amfiCache = { fetchedAt: 0, schemes: [], byCode: new Map() };
let amfiInflight = null;
let lastAmfiFailAt = 0;
let lastAmfiErr = null;

export function parseAmfiNavText(text) {
  const lines = (typeof text === 'string' ? text : '').split(/\r?\n/);
  const schemes = [];
  const byCode = new Map();
  let currentAmc = '';

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (!line.includes(';')) {
      if (!/^Open Ended|^Close Ended|^Interval Fund/i.test(line) && line.length < 100) {
        currentAmc = line;
      }
      continue;
    }
    const parts = line.split(';');
    if (parts.length < 6) continue;
    const code = parts[0].trim();
    if (!/^\d{4,10}$/.test(code)) continue;
    const isin = parts[1].trim();
    let name = '';
    let planHint = '';
    let nav = NaN;
    let date = '';
    if (parts.length >= 8) {
      const baseName = parts[3].trim();
      const planCol = parts[4].trim();
      const optCol = parts[5].trim();
      name = [baseName, planCol, optCol].filter((x) => x && x !== '-').join(' - ');
      planHint = `${planCol} ${baseName}`;
      nav = Number(parts[6].trim());
      date = parts[7].trim();
    } else {
      name = parts[3].trim();
      planHint = name;
      nav = Number(parts[4].trim());
      date = parts[5].trim();
    }
    if (!name || !Number.isFinite(nav) || nav <= 0) continue;
    const planType = /\bregular\b/i.test(planHint) && !/\bdirect\b/i.test(planHint) ? 'regular' : (/\bdirect\b/i.test(planHint) ? 'direct' : 'regular');
    const rec = { code, isin, name, nav, date, planType, amc: currentAmc };
    schemes.push(rec);
    byCode.set(code, rec);
  }
  return { schemes, byCode };
}

export async function loadAmfiCatalog(force = false) {
  if (!force && amfiCache.schemes.length > 0 && Date.now() - amfiCache.fetchedAt < CACHE_TTL_MS) {
    return amfiCache;
  }
  if (!force && lastAmfiFailAt > 0 && Date.now() - lastAmfiFailAt < FAIL_COOLDOWN_MS) {
    throw lastAmfiErr || new Error('AMFI feed temporarily unavailable');
  }
  if (amfiInflight) return amfiInflight;
  amfiInflight = (async () => {
    let lastErr = null;
    for (const url of AMFI_URLS) {
      try {
        const target = await resolvePublicHttpsTarget(url);
        if (!target || !ALLOWED_AMFI_HOSTS.has(target.hostname)) {
          throw new Error('Could not resolve AMFI host safely');
        }
        const text = await getPinnedHttpsText(target, 15_000, MAX_BODY_BYTES);
        const parsed = parseAmfiNavText(text);
        if (parsed.schemes.length === 0) throw new Error('AMFI feed returned 0 valid schemes');
        amfiCache = { fetchedAt: Date.now(), ...parsed };
        lastAmfiFailAt = 0;
        lastAmfiErr = null;
        return amfiCache;
      } catch (e) {
        lastErr = e;
      }
    }
    lastAmfiFailAt = Date.now();
    lastAmfiErr = lastErr || new Error('AMFI feed unavailable');
    throw lastAmfiErr;
  })().finally(() => {
    amfiInflight = null;
  });
  return amfiInflight;
}

export async function searchAmfiSchemes(query, limit = 25) {
  const q = String(query || '').trim().slice(0, 120).toLowerCase();
  if (q.length < 2) return [];
  const limRaw = optNum(limit);
  const safeLimit = limRaw != null && limRaw >= 1 ? Math.min(100, Math.floor(limRaw)) : 25;
  const catalog = await loadAmfiCatalog();
  const tokens = q.split(/\s+/).filter(Boolean).slice(0, 8);
  const out = [];
  const exact = catalog.byCode.get(q);
  if (exact) out.push(exact);
  for (const s of catalog.schemes) {
    if (exact && s.code === exact.code) continue;
    const hay = `${s.code} ${s.name} ${s.amc}`.toLowerCase();
    if (tokens.every((t) => hay.includes(t))) out.push(s);
    if (out.length >= safeLimit * 3) break;
  }
  return out.slice(0, safeLimit);
}

/**
 * Parses CAMS / KFintech CAS CSV or JSON holdings export into other_assets records.
 */
export function parseCasHoldingsText(rawText) {
  const text = (typeof rawText === 'string' ? rawText : '').replace(/^\uFEFF/, '').trim();
  if (!text) return { items: [], error: 'Empty CAS content' };
  if (text.length > 2 * 1024 * 1024) return { items: [], error: 'CAS payload too large (max 2MB)' };
  const MAX_CAS_VAL = 1e13;
  const MAX_CAS_UNITS = 1e12;
  const MAX_CAS_NAV = 1e9;

  // JSON format (casparser JSON or custom array)
  if (text.startsWith('{') || text.startsWith('[')) {
    try {
      const parsed = JSON.parse(text, store.safeJsonReviver);
      const items = [];
      const firstValidNum = (...vals) => {
        for (const v of vals) {
          const n = optNum(v);
          if (n !== null) return n;
        }
        return NaN;
      };
      const pickStr = (...vals) => {
        for (const v of vals) {
          if (typeof v === 'string' && v.trim()) return v.trim();
        }
        return '';
      };
      const pickTextOrNum = (...vals) => {
        for (const v of vals) {
          if (typeof v === 'string' && v.trim()) return v.trim();
          if (typeof v === 'number' && Number.isFinite(v)) return String(v);
        }
        return '';
      };
      const pushScheme = (sc, folioNum = '') => {
        if (items.length >= 200) return;
        if (!sc || typeof sc !== 'object' || Array.isArray(sc)) return;
        const name = pickStr(sc.scheme, sc.name, sc.scheme_name);
        if (!name || /^(?:grand\s+|portfolio\s+|net\s+)?total$|^sub[\s-]?total$/i.test(name)) return;
        const rawUnits = firstValidNum(sc.close, sc.units, sc.balance);
        const units = Number.isFinite(rawUnits) ? rawUnits : 0;
        const rawNav = firstValidNum(sc.valuation?.nav, sc.nav);
        const nav = Number.isFinite(rawNav) ? rawNav : 0;
        const rawCur = firstValidNum(sc.valuation?.value, sc.current, units > 0 && nav > 0 ? units * nav : NaN);
        const current = Number.isFinite(rawCur) ? rawCur : 0;
        const rawInv = firstValidNum(sc.valuation?.cost, sc.invested, sc.cost, current);
        const invested = Number.isFinite(rawInv) && rawInv >= 0 ? rawInv : current;
        if (!Number.isFinite(current) || current <= 0 || current > MAX_CAS_VAL) return;
        if (!Number.isFinite(invested) || invested > MAX_CAS_VAL) return;
        if (units > MAX_CAS_UNITS || nav > MAX_CAS_NAV) return;
        const planType = /\bdirect\b/i.test(name) ? 'direct' : 'regular';
        items.push({
          category: 'mutual_fund',
          name: name.slice(0, 120),
          folio: pickTextOrNum(sc.folio, folioNum).slice(0, 60),
          units: Number.isFinite(units) && units > 0 ? Number(units.toFixed(4)) : null,
          invested: Number.isFinite(invested) && invested >= 0 ? Number(invested.toFixed(2)) : Number(current.toFixed(2)),
          current: Number(current.toFixed(2)),
          amfiCode: pickTextOrNum(sc.amfi, sc.amfiCode).replace(/[^0-9]/g, '').slice(0, 12),
          planType,
          expenseRatio: planType === 'direct' ? 0.65 : 1.55,
          lastNav: Number.isFinite(nav) && nav > 0 ? nav : null,
        });
      };
      if (Array.isArray(parsed)) {
        for (const sc of parsed) pushScheme(sc);
      } else if (parsed && typeof parsed === 'object') {
        if (Array.isArray(parsed.folios)) {
          for (const f of parsed.folios) {
            if (!f || typeof f !== 'object') continue;
            for (const sc of Array.isArray(f.schemes) ? f.schemes : []) pushScheme(sc, f.folio ?? '');
          }
        } else if (Array.isArray(parsed.schemes)) {
          for (const sc of parsed.schemes) pushScheme(sc);
        }
      }
      return { items: items.slice(0, 200), error: items.length ? null : 'No mutual fund schemes found in CAS JSON' };
    } catch {
      return { items: [], error: 'Invalid JSON syntax in CAS upload' };
    }
  }

  // CSV format (CAMS / KFintech / Groww / Kuvera MF CSV)
  const MAX_COLS = 128;
  const MAX_ROWS = 5000;
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) return { items: [], error: 'CSV must include header row and at least one scheme row' };
  const splitCsv = (line) => {
    const out = [];
    let cur = '';
    let inQ = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQ && line[i + 1] === '"') { cur += '"'; i += 1; }
        else inQ = !inQ;
      } else if (ch === ',' && !inQ) {
        out.push(cur.trim());
        cur = '';
        if (out.length >= MAX_COLS) return out;
      } else {
        cur += ch;
      }
    }
    if (out.length < MAX_COLS) out.push(cur.trim());
    return out;
  };
  const hdrs = splitCsv(lines[0]).map((h) => h.toLowerCase().replace(/[^a-z0-9]/g, ''));
  const findCol = (names, { exclude = new Set(), skipDate = false } = {}) => {
    for (const n of names) {
      const idx = hdrs.findIndex((h, i) => !exclude.has(i) && (!skipDate || !h.includes('date')) && h.includes(n));
      if (idx >= 0) return idx;
    }
    return -1;
  };
  const iAmfi = findCol(['amfi', 'schemecode', 'code'], { skipDate: true });
  const exName = new Set(iAmfi >= 0 ? [iAmfi] : []);
  const iName = findCol(['schemename', 'fundname', 'name', 'scheme'], { exclude: exName });
  const iFolio = findCol(['folio', 'account']);
  const iUnits = findCol(['unit', 'balance', 'qty'], { skipDate: true });
  const iInv = findCol(['invested', 'cost', 'purchase'], { skipDate: true });
  const exCur = new Set(iInv >= 0 ? [iInv] : []);
  const iCur = findCol(['current', 'marketval', 'valuation', 'value'], { exclude: exCur, skipDate: true });
  const iNav = findCol(['nav'], { skipDate: true });
  if (iName < 0) return { items: [], error: 'Could not detect a Scheme/Fund Name column in CSV' };

  const cleanN = (s) => {
    const cleaned = String(s || '').trim().replace(/^(?:rs\.?|inr)\s*/i, '').replace(/[₹$,\s]/g, '').replace(/−/g, '-');
    if (!cleaned) return 0;
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : 0;
  };

  const items = [];
  const rowLimit = Math.min(lines.length, MAX_ROWS + 1);
  for (let r = 1; r < rowLimit && items.length < 200; r++) {
    const cols = splitCsv(lines[r]);
    const name = String(cols[iName] || '').trim();
    if (!name || /^(?:grand\s+|portfolio\s+|net\s+)?total$|^sub[\s-]?total$/i.test(name)) continue;
    const units = iUnits >= 0 ? cleanN(cols[iUnits]) : 0;
    const nav = iNav >= 0 ? cleanN(cols[iNav]) : 0;
    const prod = units > 0 && nav > 0 ? units * nav : 0;
    const rawCur = iCur >= 0 ? cleanN(cols[iCur]) : 0;
    const cur = rawCur > 0 ? rawCur : (Number.isFinite(prod) ? prod : 0);
    const inv = iInv >= 0 ? cleanN(cols[iInv]) : cur;
    if (cur <= 0 && inv <= 0) continue;
    if (cur > MAX_CAS_VAL || inv > MAX_CAS_VAL || units > MAX_CAS_UNITS || nav > MAX_CAS_NAV) continue;
    const planType = /\bdirect\b/i.test(name) ? 'direct' : 'regular';
    const safeCur = cur > 0 ? cur : inv;
    items.push({
      category: 'mutual_fund',
      name: name.slice(0, 120),
      folio: iFolio >= 0 ? String(cols[iFolio] || '').trim().slice(0, 60) : '',
      units: units > 0 ? Number(units.toFixed(4)) : null,
      invested: Number(Math.max(0, inv).toFixed(2)),
      current: Number(Math.max(0, safeCur).toFixed(2)),
      amfiCode: iAmfi >= 0 ? String(cols[iAmfi] || '').replace(/[^0-9]/g, '').slice(0, 12) : '',
      planType,
      expenseRatio: planType === 'direct' ? 0.65 : 1.55,
      lastNav: nav > 0 ? nav : null,
    });
  }
  return { items, error: items.length ? null : 'No valid mutual fund rows parsed from CSV' };
}
