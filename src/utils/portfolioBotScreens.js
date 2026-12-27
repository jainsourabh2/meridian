// Technical, fundamental, ranking, sector, and summary query handlers for Meridian's portfolioBot.

import { isUsHolding as isUs, resolveUsPositionUsd } from './format.js';
import { optNum } from './safePrimitives.js';
import {
  botSymKey,
  extractCount,
  extractNumericClauses,
  findMentionedSector,
  fmtInr,
  fmtLakh,
  fmtPct,
  fmtUsd,
  lookupPatternsForStock,
  maskMoney,
  matchesClause,
  parseNum,
  readClauseVal,
  resolveBotHoldingPnl,
  stockTable,
} from './portfolioBotHelpers.js';

const PATTERN_NAMES = [
  'double bottom', 'double top', 'head & shoulders', 'head and shoulders', 'inv. head & shoulders', 'inverse head',
  'rising wedge', 'falling wedge', 'ascending triangle', 'descending triangle', 'symmetrical triangle',
  'ascending channel', 'descending channel', 'rounding bottom', 'rounding top', 'cup & handle', 'cup and handle',
  'bull flag', 'bear flag',
];

export function matchPatternsQuery({ q, ql, scope, patternsMap }) {
  let matchedPatNames = PATTERN_NAMES.filter((p) => ql.includes(p));
  if (matchedPatNames.some((p) => p.includes('inv.') || p.includes('inverse'))) {
    matchedPatNames = matchedPatNames.filter((p) => p !== 'head & shoulders' && p !== 'head and shoulders');
  }
  const hasExplicitPatternCue = /\b(chart patterns?|patterns?|breakouts?)\b/.test(ql);
  const hasChartBreakdownCue = /\bbreakdowns?\b/.test(ql) && (
    (!/\b(sectors?|brokers?|allocation|zerodha|indmoney|kite|groww|upstox|dhan)\b/.test(ql) && !findMentionedSector(q, scope))
    || /\b(bearish|bullish|technical|support|chart|patterns?)\b/.test(ql)
    || /\bbreakdowns?\s+(?:stocks?|setups?|candidates?|holdings?)\b|\b(?:stocks?|holdings?)\s+(?:with|in|showing)\s+(?:a\s+)?breakdowns?\b/.test(ql)
  );
  if (!matchedPatNames.length && !hasExplicitPatternCue && !hasChartBreakdownCue) {
    return null;
  }
  const wantsBull = /\bbullish\b/.test(ql);
  const wantsBear = /\bbearish\b/.test(ql);
  const wantsBreak = /\bbreakouts?\b/.test(ql);
  const wantsDown = /\bbreakdowns?\b/.test(ql);
  const norm = (s) => s.toLowerCase().replace(/and/g, '&').replace(/inverse/g, 'inv.');
  const hits = [];
  for (const h of scope) {
    const pats = lookupPatternsForStock(patternsMap, h);
    for (const p of pats) {
      if (matchedPatNames.length && !matchedPatNames.some((m) => {
        const pn = norm(p.name);
        const mn = norm(m);
        if (mn === 'head & shoulders' && pn.startsWith('inv.')) return false;
        return pn.includes(mn);
      })) continue;
      if (wantsBull && !wantsBear && p.bias !== 'Bullish') continue;
      if (wantsBear && !wantsBull && p.bias !== 'Bearish') continue;
      if (wantsBull && wantsBear && p.bias !== 'Bullish' && p.bias !== 'Bearish') continue;
      if (wantsBreak && !wantsDown && !/breakout/i.test(p.status)) continue;
      if (wantsDown && !wantsBreak && !/breakdown/i.test(p.status)) continue;
      if (wantsBreak && wantsDown && !/breakout|breakdown/i.test(p.status)) continue;
      hits.push({ h, p });
    }
  }
  hits.sort((a, b) => (optNum(b.p?.confidence) ?? 0) - (optNum(a.p?.confidence) ?? 0));
  const top = hits.slice(0, extractCount(q, 10, 20));
  if (!top.length) {
    return { text: 'No stocks matched that chart pattern filter right now.', actions: [{ label: 'Open Patterns scanner', type: 'tab', tab: 'technicals' }], matched: true };
  }
  return {
    text: `Found **${hits.length}** matching chart pattern setups (showing top **${top.length}**):`,
    table: {
      headers: ['Stock', 'Pattern', 'Bias', 'Status', 'Conf.'],
      rows: top.map(({ h, p }) => [
        { sym: h.sym, exch: h.exch, market: isUs(h) ? 'US' : 'IN' },
        p.name,
        { text: p.bias, cls: p.bias === 'Bullish' ? 'pos' : p.bias === 'Bearish' ? 'neg' : 'muted' },
        `${p.status} (${p.window})`,
        `${p.confidence}%`,
      ]),
    },
    syms: top.map((x) => botSymKey(x.h)),
    actions: [{ label: 'Open Technicals → Patterns', type: 'tab', tab: 'technicals' }],
    matched: true,
  };
}

