import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ArrowRight, BookOpen, Command, EyeOff, Globe, RefreshCw, Search, ShieldCheck, Sparkles, SunMoon, X } from 'lucide-react';
import { NAV_GROUPS } from '../utils/portfolioScope';
import { apiGet } from '../utils/api';
import { fmtPct, isUsHolding } from '../utils/format';
import { optNum } from '../utils/safePrimitives';
import { useEscapeKey } from '../hooks/useEscapeKey';

const EXTRA_VIEWS = [
  {
    id: 'learn',
    label: 'Market Academy',
    desc: '30 visual lessons across 6 topics & 46-term glossary',
    keywords: 'learn academy lessons glossary education quiz tutorial',
  },
  {
    id: 'profile',
    label: 'Profile, Scoring & Scheduler',
    desc: 'Custom scoring weights, 49 indicators, IST scheduler, encrypted backup & Telegram',
    keywords: 'settings profile custom scoring profile weights indicator visibility hidden ist scheduler encrypted backup restore telegram webhook share link',
  },
];

const FEATURE_SHORTCUTS = [
  { key: 'feat:scoring', tab: 'profile', label: 'Custom 100-Point Scoring Profile', subtitle: 'Settings · Tune Fundamental & Technical pillar weights', keywords: 'custom scoring profile weights conservative balanced aggressive momentum value quality' },
  { key: 'feat:indicators', tab: 'profile', label: 'Indicator Visibility (49 Metrics)', subtitle: 'Settings · Show or hide fundamental & technical columns', keywords: '49 indicators customize columns show hide metrics' },
  { key: 'feat:scheduler', tab: 'profile', label: 'Automated IST Scheduler & Backups', subtitle: 'Settings · Daily price/NAV jobs, AES-256 backup & Telegram', keywords: 'ist scheduler cron automated jobs encrypted backup restore telegram webhook' },
  { key: 'feat:amfi', tab: 'networth', label: 'AMFI MF NAV Sync & Overlap X-Ray', subtitle: 'Wealth & Tax · Live mutual fund NAVs, CAS import & stock overlap', keywords: 'amfi mutual fund nav sync cas import stock overlap x-ray fd ladder' },
  { key: 'feat:dcf', tab: 'compare', label: 'Side-by-Side DCF & Rebased-100 RS', subtitle: 'Research · Intrinsic valuation, Reverse-DCF & Relative Strength ratio', keywords: 'dcf reverse dcf valuation intrinsic margin of safety rebased 100 relative strength rs ratio' },
  { key: 'feat:conviction', tab: 'watchlist', label: '8-Point Pre-Trade Conviction Checklist', subtitle: 'Portfolio · Grade watchlist & stock drawer trade theses', keywords: 'conviction checklist pre-trade 8-point thesis guard' },
  { key: 'feat:tranches', tab: 'queue', label: 'Staged Tranches & Kite Basket Export', subtitle: 'Portfolio · 3-tranche pyramid legs & CSV/JSON basket export', keywords: 'tranche pyramid staged orders kite basket export csv json' },
  { key: 'feat:intraday', tab: 'intraday', label: 'Intraday 5-Min Nifty 50 Desk & Trade Book', subtitle: 'Markets · 5m candles (15d), auto 09:00 IST Kite WS, 10 strategies & trade book', keywords: 'intraday 5m candles nifty 50 websocket premarket 15d ema200 cpr squeeze trend sniper breadth alpha consensus gap fill vwap supertrend orb trap trade book buy sell' },
];

