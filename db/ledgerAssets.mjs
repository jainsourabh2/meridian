import { db, getIstDay, withWriteTx } from './connection.mjs';
import { checkRowCap, inferUntaggedMarketForSub, isStrictIsoDate, parseMarketSymbol, safeDate, safeNum, safeOptNum, safeStr, uid } from './helpers.mjs';

// --- Trade Journal ---
const JOURNAL_TYPES = new Set(['thesis', 'review', 'buy', 'sell', 'invalidation']);
const CONVICTIONS = new Set(['high', 'med', 'low']);

export function listJournal(sub, sym = '', limit = 300, market = '') {
  if ((market != null && typeof market !== 'string') || (sym != null && typeof sym !== 'string')) return [];
  const mktNorm = typeof market === 'string' ? market.trim().toUpperCase() : '';
  if (mktNorm && mktNorm !== 'IN' && mktNorm !== 'US') return [];
  const rawSym = typeof sym === 'string' ? sym.trim() : '';
  const parsed = rawSym
    ? parseMarketSymbol(rawSym, mktNorm)
    : { sym: '', market: mktNorm === 'US' || mktNorm === 'IN' ? mktNorm : '' };
  if (rawSym && !parsed.sym) return [];
  const cleanS = parsed.sym;
  const effMkt = parsed.market;
  const rawLim = safeOptNum(limit);
  const safeLim = Math.max(1, Math.min(500, rawLim != null && rawLim >= 1 ? Math.floor(rawLim) : 300));
  let rows;
  if (cleanS && effMkt === 'US') {
    rows = db
      .prepare("SELECT * FROM trade_journal WHERE sub = ? AND ((sym = ? AND market = 'US') OR sym = ?) ORDER BY created_at DESC LIMIT ?")
      .all(sub, cleanS, `${cleanS}.US`, Math.min(safeLim, 200));
  } else if (cleanS && effMkt === 'IN') {
    rows = db
      .prepare("SELECT * FROM trade_journal WHERE sub = ? AND ((sym = ? AND market IN ('IN', '')) OR sym IN (?, ?, ?)) ORDER BY created_at DESC LIMIT ?")
      .all(sub, cleanS, `${cleanS}.IN`, `${cleanS}.NS`, `${cleanS}.BO`, Math.min(safeLim, 200));
  } else if (cleanS) {
    rows = db
      .prepare('SELECT * FROM trade_journal WHERE sub = ? AND sym IN (?, ?, ?, ?, ?) ORDER BY created_at DESC LIMIT ?')
      .all(sub, cleanS, `${cleanS}.US`, `${cleanS}.IN`, `${cleanS}.NS`, `${cleanS}.BO`, Math.min(safeLim, 200));
  } else if (effMkt === 'US') {
    rows = db
      .prepare("SELECT * FROM trade_journal WHERE sub = ? AND ((market = 'US' AND UPPER(sym) NOT LIKE '%.IN' AND UPPER(sym) NOT LIKE '%.NS' AND UPPER(sym) NOT LIKE '%.BO') OR UPPER(sym) LIKE '%.US') ORDER BY created_at DESC LIMIT ?")
      .all(sub, safeLim);
  } else if (effMkt === 'IN') {
    rows = db
      .prepare("SELECT * FROM trade_journal WHERE sub = ? AND ((market IN ('IN', '') AND UPPER(sym) NOT LIKE '%.US') OR UPPER(sym) LIKE '%.IN' OR UPPER(sym) LIKE '%.NS' OR UPPER(sym) LIKE '%.BO') ORDER BY created_at DESC LIMIT ?")
      .all(sub, safeLim);
  } else {
    rows = db.prepare('SELECT * FROM trade_journal WHERE sub = ? ORDER BY created_at DESC LIMIT ?').all(sub, safeLim);
  }
  return rows.map((r) => {
    const p = parseMarketSymbol(r.sym, r.market);
    return {
      id: r.id,
      sym: p.sym || r.sym,
      market: p.market || '',
      entryType: r.entry_type,
      title: r.title,
      body: r.body || '',
      conviction: r.conviction || 'med',
      reviewDate: r.review_date || '',
      priceAtEntry: r.price_at_entry != null ? Number(r.price_at_entry) : null,
      createdAt: r.created_at,
    };
  });
}

