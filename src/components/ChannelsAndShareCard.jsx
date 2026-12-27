import React, { useEffect, useRef, useState } from 'react';
import { Cloud, Copy, Link2, Send, Share2, Trash2 } from 'lucide-react';
import { apiDelete, apiGet, apiPost, apiPut } from '../utils/api';
import { safeHttpsUrl } from '../utils/format';
import { useBusyKeys } from '../hooks/useBusyKeys';
import WhatsappChannelForm from './WhatsappChannelForm';
import LoadErrorBanner from './LoadErrorBanner';

export default function ChannelsAndShareCard({ onToast }) {
  const [ch, setCh] = useState({
    telegramBotToken: '',
    hasTelegramToken: false,
    telegramChatId: '',
    webhookUrl: '',
    hasWebhookUrl: false,
    webhookHost: '',
    whatsappProvider: '',
    whatsappPhone: '',
    whatsappPhoneId: '',
    whatsappAccountSid: '',
    whatsappFrom: '',
    hasWhatsappSecret: false,
    whatsappConfigured: false,
  });
  const [shares, setShares] = useState([]);
  const [shareTitle, setShareTitle] = useState('My Meridian Portfolio');
  const [ttlDays, setTtlDays] = useState(7);
  const [cloudUrl, setCloudUrl] = useState('');
  const [cloudPass, setCloudPass] = useState('');
  const [busy, setBusy] = useState(false);
  const [channelsLoaded, setChannelsLoaded] = useState(false);
  const [channelsError, setChannelsError] = useState('');
  const [sharesError, setSharesError] = useState('');
  const [loading, setLoading] = useState(true);
  const [retrySeq, setRetrySeq] = useState(0);
  const { isBusy: isShareBusy, runBusy: runShareBusy } = useBusyKeys();
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    let alive = true;
    setLoading(true);
    setChannelsError('');
    setSharesError('');
    const opts = retrySeq > 0 ? { fresh: true } : undefined;
    Promise.all([apiGet('/api/wealth/channels', opts), apiGet('/api/wealth/shares', opts)]).then(([rc, rs]) => {
      if (!alive) return;
      if (rc?.ok && rc.channels) {
        setCh((prev) => ({ ...prev, ...rc.channels, telegramBotToken: '', webhookUrl: '' }));
        setChannelsLoaded(true);
      } else if (!rc?.aborted) {
        setChannelsError(rc?.error || 'Could not load saved notification channels.');
      }
      if (rs?.ok) setShares(rs.shares || []);
      else if (!rs?.aborted) setSharesError(rs?.error || 'Could not load share links.');
      setLoading(false);
    });
    return () => { alive = false; mountedRef.current = false; };
  }, [retrySeq]);

  const saveChannels = async (e) => {
    e.preventDefault();
    if (busy || !channelsLoaded) return;
    setBusy(true);
    try {
      const r = await apiPut('/api/wealth/channels', {
        telegramBotToken: ch.telegramBotToken,
        telegramChatId: ch.telegramChatId,
        webhookUrl: ch.webhookUrl,
      });
      if (!mountedRef.current) return;
      if (r.ok) {
        setCh((prev) => ({ ...prev, ...r.channels, telegramBotToken: '', webhookUrl: '' }));
        setChannelsError('');
        onToast?.('Saved notification channels');
      } else if (!r?.aborted) {
        onToast?.(r?.error || 'Could not save channels');
      }
    } finally { if (mountedRef.current) setBusy(false); }
  };

  const sendChannel = async (mode) => {
    if (busy) return;
    setBusy(true);
    try {
      const r = await apiPost('/api/wealth/channels/send', { mode });
      if (!mountedRef.current) return;
      if (r.ok) onToast?.((r.results || []).join(' · '));
      else if (!r?.aborted) onToast?.(r?.error || 'Delivery failed');
    } finally { if (mountedRef.current) setBusy(false); }
  };

  const createShare = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const r = await apiPost('/api/wealth/shares', { title: shareTitle, ttlDays });
      if (!mountedRef.current) return;
      if (r.ok) {
        setShares(r.shares || []);
        setSharesError('');
        const link = `${window.location.origin}/share/${r.token}`;
        let copied = false;
        if (navigator.clipboard?.writeText) {
          try {
            await navigator.clipboard.writeText(link);
            copied = true;
          } catch {}
        }
        if (mountedRef.current) {
          onToast?.(copied ? 'Created & copied redacted share link' : 'Created redacted share link (clipboard copy blocked)');
        }
      } else if (!r?.aborted) {
        onToast?.(r?.error || 'Could not create share link');
      }
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const revokeShare = (token) => runShareBusy(token, async () => {
    const r = await apiDelete(`/api/wealth/shares?token=${encodeURIComponent(token)}`);
    if (!mountedRef.current) return;
    if (r.ok) { setShares(r.shares || []); setSharesError(''); }
    else if (!r?.aborted) onToast?.(r?.error || 'Could not revoke share link');
  });

  const pushCloudSync = async () => {
    if (busy) return;
    const safeUrl = safeHttpsUrl(cloudUrl);
    let blockedHost = !safeUrl;
    if (safeUrl) {
      try {
        const u = new URL(safeUrl);
        const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
        blockedHost = Boolean(u.username || u.password)
          || (u.port && u.port !== '443')
          || u.origin === window.location.origin
          || !h.includes('.')
          || h.includes(':')
          || /^\d+(?:\.\d+){0,3}$/.test(h)
          || h === 'localhost'
          || h === 'ip6-localhost'
          || h.endsWith('.localhost')
          || h.endsWith('.local')
          || h.endsWith('.internal')
          || h.endsWith('.arpa');
      } catch { blockedHost = true; }
    }
    if (blockedHost || cloudPass.length < 8) {
      onToast?.('Provide a valid external HTTPS presigned upload URL and 8+ char passphrase');
      return;
    }
    setBusy(true);
    try {
      const r = await apiPost('/api/backup/export', { passphrase: cloudPass });
      if (!mountedRef.current) return;
      if (!r?.ok) { if (!r?.aborted) onToast?.(r?.error || 'Could not encrypt backup'); return; }
      const up = await fetch(safeUrl, {
        method: 'PUT',
        mode: 'cors',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(r.backup),
      });
      if (!mountedRef.current) return;
      if (up.ok) {
        setCloudPass('');
        onToast?.('Uploaded encrypted backup to cloud URL');
      } else {
        onToast?.(`Cloud upload returned HTTP ${up.status}`);
      }
    } catch {
      if (mountedRef.current) onToast?.('Cloud upload failed (check CORS & presigned URL)');
    } finally { if (mountedRef.current) setBusy(false); }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, marginTop: 14 }}>
      {/* External Alert Channels */}
      <div style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 14, display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div>
          <h3 style={{ margin: '0 0 4px', fontSize: 'var(--text-sm)', display: 'flex', alignItems: 'center', gap: 6 }}>
            <Send size={14} /> External alert delivery (WhatsApp, Telegram &amp; webhook)
          </h3>
          <p className="muted" style={{ margin: '0 0 10px', fontSize: 'var(--text-xs)' }}>
            Send morning Global Cues, price alerts, or daily brief summaries to WhatsApp, Telegram, or any public HTTPS webhook (private/local IPs are blocked).
          </p>
          <LoadErrorBanner error={channelsError} onRetry={() => setRetrySeq((n) => n + 1)} retrying={loading} style={{ marginBottom: 10 }} />
          <form onSubmit={saveChannels} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 8 }}>
            <input className="input" type="password" autoComplete="new-password" aria-label="Telegram bot token" placeholder={ch.hasTelegramToken ? 'Telegram token (saved, enter to replace)' : 'Telegram bot token'} value={ch.telegramBotToken} onChange={(e) => setCh((c) => ({ ...c, telegramBotToken: e.target.value }))} />
            <input className="input" autoComplete="off" aria-label="Telegram chat ID" placeholder="Telegram chat ID" value={ch.telegramChatId} onChange={(e) => setCh((c) => ({ ...c, telegramChatId: e.target.value }))} />
            <input className="input" type="password" autoComplete="new-password" aria-label="Webhook HTTPS URL" placeholder={ch.hasWebhookUrl ? `Webhook saved (${ch.webhookHost || 'HTTPS'}, enter to replace)` : 'https:// webhook URL (optional)'} value={ch.webhookUrl} onChange={(e) => setCh((c) => ({ ...c, webhookUrl: e.target.value }))} />
            <div style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap' }}>
              <button type="submit" className="btn btn-primary" disabled={busy || !channelsLoaded}>Save</button>
              <button type="button" className="btn" disabled={busy} onClick={() => sendChannel('test')}>Test</button>
              <button type="button" className="btn" disabled={busy} onClick={() => sendChannel('brief')}>Send brief</button>
              {ch.hasTelegramToken && (
                <button
                  type="button"
                  className="btn btn-ghost"
                  disabled={busy}
                  title="Remove saved Telegram bot token and chat ID"
                  onClick={async () => {
                    if (busy) return;
                    setBusy(true);
                    try {
                      const r = await apiPut('/api/wealth/channels', { clearTelegramToken: true, telegramChatId: '' });
                      if (!mountedRef.current) return;
                      if (r.ok) {
                        setCh((prev) => ({ ...prev, ...r.channels, telegramBotToken: '', webhookUrl: '' }));
                        setChannelsError('');
                        onToast?.('Removed saved Telegram credentials');
                      } else if (!r?.aborted) {
                        onToast?.(r?.error || 'Could not remove Telegram credentials');
                      }
                    } finally { if (mountedRef.current) setBusy(false); }
                  }}
                >
                  Clear Telegram
                </button>
              )}
              {ch.hasWebhookUrl && (
                <button
                  type="button"
                  className="btn btn-ghost"
                  disabled={busy}
                  title="Remove saved webhook URL"
                  onClick={async () => {
                    if (busy) return;
                    setBusy(true);
                    try {
                      const r = await apiPut('/api/wealth/channels', { clearWebhookUrl: true });
                      if (!mountedRef.current) return;
                      if (r.ok) {
                        setCh((prev) => ({ ...prev, ...r.channels, telegramBotToken: '', webhookUrl: '' }));
                        setChannelsError('');
                        onToast?.('Removed saved webhook URL');
                      } else if (!r?.aborted) {
                        onToast?.(r?.error || 'Could not remove webhook');
                      }
                    } finally { if (mountedRef.current) setBusy(false); }
                  }}
                >
                  Clear webhook
                </button>
              )}
            </div>
          </form>
        </div>

        <div style={{ borderTop: '1px solid var(--border)', paddingTop: 12 }}>
          <WhatsappChannelForm
            channels={ch}
            disabled={!channelsLoaded}
            onChannelsUpdated={(nextCh) => { setCh((prev) => ({ ...prev, ...nextCh, telegramBotToken: '', webhookUrl: '' })); setChannelsError(''); }}
            onToast={onToast}
          />
        </div>
      </div>

      {/* Shareable Redacted Snapshot Links */}
      <div style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 14 }}>
        <h3 style={{ margin: '0 0 4px', fontSize: 'var(--text-sm)', display: 'flex', alignItems: 'center', gap: 6 }}>
          <Share2 size={14} /> Read-only redacted share links
        </h3>
        <p className="muted" style={{ margin: '0 0 10px', fontSize: 'var(--text-xs)' }}>
          Generate an expiring link showing only tickers, sectors, and % weights (zero ₹/$ rupee amounts).
        </p>
        <LoadErrorBanner error={sharesError} onRetry={() => setRetrySeq((n) => n + 1)} retrying={loading} style={{ marginBottom: 10 }} />
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
          <input className="input" aria-label="Share snapshot title" value={shareTitle} onChange={(e) => setShareTitle(e.target.value)} style={{ flex: 1, minWidth: 180 }} />
          <select className="select" aria-label="Share link expiry" value={ttlDays} onChange={(e) => setTtlDays(Number(e.target.value))}>
            <option value={1}>Expires in 1 day</option>
            <option value={7}>Expires in 7 days</option>
            <option value={30}>Expires in 30 days</option>
          </select>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={createShare}><Link2 size={14} /> Create link</button>
        </div>
        {shares.map((s) => (
          <div key={s.token} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6, padding: '6px 0', borderBottom: '1px solid var(--border)', fontSize: 'var(--text-xs)' }}>
            <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}><strong>{s.title}</strong> · <span className="muted">expires {String(s.expiresAt).slice(0, 10)}</span></span>
            <span style={{ display: 'inline-flex', gap: 4 }}>
              <button type="button" className="btn btn-ghost" style={{ padding: '2px 6px' }} aria-label={`Copy share link for ${s.title}`} title="Copy share link" onClick={async () => {
                let copied = false;
                if (navigator.clipboard?.writeText) {
                  try {
                    await navigator.clipboard.writeText(`${window.location.origin}/share/${s.token}`);
                    copied = true;
                  } catch {}
                }
                if (mountedRef.current) onToast?.(copied ? 'Copied link' : 'Could not copy link — clipboard access blocked');
              }}><Copy size={12} /></button>
              <button type="button" className="btn btn-ghost" style={{ padding: '2px 6px' }} disabled={isShareBusy(s.token)} aria-label={`Revoke share link ${s.title}`} title="Revoke" onClick={() => revokeShare(s.token)}><Trash2 size={12} /></button>
            </span>
          </div>
        ))}
      </div>

      {/* Encrypted Cloud Sync */}
      <div style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 14 }}>
        <h3 style={{ margin: '0 0 4px', fontSize: 'var(--text-sm)', display: 'flex', alignItems: 'center', gap: 6 }}>
          <Cloud size={14} /> Encrypted cloud sync (S3 / R2 presigned URL)
        </h3>
        <p className="muted" style={{ margin: '0 0 8px', fontSize: 'var(--text-xs)' }}>
          Encrypts your backup with your passphrase and uploads directly from your browser to a private HTTPS presigned PUT URL.
        </p>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <input className="input" autoComplete="off" aria-label="Cloud sync presigned PUT URL" placeholder="https:// presigned PUT URL" value={cloudUrl} onChange={(e) => setCloudUrl(e.target.value)} style={{ flex: 2, minWidth: 200 }} />
          <input className="input" type="password" autoComplete="new-password" aria-label="Cloud sync encryption passphrase" placeholder="Passphrase (8+ chars)" value={cloudPass} onChange={(e) => setCloudPass(e.target.value)} style={{ flex: 1, minWidth: 150 }} />
          <button type="button" className="btn" disabled={busy} onClick={pushCloudSync}>Upload</button>
        </div>
      </div>
    </div>
  );
}
