// Grounded natural-language query engine for a user's Meridian portfolio.
// Pure ES module (zero dependencies) so it runs in Node (server.mjs) and browser.

import { isUsHolding as isUs, resolveUsPositionUsd, resolveUsdPrice } from './format.js';
import { effectiveIpoStatus, safePositiveFx as safeFx } from './planningMath.js';
import { optNum } from './safePrimitives.js';
import {
  GENERIC_FIRST_WORDS,
  botSymKey,
  buildCompactPortfolioSnapshot,
  detectIndexUniverse,
  findMentionedSector,
  findMentionedStocks,
  firstNameToken,
  fmtInr,
  fmtLakh,
  fmtPct,
  fmtPrice,
  fmtPriceVal,
  fmtUsd,
  fmtVal,
  isItSectorMention,
  lookupPatternsForStock,
  maskMoney,
  normalizeBotQueryUpper,
  resolveBotHoldingPnl,
  stockTable,
} from './portfolioBotHelpers.js';
import {
  matchPatternsQuery,
  matchRankingsQuery,
  matchScannerOrThresholdQuery,
  matchSectorOrSummaryQuery,
} from './portfolioBotScreens.js';

export { buildCompactPortfolioSnapshot };

function answerSingleStock({ h, ql, patternsMap, corporateActions, usCurrency, fxRate, privacyMode = false }) {
  const t = h.tech || {};
  const f = h.fundamentals || {};
  const pats = lookupPatternsForStock(patternsMap, h);
  const hKey = botSymKey(h);
  const cas = (corporateActions?.items || []).filter((c) => botSymKey(c) === hKey);

  if (/\b(stop[\s-]?loss|sl)\b/.test(ql) && !/\b(tell me|overview|summary|details|all|about)\b/.test(ql)) {
    return {
      text: `**${h.sym}** (${h.exch}) is at **${fmtPrice(h, usCurrency, fxRate)}**.\n• Closing Stop-loss: **${t.sl != null ? fmtPriceVal(h, t.sl, usCurrency, fxRate) : 'N/A'}**\n• Support (S1 / S2): **${t.s1 != null ? fmtPriceVal(h, t.s1, usCurrency, fxRate) : '-'} / ${t.s2 != null ? fmtPriceVal(h, t.s2, usCurrency, fxRate) : '-'}**\n• Resistance (R1 / R2): **${t.r1 != null ? fmtPriceVal(h, t.r1, usCurrency, fxRate) : '-'} / ${t.r2 != null ? fmtPriceVal(h, t.r2, usCurrency, fxRate) : '-'}**`,
      syms: [hKey],
      actions: [
        { label: `Open ${h.sym} details`, type: 'stock', sym: h.sym, market: isUs(h) ? 'US' : 'IN' },
        { label: `Open ${h.sym} chart`, type: 'chart', sym: h.sym, market: isUs(h) ? 'US' : 'IN' },
      ],
      matched: true,
    };
  }

  const idxTags = [
    h.inNifty50 && 'Nifty 50',
    !h.inNifty50 && h.inNifty100 && 'Nifty 100',
    !h.inNifty100 && h.inNifty500 && 'Nifty 500',
    h.inNasdaq100 && 'Nasdaq 100',
    h.inSp500 && 'S&P 500',
  ].filter(Boolean);
  const showUsUsd = isUs(h) && usCurrency === 'USD';
  const hp = !h.isIndexStock && !h.isWatchlist ? resolveBotHoldingPnl(h, usCurrency, fxRate, privacyMode) : null;
  const rawAvgInr = optNum(h.avg);
  const rawAvgUsd = optNum(h.avgUsd);
  const avgInr = isUs(h)
    ? ((rawAvgInr != null && rawAvgInr > 0) ? rawAvgInr : (rawAvgUsd != null && rawAvgUsd > 0 ? rawAvgUsd * fxRate : rawAvgInr))
    : rawAvgInr;
  const avgUsdVal = showUsUsd ? resolveUsdPrice(h.avgUsd, h.avg, fxRate) : null;
  const avgDisp = showUsUsd
    ? (avgUsdVal != null ? fmtUsd(avgUsdVal) : '-')
    : (avgInr != null ? fmtPriceVal(h, avgInr, usCurrency, fxRate) : '-');
  const rsiN = optNum(t.rsi);
  const lines = [
    `**${h.sym}** · ${h.name || ''} (${h.exch} · ${h.sector || 'Other'})`,
    `• **Price:** ${fmtPrice(h, usCurrency, fxRate)} (${fmtPct(optNum(h.dayPct), true, 2)} today)`,
    h.isIndexStock
      ? `• **Status:** Market index constituent${idxTags.length ? ` (${idxTags.join(' · ')})` : ''} — not currently held`
      : (h.isWatchlist
        ? `• **Status:** Watchlist item (not held)`
        : `• **Position:** ${privacyMode ? '•••• sh' : `${h.qty} sh`} · Avg ${maskMoney(avgDisp, privacyMode)} · Current **${hp.fmtCur}** (${(optNum(h.wt) ?? 0).toFixed(2)}% weight) · P&L **${hp.fmtPnl} (${fmtPct(hp.pnlPct)})**`),
    `• **Model Signal:** **${h.signal || '-'}** (${h.score ?? '-'}/100 · Fund ${h.fundScore ?? '-'}/${h.fundMax ?? 60}, Tech ${h.techScore ?? '-'}/${h.techMax ?? 40}) · Tier ${h.tier || '-'}`,
    `• **Fundamentals:** P/E ${f.pe ?? '-'} · P/B ${f.pb ?? '-'} · ROE ${f.roe ?? '-'} · ROCE ${f.roce ?? '-'} · D/E ${f.de ?? '-'} · Div ${f.divYield ?? '-'}`,
    `• **Technicals:** ${t.trend || '-'} · RSI ${rsiN != null ? Math.round(rsiN) : '-'} · SuperTrend ${t.stDir || '-'} · 1Y ${fmtPct(optNum(t.ret1Y))}`,
    `• **Key Levels:** S1 ${t.s1 != null ? fmtPriceVal(h, t.s1, usCurrency, fxRate) : '-'} · R1 ${t.r1 != null ? fmtPriceVal(h, t.r1, usCurrency, fxRate) : '-'} · SL ${t.sl != null ? fmtPriceVal(h, t.sl, usCurrency, fxRate) : '-'}`,
  ];
  if (pats.length) {
    lines.push(`• **Chart Patterns:** ${pats.map((p) => `${p.name} (${p.bias}, ${p.status}, ${p.confidence}%)`).join(' · ')}`);
  }
  if (cas.length) {
    lines.push(`• **Corporate Actions:** ${cas.slice(0, 2).map((c) => `${c.type}: ${c.detail} (${c.exDate || c.payDate || ''})`).join(' · ')}`);
  }
  return {
    text: lines.join('\n'),
    syms: [botSymKey(h)],
    actions: [
      { label: `Open ${h.sym} chart`, type: 'chart', sym: h.sym, market: isUs(h) ? 'US' : 'IN' },
      { label: 'Full details', type: 'stock', sym: h.sym, market: isUs(h) ? 'US' : 'IN' },
      h.isIndexStock
        ? { label: 'Open Indices & scanners', type: 'tab', tab: 'indices' }
        : (h.sector && { label: `${h.sector} peers`, type: 'sector', sector: h.sector }),
    ].filter(Boolean),
    matched: true,
  };
}

