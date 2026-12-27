import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Loader2 } from 'lucide-react';
import BrandMark from './BrandMark';
import GuidebookTrigger from './GuidebookTrigger';

function GoogleLogo() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M17.64 9.205c0-.639-.057-1.252-.164-1.841H9v3.481h4.844a4.14 4.14 0 0 1-1.796 2.716v2.259h2.908c1.702-1.567 2.684-3.875 2.684-6.615z"
      />
      <path
        fill="#34A853"
        d="M9 18c2.43 0 4.467-.806 5.956-2.18l-2.908-2.259c-.806.54-1.837.86-3.048.86-2.344 0-4.328-1.584-5.036-3.711H.957v2.332A8.997 8.997 0 0 0 9 18z"
      />
      <path
        fill="#FBBC05"
        d="M3.964 10.71A5.41 5.41 0 0 1 3.682 9c0-.593.102-1.17.282-1.71V4.958H.957A8.996 8.996 0 0 0 0 9c0 1.452.348 2.827.957 4.042l3.007-2.332z"
      />
      <path
        fill="#EA4335"
        d="M9 3.58c1.321 0 2.508.454 3.44 1.345l2.582-2.58C13.463.891 11.426 0 9 0A8.997 8.997 0 0 0 .957 4.958L3.964 7.29C4.672 5.163 6.656 3.58 9 3.58z"
      />
    </svg>
  );
}

function GitHubLogo() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.58.11.79-.25.79-.56 0-.28-.01-1.02-.02-2-3.2.69-3.87-1.54-3.87-1.54-.52-1.33-1.28-1.68-1.28-1.68-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.76 2.7 1.25 3.36.96.1-.75.4-1.25.73-1.54-2.55-.29-5.24-1.28-5.24-5.69 0-1.26.45-2.29 1.19-3.09-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.17 1.18a11.02 11.02 0 0 1 5.77 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.8 1.19 1.83 1.19 3.09 0 4.42-2.69 5.39-5.26 5.68.41.36.78 1.06.78 2.13 0 1.54-.01 2.78-.01 3.16 0 .31.21.67.8.56A11.51 11.51 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5z" />
    </svg>
  );
}

function LinkedInLogo() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="#0A66C2" aria-hidden="true">
      <path d="M20.45 20.45h-3.55v-5.57c0-1.33-.03-3.04-1.85-3.04-1.85 0-2.14 1.45-2.14 2.94v5.67H9.36V9h3.41v1.56h.05c.48-.9 1.64-1.85 3.37-1.85 3.6 0 4.26 2.37 4.26 5.46v6.28zM5.34 7.43a2.06 2.06 0 1 1 0-4.12 2.06 2.06 0 0 1 0 4.12zM7.12 20.45H3.56V9h3.56v11.45zM22.22 0H1.77C.79 0 0 .77 0 1.72v20.56C0 23.23.79 24 1.77 24h20.45c.98 0 1.78-.77 1.78-1.72V1.72C24 .77 23.2 0 22.22 0z" />
    </svg>
  );
}

