import React from 'react';
import { ChevronLeft, ChevronRight, RotateCcw, ZoomIn, ZoomOut } from 'lucide-react';
import { fmtPct } from '../utils/format';

export default function PriceChartToolbar({
  ranges,
  range,
  onSelectRange,
  activeType,
  hasOhlc,
  onSelectType,
  periodRetPct,
  isUp,
  hovered,
  hoverChgPct,
  showSma,
  seriesLength,
  baseLength,
  ltp,
  fp,
  onExpand,
  zoom,
}) {
  return (
    <div className="chart-head-row">
      <div className="chart-ranges" style={{ flexWrap: 'wrap', gap: 6 }}>
        <div style={{ display: 'inline-flex', gap: 3 }} role="tablist" aria-label="Chart timeframe">
          {ranges.map((r) => (
            <button
              key={r.id}
              type="button"
              role="tab"
              aria-selected={range === r.id}
              className={`chart-range-btn ${range === r.id ? 'active' : ''}`}
              title={`Show trailing ${r.label} daily sessions`}
              onClick={() => onSelectRange(r.id)}
            >
              {r.label}
            </button>
          ))}
        </div>

        <div style={{ display: 'inline-flex', gap: 3 }} role="tablist" aria-label="Chart style">
          <button
            type="button"
            role="tab"
            aria-selected={activeType === 'line'}
            className={`chart-range-btn ${activeType === 'line' ? 'active' : ''}`}
            onClick={() => onSelectType('line')}
          >
            Line
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeType === 'candles'}
            className={`chart-range-btn ${activeType === 'candles' ? 'active' : ''}`}
            disabled={!hasOhlc}
            title={hasOhlc ? 'Candlestick chart (OHLC)' : 'OHLC data not available for this symbol'}
            onClick={() => onSelectType('candles')}
          >
            Candles
          </button>
        </div>

        {zoom && (
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }} role="group" aria-label="Chart zoom controls">
            <button
              type="button"
              className="chart-range-btn"
              onClick={() => zoom.zoomOut(0.5)}
              disabled={!zoom.canZoomOut}
              aria-label="Zoom out chart"
              title="Zoom out (Ctrl + scroll down)"
              style={{ display: 'inline-flex', alignItems: 'center', padding: '2px 5px' }}
            >
              <ZoomOut size={12} />
            </button>
            <button
              type="button"
              className="chart-range-btn"
              onClick={() => zoom.zoomIn(1)}
              disabled={!zoom.canZoomIn}
              aria-label="Zoom in chart"
              title="Zoom in toward latest sessions (Ctrl + scroll or pinch at cursor)"
              style={{ display: 'inline-flex', alignItems: 'center', padding: '2px 5px' }}
            >
              <ZoomIn size={12} />
            </button>
            {zoom.isZoomed && (
              <>
                <button
                  type="button"
                  className="chart-range-btn"
                  onClick={zoom.panLeft}
                  disabled={!zoom.canPanLeft}
                  aria-label="Pan earlier"
                  title="Pan left (or drag chart)"
                  style={{ display: 'inline-flex', alignItems: 'center', padding: '2px 4px' }}
                >
                  <ChevronLeft size={12} />
                </button>
                <button
                  type="button"
                  className="chart-range-btn"
                  onClick={zoom.panRight}
                  disabled={!zoom.canPanRight}
                  aria-label="Pan later"
                  title="Pan right (or drag chart)"
                  style={{ display: 'inline-flex', alignItems: 'center', padding: '2px 4px' }}
                >
                  <ChevronRight size={12} />
                </button>
                <button
                  type="button"
                  className="chart-range-btn num"
                  onClick={zoom.resetZoom}
                  aria-label="Reset chart zoom"
                  title="Reset zoom (or double-click chart)"
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 3, padding: '2px 6px' }}
                >
                  <RotateCcw size={10} /> {zoom.zoomFactor.toFixed(1)}x
                </button>
              </>
            )}
          </div>
        )}

        {periodRetPct != null && (
          <span className={`num ${isUp ? 'pos' : 'neg'}`} style={{ fontSize: '0.72rem', fontWeight: 600 }}>
            {fmtPct(periodRetPct, true, 1)} ({zoom?.isZoomed ? 'view' : range})
          </span>
        )}
      </div>

      <div className="chart-hover-readout num">
        {hovered ? (
          activeType === 'candles' && hovered[5] != null ? (
            <>
              <strong>{hovered[0]}</strong>
              <span style={{ marginLeft: 6 }}>O {fp(hovered[5])}</span>
              <span style={{ marginLeft: 5 }}>H {fp(hovered[6])}</span>
              <span style={{ marginLeft: 5 }}>L {fp(hovered[7])}</span>
              <span style={{ marginLeft: 5 }}>C <strong>{fp(hovered[1])}</strong></span>
              {hoverChgPct != null && (
                <span className={hoverChgPct >= 0 ? 'pos' : 'neg'} style={{ marginLeft: 4 }}>
                  ({fmtPct(hoverChgPct, true, 2)})
                </span>
              )}
            </>
          ) : (
            <>
              <strong>{hovered[0]}</strong> · {fp(hovered[1])}
              {hoverChgPct != null && (
                <span className={hoverChgPct >= 0 ? 'pos' : 'neg'} style={{ marginLeft: 4 }}>
                  ({fmtPct(hoverChgPct, true, 2)})
                </span>
              )}
              {showSma && hovered[2] != null ? ` · SMA50 ${fp(hovered[2])}` : ''}
            </>
          )
        ) : (
          <span className="muted">
            {zoom?.isZoomed && baseLength ? `${seriesLength}/${baseLength}` : seriesLength} sessions · LTP <strong style={{ color: 'var(--ink)' }}>{fp(ltp)}</strong>
          </span>
        )}
        {onExpand && (
          <button
            type="button"
            className="btn btn-ghost"
            style={{ padding: '2px 7px', fontSize: '0.72rem', marginLeft: 8 }}
            title="Open full-width chart modal"
            onClick={onExpand}
          >
            Expand
          </button>
        )}
      </div>
    </div>
  );
}