function matchWorkspaceEntityQuery({ q, ql, allHoldings, scope, wlItems, corporateActions, ipos, isIndexScope, wantsUs, wantsIn, usCurrency, fxRate, privacyMode = false }) {
  const hasMarketSplitCue = /\b(india\s*(?:vs|versus|and|\/)\s*us|us\s*(?:vs|versus|and|\/)\s*india|market split)\b/.test(ql);
  const hasChartBreakdownIntent = /\b(bearish|bullish|technical|support|chart|patterns?|breakouts?|double\s+(?:top|bottom)|head\s*(?:&|and)\s*shoulders|wedge|triangle|channel|rounding|cup\s*(?:&|and)\s*handle|flag)\b/.test(ql)
    || /\bbreakdown\s+(?:stocks?|setups?|candidates?|holdings?)\b|\b(?:stocks?|holdings?)\s+(?:with|in|showing)\s+(?:a\s+)?breakdown\b/.test(ql);
  if (hasMarketSplitCue || (!isIndexScope && (/\b(?:portfolio\s+split|allocation)\b/.test(ql) || (/\bbreakdown\b/.test(ql) && !hasChartBreakdownIntent)) && !/\b(sectors?|brokers?|zerodha|indmoney|kite|groww|upstox|dhan)\b/.test(ql) && !findMentionedSector(q, scope))) {
    const inH = allHoldings.filter((h) => !isUs(h));
    const usH = allHoldings.filter(isUs);
    const sum = (arr, k) => arr.reduce((a, x) => a + (optNum(x?.[k]) ?? 0), 0);
    const inCur = sum(inH, 'cur');
    let usInvUsd = 0;
    let usCurUsd = 0;
    let usPnlUsd = 0;
    let usDayUsd = 0;
    for (const h of usH) {
      const m = resolveBotHoldingPnl(h, 'USD', fxRate);
      const u = resolveUsPositionUsd(h, fxRate);
      usInvUsd += m.inv ?? 0;
      usCurUsd += m.cur ?? 0;
      usPnlUsd += m.pnl ?? 0;
      usDayUsd += u.dayChgUsd;
    }
    const usCurInr = usCurUsd * fxRate;
    const tot = inCur + usCurInr || 1;
    return {
      text: `Your portfolio split across **India** and **US** (at 1 USD = ₹${fxRate.toFixed(2)}):`,
      table: {
        headers: ['Market', 'Stocks', 'Invested', 'Current', 'P&L', 'Today'],
        rows: [
          ['India', String(inH.length), maskMoney(fmtLakh(sum(inH, 'inv')), privacyMode), `${maskMoney(fmtLakh(inCur), privacyMode)} (${((inCur / tot) * 100).toFixed(1)}%)`, { text: maskMoney(fmtLakh(sum(inH, 'pnl'), true), privacyMode), cls: sum(inH, 'pnl') >= 0 ? 'pos' : 'neg' }, { text: maskMoney(fmtInr(sum(inH, 'dayChg'), true), privacyMode), cls: sum(inH, 'dayChg') >= 0 ? 'pos' : 'neg' }],
          ['US', String(usH.length), maskMoney(fmtUsd(usInvUsd), privacyMode), `${maskMoney(fmtUsd(usCurUsd), privacyMode)} (${((usCurInr / tot) * 100).toFixed(1)}%)`, { text: maskMoney(fmtUsd(usPnlUsd, true), privacyMode), cls: usPnlUsd >= 0 ? 'pos' : 'neg' }, { text: maskMoney(fmtUsd(usDayUsd, true), privacyMode), cls: usDayUsd >= 0 ? 'pos' : 'neg' }],
        ],
      },
      actions: [{ label: 'Open Overview', type: 'tab', tab: 'overview' }],
      matched: true,
    };
  }

  if (/\b(brokers?|zerodha|indmoney|kite|groww|upstox|dhan)\b/.test(ql)) {
    const map = new Map();
    for (const h of allHoldings) {
      const bs = h.brokers?.length ? h.brokers : ['zerodha'];
      const m = resolveBotHoldingPnl(h, 'INR', fxRate);
      for (const b of bs) {
        const k = String(b).toLowerCase();
        const e = map.get(k) || { name: k, count: 0, cur: 0, pnl: 0, items: [] };
        e.count += 1; e.cur += m.cur ?? 0; e.pnl += m.pnl ?? 0; e.items.push(h);
        map.set(k, e);
      }
    }
    const target = [...map.keys()].find(
      (k) => ql.includes(k) || ((k.includes('zerodha') || k.includes('kite')) && /\b(zerodha|kite)\b/.test(ql))
    );
    if (target && /\b(list|show|stocks|holdings)\b/.test(ql)) {
      const list = map.get(target).items
        .sort((a, b) => (resolveBotHoldingPnl(b, 'INR', fxRate).cur ?? 0) - (resolveBotHoldingPnl(a, 'INR', fxRate).cur ?? 0))
        .slice(0, 12);
      return {
        text: `Showing top **${list.length}** of **${map.get(target).count}** holdings from **${target.toUpperCase()}**:`,
        table: stockTable(list, usCurrency, fxRate),
        syms: list.map(botSymKey),
        matched: true,
      };
    }
    return {
      text: 'Holdings grouped by connected broker:',
      table: {
        headers: ['Broker', 'Stocks', 'Current Value', 'P&L'],
        rows: [...map.values()].map((e) => [
          e.name.toUpperCase(),
          String(e.count),
          maskMoney(fmtLakh(e.cur), privacyMode),
          { text: maskMoney(fmtLakh(e.pnl, true), privacyMode), cls: e.pnl >= 0 ? 'pos' : 'neg' },
        ]),
      },
      matched: true,
    };
  }

  if (/\bipo(s)?\b/.test(ql)) {
    let list = (ipos?.items || []).map((i) => ({ ...i, _st: effectiveIpoStatus(i) }));
    if (/\bopen\b/.test(ql)) list = list.filter((i) => i._st === 'open');
    else if (/\bupcoming\b/.test(ql)) list = list.filter((i) => i._st === 'upcoming');
    else if (/\bclosed\b/.test(ql)) list = list.filter((i) => i._st === 'closed' || i._st === 'listed');
    if (wantsUs) list = list.filter((i) => i.market === 'US');
    if (wantsIn) list = list.filter((i) => i.market !== 'US');
    if (/\bsme\b/.test(ql)) list = list.filter((i) => String(i.board).toLowerCase() === 'sme');
    if (/\bmainboard\b/.test(ql)) list = list.filter((i) => String(i.board).toLowerCase() === 'mainboard');
    if (!list.length) {
      return { text: 'No IPOs matched your filter in the current calendar.', actions: [{ label: 'Open Upcoming IPOs', type: 'tab', tab: 'ipos' }], matched: true };
    }
    return {
      text: `Found **${list.length}** matching IPOs (showing up to 10):`,
      table: {
        headers: ['IPO', 'Board', 'Status', 'Dates', 'Price Band'],
        rows: list.slice(0, 10).map((i) => [
          i.name,
          i.board || i.market,
          i._st,
          i.openDate ? `${String(i.openDate).slice(5)}–${String(i.closeDate || '').slice(5)}` : 'TBA',
          i.priceBand || 'TBA',
        ]),
      },
      actions: [{ label: 'Open IPO calendar', type: 'tab', tab: 'ipos' }],
      matched: true,
    };
  }

  const wantsDivRanking = /\byield\b/.test(ql) || (/\b(highest|best|top|lowest|worst|bottom)\b.*\bdividends?\b/.test(ql) && !/\bupcoming\b/.test(ql));
  const hasNonSplitCa = /\b(dividends?|corporate actions?|bonus(?:es)?|rights|earnings|payouts?)\b/.test(ql);
  const hasExplicitStockSplit = /\b(?:stock|share|upcoming)\s+splits?\b/.test(ql);
  const qlNoSplitGrouping = ql.replace(/\bsplit\s+by\b/g, ' ');
  const hasStockSplit = hasExplicitStockSplit
    || (/\bsplits?\b/.test(qlNoSplitGrouping) && !/\bsectors?\b/.test(ql) && !/\bportfolio\s+split\b/.test(ql) && !findMentionedSector(q, scope));
  if ((hasNonSplitCa || hasStockSplit) && !wantsDivRanking) {
    const caKey = (x) => botSymKey(x);
    const heldSet = new Set(scope.map((h) => caKey(h)));
    const hMap = new Map(scope.map((h) => [caKey(h), h]));
    let list = (corporateActions?.items || []).filter((c) => heldSet.has(caKey(c)));
    const wantTypes = new Set();
    if (/\bdividends?\b/.test(ql)) wantTypes.add('DIVIDEND');
    if (/\bearnings\b/.test(ql)) wantTypes.add('EARNINGS');
    if (/\bbonus(?:es)?\b/.test(ql)) wantTypes.add('BONUS');
    const wantsSplitType = hasStockSplit
      || (hasNonSplitCa && /\bsplits\b|(?:(?:\band\b|\bor\b)\s+|[&,+/]\s*)split\b|\bsplit(?:\s+(?:\band\b|\bor\b)|\s*[&,+/])/.test(qlNoSplitGrouping));
    if (wantsSplitType) wantTypes.add('SPLIT');
    if (/\brights\b/.test(ql)) wantTypes.add('RIGHTS');
    if (wantTypes.size) list = list.filter((c) => wantTypes.has(String(c.type || '').toUpperCase()));
    if (!list.length) {
      return { text: 'No matching upcoming corporate actions found for your holdings.', actions: [{ label: 'Open Corporate actions', type: 'tab', tab: 'actions' }], matched: true };
    }
    let estTot = 0;
    const payoutByItem = new Map();
    for (const c of list) {
      const h = hMap.get(caKey(c));
      const aps = optNum(c.amountPerShare);
      const qty = optNum(h?.qty);
      if (aps != null && aps > 0 && qty != null && qty > 0) {
        const ccy = String(c.currency || (isUs(c) || isUs(h) ? 'USD' : 'INR')).trim().toUpperCase();
        const inr = ccy === 'USD' ? aps * qty * fxRate : aps * qty;
        estTot += inr;
        payoutByItem.set(c, maskMoney(fmtVal(h, inr, usCurrency, fxRate), privacyMode));
      }
    }
    const rows = list.slice(0, 10).map((c) => [
      { sym: c.sym, exch: c.exch, market: isUs(c) ? 'US' : 'IN' },
      c.type,
      c.detail || c.title,
      c.exDate || c.payDate || '-',
      payoutByItem.get(c) || '-',
    ]);
    return {
      text: `Found **${list.length}** upcoming corporate actions${estTot > 0 ? ` (est. dividend payout ~**${maskMoney(fmtInr(estTot), privacyMode)}**)` : ''}:`,
      table: { headers: ['Stock', 'Type', 'Details', 'Ex/Key Date', 'Est. Payout'], rows },
      syms: list.slice(0, 10).map(botSymKey),
      actions: [{ label: 'Open Corporate actions', type: 'tab', tab: 'actions' }],
      matched: true,
    };
  }

  if (/\bwatchlist\b/.test(ql)) {
    if (!wlItems.length) return { text: 'Your watchlist is currently empty.', actions: [{ label: 'Open Watchlist', type: 'tab', tab: 'watchlist' }], matched: true };
    return {
      text: `You have **${wlItems.length}** stocks in your watchlist:`,
      table: {
        headers: ['Symbol', 'Status', 'LTP', 'Signal', 'Target'],
        rows: wlItems.slice(0, 12).map((w) => [
          { sym: w.sym, exch: w.exch, market: isUs(w) ? 'US' : 'IN' },
          w.status,
          ((optNum(w.ltp) ?? 0) > 0 || (isUs(w) && (optNum(w.ltpUsd) ?? 0) > 0)) ? fmtPrice(w, usCurrency, fxRate) : '-',
          w.signal || '-',
          (optNum(w.targetBuy) ?? 0) > 0 ? fmtPriceVal(w, w.targetBuy, usCurrency, fxRate) : '-',
        ]),
      },
      syms: wlItems.slice(0, 12).map(botSymKey),
      actions: [{ label: 'Open Watchlist', type: 'tab', tab: 'watchlist' }],
      matched: true,
    };
  }

  return null;
}

