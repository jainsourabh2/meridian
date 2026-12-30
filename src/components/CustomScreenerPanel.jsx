import React, { useEffect, useRef, useState } from 'react';
import { Bell, Check, Filter, Loader2, Play, Plus, Save, Trash2 } from 'lucide-react';
import CompanyHoverCard from './CompanyHoverCard';
import { apiDelete, apiGet, apiPost } from '../utils/api';
import { fmtPct, fmtPrice, fmtUsd, isUsHolding, resolveUsdPrice, signalClass } from '../utils/format';
import { formatStoredFund } from '../utils/indicatorFundamentals';
import { safePositiveFx } from '../utils/planningMath';
import { optNum } from '../utils/safePrimitives';
import {
  SCREENER_FIELDS as FIELDS,
  SCREENER_OPS as OPS,
  SCREENER_PRESETS as PRESETS,
  SCREENER_SORT_FIELDS as SORT_FIELDS,
} from '../data/screenerPresets';
import { useMountedRef } from '../hooks/useMountedRef';
import { useBusyKeys } from '../hooks/useBusyKeys';
import LoadErrorBanner from './LoadErrorBanner';

export default function CustomScreenerPanel({
  usCurrency = 'USD',
  fxRate = 86,
  onSelectIndexStock,
  onAddWatchlist,
  onToast,
}) {
  const [universe, setUniverse] = useState('ALL');
  const [rules, setRules] = useState(PRESETS[0].rules);
  const [expression, setExpression] = useState('');
  const [sortBy, setSortBy] = useState('score');
  const [running, setRunning] = useState(false);
  const [runError, setRunError] = useState('');
  const [result, setResult] = useState(null);
  const [savedScreens, setSavedScreens] = useState([]);
  const [savedError, setSavedError] = useState('');
  const [loadingSaved, setLoadingSaved] = useState(true);
  const [savedRetrySeq, setSavedRetrySeq] = useState(0);
  const [saveName, setSaveName] = useState('');
  const [alertEnabled, setAlertEnabled] = useState(true);
  const [saving, setSaving] = useState(false);
  const [addedSyms, setAddedSyms] = useState(() => new Set());
  const { isBusy: isWatchBusy, runBusy: runWatchBusy } = useBusyKeys();
  const mountedRef = useMountedRef();
  const reqIdRef = useRef(0);

  useEffect(() => {
    let alive = true;
    setLoadingSaved(true);
    setSavedError('');
    apiGet('/api/analytics/saved-views?kind=custom_screen', savedRetrySeq > 0 ? { fresh: true } : undefined).then((r) => {
      if (!alive) return;
      if (r?.ok) setSavedScreens(r.views || []);
      else if (!r?.aborted) setSavedError(r?.error || 'Could not load saved screens.');
      setLoadingSaved(false);
    });
    return () => { alive = false; };
  }, [savedRetrySeq]);

  const sanitizeRulesForApi = (rawRules) => {
    const out = [];
    for (const r of Array.isArray(rawRules) ? rawRules : []) {
      if (!r || !r.field || !r.op) continue;
      if (r.value === '' || r.value === null || r.value === undefined) return { error: `Enter a numeric threshold for ${r.field}` };
      const num = Number(r.value);
      if (!Number.isFinite(num)) return { error: `Invalid numeric threshold for ${r.field}` };
      out.push({ field: r.field, op: r.op, value: num });
    }
    return { rules: out };
  };

  const runScreen = async ({ notify = false, customRules = null, customUni = null, customExpr = null, customSortBy = null, screenName = '' } = {}) => {
    const parsed = sanitizeRulesForApi(customRules != null ? customRules : rules);
    if (parsed.error) {
      onToast?.(parsed.error);
      return;
    }
    const reqId = ++reqIdRef.current;
    const activeSort = customSortBy || sortBy;
    setRunning(true);
    setRunError('');
    try {
      const r = await apiPost('/api/indices/screener', {
        universe: customUni || universe,
        rules: parsed.rules,
        expression: customExpr != null ? customExpr : expression,
        sortBy: activeSort,
        sortDir: ['pe', 'pb', 'peg', 'peToRoe', 'rsi', 'stochRsi', 'debtEq', 'hv20'].includes(activeSort) ? 'asc' : 'desc',
        limit: 100,
        notify,
        name: screenName || saveName || 'Custom Screen',
      });
      if (!mountedRef.current || reqId !== reqIdRef.current) return;
      if (r?.ok) {
        setResult(r);
        setAddedSyms((prev) => (prev.size ? new Set() : prev));
        if (notify) {
          const deliv = Array.isArray(r.delivered) ? r.delivered : [];
          const status = r.notifyStatus || (
            !(r.matchedCount > 0)
              ? 'no_matches'
              : deliv.length === 0
                ? 'no_channels'
                : deliv.some((msg) => /:\s*sent$/i.test(String(msg)))
                  ? 'sent'
                  : 'failed'
          );
          if (status === 'no_matches') {
            onToast?.('Screen evaluated: 0 matching stocks — no alert sent');
          } else if (status === 'no_channels') {
            onToast?.('Screen evaluated — configure Telegram or Webhook in Profile to deliver alerts');
          } else if (status === 'sent') {
            onToast?.(`Screen alert sent (${deliv.join(', ')})`);
          } else {
            onToast?.(`Screen alert delivery failed (${deliv.join(', ') || 'check channel settings'})`);
          }
        }
      } else if (!r?.aborted) {
        const msg = r?.error || 'Screener failed';
        setRunError(msg);
        onToast?.(msg);
      }
    } finally {
      if (mountedRef.current && reqId === reqIdRef.current) setRunning(false);
    }
  };

  useEffect(() => {
    runScreen({ customRules: PRESETS[0].rules, customUni: 'ALL', customExpr: '', customSortBy: 'score' });
  }, []);

  const addRule = () => setRules((prev) => [...prev, { field: 'rsi', op: '<=', value: 50 }]);
  const updateRule = (idx, patch) => setRules((prev) => prev.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
  const removeRule = (idx) => setRules((prev) => prev.filter((_, i) => i !== idx));

  const handleSaveScreen = async (e) => {
    e.preventDefault();
    const nm = saveName.trim();
    if (!nm || saving) return;
    const parsed = sanitizeRulesForApi(rules);
    if (parsed.error) {
      onToast?.(parsed.error);
      return;
    }
    setSaving(true);
    try {
      const r = await apiPost('/api/analytics/saved-views', {
        kind: 'custom_screen',
        name: nm,
        config: { universe, rules: parsed.rules, expression, sortBy, alertEnabled },
      });
      if (!mountedRef.current) return;
      if (r?.ok) {
        setSavedScreens(r.views || []);
        setSavedError('');
        setSaveName('');
        onToast?.(`Saved custom screen "${nm}"${alertEnabled ? ' (auto-alerts enabled)' : ''}`);
      } else if (!r?.aborted) {
        onToast?.(r?.error || 'Could not save screen');
      }
    } finally {
      if (mountedRef.current) setSaving(false);
    }
  };

  const handleDeleteScreen = async (id) => {
    if (saving) return;
    setSaving(true);
    try {
      const r = await apiDelete(`/api/analytics/saved-views?id=${encodeURIComponent(id)}&kind=custom_screen`);
      if (!mountedRef.current) return;
      if (r?.ok) {
        setSavedScreens(r.views || []);
        setSavedError('');
      } else if (!r?.aborted) {
        onToast?.(r?.error || 'Could not delete saved screen');
      }
    } finally {
      if (mountedRef.current) setSaving(false);
    }
  };

  const loadSaved = (v) => {
    const c = v.config || {};
    const nextUni = c.universe || 'ALL';
    const nextRules = Array.isArray(c.rules) ? c.rules : [];
    const nextExpr = c.expression || '';
    const nextSort = c.sortBy || 'score';
    setUniverse(nextUni);
    setRules(nextRules);
    setExpression(nextExpr);
    setSortBy(nextSort);
    runScreen({ customUni: nextUni, customRules: nextRules, customExpr: nextExpr, customSortBy: nextSort, screenName: v.name });
  };

  const safeFx = safePositiveFx(fxRate, 86);
  const fmtPx = (st) => {
    if (isUsHolding(st) && usCurrency === 'USD') {
      return fmtUsd(resolveUsdPrice(st.ltpUsd, st.ltp, safeFx));
    }
    return fmtPrice(st.ltp);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Preset pills */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
        <span className="muted" style={{ fontSize: 'var(--text-xs)' }}><Filter size={12} style={{ verticalAlign: -2 }} /> Presets:</span>
        {PRESETS.map((pr) => (
          <button
            key={pr.name}
            type="button"
            className="btn"
            style={{ padding: '4px 9px', fontSize: '0.73rem' }}
            onClick={() => {
              setUniverse(pr.universe);
              setRules(pr.rules);
              setExpression('');
              runScreen({ customUni: pr.universe, customRules: pr.rules, customExpr: '' });
            }}
          >
            {pr.name}
          </button>
        ))}
      </div>

      {/* Rule builder */}
      <div style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <label style={{ fontSize: 'var(--text-xs)', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <span className="muted">Universe:</span>
              <select className="select" value={universe} onChange={(e) => setUniverse(e.target.value)} style={{ height: 30, minHeight: 30 }}>
                <option value="ALL">All 1,018 (India + US)</option>
                <option value="NIFTY500">India: Nifty 500</option>
                <option value="NIFTY100">India: Nifty 100</option>
                <option value="NIFTY50">India: Nifty 50</option>
                <option value="US">US: S&amp;P 500 + Nasdaq 100</option>
                <option value="SP500">US: S&amp;P 500</option>
                <option value="NASDAQ100">US: Nasdaq 100</option>
              </select>
            </label>
            <label style={{ fontSize: 'var(--text-xs)', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <span className="muted">Sort by:</span>
              <select className="select" value={sortBy} onChange={(e) => setSortBy(e.target.value)} style={{ height: 30, minHeight: 30 }}>
                {SORT_FIELDS.map(([k, lbl]) => <option key={k} value={k}>{lbl}</option>)}
              </select>
            </label>
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button type="button" className="btn" onClick={addRule} disabled={rules.length >= 12}><Plus size={13} /> Add rule</button>
            <button type="button" className="btn btn-primary" onClick={() => runScreen()} disabled={running}>
              {running ? <Loader2 size={13} className="spin" /> : <Play size={13} />} Run screen
            </button>
            <button type="button" className="btn" onClick={() => runScreen({ notify: true })} disabled={running} title="Run screen and push matches to Telegram / Webhook">
              <Bell size={13} /> Push alert
            </button>
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {rules.map((r, i) => (
            <div key={i} className="screener-rule-row">
              <select className="select" aria-label={`Rule ${i + 1} metric`} value={r.field} onChange={(e) => updateRule(i, { field: e.target.value })} style={{ height: 32, minHeight: 32 }}>
                {FIELDS.map(([k, lbl]) => <option key={k} value={k}>{lbl}</option>)}
              </select>
              <select className="select" aria-label={`Rule ${i + 1} operator`} value={r.op} onChange={(e) => updateRule(i, { op: e.target.value })} style={{ height: 32, minHeight: 32 }}>
                {OPS.map((op) => <option key={op} value={op}>{op}</option>)}
              </select>
              <input className="input num" aria-label={`Rule ${i + 1} threshold`} type="number" step="any" value={r.value} onChange={(e) => updateRule(i, { value: e.target.value })} style={{ height: 32 }} />
              <button type="button" className="btn btn-ghost" style={{ padding: 4 }} onClick={() => removeRule(i)} aria-label="Remove rule"><Trash2 size={13} /></button>
            </div>
          ))}
        </div>

        <div>
          <input
            className="input"
            aria-label="Optional screener expression filter"
            placeholder="Optional expression filter (e.g. ROE > 18 AND PE < 25 AND RSI < 45 AND ABOVE_SMA200 == 1)"
            value={expression}
            onChange={(e) => setExpression(e.target.value)}
            style={{ width: '100%', fontFamily: 'var(--font-mono)', fontSize: '0.78rem' }}
          />
        </div>

        <form onSubmit={handleSaveScreen} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', borderTop: '1px solid var(--border)', paddingTop: 10 }}>
          <input className="input" aria-label="Save screen name" placeholder="Save screen name (e.g. Q3 Breakout List)" value={saveName} onChange={(e) => setSaveName(e.target.value)} style={{ flex: '1 1 200px' }} />
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 'var(--text-xs)' }}>
            <input type="checkbox" checked={alertEnabled} onChange={(e) => setAlertEnabled(e.target.checked)} />
            Auto-notify via Scheduler
          </label>
          <button type="submit" className="btn" disabled={saving || !saveName.trim()}><Save size={13} /> Save screen</button>
        </form>

        <LoadErrorBanner error={savedError} onRetry={() => setSavedRetrySeq((n) => n + 1)} retrying={loadingSaved} />

        {savedScreens.length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {savedScreens.map((v) => (
              <span key={v.id} className="pill-tag" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '4px 8px', border: '1px solid var(--border)', borderRadius: 20, fontSize: '0.74rem' }}>
                <button type="button" className="btn-link" style={{ background: 'none', border: 0, cursor: 'pointer', color: 'inherit', fontWeight: 600 }} onClick={() => loadSaved(v)}>
                  {v.config?.alertEnabled ? '🔔 ' : ''}{v.name}
                </button>
                <button type="button" style={{ background: 'none', border: 0, cursor: 'pointer', color: 'var(--ink-muted)', padding: 0 }} disabled={saving} onClick={() => handleDeleteScreen(v.id)} aria-label="Delete saved screen">×</button>
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Results table */}
      <LoadErrorBanner error={runError} onRetry={() => runScreen()} retrying={running} />
      {result && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 'var(--text-xs)' }}>
            <span><strong>{result.matchedCount}</strong> match{result.matchedCount === 1 ? '' : 'es'} scanned across <strong>{result.totalScanned}</strong> stocks</span>
            <span className="muted">Showing top {(result.items || []).length}</span>
          </div>
          {result.items.length === 0 ? (
            <div className="empty-state">No stocks matched all active conditions. Try relaxing one threshold.</div>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Stock</th>
                    <th>Sector</th>
                    <th className="r">Price</th>
                    <th className="r">Day %</th>
                    <th className="r">P/E</th>
                    <th className="r">ROE</th>
                    <th className="r">RSI</th>
                    <th className="r">1Y %</th>
                    <th className="r">Score</th>
                    <th>Signal</th>
                    <th className="r">Watch</th>
                  </tr>
                </thead>
                <tbody>
                  {result.items.map((st) => {
                    const rowKey = `${st.market || (isUsHolding(st) ? 'US' : 'IN')}:${st.sym}`;
                    const watched = st.inWatchlist || addedSyms.has(rowKey);
                    return (
                      <tr key={rowKey} className="clickable" onClick={() => onSelectIndexStock?.(st)}>
                        <td>
                          <CompanyHoverCard stock={st}>
                            <button
                              type="button"
                              className="sym-link-btn"
                              onClick={(e) => { e.stopPropagation(); onSelectIndexStock?.(st); }}
                            >
                              {st.sym}
                            </button>
                          </CompanyHoverCard>
                          {isUsHolding(st) && <span className="mkt-tag mkt-tag-us" style={{ marginLeft: 4, fontSize: '0.56rem' }}>US</span>}
                          {st.inPortfolio && <span className="pat-pill pat-bull" style={{ marginLeft: 4, fontSize: '0.58rem' }}>Held</span>}
                          <div className="muted" style={{ fontSize: '0.68rem', maxWidth: 180, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            <CompanyHoverCard stock={st}>{st.name}</CompanyHoverCard>
                          </div>
                        </td>
                        <td className="muted" style={{ fontSize: 'var(--text-xs)' }}>{st.sector}</td>
                        <td className="r num">{fmtPx(st)}</td>
                        <td className={`r num ${optNum(st.dayPct) == null ? 'muted' : optNum(st.dayPct) >= 0 ? 'pos' : 'neg'}`}>{fmtPct(st.dayPct, true)}</td>
                        <td className="r num">{formatStoredFund('pe', st)}</td>
                        <td className="r num">{formatStoredFund('roe', st)}</td>
                        {(() => {
                          const rsiVal = optNum(st.tech?.rsi);
                          return (
                            <td className={`r num ${rsiVal != null && rsiVal < 35 ? 'neg' : rsiVal != null && rsiVal >= 60 ? 'pos' : ''}`}>
                              {rsiVal != null ? Math.round(rsiVal) : '-'}
                            </td>
                          );
                        })()}
                        <td className={`r num ${optNum(st.tech?.ret1Y) == null ? 'muted' : optNum(st.tech?.ret1Y) >= 0 ? 'pos' : 'neg'}`}>{st.tech?.ret1Y != null ? fmtPct(st.tech.ret1Y, true, 1) : '-'}</td>
                        <td className="r num"><strong>{st.score ?? '-'}</strong></td>
                        <td><span className={`sig-pill ${signalClass(st.signal)}`}>{st.signal || 'Hold'}</span></td>
                        <td className="r" onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            className="btn btn-ghost"
                            style={{ padding: '3px 7px', fontSize: '0.7rem' }}
                            disabled={watched || isWatchBusy(rowKey)}
                            aria-label={watched ? `${st.sym} already in watchlist` : `Add ${st.sym} to watchlist`}
                            title={watched ? 'Already in watchlist' : `Add ${st.sym} to watchlist`}
                            onClick={() => {
                              if (!onAddWatchlist) return;
                              runWatchBusy(rowKey, async () => {
                                const ok = await onAddWatchlist([st.sym], st.exch || (isUsHolding(st) ? 'NASDAQ' : 'NSE'), st.tech?.s1 || null, 'Added from Custom Screener', { [st.sym]: st });
                                if (mountedRef.current && ok !== false) setAddedSyms((prev) => new Set(prev).add(rowKey));
                              });
                            }}
                          >
                            {watched ? <Check size={12} /> : <Plus size={12} />}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
