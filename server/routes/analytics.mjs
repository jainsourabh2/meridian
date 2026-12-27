import * as store from '../../db.mjs';
import { isUsHolding } from '../../src/utils/format.js';
import { optNum } from '../../src/utils/safePrimitives.js';
import { computeMarketSplit, resolveFxRate } from '../config.mjs';
import { checkRateLimit, readBody, sanitizeSym } from '../security.mjs';
import { decryptBackup, encryptBackup } from '../utils/backupCrypto.mjs';
import { handleCrud, isNonEmptyInput, isPlainObject, parseOptionalIsoDate, parseOptionalMarket, sendJson, validateOptionalEnum, validateOptionalNum } from '../utils/http.mjs';
import { VALID_SCREENER_UNIVERSES } from '../utils/customScreener.mjs';
import { computeRiskAndBackcast, evaluateTrailingStops, evaluateUserAlerts } from '../utils/riskEngine.mjs';
import { computeStockFundOverlap } from '../utils/overlapXray.mjs';
import { invalidateUserCaches } from '../utils/userCacheCleanup.mjs';

const wrapId = (r) => (r && typeof r === 'object' && r.error ? r : { id: r });
const normMarket = (v) => {
  const s = typeof v === 'string' ? v.trim().toUpperCase() : '';
  return s === 'US' || s === 'IN' ? s : '';
};

const VALID_ALERT_KINDS = new Set(['price_above', 'price_below', 'sl_hit', 'rsi_below', 'rsi_above', 'target_buy', 'pattern']);
const VALID_VERDICTS = new Set(['upcoming', 'beat', 'inline', 'miss']);
const VALID_ASSET_CATS = new Set(['mutual_fund', 'fd', 'gold', 'epf', 'ppf', 'debt', 'cash', 'other']);
const VALID_PLAN_TYPES = new Set(['direct', 'regular']);
const VALID_JOURNAL_TYPES = new Set(['thesis', 'review', 'buy', 'sell', 'invalidation']);
const VALID_CONVICTIONS = new Set(['high', 'med', 'low']);

