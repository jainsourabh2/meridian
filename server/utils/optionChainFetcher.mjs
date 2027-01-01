import * as store from '../../db.mjs';
import { getIstDateAndHhmm } from '../../src/utils/intradayStrategies.js';
import { OPTION_CHAIN_UNDERLYINGS, analyzeOptionChain, computeDaysToExpiry } from '../../src/utils/optionChainAnalytics.js';
import { optNum } from '../../src/utils/safePrimitives.js';
import {
  fetchKiteFullQuotes,
  fetchKiteHistoricalDailyWithOi,
  fetchKiteNfoInstrumentsCsv,
  isKiteSessionActive,
  onKiteSessionActivated,
  onKiteSessionCleared,
  scheduleKiteHistoricalSlot,
} from './kiteConnect.mjs';
import {
  ensureIndmoneyIndexMap,
  fetchIndmoneyFullQuotes,
  isIndmoneySessionActive,
} from './indmoneyApi.mjs';
import { getIndmoneyNfoIndexMaster, parseIndmoneyNfoIndexMasterCsv } from './optionChainIndmoney.mjs';
import {
  POST_CLOSE_OC_SIGNAL_HHMM,
  createNextDaySignalGenerator,
  getStoredNextDaySignals,
  hasScheduledNextDaySignalsForDay,
} from './optionChainNextDay.mjs';
import { setIndmoneyOptionChainSubscriptions } from './indmoneyTicker.mjs';
import { setKiteOptionChainSubscriptions } from './kiteTicker.mjs';
import { isStrictIsoDate } from '../../db/helpers.mjs';
import { parseKiteTimestampMs } from './kiteParsers.mjs';

const MASTER_META_KEY = 'option_chain_nfo_master_json';
const PREVOI_META_KEY = 'option_chain_prevoi_json';
const SNAP_META_KEYS = {
  NIFTY: 'option_chain_snap_nifty_json',
  BANKNIFTY: 'option_chain_snap_banknifty_json',
};

export {
  POST_CLOSE_OC_SIGNAL_HHMM,
  getStoredNextDaySignals,
  hasScheduledNextDaySignalsForDay,
  parseIndmoneyNfoIndexMasterCsv,
};

const VALID_EXPIRY_RE = /^\d{4}-\d{2}-\d{2}$/;
const LIVE_CACHE_TTL_MS = 15_000;
const QUOTE_STRIKE_BUFFER = 26; // ±26 strikes fetched around spot for full OI wall, Max Pain & GEX accuracy
const PREVOI_HYDRATE_RADIUS = 8; // ±8 strikes around ATM hydrated for exact prev-close Change-in-OI
const MAX_LIVE_CACHE_ENTRIES = 24;

let memNfoMaster = null;
let inflightNfoMaster = null;
let memPrevOi = null; // { day: 'YYYY-MM-DD', byToken: { [tok]: { prevOi, refDay } } }
const liveResponseCache = new Map(); // `${symbol}|${chosenExpiry}` -> { ts, payload }
const inflightChainPulls = new Map(); // `${symbol}|${chosenExpiry}` -> Promise
const activePrevOiHydrations = new Set(); // `${sym}:${expiry}:${day}`
const lastSpotHints = new Map(); // sym -> { spot, ts }

function clearOptionChainLiveCaches() {
  liveResponseCache.clear();
  lastSpotHints.clear();
}

onKiteSessionCleared(clearOptionChainLiveCaches);
onKiteSessionActivated(clearOptionChainLiveCaches);

function normalizeSymbol(raw) {
  const s = String(raw || 'NIFTY').trim().toUpperCase().replace(/\s+/g, '');
  if (s === 'BANKNIFTY' || s === 'NIFTYBANK' || s === 'BNF') return 'BANKNIFTY';
  return 'NIFTY';
}

function clampStrikeWindow(raw) {
  const n = optNum(raw);
  if (n == null) return 15;
  return Math.max(6, Math.min(25, Math.round(n)));
}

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

/**
 * Parse Kite NFO instruments CSV keeping ONLY NIFTY & BANKNIFTY options (CE/PE) and futures (FUT).
 */
export function parseNfoIndexMasterCsv(csvText, todayIst) {
  const text = String(csvText || '');
  const lines = text.split(/\r?\n/);
  if (lines.length < 2) return null;
  const header = parseCsvRow(lines[0]).map((h) => h.trim().toLowerCase());
  const idxToken = header.indexOf('instrument_token');
  const idxTsym = header.indexOf('tradingsymbol');
  const idxName = header.indexOf('name');
  const idxExpiry = header.indexOf('expiry');
  const idxStrike = header.indexOf('strike');
  const idxLot = header.indexOf('lot_size');
  const idxType = header.indexOf('instrument_type');
  if (idxToken < 0 || idxTsym < 0 || idxName < 0 || idxExpiry < 0 || idxStrike < 0 || idxLot < 0 || idxType < 0) {
    return null;
  }

  const symbols = {
    NIFTY: { lotSize: OPTION_CHAIN_UNDERLYINGS.NIFTY.defaultLotSize, futures: [], expiriesSet: new Set(), byExpiry: Object.create(null) },
    BANKNIFTY: { lotSize: OPTION_CHAIN_UNDERLYINGS.BANKNIFTY.defaultLotSize, futures: [], expiriesSet: new Set(), byExpiry: Object.create(null) },
  };

  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line || (!line.includes('NIFTY') && !line.includes('BANKNIFTY'))) continue;
    const cols = parseCsvRow(line);
    const name = String(cols[idxName] || '').trim().toUpperCase();
    if (name !== 'NIFTY' && name !== 'BANKNIFTY') continue;
    const instType = String(cols[idxType] || '').trim().toUpperCase();
    if (instType !== 'CE' && instType !== 'PE' && instType !== 'FUT') continue;
    const expiry = String(cols[idxExpiry] || '').trim();
    if (!VALID_EXPIRY_RE.test(expiry)) continue;
    const token = Math.trunc(optNum(cols[idxToken]) ?? 0);
    const tradingsymbol = String(cols[idxTsym] || '').trim().toUpperCase();
    const lotSize = Math.max(1, Math.trunc(optNum(cols[idxLot]) ?? symbols[name].lotSize));
    if (!token || !tradingsymbol) continue;

    const bucket = symbols[name];
    if (instType === 'FUT') {
      bucket.futures.push({ token, tradingsymbol, expiry, lotSize });
      continue;
    }

    const strike = optNum(cols[idxStrike]);
    if (strike == null || strike <= 0) continue;
    bucket.expiriesSet.add(expiry);
    if (!bucket.byExpiry[expiry]) bucket.byExpiry[expiry] = [];
    // Compact tuple: [strike, 'C'|'P', token, tradingsymbol, lotSize]
    bucket.byExpiry[expiry].push([strike, instType === 'CE' ? 'C' : 'P', token, tradingsymbol, lotSize]);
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

