import React, { useMemo, useState } from 'react';
import InfoTip from './InfoTip';
import { COLORS, RANGES, stockCompareKey } from '../utils/compareBasics';
import { fmtPct, fmtPrice, fmtUsd, isUsHolding as isUs } from '../utils/format';
import { optNum, safePositiveFx } from '../utils/safePrimitives';

export default function CompareChart({ stocks, chartMap, range, onRangeChange, usCurrency, fxRate = 86 }) {
  const [hoverIdx, setHoverIdx] = useState(null);
  const safeFx = safePositiveFx(fxRate, 86);

  const rCfg = RANGES.find((r) => r.id === range) || RANGES[2];
  const cutoffIso = useMemo(() => {
    const d = new Date(Date.now() - rCfg.days * 86400000);
    return d.toISOString().slice(0, 10);
  }, [rCfg.days]);

  const { dates, lines, minY, maxY, yTicks } = useMemo(() => {
    const dateSet = new Set();
    const byKeyDate = new Map();
    const symCounts = new Map();
    for (const st of stocks) {
      const bare = String(st?.sym || '').toUpperCase();
      symCounts.set(bare, (symCounts.get(bare) || 0) + 1);
    }
    for (const st of stocks) {
      const sk = stockCompareKey(st);
      const ser = (chartMap && Object.hasOwn(chartMap, sk) ? chartMap[sk] : null)
        || (chartMap && Object.hasOwn(chartMap, st.sym) ? chartMap[st.sym] : []);
      const m = new Map();
      for (const row of Array.isArray(ser) ? ser : []) {
        const px = optNum(row?.[1]);
        if (typeof row?.[0] === 'string' && row[0] >= cutoffIso && px != null && px > 0) {
          m.set(row[0], px);
          dateSet.add(row[0]);
        }
      }
      byKeyDate.set(sk, m);
    }
    const sortedDates = [...dateSet].sort();
    if (sortedDates.length < 2) {
      return { dates: sortedDates, lines: [], minY: -5, maxY: 5, yTicks: [] };
    }

    let lo = 0;
    let hi = 0;
    const computed = stocks.map((st, sIdx) => {
      const sk = stockCompareKey(st);
      const m = byKeyDate.get(sk) || new Map();
      let base = null;
      let last = null;
      const pts = sortedDates.map((d) => {
        if (m.has(d)) last = m.get(d);
        if (base === null && last !== null) base = last;
        if (base === null || last === null) return null;
        const pct = ((last - base) / base) * 100;
        if (pct < lo) lo = pct;
        if (pct > hi) hi = pct;
        return { pct, price: last };
      });
      const lastValid = [...pts].reverse().find((p) => p !== null);
      const dup = (symCounts.get(String(st?.sym || '').toUpperCase()) || 0) > 1;
      return {
        key: sk,
        sym: st.sym,
        label: dup ? `${st.sym} (${isUs(st) ? 'US' : 'IN'})` : st.sym,
        stock: st,
        color: COLORS[sIdx % COLORS.length],
        pts,
        endPct: lastValid ? lastValid.pct : null,
      };
    });

    const span = hi - lo || 10;
    const yMin = lo - span * 0.1;
    const yMax = hi + span * 0.1;
    const ticks = [];
    const nTicks = 5;
    for (let i = 0; i <= nTicks; i += 1) {
      ticks.push(yMin + ((yMax - yMin) * i) / nTicks);
    }
    return { dates: sortedDates, lines: computed, minY: yMin, maxY: yMax, yTicks: ticks };
  }, [stocks, chartMap, cutoffIso]);

  const W = 880;
  const H = 290;
  const pad = { top: 14, right: 20, bottom: 26, left: 54 };
  const innerW = W - pad.left - pad.right;
  const innerH = H - pad.top - pad.bottom;
  const xOf = (i) => pad.left + (i / Math.max(dates.length - 1, 1)) * innerW;
  const yOf = (v) => pad.top + ((maxY - v) / (maxY - minY || 1)) * innerH;

  const updateHover = (clientX, target) => {
    if (!dates.length) return;
    const rect = target.getBoundingClientRect();
    if (!rect.width) return;
    const relX = ((clientX - rect.left) / rect.width) * W;
    if (relX < pad.left || relX > W - pad.right) {
      setHoverIdx(null);
      return;
    }
    const idx = Math.round(((relX - pad.left) / innerW) * (dates.length - 1));
    setHoverIdx(Math.max(0, Math.min(dates.length - 1, idx)));
  };

  if (dates.length < 2) {
    return (
      <div className="chart-wrap">
        <div className="chart-head-row">
          <div className="chart-ranges" style={{ gap: 4 }}>
            {RANGES.map((r) => (
              <button
                key={r.id}
                type="button"
                className={`chart-range-btn ${range === r.id ? 'active' : ''}`}
                aria-pressed={range === r.id}
                onClick={() => {
                  onRangeChange(r.id);
                  setHoverIdx(null);
                }}
              >
                {r.label}
              </button>
            ))}
            <span className="muted" style={{ fontSize: '0.72rem', marginLeft: 6 }}>
              <InfoTip id="normalizedRet">Normalized % return (rebased to 0%)</InfoTip>
            </span>
          </div>
        </div>
        <div className="empty-state" style={{ padding: 36 }}>
          Loading or no overlapping daily chart series for the selected stocks in this range yet.
        </div>
      </div>
    );
  }

  const xLabelCount = 6;
  const xLabels = [];
  const seenIdx = new Set();
  for (let k = 0; k < xLabelCount; k += 1) {
    const idx = Math.round((k / (xLabelCount - 1)) * (dates.length - 1));
    if (seenIdx.has(idx)) continue;
    seenIdx.add(idx);
    const d = dates[idx];
    if (d) {
      xLabels.push({
        key: `${k}-${idx}`,
        x: xOf(idx),
        anchor: k === 0 ? 'start' : k === xLabelCount - 1 ? 'end' : 'middle',
        text: d.slice(5),
      });
    }
  }
  const safeHoverIdx = hoverIdx !== null && hoverIdx < dates.length ? hoverIdx : null;

  return (
    <div className="chart-wrap">
      <div className="chart-head-row">
        <div className="chart-ranges" style={{ gap: 4 }}>
          {RANGES.map((r) => (
            <button
              key={r.id}
              type="button"
              className={`chart-range-btn ${range === r.id ? 'active' : ''}`}
              aria-pressed={range === r.id}
              onClick={() => {
                onRangeChange(r.id);
                setHoverIdx(null);
              }}
            >
              {r.label}
            </button>
          ))}
          <span className="muted" style={{ fontSize: '0.72rem', marginLeft: 6 }}>
            <InfoTip id="normalizedRet">Normalized % return (rebased to 0%)</InfoTip>
          </span>
        </div>
        <div className="chart-hover-readout num" style={{ gap: 10 }}>
          {safeHoverIdx !== null ? (
            <>
              <strong>{dates[safeHoverIdx]}</strong>
              {lines.map((ln) => {
                const pt = ln.pts[safeHoverIdx];
                if (!pt) return null;
                const st = ln.stock;
                const showUsd = st && isUs(st) && usCurrency === 'USD';
                return (
                  <span key={ln.key} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontWeight: 600 }}>
                    <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: '50%', background: ln.color, flexShrink: 0 }} />
                    <span>{ln.label}:</span>{' '}
                    <span className={pt.pct >= 0 ? 'pos' : 'neg'}>{fmtPct(pt.pct, true, 1)}</span>{' '}
                    <span className="muted" style={{ fontWeight: 400 }}>
                      ({showUsd ? fmtUsd(pt.price / safeFx) : fmtPrice(pt.price)})
                    </span>
                  </span>
                );
              })}
            </>
          ) : (
            <span className="muted">Hover chart to compare returns on any date</span>
          )}
        </div>
      </div>

      <svg
        viewBox={`0 0 ${W} ${H}`}
        style={{ width: '100%', height: 'auto', display: 'block', cursor: 'crosshair', touchAction: 'pan-y' }}
        onMouseMove={(e) => updateHover(e.clientX, e.currentTarget)}
        onMouseLeave={() => setHoverIdx(null)}
        onTouchStart={(e) => { if (e.touches[0]) updateHover(e.touches[0].clientX, e.currentTarget); }}
        onTouchMove={(e) => { if (e.touches[0]) updateHover(e.touches[0].clientX, e.currentTarget); }}
        onTouchEnd={() => setHoverIdx(null)}
        onTouchCancel={() => setHoverIdx(null)}
        role="img"
        aria-label="Normalized stock comparison chart"
      >
        {yTicks.map((v, i) => (
          <g key={i}>
            <line x1={pad.left} x2={W - pad.right} y1={yOf(v)} y2={yOf(v)} stroke="#e2e8f0" strokeWidth="0.8" />
            <text x={pad.left - 7} y={yOf(v) + 3.5} fontSize="10" fill="var(--ink-muted)" textAnchor="end">
              {v > 0 ? `+${v.toFixed(0)}%` : `${v.toFixed(0)}%`}
            </text>
          </g>
        ))}

        {/* 0% baseline */}
        {minY <= 0 && maxY >= 0 && (
          <line x1={pad.left} x2={W - pad.right} y1={yOf(0)} y2={yOf(0)} stroke="#64748b" strokeWidth="1" strokeDasharray="3 3" opacity="0.7" />
        )}

        <line x1={pad.left} x2={pad.left} y1={pad.top} y2={H - pad.bottom} stroke="#cbd5e1" strokeWidth="1" />

        {lines.map((ln) => {
          const cmds = [];
          ln.pts.forEach((pt, i) => {
            if (pt === null) return;
            cmds.push(`${cmds.length === 0 ? 'M' : 'L'}${xOf(i).toFixed(1)},${yOf(pt.pct).toFixed(1)}`);
          });
          return (
            <path
              key={ln.key}
              d={cmds.join(' ')}
              fill="none"
              stroke={ln.color}
              strokeWidth="2"
              strokeLinejoin="round"
            />
          );
        })}

        {safeHoverIdx !== null && (
          <g>
            <line x1={xOf(safeHoverIdx)} x2={xOf(safeHoverIdx)} y1={pad.top} y2={H - pad.bottom} stroke="#94a3b8" strokeWidth="1" strokeDasharray="2 2" />
            {lines.map((ln) => {
              const pt = ln.pts[safeHoverIdx];
              if (!pt) return null;
              return <circle key={ln.key} cx={xOf(safeHoverIdx)} cy={yOf(pt.pct)} r="3.8" fill={ln.color} stroke="#fff" strokeWidth="1.5" />;
            })}
          </g>
        )}

        {xLabels.map((xl) => (
          <text key={xl.key} x={xl.x} y={H - 6} fontSize="10" fill="var(--ink-muted)" textAnchor={xl.anchor}>
            {xl.text}
          </text>
        ))}
      </svg>

      <div className="chart-legend" style={{ gap: 14, flexWrap: 'wrap' }}>
        {lines.map((ln) => (
          <span key={ln.key} className="legend-item num">
            <span className="legend-line" style={{ background: ln.color, height: 3 }} />
            <strong>{ln.label}</strong>
            {ln.endPct != null && (
              <span className={ln.endPct >= 0 ? 'pos' : 'neg'} style={{ marginLeft: 3 }}>
                {fmtPct(ln.endPct, true, 1)}
              </span>
            )}
          </span>
        ))}
      </div>
    </div>
  );
}