export function matchScannerOrThresholdQuery({ q, ql, scope, scopeLabel, isIndexScope, usCurrency, fxRate, privacyMode = false }) {
  if (/\b(tax[\s-]?loss|harvest)\b/.test(ql)) {
    const list = scope
      .filter((h) => {
        const p = resolveBotHoldingPnl(h, 'INR', fxRate).pnl;
        return p != null && p < 0 && (h.tier === 'C' || h.signal === 'Strong Sell' || h.signal === 'Sell');
      })
      .sort((a, b) => (resolveBotHoldingPnl(a, 'INR', fxRate).pnl ?? 0) - (resolveBotHoldingPnl(b, 'INR', fxRate).pnl ?? 0))
      .slice(0, extractCount(q, 8));
    if (!list.length) {
      return {
        text: `No weak Tier-C / Sell losing positions found in your ${scopeLabel} for tax-loss harvesting.`,
        actions: [{ label: 'Open Loss analyzer', type: 'tab', tab: 'losers' }],
        matched: true,
      };
    }
    const totLoss = list.reduce((a, h) => a + (resolveBotHoldingPnl(h, 'INR', fxRate).pnl ?? 0), 0);
    return {
      text: `Potential **tax-loss harvesting** candidates (weak Tier-C / Sell stocks with unrealized losses, total **${maskMoney(fmtInr(totLoss), privacyMode)}**). *For analytics only, not tax advice.*`,
      table: stockTable(list, usCurrency, fxRate, {
        label: 'Unrealized P&L',
        fn: (h) => {
          const hp = resolveBotHoldingPnl(h, usCurrency, fxRate, privacyMode);
          return { text: hp.fmtPnl, cls: (hp.pnl ?? 0) >= 0 ? 'pos' : 'neg' };
        },
      }),
      syms: list.map(botSymKey),
      actions: [{ label: 'Open Loss analyzer', type: 'tab', tab: 'losers' }],
      matched: true,
    };
  }

  if (/\b(bb squeeze|bollinger squeeze|squeeze)\b/.test(ql)) {
    const list = scope.filter((h) => h.tech?.bbSqueeze).sort((a, b) => (optNum(a.tech?.bbBw) ?? 99) - (optNum(b.tech?.bbBw) ?? 99));
    return {
      text: list.length ? `**${list.length}** ${scopeLabel} stocks are in a **Bollinger Band squeeze**:` : 'No stocks are currently in a BB squeeze.',
      table: list.length ? stockTable(list.slice(0, 12), usCurrency, fxRate, { label: 'BB Width', fn: (h) => `${h.tech?.bbBw ?? '-'}%` }) : undefined,
      syms: list.slice(0, 12).map(botSymKey),
      actions: [{ label: 'Open Technicals', type: 'tab', tab: 'technicals' }],
      matched: true,
    };
  }

  if (/\b(golden cross|death cross)\b/.test(ql)) {
    const want = /golden/.test(ql) ? 'Golden' : 'Death';
    const list = scope.filter((h) => h.tech?.cross === want).sort((a, b) => (optNum(b.score) ?? -1) - (optNum(a.score) ?? -1));
    return {
      text: list.length ? `**${list.length}** ${scopeLabel} stocks have a **${want} Cross**:` : `No stocks currently show a ${want} Cross.`,
      table: list.length ? stockTable(list.slice(0, 12), usCurrency, fxRate) : undefined,
      syms: list.slice(0, 12).map(botSymKey),
      matched: true,
    };
  }

  const multiClauses = extractNumericClauses(ql);
  if (multiClauses.length >= 2) {
    const list = scope
      .filter((h) => multiClauses.every((c) => matchesClause(h, c)))
      .sort((a, b) => (optNum(b.score) ?? -1) - (optNum(a.score) ?? -1));
    const desc = multiClauses.map((c) => `${c.field.toUpperCase()} ${c.opLabel} ${c.thr}`).join(' & ');
    const first = multiClauses[0];
    const second = multiClauses[1];
    return {
      text: list.length
        ? `**${list.length}** ${scopeLabel} stocks matching **${desc}** (showing top ${Math.min(12, list.length)}):`
        : `No ${scopeLabel} stocks matched **${desc}**.`,
      table: list.length
        ? stockTable(list.slice(0, 12), usCurrency, fxRate, {
          label: `${first.field.toUpperCase()} / ${second.field.toUpperCase()}`,
          fn: (h) => `${readClauseVal(h, first.field) ?? '-'} / ${readClauseVal(h, second.field) ?? '-'}`,
        })
        : undefined,
      syms: list.slice(0, 12).map(botSymKey),
      actions: isIndexScope
        ? [{ label: 'Open Indices & scanners', type: 'tab', tab: 'indices' }]
        : [{ label: 'Open Fundamentals', type: 'tab', tab: 'fundamentals' }],
      matched: true,
    };
  }

  if (/\b(oversold|overbought)\b/.test(ql) || /\brsi\s*(<|>|<=|>=|below|under|above|over|less than|more than)\s*(\d+(?:\.\d+)?)\b/.test(ql)) {
    let dir = /overbought/.test(ql) ? 'gt' : 'lt';
    let thr = /overbought/.test(ql) ? 70 : 35;
    let inclusive = false;
    const m = ql.match(/\brsi\s*(<|>|<=|>=|below|under|above|over|less than|more than)\s*(\d+(?:\.\d+)?)/);
    if (m) {
      dir = /^(>|>=|above|over|more)/.test(m[1]) ? 'gt' : 'lt';
      inclusive = /^(<=|>=)/.test(m[1]);
      thr = Number(m[2]);
    }
    const opLabel = dir === 'lt' ? (inclusive ? '<=' : '<') : (inclusive ? '>=' : '>');
    const list = scope
      .filter((h) => {
        const r = optNum(h.tech?.rsi);
        if (r == null) return false;
        return dir === 'lt' ? (inclusive ? r <= thr : r < thr) : (inclusive ? r >= thr : r > thr);
      })
      .sort((a, b) => (dir === 'lt'
        ? (optNum(a.tech?.rsi) ?? 0) - (optNum(b.tech?.rsi) ?? 0)
        : (optNum(b.tech?.rsi) ?? 0) - (optNum(a.tech?.rsi) ?? 0)));
    return {
      text: list.length ? `**${list.length}** ${scopeLabel} stocks with **RSI ${opLabel} ${thr}**:` : `No stocks currently have RSI ${opLabel} ${thr}.`,
      table: list.length ? stockTable(list.slice(0, 12), usCurrency, fxRate, { label: 'RSI (14)', fn: (h) => { const r = optNum(h.tech?.rsi); return r != null ? Math.round(r) : '-'; } }) : undefined,
      syms: list.slice(0, 12).map(botSymKey),
      actions: [{ label: 'Open Technicals', type: 'tab', tab: 'technicals' }],
      matched: true,
    };
  }

  const qlForSig = ql.replace(
    /\b(?:(?:do\s+i|i|we|you|that\s+i|currently|still)\s+hold|(?:does(?:n['’]t)?|did(?:n['’]t)?|will|can|may|might|should|would)\s+(?:(?:my|the|this|that|our|your|his|her|their|an?|us|usa|american|india|indian|nse|bse|domestic|total|entire|combined|overall|equity|stock|investment|trading|demat|brokerage|zerodha|kite|indmoney|groww|upstox|dhan)\s+){0,3}(?:portfolio|account)\s+hold)\b/g,
    ' '
  );
  const sigMatch = qlForSig.match(/\b(strong buy|strong sell|buy|hold|sell)\b/);
  const isAdviceVerb = /\b(should i|when to|how to)\b/.test(ql) || /\bto\s+(?:buy|hold|sell)\b/.test(ql);
  const hasRankingMetric = /\b(p\/?e|p\/?b|roe|roce|d\/?e|rsi|1y|div(?:idends?)?|yield|volume|gainers?|losers?|winners?|underperformers?)\b/.test(ql)
    || /\bscore\s*(<|>|<=|>=|below|under|above|over|less than|more than)\s*\d/.test(ql);
  if (sigMatch && !isAdviceVerb && !hasRankingMetric) {
    const target = sigMatch[1].replace(/\b\w/g, (c) => c.toUpperCase());
    const asc = /\b(worst|lowest|bottom)\b/.test(ql);
    const lim = extractCount(q, 12, 20);
    const list = scope
      .filter((h) => h.signal === target)
      .sort((a, b) => (asc ? (optNum(a.score) ?? 101) - (optNum(b.score) ?? 101) : (optNum(b.score) ?? -1) - (optNum(a.score) ?? -1)));
    return {
      text: `**${list.length}** ${scopeLabel} stocks rated **${target}** (showing ${asc ? 'bottom' : 'top'} ${Math.min(lim, list.length)}):`,
      table: list.length ? stockTable(list.slice(0, lim), usCurrency, fxRate) : undefined,
      syms: list.slice(0, lim).map(botSymKey),
      actions: [{ label: 'Open Fundamentals', type: 'tab', tab: 'fundamentals' }],
      matched: true,
    };
  }

  const tierMatch = ql.match(/\btier[\s-]?([abcd])\b/i);
  if (tierMatch) {
    const t = tierMatch[1].toUpperCase();
    const list = scope
      .filter((h) => h.tier === t)
      .sort((a, b) => (resolveBotHoldingPnl(b, 'INR', fxRate).cur ?? 0) - (resolveBotHoldingPnl(a, 'INR', fxRate).cur ?? 0));
    return {
      text: `**${list.length}** ${scopeLabel} stocks in **Tier ${t}** (showing up to 12):`,
      table: list.length ? stockTable(list.slice(0, 12), usCurrency, fxRate) : undefined,
      syms: list.slice(0, 12).map(botSymKey),
      matched: true,
    };
  }

  if (multiClauses.length === 1 && multiClauses[0].field !== 'rsi') {
    const clause = multiClauses[0];
    const fk = clause.field;
    const keyed = [];
    for (const h of scope) {
      if (!matchesClause(h, clause)) continue;
      keyed.push({ h, val: readClauseVal(h, fk) });
    }
    keyed.sort((a, b) => (clause.dir === 'lt' ? a.val - b.val : b.val - a.val));
    const list = keyed.map((x) => x.h);
    return {
      text: list.length ? `**${list.length}** ${scopeLabel} stocks with **${fk.toUpperCase()} ${clause.opLabel} ${clause.thr}** (showing up to 12):` : `No ${scopeLabel} stocks matched ${fk.toUpperCase()} ${clause.opLabel} ${clause.thr}.`,
      table: list.length ? stockTable(list.slice(0, 12), usCurrency, fxRate, { label: fk.toUpperCase(), fn: (h) => (fk === 'score' ? `${h.score ?? '-'}` : (h.fundamentals?.[fk] ?? '-')) }) : undefined,
      syms: list.slice(0, 12).map(botSymKey),
      actions: isIndexScope ? [{ label: 'Open Indices & scanners', type: 'tab', tab: 'indices' }] : undefined,
      matched: true,
    };
  }

  return null;
}

