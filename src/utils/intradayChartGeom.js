import {
  INTRADAY_BAR_SEC,
  INTRADAY_CLOSE_TICK_HHMM,
  INTRADAY_FIRST_BAR_HHMM,
  INTRADAY_LAST_BAR_HHMM,
} from './intradayConstants.js';
import { formatIstParts } from './intradayIndicators.js';
import { optNum } from './safePrimitives.js';

export const CHART_W = 920;
export const CHART_H = 400;
export const CHART_PAD = { top: 24, right: 68, bottom: 32, left: 16 };
export const CHART_INNER_W = CHART_W - CHART_PAD.left - CHART_PAD.right;

export const volFmt = new Intl.NumberFormat('en-IN', { notation: 'compact', maximumFractionDigits: 1 });
const candlePxFmt = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function fmtCandlePx(v) {
  const n = optNum(v);
  if (n == null) return '—';
  const r = Math.round(n * 100) / 100;
  if (r === 0) return `₹${candlePxFmt.format(0)}`;
  return `${r < 0 ? '−' : ''}₹${candlePxFmt.format(Math.abs(r))}`;
}

export function fmtSigned(v, suf = '%') {
  const n = optNum(v);
  if (n == null) return '—';
  const r = Math.round(n * 100) / 100;
  const safe = r === 0 ? 0 : r;
  return `${safe >= 0 ? '+' : ''}${safe.toFixed(2)}${suf}`;
}

export function buildLinePath(values, xOf, yOf, breakDays = null) {
  let d = '';
  let penDown = false;
  for (let i = 0; i < values.length; i += 1) {
    const v = values[i];
    const breakHere = breakDays && i > 0 && breakDays[i] !== breakDays[i - 1];
    if (v == null || !Number.isFinite(v)) {
      penDown = false;
      continue;
    }
    const x = xOf(i).toFixed(1);
    const y = yOf(v).toFixed(1);
    if (!penDown || breakHere) {
      d += `M${x},${y}`;
      penDown = true;
    } else {
      d += `L${x},${y}`;
    }
  }
  return d;
}

export function buildSegmentedSuperTrendPaths(stLine, stDir, xOf, yOf, days) {
  const segs = [];
  let curDir = 0;
  let curD = '';
  for (let i = 0; i < stLine.length; i += 1) {
    const v = stLine[i];
    const dir = stDir[i] || 0;
    const dayBreak = i > 0 && days[i] !== days[i - 1];
    if (v == null || !Number.isFinite(v) || dir === 0) {
      if (curD) segs.push({ dir: curDir, d: curD });
      curD = '';
      curDir = 0;
      continue;
    }
    const x = xOf(i).toFixed(1);
    const y = yOf(v).toFixed(1);
    if (dir !== curDir || dayBreak || !curD) {
      if (curD) segs.push({ dir: curDir, d: curD });
      curDir = dir;
      curD = `M${x},${y}`;
    } else {
      curD += `L${x},${y}`;
    }
  }
  if (curD) segs.push({ dir: curDir, d: curD });
  return segs;
}

export function buildBandAreaPath(upArr, loArr, xOf, yOf, dayArr = null) {
  let out = '';
  let topPts = [];
  let botPts = [];
  let prevDay = null;
  const flush = () => {
    if (topPts.length >= 2) {
      out += `M${topPts.join('L')}L${botPts.reverse().join('L')}Z`;
    }
    topPts = [];
    botPts = [];
  };
  for (let i = 0; i < upArr.length; i += 1) {
    const u = upArr[i];
    const l = loArr[i];
    const day = dayArr ? dayArr[i] : null;
    if (dayArr && prevDay != null && day !== prevDay) {
      flush();
    }
    if (u != null && l != null && Number.isFinite(u) && Number.isFinite(l)) {
      const x = xOf(i).toFixed(1);
      topPts.push(`${x},${yOf(u).toFixed(1)}`);
      botPts.push(`${x},${yOf(l).toFixed(1)}`);
      prevDay = day;
    } else {
      flush();
      prevDay = null;
    }
  }
  flush();
  return out;
}

/**
 * Defensive client-side 5-minute alignment guard: guarantees the chart never renders sub-5m
 * interim candles or phantom 15:30 closing ticks, while preserving an O(N) zero-copy fast path
 * for already-aligned server payloads.
 */
