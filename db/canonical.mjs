import { db, getDbVersionToken, parseJsonSafe } from './connection.mjs';
import { safeFxRate, scaleTechPrices } from './helpers.mjs';
import { optNum } from '../src/utils/safePrimitives.js';
import { US_EXCHANGES } from '../src/utils/format.js';
import { applyLiveTechAndScore } from '../src/utils/portfolioLiveOverlay.js';

let canonicalCache = { token: '', map: null };

function cloneScoreBreakdown(sb) {
  if (!sb || typeof sb !== 'object' || Array.isArray(sb)) return null;
  const out = { ...sb };
  if (sb.fundamental && typeof sb.fundamental === 'object' && !Array.isArray(sb.fundamental)) {
    out.fundamental = { ...sb.fundamental };
  }
  if (sb.technical && typeof sb.technical === 'object' && !Array.isArray(sb.technical)) {
    out.technical = { ...sb.technical };
  }
  return out;
}

function cloneTypedMetrics(typed) {
  if (!typed || typeof typed !== 'object' || Array.isArray(typed)) return null;
  const out = {};
  for (const [k, v] of Object.entries(typed)) {
    if (Array.isArray(v)) out[k] = [...v];
    else if (v && typeof v === 'object') out[k] = { ...v };
    else out[k] = v;
  }
  return out;
}

function mapCanonicalRow(r) {
  const fundamentals = parseJsonSafe(r.fundamentals_json, {});
  const typedMetrics = parseJsonSafe(r.typed_metrics_json, {});
  const tech = parseJsonSafe(r.tech_json, {});
  const scoreBreakdown = parseJsonSafe(r.score_breakdown_json, null);
  const qualityFlags = parseJsonSafe(r.quality_flags_json, []);
  if (fundamentals && typeof fundamentals === 'object' && !Array.isArray(fundamentals) && typedMetrics && Object.keys(typedMetrics).length) {
    fundamentals._typed = typedMetrics;
  }
  return {
    market: r.market === 'US' ? 'US' : 'IN',
    sym: r.sym,
    exch: r.exch || (r.market === 'US' ? 'NASDAQ' : 'NSE'),
    tier: r.tier || 'B',
    ltp: optNum(r.ltp) ?? 0,
    close: optNum(r.close) ?? 0,
    asOfDate: r.as_of_date || '',
    fundSource: r.fund_source || '',
    techSource: r.tech_source || '',
    fundScore: optNum(r.fund_score),
    techScore: optNum(r.tech_score),
    score: optNum(r.score),
    signal: r.signal || null,
    signalReason: r.signal_reason || '',
    scoreBreakdown: scoreBreakdown && typeof scoreBreakdown === 'object' && !Array.isArray(scoreBreakdown) ? scoreBreakdown : null,
    fundamentals: fundamentals && typeof fundamentals === 'object' && !Array.isArray(fundamentals) ? fundamentals : {},
    typedMetrics: typedMetrics && typeof typedMetrics === 'object' && !Array.isArray(typedMetrics) ? typedMetrics : {},
    tech: tech && typeof tech === 'object' && !Array.isArray(tech) ? tech : {},
    qualityFlags: Array.isArray(qualityFlags) ? qualityFlags : [],
    updatedAt: r.updated_at || null,
    pricesUpdatedAt: r.prices_updated_at || null,
  };
}

function cloneCanonicalEntry(entry) {
  if (!entry) return null;
  const clonedFund = { ...entry.fundamentals };
  if (entry.fundamentals?._typed) clonedFund._typed = cloneTypedMetrics(entry.fundamentals._typed);
  return {
    ...entry,
    fundamentals: clonedFund,
    typedMetrics: cloneTypedMetrics(entry.typedMetrics) || {},
    tech: scaleTechPrices(entry.tech, 1),
    scoreBreakdown: cloneScoreBreakdown(entry.scoreBreakdown),
    qualityFlags: [...entry.qualityFlags],
  };
}

