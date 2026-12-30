import React, { useMemo } from 'react';
import { fmtLakh } from '../utils/format';
import { finiteOr } from '../utils/planningMath';
import { classifyCapAndStyle } from '../utils/xirr';

export default function IntelligenceStyleBoxSection({ holdings = [], fxRate = 86 }) {
  const styleData = useMemo(() => {
    const caps = ['Large', 'Mid', 'Small'];
    const styles = ['Value', 'Blend', 'Growth'];
    const grid = {};
    const capTotals = { Large: 0, Mid: 0, Small: 0 };
    const clean = Array.isArray(holdings) ? holdings.filter(Boolean) : [];
    const total = clean.reduce((a, h) => a + Math.max(0, finiteOr(h.cur, 0)), 0) || 1;
    for (const c of caps) for (const s of styles) grid[`${c}:${s}`] = { val: 0, count: 0 };
    for (const h of clean) {
      const { cap, style } = classifyCapAndStyle(h, fxRate);
      const cellKey = `${cap}:${style}`;
      const v = Math.max(0, finiteOr(h.cur, 0));
      if (grid[cellKey]) {
        grid[cellKey].val += v;
        grid[cellKey].count += 1;
      }
      if (Object.hasOwn(capTotals, cap)) capTotals[cap] += v;
    }
    return { caps, styles, grid, capTotals, total };
  }, [holdings, fxRate]);

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(280px, 100%), 1fr))', gap: 14 }}>
      <div style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 14, minWidth: 0 }}>
        <h3 style={{ fontSize: 'var(--text-sm)', margin: '0 0 10px' }}>3×3 Style Box (weight %)</h3>
        <div className="table-wrap">
          <table style={{ width: '100%', textAlign: 'center' }}>
            <thead><tr><th />{styleData.styles.map((s) => <th key={s} className="c">{s}</th>)}</tr></thead>
            <tbody>
              {styleData.caps.map((c) => (
                <tr key={c}>
                  <td style={{ textAlign: 'left', fontWeight: 700 }}>{c}</td>
                  {styleData.styles.map((s) => {
                    const cell = styleData.grid[`${c}:${s}`];
                    const pct = (cell.val / styleData.total) * 100;
                    return (
                      <td key={s} style={{ padding: '10px 8px', border: '1px solid var(--border)', background: `rgba(15, 118, 110, ${Math.min(0.11, pct / 360)})`, fontWeight: 700 }}>
                        <div className="num">{pct.toFixed(1)}%</div>
                        <div className="muted" style={{ fontSize: '0.66rem', fontWeight: 400 }}>{cell.count} stocks</div>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <div style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <h3 style={{ fontSize: 'var(--text-sm)', margin: 0 }}>Market-cap breakdown</h3>
        {styleData.caps.map((c) => {
          const pct = (styleData.capTotals[c] / styleData.total) * 100;
          return (
            <div key={c}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 'var(--text-xs)', marginBottom: 4 }}>
                <strong>{c}-cap</strong>
                <span className="num">{fmtLakh(styleData.capTotals[c])} ({pct.toFixed(1)}%)</span>
              </div>
              <div style={{ height: 8, borderRadius: 4, background: 'var(--surface-subtle)', overflow: 'hidden' }}>
                <div style={{ width: `${pct}%`, height: '100%', background: c === 'Large' ? '#1d4ed8' : c === 'Mid' ? '#0f766e' : '#d97706' }} />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
