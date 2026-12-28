// Pure SVG coordinate and indicator geometry helpers for PriceChart.
import { optNum } from './safePrimitives.js';

export const CHART_RANGES = [
  { id: '1M', label: '1M', bars: 22 },
  { id: '3M', label: '3M', bars: 64 },
  { id: '6M', label: '6M', bars: 128 },
  { id: '1Y', label: '1Y', bars: Infinity },
];

export const FIB_LEVELS = [
  { ratio: 0, label: '0%', color: 'var(--ink-muted)' },
  { ratio: 0.236, label: '23.6%', color: 'var(--accent)' },
  { ratio: 0.382, label: '38.2%', color: 'var(--accent)' },
  { ratio: 0.5, label: '50%', color: 'var(--accent)' },
  { ratio: 0.618, label: '61.8%', color: 'var(--accent)', bold: true },
  { ratio: 0.786, label: '78.6%', color: 'var(--accent)' },
  { ratio: 1, label: '100%', color: 'var(--ink-muted)' },
];

const EMPTY_GEOM = {
  minY: 0, maxY: 1, closePath: '', areaPath: '', smaPath: '',
  bbUpPath: '', bbLoPath: '', bbAreaPath: '', benchPath: '', yTicks: [],
};

export function computeChartGeometry({
  series,
  stock,
  activeSl,
  activeType,
  showSma,
  showBb,
  showLevels,
  showBenchmark,
  benchCagr,
  includeLtp = true,
  innerW,
  innerH,
  H,
  large,
  pad,
}) {
  if (!series.length) return EMPTY_GEOM;

  const firstValidRow = series.find((r) => {
    if (!Array.isArray(r)) return false;
    const v = optNum(r[1]);
    return v != null && v > 0;
  });
  const baseClose = firstValidRow ? optNum(firstValidRow[1]) : NaN;
  const rawCagr = optNum(benchCagr);
  const safeCagr = rawCagr != null && rawCagr > -0.99 ? rawCagr : 0.12;
  const benchVals = showBenchmark && Number.isFinite(baseClose) && baseClose > 0
    ? series.map((_, i) => baseClose * Math.pow(1 + safeCagr, i / 252))
    : [];

  const vals = [];
  const pushNum = (v) => { if (v != null && Number.isFinite(v)) vals.push(v); };
  series.forEach((row, i) => {
    if (!Array.isArray(row)) return;
    pushNum(row[1]);
    if (activeType === 'candles') { pushNum(row[6]); pushNum(row[7]); }
    if (showSma) pushNum(row[2]);
    if (showBb) { pushNum(row[3]); pushNum(row[4]); }
    if (benchVals.length) pushNum(benchVals[i]);
  });
  if (!vals.length) return EMPTY_GEOM;

  if (showLevels && stock) {
    const pLo = Math.min(...vals);
    const pHi = Math.max(...vals);
    const pSpan = pHi - pLo || pHi * 0.1 || 1;
    [stock.s1, stock.s2, stock.r1, stock.r2, activeSl].forEach((v) => {
      if (v != null && Number.isFinite(v) && v >= pLo - pSpan * 0.35 && v <= pHi + pSpan * 0.35) {
        vals.push(v);
      }
    });
  }
  if (includeLtp && stock?.ltp != null && Number.isFinite(stock.ltp) && stock.ltp > 0) vals.push(stock.ltp);

  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  const span = hi - lo || 1;
  const yMin = lo - span * 0.08;
  const yMax = hi + span * 0.08;

  const slot = activeType === 'candles' ? innerW / Math.max(series.length, 1) : 0;
  const xOf = (i) =>
    activeType === 'candles'
      ? pad.left + slot * (i + 0.5)
      : pad.left + (i / Math.max(series.length - 1, 1)) * innerW;
  const yOf = (v) => pad.top + ((yMax - v) / (yMax - yMin)) * innerH;

  const validClose = [];
  series.forEach((row, i) => {
    if (Array.isArray(row) && row[1] != null && Number.isFinite(row[1])) validClose.push({ i, v: row[1] });
  });
  const cPts = validClose.map((p, k) => `${k === 0 ? 'M' : 'L'}${xOf(p.i).toFixed(1)},${yOf(p.v).toFixed(1)}`);
  const areaPath = validClose.length
    ? `${cPts.join(' ')} L${xOf(validClose[validClose.length - 1].i).toFixed(1)},${(H - pad.bottom).toFixed(1)} L${xOf(validClose[0].i).toFixed(1)},${(H - pad.bottom).toFixed(1)} Z`
    : '';

  const sPts = [];
  const upCoords = [];
  const loCoords = [];
  series.forEach((row, i) => {
    if (!Array.isArray(row)) return;
    if (row[2] != null && Number.isFinite(row[2])) sPts.push(`${sPts.length === 0 ? 'M' : 'L'}${xOf(i).toFixed(1)},${yOf(row[2]).toFixed(1)}`);
    if (row[3] != null && row[4] != null && Number.isFinite(row[3]) && Number.isFinite(row[4])) {
      upCoords.push(`${xOf(i).toFixed(1)},${yOf(row[3]).toFixed(1)}`);
      loCoords.push(`${xOf(i).toFixed(1)},${yOf(row[4]).toFixed(1)}`);
    }
  });

  const tickCount = large ? 6 : 4;
  const yTicks = [];
  for (let t = 0; t <= tickCount; t += 1) {
    const v = yMin + ((yMax - yMin) * t) / tickCount;
    yTicks.push({ v, y: yOf(v) });
  }

  return {
    minY: yMin,
    maxY: yMax,
    closePath: cPts.join(' '),
    areaPath,
    smaPath: sPts.join(' '),
    bbUpPath: upCoords.length ? `M${upCoords.join(' L')}` : '',
    bbLoPath: loCoords.length ? `M${loCoords.join(' L')}` : '',
    bbAreaPath: upCoords.length ? `M${upCoords.join(' L')} L${[...loCoords].reverse().join(' L')} Z` : '',
    benchPath: benchVals.length
      ? benchVals.map((v, i) => `${i === 0 ? 'M' : 'L'}${xOf(i).toFixed(1)},${yOf(v).toFixed(1)}`).join(' ')
      : '',
    yTicks,
  };
}

