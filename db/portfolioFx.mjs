import { db, holdingRowToObj, parseJsonSafe, withWriteTx } from './connection.mjs';
import { safeFxRate, scaleTechPrices } from './helpers.mjs';
import { US_EXCHANGES } from '../src/utils/format.js';
import { optNum } from '../src/utils/safePrimitives.js';

const isUsRow = (h) => {
  if (!h || typeof h !== 'object') return false;
  const symU = typeof h.sym === 'string' ? h.sym.trim().toUpperCase() : '';
  if (symU.endsWith('.US')) return true;
  if (symU.endsWith('.IN') || symU.endsWith('.NS') || symU.endsWith('.BO')) return false;
  const mktU = typeof h.market === 'string' ? h.market.trim().toUpperCase() : '';
  if (mktU === 'US') return true;
  return US_EXCHANGES.has(typeof h.exch === 'string' ? h.exch.trim().toUpperCase() : '');
};
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100 || 0;
const round1 = (n) => Math.round((Number(n) || 0) * 10) / 10 || 0;
const asObj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});

// Scales USD price & return anchors via shared scaleTechPrices in db/helpers.mjs (preserving 4-decimal anchors & sub-unit precision)
function scaleTechForFxRatio(rawTech, ratio) {
  if (!rawTech || typeof rawTech !== 'object' || Array.isArray(rawTech)) return rawTech;
  if (!Number.isFinite(ratio) || ratio <= 0 || Math.abs(ratio - 1) < 1e-5) return rawTech;
  return scaleTechPrices(rawTech, ratio);
}

function scaleChartSeriesForFxRatio(series, ratio) {
  if (!Array.isArray(series) || !Number.isFinite(ratio) || ratio <= 0 || Math.abs(ratio - 1) < 1e-5) return series;
  return series.map((pt) => {
    if (!Array.isArray(pt) || pt.length < 2) return pt;
    const out = [...pt];
    for (let i = 1; i <= Math.min(7, out.length - 1); i++) {
      const v = optNum(out[i]);
      if (v != null) out[i] = round2(v * ratio);
    }
    return out;
  });
}

function resolveItemOldFx(row, fallbackFx) {
  const rawLtp = optNum(row?.ltp);
  const rawLtpUsd = optNum(row?.ltpUsd);
  const hasBoth = rawLtp != null && rawLtp > 0 && rawLtpUsd != null && rawLtpUsd > 0;
  // Avoid compounding rounding drift on low-priced US tickers when stored 2-decimal ltp matches fallbackFx
  if (hasBoth && fallbackFx != null && fallbackFx >= 40 && fallbackFx <= 200 && Math.abs(rawLtpUsd * fallbackFx - rawLtp) <= 0.005 + 1e-9) {
    return fallbackFx;
  }
  const embeddedFx = hasBoth ? rawLtp / rawLtpUsd : null;
  if (embeddedFx != null && embeddedFx >= 40 && embeddedFx <= 200) return embeddedFx;
  return fallbackFx;
}

function resolveUsdLtpAndClose(row, oldFx) {
  const rawLtpUsd = optNum(row?.ltpUsd);
  const rawLtp = optNum(row?.ltp);
  const rawClose = optNum(row?.close);
  const hasStoredLtpUsd = rawLtpUsd != null && rawLtpUsd > 0;
  const derivedLtpUsd = hasStoredLtpUsd
    ? rawLtpUsd
    : (rawLtp != null && rawLtp > 0 ? rawLtp / oldFx : null);
  if (derivedLtpUsd == null || derivedLtpUsd <= 0) return null;
  const ltpUsd = Number(derivedLtpUsd.toFixed(4)) || derivedLtpUsd;
  const ltpMatchesOldFx = hasStoredLtpUsd && rawLtp != null && rawLtp > 0 && oldFx > 0
    && Math.abs(ltpUsd * oldFx - rawLtp) <= 0.005 + 1e-9;
  const closeUsd = rawClose != null && rawClose > 0
    ? (rawLtp != null && rawLtp > 0 && rawClose === rawLtp
        ? ltpUsd
        : (ltpMatchesOldFx || rawLtp == null || rawLtp <= 0 ? rawClose / oldFx : (rawClose / rawLtp) * ltpUsd))
    : ltpUsd;
  return { ltpUsd, closeUsd };
}