const CRUD_RESOURCES = [
  {
    path: '/api/analytics/alerts', key: 'alerts', rateKey: 'al', rateLimit: 40,
    list: store.listAlerts, remove: store.deleteAlert,
    parse: (b) => {
      const sym = sanitizeSym(b.sym);
      if (!sym) return { error: 'Valid stock symbol required' };
      const hasKind = b.kind !== undefined && b.kind !== null && b.kind !== '';
      if (hasKind && (typeof b.kind !== 'string' || !VALID_ALERT_KINDS.has(b.kind))) {
        return { error: 'Invalid alert kind' };
      }
      const kind = hasKind ? b.kind : 'price_below';
      if (kind === 'rsi_below' || kind === 'rsi_above') {
        const thr = optNum(b.threshold);
        if (thr == null || thr < 0 || thr > 100) return { error: 'RSI threshold must be between 0 and 100' };
      } else if (kind === 'sl_hit') {
        if (isNonEmptyInput(b.threshold)) {
          const thr = optNum(b.threshold);
          if (thr == null || thr <= 0 || thr > 1e9) return { error: 'Stop-loss threshold must be between 0 and 1e9' };
        }
      } else if (kind !== 'pattern') {
        const thr = optNum(b.threshold);
        if (thr == null || thr <= 0 || thr > 1e9) return { error: 'Price threshold must be between 0 and 1e9' };
      }
      const mktRes = parseOptionalMarket(b.market);
      if (mktRes.error) return { error: mktRes.error };
      const hasUs = /\.US$/i.test(sym);
      const hasIn = /\.(?:IN|NS|BO)$/i.test(sym);
      const market = hasUs ? 'US' : (hasIn ? 'IN' : mktRes.value);
      const normSym = hasIn ? sym.replace(/\.(?:IN|NS|BO)$/i, '') : sym;
      if (!normSym) return { error: 'Valid stock symbol required' };
      return { data: { sym: normSym, market, kind, threshold: b.threshold, note: b.note } };
    },
    create: (sub, d) => wrapId(store.createAlert(sub, d)),
  },
  {
    path: '/api/analytics/earnings', key: 'notes', rateKey: 'en', rateLimit: 40,
    list: store.listEarningsNotes, remove: store.deleteEarningsNote,
    parse: (b) => {
      const sym = sanitizeSym(b.sym);
      if (!sym) return { error: 'Valid stock symbol required' };
      const mktRes = parseOptionalMarket(b.market);
      if (mktRes.error) return { error: mktRes.error };
      const verdictErr = validateOptionalEnum(b.verdict, VALID_VERDICTS, 'Invalid earnings verdict');
      if (verdictErr) return { error: verdictErr };
      const resDateRes = parseOptionalIsoDate(b.resultDate, 'Result date');
      if (resDateRes.error) return { error: resDateRes.error };
      const hasUs = /\.US$/i.test(sym);
      const hasIn = /\.(?:IN|NS|BO)$/i.test(sym);
      const market = hasUs ? 'US' : (hasIn ? 'IN' : mktRes.value);
      const normSym = hasIn ? sym.replace(/\.(?:IN|NS|BO)$/i, '') : sym;
      if (!normSym) return { error: 'Valid stock symbol required' };
      return { data: { ...b, sym: normSym, market } };
    },
    create: (sub, d) => wrapId(store.createEarningsNote(sub, d)),
  },
  {
    path: '/api/analytics/assets', key: 'assets', rateKey: 'as', rateLimit: 40,
    list: store.listOtherAssets, remove: store.deleteOtherAsset,
    parse: (b) => {
      if (typeof b.name !== 'string' || !b.name.trim()) return { error: 'Asset name required' };
      const catErr = validateOptionalEnum(b.category, VALID_ASSET_CATS, 'Invalid asset category');
      if (catErr) return { error: catErr };
      const planErr = validateOptionalEnum(b.planType, VALID_PLAN_TYPES, 'planType must be direct or regular');
      if (planErr) return { error: planErr };
      for (const [k, lbl, opts] of [
        ['invested', 'Invested amount', { min: 0, max: 1e13 }],
        ['current', 'Current value', { min: 0, max: 1e13 }],
        ['units', 'Units', { min: 0, max: 1e12 }],
        ['lastNav', 'Last NAV', { min: 0, max: 1e9, gtMin: true }],
        ['expenseRatio', 'Expense ratio', { min: 0, max: 10 }],
        ['interestRate', 'Interest rate', { min: 0, max: 30 }],
      ]) {
        const numErr = validateOptionalNum(b[k], lbl, opts);
        if (numErr) return { error: numErr };
      }
      if (!isNonEmptyInput(b.current) && isNonEmptyInput(b.units) && isNonEmptyInput(b.lastNav)) {
        const uNum = optNum(b.units);
        const nNum = optNum(b.lastNav);
        if (uNum != null && nNum != null && uNum > 0 && nNum > 0 && (!Number.isFinite(uNum * nNum) || uNum * nNum > 1e13)) {
          return { error: 'Derived current value (units × last NAV) exceeds 1e13' };
        }
      }
      const matRes = parseOptionalIsoDate(b.maturityDate, 'Maturity date');
      if (matRes.error) return { error: matRes.error };
      return { data: b };
    },
    create: (sub, d) => wrapId(store.createOtherAsset(sub, d)),
  },
  {
    path: '/api/analytics/tax-lots', key: 'lots', rateKey: 'tl', rateLimit: 60,
    list: store.listTaxLots, remove: store.deleteTaxLot,
    parse: (b) => {
      const sym = sanitizeSym(b.sym);
      const q = optNum(b.qty);
      const bp = optNum(b.buyPrice);
      if (!sym || q == null || q < 1e-6 || q > 1e9) return { error: 'Valid symbol and quantity between 0.000001 and 1e9 required' };
      if (bp == null || bp < 0 || bp > 1e8 || !Number.isFinite(q * bp)) return { error: 'Valid buy price between 0 and 1e8 required' };
      if (b.market !== undefined && b.market !== null) {
        if (typeof b.market !== 'string' || (b.market.trim() !== '' && !normMarket(b.market))) {
          return { error: 'Market must be IN or US' };
        }
      }
      const buyDateRes = parseOptionalIsoDate(b.buyDate, 'Buy date');
      if (buyDateRes.error) return { error: buyDateRes.error };
      const soldDateRes = parseOptionalIsoDate(b.soldDate, 'Sold date');
      if (soldDateRes.error) return { error: soldDateRes.error };
      const effBuyDate = buyDateRes.value || store.getIstDay();
      if (soldDateRes.value && soldDateRes.value < effBuyDate) {
        return { error: 'Sold date cannot be earlier than buy date' };
      }
      if (isNonEmptyInput(b.soldPrice)) {
        const sp = optNum(b.soldPrice);
        if (sp == null || sp < 0 || sp > 1e8) return { error: 'Sold price must be between 0 and 1e8' };
      }
      if (isNonEmptyInput(b.fxRateAtBuy)) {
        const fxB = optNum(b.fxRateAtBuy);
        if (fxB == null || fxB <= 0 || fxB > 1000) return { error: 'FX rate at buy must be a positive number' };
      }
      const hasUs = /\.US$/i.test(sym);
      const hasIn = /\.(?:IN|NS|BO)$/i.test(sym);
      const market = hasUs ? 'US' : (hasIn ? 'IN' : normMarket(b.market));
      const normSym = hasIn ? sym.replace(/\.(?:IN|NS|BO)$/i, '') : sym;
      if (!normSym) return { error: 'Valid symbol and positive quantity required' };
      return { data: { ...b, sym: normSym, market } };
    },
    create: (sub, d) => wrapId(store.createTaxLot(sub, d)),
  },
];

