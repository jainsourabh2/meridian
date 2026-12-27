import React, { useEffect, useState } from 'react';
import BrandMark from './BrandMark';
import GuidebookTrigger from './GuidebookTrigger';
import { apiGet } from '../utils/api';
import { fmtPct } from '../utils/format';
import { optNum } from '../utils/safePrimitives';

export default function SharedSnapshotView({ token }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');

  useEffect(() => {
    let alive = true;
    apiGet(`/api/share?token=${encodeURIComponent(token)}`).then((j) => {
      if (!alive) return;
      if (j.ok) setData(j);
      else setErr(j.error || 'Snapshot not found or expired');
    });
    return () => { alive = false; };
  }, [token]);

  const p = data?.payload || {};

  return (
    <main className="page" style={{ maxWidth: 960, margin: '0 auto' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', marginBottom: 18, gap: 10 }}>
        <BrandMark size={24} sub="Redacted snapshot" />
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <GuidebookTrigger
            tab="share"
            title="Guidebook: How to read a Shared Snapshot & benefits"
            ariaLabel="Open Shared Snapshot guidebook"
          />
          <a href="/" className="btn">Open Meridian</a>
        </div>
      </div>
      {err ? (
        <div className="empty-state neg" role="alert">{err}</div>
      ) : !data ? (
        <div className="empty-state">Loading snapshot...</div>
      ) : (
        <section className="sheet">
          <div className="sheet-head">
            <div>
              <h1 className="sheet-title">{data.title}</h1>
              <p className="sheet-desc">
                Read-only redacted view (as of {p.asOf || '-'}) · Expires {data.expiresAt ? String(data.expiresAt).slice(0, 10) : '-'} · All rupee &amp; dollar amounts are hidden.
              </p>
            </div>
          </div>
          <div className="sheet-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div className="admin-kpis num">
              <div className="admin-kpi"><span>Holdings</span><strong>{p.count ?? 0}</strong><small>{p.winnersCount ?? 0} up / {p.losersCount ?? 0} down</small></div>
              <div className="admin-kpi"><span>India / US split</span><strong>{p.inWt ?? 0}% / {p.usWt ?? 0}%</strong></div>
              <div className="admin-kpi"><span>Overall P&amp;L %</span><strong className={optNum(p.pnlPct) == null ? 'muted' : optNum(p.pnlPct) >= 0 ? 'pos' : 'neg'}>{fmtPct(p.pnlPct, true, 2)}</strong></div>
              <div className="admin-kpi"><span>Day change %</span><strong className={optNum(p.dayPct) == null ? 'muted' : optNum(p.dayPct) >= 0 ? 'pos' : 'neg'}>{fmtPct(p.dayPct, true, 2)}</strong></div>
            </div>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Stock</th><th>Market</th><th>Sector</th><th className="r">Weight %</th><th className="r">P&amp;L %</th><th>Signal</th></tr></thead>
                <tbody>
                  {(p.holdings || []).map((h) => (
                    <tr key={`${h.market || 'IN'}:${h.sym}`}>
                      <td><strong>{h.sym}</strong></td>
                      <td>{h.market}</td>
                      <td className="muted" style={{ fontSize: 'var(--text-xs)' }}>{h.sector || '-'}</td>
                      <td className="r num">{(optNum(h.wt) ?? 0).toFixed(2)}%</td>
                      <td className={`r num ${optNum(h.pnlPct) == null ? 'muted' : optNum(h.pnlPct) >= 0 ? 'pos' : 'neg'}`}>{fmtPct(h.pnlPct, true, 1)}</td>
                      <td>{h.signal ? `${h.signal} (${h.score ?? '-'})` : '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      )}
    </main>
  );
}
