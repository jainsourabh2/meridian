import { db, getIstDay, parseJsonSafe, withWriteTx } from './connection.mjs';
import { checkRowCap, isStrictIsoDate, parseMarketSymbol, safeFxRate, safeNum, safeOptNum, safeStr, uid } from './helpers.mjs';

// --- Paper Trading Sandboxes & Signal Accuracy Strategy Lab ---
const STRATEGIES = new Set(['general', 'core', 'momentum', 'value', 'swing', 'us_growth', 'dividend', 'signals']);
const VALID_SIGNALS = new Set(['Strong Buy', 'Buy', 'Hold', 'Sell', 'Strong Sell', 'Manual']);
const VALID_CADENCES = new Set(['weekly', 'monthly']);
const MAX_PAPER_NOTIONAL = 1e11;

function isValidIsoDate(s) {
  return isStrictIsoDate(s, { minYear: 2000, maxYear: 2100 });
}

function normalizeIsoDate(raw, fallback) {
  const s = safeStr(raw).trim().slice(0, 10);
  return isValidIsoDate(s) ? s : fallback;
}

function normalizeSide(raw) {
  return safeStr(raw).trim().toUpperCase() === 'SELL' ? 'SELL' : 'BUY';
}

function normalizeSignal(raw) {
  const s = safeStr(raw).trim();
  return VALID_SIGNALS.has(s) ? s : 'Manual';
}

function normalizeCadence(raw) {
  const s = safeStr(raw).trim().toLowerCase();
  return VALID_CADENCES.has(s) ? s : 'weekly';
}

function parseCheckins(raw) {
  const parsed = parseJsonSafe(raw, []);
  if (!Array.isArray(parsed)) return [];
  return parsed
    .filter((c) => c && typeof c === 'object' && isValidIsoDate(c.date) && safeOptNum(c.price) > 0)
    .slice(0, 52)
    .map((c) => ({
      id: typeof c.id === 'string' && c.id ? c.id.slice(0, 40) : uid('chk'),
      date: c.date,
      price: Number(safeNum(c.price, 0).toFixed(2)),
      note: safeStr(c.note).trim().slice(0, 200),
      recordedAt: typeof c.recordedAt === 'string' ? c.recordedAt.slice(0, 40) : null,
    }));
}

export function listPaperPortfolios(sub) {
  return db
    .prepare('SELECT * FROM paper_portfolios WHERE sub = ? ORDER BY created_at ASC')
    .all(sub)
    .map((r) => ({
      id: r.id,
      name: r.name,
      strategy: r.strategy || 'general',
      initialCash: Number(r.initial_cash || 0),
      cash: Number(r.cash || 0),
      notes: r.notes || '',
      createdAt: r.created_at,
    }));
}