async function getNfoIndexMaster({ forceRefresh = false } = {}) {
  const { day: todayIst } = getIstDateAndHhmm(new Date());
  if (!forceRefresh && memNfoMaster && memNfoMaster.day === todayIst) {
    return { ok: true, master: memNfoMaster, source: 'memory' };
  }
  if (!forceRefresh && !memNfoMaster && typeof store.getOptionChainMeta === 'function') {
    const saved = store.getOptionChainMeta(MASTER_META_KEY);
    if (saved && saved.day === todayIst && saved.symbols?.NIFTY?.expiries?.length) {
      memNfoMaster = saved;
      return { ok: true, master: saved, source: 'sqlite' };
    }
  }
  if (inflightNfoMaster) return inflightNfoMaster;

  inflightNfoMaster = (async () => {
    const csvResp = await fetchKiteNfoInstrumentsCsv();
    if (csvResp.ok) {
      const parsed = parseNfoIndexMasterCsv(csvResp.csv, todayIst);
      if (parsed) {
        memNfoMaster = parsed;
        try {
          if (typeof store.saveOptionChainMeta === 'function') {
            store.saveOptionChainMeta(MASTER_META_KEY, parsed);
          }
        } catch {}
        return { ok: true, master: parsed, source: 'kite_nfo_live' };
      }
    }
    // Fallback to any persisted master if download failed
    const fallback = memNfoMaster || (typeof store.getOptionChainMeta === 'function' ? store.getOptionChainMeta(MASTER_META_KEY) : null);
    if (fallback?.symbols?.NIFTY?.expiries?.length) {
      memNfoMaster = fallback;
      return { ok: true, master: fallback, source: 'sqlite_stale', warning: csvResp.error || 'Using cached NFO contract master.' };
    }
    return { ok: false, error: csvResp.error || 'Unable to load Kite NFO instruments master.' };
  })().finally(() => {
    inflightNfoMaster = null;
  });
  return inflightNfoMaster;
}

function registerWsForTrimmedAnalysis({ provider, symbol, spotCodeOrToken, vixCodeOrToken, futCodeOrToken, trimmedAnalysis }) {
  const rows = Array.isArray(trimmedAnalysis?.rows) ? trimmedAnalysis.rows : [];
  const contracts = [];
  for (const r of rows) {
    if (r?.ce?.token) contracts.push({ token: r.ce.token });
    if (r?.pe?.token) contracts.push({ token: r.pe.token });
  }
  let subscribedCount = 0;
  if (provider === 'indmoney') {
    subscribedCount = setIndmoneyOptionChainSubscriptions({
      symbol,
      spotCode: spotCodeOrToken,
      vixCode: vixCodeOrToken,
      futCode: futCodeOrToken,
      contracts,
    });
  } else if (provider === 'kite') {
    subscribedCount = setKiteOptionChainSubscriptions({
      symbol,
      spotToken: spotCodeOrToken,
      vixToken: vixCodeOrToken,
      futToken: futCodeOrToken,
      contracts,
    });
  }
  return {
    provider,
    spotKey: `OC:SPOT:${symbol}`,
    vixKey: 'OC:VIX',
    futureKey: `OC:FUT:${symbol}`,
    strikePrefix: 'OC:OPT:',
    subscribedCount,
    mode: 'full+quote',
  };
}

function getActiveExpiriesList(rawExpiries, now = new Date()) {
  const { day: todayIst, hhmm } = getIstDateAndHhmm(now);
  const sorted = [...new Set((Array.isArray(rawExpiries) ? rawExpiries : []).filter((e) => VALID_EXPIRY_RE.test(e)))].sort();
  if (!sorted.length) return [];

  // After 15:35 IST on expiry day, contracts expiring today are settled; auto-advance to next active expiry.
  const filtered = sorted.filter((exp) => (hhmm >= '15:35' ? exp > todayIst : exp >= todayIst));
  const list = filtered.length ? filtered : sorted.filter((exp) => exp >= todayIst);
  const final = list.length ? list : [sorted[sorted.length - 1]];

  // Mark the last expiry of each YYYY-MM as Monthly
  const lastOfMonth = new Map();
  for (const exp of final) {
    lastOfMonth.set(exp.slice(0, 7), exp);
  }
  return final.map((exp) => ({
    expiry: exp,
    dte: computeDaysToExpiry(exp, now),
    isMonthly: lastOfMonth.get(exp.slice(0, 7)) === exp,
  }));
}

function getPrevOiStore(todayIst) {
  if (memPrevOi && memPrevOi.day === todayIst) return memPrevOi;
  const saved = typeof store.getOptionChainMeta === 'function' ? store.getOptionChainMeta(PREVOI_META_KEY) : null;
  if (saved && saved.day === todayIst && saved.byToken && typeof saved.byToken === 'object') {
    memPrevOi = { day: todayIst, byToken: { ...saved.byToken } };
    return memPrevOi;
  }
  memPrevOi = { day: todayIst, byToken: {} };
  return memPrevOi;
}

