import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { fmtDateTime, safeHttpsUrl } from '../utils/format';
import IndicatorCustomizer from './IndicatorCustomizer';
import ScoringProfileBar from './ScoringProfileBar';
import ProfilePreferencesCards from './ProfilePreferencesCards';
import { ALL_INDICATOR_IDS, sanitizeHiddenIndicators } from '../utils/indicatorCatalog';
import {
  Check,
  Database,
  Link2,
  LogOut,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';

import { DEFAULT_SETTINGS } from '../utils/portfolioScope';
export { DEFAULT_SETTINGS };

const BackupAndPdfCard = lazy(() => import('./BackupAndPdfCard'));
const ChannelsAndShareCard = lazy(() => import('./ChannelsAndShareCard'));
const SchedulerCard = lazy(() => import('./SchedulerCard'));

export default function ProfileTab({
  isAdmin = false,
  user,
  brokers,
  holdingsCount,
  settings,
  onSaveProfile,
  onOpenBrokers,
  onOpenPurge,
  portfolio,
  onDataRestored,
  onFxUpdated,
  indicatorsRefreshing = false,
  onToast,
  onReplayOnboarding,
  onLogout,
}) {
  const [section, setSection] = useState('general'); // 'general' | 'channels' | 'backup' | 'scheduler'
  const [nameInput, setNameInput] = useState(user?.name || '');
  const [savingName, setSavingName] = useState(false);
  const [nameSaved, setNameSaved] = useState(false);
  const [restoreEpoch, setRestoreEpoch] = useState(0);
  const savedTimerRef = useRef(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    setNameInput(user?.name || '');
  }, [user?.name]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearTimeout(savedTimerRef.current);
    };
  }, []);

  const s = { ...DEFAULT_SETTINGS, ...(settings || {}) };
  const cleanHidden = sanitizeHiddenIndicators(s.hiddenIndicators);
  const initials = (user?.name || user?.email || 'U')
    .split(/\s+/)
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();
  const providerLabel =
    user?.provider === 'github'
      ? 'GitHub'
      : user?.provider === 'linkedin'
      ? 'LinkedIn'
      : user?.provider === 'admin'
      ? 'Admin'
      : 'Google';

  const connectedBrokers = Object.entries(brokers || {})
    .filter(([, st]) => st?.connected)
    .map(([id, st]) => ({ id, ...st }));

  const patchSetting = (patch) => {
    onSaveProfile({ settings: patch });
  };

  const handleSaveName = async (e) => {
    e.preventDefault();
    if (savingName) return;
    const trimmed = nameInput.trim();
    if (!trimmed || trimmed === user?.name) return;
    setSavingName(true);
    try {
      const ok = await onSaveProfile({ name: trimmed });
      if (!mountedRef.current || ok === false) return;
      setNameSaved(true);
      clearTimeout(savedTimerRef.current);
      savedTimerRef.current = setTimeout(() => {
        if (mountedRef.current) setNameSaved(false);
      }, 1800);
    } finally {
      if (mountedRef.current) setSavingName(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Profile header card */}
      <section className="sheet">
        <div className="sheet-head">
          <div>
            <h2 className="sheet-title">Profile &amp; settings</h2>
            <p className="sheet-desc">
              Manage your account details, appearance, market defaults, and chart preferences. All changes save automatically to SQLite.
            </p>
          </div>
          <div style={{ display: 'inline-flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <div className="segmented" role="tablist" aria-label="Profile sections">
              <button type="button" role="tab" aria-selected={section === 'general'} className={`seg-btn ${section === 'general' ? 'active' : ''}`} onClick={() => setSection('general')}>
                Account &amp; Preferences
              </button>
              <button type="button" role="tab" aria-selected={section === 'channels'} className={`seg-btn ${section === 'channels' ? 'active' : ''}`} onClick={() => setSection('channels')}>
                Alerts &amp; Share
              </button>
              <button type="button" role="tab" aria-selected={section === 'scheduler'} className={`seg-btn ${section === 'scheduler' ? 'active' : ''}`} onClick={() => setSection('scheduler')}>
                IST Scheduler
              </button>
              <button type="button" role="tab" aria-selected={section === 'backup'} className={`seg-btn ${section === 'backup' ? 'active' : ''}`} onClick={() => setSection('backup')}>
                Backup &amp; PDF
              </button>
            </div>
            <button type="button" className="btn btn-ghost" onClick={onLogout}>
              <LogOut size={14} /> Sign out
            </button>
          </div>
        </div>
        <div className="sheet-body">
          <div className="prof-hero">
            <div className="prof-identity">
              {safeHttpsUrl(user?.picture) ? (
                <img src={safeHttpsUrl(user.picture)} alt="" className="prof-avatar" loading="lazy" decoding="async" referrerPolicy="no-referrer" />
              ) : (
                <span className="prof-avatar-fallback">{initials}</span>
              )}
              <div style={{ minWidth: 0 }}>
                <form className="prof-name-form" onSubmit={handleSaveName}>
                  <input
                    type="text"
                    className="input"
                    value={nameInput}
                    onChange={(e) => setNameInput(e.target.value)}
                    aria-label="Display name"
                    maxLength={80}
                    style={{ fontWeight: 600, minWidth: 'min(180px, 100%)', flex: '1 1 180px' }}
                  />
                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={savingName || !nameInput.trim() || nameInput.trim() === user?.name}
                    style={{ padding: '6px 12px' }}
                  >
                    {nameSaved ? <><Check size={14} /> Saved</> : 'Save name'}
                  </button>
                </form>
                <div className="muted" style={{ fontSize: 'var(--text-xs)' }}>
                  {user?.email || 'No email'} · Signed in with <strong>{providerLabel}</strong>
                </div>
                <div className="muted num" style={{ fontSize: '0.7rem', marginTop: 2 }}>
                  Joined {fmtDateTime(user?.createdAt)} · Last sign-in {fmtDateTime(user?.lastLoginAt)}
                </div>
              </div>
            </div>

            <div className="kv-grid-3" style={{ minWidth: 'min(260px, 100%)', flex: '1 1 260px' }}>
              <div className="kv-item">
                <div className="kv-label">Holdings</div>
                <div className="kv-val num">{holdingsCount}</div>
              </div>
              <div className="kv-item">
                <div className="kv-label">Brokers linked</div>
                <div className="kv-val num">{connectedBrokers.length}</div>
              </div>
              <div className="kv-item">
                <div className="kv-label">Storage</div>
                <div className="kv-val" style={{ fontSize: 'var(--text-xs)' }}>SQLite WAL</div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {section === 'channels' ? (
        <Suspense fallback={<section className="sheet"><div className="empty-state">Loading alert channels &amp; share settings…</div></section>}>
          <section className="sheet">
            <div className="sheet-body">
              <ChannelsAndShareCard onToast={onToast} />
            </div>
          </section>
        </Suspense>
      ) : section === 'scheduler' ? (
        <Suspense fallback={<section className="sheet"><div className="empty-state">Loading automated IST scheduler…</div></section>}>
          <SchedulerCard
            isAdmin={isAdmin}
            onToast={onToast}
            refreshEpoch={restoreEpoch}
            onFxUpdated={onFxUpdated}
            indicatorsRefreshing={indicatorsRefreshing}
          />
        </Suspense>
      ) : section === 'backup' ? (
        <Suspense fallback={<section className="sheet"><div className="empty-state">Loading encrypted backup &amp; PDF tools…</div></section>}>
          <section className="sheet">
            <div className="sheet-body">
              <BackupAndPdfCard
                portfolio={portfolio}
                user={user}
                onRestored={() => {
                  setRestoreEpoch((n) => n + 1);
                  onDataRestored?.();
                }}
                onToast={onToast}
              />
            </div>
          </section>
        </Suspense>
      ) : (
        <>
          <div className="prof-grid">
            <ProfilePreferencesCards s={s} patchSetting={patchSetting} />

            {/* Connected Brokers & Data Management */}
            <section className="sheet">
              <div className="sheet-head">
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Database size={16} className="muted" />
                  <h2 className="sheet-title">Brokers &amp; data</h2>
                </div>
                <button type="button" className="btn" onClick={onOpenBrokers} style={{ fontSize: 'var(--text-xs)' }}>
                  <Link2 size={13} /> Manage brokers
                </button>
              </div>
              <div className="sheet-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                {connectedBrokers.length === 0 ? (
                  <div className="muted" style={{ fontSize: 'var(--text-xs)' }}>No brokers linked yet.</div>
                ) : (
                  <div className="prof-broker-list">
                    {connectedBrokers.map((b) => (
                      <div key={b.id} className="prof-broker-item">
                        <div>
                          <strong>{b.label || b.id}</strong>
                          <span className="muted" style={{ marginLeft: 6 }}>
                            ({(b.method || 'mcp').toUpperCase()})
                          </span>
                        </div>
                        <span className="num muted">
                          {b.holdingsCount} holdings · {b.lastSyncedAt ? fmtDateTime(b.lastSyncedAt) : 'Synced'}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                <div className="prof-row" style={{ borderTop: '1px solid var(--border)', paddingTop: 12 }}>
                  <div>
                    <div className="prof-row-title">Reset preferences</div>
                    <div className="prof-row-desc">Restore theme, accent, and chart defaults (keeps your portfolio).</div>
                  </div>
                  <button
                    type="button"
                    className="btn"
                    style={{ fontSize: 'var(--text-xs)' }}
                    onClick={() => onSaveProfile({ settings: { ...DEFAULT_SETTINGS, onboardingCompleted: true } })}
                  >
                    <RotateCcw size={13} /> Reset defaults
                  </button>
                </div>

                {onReplayOnboarding && (
                  <div className="prof-row">
                    <div>
                      <div className="prof-row-title">Onboarding wizard</div>
                      <div className="prof-row-desc">Re-run the 4-step welcome setup for markets, theme, and chart defaults.</div>
                    </div>
                    <button
                      type="button"
                      className="btn"
                      style={{ fontSize: 'var(--text-xs)' }}
                      onClick={onReplayOnboarding}
                    >
                      Replay wizard
                    </button>
                  </div>
                )}

                <div className="prof-row">
                  <div>
                    <div className="prof-row-title">Purge &amp; repull data</div>
                    <div className="prof-row-desc">Clear fetched records in <code>data/meridian.db</code> and re-sync fresh.</div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-danger"
                    style={{ fontSize: 'var(--text-xs)' }}
                    onClick={onOpenPurge}
                  >
                    <Trash2 size={13} /> Purge &amp; repull
                  </button>
                </div>
              </div>
            </section>
          </div>
          {/* Custom 100-Point Scoring Profile */}
          <section className="sheet">
            <div className="sheet-head">
              <div>
                <h2 className="sheet-title">Custom 100-point scoring profile</h2>
                <p className="sheet-desc">
                  Choose a strategy preset or tune all 6 pillar weights to dynamically re-rank your portfolio, Nifty 500, and US index signals.
                </p>
              </div>
            </div>
            <div className="sheet-body">
              <ScoringProfileBar
                scoringProfile={s.scoringProfile}
                onSaveProfile={(nextProf) => patchSetting({ scoringProfile: nextProf })}
              />
            </div>
          </section>

          {/* Indicator visibility preferences */}
          <section className="sheet">
            <div className="sheet-head">
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <SlidersHorizontal size={16} className="muted" />
                  <h2 className="sheet-title">Indicator visibility ({ALL_INDICATOR_IDS.length - cleanHidden.length}/{ALL_INDICATOR_IDS.length} active)</h2>
                </div>
                <p className="sheet-desc">
                  Choose exactly which fundamental and technical indicators to display across Fundamentals, Technicals, Stock Drawer, Indices, and Compare views.
                </p>
              </div>
              {cleanHidden.length > 0 && (
                <button
                  type="button"
                  className="btn"
                  style={{ fontSize: 'var(--text-xs)' }}
                  onClick={() => patchSetting({ hiddenIndicators: [] })}
                >
                  <RotateCcw size={13} /> Show all {ALL_INDICATOR_IDS.length}
                </button>
              )}
            </div>
            <div className="sheet-body" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(320px, 100%), 1fr))', gap: 14 }}>
              <IndicatorCustomizer
                kind="fundamental"
                mode="inline"
                hiddenIndicators={cleanHidden}
                onChange={(nextHidden) => patchSetting({ hiddenIndicators: nextHidden })}
              />
              <IndicatorCustomizer
                kind="technical"
                mode="inline"
                hiddenIndicators={cleanHidden}
                onChange={(nextHidden) => patchSetting({ hiddenIndicators: nextHidden })}
              />
            </div>
          </section>
        </>
      )}
    </div>
  );
}