const isNumVal = (v) => optNum(v) !== null;

export function matchRankingsQuery({ q, ql, scope, scopeLabel, isIndexScope, wantsUs, usCurrency, fxRate, privacyMode = false }) {
  const rankCurrency = wantsUs && usCurrency === 'USD' ? 'USD' : 'INR';
  const rankPnl = (h) => resolveBotHoldingPnl(h, rankCurrency, fxRate, privacyMode).pnl;
  const rankCur = (h) => resolveBotHoldingPnl(h, rankCurrency, fxRate, privacyMode).cur;
  const fmtHoldingPnlCell = (h, withPct = true) => {
    const hp = resolveBotHoldingPnl(h, usCurrency, fxRate, privacyMode);
    return {
      text: withPct ? `${hp.fmtPnl} (${fmtPct(hp.pnlPct)})` : hp.fmtPnl,
      cls: hp.pnl == null ? 'muted' : hp.pnl >= 0 ? 'pos' : 'neg',
    };
  };
  const fmtDayPctCell = (h) => {
    const d = optNum(h?.dayPct);
    return { text: fmtPct(d, true, 2), cls: d == null ? 'muted' : d >= 0 ? 'pos' : 'neg' };
  };
  const wantsSummaryCount = /\b(summary|overview|how many|count)\b/.test(ql);
  if (!wantsSummaryCount && /\b(?:gainers?|winners?)\s*(?:and|&|vs|versus)\s*losers?\b|\blosers?\s*(?:and|&|vs|versus)\s*(?:gainers?|winners?)\b/.test(ql)) {
    if (!scope.length) {
      return { text: `No stocks found in ${scopeLabel}.`, matched: true };
    }
    const n = extractCount(q, 5);
    const isToday = isIndexScope || /\b(today|daily|day)\b/.test(ql);
    const metricOf = (h) => optNum(isToday ? h.dayPct : rankPnl(h));
    const ranked = scope.filter((h) => metricOf(h) != null);
    if (!ranked.length) {
      return { text: `No ${scopeLabel} stocks have ${isToday ? 'day change' : 'P&L'} data.`, matched: true };
    }
    const gainers = [...ranked].sort((a, b) => metricOf(b) - metricOf(a)).slice(0, n);
    const losers = [...ranked].sort((a, b) => metricOf(a) - metricOf(b)).slice(0, n);
    return {
      text: `Top **${n}** gainers & losers ${isToday ? 'today' : 'overall'} (${scopeLabel}):`,
      table: {
        headers: ['Top Gainer', isToday ? 'Day %' : 'P&L', 'Top Loser', isToday ? 'Day %' : 'P&L'],
        rows: Array.from({ length: Math.max(gainers.length, losers.length) }, (_, i) => {
          const g = gainers[i];
          const l = losers[i];
          return [
            g ? { sym: g.sym, exch: g.exch, market: isUs(g) ? 'US' : 'IN' } : '-',
            g ? (isToday ? fmtDayPctCell(g) : fmtHoldingPnlCell(g, true)) : '-',
            l ? { sym: l.sym, exch: l.exch, market: isUs(l) ? 'US' : 'IN' } : '-',
            l ? (isToday ? fmtDayPctCell(l) : fmtHoldingPnlCell(l, true)) : '-',
          ];
        }),
      },
      syms: [...gainers, ...losers].map(botSymKey),
      matched: true,
    };
  }

  const n = extractCount(q, 5);
  const rankByDay = isIndexScope || /\b(today|daily|day)\b/.test(ql);
  const wantsLargest = /\b(largest|biggest|heaviest)\b/.test(ql);
  const rankSpecs = [
    // Specific metric rankings first so "Top 5 stocks by ROE" / "Best 1Y performers" aren't hijacked by generic "top ... stocks/performers"
    { re: /\b(lowest|cheapest|bottom)\b.*\bp\/?e\b/, key: (h) => { const v = parseNum(h.fundamentals?.pe); return v != null && v > 0 ? v : null; }, dir: 'asc', lbl: 'lowest P/E stocks', col: { label: 'P/E', fn: (h) => h.fundamentals?.pe ?? '-' } },
    { re: /\b(highest|most expensive|top)\b.*\bp\/?e\b/, key: (h) => parseNum(h.fundamentals?.pe), dir: 'desc', lbl: 'highest P/E stocks', col: { label: 'P/E', fn: (h) => h.fundamentals?.pe ?? '-' } },
    { re: /\b(lowest|worst|bottom)\b.*\broe\b/, key: (h) => parseNum(h.fundamentals?.roe), dir: 'asc', lbl: 'lowest ROE stocks', col: { label: 'ROE', fn: (h) => h.fundamentals?.roe ?? '-' } },
    { re: /\b(highest|best|top)\b.*\broe\b/, key: (h) => parseNum(h.fundamentals?.roe), dir: 'desc', lbl: 'highest ROE stocks', col: { label: 'ROE', fn: (h) => h.fundamentals?.roe ?? '-' } },
    { re: /\b(lowest|worst|bottom)\b.*\broce\b/, key: (h) => parseNum(h.fundamentals?.roce), dir: 'asc', lbl: 'lowest ROCE stocks', col: { label: 'ROCE', fn: (h) => h.fundamentals?.roce ?? '-' } },
    { re: /\b(highest|best|top)\b.*\broce\b/, key: (h) => parseNum(h.fundamentals?.roce), dir: 'desc', lbl: 'highest ROCE stocks', col: { label: 'ROCE', fn: (h) => h.fundamentals?.roce ?? '-' } },
    { re: /\b(lowest|worst|bottom)\b.*\b(?:div(?:idends?)?(?:\s*yield)?|yield)\b/, key: (h) => parseNum(h.fundamentals?.divYield), dir: 'asc', lbl: 'lowest dividend yield stocks', col: { label: 'Div Yield', fn: (h) => h.fundamentals?.divYield ?? '-' } },
    { re: /\b(highest|best|top)\b.*\b(?:div(?:idends?)?(?:\s*yield)?|yield)\b|^(?!.*\b(?:lowest|worst|bottom)\b).*\bdiv(?:idend)?\s*yield\b/, key: (h) => parseNum(h.fundamentals?.divYield), dir: 'desc', lbl: 'highest dividend yield stocks', col: { label: 'Div Yield', fn: (h) => h.fundamentals?.divYield ?? '-' } },
    { re: /\b(lowest|worst|bottom)\b.*\bscored?\b/, key: (h) => h.score, dir: 'asc', lbl: 'lowest-scored stocks' },
    { re: /\b(highest|best|top)\b.*\bscored?\b/, key: (h) => h.score, dir: 'desc', lbl: 'highest-scored stocks' },
    { re: /\b(lowest|worst|bottom)\b.*\brsi\b/, key: (h) => h.tech?.rsi, dir: 'asc', lbl: 'lowest RSI stocks', col: { label: 'RSI', fn: (h) => { const r = optNum(h.tech?.rsi); return r != null ? Math.round(r) : '-'; } } },
    { re: /\b(highest|top)\b.*\brsi\b/, key: (h) => h.tech?.rsi, dir: 'desc', lbl: 'highest RSI stocks', col: { label: 'RSI', fn: (h) => { const r = optNum(h.tech?.rsi); return r != null ? Math.round(r) : '-'; } } },
    { re: /\b(worst|lowest|bottom)\b.*\b1y\b/, key: (h) => h.tech?.ret1Y, dir: 'asc', lbl: 'worst 1Y return stocks', col: { label: '1Y %', fn: (h) => { const r = optNum(h.tech?.ret1Y); return { text: fmtPct(r), cls: r == null ? 'muted' : r >= 0 ? 'pos' : 'neg' }; } } },
    { re: /\b(highest|best|top)\b.*\b1y\b/, key: (h) => h.tech?.ret1Y, dir: 'desc', lbl: 'best 1Y return stocks', col: { label: '1Y %', fn: (h) => { const r = optNum(h.tech?.ret1Y); return { text: fmtPct(r), cls: r == null ? 'muted' : r >= 0 ? 'pos' : 'neg' }; } } },
    { re: /\b(volume spike|highest volume|high volume)\b/, key: (h) => h.tech?.vrat, dir: 'desc', lbl: 'highest volume-ratio stocks', col: { label: 'Vol 5D/20D', fn: (h) => `${h.tech?.vrat ?? '-'}x` } },
    { re: /\b(top|worst|biggest)\b.*\b(loser|loss|underperformer)|\b(worst|bottom)\b.*\b(performer|stock|holding|position)s?\b/, key: (h) => (rankByDay ? h.dayPct : rankPnl(h)), dir: 'asc', lbl: rankByDay ? 'losers today' : 'losers (by P&L)', col: { label: rankByDay ? 'Day %' : 'P&L', fn: (h) => (rankByDay ? fmtDayPctCell(h) : fmtHoldingPnlCell(h, true)) } },
    { re: /\b(top|best|biggest)\b.*\b(gainer|winner|performer|profit)/, key: (h) => (rankByDay ? h.dayPct : rankPnl(h)), dir: 'desc', lbl: rankByDay ? 'gainers today' : 'gainers (by P&L)', col: { label: rankByDay ? 'Day %' : 'P&L', fn: (h) => (rankByDay ? fmtDayPctCell(h) : fmtHoldingPnlCell(h, true)) } },
    { re: /^(?!.*\b(?:summary|overview|how many|count)\b).*\b(gainer|winner)s?\b/, key: (h) => (rankByDay ? h.dayPct : rankPnl(h)), dir: 'desc', lbl: rankByDay ? 'gainers today' : 'gainers', col: { label: rankByDay ? 'Day %' : 'P&L', fn: (h) => (rankByDay ? fmtDayPctCell(h) : fmtHoldingPnlCell(h, false)) } },
    { re: /^(?!.*\b(?:summary|overview|how many|count)\b).*\blosers?\b/, key: (h) => (rankByDay ? h.dayPct : rankPnl(h)), dir: 'asc', lbl: rankByDay ? 'losers today' : 'losers', col: { label: rankByDay ? 'Day %' : 'P&L', fn: (h) => (rankByDay ? fmtDayPctCell(h) : fmtHoldingPnlCell(h, false)) } },
    {
      re: /^(?!.*\b(?:lowest|worst|cheapest|bottom)\b).*\b(biggest|largest|heaviest|top)\b.*\b(holding|position|stock|weight|bet)/,
      key: (h) => (isIndexScope ? (wantsLargest ? (optNum(h.mcapCr) ?? optNum(h.mcapUsd) ?? h.score) : h.score) : rankCur(h)),
      dir: 'desc',
      lbl: isIndexScope ? (wantsLargest ? 'largest stocks' : 'top-scored stocks') : 'largest holdings',
      col: isIndexScope
        ? (wantsLargest
          ? { label: 'Mkt Cap', fn: (h) => h.fundamentals?.mcap ?? '-' }
          : { label: 'Score', fn: (h) => `${h.score ?? '-'}/100` })
        : { label: 'Value (Wt)', fn: (h) => `${resolveBotHoldingPnl(h, usCurrency, fxRate, privacyMode).fmtCur} (${(optNum(h.wt) ?? 0).toFixed(1)}%)` },
    },
  ];
  for (const sp of rankSpecs) {
    if (sp.re.test(ql)) {
      const keyed = [];
      for (const h of scope) {
        const v = optNum(sp.key(h));
        if (v !== null) keyed.push({ h, v });
      }
      keyed.sort((a, b) => (sp.dir === 'desc' ? b.v - a.v : a.v - b.v));
      const list = keyed.slice(0, n).map((x) => x.h);
      if (!list.length) {
        return { text: `No ${scopeLabel} stocks have data for **${sp.lbl}**.`, matched: true };
      }
      return {
        text: `Top **${list.length}** ${scopeLabel} **${sp.lbl}**:`,
        table: stockTable(list, usCurrency, fxRate, sp.col),
        syms: list.map(botSymKey),
        matched: true,
      };
    }
  }
  return null;
}

