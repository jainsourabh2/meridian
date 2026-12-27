import { optNum } from './safePrimitives.js';

function fmtSigned(val, decimals = 2, suffix = '%') {
  const n = optNum(val);
  if (n == null) return 'N/A';
  const factor = 10 ** decimals;
  const r = Math.round(n * factor) / factor;
  const safe = r === 0 ? 0 : r;
  const sign = safe > 0 ? '+' : '';
  return `${sign}${safe.toFixed(decimals)}${suffix}`;
}

function fmtKeyTape(instruments = []) {
  const bySym = new Map((Array.isArray(instruments) ? instruments : []).filter((it) => it && typeof it === 'object' && it.sym).map((it) => [it.sym, it]));
  const pick = (sym, label, opts = {}) => {
    const it = bySym.get(sym);
    if (!it || optNum(it.price) == null) return null;
    if (opts.showPriceOnly) {
      const unit = opts.unit ?? it.unit ?? '';
      return `${label} ${unit}${Number(it.price).toFixed(opts.dec ?? 2)}`;
    }
    const pct = optNum(it.changePct);
    return pct != null ? `${label} ${fmtSigned(pct, 1)}` : null;
  };

  const row1 = [
    pick('ES=F', 'S&P Fut') || pick('^GSPC', 'S&P 500'),
    pick('NQ=F', 'Nasdaq Fut') || pick('^IXIC', 'Nasdaq'),
    pick('INDA', 'India ETF'),
  ].filter(Boolean);

  const row2 = [
    pick('^N225', 'Nikkei'),
    pick('^HSI', 'Hang Seng'),
    pick('BZ=F', 'Brent'),
  ].filter(Boolean);

  const row3 = [
    pick('INR=X', 'USD/INR', { showPriceOnly: true, unit: '₹', dec: 2 }),
    pick('^TNX', 'US 10Y', { showPriceOnly: true, unit: '', dec: 2 }),
    pick('^VIX', 'VIX', { showPriceOnly: true, unit: '', dec: 1 }),
  ].filter(Boolean);

  return [row1, row2, row3].filter((r) => r.length > 0).map((r) => `• ${r.join(' | ')}`);
}

/**
 * Builds a concise WhatsApp-formatted Morning Global Cues brief tailored to the user's portfolio.
 * Shared between the Node 08:15 IST scheduler and the browser WhatsApp quick-share button.
 */
export function buildMorningGlobalCuesAlertText(impact, { day = '', slot = '08:15', fxRate = null } = {}) {
  if (!impact || typeof impact !== 'object') {
    return '*Meridian Morning Global Cues*\nGlobal market data is currently unavailable. Open Meridian to refresh.';
  }
  const safeDay = String(day || impact.schedule?.istDate || '').trim();
  const rawScore = optNum(impact.compositeScore) ?? 0;
  const score = Math.round(rawScore * 10) / 10 || 0;
  const verdictLabel = impact.verdict?.label || 'Mixed / Neutral';
  const conf = impact.confidence || 'Medium';
  const np = impact.niftyProjection || {};
  const gapPct = optNum(np.estGapPct);
  const gapPts = optNum(np.estGapPts);
  const ptsTxt = gapPts != null ? ` (~${gapPts > 0 ? '+' : ''}${Math.round(gapPts)} pts)` : '';
  const estOpen = optNum(np.estOpen) ?? (optNum(np.prevClose) != null && gapPts != null ? optNum(np.prevClose) + gapPts : null);
  const openTxt = estOpen != null ? ` · Est. ${Math.round(estOpen).toLocaleString('en-IN')}` : '';

  const lines = [
    `*Meridian Morning Global Cues*${safeDay ? ` (${safeDay} · ${slot} IST)` : ''}`,
    `*India Open Outlook:* ${verdictLabel}`,
    `*Composite Score:* ${score > 0 ? '+' : ''}${score.toFixed(1)}/100 (${conf} confidence)`,
    `*Est. Nifty 50 Gap:* ${gapPct != null ? `${fmtSigned(gapPct, 2)}${ptsTxt}${openTxt}` : 'N/A'}`,
  ];

  const tapeLines = fmtKeyTape(impact.instruments);
  if (tapeLines.length) {
    lines.push('', '*Global Benchmarks:*', ...tapeLines);
  } else if (optNum(fxRate) != null && optNum(fxRate) > 0) {
    lines.push('', `*USD/INR:* ₹${Number(fxRate).toFixed(2)}`);
  }

  const sectors = Array.isArray(impact.sectorImpacts) ? impact.sectorImpacts.filter((s) => s && typeof s === 'object') : [];
  if (sectors.length) {
    const pos = sectors
      .filter((s) => (optNum(s.score) ?? 0) >= 8)
      .sort((a, b) => (optNum(b.score) ?? 0) - (optNum(a.score) ?? 0))
      .slice(0, 3);
    const neg = sectors
      .filter((s) => (optNum(s.score) ?? 0) <= -8)
      .sort((a, b) => (optNum(a.score) ?? 0) - (optNum(b.score) ?? 0))
      .slice(0, 2);
    const parts = [];
    if (pos.length) parts.push(`Tailwind: ${pos.map((s) => `${s.sector} (${s.score > 0 ? '+' : ''}${Math.round(s.score)})`).join(', ')}`);
    if (neg.length) parts.push(`Headwind: ${neg.map((s) => `${s.sector} (${Math.round(s.score)})`).join(', ')}`);
    if (parts.length) lines.push('', `*Sector Bias:* ${parts.join(' · ')}`);
  }

  const bull = Array.isArray(impact.bullishDrivers) ? impact.bullishDrivers.filter((d) => d && typeof d === 'object').slice(0, 2) : [];
  const risk = Array.isArray(impact.riskFactors) ? impact.riskFactors.filter((d) => d && typeof d === 'object').slice(0, 2) : [];
  if (bull.length) lines.push(`*Positives:* ${bull.map((d) => `${d.name} (${fmtSigned(d.changePct, 1)})`).join(', ')}`);
  if (risk.length) lines.push(`*Risks:* ${risk.map((d) => `${d.name} (${fmtSigned(d.changePct, 1)})`).join(', ')}`);

  const pi = impact.portfolioImpact;
  if (pi && pi.indianHoldingsCount > 0) {
    const skew = optNum(pi.weightedOpeningSkewPct);
    const twPct = optNum(pi.tailwindWeightPct);
    const hwPct = optNum(pi.headwindWeightPct);
    const rawWatch = Array.isArray(pi.topExposed) && pi.topExposed.length
      ? pi.topExposed
      : [
          ...(Array.isArray(pi.tailwindHoldings) ? pi.tailwindHoldings.slice(0, 2) : []),
          ...(Array.isArray(pi.headwindHoldings) ? pi.headwindHoldings.slice(0, 1) : []),
        ];
    const watch = rawWatch.slice(0, 3).map((x) => x?.sym).filter(Boolean);
    const watchPart = watch.length ? ` · Watch: ${watch.join(', ')}` : '';
    const biasPart = skew != null
      ? `${fmtSigned(skew, 2)} est. open skew`
      : (twPct != null || hwPct != null
        ? `${Math.round(twPct ?? 0)}% tailwind / ${Math.round(hwPct ?? 0)}% headwind`
        : 'Ready');
    lines.push(`*Your Portfolio:* ${biasPart} (${pi.indianHoldingsCount} IN stocks${watchPart})`);
  }

  lines.push('', '_Meridian Pre-Open Cue · Analytics only, not investment advice._');
  return lines.join('\n').slice(0, 1750);
}
