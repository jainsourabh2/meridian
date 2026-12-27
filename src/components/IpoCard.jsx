import React, { useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
} from 'lucide-react';
import { fmtPrice, fmtShortDate as fmtIsoDate, safeHttpsUrl } from '../utils/format';
import { effectiveIpoStatus as effectiveStatus, safePositiveFx } from '../utils/planningMath';

const fmtDate = (iso) => (typeof iso === 'string' && iso.trim() ? fmtIsoDate(iso.trim()) : 'TBA');
const fmtShortDate = (iso) => (typeof iso === 'string' && iso.trim() ? fmtIsoDate(iso.trim()).replace(/ \d{4}$/, '') : 'TBA');

const STATUS_META = {
  open: { label: 'Open now', cls: 'ipo-st-open' },
  upcoming: { label: 'Upcoming', cls: 'ipo-st-upcoming' },
  closed: { label: 'Closed', cls: 'ipo-st-closed' },
  listed: { label: 'Listed', cls: 'ipo-st-listed' },
};

const ALLOWED_IPO_APPLY_HOSTS = new Set([
  'kite.zerodha.com',
  'zerodha.com',
  'www.nseindia.com',
  'www.bseindia.com',
]);

function resolveSafeApplyTarget(rawUrl) {
  const safe = safeHttpsUrl(rawUrl);
  if (!safe) return null;
  try {
    const u = new URL(safe);
    const host = u.hostname.toLowerCase();
    if (!ALLOWED_IPO_APPLY_HOSTS.has(host)) return null;
    return { url: safe, host };
  } catch {
    return null;
  }
}

