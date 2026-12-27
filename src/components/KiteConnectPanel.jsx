import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  KeyRound,
  Loader2,
  LogOut,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { apiGet, apiPost } from '../utils/api';
import { useMountedRef } from '../hooks/useMountedRef';
import { useTransientFlag } from '../hooks/useTransientFlag';

export default function KiteConnectPanel({ onDataSynced, onToast }) {
  const [status, setStatus] = useState(null);
  const [ticker, setTicker] = useState(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [loading, setLoading] = useState(true);
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [apiSecretInput, setApiSecretInput] = useState('');
  const [tokenInput, setTokenInput] = useState('');
  const [showCreds, setShowCreds] = useState(false);
  const [busy, setBusy] = useState('');
  const [errMsg, setErrMsg] = useState('');
  const [okMsg, setOkMsg] = useState('');
  const [copiedUrl, flashCopiedUrl] = useTransientFlag(1800);
  const mountedRef = useMountedRef();
  const reqIdRef = useRef(0);

  const loadStatus = useCallback(async () => {
    const reqId = ++reqIdRef.current;
    setLoading(true);
    setErrMsg('');
    try {
      const r = await apiGet('/api/kite/status', { fresh: true });
      if (!mountedRef.current || reqId !== reqIdRef.current) return;
      if (r?.ok) {
        setStatus(r.kite || null);
        setTicker(r.ticker || null);
        setIsAdmin(Boolean(r.isAdmin));
        if (r.kite && !r.kite.hasSecret) setShowCreds(true);
      } else if (!r?.aborted) {
        setErrMsg(r?.error || 'Could not load Kite Connect status.');
      }
    } catch {
      if (mountedRef.current && reqId === reqIdRef.current) setErrMsg('Could not load Kite Connect status.');
    } finally {
      if (mountedRef.current && reqId === reqIdRef.current) setLoading(false);
    }
  }, [mountedRef]);

  useEffect(() => {
    loadStatus();
    return () => { reqIdRef.current += 1; };
  }, [loadStatus]);

  const handleSaveCreds = async (e) => {
    e.preventDefault();
    if (busy) return;
    setErrMsg('');
    setOkMsg('');
    const payload = {};
    if (apiKeyInput.trim()) payload.apiKey = apiKeyInput.trim();
    if (apiSecretInput.trim()) payload.apiSecret = apiSecretInput.trim();
    if (!Object.keys(payload).length) {
      setErrMsg('Enter your Kite API secret (or a new API key) to save.');
      return;
    }
    const reqId = ++reqIdRef.current;
    setBusy('save');
    try {
      const r = await apiPost('/api/kite/config', payload);
      if (!mountedRef.current || reqId !== reqIdRef.current) return;
      if (!r?.ok) {
        if (!r?.aborted) setErrMsg(r?.error || 'Could not save Kite Connect credentials.');
      } else {
        setStatus(r.kite || null);
        setApiKeyInput('');
        setApiSecretInput('');
        if (r.kite?.hasSecret) setShowCreds(false);
        setOkMsg('Kite Connect credentials encrypted and saved. Sign in with Kite to activate today\'s session.');
      }
    } finally {
      if (mountedRef.current) setBusy('');
    }
  };

  const handleExchangeToken = async (e) => {
    e.preventDefault();
    if (busy || !tokenInput.trim()) return;
    setErrMsg('');
    setOkMsg('');
    const reqId = ++reqIdRef.current;
    setBusy('session');
    try {
      const r = await apiPost('/api/kite/session', { requestToken: tokenInput.trim() });
      if (!mountedRef.current || reqId !== reqIdRef.current) return;
      if (!r?.ok) {
        if (!r?.aborted) setErrMsg(r?.error || 'Could not activate Kite Connect session.');
      } else {
        setStatus(r.kite || null);
        setTokenInput('');
        setOkMsg('Zerodha Kite Connect session is active until 06:00 IST tomorrow.');
        onToast?.('Zerodha Kite Connect session activated (official NSE live & 5m feeds ready)');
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
      const r = await apiPost('/api/kite/sync-holdings', {});
      if (!mountedRef.current || reqId !== reqIdRef.current) return;
      if (!r?.ok) {
        if (r?.aborted) return;
        if (r?.kite) {
          setStatus(r.kite);
          if (r.kite.sessionActive === false) {
            await Promise.resolve(onDataSynced?.()).catch(() => {});
          }
        }
        if (mountedRef.current && reqId === reqIdRef.current) setErrMsg(r?.error || 'Could not sync holdings via Kite Connect.');
      } else {
        if (r?.kite) setStatus(r.kite);
        setOkMsg(`Synced ${r.importedCount ?? r.holdingsCount ?? 0} Zerodha holdings directly via Kite Connect API.`);
        onToast?.(`Synced Zerodha holdings via Kite Connect (${r.holdingsCount ?? 0} total holdings)`);
        await Promise.resolve(onDataSynced?.()).catch(() => {});
      }
    } finally {
      if (mountedRef.current) setBusy('');
    }
  };

  const handleEndSession = async () => {
    if (busy) return;
    setErrMsg('');
    setOkMsg('');
    const reqId = ++reqIdRef.current;
    setBusy('disconnect');
    try {
      const r = await apiPost('/api/kite/disconnect', {});
      if (!mountedRef.current || reqId !== reqIdRef.current) return;
      if (r?.ok) {
        setStatus(r.kite || null);
        setTicker(r.ticker || null);
        await Promise.resolve(onDataSynced?.()).catch(() => {});
        if (mountedRef.current && reqId === reqIdRef.current) {
          setOkMsg('Ended today\'s Kite Connect session. Meridian will fall back to NSE/Yahoo feeds until you sign in again.');
        }
      } else if (!r?.aborted) {
        setErrMsg(r?.error || 'Could not end Kite Connect session.');
      }
    } finally {
      if (mountedRef.current) setBusy('');
    }
  };

  const copyRedirectUrl = async () => {
    if (!status?.redirectUrl) return;
    try {
      await navigator.clipboard.writeText(status.redirectUrl);
      if (mountedRef.current) flashCopiedUrl();
    } catch {
      // Clipboard denied
    }
  };

  if (loading) {
    return (
      <div className="auth-setup-box" style={{ marginTop: 14 }}>
        <div className="muted" style={{ fontSize: 'var(--text-xs)', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <Loader2 size={13} className="spin" /> Checking Zerodha Kite Connect API status...
        </div>
      </div>
    );
  }

  if (!status && errMsg) {
    return (
      <div className="auth-setup-box" style={{ marginTop: 14 }}>
        <div className="auth-alert auth-alert-error" role="alert" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
          <span>{errMsg}</span>
          <button type="button" className="btn btn-sm" onClick={loadStatus}>Retry</button>
        </div>
      </div>
    );
  }
  if (!status) return null;

  if (!isAdmin) {
    return (
      <div className="auth-setup-box" style={{ marginTop: 14 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
          <strong style={{ fontSize: 'var(--text-xs)', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <KeyRound size={13} /> Kite Connect Direct API
          </strong>
          <span className={`guidebook-count-pill ${status?.sessionActive ? 'pos' : ''}`}>
            {status?.sessionActive ? 'Active (NSE Live + 5m)' : 'Admin managed'}
          </span>
        </div>
      </div>
    );
  }

  const active = Boolean(status?.sessionActive);
  const configured = Boolean(status?.configured);
  const hasSecret = Boolean(status?.hasSecret);

  return (
    <div className="auth-setup-box" style={{ marginTop: 14 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
        <div style={{ display: 'inline-flex', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
          <KeyRound size={14} style={{ color: active ? 'var(--profit)' : 'var(--accent)' }} />
          <h2 style={{ margin: 0, fontSize: 'var(--text-sm)' }}>Zerodha Kite Connect API (Official NSE Live &amp; 5m)</h2>
        </div>
        <div style={{ display: 'inline-flex', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
          <span
            className="guidebook-count-pill"
            style={active ? { background: 'var(--profit-soft)', color: 'var(--profit)' } : undefined}
          >
            {active
              ? `Active${status.userId ? ` · ${status.userId}` : ''}`
              : configured && hasSecret
              ? 'Ready · Daily login needed'
              : configured
              ? 'API key saved · Add secret'
              : 'Not configured'}
          </span>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            aria-expanded={showCreds}
            onClick={() => setShowCreds((v) => !v)}
          >
            {showCreds ? 'Hide keys' : 'Edit keys'}
          </button>
        </div>
      </div>

      <p className="muted" style={{ fontSize: 'var(--text-xs)', margin: '0 0 10px', lineHeight: 1.5 }}>
        Uses your Kite Connect subscription for official NSE/BSE live OHLC quotes, 5-minute Nifty 50 intraday candles,
        and direct holdings sync.
        {configured && status?.apiKeyMasked && (
          <> API Key: <code className="num">{status.apiKeyMasked}</code> ({status.apiKeySource === 'env' ? '.env' : 'saved'}).</>
        )}
        {' '}API secret and daily access token are encrypted at rest (AES-256-GCM).
      </p>

      {errMsg && (
        <div className="auth-alert auth-alert-error" role="alert" style={{ marginBottom: 8 }}>
          {errMsg}
        </div>
      )}
      {okMsg && (
        <div className="auth-alert auth-alert-ok" role="status" style={{ marginBottom: 8 }}>
          {okMsg}
        </div>
      )}

      {showCreds && (
        <form onSubmit={handleSaveCreds} style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 10 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(180px, 100%), 1fr))', gap: 8 }}>
            <label className="auth-field" style={{ margin: 0 }}>
              <span>Kite API Key {configured ? '(saved — leave blank to keep)' : ''}</span>
              <input
                type="text"
                className="input num"
                placeholder={status?.apiKeyMasked || 'Paste your Kite Connect API key'}
                value={apiKeyInput}
                onChange={(e) => setApiKeyInput(e.target.value)}
                autoComplete="off"
              />
            </label>
            <label className="auth-field" style={{ margin: 0 }}>
              <span>Kite API Secret {hasSecret ? '(saved — leave blank to keep)' : '(required)'}</span>
              <input
                type="password"
                className="input num"
                placeholder={hasSecret ? '••••••••••••' : 'Paste API secret from developers.kite.trade'}
                value={apiSecretInput}
                onChange={(e) => setApiSecretInput(e.target.value)}
                autoComplete="new-password"
              />
            </label>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <button type="submit" className="btn btn-sm btn-primary" disabled={Boolean(busy)}>
              {busy === 'save' ? <Loader2 size={13} className="spin" /> : <ShieldCheck size={13} />}
              Save Kite credentials
            </button>
            {status?.redirectUrl && (
              <span className="muted" style={{ fontSize: 'var(--text-xs)', display: 'inline-flex', alignItems: 'center', flexWrap: 'wrap', gap: 4, maxWidth: '100%' }}>
                Redirect URL: <code style={{ wordBreak: 'break-all' }}>{status.redirectUrl}</code>
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  onClick={copyRedirectUrl}
                  title="Copy Redirect URL for developers.kite.trade"
                  aria-label="Copy Kite redirect URL"
                  style={{ padding: '2px 5px' }}
                >
                  {copiedUrl ? <Check size={12} /> : <Copy size={12} />}
                </button>
              </span>
            )}
          </div>
        </form>
      )}

      {active ? (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={handleSyncHoldings}
              disabled={Boolean(busy)}
            >
              {busy === 'sync' ? <Loader2 size={13} className="spin" /> : <RefreshCw size={13} />}
              Sync holdings via Kite API
            </button>
            <span className="muted" style={{ fontSize: 'var(--text-xs)', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <CheckCircle2 size={13} style={{ color: 'var(--profit)' }} />
              {status.expiresHint || 'Active for today'}
              {ticker?.connected
                ? ` · WebSocket Live (${ticker.subscribedCount} instruments)`
                : ' · WebSocket ready (toggle WS: Live in toolbar)'}
            </span>
          </div>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={handleEndSession}
            disabled={Boolean(busy)}
          >
            <LogOut size={12} /> End session
          </button>
        </div>
      ) : configured && hasSecret ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <a href="/auth/kite/login" className="btn btn-sm btn-primary">
              Login with Zerodha Kite <ExternalLink size={13} />
            </a>
            <span className="muted" style={{ fontSize: 'var(--text-xs)' }}>
              Set Redirect URL in <strong>developers.kite.trade</strong> to <code style={{ wordBreak: 'break-all' }}>{status?.redirectUrl}</code>, or paste the callback URL / <code>request_token</code> below:
            </span>
          </div>
          <form onSubmit={handleExchangeToken} style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <input
              type="text"
              className="input num"
              style={{ flex: 1, minWidth: 'min(220px, 100%)' }}
              aria-label="Zerodha Kite request token or redirect URL"
              placeholder="Paste request_token or full redirect URL (?request_token=...)"
              value={tokenInput}
              onChange={(e) => setTokenInput(e.target.value)}
              autoComplete="off"
            />
            <button type="submit" className="btn btn-sm" disabled={Boolean(busy) || !tokenInput.trim()}>
              {busy === 'session' ? <Loader2 size={13} className="spin" /> : <Check size={13} />}
              Activate session
            </button>
          </form>
        </div>
      ) : null}
    </div>
  );
}