export function matchSectorOrSummaryQuery({ q, ql, scope, scopeLabel, isIndexScope, wantsUs, wantsIn, portfolio, usCurrency, fxRate, privacyMode = false }) {
  const sec = findMentionedSector(q, scope);
  if (sec) {
    if (isIndexScope) {
      const list = scope.filter((h) => h.sector === sec).sort((a, b) => (optNum(b.score) ?? -1) - (optNum(a.score) ?? -1));
      const scored = list.filter((h) => isNumVal(h.score));
      const avgScore = scored.length ? (scored.reduce((a, h) => a + optNum(h.score), 0) / scored.length).toFixed(1) : '-';
      const dayValid = list.filter((h) => isNumVal(h.dayPct));
      const avgDay = dayValid.length ? dayValid.reduce((a, h) => a + optNum(h.dayPct), 0) / dayValid.length : 0;
      return {
        text: `**${sec}** in **${scopeLabel}** (${list.length} stocks · Avg Score **${avgScore}** · Avg Day **${fmtPct(avgDay, true, 2)}**):`,
        table: stockTable(list.slice(0, 12), usCurrency, fxRate),
        syms: list.slice(0, 12).map(botSymKey),
        actions: [{ label: 'Open Indices & scanners', type: 'tab', tab: 'indices' }],
        matched: true,
      };
    }
    const list = scope
      .filter((h) => h.sector === sec)
      .sort((a, b) => (resolveBotHoldingPnl(b, 'INR', fxRate).cur ?? 0) - (resolveBotHoldingPnl(a, 'INR', fxRate).cur ?? 0));
    const useSecUsd = (wantsUs || (list.length > 0 && list.every(isUs))) && usCurrency === 'USD';
    let curDisp;
    let pnlDisp;
    if (useSecUsd) {
      let curUsd = 0;
      let pnlUsd = 0;
      for (const h of list) {
        const m = resolveBotHoldingPnl(h, 'USD', fxRate);
        curUsd += m.cur ?? 0;
        pnlUsd += m.pnl ?? 0;
      }
      curDisp = fmtUsd(curUsd);
      pnlDisp = fmtUsd(pnlUsd, true);
    } else {
      const cur = list.reduce((a, h) => a + (resolveBotHoldingPnl(h, 'INR', fxRate).cur ?? 0), 0);
      const pnl = list.reduce((a, h) => a + (resolveBotHoldingPnl(h, 'INR', fxRate).pnl ?? 0), 0);
      curDisp = fmtLakh(cur);
      pnlDisp = fmtLakh(pnl, true);
    }
    return {
      text: `**${sec}** (${list.length} stocks · Current **${maskMoney(curDisp, privacyMode)}** · P&L **${maskMoney(pnlDisp, privacyMode)}**):`,
      table: stockTable(list.slice(0, 12), usCurrency, fxRate),
      syms: list.slice(0, 12).map(botSymKey),
      actions: [{ label: `Open ${sec} peers`, type: 'sector', sector: sec }],
      matched: true,
    };
  }

  if (/\bsector(s)?\b/.test(ql)) {
    if (isIndexScope) {
      const map = new Map();
      for (const h of scope) {
        const k = h.sector || 'Other';
        const e = map.get(k) || { sector: k, count: 0, buys: 0, scoreSum: 0, scoreCnt: 0, daySum: 0, dayCnt: 0 };
        e.count += 1;
        if (h.signal === 'Strong Buy' || h.signal === 'Buy') e.buys += 1;
        if (isNumVal(h.score)) { e.scoreSum += optNum(h.score); e.scoreCnt += 1; }
        if (isNumVal(h.dayPct)) { e.daySum += optNum(h.dayPct); e.dayCnt += 1; }
        map.set(k, e);
      }
      const list = [...map.values()].sort((a, b) => b.count - a.count);
      return {
        text: `Sector breakdown across **${scopeLabel}** (${scope.length} stocks):`,
        table: {
          headers: ['Sector', 'Stocks', 'Buy / SB', 'Avg Score', 'Avg Day %'],
          rows: list.slice(0, 12).map((e) => {
            const avgDay = e.dayCnt > 0 ? e.daySum / e.dayCnt : 0;
            return [
              e.sector,
              String(e.count),
              String(e.buys),
              e.scoreCnt > 0 ? (e.scoreSum / e.scoreCnt).toFixed(1) : '-',
              { text: fmtPct(avgDay, true, 2), cls: avgDay >= 0 ? 'pos' : 'neg' },
            ];
          }),
        },
        actions: [{ label: 'Open Indices & scanners', type: 'tab', tab: 'indices' }],
        matched: true,
      };
    }
    const map = new Map();
    const useSecsUsd = wantsUs && usCurrency === 'USD';
    let tot = 0;
    for (const h of scope) {
      const k = h.sector || 'Other';
      const e = map.get(k) || { sector: k, count: 0, cur: 0, pnl: 0, inv: 0 };
      e.count += 1;
      if (useSecsUsd) {
        const m = resolveBotHoldingPnl(h, 'USD', fxRate);
        const hCur = m.cur ?? 0;
        e.cur += hCur;
        e.pnl += m.pnl ?? 0;
        e.inv += m.inv ?? 0;
        tot += hCur;
      } else {
        const m = resolveBotHoldingPnl(h, 'INR', fxRate);
        const hCur = m.cur ?? 0;
        e.cur += hCur;
        e.pnl += m.pnl ?? 0;
        e.inv += m.inv ?? 0;
        tot += hCur;
      }
      map.set(k, e);
    }
    if (!tot) tot = 1;
    const list = [...map.values()].sort((a, b) => (/\b(best|top performing)\b/.test(ql) ? b.pnl - a.pnl : /\bworst\b/.test(ql) ? a.pnl - b.pnl : b.cur - a.cur));
    return {
      text: `Top sectors in your ${scopeLabel}:`,
      table: {
        headers: ['Sector', 'Stocks', 'Value', 'Weight', 'P&L'],
        rows: list.slice(0, 10).map((e) => [
          e.sector,
          String(e.count),
          maskMoney(useSecsUsd ? fmtUsd(e.cur) : fmtLakh(e.cur), privacyMode),
          `${((e.cur / tot) * 100).toFixed(1)}%`,
          { text: maskMoney(useSecsUsd ? fmtUsd(e.pnl, true) : fmtLakh(e.pnl, true), privacyMode), cls: e.pnl >= 0 ? 'pos' : 'neg' },
        ]),
      },
      actions: [{ label: 'Open Sector peers', type: 'tab', tab: 'sectors' }],
      matched: true,
    };
  }

  if (/\b(summary|overview|total|net worth|value|breadth|how am i|how did i|how is|today|p&l|pnl|profit|cash|how many|count|winners? vs losers?)\b/.test(ql)) {
    if (isIndexScope) {
      const adv = scope.filter((s) => isNumVal(s.dayPct) && Number(s.dayPct) > 0.001).length;
      const dec = scope.filter((s) => isNumVal(s.dayPct) && Number(s.dayPct) < -0.001).length;
      const unch = scope.length - adv - dec;
      const sb = scope.filter((s) => s.signal === 'Strong Buy').length;
      const buy = scope.filter((s) => s.signal === 'Buy').length;
      const over = scope.filter((s) => isNumVal(s.tech?.rsi) && Number(s.tech.rsi) < 35).length;
      const scored = scope.filter((s) => isNumVal(s.score));
      const avgScore = scored.length ? (scored.reduce((a, s) => a + optNum(s.score), 0) / scored.length).toFixed(1) : '-';
      const topMovers = scope
        .filter((s) => optNum(s.dayPct) != null)
        .sort((a, b) => optNum(b.dayPct) - optNum(a.dayPct))
        .slice(0, 5);
      return {
        text: [
          `**${scopeLabel} Market Summary** (${scope.length} constituents):`,
          `• **Breadth:** ${adv} advancing · ${dec} declining · ${unch} unchanged`,
          `• **Model Signals:** ${sb} Strong Buy · ${buy} Buy · Avg Score **${avgScore}/100**`,
          `• **Technicals:** ${over} oversold (RSI < 35)`,
        ].join('\n'),
        table: topMovers.length ? stockTable(topMovers, usCurrency, fxRate) : undefined,
        syms: topMovers.map(botSymKey),
        actions: [{ label: 'Open Indices & scanners', type: 'tab', tab: 'indices' }],
        matched: true,
      };
    }
    let inv = 0;
    let cur = 0;
    let pnl = 0;
    let wins = 0;
    let losses = 0;
    for (const h of scope) {
      const m = resolveBotHoldingPnl(h, 'INR', fxRate);
      inv += m.inv ?? 0;
      cur += m.cur ?? 0;
      pnl += m.pnl ?? 0;
      if (m.pnl != null) {
        if (m.pnl >= 0) wins += 1;
        else losses += 1;
      }
    }
    const day = scope.reduce((a, h) => a + (optNum(h.dayChg) ?? 0), 0);
    const cashVal = optNum(portfolio?.cash);
    const prev = cur - day;
    const useUsd = wantsUs && usCurrency === 'USD';
    let invDisp = fmtLakh(inv);
    let curDisp = fmtLakh(cur);
    let pnlDisp = fmtLakh(pnl, true);
    let pnlPctVal = inv > 0 ? (pnl / inv) * 100 : 0;
    let dayDisp = fmtInr(day, true);
    let dayPctVal = prev > 0 ? (day / prev) * 100 : 0;
    if (useUsd) {
      let invUsd = 0;
      let curUsd = 0;
      let pnlUsd = 0;
      let dayUsd = 0;
      wins = 0;
      losses = 0;
      for (const h of scope) {
        const m = resolveBotHoldingPnl(h, 'USD', fxRate);
        const u = resolveUsPositionUsd(h, fxRate);
        invUsd += m.inv ?? 0;
        curUsd += m.cur ?? 0;
        pnlUsd += m.pnl ?? 0;
        dayUsd += u.dayChgUsd;
        if (m.pnl != null) {
          if (m.pnl >= 0) wins += 1;
          else losses += 1;
        }
      }
      const prevUsd = curUsd - dayUsd;
      invDisp = fmtUsd(invUsd);
      curDisp = fmtUsd(curUsd);
      pnlDisp = fmtUsd(pnlUsd, true);
      pnlPctVal = invUsd > 0 ? (pnlUsd / invUsd) * 100 : 0;
      dayDisp = fmtUsd(dayUsd, true);
      dayPctVal = prevUsd > 0 ? (dayUsd / prevUsd) * 100 : 0;
    }
    return {
      text: [
        `**${wantsUs ? 'US' : wantsIn ? 'India' : 'Total'} Portfolio Summary** (${scope.length} stocks · ${wins} up, ${losses} down):`,
        `• **Invested:** ${maskMoney(invDisp, privacyMode)}`,
        `• **Current Value:** **${maskMoney(curDisp, privacyMode)}**`,
        `• **Unrealized P&L:** **${maskMoney(pnlDisp, privacyMode)} (${fmtPct(pnlPctVal)})**`,
        `• **Day Change:** **${maskMoney(dayDisp, privacyMode)} (${fmtPct(dayPctVal, true, 2)})**`,
        !wantsUs && cashVal != null ? `• **Available Cash:** ${maskMoney(fmtInr(cashVal), privacyMode)}` : null,
      ].filter(Boolean).join('\n'),
      actions: [{ label: 'Open Overview', type: 'tab', tab: 'overview' }],
      matched: true,
    };
  }

  return null;
}
