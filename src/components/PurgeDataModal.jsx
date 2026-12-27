import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Check, Copy, Database, Loader2, RefreshCw, Trash2, X } from 'lucide-react';
import { apiGet } from '../utils/api';
import { useEscapeKey } from '../hooks/useEscapeKey';
import { useTransientFlag } from '../hooks/useTransientFlag';

const MCP_BROKERS = [
  { id: 'zerodha', label: 'Zerodha Kite' },
  { id: 'indmoney', label: 'INDmoney (India & US)' },
  { id: 'groww', label: 'Groww' },
  { id: 'upstox', label: 'Upstox' },
  { id: 'dhan', label: 'Dhan' },
  { id: 'angelone', label: 'Angel One (local MCP)' },
  { id: 'icicidirect', label: 'ICICI Direct (local MCP)' },
];

export default function PurgeDataModal({ isAdmin = false, onPurge, onClose }) {
  const [stats, setStats] = useState(null);
  const [loading, setLoading] = useState(true);
  const [clearCache, setClearCache] = useState(Boolean(isAdmin));
  const [clearCorporateActions, setClearCorporateActions] = useState(Boolean(isAdmin));
  const [clearWatchlist, setClearWatchlist] = useState(false);
  const [clearState, setClearState] = useState(false);
  const [selectedBrokers, setSelectedBrokers] = useState([]);
  const [confirmed, setConfirmed] = useState(false);
  const [busyMode, setBusyMode] = useState(null); // 'repull' | 'purge' | null
  const [error, setError] = useState('');
  const [manualPrompt, setManualPrompt] = useState('');
  const [copied, flashCopied] = useTransientFlag(1800);
  const mountedRef = useRef(true);
  const backdropMouseDownRef = useRef(false);

  useEscapeKey(onClose, !busyMode, { trapWhenDisabled: true });

  useEffect(() => {
    mountedRef.current = true;
    let active = true;
    apiGet('/api/data/stats', { fresh: true })
      .then((data) => {
        if (!active || data?.aborted) return;
        if (!data?.ok) {
          setError(data?.error || 'Could not load database stats');
          return;
        }
        setStats(data);
        const linkedMcp = (data.brokers || [])
          .filter((b) => b.connected && b.method === 'mcp')
          .map((b) => b.id);
        setSelectedBrokers(linkedMcp);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      mountedRef.current = false;
    };
  }, []);

  const toggleBroker = (id) => {
    setSelectedBrokers((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const runAction = async (repull) => {
    if (busyMode) return;
    setError('');
    setBusyMode(repull ? 'repull' : 'purge');
    try {
      const res = await onPurge({
        repull,
        brokers: selectedBrokers,
        clearCache,
        clearCorporateActions,
        clearWatchlist,
        clearState,
      });
      if (!mountedRef.current) return;
      if (!res?.ok) {
        if (!res?.aborted) setError(res?.error || 'Purge failed.');
        return;
      }
      if (repull && !res.repull?.triggered && res.repull?.prompt) {
        setManualPrompt(res.repull.prompt);
        return;
      }
      onClose();
    } catch (err) {
      if (mountedRef.current) setError(err.message || 'Purge failed.');
    } finally {
      if (mountedRef.current) setBusyMode(null);
    }
  };

  const copyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(manualPrompt);
      flashCopied();
    } catch {
      // ignore
    }
  };

  const connectedBrokerMap = {};
  for (const b of stats?.brokers || []) connectedBrokerMap[b.id] = b;

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Purge and repull fetched data"
      onMouseDown={(e) => {
        backdropMouseDownRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (backdropMouseDownRef.current && e.target === e.currentTarget && !busyMode) onClose();
        backdropMouseDownRef.current = false;
      }}
    >
      <div className="purge-modal">
        <div className="purge-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span className="purge-icon" aria-hidden="true">
              <Database size={18} />
            </span>
            <div>
              <h2>Purge &amp; repull data</h2>
              <p className="muted" style={{ fontSize: 'var(--text-xs)', margin: 0 }}>
                Clear locally fetched SQLite records (<code>data/meridian.db</code>) and optionally re-sync fresh from your brokers.
              </p>
            </div>
          </div>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={Boolean(busyMode)} aria-label="Close">
            <X size={18} />
          </button>
        </div>

        <div className="purge-body">
          {loading ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '18px 0' }} className="muted">
              <Loader2 size={16} className="spin" /> Loading current database counts...
            </div>
          ) : manualPrompt ? (
            <div>
              <div className="notice info" style={{ marginBottom: 12 }}>
                Data purged. Antigravity auto-fetch is unavailable in this server process, so copy the prompt below and run it in Antigravity chat to repull everything.
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <strong style={{ fontSize: 'var(--text-sm)' }}>Repull prompt</strong>
                <button type="button" className="btn btn-ghost" onClick={copyPrompt}>
                  {copied ? <Check size={14} /> : <Copy size={14} />}
                  {copied ? 'Copied' : 'Copy'}
                </button>
              </div>
              <pre className="connect-prompt" style={{ maxHeight: 260 }}>{manualPrompt}</pre>
              <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 14 }}>
                <button type="button" className="btn btn-primary" onClick={onClose}>Done</button>
              </div>
            </div>
          ) : (
            <>
              {stats && (
                <div className="purge-stats num">
                  <div>
                    <span className="muted">Holdings</span>
                    <strong>{stats.holdings}</strong>
                  </div>
                  <div>
                    <span className="muted">Chart series</span>
                    <strong>{stats.charts}</strong>
                  </div>
                  <div>
                    <span className="muted">Cached analyses</span>
                    <strong>{stats.enrichmentCache != null ? stats.enrichmentCache : '—'}</strong>
                  </div>
                  <div>
                    <span className="muted">Corp. actions</span>
                    <strong>{stats.corporateActions}</strong>
                  </div>
                  <div>
                    <span className="muted">Watchlist</span>
                    <strong>{stats.watchlist}</strong>
                  </div>
                </div>
              )}

              <div className="purge-section">
                <div className="purge-section-title">What will be purged</div>
                <p className="muted" style={{ fontSize: 'var(--text-xs)', margin: '0 0 8px' }}>
                  Always cleared: merged holdings, per-broker holding snapshots, 1-year chart series, and live price timestamps.
                </p>
                <div className="purge-checks">
                  {isAdmin && (
                    <>
                      <label className="check-label">
                        <input type="checkbox" checked={clearCache} onChange={(e) => setClearCache(e.target.checked)} />
                        <span>
                          Cached fundamentals &amp; technicals ({stats?.enrichmentCache ?? 0})
                          <span className="muted"> — uncheck to keep analyses and re-apply them on repull</span>
                        </span>
                      </label>
                      <label className="check-label">
                        <input type="checkbox" checked={clearCorporateActions} onChange={(e) => setClearCorporateActions(e.target.checked)} />
                        <span>Upcoming corporate actions ({stats?.corporateActions ?? 0})</span>
                      </label>
                    </>
                  )}
                  <label className="check-label">
                    <input type="checkbox" checked={clearWatchlist} onChange={(e) => setClearWatchlist(e.target.checked)} />
                    <span>Watchlist items ({stats?.watchlist ?? 0})</span>
                  </label>
                  <label className="check-label">
                    <input type="checkbox" checked={clearState} onChange={(e) => setClearState(e.target.checked)} />
                    <span>Custom stop-losses, notes &amp; action queue</span>
                  </label>
                </div>
              </div>

              {isAdmin && (
                <div className="purge-section">
                  <div className="purge-section-title">Brokers to repull via MCP</div>
                  <div className="purge-broker-grid">
                    {MCP_BROKERS.map((b) => {
                      const info = connectedBrokerMap[b.id];
                      const checked = selectedBrokers.includes(b.id);
                      return (
                        <label key={b.id} className={`purge-broker-chip ${checked ? 'active' : ''}`}>
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleBroker(b.id)}
                          />
                          <span>{b.label}</span>
                          {info?.connected && (
                            <span className="muted num" style={{ fontSize: '0.68rem' }}>
                              ({info.holdingsCount})
                            </span>
                          )}
                        </label>
                      );
                    })}
                  </div>
                  <p className="muted" style={{ fontSize: 'var(--text-xs)', margin: '6px 0 0' }}>
                    Tip: only check the brokers you want merged (for example, pick Zerodha Kite alone if you want to skip CDSL-mirrored stocks from INDmoney).
                  </p>
                </div>
              )}

              <div className="notice" style={{ fontSize: 'var(--text-xs)' }}>
                <strong>Kept safe:</strong> your Google sign-in session, the static NSE/BSE instrument directory (for autocomplete), and any unchecked items above.
              </div>

              <label className="check-label purge-confirm">
                <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
                <span>
                  <AlertTriangle size={13} style={{ verticalAlign: '-2px', marginRight: 4 }} />
                  I understand this deletes the selected local records from <code>meridian.db</code>.
                </span>
              </label>

              {error && <div className="notice neg" role="alert" style={{ marginTop: 10 }}>{error}</div>}
            </>
          )}
        </div>

        {!loading && !manualPrompt && (
          <div className="purge-foot">
            <button type="button" className="btn btn-ghost" onClick={onClose} disabled={Boolean(busyMode)}>
              Cancel
            </button>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-danger"
                disabled={!confirmed || Boolean(busyMode)}
                onClick={() => runAction(false)}
              >
                {busyMode === 'purge' ? <Loader2 size={14} className="spin" /> : <Trash2 size={14} />}
                {isAdmin ? 'Purge only' : 'Purge my data'}
              </button>
              {isAdmin && (
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={!confirmed || Boolean(busyMode) || (selectedBrokers.length === 0 && !clearCorporateActions)}
                  onClick={() => runAction(true)}
                >
                  {busyMode === 'repull' ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />}
                  Purge &amp; repull
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