export function computeFibonacci(series) {
  if (!series || series.length < 2) return null;
  let hi = -Infinity;
  let lo = Infinity;
  let hiIdx = 0;
  let loIdx = 0;
  series.forEach((row, i) => {
    if (!Array.isArray(row)) return;
    const h = row[6] != null && Number.isFinite(row[6]) && row[6] > 0 ? row[6] : row[1];
    const l = row[7] != null && Number.isFinite(row[7]) && row[7] > 0 ? row[7] : row[1];
    if (h != null && Number.isFinite(h) && h > 0 && h > hi) { hi = h; hiIdx = i; }
    if (l != null && Number.isFinite(l) && l > 0 && l < lo) { lo = l; loIdx = i; }
  });
  const span = hi - lo;
  if (!Number.isFinite(span) || span <= 0) return null;
  const isUpswing = hiIdx >= loIdx;
  const levels = FIB_LEVELS.map((f) => ({
    ...f,
    val: isUpswing ? hi - span * f.ratio : lo + span * f.ratio,
  }));
  const v382 = levels.find((l) => l.ratio === 0.382)?.val;
  const v618 = levels.find((l) => l.ratio === 0.618)?.val;
  return { hi, lo, isUpswing, levels, goldenTop: Math.max(v382, v618), goldenBot: Math.min(v382, v618) };
}

