// Pure visual analytics geometry: Squarified Treemap Layout, Year x Month Returns Calendar Matrix,
// and Multi-Stock Rebased-100 Relative-Strength Overlay. Zero external dependencies.

import { finiteOr, parseStrictIsoDateMs, round1, round2 } from './planningMath.js';
import { isUsHolding } from './format.js';

// 1. Proportional Treemap Layout Engine (Binary-Split Squarified)
function partitionRect(items, x, y, w, h, out) {
  if (!items.length || w <= 0 || h <= 0) return;
  if (items.length === 1) {
    out.push({ ...items[0], x, y, w, h });
    return;
  }
  const total = items.reduce((a, it) => a + it.weight, 0);
  if (!(total > 0)) return;

  let acc = 0;
  let splitIdx = 1;
  const half = total / 2;
  for (let i = 0; i < items.length - 1; i += 1) {
    acc += items[i].weight;
    splitIdx = i + 1;
    if (acc >= half) break;
  }
  const left = items.slice(0, splitIdx);
  const right = items.slice(splitIdx);
  const leftSum = left.reduce((a, it) => a + it.weight, 0);
  const ratio = leftSum / total;

  if (w >= h) {
    const w1 = w * ratio;
    partitionRect(left, x, y, w1, h, out);
    partitionRect(right, x + w1, y, w - w1, h, out);
  } else {
    const h1 = h * ratio;
    partitionRect(left, x, y, w, h1, out);
    partitionRect(right, x, y + h1, w, h - h1, out);
  }
}

export function computeTreemapLayout(rawItems = [], width = 920, height = 460) {
  const W = Math.max(100, finiteOr(width, 920));
  const H = Math.max(100, finiteOr(height, 460));
  const clean = (Array.isArray(rawItems) ? rawItems : [])
    .filter((it) => it && finiteOr(it.weight, 0) > 0)
    .map((it) => ({ ...it, weight: finiteOr(it.weight, 0) }));
  if (!clean.length) return { sectors: [], tiles: [] };

  const bySec = new Map();
  for (const it of clean) {
    const sec = it.sector || 'Other';
    if (!bySec.has(sec)) bySec.set(sec, []);
    bySec.get(sec).push(it);
  }
  const secGroups = [...bySec.entries()]
    .map(([sector, items]) => ({
      sector,
      items: items.sort((a, b) => b.weight - a.weight),
      weight: items.reduce((a, x) => a + x.weight, 0),
    }))
    .sort((a, b) => b.weight - a.weight);

  const secRects = [];
  partitionRect(secGroups, 0, 0, W, H, secRects);

  const tiles = [];
  const sectors = secRects.map((sr) => {
    const pad = 2;
    const headerH = sr.h >= 46 && sr.w >= 70 ? 18 : 0;
    const innerX = sr.x + pad;
    const innerY = sr.y + pad + headerH;
    const innerW = Math.max(0, sr.w - pad * 2);
    const innerH = Math.max(0, sr.h - pad * 2 - headerH);
    const childTiles = [];
    partitionRect(sr.items, innerX, innerY, innerW, innerH, childTiles);
    for (const ct of childTiles) tiles.push(ct);
    return {
      sector: sr.sector,
      weight: sr.weight,
      x: sr.x,
      y: sr.y,
      w: sr.w,
      h: sr.h,
      headerH,
    };
  });

  return { sectors, tiles };
}

// 2. Year x Month Returns Calendar Matrix
export function computeMonthlyReturnsMatrix(series = []) {
  const clean = (Array.isArray(series) ? series : [])
    .filter((pt) => {
      if (!pt || typeof pt.day !== 'string') return false;
      const iso = pt.day.slice(0, 10);
      return Number.isFinite(parseStrictIsoDateMs(iso)) && finiteOr(pt.value, 0) > 0;
    })
    .map((pt) => ({ day: pt.day.slice(0, 10), value: finiteOr(pt.value, 0) }))
    .sort((a, b) => a.day.localeCompare(b.day));

  if (clean.length < 2) {
    return { years: [], bestMonth: null, worstMonth: null, positivePct: 0, totalMonths: 0 };
  }

  const byYm = new Map();
  for (const pt of clean) {
    const ym = pt.day.slice(0, 7);
    const cur = byYm.get(ym);
    if (!cur) byYm.set(ym, { ym, first: pt.value, last: pt.value });
    else cur.last = pt.value;
  }

  const ymKeys = [...byYm.keys()].sort();
  const yearMap = new Map();
  let prevClose = null;
  let bestMonth = null;
  let worstMonth = null;
  let posCount = 0;
  let totCount = 0;

  for (const ym of ymKeys) {
    const rec = byYm.get(ym);
    const base = prevClose != null && prevClose > 0 ? prevClose : rec.first;
    const retPct = base > 0 ? round2(((rec.last - base) / base) * 100) : 0;
    prevClose = rec.last;

    const yr = ym.slice(0, 4);
    const moIdx = Number(ym.slice(5, 7)) - 1;
    if (moIdx < 0 || moIdx > 11) continue;
    if (!yearMap.has(yr)) {
      yearMap.set(yr, { year: yr, months: Array(12).fill(null), compound: 1 });
    }
    const yRow = yearMap.get(yr);
    yRow.months[moIdx] = retPct;
    yRow.compound *= (1 + retPct / 100);

    totCount += 1;
    if (retPct >= 0) posCount += 1;
    if (!bestMonth || retPct > bestMonth.retPct) bestMonth = { ym, retPct };
    if (!worstMonth || retPct < worstMonth.retPct) worstMonth = { ym, retPct };
  }

  const years = [...yearMap.values()]
    .sort((a, b) => b.year.localeCompare(a.year))
    .map((y) => ({
      year: y.year,
      months: y.months,
      ytd: round2((y.compound - 1) * 100),
    }));

  return {
    years,
    bestMonth,
    worstMonth,
    positivePct: totCount > 0 ? round1((posCount / totCount) * 100) : 0,
    totalMonths: totCount,
  };
}

