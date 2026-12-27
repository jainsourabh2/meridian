import React, { useCallback, useEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  Bell,
  BookOpen,
  ClipboardList,
  Command,
  GraduationCap,
  LayoutDashboard,
  Link2,
  LogOut,
  Menu,
  Search,
  Settings,
  Shield,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import AccountMenu from './AccountMenu';
import BrandMark from './BrandMark';
import { ITEM_ICONS, MarketPills, NavDropdownGroup, SectionSubnav } from './NavDropdownMenu';
import { getPageGuideMeta } from '../data/pageGuideMeta';
import { useHeaderMenus } from '../hooks/useWorkspaceNav';
import { NAV_GROUPS } from '../utils/portfolioScope';
import { prefetchTab } from '../utils/tabPreloader';

function AppHeader({
  resolvedDark,
  connectedBrokerCount,
  user,
  initials,
  isAdmin,
  tab,
  activeSubTab = null,
  selectTab,
  pendingWlCount,
  pendingCount,
  triggeredAlertsCount = 0,
  marketStatus,
  usMarketStatus,
  setShowZerodhaModal,
  setShowPurgeModal,
  onOpenCommandPalette,
  showGuidebook = false,
  onOpenGuidebook,
  onOpenDataSources,
  indicatorHealth = null,
  handleLogout,
}) {
  const {
    openMenu,
    setOpenMenu,
    accountOpen,
    setAccountOpen,
    mobileNavOpen,
    setMobileNavOpen,
    navRef,
    accountRef,
    handleMenuEnter,
    handleMenuToggle,
    handleMenuLeave,
    closeAllMenus,
  } = useHeaderMenus();

  useEffect(() => {
    if (!mobileNavOpen || typeof document === 'undefined') return undefined;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [mobileNavOpen]);

  const handleSelectTab = useCallback(
    (nextTab, nextSubTab = null) => {
      closeAllMenus();
      selectTab(nextTab, nextSubTab);
    },
    [closeAllMenus, selectTab]
  );
  const activeGroup = NAV_GROUPS.find((g) => g.items.some((it) => it.id === tab));
  const currentGuide = getPageGuideMeta(tab, activeSubTab);
  const guideLabel = currentGuide.activeSubGuide
    ? `${currentGuide.title} · ${currentGuide.activeSubGuide.label}`
    : currentGuide.title;
  const itemBadge = (id) => {
    if (id === 'watchlist' && pendingWlCount > 0) return { count: pendingWlCount, urgent: false };
    if (id === 'queue' && pendingCount > 0) return { count: pendingCount, urgent: false };
    if (id === 'alerts' && triggeredAlertsCount > 0) return { count: triggeredAlertsCount, urgent: true };
    return { count: 0, urgent: false };
  };

  const healthMeta = (() => {
    if (!indicatorHealth) {
      return {
        tone: 'ok',
        anomalyCount: 0,
        title: 'Data Sources & Live Indicator Integrity Audit',
        aria: 'Open Data Sources and Indicator Integrity Audit',
      };
    }
    const anomalyCount = Number(indicatorHealth.anomalyCount || 0);
    const quarantinedCount = Number(indicatorHealth.quarantinedCount || 0);
    const latestSession = [indicatorHealth.asOfIn, indicatorHealth.asOfUs].filter(Boolean).sort().pop() || '';
    let staleDays = 0;
    if (/^\d{4}-\d{2}-\d{2}$/.test(latestSession)) {
      const ms = Date.parse(`${latestSession}T12:00:00Z`);
      if (Number.isFinite(ms)) staleDays = Math.floor((Date.now() - ms) / 86400000);
    }
    if (anomalyCount > 0) {
      return {
        tone: 'alert',
        anomalyCount,
        title: `Indicator Integrity Alert: ${anomalyCount} critical anomal${anomalyCount === 1 ? 'y' : 'ies'} detected — click to inspect`,
        aria: `Open Data Sources and Indicator Integrity Audit (${anomalyCount} anomalies detected)`,
      };
    }
    if (quarantinedCount > 0 || staleDays > 5) {
      const why = quarantinedCount > 0
        ? `${quarantinedCount} quarantined`
        : `last session ${latestSession}`;
      return {
        tone: 'warn',
        anomalyCount: 0,
        title: `Data Sources & Live Indicator Integrity Audit · Attention (${why})`,
        aria: `Open Data Sources and Indicator Integrity Audit (${why})`,
      };
    }
    return {
      tone: 'ok',
      anomalyCount: 0,
      title: `Data Sources & Live Indicator Integrity Audit · Verified (0 anomalies · ${latestSession || 'current'})`,
      aria: 'Open Data Sources and Indicator Integrity Audit (verified, 0 anomalies)',
    };
  })();

  return (
    <header className="topbar">
      <div className="topbar-inner">
        <div className="brand">
          <button
            type="button"
            className="brand-home-btn"
            onClick={() => selectTab('overview')}
            title="Go to Overview"
            aria-label="Meridian home"
          >
            <BrandMark size={24} sub="Portfolio workbench" light={resolvedDark} />
          </button>
          <div className="brand-mobile-actions">
            <button
              type="button"
              className="topbar-icon-btn brand-row-mobile-link"
              onClick={() => {
                closeAllMenus();
                onOpenCommandPalette?.();
              }}
              title="Search & jump to any tab, ticker, or action"
              aria-label="Open Command Palette"
            >
              <Search size={16} />
            </button>
            {onOpenDataSources && (
              <button
                type="button"
                className="topbar-icon-btn brand-row-mobile-link"
                onClick={() => {
                  closeAllMenus();
                  onOpenDataSources();
                }}
                title={healthMeta.title}
                aria-label={healthMeta.aria}
              >
                <ShieldCheck
                  size={16}
                  style={{
                    color: healthMeta.tone === 'alert'
                      ? 'var(--loss)'
                      : healthMeta.tone === 'warn'
                      ? 'var(--warn)'
                      : 'var(--profit)',
                  }}
                />
                {healthMeta.anomalyCount > 0 ? (
                  <span className="topbar-badge neg num">{healthMeta.anomalyCount}</span>
                ) : (
                  <span
                    className={`topbar-health-dot ${healthMeta.tone === 'warn' ? 'warn' : 'ok'}`}
                    aria-hidden="true"
                  />
                )}
              </button>
            )}
            <button
              type="button"
              className={`topbar-icon-btn brand-row-mobile-link guidebook-topbar-btn guidebook-topbar-btn-icon-only ${showGuidebook ? 'active' : ''}`}
              onClick={() => {
                closeAllMenus();
                onOpenGuidebook?.();
              }}
              title={`Guidebook: How to use ${guideLabel} & benefits (?)`}
              aria-label={`Open ${guideLabel} guidebook`}
              aria-expanded={Boolean(showGuidebook)}
            >
              <BookOpen size={16} />
            </button>
            <button
              type="button"
              className={`topbar-icon-btn brand-row-mobile-link mobile-nav-trigger ${mobileNavOpen ? 'active' : ''}`}
              onClick={() => setMobileNavOpen((o) => !o)}
              title={mobileNavOpen ? 'Close navigation menu' : 'Open all sections & account menu'}
              aria-label={mobileNavOpen ? 'Close navigation menu' : 'Open navigation menu'}
              aria-expanded={mobileNavOpen}
              aria-controls="meridian-mobile-nav-drawer"
            >
              {mobileNavOpen ? <X size={18} /> : <Menu size={18} />}
              {!mobileNavOpen && (triggeredAlertsCount > 0 || pendingCount > 0) && (
                <span className={`topbar-badge${triggeredAlertsCount > 0 ? ' neg' : ''} num`}>
                  {triggeredAlertsCount > 0 ? triggeredAlertsCount : pendingCount}
                </span>
              )}
            </button>
          </div>
        </div>

        <nav className="nav-tabs" ref={navRef} aria-label="Primary sections">
          {NAV_GROUPS.map((group) => (
            <NavDropdownGroup
              key={group.id}
              group={group}
              isActiveGroup={activeGroup?.id === group.id}
              isOpen={openMenu === group.id}
              tab={tab}
              activeSubTab={activeSubTab}
              itemBadge={itemBadge}
              setOpenMenu={setOpenMenu}
              handleMenuEnter={handleMenuEnter}
              handleMenuToggle={handleMenuToggle}
              handleMenuLeave={handleMenuLeave}
              selectTab={handleSelectTab}
            />
          ))}

          <button
            type="button"
            className={`nav-tab ${tab === 'learn' ? 'active' : ''}`}
            aria-current={tab === 'learn' ? 'page' : undefined}
            title="Market Academy: 30 lessons across 6 topics, live portfolio snapshots & 46-term glossary"
            onMouseEnter={() => prefetchTab('learn')}
            onFocus={() => prefetchTab('learn')}
            onClick={() => handleSelectTab('learn')}
          >
            <GraduationCap size={14} style={{ opacity: 0.8 }} />
            Learn
          </button>
        </nav>

        <div className="topbar-meta">
          <MarketPills marketStatus={marketStatus} usMarketStatus={usMarketStatus} onOpenHolidays={() => selectTab('holidays')} />

          <div className="topbar-utils">
            <button
              type="button"
              className="topbar-icon-btn"
              onMouseEnter={() => prefetchTab('commandPalette')}
              onClick={onOpenCommandPalette}
              title="Command Palette (Cmd+K / Ctrl+K): jump to any tab, ticker, or action"
              aria-label="Open Command Palette"
              style={{ width: 'auto', padding: '0 8px', gap: 4, fontSize: '0.72rem' }}
            >
              <Command size={13} />
              <span className="num">K</span>
            </button>
            <button
              type="button"
              className={`topbar-icon-btn ${tab === 'queue' ? 'active' : ''}`}
              aria-current={tab === 'queue' ? 'page' : undefined}
              onMouseEnter={() => prefetchTab('queue')}
              onClick={() => selectTab('queue')}
              title="Action queue: staged buys, sells, GTTs & Kite basket export"
              aria-label={`Action queue${pendingCount > 0 ? ` (${pendingCount} pending)` : ''}`}
            >
              <ClipboardList size={16} />
              {pendingCount > 0 && <span className="topbar-badge num">{pendingCount}</span>}
            </button>
            <button
              type="button"
              className={`topbar-icon-btn ${tab === 'alerts' ? 'active' : ''}`}
              aria-current={tab === 'alerts' ? 'page' : undefined}
              onMouseEnter={() => prefetchTab('alerts')}
              onClick={() => selectTab('alerts')}
              title="Alerts: price, stop-loss, RSI, target & chart patterns"
              aria-label={`Alerts${triggeredAlertsCount > 0 ? ` (${triggeredAlertsCount} triggered)` : ''}`}
            >
              <Bell size={16} />
              {triggeredAlertsCount > 0 && <span className="topbar-badge neg num">{triggeredAlertsCount}</span>}
            </button>
            {onOpenDataSources && (
              <button
                type="button"
                className="topbar-icon-btn"
                onMouseEnter={() => prefetchTab('dataSources')}
                onClick={onOpenDataSources}
                title={healthMeta.title}
                aria-label={healthMeta.aria}
              >
                <ShieldCheck
                  size={15}
                  style={{
                    color: healthMeta.tone === 'alert'
                      ? 'var(--loss)'
                      : healthMeta.tone === 'warn'
                      ? 'var(--warn)'
                      : 'var(--profit)',
                  }}
                />
                {healthMeta.anomalyCount > 0 ? (
                  <span className="topbar-badge neg num">{healthMeta.anomalyCount}</span>
                ) : (
                  <span
                    className={`topbar-health-dot ${healthMeta.tone === 'warn' ? 'warn' : 'ok'}`}
                    aria-hidden="true"
                  />
                )}
              </button>
            )}
            <button
              type="button"
              className={`topbar-icon-btn guidebook-topbar-btn ${showGuidebook ? 'active' : ''}`}
              onMouseEnter={() => prefetchTab('guidebook')}
              onFocus={() => prefetchTab('guidebook')}
              onClick={onOpenGuidebook}
              title={`Guidebook: How to use ${guideLabel} & benefits (?)`}
              aria-label={`Open ${guideLabel} guidebook`}
              aria-expanded={showGuidebook}
            >
              <BookOpen size={15} />
              <span className="guidebook-topbar-label">Guide</span>
            </button>
          </div>

          <AccountMenu
            accountRef={accountRef}
            accountOpen={accountOpen}
            setAccountOpen={setAccountOpen}
            user={user}
            initials={initials}
            isAdmin={isAdmin}
            connectedBrokerCount={connectedBrokerCount}
            selectTab={handleSelectTab}
            setShowZerodhaModal={setShowZerodhaModal}
            setShowPurgeModal={setShowPurgeModal}
            onOpenDataSources={onOpenDataSources}
            handleLogout={handleLogout}
          />
        </div>
      </div>

      {/* Slim contextual 1-click sub-navigation for the active section */}
      <SectionSubnav
        activeGroup={activeGroup}
        tab={tab}
        itemBadge={itemBadge}
        selectTab={handleSelectTab}
      />

      <div className="mkt-mobile-bar">
        <MarketPills marketStatus={marketStatus} usMarketStatus={usMarketStatus} onOpenHolidays={() => handleSelectTab('holidays')} compact />
      </div>

      {mobileNavOpen && typeof document !== 'undefined' && createPortal(
        <div
          className="mobile-nav-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setMobileNavOpen(false);
          }}
        >
          <aside
            id="meridian-mobile-nav-drawer"
            className="mobile-nav-drawer"
            role="dialog"
            aria-modal="true"
            aria-label="Mobile navigation"
          >
            <div className="mobile-nav-head">
              <div className="mobile-nav-user">
                <span className="account-initials">{initials}</span>
                <div className="mobile-nav-user-meta">
                  <div className="account-menu-name">{user?.name || 'Meridian account'}</div>
                  <div className="account-menu-email">{user?.email || ''}</div>
                </div>
              </div>
              <button
                type="button"
                className="topbar-icon-btn"
                onClick={() => setMobileNavOpen(false)}
                aria-label="Close navigation menu"
              >
                <X size={18} />
              </button>
            </div>

            <div className="mobile-nav-body">
              <div className="mobile-nav-quick-row">
                <button
                  type="button"
                  className={`mobile-nav-quick-btn ${tab === 'queue' ? 'active' : ''}`}
                  aria-current={tab === 'queue' ? 'page' : undefined}
                  onClick={() => handleSelectTab('queue')}
                >
                  <ClipboardList size={15} />
                  <span>Queue</span>
                  {pendingCount > 0 && <span className="subnav-badge num">{pendingCount}</span>}
                </button>
                <button
                  type="button"
                  className={`mobile-nav-quick-btn ${tab === 'alerts' ? 'active' : ''}`}
                  aria-current={tab === 'alerts' ? 'page' : undefined}
                  onClick={() => handleSelectTab('alerts')}
                >
                  <Bell size={15} />
                  <span>Alerts</span>
                  {triggeredAlertsCount > 0 && <span className="subnav-badge neg num">{triggeredAlertsCount}</span>}
                </button>
                <button
                  type="button"
                  className="mobile-nav-quick-btn"
                  onClick={() => {
                    closeAllMenus();
                    setShowZerodhaModal(true);
                  }}
                >
                  <Link2 size={15} />
                  <span>{connectedBrokerCount > 0 ? `Brokers (${connectedBrokerCount})` : 'Connect'}</span>
                </button>
              </div>

              {NAV_GROUPS.map((group) => (
                <div key={group.id} className="mobile-nav-group">
                  <div className="mobile-nav-group-title">{group.label}</div>
                  <div className="mobile-nav-group-items">
                    {group.items.map((item) => {
                      const isActive = tab === item.id;
                      const Icon = ITEM_ICONS[item.id] || LayoutDashboard;
                      const badge = itemBadge(item.id);
                      const subItems = Array.isArray(item.subItems) ? item.subItems : [];
                      return (
                        <div key={item.id} className="mobile-nav-entry">
                          <button
                            type="button"
                            className={`mobile-nav-item ${isActive ? 'active' : ''}`}
                            aria-current={isActive ? 'page' : undefined}
                            onClick={() => handleSelectTab(item.id)}
                          >
                            <span className="nav-menu-ico" aria-hidden="true"><Icon size={15} /></span>
                            <span className="mobile-nav-item-text">
                              <span className="mobile-nav-item-label">
                                {item.label}
                                {badge.count > 0 && (
                                  <span className={`nav-count${badge.urgent ? ' neg' : ''} num`}> ({badge.count})</span>
                                )}
                              </span>
                              <span className="nav-menu-desc">{item.desc}</span>
                            </span>
                          </button>
                          {subItems.length > 0 && (
                            <div className="mobile-nav-subchips">
                              {subItems.map((sub) => {
                                const isSubActive = isActive && activeSubTab === sub.subTab;
                                return (
                                  <button
                                    key={sub.subTab}
                                    type="button"
                                    className={`nav-subchip${isSubActive ? ' active' : ''}`}
                                    onClick={() => handleSelectTab(item.id, sub.subTab)}
                                  >
                                    {sub.label}
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}

              <div className="mobile-nav-group">
                <div className="mobile-nav-group-title">Academy &amp; Account</div>
                <div className="mobile-nav-group-items">
                  <button
                    type="button"
                    className={`mobile-nav-item ${tab === 'learn' ? 'active' : ''}`}
                    aria-current={tab === 'learn' ? 'page' : undefined}
                    onClick={() => handleSelectTab('learn')}
                  >
                    <span className="nav-menu-ico" aria-hidden="true"><GraduationCap size={15} /></span>
                    <span className="mobile-nav-item-text">
                      <span className="mobile-nav-item-label">Market Academy (30 lessons)</span>
                      <span className="nav-menu-desc">Interactive lessons, live examples &amp; 46-term glossary</span>
                    </span>
                  </button>
                  <button
                    type="button"
                    className={`mobile-nav-item ${tab === 'profile' ? 'active' : ''}`}
                    aria-current={tab === 'profile' ? 'page' : undefined}
                    onClick={() => handleSelectTab('profile')}
                  >
                    <span className="nav-menu-ico" aria-hidden="true"><Settings size={15} /></span>
                    <span className="mobile-nav-item-text">
                      <span className="mobile-nav-item-label">Profile, Scoring &amp; Automation</span>
                      <span className="nav-menu-desc">Theme, Kite Connect, WhatsApp, IST scheduler &amp; backups</span>
                    </span>
                  </button>
                  {isAdmin && (
                    <button
                      type="button"
                      className={`mobile-nav-item ${tab === 'admin' ? 'active' : ''}`}
                      aria-current={tab === 'admin' ? 'page' : undefined}
                      onClick={() => handleSelectTab('admin')}
                    >
                      <span className="nav-menu-ico" aria-hidden="true"><Shield size={15} /></span>
                      <span className="mobile-nav-item-text">
                        <span className="mobile-nav-item-label">Admin Console</span>
                        <span className="nav-menu-desc">Users, API metrics &amp; diagnostics</span>
                      </span>
                    </button>
                  )}
                  <button
                    type="button"
                    className="mobile-nav-item"
                    onClick={() => {
                      closeAllMenus();
                      setShowPurgeModal?.(true);
                    }}
                  >
                    <span className="nav-menu-ico" aria-hidden="true"><Trash2 size={15} /></span>
                    <span className="mobile-nav-item-text">
                      <span className="mobile-nav-item-label">Purge &amp; repull data</span>
                      <span className="nav-menu-desc">Clear cached holdings or re-import cleanly</span>
                    </span>
                  </button>
                </div>
              </div>
            </div>

            <div className="mobile-nav-foot">
              <button
                type="button"
                className="btn btn-danger"
                style={{ width: '100%' }}
                onClick={() => {
                  closeAllMenus();
                  handleLogout();
                }}
              >
                <LogOut size={15} /> Sign out
              </button>
            </div>
          </aside>
        </div>,
        document.body
      )}
    </header>
  );
}

export default React.memo(AppHeader);
