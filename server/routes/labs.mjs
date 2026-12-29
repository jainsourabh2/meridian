import * as store from '../../db.mjs';
import { optNum } from '../../src/utils/safePrimitives.js';
import {
  computeDirectionalPnl,
  computeSignalScorecard,
  computeTradeCheckpoints,
} from '../../src/utils/paperSignalAnalytics.js';
import { resolveFxRate } from '../config.mjs';
import { checkRateLimit, isAdminSession, readBody, sanitizeSym } from '../security.mjs';
import { isPlainObject, parseOptionalMarket, sendJson, validateOptionalEnum, validateOptionalNum } from '../utils/http.mjs';
import { sendVersionedJson } from '../utils/responseCache.mjs';
import { loadAmfiCatalog, parseCasHoldingsText, searchAmfiSchemes } from '../utils/amfiSync.mjs';
import { buildMarketSnapshotLookup, buildSignalCandidates } from '../utils/paperMarketLookup.mjs';
import { runScheduledTaskForUser } from '../utils/scheduler.mjs';

const VALID_PAPER_STRATEGIES = new Set(['general', 'core', 'momentum', 'value', 'swing', 'us_growth', 'dividend', 'signals']);
const VALID_PAPER_SIGNALS = new Set(['Strong Buy', 'Buy', 'Hold', 'Sell', 'Strong Sell', 'Manual']);
const VALID_PAPER_CADENCES = new Set(['weekly', 'monthly']);
const VALID_FILING_TYPES = new Set(['quarterly', 'annual_report', 'concall', 'sec_10q', 'sec_10k', 'board_outcome', 'credit_rating']);
const VALID_GUIDANCE_STATES = new Set(['raised', 'maintained', 'cut', 'withdrawn', 'none']);

function enrichPaperState(sub) {
  const port = store.getPortfolio(sub);
  const fxRate = resolveFxRate(port);
  const todayIso = store.getIstDay();
  const portfolios = store.listPaperPortfolios(sub);
  const trades = store.listPaperTrades(sub);
  const { getSnapshot, getChartSeries } = buildMarketSnapshotLookup(sub, port, fxRate);

  const enrichedTrades = trades.map((t) => {
    const entryPx = optNum(t.entryPrice) ?? 0;
    const exitPx = optNum(t.exitPrice);
    const snap = getSnapshot(t.sym, t.market);
    const livePx = t.status === 'open' ? (optNum(snap?.price) ?? entryPx) : (exitPx ?? entryPx);
    // Use the trade's booked entry FX rate for cash/equity consistency so FX swings never create phantom P&L
    const tradeFx = t.market === 'US' && optNum(t.entryFxRate) > 0 ? optNum(t.entryFxRate) : fxRate;
    const dir = computeDirectionalPnl({
      side: t.side,
      qty: t.qty,
      entryPrice: entryPx,
      comparePrice: livePx,
      market: t.market,
      fxRate: tradeFx,
    });

    const slNum = optNum(t.sl);
    const targetNum = optNum(t.target);
    let alertState = 'active';
    if (t.status === 'closed') {
      alertState = 'closed';
    } else if (t.side === 'SELL') {
      if (slNum != null && slNum > 0 && livePx >= slNum) alertState = 'sl_hit';
      else if (targetNum != null && targetNum > 0 && livePx <= targetNum) alertState = 'target_hit';
    } else {
      if (slNum != null && slNum > 0 && livePx <= slNum) alertState = 'sl_hit';
      else if (targetNum != null && targetNum > 0 && livePx >= targetNum) alertState = 'target_hit';
    }

    const { series, seriesPriceDivisor } = getChartSeries(t.sym, t.market);
    const cp = computeTradeCheckpoints(t, series, {
      livePrice: livePx,
      todayIso,
      fxRate: tradeFx,
      seriesPriceDivisor,
    });

    const enrichedCheckins = (t.checkins || []).map((c) => {
      const cCalc = computeDirectionalPnl({
        side: t.side,
        qty: t.qty,
        entryPrice: entryPx,
        comparePrice: c.price,
        market: t.market,
        fxRate: tradeFx,
      });
      return {
        ...c,
        pnlPct: cCalc.pnlPct,
        pnlInr: cCalc.pnlInr,
        verdict: cCalc.verdict,
      };
    });

    return {
      ...t,
      livePrice: Number(livePx.toFixed(2)),
      invInr: dir.invInr,
      curInr: dir.curInr,
      pnlInr: dir.pnlInr,
      pnlPct: dir.pnlPct,
      rawMovePct: dir.rawMovePct,
      verdict: dir.verdict,
      alertState,
      currentSignal: snap?.signal || null,
      currentScore: snap?.score ?? null,
      daysHeld: cp.daysHeld,
      checkpoints: cp.checkpoints,
      nextReviewDate: cp.nextReviewDate,
      reviewDue: cp.reviewDue,
      checkins: enrichedCheckins,
    };
  });

  const enrichedPortfolios = portfolios.map((pf) => {
    const pfTrades = enrichedTrades.filter((t) => t.portfolioId === pf.id);
    const openTrades = pfTrades.filter((t) => t.status === 'open');
    const closedTrades = pfTrades.filter((t) => t.status === 'closed');
    const openValInr = openTrades.reduce((a, t) => a + t.curInr, 0);
    const openInvInr = openTrades.reduce((a, t) => a + t.invInr, 0);
    const realizedPnlInr = closedTrades.reduce((a, t) => a + t.pnlInr, 0);
    const totalEquityInr = pf.cash + openValInr;
    const totalPnlInr = totalEquityInr - pf.initialCash;
    const totalReturnPct = pf.initialCash > 0 ? (totalPnlInr / pf.initialCash) * 100 : 0;
    const sc = computeSignalScorecard(pfTrades, { groupBy: 'weekly' });
    return {
      ...pf,
      openCount: openTrades.length,
      closedCount: closedTrades.length,
      openInvInr: Number(openInvInr.toFixed(2)) || 0,
      openValInr: Number(openValInr.toFixed(2)) || 0,
      realizedPnlInr: Number(realizedPnlInr.toFixed(2)) || 0,
      totalEquityInr: Number(totalEquityInr.toFixed(2)) || 0,
      totalPnlInr: Number(totalPnlInr.toFixed(2)) || 0,
      totalReturnPct: Number(totalReturnPct.toFixed(2)) || 0,
      hitRatePct: sc.overall.hitRatePct,
      rightCount: sc.overall.right,
      wrongCount: sc.overall.wrong,
      dueCount: sc.dueCount,
    };
  });

  const signalCandidates = buildSignalCandidates(port, fxRate);

  return { fxRate, todayIso, portfolios: enrichedPortfolios, trades: enrichedTrades, signalCandidates };
}

