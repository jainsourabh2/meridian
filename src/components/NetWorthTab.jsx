import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Layers, Plus, Trash2 } from 'lucide-react';
import { apiDelete, apiGet, apiPost } from '../utils/api';
import OverlapXrayPanel from './OverlapXrayPanel';
import MutualFundAndFdPanel from './MutualFundAndFdPanel';
import { fmtInr, fmtLakh, fmtPct, isUsHolding } from '../utils/format';
import { useBusyKeys } from '../hooks/useBusyKeys';
import LoadErrorBanner from './LoadErrorBanner';

const EMPTY_ASSET = {
  category: 'mutual_fund',
  name: '',
  folio: '',
  invested: '',
  current: '',
  units: '',
  amfiCode: '',
  planType: 'direct',
  expenseRatio: '',
  maturityDate: '',
  interestRate: '',
  lastNav: '',
  navDate: '',
};

const CATS = [
  ['mutual_fund', 'Mutual Funds', '#2563eb'],
  ['fd', 'Fixed Deposits', '#0f766e'],
  ['gold', 'Gold / SGB', '#d97706'],
  ['epf', 'EPF', '#7c3aed'],
  ['ppf', 'PPF', '#6366f1'],
  ['debt', 'Bonds / Debt', '#475569'],
  ['cash', 'Bank Cash', '#10b981'],
  ['other', 'Other', '#64748b'],
];
const CAT_MAP = Object.fromEntries(CATS.map(([k, lbl, color]) => [k, { lbl, color }]));

