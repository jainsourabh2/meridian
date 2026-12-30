import { US_EXCHANGES, csvCell, dayMoveInfo, fmtInr, fmtPct, fmtPrice, fmtQty, fmtUsd, isUsHolding as isUs, parseMetricNum, resolveUsPositionUsd, resolveUsdPrice, tierLabel } from './format.js';
import { comparableFundNum, formatStoredFund } from './indicatorFundamentals.js';
import { optNum, safePositiveFx } from './safePrimitives.js';
import { COLORS, MAX_ITEMS, RANGES, bestIndices, stockCompareKey } from './compareBasics.js';
import {
  renderComparisonPngBlob as renderComparisonPngBlobImpl,
  wrapCanvasText,
} from './compareCanvasRenderer.js';

const optFinite = (v) => optNum(v) ?? NaN;
const cleanExportStr = (v) => {
  if (v == null || typeof v === 'boolean' || typeof v === 'object' || typeof v === 'symbol') return '-';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '-';
  const s = String(v).trim();
  return !s || /^(?:null|undefined|[+-]?(?:nan|infinity)[%x]?)$/i.test(s) ? '-' : s;
};
const signTone = (v) => {
  const n = optNum(v);
  return n == null ? null : (n >= 0 ? 'pos' : 'neg');
};
const safeFx = (v) => safePositiveFx(v, 86);

function fmtExportPrice(st, usCurrency, fxRate) {
  const ltp = optFinite(st?.ltp);
  if (!Number.isFinite(ltp)) return '-';
  return isUs(st) && usCurrency === 'USD'
    ? fmtUsd(resolveUsdPrice(st.ltpUsd, ltp, fxRate))
    : fmtPrice(ltp);
}

function fmtExportVal(st, v, usCurrency, fxRate) {
  const n = optFinite(v);
  if (!Number.isFinite(n)) return '-';
  return isUs(st) && usCurrency === 'USD' ? fmtUsd(n / safeFx(fxRate)) : fmtPrice(n);
}

function fmtExportAmt(st, v, usCurrency, fxRate, sign = false) {
  const n = optFinite(v);
  if (!Number.isFinite(n)) return '-';
  return isUs(st) && usCurrency === 'USD' ? fmtUsd(n / safeFx(fxRate), sign) : fmtInr(n, sign);
}

