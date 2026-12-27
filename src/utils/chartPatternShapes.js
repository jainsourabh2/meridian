// Classical curved & continuation chart pattern detectors:
// Rounding Bottom/Top, Cup & Handle, and Bull/Bear Flags.

import { bearStatus, bullStatus, clampConf, linReg, quadReg, smooth } from './chartPatternMath.js';

export function detectRounding(bars, winLabel) {
  const n = bars.length;
  const closes = smooth(bars.map((b) => b.c), 5);
  const q = quadReg(closes);
  if (!q) return [];
  const meanP = closes.reduce((a, b) => a + b, 0) / n;
  if (!(meanP > 0)) return [];
  const depth = q.span / meanP;
  if (depth < 0.10 || q.r2 < 0.66 || Math.abs(q.vx) > 0.52) return [];
  const last = bars[n - 1].c;
  const out = [];

  const sampleCurve = () => {
    const pts = [];
    const steps = 20;
    for (let s = 0; s <= steps; s += 1) {
      const idx = Math.round((s / steps) * (n - 1));
      const x = (2 * idx) / (n - 1) - 1;
      const yn = q.a * x * x + q.b * x + q.c;
      pts.push({ d: bars[idx].d, p: q.min + yn * q.span });
    }
    return pts;
  };

  if (q.a > 0.65 && last >= q.min + 0.35 * q.span) {
    out.push({
      name: 'Rounding Bottom',
      bias: 'Bullish',
      confidence: clampConf(58 + (q.r2 - 0.6) * 65 + Math.min(10, depth * 35)),
      status: bullStatus(last, q.max),
      window: winLabel,
      keyLevel: Number(q.max.toFixed(2)),
      keyLabel: 'Rim',
      desc: `Gradual U-shaped base (${(depth * 100).toFixed(0)}% deep) indicating slow shift from selling to accumulation.`,
      overlay: {
        lines: [
          { kind: 'curve', pts: sampleCurve() },
          { kind: 'neck', pts: [{ d: bars[0].d, p: q.max }, { d: bars[n - 1].d, p: q.max }] },
        ],
      },
    });
  } else if (q.a < -0.65 && last <= q.max - 0.35 * q.span) {
    out.push({
      name: 'Rounding Top',
      bias: 'Bearish',
      confidence: clampConf(58 + (q.r2 - 0.6) * 65 + Math.min(10, depth * 35)),
      status: bearStatus(last, q.min),
      window: winLabel,
      keyLevel: Number(q.min.toFixed(2)),
      keyLabel: 'Support',
      desc: `Gradual inverted-U dome (${(depth * 100).toFixed(0)}% range) signaling fading upside and steady distribution.`,
      overlay: {
        lines: [
          { kind: 'curve', pts: sampleCurve() },
          { kind: 'neck', pts: [{ d: bars[0].d, p: q.min }, { d: bars[n - 1].d, p: q.min }] },
        ],
      },
    });
  }
  return out;
}

export function detectCupAndHandle(bars, winLabel) {
  const n = bars.length;
  if (n < 80) return [];
  const handleLen = Math.min(24, Math.max(8, Math.round(n * 0.15)));
  const cupBars = bars.slice(0, n - handleLen);
  const handleBars = bars.slice(n - handleLen);
  if (cupBars.length < 60) return [];

  const leftRim = Math.max(...cupBars.slice(0, 14).map((b) => b.h));
  const rightRim = Math.max(...cupBars.slice(-14).map((b) => b.h));
  const rimAvg = (leftRim + rightRim) / 2;
  if (!(rimAvg > 0) || Math.abs(leftRim - rightRim) / rimAvg > 0.065) return [];

  const cupCloses = smooth(cupBars.map((b) => b.c), 5);
  const q = quadReg(cupCloses);
  if (!q || q.a < 0.45 || q.r2 < 0.56 || Math.abs(q.vx) > 0.48) return [];
  const cupLow = Math.min(...cupBars.map((b) => b.l));
  const depth = (rimAvg - cupLow) / rimAvg;
  if (depth < 0.12 || depth > 0.55) return [];

  const hLow = Math.min(...handleBars.map((b) => b.l));
  if (!(rightRim > 0)) return [];
  const hPull = (rightRim - hLow) / rightRim;
  if (hPull < 0.025 || hPull > 0.15 || hLow < cupLow + (rimAvg - cupLow) * 0.48) return [];
  const last = bars[n - 1].c;
  if (last > rightRim * 1.1) return [];

  const cupPts = [];
  for (let s = 0; s <= 18; s += 1) {
    const idx = Math.round((s / 18) * (cupBars.length - 1));
    const x = (2 * idx) / (cupBars.length - 1) - 1;
    const yn = q.a * x * x + q.b * x + q.c;
    cupPts.push({ d: cupBars[idx].d, p: q.min + yn * q.span });
  }
  const hMid = handleBars[Math.floor(handleBars.length / 2)];
  return [{
    name: 'Cup & Handle',
    bias: 'Bullish',
    confidence: clampConf(62 + (q.r2 - 0.5) * 45 + (1 - hPull / 0.15) * 10),
    status: bullStatus(last, rightRim),
    window: winLabel,
    keyLevel: Number(rightRim.toFixed(2)),
    keyLabel: 'Rim',
    desc: `U-shaped cup (${(depth * 100).toFixed(0)}% deep) with a tight ${(hPull * 100).toFixed(0)}% handle pullback; breakout above rim is bullish.`,
    overlay: {
      lines: [
        { kind: 'curve', pts: cupPts },
        { kind: 'solid', pts: [{ d: handleBars[0].d, p: rightRim }, { d: hMid.d, p: hLow }, { d: bars[n - 1].d, p: last }] },
        { kind: 'neck', pts: [{ d: cupBars[0].d, p: rightRim }, { d: bars[n - 1].d, p: rightRim }] },
      ],
      points: [{ d: hMid.d, p: hLow, label: 'Handle' }],
    },
  }];
}