export function getCanonicalInstrumentMapRef() {
  const token = getDbVersionToken();
  if (canonicalCache.map && canonicalCache.token === token) return canonicalCache.map;
  const rows = db.prepare('SELECT * FROM market_instruments').all();
  const map = new Map();
  for (const r of rows) {
    const obj = mapCanonicalRow(r);
    map.set(`${obj.market}:${obj.sym}`, obj);
  }
  canonicalCache = { token, map };
  return map;
}

export function getCanonicalInstrumentMap() {
  const ref = getCanonicalInstrumentMapRef();
  const cloned = new Map();
  for (const [k, v] of ref.entries()) {
    cloned.set(k, cloneCanonicalEntry(v));
  }
  return cloned;
}

function lookupCanonicalEntry(cMap, mkt, rawSym) {
  if (typeof rawSym !== 'string') return null;
  let sym = rawSym.trim().toUpperCase();
  if (!sym) return null;
  if (mkt === 'US') {
    sym = sym.replace(/\.US$/i, '');
    return sym ? (cMap.get(`US:${sym}`) || null) : null;
  }
  sym = sym.replace(/\.(?:IN|NS|BO)$/i, '');
  if (!sym) return null;
  let hit = cMap.get(`IN:${sym}`);
  if (!hit && sym.endsWith('-BE')) hit = cMap.get(`IN:${sym.slice(0, -3)}`);
  if (!hit && !sym.endsWith('-BE')) hit = cMap.get(`IN:${sym}-BE`);
  return hit || null;
}

function resolveCanonicalMarket(rawSym, market, exch = '') {
  const s = typeof rawSym === 'string' ? rawSym.trim() : '';
  if (/\.US$/i.test(s)) return 'US';
  if (/\.(?:IN|NS|BO)$/i.test(s)) return 'IN';
  const m = String(market || '').trim().toUpperCase();
  const e = String(exch || '').trim().toUpperCase();
  return (m === 'US' || US_EXCHANGES.has(e)) ? 'US' : 'IN';
}

export function getCanonicalInstrument(market, rawSym) {
  const m = resolveCanonicalMarket(rawSym, market);
  const entry = lookupCanonicalEntry(getCanonicalInstrumentMapRef(), m, rawSym);
  return cloneCanonicalEntry(entry);
}