function createAutoAlerts(sub) {
  const allAlerts = store.listAlerts(sub);
  const existing = new Set();
  const existingBare = new Set();
  for (const a of allAlerts) {
    const aSym = String(a.sym || '').trim().toUpperCase();
    const hasUsDot = /\.US$/i.test(aSym);
    const hasInDot = /\.(?:IN|NS|BO)$/i.test(aSym);
    const aMkt = hasUsDot ? 'US' : (hasInDot ? 'IN' : (a.market || ''));
    const aNorm = aSym.replace(/\.(?:US|IN|NS|BO)$/i, '');
    existing.add(`${aMkt}:${aNorm}:${a.kind}`);
    existing.add(`${aMkt}:${aSym}:${a.kind}`);
    if (!a.market && !hasUsDot && !hasInDot) existingBare.add(`${aSym}:${a.kind}`);
  }
  const port = store.getPortfolio(sub);
  const wl = store.getWatchlist(sub);
  const state = store.getState(sub);
  let created = 0;
  for (const h of (port?.holdings || []).slice(0, 200)) {
    const rawSym = String(h.sym || '').trim().toUpperCase();
    const mkt = /\.US$/i.test(rawSym) ? 'US' : (/\.(?:IN|NS|BO)$/i.test(rawSym) ? 'IN' : (isUsHolding(h) ? 'US' : 'IN'));
    const normSym = rawSym.replace(/\.(?:US|IN|NS|BO)$/i, '');
    const rawCustom = state?.customSLs && Object.hasOwn(state.customSLs, h.sym) ? state.customSLs[h.sym] : null;
    const customNum = optNum(rawCustom);
    const techSlNum = optNum(h.tech?.sl);
    const slNum = customNum != null && customNum > 0 ? customNum : techSlNum;
    const alreadyExists =
      existing.has(`${mkt}:${normSym}:sl_hit`) ||
      existing.has(`${mkt}:${rawSym}:sl_hit`) ||
      existingBare.has(`${normSym}:sl_hit`) ||
      existingBare.has(`${rawSym}:sl_hit`);
    if (slNum != null && slNum > 0 && !alreadyExists && (optNum(h.cur) ?? 0) >= 25000) {
      const res = store.createAlert(sub, { sym: normSym, market: mkt, kind: 'sl_hit', threshold: slNum, note: 'Auto stop-loss alert' });
      if (typeof res === 'string') {
        existing.add(`${mkt}:${normSym}:sl_hit`);
        existing.add(`${mkt}:${rawSym}:sl_hit`);
        created++;
      } else {
        break;
      }
    }
  }
  for (const w of (wl?.items || []).slice(0, 100)) {
    const rawSym = String(w.sym || '').trim().toUpperCase();
    const mkt = /\.US$/i.test(rawSym) ? 'US' : (/\.(?:IN|NS|BO)$/i.test(rawSym) ? 'IN' : (isUsHolding(w) ? 'US' : 'IN'));
    const normSym = rawSym.replace(/\.(?:US|IN|NS|BO)$/i, '');
    const tb = optNum(w.targetBuy);
    const alreadyExists =
      existing.has(`${mkt}:${normSym}:target_buy`) ||
      existing.has(`${mkt}:${rawSym}:target_buy`) ||
      existingBare.has(`${normSym}:target_buy`) ||
      existingBare.has(`${rawSym}:target_buy`);
    if (tb != null && tb > 0 && !alreadyExists) {
      const res = store.createAlert(sub, { sym: normSym, market: mkt, kind: 'target_buy', threshold: tb, note: 'Watchlist target buy' });
      if (typeof res === 'string') {
        existing.add(`${mkt}:${normSym}:target_buy`);
        existing.add(`${mkt}:${rawSym}:target_buy`);
        created++;
      } else {
        break;
      }
    }
  }
  return created;
}