function buildThesisDrift(sub, sym, filings, market = '') {
  if (!sym) return null;
  const journal = store.listJournal(sub, sym, 300, market);
  const latest = filings[0] || null;
  if (!latest) return { status: 'no_filing', message: 'Log a filing or concall note to track thesis drift.', journalCount: journal.length };
  const highFlags = (latest.redFlags || []).filter((f) => f.severity === 'high');
  const medFlags = (latest.redFlags || []).filter((f) => f.severity === 'med');
  const highConviction = journal.some((j) => j.conviction === 'high');
  if (highFlags.length > 0 || latest.guidanceStatus === 'cut' || latest.guidanceStatus === 'withdrawn') {
    const reasons = [];
    if (highFlags.length > 0) reasons.push(`${highFlags.length} high-severity forensic flag(s)`);
    if (latest.guidanceStatus === 'cut' || latest.guidanceStatus === 'withdrawn') {
      reasons.push(`guidance ${latest.guidanceStatus}`);
    }
    return {
      status: 'drift_alert',
      severity: 'high',
      message: `${highConviction ? 'High-conviction thesis at risk: ' : ''}${reasons.join(' and ')} in ${latest.period || latest.title}. Re-verify original buy thesis.`,
      journalCount: journal.length,
      latestThesis: journal[0]?.title || null,
    };
  }
  if (medFlags.length >= 2) {
    return {
      status: 'watch',
      severity: 'med',
      message: `${medFlags.length} caution signals noted in ${latest.period || latest.title}. Monitor next quarter execution.`,
      journalCount: journal.length,
      latestThesis: journal[0]?.title || null,
    };
  }
  return {
    status: 'aligned',
    severity: 'low',
    message: `Latest filing (${latest.period || latest.title}) shows no high-severity red flags and guidance is ${latest.guidanceStatus}.`,
    journalCount: journal.length,
    latestThesis: journal[0]?.title || null,
  };
}

