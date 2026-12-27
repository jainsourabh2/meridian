import React, { useEffect, useMemo, useState } from 'react';
import { Compass } from 'lucide-react';
import { apiGet } from '../utils/api';
import { fmtPct } from '../utils/format';
import { optNum } from '../utils/safePrimitives';
import LoadErrorBanner from './LoadErrorBanner';

const QUAD_COLORS = {
  Leading: 'var(--profit)',
  Weakening: 'var(--warn)',
  Lagging: 'var(--loss)',
  Improving: 'var(--accent)',
};

const QUAD_BG = {
  Leading: 'var(--profit-soft)',
  Weakening: 'var(--warn-soft)',
  Lagging: 'var(--loss-soft)',
  Improving: 'var(--accent-soft)',
};

export default function SectorRotationPanel({ onSelectIndexStock, onToast }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [retrySeq, setRetrySeq] = useState(0);
  const [hovered, setHovered] = useState(null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setLoadError('');
    apiGet('/api/indices/rotation', retrySeq > 0 ? { fresh: true } : undefined).then((r) => {
      if (!alive) return;
      if (r?.ok) setData(r);
      else if (!r?.aborted) {
        const msg = r?.error || 'Could not compute sector rotation';
        setLoadError(msg);
        onToast?.(msg);
      }
      setLoading(false);
    });
    return () => { alive = false; };
  }, [onToast, retrySeq]);

  const sectors = data?.sectors || [];
  const quadSummary = data?.quadSummary || {};

  const bounds = useMemo(() => {
    const allRs = [96, 104];
    const allMom = [96, 104];
    for (const s of sectors) {
      const rs = optNum(s?.rsRatio);
      const mom = optNum(s?.rsMomentum);
      if (rs !== null) allRs.push(rs);
      if (mom !== null) allMom.push(mom);
      for (const pt of s?.trail || []) {
        const ptrs = optNum(pt?.rs);
        const ptmom = optNum(pt?.mom);
        if (ptrs !== null) allRs.push(ptrs);
        if (ptmom !== null) allMom.push(ptmom);
      }
    }
    const maxDx = Math.max(4, ...allRs.map((v) => Math.abs(v - 100))) * 1.18;
    const maxDy = Math.max(4, ...allMom.map((v) => Math.abs(v - 100))) * 1.24;
    return { minX: 100 - maxDx, maxX: 100 + maxDx, minY: 100 - maxDy, maxY: 100 + maxDy };
  }, [sectors]);

  const W = 720;
  const H = 376;
  const pad = 38;
  const xAt = (v) => pad + ((v - bounds.minX) / (bounds.maxX - bounds.minX)) * (W - pad * 2);
  const yAt = (v) => pad + ((bounds.maxY - v) / (bounds.maxY - bounds.minY)) * (H - pad * 2);
  const cx = xAt(100);
  const cy = yAt(100);

  const labelPosMap = useMemo(() => {
    const minY = pad + 32;
    const maxY = H - pad - 26;
    const minX = pad + 8;
    const maxX = W - pad - 8;
    const lineH = 16;
    const items = sectors.map((s) => {
      const r = Math.max(4.5, Math.min(13, 4.5 + Math.sqrt(Math.max(0, Number(s.portWt) || 0)) * 1.7));
      const px = xAt(optNum(s.rsRatio) ?? 100);
      const py = yAt(optNum(s.rsMomentum) ?? 100);
      const shortTxt = `${s.sector.length > 16 ? `${s.sector.slice(0, 15)}…` : s.sector}${s.portWt > 0 ? ` (${s.portWt}%)` : ''}`;
      // Conservative width bound so actual SVG text getBBox() never exceeds estW
      const estW = Math.ceil(shortTxt.length * 6.2 + 12);
      return {
        sector: s.sector,
        portWt: Number(s.portWt) || 0,
        px,
        py,
        r,
        shortTxt,
        estW,
        alignEnd: px > cx,
        lx: px > cx ? px - r - 6 : px + r + 6,
        ly: Math.max(minY, Math.min(maxY, py + 3)),
        hideWhenIdle: false,
      };
    });
    const dots = items.map((d) => ({ sector: d.sector, px: d.px, py: d.py, r: d.r }));
    // Prioritize owned sectors (highest portfolio weight first), then outer sectors
    items.sort((a, b) => (b.portWt - a.portWt) || (Math.hypot(b.px - cx, b.py - cy) - Math.hypot(a.px - cx, a.py - cy)));
    const boxes = [];
    const hitsLabel = (x1, x2, y) => {
      if (x1 < minX || x2 > maxX || y < minY || y > maxY) return true;
      for (const b of boxes) {
        if (x1 < b.x2 + 6 && x2 + 6 > b.x1 && Math.abs(y - b.y) < lineH) return true;
      }
      return false;
    };
    const countDotHits = (x1, x2, y, selfSector) => {
      let hits = 0;
      for (const d of dots) {
        if (d.sector === selfSector) continue;
        const padR = d.r + 3;
        if (x1 - 3 < d.px + padR && x2 + 3 > d.px - padR && (y - 10) < d.py + padR && (y + 3) > d.py - padR) {
          hits += 1;
        }
      }
      return hits;
    };

    const dxRings = [0, 18, 42, 72];
    const dySteps = [0, -lineH, lineH, -lineH * 2, lineH * 2, -lineH * 3, lineH * 3, -lineH * 4, lineH * 4];
    for (const it of items) {
      const preferEnd = it.px >= cx;
      const sides = preferEnd ? [true, false] : [false, true];
      let best = null;
      for (const dx of dxRings) {
        for (const dy of dySteps) {
          const candY = Math.max(minY, Math.min(maxY, it.py + 3 + dy));
          for (const endSide of sides) {
            const candLx = endSide ? it.px - it.r - 6 - dx : it.px + it.r + 6 + dx;
            const x1 = endSide ? candLx - it.estW : candLx;
            const x2 = endSide ? candLx : candLx + it.estW;
            // Hard veto on both label-to-label and label-to-dot intersections so no dot ever obscures text
            if (hitsLabel(x1, x2, candY) || countDotHits(x1, x2, candY, it.sector) > 0) continue;
            const dist = Math.hypot(candLx - it.px, candY - (it.py + 3));
            const score = dist + (endSide !== preferEnd ? 24 : 0);
            if (!best || score < best.score) {
              best = { endSide, lx: candLx, ly: candY, x1, x2, score };
            }
          }
        }
      }
      if (best) {
        it.alignEnd = best.endSide;
        it.lx = best.lx;
        it.ly = best.ly;
        it.hideWhenIdle = false;
        boxes.push({ x1: best.x1, x2: best.x2, y: best.ly });
      } else {
        // Hard collision guarantee: never render an overlapping idle label; hovering the dot or table row always shows the full pill
        it.hideWhenIdle = true;
      }
    }
    return new Map(items.map((p) => [p.sector, p]));
  }, [sectors, bounds]);

  if (loading && !data) return <div className="empty-state">Computing Relative Rotation Graph (RRG) across Nifty 500 sectors...</div>;
  if (!sectors.length && loadError) return <LoadErrorBanner error={loadError} onRetry={() => setRetrySeq((n) => n + 1)} retrying={loading} />;
  if (!sectors.length) return <div className="empty-state">Not enough Nifty 500 1Y chart history to plot sector rotation.</div>;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <LoadErrorBanner error={loadError} onRetry={() => setRetrySeq((n) => n + 1)} retrying={loading} />
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
          <Compass size={16} />
          <strong style={{ fontSize: 'var(--text-sm)' }}>Relative Rotation Graph (RRG) — Nifty 500 Sectors vs Broad Market</strong>
          {data?.asOf && <span className="muted num" style={{ fontSize: 'var(--text-xs)' }}>as of {data.asOf}</span>}
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', fontSize: 'var(--text-xs)' }}>
          {Object.entries(QUAD_COLORS).map(([q, color]) => (
            <span key={q} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <span style={{ width: 9, height: 9, borderRadius: '50%', background: color }} />
              <strong>{q}</strong> ({quadSummary[q] || 0})
            </span>
          ))}
        </div>
      </div>

      {/* RRG SVG Chart */}
      <div style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 10, background: 'var(--surface)' }}>
        <div style={{ overflowX: 'auto', WebkitOverflowScrolling: 'touch' }}>
        <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', minWidth: 520, height: 'auto', display: 'block' }} role="img" aria-label="Sector Relative Rotation Graph">
          {/* Quadrant Backgrounds */}
          <rect x={cx} y={pad} width={W - pad - cx} height={cy - pad} fill="rgba(15, 118, 110, 0.07)" />
          <rect x={cx} y={cy} width={W - pad - cx} height={H - pad - cy} fill="rgba(217, 119, 6, 0.07)" />
          <rect x={pad} y={cy} width={cx - pad} height={H - pad - cy} fill="rgba(220, 38, 38, 0.07)" />
          <rect x={pad} y={pad} width={cx - pad} height={cy - pad} fill="rgba(37, 99, 235, 0.07)" />

          {/* Axes */}
          <line x1={pad} y1={cy} x2={W - pad} y2={cy} stroke="var(--ink-muted)" strokeWidth="1" strokeDasharray="4 3" />
          <line x1={cx} y1={pad} x2={cx} y2={H - pad} stroke="var(--ink-muted)" strokeWidth="1" strokeDasharray="4 3" />
          <rect x={pad} y={pad} width={W - pad * 2} height={H - pad * 2} fill="none" stroke="var(--border)" />

          {/* Quadrant Labels */}
          <text x={W - pad - 8} y={pad + 16} textAnchor="end" fontSize="11" fontWeight="700" fill="var(--profit)">LEADING (Strong &amp; Accelerating)</text>
          <text x={W - pad - 8} y={H - pad - 8} textAnchor="end" fontSize="11" fontWeight="700" fill="var(--warn)">WEAKENING (Losing Steam)</text>
          <text x={pad + 8} y={H - pad - 8} fontSize="11" fontWeight="700" fill="var(--loss)">LAGGING (Underperforming)</text>
          <text x={pad + 8} y={pad + 16} fontSize="11" fontWeight="700" fill="var(--accent)">IMPROVING (Early Turnaround)</text>

          <text x={W / 2} y={H - 10} textAnchor="middle" fontSize="10" fill="var(--ink-muted)">Relative Strength Ratio vs Nifty 500 (100 = Neutral)</text>
          <text x={14} y={H / 2} textAnchor="middle" fontSize="10" fill="var(--ink-muted)" transform={`rotate(-90 14 ${H / 2})`}>RS Momentum (4W)</text>

          {/* 4-week trails & current sector nodes */}
          {sectors.map((s) => {
            const color = QUAD_COLORS[s.quadrant] || '#64748b';
            const isHov = hovered === s.sector;
            const r = Math.max(4.5, Math.min(13, 4.5 + Math.sqrt(Math.max(0, Number(s.portWt) || 0)) * 1.7));
            const validTrail = (s.trail || []).filter((pt) => optNum(pt?.rs) !== null && optNum(pt?.mom) !== null);
            const pts = validTrail.map((pt) => `${xAt(Number(pt.rs)).toFixed(1)},${yAt(Number(pt.mom)).toFixed(1)}`).join(' ');
            const rsVal = optNum(s.rsRatio) ?? 100;
            const momVal = optNum(s.rsMomentum) ?? 100;
            const px = xAt(rsVal);
            const py = yAt(momVal);
            return (
              <g
                key={s.sector}
                style={{ cursor: 'pointer', opacity: hovered && !isHov ? 0.3 : 1 }}
                onMouseEnter={() => setHovered(s.sector)}
                onMouseLeave={() => setHovered(null)}
                onClick={() => setHovered((prev) => (prev === s.sector ? null : s.sector))}
              >
                {pts && <polyline fill="none" stroke={color} strokeWidth={isHov ? 2.4 : 1.3} strokeOpacity="0.65" points={pts} />}
                {validTrail.slice(0, -1).map((pt, idx) => (
                  <circle key={idx} cx={xAt(Number(pt.rs))} cy={yAt(Number(pt.mom))} r="2" fill={color} opacity="0.45" />
                ))}
                <circle cx={px} cy={py} r={r} fill={color} stroke="var(--surface)" strokeWidth="1.5" />
              </g>
            );
          })}

          {/* Static sector labels painted in a dedicated layer above dots/axes with clean surface halo */}
          <g pointerEvents="none">
            {sectors.map((s) => {
              const isHov = hovered === s.sector;
              const lp = labelPosMap.get(s.sector);
              if (isHov || lp?.hideWhenIdle) return null;
              const color = QUAD_COLORS[s.quadrant] || '#64748b';
              const r = Math.max(4.5, Math.min(13, 4.5 + Math.sqrt(Math.max(0, Number(s.portWt) || 0)) * 1.7));
              const px = xAt(optNum(s.rsRatio) ?? 100);
              const py = yAt(optNum(s.rsMomentum) ?? 100);
              const lx = lp ? lp.lx : (px > W - 165 ? px - r - 6 : px + r + 6);
              const ly = lp ? lp.ly : py + 3;
              const alignEnd = lp ? lp.alignEnd : px > W - 165;
              return (
                <g key={`lbl-${s.sector}`} style={{ opacity: hovered ? 0.25 : 1 }}>
                  {Math.hypot(lx - px, ly - py) > r + 9 && (
                    <line x1={px} y1={py} x2={lx} y2={ly - 3} stroke={color} strokeWidth="0.7" strokeOpacity="0.45" />
                  )}
                  <text
                    x={lx}
                    y={ly}
                    textAnchor={alignEnd ? 'end' : 'start'}
                    fontSize="9"
                    fontWeight={s.portWt > 0 ? '700' : '500'}
                    fill="var(--ink)"
                    stroke="var(--surface)"
                    strokeWidth="2.6"
                    strokeLinejoin="round"
                    paintOrder="stroke"
                  >
                    {lp ? lp.shortTxt : (s.sector.length > 16 ? `${s.sector.slice(0, 15)}…` : s.sector)}
                  </text>
                </g>
              );
            })}
          </g>

          {/* Elevated hovered sector pill rendered on top so even dense center clusters read clearly */}
          {hovered && (() => {
            const s = sectors.find((x) => x.sector === hovered);
            if (!s) return null;
            const color = QUAD_COLORS[s.quadrant] || '#64748b';
            const r = Math.max(4.5, Math.min(13, 4.5 + Math.sqrt(Math.max(0, Number(s.portWt) || 0)) * 1.7));
            const rsVal = optNum(s.rsRatio) ?? 100;
            const momVal = optNum(s.rsMomentum) ?? 100;
            const px = xAt(rsVal);
            const py = yAt(momVal);
            const txt = `${s.sector}${s.portWt > 0 ? ` (${s.portWt}%)` : ''} · RS ${rsVal.toFixed(1)} / Mom ${momVal.toFixed(1)}`;
            const pillW = Math.min(W - pad * 2 - 12, Math.max(120, txt.length * 5.7 + 16));
            const pillH = 20;
            const preferLeft = px > W / 2;
            const pillX = Math.max(pad + 6, Math.min(W - pad - 6 - pillW, preferLeft ? px - r - 8 - pillW : px + r + 8));
            const pillY = Math.max(pad + 22, Math.min(H - pad - 24 - pillH, py - pillH / 2));
            return (
              <g pointerEvents="none">
                <rect x={pillX} y={pillY} width={pillW} height={pillH} rx="5" fill="var(--surface)" stroke={color} strokeWidth="1.25" />
                <text x={pillX + 8} y={pillY + 13.5} fontSize="10" fontWeight="700" fill="var(--ink)">
                  {txt}
                </text>
              </g>
            );
          })()}
        </svg>
        </div>
        <p className="muted" style={{ fontSize: '0.7rem', margin: '6px 0 0' }}>
          Dot size reflects your Indian portfolio sector weight (%). Tap or hover any sector dot or row to inspect its trail (5 weekly checkpoints clockwise from Improving → Leading → Weakening → Lagging).
        </p>
      </div>

      {/* Sector Table */}
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Sector</th>
              <th>Quadrant</th>
              <th className="r">RS-Ratio</th>
              <th className="r">RS-Mom</th>
              <th className="r">Your Wt</th>
              <th className="r">1M / 3M / 1Y</th>
              <th>Top Scored Leaders</th>
            </tr>
          </thead>
          <tbody>
            {sectors.map((s) => (
              <tr
                key={s.sector}
                onMouseEnter={() => setHovered(s.sector)}
                onMouseLeave={() => setHovered(null)}
                onClick={() => setHovered((prev) => (prev === s.sector ? null : s.sector))}
                style={hovered === s.sector ? { background: 'var(--surface-subtle)', cursor: 'pointer' } : { cursor: 'pointer' }}
              >
                <td><strong>{s.sector}</strong> <span className="muted" style={{ fontSize: '0.7rem' }}>({s.stockCount})</span></td>
                <td>
                  <span className="pat-pill" style={{ background: QUAD_BG[s.quadrant] || 'var(--surface-subtle)', color: QUAD_COLORS[s.quadrant] || 'var(--ink-secondary)', fontSize: '0.68rem', fontWeight: 700 }}>
                    {s.quadrant}
                  </span>
                </td>
                <td className="r num">{optNum(s.rsRatio) !== null ? optNum(s.rsRatio).toFixed(2) : '-'}</td>
                <td className="r num">{optNum(s.rsMomentum) !== null ? optNum(s.rsMomentum).toFixed(2) : '-'}</td>
                <td className="r num">{s.portWt > 0 ? <strong>{s.portWt}%</strong> : <span className="muted">0%</span>}</td>
                <td className="r num" style={{ fontSize: '0.74rem', whiteSpace: 'nowrap' }}>
                  {(() => {
                    const r1m = optNum(s.ret1M);
                    const r3m = optNum(s.ret3M);
                    const r1y = optNum(s.ret1Y);
                    return (
                      <>
                        <span className={r1m == null ? 'muted' : r1m >= 0 ? 'pos' : 'neg'}>{r1m != null ? fmtPct(r1m, true, 1) : '-'}</span>{' / '}
                        <span className={r3m == null ? 'muted' : r3m >= 0 ? 'pos' : 'neg'}>{r3m != null ? fmtPct(r3m, true, 1) : '-'}</span>{' / '}
                        <span className={r1y == null ? 'muted' : r1y >= 0 ? 'pos' : 'neg'}>{r1y != null ? fmtPct(r1y, true, 1) : '-'}</span>
                      </>
                    );
                  })()}
                </td>
                <td>
                  <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                    {(s.topLeaders || []).map((l) => (
                      <button
                        key={l.sym}
                        type="button"
                        className="btn btn-ghost"
                        style={{ padding: '2px 6px', fontSize: '0.68rem' }}
                        onClick={() => onSelectIndexStock?.({ sym: l.sym, market: 'IN', exch: 'NSE' })}
                      >
                        <strong>{l.sym}</strong> ({l.score ?? '-'})
                      </button>
                    ))}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
