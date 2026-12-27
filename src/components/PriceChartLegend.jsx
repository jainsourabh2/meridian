import React from 'react';
import InfoTip from './InfoTip';

export default function PriceChartLegend({
  activeType,
  lineColor,
  showLevels,
  showFib,
  fibData,
  fmtAxis,
  activePattern,
  patColor,
  showAvg,
  avg,
  showBenchmark,
  benchCagr,
  benchLabel,
  hasSma,
  showSma,
  setShowSma,
  hasBb,
  showBb,
  setShowBb,
  hasLevels,
  setShowLevels,
  detectedPatterns,
  showPattern,
  setShowPattern,
  patternIdx,
  setPatternIdx,
  setShowFib,
  setShowBenchmark,
  setShowAvg,
}) {
  return (
    <div className="chart-legend" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        {activeType === 'candles' ? (
          <>
            <span className="legend-item"><span className="legend-line" style={{ background: '#15803d', height: 8, width: 5, borderRadius: 1 }} />Bull</span>
            <span className="legend-item"><span className="legend-line" style={{ background: '#b91c1c', height: 8, width: 5, borderRadius: 1 }} />Bear</span>
          </>
        ) : (
          <span className="legend-item"><span className="legend-line" style={{ background: lineColor }} />Close</span>
        )}
        {showLevels && (
          <>
            <span className="legend-item"><span className="legend-line" style={{ background: '#0f766e' }} />R1/R2</span>
            <span className="legend-item"><span className="legend-line" style={{ background: '#b45309' }} />S1/S2</span>
            <span className="legend-item"><span className="legend-line" style={{ background: '#b91c1c' }} />SL</span>
          </>
        )}
        {showFib && fibData && (
          <span className="legend-item" title={`Fibonacci retracement (${fibData.isUpswing ? 'upswing' : 'downswing'}) from ${fmtAxis(fibData.lo)} to ${fmtAxis(fibData.hi)}`}>
            <span className="legend-line" style={{ background: '#7c3aed' }} />Fib ({fibData.isUpswing ? 'up' : 'down'})
          </span>
        )}
        {activePattern && (
          <span className="legend-item" title={`${activePattern.name} (${activePattern.bias} · ${activePattern.window}): ${activePattern.desc}`}>
            <span className="legend-line" style={{ background: patColor }} />
            {activePattern.name}
          </span>
        )}
        {showAvg && avg > 0 && (
          <span className="legend-item"><span className="legend-line" style={{ background: '#1d4ed8' }} />Avg</span>
        )}
        {showBenchmark && (
          <span className="legend-item" title={`Normalized reference curve at ${(benchCagr * 100).toFixed(0)}% annualized CAGR starting at first visible close`}>
            <span className="legend-line" style={{ background: '#f59e0b' }} />{benchLabel}
          </span>
        )}
      </div>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        {hasSma && (
          <label className="check-label" style={{ fontSize: 'var(--text-xs)' }} title="50-day Simple Moving Average (medium-term trend line)">
            <input type="checkbox" checked={showSma} onChange={(e) => setShowSma(e.target.checked)} />
            <InfoTip id="sma">SMA 50</InfoTip>
          </label>
        )}
        {hasBb && (
          <label className="check-label" style={{ fontSize: 'var(--text-xs)' }} title="Bollinger Bands (20-day ± 2 standard deviations volatility envelope)">
            <input type="checkbox" checked={showBb} onChange={(e) => setShowBb(e.target.checked)} />
            <InfoTip id="bb">Bollinger</InfoTip>
          </label>
        )}
        {hasLevels && (
          <label className="check-label" style={{ fontSize: 'var(--text-xs)' }} title="Horizontal support (S1/S2), resistance (R1/R2), and closing stop-loss (SL) lines">
            <input type="checkbox" checked={showLevels} onChange={(e) => setShowLevels(e.target.checked)} />
            <InfoTip id="support">S/R &amp; SL</InfoTip>
          </label>
        )}
        {detectedPatterns.length > 0 && (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <label className="check-label" style={{ fontSize: 'var(--text-xs)' }} title="Overlay the detected classical chart pattern lines and key breakout level">
              <input type="checkbox" checked={showPattern} onChange={(e) => setShowPattern(e.target.checked)} />
              <InfoTip id="chartPattern">Pattern</InfoTip>
            </label>
            {showPattern && detectedPatterns.length > 1 && (
              <select
                className="select"
                value={patternIdx}
                onChange={(e) => setPatternIdx(Number(e.target.value))}
                aria-label="Select chart pattern overlay"
                style={{ height: 22, minHeight: 22, padding: '0 6px', fontSize: '0.68rem', minWidth: 0 }}
              >
                {detectedPatterns.map((p, i) => (
                  <option key={p.name} value={i}>
                    {p.name} ({p.confidence}%)
                  </option>
                ))}
              </select>
            )}
          </span>
        )}
        <label className="check-label" style={{ fontSize: 'var(--text-xs)' }} title="Plot Fibonacci retracement levels and the 38.2%-61.8% golden pocket">
          <input type="checkbox" checked={showFib} onChange={(e) => setShowFib(e.target.checked)} />
          <InfoTip id="fibonacci">Fibonacci</InfoTip>
        </label>
        <label className="check-label" style={{ fontSize: 'var(--text-xs)' }} title={`Compare against normalized ${benchLabel} baseline CAGR curve starting from first visible close`}>
          <input type="checkbox" checked={showBenchmark} onChange={(e) => setShowBenchmark(e.target.checked)} />
          <span>vs Index</span>
        </label>
        {avg > 0 && (
          <label className="check-label" style={{ fontSize: 'var(--text-xs)' }} title="Plot your average purchase price line">
            <input type="checkbox" checked={showAvg} onChange={(e) => setShowAvg(e.target.checked)} />
            <InfoTip id="avgBuy">Avg</InfoTip>
          </label>
        )}
      </div>
    </div>
  );
}