export async function handleLabsRoutes(req, res, url, { session, sub }) {
  const p = url.pathname;

  // --- Paper-Trading Sandboxes & Strategy Lab ---
  if (p === '/api/labs/paper') {
    if (req.method === 'GET') {
      if (!checkRateLimit(`ppget:${sub}`, 60)) return sendJson(res, { ok: false, error: 'Rate limit exceeded' }, 429);
      return sendVersionedJson(req, res, {
        cacheKey: `paper|${sub}|${store.getIstDay()}`,
        compute: () => ({ ok: true, ...enrichPaperState(sub) }),
      });
    }
    if (req.method === 'POST') {
      if (!checkRateLimit(`pp:${sub}`, 20)) return sendJson(res, { ok: false, error: 'Rate limit exceeded' }, 429);
      const body = await readBody(req, 16 * 1024).catch(() => null);
      if (!isPlainObject(body) || typeof body.name !== 'string' || !body.name.trim()) {
        return sendJson(res, { ok: false, error: 'Sandbox name is required' }, 400);
      }
      const stratErr = validateOptionalEnum(body.strategy, VALID_PAPER_STRATEGIES, 'Invalid paper portfolio strategy');
      if (stratErr) return sendJson(res, { ok: false, error: stratErr }, 400);
      const out = store.createPaperPortfolio(sub, {
        name: body.name,
        strategy: body.strategy,
        initialCash: body.initialCash,
        notes: body.notes,
      });
      if (out?.error) return sendJson(res, { ok: false, error: out.error }, out.status || 400);
      return sendJson(res, { ok: true, id: out, ...enrichPaperState(sub) });
    }
    if (req.method === 'DELETE') {
      if (!checkRateLimit(`ppd:${sub}`, 30)) return sendJson(res, { ok: false, error: 'Rate limit exceeded' }, 429);
      store.deletePaperPortfolio(sub, url.searchParams.get('id') || '');
      return sendJson(res, { ok: true, ...enrichPaperState(sub) });
    }
  }

  if (req.method === 'POST' && p === '/api/labs/paper/order') {
    if (!checkRateLimit(`ppo:${sub}`, 40)) return sendJson(res, { ok: false, error: 'Rate limit exceeded' }, 429);
    const body = await readBody(req, 16 * 1024).catch(() => null);
    if (!isPlainObject(body)) return sendJson(res, { ok: false, error: 'Invalid JSON body' }, 400);
    if (body.side !== undefined && body.side !== null && body.side !== '') {
      const sideU = typeof body.side === 'string' ? body.side.trim().toUpperCase() : '';
      if (sideU !== 'BUY' && sideU !== 'SELL') {
        return sendJson(res, { ok: false, error: 'side must be BUY or SELL' }, 400);
      }
    }
    const pMktRes = parseOptionalMarket(body.market);
    if (pMktRes.error) return sendJson(res, { ok: false, error: pMktRes.error }, 400);
    const cadErr = validateOptionalEnum(body.reviewCadence, VALID_PAPER_CADENCES, 'reviewCadence must be weekly or monthly', { trim: true, lower: true });
    if (cadErr) return sendJson(res, { ok: false, error: cadErr }, 400);
    const sigErr = validateOptionalEnum(body.signalAtEntry, VALID_PAPER_SIGNALS, 'Invalid signalAtEntry', { trim: true });
    if (sigErr) return sendJson(res, { ok: false, error: sigErr }, 400);
    const numErr =
      validateOptionalNum(body.sl, 'Stop-loss', { min: 0, max: 1e8, gtMin: true })
      || validateOptionalNum(body.target, 'Target price', { min: 0, max: 1e8, gtMin: true })
      || validateOptionalNum(body.scoreAtEntry, 'Score at entry', { min: 0, max: 100 })
      || validateOptionalNum(body.fundScoreAtEntry, 'Fundamental score at entry', { min: 0, max: 100 })
      || validateOptionalNum(body.techScoreAtEntry, 'Technical score at entry', { min: 0, max: 100 });
    if (numErr) return sendJson(res, { ok: false, error: numErr }, 400);
    const fxRate = resolveFxRate(store.getPortfolio(sub));
    const cleanPaperSym = sanitizeSym(body.sym || '');
    const hasUsPaper = /\.US$/i.test(cleanPaperSym);
    const hasInPaper = /\.(?:IN|NS|BO)$/i.test(cleanPaperSym);
    const paperMkt = hasUsPaper ? 'US' : (hasInPaper ? 'IN' : pMktRes.value);
    const normPaperSym = hasInPaper ? cleanPaperSym.replace(/\.(?:IN|NS|BO)$/i, '') : body.sym;
    const out = store.openPaperTrade(sub, { ...body, sym: normPaperSym, market: paperMkt, fxRate });
    if (out?.error) return sendJson(res, { ok: false, error: out.error }, out.status || 400);
    return sendJson(res, { ok: true, id: out, ...enrichPaperState(sub) });
  }

  if (req.method === 'POST' && p === '/api/labs/paper/close') {
    if (!checkRateLimit(`ppc:${sub}`, 40)) return sendJson(res, { ok: false, error: 'Rate limit exceeded' }, 429);
    const body = await readBody(req, 8 * 1024).catch(() => null);
    const id = isPlainObject(body) && typeof body.id === 'string' ? body.id.trim() : '';
    if (!id) return sendJson(res, { ok: false, error: 'Trade id and exit price required' }, 400);
    const fxRate = resolveFxRate(store.getPortfolio(sub));
    const out = store.closePaperTrade(sub, id, body.exitPrice, fxRate, body.exitDate);
    if (out?.error) return sendJson(res, { ok: false, error: out.error }, out.status || 400);
    return sendJson(res, { ok: true, ...enrichPaperState(sub) });
  }

  if (req.method === 'POST' && p === '/api/labs/paper/checkin') {
    if (!checkRateLimit(`ppchk:${sub}`, 40)) return sendJson(res, { ok: false, error: 'Rate limit exceeded' }, 429);
    const body = await readBody(req, 8 * 1024).catch(() => null);
    const id = isPlainObject(body) && typeof body.id === 'string' ? body.id.trim() : '';
    if (!id) return sendJson(res, { ok: false, error: 'Trade id and follow-up price required' }, 400);
    const out = store.addPaperCheckin(sub, id, {
      date: body.date,
      price: body.price,
      note: body.note,
    });
    if (out?.error) return sendJson(res, { ok: false, error: out.error }, out.status || 400);
    return sendJson(res, { ok: true, checkin: out, ...enrichPaperState(sub) });
  }

  if (req.method === 'DELETE' && p === '/api/labs/paper/trade') {
    if (!checkRateLimit(`ppd:${sub}`, 40)) return sendJson(res, { ok: false, error: 'Rate limit exceeded' }, 429);
    const fxRate = resolveFxRate(store.getPortfolio(sub));
    store.deletePaperTrade(sub, url.searchParams.get('id') || '', fxRate);
    return sendJson(res, { ok: true, ...enrichPaperState(sub) });
  }

  // --- Filing & Thesis-Drift Research Vault ---
  if (p === '/api/labs/filings') {
    const rawMktQ = String(url.searchParams.get('market') || '').trim().toUpperCase();
    const mktQ = rawMktQ === 'US' || rawMktQ === 'IN' ? rawMktQ : '';
    const invalidMktQ = Boolean(rawMktQ && !mktQ);
    const rawSymQ = String(url.searchParams.get('sym') || '').trim();
    const symQ = sanitizeSym(rawSymQ);
    const invalidSymQ = Boolean(rawSymQ && !symQ);
    if (req.method === 'GET') {
      if (invalidSymQ || invalidMktQ) return sendJson(res, { ok: true, filings: [], drift: null });
      return sendVersionedJson(req, res, {
        cacheKey: `filings|${sub}|${symQ}|${mktQ}`,
        compute: () => {
          const filings = store.listFilingNotes(sub, symQ, 200, mktQ);
          const drift = symQ ? buildThesisDrift(sub, symQ, filings, mktQ) : null;
          return { ok: true, filings, drift };
        },
      });
    }
    if (req.method === 'POST') {
      if (!checkRateLimit(`fl:${sub}`, 40)) return sendJson(res, { ok: false, error: 'Rate limit exceeded' }, 429);
      const body = await readBody(req, 32 * 1024).catch(() => null);
      if (!isPlainObject(body)) return sendJson(res, { ok: false, error: 'Invalid JSON body' }, 400);
      const flMktRes = parseOptionalMarket(body.market);
      if (flMktRes.error) return sendJson(res, { ok: false, error: flMktRes.error }, 400);
      const ftErr = validateOptionalEnum(body.filingType, VALID_FILING_TYPES, 'Invalid filingType');
      if (ftErr) return sendJson(res, { ok: false, error: ftErr }, 400);
      const gsErr = validateOptionalEnum(body.guidanceStatus, VALID_GUIDANCE_STATES, 'Invalid guidanceStatus');
      if (gsErr) return sendJson(res, { ok: false, error: gsErr }, 400);
      const flNumErr =
        validateOptionalNum(body.promoterPct, 'Promoter holding %', { min: 0, max: 100 })
        || validateOptionalNum(body.pledgePct, 'Pledge %', { min: 0, max: 100 })
        || validateOptionalNum(body.cfoToPat, 'CFO/PAT', { min: -1e6, max: 1e6 })
        || validateOptionalNum(body.debtToEquity, 'Debt/Equity', { min: 0, max: 1e6 });
      if (flNumErr) return sendJson(res, { ok: false, error: flNumErr }, 400);
      const bodyMkt = flMktRes.value || mktQ;
      const out = store.createFilingNote(sub, { ...body, market: bodyMkt });
      if (out?.error) return sendJson(res, { ok: false, error: out.error }, out.status || 400);
      const sym = sanitizeSym(body.sym || '');
      const filings = store.listFilingNotes(sub, sym, 200, bodyMkt);
      return sendJson(res, { ok: true, id: out, filings, drift: buildThesisDrift(sub, sym, filings, bodyMkt) });
    }
    if (req.method === 'DELETE') {
      if (!checkRateLimit(`fld:${sub}`, 40)) return sendJson(res, { ok: false, error: 'Rate limit exceeded' }, 429);
      store.deleteFilingNote(sub, url.searchParams.get('id') || '');
      if (invalidSymQ || invalidMktQ) return sendJson(res, { ok: true, filings: [], drift: null });
      const filings = store.listFilingNotes(sub, symQ, 200, mktQ);
      return sendJson(res, { ok: true, filings, drift: buildThesisDrift(sub, symQ, filings, mktQ) });
    }
  }

  // --- Pre-Trade Conviction Checklists ---
  if (p === '/api/labs/checklists') {
    if (req.method === 'GET') {
      const rawSym = String(url.searchParams.get('sym') || '').trim();
      const sym = sanitizeSym(rawSym);
      const rawMkt = String(url.searchParams.get('market') || '').trim().toUpperCase();
      if ((rawSym && !sym) || (rawMkt && rawMkt !== 'IN' && rawMkt !== 'US')) {
        return sendJson(res, { ok: true, checklists: [], checklist: null });
      }
      const hasUs = /\.US$/i.test(sym);
      const hasIn = /\.(?:IN|NS|BO)$/i.test(sym);
      const market = hasUs ? 'US' : (hasIn ? 'IN' : rawMkt);
      const normSym = hasIn ? sym.replace(/\.(?:IN|NS|BO)$/i, '') : sym;
      return sendVersionedJson(req, res, {
        cacheKey: `checklists|${sub}|${normSym}|${market}`,
        compute: () => {
          const checklists = store.listConvictionChecklists(sub, normSym, market);
          return { ok: true, checklists, checklist: normSym ? (checklists[0] || null) : null };
        },
      });
    }
    if (req.method === 'POST' || req.method === 'PUT') {
      if (!checkRateLimit(`chk:${sub}`, 60)) return sendJson(res, { ok: false, error: 'Rate limit exceeded' }, 429);
      const body = await readBody(req, 16 * 1024).catch(() => null);
      if (!isPlainObject(body)) return sendJson(res, { ok: false, error: 'Invalid JSON body' }, 400);
      if (!Array.isArray(body.items) && !isPlainObject(body.items)) {
        return sendJson(res, { ok: false, error: 'Checklist items must be an array or object' }, 400);
      }
      if (body.thesisNote !== undefined && body.thesisNote !== null && typeof body.thesisNote !== 'string') {
        return sendJson(res, { ok: false, error: 'thesisNote must be a string' }, 400);
      }
      if (body.invalidation !== undefined && body.invalidation !== null && typeof body.invalidation !== 'string') {
        return sendJson(res, { ok: false, error: 'invalidation must be a string' }, 400);
      }
      if (body.market !== undefined && body.market !== null) {
        if (typeof body.market !== 'string') {
          return sendJson(res, { ok: false, error: 'Market must be IN or US' }, 400);
        }
        const normBodyMkt = body.market.trim().toUpperCase();
        if (normBodyMkt && normBodyMkt !== 'IN' && normBodyMkt !== 'US') {
          return sendJson(res, { ok: false, error: 'Market must be IN or US' }, 400);
        }
      }
      const cleanChkSym = sanitizeSym(body.sym || '');
      const hasUs = /\.US$/i.test(cleanChkSym);
      const hasIn = /\.(?:IN|NS|BO)$/i.test(cleanChkSym);
      const normBodyMkt = typeof body.market === 'string' ? body.market.trim().toUpperCase() : '';
      const chkMkt = hasUs ? 'US' : (hasIn ? 'IN' : normBodyMkt);
      const normChkSym = hasIn ? cleanChkSym.replace(/\.(?:IN|NS|BO)$/i, '') : body.sym;
      const out = store.upsertConvictionChecklist(sub, { ...body, sym: normChkSym, market: chkMkt });
      if (out?.error) return sendJson(res, { ok: false, error: out.error }, out.status || 400);
      return sendJson(res, { ok: true, checklist: out, checklists: store.listConvictionChecklists(sub, out.sym, out.market) });
    }
    if (req.method === 'DELETE') {
      if (!checkRateLimit(`chkd:${sub}`, 40)) return sendJson(res, { ok: false, error: 'Rate limit exceeded' }, 429);
      const sym = sanitizeSym(url.searchParams.get('sym') || '');
      const rawMkt = String(url.searchParams.get('market') || '').trim().toUpperCase();
      if (!sym) return sendJson(res, { ok: false, error: 'Valid symbol is required' }, 400);
      if (rawMkt && rawMkt !== 'IN' && rawMkt !== 'US') {
        return sendJson(res, { ok: false, error: 'Market must be IN or US' }, 400);
      }
      const hasUs = /\.US$/i.test(sym);
      const hasIn = /\.(?:IN|NS|BO)$/i.test(sym);
      const market = hasUs ? 'US' : (hasIn ? 'IN' : rawMkt);
      const normDelSym = hasIn ? sym.replace(/\.(?:IN|NS|BO)$/i, '') : sym;
      store.deleteConvictionChecklist(sub, normDelSym, market);
      return sendJson(res, { ok: true, checklists: store.listConvictionChecklists(sub) });
    }
  }

  // --- Built-In Automated IST Scheduler ---
  if (p === '/api/wealth/scheduler') {
    if (req.method === 'GET') {
      return sendVersionedJson(req, res, {
        cacheKey: `scheduler|${sub}`,
        compute: () => ({ ok: true, ...store.getUserSchedule(sub) }),
      });
    }
    if (req.method === 'POST' || req.method === 'PUT') {
      if (!checkRateLimit(`sch:${sub}`, 20)) return sendJson(res, { ok: false, error: 'Rate limit exceeded' }, 429);
      const body = await readBody(req, 8 * 1024).catch(() => null);
      if (!isPlainObject(body)) return sendJson(res, { ok: false, error: 'Invalid JSON body' }, 400);
      const TIME_KEYS = ['autoSnapshotTime', 'preMarketTime', 'globalCuesWhatsappTime', 'postCloseTime', 'weeklyReviewTime'];
      const BOOL_KEYS = ['enabled', 'autoSnapshotEnabled', 'preMarketDigest', 'globalCuesWhatsappEnabled', 'postCloseDigest', 'weeklyReviewDigest', 'evaluateAlerts', 'evaluateScreens'];
      const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
      let providedCount = 0;
      const patch = {};
      for (const k of TIME_KEYS) {
        if (body[k] === undefined) continue;
        if (typeof body[k] !== 'string' || !TIME_RE.test(body[k].trim())) {
          return sendJson(res, { ok: false, error: `${k} must be a valid HH:MM (00:00-23:59) time` }, 400);
        }
        patch[k] = body[k].trim();
        providedCount++;
      }
      for (const k of BOOL_KEYS) {
        if (body[k] === undefined) continue;
        if (typeof body[k] !== 'boolean') {
          return sendJson(res, { ok: false, error: `${k} must be a boolean` }, 400);
        }
        patch[k] = body[k];
        providedCount++;
      }
      if (body.weeklyReviewDay !== undefined) {
        const dayNum = optNum(body.weeklyReviewDay);
        if (dayNum == null || !Number.isInteger(dayNum) || dayNum < 0 || dayNum > 6) {
          return sendJson(res, { ok: false, error: 'weeklyReviewDay must be an integer between 0 (Sun) and 6 (Sat)' }, 400);
        }
        patch.weeklyReviewDay = dayNum;
        providedCount++;
      }
      if (providedCount === 0) {
        return sendJson(res, { ok: false, error: 'At least one schedule configuration field is required' }, 400);
      }
      const existingCfg = store.getUserSchedule(sub).config;
      return sendJson(res, { ok: true, ...store.saveUserSchedule(sub, { ...existingCfg, ...patch }) });
    }
  }
  if (req.method === 'POST' && p === '/api/wealth/scheduler/run') {
    if (!checkRateLimit(`schrun:${sub}`, 12)) return sendJson(res, { ok: false, error: 'Too many manual scheduler runs. Wait a minute.' }, 429);
    const body = await readBody(req, 8 * 1024).catch(() => null);
    if (!isPlainObject(body)) return sendJson(res, { ok: false, error: 'Invalid JSON body' }, 400);
    const task = typeof body.task === 'string' ? body.task.trim() : '';
    if (task === 'indicators_in' || task === 'indicators_us' || task === 'ipo_video_scan') {
      req.setTimeout?.(0);
      res.setTimeout?.(0);
    }
    const result = await runScheduledTaskForUser(sub, task, { isAdmin: isAdminSession(session) });
    if (!result.ok) return sendJson(res, result, result.status || (result.busy ? 429 : 400));
    return sendJson(res, { ok: true, result, ...store.getUserSchedule(sub) });
  }

  // --- Live AMFI Mutual Fund Search, NAV Sync & CAS Importer ---
  if (req.method === 'GET' && p === '/api/wealth/amfi/search') {
    if (!checkRateLimit(`amfis:${sub}`, 30)) return sendJson(res, { ok: false, error: 'Rate limit exceeded' }, 429);
    const q = String(url.searchParams.get('q') || '').trim().slice(0, 120);
    if (q.length < 2) return sendJson(res, { ok: true, schemes: [] });
    try {
      const schemes = await searchAmfiSchemes(q, 25);
      return sendJson(res, { ok: true, schemes });
    } catch (err) {
      console.error('[amfi:search]', err?.message || err);
      return sendJson(res, { ok: false, error: 'AMFI search is temporarily unavailable' }, 502);
    }
  }

  if (req.method === 'POST' && p === '/api/wealth/amfi/sync') {
    if (!checkRateLimit(`amfisync:${sub}`, 6)) return sendJson(res, { ok: false, error: 'Too many AMFI sync requests. Please wait a minute.' }, 429);
    try {
      const catalog = await loadAmfiCatalog(false);
      const assets = store.listOtherAssets(sub);
      let updated = 0;
      for (const a of assets) {
        if (a.category !== 'mutual_fund' || !a.amfiCode) continue;
        const hit = catalog.byCode.get(String(a.amfiCode));
        if (hit && hit.nav > 0) {
          if (store.updateOtherAssetNav(sub, a.id, { nav: hit.nav, navDate: hit.date })) updated += 1;
        }
      }
      return sendJson(res, {
        ok: true,
        updated,
        catalogSize: catalog.schemes.length,
        assets: store.listOtherAssets(sub),
      });
    } catch (err) {
      console.error('[amfi:sync]', err?.message || err);
      return sendJson(res, { ok: false, error: 'Failed to sync AMFI NAVs right now' }, 502);
    }
  }

  if (req.method === 'POST' && p === '/api/wealth/cas/import') {
    if (!checkRateLimit(`cas:${sub}`, 10)) return sendJson(res, { ok: false, error: 'Rate limit exceeded' }, 429);
    const body = await readBody(req, 2 * 1024 * 1024).catch(() => null);
    if (!isPlainObject(body) || typeof body.content !== 'string') {
      return sendJson(res, { ok: false, error: 'CAS CSV or JSON content is required' }, 400);
    }
    const parsed = parseCasHoldingsText(body.content);
    if (parsed.error) return sendJson(res, { ok: false, error: parsed.error }, 400);
    let imported = 0;
    let warning = null;
    for (const item of parsed.items) {
      const out = store.createOtherAsset(sub, item);
      if (out?.error) {
        warning = out.error;
        break;
      }
      imported += 1;
    }
    const skipped = Math.max(0, parsed.items.length - imported);
    return sendJson(res, { ok: true, imported, skipped, warning, assets: store.listOtherAssets(sub) });
  }

  return false;
}