export function alignIntraday5mSeries(rawCandles, rawDays, rawOverlays, rawSignals) {
  const safeCandles = Array.isArray(rawCandles) ? rawCandles : [];
  if (safeCandles.length === 0) {
    return { candles: [], days: [], overlays: {}, signals: [] };
  }
  const safeDays = Array.isArray(rawDays) ? rawDays : [];
  const safeOverlays = rawOverlays && typeof rawOverlays === 'object' ? rawOverlays : {};
  const safeSignals = Array.isArray(rawSignals) ? rawSignals : [];

  let clean = safeDays.length > 0;
  let prevTs = -Infinity;
  const distinctDays = [];
  for (let i = 0; clean && i < safeCandles.length; i += 1) {
    const b = safeCandles[i];
    if (
      !b ||
      typeof b.ts !== 'number' ||
      !Number.isFinite(b.ts) ||
      b.ts < 946_684_800 ||
      b.ts > 4_102_444_800 ||
      b.ts <= prevTs ||
      b.ts % INTRADAY_BAR_SEC !== 0 ||
      typeof b.istDate !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}$/.test(b.istDate) ||
      typeof b.istTime !== 'string' ||
      b.istTime < INTRADAY_FIRST_BAR_HHMM ||
      b.istTime > INTRADAY_LAST_BAR_HHMM ||
      typeof b.o !== 'number' || !Number.isFinite(b.o) || b.o <= 0 ||
      typeof b.h !== 'number' || !Number.isFinite(b.h) || b.h <= 0 ||
      typeof b.l !== 'number' || !Number.isFinite(b.l) || b.l <= 0 ||
      typeof b.c !== 'number' || !Number.isFinite(b.c) || b.c <= 0 ||
      typeof b.v !== 'number' || !Number.isFinite(b.v) || b.v < 0 ||
      b.h < b.o || b.h < b.c || b.h < b.l || b.l > b.o || b.l > b.c
    ) {
      clean = false;
      break;
    }
    if (!distinctDays.length || distinctDays[distinctDays.length - 1] !== b.istDate) {
      distinctDays.push(b.istDate);
    }
    prevTs = b.ts;
  }
  if (clean) {
    if (
      safeDays.length !== distinctDays.length ||
      !distinctDays.every((d, idx) => safeDays[idx] === d)
    ) {
      clean = false;
    }
  }
  if (clean) {
    const len = safeCandles.length;
    for (let i = 0; i < safeSignals.length; i += 1) {
      const s = safeSignals[i];
      if (
        !s ||
        typeof s !== 'object' ||
        !Number.isInteger(s.idx) ||
        s.idx < 0 ||
        s.idx >= len ||
        (s.exitIdx != null && (!Number.isInteger(s.exitIdx) || s.exitIdx < 0 || s.exitIdx >= len))
      ) {
        clean = false;
        break;
      }
    }
  }
  if (clean) {
    return { candles: safeCandles, days: safeDays, overlays: safeOverlays, signals: safeSignals };
  }

  const byBucket = new Map();
  const bucketOrder = [];
  for (let i = 0; i < safeCandles.length; i += 1) {
    const b = safeCandles[i];
    const ts = optNum(b?.ts);
    const o = optNum(b?.o);
    const h = optNum(b?.h);
    const l = optNum(b?.l);
    const c = optNum(b?.c);
    if (ts == null || o == null || h == null || l == null || c == null) continue;
    if (o <= 0 || h <= 0 || l <= 0 || c <= 0) continue;
    const tsInt = Math.floor(ts);
    const rawParts = formatIstParts(tsInt);
    if (!rawParts.istDate || !rawParts.istTime) continue;
    let bucketTs = Math.floor(tsInt / INTRADAY_BAR_SEC) * INTRADAY_BAR_SEC;
    if (rawParts.istTime === INTRADAY_CLOSE_TICK_HHMM) bucketTs -= INTRADAY_BAR_SEC;
    const { istDate, istTime } = formatIstParts(bucketTs);
    if (!istDate || !istTime || istTime < INTRADAY_FIRST_BAR_HHMM || istTime > INTRADAY_LAST_BAR_HHMM) continue;
    const hi = Math.max(o, h, l, c);
    const lo = Math.min(o, h, l, c);
    const vRaw = optNum(b?.v);
    const v = vRaw != null && vRaw >= 0 ? vRaw : 0;
    const existing = byBucket.get(bucketTs);
    if (!existing) {
      const entry = {
        candle: { ...b, ts: bucketTs, istDate, istTime, o, h: hi, l: lo, c, v },
        firstTs: tsInt,
        lastTs: tsInt,
        srcIdx: i,
        srcIndices: [i],
      };
      byBucket.set(bucketTs, entry);
      bucketOrder.push(bucketTs);
    } else {
      const isEarlier = tsInt < existing.firstTs;
      const isLaterOrEq = tsInt >= existing.lastTs;
      existing.candle = {
        ...existing.candle,
        o: isEarlier ? o : existing.candle.o,
        h: Math.max(existing.candle.h, hi),
        l: Math.min(existing.candle.l, lo),
        c: isLaterOrEq ? c : existing.candle.c,
        v: Math.max(existing.candle.v, v),
      };
      if (isEarlier) existing.firstTs = tsInt;
      if (isLaterOrEq) {
        existing.lastTs = tsInt;
        existing.srcIdx = i;
      }
      existing.srcIndices.push(i);
    }
  }

  bucketOrder.sort((a, b) => a - b);
  const candles = [];
  const days = [];
  const srcIndices = [];
  const oldToNewIdx = new Map();
  for (let k = 0; k < bucketOrder.length; k += 1) {
    const entry = byBucket.get(bucketOrder[k]);
    candles.push(entry.candle);
    srcIndices.push(entry.srcIdx);
    for (const si of entry.srcIndices) oldToNewIdx.set(si, k);
    if (!days.length || days[days.length - 1] !== entry.candle.istDate) {
      days.push(entry.candle.istDate);
    }
  }
  const remapArr = (arr) => (Array.isArray(arr) ? srcIndices.map((idx) => arr[idx] ?? null) : []);
  const overlays = {};
  for (const key of Object.keys(safeOverlays)) {
    overlays[key] = remapArr(safeOverlays[key]);
  }
  const signals = safeSignals
    .map((s) => {
      if (!s || typeof s !== 'object') return null;
      const newIdx = oldToNewIdx.get(s.idx);
      if (newIdx == null) return null;
      return {
        ...s,
        idx: newIdx,
        exitIdx: s.exitIdx != null ? (oldToNewIdx.get(s.exitIdx) ?? null) : null,
      };
    })
    .filter(Boolean);
  return { candles, days, overlays, signals };
}

