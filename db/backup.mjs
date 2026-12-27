import { db, getIstDay, parseJsonSafe, withWriteTx } from './connection.mjs';
import { cleanSym, isStrictIsoDate, parseMarketSymbol, safeDate, safeNum, safeOptNum, safeStr, uid } from './helpers.mjs';
import { saveState } from './portfolio.mjs';
import {
  ALERT_KINDS,
  createAlert,
  getRebalanceTargets,
  listAllPortfolioSnapshots,
  listAlerts,
  listSavedViews,
  listTrailingStops,
  saveRebalanceTargets,
  saveView,
  upsertPortfolioSnapshot,
  upsertTrailingStop,
} from './analytics.mjs';
import {
  createEarningsNote,
  createJournalEntry,
  createOtherAsset,
  createTaxLot,
  listEarningsNotes,
  listJournal,
  listOtherAssets,
  listTaxLots,
} from './ledgerAssets.mjs';

import {
  createFilingNote,
  createPaperPortfolio,
  getUserSchedule,
  listConvictionChecklists,
  listFilingNotes,
  listPaperPortfolios,
  listPaperTrades,
  reconcilePaperPortfolioCash,
  saveUserSchedule,
  upsertConvictionChecklist,
} from './labs.mjs';
import {
  createCashflow,
  createClosedTrade,
  createFamilyMember,
  createGoal,
  createInsiderDeal,
  createNewsItem,
  createSip,
  listCashflows,
  listClosedTrades,
  listFamilyMembers,
  listGoals,
  listInsiderDeals,
  listNews,
  listSips,
} from './wealth.mjs';

export function exportUserBackupData(sub) {
  const state = db.prepare('SELECT custom_sls_json, notes_json, ipo_stubs_json, queue_json FROM user_state WHERE sub = ?').get(sub);
  return {
    version: 1,
    exportedAt: new Date().toISOString(),
    state: state
      ? {
          customSLs: parseJsonSafe(state.custom_sls_json, {}),
          notes: parseJsonSafe(state.notes_json, {}),
          ipoStubs: parseJsonSafe(state.ipo_stubs_json, []),
          queue: parseJsonSafe(state.queue_json, []),
        }
      : null,
    alerts: listAlerts(sub),
    journal: listJournal(sub, '', 500),
    earnings: listEarningsNotes(sub),
    otherAssets: listOtherAssets(sub),
    savedViews: listSavedViews(sub),
    taxLots: listTaxLots(sub),
    trailingStops: listTrailingStops(sub),
    rebalanceTargets: getRebalanceTargets(sub),
    snapshots: listAllPortfolioSnapshots(sub),
    schedule: getUserSchedule(sub)?.config || null,
    paperPortfolios: listPaperPortfolios(sub),
    paperTrades: listPaperTrades(sub),
    filingNotes: listFilingNotes(sub, '', 500),
    convictionChecklists: listConvictionChecklists(sub),
    closedTrades: listClosedTrades(sub),
    cashflows: listCashflows(sub),
    goals: listGoals(sub),
    sips: listSips(sub),
    familyMembers: listFamilyMembers(sub),
    newsItems: listNews(sub),
    insiderDeals: listInsiderDeals(sub),
  };
}