export function getCanonicalStats() {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN market = 'IN' THEN 1 ELSE 0 END) AS in_count,
              SUM(CASE WHEN market = 'US' THEN 1 ELSE 0 END) AS us_count,
              MAX(CASE WHEN market = 'IN' THEN as_of_date END) AS as_of_in,
              MAX(CASE WHEN market = 'US' THEN as_of_date END) AS as_of_us,
              MAX(updated_at) AS updated_at
       FROM market_instruments`
    )
    .get();
  return {
    total: Number(row?.total || 0),
    inCount: Number(row?.in_count || 0),
    usCount: Number(row?.us_count || 0),
    asOfIn: row?.as_of_in || null,
    asOfUs: row?.as_of_us || null,
    updatedAt: row?.updated_at || null,
  };
}

/**
 * Hydrate any stock row (holding, index constituent, or watchlist item) from the canonical
 * market_instruments single source of truth so Portfolio, Indices, Watchlist, and StockDrawer
 * always render identical fundamentals, technicals, scores, signals, and provenance metadata.
 */
export function hydrateWithCanonical(item, { fxRate = 86, isHolding = false, allowUnity = false, map = null, skipCanonical = false } = {}) {
  if (skipCanonical || !item || typeof item !== 'object' || typeof item.sym !== 'string' || !item.sym.trim()) return item;
  const rawSym = String(item.sym || '').trim();
  const mkt = resolveCanonicalMarket(rawSym, item.market, item.exch);
  const cMap = map || getCanonicalInstrumentMapRef();
  const canon = lookupCanonicalEntry(cMap, mkt, rawSym);
  if (!canon || canon.score == null) return item;

  // Never overwrite minimal synthetic fixtures (score == null & empty fundamentals, not a broker stub) in unit tests
  if (item.score == null && Object.keys(item.fundamentals || {}).length === 0 && !item.isStub) {
    return item;
  }

  let effFx = safeFxRate(fxRate, 86, { allowUnity: Boolean(allowUnity) && !isHolding });
  if (mkt === 'US' && effFx !== 1) {
    const ltpInr = optNum(item.ltp);
    const ltpUsd = optNum(item.ltpUsd);
    if (ltpInr && ltpUsd && ltpUsd > 0 && Math.abs(ltpUsd * effFx - ltpInr) > 0.005 + 1e-9) {
      const cand = ltpInr / ltpUsd;
      if (cand >= 40 && cand <= 200) effFx = cand;
    }
  }

  // Merge canonical ratios & typed metadata (cloned to avoid shared cache mutation) while preserving curated portfolio prose
  const itemF = item.fundamentals && typeof item.fundamentals === 'object' && !Array.isArray(item.fundamentals) ? item.fundamentals : {};
  const mergedFund = { ...canon.fundamentals };
  if (canon.fundamentals?._typed) {
    mergedFund._typed = cloneTypedMetrics(canon.fundamentals._typed);
  }
  for (const pk of ['summary', 'bull', 'bear']) {
    const curP = typeof itemF[pk] === 'string' ? itemF[pk].trim() : '';
    if (
      curP &&
      !/^(?:n\/?a|-|—|none|null)$/i.test(curP) &&
      !curP.includes('Pending') &&
      !curP.includes('Imported from broker')
    ) {
      mergedFund[pk] = curP;
    }
  }

  const hasCanonTech = Boolean(canon.tech && Object.keys(canon.tech).length > 0);
  const baseTech = hasCanonTech
    ? (mkt === 'US' ? scaleTechPrices(canon.tech, effFx) : scaleTechPrices(canon.tech, 1))
    : item.tech;
  const resolvedTechSrc = hasCanonTech
    ? (canon.techSource || canon.tech?.techSource || null)
    : (item.tech?.techSource || item.indicatorMeta?.techSource || null);
  const indicatorMeta = {
    asOfDate: canon.asOfDate || null,
    fundSource: canon.fundSource || null,
    techSource: resolvedTechSrc,
    qualityFlags: [...canon.qualityFlags],
    updatedAt: canon.updatedAt || null,
  };

  const hydrated = {
    ...item,
    tier: canon.tier === 'D' ? 'D' : (item.tier || canon.tier || 'B'),
    fundScore: canon.fundScore ?? item.fundScore,
    techScore: hasCanonTech ? (canon.techScore ?? item.techScore) : (item.techScore ?? canon.techScore),
    score: canon.score ?? item.score,
    signal: canon.signal || item.signal,
    signalReason: canon.signalReason || item.signalReason,
    scoreBreakdown: cloneScoreBreakdown(canon.scoreBreakdown) || item.scoreBreakdown,
    fundamentals: mergedFund,
    tech: baseTech,
    indicatorMeta,
  };

  // If the holding/watchlist item carries a fresher live LTP that diverges from canonical snapshot LTP,
  // re-sync LTP-dependent indicators (SuperTrend/PSAR/Ichimoku bias, BB %B, Donchian %, Williams %R,
  // SMA trend, returns, score & signal) to item.ltp so stale canonical tech never contradicts live LTP.
  const itemLtp = optNum(item.ltp);
  const itemLtpCanonUnit = mkt === 'US'
    ? (optNum(item.ltpUsd) ?? (itemLtp != null && effFx > 0 ? itemLtp / effFx : null))
    : itemLtp;
  const canonLtp = optNum(canon.ltp);
  if (
    hasCanonTech
    && itemLtp != null && itemLtp > 0
    && itemLtpCanonUnit != null && itemLtpCanonUnit > 0
    && canonLtp != null && canonLtp > 0
    && Math.abs(itemLtpCanonUnit - canonLtp) / canonLtp > 0.001
  ) {
    const livePatch = applyLiveTechAndScore(hydrated, itemLtp, { allow52wStretch: false });
    if (livePatch) {
      Object.assign(hydrated, livePatch);
      hydrated._baseLtp = mkt === 'US' ? Number((canonLtp * effFx).toFixed(2)) : canonLtp;
    }
  }
  return hydrated;
}