export default function LoginPage({ providers, authError, onBack, onSignedIn }) {
  const [busy, setBusy] = useState(false);
  const [localError, setLocalError] = useState('');
  const btnSlotRef = useRef(null);

  const googleEnabled = Boolean(providers?.google?.enabled && providers?.google?.clientId);
  const githubEnabled = Boolean(providers?.github?.enabled);
  const linkedinEnabled = Boolean(providers?.linkedin?.enabled);

  useEffect(() => {
    if (!googleEnabled) return undefined;
    let cancelled = false;
    const clientId = providers.google.clientId;

    const initGsi = () => {
      if (cancelled || !window.google?.accounts?.id || !btnSlotRef.current) return;
      window.google.accounts.id.initialize({
        client_id: clientId,
        callback: async (response) => {
          if (cancelled) return;
          if (!response?.credential) {
            setLocalError('Google sign-in did not return a credential.');
            return;
          }
          setBusy(true);
          setLocalError('');
          try {
            const r = await fetch('/api/auth/google', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ credential: response.credential }),
            });
            const data = await r.json().catch(() => ({}));
            if (cancelled) return;
            if (!r.ok || !data.ok) {
              setLocalError(data.error || `Could not verify Google sign-in (HTTP ${r.status}).`);
              return;
            }
            onSignedIn(data.user, Boolean(data.isAdmin));
          } catch {
            if (!cancelled) setLocalError('Network error while verifying Google sign-in.');
          } finally {
            if (!cancelled) setBusy(false);
          }
        },
      });
      const slotWidth = Math.min(400, Math.max(240, btnSlotRef.current.clientWidth || 376));
      btnSlotRef.current.innerHTML = '';
      window.google.accounts.id.renderButton(btnSlotRef.current, {
        type: 'standard',
        theme: 'outline',
        size: 'large',
        text: 'continue_with',
        shape: 'rectangular',
        width: slotWidth,
      });
    };

    if (window.google?.accounts?.id) {
      initGsi();
    } else {
      let script = document.querySelector('script[src="https://accounts.google.com/gsi/client"]');
      if (!script) {
        script = document.createElement('script');
        script.src = 'https://accounts.google.com/gsi/client';
        script.async = true;
        script.defer = true;
        document.head.appendChild(script);
      }
      script.addEventListener('load', initGsi);
      return () => {
        cancelled = true;
        script.removeEventListener('load', initGsi);
      };
    }
    return () => {
      cancelled = true;
    };
  }, [googleEnabled, providers?.google?.clientId, onSignedIn]);

  const displayError = localError || authError;

  return (
    <main className="auth-shell">
      <div className="auth-card auth-card-clean">
        <div className="auth-brand" style={{ marginBottom: 20, justifyContent: 'space-between', alignItems: 'center' }}>
          <BrandMark size={26} />
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <GuidebookTrigger
              tab="landing"
              title="Guidebook: How to get started with Meridian & benefits"
              ariaLabel="Open Meridian Guidebook"
            />
            {onBack && (
              <button
                type="button"
                className="btn btn-ghost"
                onClick={onBack}
                style={{ fontSize: 'var(--text-xs)', padding: '4px 8px' }}
              >
                <ArrowLeft size={13} /> Back
              </button>
            )}
          </div>
        </div>

        <h1 className="auth-title">Log in to Meridian</h1>
        <p className="auth-subtitle">
          Continue with your account below. Your workspace is set up automatically on first sign-in.
        </p>

        {displayError && (
          <div className="auth-alert auth-alert-error" role="alert">
            {displayError}
          </div>
        )}

        {busy && (
          <div className="btn-social btn-social-centered" aria-busy="true">
            <Loader2 size={16} className="spin" />
            <span>Signing you in...</span>
          </div>
        )}
        <div className="social-stack" style={busy ? { display: 'none' } : undefined}>
          {googleEnabled ? (
            <div ref={btnSlotRef} className="gsi-slot" />
          ) : (
            <button
              type="button"
              className="btn-social btn-social-centered"
              onClick={() =>
                setLocalError('Google sign-in is not enabled on this server yet.')
              }
            >
              <GoogleLogo />
              <span>Continue with Google</span>
            </button>
          )}

          {githubEnabled ? (
            <a href="/auth/github" className="btn-social btn-social-centered">
                <GitHubLogo />
                <span>Continue with GitHub</span>
              </a>
            ) : (
              <button
                type="button"
                className="btn-social btn-social-centered"
                onClick={() =>
                  setLocalError('GitHub sign-in is not enabled on this server yet.')
                }
              >
                <GitHubLogo />
                <span>Continue with GitHub</span>
              </button>
            )}

            {linkedinEnabled ? (
              <a href="/auth/linkedin" className="btn-social btn-social-centered">
                <LinkedInLogo />
                <span>Continue with LinkedIn</span>
              </a>
            ) : (
              <button
                type="button"
                className="btn-social btn-social-centered"
                onClick={() =>
                  setLocalError('LinkedIn sign-in is not enabled on this server yet.')
                }
              >
                <LinkedInLogo />
                <span>Continue with LinkedIn</span>
              </button>
            )}
          </div>
      </div>
    </main>
  );
}
