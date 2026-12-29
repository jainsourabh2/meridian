import React from 'react';
import { fmtIsoDayShort } from '../utils/format';

export function ChartFibOverlay({ fibData, minY, maxY, yOf, pad, W, H, innerW, large, fmtAxis }) {
  if (!fibData) return null;
  const yTop = Math.max(pad.top, yOf(fibData.goldenTop));
  const yBot = Math.min(H - pad.bottom, yOf(fibData.goldenBot));
  let lastLabelY = -Infinity;
  const sorted = [...fibData.levels].sort((a, b) => yOf(a.val) - yOf(b.val));

  return (
    <g>
      {yBot > yTop && (
        <rect x={pad.left} y={yTop} width={innerW} height={yBot - yTop} fill="#7c3aed" opacity="0.06" />
      )}
      {sorted.map((f) => {
        if (f.val < minY || f.val > maxY) return null;
        const y = yOf(f.val);
        const showText = y - lastLabelY >= (large ? 12 : 13);
        if (showText) lastLabelY = y;
        return (
          <g key={f.label}>
            <line
              x1={pad.left}
              x2={W - pad.right}
              y1={y}
              y2={y}
              stroke={f.color}
              strokeWidth={f.bold ? 1.15 : 0.85}
              strokeDasharray={f.ratio === 0 || f.ratio === 1 ? '1 3' : '3 3'}
              opacity={f.bold ? 0.8 : 0.55}
            />
            {showText && (() => {
              const label = `Fib ${f.label} · ${fmtAxis(f.val)}`;
              const pillW = Math.min(innerW - 8, label.length * (large ? 5.3 : 4.8) + 8);
              const ly = Math.max(pad.top + 10, y - 2.5);
              return (
                <g>
                  <rect
                    x={pad.left + 3}
                    y={ly - (large ? 9 : 8)}
                    width={pillW}
                    height={large ? 11.5 : 10.5}
                    rx={3}
                    fill="var(--surface, #ffffff)"
                    fillOpacity="0.86"
                  />
                  <text
                    x={pad.left + 7}
                    y={ly}
                    fontSize={large ? '9.5' : '8.5'}
                    fill={f.color}
                    fontWeight={f.bold ? '700' : '600'}
                    opacity="0.95"
                  >
                    {label}
                  </text>
                </g>
              );
            })()}
          </g>
        );
      })}
    </g>
  );
}

export function ChartPatternOverlay({ activePattern, patColor, patBadgeBg = '#0f766e', ptToXY, gradId, pad, innerW }) {
  if (!activePattern?.overlay) return null;
  const ov = activePattern.overlay;
  const badgeText = `${activePattern.name} · ${activePattern.status} (${activePattern.confidence}%)`;
  const badgeW = Math.min(innerW - 12, badgeText.length * 5.7 + 16);

  return (
    <g>
      <g clipPath={`url(#clip-${gradId})`}>
        {(ov.lines || []).map((ln, li) => {
          const pts = ln.pts.map(ptToXY).filter(Boolean);
          if (pts.length < 2) return null;
          const d = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
          const isNeck = ln.kind === 'neck';
          const isPole = ln.kind === 'pole';
          const isCurve = ln.kind === 'curve';
          return (
            <path
              key={li}
              d={d}
              fill="none"
              stroke={patColor}
              strokeWidth={isPole ? 2.6 : isNeck ? 1.3 : 1.9}
              strokeDasharray={isNeck ? '4 3' : isCurve ? '5 3' : undefined}
              strokeLinejoin="round"
              strokeLinecap="round"
              opacity={isNeck ? 0.85 : 0.95}
            />
          );
        })}
        {(ov.points || []).map((pt, pi) => {
          const xy = ptToXY(pt);
          if (!xy) return null;
          const nearTop = xy.y < pad.top + 18;
          return (
            <g key={pi}>
              <circle cx={xy.x} cy={xy.y} r="3.4" fill={patColor} stroke="#fff" strokeWidth="1.4" />
              {xy.label && (
                <text
                  x={xy.x}
                  y={nearTop ? xy.y + 12 : xy.y - 6}
                  fontSize="8.8"
                  fontWeight="700"
                  fill={patColor}
                  textAnchor="middle"
                >
                  {xy.label}
                </text>
              )}
            </g>
          );
        })}
      </g>
      <rect x={pad.left + 6} y={pad.top + 4} width={badgeW} height={18} rx={9} fill={patBadgeBg} opacity="0.96" />
      <text x={pad.left + 14} y={pad.top + 16} fontSize="9.2" fontWeight="700" fill="#fff">
        {badgeText}
      </text>
    </g>
  );
}

export function ChartCrosshairOverlay({ hovered, safeHoverIdx, activeType, lineColor, xOf, yOf, pad, W, H, fmtAxis, slot = 0, candleW = 0 }) {
  if (!hovered || safeHoverIdx === null) return null;
  const cx = xOf(safeHoverIdx);
  const cy = yOf(hovered[1]);
  const bandW = activeType === 'candles' ? Math.max(candleW + 4, slot) : 0;
  const dateTxt = typeof hovered[0] === 'string' ? hovered[0].slice(5) : '';
  const datePillW = 44;
  const datePillX = Math.max(pad.left, Math.min(W - pad.right - datePillW, cx - datePillW / 2));

  return (
    <g pointerEvents="none">
      {bandW > 0 && (
        <rect
          x={cx - bandW / 2}
          y={pad.top}
          width={bandW}
          height={H - pad.bottom - pad.top}
          fill="var(--accent)"
          opacity="0.08"
        />
      )}
      <line x1={cx} x2={cx} y1={pad.top} y2={H - pad.bottom} stroke="#94a3b8" strokeWidth="1" strokeDasharray="2 2" />
      <line x1={pad.left} x2={W - pad.right} y1={cy} y2={cy} stroke="#94a3b8" strokeWidth="0.8" strokeDasharray="2 2" />
      {activeType === 'line' && (
        <circle cx={cx} cy={cy} r="4" fill={lineColor} stroke="#fff" strokeWidth="1.6" />
      )}
      <rect x={2} y={cy - 8} width={pad.left - 5} height={16} rx={4} className="chart-axis-pill" />
      <text x={pad.left - 7} y={cy + 3.5} fontSize="9.5" textAnchor="end" fontWeight="600" className="chart-axis-pill-text">
        {fmtAxis(hovered[1])}
      </text>
      {dateTxt && (
        <g>
          <rect x={datePillX} y={H - pad.bottom + 4} width={datePillW} height={15} rx={3.5} className="chart-axis-pill" />
          <text x={datePillX + datePillW / 2} y={H - pad.bottom + 14.5} fontSize="9" textAnchor="middle" fontWeight="600" className="chart-axis-pill-text">
            {dateTxt}
          </text>
        </g>
      )}
    </g>
  );
}

export function PriceChartHoverTooltip({ hovered, hoverTipStyle, hoverChgPct, hoverHasOhlc, hoverBarUp, showSma, fpExact }) {
  if (!hovered || !hoverTipStyle) return null;
  return (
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
  );
}
