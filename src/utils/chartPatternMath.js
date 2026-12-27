// Pure OHLC bar sanitization, pivot extraction, linear/quadratic regression, and downsampling helpers.
// Shared across browser (React) and Node (server.mjs) chart pattern detectors.
import { optNum } from './safePrimitives.js';

export function toBars(series) {
  if (!Array.isArray(series)) return [];
  const out = [];
  for (const row of series) {
    if (!Array.isArray(row)) continue;
    const c = optNum(row[1]);
    if (c == null || c <= 0) continue;
    const rawH = optNum(row[6]);
    const rawL = optNum(row[7]);
    const h = rawH != null && rawH > 0 ? rawH : c;
    const l = rawL != null && rawL > 0 ? rawL : c;
    out.push({ d: String(row[0] || ''), c, h: Math.max(h, c), l: Math.min(l, c) });
  }
  return out;
}

export function findPivots(bars, left = 4, right = 4) {
  const highs = [];
  const lows = [];
  for (let i = left; i < bars.length - right; i += 1) {
    const hi = bars[i].h;
    const lo = bars[i].l;
    let isHi = true;
    let isLo = true;
    let strictHi = false;
    let strictLo = false;
    for (let j = i - left; j <= i + right; j += 1) {
      if (j === i) continue;
      if (j < i ? bars[j].h >= hi : bars[j].h > hi) isHi = false;
      else if (bars[j].h < hi) strictHi = true;
      if (j < i ? bars[j].l <= lo : bars[j].l < lo) isLo = false;
      else if (bars[j].l > lo) strictLo = true;
      if (!isHi && !isLo) break;
    }
    if (isHi && strictHi) highs.push({ i, p: hi });
    if (isLo && strictLo) lows.push({ i, p: lo });
  }
  return { highs, lows };
}

export function linReg(pts) {
  const n = pts.length;
  if (n < 2) return null;
  let sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (const { x, y } of pts) {
    sx += x; sy += y; sxx += x * x; sxy += x * y;
  }
  const denom = n * sxx - sx * sx;
  if (Math.abs(denom) < 1e-12) return null;
  const slope = (n * sxy - sx * sy) / denom;
  const intercept = (sy - slope * sx) / n;
  const meanY = sy / n;
  let ssTot = 0, ssRes = 0;
  for (const { x, y } of pts) {
    const pred = slope * x + intercept;
    ssTot += (y - meanY) ** 2;
    ssRes += (y - pred) ** 2;
  }
  const r2 = ssTot > 1e-12 ? Math.max(0, 1 - ssRes / ssTot) : 1;
  return { slope, intercept, r2, meanY };
}

export function quadReg(ys) {
  const n = ys.length;
  if (n < 15) return null;
  let min = Infinity, max = -Infinity;
  for (const y of ys) {
    if (y < min) min = y;
    if (y > max) max = y;
  }
  const span = max - min;
  if (span <= 1e-9) return null;

  let s1 = 0, s2 = 0, s3 = 0, s4 = 0;
  let sy = 0, sxy = 0, sx2y = 0;
  for (let i = 0; i < n; i += 1) {
    const x = (2 * i) / (n - 1) - 1;
    const x2 = x * x;
    const y = (ys[i] - min) / span;
    s1 += x; s2 += x2; s3 += x2 * x; s4 += x2 * x2;
    sy += y; sxy += x * y; sx2y += x2 * y;
  }
  const M = [
    [s4, s3, s2, sx2y],
    [s3, s2, s1, sxy],
    [s2, s1, n, sy],
  ];
  for (let col = 0; col < 3; col += 1) {
    let piv = col;
    for (let r = col + 1; r < 3; r += 1) {
      if (Math.abs(M[r][col]) > Math.abs(M[piv][col])) piv = r;
    }
    if (Math.abs(M[piv][col]) < 1e-12) return null;
    [M[col], M[piv]] = [M[piv], M[col]];
    const div = M[col][col];
    for (let j = col; j < 4; j += 1) M[col][j] /= div;
    for (let r = 0; r < 3; r += 1) {
      if (r === col) continue;
      const f = M[r][col];
      for (let j = col; j < 4; j += 1) M[r][j] -= f * M[col][j];
    }
  }
  const a = M[0][3], b = M[1][3], c = M[2][3];
  const meanY = sy / n;
  let ssTot = 0, ssRes = 0;
  for (let i = 0; i < n; i += 1) {
    const x = (2 * i) / (n - 1) - 1;
    const y = (ys[i] - min) / span;
    const pred = a * x * x + b * x + c;
    ssTot += (y - meanY) ** 2;
    ssRes += (y - pred) ** 2;
  }
  const r2 = ssTot > 1e-12 ? Math.max(0, 1 - ssRes / ssTot) : 0;
  const vx = Math.abs(a) > 1e-9 ? -b / (2 * a) : 99;
  return { a, b, c, r2, vx, min, max, span };
}

export function smooth(arr, k = 5) {
  const half = Math.floor(k / 2);
  return arr.map((_, i) => {
    let sum = 0, cnt = 0;
    for (let j = Math.max(0, i - half); j <= Math.min(arr.length - 1, i + half); j += 1) {
      sum += arr[j]; cnt += 1;
    }
    return sum / cnt;
  });
}

export function bullStatus(last, level) {
  if (!level) return 'Forming';
  if (last > level * 1.005) return 'Breakout';
  if (last >= level * 0.968) return 'Near breakout';
  return 'Forming';
}

export function bearStatus(last, level) {
  if (!level) return 'Forming';
  if (last < level * 0.995) return 'Breakdown';
  if (last <= level * 1.032) return 'Near breakdown';
  return 'Forming';
}

export function clampConf(v) {
  return Math.max(52, Math.min(94, Math.round(v)));
}

export function downsampleCloses(series, maxPts = 42) {
  const bars = toBars(series);
  const rawLim = optNum(maxPts);
  const limit = rawLim != null ? Math.floor(rawLim) : NaN;
  if (!bars.length || !Number.isFinite(limit) || limit <= 0) return [];
  const recent = bars.slice(-120);
  if (limit === 1) return [Number(recent[recent.length - 1].c.toFixed(2))];
  if (recent.length <= limit) return recent.map((b) => Number(b.c.toFixed(2)));
  const out = [];
  for (let i = 0; i < limit; i += 1) {
    const idx = Math.round((i / (limit - 1)) * (recent.length - 1));
    out.push(Number(recent[idx].c.toFixed(2)));
  }
  return out;
}