function buildSectorsAndSummary(holdings, summRaw, safeFx, updatedAt, source) {
  const totalInv = round2(holdings.reduce((a, h) => a + (Number(h.inv) || 0), 0));
  const totalCur = round2(holdings.reduce((a, h) => a + (Number(h.cur) || 0), 0));
  const totalPnl = round2(holdings.reduce((a, h) => a + (Number(h.pnl) || 0), 0));
  const totalDay = round2(holdings.reduce((a, h) => a + (Number(h.dayChg) || 0), 0));
  const prevTotal = totalCur - totalDay;

  for (const h of holdings) {
    h.wt = totalCur > 0 ? round2(((Number(h.cur) || 0) / totalCur) * 100) : 0;
  }

  const winners = holdings.filter((h) => (Number(h.pnl) || 0) >= 0);
  const losers = holdings.filter((h) => (Number(h.pnl) || 0) < 0);
  const usH = holdings.filter(isUsRow);
  const psu = holdings.filter((h) => h.isPsu);
  const secMap = new Map();
  for (const h of holdings) {
    const secName = h.sector || 'Other';
    const cur = secMap.get(secName) || { sector: secName, count: 0, inv: 0, cur: 0, pnl: 0 };
    cur.count += 1;
    cur.inv += Number(h.inv) || 0;
    cur.cur += Number(h.cur) || 0;
    cur.pnl += Number(h.pnl) || 0;
    secMap.set(secName, cur);
  }
  const sectors = [...secMap.values()]
    .map((s) => ({
      sector: s.sector,
      count: s.count,
      inv: round2(s.inv),
      cur: round2(s.cur),
      pnl: round2(s.pnl),
      wt: totalCur > 0 ? round2((s.cur / totalCur) * 100) : 0,
      retPct: s.inv > 0 ? round2((s.pnl / s.inv) * 100) : 0,
    }))
    .sort((a, b) => b.cur - a.cur);

  const byCur = [...holdings].sort((a, b) => (Number(b.cur) || 0) - (Number(a.cur) || 0));
  const byPnl = [...winners].sort((a, b) => (Number(b.pnl) || 0) - (Number(a.pnl) || 0));
  const usCur = round2(usH.reduce((a, h) => a + (Number(h.cur) || 0), 0));
  const psuCur = round2(psu.reduce((a, h) => a + (Number(h.cur) || 0), 0));
  const financialsWt = round1(
    sectors.filter((s) => /bank|financ/i.test(s.sector)).reduce((a, s) => a + s.wt, 0)
  );

  const summary = {
    ...summRaw,
    count: holdings.length,
    inCount: holdings.length - usH.length,
    usCount: usH.length,
    usCur,
    usWt: totalCur > 0 ? round1((usCur / totalCur) * 100) : 0,
    usdInr: safeFx,
    usdInrUpdatedAt: updatedAt,
    usdInrSource: source || summRaw.usdInrSource || '',
    invested: totalInv,
    current: totalCur,
    pnl: totalPnl,
    pnlPct: totalInv > 0 ? round2((totalPnl / totalInv) * 100) : 0,
    dayChg: totalDay,
    dayPct: prevTotal > 0 ? round2((totalDay / prevTotal) * 100) : 0,
    winnersCount: winners.length,
    winnersInv: round2(winners.reduce((a, h) => a + (Number(h.inv) || 0), 0)),
    winnersCur: round2(winners.reduce((a, h) => a + (Number(h.cur) || 0), 0)),
    winnersPnl: round2(winners.reduce((a, h) => a + (Number(h.pnl) || 0), 0)),
    losersCount: losers.length,
    losersInv: round2(losers.reduce((a, h) => a + (Number(h.inv) || 0), 0)),
    losersCur: round2(losers.reduce((a, h) => a + (Number(h.cur) || 0), 0)),
    losersPnl: round2(losers.reduce((a, h) => a + (Number(h.pnl) || 0), 0)),
    psuCount: psu.length,
    psuCur,
    psuWt: totalCur > 0 ? round1((psuCur / totalCur) * 100) : 0,
    financialsWt,
    top2PnlShare: totalPnl > 0 ? round1((byPnl.slice(0, 2).reduce((a, h) => a + (Number(h.pnl) || 0), 0) / totalPnl) * 100) : 0,
    top5Wt: round1(byCur.slice(0, 5).reduce((a, h) => a + (Number(h.wt) || 0), 0)),
    top10Wt: round1(byCur.slice(0, 10).reduce((a, h) => a + (Number(h.wt) || 0), 0)),
  };

  return { summary, sectors };
}

