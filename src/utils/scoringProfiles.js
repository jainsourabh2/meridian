// Custom 100-Point Scoring Profiles & Shared Table Sorting Helpers.
// Zero external dependencies — shared across browser, Node DB sanitization, and evals.

import { isUsHolding } from './format.js';
import { isLenderFinancial, readTypedMetric } from './indicatorFundamentals.js';
import { clamp, finiteOr, round1 } from './planningMath.js';
import { optNum } from './safePrimitives.js';

export const SCORING_PILLARS = [
  { key: 'valuation', label: 'Valuation & Income', group: 'fund', defaultWt: 20, desc: 'P/E, P/B, Earnings Yield & Dividend Income' },
  { key: 'profitability', label: 'Profitability', group: 'fund', defaultWt: 20, desc: 'ROE, ROCE, Operating & Net Margins' },
  { key: 'growth', label: 'Growth', group: 'fund', defaultWt: 10, desc: 'Revenue & PAT / EPS Growth' },
  { key: 'balanceSheet', label: 'Balance Sheet', group: 'fund', defaultWt: 10, desc: 'Debt/Equity & Governance Alignment' },
  { key: 'trend', label: 'Price Trend', group: 'tech', defaultWt: 16, desc: 'SMA 20/50/200, Golden Cross, Supertrend & Ichimoku' },
  { key: 'momentum', label: 'Momentum & Returns', group: 'tech', defaultWt: 24, desc: 'RSI, MACD, 3M/1Y Return & Distance from 52W High' },
];

export const SCORING_PRESETS = {
  balanced: {
    id: 'balanced',
    label: 'Meridian Balanced (60/40)',
    desc: 'Default 60% Fundamental / 40% Technical model',
    weights: { valuation: 20, profitability: 20, growth: 10, balanceSheet: 10, trend: 16, momentum: 24 },
  },
  garp: {
    id: 'garp',
    label: 'GARP Compounder',
    desc: 'High ROE + sustained earnings growth at reasonable P/E',
    weights: { valuation: 15, profitability: 25, growth: 30, balanceSheet: 10, trend: 12, momentum: 8 },
  },
  deep_value: {
    id: 'deep_value',
    label: 'Deep Value',
    desc: 'Low P/E & P/B with clean balance sheet and margin of safety',
    weights: { valuation: 35, profitability: 20, growth: 10, balanceSheet: 20, trend: 8, momentum: 7 },
  },
  momentum: {
    id: 'momentum',
    label: 'Momentum Leader',
    desc: 'Strong uptrend, relative strength & breakout velocity',
    weights: { valuation: 5, profitability: 10, growth: 15, balanceSheet: 5, trend: 35, momentum: 30 },
  },
  dividend: {
    id: 'dividend',
    label: 'Quality & Dividend',
    desc: 'Cash-generative, low-debt franchises with yield & stability',
    weights: { valuation: 25, profitability: 25, growth: 10, balanceSheet: 25, trend: 10, momentum: 5 },
  },
};

export function normalizeScoringWeights(rawWeights) {
  const src = rawWeights && typeof rawWeights === 'object' ? rawWeights : SCORING_PRESETS.balanced.weights;
  const cleaned = {};
  let sum = 0;
  for (const p of SCORING_PILLARS) {
    const v = finiteOr(src[p.key], p.defaultWt);
    const safe = clamp(v, 0, 100);
    cleaned[p.key] = safe;
    sum += safe;
  }
  if (!(sum > 0)) return { ...SCORING_PRESETS.balanced.weights };
  const norm = {};
  let running = 0;
  let maxKey = null;
  let maxVal = -1;
  for (const p of SCORING_PILLARS) {
    if (cleaned[p.key] <= 0) {
      norm[p.key] = 0;
    } else {
      const w = round1((cleaned[p.key] / sum) * 100);
      norm[p.key] = w;
      running = round1(running + w);
      if (w > maxVal) {
        maxVal = w;
        maxKey = p.key;
      }
    }
  }
  if (maxKey != null && running !== 100) {
    norm[maxKey] = Math.max(0, round1(norm[maxKey] + (100 - running)));
  }
  return norm;
}

export function resolveScoringProfile(profile) {
  if (!profile || typeof profile !== 'object') {
    return { preset: 'balanced', weights: { ...SCORING_PRESETS.balanced.weights }, isDefault: true };
  }
  const presetId = typeof profile.preset === 'string' && Object.hasOwn(SCORING_PRESETS, profile.preset)
    ? profile.preset
    : (profile.preset === 'custom' ? 'custom' : 'balanced');
  const rawW = presetId === 'custom'
    ? profile.weights
    : SCORING_PRESETS[presetId].weights;
  const weights = normalizeScoringWeights(rawW);
  const isDefault = SCORING_PILLARS.every((p) => Math.abs(weights[p.key] - SCORING_PRESETS.balanced.weights[p.key]) < 0.05);
  return { preset: isDefault ? 'balanced' : presetId, weights, isDefault };
}

