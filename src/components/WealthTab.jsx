import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { CalendarClock, Plus, Target, Trash2, Users } from 'lucide-react';
import { apiDelete, apiGet, apiPost } from '../utils/api';
import { fmtInr, fmtLakh } from '../utils/format';
import { getIstToday, projectGoal } from '../utils/planningMath';
import { useSyncedSubTab } from '../hooks/useSyncedSubTab';
import { useBusyKeys } from '../hooks/useBusyKeys';
import LoadErrorBanner from './LoadErrorBanner';

const MonteCarloFirePanel = lazy(() => import('./MonteCarloFirePanel'));

const EMPTY_GOAL = { name: '', targetAmount: '', currentAmount: '0', monthlySip: '0', targetYear: '2035', expectedCagr: '12' };
const EMPTY_SIP = { name: '', sym: '', amount: '', dayOfMonth: '5', frequency: 'monthly' };
const EMPTY_MEMBER = { name: '', relation: 'Spouse', equityInr: '0', otherInr: '0', ltcgUsedInr: '0', notes: '' };

function ordinalDay(d) {
  const n = Math.round(Number(d) || 1);
  if (n % 100 >= 11 && n % 100 <= 13) return `${n}th`;
  if (n % 10 === 1) return `${n}st`;
  if (n % 10 === 2) return `${n}nd`;
  if (n % 10 === 3) return `${n}rd`;
  return `${n}th`;
}

const VALID_WEALTH_TABS = new Set(['goals', 'montecarlo', 'sips', 'family']);

