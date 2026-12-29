import React from 'react';
import {
  Activity,
  BarChart3,
  Bell,
  Briefcase,
  Calendar,
  CalendarCheck,
  Check,
  ChevronDown,
  ClipboardList,
  Compass,
  Cpu,
  Eye,
  FileBarChart2,
  GitCompareArrows,
  Globe,
  HeartPulse,
  LayoutDashboard,
  Layers,
  PieChart,
  Receipt,
  Rocket,
  Scale,
  Sun,
  Target,
  TrendingDown,
  TrendingUp,
  Zap,
} from 'lucide-react';
import { prefetchTab, prefetchTabs } from '../utils/tabPreloader';

export const ITEM_ICONS = {
  overview: LayoutDashboard,
  holdings: Briefcase,
  brief: Sun,
  watchlist: Eye,
  queue: ClipboardList,
  alerts: Bell,
  fundamentals: BarChart3,
  technicals: Activity,
  losers: TrendingDown,
  compare: GitCompareArrows,
  sectors: PieChart,
  analytics: TrendingUp,
  intelligence: Cpu,
  pulse: HeartPulse,
  networth: Layers,
  wealth: Target,
  tax: Receipt,
  globalcues: Globe,
  intraday: Zap,
  optionchain: Scale,
  indices: Compass,
  ipos: Rocket,
  actions: CalendarCheck,
  earnings: FileBarChart2,
  holidays: Calendar,
};

const RIGHT_ALIGNED_GROUPS = new Set(['wealth', 'markets']);

export function MarketPills({ marketStatus, usMarketStatus, onOpenHolidays, compact = false }) {
  const pad = compact ? { padding: '2px 8px' } : undefined;
  return (
    <div className={compact ? 'mkt-mobile-pills' : 'mkt-pills'}>
      <button
        type="button"
        className={`mkt-pill mkt-${marketStatus.state}`}
        onClick={onOpenHolidays}
        style={pad}
        title={compact ? `India: ${marketStatus.shortDetail}` : `India (NSE/BSE): ${marketStatus.reason} · ${marketStatus.shortDetail} · ${marketStatus.hoursText} · ${marketStatus.istTime}`}
      >
        <span className="mkt-dot" />
        <span>{marketStatus.shortLabel || marketStatus.label}</span>
      </button>
      <button
        type="button"
        className={`mkt-pill mkt-${usMarketStatus.state}`}
        onClick={onOpenHolidays}
        style={pad}
        title={compact ? `US: ${usMarketStatus.shortDetail}` : `US (NYSE/NASDAQ): ${usMarketStatus.reason} · ${usMarketStatus.shortDetail} · ${usMarketStatus.hoursText} (${usMarketStatus.hoursIstText}) · ${usMarketStatus.etTime}`}
      >
        <span className="mkt-dot" />
        <span>{usMarketStatus.label}</span>
      </button>
    </div>
  );
}

export function NavDropdownGroup({
  group,
  isActiveGroup,
  isOpen,
  tab,
  activeSubTab,
  itemBadge,
  setOpenMenu,
  handleMenuEnter,
  handleMenuToggle,
  handleMenuLeave,
  selectTab,
}) {
  const groupBadge = group.items.reduce((acc, it) => acc + itemBadge(it.id).count, 0);
  const hasUrgentBadge = group.items.some((it) => itemBadge(it.id).urgent);
  const hasSubItems = group.items.some((it) => Array.isArray(it.subItems) && it.subItems.length > 0);
  const isRightAligned = RIGHT_ALIGNED_GROUPS.has(group.id);

  return (
    <div
      className={`nav-group ${isOpen ? 'open' : ''}`}
      onMouseEnter={() => {
        handleMenuEnter(group.id);
        prefetchTabs(group.items.map((it) => it.id));
      }}
      onMouseLeave={handleMenuLeave}
    >
      <button
        type="button"
        className={`nav-tab ${isActiveGroup ? 'active' : ''}`}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        title={group.tip}
        onClick={() => (handleMenuToggle ? handleMenuToggle(group.id) : setOpenMenu(isOpen ? null : group.id))}
      >
        {group.label}
        {groupBadge > 0 && <span className={`nav-dot${hasUrgentBadge ? ' neg' : ''}`} aria-hidden="true" />}
        <ChevronDown size={13} className="nav-caret" />
      </button>
      {isOpen && (
        <div
          className={`nav-menu${hasSubItems ? ' nav-menu-wide' : ''}${isRightAligned ? ' nav-menu-right' : ''}`}
          role="menu"
          aria-label={group.label}
        >
          {group.items.map((item) => {
            const isActive = tab === item.id;
            const Icon = ITEM_ICONS[item.id] || LayoutDashboard;
            const badge = itemBadge(item.id);
            const subItems = Array.isArray(item.subItems) ? item.subItems : [];
            return (
              <div key={item.id} className={`nav-menu-entry${isActive ? ' active' : ''}`}>
                <button
                  type="button"
                  role="menuitem"
                  className={`nav-menu-item nav-menu-row ${isActive ? 'active' : ''}`}
                  onMouseEnter={() => prefetchTab(item.id)}
                  onFocus={() => prefetchTab(item.id)}
                  onClick={() => selectTab(item.id)}
                >
                  <span className="nav-menu-ico" aria-hidden="true"><Icon size={15} /></span>
                  <span className="nav-menu-text">
                    <span className="nav-menu-label">
                      <span>
                        {item.label}
                        {badge.count > 0 && (
                          <span className={`nav-count${badge.urgent ? ' neg' : ''} num`}> ({badge.count})</span>
                        )}
                      </span>
                      {isActive && <Check size={14} />}
                    </span>
                    <span className="nav-menu-desc">{item.desc}</span>
                  </span>
                </button>
                {subItems.length > 0 && (
                  <div className="nav-subchips" role="group" aria-label={`${item.label} quick sections`}>
                    {subItems.map((sub) => {
                      const isSubActive = isActive && activeSubTab === sub.subTab;
                      return (
                        <button
                          key={sub.subTab}
                          type="button"
                          role="menuitem"
                          className={`nav-subchip${isSubActive ? ' active' : ''}`}
                          onClick={() => selectTab(item.id, sub.subTab)}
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
      )}
    </div>
  );
}

export function SectionSubnav({ activeGroup, tab, itemBadge, selectTab }) {
  if (!activeGroup) return null;
  return (
    <div className="subnav" role="navigation" aria-label={`${activeGroup.label} sections`}>
      <div className="subnav-inner">
        <span className="subnav-group-lbl">{activeGroup.label}</span>
        <div className="subnav-pills">
          {activeGroup.items.map((item) => {
            const isActive = tab === item.id;
            const Icon = ITEM_ICONS[item.id] || LayoutDashboard;
            const badge = itemBadge(item.id);
            return (
              <button
                key={item.id}
                type="button"
                className={`subnav-pill ${isActive ? 'active' : ''}`}
                aria-current={isActive ? 'page' : undefined}
                onMouseEnter={() => prefetchTab(item.id)}
                onFocus={() => prefetchTab(item.id)}
                onClick={() => selectTab(item.id)}
              >
                <Icon size={13} aria-hidden="true" />
                <span>{item.label}</span>
                {badge.count > 0 && (
                  <span className={`subnav-badge${badge.urgent ? ' neg' : ''} num`}>{badge.count}</span>
                )}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
