import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Bell, BellRing, Plus, RefreshCw, Sparkles, Trash2 } from 'lucide-react';
import { apiDelete, apiGet, apiPost } from '../utils/api';
import { fmtPrice, fmtUsd, isUsHolding } from '../utils/format';
import { safePositiveFx } from '../utils/planningMath';
import { useBusyKeys } from '../hooks/useBusyKeys';
import TrailingStopsPanel from './TrailingStopsPanel';
import LoadErrorBanner from './LoadErrorBanner';

const EMPTY_ALERT = { sym: '', market: 'IN', kind: 'price_below', threshold: '', note: '' };

const KIND_LABELS = {
  price_above: 'Price crosses above',
  price_below: 'Price drops below',
  sl_hit: 'Stop-loss hit',
  target_buy: 'Watchlist target buy',
  rsi_below: 'RSI (14) below',
  rsi_above: 'RSI (14) above',
  pattern: 'Chart pattern detected',
};

export default function AlertsTab({ portfolio, watchlist, usCurrency = 'USD', fxRate = 86, onSelectStock, onAlertsChanged, onToast }) {
  const [alerts, setAlerts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [evalEpoch, setEvalEpoch] = useState(0);
  const [notifPerm, setNotifPerm] = useState(() => (typeof Notification !== 'undefined' ? Notification.permission : 'unsupported'));
  const [form, setForm] = useState(EMPTY_ALERT);
  const [busy, setBusy] = useState(false);
  const { isBusy: isAlertBusy, runBusy: runAlertBusy } = useBusyKeys();
  const mountedRef = useRef(true);
  const safeFx = safePositiveFx(fxRate, 86);
  const { inSymSet, usSymSet } = useMemo(() => {
    const inS = new Set();
    const usS = new Set();
    const addSym = (sym, isUs) => {
      const u = String(sym || '').trim().toUpperCase();
      if (!u) return;
      if (isUs) usS.add(u.replace(/\.US$/i, ''));
      else inS.add(u);
    };
    for (const h of portfolio?.holdings || []) {
      if (h?.sym) addSym(h.sym, isUsHolding(h));
    }
    for (const w of watchlist?.items || portfolio?.watchlist || []) {
      if (w?.sym) addSym(w.sym, isUsHolding(w));
    }
    return { inSymSet: inS, usSymSet: usS };
  }, [portfolio?.holdings, portfolio?.watchlist, watchlist?.items]);
  const resolveAlertMkt = (a) => {
    if (a?.market === 'US' || a?.market === 'IN') return a.market;
    const raw = String(a?.sym || '').trim().toUpperCase();
    if (/\.US$/i.test(raw)) return 'US';
    const bare = raw.replace(/\.US$/i, '');
    return usSymSet.has(bare) && !inSymSet.has(bare) ? 'US' : 'IN';
  };
  const formIsUs = form.market === 'US' || /\.US$/i.test(String(form.sym || '').trim());
  const formPriceInUsd = formIsUs && usCurrency === 'USD' && !form.kind.startsWith('rsi');
  const fmtAlertNum = (a, val) => {
    if (val == null || val === '' || typeof val === 'boolean' || !Number.isFinite(Number(val))) return '-';
    if (a.kind === 'rsi_below' || a.kind === 'rsi_above') return Number(val).toFixed(1);
    return resolveAlertMkt(a) === 'US' && usCurrency === 'USD' ? fmtUsd(Number(val) / safeFx) : fmtPrice(Number(val));
  };

  const sync = useCallback((list) => {
    setLoadError('');
    setAlerts(list || []);
    onAlertsChanged?.(list || []);
  }, [onAlertsChanged]);

  const [loadError, setLoadError] = useState('');
  const [retrySeq, setRetrySeq] = useState(0);

  useEffect(() => {
    mountedRef.current = true;
    let alive = true;
    setLoading(true);
    setLoadError('');
    apiGet('/api/analytics/alerts', retrySeq > 0 ? { fresh: true } : undefined).then((r) => {
      if (!alive) return;
      if (r?.ok) sync(r.alerts);
      else if (!r?.aborted) setLoadError(r?.error || 'Could not load saved alerts.');
      setLoading(false);
    });
    return () => { alive = false; mountedRef.current = false; };
  }, [sync, retrySeq]);

  const handleEvaluate = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const r = await apiPost('/api/analytics/alerts/evaluate');
      if (!mountedRef.current) return;
      if (r.ok) {
        sync(r.alerts);
        setEvalEpoch((n) => n + 1);
        const n = (r.newlyTriggered?.length || 0) + (r.trailingTriggered?.length || 0);
        onToast?.(n > 0 ? `${n} alert / trailing stop${n > 1 ? 's' : ''} triggered!` : 'All active alerts & trailing stops checked: none triggered');
        if (n > 0 && notifPerm === 'granted' && typeof Notification !== 'undefined') {
          for (const a of (r.newlyTriggered || []).slice(0, 3)) {
            const thrTxt = a.threshold != null ? fmtAlertNum(a, a.threshold) : '';
            try { new Notification(`Meridian alert: ${a.sym}`, { body: `${KIND_LABELS[a.kind] || a.kind}${thrTxt ? ` ${thrTxt}` : ''}` }); } catch {}
          }
          for (const ts of (r.trailingTriggered || []).slice(0, 3)) {
            try { new Notification(`Meridian trailing stop hit: ${ts.sym}`, { body: `Stop level reached` }); } catch {}
          }
        }
      } else if (!r?.aborted) {
        onToast?.(r?.error || 'Could not evaluate alerts');
      }
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const handleAuto = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const r = await apiPost('/api/analytics/alerts/auto');
      if (!mountedRef.current) return;
      if (r.ok) {
        sync(r.alerts);
        setEvalEpoch((n) => n + 1);
        onToast?.(`Created ${r.created} stop-loss & target-buy alerts`);
      } else if (!r?.aborted) {
        onToast?.(r?.error || 'Could not auto-generate alerts');
      }
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      const payload = { ...form };
      const rawSym = String(payload.sym || '').trim().toUpperCase();
      if (/\.US$/i.test(rawSym)) {
        payload.market = 'US';
        payload.sym = rawSym.replace(/\.US$/i, '');
      } else if (payload.market === 'US') {
        payload.sym = rawSym.replace(/\.US$/i, '');
      }
      if (formPriceInUsd && payload.threshold !== '' && payload.threshold != null) {
        const n = Number(payload.threshold);
        if (Number.isFinite(n) && n > 0) payload.threshold = Number((n * safeFx).toFixed(2));
      }
      const r = await apiPost('/api/analytics/alerts', payload);
      if (!mountedRef.current) return;
      if (r.ok) {
        sync(r.alerts);
        setEvalEpoch((n) => n + 1);
        setForm(EMPTY_ALERT);
        onToast?.('Alert created');
      } else if (!r?.aborted) {
        onToast?.(r?.error || 'Could not create alert');
      }
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const handleToggle = (al) => runAlertBusy(al.id, async () => {
    const r = await apiPost('/api/analytics/alerts/toggle', { id: al.id, active: !al.active });
    if (!mountedRef.current) return;
    if (r.ok) sync(r.alerts);
    else if (!r?.aborted) onToast?.(r?.error || 'Could not update alert');
  });

  const handleDelete = (id) => runAlertBusy(id, async () => {
    const r = await apiDelete(`/api/analytics/alerts?id=${encodeURIComponent(id)}`);
    if (!mountedRef.current) return;
    if (r.ok) sync(r.alerts);
    else if (!r?.aborted) onToast?.(r?.error || 'Could not delete alert');
  });

  const enableNotifs = async () => {
    if (typeof Notification === 'undefined') return;
    try {
      const p = await Notification.requestPermission();
      if (mountedRef.current) setNotifPerm(p);
    } catch {
      if (mountedRef.current) onToast?.('Browser notifications are blocked in this environment');
    }
  };

  const triggeredCount = alerts.filter((a) => a.active && a.triggeredAt).length;

  return (
    <section className="sheet">
      <div className="sheet-head">
        <div>
          <h2 className="sheet-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <BellRing size={18} /> Price, RSI &amp; pattern alerts {triggeredCount > 0 && <span className="pat-pill pat-bear">{triggeredCount} triggered</span>}
          </h2>
          <p className="sheet-desc">
            Track stop-loss hits, watchlist target buys, RSI oversold/overbought extremes, and newly detected chart patterns.
          </p>
        </div>
        <div style={{ display: 'inline-flex', gap: 8, flexWrap: 'wrap' }}>
          {notifPerm === 'default' && (
            <button type="button" className="btn" onClick={enableNotifs}><Bell size={14} /> Enable browser alerts</button>
          )}
          <button type="button" className="btn" onClick={handleAuto} disabled={busy}><Sparkles size={14} /> Auto-generate</button>
          <button type="button" className="btn btn-primary" onClick={handleEvaluate} disabled={busy}><RefreshCw size={14} /> Check now</button>
        </div>
      </div>

      <div className="sheet-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <LoadErrorBanner error={loadError} onRetry={() => setRetrySeq((n) => n + 1)} retrying={loading} />
        <form onSubmit={handleCreate} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(138px, 1fr))', gap: 8, padding: 12, border: '1px solid var(--border)', borderRadius: 10 }}>
          <input
            className="input"
            aria-label="Alert stock symbol"
            placeholder="Symbol (e.g. NVDA)"
            value={form.sym}
            onChange={(e) => {
              const sym = e.target.value.toUpperCase();
              const trimmed = sym.trim();
              const hasUsSuffix = /\.US$/i.test(trimmed);
              const bare = trimmed.replace(/\.US$/i, '');
              setForm((f) => {
                let nextMkt = f.market;
                if (hasUsSuffix) nextMkt = 'US';
                else if (bare && usSymSet.has(bare) && !inSymSet.has(bare)) nextMkt = 'US';
                else if (bare && inSymSet.has(bare) && !usSymSet.has(bare)) nextMkt = 'IN';
                return { ...f, sym, market: nextMkt };
              });
            }}
            required
          />
          <select
            className="select"
            aria-label="Alert market"
            value={form.market}
            onChange={(e) => setForm((f) => ({ ...f, market: e.target.value }))}
          >
            <option value="IN">IN (NSE/BSE)</option>
            <option value="US">US (NASDAQ/NYSE)</option>
          </select>
          <select
            className="select"
            aria-label="Alert condition"
            value={form.kind}
            onChange={(e) => {
              const kind = e.target.value;
              setForm((f) => ({ ...f, kind, threshold: (kind === 'sl_hit' || kind === 'pattern') ? '' : f.threshold }));
            }}
          >
            {Object.entries(KIND_LABELS).map(([k, lbl]) => <option key={k} value={k}>{lbl}</option>)}
          </select>
          {form.kind !== 'sl_hit' && form.kind !== 'pattern' && (
            <input
              className="input"
              type="number"
              step="any"
              aria-label="Alert threshold"
              min={form.kind.startsWith('rsi') ? '0' : '0.01'}
              max={form.kind.startsWith('rsi') ? '100' : undefined}
              placeholder={form.kind.startsWith('rsi') ? 'RSI (0–100)' : (formPriceInUsd ? 'Price ($ USD)' : 'Price (₹ INR)')}
              value={form.threshold}
              onChange={(e) => setForm((f) => ({ ...f, threshold: e.target.value }))}
              required
            />
          )}
          <input className="input" aria-label="Alert optional note" placeholder="Optional note" value={form.note} onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))} />
          <button type="submit" className="btn btn-primary" disabled={busy}><Plus size={14} /> Add alert</button>
        </form>

        {loading ? (
          <div className="empty-state">Loading alerts...</div>
        ) : alerts.length === 0 ? (
          <div className="empty-state">No alerts yet. Click <strong>Auto-generate</strong> to create stop-loss and watchlist target alerts automatically.</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Stock</th><th>Condition</th><th className="r">Threshold</th><th>Note</th><th>Status</th><th className="r">Action</th></tr></thead>
              <tbody>
                {alerts.map((a) => {
                  const rowMkt = resolveAlertMkt(a);
                  const rowBusy = isAlertBusy(a.id);
                  return (
                  <tr key={a.id} style={a.active ? undefined : { background: 'var(--surface-subtle)' }}>
                    <td>
                      <button type="button" className="sym-link-btn" onClick={() => onSelectStock?.(a.sym, rowMkt)}>{a.sym}</button>
                      {rowMkt === 'US' && <span className="mkt-tag mkt-tag-us" style={{ marginLeft: 5, fontSize: '0.56rem' }}>US</span>}
                    </td>
                    <td>{KIND_LABELS[a.kind] || a.kind}</td>
                    <td className="r num">{a.threshold != null ? fmtAlertNum(a, a.threshold) : '-'}</td>
                    <td className="muted" style={{ fontSize: 'var(--text-xs)' }}>{a.note || '-'}</td>
                    <td>
                      {a.triggeredAt ? (
                        <span className="pat-pill pat-bear">Triggered{a.lastValue != null ? ` (${fmtAlertNum(a, a.lastValue)})` : ''}</span>
                      ) : a.active ? (
                        <span className="pat-pill pat-bull">Watching</span>
                      ) : (
                        <span className="pat-pill pat-neut">Paused</span>
                      )}
                    </td>
                    <td className="r" style={{ whiteSpace: 'nowrap' }}>
                      <button type="button" className="btn btn-ghost" style={{ padding: '3px 7px', fontSize: '0.7rem' }} disabled={rowBusy} onClick={() => handleToggle(a)}>
                        {a.active ? 'Pause' : 'Resume'}
                      </button>
                      <button type="button" className="btn btn-ghost" style={{ padding: 4 }} disabled={rowBusy} onClick={() => handleDelete(a.id)} aria-label={`Delete alert for ${a.sym}`}>
                        <Trash2 size={13} />
                      </button>
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <TrailingStopsPanel
          holdings={portfolio?.holdings || []}
          usCurrency={usCurrency}
          fxRate={fxRate}
          refreshKey={evalEpoch}
          onSelectStock={onSelectStock}
          onToast={onToast}
        />
      </div>
    </section>
  );
}