export default function CommandPalette({
  open,
  onClose,
  holdings = [],
  watchlist = [],
  isAdmin = false,
  marketFilter = 'ALL',
  privacyMode = false,
  onGoTab,
  onSelectStock,
  onSetMarketFilter,
  onTogglePrivacy,
  onToggleTheme,
  onRefreshPrices,
  onOpenBrokers,
  onOpenGuidebook,
  onOpenDataSources,
}) {
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const [remoteHits, setRemoteHits] = useState([]);
  const inputRef = useRef(null);
  const listRef = useRef(null);
  const backdropMouseDownRef = useRef(false);

  useEscapeKey(() => onClose?.(), Boolean(open));

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActiveIdx(0);
    setRemoteHits([]);
    const timer = setTimeout(() => inputRef.current?.focus(), 20);
    return () => clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const q = query.trim();
    setRemoteHits([]);
    if (q.length < 2) return;
    let alive = true;
    const t = setTimeout(() => {
      apiGet(`/api/instruments/search?q=${encodeURIComponent(q)}&limit=8&includeUs=1`).then((r) => {
        const hits = Array.isArray(r) ? r : Array.isArray(r?.items) ? r.items : [];
        if (alive && r?.ok !== false) setRemoteHits(hits);
      });
    }, 180);
    return () => { alive = false; clearTimeout(t); };
  }, [open, query]);

  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    const out = [];
    const seenSyms = new Set();

    const canonSymKey = (item) => {
      const mkt = isUsHolding(item) ? 'US' : 'IN';
      const up = String(item?.sym || '').trim().toUpperCase();
      return `${mkt}:${mkt === 'US' ? up.replace(/\.US$/i, '') : up}`;
    };

    // 1. Portfolio holdings (capped so tabs/actions/catalog are never starved)
    let holdAdded = 0;
    const holdCap = q ? 6 : 4;
    for (const h of Array.isArray(holdings) ? holdings : []) {
      if (!h || !h.sym) continue;
      const symKey = canonSymKey(h);
      if (seenSyms.has(symKey)) continue;
      const hay = `${h.sym} ${h.name || ''} ${h.sector || ''}`.toLowerCase();
      if (!q || hay.includes(q)) {
        seenSyms.add(symKey);
        const pnlNum = optNum(h.pnlPct);
        const hasPnl = pnlNum != null;
        out.push({
          key: `hold:${symKey}`,
          group: 'Holdings',
          title: h.sym,
          subtitle: [h.name || h.sym, h.sector].filter(Boolean).join(' · '),
          badge: hasPnl ? fmtPct(pnlNum, true, 1) : '',
          badgePos: hasPnl ? pnlNum >= 0 : true,
          run: () => onSelectStock?.(h.sym, isUsHolding(h) ? 'US' : 'IN'),
        });
        holdAdded += 1;
      }
      if (holdAdded >= holdCap) break;
    }

    // 2. Navigation tabs & direct sub-feature deep-links
    const allTabs = [
      ...NAV_GROUPS.flatMap((g) => g.items.map((it) => ({ ...it, groupLabel: g.label }))),
      ...EXTRA_VIEWS.map((it) => ({ ...it, groupLabel: 'Workspace' })),
      ...(isAdmin ? [{ id: 'admin', label: 'Admin Console', desc: 'Users & daily API telemetry', keywords: 'admin users telemetry audit', groupLabel: 'Admin' }] : []),
    ];
    let tabAdded = 0;
    const tabCap = q ? 6 : 5;
    for (const t of allTabs) {
      const hay = `${t.label} ${t.desc} ${t.keywords || ''} ${t.groupLabel} ${t.id}`.toLowerCase();
      if (!q || hay.includes(q)) {
        out.push({
          key: `tab:${t.id}`,
          group: 'Navigate',
          title: t.label,
          subtitle: `${t.groupLabel} · ${t.desc}`,
          run: () => onGoTab?.(t.id),
        });
        tabAdded += 1;
        if (tabAdded >= tabCap) break;
      }
    }

    // 2b. Deep-link sub-tabs & specialized features (shown when user searches)
    if (q) {
      const subEntries = [
        ...NAV_GROUPS.flatMap((g) =>
          g.items.flatMap((it) =>
            (it.subItems || []).map((sub) => ({
              key: `sub:${it.id}:${sub.subTab}`,
              title: sub.label,
              subtitle: `${g.label} › ${it.label} · ${it.desc}`,
              hay: `${sub.label} ${sub.keywords || ''} ${sub.subTab} ${it.label} ${g.label}`.toLowerCase(),
              run: () => onGoTab?.(it.id, sub.subTab),
            }))
          )
        ),
        ...FEATURE_SHORTCUTS.map((f) => ({
          key: f.key,
          title: f.label,
          subtitle: f.subtitle,
          hay: `${f.label} ${f.subtitle} ${f.keywords || ''}`.toLowerCase(),
          run: () => onGoTab?.(f.tab, f.subTab || null),
        })),
      ];
      let subAdded = 0;
      for (const s of subEntries) {
        if (s.hay.includes(q)) {
          out.push({
            key: s.key,
            group: 'Feature',
            title: s.title,
            subtitle: s.subtitle,
            run: s.run,
          });
          subAdded += 1;
          if (subAdded >= 6) break;
        }
      }
    }

    // 3. Quick actions
    const actions = [
      { key: 'act:guidebook', title: 'Open Page Guidebook (?)', subtitle: 'Step-by-step walkthrough & benefits for this page', icon: BookOpen, run: () => onOpenGuidebook?.() },
      { key: 'act:datasources', title: 'Data Sources & Validation', subtitle: 'NSE Bhavcopy, TickerTape, Screener.in, Yahoo, AMFI, FX & audit checks', keywords: 'data sources validation accuracy screener tickertape yahoo bhavcopy amfi formulas methodology', icon: ShieldCheck, run: () => onOpenDataSources?.() },
      { key: 'act:refresh', title: 'Refresh live prices now', subtitle: 'Updates India + US portfolio & indices', icon: RefreshCw, run: () => onRefreshPrices?.({ mode: 'manual', includeIn: true, includeUs: true }) },
      { key: 'act:mkt_all', title: 'Scope: All Markets (India + US)', subtitle: `Currently ${marketFilter}`, icon: Globe, run: () => onSetMarketFilter?.('ALL') },
      { key: 'act:mkt_in', title: 'Scope: India Only (NSE/BSE)', subtitle: 'Filter workspace to Indian equities', icon: Globe, run: () => onSetMarketFilter?.('IN') },
      { key: 'act:mkt_us', title: 'Scope: US Only (NASDAQ/NYSE)', subtitle: 'Filter workspace to US equities', icon: Globe, run: () => onSetMarketFilter?.('US') },
      { key: 'act:privacy', title: privacyMode ? 'Disable Privacy Mode' : 'Enable Privacy Mode (Blur ₹/USD)', subtitle: 'Mask all rupee and dollar values', icon: EyeOff, run: () => onTogglePrivacy?.() },
      { key: 'act:theme', title: 'Toggle Light / Dark Theme', subtitle: 'Switch workspace appearance', icon: SunMoon, run: () => onToggleTheme?.() },
      { key: 'act:brokers', title: 'Manage Broker Connections', subtitle: 'Sync MCP or import broker CSV', icon: Sparkles, run: () => onOpenBrokers?.() },
    ];
    let actAdded = 0;
    for (const a of actions) {
      if (!q || `${a.title} ${a.subtitle} ${a.keywords || ''}`.toLowerCase().includes(q)) {
        out.push({ ...a, group: 'Actions' });
        actAdded += 1;
        if (actAdded >= 4) break;
      }
    }

    // 4. Watchlist items (not already in holdings)
    const heldKeys = new Set(
      (Array.isArray(holdings) ? holdings : [])
        .filter((h) => h?.sym)
        .map(canonSymKey)
    );
    let wlAdded = 0;
    for (const w of Array.isArray(watchlist) ? watchlist : []) {
      if (!w || !w.sym) continue;
      const symKey = canonSymKey(w);
      if (heldKeys.has(symKey) || seenSyms.has(symKey)) continue;
      if (q && `${w.sym} ${w.name || ''}`.toLowerCase().includes(q)) {
        seenSyms.add(symKey);
        out.push({
          key: `wl:${symKey}`,
          group: 'Watchlist',
          title: w.sym,
          subtitle: `${w.name || w.sym} · Watchlist`,
          run: () => onSelectStock?.(w.sym, isUsHolding(w) ? 'US' : 'IN'),
        });
        wlAdded += 1;
        if (wlAdded >= 4) break;
      }
    }

    // 5. Remote instrument catalog hits (deduped against holdings & watchlist)
    let instAdded = 0;
    for (const inst of remoteHits) {
      if (!inst || !inst.sym) continue;
      const mkt = isUsHolding(inst) ? 'US' : 'IN';
      const symUp = String(inst.sym).trim().toUpperCase();
      const bareSym = mkt === 'US' ? symUp.replace(/\.US$/i, '') : symUp;
      const symKey = `${mkt}:${bareSym}`;
      if (heldKeys.has(symKey) || seenSyms.has(symKey)) continue;
      seenSyms.add(symKey);
      out.push({
        key: `inst:${inst.exch || mkt}:${bareSym}`,
        group: 'Catalog',
        title: bareSym,
        subtitle: `${inst.name || bareSym} (${inst.exch || 'NSE'})`,
        run: () => onSelectStock?.(bareSym, mkt),
      });
      instAdded += 1;
      if (instAdded >= 5) break;
    }

    return out.slice(0, 20);
  }, [query, holdings, watchlist, isAdmin, marketFilter, privacyMode, remoteHits, onGoTab, onSelectStock, onSetMarketFilter, onTogglePrivacy, onToggleTheme, onRefreshPrices, onOpenBrokers, onOpenGuidebook, onOpenDataSources]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query]);

  useEffect(() => {
    setActiveIdx((i) => (items.length ? Math.min(i, items.length - 1) : 0));
  }, [items.length]);

  useEffect(() => {
    if (!open || !listRef.current) return;
    const activeEl = listRef.current.querySelector('[data-active="true"]');
    if (activeEl && typeof activeEl.scrollIntoView === 'function') {
      activeEl.scrollIntoView({ block: 'nearest' });
    }
  }, [open, activeIdx, items.length]);

  const listId = useId();
  if (!open) return null;

  const safeActiveIdx = items.length ? Math.min(activeIdx, items.length - 1) : 0;

  const execute = (item) => {
    if (!item) return;
    onClose?.();
    item.run?.();
  };

  const onInputKeyDown = (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIdx((i) => (items.length ? (i + 1) % items.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIdx((i) => (items.length ? (i - 1 + items.length) % items.length : 0));
    } else if (e.key === 'Enter' && items[safeActiveIdx]) {
      e.preventDefault();
      execute(items[safeActiveIdx]);
    }
  };

  return (
    <div
      className="modal-backdrop cmd-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
      onMouseDown={(e) => {
        backdropMouseDownRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (backdropMouseDownRef.current && e.target === e.currentTarget) onClose?.();
        backdropMouseDownRef.current = false;
      }}
    >
      <div
        className="cmd-palette"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="cmd-head">
          <Search size={16} className="muted" aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            className="cmd-input"
            role="combobox"
            aria-label="Search commands, tabs, and stocks"
            aria-autocomplete="list"
            aria-expanded={items.length > 0}
            aria-controls={items.length > 0 ? listId : undefined}
            aria-activedescendant={items.length > 0 ? `${listId}-opt-${safeActiveIdx}` : undefined}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onInputKeyDown}
            placeholder="Jump to tab, stock ticker, market filter, or action..."
          />
          <kbd className="cmd-kbd">ESC</kbd>
          <button type="button" className="btn btn-ghost" style={{ padding: 4 }} onClick={onClose} aria-label="Close command palette">
            <X size={15} />
          </button>
        </div>

        {items.length === 0 ? (
          <div className="cmd-list" ref={listRef}>
            <div className="empty-state" role="status" style={{ padding: 24 }}>No matching tabs, tickers, or actions for "{query}".</div>
          </div>
        ) : (
          <div id={listId} className="cmd-list" ref={listRef} role="listbox" aria-label="Spotlight search results">
            {items.map((item, idx) => {
              const selected = idx === safeActiveIdx;
              return (
                <button
                  key={item.key}
                  id={`${listId}-opt-${idx}`}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  data-active={selected ? 'true' : 'false'}
                  className={`cmd-row${selected ? ' active' : ''}`}
                  onMouseEnter={() => setActiveIdx(idx)}
                  onClick={() => execute(item)}
                >
                  <span className="cmd-row-main">
                    <span className="cmd-group">{item.group}</span>
                    <span className="cmd-text">
                      <strong className="cmd-title">{item.title}</strong>
                      <span className="cmd-sub" style={{ display: 'block' }}>{item.subtitle}</span>
                    </span>
                  </span>
                  <span className="cmd-meta">
                    {item.badge && <span className={`num ${item.badgePos ? 'pos' : 'neg'}`} style={{ fontSize: '0.75rem', fontWeight: 600 }}>{item.badge}</span>}
                    {selected && <ArrowRight size={13} className="muted" aria-hidden="true" />}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        <div className="cmd-foot">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}><Command size={11} /> Meridian Spotlight</span>
          <span>↑↓ Navigate · Enter Open · Esc Close</span>
        </div>
      </div>
    </div>
  );
}
