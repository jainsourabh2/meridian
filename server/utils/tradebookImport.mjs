import * as store from '../../db.mjs';
import { resolveFxRate } from '../config.mjs';
import {
  BUY_SIDES,
  MAX_CSV_CHARS,
  MAX_PRICE,
  MAX_QTY,
  MIN_QTY,
  SELL_SIDES,
  cleanNoteText,
  detectMarket,
  findHeaderRow,
  isNonEquitySegment,
  normalizeSymbol,
  parseCsvNum,
  parseCsvRows,
  parseDateFlexible,
  parseExecSeconds,
  pickCol,
} from './tradebookCsvParser.mjs';

/**
 * Pure CSV parser and FIFO matcher.
 * Supports:
 *  1) Tradebook CSV (Zerodha Console, Groww, INDmoney, generic): BUY/SELL rows matched FIFO.
 *  2) Direct Realized P&L CSV (buy_date + sell_date columns): emits closed trades directly.
 */
export function parseAndMatchTradebook(csvText, opts = {}) {
  const defaultMarket = opts.defaultMarket === 'US' ? 'US' : 'IN';
  if (typeof csvText !== 'string' || csvText.length > MAX_CSV_CHARS) {
    return { error: 'CSV exceeds maximum allowed size (2 MB).', status: 400 };
  }
  const rows = parseCsvRows(csvText);
  if (rows.length < 2) {
    return { error: 'CSV must contain a header row and at least one trade row.', status: 400 };
  }
  const found = findHeaderRow(rows);
  if (!found) {
    return {
      error: 'Could not detect header row. Expected columns like symbol, trade_date, trade_type (BUY/SELL), quantity, price (or buy_date, sell_date, buy_price, sell_price).',
      status: 400,
    };
  }
  const { headerIdx, headers } = found;
  const dataRows = rows.slice(headerIdx + 1);

  const symCol = pickCol(headers, ['symbol', 'tradingsymbol', 'trading_symbol', 'sym', 'ticker', 'scrip', 'stock', 'instrument']);
  const exchCol = pickCol(headers, ['exchange', 'market', 'exch']);
  const qtyCol = pickCol(headers, ['quantity', 'qty', 'shares', 'units']);
  const chargesCol = pickCol(headers, ['charges', 'brokerage', 'fees', 'commission', 'total_charges', 'stt_charges']);
  const notesCol = pickCol(headers, ['notes', 'note', 'remarks', 'order_id', 'trade_id']);

  const buyDateCol = pickCol(headers, ['buy_date', 'entry_date', 'purchase_date', 'open_date']);
  const sellDateCol = pickCol(headers, ['sell_date', 'exit_date', 'sale_date', 'close_date']);
  const buyPriceCol = pickCol(headers, ['buy_price', 'entry_price', 'purchase_price', 'buy_rate', 'buy_avg']);
  const sellPriceCol = pickCol(headers, ['sell_price', 'exit_price', 'sale_price', 'sell_rate', 'sell_avg']);
  const segCol = pickCol(headers, ['segment', 'series']);

  const skipped = [];

  // Mode A: Direct Realized P&L CSV
  if (symCol !== -1 && buyDateCol !== -1 && sellDateCol !== -1 && buyPriceCol !== -1 && sellPriceCol !== -1 && qtyCol !== -1) {
    const closedTrades = [];
    for (let i = 0; i < dataRows.length; i++) {
      const r = dataRows[i];
      const seg = segCol !== -1 ? String(r[segCol] || '').trim().toUpperCase() : '';
      const exchRaw = exchCol !== -1 ? String(r[exchCol] || '').trim().toUpperCase() : '';
      if (isNonEquitySegment(seg, exchRaw)) {
        skipped.push({ row: headerIdx + 2 + i, reason: `Skipped non-equity segment (${seg || exchRaw})` });
        continue;
      }
      const market = detectMarket(exchRaw, defaultMarket, r[symCol]);
      const sym = normalizeSymbol(r[symCol], market);
      const buyDate = parseDateFlexible(r[buyDateCol]);
      const sellDate = parseDateFlexible(r[sellDateCol]);
      const qty = parseCsvNum(r[qtyCol]);
      const buyPrice = parseCsvNum(r[buyPriceCol]);
      const sellPrice = parseCsvNum(r[sellPriceCol]);
      const rawChargesCell = chargesCol !== -1 ? String(r[chargesCol] ?? '').trim() : '';
      const rawChargesNum = rawChargesCell ? parseCsvNum(rawChargesCell) : 0;
      const charges = Number.isFinite(rawChargesNum) ? Math.abs(rawChargesNum) : NaN;
      if (
        !sym || !buyDate || !sellDate || sellDate < buyDate ||
        !(qty >= MIN_QTY && qty <= MAX_QTY) ||
        !(buyPrice >= 0 && buyPrice <= MAX_PRICE) ||
        !(sellPrice >= 0 && sellPrice <= MAX_PRICE) ||
        !(charges >= 0 && charges <= 2 * MAX_PRICE) ||
        !Number.isFinite(qty * buyPrice) || !Number.isFinite(qty * sellPrice)
      ) {
        skipped.push({ row: headerIdx + 2 + i, reason: 'Missing or out-of-range symbol/date/qty/price' });
        continue;
      }
      closedTrades.push({
        sym,
        market,
        buyDate,
        sellDate,
        qty: Number(qty.toFixed(6)),
        buyPrice: Number(buyPrice.toFixed(4)),
        sellPrice: Number(sellPrice.toFixed(4)),
        charges: Number(charges.toFixed(2)),
        setup: 'CSV P&L Import',
        notes: notesCol !== -1 ? cleanNoteText(r[notesCol], 200) : '',
      });
    }
    return {
      mode: 'pnl',
      parsedRows: dataRows.length,
      closedTrades,
      openLots: [],
      cashflows: [],
      unmatchedSells: [],
      skipped: skipped.slice(0, 50),
      skippedCount: skipped.length,
    };
  }

  // Mode B: Tradebook Execution CSV (FIFO matching)
  const dateCol = pickCol(headers, ['trade_date', 'date', 'execution_date', 'order_date', 'order_execution_time', 'timestamp']);
  const timeCol = pickCol(headers, ['order_execution_time', 'execution_time', 'trade_time', 'time', 'timestamp']);
  const sideCol = pickCol(headers, ['trade_type', 'side', 'type', 'action', 'buy_sell', 'transaction_type']);
  const priceCol = pickCol(headers, ['price', 'trade_price', 'avg_price', 'rate', 'execution_price']);

  if (symCol === -1 || dateCol === -1 || sideCol === -1 || qtyCol === -1 || priceCol === -1) {
    return {
      error: 'Missing required columns. Need symbol, trade_date, trade_type (BUY/SELL), quantity, and price.',
      status: 400,
    };
  }

  const executions = [];
  for (let i = 0; i < dataRows.length; i++) {
    const r = dataRows[i];
    const seg = segCol !== -1 ? String(r[segCol] || '').trim().toUpperCase() : '';
    const exchRaw = exchCol !== -1 ? String(r[exchCol] || '').trim().toUpperCase() : '';
    if (isNonEquitySegment(seg, exchRaw)) {
      skipped.push({ row: headerIdx + 2 + i, reason: `Skipped non-equity segment (${seg || exchRaw})` });
      continue;
    }
    const market = detectMarket(exchRaw, defaultMarket, r[symCol]);
    const sym = normalizeSymbol(r[symCol], market);
    const date = parseDateFlexible(r[dateCol]);
    const sideRaw = String(r[sideCol] || '').trim().toUpperCase();
    const side = BUY_SIDES.has(sideRaw) ? 'BUY' : (SELL_SIDES.has(sideRaw) ? 'SELL' : '');
    const qty = parseCsvNum(r[qtyCol]);
    const price = parseCsvNum(r[priceCol]);
    const rawChargesCell = chargesCol !== -1 ? String(r[chargesCol] ?? '').trim() : '';
    const rawChargesNum = rawChargesCell ? parseCsvNum(rawChargesCell) : 0;
    const charges = Number.isFinite(rawChargesNum) ? Math.abs(rawChargesNum) : NaN;
    const execTime = timeCol !== -1 ? String(r[timeCol] || '') : '';
    const execSec = parseExecSeconds(execTime);
    const note = notesCol !== -1 ? cleanNoteText(r[notesCol], 120) : '';

    if (
      !sym || !date || !side ||
      !(qty >= MIN_QTY && qty <= MAX_QTY) ||
      !(price >= 0 && price <= MAX_PRICE) ||
      !(charges >= 0 && charges <= MAX_PRICE) ||
      !Number.isFinite(qty * price)
    ) {
      skipped.push({ row: headerIdx + 2 + i, reason: 'Invalid or out-of-range symbol, date, BUY/SELL type, qty, or price' });
      continue;
    }
    executions.push({ rowNum: headerIdx + 2 + i, sym, market, date, execTime, execSec, side, qty, price, charges, note });
  }

  // Strict total-order chronological sort: date -> timestamp (untimestamped rows after timed rows) -> BUY before SELL -> rowNum
  executions.sort((a, b) => {
    if (a.date !== b.date) return a.date.localeCompare(b.date);
    const sa = a.execSec >= 0 ? a.execSec : 86400;
    const sb = b.execSec >= 0 ? b.execSec : 86400;
    if (sa !== sb) return sa - sb;
    if (a.side !== b.side) return a.side === 'BUY' ? -1 : 1;
    return a.rowNum - b.rowNum;
  });

  const queues = new Map();
  const closedTrades = [];
  const cashflows = [];
  const unmatchedSells = [];

  for (const ex of executions) {
    const key = `${ex.market}:${ex.sym}`;
    if (!queues.has(key)) queues.set(key, []);
    const q = queues.get(key);

    if (ex.side === 'BUY') {
      q.push({
        sym: ex.sym,
        market: ex.market,
        buyDate: ex.date,
        qty: ex.qty,
        buyPrice: ex.price,
        chargesPerUnit: ex.qty > 0 ? ex.charges / ex.qty : 0,
      });
      const buyAmt = Number((ex.qty * ex.price + ex.charges).toFixed(2));
      if (buyAmt > 0 && buyAmt <= 1e13) {
        cashflows.push({
          flowDate: ex.date,
          amount: buyAmt,
          kind: 'deposit',
          market: ex.market,
          sym: ex.sym,
          note: `Tradebook BUY ${ex.qty} @ ${ex.price}`,
        });
      }
    } else {
      const sellAmt = Number(Math.max(0, ex.qty * ex.price - ex.charges).toFixed(2));
      if (sellAmt > 0 && sellAmt <= 1e13) {
        cashflows.push({
          flowDate: ex.date,
          amount: sellAmt,
          kind: 'withdrawal',
          market: ex.market,
          sym: ex.sym,
          note: `Tradebook SELL ${ex.qty} @ ${ex.price}`,
        });
      }
      let rem = ex.qty;
      const sellChgPerUnit = ex.qty > 0 ? ex.charges / ex.qty : 0;
      while (rem >= 1e-6 && q.length > 0) {
        const lot = q[0];
        if (lot.qty < 1e-6) { q.shift(); continue; }
        const matched = Math.min(lot.qty, rem);
        const matchedQty = Number(matched.toFixed(6));
        const totalCharges = (lot.chargesPerUnit + sellChgPerUnit) * matched;
        if (matchedQty >= 1e-6) {
          closedTrades.push({
            sym: ex.sym,
            market: ex.market,
            buyDate: lot.buyDate,
            sellDate: ex.date,
            qty: matchedQty,
            buyPrice: Number(lot.buyPrice.toFixed(4)),
            sellPrice: Number(ex.price.toFixed(4)),
            charges: Number((Number.isFinite(totalCharges) ? Math.min(totalCharges, 2 * MAX_PRICE) : 0).toFixed(2)),
            setup: 'Tradebook FIFO',
            notes: ex.note ? `Ref: ${ex.note}` : '',
          });
        }
        lot.qty -= matched;
        rem -= matched;
        if (lot.qty < 1e-6) q.shift();
      }
      if (rem >= 1e-6) {
        unmatchedSells.push({
          sym: ex.sym,
          market: ex.market,
          sellDate: ex.date,
          unmatchedQty: Number(rem.toFixed(6)),
          sellPrice: ex.price,
          reason: 'Sold shares bought before CSV start date (no matching earlier BUY lot)',
        });
      }
    }
  }

  const openLots = [];
  for (const q of queues.values()) {
    for (const lot of q) {
      if (lot.qty >= 1e-6) {
        openLots.push({
          sym: lot.sym,
          market: lot.market,
          buyDate: lot.buyDate,
          qty: Number(lot.qty.toFixed(6)),
          buyPrice: Number(lot.buyPrice.toFixed(4)),
        });
      }
    }
  }

  return {
    mode: 'tradebook',
    parsedRows: executions.length,
    closedTrades,
    openLots,
    cashflows,
    unmatchedSells: unmatchedSells.slice(0, 100),
    unmatchedSellsCount: unmatchedSells.length,
    skipped: skipped.slice(0, 50),
    skippedCount: skipped.length,
  };
}