/**
 * Revalues all US holdings, US watchlist items, sector splits, and portfolio summaries
 * across every user using the refreshed USD/INR rate while preserving historical INR cost basis.
 */
export function revalueAllPortfoliosForFx(newRate, { updatedAt = new Date().toISOString(), source = '', sub = null, onlySub = null } = {}) {
  const fx = optNum(newRate);
  if (fx == null || fx < 40 || fx > 200) {
    return { updatedUsers: 0, updatedHoldings: 0, updatedWatchlist: 0 };
  }
  if (
    (onlySub != null && (typeof onlySub !== 'string' || !onlySub.trim()))
    || (sub != null && (typeof sub !== 'string' || !sub.trim()))
  ) {
    return { updatedUsers: 0, updatedHoldings: 0, updatedWatchlist: 0 };
  }
  const targetSub = onlySub ? onlySub.trim() : (sub ? sub.trim() : null);
  const safeFx = Number(fx.toFixed(4));
  let updatedUsers = 0;
  let updatedHoldings = 0;
  let updatedWatchlist = 0;

  const updHoldingStmt = db.prepare(
    `UPDATE holdings
     SET ltp = ?, close = ?, ltp_usd = ?, cur = ?, pnl = ?, pnl_pct = ?, day_chg = ?, day_pct = ?, wt = ?, is_loser = ?, tech_json = ?
     WHERE sub = ? AND sym = ?`
  );
  const getChartStmt = db.prepare('SELECT series_json, market FROM user_charts WHERE sub = ? AND sym = ?');
  const updChartStmt = db.prepare('UPDATE user_charts SET series_json = ? WHERE sub = ? AND sym = ?');
  const updBrokerHoldingStmt = db.prepare(
    `UPDATE broker_holdings
     SET ltp = ?, close = ?, ltp_usd = ?, usd_inr = ?, pnl = ROUND((? - COALESCE(avg, 0)) * COALESCE(qty, 0), 2)
     WHERE sub = ? AND (market = 'US' OR UPPER(COALESCE(exch, '')) IN ('NASDAQ','NYSE','AMEX','ARCA','BATS','US','OTC','NMS','NYQ')) AND (sym = ? OR sym = ?)`
  );
  const updWtOnlyStmt = db.prepare('UPDATE holdings SET wt = ? WHERE sub = ? AND sym = ?');
  const updPortStmt = db.prepare('UPDATE user_portfolios SET summary_json = ?, sectors_json = ? WHERE sub = ?');
  const updWlStmt = db.prepare('UPDATE watchlist_items SET data_json = ?, updated_at = ? WHERE sub = ? AND sym = ? AND market = ?');

  return withWriteTx(() => {
    const portfolios = targetSub
      ? db.prepare('SELECT sub, summary_json, sectors_json FROM user_portfolios WHERE sub = ?').all(targetSub)
      : db.prepare('SELECT sub, summary_json, sectors_json FROM user_portfolios').all();
    // Inspect ALL watchlist statuses BEFORE the holdings loop so suffixed <SYM>.US holdings never rescale bare IN watchlist charts
    const allWlRows = targetSub
      ? db.prepare('SELECT sub, sym, market, exch, status, data_json FROM watchlist_items WHERE sub = ?').all(targetSub)
      : db.prepare('SELECT sub, sym, market, exch, status, data_json FROM watchlist_items').all();
    const inWlBareProtected = new Set();
    for (const r of allWlRows) {
      const it = parseJsonSafe(r.data_json, null);
      if (isUsRow({ sym: it?.sym || r.sym, market: it?.market || r.market, exch: it?.exch || r.exch })) continue;
      if (!getChartStmt.get(r.sub, `${r.sym}.IN`)?.series_json) {
        const bareChartRow = getChartStmt.get(r.sub, r.sym);
        if (bareChartRow?.market !== 'US') {
          inWlBareProtected.add(`${r.sub}:${r.sym}`);
        }
      }
    }
    const prevFxBySub = new Map();
    const scaledChartKeys = new Set();
    for (const pr of portfolios) {
      const sub = pr.sub;
      const summRaw = asObj(parseJsonSafe(pr.summary_json, {}));
      const oldFx = safeFxRate(summRaw.usdInr, 86);
      prevFxBySub.set(sub, oldFx);

      const holdings = db.prepare('SELECT * FROM holdings WHERE sub = ? ORDER BY sym').all(sub).map(holdingRowToObj);
      const holdingRatioBySym = new Map();
      let anyUs = false;
      for (const h of holdings) {
        if (!isUsRow(h)) {
          // Always protect held Indian charts from US watchlist FX scaling, even when user has 0 US holdings
          scaledChartKeys.add(`${sub}:${h.sym}`);
          continue;
        }
        const itemOldFx = resolveItemOldFx(h, oldFx);
        const usdPrices = resolveUsdLtpAndClose(h, itemOldFx);
        if (!usdPrices) continue;
        anyUs = true;
        holdingRatioBySym.set(h.sym, itemOldFx > 0 ? safeFx / itemOldFx : 1);
        const qty = Math.max(0, Number(h.qty) || 0);
        const inv = Number(h.inv) || 0;
        h.ltpUsd = Number(usdPrices.ltpUsd.toFixed(4));
        h.ltp = round2(usdPrices.ltpUsd * safeFx);
        h.close = round2(usdPrices.closeUsd * safeFx);
        h.cur = round2(qty * h.ltp);
        h.pnl = round2(h.cur - inv);
        h.pnlPct = inv > 0 ? round2((h.pnl / inv) * 100) : 0;
        h.dayChg = round2((h.ltp - h.close) * qty);
        h.dayPct = h.close > 0 ? round2(((h.ltp - h.close) / h.close) * 100) : 0;
        h.isLoser = h.pnl < 0;
        updatedHoldings += 1;
      }

      if (!anyUs) {
        const nextSumm = {
          ...summRaw,
          usdInr: safeFx,
          usdInrUpdatedAt: updatedAt,
          usdInrSource: source || summRaw.usdInrSource || '',
        };
        const curSectors = pr.sectors_json || '[]';
        updPortStmt.run(JSON.stringify(nextSumm), curSectors, sub);
        updatedUsers += 1;
        continue;
      }

      const { summary, sectors } = buildSectorsAndSummary(holdings, summRaw, safeFx, updatedAt, source);
      for (const h of holdings) {
        if (isUsRow(h) && holdingRatioBySym.has(h.sym)) {
          const itemRatio = holdingRatioBySym.get(h.sym);
          const nextTech = scaleTechForFxRatio(h.tech, itemRatio);
          updHoldingStmt.run(
            h.ltp, h.close, h.ltpUsd, h.cur, h.pnl, h.pnlPct, h.dayChg, h.dayPct, h.wt, h.isLoser ? 1 : 0,
            JSON.stringify(nextTech || {}), sub, h.sym
          );
          const bareUsSym = String(h.sym || '').replace(/\.US$/i, '');
          const isSuffixedUs = h.sym !== bareUsSym;
          const protectBareIn = isSuffixedUs && inWlBareProtected.has(`${sub}:${bareUsSym}`);
          const chartCandidates = [...new Set(protectBareIn ? [`${bareUsSym}.US`, h.sym] : [`${bareUsSym}.US`, h.sym, bareUsSym])];
          if (Math.abs(itemRatio - 1) >= 1e-5) {
            for (const cSym of chartCandidates) {
              const cKey = `${sub}:${cSym}`;
              if (scaledChartKeys.has(cKey)) continue;
              const chartRow = getChartStmt.get(sub, cSym);
              if (chartRow?.series_json && chartRow.market !== 'IN') {
                const parsedSer = parseJsonSafe(chartRow.series_json, []);
                if (Array.isArray(parsedSer) && parsedSer.length) {
                  updChartStmt.run(JSON.stringify(scaleChartSeriesForFxRatio(parsedSer, itemRatio)), sub, cSym);
                  break;
                }
              }
            }
          }
          // Always mark held US stocks so a stale duplicate watchlist item never rescales the holding's chart
          scaledChartKeys.add(`${sub}:${h.sym}`);
          if (!protectBareIn) scaledChartKeys.add(`${sub}:${bareUsSym}`);
          scaledChartKeys.add(`${sub}:${bareUsSym}.US`);
          updBrokerHoldingStmt.run(h.ltp, h.close, h.ltpUsd, safeFx, h.ltp, sub, h.sym, bareUsSym);
        } else {
          // Guard held IN charts from being rescaled if a US watchlist item shares the same bare ticker
          scaledChartKeys.add(`${sub}:${h.sym}`);
          updWtOnlyStmt.run(h.wt, sub, h.sym);
        }
      }
      updPortStmt.run(JSON.stringify(summary), JSON.stringify(sectors), sub);
      updatedUsers += 1;
    }

    for (const k of inWlBareProtected) scaledChartKeys.add(k);
    for (const r of allWlRows) {
      if (r.status !== 'ready') continue;
      const it = parseJsonSafe(r.data_json, null);
      if (!it || !isUsRow({ sym: it.sym || r.sym, market: it.market || r.market, exch: it.exch || r.exch })) continue;
      const oldFx = resolveItemOldFx(it, prevFxBySub.get(r.sub) || 86);
      const usdPrices = resolveUsdLtpAndClose(it, oldFx);
      if (!usdPrices) continue;
      const wlRatio = oldFx > 0 ? safeFx / oldFx : 1;
      it.ltpUsd = Number(usdPrices.ltpUsd.toFixed(4));
      it.ltp = round2(usdPrices.ltpUsd * safeFx);
      it.close = round2(usdPrices.closeUsd * safeFx);
      it.dayChg = round2(it.ltp - it.close);
      if (it.close > 0) it.dayPct = round2(((it.ltp - it.close) / it.close) * 100);
      const mcapUsdVal = optNum(it.mcapUsd);
      if (mcapUsdVal != null && mcapUsdVal > 0) it.mcapCr = round2((mcapUsdVal * safeFx) / 1e7);
      if (it.tech && typeof it.tech === 'object') it.tech = scaleTechForFxRatio(it.tech, wlRatio);
      if (Math.abs(wlRatio - 1) >= 1e-5) {
        const bareSym = String(r.sym || '').replace(/\.US$/i, '');
        const usSuffixed = `${bareSym}.US`;
        // Prefer disambiguated <SYM>.US chart first (when IN holding/watchlist occupies bare <SYM>), else bare <SYM> if unprotected
        const candidateSyms = scaledChartKeys.has(`${r.sub}:${r.sym}`)
          ? [usSuffixed]
          : (usSuffixed !== r.sym ? [usSuffixed, r.sym] : [r.sym]);
        for (const cSym of candidateSyms) {
          const cKey = `${r.sub}:${cSym}`;
          if (scaledChartKeys.has(cKey)) continue;
          const chartRow = getChartStmt.get(r.sub, cSym);
          if (chartRow?.series_json && chartRow.market !== 'IN') {
            const parsedSer = parseJsonSafe(chartRow.series_json, []);
            if (Array.isArray(parsedSer) && parsedSer.length) {
              updChartStmt.run(JSON.stringify(scaleChartSeriesForFxRatio(parsedSer, wlRatio)), r.sub, cSym);
              scaledChartKeys.add(cKey);
              break;
            }
          }
        }
      }
      updWlStmt.run(JSON.stringify(it), updatedAt, r.sub, r.sym, r.market);
      updatedWatchlist += 1;
    }

    if (targetSub) {
      db.prepare('UPDATE user_brokers SET usd_inr = ? WHERE sub = ? AND usd_inr IS NOT NULL AND usd_inr > 0').run(safeFx, targetSub);
    } else {
      db.prepare('UPDATE user_brokers SET usd_inr = ? WHERE usd_inr IS NOT NULL AND usd_inr > 0').run(safeFx);
    }

    return { updatedUsers, updatedHoldings, updatedWatchlist };
  });
}