export function detectFlags(bars) {
  const n = bars.length;
  if (n < 32) return [];
  const last = bars[n - 1].c;
  for (const flagLen of [10, 15, 20]) {
    const flag = bars.slice(n - flagLen);
    const poleEnd = n - flagLen;
    const poleStart = Math.max(0, poleEnd - 18);
    const pole = bars.slice(poleStart, poleEnd + 1);
    if (pole.length < 8) continue;

    const p0 = pole[0].c;
    const p1 = pole[pole.length - 1].c;
    if (!(p0 > 0) || !(p1 > 0)) continue;
    const move = (p1 - p0) / p0;
    const fHi = Math.max(...flag.map((b) => b.h));
    const fLo = Math.min(...flag.map((b) => b.l));
    const fReg = linReg(flag.map((b, i) => ({ x: i, y: b.c })));
    if (!fReg) continue;
    const fSlope = fReg.slope / p1;

    const fd0 = flag[0].d;
    const fd1 = flag[flag.length - 1].d;
    if (move >= 0.11 && fSlope <= 0.0012 && fLo >= p1 - (p1 - p0) * 0.45 && (fHi - fLo) / p1 <= 0.12) {
      return [{
        name: 'Bull Flag',
        bias: 'Bullish',
        confidence: clampConf(60 + Math.min(18, move * 70) + (1 - (fHi - fLo) / (p1 * 0.12)) * 10),
        status: bullStatus(last, fHi),
        window: `${pole.length + flagLen}D`,
        keyLevel: Number(fHi.toFixed(2)),
        keyLabel: 'Flag high',
        desc: `Sharp +${(move * 100).toFixed(0)}% flagpole followed by a tight ${flagLen}-day pause; upside continuation on breakout.`,
        overlay: {
          lines: [
            { kind: 'pole', pts: [{ d: pole[0].d, p: p0 }, { d: pole[pole.length - 1].d, p: p1 }] },
            { kind: 'solid', pts: [{ d: fd0, p: fHi }, { d: fd1, p: fHi }] },
            { kind: 'solid', pts: [{ d: fd0, p: fLo }, { d: fd1, p: fLo }] },
          ],
          fill: [{ d: fd0, p: fLo }, { d: fd0, p: fHi }, { d: fd1, p: fHi }, { d: fd1, p: fLo }],
        },
      }];
    }
    if (move <= -0.11 && fSlope >= -0.0012 && fHi <= p1 + (p0 - p1) * 0.45 && (fHi - fLo) / p1 <= 0.12) {
      return [{
        name: 'Bear Flag',
        bias: 'Bearish',
        confidence: clampConf(60 + Math.min(18, Math.abs(move) * 70) + (1 - (fHi - fLo) / (p1 * 0.12)) * 10),
        status: bearStatus(last, fLo),
        window: `${pole.length + flagLen}D`,
        keyLevel: Number(fLo.toFixed(2)),
        keyLabel: 'Flag low',
        desc: `Sharp ${(move * 100).toFixed(0)}% drop followed by a tight ${flagLen}-day pause; downside continuation on breakdown.`,
        overlay: {
          lines: [
            { kind: 'pole', pts: [{ d: pole[0].d, p: p0 }, { d: pole[pole.length - 1].d, p: p1 }] },
            { kind: 'solid', pts: [{ d: fd0, p: fHi }, { d: fd1, p: fHi }] },
            { kind: 'solid', pts: [{ d: fd0, p: fLo }, { d: fd1, p: fLo }] },
          ],
          fill: [{ d: fd0, p: fLo }, { d: fd0, p: fHi }, { d: fd1, p: fHi }, { d: fd1, p: fLo }],
        },
      }];
    }
  }
  return [];
}