const fpSym = (x) => {
  const s = String(x?.sym || '').trim().toUpperCase();
  return x?.market === 'US' ? s.replace(/\.US$/i, '') : s.replace(/\.(?:IN|NS|BO)$/i, '');
};
const tradeFingerprint = (t) =>
  `${t.market}|${fpSym(t)}|${t.buyDate}|${t.sellDate}|${Number(t.qty).toFixed(4)}|${Number(t.buyPrice).toFixed(2)}|${Number(t.sellPrice).toFixed(2)}`;
const lotFingerprint = (l) =>
  `${l.market}|${fpSym(l)}|${l.buyDate}|${Number(l.qty).toFixed(4)}|${Number(l.buyPrice).toFixed(2)}`;
const flowFingerprint = (f) =>
  `${f.market}|${fpSym(f)}|${f.flowDate}|${f.kind}|${Math.abs(Number(f.amount)).toFixed(2)}`;

function filterNewByMultiset(candidates, existingItems, fpFn, maxItems) {
  const counts = new Map();
  for (const item of existingItems) {
    const fp = fpFn(item);
    counts.set(fp, (counts.get(fp) || 0) + 1);
  }
  const fresh = [];
  let duplicatesSkipped = 0;
  for (const item of candidates.slice(0, maxItems)) {
    const fp = fpFn(item);
    const rem = counts.get(fp) || 0;
    if (rem > 0) {
      counts.set(fp, rem - 1);
      duplicatesSkipped++;
    } else {
      fresh.push(item);
    }
  }
  return { fresh, duplicatesSkipped };
}

