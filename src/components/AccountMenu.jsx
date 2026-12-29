import React from 'react';
import { ChevronDown, Database, LogOut, Settings, ShieldCheck, Trash2 } from 'lucide-react';
import { safeHttpsUrl } from '../utils/format';
import { prefetchTab } from '../utils/tabPreloader';

export default function AccountMenu({
  accountRef,
  accountOpen,
  setAccountOpen,
  user,
  initials,
  isAdmin,
  connectedBrokerCount,
  selectTab,
  setShowZerodhaModal,
  setShowPurgeModal,
  onOpenDataSources,
  handleLogout,
}) {
  return (
    <div className="account-wrap" ref={accountRef}>
      <button
        type="button"
        className="account-btn"
        onMouseEnter={() => { prefetchTab('profile'); if (isAdmin) prefetchTab('admin'); }}
        onFocus={() => { prefetchTab('profile'); if (isAdmin) prefetchTab('admin'); }}
        onClick={() => setAccountOpen((o) => !o)}
        aria-label="Account menu"
        aria-haspopup="menu"
        aria-expanded={accountOpen}
        title={user?.email}
      >
        {safeHttpsUrl(user?.picture) ? (
          <img src={safeHttpsUrl(user.picture)} alt="" className="account-avatar" loading="lazy" decoding="async" referrerPolicy="no-referrer" />
        ) : (
          <span className="account-initials">{initials}</span>
        )}
        <ChevronDown size={13} className="muted" />
      </button>
      {accountOpen && (
        <div className="account-menu">
          <div className="account-menu-head">
            <div className="account-menu-name">{user?.name}</div>
            <div className="account-menu-email">{user?.email}</div>
          </div>
          <div role="menu" aria-label="Account" style={{ display: 'flex', flexDirection: 'column' }}>
          {isAdmin && (
            <button
              type="button"
              role="menuitem"
              className="nav-menu-item"
              onMouseEnter={() => prefetchTab('admin')}
              onFocus={() => prefetchTab('admin')}
              onClick={() => { setAccountOpen(false); selectTab('admin'); }}
            >
              <span className="nav-menu-label"><span>Admin console</span><ShieldCheck size={13} /></span>
              <span className="nav-menu-desc">Users, API usage &amp; CSV export</span>
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            className="nav-menu-item"
            onMouseEnter={() => prefetchTab('profile')}
            onFocus={() => prefetchTab('profile')}
            onClick={() => { setAccountOpen(false); selectTab('profile'); }}
          >
            <span className="nav-menu-label"><span>Profile &amp; settings</span><Settings size={13} /></span>
            <span className="nav-menu-desc">Theme, scoring, indicators, scheduler &amp; backup</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="nav-menu-item"
            onClick={() => { setAccountOpen(false); setShowZerodhaModal(true); }}
          >
            <span className="nav-menu-label">
              <span>Connected brokers</span>
              <span className={connectedBrokerCount > 0 ? 'pos' : 'warn-text'} style={{ fontSize: 'var(--text-xs)' }}>
                {connectedBrokerCount > 0 ? `${connectedBrokerCount} linked` : 'Not linked'}
              </span>
            </span>
            <span className="nav-menu-desc">Zerodha, INDmoney, Groww, CSV</span>
          </button>
          {onOpenDataSources && (
            <button
              type="button"
              role="menuitem"
              className="nav-menu-item"
              onMouseEnter={() => prefetchTab('dataSources')}
              onClick={() => { setAccountOpen(false); onOpenDataSources(); }}
            >
              <span className="nav-menu-label"><span>Data sources &amp; validation</span><Database size={13} /></span>
              <span className="nav-menu-desc">Feeds, tie-breaks, formulas &amp; checks</span>
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            className="nav-menu-item"
            onClick={() => { setAccountOpen(false); setShowPurgeModal(true); }}
          >
            <span className="nav-menu-label"><span>Purge &amp; repull data</span><Trash2 size={13} /></span>
            <span className="nav-menu-desc">Reset database &amp; re-sync fresh</span>
          </button>
          <button type="button" role="menuitem" className="nav-menu-item" onClick={handleLogout}>
            <span className="nav-menu-label"><span>Sign out</span><LogOut size={13} /></span>
          </button>
          </div>
        </div>
      )}
    </div>
  );
}