function buildExportSections(stocks, usCurrency, fxRate, { includePosition = false, includeSummary = false, hiddenIndicators = [] } = {}) {
  const hiddenSet = new Set(Array.isArray(hiddenIndicators) ? hiddenIndicators.map((x) => String(x || '').trim()) : []);
  const secs = [
    {
      title: 'Price & model signal',
      rows: [
        { label: 'LTP', text: (st) => fmtExportPrice(st, usCurrency, fxRate) },
        {
          label: 'Day change',
          text: (st) => {
            const dm = dayMoveInfo(st, isUs(st) && usCurrency === 'USD', fxRate);
            return dm ? dm.text : '-';
          },
          best: 'high',
          get: (st) => optNum(st.dayPct),
          tone: (st) => signTone(st.dayPct),
        },
        { label: 'Signal', text: (st) => st.signal || '-' },
        {
          label: 'Total score',
          text: (st) => (Number.isFinite(optFinite(st.score)) ? `${Math.round(optFinite(st.score))}/100` : '-'),
          best: 'high',
          get: (st) => (Number.isFinite(optFinite(st.score)) ? optFinite(st.score) : null),
        },
        {
          label: 'Fundamental score',
          text: (st) => (Number.isFinite(optFinite(st.fundScore)) ? `${Math.round(optFinite(st.fundScore))}/${st.fundMax ?? 60}` : '-'),
          best: 'high',
          get: (st) => (Number.isFinite(optFinite(st.fundScore)) ? optFinite(st.fundScore) : null),
        },
        {
          label: 'Technical score',
          text: (st) => (Number.isFinite(optFinite(st.techScore)) ? `${Math.round(optFinite(st.techScore))}/${st.techMax ?? 40}` : '-'),
          best: 'high',
          get: (st) => (Number.isFinite(optFinite(st.techScore)) ? optFinite(st.techScore) : null),
        },
        { label: 'Tier', text: (st) => (st.tier ? `Tier ${st.tier}: ${tierLabel(st.tier)}` : '-') },
        { label: 'Sector', text: (st) => st.sector || '-' },
        { label: 'Market cap', text: (st) => cleanExportStr(st.fundamentals?.mcap) },
      ],
    },
  ];

  if (includePosition) {
    secs.push({
      title: 'Your position',
      rows: [
        { label: 'Quantity', text: (st) => (st.isWatchlist ? 'Watchlist' : fmtQty(st.qty)) },
        {
          label: 'Avg buy',
          text: (st) => {
            if (st.isWatchlist) return '-';
            return isUs(st) && usCurrency === 'USD'
              ? fmtUsd(resolveUsPositionUsd(st, safeFx(fxRate)).avgUsd)
              : fmtExportVal(st, st.avg, usCurrency, fxRate);
          },
        },
        {
          label: 'Invested',
          text: (st) => {
            if (st.isWatchlist) return '-';
            return isUs(st) && usCurrency === 'USD'
              ? fmtUsd(resolveUsPositionUsd(st, safeFx(fxRate)).invUsd)
              : fmtExportAmt(st, st.inv, usCurrency, fxRate);
          },
        },
        {
          label: 'Current value',
          text: (st) => {
            if (st.isWatchlist) return '-';
            return isUs(st) && usCurrency === 'USD'
              ? fmtUsd(resolveUsPositionUsd(st, safeFx(fxRate)).curUsd)
              : fmtExportAmt(st, st.cur, usCurrency, fxRate);
          },
        },
        { label: 'Portfolio weight', text: (st) => (st.isWatchlist ? '-' : `${(Number.isFinite(optFinite(st.wt)) ? optFinite(st.wt) : 0).toFixed(2)}%`) },
        {
          label: 'Unrealized P&L',
          text: (st) => {
            if (st.isWatchlist) return '-';
            if (isUs(st) && usCurrency === 'USD') {
              const u = resolveUsPositionUsd(st, safeFx(fxRate));
              return `${fmtUsd(u.pnlUsd, true)} (${fmtPct(u.pnlPctUsd)})`;
            }
            return `${fmtExportAmt(st, st.pnl, usCurrency, fxRate, true)} (${fmtPct(st.pnlPct)})`;
          },
          best: 'high',
          get: (st) => {
            if (st.isWatchlist) return null;
            return isUs(st) && usCurrency === 'USD' ? resolveUsPositionUsd(st, safeFx(fxRate)).pnlPctUsd : st.pnlPct;
          },
          tone: (st) => {
            if (st.isWatchlist) return null;
            const p = isUs(st) && usCurrency === 'USD' ? resolveUsPositionUsd(st, safeFx(fxRate)).pnlUsd : st.pnl;
            return signTone(p);
          },
        },
        {
          label: 'Day P&L',
          text: (st) => (st.isWatchlist || optNum(st.dayChg) == null ? '-' : fmtExportAmt(st, st.dayChg, usCurrency, fxRate, true)),
          tone: (st) => (st.isWatchlist ? null : signTone(st.dayChg)),
        },
      ],
    });
  }

  const fundRows = [
    { id: 'pe', label: 'P/E ratio', text: (st) => formatStoredFund('pe', st), get: (st) => comparableFundNum(st.fundamentals, 'pe'), best: 'low_pos' },
    { id: 'pb', label: 'P/B ratio', text: (st) => formatStoredFund('pb', st), get: (st) => comparableFundNum(st.fundamentals, 'pb'), best: 'low_pos' },
    { id: 'roe', label: 'ROE', text: (st) => formatStoredFund('roe', st), get: (st) => comparableFundNum(st.fundamentals, 'roe'), best: 'high' },
    { id: 'roce', label: 'ROCE', text: (st) => formatStoredFund('roce', st), get: (st) => comparableFundNum(st.fundamentals, 'roce'), best: 'high' },
    { id: 'de', label: 'Debt / Equity', text: (st) => formatStoredFund('de', st), get: (st) => comparableFundNum(st.fundamentals, 'de'), best: 'low_nonneg' },
    { id: 'divYield', label: 'Dividend yield', text: (st) => formatStoredFund('divYield', st), get: (st) => comparableFundNum(st.fundamentals, 'divYield'), best: 'high' },
    { id: 'opm', label: 'OPM', text: (st) => formatStoredFund('opm', st), get: (st) => comparableFundNum(st.fundamentals, 'opm'), best: 'high' },
    { id: 'promoter', label: 'Promoter holding', text: (st) => formatStoredFund('promoter', st), get: (st) => comparableFundNum(st.fundamentals, 'promoter'), best: 'high' },
    { id: 'revGrowth', label: 'Revenue growth', text: (st) => formatStoredFund('revGrowth', st), get: (st) => comparableFundNum(st.fundamentals, 'revGrowth'), best: 'high' },
    { id: 'patGrowth', label: 'PAT growth', text: (st) => formatStoredFund('patGrowth', st), get: (st) => comparableFundNum(st.fundamentals, 'patGrowth'), best: 'high' },
  ].filter((r) => !hiddenSet.has(r.id));

  if (fundRows.length) {
    secs.push({
      title: `Fundamentals (${fundRows.length} indicators)`,
      rows: fundRows,
    });
  }

  secs.push(
    {
      title: 'Technicals & key levels',
      rows: [
        { label: 'Trend', text: (st) => st.tech?.trend || '-' },
        { id: 'rsi', label: 'RSI (14)', text: (st) => (Number.isFinite(optFinite(st.tech?.rsi)) ? String(Math.round(optFinite(st.tech.rsi))) : '-') },
        {
          id: 'supertrend',
          label: 'SuperTrend',
          text: (st) => st.tech?.stDir || '-',
          tone: (st) => (st.tech?.stDir === 'Bullish' ? 'pos' : st.tech?.stDir === 'Bearish' ? 'neg' : null),
        },
        {
          id: 'macd',
          label: 'MACD Hist',
          text: (st) => {
            const mh = optFinite(st.tech?.macdHist);
            if (!Number.isFinite(mh)) return '-';
            const scaled = isUs(st) && usCurrency === 'USD' ? mh / safeFx(fxRate) : mh;
            const rounded = Number(scaled.toFixed(2));
            return `${rounded >= 0 ? '+' : ''}${rounded.toFixed(2)}`;
          },
          tone: (st) => {
            const mh = optFinite(st.tech?.macdHist);
            return Number.isFinite(mh) ? (mh >= 0 ? 'pos' : 'neg') : null;
          },
        },
        { id: 'adx', label: 'ADX (14)', text: (st) => (Number.isFinite(optFinite(st.tech?.adx)) ? String(Math.round(optFinite(st.tech.adx))) : '-') },
        {
          label: '1M return',
          text: (st) => (optNum(st.tech?.ret1M) != null ? fmtPct(optNum(st.tech.ret1M)) : '-'),
          get: (st) => optNum(st.tech?.ret1M),
          best: 'high',
          tone: (st) => signTone(st.tech?.ret1M),
        },
        {
          label: '3M return',
          text: (st) => (optNum(st.tech?.ret3M) != null ? fmtPct(optNum(st.tech.ret3M)) : '-'),
          get: (st) => optNum(st.tech?.ret3M),
          best: 'high',
          tone: (st) => signTone(st.tech?.ret3M),
        },
        {
          label: '6M return',
          text: (st) => (optNum(st.tech?.ret6M) != null ? fmtPct(optNum(st.tech.ret6M)) : '-'),
          get: (st) => optNum(st.tech?.ret6M),
          best: 'high',
          tone: (st) => signTone(st.tech?.ret6M),
        },
        {
          label: '1Y return',
          text: (st) => (optNum(st.tech?.ret1Y) != null ? fmtPct(optNum(st.tech.ret1Y)) : '-'),
          get: (st) => optNum(st.tech?.ret1Y),
          best: 'high',
          tone: (st) => signTone(st.tech?.ret1Y),
        },
        { label: '52W High / From hi', text: (st) => (st.tech?.hi52 != null ? `${fmtExportVal(st, st.tech.hi52, usCurrency, fxRate)} (${fmtPct(st.tech.fromHi)})` : '-') },
        { label: '52W Low / From lo', text: (st) => (st.tech?.lo52 != null ? `${fmtExportVal(st, st.tech.lo52, usCurrency, fxRate)} (${fmtPct(st.tech.fromLo)})` : '-') },
        { label: 'Support (S1 / S2)', text: (st) => (st.tech?.s1 != null ? `${fmtExportVal(st, st.tech.s1, usCurrency, fxRate)} / ${fmtExportVal(st, st.tech.s2, usCurrency, fxRate)}` : '-') },
        { label: 'Resistance (R1 / R2)', text: (st) => (st.tech?.r1 != null ? `${fmtExportVal(st, st.tech.r1, usCurrency, fxRate)} / ${fmtExportVal(st, st.tech.r2, usCurrency, fxRate)}` : '-') },
        {
          label: 'Stop-loss',
          text: (st) => (st.tech?.sl != null ? fmtExportVal(st, st.tech.sl, usCurrency, fxRate) : '-'),
          tone: (st) => (st.tech?.sl != null ? 'neg' : null),
        },
      ].filter((r) => !r.id || !hiddenSet.has(r.id)),
    }
  );

  if (includeSummary) {
    secs.push({
      title: 'Qualitative summary',
      isProse: true,
      rows: [
        { label: 'Overview', text: (st) => st.fundamentals?.summary || '-', isProse: true },
        { label: 'Bull case', text: (st) => st.fundamentals?.bull || '-', isProse: true, tone: () => 'pos' },
        { label: 'Bear case', text: (st) => st.fundamentals?.bear || '-', isProse: true, tone: () => 'neg' },
      ],
    });
  }

  return secs.map((sec) => ({
    ...sec,
    rows: sec.rows.map((row) => ({
      ...row,
      values: stocks.map((st) => String(row.text(st) ?? '-').replace(/\s+/g, ' ').trim() || '-'),
      winners: row.best && row.get ? bestIndices(stocks, row.get, row.best) : new Set(),
      tones: stocks.map((st) => (row.tone ? row.tone(st) : null)),
    })),
  }));
}

