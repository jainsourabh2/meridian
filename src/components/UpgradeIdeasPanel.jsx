import React, { useEffect, useState } from 'react';
import { ArrowRightLeft, GitCompareArrows, Sparkles } from 'lucide-react';
import { apiGet } from '../utils/api';
import { fmtInr, fmtPct, fmtPrice, signalClass } from '../utils/format';
import LoadErrorBanner from './LoadErrorBanner';

export default function UpgradeIdeasPanel({ onSelectStock, onCompareSyms, onToast }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [retrySeq, setRetrySeq] = useState(0);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setLoadError('');
    apiGet('/api/indices/upgrades', retrySeq > 0 ? { fresh: true } : undefined).then((r) => {
      if (!alive) return;
      if (r?.ok) setData(r);
      else if (!r?.aborted) {
        const msg = r?.error || 'Could not load upgrade ideas';
        setLoadError(msg);
        onToast?.(msg);
      }
      setLoading(false);
    });
    return () => { alive = false; };
  }, [onToast, retrySeq]);

  const items = data?.items || [];
  if (loading && !data) return <div className="empty-state">Scanning Nifty 500 for stronger same-sector upgrades...</div>;
  if (!items.length && loadError) return <LoadErrorBanner error={loadError} onRetry={() => setRetrySeq((n) => n + 1)} retrying={loading} />;
  if (!items.length) {
    return (
      <div className="empty-state">
        <Sparkles size={16} style={{ marginBottom: 4, opacity: 0.6 }} />
        <div>No weak / Tier-C / deep-underwater Indian holdings have higher-scored same-sector Nifty 500 switch candidates right now.</div>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <LoadErrorBanner error={loadError} onRetry={() => setRetrySeq((n) => n + 1)} retrying={loading} />
      <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
        <ArrowRightLeft size={16} />
        <strong style={{ fontSize: 'var(--text-sm)' }}>Same-Sector Nifty 500 Upgrade Ideas ({items.length})</strong>
        <span className="muted" style={{ fontSize: 'var(--text-xs)' }}>Higher-scored Buy / Strong Buy peers for Sell, Tier-C, or deep-loss holdings</span>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {items.map(({ holding, upgrades }) => (
          <div key={holding.sym} style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <button type="button" className="auth-link-btn" style={{ fontWeight: 700, fontSize: 'var(--text-sm)' }} onClick={() => onSelectStock?.(holding.sym, 'IN')}>
                  {holding.sym}
                </button>
                <span className="muted" style={{ fontSize: 'var(--text-xs)' }}>{holding.sector}</span>
                <span className={`sig-pill ${signalClass(holding.signal)}`} style={{ fontSize: '0.66rem' }}>
                  {holding.score ?? '-'} · {holding.signal}
                </span>
                <span className="neg num" style={{ fontSize: 'var(--text-xs)', fontWeight: 600 }}>
                  <span className="privacy-sensitive">{fmtInr(holding.pnl, true)}</span> ({fmtPct(holding.pnlPct)})
                </span>
                <span className="muted num" style={{ fontSize: '0.7rem' }}>
                  P/E {holding.pe} · ROE {holding.roe}
                </span>
              </div>
              {onCompareSyms && (
                <button
                  type="button"
                  className="btn"
                  style={{ padding: '3px 9px', fontSize: '0.72rem' }}
                  onClick={() => {
                    const inKey = (s) => `IN:${String(s || '').trim().toUpperCase().replace(/\.(?:IN|NS|BO)$/i, '')}`;
                    onCompareSyms([inKey(holding.sym), ...upgrades.map((u) => inKey(u.sym))]);
                  }}
                >
                  <GitCompareArrows size={13} /> Compare all
                </button>
              )}
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(220px, 100%), 1fr))', gap: 8 }}>
              {upgrades.map((u) => (
                <div
                  key={u.sym}
                  style={{ border: '1px solid var(--border)', borderRadius: 8, padding: '8px 10px', background: 'var(--surface-subtle)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                      <button type="button" className="sym-link-btn" onClick={() => onSelectStock?.(u.sym, 'IN')}>{u.sym}</button>
                      {u.inNifty50 && <span className="mkt-tag mkt-tag-in" style={{ fontSize: '0.56rem' }}>N50</span>}
                      {u.scoreDelta != null && <span className="pos num" style={{ fontSize: '0.68rem', fontWeight: 700 }}>+{u.scoreDelta} pts</span>}
                    </div>
                    <div className="muted num" style={{ fontSize: '0.68rem' }}>
                      {fmtPrice(u.ltp)} · Score {u.score} ({u.signal}) · P/E {u.pe} · ROE {u.roe}
                    </div>
                  </div>
                  {onCompareSyms && (
                    <button
                      type="button"
                      className="btn btn-ghost"
                      style={{ padding: '3px 7px', fontSize: '0.68rem', flexShrink: 0 }}
                      onClick={() => {
                        const inKey = (s) => `IN:${String(s || '').trim().toUpperCase().replace(/\.(?:IN|NS|BO)$/i, '')}`;
                        onCompareSyms([inKey(holding.sym), inKey(u.sym)]);
                      }}
                      title={`Compare ${holding.sym} vs ${u.sym}`}
                    >
                      vs
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
