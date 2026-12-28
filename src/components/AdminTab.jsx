import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import '../styles/features-learn-bot.css';
import { ArrowDown, ArrowUp, Download, Loader2, RefreshCw, Search, ShieldCheck, Trash2, Users } from 'lucide-react';
import { apiGet, apiPost } from '../utils/api';
import { fmtDateTime, fmtLakh, safeHttpsUrl } from '../utils/format';
import AdminApiMetrics from './AdminApiMetrics';

function fmtRelative(iso) {
  if (!iso) return '';
  const diff = Date.now() - Date.parse(iso);
  if (!Number.isFinite(diff) || diff < 0) return 'just now';
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

function fmtBytes(bytes) {
  if (!bytes) return '0 B';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

export default function AdminTab({ onToast }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [providerFilter, setProviderFilter] = useState('ALL');
  const [sort, setSort] = useState({ key: 'createdAt', dir: 'desc' });
  const [confirmSub, setConfirmSub] = useState(null);
  const [deletingSub, setDeletingSub] = useState(null);
  const [section, setSection] = useState('users'); // 'users' | 'api'
  const reqIdRef = useRef(0);
  const mountedRef = useRef(true);

  const load = useCallback(async () => {
    const reqId = ++reqIdRef.current;
    setLoading(true);
    setError('');
    try {
      const json = await apiGet('/api/admin/users', { fresh: true });
      if (reqIdRef.current !== reqId || json?.aborted) return;
      if (!json?.ok) {
        setError(json?.error || `HTTP ${json?.status || 500}`);
        setData(null);
      } else {
        setData(json);
      }
    } catch {
      if (reqIdRef.current === reqId) setError('Could not load admin user directory.');
    } finally {
      if (reqIdRef.current === reqId) setLoading(false);
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    load();
    return () => {
      mountedRef.current = false;
      reqIdRef.current += 1;
    };
  }, [load]);

  const handleDelete = async (u) => {
    if (deletingSub) return;
    setDeletingSub(u.sub);
    try {
      const json = await apiPost('/api/admin/users/delete', { sub: u.sub });
      if (!mountedRef.current || json?.aborted) return;
      if (json?.ok) {
        setConfirmSub(null);
        if (onToast) onToast(`Removed user ${u.email || u.name}`);
        await load();
      } else if (onToast) {
        onToast(json?.error || 'Could not remove user');
      }
    } catch {
      if (mountedRef.current && onToast) onToast('Could not remove user');
    } finally {
      if (mountedRef.current) setDeletingSub(null);
    }
  };

  const users = data?.users || [];
  const stats = data?.stats || {};

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = users.filter((u) => {
      if (providerFilter !== 'ALL' && u.provider !== providerFilter) return false;
      if (!q) return true;
      return `${u.name} ${u.email} ${u.provider} ${u.sub}`.toLowerCase().includes(q);
    });
    list.sort((a, b) => {
      const mul = sort.dir === 'asc' ? 1 : -1;
      if (sort.key === 'holdingsCount') return ((Number(a.holdingsCount) || 0) - (Number(b.holdingsCount) || 0)) * mul;
      if (sort.key === 'totalCurrentInr') return ((Number(a.totalCurrentInr) || 0) - (Number(b.totalCurrentInr) || 0)) * mul;
      if (sort.key === 'lastLoginAt') return String(a.lastLoginAt || '').localeCompare(String(b.lastLoginAt || '')) * mul;
      return String(a.createdAt || '').localeCompare(String(b.createdAt || '')) * mul;
    });
    return list;
  }, [users, query, providerFilter, sort]);

  const toggleSort = (key) => setSort((prev) => ({ key, dir: prev.key === key && prev.dir === 'desc' ? 'asc' : 'desc' }));

  return (
    <section className="sheet">
      <div className="sheet-head">
        <div>
          <h2 className="sheet-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <ShieldCheck size={18} /> Admin console · {section === 'users' ? 'Users' : 'API usage'}
          </h2>
          <p className="sheet-desc">
            Track signed-up users, connected brokers, holdings counts, and daily API invocations per endpoint. Access is controlled via <code>ADMIN_EMAILS</code> (and optional <code>ADMIN_USERNAME</code> / <code>ADMIN_PASSWORD</code> for <code>/admin</code> login) in <code>.env</code>.
          </p>
        </div>
        <div style={{ display: 'inline-flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <div className="segmented" role="tablist" aria-label="Admin section">
            <button type="button" role="tab" aria-selected={section === 'users'} className={`seg-btn ${section === 'users' ? 'active' : ''}`} onClick={() => setSection('users')}>
              Users
            </button>
            <button type="button" role="tab" aria-selected={section === 'api'} className={`seg-btn ${section === 'api' ? 'active' : ''}`} onClick={() => setSection('api')}>
              API usage
            </button>
          </div>
          {section === 'users' && (
            <>
              <a href="/api/admin/export-csv" className="btn" title="Download signed-up user directory as CSV">
                <Download size={14} /> Export CSV
              </a>
              <button type="button" className="btn btn-primary" onClick={load} disabled={loading}>
                {loading ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />} Refresh
              </button>
            </>
          )}
        </div>
      </div>

      {section === 'api' ? (
        <AdminApiMetrics />
      ) : error ? (
        <div className="empty-state neg" role="alert">{error}</div>
      ) : (
        <>
          <div className="admin-kpis num">
            <div className="admin-kpi"><span>Total users</span><strong>{stats.totalUsers ?? '-'}</strong><small>{stats.usersWithHoldings ?? 0} with holdings</small></div>
            <div className="admin-kpi"><span>Active (24h / 7d)</span><strong>{stats.active24h ?? 0} / {stats.active7d ?? 0}</strong><small>Signed in recently</small></div>
            <div className="admin-kpi"><span>New (7d)</span><strong className="pos">+{stats.new7d ?? 0}</strong><small>Recent sign-ups</small></div>
            <div className="admin-kpi"><span>Linked brokers</span><strong>{stats.totalBrokers ?? 0}</strong><small>Across all users</small></div>
            <div className="admin-kpi"><span>Holdings tracked</span><strong>{stats.totalHoldings ?? 0}</strong><small>{stats.iposCount ?? 0} IPOs · {stats.caCount ?? 0} CA</small></div>
            <div className="admin-kpi"><span>SQLite DB size</span><strong>{fmtBytes(stats.dbBytes)}</strong><small>data/meridian.db</small></div>
          </div>

          <div className="toolbar">
            <div className="cmp-ac-box" style={{ minWidth: 'min(230px, 100%)' }}>
              <Search size={13} className="muted" />
              <input
                type="text"
                className="cmp-ac-input"
                aria-label="Search users by name, email, or provider"
                placeholder="Search name, email, or provider..."
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
            <div className="segmented" role="tablist" aria-label="Filter by provider">
              {[['ALL', 'All'], ['google', 'Google'], ['github', 'GitHub'], ['linkedin', 'LinkedIn'], ['admin', 'Admin']].map(([k, lbl]) => (
                <button key={k} type="button" role="tab" aria-selected={providerFilter === k} className={`seg-btn ${providerFilter === k ? 'active' : ''}`} onClick={() => setProviderFilter(k)}>
                  {lbl}
                </button>
              ))}
            </div>
          </div>

          {loading && !data ? (
            <div className="empty-state">Loading user directory...</div>
          ) : filtered.length === 0 ? (
            <div className="empty-state">
              <Users size={18} style={{ opacity: 0.5, marginBottom: 6 }} />
              <div>No users match the current filter.</div>
            </div>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>User</th>
                    <th>Provider</th>
                    <th aria-sort={sort.key === 'createdAt' ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
                      <button type="button" className={`th-sort-btn ${sort.key === 'createdAt' ? 'active' : ''}`} onClick={() => toggleSort('createdAt')}>
                        Signed up {sort.key === 'createdAt' && (sort.dir === 'asc' ? <ArrowUp size={11} /> : <ArrowDown size={11} />)}
                      </button>
                    </th>
                    <th aria-sort={sort.key === 'lastLoginAt' ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
                      <button type="button" className={`th-sort-btn ${sort.key === 'lastLoginAt' ? 'active' : ''}`} onClick={() => toggleSort('lastLoginAt')}>
                        Last login {sort.key === 'lastLoginAt' && (sort.dir === 'asc' ? <ArrowUp size={11} /> : <ArrowDown size={11} />)}
                      </button>
                    </th>
                    <th>Brokers</th>
                    <th className="r" aria-sort={sort.key === 'holdingsCount' ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
                      <button type="button" className={`th-sort-btn ${sort.key === 'holdingsCount' ? 'active' : ''}`} onClick={() => toggleSort('holdingsCount')}>
                        Holdings {sort.key === 'holdingsCount' && (sort.dir === 'asc' ? <ArrowUp size={11} /> : <ArrowDown size={11} />)}
                      </button>
                    </th>
                    <th className="r" aria-sort={sort.key === 'totalCurrentInr' ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
                      <button type="button" className={`th-sort-btn ${sort.key === 'totalCurrentInr' ? 'active' : ''}`} onClick={() => toggleSort('totalCurrentInr')}>
                        Value {sort.key === 'totalCurrentInr' && (sort.dir === 'asc' ? <ArrowUp size={11} /> : <ArrowDown size={11} />)}
                      </button>
                    </th>
                    <th className="r">Watchlist</th>
                    <th>Onboarding</th>
                    <th className="r">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((u) => (
                    <tr key={u.sub}>
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
                          {safeHttpsUrl(u.picture) ? (
                            <img src={safeHttpsUrl(u.picture)} alt="" className="account-avatar" referrerPolicy="no-referrer" />
                          ) : (
                            <span className="account-initials">{(u.name || u.email || 'U').slice(0, 2).toUpperCase()}</span>
                          )}
                          <div>
                            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontWeight: 600 }}>
                              <span>{u.name}</span>
                              {u.isAdmin && <span className="lvl-pill lvl-intermediate" style={{ fontSize: '0.6rem', padding: '0 5px' }}>Admin</span>}
                              {u.isSelf && <span className="pat-status">You</span>}
                            </div>
                            <div className="muted" style={{ fontSize: 'var(--text-xs)' }}>{u.email || u.sub}</div>
                          </div>
                        </div>
                      </td>
                      <td style={{ textTransform: 'capitalize' }}>{u.provider}</td>
                      <td className="num" style={{ fontSize: 'var(--text-xs)' }}>
                        <div>{fmtDateTime(u.createdAt)}</div>
                      </td>
                      <td className="num" style={{ fontSize: 'var(--text-xs)' }}>
                        <div>{fmtDateTime(u.lastLoginAt)}</div>
                        <div className="muted">{fmtRelative(u.lastLoginAt)}</div>
                      </td>
                      <td style={{ fontSize: 'var(--text-xs)' }}>
                        {Array.isArray(u.connectedBrokers) && u.connectedBrokers.length ? u.connectedBrokers.map((b) => String(b).toUpperCase()).join(', ') : <span className="muted">None</span>}
                      </td>
                      <td className="r num">
                        <strong>{u.holdingsCount}</strong>
                        {u.holdingsCount > 0 && (
                          <div className="muted" style={{ fontSize: '0.66rem' }}>{u.inCount} IN · {u.usCount} US</div>
                        )}
                      </td>
                      <td className="r num">{u.totalCurrentInr > 0 ? fmtLakh(u.totalCurrentInr) : <span className="muted">-</span>}</td>
                      <td className="r num">{u.watchlistCount}</td>
                      <td>
                        <span className={`pat-pill ${u.onboardingCompleted ? 'pat-bull' : 'pat-neut'}`}>
                          {u.onboardingCompleted ? 'Done' : 'Pending'}
                        </span>
                      </td>
                      <td className="r">
                        {u.isSelf ? (
                          <span className="muted" style={{ fontSize: '0.7rem' }}>-</span>
                        ) : confirmSub === u.sub ? (
                          <span style={{ display: 'inline-flex', gap: 4 }}>
                            <button
                              type="button"
                              className="btn"
                              style={{ padding: '3px 7px', fontSize: '0.68rem', color: 'var(--loss)', borderColor: 'var(--loss)' }}
                              disabled={deletingSub === u.sub}
                              onClick={() => handleDelete(u)}
                            >
                              {deletingSub === u.sub ? '...' : 'Confirm'}
                            </button>
                            <button type="button" className="btn btn-ghost" style={{ padding: '3px 6px', fontSize: '0.68rem' }} onClick={() => setConfirmSub(null)}>
                              Cancel
                            </button>
                          </span>
                        ) : (
                          <button
                            type="button"
                            className="btn btn-ghost"
                            style={{ padding: 4, color: 'var(--ink-muted)' }}
                            title={`Remove ${u.email || u.name}`}
                            aria-label={`Remove ${u.email || u.name}`}
                            onClick={() => setConfirmSub(u.sub)}
                          >
                            <Trash2 size={14} />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  );
}
