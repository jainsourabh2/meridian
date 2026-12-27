import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Activity, Loader2, RefreshCw, Search } from 'lucide-react';
import { apiGet } from '../utils/api';

function fmtShortDay(isoDay) {
  if (!isoDay) return '-';
  const d = new Date(`${isoDay}T00:00:00+05:30`);
  if (Number.isNaN(d.getTime())) return isoDay;
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', timeZone: 'Asia/Kolkata' });
}

function fmtTime(iso) {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'Asia/Kolkata' });
}

function methodBadgeStyle(method) {
  const m = String(method || '').toUpperCase();
  if (m === 'POST') return { background: 'var(--accent-soft)', color: 'var(--accent)' };
  if (m === 'PUT' || m === 'PATCH') return { background: 'var(--warn-soft)', color: 'var(--warn)' };
  if (m === 'DELETE') return { background: 'var(--loss-soft)', color: 'var(--loss)' };
  return { background: 'var(--profit-soft)', color: 'var(--profit)' };
}

export default function AdminApiMetrics() {
  const [windowDays, setWindowDays] = useState(14);
  const [view, setView] = useState('matrix'); // 'matrix' | 'day'
  const [selectedDay, setSelectedDay] = useState('');
  const [query, setQuery] = useState('');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const reqIdRef = useRef(0);

  const load = useCallback(async () => {
    const reqId = ++reqIdRef.current;
    setLoading(true);
    setError('');
    try {
      const json = await apiGet(`/api/admin/api-metrics?days=${windowDays}`, { fresh: true });
      if (reqIdRef.current !== reqId || json?.aborted) return;
      if (!json?.ok) {
        setError(json?.error || `HTTP ${json?.status || 500}`);
        setData(null);
      } else {
        setData(json);
        setSelectedDay((prev) => (prev && json.byDay?.[prev] ? prev : json.days?.[0] || ''));
      }
    } catch {
      if (reqIdRef.current === reqId) setError('Could not load API invocation metrics.');
    } finally {
      if (reqIdRef.current === reqId) setLoading(false);
    }
  }, [windowDays]);

  useEffect(() => {
    load();
    return () => { reqIdRef.current += 1; };
  }, [load]);

  const days = data?.days || [];
  const totals = data?.totals || { hits: 0, ok: 0, err: 0, uniqueEndpoints: 0 };
  const errRate = totals.hits ? ((totals.err / totals.hits) * 100).toFixed(1) : '0.0';
  const maxDayHits = useMemo(
    () => Math.max(1, ...days.map((d) => data?.byDay?.[d]?.total || 0)),
    [days, data]
  );

  const filteredSummary = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = data?.endpointsSummary || [];
    if (!q) return list;
    return list.filter((e) => `${e.method} ${e.endpoint}`.toLowerCase().includes(q));
  }, [data, query]);

  const dayBucket = selectedDay ? data?.byDay?.[selectedDay] : null;
  const filteredDayRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = dayBucket?.endpoints || [];
    if (!q) return list;
    return list.filter((e) => `${e.method} ${e.endpoint}`.toLowerCase().includes(q));
  }, [dayBucket, query]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="admin-kpis num">
        <div className="admin-kpi"><span>Total calls ({windowDays}d)</span><strong>{totals.hits.toLocaleString('en-IN')}</strong><small>{days.length} active day{days.length === 1 ? '' : 's'}</small></div>
        <div className="admin-kpi"><span>Success (2xx / 3xx)</span><strong className="pos">{totals.ok.toLocaleString('en-IN')}</strong><small>Completed cleanly</small></div>
        <div className="admin-kpi"><span>Errors (4xx / 5xx)</span><strong className={totals.err > 0 ? 'neg' : ''}>{totals.err.toLocaleString('en-IN')}</strong><small>{errRate}% error rate</small></div>
        <div className="admin-kpi"><span>Unique endpoints</span><strong>{totals.uniqueEndpoints}</strong><small>404s grouped together</small></div>
      </div>

      {days.length > 0 && (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          {days.map((d) => {
            const b = data?.byDay?.[d] || { total: 0, ok: 0, err: 0 };
            const active = view === 'day' && selectedDay === d;
            const pct = Math.max(8, Math.round((b.total / maxDayHits) * 100));
            return (
              <button
                key={d}
                type="button"
                className={`btn ${active ? 'btn-primary' : ''}`}
                aria-pressed={active}
                style={{ padding: '5px 10px', fontSize: 'var(--text-xs)', display: 'inline-flex', flexDirection: 'column', alignItems: 'flex-start', gap: 3, minWidth: 82 }}
                onClick={() => {
                  setSelectedDay(d);
                  setView('day');
                }}
                title={`${d} (IST): ${b.total} calls (${b.ok} OK, ${b.err} errors)`}
              >
                <span style={{ display: 'flex', justifyContent: 'space-between', width: '100%', gap: 8 }}>
                  <span>{fmtShortDay(d)}</span>
                  <strong className="num">{b.total}</strong>
                </span>
                <span style={{ width: '100%', height: 3, borderRadius: 2, background: active ? 'color-mix(in srgb, var(--on-accent) 28%, transparent)' : 'var(--border)' }}>
                  <span style={{ display: 'block', width: `${pct}%`, height: '100%', borderRadius: 2, background: active ? 'var(--on-accent)' : 'var(--accent)' }} />
                </span>
              </button>
            );
          })}
        </div>
      )}

      <div className="toolbar">
        <div className="cmp-ac-box" style={{ minWidth: 'min(230px, 100%)' }}>
          <Search size={13} className="muted" />
          <input
            type="text"
            className="cmp-ac-input"
            aria-label="Filter endpoint or method"
            placeholder="Filter endpoint or method..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <div style={{ display: 'inline-flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <div className="segmented" role="tablist" aria-label="Metrics view">
            <button type="button" role="tab" aria-selected={view === 'matrix'} className={`seg-btn ${view === 'matrix' ? 'active' : ''}`} onClick={() => setView('matrix')}>
              Daily matrix
            </button>
            <button type="button" role="tab" aria-selected={view === 'day'} className={`seg-btn ${view === 'day' ? 'active' : ''}`} onClick={() => setView('day')}>
              Single day
            </button>
          </div>
          <div className="segmented" role="tablist" aria-label="Date window">
            {[7, 14, 30].map((d) => (
              <button key={d} type="button" role="tab" aria-selected={windowDays === d} className={`seg-btn ${windowDays === d ? 'active' : ''}`} onClick={() => setWindowDays(d)}>
                {d}D
              </button>
            ))}
          </div>
          <button type="button" className="btn" onClick={load} disabled={loading} style={{ padding: '5px 10px', fontSize: 'var(--text-xs)' }}>
            {loading ? <Loader2 size={13} className="spin" /> : <RefreshCw size={13} />} Refresh
          </button>
        </div>
      </div>

      {error ? (
        <div className="empty-state neg" role="alert">{error}</div>
      ) : loading && !data ? (
        <div className="empty-state">Loading API metrics...</div>
      ) : days.length === 0 ? (
        <div className="empty-state">
          <Activity size={18} style={{ opacity: 0.5, marginBottom: 6 }} />
          <div>No API invocations recorded yet. Counts begin from when the server started tracking.</div>
        </div>
      ) : view === 'matrix' ? (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Endpoint</th>
                <th className="r">Total</th>
                <th className="r">OK</th>
                <th className="r">Err</th>
                {days.map((d) => (
                  <th key={d} className="r num" style={{ whiteSpace: 'nowrap', fontSize: '0.7rem' }} title={d}>
                    {fmtShortDay(d)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filteredSummary.map((ep) => (
                <tr key={ep.key}>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <span style={{ ...methodBadgeStyle(ep.method), fontSize: '0.62rem', fontWeight: 700, padding: '1px 5px', borderRadius: 4, marginRight: 6 }}>
                      {ep.method}
                    </span>
                    <code style={{ fontSize: 'var(--text-xs)' }}>{ep.endpoint}</code>
                  </td>
                  <td className="r num"><strong>{ep.hits}</strong></td>
                  <td className="r num pos">{ep.ok}</td>
                  <td className={`r num ${ep.err > 0 ? 'neg' : 'muted'}`}>{ep.err}</td>
                  {days.map((d) => {
                    const v = ep.daily?.[d] || 0;
                    return (
                      <td key={d} className={`r num ${v ? '' : 'muted'}`} style={{ fontSize: 'var(--text-xs)' }}>
                        {v || '·'}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Endpoint ({selectedDay || '-'} IST)</th>
                <th className="r">Calls</th>
                <th className="r">OK</th>
                <th className="r">Errors</th>
                <th className="r">Share</th>
                <th className="r">Last hit</th>
              </tr>
            </thead>
            <tbody>
              {filteredDayRows.map((ep) => {
                const share = dayBucket?.total ? ((ep.hits / dayBucket.total) * 100).toFixed(1) : '0.0';
                return (
                  <tr key={`${ep.method}:${ep.endpoint}`}>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <span style={{ ...methodBadgeStyle(ep.method), fontSize: '0.62rem', fontWeight: 700, padding: '1px 5px', borderRadius: 4, marginRight: 6 }}>
                        {ep.method}
                      </span>
                      <code style={{ fontSize: 'var(--text-xs)' }}>{ep.endpoint}</code>
                    </td>
                    <td className="r num"><strong>{ep.hits}</strong></td>
                    <td className="r num pos">{ep.ok}</td>
                    <td className={`r num ${ep.err > 0 ? 'neg' : 'muted'}`}>{ep.err}</td>
                    <td className="r num muted">{share}%</td>
                    <td className="r num muted" style={{ fontSize: 'var(--text-xs)' }}>{fmtTime(ep.lastHitAt)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <p className="muted" style={{ margin: 0, fontSize: '0.7rem' }}>
        Days are bucketed in IST (Asia/Kolkata). Metrics are retained automatically for 90 days; unknown or unmatched paths are grouped under <code>/api/* (unknown)</code>.
      </p>
    </div>
  );
}