function persistPrevOiStore(todayIst) {
  if (!memPrevOi || memPrevOi.day !== todayIst) return;
  try {
    // Keep cache bounded to most recent 800 tokens
    const entries = Object.entries(memPrevOi.byToken);
    const trimmed = entries.length > 800 ? Object.fromEntries(entries.slice(-800)) : memPrevOi.byToken;
    memPrevOi.byToken = trimmed;
    if (typeof store.saveOptionChainMeta === 'function') {
      store.saveOptionChainMeta(PREVOI_META_KEY, { day: todayIst, byToken: trimmed });
    }
  } catch {}
}

function getQuoteIstDay(quoteObj, fallbackDay) {
  const tsRaw = quoteObj?.timestamp || quoteObj?.last_trade_time || '';
  const ms = parseKiteTimestampMs(tsRaw);
  if (Number.isFinite(ms)) {
    const d = getIstDateAndHhmm(new Date(ms)).day;
    if (VALID_EXPIRY_RE.test(d)) return d;
  }
  return fallbackDay;
}

/**
 * Non-blocking background hydration of exact previous-session closing OI via Kite Historical 1D (?oi=1),
 * strictly paced under Zerodha's 3 req/sec limit via scheduleKiteHistoricalSlot.
 */
function triggerPrevOiHydration(symbol, expiry, contractsToHydrate, quoteSessionDay) {
  const sessionDay = quoteSessionDay || getIstDateAndHhmm(new Date()).day;
  const jobKey = `${symbol}:${expiry}:${sessionDay}`;
  if (activePrevOiHydrations.has(jobKey) || !isKiteSessionActive() || !contractsToHydrate.length) return;
  activePrevOiHydrations.add(jobKey);

  (async () => {
    const storeObj = getPrevOiStore(sessionDay);
    let updatedCount = 0;
    try {
      for (const item of contractsToHydrate) {
        if (!isKiteSessionActive() || memPrevOi?.day !== sessionDay) break;
        const tokKey = String(item.token);
        if (Object.hasOwn(storeObj.byToken, tokKey)) continue;
        const okSlot = await scheduleKiteHistoricalSlot();
        if (!okSlot || memPrevOi?.day !== sessionDay) break;
        const resp = await fetchKiteHistoricalDailyWithOi(item.token, { lookbackDays: 10 });
        if (!resp.ok) {
          if (resp.tokenExpired) break;
          continue;
        }
        const candles = Array.isArray(resp.candles) ? resp.candles : [];
        let prevOi = 0;
        let foundPrior = false;
        for (let i = candles.length - 1; i >= 0; i -= 1) {
          const bar = candles[i];
          if (!Array.isArray(bar) || bar.length < 7) continue;
          const ms = parseKiteTimestampMs(bar[0]);
          if (!Number.isFinite(ms)) continue;
          const cDay = getIstDateAndHhmm(new Date(ms)).day;
          if (cDay && cDay < sessionDay) {
            prevOi = Math.max(0, Math.round(optNum(bar[6]) ?? 0));
            foundPrior = true;
            break;
          }
        }
        // If contract only started trading on sessionDay, prevOi is 0
        storeObj.byToken[tokKey] = foundPrior ? prevOi : 0;
        updatedCount += 1;
      }
      if (updatedCount > 0) {
        persistPrevOiStore(sessionDay);
        // Clear short-lived live response cache for this symbol/expiry so next read reflects exact prevOi
        liveResponseCache.delete(`${symbol}|${expiry}`);
      }
    } catch {
      // Non-fatal background enrichment
    } finally {
      activePrevOiHydrations.delete(jobKey);
    }
  })();
}

function buildQuoteLeg(tuple, quoteObj, prevOiLookup) {
  const [strike, typeChar, token, tradingsymbol, lotSize] = tuple;
  const q = quoteObj || {};
  const ltp = optNum(q.last_price) ?? 0;
  const prevClose = optNum(q.ohlc?.close);
  const open = optNum(q.ohlc?.open);
  const high = optNum(q.ohlc?.high);
  const low = optNum(q.ohlc?.low);
  const oi = Math.max(0, Math.round(optNum(q.oi) ?? 0));
  const oiDayHigh = optNum(q.oi_day_high);
  const oiDayLow = optNum(q.oi_day_low);
  const volume = Math.max(0, Math.round(optNum(q.volume) ?? 0));
  const buyDepth = Array.isArray(q.depth?.buy) ? q.depth.buy[0] : null;
  const sellDepth = Array.isArray(q.depth?.sell) ? q.depth.sell[0] : null;
  const bid = optNum(buyDepth?.price);
  const ask = optNum(sellDepth?.price);
  const bidQty = optNum(buyDepth?.quantity);
  const askQty = optNum(sellDepth?.quantity);
  const prevOi = Object.hasOwn(prevOiLookup, String(token)) ? optNum(prevOiLookup[String(token)]) : null;
  let chgOi = null;
  if (prevOi != null) {
    chgOi = Math.round(oi - prevOi);
  } else if (oiDayLow != null && oiDayHigh != null && oiDayHigh > oiDayLow) {
    // Intraday OI swing proxy only while exact prev-session EOD OI hydrates in background
    const fromLow = oi - oiDayLow;
    const fromHigh = oiDayHigh - oi;
    chgOi = fromLow >= fromHigh ? Math.round(fromLow) : -Math.round(fromHigh);
  }

  return {
    strike,
    type: typeChar === 'C' ? 'CE' : 'PE',
    token,
    tradingsymbol,
    lotSize,
    ltp,
    prevClose,
    open,
    high,
    low,
    oi,
    prevOi,
    chgOi,
    oiDayHigh,
    oiDayLow,
    volume,
    bid,
    ask,
    bidQty,
    askQty,
  };
}

function trimAnalysisRowsToWindow(analysis, strikeWindow) {
  if (!analysis || !Array.isArray(analysis.rows) || !analysis.rows.length) return analysis;
  const rows = analysis.rows;
  let atmIdx = rows.findIndex((r) => r.isAtm);
  if (atmIdx < 0) atmIdx = Math.floor(rows.length / 2);
  const start = Math.max(0, atmIdx - strikeWindow);
  const end = Math.min(rows.length, atmIdx + strikeWindow + 1);
  return {
    ...analysis,
    totalStrikesAnalyzed: rows.length,
    displayedStrikeWindow: strikeWindow,
    rows: rows.slice(start, end),
  };
}

