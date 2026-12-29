// Pure OHLCV technical indicator kernels shared by intradayIndicators.js (Node + browser).

export function computeEmaArray(values, period) {
  const n = values.length;
  const out = new Array(n).fill(null);
  if (n < period || period < 1) return out;
  let sum = 0;
  for (let i = 0; i < period; i += 1) sum += values[i];
  let ema = sum / period;
  out[period - 1] = ema;
  const k = 2 / (period + 1);
  for (let i = period; i < n; i += 1) {
    ema = values[i] * k + ema * (1 - k);
    out[i] = ema;
  }
  return out;
}

export function computeWilderRsi(closes, period = 14) {
  const n = closes.length;
  const out = new Array(n).fill(null);
  if (n <= period) return out;
  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= period; i += 1) {
    const d = closes[i] - closes[i - 1];
    if (d > 0) gainSum += d;
    else lossSum += -d;
  }
  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;
  out[period] = avgLoss === 0 ? (avgGain === 0 ? 50 : 100) : 100 - 100 / (1 + avgGain / avgLoss);
  for (let i = period + 1; i < n; i += 1) {
    const d = closes[i] - closes[i - 1];
    const g = d > 0 ? d : 0;
    const l = d < 0 ? -d : 0;
    avgGain = (avgGain * (period - 1) + g) / period;
    avgLoss = (avgLoss * (period - 1) + l) / period;
    out[i] = avgLoss === 0 ? (avgGain === 0 ? 50 : 100) : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

export function computeWilderAtr(candles, period = 14) {
  const n = candles.length;
  const out = new Array(n).fill(null);
  if (n < period) return out;
  const trs = new Array(n);
  for (let i = 0; i < n; i += 1) {
    const b = candles[i];
    if (i === 0) {
      trs[i] = b.h - b.l;
    } else {
      const pc = candles[i - 1].c;
      trs[i] = Math.max(b.h - b.l, Math.abs(b.h - pc), Math.abs(b.l - pc));
    }
  }
  let sum = 0;
  for (let i = 0; i < period; i += 1) sum += trs[i];
  let atr = sum / period;
  out[period - 1] = atr;
  for (let i = period; i < n; i += 1) {
    atr = (atr * (period - 1) + trs[i]) / period;
    out[i] = atr;
  }
  return out;
}

export function computeWilderAdx(candles, period = 14) {
  const n = candles.length;
  const adx = new Array(n).fill(null);
  const plusDi = new Array(n).fill(null);
  const minusDi = new Array(n).fill(null);
  if (n < period * 2) return { adx, plusDi, minusDi };
  const tr = new Array(n).fill(0);
  const pdm = new Array(n).fill(0);
  const mdm = new Array(n).fill(0);
  for (let i = 1; i < n; i += 1) {
    const b = candles[i];
    const p = candles[i - 1];
    tr[i] = Math.max(b.h - b.l, Math.abs(b.h - p.c), Math.abs(b.l - p.c));
    const up = b.h - p.h;
    const dn = p.l - b.l;
    pdm[i] = up > dn && up > 0 ? up : 0;
    mdm[i] = dn > up && dn > 0 ? dn : 0;
  }
  let sTr = 0;
  let sP = 0;
  let sM = 0;
  for (let i = 1; i <= period; i += 1) {
    sTr += tr[i];
    sP += pdm[i];
    sM += mdm[i];
  }
  const dx = new Array(n).fill(null);
  for (let i = period; i < n; i += 1) {
    if (i > period) {
      sTr = sTr - sTr / period + tr[i];
      sP = sP - sP / period + pdm[i];
      sM = sM - sM / period + mdm[i];
    }
    if (sTr > 0) {
      const pi = (sP / sTr) * 100;
      const mi = (sM / sTr) * 100;
      plusDi[i] = pi;
      minusDi[i] = mi;
      dx[i] = pi + mi > 0 ? (Math.abs(pi - mi) / (pi + mi)) * 100 : 0;
    } else {
      plusDi[i] = 0;
      minusDi[i] = 0;
      dx[i] = 0;
    }
  }
  let adxSum = 0;
  let cnt = 0;
  let prevAdx = null;
  for (let i = period; i < n; i += 1) {
    if (dx[i] == null) continue;
    if (cnt < period) {
      adxSum += dx[i];
      cnt += 1;
      if (cnt === period) {
        prevAdx = adxSum / period;
        adx[i] = prevAdx;
      }
    } else if (prevAdx != null) {
      prevAdx = (prevAdx * (period - 1) + dx[i]) / period;
      adx[i] = prevAdx;
    }
  }
  return { adx, plusDi, minusDi };
}

export function computeSuperTrend(candles, atrArr, mult = 3.5) {
  const n = candles.length;
  const line = new Array(n).fill(null);
  const dir = new Array(n).fill(0);
  const finalUp = new Array(n).fill(null);
  const finalLo = new Array(n).fill(null);

  for (let i = 0; i < n; i += 1) {
    const atr = atrArr[i];
    if (atr == null || !Number.isFinite(atr)) continue;
    const b = candles[i];
    const hl2 = (b.h + b.l) / 2;
    const basicUp = hl2 + mult * atr;
    const basicLo = hl2 - mult * atr;

    if (i === 0 || finalUp[i - 1] == null) {
      finalUp[i] = basicUp;
      finalLo[i] = basicLo;
      dir[i] = b.c >= hl2 ? 1 : -1;
      line[i] = dir[i] === 1 ? finalLo[i] : finalUp[i];
      continue;
    }

    const prevC = candles[i - 1].c;
    finalUp[i] = basicUp < finalUp[i - 1] || prevC > finalUp[i - 1] ? basicUp : finalUp[i - 1];
    finalLo[i] = basicLo > finalLo[i - 1] || prevC < finalLo[i - 1] ? basicLo : finalLo[i - 1];

    const prevDir = dir[i - 1] || 1;
    if (prevDir === 1) {
      dir[i] = b.c < finalLo[i] ? -1 : 1;
    } else {
      dir[i] = b.c > finalUp[i] ? 1 : -1;
    }
    line[i] = dir[i] === 1 ? finalLo[i] : finalUp[i];
  }
  return { stLine: line, stDir: dir };
}
