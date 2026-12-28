import { optNum } from './safePrimitives.js';
import {
  INTRADAY_BAR_SEC,
  INTRADAY_CLOSE_TICK_HHMM,
  INTRADAY_FIRST_BAR_HHMM,
  INTRADAY_HARD_CAP_DAYS,
  INTRADAY_LAST_BAR_HHMM,
  INTRADAY_MAX_DAYS,
  INTRADAY_PURGE_HHMM,
} from './intradayConstants.js';

const IST_OFFSET_SEC = 5 * 3600 + 30 * 60; // Asia/Kolkata is fixed UTC+05:30 (no DST)
const MIN_UNIX_SEC = 946_684_800; // 2000-01-01T00:00:00Z
const MAX_UNIX_SEC = 4_102_444_800; // 2100-01-01T00:00:00Z

export function round2(v) {
  return Number.isFinite(v) ? (Number(v.toFixed(2)) || 0) : null;
}

export function formatIstParts(tsSec) {
  const n = optNum(tsSec);
  if (n == null || n < MIN_UNIX_SEC || n > MAX_UNIX_SEC) return { istDate: '', istTime: '' };
  const iso = new Date((Math.floor(n) + IST_OFFSET_SEC) * 1000).toISOString();
  return { istDate: iso.slice(0, 10), istTime: iso.slice(11, 16) };
}

export function getIstDateAndHhmm(date = new Date()) {
  const d = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
  const iso = new Date(d.getTime() + IST_OFFSET_SEC * 1000).toISOString();
  const yestIso = new Date(d.getTime() + IST_OFFSET_SEC * 1000 - 86_400_000).toISOString();
  return {
    day: iso.slice(0, 10),
    yesterday: yestIso.slice(0, 10),
    hhmm: iso.slice(11, 16),
  };
}

/**
 * Determine whether a trade_date entry in the intraday trade book has expired and
 * should be deleted under the next-morning (08:30 IST) purge schedule.
 */
export function shouldPurgeTradeDate(tradeDate, nowDate = new Date()) {
  if (typeof tradeDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(tradeDate)) return true;
  const { day, yesterday, hhmm } = getIstDateAndHhmm(nowDate);
  if (hhmm >= INTRADAY_PURGE_HHMM) {
    return tradeDate < day;
  }
  return tradeDate < yesterday;
}

export function getPurgeCutoffDate(nowDate = new Date()) {
  const { day, yesterday, hhmm } = getIstDateAndHhmm(nowDate);
  return {
    cutoffExclusive: hhmm >= INTRADAY_PURGE_HHMM ? day : yesterday,
    todayIst: day,
    hhmm,
  };
}

function foldBucketChronologically(list) {
  const ordered = list.length > 1 ? [...list].sort((a, b) => a.rawTs - b.rawTs) : list;
  let h = ordered[0].h;
  let l = ordered[0].l;
  let c = ordered[0].c;
  let v = ordered[0].v;
  for (let i = 1; i < ordered.length; i += 1) {
    const s = ordered[i];
    if (s.h > h) h = s.h;
    if (s.l < l) l = s.l;
    c = s.c;
    if (s.v > v) v = s.v;
  }
  return { o: ordered[0].o, h, l, c, v };
}

/**
 * Normalize, deduplicate, sort, and strictly prune 5-minute OHLCV candles to at most
 * `maxDays` most recent distinct IST trading sessions (default: 3).
 *
 * Strictly enforces NSE regular-session 5-minute buckets (`09:15–15:25 IST`, `ts % 300 === 0`):
 * - Interim sub-5m live ticks (e.g., 2-minute pulls at 10:07 / 10:09) fold into the single
 *   current 5-minute bucket (`10:05`) in place without spawning interim bars or clobbering O/H/L/V.
 * - NSE closing-bell ticks (`15:30:00–15:30:59`) fold into the final `15:25` candle so no
 *   phantom 76th `15:30` candle is created.
 * - Out-of-session ticks (`< 09:15` or `> 15:25`) are dropped.
 *
 * Candle object shape: { ts, istDate, istTime, o, h, l, c, v }
 */
