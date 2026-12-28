import React from 'react';

const numOrNull = (v) => (v != null && v !== '' && typeof v !== 'boolean' && Number.isFinite(Number(v)) ? Number(v) : null);

function RangeBar({ sl, s1, ltp, r1 }) {
  const vSl = numOrNull(sl);
  const vS1 = numOrNull(s1);
  const vLtp = numOrNull(ltp);
  const vR1 = numOrNull(r1);
  const vals = [vSl, vS1, vLtp, vR1].filter((v) => v !== null);
  if (!vals.length) return null;

  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  const min = lo * 0.99;
  const max = hi * 1.01;
  const span = max - min || 1;
  const pct = (v) => Math.max(2, Math.min(98, ((v - min) / span) * 100));

  const pSl = vSl !== null ? pct(vSl) : null;
  const pS1 = vS1 !== null ? pct(vS1) : null;
  const pLtp = vLtp !== null ? pct(vLtp) : null;
  const pR1 = vR1 !== null ? pct(vR1) : null;

  return (
    <svg width="96" height="16" viewBox="0 0 96 16" aria-hidden="true" style={{ display: 'block' }}>
      <line x1="2" x2="94" y1="8" y2="8" stroke="var(--border)" strokeWidth="3" strokeLinecap="round" />
      {pSl !== null && pR1 !== null && (
        <line x1={Math.min(pSl, pR1) * 0.96} x2={Math.max(pSl, pR1) * 0.96} y1="8" y2="8" stroke="var(--border-strong)" strokeWidth="3" strokeLinecap="round" />
      )}
      {pSl !== null && <line x1={pSl * 0.96} x2={pSl * 0.96} y1="3" y2="13" stroke="#b91c1c" strokeWidth="1.8" />}
      {pS1 !== null && <line x1={pS1 * 0.96} x2={pS1 * 0.96} y1="4" y2="12" stroke="#b45309" strokeWidth="1.4" />}
      {pR1 !== null && <line x1={pR1 * 0.96} x2={pR1 * 0.96} y1="4" y2="12" stroke="#0f766e" strokeWidth="1.4" />}
      {pLtp !== null && <circle cx={pLtp * 0.96} cy="8" r="3.4" fill="var(--ink)" />}
    </svg>
  );
}

export default React.memo(RangeBar);
