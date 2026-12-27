import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ExternalLink, HeartPulse, Newspaper, Plus, ShieldAlert, Trash2 } from 'lucide-react';
import { apiDelete, apiGet, apiPost } from '../utils/api';
import { fmtInr, fmtPct, isUsHolding, safeHttpsUrl } from '../utils/format';
import { optNum } from '../utils/safePrimitives';
import { useSyncedSubTab } from '../hooks/useSyncedSubTab';
import { useBusyKeys } from '../hooks/useBusyKeys';
import LoadErrorBanner from './LoadErrorBanner';

const EMPTY_NEWS = { sym: '', title: '', source: '', url: '', sentiment: 'neutral', highImpact: false };
const EMPTY_DEAL = { sym: '', dealType: 'promoter_buy', actor: '', valueInr: '', pledgePct: '', dealDate: '', note: '' };

const VALID_PULSE_TABS = new Set(['health', 'news', 'deals']);

export default function PulseTab({ portfolio, subTabJump = null, onSubTabChange, onSelectStock, onToast }) {
  const [subTab, setSubTab] = useSyncedSubTab('pulse', 'health', VALID_PULSE_TABS, subTabJump, onSubTabChange);
  const [news, setNews] = useState([]);
  const [nForm, setNForm] = useState(EMPTY_NEWS);
  const [deals, setDeals] = useState([]);
  const [dForm, setDForm] = useState(EMPTY_DEAL);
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
    Promise.all([apiGet('/api/wealth/news', opts), apiGet('/api/wealth/deals', opts)]).then(([rn, rd]) => {
      if (!alive) return;
      const errs = [];
      if (rn?.ok) setNews(rn.items || []);
      else if (!rn?.aborted) errs.push('news items');
      if (rd?.ok) setDeals(rd.deals || []);
      else if (!rd?.aborted) errs.push('insider deals');
      if (errs.length) setLoadError(`Could not load ${errs.join(' and ')}.`);
      setLoading(false);
    });
    return () => { alive = false; mountedRef.current = false; };
  }, [retrySeq]);

  const holdings = portfolio?.holdings || [];
  const health = useMemo(() => {
    const belowSma200 = holdings
      .filter((h) => {
        const s200 = optNum(h.tech?.s200);
        const ltp = optNum(h.ltp);
        return s200 != null && s200 > 0 && ltp != null && ltp > 0 && ltp < s200;
      })
      .sort((a, b) => (optNum(a.pnlPct) ?? 0) - (optNum(b.pnlPct) ?? 0));
    const overbought = holdings
      .filter((h) => {
        const rsi = optNum(h.tech?.rsi);
        return rsi != null && rsi >= 70;
      })
      .sort((a, b) => (optNum(b.tech?.rsi) ?? 0) - (optNum(a.tech?.rsi) ?? 0));
    const deepLosers = holdings
      .filter((h) => {
        const p = optNum(h.pnlPct);
        return p != null && p <= -20;
      })
      .sort((a, b) => (optNum(a.pnlPct) ?? 0) - (optNum(b.pnlPct) ?? 0));
    const strongBuys = holdings.filter((h) => h.signal === 'Strong Buy').length;
    const sells = holdings.filter((h) => h.signal === 'Sell' || h.signal === 'Strong Sell').length;
    const score = holdings.length === 0
      ? null
      : Math.max(20, Math.min(98, Math.round(78 - sells * 3 - deepLosers.length * 1.5 - (belowSma200.length > holdings.length * 0.4 ? 10 : 0) + Math.min(12, strongBuys * 0.5))));
    return { belowSma200, overbought, deepLosers, strongBuys, sells, score };
  }, [holdings]);

  const addNews = async (e) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      const r = await apiPost('/api/wealth/news', nForm);
      if (!mountedRef.current) return;
      if (r.ok) { setNews(r.items || []); setNForm(EMPTY_NEWS); onToast?.('Saved news item'); }
      else if (!r?.aborted) onToast?.(r?.error || 'Could not save news item');
    } finally {
      if (mountedRef.current) setSaving(false);
    }
  };
  const delNews = (id) => runItemBusy(`news:${id}`, async () => {
    const r = await apiDelete(`/api/wealth/news?id=${encodeURIComponent(id)}`);
    if (!mountedRef.current) return;
    if (r.ok) setNews(r.items || []);
    else if (!r?.aborted) onToast?.(r?.error || 'Could not delete news item');
  });
  const addDeal = async (e) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      const payload = dForm.dealType === 'pledge' ? dForm : { ...dForm, pledgePct: '' };
      const r = await apiPost('/api/wealth/deals', payload);
      if (!mountedRef.current) return;
      if (r.ok) { setDeals(r.deals || []); setDForm(EMPTY_DEAL); onToast?.('Logged insider/pledge item'); }
      else if (!r?.aborted) onToast?.(r?.error || 'Could not log insider deal');
    } finally {
      if (mountedRef.current) setSaving(false);
    }
  };
  const delDeal = (id) => runItemBusy(`deal:${id}`, async () => {
    const r = await apiDelete(`/api/wealth/deals?id=${encodeURIComponent(id)}`);
    if (!mountedRef.current) return;
    if (r.ok) setDeals(r.deals || []);
    else if (!r?.aborted) onToast?.(r?.error || 'Could not delete insider deal');
  });

  return (
    <section className="sheet">
      <div className="sheet-head">
        <div>
          <h2 className="sheet-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <HeartPulse size={18} /> Market pulse &amp; health check
          </h2>
          <p className="sheet-desc">
            Portfolio health scorecard, curated holding news with sentiment tags, and insider / bulk / block deals &amp; promoter pledge monitor.
          </p>
        </div>
        <div className="segmented" role="tablist" aria-label="Pulse section">
          <button type="button" role="tab" aria-selected={subTab === 'health'} className={`seg-btn ${subTab === 'health' ? 'active' : ''}`} onClick={() => setSubTab('health')}>Health check{health.score != null ? ` (${health.score}/100)` : ''}</button>
          <button type="button" role="tab" aria-selected={subTab === 'news'} className={`seg-btn ${subTab === 'news' ? 'active' : ''}`} onClick={() => setSubTab('news')}>News feed ({news.length})</button>
          <button type="button" role="tab" aria-selected={subTab === 'deals'} className={`seg-btn ${subTab === 'deals' ? 'active' : ''}`} onClick={() => setSubTab('deals')}>Insider &amp; pledge ({deals.length})</button>
        </div>
      </div>

      <div className="sheet-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <LoadErrorBanner error={loadError} onRetry={() => setRetrySeq((n) => n + 1)} retrying={loading} />
        {subTab === 'health' ? (
          <>
            <div className="admin-kpis num">
              <div className="admin-kpi"><span>Health score</span><strong className={health.score == null ? '' : health.score >= 70 ? 'pos' : 'warn-text'}>{health.score != null ? `${health.score} / 100` : '-'}</strong><small>Trend &amp; conviction check</small></div>
              <div className="admin-kpi"><span>Strong Buy / Sell</span><strong><span className="pos">{health.strongBuys}</span> / <span className="neg">{health.sells}</span></strong><small>Model signals</small></div>
              <div className="admin-kpi"><span>Below SMA 200</span><strong className={health.belowSma200.length > 20 ? 'neg' : ''}>{health.belowSma200.length}</strong><small>Long-term downtrend</small></div>
              <div className="admin-kpi"><span>Deep losers (≤ -20%)</span><strong className={health.deepLosers.length ? 'neg' : 'pos'}>{health.deepLosers.length}</strong><small>Review or harvest</small></div>
            </div>
            <div style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 12 }}>
              <h3 style={{ fontSize: 'var(--text-sm)', margin: '0 0 8px' }}>3 review questions for this week</h3>
              <ol style={{ margin: 0, paddingLeft: 18, fontSize: 'var(--text-xs)', display: 'flex', flexDirection: 'column', gap: 6 }}>
                <li>You have <strong>{health.deepLosers.length}</strong> holdings down 20% or more{health.deepLosers[0] ? ` (worst: ${health.deepLosers[0].sym} at ${fmtPct(health.deepLosers[0].pnlPct)})` : ''}. Would you buy each of them again today at this price?</li>
                <li><strong>{health.belowSma200.length}</strong> holdings trade below their 200-day moving average. Are their fundamentals intact, or is capital stuck in laggards?</li>
                <li><strong>{health.overbought.length}</strong> holdings are overbought (RSI ≥ 70){health.overbought[0] ? ` (e.g. ${health.overbought[0].sym}, RSI ${Math.round(health.overbought[0].tech.rsi)})` : ''}. Should you trail stop-losses or lock partial gains?</li>
              </ol>
            </div>
            {health.deepLosers.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {health.deepLosers.slice(0, 12).map((h) => {
                  const mkt = isUsHolding(h) ? 'US' : 'IN';
                  return (
                    <button key={`${mkt}:${h.sym}`} type="button" className="btn" style={{ padding: '3px 8px', fontSize: '0.72rem' }} onClick={() => onSelectStock?.(h.sym, mkt)}>
                      <strong>{h.sym}</strong> <span className="neg num">{fmtPct(h.pnlPct)}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </>
        ) : subTab === 'news' ? (
          <>
            <form onSubmit={addNews} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(125px, 1fr))', gap: 6, padding: 10, border: '1px solid var(--border)', borderRadius: 10 }}>
              <input className="input" aria-label="News stock symbol" placeholder="Symbol" value={nForm.sym} onChange={(e) => setNForm((f) => ({ ...f, sym: e.target.value.toUpperCase() }))} required />
              <input className="input grid-span-2-wide" aria-label="News headline" placeholder="Headline" value={nForm.title} onChange={(e) => setNForm((f) => ({ ...f, title: e.target.value }))} required />
              <input className="input" aria-label="News source" placeholder="Source (Mint, Reuters)" value={nForm.source} onChange={(e) => setNForm((f) => ({ ...f, source: e.target.value }))} />
              <input className="input" aria-label="News link URL" placeholder="https:// link (optional)" value={nForm.url} onChange={(e) => setNForm((f) => ({ ...f, url: e.target.value }))} />
              <select className="select" aria-label="News sentiment" value={nForm.sentiment} onChange={(e) => setNForm((f) => ({ ...f, sentiment: e.target.value }))}>
                <option value="bullish">Bullish</option>
                <option value="neutral">Neutral</option>
                <option value="bearish">Bearish</option>
              </select>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 'var(--text-xs)' }}>
                <input type="checkbox" checked={nForm.highImpact} onChange={(e) => setNForm((f) => ({ ...f, highImpact: e.target.checked }))} /> High impact
              </label>
              <button type="submit" className="btn btn-primary" disabled={saving}><Plus size={14} /> Add</button>
            </form>
            {news.length === 0 ? (
              <div className="empty-state"><Newspaper size={18} style={{ opacity: 0.5, marginBottom: 6 }} /><div>No curated news saved yet.</div></div>
            ) : news.map((it) => (
              <div key={it.id} style={{ padding: 10, border: '1px solid var(--border)', borderRadius: 8, display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'center' }}>
                <div>
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', marginBottom: 3 }}>
                    <button type="button" className="sym-link-btn" onClick={() => onSelectStock?.(it.sym)}>{it.sym}</button>
                    <span className={`pat-pill ${it.sentiment === 'bullish' ? 'pat-bull' : it.sentiment === 'bearish' ? 'pat-bear' : 'pat-neut'}`}>{it.sentiment}</span>
                    {it.highImpact && <span className="pat-pill pat-bear">High impact</span>}
                    <span className="muted" style={{ fontSize: '0.68rem' }}>{it.source} · {it.publishedAt}</span>
                  </div>
                  <div style={{ fontSize: 'var(--text-sm)' }}>
                    {safeHttpsUrl(it.url) ? <a href={safeHttpsUrl(it.url)} target="_blank" rel="noopener noreferrer">{it.title} <ExternalLink size={11} /></a> : it.title}
                  </div>
                </div>
                <button type="button" className="btn btn-ghost" style={{ padding: 4 }} disabled={isItemBusy(`news:${it.id}`)} aria-label={`Delete news item for ${it.sym}`} title="Delete news item" onClick={() => delNews(it.id)}><Trash2 size={13} /></button>
              </div>
            ))}
          </>
        ) : (
          <>
            <form onSubmit={addDeal} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(115px, 1fr))', gap: 6, padding: 10, border: '1px solid var(--border)', borderRadius: 10 }}>
              <input className="input" aria-label="Insider deal stock symbol" placeholder="Symbol" value={dForm.sym} onChange={(e) => setDForm((f) => ({ ...f, sym: e.target.value.toUpperCase() }))} required />
              <select
                className="select"
                aria-label="Insider deal type"
                value={dForm.dealType}
                onChange={(e) => {
                  const nextType = e.target.value;
                  setDForm((f) => ({ ...f, dealType: nextType, pledgePct: nextType === 'pledge' ? f.pledgePct : '' }));
                }}
              >
                <option value="promoter_buy">Promoter buy</option>
                <option value="promoter_sell">Promoter sell</option>
                <option value="bulk">Bulk deal</option>
                <option value="block">Block deal</option>
                <option value="pledge">Promoter pledge</option>
              </select>
              <input className="input" aria-label="Insider actor or entity" placeholder="Actor / entity" value={dForm.actor} onChange={(e) => setDForm((f) => ({ ...f, actor: e.target.value }))} />
              <input className="input" type="number" min="0" step="any" aria-label="Insider deal value in INR" placeholder="Value (₹)" value={dForm.valueInr} onChange={(e) => setDForm((f) => ({ ...f, valueInr: e.target.value }))} />
              {dForm.dealType === 'pledge' && <input className="input" type="number" min="0" max="100" step="any" aria-label="Promoter pledge percentage" placeholder="Pledge %" value={dForm.pledgePct} onChange={(e) => setDForm((f) => ({ ...f, pledgePct: e.target.value }))} />}
              <input className="input" type="date" aria-label="Insider deal date" value={dForm.dealDate} onChange={(e) => setDForm((f) => ({ ...f, dealDate: e.target.value }))} />
              <input className="input" aria-label="Insider deal note" placeholder="Note" value={dForm.note} onChange={(e) => setDForm((f) => ({ ...f, note: e.target.value }))} />
              <button type="submit" className="btn btn-primary" disabled={saving}><Plus size={14} /> Log</button>
            </form>
            {deals.length === 0 ? (
              <div className="empty-state"><ShieldAlert size={18} style={{ opacity: 0.5, marginBottom: 6 }} /><div>No insider deals or pledge alerts logged yet.</div></div>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Stock</th><th>Type</th><th>Actor</th><th className="r">Value / Pledge</th><th>Date</th><th>Note</th><th className="r" /></tr></thead>
                  <tbody>
                    {deals.map((d) => (
                      <tr key={d.id}>
                        <td><button type="button" className="sym-link-btn" onClick={() => onSelectStock?.(d.sym)}>{d.sym}</button></td>
                        <td><span className={`pat-pill ${d.dealType === 'promoter_buy' ? 'pat-bull' : (d.dealType === 'promoter_sell' || d.dealType === 'pledge') ? 'pat-bear' : 'pat-neut'}`}>{String(d.dealType || '').replace(/_/g, ' ')}</span></td>
                        <td>{d.actor || '-'}</td>
                        <td className="r num">{d.pledgePct != null ? `${d.pledgePct}% pledged` : (d.valueInr != null ? fmtInr(d.valueInr) : '-')}</td>
                        <td className="num">{d.dealDate}</td>
                        <td className="muted" style={{ fontSize: 'var(--text-xs)' }}>{d.note || '-'}</td>
                        <td className="r"><button type="button" className="btn btn-ghost" style={{ padding: 4 }} disabled={isItemBusy(`deal:${d.id}`)} aria-label={`Delete insider deal for ${d.sym}`} title="Delete deal" onClick={() => delDeal(d.id)}><Trash2 size={13} /></button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}