export default function WealthTab({ portfolio, subTabJump = null, onSubTabChange, onToast }) {
  const [subTab, setSubTab] = useSyncedSubTab('wealth', 'goals', VALID_WEALTH_TABS, subTabJump, onSubTabChange);
  const [goals, setGoals] = useState([]);
  const [gForm, setGForm] = useState(EMPTY_GOAL);
  const [sips, setSips] = useState([]);
  const [sForm, setSForm] = useState(EMPTY_SIP);
  const [family, setFamily] = useState([]);
  const [fForm, setFForm] = useState(EMPTY_MEMBER);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [retrySeq, setRetrySeq] = useState(0);
  const { isBusy: isItemBusy, runBusy: runItemBusy } = useBusyKeys();
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    let alive = true;
    setLoading(true);
    setLoadError('');
    const opts = retrySeq > 0 ? { fresh: true } : undefined;
    Promise.all([apiGet('/api/wealth/goals', opts), apiGet('/api/wealth/sips', opts), apiGet('/api/wealth/family', opts)]).then(([rg, rs, rf]) => {
      if (!alive) return;
      const errs = [];
      if (rg?.ok) setGoals(rg.goals || []);
      else if (!rg?.aborted) errs.push('goals');
      if (rs?.ok) setSips(rs.sips || []);
      else if (!rs?.aborted) errs.push('SIPs');
      if (rf?.ok) setFamily(rf.members || []);
      else if (!rf?.aborted) errs.push('household members');
      if (errs.length) setLoadError(`Could not load ${errs.join(', ')}.`);
      setLoading(false);
    });
    return () => { alive = false; mountedRef.current = false; };
  }, [retrySeq]);

  const curYear = Number(getIstToday().slice(0, 4)) || 2026;
  const monthlySipTotal = useMemo(() => sips.filter((s) => s.active).reduce((a, s) => a + (s.frequency === 'weekly' ? s.amount * 4.33 : s.frequency === 'quarterly' ? s.amount / 3 : s.amount), 0), [sips]);
  const selfEq = portfolio?.summary?.current || 0;
  const householdEq = selfEq + family.reduce((a, m) => a + (m.equityInr || 0), 0);
  const householdOther = family.reduce((a, m) => a + (m.otherInr || 0), 0);
  const totalExemption = (1 + family.length) * 125000;

  const addGoal = async (e) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      const r = await apiPost('/api/wealth/goals', gForm);
      if (!mountedRef.current) return;
      if (r.ok) { setGoals(r.goals || []); setGForm(EMPTY_GOAL); onToast?.('Goal created'); }
      else if (!r?.aborted) onToast?.(r?.error || 'Could not create goal');
    } finally {
      if (mountedRef.current) setSaving(false);
    }
  };
  const delGoal = (id) => runItemBusy(`goal:${id}`, async () => {
    const r = await apiDelete(`/api/wealth/goals?id=${encodeURIComponent(id)}`);
    if (!mountedRef.current) return;
    if (r.ok) setGoals(r.goals || []);
    else if (!r?.aborted) onToast?.(r?.error || 'Could not delete goal');
  });
  const addSip = async (e) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      const r = await apiPost('/api/wealth/sips', sForm);
      if (!mountedRef.current) return;
      if (r.ok) { setSips(r.sips || []); setSForm(EMPTY_SIP); onToast?.('SIP added'); }
      else if (!r?.aborted) onToast?.(r?.error || 'Could not add SIP');
    } finally {
      if (mountedRef.current) setSaving(false);
    }
  };
  const toggleSip = (s) => runItemBusy(`sip:${s.id}`, async () => {
    const r = await apiPost('/api/wealth/sips/toggle', { id: s.id, active: !s.active });
    if (!mountedRef.current) return;
    if (r.ok) setSips(r.sips || []);
    else if (!r?.aborted) onToast?.(r?.error || 'Could not update SIP');
  });
  const delSip = (id) => runItemBusy(`sip:${id}`, async () => {
    const r = await apiDelete(`/api/wealth/sips?id=${encodeURIComponent(id)}`);
    if (!mountedRef.current) return;
    if (r.ok) setSips(r.sips || []);
    else if (!r?.aborted) onToast?.(r?.error || 'Could not delete SIP');
  });
  const addMember = async (e) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      const r = await apiPost('/api/wealth/family', fForm);
      if (!mountedRef.current) return;
      if (r.ok) { setFamily(r.members || []); setFForm(EMPTY_MEMBER); onToast?.('Added household member'); }
      else if (!r?.aborted) onToast?.(r?.error || 'Could not add household member');
    } finally {
      if (mountedRef.current) setSaving(false);
    }
  };
  const delMember = (id) => runItemBusy(`member:${id}`, async () => {
    const r = await apiDelete(`/api/wealth/family?id=${encodeURIComponent(id)}`);
    if (!mountedRef.current) return;
    if (r.ok) setFamily(r.members || []);
    else if (!r?.aborted) onToast?.(r?.error || 'Could not delete household member');
  });

  return (
    <section className="sheet">
      <div className="sheet-head">
        <div>
          <h2 className="sheet-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Target size={18} /> Goals, SIPs &amp; household wealth
          </h2>
          <p className="sheet-desc">
            Plan life goals with compound projections, track recurring SIP debits, and roll up combined family net worth &amp; ₹1.25L LTCG exemptions.
          </p>
        </div>
        <div className="segmented" role="tablist" aria-label="Wealth section" style={{ flexWrap: 'wrap' }}>
          <button type="button" role="tab" aria-selected={subTab === 'goals'} className={`seg-btn ${subTab === 'goals' ? 'active' : ''}`} onClick={() => setSubTab('goals')}>Goals ({goals.length})</button>
          <button type="button" role="tab" aria-selected={subTab === 'montecarlo'} className={`seg-btn ${subTab === 'montecarlo' ? 'active' : ''}`} onClick={() => setSubTab('montecarlo')}>Monte Carlo &amp; FIRE</button>
          <button type="button" role="tab" aria-selected={subTab === 'sips'} className={`seg-btn ${subTab === 'sips' ? 'active' : ''}`} onClick={() => setSubTab('sips')}>SIPs ({sips.filter((s) => s.active).length})</button>
          <button type="button" role="tab" aria-selected={subTab === 'family'} className={`seg-btn ${subTab === 'family' ? 'active' : ''}`} onClick={() => setSubTab('family')}>Household ({1 + family.length})</button>
        </div>
      </div>

      <div className="sheet-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <LoadErrorBanner error={loadError} onRetry={() => setRetrySeq((n) => n + 1)} retrying={loading} />
        {subTab === 'goals' ? (
          <>
            <form onSubmit={addGoal} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 6, padding: 10, border: '1px solid var(--border)', borderRadius: 10 }}>
              <input className="input" aria-label="Goal name" placeholder="Goal (e.g. Retirement)" value={gForm.name} onChange={(e) => setGForm((f) => ({ ...f, name: e.target.value }))} required />
              <input className="input" type="number" min="1" step="any" aria-label="Goal target amount in INR" placeholder="Target (₹)" value={gForm.targetAmount} onChange={(e) => setGForm((f) => ({ ...f, targetAmount: e.target.value }))} required />
              <input className="input" type="number" min="0" step="any" aria-label="Amount saved so far in INR" placeholder="Saved so far (₹)" value={gForm.currentAmount} onChange={(e) => setGForm((f) => ({ ...f, currentAmount: e.target.value }))} />
              <input className="input" type="number" min="0" step="any" aria-label="Monthly SIP in INR" placeholder="Monthly SIP (₹)" value={gForm.monthlySip} onChange={(e) => setGForm((f) => ({ ...f, monthlySip: e.target.value }))} />
              <input className="input" type="number" min={curYear} max="2100" aria-label="Goal target year" placeholder="Target year" value={gForm.targetYear} onChange={(e) => setGForm((f) => ({ ...f, targetYear: e.target.value }))} required />
              <input className="input" type="number" min="0" max="40" step="any" aria-label="Expected CAGR percentage" placeholder="CAGR %" value={gForm.expectedCagr} onChange={(e) => setGForm((f) => ({ ...f, expectedCagr: e.target.value }))} />
              <button type="submit" className="btn btn-primary" disabled={saving}><Plus size={14} /> Add goal</button>
            </form>
            {goals.length === 0 ? (
              <div className="empty-state">No financial goals added yet.</div>
            ) : (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(280px, 100%), 1fr))', gap: 10 }}>
                {goals.map((g) => {
                  const yrs = Math.max(0, g.targetYear - curYear);
                  const proj = projectGoal(g.currentAmount, g.monthlySip, yrs, g.expectedCagr);
                  const pct = g.targetAmount > 0 ? Math.max(0, Math.min(100, (proj / g.targetAmount) * 100)) : 0;
                  const gap = proj - g.targetAmount;
                  return (
                    <div key={g.id} style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 12 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <strong>{g.name} ({g.targetYear})</strong>
                        <button type="button" className="btn btn-ghost" style={{ padding: 3 }} disabled={isItemBusy(`goal:${g.id}`)} aria-label={`Delete goal ${g.name}`} title={`Delete goal ${g.name}`} onClick={() => delGoal(g.id)}><Trash2 size={12} /></button>
                      </div>
                      <div className="muted num" style={{ fontSize: 'var(--text-xs)', margin: '4px 0 8px' }}>
                        Target {fmtLakh(g.targetAmount)} · Projected {fmtLakh(proj)} ({g.expectedCagr}% CAGR, {yrs}y)
                      </div>
                      <div style={{ height: 8, borderRadius: 4, background: 'var(--surface-subtle)', overflow: 'hidden', marginBottom: 6 }}>
                        <div style={{ width: `${pct}%`, height: '100%', background: gap >= 0 ? '#0f766e' : '#d97706' }} />
                      </div>
                      <span className={`pat-pill ${gap >= 0 ? 'pat-bull' : 'pat-bear'} num`} style={{ fontSize: '0.68rem' }}>
                        {gap >= 0 ? `On track (+${fmtLakh(gap)} surplus)` : `Shortfall ${fmtLakh(Math.abs(gap))}`}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        ) : subTab === 'montecarlo' ? (
          <Suspense fallback={<div className="empty-state">Loading Monte Carlo &amp; FIRE simulator…</div>}>
            <MonteCarloFirePanel portfolio={portfolio} monthlySipTotal={monthlySipTotal} />
          </Suspense>
        ) : subTab === 'sips' ? (
          <>
            <div className="admin-kpis num">
              <div className="admin-kpi"><span>Monthly SIP commitment</span><strong className="pos">{fmtInr(monthlySipTotal)}</strong><small>Annualized {fmtLakh(monthlySipTotal * 12)}</small></div>
              <div className="admin-kpi"><span>Active SIPs</span><strong>{sips.filter((s) => s.active).length}</strong><small>{sips.length} total</small></div>
            </div>
            <form onSubmit={addSip} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 6, padding: 10, border: '1px solid var(--border)', borderRadius: 10 }}>
              <input className="input" aria-label="SIP fund or stock name" placeholder="Fund / Stock name" value={sForm.name} onChange={(e) => setSForm((f) => ({ ...f, name: e.target.value }))} required />
              <input className="input" aria-label="SIP optional symbol" placeholder="Symbol (optional)" value={sForm.sym} onChange={(e) => setSForm((f) => ({ ...f, sym: e.target.value.toUpperCase() }))} />
              <input className="input" type="number" min="1" step="any" aria-label="SIP amount in INR" placeholder="Amount (₹)" value={sForm.amount} onChange={(e) => setSForm((f) => ({ ...f, amount: e.target.value }))} required />
              <input className="input" type="number" min="1" max="28" aria-label="SIP debit day of month" placeholder="Day (1-28)" value={sForm.dayOfMonth} onChange={(e) => setSForm((f) => ({ ...f, dayOfMonth: e.target.value }))} />
              <select className="select" aria-label="SIP frequency" value={sForm.frequency} onChange={(e) => setSForm((f) => ({ ...f, frequency: e.target.value }))}>
                <option value="monthly">Monthly</option>
                <option value="weekly">Weekly</option>
                <option value="quarterly">Quarterly</option>
              </select>
              <button type="submit" className="btn btn-primary" disabled={saving}><CalendarClock size={14} /> Add SIP</button>
            </form>
            {sips.length > 0 && (
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Name</th><th>Frequency</th><th className="r">Debit day</th><th className="r">Amount</th><th>Status</th><th className="r" /></tr></thead>
                  <tbody>
                    {sips.map((s) => {
                      const sipBusy = isItemBusy(`sip:${s.id}`);
                      return (
                      <tr key={s.id} style={s.active ? undefined : { background: 'var(--surface-subtle)' }}>
                        <td><strong>{s.name}</strong> {s.sym && <span className="muted">({s.sym})</span>}</td>
                        <td style={{ textTransform: 'capitalize' }}>{s.frequency}</td>
                        <td className="r num">{ordinalDay(s.dayOfMonth)}</td>
                        <td className="r num"><strong>{fmtInr(s.amount)}</strong></td>
                        <td><span className={`pat-pill ${s.active ? 'pat-bull' : 'pat-neut'}`}>{s.active ? 'Active' : 'Paused'}</span></td>
                        <td className="r">
                          <button type="button" className="btn btn-ghost" style={{ padding: '2px 6px', fontSize: '0.7rem' }} disabled={sipBusy} onClick={() => toggleSip(s)}>{s.active ? 'Pause' : 'Resume'}</button>
                          <button type="button" className="btn btn-ghost" style={{ padding: 4 }} disabled={sipBusy} aria-label={`Delete SIP ${s.name || s.sym}`} title={`Delete SIP ${s.name || s.sym}`} onClick={() => delSip(s.id)}><Trash2 size={13} /></button>
                        </td>
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </>
        ) : (
          <>
            <div className="admin-kpis num">
              <div className="admin-kpi"><span>Combined household</span><strong>{fmtLakh(householdEq + householdOther)}</strong><small>{1 + family.length} member{family.length ? 's' : ''}</small></div>
              <div className="admin-kpi"><span>Combined equities</span><strong>{fmtLakh(householdEq)}</strong><small>Self {fmtLakh(selfEq)}</small></div>
              <div className="admin-kpi"><span>Combined LTCG exemption</span><strong className="pos">{fmtLakh(totalExemption)}</strong><small>₹1.25L × {1 + family.length} PANs</small></div>
            </div>
            <form onSubmit={addMember} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 6, padding: 10, border: '1px solid var(--border)', borderRadius: 10 }}>
              <input className="input" aria-label="Family member name" placeholder="Name" value={fForm.name} onChange={(e) => setFForm((f) => ({ ...f, name: e.target.value }))} required />
              <input className="input" aria-label="Family member relation" placeholder="Relation (Spouse, Parent)" value={fForm.relation} onChange={(e) => setFForm((f) => ({ ...f, relation: e.target.value }))} />
              <input className="input" type="number" min="0" step="any" aria-label="Member equity value in INR" placeholder="Equities (₹)" value={fForm.equityInr} onChange={(e) => setFForm((f) => ({ ...f, equityInr: e.target.value }))} />
              <input className="input" type="number" min="0" step="any" aria-label="Member other assets in INR" placeholder="Other assets (₹)" value={fForm.otherInr} onChange={(e) => setFForm((f) => ({ ...f, otherInr: e.target.value }))} />
              <input className="input" type="number" min="0" step="any" aria-label="Member LTCG exemption used in INR" placeholder="LTCG used (₹)" value={fForm.ltcgUsedInr} onChange={(e) => setFForm((f) => ({ ...f, ltcgUsedInr: e.target.value }))} />
              <button type="submit" className="btn btn-primary" disabled={saving}><Users size={14} /> Add</button>
            </form>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Member</th><th>Relation</th><th className="r">Equities</th><th className="r">Other</th><th className="r">Total</th><th className="r">LTCG used / ₹1.25L</th><th className="r" /></tr></thead>
                <tbody>
                  <tr>
                    <td><strong>You (this account)</strong></td>
                    <td>Self</td>
                    <td className="r num">{fmtLakh(selfEq)}</td>
                    <td className="r num muted">See Net worth</td>
                    <td className="r num"><strong>{fmtLakh(selfEq)}</strong></td>
                    <td className="r num muted">See Tax tab</td>
                    <td />
                  </tr>
                  {family.map((m) => (
                    <tr key={m.id}>
                      <td><strong>{m.name}</strong></td>
                      <td>{m.relation}</td>
                      <td className="r num">{fmtLakh(m.equityInr)}</td>
                      <td className="r num">{fmtLakh(m.otherInr)}</td>
                      <td className="r num"><strong>{fmtLakh(m.equityInr + m.otherInr)}</strong></td>
                      <td className="r num">{fmtInr(m.ltcgUsedInr)}</td>
                      <td className="r"><button type="button" className="btn btn-ghost" style={{ padding: 4 }} disabled={isItemBusy(`member:${m.id}`)} aria-label={`Delete member ${m.name}`} title={`Delete member ${m.name}`} onClick={() => delMember(m.id)}><Trash2 size={13} /></button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
