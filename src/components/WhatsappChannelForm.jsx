import React, { useEffect, useState } from 'react';
import { MessageCircle, Send, Trash2 } from 'lucide-react';
import { apiPost, apiPut } from '../utils/api';
import { useMountedRef } from '../hooks/useMountedRef';

const PROVIDER_META = {
  meta: {
    label: 'Meta WhatsApp Cloud API (Official)',
    secretLabel: 'Meta permanent / system access token',
    hint: 'Official Meta Business Cloud API (graph.facebook.com). Paste your Phone Number ID and WhatsApp access token from Meta Developers.',
  },
  twilio: {
    label: 'Twilio WhatsApp API',
    secretLabel: 'Twilio Auth Token',
    hint: 'Uses Twilio WhatsApp Sandbox or approved sender (api.twilio.com). Enter Account SID, Twilio sender (+14155238886), and Auth Token.',
  },
};

export default function WhatsappChannelForm({ channels, onChannelsUpdated, onToast, compact = false, disabled = false }) {
  const initialProvider = PROVIDER_META[channels?.whatsappProvider] ? channels.whatsappProvider : 'meta';
  const [provider, setProvider] = useState(initialProvider);
  const [phone, setPhone] = useState(channels?.whatsappPhone || '');
  const [phoneId, setPhoneId] = useState(channels?.whatsappPhoneId || '');
  const [accountSid, setAccountSid] = useState(channels?.whatsappAccountSid || '');
  const [fromPhone, setFromPhone] = useState(channels?.whatsappFrom || '');
  const [secret, setSecret] = useState('');
  const [busy, setBusy] = useState(false);
  const mountedRef = useMountedRef();

  useEffect(() => {
    if (!channels) return;
    setProvider(PROVIDER_META[channels.whatsappProvider] ? channels.whatsappProvider : 'meta');
    setPhone(channels.whatsappPhone || '');
    setPhoneId(channels.whatsappPhoneId || '');
    setAccountSid(channels.whatsappAccountSid || '');
    setFromPhone(channels.whatsappFrom || '');
    setSecret('');
  }, [
    channels?.whatsappProvider,
    channels?.whatsappPhone,
    channels?.whatsappPhoneId,
    channels?.whatsappAccountSid,
    channels?.whatsappFrom,
    channels?.hasWhatsappSecret,
  ]);

  const meta = PROVIDER_META[provider] || PROVIDER_META.meta;
  const hasSavedSecret = Boolean(channels?.hasWhatsappSecret && channels?.whatsappProvider === provider);
  const isConfigured = Boolean(channels?.whatsappConfigured);

  const handleSave = async (e) => {
    e.preventDefault();
    if (busy || disabled) return;
    setBusy(true);
    try {
      const r = await apiPut('/api/wealth/channels', {
        whatsappProvider: provider,
        whatsappPhone: phone,
        whatsappPhoneId: provider === 'meta' ? phoneId : '',
        whatsappAccountSid: provider === 'twilio' ? accountSid : '',
        whatsappFrom: provider === 'twilio' ? fromPhone : '',
        whatsappSecret: secret || undefined,
      });
      if (!mountedRef.current) return;
      if (r.ok && r.channels) {
        setSecret('');
        onChannelsUpdated?.(r.channels);
        onToast?.('Saved WhatsApp alert settings');
      } else if (!r?.aborted) {
        onToast?.(r?.error || 'Could not save WhatsApp settings');
      }
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const handleSend = async (mode) => {
    if (busy) return;
    setBusy(true);
    try {
      const r = await apiPost('/api/wealth/channels/send', { mode, channel: 'whatsapp' });
      if (!mountedRef.current) return;
      if (r.ok) onToast?.((r.results || []).join(' · ') || 'WhatsApp alert sent');
      else if (!r?.aborted) onToast?.(r?.error || 'WhatsApp delivery failed');
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const handleClear = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const r = await apiPut('/api/wealth/channels', { clearWhatsapp: true });
      if (!mountedRef.current) return;
      if (r.ok && r.channels) {
        setPhone('');
        setPhoneId('');
        setAccountSid('');
        setFromPhone('');
        setSecret('');
        onChannelsUpdated?.(r.channels);
        onToast?.('Cleared WhatsApp alert credentials');
      } else if (!r?.aborted) {
        onToast?.(r?.error || 'Could not clear WhatsApp settings');
      }
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  return (
    <div style={{ border: compact ? '1px solid var(--border)' : 'none', borderRadius: compact ? 10 : 0, padding: compact ? 12 : 0, background: compact ? 'var(--surface)' : 'transparent' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>
        <div style={{ fontSize: 'var(--text-xs)', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <MessageCircle size={14} style={{ color: '#16a34a' }} />
          WhatsApp Alerts (Morning Global Cues &amp; Portfolio Digests)
        </div>
        <span className={`pat-pill ${isConfigured ? 'pat-bull' : 'pat-neut'}`}>
          {isConfigured ? `Connected · ${PROVIDER_META[channels.whatsappProvider]?.label || channels.whatsappProvider}` : 'Not configured'}
        </span>
      </div>
      <p className="muted" style={{ margin: '0 0 10px', fontSize: '0.72rem', lineHeight: 1.45 }}>
        {meta.hint} Credentials are encrypted at rest and never sent back to the browser.
      </p>
      <form onSubmit={handleSave} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(185px, 1fr))', gap: 8 }}>
        <select
          className="select"
          aria-label="WhatsApp provider"
          value={provider}
          onChange={(e) => {
            setProvider(e.target.value);
            setSecret('');
          }}
        >
          <option value="meta">Meta WhatsApp Cloud API</option>
          <option value="twilio">Twilio WhatsApp API</option>
        </select>
        <input
          className="input"
          autoComplete="off"
          aria-label="WhatsApp recipient phone number"
          placeholder="Recipient phone (e.g. +919876543210)"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
        />
        {provider === 'meta' && (
          <input
            className="input"
            autoComplete="off"
            aria-label="Meta Phone Number ID"
            placeholder="Meta Phone Number ID"
            value={phoneId}
            onChange={(e) => setPhoneId(e.target.value)}
          />
        )}
        {provider === 'twilio' && (
          <>
            <input
              className="input"
              autoComplete="off"
              aria-label="Twilio Account SID"
              placeholder="Twilio Account SID (AC...)"
              value={accountSid}
              onChange={(e) => setAccountSid(e.target.value)}
            />
            <input
              className="input"
              autoComplete="off"
              aria-label="Twilio sender phone number"
              placeholder="Twilio sender (e.g. +14155238886)"
              value={fromPhone}
              onChange={(e) => setFromPhone(e.target.value)}
            />
          </>
        )}
        <input
          className="input"
          type="password"
          autoComplete="new-password"
          aria-label={meta.secretLabel}
          placeholder={hasSavedSecret ? `${meta.secretLabel} (saved, enter to replace)` : meta.secretLabel}
          value={secret}
          onChange={(e) => setSecret(e.target.value)}
        />
        <div style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          <button type="submit" className="btn btn-primary" disabled={busy || disabled}>
            Save WhatsApp
          </button>
          <button type="button" className="btn" disabled={busy || !isConfigured} onClick={() => handleSend('test')}>
            <Send size={12} /> Test
          </button>
          <button type="button" className="btn" disabled={busy || !isConfigured} onClick={() => handleSend('global_cues')}>
            Send Global Cues
          </button>
          {isConfigured && (
            <button type="button" className="btn btn-ghost" disabled={busy} onClick={handleClear} title="Clear saved WhatsApp credentials">
              <Trash2 size={12} /> Clear
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