export function restoreUserBackupData(sub, payload) {
  const isObj = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
  const isPresent = (v) => (typeof v === 'string' ? v.trim() !== '' : (v !== undefined && v !== null));
  const optInRange = (v, min, max, gtMin = false) => {
    if (!isPresent(v)) return true;
    const n = safeOptNum(v);
    if (n == null) return false;
    return (gtMin ? n > min : n >= min) && n <= max;
  };
  if (!isObj(payload) || payload.version !== 1) {
    throw new Error('Unsupported backup format');
  }
  return withWriteTx(() => {
    const counts = {
      alerts: 0, journal: 0, earnings: 0, otherAssets: 0, savedViews: 0, taxLots: 0,
      trailingStops: 0, snapshots: 0, filingNotes: 0, convictionChecklists: 0,
      paperPortfolios: 0, paperTrades: 0, closedTrades: 0, cashflows: 0,
      goals: 0, sips: 0, familyMembers: 0, newsItems: 0, insiderDeals: 0, stateRestored: false,
    };
    if (isObj(payload.state)) {
      saveState(sub, payload.state);
      counts.stateRestored = true;
    }
    if (Array.isArray(payload.alerts)) {
      db.prepare('DELETE FROM user_alerts WHERE sub = ?').run(sub);
      const alertIds = new Set();
      for (const a of payload.alerts.slice(0, 500)) {
        if (!isObj(a)) continue;
        const sym = cleanSym(a.sym);
        const hasKind = a.kind !== undefined && a.kind !== null && a.kind !== '';
        if (hasKind && (typeof a.kind !== 'string' || !ALERT_KINDS.has(a.kind))) continue;
        const kind = hasKind ? a.kind : 'price_below';
        const thr = safeOptNum(a.threshold);
        const hasThr = isPresent(a.threshold);
        let thrOk = true;
        if (kind === 'rsi_below' || kind === 'rsi_above') thrOk = thr != null && thr >= 0 && thr <= 100;
        else if (kind === 'sl_hit') thrOk = !hasThr || (thr != null && thr > 0 && thr <= 1e9);
        else if (kind !== 'pattern') thrOk = thr != null && thr > 0 && thr <= 1e9;
        if (sym && thrOk && optInRange(a.lastValue, 0, 1e9)) {
          const out = createAlert(sub, { ...a, sym, kind });
          if (typeof out === 'string') alertIds.add(out);
        }
      }
      counts.alerts = alertIds.size;
    }
    if (Array.isArray(payload.journal)) {
      db.prepare('DELETE FROM trade_journal WHERE sub = ?').run(sub);
      for (const j of payload.journal.slice(0, 500)) {
        if (!isObj(j)) continue;
        const sym = cleanSym(j.sym);
        if (sym && optInRange(j.priceAtEntry, 0, 1e8)) {
          const out = createJournalEntry(sub, { ...j, sym });
          if (typeof out === 'string') counts.journal++;
        }
      }
    }
    if (Array.isArray(payload.earnings)) {
      db.prepare('DELETE FROM earnings_notes WHERE sub = ?').run(sub);
      for (const e of payload.earnings.slice(0, 500)) {
        if (!isObj(e)) continue;
        const sym = cleanSym(e.sym);
        if (sym) {
          const out = createEarningsNote(sub, { ...e, sym });
          if (typeof out === 'string') counts.earnings++;
        }
      }
    }
    if (Array.isArray(payload.otherAssets)) {
      db.prepare('DELETE FROM other_assets WHERE sub = ?').run(sub);
      for (const o of payload.otherAssets.slice(0, 500)) {
        if (!isObj(o)) continue;
        const uNum = isPresent(o.units) ? safeOptNum(o.units) : null;
        const nNum = isPresent(o.lastNav) ? safeOptNum(o.lastNav) : null;
        const derivedOk = isPresent(o.current) || !(uNum != null && nNum != null && uNum > 0 && nNum > 0)
          || (Number.isFinite(uNum * nNum) && uNum * nNum <= 1e13);
        if (
          typeof o.name === 'string' && o.name.trim()
          && optInRange(o.invested, 0, 1e13) && optInRange(o.current, 0, 1e13)
          && optInRange(o.units, 0, 1e12) && optInRange(o.lastNav, 0, 1e9, true)
          && derivedOk
        ) {
          const out = createOtherAsset(sub, o);
          if (typeof out === 'string') counts.otherAssets++;
        }
      }
    }
    if (Array.isArray(payload.savedViews)) {
      db.prepare('DELETE FROM saved_views WHERE sub = ?').run(sub);
      for (const v of payload.savedViews.slice(0, 200)) {
        if (!isObj(v)) continue;
        if (typeof v.name === 'string' && v.name.trim()) {
          try {
            const out = saveView(sub, { ...v, id: undefined });
            if (typeof out === 'string') counts.savedViews++;
          } catch {}
        }
      }
    }
    if (Array.isArray(payload.taxLots)) {
      db.prepare('DELETE FROM tax_lots WHERE sub = ?').run(sub);
      for (const t of payload.taxLots.slice(0, 2000)) {
        if (!t || typeof t !== 'object' || Array.isArray(t)) continue;
        const sym = cleanSym(t.sym);
        const qty = safeOptNum(t.qty);
        const buyPx = safeOptNum(t.buyPrice);
        if (
          sym && qty != null && qty >= 1e-6 && qty <= 1e9
          && buyPx != null && buyPx >= 0 && buyPx <= 1e8
          && optInRange(t.soldPrice, 0, 1e8) && optInRange(t.fxRateAtBuy, 0, 1000, true)
        ) {
          const out = createTaxLot(sub, { ...t, sym, qty, buyPrice: buyPx });
          if (typeof out === 'string') counts.taxLots++;
        }
      }
    }
    if (Array.isArray(payload.trailingStops)) {
      db.prepare('DELETE FROM trailing_stops WHERE sub = ?').run(sub);
      const tsIds = new Set();
      for (const ts of payload.trailingStops.slice(0, 300)) {
        if (!ts || typeof ts !== 'object' || Array.isArray(ts)) continue;
        const sym = cleanSym(ts.sym);
        const hasMode = isPresent(ts.mode);
        if (hasMode && ts.mode !== 'atr' && ts.mode !== 'pct') continue;
        const mode = hasMode ? ts.mode : 'pct';
        const param = safeOptNum(ts.param);
        const peakRaw = ts.peakPrice === undefined || ts.peakPrice === '' || ts.peakPrice === null
          ? 0
          : safeOptNum(ts.peakPrice);
        const paramOk = param != null && (mode === 'atr' ? param >= 0.5 && param <= 8 : param >= 1 && param <= 50);
        if (sym && paramOk && peakRaw != null && peakRaw >= 0 && peakRaw <= 1e9) {
          const out = upsertTrailingStop(sub, { ...ts, sym, mode, param, peakPrice: peakRaw, triggeredAt: ts.triggeredAt || null });
          if (typeof out === 'string') tsIds.add(out);
        }
      }
      counts.trailingStops = tsIds.size;
    }
    if (payload.rebalanceTargets && typeof payload.rebalanceTargets === 'object' && !Array.isArray(payload.rebalanceTargets)) {
      saveRebalanceTargets(sub, payload.rebalanceTargets);
    }
    if (Array.isArray(payload.snapshots)) {
      db.prepare('DELETE FROM portfolio_snapshots WHERE sub = ?').run(sub);
      const snapDays = new Set();
      for (const s of payload.snapshots.slice(0, 2000)) {
        if (
          isObj(s) && isStrictIsoDate(s.day)
          && optInRange(s.usdInr, 40, 200)
          && optInRange(s.niftyClose, 0, 1e9, true) && optInRange(s.sp500Close, 0, 1e9, true)
          && optInRange(s.invested, 0, 1e13) && optInRange(s.current, 0, 1e13)
          && optInRange(s.inCurrent, 0, 1e13) && optInRange(s.usCurrent, 0, 1e13)
          && optInRange(s.pnl, -1e13, 1e13) && optInRange(s.dayChg, -1e13, 1e13)
        ) {
          const out = upsertPortfolioSnapshot(sub, s);
          if (typeof out === 'string') snapDays.add(out);
        }
      }
      counts.snapshots = snapDays.size;
    }
    if (isObj(payload.schedule)) {
      saveUserSchedule(sub, payload.schedule);
    }
    if (Array.isArray(payload.filingNotes)) {
      db.prepare('DELETE FROM filing_notes WHERE sub = ?').run(sub);
      for (const fn of payload.filingNotes.slice(0, 500)) {
        if (!isObj(fn)) continue;
        const sym = cleanSym(fn.sym);
        if (sym && typeof fn.title === 'string' && fn.title.trim() && optInRange(fn.cfoToPat, -1e6, 1e6) && optInRange(fn.debtToEquity, 0, 1e6)) {
          const out = createFilingNote(sub, { ...fn, sym });
          if (typeof out === 'string') counts.filingNotes++;
        }
      }
    }
    if (Array.isArray(payload.convictionChecklists)) {
      db.prepare('DELETE FROM conviction_checklists WHERE sub = ?').run(sub);
      const chkIds = new Set();
      for (const chk of payload.convictionChecklists.slice(0, 300)) {
        if (!isObj(chk)) continue;
        const sym = cleanSym(chk.sym);
        if (sym) {
          const out = upsertConvictionChecklist(sub, { ...chk, sym });
          if (out && !out.error && out.id) chkIds.add(out.id);
        }
      }
      counts.convictionChecklists = chkIds.size;
    }
    if (Array.isArray(payload.paperPortfolios)) {
      db.prepare('DELETE FROM paper_trades WHERE sub = ?').run(sub);
      db.prepare('DELETE FROM paper_portfolios WHERE sub = ?').run(sub);
      const idMap = new Map();
      const createdPfIds = [];
      for (const pp of payload.paperPortfolios.slice(0, 20)) {
        if (!isObj(pp)) continue;
        if (typeof pp.name === 'string' && pp.name.trim()) {
          const newId = createPaperPortfolio(sub, pp);
          if (typeof newId === 'string') {
            createdPfIds.push(newId);
            if (typeof pp.id === 'string' && pp.id) idMap.set(pp.id, newId);
            counts.paperPortfolios++;
          }
        }
      }
      if (Array.isArray(payload.paperTrades) && idMap.size > 0) {
        const VALID_PAPER_SIGS = new Set(['Strong Buy', 'Buy', 'Hold', 'Sell', 'Strong Sell', 'Manual']);
        const insPt = db.prepare(
          `INSERT INTO paper_trades (
             id, portfolio_id, sub, sym, market, side, qty, entry_price, entry_fx_rate, entry_date,
             sl, target, status, exit_price, exit_date, opened_at, closed_at,
             signal_at_entry, score_at_entry, fund_score_at_entry, tech_score_at_entry,
             review_cadence, checkins_json, note
           )
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
        const nowIso = new Date().toISOString();
        const todayIso = getIstDay();
        const clampDay = (d, fallback) => {
          const s = typeof d === 'string' ? d.trim() : '';
          const safe = isStrictIsoDate(s, { minYear: 2000, maxYear: 2100 }) ? s : fallback;
          return safe > todayIso ? todayIso : safe;
        };
        const MAX_PAPER_NOTIONAL = 1e11;
        const cleanIsoStamp = (raw, fallback) => {
          if (typeof raw !== 'string') return fallback;
          const s = raw.trim();
          if (!s || s.length > 40 || !isStrictIsoDate(s.slice(0, 10), { minYear: 2000, maxYear: 2100 })) return fallback;
          return Number.isFinite(Date.parse(s)) ? s : fallback;
        };
        for (const pt of payload.paperTrades.slice(0, 500)) {
          if (!isObj(pt)) continue;
          const mappedPfId = typeof pt.portfolioId === 'string' && pt.portfolioId ? idMap.get(pt.portfolioId) : undefined;
          const parsed = parseMarketSymbol(pt?.sym, pt?.market, '', { defaultMarket: 'IN' });
          const qty = safeNum(pt?.qty, 0);
          const entry = safeNum(pt?.entryPrice, 0);
          const mkt = parsed.market || 'IN';
          const sym = parsed.sym;
          const fxRaw = safeOptNum(pt.entryFxRate);
          const entryFxRate = mkt === 'US' ? (fxRaw != null && fxRaw >= 40 && fxRaw <= 200 ? fxRaw : null) : 1;
          const notional = qty * entry * (mkt === 'US' ? (entryFxRate || 86) : 1);
          if (!mappedPfId || !sym || qty <= 0 || qty > 1e8 || entry < 0.01 || entry > 1e8 || !Number.isFinite(notional) || notional > MAX_PAPER_NOTIONAL) continue;
          const exitPx = safeOptNum(pt.exitPrice);
          const hasValidExit = exitPx != null && exitPx >= 0.01 && exitPx <= 1e8 && (qty * exitPx * (mkt === 'US' ? (entryFxRate || 86) : 1)) <= MAX_PAPER_NOTIONAL;
          const status = pt.status === 'closed' && hasValidExit ? 'closed' : 'open';
          const slRaw = safeOptNum(pt.sl);
          const targetRaw = safeOptNum(pt.target);
          const side = safeStr(pt.side).trim().toUpperCase() === 'SELL' ? 'SELL' : 'BUY';
          const slValid = slRaw != null && slRaw > 0 && slRaw <= 1e8 && (side === 'SELL' ? slRaw > entry : slRaw < entry);
          const targetValid = targetRaw != null && targetRaw > 0 && targetRaw <= 1e8 && (side === 'SELL' ? targetRaw < entry : targetRaw > entry);
          const openedAt = cleanIsoStamp(pt.openedAt, nowIso);
          const closedAt = status === 'closed' ? cleanIsoStamp(pt.closedAt, nowIso) : null;
          const entryDate = clampDay(pt.entryDate, clampDay(openedAt.slice(0, 10), todayIso));
          const rawExitDate = status === 'closed'
            ? clampDay(pt.exitDate, clampDay(closedAt ? closedAt.slice(0, 10) : todayIso, todayIso))
            : null;
          const exitDate = rawExitDate && rawExitDate >= entryDate ? rawExitDate : (status === 'closed' ? entryDate : null);
          const signalAtEntry = VALID_PAPER_SIGS.has(pt.signalAtEntry) ? pt.signalAtEntry : 'Manual';
          const boundScore = (v) => {
            const n = safeOptNum(v);
            return n != null && n >= 0 && n <= 100 ? Math.round(n) : null;
          };
          const reviewCadence = pt.reviewCadence === 'monthly' ? 'monthly' : 'weekly';
          const checkins = Array.isArray(pt.checkins)
            ? pt.checkins
                .filter((c) => {
                  if (!isObj(c)) return false;
                  const cDate = safeDate(c.date, '');
                  const cPx = safeOptNum(c.price);
                  return Boolean(cDate) && cDate >= entryDate && cDate <= todayIso && cPx != null && cPx >= 0.01 && cPx <= 1e8;
                })
                .slice(0, 52)
                .map((c) => ({
                  id: typeof c.id === 'string' && c.id ? c.id.slice(0, 40) : uid('chk'),
                  date: safeDate(c.date, entryDate),
                  price: Number(safeNum(c.price, 0).toFixed(2)),
                  note: safeStr(c.note).trim().slice(0, 200),
                  recordedAt: typeof c.recordedAt === 'string' ? c.recordedAt.slice(0, 40) : null,
                }))
                .sort((a, b) => a.date.localeCompare(b.date))
            : [];
          insPt.run(
            uid('pt'),
            mappedPfId,
            sub,
            sym,
            mkt,
            side,
            qty,
            entry,
            entryFxRate,
            entryDate,
            slValid ? slRaw : null,
            targetValid ? targetRaw : null,
            status,
            status === 'closed' ? exitPx : null,
            exitDate,
            openedAt,
            closedAt,
            signalAtEntry,
            boundScore(pt.scoreAtEntry),
            boundScore(pt.fundScoreAtEntry),
            boundScore(pt.techScoreAtEntry),
            reviewCadence,
            JSON.stringify(checkins),
            safeStr(pt.note).trim().slice(0, 240)
          );
          counts.paperTrades++;
        }
      }
      for (const newPfId of createdPfIds) {
        reconcilePaperPortfolioCash(sub, newPfId);
      }
    }
    if (Array.isArray(payload.closedTrades)) {
      db.prepare('DELETE FROM closed_trades WHERE sub = ?').run(sub);
      for (const ct of payload.closedTrades.slice(0, 2000)) {
        if (!isObj(ct)) continue;
        const sym = cleanSym(ct.sym);
        const qty = safeOptNum(ct.qty);
        const buyPx = safeOptNum(ct.buyPrice);
        const sellPx = safeOptNum(ct.sellPrice);
        if (
          sym && qty != null && qty >= 1e-6 && qty <= 1e9
          && buyPx != null && buyPx >= 0 && buyPx <= 1e8
          && sellPx != null && sellPx >= 0 && sellPx <= 1e8
          && optInRange(ct.charges, 0, 2e8)
        ) {
          const out = createClosedTrade(sub, { ...ct, sym, qty, buyPrice: buyPx, sellPrice: sellPx });
          if (typeof out === 'string') counts.closedTrades++;
        }
      }
    }
    if (Array.isArray(payload.cashflows)) {
      db.prepare('DELETE FROM cashflows WHERE sub = ?').run(sub);
      for (const cf of payload.cashflows.slice(0, 3000)) {
        if (!isObj(cf)) continue;
        const amt = safeOptNum(cf.amount);
        if (amt != null && Math.abs(amt) > 0 && Math.abs(amt) <= 1e13) {
          const out = createCashflow(sub, { ...cf, amount: Math.abs(amt) });
          if (typeof out === 'string') counts.cashflows++;
        }
      }
    }
    if (Array.isArray(payload.goals)) {
      db.prepare('DELETE FROM financial_goals WHERE sub = ?').run(sub);
      for (const g of payload.goals.slice(0, 100)) {
        if (!isObj(g)) continue;
        const targetAmt = safeOptNum(g.targetAmount);
        if (
          typeof g.name === 'string' && g.name.trim()
          && targetAmt != null && targetAmt >= 1 && targetAmt <= 1e13
          && optInRange(g.currentAmount, 0, 1e13) && optInRange(g.monthlySip, 0, 1e12)
        ) {
          const out = createGoal(sub, { ...g, targetAmount: targetAmt });
          if (typeof out === 'string') counts.goals++;
        }
      }
    }
    if (Array.isArray(payload.sips)) {
      db.prepare('DELETE FROM sips WHERE sub = ?').run(sub);
      for (const s of payload.sips.slice(0, 100)) {
        if (!isObj(s)) continue;
        const amt = safeOptNum(s.amount);
        if (typeof s.name === 'string' && s.name.trim() && amt != null && amt >= 1 && amt <= 1e12) {
          const out = createSip(sub, { ...s, amount: amt });
          if (typeof out === 'string') counts.sips++;
        }
      }
    }
    if (Array.isArray(payload.familyMembers)) {
      db.prepare('DELETE FROM family_members WHERE sub = ?').run(sub);
      for (const fm of payload.familyMembers.slice(0, 30)) {
        if (!isObj(fm)) continue;
        if (
          typeof fm.name === 'string' && fm.name.trim()
          && optInRange(fm.equityInr, 0, 1e13) && optInRange(fm.otherInr, 0, 1e13) && optInRange(fm.ltcgUsedInr, 0, 1e13)
        ) {
          const out = createFamilyMember(sub, fm);
          if (typeof out === 'string') counts.familyMembers++;
        }
      }
    }
    if (Array.isArray(payload.newsItems)) {
      db.prepare('DELETE FROM news_items WHERE sub = ?').run(sub);
      for (const nw of payload.newsItems.slice(0, 500)) {
        if (!isObj(nw)) continue;
        const sym = cleanSym(nw.sym);
        if (sym && typeof nw.title === 'string' && nw.title.trim()) {
          const out = createNewsItem(sub, { ...nw, sym });
          if (typeof out === 'string') counts.newsItems++;
        }
      }
    }
    if (Array.isArray(payload.insiderDeals)) {
      db.prepare('DELETE FROM insider_deals WHERE sub = ?').run(sub);
      for (const dl of payload.insiderDeals.slice(0, 500)) {
        if (!isObj(dl)) continue;
        const sym = cleanSym(dl.sym);
        if (sym && optInRange(dl.qty, 0, 1e12) && optInRange(dl.price, 0, 1e8) && optInRange(dl.valueInr, 0, 1e14)) {
          const out = createInsiderDeal(sub, { ...dl, sym, pledgePct: dl.dealType === 'pledge' ? dl.pledgePct : null });
          if (typeof out === 'string') counts.insiderDeals++;
        }
      }
    }
    return counts;
  });
}
