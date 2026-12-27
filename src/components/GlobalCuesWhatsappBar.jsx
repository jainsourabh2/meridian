import React, { useEffect, useMemo, useState } from 'react';
import { Clock, ExternalLink, Eye, Loader2, MessageCircle, Send, Settings2 } from 'lucide-react';
import { apiGet, apiPost } from '../utils/api';
import { fmtDateTime } from '../utils/format';
import { buildMorningGlobalCuesAlertText } from '../utils/globalCuesAlertText';
import { useMountedRef } from '../hooks/useMountedRef';
import WhatsappChannelForm from './WhatsappChannelForm';
import LoadErrorBanner from './LoadErrorBanner';

export default function GlobalCuesWhatsappBar({ data, onToast }) {
  const [channels, setChannels] = useState(null);
  const [channelsLoaded, setChannelsLoaded] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [loading, setLoading] = useState(true);
  const [retrySeq, setRetrySeq] = useState(0);
  const [schedCfg, setSchedCfg] = useState(null);
  const [lastRuns, setLastRuns] = useState({});
  const [showSetup, setShowSetup] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const [savingSched, setSavingSched] = useState(false);
  const [sending, setSending] = useState(false);
  const mountedRef = useMountedRef();

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setLoadError('');
    const opts = retrySeq > 0 ? { fresh: true } : undefined;
    Promise.all([apiGet('/api/wealth/channels', opts), apiGet('/api/wealth/scheduler', opts)]).then(([rc, rs]) => {
      if (!alive) return;
      const errs = [];
      if (rc?.ok && rc.channels) {
        setChannels(rc.channels);
        setChannelsLoaded(true);
      } else if (!rc?.aborted) {
        errs.push('WhatsApp channel settings');
      }
      if (rs?.ok && rs.config) {
        setSchedCfg(rs.config);
        setLastRuns(rs.lastRuns || {});
      } else if (!rs?.aborted) {
        errs.push('scheduler settings');
      }
      if (errs.length) setLoadError(`Could not load saved ${errs.join(' and ')}.`);
      setLoading(false);
    });
    return () => { alive = false; };
  }, [retrySeq]);

  const previewText = useMemo(
    () => buildMorningGlobalCuesAlertText(data, { day: data?.snapshotDay || data?.schedule?.istDate || '', slot: data?.snapshotSlot || '08:15' }),
    [data]
  );

  const isConfigured = Boolean(channels?.whatsappConfigured);
  const autoEnabled = Boolean(schedCfg?.globalCuesWhatsappEnabled);
  const morningTime = schedCfg?.globalCuesWhatsappTime || '08:15';
  const lastWaRun = lastRuns?.global_cues_whatsapp;

  const updateSchedule = async (patch) => {
    if (savingSched || !schedCfg) return;
    const prev = schedCfg;
    const next = { ...schedCfg, ...patch };
    setSchedCfg(next);
    setSavingSched(true);
    try {
      const r = await apiPost('/api/wealth/scheduler', next);
      if (!mountedRef.current) return;
      if (r?.ok) {
        setSchedCfg(r.config);
        setLastRuns(r.lastRuns || {});
        onToast?.(
          r.config.globalCuesWhatsappEnabled
            ? `Morning Global Cues WhatsApp alert scheduled at ${r.config.globalCuesWhatsappTime} IST`
            : 'Paused morning Global Cues WhatsApp alerts'
        );
      } else {
        setSchedCfg(prev);
        if (!r?.aborted) onToast?.(r?.error || 'Could not save WhatsApp schedule');
      }
    } finally {
      if (mountedRef.current) setSavingSched(false);
    }
  };

  const handleSendNow = async () => {
    if (sending) return;
    if (!isConfigured) {
      setShowSetup(true);
      onToast?.('Configure your WhatsApp provider below (or click Open in WhatsApp for instant share)');
      return;
    }
    setSending(true);
    try {
      const r = await apiPost('/api/market/global-cues/send-whatsapp', { refresh: false });
      if (!mountedRef.current) return;
      if (r?.ok) {
        onToast?.((r.results || []).join(' · ') || 'Sent Global Cues alert to WhatsApp');
        const rs = await apiGet('/api/wealth/scheduler', { fresh: true });
        if (mountedRef.current && rs?.ok) setLastRuns(rs.lastRuns || {});
      } else if (!r?.aborted) {
        if (r?.configured === false) setShowSetup(true);
        onToast?.(r?.error || 'Could not send WhatsApp alert');
      }
    } finally {
      if (mountedRef.current) setSending(false);
    }
  };

  const handleOpenWhatsAppWeb = () => {
    const cleanPhone = String(channels?.whatsappPhone || '').replace(/[^\d]/g, '');
    const target = cleanPhone
      ? `https://wa.me/${cleanPhone}?text=${encodeURIComponent(previewText)}`
      : `https://wa.me/?text=${encodeURIComponent(previewText)}`;
    window.open(target, '_blank', 'noopener,noreferrer');
  };

  return (
    <div style={{ border: '1px solid var(--border)', borderRadius: 12, padding: 14, background: 'var(--surface-subtle)', display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <MessageCircle size={15} style={{ color: '#16a34a' }} />
            <strong style={{ fontSize: 'var(--text-sm)' }}>Morning Global Cues WhatsApp Alerts</strong>
            <span className={`pat-pill ${isConfigured ? 'pat-bull' : 'pat-neut'}`}>
              {isConfigured
                ? `Connected (${channels.whatsappProvider})`
                : loading
                  ? 'Checking status…'
                  : !channelsLoaded && loadError
                    ? 'Status unavailable'
                    : 'Setup needed for auto-send'}
            </span>
            {autoEnabled && (
              <span className="pat-pill pat-bull">
                <Clock size={11} style={{ marginRight: 3 }} /> Auto {morningTime} IST
              </span>
            )}
          </div>
          <div className="muted" style={{ fontSize: 'var(--text-xs)' }}>
            Delivers the daily India pre-open score, estimated Nifty gap, key global markets, sector bias, and portfolio skew to WhatsApp every NSE trading morning.
            {lastWaRun?.at ? ` · Last sent: ${fmtDateTime(lastWaRun.at)}` : ''}
          </div>
        </div>

        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {schedCfg && (
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 'var(--text-xs)', fontWeight: 600 }}>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <input
                  type="checkbox"
                  checked={autoEnabled}
                  disabled={savingSched}
                  onChange={(e) => {
                    const wantOn = e.target.checked;
                    if (wantOn && !isConfigured) setShowSetup(true);
                    updateSchedule({ globalCuesWhatsappEnabled: wantOn });
                  }}
                />
                Auto-send
              </label>
              <input
                type="time"
                aria-label="Morning WhatsApp alert time (IST)"
                className="input num"
                value={morningTime}
                disabled={savingSched}
                onChange={(e) => {
                  if (/^([01]\d|2[0-3]):([0-5]\d)$/.test(e.target.value)) {
                    updateSchedule({ globalCuesWhatsappTime: e.target.value });
                  }
                }}
                style={{ width: 96, padding: '2px 6px', height: 28, minHeight: 28 }}
              />
              <span className="muted" style={{ fontWeight: 400 }}>IST</span>
            </div>
          )}
          <button type="button" className="btn btn-primary" disabled={sending} onClick={handleSendNow} style={{ padding: '5px 10px', fontSize: 'var(--text-xs)' }}>
            {sending ? <Loader2 size={13} className="spin" /> : <Send size={13} />}
            {sending ? 'Sending...' : 'Send alert now'}
          </button>
          <button type="button" className="btn" onClick={handleOpenWhatsAppWeb} title="Open pre-filled morning cues directly in WhatsApp Web/App (no API needed)" style={{ padding: '5px 10px', fontSize: 'var(--text-xs)' }}>
            <ExternalLink size={13} /> Open in WhatsApp
          </button>
          <button type="button" className="btn btn-ghost" aria-expanded={showPreview} onClick={() => setShowPreview((v) => !v)} style={{ padding: '5px 8px', fontSize: 'var(--text-xs)' }}>
            <Eye size={13} /> {showPreview ? 'Hide preview' : 'Preview'}
          </button>
          <button type="button" className="btn btn-ghost" aria-expanded={showSetup} onClick={() => setShowSetup((v) => !v)} style={{ padding: '5px 8px', fontSize: 'var(--text-xs)' }}>
            <Settings2 size={13} /> {showSetup ? 'Hide setup' : 'Configure'}
          </button>
        </div>
      </div>

      {showPreview && (
        <pre
          style={{
            margin: 0,
            padding: 12,
            borderRadius: 8,
            border: '1px solid var(--border)',
            background: 'var(--surface)',
            fontSize: '0.74rem',
            lineHeight: 1.5,
            whiteSpace: 'pre-wrap',
            fontFamily: 'inherit',
            color: 'var(--ink)',
          }}
        >
          {previewText}
        </pre>
      )}

      <LoadErrorBanner error={loadError} onRetry={() => setRetrySeq((n) => n + 1)} retrying={loading} />

      {showSetup && (
        <WhatsappChannelForm
          channels={channels}
          disabled={!channelsLoaded}
          onChannelsUpdated={(nextCh) => setChannels(nextCh)}
          onToast={onToast}
          compact
        />
      )}
    </div>
  );
}
