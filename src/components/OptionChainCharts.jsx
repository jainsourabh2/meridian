import React, { memo, useMemo, useState } from 'react';
import { BarChart3, Layers, TrendingUp } from 'lucide-react';
import { optNum } from '../utils/safePrimitives';

const CHART_TABS = [
  { id: 'oi', label: 'OI Walls & Spot', icon: BarChart3 },
  { id: 'iv', label: 'IV Smile & Skew', icon: TrendingUp },
  { id: 'gex', label: 'Dealer GEX & Max Pain', icon: Layers },
];

function fmtOi(v) {
  const n = optNum(v);
  if (n == null) return '—';
  const abs = Math.abs(n);
  if (abs >= 1e7) return `${(abs / 1e7).toFixed(2)}Cr`;
  if (abs >= 1e5) return `${(abs / 1e5).toFixed(1)}L`;
  if (abs >= 1e3) return `${(abs / 1e3).toFixed(0)}K`;
  return String(Math.round(abs));
}

function fmt2(v) {
  const n = optNum(v);
  if (n == null) return '—';
  return n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

const OptionChainCharts = memo(function OptionChainCharts({ analysis, selectedStrike = null, onSelectStrike }) {
  const [chartTab, setChartTab] = useState('oi');
  const [hoverIdx, setHoverIdx] = useState(null);

  const rows = useMemo(() => (Array.isArray(analysis?.rows) ? analysis.rows : []), [analysis]);
  const s = analysis?.summary || {};
  const spot = optNum(analysis?.spot?.ltp) ?? 0;

  const painByStrike = useMemo(() => {
    const m = new Map();
    for (const pt of (analysis?.maxPainCurve || [])) {
      m.set(pt.strike, pt);
    }
    return m;
  }, [analysis]);

  if (!rows.length) return null;

  const W = 920;
  const H = 270;
  const padL = 56;
  const padR = 24;
  const padT = 26;
  const padB = 42;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const n = rows.length;
  const stepX = plotW / Math.max(1, n);

  // Spot continuous X position interpolated across displayed strikes
  const minK = rows[0].strike;
  const maxK = rows[n - 1].strike;
  const xForIndex = (i) => padL + (i + 0.5) * stepX;
  const spotX = (() => {
    if (n === 1 || maxK <= minK || spot <= 0) return xForIndex(Math.floor(n / 2));
    for (let i = 0; i < n - 1; i += 1) {
      const k0 = rows[i].strike;
      const k1 = rows[i + 1].strike;
      if (spot >= k0 && spot <= k1) {
        const frac = (spot - k0) / Math.max(1, k1 - k0);
        return xForIndex(i) + frac * stepX;
      }
    }
    return spot < minK ? padL : (W - padR);
  })();

  const activeRow = hoverIdx != null && rows[hoverIdx]
    ? rows[hoverIdx]
    : (selectedStrike != null ? rows.find((r) => r.strike === selectedStrike) : rows.find((r) => r.isAtm)) || rows[Math.floor(n / 2)];

  const maxOi = Math.max(1, ...rows.map((r) => Math.max(r.ce?.oi || 0, r.pe?.oi || 0)));
  const ivVals = rows.flatMap((r) => [r.ce?.iv, r.pe?.iv]).filter((v) => v != null && v > 0 && v < 150);
  const minIv = ivVals.length ? Math.max(0, Math.floor(Math.min(...ivVals) - 2)) : 5;
  const maxIv = ivVals.length ? Math.ceil(Math.max(...ivVals) + 2) : 30;
  const ivSpan = Math.max(4, maxIv - minIv);

  const maxAbsGex = Math.max(1, ...rows.map((r) => Math.abs(r.netGexCr || 0)));
  const painVals = rows.map((r) => painByStrike.get(r.strike)?.totalPainCr ?? 0);
  const minPain = Math.min(...painVals);
  const maxPainVal = Math.max(...painVals);
  const painSpan = Math.max(1, maxPainVal - minPain);

  const labelEvery = n > 28 ? 3 : (n > 16 ? 2 : 1);

  const buildPolyline = (getter, minY, spanY) => {
    const pts = [];
    for (let i = 0; i < n; i += 1) {
      const val = getter(rows[i]);
      if (val == null || !Number.isFinite(val)) continue;
      const x = xForIndex(i);
      const y = padT + plotH - ((val - minY) / spanY) * plotH;
      pts.push(`${x.toFixed(1)},${Math.max(padT, Math.min(padT + plotH, y)).toFixed(1)}`);
    }
    return pts.join(' ');
  };

  return (
    <div className="oc-charts-card">
      <div className="oc-charts-head">
        <div className="oc-chart-tabs" role="tablist" aria-label="Option Chain Visual Analytics">
          {CHART_TABS.map((t) => {
            const Icon = t.icon;
            const active = chartTab === t.id;
            return (
              <button
                key={t.id}
                id={`oc-chart-tab-${t.id}`}
                type="button"
                role="tab"
                aria-selected={active}
                aria-controls="oc-chart-tabpanel"
                className={`oc-chart-tab${active ? ' active' : ''}`}
                onClick={() => setChartTab(t.id)}
              >
                <Icon size={14} />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>

        {activeRow && (
          <div className="oc-chart-readout num">
            <span className="oc-readout-strike">Strike {activeRow.strike.toLocaleString('en-IN')}{activeRow.isAtm ? ' (ATM)' : ''}</span>
            <span className="neg">CE OI {fmtOi(activeRow.ce?.oi)} · ₹{fmt2(activeRow.ce?.ltp)}</span>
            <span className="pos">PE OI {fmtOi(activeRow.pe?.oi)} · ₹{fmt2(activeRow.pe?.ltp)}</span>
            <span>IV {activeRow.ce?.iv != null ? `${activeRow.ce.iv.toFixed(1)}%` : '—'} / {activeRow.pe?.iv != null ? `${activeRow.pe.iv.toFixed(1)}%` : '—'}</span>
            <span className={activeRow.netGexCr >= 0 ? 'pos' : 'neg'}>
              GEX {activeRow.netGexCr >= 0 ? '+' : '−'}₹{Math.abs(activeRow.netGexCr).toFixed(1)}Cr
            </span>
          </div>
        )}
      </div>

      <div className="oc-chart-scroll" id="oc-chart-tabpanel" role="tabpanel" aria-labelledby={`oc-chart-tab-${chartTab}`}>
        <svg
          className="oc-svg"
          viewBox={`0 0 ${W} ${H}`}
          role="img"
          aria-label={`${analysis.label} ${CHART_TABS.find((t) => t.id === chartTab)?.label || 'Option Chain Chart'}`}
          onMouseLeave={() => setHoverIdx(null)}
        >
          {/* Horizontal grid lines */}
          {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
            const y = padT + plotH * (1 - frac);
            let axisText = '';
            if (chartTab === 'oi') {
              axisText = fmtOi(maxOi * frac);
            } else if (chartTab === 'iv') {
              axisText = `${(minIv + ivSpan * frac).toFixed(0)}%`;
            } else {
              const gVal = (frac * 2 - 1) * maxAbsGex;
              axisText = `${gVal >= 0 ? '+' : '−'}${Math.abs(gVal) >= 100 ? Math.round(Math.abs(gVal)) : Math.abs(gVal).toFixed(0)}Cr`;
            }
            return (
              <g key={frac}>
                <line x1={padL} y1={y} x2={W - padR} y2={y} className="oc-grid-line" />
                <text x={padL - 8} y={y + 3} textAnchor="end" className="oc-axis-lbl">{axisText}</text>
              </g>
            );
          })}

          {/* Chart Tab 1: Call OI vs Put OI grouped bars */}
          {chartTab === 'oi' && rows.map((r, i) => {
            const cx = xForIndex(i);
            const barW = Math.max(3, Math.min(12, stepX * 0.36));
            const cH = ((r.ce?.oi || 0) / maxOi) * plotH;
            const pH = ((r.pe?.oi || 0) / maxOi) * plotH;
            const isActive = hoverIdx === i || selectedStrike === r.strike;
            return (
              <g
                key={r.strike}
                className="oc-bar-group"
                onMouseEnter={() => setHoverIdx(i)}
                onClick={() => onSelectStrike?.(r.strike)}
              >
                <rect
                  x={cx - stepX * 0.48}
                  y={padT}
                  width={stepX * 0.96}
                  height={plotH}
                  className={isActive ? 'oc-hover-band' : 'oc-hit-band'}
                />
                <rect
                  x={cx - barW - 1}
                  y={padT + plotH - cH}
                  width={barW}
                  height={Math.max(1, cH)}
                  rx={2}
                  className={`oc-bar-call${r.isMaxCallOi ? ' oc-bar-wall' : ''}`}
                />
                <rect
                  x={cx + 1}
                  y={padT + plotH - pH}
                  width={barW}
                  height={Math.max(1, pH)}
                  rx={2}
                  className={`oc-bar-put${r.isMaxPutOi ? ' oc-bar-wall' : ''}`}
                />
                {r.isMaxPain && (
                  <circle cx={cx} cy={padT + 8} r={4.5} className="oc-mp-dot" />
                )}
              </g>
            );
          })}

          {/* Chart Tab 2: Call IV & Put IV Smile Curves */}
          {chartTab === 'iv' && (
            <>
              <polyline
                fill="none"
                points={buildPolyline((r) => (r.ce?.iv != null && r.ce.iv < 150 ? r.ce.iv : null), minIv, ivSpan)}
                className="oc-iv-call-line"
              />
              <polyline
                fill="none"
                points={buildPolyline((r) => (r.pe?.iv != null && r.pe.iv < 150 ? r.pe.iv : null), minIv, ivSpan)}
                className="oc-iv-put-line"
              />
              {rows.map((r, i) => {
                const cx = xForIndex(i);
                const cyC = r.ce?.iv != null && r.ce.iv < 150
                  ? padT + plotH - ((r.ce.iv - minIv) / ivSpan) * plotH
                  : null;
                const cyP = r.pe?.iv != null && r.pe.iv < 150
                  ? padT + plotH - ((r.pe.iv - minIv) / ivSpan) * plotH
                  : null;
                const isActive = hoverIdx === i || selectedStrike === r.strike;
                return (
                  <g
                    key={r.strike}
                    className="oc-bar-group"
                    onMouseEnter={() => setHoverIdx(i)}
                    onClick={() => onSelectStrike?.(r.strike)}
                  >
                    <rect
                      x={cx - stepX * 0.48}
                      y={padT}
                      width={stepX * 0.96}
                      height={plotH}
                      className={isActive ? 'oc-hover-band' : 'oc-hit-band'}
                    />
                    {cyC != null && <circle cx={cx} cy={Math.max(padT, Math.min(padT + plotH, cyC))} r={isActive ? 4.5 : 3} className="oc-dot-call" />}
                    {cyP != null && <circle cx={cx} cy={Math.max(padT, Math.min(padT + plotH, cyP))} r={isActive ? 4.5 : 3} className="oc-dot-put" />}
                  </g>
                );
              })}
            </>
          )}

          {/* Chart Tab 3: Signed Dealer Net GEX Bars + Max Pain Trough Curve Overlay */}
          {chartTab === 'gex' && (
            <>
              <line x1={padL} y1={padT + plotH / 2} x2={W - padR} y2={padT + plotH / 2} className="oc-zero-line" />
              {rows.map((r, i) => {
                const cx = xForIndex(i);
                const barW = Math.max(4, Math.min(18, stepX * 0.62));
                const midY = padT + plotH / 2;
                const hPx = (Math.abs(r.netGexCr || 0) / maxAbsGex) * (plotH / 2 - 4);
                const isPos = (r.netGexCr || 0) >= 0;
                const isActive = hoverIdx === i || selectedStrike === r.strike;
                return (
                  <g
                    key={r.strike}
                    className="oc-bar-group"
                    onMouseEnter={() => setHoverIdx(i)}
                    onClick={() => onSelectStrike?.(r.strike)}
                  >
                    <rect
                      x={cx - stepX * 0.48}
                      y={padT}
                      width={stepX * 0.96}
                      height={plotH}
                      className={isActive ? 'oc-hover-band' : 'oc-hit-band'}
                    />
                    <rect
                      x={cx - barW / 2}
                      y={isPos ? midY - hPx : midY}
                      width={barW}
                      height={Math.max(1.5, hPx)}
                      rx={2}
                      className={isPos ? 'oc-bar-put' : 'oc-bar-call'}
                    />
                  </g>
                );
              })}
              {/* Max Pain Payout Trough Curve */}
              <polyline
                fill="none"
                points={buildPolyline((r) => painByStrike.get(r.strike)?.totalPainCr ?? null, minPain, painSpan)}
                className="oc-pain-line"
              />
            </>
          )}

          {/* Spot Vertical Reference Line */}
          <line x1={spotX} y1={padT - 4} x2={spotX} y2={padT + plotH} className="oc-spot-line" />
          <text
            x={Math.max(padL + 38, Math.min(W - padR - 38, spotX))}
            y={padT - 9}
            textAnchor="middle"
            className="oc-spot-tag"
          >
            SPOT {fmt2(spot)}
          </text>

          {/* X-axis Strike Labels (collision-free spacing around priority ATM/Wall/MaxPain ticks) */}
          {(() => {
            let lastLabelX = -Infinity;
            const minGapPx = 38;
            return rows.map((r, i) => {
              const isPriority = r.isAtm || r.isMaxCallOi || r.isMaxPutOi || r.isMaxPain;
              const cx = xForIndex(i);
              if (!isPriority && i % labelEvery !== 0) return null;
              if (!isPriority) {
                const nearPriority = rows.some((o, j) => (
                  j !== i && (o.isAtm || o.isMaxCallOi || o.isMaxPutOi || o.isMaxPain) && Math.abs(xForIndex(j) - cx) < minGapPx
                ));
                if (nearPriority) return null;
              }
              if (cx - lastLabelX < minGapPx && !r.isAtm) return null;
              lastLabelX = cx;
              return (
                <text
                  key={`x-${r.strike}`}
                  x={cx}
                  y={H - 14}
                  textAnchor="middle"
                  className={`oc-axis-lbl${r.isAtm ? ' oc-axis-atm' : ''}`}
                >
                  {r.strike}
                </text>
              );
            });
          })()}
        </svg>
      </div>

      <div className="oc-chart-legend">
        {chartTab === 'oi' && (
          <>
            <span><i className="oc-leg-swatch oc-sw-call" /> Call OI (Resistance Wall: {s.resistanceWall?.strike ?? '—'})</span>
            <span><i className="oc-leg-swatch oc-sw-put" /> Put OI (Support Wall: {s.supportWall?.strike ?? '—'})</span>
            <span><i className="oc-leg-swatch oc-sw-spot" /> Live Spot ({fmt2(spot)})</span>
            <span><i className="oc-leg-swatch oc-sw-mp" /> Max Pain ({s.maxPainStrike ?? '—'})</span>
          </>
        )}
        {chartTab === 'iv' && (
          <>
            <span><i className="oc-leg-swatch oc-sw-call" /> Call IV%</span>
            <span><i className="oc-leg-swatch oc-sw-put" /> Put IV%</span>
            <span><i className="oc-leg-swatch oc-sw-spot" /> Spot · ATM IV {s.atmIvPct != null ? `${s.atmIvPct.toFixed(2)}%` : '—'} · 25Δ Skew {s.ivSkewPts != null ? `${s.ivSkewPts >= 0 ? '+' : ''}${s.ivSkewPts.toFixed(2)}%` : '—'}</span>
          </>
        )}
        {chartTab === 'gex' && (
          <>
            <span><i className="oc-leg-swatch oc-sw-put" /> +GEX (Dealer Pinning)</span>
            <span><i className="oc-leg-swatch oc-sw-call" /> −GEX (Breakout Amplifier)</span>
            <span><i className="oc-leg-swatch oc-sw-mp" /> Max Pain Payout Curve (Lowest Point = {s.maxPainStrike ?? '—'})</span>
          </>
        )}
      </div>
    </div>
  );
});

export default OptionChainCharts;
