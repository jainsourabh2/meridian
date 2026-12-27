import React, { useEffect, useId, useMemo, useState } from 'react';
import { useChartZoom } from '../hooks/useChartZoom';
import { fmtIsoDayShort, fmtPrice, fmtUsd, isUsHolding } from '../utils/format';
import { optNum, safePositiveFx } from '../utils/safePrimitives';
import { detectChartPatterns } from '../utils/chartPatterns';
import { CHART_RANGES as RANGES, buildPositionedGuides, computeChartGeometry, computeFibonacci } from '../utils/chartMath';
import PriceChartLegend from './PriceChartLegend';
import PriceChartToolbar from './PriceChartToolbar';
import { ChartCrosshairOverlay, ChartFibOverlay, ChartPatternOverlay } from './PriceChartOverlays';

const inrIntFmt = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
const usdIntFmt = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const inrDecFmt = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const usdDecFmt = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const EMPTY_SERIES = [];
const CHART_PAD = { top: 14, right: 68, bottom: 26, left: 56 };

export default function PriceChart({
  stock,
  customSl,
  showUsd = false,
  fxRate = 86,
  large = false,
  defaultRange = '1Y',
  defaultType,
  defaultSma = true,
  defaultBb = false,
  defaultFib = true,
  defaultLevels = true,
  defaultPattern = true,
  activePatternName,
  onExpand,
  onChangeChartType,
}) {
  const gradId = useId().replace(/:/g, '');
  const safeFx = safePositiveFx(fxRate, 86);
  const fp = (v) => {
    const n = optNum(v);
    if (n == null) return '-';
    return showUsd ? fmtUsd(n / safeFx) : fmtPrice(n);
  };
  const fpExact = (v) => {
    const n = optNum(v);
    if (n == null) return '—';
    const scaled = showUsd ? n / safeFx : n;
    const sign = scaled < 0 ? '−' : '';
    const abs = Math.abs(scaled);
    return showUsd ? `${sign}$${usdDecFmt.format(abs)}` : `${sign}₹${inrDecFmt.format(abs)}`;
  };
  const isUsStock = isUsHolding(stock);
  const [range, setRange] = useState(defaultRange);
  const [chartType, setChartType] = useState(() => {
    if (defaultType === 'candles' || defaultType === 'line') return defaultType;
    try {
      const saved = localStorage.getItem('meridian_chart_type');
      if (saved === 'candles' || saved === 'line') return saved;
    } catch {}
    return 'line';
  });
  const [hoverIdx, setHoverIdx] = useState(null);
  const [showSma, setShowSma] = useState(defaultSma);
  const [showBb, setShowBb] = useState(defaultBb);
  const [showFib, setShowFib] = useState(defaultFib);
  const [showLevels, setShowLevels] = useState(defaultLevels);
  const [showPattern, setShowPattern] = useState(defaultPattern);
  const [patternIdx, setPatternIdx] = useState(0);
  const [showAvg, setShowAvg] = useState(true);
  const [showBenchmark, setShowBenchmark] = useState(false);

  const fullSeries = stock.series || EMPTY_SERIES;
  const detectedPatterns = useMemo(
    () => (fullSeries.length >= 30 ? detectChartPatterns(fullSeries) : []),
    [fullSeries]
  );

  useEffect(() => {
    if (activePatternName) {
      const idx = detectedPatterns.findIndex((p) => p.name === activePatternName);
      if (idx >= 0) {
        setPatternIdx(idx);
        setShowPattern(true);
        return;
      }
    }
    setPatternIdx(0);
    setShowPattern(defaultPattern);
    setHoverIdx(null);
  }, [stock.sym, isUsStock, activePatternName, detectedPatterns, defaultPattern]);

  useEffect(() => {
    if (defaultType === 'candles' || defaultType === 'line') {
      setChartType(defaultType);
    }
  }, [defaultType]);

  const activePattern = showPattern && detectedPatterns.length ? (detectedPatterns[patternIdx] || detectedPatterns[0]) : null;
  const hasOhlc = useMemo(
    () => fullSeries.some((r) => Array.isArray(r) && r[5] != null && r[6] != null && r[7] != null),
    [fullSeries]
  );
  const activeType = chartType === 'candles' && hasOhlc ? 'candles' : 'line';
  const activeSl = customSl ?? stock.sl;

  const setType = (next) => {
    setChartType(next);
    try {
      localStorage.setItem('meridian_chart_type', next);
    } catch {}
    onChangeChartType?.(next);
  };

  const baseSeries = useMemo(() => {
    const r = RANGES.find((x) => x.id === range);
    if (!r || !Number.isFinite(r.bars) || fullSeries.length <= r.bars) return fullSeries;
    return fullSeries.slice(-r.bars);
  }, [fullSeries, range]);

  const W = large ? 860 : 576;
  const H = large ? 370 : 240;
  const pad = CHART_PAD;
  const innerW = W - pad.left - pad.right;
  const innerH = H - pad.top - pad.bottom;

  const zoom = useChartZoom({
    total: baseSeries.length,
    resetKey: `${stock.sym}|${isUsStock ? 'US' : 'IN'}|${range}`,
    minBars: 10,
    svgWidth: W,
    padLeft: pad.left,
    innerW,
  });

  useEffect(() => {
    setHoverIdx(null);
  }, [zoom.viewStart, zoom.viewEnd]);

  const series = useMemo(
    () => baseSeries.slice(zoom.viewStart, zoom.viewEnd),
    [baseSeries, zoom.viewStart, zoom.viewEnd]
  );

  const periodFirst = series[0]?.[1];
  const periodLast = series[series.length - 1]?.[1];
  const periodRetPct = Number.isFinite(periodFirst) && periodFirst > 0 && Number.isFinite(periodLast)
    ? ((periodLast - periodFirst) / periodFirst) * 100
    : null;
  const isUp = periodRetPct == null || periodRetPct >= 0;
  const lineColor = isUp ? '#15803d' : '#b91c1c';
  const fillColor = isUp ? '#16a34a' : '#dc2626';

  const benchLabel = isUsStock ? 'S&P 500 (~14%)' : 'NIFTY (~12%)';
  const benchCagr = isUsStock ? 0.14 : 0.12;
  const includeLtp = !zoom.isZoomed || zoom.viewEnd >= baseSeries.length;

  const { minY, maxY, closePath, areaPath, smaPath, bbUpPath, bbLoPath, bbAreaPath, benchPath, yTicks } = useMemo(
    () => computeChartGeometry({ series, stock, activeSl, activeType, showSma, showBb, showLevels, showBenchmark, benchCagr, includeLtp, innerW, innerH, H, large, pad }),
    [series, stock.s1, stock.s2, stock.r1, stock.r2, stock.ltp, activeSl, activeType, showSma, showBb, showLevels, showBenchmark, benchCagr, includeLtp, innerW, innerH, H, large, pad.left, pad.top, pad.bottom]
  );

  // Anchor Fibonacci retracement to the selected timeframe's full swing so zooming in preserves structural Fib levels
  const fibData = useMemo(() => (showFib ? computeFibonacci(baseSeries) : null), [baseSeries, showFib]);

  const slot = activeType === 'candles' ? innerW / Math.max(series.length, 1) : 0;
  const candleW = Math.max(1.5, Math.min(14, slot * 0.68));
  const xOf = (i) =>
    activeType === 'candles'
      ? pad.left + slot * (i + 0.5)
      : pad.left + (i / Math.max(series.length - 1, 1)) * innerW;
  const yOf = (v) => pad.top + ((maxY - v) / (maxY - minY || 1)) * innerH;

  const fullDateIdx = useMemo(() => {
    const m = new Map();
    fullSeries.forEach((r, i) => { if (Array.isArray(r) && r[0]) m.set(r[0], i); });
    return m;
  }, [fullSeries]);
  const sliceOffset = (fullSeries.length - baseSeries.length) + zoom.viewStart;
  const ptToXY = (pt) => {
    const fi = fullDateIdx.get(pt.d);
    if (fi === undefined || pt.p == null) return null;
    return { x: xOf(fi - sliceOffset), y: yOf(pt.p), label: pt.label };
  };
  const patColor = activePattern
    ? (activePattern.bias === 'Bullish' ? 'var(--profit)' : activePattern.bias === 'Bearish' ? 'var(--loss)' : 'var(--warn)')
    : 'var(--profit)';
  const patBadgeBg = activePattern
    ? (activePattern.bias === 'Bullish' ? '#0f766e' : activePattern.bias === 'Bearish' ? '#be123c' : '#b45309')
    : '#0f766e';

  const positionedGuides = useMemo(
    () => buildPositionedGuides({
      stock, activeSl, showLevels, showAvg, minY, maxY, yOf, maxLabelY: H - pad.bottom - 2,
    }),
    [stock, activeSl, showLevels, showAvg, minY, maxY, H, pad.top, pad.bottom, innerH]
  );

  const isOwnedPosition = !stock.isWatchlist && !stock.isIndexStock && Number(stock.qty) > 0;

  const fmtAxis = (val) => {
    const n = optNum(val);
    if (n == null) return '-';
    const v = showUsd ? n / safeFx : n;
    const sign = v < 0 ? '−' : '';
    const pfx = showUsd ? '$' : '₹';
    const abs = Math.abs(v);
    if (abs >= 1000) return `${sign}${pfx}${showUsd ? usdIntFmt.format(Math.round(abs)) : inrIntFmt.format(Math.round(abs))}`;
    if (abs >= 10) return `${sign}${pfx}${abs.toFixed(0)}`;
    return `${sign}${pfx}${abs.toFixed(2)}`;
  };

  const fmtGuide = (val) => {
    const n = optNum(val);
    if (n == null) return '-';
    const v = showUsd ? n / safeFx : n;
    const sign = v < 0 ? '−' : '';
    const abs = Math.abs(v);
    return `${sign}${showUsd ? '$' : ''}${abs >= 100 ? Math.round(abs) : abs.toFixed(1)}`;
  };

  const xLabelCount = large ? 6 : 4;
  const xLabels = useMemo(() => {
    if (!series.length) return [];
    const out = [];
    const seenIdx = new Set();
    for (let k = 0; k < xLabelCount; k += 1) {
      const idx = Math.round((k / (xLabelCount - 1)) * (series.length - 1));
      if (seenIdx.has(idx)) continue;
      seenIdx.add(idx);
      const d = series[idx]?.[0] || '';
      if (!d) continue;
      out.push({
        key: `${k}-${idx}`,
        x: xOf(idx),
        anchor: k === 0 ? 'start' : k === xLabelCount - 1 ? 'end' : 'middle',
        text: d.slice(5),
      });
    }
    return out;
  }, [series, xLabelCount, activeType, slot, innerW, pad.left]);

  // Memoize static SVG layers separately from hoverIdx so mousemove reconciles ~6 crosshair nodes instead of ~700 candle/guide nodes
  const staticSvgLayers = useMemo(() => {
    if (!fullSeries.length) return null;
    return (
      <>
        <defs>
          <linearGradient id={`cg-${gradId}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={fillColor} stopOpacity="0.16" />
            <stop offset="100%" stopColor={fillColor} stopOpacity="0.0" />
          </linearGradient>
          <clipPath id={`clip-${gradId}`}>
            <rect x={pad.left} y={pad.top} width={innerW} height={innerH} />
          </clipPath>
        </defs>

        {yTicks.map((t, i) => (
          <g key={i}>
            <line x1={pad.left} x2={W - pad.right} y1={t.y} y2={t.y} stroke="#e2e8f0" strokeWidth="0.8" />
            <text x={pad.left - 7} y={t.y + 3.5} fontSize="10" fill="var(--ink-muted)" textAnchor="end" fontWeight="500">
              {fmtAxis(t.v)}
            </text>
          </g>
        ))}

        <line x1={pad.left} x2={pad.left} y1={pad.top} y2={H - pad.bottom} stroke="#cbd5e1" strokeWidth="1" />

        {showLevels && (() => {
          const r1n = optNum(stock.r1);
          const r2n = optNum(stock.r2);
          if (r1n == null || r2n == null || r2n <= r1n) return null;
          const yTop = Math.max(pad.top, yOf(r2n));
          const yBot = Math.min(H - pad.bottom, yOf(r1n));
          return yBot > yTop ? <rect x={pad.left} y={yTop} width={innerW} height={yBot - yTop} fill="#0f766e" opacity="0.06" /> : null;
        })()}
        {showLevels && (() => {
          const s1n = optNum(stock.s1);
          const s2n = optNum(stock.s2);
          if (s1n == null || s2n == null || s1n <= s2n) return null;
          const yTop = Math.max(pad.top, yOf(s1n));
          const yBot = Math.min(H - pad.bottom, yOf(s2n));
          return yBot > yTop ? <rect x={pad.left} y={yTop} width={innerW} height={yBot - yTop} fill="#b45309" opacity="0.06" /> : null;
        })()}

        <ChartFibOverlay fibData={fibData} minY={minY} maxY={maxY} yOf={yOf} pad={pad} W={W} H={H} innerW={innerW} large={large} fmtAxis={fmtAxis} />

        {positionedGuides.map((g) => (
          <g key={g.label}>
            <line
              x1={pad.left}
              x2={W - pad.right}
              y1={g.y}
              y2={g.y}
              stroke={g.color}
              strokeWidth={g.label === 'SL' ? 1.4 : 1}
              strokeDasharray={g.dash === 'none' ? undefined : g.dash}
              opacity={0.75}
            />
            <text x={W - pad.right + 4} y={g.labelY + 3.5} fontSize="10" fill={g.color} fontWeight="600">
              {g.label} {fmtGuide(g.val)}
            </text>
          </g>
        ))}

        {showBb && bbAreaPath && (
          <g>
            <path d={bbAreaPath} fill="#1d4ed8" opacity="0.06" />
            <path d={bbUpPath} fill="none" stroke="#93c5fd" strokeWidth="1" strokeDasharray="2 2" />
            <path d={bbLoPath} fill="none" stroke="#93c5fd" strokeWidth="1" strokeDasharray="2 2" />
          </g>
        )}

        {activePattern?.overlay?.fill && (() => {
          const pts = activePattern.overlay.fill.map(ptToXY).filter(Boolean);
          if (pts.length < 3) return null;
          return (
            <g clipPath={`url(#clip-${gradId})`}>
              <polygon points={pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')} fill={patColor} opacity="0.12" />
            </g>
          );
        })()}

        {activeType === 'line' ? (
          <>
            <path d={areaPath} fill={`url(#cg-${gradId})`} />
            {showSma && smaPath && <path d={smaPath} fill="none" stroke="#64748b" strokeWidth="1.25" strokeDasharray="3 2" />}
            <path d={closePath} fill="none" stroke={lineColor} strokeWidth={large ? 2 : 1.75} strokeLinejoin="round" />
          </>
        ) : (
          <>
            {showSma && smaPath && <path d={smaPath} fill="none" stroke="#2563eb" strokeWidth="1.25" opacity="0.75" />}
            <g>
              {series.map((row, i) => {
                if (!Array.isArray(row) || !Number.isFinite(row[1])) return null;
                const cl = row[1];
                const op = Number.isFinite(row[5]) ? row[5] : cl;
                const hi = Number.isFinite(row[6]) ? row[6] : Math.max(op, cl);
                const lo = Number.isFinite(row[7]) ? row[7] : Math.min(op, cl);
                const color = cl >= op ? '#15803d' : '#b91c1c';
                const cx = xOf(i);
                const yTop = yOf(Math.max(op, cl));
                const yBot = yOf(Math.min(op, cl));
                return (
                  <g key={row[0] || i}>
                    <line x1={cx} x2={cx} y1={yOf(hi)} y2={yOf(lo)} stroke={color} strokeWidth={Math.max(1, candleW * 0.16)} />
                    <rect x={cx - candleW / 2} y={yTop} width={candleW} height={Math.max(1.2, yBot - yTop)} fill={color} rx={candleW >= 4 ? 0.6 : 0} />
                  </g>
                );
              })}
            </g>
          </>
        )}

        {showBenchmark && benchPath && (
          <path d={benchPath} fill="none" stroke="#f59e0b" strokeWidth="1.4" strokeDasharray="5 3" opacity="0.9" />
        )}

        {xLabels.map((xl) => (
          <text key={xl.key} x={xl.x} y={H - 6} fontSize="10" fill="var(--ink-muted)" textAnchor={xl.anchor}>
            {xl.text}
          </text>
        ))}

        <ChartPatternOverlay activePattern={activePattern} patColor={patColor} patBadgeBg={patBadgeBg} ptToXY={ptToXY} gradId={gradId} pad={pad} innerW={innerW} />

        {zoom.isZoomed && baseSeries.length > 0 && (() => {
          const thumbW = Math.min(innerW, Math.max(16, (zoom.visibleCount / baseSeries.length) * innerW));
          const thumbX = pad.left + Math.min(innerW - thumbW, (zoom.viewStart / baseSeries.length) * innerW);
          return (
            <g pointerEvents="none">
              <rect x={pad.left} y={H - 3} width={innerW} height={2.5} rx={1.25} className="chart-zoom-track" />
              <rect x={thumbX} y={H - 3} width={thumbW} height={2.5} rx={1.25} fill="var(--accent)" opacity="0.85" />
            </g>
          );
        })()}
      </>
    );
  }, [
    fullSeries.length, gradId, fillColor, lineColor, pad, innerW, innerH, W, H, large,
    yTicks, showUsd, safeFx, showLevels, stock.r1, stock.r2, stock.s1, stock.s2, fibData, minY, maxY,
    positionedGuides, showBb, bbAreaPath, bbUpPath, bbLoPath, activePattern, patColor, sliceOffset,
    fullDateIdx, activeType, areaPath, showSma, smaPath, closePath, series, slot, candleW,
    showBenchmark, benchPath, xLabels, zoom.isZoomed, zoom.visibleCount, zoom.viewStart, baseSeries.length,
  ]);

  const updateHover = (clientX, target) => {
    if (!series.length) return;
    const rect = target.getBoundingClientRect();
    if (!rect.width) return;
    const relX = ((clientX - rect.left) / rect.width) * W;
    if (relX < pad.left || relX > W - pad.right) {
      setHoverIdx(null);
      return;
    }
    const idx =
      activeType === 'candles'
        ? (slot > 0 ? Math.floor((relX - pad.left) / slot) : 0)
        : Math.round(((relX - pad.left) / innerW) * (series.length - 1));
    setHoverIdx(Math.max(0, Math.min(series.length - 1, idx)));
  };

  if (!fullSeries.length) {
    return (
      <div className="chart-wrap empty-state" style={{ padding: large ? 48 : 28 }}>
        No daily historical price series is cached for {stock.sym} yet.
      </div>
    );
  }

  const safeHoverIdx = !zoom.isDragging && hoverIdx !== null && hoverIdx < series.length ? hoverIdx : null;
  const hovered = safeHoverIdx !== null && Array.isArray(series[safeHoverIdx]) && Number.isFinite(series[safeHoverIdx][1]) ? series[safeHoverIdx] : null;
  const prevFullIdx = safeHoverIdx !== null ? sliceOffset + safeHoverIdx - 1 : -1;
  const prevHovered = prevFullIdx >= 0 && Array.isArray(fullSeries[prevFullIdx]) ? fullSeries[prevFullIdx] : null;
  const hoverChgPct = hovered && prevHovered && Number.isFinite(prevHovered[1]) && prevHovered[1] > 0 ? ((hovered[1] - prevHovered[1]) / prevHovered[1]) * 100 : null;
  const hoverHasOhlc = Boolean(hovered && Number.isFinite(hovered[5]) && Number.isFinite(hovered[6]) && Number.isFinite(hovered[7]));
  const hoverBarUp = hoverHasOhlc ? hovered[1] >= hovered[5] : (hoverChgPct == null || hoverChgPct >= 0);
  const hoverTipStyle = (() => {
    if (!hovered || safeHoverIdx === null) return null;
    const cx = xOf(safeHoverIdx);
    const cy = yOf(hovered[1]);
    const xPct = (cx / W) * 100;
    const yPct = (cy / H) * 100;
    const flipLeft = xPct > 50;
    const anchorBottom = yPct > 55;
    const horizStyle = flipLeft
      ? { right: `${Math.max(12, Math.min(76, 100 - xPct + 2.2)).toFixed(2)}%` }
      : { left: `${Math.max(10, Math.min(60, xPct + 2.2)).toFixed(2)}%` };
    const vertStyle = anchorBottom
      ? { bottom: `${Math.max(14, Math.min(64, 100 - yPct + 5)).toFixed(2)}%` }
      : { top: `${Math.max(4, Math.min(48, yPct - 12)).toFixed(2)}%` };
    return { ...horizStyle, ...vertStyle };
  })();

  const hasBb = fullSeries.some((r) => Array.isArray(r) && r[3] != null);
  const hasSma = fullSeries.some((r) => Array.isArray(r) && r[2] != null);
  const hasLevels = [stock.s1, stock.s2, stock.r1, stock.r2, activeSl].some((v) => v != null && Number.isFinite(v));

  return (
    <div className="chart-wrap">
      <PriceChartToolbar
        ranges={RANGES}
        range={range}
        onSelectRange={(next) => { setRange(next); setHoverIdx(null); }}
        activeType={activeType}
        hasOhlc={hasOhlc}
        onSelectType={setType}
        periodRetPct={periodRetPct}
        isUp={isUp}
        hovered={hovered}
        hoverChgPct={hoverChgPct}
        showSma={showSma}
        seriesLength={series.length}
        baseLength={baseSeries.length}
        ltp={stock.ltp}
        fp={fp}
        onExpand={onExpand}
        zoom={zoom}
      />

      <div className="chart-svg-wrap">
      <svg
        ref={zoom.svgRef}
        viewBox={`0 0 ${W} ${H}`}
        style={{
          width: '100%',
          height: 'auto',
          display: 'block',
          cursor: zoom.isDragging ? 'grabbing' : zoom.isZoomed ? 'grab' : 'crosshair',
          touchAction: zoom.isZoomed ? 'none' : 'pan-y',
          userSelect: 'none',
        }}
        onMouseDown={zoom.handleMouseDown}
        onMouseMove={(e) => {
          if (zoom.handleDragMove(e.clientX)) {
            setHoverIdx(null);
            return;
          }
          updateHover(e.clientX, e.currentTarget);
        }}
        onMouseUp={zoom.handleDragEnd}
        onMouseLeave={() => setHoverIdx(null)}
        onDoubleClick={zoom.resetZoom}
        onTouchStart={(e) => {
          if (e.touches.length === 2 || zoom.isZoomed) {
            zoom.handleTouchStart(e);
            setHoverIdx(null);
          } else if (e.touches[0]) {
            updateHover(e.touches[0].clientX, e.currentTarget);
          }
        }}
        onTouchMove={(e) => {
          if (e.touches.length !== 1) return;
          if (zoom.handleDragMove(e.touches[0].clientX)) {
            setHoverIdx(null);
            return;
          }
          updateHover(e.touches[0].clientX, e.currentTarget);
        }}
        onTouchEnd={() => { zoom.handleDragEnd(); setHoverIdx(null); }}
        onTouchCancel={() => { zoom.handleDragEnd(); setHoverIdx(null); }}
        role="img"
        aria-label={`${stock.sym} daily ${activeType === 'candles' ? 'candlestick' : 'price'} chart`}
      >
        {staticSvgLayers}
        <ChartCrosshairOverlay hovered={hovered} safeHoverIdx={safeHoverIdx} activeType={activeType} lineColor={lineColor} xOf={xOf} yOf={yOf} pad={pad} W={W} H={H} fmtAxis={fmtAxis} slot={slot} candleW={candleW} />
      </svg>

      {hovered && hoverTipStyle && (
        <div className="candle-hover-tooltip candle-hover-tooltip-compact candle-hover-tooltip-docked" style={hoverTipStyle} role="tooltip" aria-live="off">
          <div className="candle-tip-head">
            <span className="candle-tip-dt num">{fmtIsoDayShort(hovered[0])}</span>
            {hoverChgPct != null && (
              <span className={`candle-tip-chg num ${hoverChgPct >= 0 ? 'pos' : 'neg'}`}>
                {hoverChgPct >= 0 ? '+' : ''}{hoverChgPct.toFixed(2)}%
              </span>
            )}
          </div>
          {hoverHasOhlc ? (
            <div className="candle-tip-grid num">
              <div className="candle-tip-kv">
                <span>Open</span>
                <strong>{fpExact(hovered[5])}</strong>
              </div>
              <div className="candle-tip-kv">
                <span>High</span>
                <strong className="pos">{fpExact(hovered[6])}</strong>
              </div>
              <div className="candle-tip-kv">
                <span>Low</span>
                <strong className="neg">{fpExact(hovered[7])}</strong>
              </div>
              <div className="candle-tip-kv">
                <span>Close</span>
                <strong className={hoverBarUp ? 'pos' : 'neg'}>{fpExact(hovered[1])}</strong>
              </div>
            </div>
          ) : (
            <div className="candle-tip-grid num">
              <div className="candle-tip-kv" style={{ gridColumn: '1 / -1' }}>
                <span>Close</span>
                <strong className={hoverBarUp ? 'pos' : 'neg'}>{fpExact(hovered[1])}</strong>
              </div>
            </div>
          )}
          {showSma && Number.isFinite(hovered[2]) && (
            <div className="candle-tip-foot num">
              <span>SMA 50 <strong>{fpExact(hovered[2])}</strong></span>
            </div>
          )}
        </div>
      )}
      </div>

      <PriceChartLegend
        activeType={activeType}
        lineColor={lineColor}
        showLevels={showLevels}
        showFib={showFib}
        fibData={fibData}
        fmtAxis={fmtAxis}
        activePattern={activePattern}
        patColor={patColor}
        showAvg={showAvg}
        avg={isOwnedPosition ? stock.avg : 0}
        showBenchmark={showBenchmark}
        benchCagr={benchCagr}
        benchLabel={benchLabel}
        hasSma={hasSma}
        showSma={showSma}
        setShowSma={setShowSma}
        hasBb={hasBb}
        showBb={showBb}
        setShowBb={setShowBb}
        hasLevels={hasLevels}
        setShowLevels={setShowLevels}
        detectedPatterns={detectedPatterns}
        showPattern={showPattern}
        setShowPattern={setShowPattern}
        patternIdx={patternIdx}
        setPatternIdx={setPatternIdx}
        setShowFib={setShowFib}
        setShowBenchmark={setShowBenchmark}
        setShowAvg={setShowAvg}
      />
    </div>
  );
}
