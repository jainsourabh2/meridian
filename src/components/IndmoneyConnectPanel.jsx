import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  KeyRound,
  Loader2,
  LogOut,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { apiGet, apiPost } from '../utils/api';
import { fmtDateTime } from '../utils/format';
import { useMountedRef } from '../hooks/useMountedRef';

export default function IndmoneyConnectPanel({ onDataSynced, onToast }) {
  const [status, setStatus] = useState(null);
  const [ticker, setTicker] = useState(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [loading, setLoading] = useState(true);
  const [tokenInput, setTokenInput] = useState('');
  const [busy, setBusy] = useState('');
  const [errMsg, setErrMsg] = useState('');
  const [okMsg, setOkMsg] = useState('');
  const mountedRef = useMountedRef();
  const reqIdRef = useRef(0);

  const loadStatus = useCallback(async () => {
    const reqId = ++reqIdRef.current;
    setLoading(true);
    setErrMsg('');
    try {
      const r = await apiGet('/api/indmoney/status', { fresh: true });
      if (!mountedRef.current || reqId !== reqIdRef.current) return;
      if (r?.ok) {
        setStatus(r.indmoney || null);
        setTicker(r.ticker || null);
        setIsAdmin(Boolean(r.isAdmin));
      } else if (!r?.aborted) {
        setErrMsg(r?.error || 'Could not load INDmoney API status.');
      }
    } catch {
      if (mountedRef.current && reqId === reqIdRef.current) setErrMsg('Could not load INDmoney API status.');
    } finally {
      if (mountedRef.current && reqId === reqIdRef.current) setLoading(false);
    }
  }, [mountedRef]);

  useEffect(() => {
    loadStatus();
    return () => { reqIdRef.current += 1; };
  }, [loadStatus]);

  const handleActivateToken = async (e) => {
    e.preventDefault();
    if (busy || !tokenInput.trim()) return;
    setErrMsg('');
    setOkMsg('');
    const reqId = ++reqIdRef.current;
    setBusy('session');
    try {
      const r = await apiPost('/api/indmoney/session', { accessToken: tokenInput.trim() });
      if (!mountedRef.current || reqId !== reqIdRef.current) return;
      if (!r?.ok) {
        if (!r?.aborted) setErrMsg(r?.error || 'Could not activate INDmoney API token.');
      } else {
        setStatus(r.indmoney || null);
        setTokenInput('');
        setOkMsg('INDmoney Direct API session activated (real-time NSE/BSE quotes enabled).');
        onToast?.('INDmoney Direct API activated (real-time quotes ready)');
        await Promise.resolve(onDataSynced?.()).catch(() => {});
      }
    } finally {
      if (mountedRef.current) setBusy('');
    }
  };

  const handleSyncHoldings = async () => {
    if (busy) return;
    setErrMsg('');
    setOkMsg('');
    const reqId = ++reqIdRef.current;
    setBusy('sync');
    try {
      const r = await apiPost('/api/indmoney/sync-holdings', {});
      if (!mountedRef.current || reqId !== reqIdRef.current) return;
      if (!r?.ok) {
        if (!r?.aborted) setErrMsg(r?.error || 'Could not sync INDmoney holdings.');
      } else {
        if (r.indmoney) setStatus(r.indmoney);
        const msg = r.note || `Synced ${r.importedCount ?? 0} holdings from INDmoney API.`;
        setOkMsg(msg);
        onToast?.(msg);
        await Promise.resolve(onDataSynced?.()).catch(() => {});
      }
    } finally {
      if (mountedRef.current) setBusy('');
    }
  };

  const handleDisconnect = async () => {
    if (busy) return;
    setErrMsg('');
    setOkMsg('');
    const reqId = ++reqIdRef.current;
    setBusy('disconnect');
    try {
      const r = await apiPost('/api/indmoney/disconnect', {});
      if (!mountedRef.current || reqId !== reqIdRef.current) return;
      if (!r?.ok) {
        if (!r?.aborted) setErrMsg(r?.error || 'Could not disconnect INDmoney API.');
      } else {
        setStatus(r.indmoney || null);
        setOkMsg('INDmoney Direct API token cleared.');
        onToast?.('INDmoney Direct API disconnected');
      }
    } finally {
      if (mountedRef.current) setBusy('');
    }
  };

  if (loading && !status) {
    return (
      <div className="connect-method-card" style={{ marginTop: 12 }}>
        <div className="muted" style={{ fontSize: 'var(--text-xs)' }}>Loading INDmoney Direct API status...</div>
      </div>
    );
  }

  return (
    <div className="connect-method-card" style={{ marginTop: 12 }}>
      <div className="connect-method-head">
        <div>
          <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <KeyRound size={15} /> INDstocks / INDmoney Direct API (Real-Time NSE/BSE Quotes)
          </strong>
          <div className="muted" style={{ fontSize: 'var(--text-xs)', marginTop: 2 }}>
            Read-only REST + WebSocket integration via <code>api.indstocks.com</code> &amp; <code>wss://ws-prices.indstocks.com</code>. Powers real-time NSE/BSE streaming, live quotes, and Demat holdings sync. Tokens expire daily at 07:00 IST.
          </div>
        </div>
        {status?.sessionActive ? (
          <span className="pill pos" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <CheckCircle2 size={12} /> Active
          </span>
        ) : (
          <span className="pill muted">
            {status?.expired ? 'Token Expired' : 'Not Connected'}
          </span>
        )}
      </div>

      {status?.sessionActive && (
        <div className="muted num" style={{ fontSize: 'var(--text-xs)', marginTop: 8, display: 'flex', flexWrap: 'wrap', gap: '4px 12px' }}>
          {status.userName && <span>Account: <strong>{status.userName}</strong></span>}
          {status.clientId && <span>Client ID: {status.clientId}</span>}
          {status.ucc && <span>UCC: {status.ucc}</span>}
          {status.expiresAt && <span>Valid until: {fmtDateTime(status.expiresAt)}</span>}
          <span>
            WebSocket:{' '}
            <strong>
              {ticker?.connected
                ? `Live (${ticker.subscribedCount || 0} instruments)`
                : 'Ready (toggle WS in header)'}
            </strong>
          </span>
        </div>
      )}

      {errMsg && <div className="neg" role="alert" style={{ fontSize: 'var(--text-xs)', marginTop: 8 }}>{errMsg}</div>}
      {okMsg && <div className="pos" style={{ fontSize: 'var(--text-xs)', marginTop: 8 }}>{okMsg}</div>}

      {isAdmin ? (
        <form onSubmit={handleActivateToken} style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <input
              type="password"
              className="input"
              placeholder="Paste INDstocks daily access token (JWT)"
              aria-label="INDstocks daily access token"
              value={tokenInput}
              onChange={(e) => setTokenInput(e.target.value)}
              disabled={Boolean(busy)}
              autoComplete="off"
              style={{ flex: '1 1 240px', fontSize: 'var(--text-xs)' }}
            />
            <button
              type="submit"
              className="btn btn-primary btn-sm"
              disabled={Boolean(busy) || !tokenInput.trim()}
            >
              {busy === 'session' ? <Loader2 size={13} className="spin" /> : <ShieldCheck size={13} />}
              {status?.sessionActive ? 'Update Token' : 'Activate Token'}
            </button>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            {status?.sessionActive && (
              <>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={Boolean(busy)}
                  onClick={handleSyncHoldings}
                >
                  {busy === 'sync' ? <Loader2 size={13} className="spin" /> : <RefreshCw size={13} />}
                  Sync INDstocks Holdings
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={Boolean(busy)}
                  onClick={handleDisconnect}
                >
                  <LogOut size={13} /> Clear Token
                </button>
              </>
            )}
            <a
              href={status?.dashboardUrl || 'https://indstocks.com/app/api-trading/access-tokens'}
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-ghost btn-sm"
            >
              <ExternalLink size={12} /> Get Daily Token
            </a>
          </div>
        </form>
      ) : (
        <div className="muted" style={{ fontSize: 'var(--text-xs)', marginTop: 8 }}>
          Admin access is required to configure the global INDmoney API token.
        </div>
      )}
    </div>
  );
}