function selectContractsAroundSpot(allTuples, centerSpot, strikeStep, radius) {
  const strikes = [...new Set(allTuples.map((t) => t[0]))].sort((a, b) => a - b);
  if (!strikes.length) return [];
  let centerIdx = 0;
  let bestDist = Infinity;
  for (let i = 0; i < strikes.length; i += 1) {
    const d = Math.abs(strikes[i] - centerSpot);
    if (d < bestDist) {
      bestDist = d;
      centerIdx = i;
    }
  }
  const loIdx = Math.max(0, centerIdx - radius);
  const hiIdx = Math.min(strikes.length - 1, centerIdx + radius);
  const minK = strikes[loIdx];
  const maxK = strikes[hiIdx];
  // Prefer canonical step strikes (e.g. multiples of 50 for Nifty, 100 for BankNifty) if available
  const selected = allTuples.filter((t) => t[0] >= minK && t[0] <= maxK);
  return selected.length ? selected : allTuples.slice(0, radius * 4);
}

function loadCachedSnapshotFallback(symbol, strikeWindow, reason) {
  const metaKey = SNAP_META_KEYS[symbol];
  const snap = metaKey && typeof store.getOptionChainMeta === 'function' ? store.getOptionChainMeta(metaKey) : null;
  if (!snap || !snap.rawInput || !snap.rawInput.spot) return null;
  const parsedSnapMs = Date.parse(snap.fetchedAt || '');
  const snapDate = Number.isFinite(parsedSnapMs) ? new Date(parsedSnapMs) : new Date();
  const analysis = trimAnalysisRowsToWindow(analyzeOptionChain({ ...snap.rawInput, nowDate: snapDate }), strikeWindow);
  return {
    ok: true,
    symbol,
    expiry: snap.expiry,
    expiries: Array.isArray(snap.expiries) ? snap.expiries : [{ expiry: snap.expiry, dte: analysis.daysToExpiry, isMonthly: false }],
    fetchedAt: snap.fetchedAt,
    source: 'kite_cached_snapshot',
    isLive: false,
    prevOiHydrating: false,
    staleWarning: reason || 'Zerodha Kite Connect daily session is inactive — showing last verified Option Chain snapshot.',
    analysis,
  };
}

function setLiveCacheEntry(key, payload) {
  if (liveResponseCache.has(key)) {
    liveResponseCache.delete(key);
  } else if (liveResponseCache.size >= MAX_LIVE_CACHE_ENTRIES) {
    const oldestKey = liveResponseCache.keys().next().value;
    if (oldestKey) liveResponseCache.delete(oldestKey);
  }
  liveResponseCache.set(key, { ts: Date.now(), payload });
}

/**
 * Fetch and deeply analyze the live Option Chain for NIFTY or BANKNIFTY via official Zerodha Kite Connect NFO.
 */