export function signalFromScore(score) {
  if (score >= 74) return 'Strong Buy';
  if (score >= 60) return 'Buy';
  if (score >= 46) return 'Hold';
  if (score >= 32) return 'Sell';
  return 'Strong Sell';
}

export function scoreStockWithProfile(stock, profile) {
  const resolved = resolveScoringProfile(profile);
  const baseScore = finiteOr(stock?.score, NaN);
  const baseFund = finiteOr(stock?.fundScore, NaN);
  const baseTech = finiteOr(stock?.techScore, NaN);
  if (resolved.isDefault && Number.isFinite(baseScore)) {
    return {
      score: Math.round(baseScore),
      signal: stock.signal || signalFromScore(baseScore),
      fundScore: Number.isFinite(baseFund) ? Math.round(baseFund) : null,
      techScore: Number.isFinite(baseTech) ? Math.round(baseTech) : null,
      fundMax: 60,
      techMax: 40,
      delta: 0,
    };
  }

  const isUs = isUsHolding(stock);
  const symU = String(stock?.sym || '').trim().toUpperCase().replace(isUs ? /\.US$/i : /\.(?:IN|NS|BO)$/i, '');
  const isEtf = stock?.tier === 'D' || /^etf$/i.test(String(stock?.fundamentals?.pe || '').trim());

  const f = stock?.fundamentals || {};
  const t = stock?.tech || {};
  const sb = stock?.scoreBreakdown || {};
  const sbFund = sb?.fundamental && typeof sb.fundamental === 'object' ? sb.fundamental : null;
  const sbTech = sb?.technical && typeof sb.technical === 'object' ? sb.technical : null;

  const peM = readTypedMetric(f, 'pe');
  const pbM = readTypedMetric(f, 'pb');
  const pe = peM.status === 'ok' ? peM.val : null;
  const pb = pbM.status === 'ok' ? pbM.val : null;
  const divY = readTypedMetric(f, 'divYield').val;
  const roeM = readTypedMetric(f, 'roe');
  const roe = roeM.status === 'distorted' ? null : roeM.val;
  const roceM = readTypedMetric(f, 'roce');
  const roce = roceM.status === 'bank' || roceM.status === 'distorted' ? null : roceM.val;
  const opm = readTypedMetric(f, 'opm').val;
  const revG = readTypedMetric(f, 'revGrowth').val;
  const patM = readTypedMetric(f, 'patGrowth');
  const patG = patM.status === 'distorted' || patM.status === 'loss' || peM.status === 'distorted' ? null : patM.val;
  const deM = readTypedMetric(f, 'de');
  const de = deM.val;

  const valParts = [];
  if (pe != null && pe > 0) valParts.push(clamp(100 - ((pe - 10) / 40) * 85, 10, 100));
  if (pb != null && pb > 0) valParts.push(clamp(100 - ((pb - 1) / 9) * 85, 10, 100));
  if (divY != null && divY >= 0) valParts.push(clamp(30 + divY * 18, 30, 95));
  const rawSbVal = finiteOr(sbFund?.valuation ?? sb.valuation, NaN);
  const rawSbInc = finiteOr(sbFund?.income ?? sb.income, NaN);
  const incPct = Number.isFinite(rawSbInc) && rawSbInc >= 0
    ? clamp((rawSbInc / 5) * 100, 0, 100)
    : (divY != null && divY >= 0 ? clamp(divY * 22, 0, 100) : 0);
  let pVal;
  if (isEtf) {
    pVal = 50;
  } else if (Number.isFinite(rawSbVal) && rawSbVal >= 0) {
    const valPct = clamp((rawSbVal / 15) * 100, 0, 100);
    pVal = resolved.preset === 'dividend'
      ? (valPct * 0.45 + incPct * 0.55)
      : (Number.isFinite(rawSbInc) && rawSbInc >= 0 ? clamp(((rawSbVal + rawSbInc) / 20) * 100, 0, 100) : valPct);
  } else {
    pVal = valParts.length ? valParts.reduce((a, b) => a + b, 0) / valParts.length : 50;
  }

  const isFin = isLenderFinancial(stock);
  const profParts = [];
  if (roe != null) profParts.push(clamp(20 + roe * 2.8, 5, 100));
  if (!isFin && roce != null) profParts.push(clamp(20 + roce * 2.5, 5, 100));
  if (!isFin && opm != null) profParts.push(clamp(20 + opm * 2.2, 5, 100));
  const rawSbProf = finiteOr(sbFund?.profitability ?? sb.profitability, NaN);
  const pProf = isEtf
    ? 50
    : (Number.isFinite(rawSbProf) && rawSbProf >= 0
      ? clamp((rawSbProf / 20) * 100, 0, 100)
      : (profParts.length ? profParts.reduce((a, b) => a + b, 0) / profParts.length : 50));

  const isNegPe = peM.status === 'loss';
  const grParts = [];
  if (revG != null) grParts.push(clamp(40 + revG * 2.4, 5, 100));
  if (patG != null && !(isNegPe && patG > 0) && patM.status !== 'loss') grParts.push(clamp(40 + patG * 2.0, 5, 100));
  const hasNestedGrowth = sbFund && Number.isFinite(finiteOr(sbFund.growth, NaN)) && finiteOr(sbFund.growth, -1) >= 0;
  const rawSbGrowth = hasNestedGrowth ? finiteOr(sbFund.growth, NaN) : finiteOr(sb.growth, NaN);
  const growthDenom = hasNestedGrowth ? 10 : 15;
  const pGrowth = isEtf
    ? 50
    : (Number.isFinite(rawSbGrowth) && rawSbGrowth >= 0
      ? clamp((rawSbGrowth / growthDenom) * 100, 0, 100)
      : (grParts.length ? grParts.reduce((a, b) => a + b, 0) / grParts.length : 50));

  const rawSbBs = finiteOr(sbFund?.balanceSheet ?? sb.balanceSheet, NaN);
  const isNegNw = deM.status === 'negative' || pbM.status === 'negative' || (de != null && de < 0) || (pb != null && pb <= 0);
  const pBs = isEtf
    ? 50
    : (Number.isFinite(rawSbBs) && rawSbBs >= 0
      ? clamp((rawSbBs / 10) * 100, 0, 100)
      : (isNegNw ? 0 : (isFin ? 65 : (de != null && de >= 0 ? clamp(95 - de * 38, 10, 95) : 60))));

  const ltp = finiteOr(stock?.ltp, 0);
  const s50 = finiteOr(t.s50 ?? stock?.s50, 0);
  const s200 = finiteOr(t.s200 ?? stock?.s200, 0);
  const stDir = t.stDir ?? stock?.stDir;
  const cross = t.cross ?? stock?.cross;
  const trendParts = [];
  if (ltp > 0 && s200 > 0) trendParts.push(ltp >= s200 ? 80 : 25);
  if (ltp > 0 && s50 > 0) trendParts.push(ltp >= s50 ? 78 : 28);
  if (stDir === 'Bullish') trendParts.push(85);
  else if (stDir === 'Bearish') trendParts.push(20);
  if (cross === 'Golden') trendParts.push(90);
  else if (cross === 'Death') trendParts.push(15);
  const rawSbTrend = finiteOr(sbTech?.trend, NaN);
  const pTrend = Number.isFinite(rawSbTrend) && rawSbTrend >= 0
    ? clamp((rawSbTrend / 16) * 100, 0, 100)
    : (trendParts.length
      ? trendParts.reduce((a, b) => a + b, 0) / trendParts.length
      : (Number.isFinite(baseTech) ? clamp((baseTech / 40) * 100, 0, 100) : 50));

  const ret1Y = finiteOr(t.ret1Y ?? stock?.ret1Y, NaN);
  const rsiVal = finiteOr(t.rsi ?? stock?.rsi, NaN);
  const macdHVal = finiteOr(t.macdH ?? t.macdHist ?? stock?.macdH, NaN);
  const momParts = [];
  if (Number.isFinite(ret1Y)) momParts.push(clamp(50 + ret1Y * 0.9, 5, 100));
  if (Number.isFinite(rsiVal)) {
    momParts.push(rsiVal >= 45 && rsiVal <= 70 ? 80 : rsiVal > 70 ? 60 : rsiVal >= 35 ? 45 : 28);
  }
  if (Number.isFinite(macdHVal)) momParts.push(macdHVal >= 0 ? 75 : 30);
  const rawSbMom = finiteOr(sbTech?.momentum, NaN);
  const rawSbMacd = finiteOr(sbTech?.macd, NaN);
  const rawSbRet = finiteOr(sbTech?.returns, NaN);
  const pMom = Number.isFinite(rawSbMom) && rawSbMom >= 0 && Number.isFinite(rawSbMacd) && rawSbMacd >= 0
    ? (Number.isFinite(rawSbRet) && rawSbRet >= 0
      ? clamp(((rawSbMom + rawSbMacd + rawSbRet) / 24) * 100, 0, 100)
      : clamp(((rawSbMom + rawSbMacd) / 16) * 100, 0, 100))
    : (momParts.length
      ? momParts.reduce((a, b) => a + b, 0) / momParts.length
      : (Number.isFinite(baseTech) ? clamp((baseTech / 40) * 100, 0, 100) : 50));

  const w = resolved.weights;
  const pillars = { valuation: pVal, profitability: pProf, growth: pGrowth, balanceSheet: pBs, trend: pTrend, momentum: pMom };
  let total = 0;
  let fundWeighted = 0;
  let techWeighted = 0;
  let fundMax = 0;
  let techMax = 0;
  for (const p of SCORING_PILLARS) {
    const contrib = (pillars[p.key] * w[p.key]) / 100;
    total += contrib;
    if (p.group === 'fund') {
      fundWeighted += contrib;
      fundMax += w[p.key];
    } else {
      techWeighted += contrib;
      techMax += w[p.key];
    }
  }
  let finalScore = clamp(Math.round(total), 0, 100);
  const fundMaxR = clamp(Math.round(fundMax), 0, 100);
  const techMaxR = 100 - fundMaxR;
  let finalTech = clamp(Math.round(techWeighted), 0, techMaxR);
  let finalFund = clamp(finalScore - finalTech, 0, fundMaxR);
  if (finalFund + finalTech !== finalScore) {
    finalTech = clamp(finalScore - finalFund, 0, techMaxR);
  }
  let finalSig = signalFromScore(finalScore);
  // ETFs never receive Strong Buy (matches Python metrics.py ETF cap)
  if (isEtf && finalSig === 'Strong Buy') {
    finalSig = 'Buy';
  }
  const applyCap = (capMax) => {
    if (finalScore > capMax) finalScore = capMax;
    if (finalTech > finalScore) finalTech = finalScore;
    finalFund = Math.max(0, finalScore - finalTech);
  };
  // Preserve governance/surveillance caps and gold hedge floor across all custom scoring profiles (India-listed symbols only)
  if (!isUs) {
    if (symU === 'MISHTANN') {
      applyCap(18);
      finalSig = 'Strong Sell';
    } else if (symU === 'TTML') {
      applyCap(22);
      finalSig = 'Strong Sell';
    } else if (symU === 'ASIANTILES' && (finalSig === 'Strong Buy' || finalSig === 'Buy' || finalSig === 'Hold')) {
      applyCap(40);
      finalSig = 'Sell';
    } else if (symU === 'MOREPENLAB-BE' && (finalSig === 'Strong Buy' || finalSig === 'Buy')) {
      applyCap(54);
      finalSig = 'Hold';
    } else if (symU === 'GOLDBEES' && (finalSig === 'Sell' || finalSig === 'Strong Sell')) {
      finalSig = 'Hold';
    }
  }
  const pillarContrib = {};
  for (const p of SCORING_PILLARS) {
    pillarContrib[p.key] = {
      score: round1((pillars[p.key] * w[p.key]) / 100),
      max: round1(w[p.key]),
      label: p.label,
    };
  }
  return {
    score: finalScore,
    signal: finalSig,
    fundScore: finalFund,
    techScore: finalTech,
    fundMax: fundMaxR,
    techMax: techMaxR,
    delta: Number.isFinite(baseScore) ? finalScore - Math.round(baseScore) : 0,
    profileLabel: SCORING_PRESETS[resolved.preset]?.label || 'Custom Weights',
    pillarContrib,
  };
}

