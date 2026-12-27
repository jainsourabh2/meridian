import React, { useState } from 'react';
import { ArrowLeft, Loader2, ShieldCheck } from 'lucide-react';
import BrandMark from './BrandMark';
import { useMountedRef } from '../hooks/useMountedRef';

export default function AdminLoginPage({ adminPasswordEnabled = false, onSuccess, onBack }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const mountedRef = useMountedRef();

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (busy || !username.trim() || !password) return;
    setBusy(true);
    setError('');
    try {
      const r = await fetch('/api/auth/admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: username.trim(), password }),
      });
      const data = await r.json().catch(() => ({}));
      if (!mountedRef.current) return;
      if (!r.ok || !data.ok) {
        setError(data.error || `Invalid credentials (HTTP ${r.status})`);
      } else {
        onSuccess(data);
      }
    } catch {
      if (mountedRef.current) setError('Network error while signing in.');
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  return (
    <main className="auth-shell" style={{ minHeight: '100dvh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
      <div className="modal-card" style={{ width: 'min(420px, 100%)', display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <BrandMark size={24} sub="Admin" />
          </div>
          <button type="button" className="btn btn-ghost" style={{ fontSize: 'var(--text-xs)' }} onClick={onBack}>
            <ArrowLeft size={13} /> Back to sign in
          </button>
        </div>

        <div>
          <h1 style={{ margin: 0, fontSize: '1.15rem', display: 'flex', alignItems: 'center', gap: 7 }}>
            <ShieldCheck size={18} style={{ color: 'var(--accent)' }} /> Administrator sign in
          </h1>
          <p className="muted" style={{ fontSize: '0.8rem', margin: '4px 0 0', lineHeight: 1.45 }}>
            {adminPasswordEnabled
              ? 'Sign in with your configured admin credentials, or use Google/GitHub/LinkedIn with an email listed in ADMIN_EMAILS.'
              : 'Password admin login is not configured in .env yet. Go back and sign in with an authorized Google/GitHub/LinkedIn email listed in ADMIN_EMAILS, or add ADMIN_USERNAME and ADMIN_PASSWORD to .env.'}
          </p>
        </div>

        {error && <div className="notice neg" role="alert">{error}</div>}

        {adminPasswordEnabled && (
          <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="field">
              <label htmlFor="adm-user">Admin username / email</label>
              <input
                id="adm-user"
                type="text"
                className="input"
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label htmlFor="adm-pass">Password</label>
              <input
                id="adm-pass"
                type="password"
                className="input"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </div>
            <button type="submit" className="btn btn-primary" disabled={busy} style={{ justifyContent: 'center' }}>
              {busy ? <Loader2 size={14} className="spin" /> : <ShieldCheck size={14} />}
              {busy ? 'Signing in...' : 'Sign in to Admin Console'}
            </button>
          </form>
        )}
      </div>
    </main>
  );
}
