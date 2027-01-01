/**
 * INDmoney / INDstocks NFO Option Chain Master Parser & Cache.
 * Parses /market/instruments?source=fno for NIFTY & BANKNIFTY OPTIDX/FUTIDX contracts
 * into Meridian's canonical option-chain master format.
 */
import * as store from '../../db.mjs';
import { isStrictIsoDate } from '../../db/helpers.mjs';
import { getIstDateAndHhmm } from '../../src/utils/intradayStrategies.js';
import { OPTION_CHAIN_UNDERLYINGS } from '../../src/utils/optionChainAnalytics.js';
import { optNum } from '../../src/utils/safePrimitives.js';
import { fetchIndmoneyNfoInstrumentsCsv } from './indmoneyApi.mjs';

const INDMONEY_MASTER_META_KEY = 'option_chain_indmoney_nfo_master_json';
const VALID_EXPIRY_RE = /^\d{4}-\d{2}-\d{2}$/;

let memIndmoneyNfoMaster = null;
let inflightIndmoneyNfoMaster = null;

function parseCsvRow(line) {
  const cols = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      cols.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  cols.push(cur);
  return cols;
}

function parseIndmoneyExpiryIso(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (VALID_EXPIRY_RE.test(s.slice(0, 10))) return s.slice(0, 10);
  const m = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(s);
  if (m) {
    const iso = `${m[3]}-${m[1]}-${m[2]}`;
    return isStrictIsoDate(iso) ? iso : '';
  }
  return '';
}

/**
 * Parse INDstocks F&O master CSV (/market/instruments?source=fno) keeping ONLY NIFTY & BANKNIFTY OPTIDX/FUTIDX.
 */
export function parseIndmoneyNfoIndexMasterCsv(csvText, todayIst) {
  const text = String(csvText || '');
  const lines = text.split(/\r?\n/);
  if (lines.length < 2) return null;
  const header = parseCsvRow(lines[0]).map((h) => h.trim().toUpperCase());
  const idxExch = header.indexOf('EXCH');
  const idxSecId = header.indexOf('SECURITY_ID');
  const idxInstName = header.indexOf('INSTRUMENT_NAME');
  const idxTsym = header.indexOf('TRADING_SYMBOL');
  const idxLot = header.indexOf('LOT_UNITS');
  const idxExpDate = header.indexOf('EXPIRY_DATE');
  const idxStrike = header.indexOf('STRIKE_PRICE');
  const idxOptType = header.indexOf('OPTION_TYPE');
  const idxUnderlying = header.indexOf('UNDERLYING_SCRIP_NAME');
  if (idxSecId < 0 || idxInstName < 0 || idxTsym < 0 || idxExpDate < 0 || idxUnderlying < 0) return null;

  const symbols = {
    NIFTY: { lotSize: OPTION_CHAIN_UNDERLYINGS.NIFTY.defaultLotSize, futures: [], expiriesSet: new Set(), byExpiry: Object.create(null) },
    BANKNIFTY: { lotSize: OPTION_CHAIN_UNDERLYINGS.BANKNIFTY.defaultLotSize, futures: [], expiriesSet: new Set(), byExpiry: Object.create(null) },
  };

  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line || (!line.includes('NIFTY') && !line.includes('BANKNIFTY'))) continue;
    const cols = parseCsvRow(line);
    if (idxExch >= 0 && String(cols[idxExch] || '').trim().toUpperCase() !== 'NSE') continue;
    const underlying = String(cols[idxUnderlying] || '').trim().toUpperCase();
    if (underlying !== 'NIFTY' && underlying !== 'BANKNIFTY') continue;
    const instName = String(cols[idxInstName] || '').trim().toUpperCase();
    if (instName !== 'OPTIDX' && instName !== 'FUTIDX') continue;
    const expiry = parseIndmoneyExpiryIso(cols[idxExpDate]);
    if (!expiry) continue;
    const secId = Math.trunc(optNum(cols[idxSecId]) ?? 0);
    const tradingsymbol = String(cols[idxTsym] || '').trim().toUpperCase();
    const lotSize = Math.max(1, Math.trunc(optNum(cols[idxLot]) ?? symbols[underlying].lotSize));
    if (!secId || !tradingsymbol) continue;

    const bucket = symbols[underlying];
    if (instName === 'FUTIDX') {
      bucket.futures.push({ token: secId, tradingsymbol, expiry, lotSize });
      continue;
    }

    const optType = idxOptType >= 0 ? String(cols[idxOptType] || '').trim().toUpperCase() : '';
    if (optType !== 'CE' && optType !== 'PE') continue;
    const strike = idxStrike >= 0 ? optNum(cols[idxStrike]) : null;
    if (strike == null || strike <= 0) continue;
    bucket.expiriesSet.add(expiry);
    if (!bucket.byExpiry[expiry]) bucket.byExpiry[expiry] = [];
    bucket.byExpiry[expiry].push([strike, optType === 'CE' ? 'C' : 'P', secId, tradingsymbol, lotSize]);
  }

  const outSymbols = {};
  for (const sym of ['NIFTY', 'BANKNIFTY']) {
    const b = symbols[sym];
    b.futures.sort((a, c) => a.expiry.localeCompare(c.expiry));
    const expiries = [...b.expiriesSet].sort((a, c) => a.localeCompare(c));
    const activeExpiries = expiries.filter((e) => !todayIst || e >= todayIst);
    const keepList = (activeExpiries.length ? activeExpiries : expiries).slice(0, 12);
    const contractsByExpiry = {};
    for (const exp of keepList) {
      contractsByExpiry[exp] = b.byExpiry[exp] || [];
    }
    const frontContracts = keepList.length ? contractsByExpiry[keepList[0]] : [];
    const detectedLot = frontContracts?.[0]?.[4] || b.futures[0]?.lotSize || b.lotSize;
    outSymbols[sym] = {
      lotSize: detectedLot,
      futures: b.futures.filter((f) => !todayIst || f.expiry >= todayIst).slice(0, 4),
      expiries: keepList,
      contractsByExpiry,
    };
  }

  if (!outSymbols.NIFTY.expiries.length && !outSymbols.BANKNIFTY.expiries.length) return null;
  return {
    day: todayIst || getIstDateAndHhmm(new Date()).day,
    fetchedAt: new Date().toISOString(),
    symbols: outSymbols,
  };
}

