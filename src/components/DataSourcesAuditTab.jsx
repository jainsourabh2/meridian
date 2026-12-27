import React, { useMemo } from 'react';
import { AlertTriangle, CheckCircle2, Search } from 'lucide-react';

export default function DataSourcesAuditTab({
  healthData,
  loadingHealth = false,
  loadError = '',
  guardQuery,
  setGuardQuery,
  onRunAudit,
  onRetryHealth,
  auditRunning = false,
}) {
  const checks = Array.isArray(healthData?.checks) ? healthData.checks : [];
  const guardedAll = Array.isArray(healthData?.guardedSymbols) ? healthData.guardedSymbols : [];
  const quarantinedCount = Number(healthData?.quarantinedCount || 0);

  const filteredGuarded = useMemo(() => {
    const q = guardQuery.trim().toLowerCase();
    if (!q) return guardedAll;
    return guardedAll.filter((g) =>
      `${g.sym} ${g.name} ${g.market} ${(g.flags || []).join(' ')} ${(g.reasons || []).join(' ')}`.toLowerCase().includes(q)
    );
  }, [guardedAll, guardQuery]);

  const visibleGuarded = filteredGuarded.slice(0, 25);

  return (
    <div className="data-sources-section">
      <article className="data-source-card">
        <div className="data-source-card-head">
          <div className="data-source-card-title">
            {healthData?.anomalyCount === 0 ? (
              <CheckCircle2 size={15} className="pos" aria-hidden="true" />
            ) : (
              <AlertTriangle size={15} className={loadError || (healthData && healthData.anomalyCount > 0) ? 'neg' : 'muted'} aria-hidden="true" />
            )}
            <strong>
              {loadingHealth && !healthData
                ? 'Loading Live Integrity Audit...'
                : loadError && !healthData
                ? loadError
                : healthData
                ? (healthData.anomalyCount === 0
                  ? `All ${checks.length} Integrity Gates Passed · 0 Critical Anomalies`
                  : `${healthData.anomalyCount} Critical Indicator Anomalies Detected`)
                : 'Live Integrity Audit Pending'}
            </strong>
          </div>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <span className="data-source-verified-pill">
              <span>
                {healthData
                  ? `${healthData.totalInstruments} canonical · IN ${healthData.asOfIn || '-'} · US ${healthData.asOfUs || '-'}`
                  : (onRunAudit ? 'Click Run live audit' : 'Audit scheduled')}
              </span>
            </span>
            {healthData && (
              <span className={`guidebook-count-pill ${quarantinedCount > 0 ? 'warn-text' : ''}`}>
                {quarantinedCount === 0 ? '0 quarantined' : `${quarantinedCount} quarantined`}
              </span>
            )}
          </div>
        </div>
        <p className="data-source-summary">
          Every Portfolio, Watchlist, Nifty 50/100/500, and Nasdaq 100/S&amp;P 500 view hydrates from one canonical{' '}
          <code>market_instruments</code> store with typed status flags, 4 write-time bad-data quarantine guards, and
          7 post-sync invariant gates.
        </p>
        <div className="muted" style={{ fontSize: '0.7rem', marginTop: 6, lineHeight: 1.45 }}>
          <strong>Automated IST cadence:</strong> 06:30 US EOD · 08:00 USD/INR FX · 08:15 Global Cues &amp; WhatsApp ·
          08:30 Intraday Trade Book purge · 09:15–15:35 2m Intraday 5m · 19:30 India EOD
        </div>
        {loadError && (
          <div className="auth-alert auth-alert-error" role="alert" style={{ marginTop: 8, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
            <span>{loadError}</span>
            <div style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap' }}>
              {onRetryHealth && (
                <button type="button" className="btn btn-sm" disabled={loadingHealth} onClick={onRetryHealth}>
                  {loadingHealth ? 'Loading...' : 'Retry'}
                </button>
              )}
              {onRunAudit && (
                <button type="button" className="btn btn-sm" disabled={auditRunning} onClick={onRunAudit}>
                  {auditRunning ? 'Auditing...' : 'Retry live audit'}
                </button>
              )}
            </div>
          </div>
        )}
      </article>

      {checks.length > 0 && (
        <div className="data-sources-card-list">
          {checks.map((chk, idx) => (
            <article key={chk.id} className="data-source-card">
              <div className="data-source-card-head">
                <div className="data-source-card-title">
                  {chk.passed ? (
                    <CheckCircle2 size={14} className="pos" aria-hidden="true" />
                  ) : (
                    <AlertTriangle size={14} className="neg" aria-hidden="true" />
                  )}
                  <span className="guidebook-count-pill">Gate {idx + 1}</span>
                  <strong>{chk.title}</strong>
                </div>
                <span className={`data-source-verified-pill ${chk.passed ? '' : 'neg'}`}>
                  <span>{chk.passed ? (chk.checked != null ? `PASS · ${chk.checked} checked` : 'PASS') : `FAIL · ${chk.issueCount} issues`}</span>
                </span>
              </div>
              <p className="data-source-detail" style={{ marginTop: 4 }}>{chk.detail}</p>
              {Array.isArray(chk.issues) && chk.issues.length > 0 && (
                <ul className="data-source-check-list">
                  {chk.issues.map((iss, i) => (
                    <li key={i} className="neg">{iss}</li>
                  ))}
                </ul>
              )}
            </article>
          ))}
        </div>
      )}

      {guardedAll.length > 0 && (
        <article className="data-source-card">
          <div className="data-source-card-head">
            <div className="data-source-card-title">
              <strong>Guarded &amp; Special-Situation Stocks ({guardedAll.length})</strong>
            </div>
            <span className="guidebook-count-pill">Intentional accounting guards</span>
          </div>
          <p className="data-source-summary" style={{ marginBottom: 8 }}>
            These symbols carry explicit typed guards (distorted one-off P/E, loss-maker PAT suppression, ETF neutral floor, high payout, or Nasdaq GAAP fallback) so derived ratios never show misleading values.
          </p>
          <div className="data-sources-search" style={{ marginBottom: 8 }}>
            <Search size={13} aria-hidden="true" />
            <input
              type="search"
              value={guardQuery}
              onChange={(e) => setGuardQuery(e.target.value)}
              placeholder="Filter guarded stocks (e.g., KIRIINDUS, FISV, TTML, GOLDBEES)..."
              aria-label="Filter guarded stocks"
            />
          </div>
          {visibleGuarded.length === 0 ? (
            <div className="muted" style={{ fontSize: 'var(--text-xs)', padding: '6px 2px' }}>
              No guarded stocks match &ldquo;{guardQuery}&rdquo;.
            </div>
          ) : (
            <>
              <div className="guarded-list">
                {visibleGuarded.map((g) => (
                  <div key={`${g.market}:${g.sym}`} className="guarded-row">
                    <div className="guarded-row-head">
                      <strong>{g.sym}</strong>
                      <span className="guidebook-count-pill">{g.market}</span>
                      <span className="muted num" style={{ fontSize: 'var(--text-xs)' }}>
                        P/E {g.pe} · PAT Gr {g.patGrowth}
                      </span>
                      {g.fundSource && <span className="muted" style={{ fontSize: 'var(--text-xs)', marginLeft: 'auto' }}>{g.fundSource}</span>}
                    </div>
                    <div className="muted" style={{ fontSize: 'var(--text-xs)', lineHeight: 1.45 }}>
                      {(g.reasons || []).join(' · ')}
                    </div>
                  </div>
                ))}
              </div>
              {filteredGuarded.length > visibleGuarded.length && (
                <div className="muted" style={{ fontSize: 'var(--text-xs)', marginTop: 8 }}>
                  Showing {visibleGuarded.length} of {filteredGuarded.length} matching guarded stocks. Narrow the search to inspect others.
                </div>
              )}
            </>
          )}
        </article>
      )}
    </div>
  );
}