export function computeIntradayChartGeometry(
  candles,
  sliced,
  { showVwap, showEma, showEma200, showCpr, showSuperTrend, showBb, showOrb, showPdc, innerW, priceH, padLeft, padTop }
) {
  if (!Array.isArray(candles) || !candles.length) return null;
  const vwapArr = Array.isArray(sliced?.vwap) ? sliced.vwap : [];
  const ema9Arr = Array.isArray(sliced?.ema9) ? sliced.ema9 : [];
  const ema21Arr = Array.isArray(sliced?.ema21) ? sliced.ema21 : [];
  const ema200Arr = Array.isArray(sliced?.ema200) ? sliced.ema200 : [];
  const cprTcArr = Array.isArray(sliced?.cprTc) ? sliced.cprTc : [];
  const cprBcArr = Array.isArray(sliced?.cprBc) ? sliced.cprBc : [];
  const stLineArr = Array.isArray(sliced?.stLine) ? sliced.stLine : [];
  const stDirArr = Array.isArray(sliced?.stDir) ? sliced.stDir : [];
  const bbUpArr = Array.isArray(sliced?.bbUp) ? sliced.bbUp : [];
  const bbMidArr = Array.isArray(sliced?.bbMid) ? sliced.bbMid : [];
  const bbLoArr = Array.isArray(sliced?.bbLo) ? sliced.bbLo : [];
  const orbHiArr = Array.isArray(sliced?.orbHigh) ? sliced.orbHigh : [];
  const orbLoArr = Array.isArray(sliced?.orbLow) ? sliced.orbLow : [];
  const pdcArr = Array.isArray(sliced?.prevDayClose) ? sliced.prevDayClose : [];
  const keptDays = Array.isArray(sliced?.keptDays) ? sliced.keptDays : [];

  let lo = Infinity;
  let hi = -Infinity;
  let maxVol = 0;
  for (let i = 0; i < candles.length; i += 1) {
    const b = candles[i];
    if (!b || !Number.isFinite(b.l) || !Number.isFinite(b.h)) continue;
    if (b.l < lo) lo = b.l;
    if (b.h > hi) hi = b.h;
    if (Number.isFinite(b.v) && b.v > maxVol) maxVol = b.v;
    if (showVwap && Number.isFinite(vwapArr[i])) {
      lo = Math.min(lo, vwapArr[i]);
      hi = Math.max(hi, vwapArr[i]);
    }
    if (showEma) {
      if (Number.isFinite(ema9Arr[i])) { lo = Math.min(lo, ema9Arr[i]); hi = Math.max(hi, ema9Arr[i]); }
      if (Number.isFinite(ema21Arr[i])) { lo = Math.min(lo, ema21Arr[i]); hi = Math.max(hi, ema21Arr[i]); }
    }
    if (showEma200 && Number.isFinite(ema200Arr[i])) {
      lo = Math.min(lo, ema200Arr[i]);
      hi = Math.max(hi, ema200Arr[i]);
    }
    if (showCpr) {
      if (Number.isFinite(cprBcArr[i])) lo = Math.min(lo, cprBcArr[i]);
      if (Number.isFinite(cprTcArr[i])) hi = Math.max(hi, cprTcArr[i]);
    }
    if (showSuperTrend && Number.isFinite(stLineArr[i])) {
      lo = Math.min(lo, stLineArr[i]);
      hi = Math.max(hi, stLineArr[i]);
    }
    if (showBb) {
      if (Number.isFinite(bbLoArr[i])) lo = Math.min(lo, bbLoArr[i]);
      if (Number.isFinite(bbUpArr[i])) hi = Math.max(hi, bbUpArr[i]);
    }
    if (showOrb) {
      if (Number.isFinite(orbLoArr[i])) lo = Math.min(lo, orbLoArr[i]);
      if (Number.isFinite(orbHiArr[i])) hi = Math.max(hi, orbHiArr[i]);
    }
    if (showPdc && Number.isFinite(pdcArr[i])) {
      lo = Math.min(lo, pdcArr[i]);
      hi = Math.max(hi, pdcArr[i]);
    }
  }
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return null;
  const span = Math.max(hi - lo, hi * 0.004 || 1);
  const minY = lo - span * 0.08;
  const maxY = hi + span * 0.08;

  const slot = innerW / Math.max(candles.length, 1);
  const candleW = Math.max(1.8, Math.min(11, slot * 0.66));
  const xOf = (i) => padLeft + slot * (i + 0.5);
  const yOf = (v) => padTop + ((maxY - v) / (maxY - minY || 1)) * priceH;

  const dayArr = candles.map((c) => (typeof c?.istDate === 'string' ? c.istDate : ''));
  const dayStarts = [];
  for (let i = 0; i < candles.length; i += 1) {
    const dt = dayArr[i];
    if (!dt) continue;
    if (!dayStarts.length || dt !== dayStarts[dayStarts.length - 1].date) {
      dayStarts.push({ idx: i, date: dt, x: xOf(i) });
    }
  }

  const yTicks = [];
  for (let t = 0; t <= 4; t += 1) {
    const val = minY + ((maxY - minY) * t) / 4;
    yTicks.push({ val, y: yOf(val) });
  }

  const multiDay = keptDays.length > 1;
  const xTicks = [];
  const maxTicks = multiDay ? 6 : 8;
  const step = Math.max(1, Math.ceil(candles.length / maxTicks));
  for (let i = 0; i < candles.length; i += step) {
    const c = candles[i];
    if (!c || typeof c.istDate !== 'string' || typeof c.istTime !== 'string') continue;
    xTicks.push({
      idx: i,
      x: xOf(i),
      label: multiDay ? `${c.istDate.slice(5)} ${c.istTime}` : c.istTime,
    });
  }

  return {
    minY,
    maxY,
    maxVol: Math.max(maxVol, 1),
    slot,
    candleW,
    xOf,
    yOf,
    dayStarts,
    yTicks,
    xTicks,
    vwapPath: showVwap ? buildLinePath(vwapArr, xOf, yOf, dayArr) : '',
    ema9Path: showEma ? buildLinePath(ema9Arr, xOf, yOf) : '',
    ema21Path: showEma ? buildLinePath(ema21Arr, xOf, yOf) : '',
    ema200Path: showEma200 ? buildLinePath(ema200Arr, xOf, yOf) : '',
    cprArea: showCpr ? buildBandAreaPath(cprTcArr, cprBcArr, xOf, yOf, dayArr) : '',
    cprTcPath: showCpr ? buildLinePath(cprTcArr, xOf, yOf, dayArr) : '',
    cprBcPath: showCpr ? buildLinePath(cprBcArr, xOf, yOf, dayArr) : '',
    stSegs: showSuperTrend ? buildSegmentedSuperTrendPaths(stLineArr, stDirArr, xOf, yOf, dayArr) : [],
    bbArea: showBb ? buildBandAreaPath(bbUpArr, bbLoArr, xOf, yOf) : '',
    bbUpPath: showBb ? buildLinePath(bbUpArr, xOf, yOf) : '',
    bbMidPath: showBb ? buildLinePath(bbMidArr, xOf, yOf) : '',
    bbLoPath: showBb ? buildLinePath(bbLoArr, xOf, yOf) : '',
    orbHiPath: showOrb ? buildLinePath(orbHiArr, xOf, yOf, dayArr) : '',
    orbLoPath: showOrb ? buildLinePath(orbLoArr, xOf, yOf, dayArr) : '',
    pdcPath: showPdc ? buildLinePath(pdcArr, xOf, yOf, dayArr) : '',
  };
}