export function pruneCandlesToMaxDays(rawCandles, maxDays = INTRADAY_MAX_DAYS) {
  const safeMax = Math.max(1, Math.min(INTRADAY_HARD_CAP_DAYS, Math.floor(optNum(maxDays) ?? INTRADAY_MAX_DAYS)));
  const byBucket = new Map();
  let maxBucketTs = 0;

  for (const raw of Array.isArray(rawCandles) ? rawCandles : []) {
    if (!raw || typeof raw !== 'object') continue;
    const ts = optNum(raw.ts);
    const o = optNum(raw.o ?? raw.open);
    const h = optNum(raw.h ?? raw.high);
    const l = optNum(raw.l ?? raw.low);
    const c = optNum(raw.c ?? raw.close);
    const vRaw = optNum(raw.v ?? raw.volume);
    if (ts == null || ts <= 0 || o == null || h == null || l == null || c == null) continue;
    if (o <= 0 || h <= 0 || l <= 0 || c <= 0) continue;

    const tsInt = Math.floor(ts);
    let bucketTs = Math.floor(tsInt / INTRADAY_BAR_SEC) * INTRADAY_BAR_SEC;
    let isExact5m = tsInt % INTRADAY_BAR_SEC === 0;
    const rawParts = formatIstParts(tsInt);
    if (!rawParts.istDate || !rawParts.istTime) continue;

    // Fold 15:30:00–15:30:59 closing-bell ticks into the final 15:25 5-minute candle
    if (rawParts.istTime === INTRADAY_CLOSE_TICK_HHMM) {
      bucketTs -= INTRADAY_BAR_SEC;
      isExact5m = false;
    }

    const { istDate, istTime } = formatIstParts(bucketTs);
    if (!istDate || !istTime) continue;
    // Strictly allow only regular-session 5-minute NSE buckets (09:15–15:25 IST, max 75 bars/day)
    if (istTime < INTRADAY_FIRST_BAR_HHMM || istTime > INTRADAY_LAST_BAR_HHMM) continue;

    const hi = Math.max(o, h, l, c);
    const lo = Math.min(o, h, l, c);
    const v = vRaw != null && vRaw >= 0 ? Math.round(vRaw) : 0;
    // Single-tick quote snapshot (O=H=L=C, V=0): must update an active bar in place rather than clobbering OHLCV
    const isFlatTick = v === 0 && hi === lo;
    if (bucketTs > maxBucketTs) maxBucketTs = bucketTs;
    let bucketList = byBucket.get(bucketTs);
    if (!bucketList) {
      bucketList = [];
      byBucket.set(bucketTs, bucketList);
    }
    bucketList.push({ rawTs: tsInt, isExact5m, isFlatTick, o, h: hi, l: lo, c, v });
  }

  const normalized = [];
  for (const [bucketTs, list] of byBucket.entries()) {
    const { istDate, istTime } = formatIstParts(bucketTs);
    if (!istDate) continue;

    let lastExactIdx = -1;
    let lastNonFlatExactIdx = -1;
    for (let i = list.length - 1; i >= 0; i -= 1) {
      if (list[i].isExact5m) {
        if (lastExactIdx === -1) lastExactIdx = i;
        if (!list[i].isFlatTick && lastNonFlatExactIdx === -1) {
          lastNonFlatExactIdx = i;
          break;
        }
      }
    }

    const isFormingBucket = bucketTs === maxBucketTs;
    let chosen;

    if (!isFormingBucket) {
      // Completed 5m candle: prefer latest authoritative non-flat exact 5m bar,
      // falling back to latest exact 5m bar (e.g. circuit-locked flat candle), else chronological fold.
      const authIdx = lastNonFlatExactIdx >= 0 ? lastNonFlatExactIdx : lastExactIdx;
      chosen = authIdx >= 0 ? list[authIdx] : foldBucketChronologically(list);
    } else if (lastNonFlatExactIdx >= 0) {
      // Active forming 5m candle: anchor on latest real 5m OHLCV bar and fold any subsequent
      // 2-minute live ticks or flat snapshots in chronological rawTs order (keeping O/H/L/V intact).
      const base = list[lastNonFlatExactIdx];
      const tail = list.slice(lastNonFlatExactIdx + 1).sort((a, b) => a.rawTs - b.rawTs);
      let h = base.h;
      let l = base.l;
      let c = base.c;
      let v = base.v;
      for (let i = 0; i < tail.length; i += 1) {
        const s = tail[i];
        if (s.h > h) h = s.h;
        if (s.l < l) l = s.l;
        c = s.c;
        if (s.v > v) v = s.v;
      }
      chosen = { o: base.o, h, l, c, v };
    } else {
      // Active forming 5m candle built solely from interim live ticks / flat snapshots
      chosen = foldBucketChronologically(list);
    }

    normalized.push({
      ts: bucketTs,
      istDate,
      istTime,
      o: Number(chosen.o.toFixed(2)),
      h: Number(chosen.h.toFixed(2)),
      l: Number(chosen.l.toFixed(2)),
      c: Number(chosen.c.toFixed(2)),
      v: chosen.v,
    });
  }

  const sorted = normalized.sort((a, b) => a.ts - b.ts);
  if (!sorted.length) return { candles: [], days: [] };
  const allDays = [];
  for (const bar of sorted) {
    if (!allDays.length || allDays[allDays.length - 1] !== bar.istDate) {
      allDays.push(bar.istDate);
    }
  }
  const keptDays = allDays.slice(-safeMax);
  const keptSet = new Set(keptDays);
  const candles = sorted.filter((b) => keptSet.has(b.istDate));
  return { candles, days: keptDays };
}