function normAsciiMinus(str) {
  return String(str ?? '').replace(/−/g, '-');
}

function stockSymLabel(s) {
  return typeof s?.sym === 'string' && s.sym.trim() ? s.sym.trim() : '-';
}

function stockHeaderLabel(s) {
  const sym = stockSymLabel(s);
  const exch = typeof s?.exch === 'string' && s.exch.trim() ? s.exch.trim() : (isUs(s) ? 'US' : 'NSE');
  return `${sym} (${exch})`;
}

function buildCompactCaption(stocks, range = '6M', usCurrency, fxRate) {
  const safeRange = typeof range === 'string' && range.trim() ? range.trim() : '6M';
  const title = stocks.map(stockSymLabel).join(' vs ');
  const retKey = safeRange === '1M' ? 'ret1M' : safeRange === '3M' ? 'ret3M' : safeRange === '6M' ? 'ret6M' : 'ret1Y';
  const parts = stocks.map((s) => {
    const r = optFinite(s?.tech?.[retKey]);
    const rr = Number.isFinite(r) ? (Math.round(r * 10) / 10 || 0) : NaN;
    const rTxt = Number.isFinite(rr) ? ` | ${safeRange} ${rr >= 0 ? '+' : ''}${rr.toFixed(1)}%` : '';
    const sNum = optFinite(s?.score);
    return `$${stockSymLabel(s)} ${normAsciiMinus(fmtExportPrice(s, usCurrency, fxRate))} (${s?.signal || 'N/A'}${Number.isFinite(sNum) ? ` ${Math.round(sNum)}/100` : ''}${rTxt})`;
  });
  const text = `Stock comparison (${title}):\n${parts.join('\n')}\nVia Meridian`;
  return text.length > 275 ? `${text.slice(0, 272)}...` : text;
}