export function createPaperPortfolio(sub, { name, strategy, initialCash, cash, notes }) {
  const cap = checkRowCap('paper_portfolios', sub, 20, 'paper portfolios');
  if (cap) return cap;
  const hasInitialCash = initialCash !== undefined && initialCash !== null && !(typeof initialCash === 'string' && !initialCash.trim());
  if (hasInitialCash) {
    const rawInit = safeOptNum(initialCash);
    if (rawInit == null || rawInit < 10_000 || rawInit > 1_000_000_000) {
      return { error: 'Initial cash must be between ₹10,000 and ₹100 Cr', status: 400 };
    }
  }
  const id = uid('pp');
  const now = new Date().toISOString();
  const init = Math.max(10_000, Math.min(1_000_000_000, safeNum(initialCash, 1_000_000)));
  const cashVal = cash !== undefined && cash !== null && cash !== ''
    ? Math.min(1_000_000_000, Math.max(0, safeNum(cash, init)))
    : init;
  db.prepare(
    `INSERT INTO paper_portfolios (id, sub, name, strategy, initial_cash, cash, notes, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    sub,
    (typeof name === 'string' ? name.trim().slice(0, 60) : '') || 'Signal Audit Sandbox',
    STRATEGIES.has(strategy) ? strategy : 'signals',
    init,
    cashVal,
    safeStr(notes).trim().slice(0, 300),
    now
  );
  return id;
}

export function ensureDefaultPaperPortfolio(sub) {
  return withWriteTx(() => {
    const existing = db
      .prepare('SELECT id FROM paper_portfolios WHERE sub = ? ORDER BY created_at ASC LIMIT 1')
      .get(sub);
    if (existing?.id) return existing.id;
    return createPaperPortfolio(sub, {
      name: 'Signal Audit Sandbox',
      strategy: 'signals',
      initialCash: 1_000_000,
      notes: 'Tracks Buy & Sell signals over weekly and monthly horizons.',
    });
  });
}

export function deletePaperPortfolio(sub, id) {
  return withWriteTx(() => {
    db.prepare('DELETE FROM paper_trades WHERE portfolio_id = ? AND sub = ?').run(id, sub);
    const res = db.prepare('DELETE FROM paper_portfolios WHERE id = ? AND sub = ?').run(id, sub);
    return res.changes > 0;
  });
}

export function listPaperTrades(sub, portfolioId = '') {
  if (portfolioId != null && typeof portfolioId !== 'string') return [];
  const pf = typeof portfolioId === 'string' ? portfolioId.trim() : '';
  const rows = pf
    ? db.prepare('SELECT * FROM paper_trades WHERE sub = ? AND portfolio_id = ? ORDER BY COALESCE(entry_date, substr(opened_at, 1, 10)) DESC, opened_at DESC').all(sub, pf)
    : db.prepare('SELECT * FROM paper_trades WHERE sub = ? ORDER BY COALESCE(entry_date, substr(opened_at, 1, 10)) DESC, opened_at DESC').all(sub);
  return rows.map((r) => {
    const p = parseMarketSymbol(r.sym, r.market, '', { defaultMarket: 'IN' });
    const normMkt = p.market || 'IN';
    const fallbackEntryDate = normalizeIsoDate(String(r.opened_at || '').slice(0, 10), getIstDay());
    const entryDate = normalizeIsoDate(r.entry_date, fallbackEntryDate);
    const fallbackExitDate = r.closed_at ? normalizeIsoDate(String(r.closed_at).slice(0, 10), null) : null;
    const exitDate = r.exit_date ? normalizeIsoDate(r.exit_date, fallbackExitDate) : fallbackExitDate;
    return {
      id: r.id,
      portfolioId: r.portfolio_id,
      sym: p.sym || r.sym,
      market: normMkt,
      side: normalizeSide(r.side),
      qty: Number(r.qty || 0),
      entryPrice: Number(r.entry_price || 0),
      entryFxRate: normMkt === 'US'
        ? safeFxRate(r.entry_fx_rate, null)
        : (r.entry_fx_rate != null && Number(r.entry_fx_rate) > 0 ? 1 : null),
      entryDate,
      exitDate,
      sl: r.sl != null ? Number(r.sl) : null,
      target: r.target != null ? Number(r.target) : null,
      status: r.status || 'open',
      exitPrice: r.exit_price != null ? Number(r.exit_price) : null,
      openedAt: r.opened_at,
      closedAt: r.closed_at || null,
      signalAtEntry: normalizeSignal(r.signal_at_entry),
      scoreAtEntry: r.score_at_entry != null ? Number(r.score_at_entry) : null,
      fundScoreAtEntry: r.fund_score_at_entry != null ? Number(r.fund_score_at_entry) : null,
      techScoreAtEntry: r.tech_score_at_entry != null ? Number(r.tech_score_at_entry) : null,
      reviewCadence: normalizeCadence(r.review_cadence),
      checkins: parseCheckins(r.checkins_json),
      note: r.note || '',
    };
  });
}

export function openPaperTrade(
  sub,
  {
    portfolioId,
    sym,
    market,
    side = 'BUY',
    qty,
    entryPrice,
    entryDate,
    sl,
    target,
    signalAtEntry,
    scoreAtEntry,
    fundScoreAtEntry,
    techScoreAtEntry,
    reviewCadence,
    note,
    fxRate = 86,
  }
) {
  const parsed = parseMarketSymbol(sym, market, '', { defaultMarket: 'IN' });
  if (!parsed.sym) return { error: 'Valid symbol is required', status: 400 };
  const mkt = parsed.market || 'IN';
  const cleanS = parsed.sym;

  // Validate all numeric, date, and directional fields BEFORE creating a default portfolio
  const q = safeNum(qty, 0);
  const px = safeNum(entryPrice, 0);
  if (q <= 0 || q > 1e8 || px < 0.01 || px > 1e8) {
    return { error: 'Quantity must be positive (<= 1e8) and entry price between 0.01 and 1e8', status: 400 };
  }
  const safeSide = normalizeSide(side);
  const safeFx = safeFxRate(fxRate, 86);
  const costInr = q * px * (mkt === 'US' ? safeFx : 1);
  if (!Number.isFinite(costInr) || costInr <= 0 || costInr > MAX_PAPER_NOTIONAL) {
    return { error: 'Order notional is out of bounds', status: 400 };
  }

  const todayIso = getIstDay();
  if (entryDate != null && (typeof entryDate !== 'string' || (entryDate.trim() !== '' && !isValidIsoDate(entryDate.trim())))) {
    return { error: 'Entry date must be a valid YYYY-MM-DD date', status: 400 };
  }
  const safeEntryDate = normalizeIsoDate(entryDate, todayIso);
  if (safeEntryDate > todayIso) {
    return { error: 'Entry date cannot be in the future', status: 400 };
  }

  const slNum = safeOptNum(sl);
  const tgtNum = safeOptNum(target);
  if ((slNum != null && (slNum < 0 || slNum > 1e8)) || (tgtNum != null && (tgtNum < 0 || tgtNum > 1e8))) {
    return { error: 'Stop-loss and target prices must be between 0 and 1e8', status: 400 };
  }
  if (safeSide === 'SELL') {
    if (slNum != null && slNum > 0 && slNum <= px) {
      return { error: 'For a SELL paper trade, stop-loss must be above entry price', status: 400 };
    }
    if (tgtNum != null && tgtNum > 0 && tgtNum >= px) {
      return { error: 'For a SELL paper trade, target must be below entry price', status: 400 };
    }
  } else {
    if (slNum != null && slNum > 0 && slNum >= px) {
      return { error: 'For a BUY paper trade, stop-loss must be below entry price', status: 400 };
    }
    if (tgtNum != null && tgtNum > 0 && tgtNum <= px) {
      return { error: 'For a BUY paper trade, target must be above entry price', status: 400 };
    }
  }

  if (portfolioId != null && typeof portfolioId !== 'string') {
    return { error: 'portfolioId must be a string', status: 400 };
  }
  const requestedPfId = typeof portfolioId === 'string' ? portfolioId.trim() : '';
  const id = uid('pt');
  const now = new Date().toISOString();
  const scNum = safeOptNum(scoreAtEntry);
  const fScNum = safeOptNum(fundScoreAtEntry);
  const tScNum = safeOptNum(techScoreAtEntry);

  return withWriteTx(() => {
    const cap = checkRowCap('paper_trades', sub, 500, 'paper trades');
    if (cap) return cap;

    let targetPfId = requestedPfId;
    if (!targetPfId) {
      const existingPf = db
        .prepare('SELECT id, cash FROM paper_portfolios WHERE sub = ? ORDER BY created_at ASC LIMIT 1')
        .get(sub);
      if (existingPf?.id) {
        targetPfId = existingPf.id;
      } else {
        // Reject insufficient-cash orders BEFORE creating a default portfolio so no orphan sandbox row leaks
        if (costInr > 1_000_000 + 1e-6) {
          return {
            error: `Insufficient sandbox cash (need ₹${Math.round(costInr).toLocaleString('en-IN')}, available ₹${Math.round(1_000_000).toLocaleString('en-IN')})`,
            status: 400,
          };
        }
        const ensured = ensureDefaultPaperPortfolio(sub);
        if (ensured && typeof ensured === 'object' && ensured.error) return ensured;
        targetPfId = ensured;
      }
    }

    const freshPf = db.prepare('SELECT id, cash FROM paper_portfolios WHERE id = ? AND sub = ?').get(targetPfId, sub);
    if (!freshPf) return { error: 'Paper portfolio not found', status: 404 };
    if (costInr > Number(freshPf.cash || 0) + 1e-6) {
      return {
        error: `Insufficient sandbox cash (need ₹${Math.round(costInr).toLocaleString('en-IN')}, available ₹${Math.round(Number(freshPf.cash || 0)).toLocaleString('en-IN')})`,
        status: 400,
      };
    }
    db.prepare('UPDATE paper_portfolios SET cash = MAX(0, cash - ?) WHERE id = ? AND sub = ?').run(costInr, freshPf.id, sub);
    db.prepare(
      `INSERT INTO paper_trades (
         id, portfolio_id, sub, sym, market, side, qty, entry_price, entry_fx_rate, entry_date,
         sl, target, status, opened_at, signal_at_entry, score_at_entry,
         fund_score_at_entry, tech_score_at_entry, review_cadence, checkins_json, note
       )
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?, ?, ?, '[]', ?)`
    ).run(
      id,
      freshPf.id,
      sub,
      cleanS,
      mkt,
      safeSide,
      q,
      px,
      mkt === 'US' ? safeFx : 1,
      safeEntryDate,
      slNum != null && slNum > 0 ? slNum : null,
      tgtNum != null && tgtNum > 0 ? tgtNum : null,
      now,
      normalizeSignal(signalAtEntry),
      scNum != null && scNum >= 0 && scNum <= 100 ? Math.round(scNum) : null,
      fScNum != null && fScNum >= 0 && fScNum <= 100 ? Math.round(fScNum) : null,
      tScNum != null && tScNum >= 0 && tScNum <= 100 ? Math.round(tScNum) : null,
      normalizeCadence(reviewCadence),
      safeStr(note).trim().slice(0, 240)
    );
    return id;
  });
}

export function closePaperTrade(sub, id, exitPrice, fxRate = 86, exitDate = null) {
  const row = db.prepare('SELECT * FROM paper_trades WHERE id = ? AND sub = ?').get(id, sub);
  if (!row) return { error: 'Paper trade not found', status: 404 };
  if (row.status !== 'open') return { error: 'Trade is already closed', status: 400 };
  const px = safeNum(exitPrice, 0);
  if (px < 0.01 || px > 1e8) return { error: 'Exit price must be between 0.01 and 1e8', status: 400 };
  const todayIso = getIstDay();
  if (exitDate != null && (typeof exitDate !== 'string' || (exitDate.trim() !== '' && !isValidIsoDate(exitDate.trim())))) {
    return { error: 'Exit date must be a valid YYYY-MM-DD date', status: 400 };
  }
  const safeExitDate = normalizeIsoDate(exitDate, todayIso);
  const entryDate = normalizeIsoDate(row.entry_date, normalizeIsoDate(String(row.opened_at || '').slice(0, 10), todayIso));
  if (safeExitDate > todayIso) {
    return { error: 'Exit date cannot be in the future', status: 400 };
  }
  if (safeExitDate < entryDate) {
    return { error: `Exit date cannot be earlier than entry date (${entryDate})`, status: 400 };
  }
  const fallbackFx = safeFxRate(fxRate, 86);
  const storedFx = safeFxRate(row.entry_fx_rate, fallbackFx);
  const rowIsUs = parseMarketSymbol(row.sym, row.market, '', { defaultMarket: 'IN' }).market === 'US';
  // Lock US paper trade cash settlement to its booked entry FX rate so FX drift never creates/destroys virtual cash
  const mult = rowIsUs ? storedFx : 1;
  const qty = Number(row.qty || 0);
  const entryPx = Number(row.entry_price || 0);
  const isSell = normalizeSide(row.side) === 'SELL';
  const entryNotionalInr = qty * entryPx * mult;
  const proceedsInr = isSell
    ? entryNotionalInr + (entryPx - px) * qty * mult
    : qty * px * mult;
  if (!Number.isFinite(proceedsInr) || Math.abs(proceedsInr) > MAX_PAPER_NOTIONAL) {
    return { error: 'Exit proceeds out of bounds', status: 400 };
  }
  const now = new Date().toISOString();
  return withWriteTx(() => {
    const upd = db.prepare(
      "UPDATE paper_trades SET status = 'closed', exit_price = ?, exit_date = ?, closed_at = ?, entry_fx_rate = ? WHERE id = ? AND sub = ? AND status = 'open'"
    ).run(px, safeExitDate, now, rowIsUs ? storedFx : 1, id, sub);
    if (upd.changes !== 1) {
      return { error: 'Trade is already closed', status: 400 };
    }
    reconcilePaperPortfolioCash(sub, row.portfolio_id, fallbackFx);
    return true;
  });
}

export function reconcilePaperPortfolioCash(sub, portfolioId, fallbackFx = 86) {
  const pfRow = db.prepare('SELECT initial_cash, cash FROM paper_portfolios WHERE id = ? AND sub = ?').get(portfolioId, sub);
  if (!pfRow) return;
  const remTrades = db.prepare('SELECT sym, status, side, market, qty, entry_price, exit_price, entry_fx_rate FROM paper_trades WHERE portfolio_id = ? AND sub = ?').all(portfolioId, sub);
  let expectedCash = Number(pfRow.initial_cash || 0);
  for (const rt of remTrades) {
    const rtIsUs = parseMarketSymbol(rt.sym, rt.market, '', { defaultMarket: 'IN' }).market === 'US';
    const rMult = rtIsUs ? safeFxRate(rt.entry_fx_rate, fallbackFx) : 1;
    const rQty = Number(rt.qty || 0);
    const rEntry = Number(rt.entry_price || 0);
    if (rt.status === 'open') {
      expectedCash -= rQty * rEntry * rMult;
    } else if (rt.status === 'closed' && rt.exit_price != null) {
      const rExit = Number(rt.exit_price || 0);
      const rSell = normalizeSide(rt.side) === 'SELL';
      expectedCash += (rSell ? rEntry - rExit : rExit - rEntry) * rQty * rMult;
    }
  }
  const safeCash = Math.min(MAX_PAPER_NOTIONAL, Math.max(0, Number.isFinite(expectedCash) ? expectedCash : Number(pfRow.cash || 0)));
  db.prepare('UPDATE paper_portfolios SET cash = ? WHERE id = ? AND sub = ?').run(safeCash, portfolioId, sub);
}

export function addPaperCheckin(sub, id, { date, price, note = '' } = {}) {
  const px = safeNum(price, 0);
  if (px < 0.01 || px > 1e8) return { error: 'Follow-up price must be between 0.01 and 1e8', status: 400 };
  const todayIso = getIstDay();
  if (date != null && (typeof date !== 'string' || (date.trim() !== '' && !isValidIsoDate(date.trim())))) {
    return { error: 'Follow-up date must be a valid YYYY-MM-DD date', status: 400 };
  }
  const safeDate = normalizeIsoDate(date, todayIso);
  if (safeDate > todayIso) {
    return { error: 'Follow-up date cannot be in the future', status: 400 };
  }
  return withWriteTx(() => {
    const row = db.prepare('SELECT id, status, entry_date, opened_at, checkins_json FROM paper_trades WHERE id = ? AND sub = ?').get(id, sub);
    if (!row) return { error: 'Paper trade not found', status: 404 };
    if (row.status !== 'open') return { error: 'Cannot log a follow-up check-in on a closed trade', status: 400 };
    const entryDate = normalizeIsoDate(row.entry_date, normalizeIsoDate(String(row.opened_at || '').slice(0, 10), todayIso));
    if (safeDate < entryDate) {
      return { error: `Follow-up date cannot be earlier than entry date (${entryDate})`, status: 400 };
    }
    const list = parseCheckins(row.checkins_json);
    if (list.length >= 52) return { error: 'Maximum 52 check-ins per trade reached', status: 400 };
    const entry = {
      id: uid('chk'),
      date: safeDate,
      price: Number(px.toFixed(2)),
      note: safeStr(note).trim().slice(0, 200),
      recordedAt: new Date().toISOString(),
    };
    const next = [...list, entry].sort((a, b) => a.date.localeCompare(b.date));
    const upd = db.prepare("UPDATE paper_trades SET checkins_json = ? WHERE id = ? AND sub = ? AND status = 'open'").run(JSON.stringify(next), id, sub);
    if (upd.changes !== 1) return { error: 'Cannot log a follow-up check-in on a closed trade', status: 400 };
    return entry;
  });
}

export function deletePaperTrade(sub, id, fxRate = 86) {
  const fallbackFx = safeFxRate(fxRate, 86);
  return withWriteTx(() => {
    const row = db.prepare('SELECT * FROM paper_trades WHERE id = ? AND sub = ?').get(id, sub);
    if (!row) return false;
    const res = db.prepare('DELETE FROM paper_trades WHERE id = ? AND sub = ?').run(id, sub);
    if (res.changes > 0) {
      // Reconcile cash from initial_cash + all remaining trades (both open and closed)
      // so a prior zero-floor short clamp can never mint phantom cash when deleting any trade.
      reconcilePaperPortfolioCash(sub, row.portfolio_id, fallbackFx);
    }
    return res.changes > 0;
  });
}
