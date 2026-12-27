import React from 'react';
import { CalendarDays } from 'lucide-react';
import { fmtPct } from '../utils/format';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function cellStyle(val) {
  if (typeof val !== 'number' || !Number.isFinite(val)) return {};
  const mag = Math.min(1, Math.abs(val) / 10);
  if (val > 0) {
    return {
      background: `rgba(16, 185, 129, ${(0.06 + mag * 0.12).toFixed(2)})`,
      color: 'var(--profit)',
    };
  }
  if (val < 0) {
    return {
      background: `rgba(239, 68, 68, ${(0.06 + mag * 0.12).toFixed(2)})`,
      color: 'var(--loss)',
    };
  }
  return {};
}

export default function MonthlyReturnsMatrix({ monthlyMatrix }) {
  if (!monthlyMatrix || !Array.isArray(monthlyMatrix.years) || monthlyMatrix.years.length === 0) {
    return null;
  }

  return (
    <section className="card">
      <div className="section-head" style={{ marginBottom: 10 }}>
        <div>
          <h3 style={{ display: 'flex', alignItems: 'center', gap: 7, margin: 0 }}>
            <CalendarDays size={16} /> Monthly Returns Calendar Matrix
          </h3>
          <p className="muted" style={{ fontSize: 'var(--text-xs)', margin: '3px 0 0' }}>
            Calendar-month compounded portfolio returns from backcast &amp; saved equity snapshots
          </p>
        </div>
        <div className="pill-row">
          {monthlyMatrix.bestMonth && (
            <span className="pat-pill pat-bull num">
              Best: {monthlyMatrix.bestMonth.ym} ({fmtPct(monthlyMatrix.bestMonth.retPct)})
            </span>
          )}
          {monthlyMatrix.worstMonth && (
            <span className="pat-pill pat-bear num">
              Worst: {monthlyMatrix.worstMonth.ym} ({fmtPct(monthlyMatrix.worstMonth.retPct)})
            </span>
          )}
          <span className="pat-pill pat-neut num">
            Win months: {monthlyMatrix.positivePct}% ({monthlyMatrix.totalMonths} mo)
          </span>
        </div>
      </div>

      <div className="table-wrap">
        <table className="monthly-matrix-table num">
          <thead>
            <tr>
              <th style={{ textAlign: 'left' }}>Year</th>
              {MONTHS.map((m) => (
                <th key={m}>{m}</th>
              ))}
              <th>YTD</th>
            </tr>
          </thead>
          <tbody>
            {monthlyMatrix.years.map((row) => (
              <tr key={row.year}>
                <td style={{ textAlign: 'left', fontWeight: 700 }}>{row.year}</td>
                {row.months.map((val, idx) => (
                  <td key={idx} style={cellStyle(val)}>
                    {typeof val === 'number' && Number.isFinite(val) ? `${val >= 0 ? '+' : ''}${val.toFixed(1)}%` : '·'}
                  </td>
                ))}
                <td style={{ ...cellStyle(row.ytd), fontWeight: 700 }}>
                  {fmtPct(row.ytd)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