export default function IpoCard({ ipo, usCurrency, fxRate }) {
  const [expanded, setExpanded] = useState(false);
  const safeFx = safePositiveFx(fxRate, 86);
  const st = effectiveStatus(ipo);
  const meta = STATUS_META[st] || STATUS_META.upcoming;
  const isUs = ipo.market === 'US';
  const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
  const closesToday = st === 'open' && ipo.closeDate === today;
  const safeStrengths = Array.isArray(ipo.strengths)
    ? ipo.strengths.filter((s) => typeof s === 'string' && s.trim().length > 0).map((s) => s.trim().slice(0, 500))
    : [];
  const safeRisks = Array.isArray(ipo.risks)
    ? ipo.risks.filter((r) => typeof r === 'string' && r.trim().length > 0).map((r) => r.trim().slice(0, 500))
    : [];
  const applyTarget = !isUs ? resolveSafeApplyTarget(ipo.applyUrl) : null;
  const isKiteHost = Boolean(applyTarget && (applyTarget.host === 'kite.zerodha.com' || applyTarget.host === 'zerodha.com'));

  const pLow = ipo.priceLow != null && ipo.priceLow !== '' ? Number(ipo.priceLow) : NaN;
  const pHigh = ipo.priceHigh != null && ipo.priceHigh !== '' ? Number(ipo.priceHigh) : NaN;
  const priceSub =
    isUs && usCurrency === 'INR' && Number.isFinite(pLow) && pLow > 0
      ? Number.isFinite(pHigh) && pHigh > 0 && pHigh !== pLow
        ? `≈ ${fmtPrice(pLow * safeFx)} – ${fmtPrice(pHigh * safeFx)}`
        : `≈ ${fmtPrice(pLow * safeFx)}`
      : null;

  const dateRange =
    ipo.openDate && ipo.closeDate
      ? `${fmtShortDate(ipo.openDate)} – ${fmtDate(ipo.closeDate)}`
      : ipo.openDate
      ? `${fmtDate(ipo.openDate)} (tentative)`
      : 'Early 2027 (TBA)';

  const timeline = isUs
    ? [{ label: 'Expected pricing / debut', date: ipo.openDate || ipo.listingDate }]
    : [
        { label: 'Open', date: ipo.openDate },
        { label: 'Close', date: ipo.closeDate },
        { label: 'Allotment', date: ipo.allotmentDate },
        { label: 'Refund / Demat', date: ipo.refundDate },
        { label: 'Listing', date: ipo.listingDate },
      ];

  return (
    <article className={`ipo-card ${st === 'open' ? 'ipo-card-open' : ''}`}>
      <div
        className="ipo-card-head"
        onClick={() => setExpanded((e) => !e)}
      >
        <div style={{ minWidth: 0, flex: 1 }}>
          <div className="ipo-badges">
            <span className={`ipo-st ${meta.cls}`}>{closesToday ? 'Closes today' : meta.label}</span>
            <span className={`mkt-tag ${isUs ? 'mkt-tag-us' : 'mkt-tag-in'}`}>
              {isUs ? 'US' : 'IN'} · {ipo.exch}
            </span>
            {ipo.board && <span className="ipo-board">{ipo.board}</span>}
            {ipo.gmp && (
              <span className="ipo-gmp num" title="Unofficial indicative Grey Market Premium">
                GMP {ipo.gmp}
              </span>
            )}
          </div>
          <h3 className="ipo-title">
            {ipo.name}
            {ipo.sym && <span className="ipo-sym num">{ipo.sym}</span>}
          </h3>
          {ipo.sector && (
            <div className="muted" style={{ fontSize: 'var(--text-xs)', marginTop: 2 }}>
              <Building2 size={12} style={{ verticalAlign: '-1px', marginRight: 4 }} />
              {ipo.sector}
            </div>
          )}
        </div>
        <button
          type="button"
          className="btn btn-ghost"
          aria-expanded={expanded}
          aria-label={expanded ? `Collapse ${ipo.name} IPO details` : `Expand ${ipo.name} IPO details`}
          onClick={(e) => {
            e.stopPropagation();
            setExpanded((v) => !v);
          }}
          style={{ flexShrink: 0 }}
        >
          {expanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
        </button>
      </div>

      <div className="ipo-metrics num">
        <div>
          <span className="ipo-m-label">{isUs ? 'Price range' : 'Price band'}</span>
          <strong>{ipo.priceBand || 'TBA'}</strong>
          {priceSub && <span className="muted" style={{ fontSize: '0.68rem' }}>{priceSub}</span>}
        </div>
        <div>
          <span className="ipo-m-label">Issue size</span>
          <strong>{ipo.issueSize || 'TBA'}</strong>
          {ipo.faceValue && <span className="muted" style={{ fontSize: '0.68rem' }}>FV {ipo.faceValue}</span>}
        </div>
        <div>
          <span className="ipo-m-label">{isUs ? 'Expected date' : 'Bidding dates'}</span>
          <strong>{dateRange}</strong>
          {!isUs && ipo.listingDate && (
            <span className="muted" style={{ fontSize: '0.68rem' }}>Lists {fmtShortDate(ipo.listingDate)}</span>
          )}
        </div>
        <div>
          <span className="ipo-m-label">{isUs ? 'Min. order' : 'Lot / Min. invest'}</span>
          <strong>
            {isUs
              ? '1+ share'
              : ipo.lotSize != null && ipo.lotSize !== '' && typeof ipo.lotSize !== 'boolean' && Number.isFinite(Number(ipo.lotSize)) && Number(ipo.lotSize) > 0
              ? `${Number(ipo.lotSize).toLocaleString('en-IN')} sh`
              : 'TBA'}
          </strong>
          {ipo.minInvestment && <span className="muted" style={{ fontSize: '0.68rem' }}>{ipo.minInvestment}</span>}
        </div>
      </div>

      {ipo.subscription && typeof ipo.subscription === 'object' && (
        <div className="ipo-sub-bar num">
          <span className="muted" style={{ fontSize: '0.72rem', fontWeight: 600 }}>Subscription:</span>
          {ipo.subscription.qib != null && <span>QIB <strong>{ipo.subscription.qib}x</strong></span>}
          {ipo.subscription.nii != null && <span>NII <strong>{ipo.subscription.nii}x</strong></span>}
          {ipo.subscription.retail != null && <span>Retail <strong>{ipo.subscription.retail}x</strong></span>}
          {ipo.subscription.total != null && <span className="pos">Total <strong>{ipo.subscription.total}x</strong></span>}
        </div>
      )}

      {expanded && (
        <div className="ipo-details">
          <div className="ipo-detail-block">
            <div className="ipo-detail-label">
              <Calendar size={12} style={{ verticalAlign: '-1px', marginRight: 4 }} />
              Tentative timeline
            </div>
            <div className="ipo-timeline">
              {timeline.map((step) => {
                const isIso = typeof step.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(step.date);
                const done = isIso && today > step.date;
                const active = isIso && today === step.date;
                return (
                  <div key={step.label} className={`ipo-tl-step ${done ? 'done' : ''} ${active ? 'active' : ''}`}>
                    <span className="ipo-tl-dot" />
                    <span className="ipo-tl-name">{step.label}</span>
                    <span className="ipo-tl-date num">{fmtDate(step.date)}</span>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="ipo-meta-grid">
            {ipo.freshIssue && (
              <div><span className="ipo-m-label">Fresh issue</span><div>{ipo.freshIssue}</div></div>
            )}
            {ipo.ofsIssue && (
              <div><span className="ipo-m-label">Offer for Sale (OFS)</span><div>{ipo.ofsIssue}</div></div>
            )}
            {ipo.valuation && (
              <div><span className="ipo-m-label">Valuation / Note</span><div>{ipo.valuation}</div></div>
            )}
            {ipo.leadManagers && (
              <div>
                <span className="ipo-m-label">{isUs ? 'Lead underwriters' : 'Lead managers (BRLM)'}</span>
                <div>{ipo.leadManagers}</div>
              </div>
            )}
            {ipo.registrar && (
              <div><span className="ipo-m-label">Registrar</span><div>{ipo.registrar}</div></div>
            )}
          </div>

          {ipo.about && (
            <div className="ipo-detail-block">
              <div className="ipo-detail-label">About the company</div>
              <p className="ipo-prose">{ipo.about}</p>
            </div>
          )}

          {ipo.objectives && (
            <div className="ipo-detail-block">
              <div className="ipo-detail-label">Objectives of the issue</div>
              <p className="ipo-prose">{ipo.objectives}</p>
            </div>
          )}

          {(safeStrengths.length > 0 || safeRisks.length > 0) && (
            <div className="ipo-pros-cons">
              {safeStrengths.length > 0 && (
                <div className="ipo-pc-box ipo-pc-pro">
                  <div className="ipo-pc-title"><CheckCircle2 size={13} /> Key strengths</div>
                  <ul>{safeStrengths.map((s, i) => <li key={i}>{s}</li>)}</ul>
                </div>
              )}
              {safeRisks.length > 0 && (
                <div className="ipo-pc-box ipo-pc-con">
                  <div className="ipo-pc-title"><AlertTriangle size={13} /> Key risks</div>
                  <ul>{safeRisks.map((r, i) => <li key={i}>{r}</li>)}</ul>
                </div>
              )}
            </div>
          )}

          {applyTarget && (st === 'open' || st === 'upcoming') && (
            <div className="ipo-card-actions" style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <a href={applyTarget.url} target="_blank" rel="noopener noreferrer" className="btn btn-primary">
                {isKiteHost
                  ? (st === 'open' ? 'Apply on Kite' : 'View on Kite IPOs')
                  : (st === 'open' ? 'View IPO on exchange' : 'View IPO details')}{' '}
                <ExternalLink size={13} />
              </a>
              <span className="muted num" style={{ fontSize: 'var(--text-xs)' }}>
                Opens {applyTarget.host}
              </span>
            </div>
          )}
        </div>
      )}
    </article>
  );
}