export function createJournalEntry(sub, { sym, market = '', entryType, title, body, conviction, reviewDate, priceAtEntry }) {
  const parsed = parseMarketSymbol(sym, market);
  if (!parsed.sym) return { error: 'Valid symbol is required', status: 400 };
  const cap = checkRowCap('trade_journal', sub, 500, 'journal entries');
  if (cap) return cap;
  const id = uid('jn');
  const now = new Date().toISOString();
  const safeMkt = parsed.market || inferUntaggedMarketForSub(sub, parsed.sym);
  db.prepare(
    `INSERT INTO trade_journal (id, sub, sym, market, entry_type, title, body, conviction, review_date, price_at_entry, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    sub,
    parsed.sym,
    safeMkt,
    JOURNAL_TYPES.has(entryType) ? entryType : 'thesis',
    safeStr(title).trim().slice(0, 140) || 'Note',
    safeStr(body).trim().slice(0, 4000),
    CONVICTIONS.has(conviction) ? conviction : 'med',
    safeDate(reviewDate, ''),
    safeOptNum(priceAtEntry),
    now
  );
  return id;
}

export function deleteJournalEntry(sub, id) {
  return db.prepare('DELETE FROM trade_journal WHERE id = ? AND sub = ?').run(id, sub).changes > 0;
}

// --- Earnings Notes ---
const VERDICTS = new Set(['upcoming', 'beat', 'inline', 'miss']);

export function listEarningsNotes(sub) {
  return db
    .prepare(`SELECT * FROM earnings_notes WHERE sub = ? ORDER BY COALESCE(NULLIF(result_date, ''), '9999-12-31') DESC, created_at DESC`)
    .all(sub)
    .map((r) => {
      const p = parseMarketSymbol(r.sym, r.market);
      return {
        id: r.id,
        sym: p.sym || r.sym,
        market: p.market || '',
        quarter: r.quarter,
        resultDate: r.result_date || '',
        verdict: r.verdict || 'upcoming',
        revYoy: r.rev_yoy || '',
        patYoy: r.pat_yoy || '',
        notes: r.notes || '',
        createdAt: r.created_at,
      };
    });
}

export function createEarningsNote(sub, { sym, market = '', quarter, resultDate, verdict, revYoy, patYoy, notes }) {
  const parsed = parseMarketSymbol(sym, market);
  if (!parsed.sym) return { error: 'Valid symbol is required', status: 400 };
  const safeMkt = parsed.market || '';
  const normSym = parsed.sym;
  const cap = checkRowCap('earnings_notes', sub, 500, 'earnings notes');
  if (cap) return cap;
  const id = uid('en');
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO earnings_notes (id, sub, sym, market, quarter, result_date, verdict, rev_yoy, pat_yoy, notes, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    sub,
    normSym,
    safeMkt,
    safeStr(quarter).trim().slice(0, 24) || 'Q3 FY27',
    safeDate(resultDate, ''),
    VERDICTS.has(verdict) ? verdict : 'upcoming',
    safeStr(revYoy).trim().slice(0, 24),
    safeStr(patYoy).trim().slice(0, 24),
    safeStr(notes).trim().slice(0, 1000),
    now
  );
  return id;
}

export function deleteEarningsNote(sub, id) {
  return db.prepare('DELETE FROM earnings_notes WHERE id = ? AND sub = ?').run(id, sub).changes > 0;
}

// --- Other Assets (Multi-Asset Net Worth & AMFI Mutual Funds / FDs) ---
const ASSET_CATS = new Set(['mutual_fund', 'fd', 'gold', 'epf', 'ppf', 'debt', 'cash', 'other']);

export function listOtherAssets(sub) {
  return db
    .prepare('SELECT * FROM other_assets WHERE sub = ? ORDER BY current DESC, name ASC')
    .all(sub)
    .map((r) => ({
      id: r.id,
      category: r.category,
      name: r.name,
      folio: r.folio || '',
      invested: Number(r.invested || 0),
      current: Number(r.current || 0),
      units: r.units != null ? Number(r.units) : null,
      amfiCode: r.amfi_code || '',
      planType: r.plan_type || 'direct',
      expenseRatio: r.expense_ratio != null ? Number(r.expense_ratio) : null,
      maturityDate: r.maturity_date || '',
      interestRate: r.interest_rate != null ? Number(r.interest_rate) : null,
      lastNav: r.last_nav != null ? Number(r.last_nav) : null,
      navDate: r.nav_date || '',
      updatedAt: r.updated_at,
    }));
}

export function createOtherAsset(
  sub,
  { category, name, folio, invested, current, units, amfiCode, planType, expenseRatio, maturityDate, interestRate, lastNav, navDate }
) {
  const cap = checkRowCap('other_assets', sub, 500, 'assets');
  if (cap) return cap;
  const id = uid('as');
  const now = new Date().toISOString();
  const cleanAmfi = safeStr(amfiCode).trim().replace(/[^0-9]/g, '').slice(0, 12);
  const safePlan = planType === 'regular' ? 'regular' : 'direct';
  const er = safeOptNum(expenseRatio);
  const ir = safeOptNum(interestRate);
  const nav = safeOptNum(lastNav);
  const safeUnits = safeOptNum(units);
  const invNum = Math.max(0, safeNum(invested, 0));
  const unitsVal = safeUnits != null && safeUnits > 0 && nav != null && nav > 0 ? safeUnits * nav : invNum;
  const curNum = Math.max(0, safeNum(current, Number.isFinite(unitsVal) ? unitsVal : invNum));
  db.prepare(
    `INSERT INTO other_assets (
       id, sub, category, name, folio, invested, current, units,
       amfi_code, plan_type, expense_ratio, maturity_date, interest_rate, last_nav, nav_date, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    sub,
    ASSET_CATS.has(category) ? category : 'other',
    safeStr(name).trim().slice(0, 120) || 'Asset',
    safeStr(folio).trim().slice(0, 60),
    invNum,
    curNum,
    safeUnits != null && safeUnits >= 0 ? safeUnits : null,
    cleanAmfi || null,
    safePlan,
    er != null && er >= 0 && er <= 10 ? er : null,
    safeDate(maturityDate, '') || null,
    ir != null && ir >= 0 && ir <= 30 ? ir : null,
    nav != null && nav > 0 ? nav : null,
    safeStr(navDate).trim().slice(0, 32) || null,
    now
  );
  return id;
}

export function updateOtherAssetNav(sub, id, { nav, navDate }) {
  const navNum = safeNum(nav, 0);
  if (navNum <= 0 || navNum > 1e9) return false;
  return withWriteTx(() => {
    const row = db.prepare('SELECT id, units, current, last_nav FROM other_assets WHERE id = ? AND sub = ?').get(id, sub);
    if (!row) return false;
    const rawU = row.units != null ? Number(row.units) : NaN;
    const rawPn = row.last_nav != null ? Number(row.last_nav) : NaN;
    const units = Number.isFinite(rawU) && rawU > 0 ? rawU : null;
    const prevNav = Number.isFinite(rawPn) && rawPn > 0 ? rawPn : null;
    const curVal = Number(row.current || 0);
    const rawNext = units != null
      ? units * navNum
      : (prevNav != null && curVal > 0 ? curVal * (navNum / prevNav) : curVal);
    if (!Number.isFinite(rawNext) || rawNext < 0) return false;
    const nextCurrent = Number(rawNext.toFixed(2));
    if (!Number.isFinite(nextCurrent) || nextCurrent > 1e13) return false;
    const now = new Date().toISOString();
    db.prepare('UPDATE other_assets SET last_nav = ?, nav_date = ?, current = ?, updated_at = ? WHERE id = ? AND sub = ?').run(
      navNum,
      safeStr(navDate).trim().slice(0, 32) || getIstDay(),
      nextCurrent,
      now,
      id,
      sub
    );
    return true;
  });
}

export function deleteOtherAsset(sub, id) {
  return db.prepare('DELETE FROM other_assets WHERE id = ? AND sub = ?').run(id, sub).changes > 0;
}

// --- Tax Lots & Corporate Action Basis Adjustment ---
export function listTaxLots(sub) {
  return db
    .prepare('SELECT * FROM tax_lots WHERE sub = ? ORDER BY buy_date DESC, sym ASC')
    .all(sub)
    .map((r) => {
      const p = parseMarketSymbol(r.sym, r.market, '', { defaultMarket: 'IN' });
      return {
        id: r.id,
        sym: p.hasIn ? p.sym : (p.raw || r.sym),
        market: p.market || 'IN',
        buyDate: r.buy_date,
        qty: Number(r.qty || 0),
        buyPrice: Number(r.buy_price || 0),
        fxRateAtBuy: r.fx_rate_at_buy != null ? Number(r.fx_rate_at_buy) : null,
        soldDate: r.sold_date || null,
        soldPrice: r.sold_price != null ? Number(r.sold_price) : null,
        createdAt: r.created_at,
      };
    });
}

export function createTaxLot(sub, { sym, market, buyDate, qty, buyPrice, fxRateAtBuy, soldDate, soldPrice }) {
  if (market != null && typeof market !== 'string') return { error: 'Market must be IN or US', status: 400 };
  const mktIn = typeof market === 'string' ? market.trim().toUpperCase() : '';
  if (mktIn && mktIn !== 'IN' && mktIn !== 'US') return { error: 'Market must be IN or US', status: 400 };
  const parsed = parseMarketSymbol(sym, mktIn, '', { defaultMarket: 'IN' });
  if (!parsed.sym) return { error: 'Valid symbol is required', status: 400 };
  const cap = checkRowCap('tax_lots', sub, 2000, 'tax lots');
  if (cap) return cap;
  const id = uid('tl');
  const now = new Date().toISOString();
  const cleanBuyDate = safeDate(buyDate, getIstDay());
  const rawSoldDate = safeDate(soldDate, '') || null;
  const cleanSoldDate = rawSoldDate && rawSoldDate >= cleanBuyDate ? rawSoldDate : null;
  const mkt = parsed.market || 'IN';
  const storeSym = parsed.hasIn ? parsed.sym : parsed.raw;
  if (!storeSym) return { error: 'Valid symbol is required', status: 400 };
  db.prepare(
    `INSERT INTO tax_lots (id, sub, sym, market, buy_date, qty, buy_price, fx_rate_at_buy, sold_date, sold_price, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    sub,
    storeSym,
    mkt,
    cleanBuyDate,
    Math.max(0.000001, safeNum(qty, 0)),
    Math.max(0, safeNum(buyPrice, 0)),
    (() => { const fx = safeOptNum(fxRateAtBuy); return fx !== null && fx > 0 ? fx : null; })(),
    cleanSoldDate,
    (() => {
      if (!cleanSoldDate) return null;
      const sp = safeOptNum(soldPrice);
      return sp !== null && sp >= 0 ? sp : null;
    })(),
    now
  );
  return id;
}

export function deleteTaxLot(sub, id) {
  return db.prepare('DELETE FROM tax_lots WHERE id = ? AND sub = ?').run(id, sub).changes > 0;
}

/**
 * Atomically adjusts open tax_lots (and lots sold after ex-date)
 * for stock splits, bonus issues, or demerger cost-of-acquisition allocations.
 */
export function adjustLotsForCorporateAction(
  sub,
  { sym, market = '', actionType = 'split', ratioNew = 2, ratioOld = 1, effectiveDate = '', costRetentionPct = 100 }
) {
  if (market != null && typeof market !== 'string') return { error: 'Market must be IN or US', status: 400 };
  const mktIn = typeof market === 'string' ? market.trim().toUpperCase() : '';
  if (mktIn && mktIn !== 'IN' && mktIn !== 'US') return { error: 'Market must be IN or US', status: 400 };
  const parsed = parseMarketSymbol(sym, mktIn, '', { defaultMarket: 'IN' });
  if (!parsed.sym) return { error: 'Symbol is required', status: 400 };
  const mkt = parsed.market || 'IN';
  if (effectiveDate != null && (typeof effectiveDate !== 'string' || (effectiveDate.trim() !== '' && !isStrictIsoDate(effectiveDate.trim())))) {
    return { error: 'Effective date must be a valid YYYY-MM-DD date', status: 400 };
  }
  const effDate = (typeof effectiveDate === 'string' ? effectiveDate.trim() : '') || getIstDay();
  const rNew = safeNum(ratioNew, 0);
  const rOld = safeNum(ratioOld, 0);
  const retPct = safeNum(costRetentionPct, 100);

  let qtyMult = 1;
  let priceMult = 1;
  if (actionType === 'split') {
    if (rNew <= 0 || rOld <= 0 || rNew > 1000 || rOld > 1000) return { error: 'Split ratios must be between 0 and 1000', status: 400 };
    qtyMult = rNew / rOld;
    priceMult = rOld / rNew;
  } else if (actionType === 'bonus') {
    if (rNew <= 0 || rOld <= 0 || rNew > 1000 || rOld > 1000) return { error: 'Bonus ratios (new : held) must be between 0 and 1000', status: 400 };
    qtyMult = (rOld + rNew) / rOld;
    priceMult = rOld / (rOld + rNew);
  } else if (actionType === 'demerger') {
    if (retPct <= 0 || retPct > 100) return { error: 'Parent cost retention % must be between 1 and 100', status: 400 };
    qtyMult = 1;
    priceMult = retPct / 100;
  } else {
    return { error: 'Unsupported corporate action type', status: 400 };
  }
  if (!Number.isFinite(qtyMult) || qtyMult < 0.001 || qtyMult > 1000) {
    return { error: 'Resulting ratio multiplier is out of bounds', status: 400 };
  }

  return withWriteTx(() => {
    const bareSym = parsed.sym;
    const matching = mkt === 'US'
      ? db
          .prepare(
            `SELECT id, qty, buy_price FROM tax_lots
             WHERE sub = ? AND ((UPPER(sym) = ? AND market = 'US') OR UPPER(sym) = ?) AND buy_date < ?
               AND (sold_date IS NULL OR sold_date = '' OR sold_date >= ?)`
          )
          .all(sub, bareSym, `${bareSym}.US`, effDate, effDate)
      : db
          .prepare(
            `SELECT id, qty, buy_price FROM tax_lots
             WHERE sub = ? AND ((UPPER(sym) = ? AND market = 'IN') OR UPPER(sym) IN (?, ?, ?)) AND buy_date < ?
               AND (sold_date IS NULL OR sold_date = '' OR sold_date >= ?)`
          )
          .all(sub, bareSym, `${bareSym}.IN`, `${bareSym}.NS`, `${bareSym}.BO`, effDate, effDate);
    const updates = [];
    for (const row of matching) {
      const oldQty = Number(row.qty);
      const oldPx = Number(row.buy_price);
      const rawQ = oldQty * qtyMult;
      const rawP = oldPx * priceMult;
      if (!Number.isFinite(rawQ) || rawQ <= 0 || !Number.isFinite(rawP) || rawP < 0) {
        return { error: 'Corporate action adjustment would overflow lot quantity or price', status: 400 };
      }
      let nextQty;
      let nextPx;
      if (rawQ < 1e-6) {
        nextQty = 0.000001;
        const targetCost = actionType === 'demerger' ? oldQty * oldPx * priceMult : oldQty * oldPx;
        const clampedPx = targetCost / nextQty;
        if (!Number.isFinite(clampedPx) || clampedPx < 0) {
          return { error: 'Corporate action adjustment would overflow lot quantity or price', status: 400 };
        }
        nextPx = Math.max(0, Number(clampedPx.toFixed(4)));
      } else {
        nextQty = Math.max(0.000001, Number(rawQ.toFixed(6)));
        nextPx = Math.max(0, Number(rawP.toFixed(4)));
      }
      if (!Number.isFinite(nextQty) || nextQty > 1e9 || !Number.isFinite(nextPx) || nextPx > 1e8) {
        return { error: 'Corporate action adjustment would exceed maximum lot quantity (1e9) or price (1e8)', status: 400 };
      }
      updates.push([nextQty, nextPx, row.id]);
    }
    const upd = db.prepare('UPDATE tax_lots SET qty = ?, buy_price = ? WHERE id = ? AND sub = ?');
    for (const [nextQty, nextPx, id] of updates) {
      upd.run(nextQty, nextPx, id, sub);
    }
    return { adjustedCount: matching.length, qtyMult, priceMult, effectiveDate: effDate };
  });
}