function buildAlignedTable(stocks, exportSections, range = '6M', includePosition = false) {
  const safeRange = typeof range === 'string' && range.trim() ? range.trim() : '6M';
  const title = stocks.map(stockSymLabel).join(' vs ');
  const dateStr = new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  const metricSecs = exportSections.filter((s) => !s.isProse);
  const proseSecs = exportSections.filter((s) => s.isProse);

  const headers = ['Metric', ...stocks.map(stockHeaderLabel)];
  const widths = headers.map((h) => h.length);
  const MAX_COL = 26;
  const clip = (v) => {
    const s = normAsciiMinus(v);
    return s.length > MAX_COL ? `${s.slice(0, MAX_COL - 1)}…` : s;
  };

  for (const sec of metricSecs) {
    for (const row of sec.rows) {
      widths[0] = Math.min(22, Math.max(widths[0], row.label.length));
      row.values.forEach((v, i) => {
        widths[i + 1] = Math.min(MAX_COL, Math.max(widths[i + 1], clip(v).length));
      });
    }
  }

  const fmtRow = (cells) => cells.map((c, i) => clip(c).padEnd(widths[i], ' ')).join(' | ');
  const sep = widths.map((w) => '-'.repeat(w)).join('-+-');
  const tableLines = [fmtRow(headers), sep];

  for (const sec of metricSecs) {
    tableLines.push(`[${sec.title.toUpperCase()}]`);
    for (const row of sec.rows) {
      tableLines.push(fmtRow([row.label, ...row.values]));
    }
    tableLines.push(sep);
  }
  tableLines.pop();

  const out = [
    `Stock Comparison: ${title} (${dateStr} · ${safeRange})`,
    '```',
    ...tableLines,
    '```',
  ];

  if (proseSecs.length) {
    out.push('');
    for (const sec of proseSecs) {
      out.push(`${sec.title}:`);
      for (const row of sec.rows) {
        out.push(`* ${row.label}`);
        stocks.forEach((s, i) => {
          out.push(`  - ${stockSymLabel(s)}: ${normAsciiMinus(row.values[i])}`);
        });
      }
    }
  }

  const privacy = includePosition ? 'Includes user position details' : 'Personal position sizes excluded';
  out.push('', `Generated with Meridian · Analytics only, not investment advice · ${privacy}`);
  return out.join('\n');
}

