import React, { useEffect, useMemo, useState } from 'react';
import { TrendingUp } from 'lucide-react';
import { computeRelativeStrengthOverlay } from '../utils/planningAdvanced';
import { fmtPct } from '../utils/format';
import { finiteOr } from '../utils/planningMath';

const LINE_COLORS = ['#2563eb', '#059669', '#d97706', '#9333ea', '#e11d48'];
const RANGES = [
  { id: '1M', label: '1M', bars: 22 },
  { id: '3M', label: '3M', bars: 63 },
  { id: '6M', label: '6M', bars: 126 },
  { id: '1Y', label: '1Y', bars: 252 },
];

export default function RelativeStrengthChart({ stocks = [], chartMap = {} }) {
  const [rangeId, setRangeId] = useState('1Y');
  const [showRatio, setShowRatio] = useState(true);
  const [hoverIdx, setHoverIdx] = useState(null);

  const bars = (RANGES.find((r) => r.id === rangeId) || RANGES[3]).bars;

  useEffect(() => {
    setHoverIdx(null);
  }, [rangeId, stocks]);

  const data = useMemo(
    () => computeRelativeStrengthOverlay(stocks, chartMap, bars),
    [stocks, chartMap, bars]
  );

  if (!data.dates.length || data.series.length < 2) return null;

  const W = 760;
  const H = 230;
  const padL = 46;
  const padR = 16;
  const padT = 16;
  const padB = 26;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const allVals = data.series.flatMap((s) => s.points).filter((v) => typeof v === 'number' && Number.isFinite(v));
  const minV = Math.min(95, ...allVals);
  const maxV = Math.max(105, ...allVals);
  const span = Math.max(1, maxV - minV);
  const n = data.dates.length;

  const xOf = (i) => padL + (n > 1 ? (i / (n - 1)) * plotW : 0);
  const yOf = (v) => padT + ((maxV - v) / span) * plotH;

  const buildPath = (pts) => {
    let d = '';
    for (let i = 0; i < pts.length; i += 1) {
      const v = pts[i];
      if (typeof v !== 'number' || !Number.isFinite(v)) continue;
      d += `${d ? ' L ' : 'M '}${xOf(i).toFixed(1)} ${yOf(v).toFixed(1)}`;
    }
    return d;
  };

  // Ratio chart scales
  const validR = data.ratioSeries.filter((v) => typeof v === 'number' && Number.isFinite(v));
  const rMin = validR.length ? Math.min(96, ...validR) : 95;
  const rMax = validR.length ? Math.max(104, ...validR) : 105;
  const rSpan = Math.max(1, rMax - rMin);
  const RH = 96;
  const rPlotH = RH - 22;
  const ryOf = (v) => 10 + ((rMax - v) / rSpan) * rPlotH;
  const buildRatioPath = () => {
    let d = '';
    for (let i = 0; i < data.ratioSeries.length; i += 1) {
      const v = data.ratioSeries[i];
      if (typeof v !== 'number' || !Number.isFinite(v)) continue;
      d += `${d ? ' L ' : 'M '}${xOf(i).toFixed(1)} ${ryOf(v).toFixed(1)}`;
    }
    return d;
  };

  const updateHoverFromClientX = (clientX, el) => {
    if (n <= 1 || !el) return;
    const rect = el.getBoundingClientRect();
    if (!(rect.width > 0)) return;
    const relX = ((clientX - rect.left) / rect.width) * W;
    const ratio = Math.max(0, Math.min(1, (relX - padL) / plotW));
    setHoverIdx(Math.round(ratio * (n - 1)));
  };

  const handleMouseMove = (e) => {
    updateHoverFromClientX(e.clientX, e.currentTarget);
  };

  const handleTouch = (e) => {
    const touch = e.touches?.[0];
    if (touch) updateHoverFromClientX(touch.clientX, e.currentTarget);
  };

  const safeHoverIdx = hoverIdx != null && hoverIdx >= 0 && hoverIdx < n ? hoverIdx : null;
  const activeIdx = safeHoverIdx != null ? safeHoverIdx : n - 1;
  const baseLineY = yOf(100);
  const ratioChange = finiteOr(data.ratioChangePct, 0);
  const xTickIndices = [...new Set([0, Math.floor((n - 1) / 2), n - 1])];

  return (
    <section className="card">
      <div className="section-head" style={{ marginBottom: 10 }}>
        <div>
          <h3 style={{ display: 'flex', alignItems: 'center', gap: 7, margin: 0 }}>
            <TrendingUp size={16} /> Rebased-100 Relative Performance &amp; Drawdown Overlay
          </h3>
          <p className="muted" style={{ fontSize: 'var(--text-xs)', margin: '3px 0 0' }}>
            Indexed to 100 at start of window ({data.dates[0]} to {data.dates[n - 1]})
          </p>
        </div>
        <div className="pill-row">
          {RANGES.map((r) => (
            <button
              key={r.id}
              type="button"
              className={`chip ${rangeId === r.id ? 'active' : ''}`}
              aria-pressed={rangeId === r.id}
              onClick={() => setRangeId(r.id)}
            >
              {r.label}
            </button>
          ))}
          <button
            type="button"
            className={`chip ${showRatio ? 'active' : ''}`}
            aria-pressed={showRatio}
            onClick={() => setShowRatio((v) => !v)}
          >
            RS Ratio ({data.ratioPair})
          </button>
        </div>
      </div>

      {/* Legend + Hover Readout */}
      <div className="rs-legend num">
        <span className="muted" style={{ fontSize: 'var(--text-xs)' }}>{data.dates[activeIdx]}</span>
        {data.series.map((s, idx) => {
          const val = s.points[activeIdx];
          const chg = val != null ? val - 100 : s.totalRetPct;
          return (
            <span key={s.key || s.sym} className="rs-legend-item">
              <span className="rs-dot" style={{ background: LINE_COLORS[idx % LINE_COLORS.length] }} />
              <strong>{s.label || s.sym}</strong>
              <span className={chg >= 0 ? 'pos' : 'neg'}>{fmtPct(chg)}</span>
              <span className="muted" style={{ fontSize: '0.68rem' }}>(Max DD {fmtPct(s.maxDdPct)})</span>
            </span>
          );
        })}
      </div>

      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="rs-svg"
        onMouseMove={handleMouseMove}
        onMouseLeave={() => setHoverIdx(null)}
        onTouchStart={handleTouch}
        onTouchMove={handleTouch}
        onTouchEnd={() => setHoverIdx(null)}
        onTouchCancel={() => setHoverIdx(null)}
        role="img"
        aria-label="Rebased relative performance chart"
      >
        {/* Horizontal gridlines */}
        {[0, 0.25, 0.5, 0.75, 1].map((t, i) => {
          const v = minV + span * (1 - t);
          const y = padT + t * plotH;
          return (
            <g key={i}>
              <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="var(--border)" strokeDasharray="3 3" />
              <text x={padL - 6} y={y + 3} textAnchor="end" fontSize="10" fill="var(--ink-muted)">
                {Math.round(v)}
              </text>
            </g>
          );
        })}

        {/* 100 baseline */}
        <line x1={padL} y1={baseLineY} x2={W - padR} y2={baseLineY} stroke="var(--border-strong)" strokeWidth="1.2" />

        {/* Series paths */}
        {data.series.map((s, idx) => (
          <path
            key={s.key || s.sym}
            d={buildPath(s.points)}
            fill="none"
            stroke={LINE_COLORS[idx % LINE_COLORS.length]}
            strokeWidth="2"
            strokeLinejoin="round"
          />
        ))}

        {/* Hover crosshair */}
        {safeHoverIdx != null && (
          <g>
            <line x1={xOf(safeHoverIdx)} y1={padT} x2={xOf(safeHoverIdx)} y2={H - padB} stroke="var(--ink-muted)" strokeDasharray="3 3" />
            {data.series.map((s, idx) => {
              const v = s.points[safeHoverIdx];
              if (typeof v !== 'number' || !Number.isFinite(v)) return null;
              return (
                <circle
                  key={s.key || s.sym}
                  cx={xOf(safeHoverIdx)}
                  cy={yOf(v)}
                  r="3.5"
                  fill={LINE_COLORS[idx % LINE_COLORS.length]}
                />
              );
            })}
          </g>
        )}

        {/* X-axis dates */}
        {xTickIndices.map((idx) => (
          <text
            key={idx}
            x={xOf(idx)}
            y={H - 6}
            textAnchor={idx === 0 ? 'start' : idx === n - 1 ? 'end' : 'middle'}
            fontSize="10"
            fill="var(--ink-muted)"
          >
            {data.dates[idx]}
          </text>
        ))}
      </svg>

      {showRatio && validR.length >= 2 && (
        <div style={{ marginTop: 10, borderTop: '1px solid var(--border)', paddingTop: 8 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 'var(--text-xs)', marginBottom: 4 }}>
            <strong>Relative Strength Ratio: {data.ratioPair}</strong>
            <span className={`num ${ratioChange >= 0 ? 'pos' : 'neg'}`} style={{ fontWeight: 600 }}>
              {ratioChange >= 0 ? 'Outperforming' : 'Lagging'} ({fmtPct(ratioChange)})
            </span>
          </div>
          <svg viewBox={`0 0 ${W} ${RH}`} className="rs-svg" role="img" aria-label={`Relative strength ratio chart: ${data.ratioPair}`}>
            <line x1={padL} y1={ryOf(100)} x2={W - padR} y2={ryOf(100)} stroke="var(--border-strong)" strokeDasharray="3 3" />
            <path
              d={buildRatioPath()}
              fill="none"
              stroke={ratioChange >= 0 ? 'var(--profit)' : 'var(--loss)'}
              strokeWidth="1.8"
            />
            <text x={padL - 6} y={ryOf(100) + 3} textAnchor="end" fontSize="9" fill="var(--ink-muted)">100</text>
          </svg>
        </div>
      )}
    </section>
  );
}