export default function NetWorthTab({ portfolio, onSelectStock, onToast }) {
  const [assets, setAssets] = useState([]);
  const [form, setForm] = useState(EMPTY_ASSET);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [retrySeq, setRetrySeq] = useState(0);
  const { isBusy: isAssetBusy, runBusy: runAssetBusy } = useBusyKeys();
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    let alive = true;
    setLoading(true);
    setLoadError('');
    apiGet('/api/analytics/assets', retrySeq > 0 ? { fresh: true } : undefined).then((r) => {
      if (!alive) return;
      if (r?.ok) setAssets(r.assets || []);
      else if (!r?.aborted) setLoadError(r?.error || 'Could not load tracked assets.');
      setLoading(false);
    });
    return () => { alive = false; mountedRef.current = false; };
  }, [retrySeq]);

  const handleAdd = async (e) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    const payload = {
      category: form.category,
      name: form.name,
      folio: form.folio,
      invested: form.invested,
      current: form.current,
      ...(form.category === 'mutual_fund'
        ? { units: form.units, amfiCode: form.amfiCode, planType: form.planType, expenseRatio: form.expenseRatio, lastNav: form.lastNav, navDate: form.navDate }
        : {}),
      ...(form.category === 'fd' || form.category === 'debt'
        ? { maturityDate: form.maturityDate, interestRate: form.interestRate }
        : {}),
    };
    try {
      const r = await apiPost('/api/analytics/assets', payload);
      if (!mountedRef.current) return;
      if (r.ok) {
        setAssets(r.assets || []);
        setLoadError('');
        setForm(EMPTY_ASSET);
        onToast?.('Added asset to net worth');
      } else if (!r?.aborted) {
        onToast?.(r?.error || 'Could not add asset');
      }
    } finally {
      if (mountedRef.current) setSaving(false);
    }
  };

  const handleDelete = (id) => runAssetBusy(id, async () => {
    const r = await apiDelete(`/api/analytics/assets?id=${encodeURIComponent(id)}`);
    if (!mountedRef.current) return;
    if (r.ok) { setAssets(r.assets || []); setLoadError(''); }
    else if (!r?.aborted) onToast?.(r?.error || 'Could not delete asset');
  });

  const holdings = portfolio?.holdings || [];
  const inEq = useMemo(() => holdings.filter((h) => !isUsHolding(h)).reduce((a, h) => a + (h.cur || 0), 0), [holdings]);
  const usEq = useMemo(() => holdings.filter((h) => isUsHolding(h)).reduce((a, h) => a + (h.cur || 0), 0), [holdings]);
  const brokerCash = Number(portfolio?.cash || 0);
  const otherInv = useMemo(() => assets.reduce((a, x) => a + (x.invested || 0), 0), [assets]);
  const otherCur = useMemo(() => assets.reduce((a, x) => a + (x.current || 0), 0), [assets]);
  const totalNw = inEq + usEq + brokerCash + otherCur;

  const buckets = useMemo(() => {
    const m = new Map();
    if (inEq > 0) m.set('in_eq', { label: 'India Equities', color: '#1d4ed8', val: inEq });
    if (usEq > 0) m.set('us_eq', { label: 'US Equities', color: '#0d9488', val: usEq });
    if (brokerCash > 0) m.set('cash', { label: 'Bank / Broker Cash', color: '#10b981', val: brokerCash });
    for (const a of assets) {
      const val = Number(a.current || 0);
      if (!Number.isFinite(val) || val <= 0) continue;
      const meta = CAT_MAP[a.category] || { lbl: 'Other', color: '#64748b' };
      const cur = m.get(a.category) || { label: meta.lbl, color: meta.color, val: 0 };
      cur.val += val;
      m.set(a.category, cur);
    }
    return [...m.values()].filter((b) => b.val > 0).sort((a, b) => b.val - a.val);
  }, [inEq, usEq, brokerCash, assets]);
  const positiveTotal = useMemo(() => buckets.reduce((a, b) => a + b.val, 0), [buckets]);

  return (
    <section className="sheet">
      <div className="sheet-head">
        <div>
          <h2 className="sheet-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Layers size={18} /> Multi-asset net worth
          </h2>
          <p className="sheet-desc">
            Combine your synced India &amp; US direct equities with mutual funds, fixed deposits, gold/SGB, EPF, PPF, bonds, and bank cash.
          </p>
        </div>
      </div>

      <div className="sheet-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <LoadErrorBanner error={loadError} onRetry={() => setRetrySeq((n) => n + 1)} retrying={loading} />
        <div className="admin-kpis num">
          <div className="admin-kpi"><span>Total net worth</span><strong>{fmtLakh(totalNw)}</strong><small>{fmtInr(totalNw)}</small></div>
          <div className="admin-kpi"><span>Direct equities</span><strong>{fmtLakh(inEq + usEq)}</strong><small>{totalNw > 0 ? `${(((inEq + usEq) / totalNw) * 100).toFixed(1)}%` : '0%'} of net worth</small></div>
          <div className="admin-kpi"><span>Other assets (MF/Debt/Gold)</span><strong>{fmtLakh(otherCur)}</strong><small>{assets.length} tracked entries</small></div>
          <div className="admin-kpi"><span>Broker cash</span><strong>{fmtInr(brokerCash)}</strong><small>Available margin</small></div>
        </div>

        {positiveTotal > 0 && (
          <div style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 12 }}>
            <div style={{ display: 'flex', height: 12, borderRadius: 6, overflow: 'hidden', gap: 1, marginBottom: 10 }}>
              {buckets.map((b) => (
                <div key={b.label} style={{ width: `${(b.val / positiveTotal) * 100}%`, background: b.color }} title={`${b.label}: ${fmtLakh(b.val)} (${((b.val / positiveTotal) * 100).toFixed(1)}%)`} />
              ))}
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, fontSize: 'var(--text-xs)' }}>
              {buckets.map((b) => (
                <span key={b.label} style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  <span style={{ width: 8, height: 8, borderRadius: 2, background: b.color }} />
                  <strong>{b.label}</strong>
                  <span className="muted num">{fmtLakh(b.val)} ({((b.val / positiveTotal) * 100).toFixed(1)}%)</span>
                </span>
              ))}
            </div>
          </div>
        )}

        <form onSubmit={handleAdd} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(168px, 1fr))', gap: 8, padding: 12, border: '1px solid var(--border)', borderRadius: 10 }}>
          <select className="select" aria-label="Asset category" value={form.category} onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))}>
            {CATS.map(([k, lbl]) => <option key={k} value={k}>{lbl}</option>)}
          </select>
          <input className="input" aria-label="Asset name" placeholder="Name (e.g. Parag Parikh)" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} required />
          <input className="input" aria-label="Folio or account number" placeholder="Folio / account" value={form.folio} onChange={(e) => setForm((f) => ({ ...f, folio: e.target.value }))} />
          <input className="input num" type="number" min="0" step="any" aria-label="Invested amount in INR" placeholder="Invested (₹)" value={form.invested} onChange={(e) => setForm((f) => ({ ...f, invested: e.target.value }))} required />
          <input className="input num" type="number" min="0" step="any" aria-label="Current value in INR" placeholder="Current value (₹)" value={form.current} onChange={(e) => setForm((f) => ({ ...f, current: e.target.value }))} required />
          {form.category === 'mutual_fund' && (
            <>
              <input className="input num" type="number" min="0" step="any" aria-label="Mutual fund units" placeholder="Units (NAV sync)" value={form.units} onChange={(e) => {
                const u = e.target.value;
                const uNum = Number(u);
                setForm((f) => {
                  const navNum = Number(f.lastNav);
                  const prod = uNum * navNum;
                  return {
                    ...f,
                    units: u,
                    current: Number.isFinite(uNum) && uNum > 0 && Number.isFinite(navNum) && navNum > 0 && Number.isFinite(prod) ? String(prod.toFixed(2)) : f.current,
                  };
                });
              }} />
              <input className="input num" aria-label="AMFI scheme code" placeholder="AMFI code" value={form.amfiCode} onChange={(e) => setForm((f) => ({ ...f, amfiCode: e.target.value }))} />
              <select className="select" aria-label="Mutual fund plan type" value={form.planType} onChange={(e) => setForm((f) => ({ ...f, planType: e.target.value }))}>
                <option value="direct">Direct plan</option>
                <option value="regular">Regular plan</option>
              </select>
              <input className="input num" type="number" min="0" max="5" step="any" aria-label="Expense ratio percentage" placeholder="ER % (e.g. 0.65)" value={form.expenseRatio} onChange={(e) => setForm((f) => ({ ...f, expenseRatio: e.target.value }))} />
            </>
          )}
          {(form.category === 'fd' || form.category === 'debt') && (
            <>
              <input className="input" type="date" aria-label="Maturity date" value={form.maturityDate} onChange={(e) => setForm((f) => ({ ...f, maturityDate: e.target.value }))} title="Maturity date" />
              <input className="input num" type="number" min="0" max="25" step="any" aria-label="Interest rate percentage" placeholder="Rate % (e.g. 7.25)" value={form.interestRate} onChange={(e) => setForm((f) => ({ ...f, interestRate: e.target.value }))} />
            </>
          )}
          <button type="submit" className="btn btn-primary" disabled={saving}><Plus size={14} /> {saving ? 'Adding...' : 'Add asset'}</button>
        </form>

        <MutualFundAndFdPanel
          assets={assets}
          onAssetsUpdated={(next) => { setAssets(next); setLoadError(''); }}
          onPickAmfiScheme={(sc) => {
            const navNum = Number(sc.nav);
            setForm((f) => {
              const uNum = Number(f.units);
              const prod = uNum * navNum;
              return {
                ...f,
                category: 'mutual_fund',
                name: sc.name,
                amfiCode: sc.code,
                planType: sc.planType || 'direct',
                lastNav: Number.isFinite(navNum) && navNum > 0 ? String(navNum) : '',
                navDate: sc.date || '',
                current: Number.isFinite(uNum) && uNum > 0 && Number.isFinite(navNum) && navNum > 0 && Number.isFinite(prod) ? String(prod.toFixed(2)) : f.current,
              };
            });
            onToast?.(`Selected AMFI ${sc.code} (NAV ₹${Number.isFinite(navNum) ? navNum.toFixed(2) : sc.nav})`);
          }}
          onToast={onToast}
        />

        {assets.length === 0 ? (
          <div className="empty-state">No non-equity assets added yet. Add your mutual funds, FDs, gold, or EPF above for a complete net-worth picture.</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Asset</th><th>Category</th><th className="r">Invested</th><th className="r">Current</th><th className="r">P&amp;L</th><th className="r">Action</th></tr></thead>
              <tbody>
                {assets.map((a) => {
                  const pnl = (a.current || 0) - (a.invested || 0);
                  const pct = a.invested > 0 ? (pnl / a.invested) * 100 : 0;
                  return (
                    <tr key={a.id}>
                      <td><strong>{a.name}</strong>{a.folio && <div className="muted" style={{ fontSize: '0.68rem' }}>{a.folio}</div>}</td>
                      <td>{CAT_MAP[a.category]?.lbl || a.category}</td>
                      <td className="r num">{fmtInr(a.invested)}</td>
                      <td className="r num"><strong>{fmtInr(a.current)}</strong></td>
                      <td className={`r num ${pnl >= 0 ? 'pos' : 'neg'}`}>{fmtInr(pnl, true)} ({fmtPct(pct)})</td>
                      <td className="r"><button type="button" className="btn btn-ghost" style={{ padding: 4 }} disabled={isAssetBusy(a.id)} aria-label={`Delete ${a.name}`} title="Delete asset" onClick={() => handleDelete(a.id)}><Trash2 size={13} /></button></td>
                    </tr>
                  );
                })}
                {assets.length > 1 && (
                  <tr style={{ fontWeight: 700 }}>
                    <td colSpan={2}>Total other assets</td>
                    <td className="r num">{fmtInr(otherInv)}</td>
                    <td className="r num">{fmtInr(otherCur)}</td>
                    <td className={`r num ${(otherCur - otherInv) >= 0 ? 'pos' : 'neg'}`}>{fmtInr(otherCur - otherInv, true)}</td>
                    <td />
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}

        <OverlapXrayPanel refreshKey={`${assets.length}:${Math.round(otherCur)}`} onSelectStock={onSelectStock} />
      </div>
    </section>
  );
}
