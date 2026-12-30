/**
 * Market Breadth & Regime Engine across India Nifty 500 + US Nasdaq 100 / S&P 500 universes.
 */

import { parseMetricNum as parseNum } from '../../src/utils/format.js';

function median(arr) {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

export function getSma(tech, shortKey, longKey) {
  const v = tech?.[shortKey] ?? tech?.[longKey];
  const n = parseNum(v);
  return n != null && n > 0 ? n : null;
}

export function getVsSmaPct(st, shortKey, longKey, vsKey) {
  const vs = parseNum(st?.tech?.[vsKey]);
  if (vs != null) return vs;
  const ltp = parseNum(st?.ltp);
  const sma = getSma(st?.tech, shortKey, longKey);
  if (ltp != null && ltp > 0 && sma != null && sma > 0) {
    return Number((((ltp - sma) / sma) * 100).toFixed(2)) || 0;
  }
  return null;
}

/**
 * Computes comprehensive Market Breadth & Regime classification for a universe of stocks.
 */
export function computeMarketBreadth(stocks = [], { universe = 'NIFTY500', benchmarks = [] } = {}) {
  const list = Array.isArray(stocks) ? stocks.filter((s) => s && typeof s === 'object') : [];
  const total = list.length;
  let advancers = 0;
  let decliners = 0;
  let unchanged = 0;
  let aboveSma20 = 0;
  let sma20Denom = 0;
  let aboveSma50 = 0;
  let sma50Denom = 0;
  let aboveSma200 = 0;
  let sma200Denom = 0;
  let near52wHigh = 0;
  let near52wLow = 0;
  let overbought = 0;
  let oversold = 0;
  let goldenCross = 0;
  let deathCross = 0;
  let bbSqueeze = 0;
  const rsis = [];
  const scores = [];
  const sectorMap = new Map();

  for (const st of list) {
    const t = st.tech || {};
    const rawDay = parseNum(st.dayPct);
    const dayPct = rawDay != null ? rawDay : 0;
    if (dayPct > 0.01) advancers += 1;
    else if (dayPct < -0.01) decliners += 1;
    else unchanged += 1;

    const vs20 = getVsSmaPct(st, 's20', 'sma20', 'vsSma20');
    if (vs20 != null) {
      sma20Denom += 1;
      if (vs20 >= 0) aboveSma20 += 1;
    }

    const vs50 = getVsSmaPct(st, 's50', 'sma50', 'vsSma50');
    if (vs50 != null) {
      sma50Denom += 1;
      if (vs50 >= 0) aboveSma50 += 1;
    }

    const vs200 = getVsSmaPct(st, 's200', 'sma200', 'vsSma200');
    if (vs200 != null) {
      sma200Denom += 1;
      if (vs200 >= 0) aboveSma200 += 1;
    }

    const fromHi = parseNum(t.fromHi);
    const fromLo = parseNum(t.fromLo);
    if (fromHi != null && fromHi >= -3) near52wHigh += 1;
    if (fromLo != null && fromLo <= 5) near52wLow += 1;

    const rsi = parseNum(t.rsi);
    if (rsi != null) {
      rsis.push(rsi);
      if (rsi >= 70) overbought += 1;
      if (rsi < 35) oversold += 1;
    }
    if (t.cross === 'Golden') goldenCross += 1;
    else if (t.cross === 'Death') deathCross += 1;
    if (t.bbSqueeze) bbSqueeze += 1;
    const score = parseNum(st.score);
    if (score != null) scores.push(score);

    const sec = st.sector || 'Other';
    const cur = sectorMap.get(sec) || {
      sector: sec,
      count: 0,
      advancers: 0,
      daySum: 0,
      above50: 0,
      sma50N: 0,
      above200: 0,
      sma200N: 0,
      scoreSum: 0,
      scoreN: 0,
      nearHi: 0,
    };
    cur.count += 1;
    if (dayPct > 0.01) cur.advancers += 1;
    cur.daySum += dayPct;
    if (vs50 != null) {
      cur.sma50N += 1;
      if (vs50 >= 0) cur.above50 += 1;
    }
    if (vs200 != null) {
      cur.sma200N += 1;
      if (vs200 >= 0) cur.above200 += 1;
    }
    if (score != null) {
      cur.scoreSum += score;
      cur.scoreN += 1;
    }
    if (fromHi != null && fromHi >= -3) cur.nearHi += 1;
    sectorMap.set(sec, cur);
  }

  const pct = (num, den) => (den > 0 ? Number(((num / den) * 100).toFixed(1)) : 0);
  const above20Pct = pct(aboveSma20, sma20Denom);
  const above50Pct = pct(aboveSma50, sma50Denom);
  const above200Pct = pct(aboveSma200, sma200Denom);
  const advPct = pct(advancers, total);
  const adRatio = decliners > 0 ? Number((advancers / decliners).toFixed(2)) : (advancers > 0 ? advancers : 0);
  const hlRatio = near52wLow > 0 ? Number((near52wHigh / near52wLow).toFixed(2)) : near52wHigh;
  const medianRsi = median(rsis) != null ? Number(median(rsis).toFixed(1)) : null;
  const avgScore = scores.length ? Number((scores.reduce((a, b) => a + b, 0) / scores.length).toFixed(1)) : null;

  const rsiComponent = medianRsi != null ? Math.max(0, Math.min(100, (medianRsi - 25) * 2)) : 50;
  const hlComponent = near52wHigh + near52wLow > 0 ? (near52wHigh / (near52wHigh + near52wLow)) * 100 : 50;
  const healthScore = Math.round(
    Math.max(
      0,
      Math.min(100, above200Pct * 0.35 + above50Pct * 0.25 + advPct * 0.15 + hlComponent * 0.15 + rsiComponent * 0.10)
    )
  );

  let regime = 'Choppy / Range';
  let regimeTone = 'warn';
  let regimeSummary = 'Mixed internal participation; favor selective stock picking and tight stop-losses.';
  if (total === 0) {
    regime = 'No Data';
    regimeTone = 'neutral';
    regimeSummary = 'Sync index data to compute market internals.';
  } else if (above200Pct >= 65 && above50Pct >= 60 && healthScore >= 68) {
    regime = 'Bull Trend';
    regimeTone = 'bull';
    regimeSummary = 'Broad institutional participation across 50 & 200 DMA with strong new-high leadership.';
  } else if (above200Pct >= 52 && healthScore >= 55) {
    regime = 'Healthy Uptrend';
    regimeTone = 'bull';
    regimeSummary = 'Primary trend remains constructive above 200 DMA with selective sector leadership.';
  } else if (above200Pct < 30 && oversold / Math.max(1, total) >= 0.25) {
    regime = 'Capitulation / Oversold';
    regimeTone = 'bear';
    regimeSummary = 'Deep breadth washout with heavy oversold readings — watch for reversal breadth thrusts.';
  } else if (above200Pct < 42 || healthScore < 42) {
    regime = 'Distribution / Caution';
    regimeTone = 'bear';
    regimeSummary = 'Majority of stocks below long-term averages; prioritize capital preservation and hedging.';
  }

  const sectorHeatmap = [...sectorMap.values()]
    .filter((s) => s.count >= 2)
    .map((s) => ({
      sector: s.sector,
      count: s.count,
      advPct: pct(s.advancers, s.count),
      avgDayPct: Number((s.daySum / s.count).toFixed(2)) || 0,
      above50Pct: pct(s.above50, s.sma50N),
      above200Pct: pct(s.above200, s.sma200N),
      avgScore: s.scoreN ? (Number((s.scoreSum / s.scoreN).toFixed(1)) || 0) : null,
      nearHi: s.nearHi,
    }))
    .sort((a, b) => b.above50Pct - a.above50Pct || b.avgDayPct - a.avgDayPct);

  return {
    universe,
    total,
    advancers,
    decliners,
    unchanged,
    advPct,
    adRatio,
    aboveSma20,
    sma20Denom,
    above20Pct,
    aboveSma50,
    sma50Denom,
    above50Pct,
    aboveSma200,
    sma200Denom,
    above200Pct,
    near52wHigh,
    near52wLow,
    hlRatio,
    overbought,
    oversold,
    goldenCross,
    deathCross,
    bbSqueeze,
    medianRsi,
    avgScore,
    healthScore,
    regime,
    regimeTone,
    regimeSummary,
    benchmarks,
    sectorHeatmap,
  };
}