export async function getIndmoneyNfoIndexMaster({ forceRefresh = false } = {}) {
  const { day: todayIst } = getIstDateAndHhmm(new Date());
  if (!forceRefresh && memIndmoneyNfoMaster && memIndmoneyNfoMaster.day === todayIst) {
    return { ok: true, master: memIndmoneyNfoMaster, source: 'memory' };
  }
  if (!forceRefresh && !memIndmoneyNfoMaster && typeof store.getOptionChainMeta === 'function') {
    const saved = store.getOptionChainMeta(INDMONEY_MASTER_META_KEY);
    if (saved && saved.day === todayIst && saved.symbols?.NIFTY?.expiries?.length) {
      memIndmoneyNfoMaster = saved;
      return { ok: true, master: saved, source: 'sqlite' };
    }
  }
  if (inflightIndmoneyNfoMaster) return inflightIndmoneyNfoMaster;

  inflightIndmoneyNfoMaster = (async () => {
    const csvResp = await fetchIndmoneyNfoInstrumentsCsv();
    if (csvResp.ok) {
      const parsed = parseIndmoneyNfoIndexMasterCsv(csvResp.csv, todayIst);
      if (parsed) {
        memIndmoneyNfoMaster = parsed;
        try {
          if (typeof store.saveOptionChainMeta === 'function') {
            store.saveOptionChainMeta(INDMONEY_MASTER_META_KEY, parsed);
          }
        } catch {}
        return { ok: true, master: parsed, source: 'indmoney_nfo_live' };
      }
    }
    const fallback = memIndmoneyNfoMaster || (typeof store.getOptionChainMeta === 'function' ? store.getOptionChainMeta(INDMONEY_MASTER_META_KEY) : null);
    if (fallback?.symbols?.NIFTY?.expiries?.length) {
      memIndmoneyNfoMaster = fallback;
      return { ok: true, master: fallback, source: 'sqlite_stale', warning: csvResp.error || 'Using cached INDmoney F&O contract master.' };
    }
    return { ok: false, error: csvResp.error || 'Unable to load INDmoney F&O instruments master.' };
  })().finally(() => {
    inflightIndmoneyNfoMaster = null;
  });
  return inflightIndmoneyNfoMaster;
}
