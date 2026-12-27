// Pure, deterministic classical chart pattern detector for daily OHLC series.
// Works in both Node (server.mjs) and browser (React components).
// Input series format: [[date, close, sma50?, bbUp?, bbLo?, open?, high?, low?], ...]

import {
  bearStatus,
  bullStatus,
  clampConf,
  downsampleCloses,
  findPivots,
  linReg,
  toBars,
} from './chartPatternMath.js';
import { detectCupAndHandle, detectFlags, detectRounding } from './chartPatternShapes.js';

export { downsampleCloses };

function detectDoubleBottomTop(bars, winLabel) {
  const out = [];
  const n = bars.length;
  const last = bars[n - 1].c;
  const rad = n >= 150 ? 7 : n >= 90 ? 6 : 5;
  const { highs, lows } = findPivots(bars, rad, rad);

  // Double Bottom (must be recent and prominent)
  for (let i = lows.length - 1; i >= 1; i -= 1) {
    const l2 = lows[i];
    if (l2.i < n * 0.62) break;
    for (let j = i - 1; j >= 0; j -= 1) {
      const l1 = lows[j];
      const gap = l2.i - l1.i;
      if (gap < 14) continue;
      if (gap > Math.max(85, n * 0.72)) break;
      const avgLow = (l1.p + l2.p) / 2;
      const diffPct = Math.abs(l1.p - l2.p) / avgLow;
      if (diffPct > 0.024) continue;
      let peak = -Infinity;
      let peakIdx = l1.i + 1;
      let minBetween = Infinity;
      for (let k = l1.i + 1; k < l2.i; k += 1) {
        if (bars[k].h > peak) { peak = bars[k].h; peakIdx = k; }
        if (bars[k].l < minBetween) minBetween = bars[k].l;
      }
      if (minBetween < Math.min(l1.p, l2.p) * 0.99) continue;
      const depth = (peak - avgLow) / avgLow;
      if (depth < 0.085) continue;
      let minAfter = Infinity;
      for (let k = l2.i; k < n; k += 1) if (bars[k].l < minAfter) minAfter = bars[k].l;
      if (minAfter < avgLow * 0.98) continue;
      if (last > peak * 1.08) continue;
      const symScore = (1 - diffPct / 0.024) * 18;
      const depScore = Math.min(12, (depth - 0.085) * 100);
      const status = bullStatus(last, peak);
      const recency = status === 'Breakout' || status === 'Near breakout' ? 8 : 0;
      const preIdx = Math.max(0, l1.i - Math.min(10, Math.floor(gap / 2)));
      out.push({
        name: 'Double Bottom',
        bias: 'Bullish',
        confidence: clampConf(56 + symScore + depScore + recency),
        status,
        window: winLabel,
        keyLevel: Number(peak.toFixed(2)),
        keyLabel: 'Neckline',
        desc: `Two comparable lows (~${(diffPct * 100).toFixed(1)}% apart) with a ${(depth * 100).toFixed(0)}% rebound peak; close above neckline confirms reversal.`,
        overlay: {
          lines: [
            { kind: 'solid', pts: [{ d: bars[preIdx].d, p: bars[preIdx].c }, { d: bars[l1.i].d, p: l1.p }, { d: bars[peakIdx].d, p: peak }, { d: bars[l2.i].d, p: l2.p }, { d: bars[n - 1].d, p: last }] },
            { kind: 'neck', pts: [{ d: bars[l1.i].d, p: peak }, { d: bars[n - 1].d, p: peak }] },
          ],
          points: [
            { d: bars[l1.i].d, p: l1.p, label: 'L1' },
            { d: bars[peakIdx].d, p: peak, label: 'Peak' },
            { d: bars[l2.i].d, p: l2.p, label: 'L2' },
          ],
        },
      });
      break;
    }
    if (out.some((p) => p.name === 'Double Bottom')) break;
  }

  // Double Top
  for (let i = highs.length - 1; i >= 1; i -= 1) {
    const h2 = highs[i];
    if (h2.i < n * 0.62) break;
    for (let j = i - 1; j >= 0; j -= 1) {
      const h1 = highs[j];
      const gap = h2.i - h1.i;
      if (gap < 14) continue;
      if (gap > Math.max(85, n * 0.72)) break;
      const avgHi = (h1.p + h2.p) / 2;
      const diffPct = Math.abs(h1.p - h2.p) / avgHi;
      if (diffPct > 0.024) continue;
      let trough = Infinity;
      let troughIdx = h1.i + 1;
      let maxBetween = -Infinity;
      for (let k = h1.i + 1; k < h2.i; k += 1) {
        if (bars[k].l < trough) { trough = bars[k].l; troughIdx = k; }
        if (bars[k].h > maxBetween) maxBetween = bars[k].h;
      }
      if (maxBetween > Math.max(h1.p, h2.p) * 1.01) continue;
      const depth = (avgHi - trough) / avgHi;
      if (depth < 0.085) continue;
      let maxAfter = -Infinity;
      for (let k = h2.i; k < n; k += 1) if (bars[k].h > maxAfter) maxAfter = bars[k].h;
      if (maxAfter > avgHi * 1.02) continue;
      if (last < trough * 0.92) continue;
      const symScore = (1 - diffPct / 0.024) * 18;
      const depScore = Math.min(12, (depth - 0.085) * 100);
      const status = bearStatus(last, trough);
      const recency = status === 'Breakdown' || status === 'Near breakdown' ? 8 : 0;
      const preIdx = Math.max(0, h1.i - Math.min(10, Math.floor(gap / 2)));
      out.push({
        name: 'Double Top',
        bias: 'Bearish',
        confidence: clampConf(56 + symScore + depScore + recency),
        status,
        window: winLabel,
        keyLevel: Number(trough.toFixed(2)),
        keyLabel: 'Neckline',
        desc: `Two comparable peaks (~${(diffPct * 100).toFixed(1)}% apart) separated by a ${(depth * 100).toFixed(0)}% dip; break below neckline confirms reversal.`,
        overlay: {
          lines: [
            { kind: 'solid', pts: [{ d: bars[preIdx].d, p: bars[preIdx].c }, { d: bars[h1.i].d, p: h1.p }, { d: bars[troughIdx].d, p: trough }, { d: bars[h2.i].d, p: h2.p }, { d: bars[n - 1].d, p: last }] },
            { kind: 'neck', pts: [{ d: bars[h1.i].d, p: trough }, { d: bars[n - 1].d, p: trough }] },
          ],
          points: [
            { d: bars[h1.i].d, p: h1.p, label: 'H1' },
            { d: bars[troughIdx].d, p: trough, label: 'Trough' },
            { d: bars[h2.i].d, p: h2.p, label: 'H2' },
          ],
        },
      });
      break;
    }
    if (out.some((p) => p.name === 'Double Top')) break;
  }

  return out;
}