export function importTradebookToDb(sub, csvText, opts = {}) {
  const parsed = parseAndMatchTradebook(csvText, opts);
  if (parsed.error) return parsed;

  const importClosed = opts.importClosed !== false;
  const importOpenLots = opts.importOpenLots !== false;
  const importCashflows = Boolean(opts.importCashflows);
  const dryRun = Boolean(opts.dryRun);

  let duplicatesSkipped = 0;
  let insertedClosed = 0;
  let insertedLots = 0;
  let insertedFlows = 0;
  const capWarnings = [];

  const computeDiffs = () => {
    // Multiset occurrence counts preserve legitimate identical intra-CSV partial fills
    // while keeping re-imports of the same CSV 100% idempotent.
    const closedRes = importClosed
      ? filterNewByMultiset(parsed.closedTrades, store.listClosedTrades(sub), tradeFingerprint, 1500)
      : { fresh: [], duplicatesSkipped: 0 };
    const openExistingLots = store.listTaxLots(sub).filter((l) => !l?.soldDate);
    const lotsRes = importOpenLots
      ? filterNewByMultiset(parsed.openLots, openExistingLots, lotFingerprint, 1500)
      : { fresh: [], duplicatesSkipped: 0 };
    const flowsRes = importCashflows
      ? filterNewByMultiset(parsed.cashflows, store.listCashflows(sub), flowFingerprint, 2000)
      : { fresh: [], duplicatesSkipped: 0 };
    return {
      closedRes,
      lotsRes,
      flowsRes,
      duplicatesSkipped: closedRes.duplicatesSkipped + lotsRes.duplicatesSkipped + flowsRes.duplicatesSkipped,
    };
  };

  if (dryRun) {
    duplicatesSkipped = computeDiffs().duplicatesSkipped;
  } else {
    // Perform dedup read + inserts inside a single BEGIN IMMEDIATE write transaction to eliminate TOCTOU duplicate inserts
    store.withWriteTx(() => {
      const { closedRes, lotsRes, flowsRes, duplicatesSkipped: dup } = computeDiffs();
      duplicatesSkipped = dup;
      for (const t of closedRes.fresh) {
        const res = store.createClosedTrade(sub, t);
        if (res && typeof res === 'object' && res.error) { capWarnings.push(res.error); break; }
        insertedClosed++;
      }
      for (const l of lotsRes.fresh) {
        const res = store.createTaxLot(sub, l);
        if (res && typeof res === 'object' && res.error) { capWarnings.push(res.error); break; }
        insertedLots++;
      }
      for (const f of flowsRes.fresh) {
        const res = store.createCashflow(sub, f);
        if (res && typeof res === 'object' && res.error) { capWarnings.push(res.error); break; }
        insertedFlows++;
      }
    });
  }

  const capHit = capWarnings.length ? capWarnings.join(' · ') : null;

  const port = store.getPortfolio(sub);
  const fxRate = resolveFxRate(port);
  const realizedPnlEstimate = parsed.closedTrades.reduce((s, t) => {
    const net = (t.sellPrice - t.buyPrice) * t.qty - (t.charges || 0);
    return s + (t.market === 'US' ? net * fxRate : net);
  }, 0);

  return {
    ok: true,
    mode: parsed.mode,
    dryRun,
    parsedRows: parsed.parsedRows,
    matchedClosedCount: parsed.closedTrades.length,
    openLotsCount: parsed.openLots.length,
    cashflowsCount: parsed.cashflows.length,
    insertedClosed,
    insertedLots,
    insertedFlows,
    duplicatesSkipped,
    unmatchedSells: parsed.unmatchedSells,
    unmatchedSellsCount: parsed.unmatchedSellsCount || 0,
    skippedCount: parsed.skippedCount,
    skipped: parsed.skipped,
    capWarning: capHit,
    realizedPnlEstimate: Math.round(realizedPnlEstimate) || 0,
    previewClosed: parsed.closedTrades.slice(0, 12),
    previewOpenLots: parsed.openLots.slice(0, 12),
  };
}
