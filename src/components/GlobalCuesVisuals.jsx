import React from 'react';
import { optNum } from '../utils/safePrimitives';

export function fmtSignedPct(v, dp = 2, suffix = '%') {
  const raw = optNum(v);
  if (raw == null) return '-';
  const safeDp = Math.max(0, Math.min(6, optNum(dp) ?? 2));
  const n = Math.abs(raw) < 0.5 * 10 ** -safeDp ? 0 : raw;
  return `${n >= 0 ? '+' : ''}${n.toFixed(safeDp)}${suffix}`;
}

export function fmtInstrumentPrice(it) {
  const n = optNum(it?.price);
  if (n == null) return '-';
  const dp = Math.max(0, Math.min(8, Math.floor(optNum(it?.decimals) ?? 2)));
  const formatted = n.toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp });
  if (it.unit === '$') return `$${formatted}`;
  if (it.unit === '₹') return `₹${formatted}`;
  if (it.unit === '%') return `${formatted}%`;
  return formatted;
}

export function MiniSparkline({ values = [], tone = 'neut' }) {
  const clean = (Array.isArray(values) ? values : []).map(optNum).filter((n) => n != null);
  if (clean.length < 2) {
    return <span className="muted" style={{ fontSize: '0.68rem' }}>-</span>;
  }
  const w = 62;
  const h = 20;
  const min = Math.min(...clean);
  const max = Math.max(...clean);
  const span = max - min;
  const pts = clean
    .map((v, i) => {
      const x = (i / (clean.length - 1)) * (w - 4) + 2;
      const y = span > 0 ? h - 3 - ((v - min) / span) * (h - 6) : h / 2;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  const stroke = tone === 'pos' ? 'var(--profit)' : tone === 'neg' ? 'var(--loss)' : 'var(--ink-muted)';
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true" style={{ display: 'block' }}>
      <polyline fill="none" stroke={stroke} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" points={pts} />
    </svg>
  );
}

export function OpeningGauge({ score = 0, verdict }) {
  const clamped = Math.max(-100, Math.min(100, optNum(score) ?? 0));
  const rad = ((180 - ((clamped + 100) / 200) * 180) * Math.PI) / 180;
  const cx = 110;
  const cy = 104;
  const r = 78;
  const nx = cx + Math.cos(rad) * (r - 12);
  const ny = cy - Math.sin(rad) * (r - 12);

  return (
    <div className="gc-gauge-box">
      <svg width="220" height="122" viewBox="0 0 220 122" style={{ maxWidth: '100%', height: 'auto' }} role="img" aria-label={`India opening impact score ${clamped} out of 100`}>
        <path d="M 32 104 A 78 78 0 0 1 70 36" fill="none" stroke="var(--loss)" strokeWidth="12" strokeLinecap="round" opacity="0.82" />
        <path d="M 74 34 A 78 78 0 0 1 146 34" fill="none" stroke="var(--warn)" strokeWidth="12" opacity="0.65" />
        <path d="M 150 36 A 78 78 0 0 1 188 104" fill="none" stroke="var(--profit)" strokeWidth="12" strokeLinecap="round" opacity="0.82" />
        <line x1={cx} y1={cy} x2={nx.toFixed(1)} y2={ny.toFixed(1)} stroke="var(--ink)" strokeWidth="3" strokeLinecap="round" />
        <circle cx={cx} cy={cy} r="5.5" fill="var(--ink)" />
        <text x="20" y="118" fontSize="9.5" fill="var(--ink-muted)" textAnchor="middle">-100</text>
        <text x="110" y="16" fontSize="9.5" fill="var(--ink-muted)" textAnchor="middle">0</text>
        <text x="200" y="118" fontSize="9.5" fill="var(--ink-muted)" textAnchor="middle">+100</text>
      </svg>
      <div className={`num ${clamped >= 12 ? 'pos' : clamped <= -12 ? 'neg' : ''}`} style={{ fontSize: '1.55rem', fontWeight: 800, lineHeight: 1.1 }}>
        {clamped >= 0 ? '+' : ''}{clamped.toFixed(1)}
      </div>
      <span className={`gc-verdict-pill ${verdict?.tone || 'neut'}`}>
        {verdict?.label || 'Flat / Range-Bound Open'}
      </span>
      <span className="muted" style={{ fontSize: '0.7rem' }}>Composite India Opening Score (-100 to +100)</span>
    </div>
  );
}

export function ScoreBar({ score = 0, tone = 'neut' }) {
  const clamped = Math.max(-100, Math.min(100, optNum(score) ?? 0));
  const pct = Math.abs(clamped) / 2;
  const style = clamped >= 0
    ? { left: '50%', width: `${pct}%` }
    : { left: `${50 - pct}%`, width: `${pct}%` };
  return (
    <div className="gc-score-bar-track" aria-hidden="true">
      <div className="gc-score-bar-mid" />
      <div className={`gc-score-bar-fill ${tone}`} style={style} />
    </div>
  );
}