export function buildPositionedGuides({ stock, activeSl, showLevels, showAvg, minY, maxY, yOf, maxLabelY, minLabelY = 10, minGap = 12 }) {
  const guides = [];
  const optFin = (v) => optNum(v) ?? NaN;
  if (showLevels && stock) {
    [
      { label: 'R2', val: stock.r2, color: 'var(--profit)', dash: '2 4' },
      { label: 'R1', val: stock.r1, color: 'var(--profit)', dash: '5 3' },
      { label: 'S1', val: stock.s1, color: 'var(--warn)', dash: '5 3' },
      { label: 'S2', val: stock.s2, color: 'var(--warn)', dash: '2 4' },
      { label: 'SL', val: activeSl, color: 'var(--loss)', dash: 'none' },
    ].forEach((g) => {
      const v = optFin(g.val);
      if (Number.isFinite(v) && v >= minY && v <= maxY) guides.push({ ...g, val: v });
    });
  }
  const avgN = optFin(stock?.avg);
  const qtyN = optNum(stock?.qty);
  const isOwnedPosition = !stock?.isWatchlist && !stock?.isIndexStock && qtyN != null && qtyN > 0;
  if (showAvg && isOwnedPosition && Number.isFinite(avgN) && avgN > 0 && avgN >= minY && avgN <= maxY) {
    guides.push({ label: 'Avg', val: avgN, color: 'var(--accent)', dash: '2 3' });
  }
  const safeMinY = Number.isFinite(minLabelY) ? minLabelY : 10;
  const safeMaxY = Number.isFinite(maxLabelY) ? Math.max(safeMinY, maxLabelY) : safeMinY;
  const positioned = guides
    .map((g) => ({ ...g, y: yOf(g.val), labelY: Math.max(safeMinY, Math.min(safeMaxY, yOf(g.val))) }))
    .sort((a, b) => a.y - b.y);
  for (let i = 1; i < positioned.length; i += 1) {
    if (positioned[i].labelY - positioned[i - 1].labelY < minGap) {
      positioned[i].labelY = positioned[i - 1].labelY + minGap;
    }
  }
  for (let i = positioned.length - 1; i >= 0; i -= 1) {
    if (positioned[i].labelY > safeMaxY) positioned[i].labelY = safeMaxY;
    if (i > 0 && positioned[i].labelY - positioned[i - 1].labelY < minGap) {
      positioned[i - 1].labelY = positioned[i].labelY - minGap;
    }
  }
  for (let i = 0; i < positioned.length; i += 1) {
    if (positioned[i].labelY < safeMinY) positioned[i].labelY = safeMinY;
    if (i > 0 && positioned[i].labelY - positioned[i - 1].labelY < minGap) {
      positioned[i].labelY = Math.min(safeMaxY, positioned[i - 1].labelY + minGap);
    }
  }
  return positioned;
}

/**
 * Compute viewport-safe percentage CSS positioning (`left`/`right` + `top`/`bottom`)
 * for docked SVG chart hover tooltips so they never overflow plot edges.
 */
export function computeChartHoverStyle(
  cx,
  cy,
  W,
  H,
  {
    rightMin = 8,
    rightMax = 78,
    leftMin = 2,
    leftMax = 64,
    xPad = 1.8,
    bottomMin = 12,
    bottomMax = 68,
    bottomPad = 4,
    topMin = 6,
    topMax = 54,
    topOffset = 10,
  } = {}
) {
  if (!Number.isFinite(cx) || !Number.isFinite(cy) || !(W > 0) || !(H > 0)) return null;
  const xPct = (cx / W) * 100;
  const yPct = (cy / H) * 100;
  const flipLeft = xPct > 50;
  const anchorBottom = yPct > 55;
  const horizStyle = flipLeft
    ? { right: `${Math.max(rightMin, Math.min(rightMax, 100 - xPct + xPad)).toFixed(2)}%` }
    : { left: `${Math.max(leftMin, Math.min(leftMax, xPct + xPad)).toFixed(2)}%` };
  const vertStyle = anchorBottom
    ? { bottom: `${Math.max(bottomMin, Math.min(bottomMax, 100 - yPct + bottomPad)).toFixed(2)}%` }
    : { top: `${Math.max(topMin, Math.min(topMax, yPct - topOffset)).toFixed(2)}%` };
  return { ...horizStyle, ...vertStyle };
}
