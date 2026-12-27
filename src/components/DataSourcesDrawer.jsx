import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import '../styles/guidebook.css';
import {
  CheckCircle2,
  Database,
  FileCheck2,
  Info,
  RefreshCw,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import { apiGet, apiPost } from '../utils/api';
import {
  DATA_SOURCES_LIST,
  DATA_SOURCE_FILTERS,
  DERIVED_FORMULA_REFERENCE,
  METHODOLOGY_NOTES,
  VALIDATION_PILLARS,
} from '../data/dataSourcesCatalog';
import { FUNDAMENTAL_IDS, TECHNICAL_IDS } from '../utils/indicatorCatalog';
import { fmtDateTime, isUsHolding } from '../utils/format';
import { safePositiveFx } from '../utils/safePrimitives';
import { useEscapeKey } from '../hooks/useEscapeKey';
import { useMountedRef } from '../hooks/useMountedRef';
import DataSourcesAuditTab from './DataSourcesAuditTab';

export default function DataSourcesDrawer({
  open,
  isAdmin = false,
  onClose,
  onHealthUpdated = null,
  portfolio = null,
  fxRate = 86,
  pricesUpdatedAt = null,
  pricesMeta = null,
  indicatorsRefreshing = false,
  onRefreshIndicators = null,
}) {
  const [activeTab, setActiveTab] = useState('audit');
  const [marketFilter, setMarketFilter] = useState('ALL');
  const [query, setQuery] = useState('');
  const [indStatus, setIndStatus] = useState(null);
  const [healthData, setHealthData] = useState(null);
  const [loadingHealth, setLoadingHealth] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [canonicalStats, setCanonicalStats] = useState(null);
  const [kiteStatus, setKiteStatus] = useState(null);
  const [auditRunning, setAuditRunning] = useState(false);
  const [guardQuery, setGuardQuery] = useState('');
  const mountedRef = useMountedRef();
  const prevRunningRef = useRef(false);
  const prevIndRefreshingRef = useRef(Boolean(indicatorsRefreshing));
  const healthReqIdRef = useRef(0);
  const backdropMouseDownRef = useRef(false);

  useEscapeKey(() => onClose?.(), open);

  const fetchHealth = useCallback(async () => {
    const reqId = ++healthReqIdRef.current;
    setLoadingHealth(true);
    setLoadError('');
    try {
      const r = await apiGet('/api/market/indicators/health', { fresh: true });
      if (!mountedRef.current || reqId !== healthReqIdRef.current) return;
      if (r?.ok) {
        if (r.health) {
          setHealthData(r.health);
          onHealthUpdated?.(r.health);
        }
        if (r.canonical) setCanonicalStats(r.canonical);
      } else if (!r?.aborted) {
        setLoadError(r?.error || 'Could not load indicator integrity status.');
      }
    } catch {
      if (mountedRef.current && reqId === healthReqIdRef.current) {
        setLoadError('Could not load indicator integrity status.');
      }
    } finally {
      if (mountedRef.current && reqId === healthReqIdRef.current) setLoadingHealth(false);
    }
  }, [mountedRef, onHealthUpdated]);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setGuardQuery('');
    setMarketFilter('ALL');
  }, [open]);

  // Initial status + live integrity health + Kite Connect status fetch on open (or after external refresh)
  useEffect(() => {
    if (!open) {
      healthReqIdRef.current += 1;
      setLoadingHealth(false);
      return undefined;
    }
    let alive = true;
    apiGet('/api/market/indicators/status', { fresh: true }).then((r) => {
      if (alive && r?.ok) setIndStatus(r);
    });
    fetchHealth();
    apiGet('/api/kite/status', { fresh: true }).then((r) => {
      if (!alive) return;
      if (r?.ok && r.kite) setKiteStatus(r.kite);
      else setKiteStatus(null);
    }).catch(() => {
      if (alive) setKiteStatus(null);
    });
    return () => {
      alive = false;
      healthReqIdRef.current += 1;
    };
  }, [open, indicatorsRefreshing, fetchHealth]);

  const handleRunAudit = async () => {
    if (auditRunning) return;
    const reqId = ++healthReqIdRef.current;
    setLoadingHealth(false);
    setAuditRunning(true);
    setLoadError('');
    try {
      const r = await apiPost('/api/market/indicators/audit', {});
      if (!mountedRef.current || reqId !== healthReqIdRef.current) return;
      if (r?.ok) {
        if (r.health) {
          setHealthData(r.health);
          onHealthUpdated?.(r.health);
        }
        if (r.canonical) setCanonicalStats(r.canonical);
      } else if (!r?.aborted) {
        setLoadError(r?.error || 'Could not run indicator integrity audit.');
      }
    } finally {
      if (mountedRef.current) setAuditRunning(false);
    }
  };

  // Serialized 4s status poll only while an indicator refresh is actively running;
  // automatically re-fetches health as soon as a running sync finishes.
  useEffect(() => {
    const isRunning = Boolean(indStatus?.running || indicatorsRefreshing);
    const indRefJustEnded = prevIndRefreshingRef.current && !indicatorsRefreshing;
    if (open && prevRunningRef.current && !isRunning && !indRefJustEnded) {
      fetchHealth();
    }
    prevRunningRef.current = isRunning;
    prevIndRefreshingRef.current = Boolean(indicatorsRefreshing);
  }, [open, indStatus?.running, indicatorsRefreshing, fetchHealth]);

  useEffect(() => {
    if (!open || (!indStatus?.running && !indicatorsRefreshing)) return undefined;
    let alive = true;
    let inFlight = false;
    const timer = setInterval(() => {
      if (!alive || inFlight) return;
      inFlight = true;
      apiGet('/api/market/indicators/status', { fresh: true })
        .then((r) => {
          if (alive && r?.ok) setIndStatus(r);
        })
        .finally(() => {
          inFlight = false;
        });
    }, 4000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [open, indicatorsRefreshing, indStatus?.running]);

  const stats = useMemo(() => {
    const list = Array.isArray(portfolio?.holdings) ? portfolio.holdings : [];
    let inCount = 0;
    let usCount = 0;
    for (const h of list) {
      if (isUsHolding(h)) usCount += 1;
      else inCount += 1;
    }
    const safeFx = safePositiveFx(fxRate, 86);
    const fxSource = portfolio?.summary?.usdInrSource || 'Yahoo Finance (INR=X)';
    const syncedAt = pricesUpdatedAt || pricesMeta?.updatedAt || portfolio?.summary?.pricesUpdatedAt || null;
    return {
      totalHoldings: list.length,
      inCount,
      usCount,
      safeFx,
      fxSource,
      syncedAt,
      totalIndicators: FUNDAMENTAL_IDS.length + TECHNICAL_IDS.length,
      fundIndicators: FUNDAMENTAL_IDS.length,
      techIndicators: TECHNICAL_IDS.length,
    };
  }, [portfolio, fxRate, pricesUpdatedAt, pricesMeta]);

  const filteredSources = useMemo(() => {
    const q = query.trim().toLowerCase();
    return DATA_SOURCES_LIST.filter((src) => {
      if (marketFilter !== 'ALL') {
        const matchesGroup = Array.isArray(src.filterGroups)
          ? src.filterGroups.includes(marketFilter)
          : src.filterGroup === marketFilter;
        if (!matchesGroup) return false;
      }
      if (!q) return true;
      const hay = `${src.category} ${src.market} ${src.primary} ${src.fallback} ${src.cadence} ${src.detail}`.toLowerCase();
      return hay.includes(q);
    });
  }, [marketFilter, query]);

  if (!open) return null;

  return (
    <div
      className="drawer-backdrop guidebook-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="data-sources-drawer-title"
      onMouseDown={(e) => {
        backdropMouseDownRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (backdropMouseDownRef.current && e.target === e.currentTarget) onClose?.();
        backdropMouseDownRef.current = false;
      }}
    >
      <div className="drawer guidebook-drawer data-sources-drawer">
        <div className="drawer-head guidebook-head">
          <div className="guidebook-head-main">
            <div className="guidebook-icon-badge data-sources-icon-badge" aria-hidden="true">
              <ShieldCheck size={18} />
            </div>
            <div className="guidebook-head-copy">
              <div className="guidebook-eyebrow-row">
                <span className="guidebook-group-pill">Transparency &amp; Audit</span>
                <span className="guidebook-sub-pill">{DATA_SOURCES_LIST.length} Feeds · 7 Integrity Gates</span>
                {kiteStatus?.sessionActive && (
                  <span
                    className="data-source-verified-pill"
                    title={kiteStatus.expiresHint || 'Official Zerodha Kite Connect session is active for Indian live prices, 5m intraday, holdings & 1D daily history'}
                  >
                    <CheckCircle2 size={11} aria-hidden="true" />
                    <span>Kite Active{kiteStatus.userId ? ` (${kiteStatus.userId})` : ''}</span>
                  </span>
                )}
              </div>
              <h2 id="data-sources-drawer-title">Data Sources &amp; Validation</h2>
              <div className="drawer-sub">
                Where Meridian pulls market prices, OHLCV bars, and fundamentals — and every check verifying them.
              </div>
            </div>
          </div>
          <button
            type="button"
            className="btn btn-sm btn-ghost guidebook-close-btn"
            onClick={onClose}
            aria-label="Close data sources and validation"
          >
            <X size={16} />
          </button>
        </div>

        <div className="data-sources-kpi-strip" role="region" aria-label="Live coverage summary">
          <div className="data-sources-kpi">
            <span className="data-sources-kpi-lbl">Portfolio Tracked</span>
            <strong className="num">{stats.totalHoldings} holdings</strong>
            <span className="data-sources-kpi-sub">{stats.inCount} IN · {stats.usCount} US</span>
          </div>
          <div className="data-sources-kpi">
            <span className="data-sources-kpi-lbl">Canonical Master</span>
            <strong className="num">
              {canonicalStats?.total ? `${canonicalStats.total.toLocaleString('en-IN')} stocks` : '1,050+ stocks'}
            </strong>
            <span className="data-sources-kpi-sub">
              {canonicalStats?.asOfIn || canonicalStats?.asOfUs
                ? `IN ${canonicalStats.asOfIn || '-'} · US ${canonicalStats.asOfUs || '-'}`
                : 'Nifty 500 + Nasdaq 100 / S&P 500'}
            </span>
          </div>
          <div className="data-sources-kpi">
            <span className="data-sources-kpi-lbl">Integrity Gate</span>
            <strong className={`num ${healthData ? (healthData.anomalyCount === 0 ? 'pos' : 'neg') : ''}`}>
              {healthData
                ? (healthData.anomalyCount === 0 ? 'Verified · 0 issues' : `${healthData.anomalyCount} anomalies`)
                : `${stats.totalIndicators} indicators`}
            </strong>
            <span className="data-sources-kpi-sub">
              {healthData?.checkedAt
                ? `Audited ${fmtDateTime(healthData.checkedAt)}`
                : (indStatus?.latestRun?.at
                  ? `Synced ${fmtDateTime(indStatus.latestRun.at)}`
                  : 'Auto EOD: IN 19:30 · US 06:30 IST')}
            </span>
          </div>
          <div className="data-sources-kpi">
            <span className="data-sources-kpi-lbl">Live USD/INR FX</span>
            <strong className="num">₹{stats.safeFx.toFixed(2)}</strong>
            <span className="data-sources-kpi-sub" title={stats.fxSource}>
              {stats.syncedAt ? `Synced ${fmtDateTime(stats.syncedAt)}` : stats.fxSource}
            </span>
          </div>
        </div>

        <div className="guidebook-mode-bar">
          <div className="segmented segmented-scroll" role="tablist" aria-label="Data sources and validation sections">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'audit'}
              className={`seg-btn ${activeTab === 'audit' ? 'active' : ''}`}
              onClick={() => setActiveTab('audit')}
            >
              <ShieldCheck size={13} />
              <span>
                Integrity Audit{healthData ? ` (${healthData.anomalyCount === 0 ? '0' : healthData.anomalyCount})` : ''}
              </span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'sources'}
              className={`seg-btn ${activeTab === 'sources' ? 'active' : ''}`}
              onClick={() => setActiveTab('sources')}
            >
              <Database size={13} />
              <span>Sources ({DATA_SOURCES_LIST.length})</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'validation'}
              className={`seg-btn ${activeTab === 'validation' ? 'active' : ''}`}
              onClick={() => setActiveTab('validation')}
            >
              <CheckCircle2 size={13} />
              <span>Rules ({VALIDATION_PILLARS.length})</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'methodology'}
              className={`seg-btn ${activeTab === 'methodology' ? 'active' : ''}`}
              onClick={() => setActiveTab('methodology')}
            >
              <FileCheck2 size={13} />
              <span>Formulas</span>
            </button>
          </div>
          <div style={{ display: 'inline-flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
            {isAdmin && (
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                disabled={auditRunning}
                onClick={handleRunAudit}
                title="Run all 7 live SQLite indicator integrity gates across all canonical instruments"
              >
                <ShieldCheck size={13} className={auditRunning ? 'spin' : ''} />
                <span>{auditRunning ? 'Auditing...' : 'Run live audit'}</span>
              </button>
            )}
            {onRefreshIndicators && (
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                disabled={indicatorsRefreshing || Boolean(indStatus?.running)}
                onClick={() => onRefreshIndicators({ market: 'ALL' })}
                title="Recompute all 49 portfolio indicators now (also auto-runs daily EOD: India 19:30 IST · US 06:30 IST)"
              >
                <RefreshCw size={13} className={indicatorsRefreshing || indStatus?.running ? 'spin' : ''} />
                <span>{indicatorsRefreshing || indStatus?.running ? 'Refreshing...' : 'Refresh'}</span>
              </button>
            )}
          </div>
        </div>

        <div className="drawer-body guidebook-body">
          {activeTab === 'audit' && (
            <DataSourcesAuditTab
              healthData={healthData}
              loadingHealth={loadingHealth}
              loadError={loadError}
              guardQuery={guardQuery}
              setGuardQuery={setGuardQuery}
              onRunAudit={isAdmin ? handleRunAudit : null}
              onRetryHealth={fetchHealth}
              auditRunning={auditRunning}
            />
          )}
          {activeTab === 'sources' && (
            <div className="data-sources-section">
              {kiteStatus?.configured && (
                <article className="data-source-card" style={{ marginBottom: 10 }}>
                  <div className="data-source-card-head">
                    <div className="data-source-card-title">
                      {kiteStatus.sessionActive ? (
                        <CheckCircle2 size={14} className="pos" aria-hidden="true" />
                      ) : (
                        <Info size={14} className="data-source-info-ico" aria-hidden="true" />
                      )}
                      <strong>
                        {kiteStatus.sessionActive
                          ? `Zerodha Kite Connect Primary Active${kiteStatus.userId ? ` (${kiteStatus.userId})` : ''}`
                          : 'Zerodha Kite Connect Configured (Daily Sign-in Required)'}
                      </strong>
                    </div>
                    <span className={kiteStatus.sessionActive ? 'data-source-verified-pill' : 'guidebook-count-pill'}>
                      <span>{kiteStatus.sessionActive ? (kiteStatus.expiresHint || 'Active today') : 'Using public fallbacks'}</span>
                    </span>
                  </div>
                  <p className="data-source-detail" style={{ marginTop: 4 }}>
                    {kiteStatus.sessionActive
                      ? 'Official api.kite.trade / wss://ws.kite.trade feeds are active for Indian live quotes, WebSocket streaming, Nifty 50 5m intraday candles, Zerodha holdings, and split-adjusted 1D daily history. Indian fundamentals (Screener.in/TickerTape) and US equities (Yahoo/Nasdaq) are not offered by Kite Connect and remain guarded by the 7-gate audit.'
                      : 'Sign in via Account (or Mobile Menu) → Connected brokers → Zerodha Kite to switch Indian live quotes, WebSocket streaming, 5m intraday candles, holdings, and 1D daily history to official Zerodha Kite Connect feeds.'}
                  </p>
                </article>
              )}
              <div className="data-sources-toolbar">
                <div className="data-sources-search">
                  <Search size={13} aria-hidden="true" />
                  <input
                    type="search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Filter feeds (e.g., Kite, NSE, Screener, Yahoo, AMFI, FX)..."
                    aria-label="Filter data sources"
                  />
                </div>
                <div className="data-sources-filter-pills" role="group" aria-label="Filter by market">
                  {DATA_SOURCE_FILTERS.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      aria-pressed={marketFilter === f.id}
                      className={`data-sources-pill ${marketFilter === f.id ? 'active' : ''}`}
                      onClick={() => setMarketFilter(f.id)}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              {filteredSources.length === 0 ? (
                <div className="muted" style={{ padding: '18px 4px', fontSize: 'var(--text-sm)' }}>
                  No matching data sources for &ldquo;{query}&rdquo;.
                </div>
              ) : (
                <div className="data-sources-card-list">
                  {filteredSources.map((src) => (
                    <article key={src.id} className="data-source-card">
                      <div className="data-source-card-head">
                        <div className="data-source-card-title">
                          <strong>{src.category}</strong>
                          <span className="guidebook-count-pill">{src.market}</span>
                        </div>
                        <span className="data-source-cadence">{src.cadence}</span>
                      </div>
                      <dl className="data-source-dl">
                        <div>
                          <dt>Primary</dt>
                          <dd>{src.primary}</dd>
                        </div>
                        <div>
                          <dt>Fallback / Tie-break</dt>
                          <dd>{src.fallback}</dd>
                        </div>
                      </dl>
                      <p className="data-source-detail">{src.detail}</p>
                    </article>
                  ))}
                </div>
              )}
            </div>
          )}

          {activeTab === 'validation' && (
            <div className="data-sources-section">
              <div className="data-sources-card-list">
                {VALIDATION_PILLARS.map((pillar) => (
                  <article key={pillar.id} className="data-source-card">
                    <div className="data-source-card-head">
                      <div className="data-source-card-title">
                        <strong>{pillar.title}</strong>
                      </div>
                      <span className="data-source-verified-pill">
                        <CheckCircle2 size={12} aria-hidden="true" />
                        <span>{pillar.badge}</span>
                      </span>
                    </div>
                    <p className="data-source-summary">{pillar.summary}</p>
                    <ul className="data-source-check-list">
                      {pillar.checks.map((chk, idx) => (
                        <li key={idx}>
                          <CheckCircle2 size={13} className="data-source-check-ico" aria-hidden="true" />
                          <span>{chk}</span>
                        </li>
                      ))}
                    </ul>
                  </article>
                ))}
              </div>
            </div>
          )}

          {activeTab === 'methodology' && (
            <div className="data-sources-section">
              <article className="data-source-card">
                <div className="data-source-card-head">
                  <div className="data-source-card-title">
                    <strong>100-Point Scoring &amp; Signal Thresholds</strong>
                  </div>
                  <span className="guidebook-count-pill">Balanced 60F / 40T</span>
                </div>
                <p className="data-source-summary">
                  Every stock score satisfies <strong>Fund + Tech = Total</strong> across Balanced, GARP, Deep Value,
                  Momentum, and Quality &amp; Dividend profiles with unified bands:
                </p>
                <div className="data-source-band-row">
                  <span className="sig-pill sig-strong-buy">74–100 Strong Buy</span>
                  <span className="sig-pill sig-buy">60–73 Buy</span>
                  <span className="sig-pill sig-hold">46–59 Hold</span>
                  <span className="sig-pill sig-sell">32–45 Sell</span>
                  <span className="sig-pill sig-strong-sell">0–31 Strong Sell</span>
                </div>
              </article>

              <article className="data-source-card">
                <div className="data-source-card-head">
                  <div className="data-source-card-title">
                    <strong>Derived Ratio Formulas</strong>
                  </div>
                  <span className="guidebook-count-pill">{DERIVED_FORMULA_REFERENCE.length} exact identities</span>
                </div>
                <div className="data-source-formula-list">
                  {DERIVED_FORMULA_REFERENCE.map((item) => (
                    <div key={item.name} className="data-source-formula-row">
                      <div className="data-source-formula-top">
                        <strong>{item.name}</strong>
                        <code className="data-source-formula-code">{item.formula}</code>
                      </div>
                      <div className="data-source-formula-note">{item.note}</div>
                    </div>
                  ))}
                </div>
              </article>

              <div className="data-sources-card-list">
                {METHODOLOGY_NOTES.map((note) => (
                  <article key={note.title} className="data-source-card data-source-note-card">
                    <div className="data-source-card-title" style={{ marginBottom: 4 }}>
                      <Info size={14} className="data-source-info-ico" aria-hidden="true" />
                      <strong>{note.title}</strong>
                    </div>
                    <p className="data-source-detail" style={{ marginTop: 0 }}>{note.body}</p>
                  </article>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