function computeEmaArray(values, period) {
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

function computeWilderRsi(closes, period = 14) {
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

function computeWilderAtr(candles, period = 14) {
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

function computeWilderAdx(candles, period = 14) {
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

function computeSuperTrend(candles, atrArr, mult = 3.5) {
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

export function computeIntradayIndicators(candles) {
  const n = candles.length;
  const closes = candles.map((b) => b.c);
  const ema9 = computeEmaArray(closes, 9);
  const ema21 = computeEmaArray(closes, 21);
  const ema50 = computeEmaArray(closes, 50);
  const ema200 = computeEmaArray(closes, 200);
  const ema12 = computeEmaArray(closes, 12);
  const ema26 = computeEmaArray(closes, 26);
  const rsi14 = computeWilderRsi(closes, 14);
  const atr10 = computeWilderAtr(candles, 10);
  const atr14 = computeWilderAtr(candles, 14);
  const { adx: adx14, plusDi: plusDi14, minusDi: minusDi14 } = computeWilderAdx(candles, 14);
  const { stLine, stDir } = computeSuperTrend(candles, atr10, 3.5);

  // MACD (12, 26, 9)
  const macd = new Array(n).fill(null);
  const macdSig = new Array(n).fill(null);
  const macdHist = new Array(n).fill(null);
  const validMacd = [];
  const validMacdIdx = [];
  for (let i = 0; i < n; i += 1) {
    if (ema12[i] != null && ema26[i] != null) {
      macd[i] = ema12[i] - ema26[i];
      validMacd.push(macd[i]);
      validMacdIdx.push(i);
    }
  }
  if (validMacd.length >= 9) {
    const sigRaw = computeEmaArray(validMacd, 9);
    for (let j = 0; j < sigRaw.length; j += 1) {
      if (sigRaw[j] != null) {
        const idx = validMacdIdx[j];
        macdSig[idx] = sigRaw[j];
        macdHist[idx] = macd[idx] - sigRaw[j];
      }
    }
  }

  // Bollinger Bands (20, 2) + 20-bar Volume SMA
  const bbUp = new Array(n).fill(null);
  const bbMid = new Array(n).fill(null);
  const bbLo = new Array(n).fill(null);
  const volSma20 = new Array(n).fill(null);
  for (let i = 0; i < n; i += 1) {
    if (i >= 19) {
      let sumC = 0;
      let sumV = 0;
      for (let j = i - 19; j <= i; j += 1) {
        sumC += closes[j];
        sumV += candles[j].v;
      }
      const mean = sumC / 20;
      let varSum = 0;
      for (let j = i - 19; j <= i; j += 1) {
        const d = closes[j] - mean;
        varSum += d * d;
      }
      const sd = Math.sqrt(varSum / 20);
      bbMid[i] = mean;
      bbUp[i] = mean + 2 * sd;
      bbLo[i] = mean - 2 * sd;
      volSma20[i] = sumV / 20;
    } else {
      let sumV = 0;
      for (let j = 0; j <= i; j += 1) sumV += candles[j].v;
      volSma20[i] = sumV / (i + 1);
    }
  }

  // Strictly causal Session VWAP + Volume-Weighted VWAP StdDev, 15m ORB, Session Open,
  // Previous-Day High/Low/Close (PDC), Central Pivot Range (CPR), 5D Daily EMA & ADR%, and Time-of-Day Slot RVOL.
  const vwap = new Array(n).fill(null);
  const vwapStd = new Array(n).fill(null);
  const orbHigh = new Array(n).fill(null);
  const orbLow = new Array(n).fill(null);
  const sessionBarIdx = new Array(n).fill(0);
  const dayOpen = new Array(n).fill(null);
  const prevDayHigh = new Array(n).fill(null);
  const prevDayLow = new Array(n).fill(null);
  const prevDayClose = new Array(n).fill(null);
  const cprPivot = new Array(n).fill(null);
  const cprTc = new Array(n).fill(null);
  const cprBc = new Array(n).fill(null);
  const cprWidthPct = new Array(n).fill(null);
  const dailyEma5 = new Array(n).fill(null);
  const adr5Pct = new Array(n).fill(null);
  const slotRvol = new Array(n).fill(1);
  const dayHighSoFar = new Array(n).fill(null);
  const dayLowSoFar = new Array(n).fill(null);
  const adrUsed = new Array(n).fill(0.5);
  const bar15Trend = new Array(n).fill(0);
  const bbSqueeze = new Array(n).fill(false);

  const dayHist = []; // completed sessions { h, l, c, rangePct }
  const slotVolHist = new Map(); // istTime -> last up to 12 prior-session bar volumes
  let curDay = '';
  let cumPV = 0;
  let cumP2V = 0;
  let cumV = 0;
  let barInDay = 0;
  let curOrbHi = -Infinity;
  let curOrbLo = Infinity;
  let curOrbCount = 0;
  let curDayHi = -Infinity;
  let curDayLo = Infinity;
  let curDayClose = null;
  let curDayOpen = null;
  let curSlotVols = [];
  let pDayHi = null;
  let pDayLo = null;
  let pDayCl = null;
  let curCprPivot = null;
  let curCprTc = null;
  let curCprBc = null;
  let curCprWidthPct = null;
  let curDailyEma5 = null;
  let curAdr5Pct = null;
  let e15Fast = null;
  let e15Slow = null;

  for (let i = 0; i < n; i += 1) {
    const b = candles[i];
    if (b.istDate !== curDay) {
      if (curDay && i > 0) {
        pDayHi = curDayHi;
        pDayLo = curDayLo;
        pDayCl = candles[i - 1].c;
        const rangePct = pDayCl > 0 ? ((pDayHi - pDayLo) / pDayCl) * 100 : 0;
        dayHist.push({ h: pDayHi, l: pDayLo, c: pDayCl, rangePct });
        for (let sIdx = 0; sIdx < curSlotVols.length; sIdx += 1) {
          const [tm, vol] = curSlotVols[sIdx];
          let arr = slotVolHist.get(tm);
          if (!arr) {
            arr = [];
            slotVolHist.set(tm, arr);
          }
          arr.push(vol);
          if (arr.length > 12) arr.shift();
        }
        const piv = (pDayHi + pDayLo + pDayCl) / 3;
        const bc = (pDayHi + pDayLo) / 2;
        const tc = 2 * piv - bc;
        curCprPivot = piv;
        curCprTc = Math.max(tc, bc);
        curCprBc = Math.min(tc, bc);
        curCprWidthPct = piv > 0 ? ((curCprTc - curCprBc) / piv) * 100 : null;
        const win5 = dayHist.slice(-5);
        curAdr5Pct = win5.reduce((acc, x) => acc + x.rangePct, 0) / win5.length;
        curDailyEma5 = curDailyEma5 == null ? pDayCl : pDayCl * (2 / 6) + curDailyEma5 * (4 / 6);
      }
      curDay = b.istDate;
      cumPV = 0;
      cumP2V = 0;
      cumV = 0;
      barInDay = 0;
      curOrbHi = -Infinity;
      curOrbLo = Infinity;
      curOrbCount = 0;
      curDayHi = b.h;
      curDayLo = b.l;
      curDayClose = b.c;
      curSlotVols = [];
      // Only treat the first bar's open as official session open if it belongs to the opening bell window
      curDayOpen = typeof b.istTime === 'string' && b.istTime <= '09:20' ? b.o : null;
    } else {
      if (b.h > curDayHi) curDayHi = b.h;
      if (b.l < curDayLo) curDayLo = b.l;
      curDayClose = b.c;
    }

    if (typeof b.istTime === 'string' && b.istTime) {
      curSlotVols.push([b.istTime, b.v]);
      const histVols = slotVolHist.get(b.istTime);
      if (histVols && histVols.length >= 3) {
        let sumHist = 0;
        for (let k = 0; k < histVols.length; k += 1) sumHist += histVols[k];
        const avgSlot = sumHist / histVols.length;
        slotRvol[i] = avgSlot > 0 ? b.v / avgSlot : 1;
      }
    }

    dayOpen[i] = curDayOpen;
    dayHighSoFar[i] = Number.isFinite(curDayHi) ? curDayHi : b.h;
    dayLowSoFar[i] = Number.isFinite(curDayLo) ? curDayLo : b.l;
    prevDayHigh[i] = pDayHi;
    prevDayLow[i] = pDayLo;
    prevDayClose[i] = pDayCl;
    cprPivot[i] = curCprPivot;
    cprTc[i] = curCprTc;
    cprBc[i] = curCprBc;
    cprWidthPct[i] = curCprWidthPct;
    dailyEma5[i] = curDailyEma5;
    adr5Pct[i] = curAdr5Pct;
    if (curAdr5Pct != null && curAdr5Pct > 0 && curDayOpen != null && curDayOpen > 0 && Number.isFinite(curDayHi) && Number.isFinite(curDayLo)) {
      adrUsed[i] = (((curDayHi - curDayLo) / curDayOpen) * 100) / curAdr5Pct;
    }

    // Strictly causal 15-minute higher-timeframe trend (EMA8 vs EMA21 updated on completed 15m blocks: :10, :25, :40, :55)
    if (typeof b.istTime === 'string' && b.istTime.length >= 5) {
      const mm = Number(b.istTime.slice(3, 5));
      if (Number.isInteger(mm) && mm % 15 === 10) {
        if (e15Fast == null) {
          e15Fast = b.c;
          e15Slow = b.c;
        } else {
          e15Fast = b.c * (2 / 9) + e15Fast * (7 / 9);
          e15Slow = b.c * (2 / 22) + e15Slow * (20 / 22);
        }
      }
    }
    bar15Trend[i] = e15Fast != null && e15Slow != null
      ? (e15Fast > e15Slow ? 1 : e15Fast < e15Slow ? -1 : 0)
      : 0;

    // Strictly causal TTM Volatility Squeeze (Bollinger(20, 2) width tighter than Keltner 3.2*ATR)
    if (bbUp[i] != null && bbLo[i] != null && atr14[i] != null && atr14[i] > 0) {
      bbSqueeze[i] = (bbUp[i] - bbLo[i]) < (3.2 * atr14[i]);
    }

    const typical = (b.h + b.l + b.c) / 3;
    if (b.v > 0) {
      cumPV += typical * b.v;
      cumP2V += typical * typical * b.v;
      cumV += b.v;
      const mean = cumPV / cumV;
      vwap[i] = mean;
      vwapStd[i] = Math.sqrt(Math.max(0, cumP2V / cumV - mean * mean));
    } else {
      const mean = cumV > 0 ? cumPV / cumV : typical;
      vwap[i] = mean;
      vwapStd[i] = cumV > 0 ? Math.sqrt(Math.max(0, cumP2V / cumV - mean * mean)) : 0;
    }
    sessionBarIdx[i] = barInDay;
    const isOrbBar = typeof b.istTime === 'string' && b.istTime >= '09:15' && b.istTime <= '09:25';
    if (isOrbBar) {
      curOrbHi = Math.max(curOrbHi, b.h);
      curOrbLo = Math.min(curOrbLo, b.l);
      curOrbCount += 1;
    }
    if (curOrbCount > 0 && typeof b.istTime === 'string' && b.istTime >= '09:25' && Number.isFinite(curOrbHi) && Number.isFinite(curOrbLo)) {
      orbHigh[i] = curOrbHi;
      orbLow[i] = curOrbLo;
    }
    barInDay += 1;
  }

  return {
    vwap,
    vwapStd,
    ema9,
    ema21,
    ema50,
    ema200,
    rsi14,
    adx14,
    plusDi14,
    minusDi14,
    atr10,
    atr14,
    stLine,
    stDir,
    bbUp,
    bbMid,
    bbLo,
    macd,
    macdSig,
    macdHist,
    volSma20,
    slotRvol,
    orbHigh,
    orbLow,
    sessionBarIdx,
    dayOpen,
    prevDayHigh,
    prevDayLow,
    prevDayClose,
    cprPivot,
    cprTc,
    cprBc,
    cprWidthPct,
    dailyEma5,
    adr5Pct,
    dayHighSoFar,
    dayLowSoFar,
    adrUsed,
    bar15Trend,
    bbSqueeze,
  };
}

/**
 * Compute strictly causal Nifty 50 cross-sectional intraday market breadth and index tape metrics
 * at every 5-minute bar timestamp (`aboveVwapPct`, `niftyRetOpenPct`, `niftyGapPct`, `nifty15mMomPct`, `count`)
 * across all available Nifty 50 candle series.
 */
export function computeIntradayMarketBreadth(rows, indicatorsBySym = null) {
  const agg = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    const candles = row?.candles;
    if (!Array.isArray(candles) || !candles.length) continue;
    const ind = indicatorsBySym?.get(row.sym) || computeIntradayIndicators(candles);
    const vwapArr = ind?.vwap;
    const dOpArr = ind?.dayOpen;
    const pdcArr = ind?.prevDayClose;
    for (let i = 0; i < candles.length; i += 1) {
      const b = candles[i];
      if (!b || !Number.isFinite(b.ts)) continue;
      let rec = agg.get(b.ts);
      if (!rec) {
        rec = { day: b.istDate || '', n: 0, abVwap: 0, sumRetOpen: 0, openCnt: 0, sumGap: 0, gapCnt: 0 };
        agg.set(b.ts, rec);
      }
      rec.n += 1;
      const vw = vwapArr ? vwapArr[i] : null;
      if (vw != null && b.c > vw) rec.abVwap += 1;
      const dOp = dOpArr ? dOpArr[i] : null;
      const pdc = pdcArr ? pdcArr[i] : null;
      if (dOp != null && dOp > 0) {
        rec.openCnt += 1;
        rec.sumRetOpen += ((b.c - dOp) / dOp) * 100;
        if (pdc != null && pdc > 0) {
          rec.gapCnt += 1;
          rec.sumGap += ((dOp - pdc) / pdc) * 100;
        }
      }
    }
  }
  const sortedTs = [...agg.keys()].sort((a, b) => a - b);
  const out = new Map();
  for (let k = 0; k < sortedTs.length; k += 1) {
    const ts = sortedTs[k];
    const rec = agg.get(ts);
    const aboveVwapPct = rec.n > 0 ? (Number(((rec.abVwap / rec.n) * 100).toFixed(1)) || 0) : 50;
    const niftyRetOpenPct = rec.openCnt > 0 ? (Number((rec.sumRetOpen / rec.openCnt).toFixed(3)) || 0) : 0;
    const niftyGapPct = rec.gapCnt > 0 ? (Number((rec.sumGap / rec.gapCnt).toFixed(3)) || 0) : 0;
    let nifty15mMomPct = 0;
    if (k >= 3) {
      const prev = out.get(sortedTs[k - 3]);
      if (prev && prev.day === rec.day) {
        nifty15mMomPct = Number((niftyRetOpenPct - prev.niftyRetOpenPct).toFixed(3)) || 0;
      }
    }
    out.set(ts, {
      day: rec.day,
      aboveVwapPct,
      niftyRetOpenPct,
      niftyGapPct,
      nifty15mMomPct,
      count: rec.n,
    });
  }
  return out;
}