// 3. Multi-Stock Relative-Strength & Rebased-100 Overlay Engine
export function computeRelativeStrengthOverlay(stocks = [], chartMap = {}, rangeBars = 252) {
  const bareOf = (s) => {
    const us = isUsHolding(s);
    const sym = String(s.sym || '').trim().toUpperCase();
    return us ? sym.replace(/\.US$/i, '') : sym.replace(/\.(?:IN|NS|BO)$/i, '');
  };
  const mkKey = (s) => `${isUsHolding(s) ? 'US' : 'IN'}:${bareOf(s)}`;
  const seenKeys = new Set();
  const list = [];
  for (const s of Array.isArray(stocks) ? stocks : []) {
    if (!s?.sym) continue;
    const k = mkKey(s);
    if (seenKeys.has(k)) continue;
    seenKeys.add(k);
    list.push({ ...s, _key: k });
    if (list.length >= 5) break;
  }
  const symCounts = new Map();
  for (const s of list) {
    const bare = bareOf(s);
    symCounts.set(bare, (symCounts.get(bare) || 0) + 1);
  }
  const rawBars = finiteOr(rangeBars, 252);
  const barsLimit = rawBars > 5 ? Math.floor(rawBars) : 252;

  const maps = [];
  const dateCounts = new Map();
  for (const st of list) {
    const rawSer =
      (chartMap && Object.hasOwn(chartMap, st._key) ? chartMap[st._key] : null)
      || (chartMap && Object.hasOwn(chartMap, st.sym) ? chartMap[st.sym] : null)
      || st.series
      || [];
    if (!Array.isArray(rawSer) || rawSer.length < 5) continue;
    const sliced = rawSer.slice(-barsLimit);
    const m = new Map();
    for (const pt of sliced) {
      const d = Array.isArray(pt) && pt[0] ? String(pt[0]).slice(0, 10) : '';
      const c = Array.isArray(pt) ? finiteOr(pt[1], 0) : 0;
      if (Number.isFinite(parseStrictIsoDateMs(d)) && c > 0) {
        m.set(d, c);
      }
    }
    if (m.size >= 5) {
      const bare = bareOf(st);
      const dup = (symCounts.get(bare) || 0) > 1;
      const label = dup ? `${st.sym} (${isUsHolding(st) ? 'US' : 'IN'})` : st.sym;
      maps.push({ key: st._key, sym: st.sym, label, map: m });
      for (const d of m.keys()) {
        dateCounts.set(d, (dateCounts.get(d) || 0) + 1);
      }
    }
  }

  if (maps.length < 2) {
    return { dates: [], series: [], ratioPair: '', ratioSeries: [], ratioChangePct: 0 };
  }

  let commonDates = [...dateCounts.entries()]
    .filter(([, cnt]) => cnt === maps.length)
    .map(([d]) => d)
    .sort();
  if (commonDates.length < 10) {
    commonDates = [...dateCounts.keys()].sort();
  }

  const series = maps.map(({ key, sym, label, map }) => {
    let base = null;
    let last = null;
    let peak = 0;
    let maxDd = 0;
    const points = [];
    const drawdowns = [];
    for (const d of commonDates) {
      const px = map.get(d);
      if (px != null) last = px;
      if (last == null) {
        points.push(null);
        drawdowns.push(null);
        continue;
      }
      if (base == null) base = last;
      const rebased = (last / base) * 100;
      if (rebased > peak) peak = rebased;
      const dd = peak > 0 ? ((rebased - peak) / peak) * 100 : 0;
      if (dd < maxDd) maxDd = dd;
      points.push(round2(rebased));
      drawdowns.push(round2(dd));
    }
    const validPts = points.filter((v) => v != null);
    const totalRetPct = validPts.length >= 2 ? round2(validPts[validPts.length - 1] - 100) : 0;
    return { key, sym, label, points, drawdowns, totalRetPct, maxDdPct: round2(maxDd) };
  });

  const sA = series[0];
  const sB = series[1];
  const ratioSeries = [];
  let rBase = null;
  for (let i = 0; i < commonDates.length; i += 1) {
    const a = sA.points[i];
    const b = sB.points[i];
    if (a != null && a > 0 && b != null && b > 0) {
      const r = a / b;
      if (rBase == null) rBase = r;
      ratioSeries.push(round2((r / rBase) * 100));
    } else {
      ratioSeries.push(null);
    }
  }
  const validR = ratioSeries.filter((v) => v != null);
  const ratioChangePct = validR.length >= 2 ? round2(validR[validR.length - 1] - 100) : 0;

  return {
    dates: commonDates,
    series,
    ratioPair: `${sA.label} / ${sB.label}`,
    ratioSeries,
    ratioChangePct,
  };
}