function detectHeadAndShoulders(bars, winLabel) {
  const out = [];
  const n = bars.length;
  const last = bars[n - 1].c;
  const { highs, lows } = findPivots(bars, 4, 4);

  // Classic H&S (Bearish)
  for (let i = highs.length - 1; i >= 2; i -= 1) {
    const rs = highs[i], hd = highs[i - 1], ls = highs[i - 2];
    if (rs.i < n * 0.5) break;
    if (rs.i - ls.i < 20) continue;
    const shAvg = (ls.p + rs.p) / 2;
    const shDiff = Math.abs(ls.p - rs.p) / shAvg;
    if (shDiff > 0.06) continue;
    if (hd.p < Math.max(ls.p, rs.p) * 1.045) continue;
    let t1 = Infinity, t2 = Infinity, t1i = ls.i + 1, t2i = hd.i + 1;
    for (let k = ls.i + 1; k < hd.i; k += 1) if (bars[k].l < t1) { t1 = bars[k].l; t1i = k; }
    for (let k = hd.i + 1; k < rs.i; k += 1) if (bars[k].l < t2) { t2 = bars[k].l; t2i = k; }
    if (!Number.isFinite(t1) || !Number.isFinite(t2)) continue;
    const neck = (t1 + t2) / 2;
    if (Math.abs(t1 - t2) / neck > 0.065) continue;
    if ((hd.p - neck) / neck < 0.07) continue;
    if (last > hd.p * 1.02 || last < neck * 0.88) continue;
    const conf = clampConf(62 + (1 - shDiff / 0.06) * 16 + Math.min(12, ((hd.p - shAvg) / shAvg) * 100));
    out.push({
      name: 'Head & Shoulders',
      bias: 'Bearish',
      confidence: conf,
      status: bearStatus(last, neck),
      window: winLabel,
      keyLevel: Number(neck.toFixed(2)),
      keyLabel: 'Neckline',
      desc: 'Central peak flanked by two lower shoulders; a decisive close below the neckline signals bearish reversal.',
      overlay: {
        lines: [
          { kind: 'solid', pts: [{ d: bars[ls.i].d, p: ls.p }, { d: bars[t1i].d, p: t1 }, { d: bars[hd.i].d, p: hd.p }, { d: bars[t2i].d, p: t2 }, { d: bars[rs.i].d, p: rs.p }] },
          { kind: 'neck', pts: [{ d: bars[ls.i].d, p: neck }, { d: bars[n - 1].d, p: neck }] },
        ],
        points: [
          { d: bars[ls.i].d, p: ls.p, label: 'LS' },
          { d: bars[hd.i].d, p: hd.p, label: 'Head' },
          { d: bars[rs.i].d, p: rs.p, label: 'RS' },
        ],
      },
    });
    break;
  }

  // Inverse H&S (Bullish)
  for (let i = lows.length - 1; i >= 2; i -= 1) {
    const rs = lows[i], hd = lows[i - 1], ls = lows[i - 2];
    if (rs.i < n * 0.5) break;
    if (rs.i - ls.i < 20) continue;
    const shAvg = (ls.p + rs.p) / 2;
    const shDiff = Math.abs(ls.p - rs.p) / shAvg;
    if (shDiff > 0.06) continue;
    if (hd.p > Math.min(ls.p, rs.p) * 0.955) continue;
    let p1 = -Infinity, p2 = -Infinity, p1i = ls.i + 1, p2i = hd.i + 1;
    for (let k = ls.i + 1; k < hd.i; k += 1) if (bars[k].h > p1) { p1 = bars[k].h; p1i = k; }
    for (let k = hd.i + 1; k < rs.i; k += 1) if (bars[k].h > p2) { p2 = bars[k].h; p2i = k; }
    if (!Number.isFinite(p1) || !Number.isFinite(p2)) continue;
    const neck = (p1 + p2) / 2;
    if (Math.abs(p1 - p2) / neck > 0.065) continue;
    if ((neck - hd.p) / hd.p < 0.07) continue;
    if (last < hd.p * 0.98 || last > neck * 1.12) continue;
    const conf = clampConf(62 + (1 - shDiff / 0.06) * 16 + Math.min(12, ((shAvg - hd.p) / hd.p) * 100));
    out.push({
      name: 'Inv. Head & Shoulders',
      bias: 'Bullish',
      confidence: conf,
      status: bullStatus(last, neck),
      window: winLabel,
      keyLevel: Number(neck.toFixed(2)),
      keyLabel: 'Neckline',
      desc: 'Deeper central trough flanked by two higher troughs; a close above the neckline signals bullish reversal.',
      overlay: {
        lines: [
          { kind: 'solid', pts: [{ d: bars[ls.i].d, p: ls.p }, { d: bars[p1i].d, p: p1 }, { d: bars[hd.i].d, p: hd.p }, { d: bars[p2i].d, p: p2 }, { d: bars[rs.i].d, p: rs.p }] },
          { kind: 'neck', pts: [{ d: bars[ls.i].d, p: neck }, { d: bars[n - 1].d, p: neck }] },
        ],
        points: [
          { d: bars[ls.i].d, p: ls.p, label: 'LS' },
          { d: bars[hd.i].d, p: hd.p, label: 'Head' },
          { d: bars[rs.i].d, p: rs.p, label: 'RS' },
        ],
      },
    });
    break;
  }

  return out;
}

