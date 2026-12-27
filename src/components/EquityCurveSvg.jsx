import React, { useId } from 'react';
import { computeEquityCurveData } from '../utils/planningMath';

export default function EquityCurveSvg({ series, niftyCagr, spCagr, showNifty, showSp }) {
  const gradId = useId();
  const curve = computeEquityCurveData(series, { niftyCagr, spCagr, showNifty, showSp });
  if (!curve) {
    return <div className="empty-state">Need at least 2 days of price history to draw the equity curve.</div>;
  }
  const { valid, n, portIdx, niftyIdx, spIdx, minV, maxV, span } = curve;
  const W = 760;
  const H = 220;
  const padL = 48;
  const padR = 16;
  const padT = 14;
  const padB = 26;
  const xAt = (i) => padL + (i / (n - 1)) * (W - padL - padR);
  const yAt = (v) => padT + ((maxV - v) / span) * (H - padT - padB);
  const toPath = (arr) => arr.map((v, i) => `${i === 0 ? 'M' : 'L'}${xAt(i).toFixed(1)} ${yAt(v).toFixed(1)}`).join(' ');
  const portPath = toPath(portIdx);
  const areaPath = `${portPath} L${xAt(n - 1).toFixed(1)} ${(H - padB).toFixed(1)} L${padL} ${(H - padB).toFixed(1)} Z`;
  const lastPort = portIdx[n - 1];
  const pos = lastPort >= 100;
  const stroke = pos ? '#0f766e' : '#dc2626';

  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 'auto', display: 'block' }} role="img" aria-label="Indexed portfolio equity curve">
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={stroke} stopOpacity="0.2" />
          <stop offset="100%" stopColor={stroke} stopOpacity="0" />
        </linearGradient>
      </defs>
      {[minV, (minV + maxV) / 2, maxV].map((v, idx) => (
        <g key={idx}>
          <line x1={padL} y1={yAt(v)} x2={W - padR} y2={yAt(v)} stroke="var(--border)" strokeDasharray="3 3" />
          <text x={padL - 6} y={yAt(v) + 3} textAnchor="end" fontSize="9.5" fill="var(--ink-muted)">{v.toFixed(0)}</text>
        </g>
      ))}
      <line x1={padL} y1={yAt(100)} x2={W - padR} y2={yAt(100)} stroke="var(--ink-muted)" strokeWidth="0.8" strokeDasharray="4 4" opacity="0.55" />
      <path d={areaPath} fill={`url(#${gradId})`} />
      {showNifty && <path d={toPath(niftyIdx)} fill="none" stroke="#2563eb" strokeWidth="1.4" strokeDasharray="5 3" />}
      {showSp && <path d={toPath(spIdx)} fill="none" stroke="#d97706" strokeWidth="1.4" strokeDasharray="3 3" />}
      <path d={portPath} fill="none" stroke={stroke} strokeWidth="2.1" strokeLinejoin="round" />
      <circle cx={xAt(n - 1)} cy={yAt(lastPort)} r="3.2" fill={stroke} />
      <text x={padL} y={H - 6} fontSize="9.5" fill="var(--ink-muted)">{valid[0].day}</text>
      <text x={W - padR} y={H - 6} textAnchor="end" fontSize="9.5" fill="var(--ink-muted)">{valid[n - 1].day}</text>
    </svg>
  );
}
