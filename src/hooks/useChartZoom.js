import { useCallback, useEffect, useRef, useState } from 'react';
import {
  DEFAULT_MIN_ZOOM_BARS,
  clampZoomRange,
  panZoomRange,
  reconcileZoomTotal,
  zoomRangeAt,
} from '../utils/chartZoom';

const ZOOM_IN_FACTOR = 0.65;
const ZOOM_OUT_FACTOR = 1 / 0.65;

/**
 * Interactive zoom & drag-pan viewport controller for SVG candlestick/price charts.
 * Supports toolbar buttons, Ctrl/Cmd + wheel / trackpad pinch zoom, horizontal drag pan,
 * trackpad horizontal pan, double-click reset, and live-bar right-edge auto-follow.
 */
export function useChartZoom({
  total = 0,
  resetKey = '',
  minBars = DEFAULT_MIN_ZOOM_BARS,
  svgWidth = 920,
  padLeft = 16,
  innerW = 836,
} = {}) {
  const safeTotal = Number.isFinite(total) ? Math.max(0, Math.floor(total)) : 0;
  const safeMinRaw = Number.isFinite(minBars) ? Math.max(2, Math.floor(minBars)) : DEFAULT_MIN_ZOOM_BARS;
  const safeMin = Math.min(safeTotal, safeMinRaw);

  const [range, setRange] = useState(null);
  const [isDragging, setIsDragging] = useState(false);
  const [svgEl, setSvgEl] = useState(null);
  const svgRef = useCallback((node) => { setSvgEl(node || null); }, []);
  const prevTotalRef = useRef(safeTotal);
  const prevKeyRef = useRef(resetKey);
  const dragRef = useRef(null);
  const pinchRef = useRef(null);
  const wheelPanAccumRef = useRef(0);
  const latestRef = useRef({ range: null, total: safeTotal, minBars: safeMin, svgWidth, padLeft, innerW });

  // Prevent 1-frame stale zoom flash synchronously on the render where resetKey changes
  const activeRange = prevKeyRef.current !== resetKey ? null : range;
  const clamped = clampZoomRange(activeRange, safeTotal, safeMin);
  const viewStart = clamped ? clamped.start : 0;
  const viewEnd = clamped ? clamped.end : safeTotal;
  const visibleCount = Math.max(0, viewEnd - viewStart);
  const isZoomed = Boolean(clamped);

  latestRef.current = { range: clamped, total: safeTotal, minBars: safeMin, svgWidth, padLeft, innerW };

  // Reset zoom & active drag state when stock or timeframe changes; otherwise smoothly follow newly appended live bars
  useEffect(() => {
    if (prevKeyRef.current !== resetKey) {
      prevKeyRef.current = resetKey;
      prevTotalRef.current = safeTotal;
      dragRef.current = null;
      wheelPanAccumRef.current = 0;
      setIsDragging(false);
      setRange(null);
      return;
    }
    const prevTotal = prevTotalRef.current;
    prevTotalRef.current = safeTotal;
    if (prevTotal !== safeTotal) {
      setRange((prev) => reconcileZoomTotal(prev, prevTotal, safeTotal, safeMinRaw));
    }
  }, [resetKey, safeTotal, safeMinRaw]);

  const zoomIn = useCallback((anchorFrac = 1) => {
    setRange((prev) => zoomRangeAt(prev, latestRef.current.total, ZOOM_IN_FACTOR, anchorFrac, latestRef.current.minBars));
  }, []);

  const zoomOut = useCallback((anchorFrac = 0.5) => {
    setRange((prev) => zoomRangeAt(prev, latestRef.current.total, ZOOM_OUT_FACTOR, anchorFrac, latestRef.current.minBars));
  }, []);

  const resetZoom = useCallback(() => {
    dragRef.current = null;
    wheelPanAccumRef.current = 0;
    setIsDragging(false);
    setRange(null);
  }, []);

  const panBy = useCallback((deltaBars) => {
    setRange((prev) => panZoomRange(prev, latestRef.current.total, deltaBars, latestRef.current.minBars));
  }, []);

  const panLeft = useCallback(() => {
    const cur = latestRef.current.range;
    if (!cur) return;
    const step = Math.max(2, Math.round((cur.end - cur.start) * 0.25));
    setRange((prev) => panZoomRange(prev, latestRef.current.total, -step, latestRef.current.minBars));
  }, []);

  const panRight = useCallback(() => {
    const cur = latestRef.current.range;
    if (!cur) return;
    const step = Math.max(2, Math.round((cur.end - cur.start) * 0.25));
    setRange((prev) => panZoomRange(prev, latestRef.current.total, step, latestRef.current.minBars));
  }, []);

  // Non-passive wheel listener for Ctrl/Cmd + scroll (and macOS trackpad pinch-to-zoom)
  // plus fractional horizontal trackpad pan when zoomed in, without hijacking normal vertical page scroll.
  useEffect(() => {
    const el = svgEl;
    if (!el) return undefined;
    const onWheel = (e) => {
      const { range: cur, total: n, minBars: mb, svgWidth: sw, padLeft: pl, innerW: iw } = latestRef.current;
      if (n <= mb) return;
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        if (e.deltaY === 0) return;
        const rect = el.getBoundingClientRect();
        const svgX = rect.width > 0 ? ((e.clientX - rect.left) / rect.width) * sw : pl + iw * 0.5;
        const frac = iw > 0 ? Math.max(0, Math.min(1, (svgX - pl) / iw)) : 0.5;
        const factor = e.deltaY < 0 ? 0.8 : 1.25;
        setRange((prev) => zoomRangeAt(prev, n, factor, frac, mb));
        return;
      }
      if (cur && Math.abs(e.deltaX) > Math.abs(e.deltaY) && Math.abs(e.deltaX) > 1) {
        e.preventDefault();
        const span = cur.end - cur.start;
        const rect = el.getBoundingClientRect();
        const pxPerBar = rect.width > 0 ? (rect.width * (iw / sw)) / Math.max(1, span) : 8;
        wheelPanAccumRef.current += e.deltaX / Math.max(pxPerBar, 3);
        const wholeBars = wheelPanAccumRef.current > 0
          ? Math.floor(wheelPanAccumRef.current)
          : Math.ceil(wheelPanAccumRef.current);
        if (wholeBars !== 0) {
          wheelPanAccumRef.current -= wholeBars;
          setRange((prev) => panZoomRange(prev, n, wholeBars, mb));
        }
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [svgEl]);

  const startDrag = useCallback((clientX, targetEl) => {
    const cur = latestRef.current.range;
    if (!cur || !targetEl) return false;
    const rect = targetEl.getBoundingClientRect();
    if (!(rect.width > 0)) return false;
    dragRef.current = {
      startClientX: clientX,
      startRange: cur,
      rectWidth: rect.width,
    };
    setIsDragging(true);
    return true;
  }, []);

  const handleMouseDown = useCallback((e) => {
    if (e.button !== 0) return;
    startDrag(e.clientX, e.currentTarget);
  }, [startDrag]);

  const handleTouchStart = useCallback((e) => {
    if (e.touches.length === 2) {
      dragRef.current = null;
      setIsDragging(false);
      const t0 = e.touches[0];
      const t1 = e.touches[1];
      const dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
      const rect = e.currentTarget?.getBoundingClientRect?.();
      const cur = latestRef.current.range || { start: 0, end: latestRef.current.total };
      if (dist > 10 && rect && rect.width > 0 && cur.end > cur.start) {
        const midX = (t0.clientX + t1.clientX) / 2;
        const { padLeft: pl, svgWidth: sw, innerW: iw } = latestRef.current;
        const svgX = ((midX - rect.left) / rect.width) * sw;
        const ratio = Math.max(0, Math.min(1, (svgX - pl) / iw));
        pinchRef.current = { startDist: dist, startRange: cur, ratio };
        return true;
      }
      return false;
    }
    pinchRef.current = null;
    if (e.touches.length !== 1) return false;
    return startDrag(e.touches[0].clientX, e.currentTarget);
  }, [startDrag]);

  useEffect(() => {
    const el = svgEl;
    if (!el) return undefined;
    const onTouchMovePinch = (e) => {
      const p = pinchRef.current;
      if (!p || e.touches.length !== 2) return;
      e.preventDefault();
      const t0 = e.touches[0];
      const t1 = e.touches[1];
      const dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
      if (!(dist > 10) || !(p.startDist > 10)) return;
      const factor = p.startDist / dist;
      const { total: n, minBars: mb } = latestRef.current;
      setRange(zoomRangeAt(p.startRange, n, factor, p.ratio, mb));
    };
    const onTouchEndPinch = (e) => {
      if (e.touches.length < 2) pinchRef.current = null;
    };
    el.addEventListener('touchmove', onTouchMovePinch, { passive: false });
    el.addEventListener('touchend', onTouchEndPinch);
    el.addEventListener('touchcancel', onTouchEndPinch);
    return () => {
      el.removeEventListener('touchmove', onTouchMovePinch);
      el.removeEventListener('touchend', onTouchEndPinch);
      el.removeEventListener('touchcancel', onTouchEndPinch);
    };
  }, [svgEl]);

  const handleDragMove = useCallback((clientX) => {
    const d = dragRef.current;
    if (!d) return false;
    const { total: n, minBars: mb, svgWidth: sw, innerW: iw } = latestRef.current;
    const span = d.startRange.end - d.startRange.start;
    const plotPx = d.rectWidth * (iw / sw);
    if (!(plotPx > 0)) return true;
    const dxPx = clientX - d.startClientX;
    const deltaBars = Math.round((-dxPx / plotPx) * span);
    setRange(panZoomRange(d.startRange, n, deltaBars, mb));
    return true;
  }, []);

  const handleDragEnd = useCallback(() => {
    if (!dragRef.current) return;
    dragRef.current = null;
    setIsDragging(false);
  }, []);

  // Keep dragging smoothly even if pointer leaves SVG, and release cleanly on mouseup, blur, or released button
  useEffect(() => {
    if (!isDragging) return undefined;
    const onWinMove = (e) => {
      if (e.buttons === 0) {
        handleDragEnd();
        return;
      }
      handleDragMove(e.clientX);
    };
    const onWinTouchMove = (e) => {
      if (e.touches.length !== 1) return;
      handleDragMove(e.touches[0].clientX);
    };
    const onWinEnd = () => handleDragEnd();
    window.addEventListener('mousemove', onWinMove);
    window.addEventListener('touchmove', onWinTouchMove, { passive: true });
    window.addEventListener('mouseup', onWinEnd);
    window.addEventListener('touchend', onWinEnd);
    window.addEventListener('touchcancel', onWinEnd);
    window.addEventListener('blur', onWinEnd);
    return () => {
      window.removeEventListener('mousemove', onWinMove);
      window.removeEventListener('touchmove', onWinTouchMove);
      window.removeEventListener('mouseup', onWinEnd);
      window.removeEventListener('touchend', onWinEnd);
      window.removeEventListener('touchcancel', onWinEnd);
      window.removeEventListener('blur', onWinEnd);
    };
  }, [isDragging, handleDragMove, handleDragEnd]);

  return {
    svgRef,
    viewStart,
    viewEnd,
    visibleCount,
    isZoomed,
    isDragging,
    canZoomIn: visibleCount > safeMin,
    canZoomOut: isZoomed,
    canPanLeft: isZoomed && viewStart > 0,
    canPanRight: isZoomed && viewEnd < safeTotal,
    zoomFactor: visibleCount > 0 ? safeTotal / visibleCount : 1,
    zoomIn,
    zoomOut,
    resetZoom,
    panBy,
    panLeft,
    panRight,
    handleMouseDown,
    handleTouchStart,
    handleDragMove,
    handleDragEnd,
  };
}