export async function handleAnalyticsRoutes(req, res, url, { sub }) {
  const p = url.pathname;
  if (!p.startsWith('/api/analytics/') && !p.startsWith('/api/backup/')) return false;
  if (req.method === 'DELETE' && !checkRateLimit(`adel:${sub}`, 60)) {
    return sendJson(res, { ok: false, error: 'Rate limit exceeded' }, 429);
  }

  for (const spec of CRUD_RESOURCES) {
    if (await handleCrud(req, res, url, sub, spec)) return true;
  }

  // --- Snapshots & Risk ---
  if (req.method === 'GET' && p === '/api/analytics/snapshots') {
    const daysRaw = optNum(url.searchParams.get('days'));
    const days = daysRaw != null && daysRaw > 0 ? Math.min(3650, Math.floor(daysRaw)) : 365;
    return sendJson(res, { ok: true, snapshots: store.getPortfolioSnapshots(sub, days) });
  }
  if (req.method === 'POST' && p === '/api/analytics/snapshots') {
    if (!checkRateLimit(`snap:${sub}`, 20)) return sendJson(res, { ok: false, error: 'Rate limit exceeded' }, 429);
    const body = await readBody(req, 16 * 1024).catch(() => null);
    if (!isPlainObject(body)) return sendJson(res, { ok: false, error: 'Invalid JSON body' }, 400);
    let snapDay = body.day;
    if (snapDay !== undefined && snapDay !== null && snapDay !== '') {
      if (typeof snapDay !== 'string') return sendJson(res, { ok: false, error: 'day must be a YYYY-MM-DD string' }, 400);
      const trimmed = snapDay.trim();
      if (trimmed) {
        const dm = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
        let okDay = false;
        if (dm) {
          const [, y, mo, d] = dm.map(Number);
          const dt = new Date(Date.UTC(y, mo - 1, d));
          okDay = dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
        }
        const todayIst = store.getIstDay();
        if (!okDay || trimmed < '2000-01-01' || trimmed > todayIst) {
          return sendJson(res, { ok: false, error: `day must be a valid YYYY-MM-DD date between 2000-01-01 and ${todayIst}` }, 400);
        }
        snapDay = trimmed;
      } else {
        snapDay = undefined;
      }
    }
    for (const key of ['niftyClose', 'sp500Close']) {
      if (body[key] !== undefined && body[key] !== null && body[key] !== '') {
        const n = optNum(body[key]);
        if (n == null || n <= 0 || n > 1e9) {
          return sendJson(res, { ok: false, error: `${key} must be between 0 and 1e9` }, 400);
        }
      }
    }
    const port = store.getPortfolio(sub);
    const { inCur, usCur } = computeMarketSplit(port?.holdings || []);
    const out = store.upsertPortfolioSnapshot(sub, {
      day: snapDay,
      invested: port?.summary?.invested || 0,
      current: port?.summary?.current || 0,
      pnl: port?.summary?.pnl || 0,
      dayChg: port?.summary?.dayChg || 0,
      inCurrent: inCur,
      usCurrent: usCur,
      usdInr: resolveFxRate(port),
      niftyClose: body?.niftyClose,
      sp500Close: body?.sp500Close,
    });
    if (out?.error) return sendJson(res, { ok: false, error: out.error }, out.status || 400);
    return sendJson(res, { ok: true, day: out, snapshots: store.getPortfolioSnapshots(sub, 365) });
  }
  if (req.method === 'GET' && p === '/api/analytics/risk') {
    if (!checkRateLimit(`risk:${sub}`, 15)) return sendJson(res, { ok: false, error: 'Rate limit exceeded' }, 429);
    return sendJson(res, { ok: true, ...computeRiskAndBackcast(sub), snapshots: store.getPortfolioSnapshots(sub, 1825) });
  }

  // --- Alert Actions ---
  if (req.method === 'POST' && p === '/api/analytics/alerts/toggle') {
    if (!checkRateLimit(`alt:${sub}`, 60)) return sendJson(res, { ok: false, error: 'Rate limit exceeded' }, 429);
    const body = await readBody(req, 8 * 1024).catch(() => null);
    const id = isPlainObject(body) && typeof body.id === 'string' ? body.id.trim() : '';
    if (!id) return sendJson(res, { ok: false, error: 'Alert id required' }, 400);
    if (typeof body.active !== 'boolean') {
      return sendJson(res, { ok: false, error: 'active must be a boolean' }, 400);
    }
    store.toggleAlert(sub, id, body.active);
    return sendJson(res, { ok: true, alerts: store.listAlerts(sub) });
  }
  if (req.method === 'POST' && p === '/api/analytics/alerts/evaluate') {
    if (!checkRateLimit(`alev:${sub}`, 15)) return sendJson(res, { ok: false, error: 'Rate limit exceeded' }, 429);
    return sendJson(res, { ok: true, ...evaluateUserAlerts(sub) });
  }
  if (req.method === 'POST' && p === '/api/analytics/alerts/auto') {
    if (!checkRateLimit(`al:${sub}`, 10)) return sendJson(res, { ok: false, error: 'Rate limit exceeded' }, 429);
    const created = createAutoAlerts(sub);
    return sendJson(res, { ok: true, created, alerts: store.listAlerts(sub) });
  }

  // --- Trade Journal (scoped by optional sym + market) ---
  if (p === '/api/analytics/journal') {
    const rawSymParam = String(url.searchParams.get('sym') || '').trim();
    const symParam = sanitizeSym(rawSymParam);
    const invalidSym = Boolean(rawSymParam && !symParam);
    const rawMktParam = String(url.searchParams.get('market') || '').trim().toUpperCase();
    const mktParam = rawMktParam === 'US' || rawMktParam === 'IN' ? rawMktParam : '';
    const invalidMkt = Boolean(rawMktParam && !mktParam);
    if (req.method === 'GET') {
      if (invalidSym || invalidMkt) return sendJson(res, { ok: true, entries: [] });
      return sendJson(res, { ok: true, entries: store.listJournal(sub, symParam, 300, mktParam) });
    }
    if (req.method === 'POST') {
      if (!checkRateLimit(`jn:${sub}`, 40)) return sendJson(res, { ok: false, error: 'Rate limit exceeded' }, 429);
      const body = await readBody(req, 64 * 1024).catch(() => null);
      const sym = isPlainObject(body) ? sanitizeSym(body.sym) : '';
      if (!sym) return sendJson(res, { ok: false, error: 'Valid stock symbol required' }, 400);
      const mktRes = parseOptionalMarket(body.market);
      if (mktRes.error) return sendJson(res, { ok: false, error: mktRes.error }, 400);
      const etErr = validateOptionalEnum(body.entryType, VALID_JOURNAL_TYPES, 'Invalid journal entryType');
      if (etErr) return sendJson(res, { ok: false, error: etErr }, 400);
      const convErr = validateOptionalEnum(body.conviction, VALID_CONVICTIONS, 'Invalid conviction level');
      if (convErr) return sendJson(res, { ok: false, error: convErr }, 400);
      if (isNonEmptyInput(body.priceAtEntry)) {
        const pe = optNum(body.priceAtEntry);
        if (pe == null || pe < 0 || pe > 1e8) return sendJson(res, { ok: false, error: 'Price at entry must be between 0 and 1e8' }, 400);
      }
      const revDateRes = parseOptionalIsoDate(body.reviewDate, 'Review date');
      if (revDateRes.error) return sendJson(res, { ok: false, error: revDateRes.error }, 400);
      const bodyMkt = mktRes.value || mktParam;
      const out = store.createJournalEntry(sub, { ...body, sym, market: bodyMkt });
      if (out?.error) return sendJson(res, { ok: false, error: out.error }, out.status || 400);
      return sendJson(res, { ok: true, id: out, entries: store.listJournal(sub, sym, 300, bodyMkt) });
    }
    if (req.method === 'DELETE') {
      store.deleteJournalEntry(sub, url.searchParams.get('id') || '');
      return sendJson(res, { ok: true, entries: invalidSym || invalidMkt ? [] : store.listJournal(sub, symParam, 300, mktParam) });
    }
  }

  // --- Saved Views (scoped by kind) ---
  if (p === '/api/analytics/saved-views') {
    const normKind = (k) => (k === 'watchlist' || k === 'screen' || k === 'custom_screen' ? k : '');
    const rawKindQ = String(url.searchParams.get('kind') || '').trim();
    const kindParam = normKind(rawKindQ);
    const invalidKindQ = Boolean(rawKindQ && !kindParam);
    if (req.method === 'GET') return sendJson(res, { ok: true, views: invalidKindQ ? [] : store.listSavedViews(sub, kindParam) });
    if (req.method === 'POST') {
      if (!checkRateLimit(`sv:${sub}`, 40)) return sendJson(res, { ok: false, error: 'Rate limit exceeded' }, 429);
      const body = await readBody(req, 32 * 1024).catch(() => null);
      if (!isPlainObject(body) || typeof body.name !== 'string' || !body.name.trim()) {
        return sendJson(res, { ok: false, error: 'Name required' }, 400);
      }
      if (!isPlainObject(body.config)) {
        return sendJson(res, { ok: false, error: 'Saved view config must be an object' }, 400);
      }
      if (body.id !== undefined && body.id !== null && typeof body.id !== 'string') {
        return sendJson(res, { ok: false, error: 'Saved view id must be a string' }, 400);
      }
      const hasKind = body.kind !== undefined && body.kind !== null && body.kind !== '';
      if (hasKind && (typeof body.kind !== 'string' || !normKind(body.kind))) {
        return sendJson(res, { ok: false, error: 'Invalid saved view kind' }, 400);
      }
      try {
        const existingView = typeof body.id === 'string' && body.id.startsWith('sv_')
          ? store.listSavedViews(sub).find((v) => v.id === body.id)
          : null;
        if (existingView && hasKind && normKind(body.kind) !== existingView.kind) {
          return sendJson(res, { ok: false, error: 'Saved view kind cannot be changed on update' }, 400);
        }
        const savedKind = existingView?.kind || (hasKind ? normKind(body.kind) : 'screen');
        if (savedKind === 'custom_screen') {
          if (body.config.alertEnabled !== undefined && typeof body.config.alertEnabled !== 'boolean') {
            return sendJson(res, { ok: false, error: 'alertEnabled must be a boolean' }, 400);
          }
          if (body.config.universe !== undefined && body.config.universe !== null) {
            if (typeof body.config.universe !== 'string') {
              return sendJson(res, { ok: false, error: 'Unsupported screener universe' }, 400);
            }
            const cfgUni = body.config.universe.trim().toUpperCase();
            if (cfgUni && !VALID_SCREENER_UNIVERSES.has(cfgUni)) {
              return sendJson(res, { ok: false, error: 'Unsupported screener universe' }, 400);
            }
          }
        }
        const out = store.saveView(sub, { ...body, kind: savedKind });
        if (out?.error) return sendJson(res, { ok: false, error: out.error }, out.status || 400);
        return sendJson(res, { ok: true, id: out, views: store.listSavedViews(sub, savedKind) });
      } catch (err) {
        const msg = String(err?.message || '');
        if (/too large/i.test(msg)) {
          return sendJson(res, { ok: false, error: 'Saved view config is too large (max 16 KB).' }, 400);
        }
        console.error('[saved-views:save]', msg || err);
        return sendJson(res, { ok: false, error: 'Could not save view right now.' }, 500);
      }
    }
    if (req.method === 'DELETE') {
      store.deleteSavedView(sub, url.searchParams.get('id') || '');
      return sendJson(res, { ok: true, views: invalidKindQ ? [] : store.listSavedViews(sub, kindParam) });
    }
  }

  // --- Rebalance Targets ---
  if (req.method === 'GET' && p === '/api/analytics/targets') {
    return sendJson(res, { ok: true, targets: store.getRebalanceTargets(sub) });
  }
  if (req.method === 'PUT' && p === '/api/analytics/targets') {
    if (!checkRateLimit(`tg:${sub}`, 30)) return sendJson(res, { ok: false, error: 'Rate limit exceeded' }, 429);
    const body = await readBody(req, 32 * 1024).catch(() => null);
    if (!isPlainObject(body)) return sendJson(res, { ok: false, error: 'Invalid JSON body' }, 400);
    const hasInPct = body.inPct !== undefined;
    const hasUsPct = body.usPct !== undefined;
    const hasMaxStock = body.maxStockWt !== undefined;
    const hasMaxSector = body.maxSectorWt !== undefined;
    const hasSectors = body.sectors !== undefined;
    if (!hasInPct && !hasUsPct && !hasMaxStock && !hasMaxSector && !hasSectors) {
      return sendJson(res, { ok: false, error: 'At least one rebalance target field is required' }, 400);
    }
    const parseRange = (v, min, max) => {
      if (typeof v === 'boolean' || v === null || v === '') return null;
      const n = optNum(v);
      return n !== null && n >= min && n <= max ? n : null;
    };
    const inPctVal = hasInPct ? parseRange(body.inPct, 0, 100) : null;
    if (hasInPct && inPctVal === null) return sendJson(res, { ok: false, error: 'inPct must be a number between 0 and 100' }, 400);
    const usPctVal = hasUsPct ? parseRange(body.usPct, 0, 100) : null;
    if (hasUsPct && usPctVal === null) return sendJson(res, { ok: false, error: 'usPct must be a number between 0 and 100' }, 400);
    const maxStockVal = hasMaxStock ? parseRange(body.maxStockWt, 1, 100) : null;
    if (hasMaxStock && maxStockVal === null) return sendJson(res, { ok: false, error: 'maxStockWt must be a number between 1 and 100' }, 400);
    const maxSectorVal = hasMaxSector ? parseRange(body.maxSectorWt, 5, 100) : null;
    if (hasMaxSector && maxSectorVal === null) return sendJson(res, { ok: false, error: 'maxSectorWt must be a number between 5 and 100' }, 400);
    if (hasSectors) {
      if (!isPlainObject(body.sectors)) {
        return sendJson(res, { ok: false, error: 'sectors must be an object mapping sector names to target percentages (0-100)' }, 400);
      }
      for (const [k, v] of Object.entries(body.sectors)) {
        if (parseRange(v, 0, 100) === null) {
          return sendJson(res, { ok: false, error: `Invalid target weight for sector "${String(k).slice(0, 40)}" (expected 0-100)` }, 400);
        }
      }
    }
    const existing = store.getRebalanceTargets(sub);
    const resolvedInPct = hasInPct ? inPctVal : (hasUsPct ? Number((100 - usPctVal).toFixed(1)) : existing.inPct);
    const merged = {
      inPct: resolvedInPct,
      maxStockWt: hasMaxStock ? maxStockVal : existing.maxStockWt,
      maxSectorWt: hasMaxSector ? maxSectorVal : existing.maxSectorWt,
      sectors: hasSectors ? body.sectors : existing.sectors,
    };
    return sendJson(res, { ok: true, targets: store.saveRebalanceTargets(sub, merged) });
  }

  // --- Dynamic Trailing Stop-Losses ---
  if (p === '/api/analytics/trailing-stops') {
    if (req.method === 'GET') {
      if (!checkRateLimit(`tsget:${sub}`, 60)) return sendJson(res, { ok: false, error: 'Rate limit exceeded' }, 429);
      return sendJson(res, { ok: true, ...evaluateTrailingStops(sub) });
    }
    if (req.method === 'POST') {
      if (!checkRateLimit(`ts:${sub}`, 40)) return sendJson(res, { ok: false, error: 'Rate limit exceeded' }, 429);
      const body = await readBody(req, 16 * 1024).catch(() => null);
      if (!isPlainObject(body)) return sendJson(res, { ok: false, error: 'Invalid JSON body' }, 400);
      const sym = sanitizeSym(body.sym);
      if (!sym) return sendJson(res, { ok: false, error: 'Valid stock symbol required' }, 400);
      const hasMode = body.mode !== undefined && body.mode !== null && body.mode !== '';
      if (hasMode && body.mode !== 'pct' && body.mode !== 'atr') {
        return sendJson(res, { ok: false, error: 'mode must be pct or atr' }, 400);
      }
      const mode = hasMode ? body.mode : 'pct';
      const rawParam = optNum(body.param);
      const paramOk = mode === 'atr'
        ? (rawParam != null && rawParam >= 0.5 && rawParam <= 8)
        : (rawParam != null && rawParam >= 1 && rawParam <= 50);
      if (!paramOk) {
        return sendJson(res, { ok: false, error: mode === 'atr' ? 'ATR multiplier must be between 0.5 and 8' : 'Trail % must be between 1 and 50' }, 400);
      }
      if (isNonEmptyInput(body.peakPrice)) {
        const pk = optNum(body.peakPrice);
        if (pk == null || pk < 0 || pk > 1e9) {
          return sendJson(res, { ok: false, error: 'Peak price must be between 0 and 1e9' }, 400);
        }
      }
      const hasUs = /\.US$/i.test(sym);
      const hasIn = /\.(?:IN|NS|BO)$/i.test(sym);
      const normTsSym = hasIn ? sym.replace(/\.(?:IN|NS|BO)$/i, '') : sym;
      if (!normTsSym) return sendJson(res, { ok: false, error: 'Valid stock symbol required' }, 400);
      if (body.active !== undefined && typeof body.active !== 'boolean') {
        return sendJson(res, { ok: false, error: 'active must be a boolean' }, 400);
      }
      const tsMkt = parseOptionalMarket(body.market);
      if (tsMkt.error) return sendJson(res, { ok: false, error: tsMkt.error }, 400);
      const peakDateRes = parseOptionalIsoDate(body.peakDate, 'Peak date');
      if (peakDateRes.error) return sendJson(res, { ok: false, error: peakDateRes.error }, 400);
      const out = store.upsertTrailingStop(sub, {
        sym: normTsSym,
        market: hasUs ? 'US' : (hasIn ? 'IN' : tsMkt.value),
        mode,
        param: rawParam,
        peakPrice: body.peakPrice,
        peakDate: body.peakDate,
        note: body.note,
        active: body.active !== false,
      });
      if (out?.error) return sendJson(res, { ok: false, error: out.error }, out.status || 400);
      return sendJson(res, { ok: true, id: out, ...evaluateTrailingStops(sub) });
    }
    if (req.method === 'DELETE') {
      store.deleteTrailingStop(sub, url.searchParams.get('id') || '');
      return sendJson(res, { ok: true, ...evaluateTrailingStops(sub) });
    }
  }

  // --- Corporate Action Lot Cost-Basis Adjuster (Split / Bonus / Demerger) ---
  if (req.method === 'POST' && p === '/api/analytics/tax-lots/adjust-action') {
    if (!checkRateLimit(`tla:${sub}`, 20)) return sendJson(res, { ok: false, error: 'Rate limit exceeded' }, 429);
    const body = await readBody(req, 8 * 1024).catch(() => null);
    if (!isPlainObject(body)) return sendJson(res, { ok: false, error: 'Invalid JSON body' }, 400);
    const sym = sanitizeSym(body.sym);
    if (!sym) return sendJson(res, { ok: false, error: 'Valid symbol is required' }, 400);
    const rawEffDate = typeof body.effectiveDate === 'string' ? body.effectiveDate.trim() : '';
    const dateMatch = rawEffDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    let validEffDate = false;
    if (dateMatch) {
      const [, y, mo, d] = dateMatch.map(Number);
      const dt = new Date(Date.UTC(y, mo - 1, d));
      validEffDate = dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
    }
    if (!validEffDate) {
      return sendJson(res, { ok: false, error: 'Valid ex-date / effectiveDate (YYYY-MM-DD) is required' }, 400);
    }
    const hasUs = /\.US$/i.test(sym);
    const hasIn = /\.(?:IN|NS|BO)$/i.test(sym);
    const normAdjSym = hasIn ? sym.replace(/\.(?:IN|NS|BO)$/i, '') : sym;
    if (!normAdjSym) return sendJson(res, { ok: false, error: 'Valid symbol is required' }, 400);
    const adjMkt = parseOptionalMarket(body.market);
    if (adjMkt.error) return sendJson(res, { ok: false, error: adjMkt.error }, 400);
    const actionType = body.actionType === undefined || body.actionType === null || body.actionType === ''
      ? 'split'
      : (typeof body.actionType === 'string' ? body.actionType : '');
    if (actionType === 'demerger' && body.costRetentionPct !== undefined && body.costRetentionPct !== null && body.costRetentionPct !== '') {
      const retPct = optNum(body.costRetentionPct);
      if (retPct == null || retPct <= 0 || retPct > 100) {
        return sendJson(res, { ok: false, error: 'Parent cost retention % must be between 0 and 100' }, 400);
      }
    }
    const out = store.adjustLotsForCorporateAction(sub, {
      sym: normAdjSym,
      market: hasUs ? 'US' : (hasIn ? 'IN' : adjMkt.value),
      actionType,
      ratioNew: body.ratioNew,
      ratioOld: body.ratioOld,
      effectiveDate: rawEffDate,
      costRetentionPct: body.costRetentionPct,
    });
    if (out?.error) return sendJson(res, { ok: false, error: out.error }, out.status || 400);
    return sendJson(res, { ok: true, ...out, lots: store.listTaxLots(sub) });
  }

  // --- Stock + ETF / Mutual Fund Overlap X-Ray ---
  if (req.method === 'GET' && p === '/api/analytics/overlap') {
    if (!checkRateLimit(`ovl:${sub}`, 30)) return sendJson(res, { ok: false, error: 'Rate limit exceeded' }, 429);
    return sendJson(res, { ok: true, ...computeStockFundOverlap(sub) });
  }

  // --- Encrypted Backup & Restore (AES-256-GCM) ---
  if (req.method === 'POST' && p === '/api/backup/export') {
    if (!checkRateLimit(`bk:${sub}`, 10)) return sendJson(res, { ok: false, error: 'Rate limit exceeded' }, 429);
    const body = await readBody(req, 8 * 1024).catch(() => null);
    const pass = isPlainObject(body) && typeof body.passphrase === 'string' ? body.passphrase : '';
    if (pass.length < 8 || pass.length > 256) {
      return sendJson(res, { ok: false, error: 'Passphrase must be 8 to 256 characters.' }, 400);
    }
    return sendJson(res, { ok: true, backup: await encryptBackup(store.exportUserBackupData(sub), pass) });
  }
  if (req.method === 'POST' && p === '/api/backup/restore') {
    if (!checkRateLimit(`bk:${sub}`, 5)) return sendJson(res, { ok: false, error: 'Rate limit exceeded' }, 429);
    const body = await readBody(req, 6 * 1024 * 1024).catch(() => null);
    const pass = isPlainObject(body) && typeof body.passphrase === 'string' ? body.passphrase : '';
    if (!pass || pass.length > 256 || !isPlainObject(body.backup)) {
      return sendJson(res, { ok: false, error: 'Valid passphrase and backup file are required.' }, 400);
    }
    let payload;
    try {
      payload = await decryptBackup(body.backup, pass);
    } catch {
      return sendJson(res, { ok: false, error: 'Could not decrypt backup. Check your passphrase and file.' }, 400);
    }
    if (!isPlainObject(payload) || payload.version !== 1) {
      return sendJson(res, { ok: false, error: 'Unsupported backup format.' }, 400);
    }
    try {
      const counts = store.restoreUserBackupData(sub, payload);
      invalidateUserCaches(sub);
      return sendJson(res, { ok: true, counts });
    } catch (err) {
      console.error('[backup:restore]', err?.message || err);
      return sendJson(res, { ok: false, error: 'Backup decrypted, but restoring data failed.' }, 500);
    }
  }

  return false;
}