function buildMarkdownTable(stocks, exportSections, range = '6M', includePosition = false) {
  const safeRange = typeof range === 'string' && range.trim() ? range.trim() : '6M';
  const title = stocks.map(stockSymLabel).join(' vs ');
  const dateStr = new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  const esc = (v) => normAsciiMinus(v).replace(/\|/g, '\\|');
  const emptyCols = stocks.map(() => '').join(' | ');

  const lines = [
    `### Stock Comparison: ${title} (${dateStr} · ${safeRange})`,
    '',
    `| Metric | ${stocks.map(stockHeaderLabel).join(' | ')} |`,
    `| --- | ${stocks.map(() => '---:').join(' | ')} |`,
  ];

  for (const sec of exportSections) {
    lines.push(`| **${sec.title}** | ${emptyCols} |`);
    for (const row of sec.rows) {
      lines.push(`| ${esc(row.label)} | ${row.values.map(esc).join(' | ')} |`);
    }
  }

  const privacy = includePosition ? 'Includes user position details' : 'Personal position sizes excluded';
  lines.push('', `*Generated with Meridian · Analytics only, not investment advice · ${privacy}*`);
  return lines.join('\n');
}

function buildCsv(stocks, exportSections) {
  const q = (v) => csvCell(normAsciiMinus(v), { quoteAll: false, allowSignedNumber: true });
  const lines = [['Section', 'Metric', ...stocks.map(stockHeaderLabel)].map(q).join(',')];
  for (const sec of exportSections) {
    for (const row of sec.rows) {
      lines.push([sec.title, row.label, ...row.values].map(q).join(','));
    }
  }
  return lines.join('\n');
}

function renderComparisonPngBlob(opts) {
  return renderComparisonPngBlobImpl(opts, { buildExportSections, COLORS, RANGES });
}

export {
  COLORS,
  MAX_ITEMS,
  US_EXCHANGES,
  isUs,
  stockCompareKey,
  RANGES,
  parseMetricNum,
  bestIndices,
  fmtExportPrice,
  fmtExportVal,
  fmtExportAmt,
  buildExportSections,
  normAsciiMinus,
  buildCompactCaption,
  buildAlignedTable,
  buildMarkdownTable,
  buildCsv,
  wrapCanvasText,
  renderComparisonPngBlob,
};