/**
 * Re-scores an array of stocks under the user's active scoringProfile.
 * Returns the original array reference untouched when using the default balanced profile.
 */
export function applyScoringProfileToStocks(items, scoringProfile) {
  const list = Array.isArray(items) ? items.filter((st) => st && typeof st === 'object') : [];
  const resolved = resolveScoringProfile(scoringProfile);
  if (resolved.isDefault) return list;
  return list.map((st) => {
    const res = scoreStockWithProfile(st, resolved);
    return {
      ...st,
      score: res.score,
      signal: res.signal,
      fundScore: res.fundScore,
      techScore: res.techScore,
      fundMax: res.fundMax,
      techMax: res.techMax,
      scoreDelta: res.delta,
      scoringProfileLabel: res.profileLabel,
      scoringProfileBreakdown: res.pillarContrib,
    };
  });
}

/**
 * Null/empty/boolean-safe numeric comparator with symbol tie-breaker.
 */
export function cmpNullableMetric(x, y, symA = '', symB = '', dir = 'desc') {
  const vx = optNum(x);
  const vy = optNum(y);
  if (vx === null && vy === null) return String(symA || '').localeCompare(String(symB || ''));
  if (vx === null) return 1;
  if (vy === null) return -1;
  return (dir === 'asc' ? vx - vy : vy - vx) || String(symA || '').localeCompare(String(symB || ''));
}