function detectTrendlinePatterns(bars, winLabel) {
  const n = bars.length;
  const last = bars[n - 1].c;
  const rad = n >= 130 ? 4 : 3;
  const { highs, lows } = findPivots(bars, rad, rad);
  if (highs.length < 3 || lows.length < 3) return [];

  const regH = linReg(highs.map((p) => ({ x: p.i, y: p.p })));
  const regL = linReg(lows.map((p) => ({ x: p.i, y: p.p })));
  if (!regH || !regL) return [];

  if (!(regH.meanY > 0) || !(regL.meanY > 0)) return [];
  const meanP = (regH.meanY + regL.meanY) / 2;
  const sH = regH.slope / meanP; // normalized slope per bar
  const sL = regL.slope / meanP;
  const startHi = regH.intercept;
  const startLo = regL.intercept;
  const endHi = regH.slope * (n - 1) + regH.intercept;
  const endLo = regL.slope * (n - 1) + regL.intercept;
  const startSpan = startHi - startLo;
  const endSpan = endHi - endLo;
  if (startSpan / meanP < 0.045 || endSpan <= 0) return [];
  const convRatio = endSpan / startSpan;
  const avgR2 = (regH.r2 + regL.r2) / 2;
  const maxDevH = Math.max(...highs.map((p) => Math.abs(p.p - regH.meanY))) / regH.meanY;
  const maxDevL = Math.max(...lows.map((p) => Math.abs(p.p - regL.meanY))) / regL.meanY;
  const isFlatH = Math.abs(sH) <= 0.00055 && maxDevH <= 0.032;
  const isFlatL = Math.abs(sL) <= 0.00055 && maxDevL <= 0.032;
  const out = [];

  const d0 = bars[0].d;
  const d1 = bars[n - 1].d;
  const makeBand = (hi0, hi1, lo0, lo1) => ({
    lines: [
      { kind: 'solid', pts: [{ d: d0, p: hi0 }, { d: d1, p: hi1 }] },
      { kind: 'solid', pts: [{ d: d0, p: lo0 }, { d: d1, p: lo1 }] },
    ],
    fill: [{ d: d0, p: lo0 }, { d: d0, p: hi0 }, { d: d1, p: hi1 }, { d: d1, p: lo1 }],
  });

  if (convRatio < 0.78) {
    if (isFlatH && sL >= 0.00065 && regL.r2 >= 0.45) {
      out.push({
        name: 'Ascending Triangle',
        bias: 'Bullish',
        confidence: clampConf(58 + regL.r2 * 18 + (1 - maxDevH / 0.032) * 12 + (1 - convRatio) * 12),
        status: bullStatus(last, regH.meanY),
        window: winLabel,
        keyLevel: Number(regH.meanY.toFixed(2)),
        keyLabel: 'Resistance',
        desc: 'Flat overhead resistance met by rising higher lows, showing steady buyer pressure building.',
        overlay: makeBand(regH.meanY, regH.meanY, startLo, endLo),
      });
    } else if (isFlatL && sH <= -0.00065 && regH.r2 >= 0.45) {
      out.push({
        name: 'Descending Triangle',
        bias: 'Bearish',
        confidence: clampConf(58 + regH.r2 * 18 + (1 - maxDevL / 0.032) * 12 + (1 - convRatio) * 12),
        status: bearStatus(last, regL.meanY),
        window: winLabel,
        keyLevel: Number(regL.meanY.toFixed(2)),
        keyLabel: 'Support',
        desc: 'Flat horizontal support repeatedly tested by lower highs; watch for breakdown below support.',
        overlay: makeBand(startHi, endHi, regL.meanY, regL.meanY),
      });
    } else if (regH.r2 >= 0.4 && regL.r2 >= 0.4) {
      if (sH > 0.00035 && sL > 0.00055 && sL > sH * 1.25) {
        out.push({
          name: 'Rising Wedge',
          bias: 'Bearish',
          confidence: clampConf(56 + avgR2 * 24 + (1 - convRatio) * 18),
          status: bearStatus(last, endLo),
          window: winLabel,
          keyLevel: Number(endLo.toFixed(2)),
          keyLabel: 'Support',
          desc: 'Higher highs and steeper higher lows narrowing into a wedge; often breaks downward as momentum fades.',
          overlay: makeBand(startHi, endHi, startLo, endLo),
        });
      } else if (sH < -0.00055 && sL < -0.00035 && sH < sL * 1.25) {
        out.push({
          name: 'Falling Wedge',
          bias: 'Bullish',
          confidence: clampConf(56 + avgR2 * 24 + (1 - convRatio) * 18),
          status: bullStatus(last, endHi),
          window: winLabel,
          keyLevel: Number(endHi.toFixed(2)),
          keyLabel: 'Resistance',
          desc: 'Steeper lower highs and shallower lower lows squeezing into a wedge; often resolves upward.',
          overlay: makeBand(startHi, endHi, startLo, endLo),
        });
      } else if (sH <= -0.0005 && sL >= 0.0005 && convRatio < 0.72) {
        const st = last > endHi * 1.005 ? 'Breakout' : last < endLo * 0.995 ? 'Breakdown' : 'Forming';
        out.push({
          name: 'Symmetrical Triangle',
          bias: st === 'Breakout' ? 'Bullish' : st === 'Breakdown' ? 'Bearish' : 'Neutral',
          confidence: clampConf(56 + avgR2 * 22 + (1 - convRatio) * 18),
          status: st,
          window: winLabel,
          keyLevel: Number((st === 'Breakdown' ? endLo : endHi).toFixed(2)),
          keyLabel: st === 'Breakdown' ? 'Support' : 'Resistance',
          desc: 'Converging lower highs and higher lows coiling volatility; breakout direction sets the next move.',
          overlay: makeBand(startHi, endHi, startLo, endLo),
        });
      }
    }
  } else if (convRatio >= 0.78 && convRatio <= 1.28 && regH.r2 >= 0.62 && regL.r2 >= 0.62) {
    if (sH >= 0.0009 && sL >= 0.0009) {
      out.push({
        name: 'Ascending Channel',
        bias: 'Bullish',
        confidence: clampConf(56 + avgR2 * 28),
        status: 'Active',
        window: winLabel,
        keyLevel: Number(endLo.toFixed(2)),
        keyLabel: 'Channel floor',
        desc: 'Orderly parallel uptrend with consistent higher highs and higher lows inside channel boundaries.',
        overlay: makeBand(startHi, endHi, startLo, endLo),
      });
    } else if (sH <= -0.0009 && sL <= -0.0009) {
      out.push({
        name: 'Descending Channel',
        bias: 'Bearish',
        confidence: clampConf(56 + avgR2 * 28),
        status: 'Active',
        window: winLabel,
        keyLevel: Number(endHi.toFixed(2)),
        keyLabel: 'Channel top',
        desc: 'Orderly parallel downtrend with lower highs and lower lows; needs a break above channel top to turn.',
        overlay: makeBand(startHi, endHi, startLo, endLo),
      });
    }
  }

  return out;
}

export function detectChartPatterns(series) {
  const bars = toBars(series);
  if (bars.length < 30) return [];

  const found = [];
  const winDefs = [
    [60, '60D'],
    [110, '110D'],
    [180, '180D'],
  ];

  for (const [len, label] of winDefs) {
    if (bars.length < Math.min(len, 45)) continue;
    const slice = bars.slice(-Math.min(len, bars.length));
    if (slice.length < 40) continue;
    found.push(...detectDoubleBottomTop(slice, label));
    found.push(...detectHeadAndShoulders(slice, label));
    found.push(...detectTrendlinePatterns(slice, label));
    if (slice.length >= 80) {
      found.push(...detectRounding(slice, label));
      found.push(...detectCupAndHandle(slice, label));
    }
  }
  found.push(...detectFlags(bars));

  // Deduplicate by pattern name, keeping highest confidence
  const best = new Map();
  for (const p of found) {
    const prev = best.get(p.name);
    if (!prev || p.confidence > prev.confidence) {
      best.set(p.name, p);
    }
  }

  return [...best.values()]
    .sort((a, b) => b.confidence - a.confidence)
    .slice(0, 3);
}
