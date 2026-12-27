import { optNum } from './safePrimitives.js';

export const DEFAULT_MIN_ZOOM_BARS = 12;

function normalizeMinBars(minBars, n) {
  const raw = Number.isFinite(minBars) ? Math.floor(minBars) : DEFAULT_MIN_ZOOM_BARS;
  return Math.min(n, Math.max(2, raw));
}

export function clampZoomRange(range, total, minBars = DEFAULT_MIN_ZOOM_BARS) {
  const n = Number.isFinite(total) ? Math.max(0, Math.floor(total)) : 0;
  if (!range || typeof range !== 'object' || n <= 0) return null;
  const safeMin = normalizeMinBars(minBars, n);
  if (n <= safeMin) return null;
  const rawStart = optNum(range.start);
  const rawEnd = optNum(range.end);
  if (rawStart == null || rawEnd == null) return null;
  const span = Math.max(safeMin, Math.min(n, Math.round(rawEnd - rawStart)));
  if (span >= n) return null;
  const start = Math.max(0, Math.min(n - span, Math.round(rawStart)));
  return { start, end: start + span };
}

export function zoomRangeAt(range, total, factor, anchorFrac = 0.75, minBars = DEFAULT_MIN_ZOOM_BARS) {
  const n = Number.isFinite(total) ? Math.max(0, Math.floor(total)) : 0;
  const safeMin = normalizeMinBars(minBars, n);
  if (n <= safeMin || !Number.isFinite(factor) || factor <= 0) return null;
  if (factor === 1) return clampZoomRange(range, n, safeMin);
  const cur = clampZoomRange(range, n, safeMin) || { start: 0, end: n };
  const curSpan = cur.end - cur.start;
  if (factor < 1 && curSpan <= safeMin) return cur;
  const rawNext = factor < 1
    ? Math.min(curSpan - 1, Math.round(curSpan * factor))
    : Math.max(curSpan + 1, Math.round(curSpan * factor));
  const nextSpan = Math.max(safeMin, Math.min(n, rawNext));
  if (nextSpan >= n) return null;
  const frac = Number.isFinite(anchorFrac) ? Math.max(0, Math.min(1, anchorFrac)) : 0.75;
  const anchorIdx = cur.start + frac * curSpan;
  const nextStart = Math.round(anchorIdx - frac * nextSpan);
  return clampZoomRange({ start: nextStart, end: nextStart + nextSpan }, n, safeMin);
}

export function panZoomRange(range, total, deltaBars, minBars = DEFAULT_MIN_ZOOM_BARS) {
  const n = Number.isFinite(total) ? Math.max(0, Math.floor(total)) : 0;
  const safeMin = normalizeMinBars(minBars, n);
  if (!range || !Number.isFinite(deltaBars) || deltaBars === 0 || n <= 0) {
    return clampZoomRange(range, n, safeMin);
  }
  const cur = clampZoomRange(range, n, safeMin);
  if (!cur) return null;
  const span = cur.end - cur.start;
  const nextStart = Math.max(0, Math.min(n - span, cur.start + Math.round(deltaBars)));
  return { start: nextStart, end: nextStart + span };
}

export function reconcileZoomTotal(range, prevTotal, nextTotal, minBars = DEFAULT_MIN_ZOOM_BARS) {
  const n = Number.isFinite(nextTotal) ? Math.max(0, Math.floor(nextTotal)) : 0;
  if (!range || n <= 0) return null;
  const safeMin = normalizeMinBars(minBars, n);
  const prev = Number.isFinite(prevTotal) ? Math.max(0, Math.floor(prevTotal)) : 0;
  if (prev > 0 && n > prev && range.end >= prev) {
    const span = Math.max(2, range.end - range.start);
    return clampZoomRange({ start: n - span, end: n }, n, safeMin);
  }
  return clampZoomRange(range, n, safeMin);
}