export function answerPortfolioQuery(rawQuery, ctx = {}) {
  const q = String(rawQuery || '').trim();
  const ql = q.toLowerCase();
  const {
    portfolio,
    watchlist,
    corporateActions,
    ipos,
    patternsMap = {},
    indexStocks = [],
    usIndexStocks = [],
    usCurrency = 'USD',
    fxRate: rawFxRate = 86,
    lastSyms = [],
    privacyMode = false,
  } = ctx || {};
  const fxRate = safeFx(rawFxRate, 86);

  const allHoldings = portfolio?.holdings || [];
  const wlItems = watchlist?.items || [];

  if (!q) {
    return { text: 'Ask me anything about your portfolio, Nifty 50/100/500, Nasdaq 100, individual stocks, sectors, indicators, chart patterns, IPOs, or corporate actions.' };
  }

  const indexUniverse = detectIndexUniverse(ql, indexStocks, usIndexStocks);
  const isIndexScope = Boolean(indexUniverse && indexUniverse.items.length > 0);
  const qlNoSuffix = ql.replace(/\b[a-z0-9&-]+\.(?:us|in|ns|bo)\b/gi, '');
  const hasUsTag = /\b[a-z0-9&-]+\.us\b/i.test(ql);
  const hasInTag = /\b[a-z0-9&-]+\.(?:in|ns|bo)\b/i.test(ql);
  const hasUsCue = hasUsTag || /\b(us|usa|american|nasdaq|nyse)\b/.test(qlNoSuffix);
  const hasInCue = hasInTag || /\b(india|indian|nse|bse|domestic)\b/.test(qlNoSuffix);
  const qlScopeCue = qlNoSuffix.replace(/\b(?:gainers?|winners?)\s+vs\s+losers?\b|\blosers?\s+vs\s+(?:gainers?|winners?)\b/g, '');
  const wantsUs = hasUsCue && !hasInCue && !/\b(vs|both)\b/.test(qlScopeCue);
  const wantsIn = hasInCue && !hasUsCue && !/\b(vs|both)\b/.test(qlScopeCue);
  const scope = isIndexScope
    ? indexUniverse.items.map((s) => ({ ...s, isIndexStock: true }))
    : (wantsUs ? allHoldings.filter(isUs) : wantsIn ? allHoldings.filter((h) => !isUs(h)) : allHoldings);
  const scopeLabel = isIndexScope ? indexUniverse.label : (wantsUs ? 'US' : wantsIn ? 'India' : 'portfolio');

  if (/\bcompare\s+(them|these|those)\b/.test(ql) && lastSyms.length >= 2) {
    return {
      text: `Ready to compare **${lastSyms.slice(0, 5).join(', ')}** side by side.`,
      actions: [{ label: 'Open in Compare stocks', type: 'compare', syms: lastSyms.slice(0, 5) }],
      syms: lastSyms.slice(0, 5),
      matched: true,
    };
  }

  const rawMentioned = findMentionedStocks(q, allHoldings, wlItems, [indexStocks, usIndexStocks]);
  const hasNonStockSubject = isIndexScope
    || /\b(portfolio|sectors?|brokers?|watchlist|ipos?|dividends?|corporate actions?|holdings|stocks)\b/.test(ql);
  const hasPronounRef = /\b(its|this stock|that stock)\b/.test(ql)
    || (/\bit\b/.test(ql) && !isItSectorMention(q) && !hasNonStockSubject);
  if (rawMentioned.length === 0 && lastSyms.length === 1 && hasPronounRef) {
    const rawRef = String(lastSyms[0] || '').trim().toUpperCase();
    const hasPref = rawRef.includes(':');
    const prefMkt = hasPref ? rawRef.split(':')[0] : '';
    const symPart = hasPref ? rawRef.slice(rawRef.indexOf(':') + 1) : rawRef;
    const refMkt = /\.US$/i.test(symPart) ? 'US' : (/\.(?:IN|NS|BO)$/i.test(symPart) ? 'IN' : (prefMkt === 'US' || prefMkt === 'IN' ? prefMkt : ''));
    const refBare = symPart.replace(/\.(?:US|IN|NS|BO)$/i, '');
    const matchPool = (arr) => arr.find((x) => {
      const sBare = String(x?.sym || '').toUpperCase().replace(/\.(?:US|IN|NS|BO)$/i, '');
      if (sBare !== refBare) return false;
      return !refMkt || (isUs(x) ? 'US' : 'IN') === refMkt;
    });
    const readyWl = wlItems.filter((w) => w?.status === 'ready');
    const prevHeld = matchPool(allHoldings);
    const prevWl = !prevHeld ? matchPool(readyWl) : null;
    const prevIdx = !prevHeld && !prevWl
      ? ((refMkt === 'US' ? matchPool(usIndexStocks) : matchPool(indexStocks)) || (!refMkt ? matchPool(usIndexStocks) : null))
      : null;
    const prev = prevHeld
      || (prevWl ? { ...prevWl, isWatchlist: true } : null)
      || (prevIdx ? { ...prevIdx, isIndexStock: true } : null);
    if (prev) rawMentioned.push(prev);
  }
  const explicitCompare = /\b(compare|vs|versus|better|between|difference)\b/.test(ql);
  const directCompare = /\b(compare|vs|versus|between)\b/.test(ql);
  const pairCompare = directCompare
    || /\b(?:better\s+than|worse\s+than|difference\s+between|which\s+is\s+better)\b/.test(ql)
    || /\b(?:better|prefer)\b.*\bor\b/.test(ql);
  let mentioned = rawMentioned;
  if (mentioned.length > 1) {
    const bareOf = (h) => String(h.sym || '').replace(/\.(?:US|IN|NS|BO)$/i, '').toUpperCase();
    const preDistinct = new Set(mentioned.map(bareOf));
    const qUp = normalizeBotQueryUpper(q);
    const mentionsUsWord = /\b(us|usa|american|nasdaq|nyse)\b/.test(qlNoSuffix);
    const mentionsInWord = /\b(india|indian|nse|bse|domestic)\b/.test(qlNoSuffix);
    const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const nameMatchedFor = (h) => {
      const nm = String(h.name || '').toLowerCase().trim();
      const firstWord = firstNameToken(nm);
      return (nm.length >= 5 && new RegExp(`(?:^|[^a-z0-9])${escRe(nm)}(?=$|[^a-z0-9])`).test(ql))
        || (firstWord.length >= 5 && !GENERIC_FIRST_WORDS.has(firstWord) && new RegExp(`(?:^|[^a-z0-9-])${escRe(firstWord)}(?=$|[^a-z0-9-])`).test(ql));
    };
    const isExplicitlyTargeted = (h) => {
      const b = bareOf(h);
      const hIsUs = isUs(h);
      const nameHit = nameMatchedFor(h);
      const tagHit = hIsUs
        ? qUp.includes(` ${b}.US `)
        : (qUp.includes(` ${b}.IN `) || qUp.includes(` ${b}.NS `) || qUp.includes(` ${b}.BO `));
      const bRe = escRe(b.toLowerCase());
      const mktAdj = hIsUs
        ? new RegExp(`\\b(?:us|usa|american|nasdaq|nyse)\\s+${bRe}\\b|\\b${bRe}\\s+(?:us|usa|nasdaq|nyse)\\b`).test(qlNoSuffix)
        : new RegExp(`\\b(?:india|indian|nse|bse|domestic)\\s+${bRe}\\b|\\b${bRe}\\s+(?:india|indian|nse|bse)\\b`).test(qlNoSuffix);
      const scopedMktHit = mktAdj || (preDistinct.size === 1 && (hIsUs ? mentionsUsWord : mentionsInWord));
      return nameHit || tagHit || scopedMktHit;
    };
    let wantsDualSameTicker = false;
    if (preDistinct.size === 1) {
      const singleBare = [...preDistinct][0];
      const symMentions = (qUp.match(new RegExp(`\\b${escRe(singleBare)}(?:\\.(?:US|IN|NS|BO))?\\b`, 'g')) || []).length;
      const nameMentions = mentioned.filter(nameMatchedFor).length;
      const preExplicit = mentioned.filter(isExplicitlyTargeted);
      const hasTwoMentions = symMentions + nameMentions >= 2;
      wantsDualSameTicker = (directCompare && preExplicit.length === 0)
        || (pairCompare && (preExplicit.length >= 2 || hasTwoMentions))
        || preExplicit.length >= 2;
    }
    if (!wantsDualSameTicker && preDistinct.size === 1) {
      if (wantsUs) {
        const usOnly = mentioned.filter(isUs);
        if (usOnly.length) mentioned = usOnly;
      } else if (wantsIn) {
        const inOnly = mentioned.filter((h) => !isUs(h));
        if (inOnly.length) mentioned = inOnly;
      }
    }
    const distinctSyms = new Set(mentioned.map(bareOf));
    // Drop unowned opposite-market index ghosts when the user already owns/watches that ticker, unless explicitly targeted or comparing both markets
    const ownedBares = new Set(mentioned.filter((h) => !h.isIndexStock).map(bareOf));
    if (ownedBares.size > 0 && !(distinctSyms.size === 1 && wantsDualSameTicker)) {
      mentioned = mentioned.filter((h) => {
        if (!h.isIndexStock) return true;
        if (!ownedBares.has(bareOf(h))) return true;
        return isExplicitlyTargeted(h);
      });
    }
    // Single bare ticker with >1 remaining matches: preserve both only when user is genuinely comparing both markets; otherwise honor explicit name/tag before heldHit
    const remDistinct = new Set(mentioned.map(bareOf));
    if (remDistinct.size === 1 && mentioned.length > 1) {
      const explicitHits = mentioned.filter(isExplicitlyTargeted);
      if (!wantsDualSameTicker) {
        if (explicitHits.length === 1) {
          mentioned = [explicitHits[0]];
        } else {
          const heldHit = mentioned.find((h) => !h.isIndexStock && !h.isWatchlist);
          const wlHit = mentioned.find((h) => h.isWatchlist && !h.isIndexStock);
          const inHit = mentioned.find((h) => !isUs(h));
          mentioned = [heldHit || wlHit || inHit || mentioned[0]];
        }
      }
    } else if (remDistinct.size > 1 && mentioned.length > remDistinct.size) {
      // Multi-ticker query where a colliding ticker still has >1 market entries: narrow any explicitly disambiguated ticker
      const byBare = new Map();
      for (const h of mentioned) {
        const b = bareOf(h);
        if (!byBare.has(b)) byBare.set(b, []);
        byBare.get(b).push(h);
      }
      const narrowed = [];
      for (const grp of byBare.values()) {
        if (grp.length > 1) {
          const grpExplicit = grp.filter(isExplicitlyTargeted);
          if (grpExplicit.length === 1) {
            narrowed.push(grpExplicit[0]);
            continue;
          }
        }
        narrowed.push(...grp);
      }
      mentioned = narrowed;
    }
  }

  if (mentioned.length >= 2 && (explicitCompare || (mentioned.length <= 4 && ql.split(/\s+/).length <= 8))) {
    const list = mentioned.slice(0, 5);
    const cmpKeys = list.map((h) => botSymKey(h));
    return {
      text: `Here is a quick side-by-side comparison of **${list.map((h) => h.sym).join(' vs ')}**:`,
      table: {
        headers: ['Stock', 'LTP', 'Score', 'P/E / ROE', 'RSI / 1Y', 'Status / P&L'],
        rows: list.map((h) => {
          const hp = !h.isIndexStock && !h.isWatchlist ? resolveBotHoldingPnl(h, usCurrency, fxRate) : null;
          const rsiN = optNum(h.tech?.rsi);
          return [
            { sym: h.sym, exch: h.exch, market: isUs(h) ? 'US' : 'IN' },
            fmtPrice(h, usCurrency, fxRate),
            `${h.signal || '-'} (${h.score ?? '-'})`,
            `${h.fundamentals?.pe ?? '-'} / ${h.fundamentals?.roe ?? '-'}`,
            `${rsiN != null ? Math.round(rsiN) : '-'} / ${fmtPct(optNum(h.tech?.ret1Y))}`,
            h.isIndexStock
              ? { text: h.inNifty50 ? 'Nifty 50' : (h.inNasdaq100 ? 'Nasdaq 100' : 'Index'), cls: 'muted' }
              : h.isWatchlist
              ? { text: 'Watchlist', cls: 'muted' }
              : { text: fmtPct(hp.pnlPct), cls: hp.pnlPct == null ? 'muted' : hp.pnlPct >= 0 ? 'pos' : 'neg' },
          ];
        }),
      },
      syms: cmpKeys,
      actions: [{ label: 'Open full comparison', type: 'compare', syms: cmpKeys }],
      matched: true,
    };
  }

  const isBrokerQuery = /\b(brokers?|zerodha|indmoney|kite|upstox|dhan)\b/.test(ql)
    || /\b(?:groww\s+(?:holdings|stocks|breakdown|portfolio|account)|(?:holdings|stocks)\s+(?:in|from|on|at)\s+groww)\b/.test(ql);
  const isExchScopeQuery = mentioned.length === 1 && !isUs(mentioned[0])
    && /^(?:NSE|BSE)$/i.test(String(mentioned[0].sym || ''))
    && !/\b(?:nse|bse)\.(?:in|ns|bo)\b/i.test(q)
    && /\b(portfolio|summary|overview|holdings|stocks|gainers?|losers?|winners?|oversold|overbought|sectors?|dividends?|corporate actions?|ipos?|top|best|worst|bottom|largest|highest|lowest)\b/.test(ql);
  if (mentioned.length === 1 && !isIndexScope && !isBrokerQuery && !isExchScopeQuery && !/\b(all ipos|open ipos|upcoming ipos)\b/.test(ql)) {
    return answerSingleStock({ h: mentioned[0], ql, patternsMap, corporateActions, usCurrency, fxRate, privacyMode });
  }

  const shared = { q, ql, allHoldings, scope, scopeLabel, isIndexScope, wlItems, corporateActions, ipos, patternsMap, wantsUs, wantsIn, portfolio, usCurrency, fxRate, privacyMode };
  const entityAns = matchWorkspaceEntityQuery(shared);
  if (entityAns) return entityAns;
  const mentionedSec = findMentionedSector(q, scope);
  const screenShared = mentionedSec
    ? {
        ...shared,
        scope: scope.filter((h) => h.sector === mentionedSec),
        scopeLabel: isIndexScope ? `${scopeLabel} · ${mentionedSec}` : mentionedSec,
      }
    : shared;
  return (
    matchPatternsQuery(screenShared)
    || matchScannerOrThresholdQuery(screenShared)
    || matchRankingsQuery(screenShared)
    || matchSectorOrSummaryQuery(shared)
    || {
      matched: false,
      text: 'I could not match that directly to a stock, sector, indicator, pattern, IPO, or corporate action. Try asking:\n• *"Top 5 gainers and losers"*\n• *"Tell me about NVDA"* or *"Compare HDFCBANK vs ICICIBANK"*\n• *"Stocks with RSI below 35"* or *"P/E under 15"*\n• *"Double Bottom stocks"* or *"BB squeeze"*\n• *"My banking stocks"* or *"Upcoming dividends"*\n• *"Open IPOs"* or *"How much is in India vs US?"*',
    }
  );
}