export async function getOptionChainAnalysis({ symbol: rawSymbol = 'NIFTY', expiry: rawExpiry = '', strikes: rawStrikes = 15, force = false } = {}) {
  const symbol = normalizeSymbol(rawSymbol);
  const spec = OPTION_CHAIN_UNDERLYINGS[symbol];
  const strikeWindow = clampStrikeWindow(rawStrikes);
  const rawExpStr = String(rawExpiry || '').trim();
  const requestedExpiry = isStrictIsoDate(rawExpStr) ? rawExpStr : '';

  const kiteActive = isKiteSessionActive();
  const indActive = isIndmoneySessionActive();

  if (!kiteActive && !indActive) {
    liveResponseCache.clear();
    const fallback = loadCachedSnapshotFallback(
      symbol,
      strikeWindow,
      'Neither Zerodha Kite Connect nor INDmoney API session is active. Connect via Account → Connected Brokers for live Option Chain quotes.'
    );
    if (fallback) return fallback;
    return {
      ok: false,
      code: 'KITE_SESSION_INACTIVE',
      error: 'An active Zerodha Kite Connect or INDmoney API session is required to pull live NIFTY / BANKNIFTY Option Chain quotes.',
    };
  }

  // INDmoney Live Option Chain + WebSocket path when Kite Connect is not active
  if (!kiteActive && indActive) {
    const now = new Date();
    const { day: todayIst, hhmm } = getIstDateAndHhmm(now);
    const [masterRes, idxMap] = await Promise.all([
      getIndmoneyNfoIndexMaster({ forceRefresh: false }),
      ensureIndmoneyIndexMap({ force: false }),
    ]);
    if (!masterRes.ok || !masterRes.master?.symbols?.[symbol]) {
      const fb = loadCachedSnapshotFallback(symbol, strikeWindow, masterRes.error);
      if (fb) return fb;
      return { ok: false, error: masterRes.error || 'Failed to load INDmoney NFO option contracts.' };
    }
    const symMaster = masterRes.master.symbols[symbol];
    const expiries = getActiveExpiriesList(symMaster.expiries, now);
    if (!expiries.length) {
      const fb = loadCachedSnapshotFallback(symbol, strikeWindow, 'No active expiries found in INDmoney F&O contract master.');
      if (fb) return fb;
      return { ok: false, error: `No active option expiries found for ${spec.label}.` };
    }
    const validExpirySet = new Set(expiries.map((e) => e.expiry));
    const chosenExpiry = requestedExpiry && validExpirySet.has(requestedExpiry) ? requestedExpiry : expiries[0].expiry;
    const isFrontExpiry = chosenExpiry === expiries[0].expiry;
    const allTuples = Array.isArray(symMaster.contractsByExpiry?.[chosenExpiry]) ? symMaster.contractsByExpiry[chosenExpiry] : [];
    if (!allTuples.length) {
      return { ok: false, error: `No option contracts available for ${spec.label} expiry ${chosenExpiry}.` };
    }

    const spotCode = idxMap.get(symbol === 'BANKNIFTY' ? 'BANK NIFTY' : 'NIFTY 50')
      || (symbol === 'BANKNIFTY' ? 'NIDX_40000003' : 'NIDX_40000001');
    const vixCode = idxMap.get('INDIA VIX') || 'NIDX_40000107';
    const activeFuture = (symMaster.futures || []).find((f) => (hhmm >= '15:35' ? f.expiry > todayIst : f.expiry >= todayIst))
      || (symMaster.futures || []).find((f) => f.expiry >= todayIst)
      || symMaster.futures?.[0]
      || null;
    const futCode = activeFuture?.token ? `NFO_${activeFuture.token}` : '';

    const canonicalKey = `ind|${symbol}|${chosenExpiry}`;
    if (!force) {
      const cached = liveResponseCache.get(canonicalKey);
      if (cached && (Date.now() - cached.ts) < LIVE_CACHE_TTL_MS) {
        const trimmed = trimAnalysisRowsToWindow(cached.payload.fullAnalysis, strikeWindow);
        const wsMeta = registerWsForTrimmedAnalysis({
          provider: 'indmoney',
          symbol,
          spotCodeOrToken: spotCode,
          vixCodeOrToken: vixCode,
          futCodeOrToken: futCode,
          trimmedAnalysis: trimmed,
        });
        return { ...cached.payload, wsMeta, analysis: trimmed, fullAnalysis: undefined };
      }
    } else {
      liveResponseCache.delete(canonicalKey);
    }

    if (inflightChainPulls.has(canonicalKey)) {
      const baseRes = await inflightChainPulls.get(canonicalKey);
      if (!baseRes?.ok) return baseRes;
      const trimmed = trimAnalysisRowsToWindow(baseRes.fullAnalysis || baseRes.analysis, strikeWindow);
      const wsMeta = registerWsForTrimmedAnalysis({
        provider: 'indmoney',
        symbol,
        spotCodeOrToken: spotCode,
        vixCodeOrToken: vixCode,
        futCodeOrToken: futCode,
        trimmedAnalysis: trimmed,
      });
      return { ...baseRes, wsMeta, analysis: trimmed, fullAnalysis: undefined };
    }

    const pullPromise = (async () => {
      const pullNow = new Date();
      const baseCodes = [spotCode, vixCode];
      if (futCode) baseCodes.push(futCode);

      let quoteData = {};
      let spotQuote = null;
      let selectedTuples = [];
      const hint = lastSpotHints.get(symbol);
      const hasFreshHint = hint && hint.spot > 0 && (Date.now() - hint.ts) < 15 * 60_000;

      if (hasFreshHint) {
        selectedTuples = selectContractsAroundSpot(allTuples, hint.spot, spec.strikeStep, QUOTE_STRIKE_BUFFER);
        const allCodes = [...baseCodes, ...selectedTuples.map((t) => `NFO_${t[2]}`)];
        const qResp = await fetchIndmoneyFullQuotes(allCodes);
        if (!qResp.ok) {
          const fb = loadCachedSnapshotFallback(symbol, strikeWindow, qResp.error);
          if (fb) return fb;
          return { ok: false, error: qResp.error || 'INDmoney quote request failed.' };
        }
        quoteData = qResp.data || {};
        spotQuote = quoteData[spotCode] || null;
        const liveSpot = optNum(spotQuote?.last_price) ?? optNum(spotQuote?.ohlc?.close) ?? 0;
        if (liveSpot > 0 && Math.abs(liveSpot - hint.spot) > spec.strikeStep * 6) {
          const nextTuples = selectContractsAroundSpot(allTuples, liveSpot, spec.strikeStep, QUOTE_STRIKE_BUFFER);
          const qResp2 = await fetchIndmoneyFullQuotes(nextTuples.map((t) => `NFO_${t[2]}`));
          if (qResp2.ok && qResp2.data) {
            selectedTuples = nextTuples;
            Object.assign(quoteData, qResp2.data);
          }
        }
      } else {
        const baseResp = await fetchIndmoneyFullQuotes(baseCodes);
        if (!baseResp.ok) {
          const fb = loadCachedSnapshotFallback(symbol, strikeWindow, baseResp.error);
          if (fb) return fb;
          return { ok: false, error: baseResp.error || 'INDmoney spot quote request failed.' };
        }
        quoteData = { ...(baseResp.data || {}) };
        spotQuote = quoteData[spotCode] || null;
        const liveSpot = optNum(spotQuote?.last_price) ?? optNum(spotQuote?.ohlc?.close) ?? 0;
        if (liveSpot <= 0) {
          const fb = loadCachedSnapshotFallback(symbol, strikeWindow, `Spot price unavailable for ${spec.label}.`);
          if (fb) return fb;
          return { ok: false, error: `Live spot price unavailable for ${spec.label}.` };
        }
        selectedTuples = selectContractsAroundSpot(allTuples, liveSpot, spec.strikeStep, QUOTE_STRIKE_BUFFER);
        const optResp = await fetchIndmoneyFullQuotes(selectedTuples.map((t) => `NFO_${t[2]}`));
        if (!optResp.ok) {
          const fb = loadCachedSnapshotFallback(symbol, strikeWindow, optResp.error);
          if (fb) return fb;
          return { ok: false, error: optResp.error || 'INDmoney option quotes failed.' };
        }
        Object.assign(quoteData, optResp.data || {});
      }

      const spotLtp = optNum(spotQuote?.last_price) ?? optNum(spotQuote?.ohlc?.close) ?? 0;
      if (spotLtp <= 0) {
        const fb = loadCachedSnapshotFallback(symbol, strikeWindow, `Live spot price unavailable for ${spec.label}.`);
        if (fb) return fb;
        return { ok: false, error: `Live spot price unavailable for ${spec.label}.` };
      }
      lastSpotHints.set(symbol, { spot: spotLtp, ts: Date.now() });

      const vixQuote = quoteData[vixCode] || null;
      const futQuote = futCode ? quoteData[futCode] || null : null;

      // Derive exact prevOi from INDmoney's official open_interest_change (%)
      const prevOiLookup = Object.create(null);
      for (const tuple of selectedTuples) {
        const secId = tuple[2];
        const q = quoteData[`NFO_${secId}`];
        const oi = optNum(q?.oi);
        const pct = optNum(q?.oi_change_pct);
        if (oi != null && oi >= 0 && pct != null && (1 + pct / 100) > 0.01) {
          prevOiLookup[String(secId)] = Math.max(0, Math.round(oi / (1 + pct / 100)));
        }
      }

      const byStrike = new Map();
      for (const tuple of selectedTuples) {
        const [strike, typeChar, secId] = tuple;
        const q = quoteData[`NFO_${secId}`];
        const leg = buildQuoteLeg(tuple, q, prevOiLookup);
        let entry = byStrike.get(strike);
        if (!entry) {
          entry = { strike, ce: null, pe: null };
          byStrike.set(strike, entry);
        }
        if (typeChar === 'C') entry.ce = leg;
        else entry.pe = leg;
      }
      const rawRows = [...byStrike.values()].sort((a, b) => a.strike - b.strike);
      const expiryLotSize = optNum(allTuples[0]?.[4]) || symMaster.lotSize || spec.defaultLotSize;

      const rawInput = {
        symbol,
        expiry: chosenExpiry,
        lotSize: expiryLotSize,
        spot: spotLtp,
        spotPrevClose: optNum(spotQuote?.ohlc?.close),
        spotOpen: optNum(spotQuote?.ohlc?.open),
        spotHigh: optNum(spotQuote?.ohlc?.high),
        spotLow: optNum(spotQuote?.ohlc?.low),
        future: activeFuture && futQuote
          ? {
              tradingsymbol: activeFuture.tradingsymbol,
              expiry: activeFuture.expiry,
              token: activeFuture.token,
              ltp: optNum(futQuote.last_price) ?? optNum(futQuote.ohlc?.close),
              oi: optNum(futQuote.oi) ?? 0,
              volume: optNum(futQuote.volume) ?? 0,
            }
          : null,
        vix: vixQuote
          ? {
              ltp: optNum(vixQuote.last_price) ?? optNum(vixQuote.ohlc?.close),
              prevClose: optNum(vixQuote.ohlc?.close),
            }
          : null,
        rawRows,
        oiChangeBasis: Object.keys(prevOiLookup).length > 0 ? 'prev_close' : 'none',
      };

      const fullAnalysis = analyzeOptionChain({ ...rawInput, nowDate: pullNow });
      const fetchedAt = pullNow.toISOString();

      if (isFrontExpiry && typeof store.saveOptionChainMeta === 'function') {
        try {
          store.saveOptionChainMeta(SNAP_META_KEYS[symbol], {
            symbol,
            expiry: chosenExpiry,
            expiries,
            fetchedAt,
            rawInput,
          });
        } catch {}
      }

      const payload = {
        ok: true,
        symbol,
        expiry: chosenExpiry,
        expiries,
        fetchedAt,
        source: 'indmoney_nfo_live',
        provider: 'indmoney',
        isLive: true,
        prevOiHydrating: false,
        staleWarning: masterRes.warning || null,
        fullAnalysis,
      };
      setLiveCacheEntry(canonicalKey, payload);
      return payload;
    })().finally(() => {
      inflightChainPulls.delete(canonicalKey);
    });

    inflightChainPulls.set(canonicalKey, pullPromise);
    const res = await pullPromise;
    if (!res?.ok) return res;
    const trimmed = trimAnalysisRowsToWindow(res.fullAnalysis || res.analysis, strikeWindow);
    const wsMeta = registerWsForTrimmedAnalysis({
      provider: 'indmoney',
      symbol,
      spotCodeOrToken: spotCode,
      vixCodeOrToken: vixCode,
      futCodeOrToken: futCode,
      trimmedAnalysis: trimmed,
    });
    return { ...res, wsMeta, analysis: trimmed, fullAnalysis: undefined };
  }

  // Resolve master & canonical chosenExpiry BEFORE cache/single-flight lookup so arbitrary
  // expiry strings or varying strikeWindow sizes can never bypass cache or Kite rate limits.
  const now = new Date();
  const { day: todayIst, hhmm } = getIstDateAndHhmm(now);
  const masterRes = await getNfoIndexMaster({ forceRefresh: false });
  if (!masterRes.ok || !masterRes.master?.symbols?.[symbol]) {
    const fb = loadCachedSnapshotFallback(symbol, strikeWindow, masterRes.error);
    if (fb) return fb;
    return { ok: false, error: masterRes.error || 'Failed to load NFO option contracts.' };
  }

  const symMaster = masterRes.master.symbols[symbol];
  const expiries = getActiveExpiriesList(symMaster.expiries, now);
  if (!expiries.length) {
    const fb = loadCachedSnapshotFallback(symbol, strikeWindow, 'No active expiries found in NFO contract master.');
    if (fb) return fb;
    return { ok: false, error: `No active option expiries found for ${spec.label}.` };
  }

  const validExpirySet = new Set(expiries.map((e) => e.expiry));
  const chosenExpiry = requestedExpiry && validExpirySet.has(requestedExpiry) ? requestedExpiry : expiries[0].expiry;
  const isFrontExpiry = chosenExpiry === expiries[0].expiry;
  const allTuples = Array.isArray(symMaster.contractsByExpiry?.[chosenExpiry]) ? symMaster.contractsByExpiry[chosenExpiry] : [];
  if (!allTuples.length) {
    return { ok: false, error: `No option contracts available for ${spec.label} expiry ${chosenExpiry}.` };
  }

  const canonicalKey = `${symbol}|${chosenExpiry}`;
  if (!force) {
    const cached = liveResponseCache.get(canonicalKey);
    if (cached && (Date.now() - cached.ts) < LIVE_CACHE_TTL_MS) {
      const trimmed = trimAnalysisRowsToWindow(cached.payload.fullAnalysis, strikeWindow);
      const wsMeta = registerWsForTrimmedAnalysis({
        provider: 'kite',
        symbol,
        spotCodeOrToken: symbol === 'BANKNIFTY' ? 260105 : 256265,
        vixCodeOrToken: 264969,
        futCodeOrToken: cached.payload.activeFutureToken || 0,
        trimmedAnalysis: trimmed,
      });
      return {
        ...cached.payload,
        wsMeta,
        analysis: trimmed,
        fullAnalysis: undefined,
      };
    }
  } else {
    liveResponseCache.delete(canonicalKey);
  }

  if (inflightChainPulls.has(canonicalKey)) {
    const baseRes = await inflightChainPulls.get(canonicalKey);
    if (!baseRes?.ok) return baseRes;
    const trimmed = trimAnalysisRowsToWindow(baseRes.fullAnalysis || baseRes.analysis, strikeWindow);
    const wsMeta = registerWsForTrimmedAnalysis({
      provider: 'kite',
      symbol,
      spotCodeOrToken: symbol === 'BANKNIFTY' ? 260105 : 256265,
      vixCodeOrToken: 264969,
      futCodeOrToken: baseRes.activeFutureToken || 0,
      trimmedAnalysis: trimmed,
    });
    return {
      ...baseRes,
      wsMeta,
      analysis: trimmed,
      fullAnalysis: undefined,
    };
  }

  const pullPromise = (async () => {
    const pullNow = new Date();
    // Nearest active future (skip settled same-day expiry future after 15:35 IST)
    const activeFuture = (symMaster.futures || []).find((f) => (hhmm >= '15:35' ? f.expiry > todayIst : f.expiry >= todayIst))
      || (symMaster.futures || []).find((f) => f.expiry >= todayIst)
      || symMaster.futures?.[0]
      || null;
    const baseKeys = [spec.spotInstrument, 'NSE:INDIA VIX'];
    if (activeFuture?.tradingsymbol) baseKeys.push(`NFO:${activeFuture.tradingsymbol}`);

    // If we have a recent spot hint (<15 min), fetch baseKeys + ±26 strikes in ONE single batched /quote call!
    let quoteData = {};
    let spotQuote = null;
    let selectedTuples = [];
    const hint = lastSpotHints.get(symbol);
    const hasFreshHint = hint && hint.spot > 0 && (Date.now() - hint.ts) < 15 * 60_000;

    if (hasFreshHint) {
      selectedTuples = selectContractsAroundSpot(allTuples, hint.spot, spec.strikeStep, QUOTE_STRIKE_BUFFER);
      const allKeys = [...baseKeys, ...selectedTuples.map((t) => `NFO:${t[3]}`)];
      const qResp = await fetchKiteFullQuotes(allKeys);
      if (!qResp.ok) {
        const fb = loadCachedSnapshotFallback(symbol, strikeWindow, qResp.error);
        if (fb) return fb;
        return { ok: false, tokenExpired: qResp.tokenExpired, error: qResp.error || 'Kite quote request failed.' };
      }
      quoteData = qResp.data || {};
      spotQuote = quoteData[spec.spotInstrument] || null;
      const liveSpot = optNum(spotQuote?.last_price) ?? optNum(spotQuote?.ohlc?.close) ?? 0;
      // If spot jumped far from our cached hint, re-center once — only replace selectedTuples when re-fetch succeeds
      if (liveSpot > 0 && Math.abs(liveSpot - hint.spot) > spec.strikeStep * 6) {
        const nextTuples = selectContractsAroundSpot(allTuples, liveSpot, spec.strikeStep, QUOTE_STRIKE_BUFFER);
        const qResp2 = await fetchKiteFullQuotes(nextTuples.map((t) => `NFO:${t[3]}`));
        if (qResp2.ok && qResp2.data) {
          selectedTuples = nextTuples;
          Object.assign(quoteData, qResp2.data);
        }
      }
    } else {
      // Cold start: Step 1 fetch Spot + VIX + Future (~120ms), Step 2 fetch ±26 centered option strikes (~180ms)
      const baseResp = await fetchKiteFullQuotes(baseKeys);
      if (!baseResp.ok) {
        const fb = loadCachedSnapshotFallback(symbol, strikeWindow, baseResp.error);
        if (fb) return fb;
        return { ok: false, tokenExpired: baseResp.tokenExpired, error: baseResp.error || 'Kite spot quote request failed.' };
      }
      quoteData = { ...(baseResp.data || {}) };
      spotQuote = quoteData[spec.spotInstrument] || null;
      const liveSpot = optNum(spotQuote?.last_price) ?? optNum(spotQuote?.ohlc?.close) ?? 0;
      if (liveSpot <= 0) {
        const fb = loadCachedSnapshotFallback(symbol, strikeWindow, `Spot price unavailable for ${spec.label}.`);
        if (fb) return fb;
        return { ok: false, error: `Live spot price unavailable for ${spec.label}.` };
      }
      selectedTuples = selectContractsAroundSpot(allTuples, liveSpot, spec.strikeStep, QUOTE_STRIKE_BUFFER);
      const optResp = await fetchKiteFullQuotes(selectedTuples.map((t) => `NFO:${t[3]}`));
      if (!optResp.ok) {
        const fb = loadCachedSnapshotFallback(symbol, strikeWindow, optResp.error);
        if (fb) return fb;
        return { ok: false, tokenExpired: optResp.tokenExpired, error: optResp.error || 'Kite option quotes failed.' };
      }
      Object.assign(quoteData, optResp.data || {});
    }

    const spotLtp = optNum(spotQuote?.last_price) ?? optNum(spotQuote?.ohlc?.close) ?? 0;
    if (spotLtp <= 0) {
      const fb = loadCachedSnapshotFallback(symbol, strikeWindow, `Live spot price unavailable for ${spec.label}.`);
      if (fb) return fb;
      return { ok: false, error: `Live spot price unavailable for ${spec.label}.` };
    }
    lastSpotHints.set(symbol, { spot: spotLtp, ts: Date.now() });

    const vixQuote = quoteData['NSE:INDIA VIX'] || null;
    const futQuote = activeFuture ? quoteData[`NFO:${activeFuture.tradingsymbol}`] || null : null;
    const quoteSessionDay = getQuoteIstDay(spotQuote, todayIst);

    const prevOiStore = getPrevOiStore(quoteSessionDay);
    const prevOiLookup = prevOiStore.byToken || {};

    // Group selected tuples by strike
    const byStrike = new Map();
    for (const tuple of selectedTuples) {
      const [strike, typeChar, , tradingsymbol] = tuple;
      const q = quoteData[`NFO:${tradingsymbol}`];
      const leg = buildQuoteLeg(tuple, q, prevOiLookup);
      let entry = byStrike.get(strike);
      if (!entry) {
        entry = { strike, ce: null, pe: null };
        byStrike.set(strike, entry);
      }
      if (typeChar === 'C') entry.ce = leg;
      else entry.pe = leg;
    }
    const rawRows = [...byStrike.values()].sort((a, b) => a.strike - b.strike);

    // Determine near-ATM contracts missing exact prevOi and trigger non-blocking background hydration
    let nearestAtmStrike = rawRows[0]?.strike || 0;
    let bestD = Infinity;
    for (const r of rawRows) {
      const d = Math.abs(r.strike - spotLtp);
      if (d < bestD) { bestD = d; nearestAtmStrike = r.strike; }
    }
    const atmIdx = rawRows.findIndex((r) => r.strike === nearestAtmStrike);
    const nearLo = Math.max(0, atmIdx - PREVOI_HYDRATE_RADIUS);
    const nearHi = Math.min(rawRows.length - 1, atmIdx + PREVOI_HYDRATE_RADIUS);
    const missingNearPrevOi = [];
    for (let i = nearLo; i <= nearHi; i += 1) {
      const r = rawRows[i];
      if (r.ce?.token && !Object.hasOwn(prevOiLookup, String(r.ce.token))) {
        missingNearPrevOi.push({ token: r.ce.token, tradingsymbol: r.ce.tradingsymbol });
      }
      if (r.pe?.token && !Object.hasOwn(prevOiLookup, String(r.pe.token))) {
        missingNearPrevOi.push({ token: r.pe.token, tradingsymbol: r.pe.tradingsymbol });
      }
    }
    const prevOiHydrating = missingNearPrevOi.length > 0;
    if (prevOiHydrating) {
      triggerPrevOiHydration(symbol, chosenExpiry, missingNearPrevOi, quoteSessionDay);
    }

    let nearWithPrevOi = 0;
    let nearTotal = 0;
    let anyIntradayChg = false;
    for (let i = nearLo; i <= nearHi; i += 1) {
      const r = rawRows[i];
      for (const leg of [r.ce, r.pe]) {
        if (!leg) continue;
        nearTotal += 1;
        if (leg.prevOi != null) nearWithPrevOi += 1;
        if (leg.chgOi != null) anyIntradayChg = true;
      }
    }
    const oiChangeBasis = nearTotal > 0 && nearWithPrevOi >= Math.ceil(nearTotal * 0.5)
      ? 'prev_close'
      : (anyIntradayChg ? 'intraday_range' : 'none');

    // Use expiry-specific lot size (allTuples[0][4]) to handle SEBI lot-size changes across expiries
    const expiryLotSize = optNum(allTuples[0]?.[4]) || symMaster.lotSize || spec.defaultLotSize;

    const rawInput = {
      symbol,
      expiry: chosenExpiry,
      lotSize: expiryLotSize,
      spot: spotLtp,
      spotPrevClose: optNum(spotQuote?.ohlc?.close),
      spotOpen: optNum(spotQuote?.ohlc?.open),
      spotHigh: optNum(spotQuote?.ohlc?.high),
      spotLow: optNum(spotQuote?.ohlc?.low),
      future: activeFuture && futQuote
        ? {
            tradingsymbol: activeFuture.tradingsymbol,
            expiry: activeFuture.expiry,
            ltp: optNum(futQuote.last_price) ?? optNum(futQuote.ohlc?.close),
            oi: optNum(futQuote.oi) ?? 0,
            volume: optNum(futQuote.volume) ?? 0,
          }
        : null,
      vix: vixQuote
        ? {
            ltp: optNum(vixQuote.last_price) ?? optNum(vixQuote.ohlc?.close),
            prevClose: optNum(vixQuote.ohlc?.close),
          }
        : null,
      rawRows,
      oiChangeBasis,
    };

    const fullAnalysis = analyzeOptionChain({ ...rawInput, nowDate: pullNow });
    const fetchedAt = pullNow.toISOString();

    // Persist verified snapshot for the front expiry in SQLite meta (zero new tables)
    if (isFrontExpiry && typeof store.saveOptionChainMeta === 'function') {
      try {
        store.saveOptionChainMeta(SNAP_META_KEYS[symbol], {
          symbol,
          expiry: chosenExpiry,
          expiries,
          fetchedAt,
          rawInput,
        });
      } catch {}
    }

    const payload = {
      ok: true,
      symbol,
      expiry: chosenExpiry,
      expiries,
      fetchedAt,
      source: 'kite_nfo_live',
      provider: 'kite',
      activeFutureToken: activeFuture?.token || 0,
      isLive: true,
      prevOiHydrating,
      staleWarning: masterRes.warning || null,
      fullAnalysis,
    };

    setLiveCacheEntry(canonicalKey, payload);
    return payload;
  })().finally(() => {
    inflightChainPulls.delete(canonicalKey);
  });

  inflightChainPulls.set(canonicalKey, pullPromise);
  const res = await pullPromise;
  if (!res?.ok) return res;
  const trimmed = trimAnalysisRowsToWindow(res.fullAnalysis || res.analysis, strikeWindow);
  const wsMeta = registerWsForTrimmedAnalysis({
    provider: 'kite',
    symbol,
    spotCodeOrToken: symbol === 'BANKNIFTY' ? 260105 : 256265,
    vixCodeOrToken: 264969,
    futCodeOrToken: res.activeFutureToken || 0,
    trimmedAnalysis: trimmed,
  });
  return {
    ...res,
    wsMeta,
    analysis: trimmed,
    fullAnalysis: undefined,
  };
}

export const generateDualIndexNextDaySignals = createNextDaySignalGenerator(getOptionChainAnalysis);
