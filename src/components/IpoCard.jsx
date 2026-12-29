import React, { useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  PlayCircle,
} from 'lucide-react';
import { fmtPrice, fmtShortDate as fmtIsoDate, safeHttpsUrl } from '../utils/format';
import { effectiveIpoStatus as effectiveStatus, getIstToday, safePositiveFx } from '../utils/planningMath';
import { optNum } from '../utils/safePrimitives';
import IpoVideoAnalysisPanel, {
  getVerdictBadgeMeta,
  resolveSafeYoutubeWatchUrl,
  sanitizeIpoBulletList,
} from './IpoVideoAnalysisPanel';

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
    if (u.port && u.port !== '443') return null;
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
  const today = getIstToday();
  const closesToday = st === 'open' && ipo.closeDate === today;
  const safeStrengths = sanitizeIpoBulletList(ipo.strengths);
  const safeRisks = sanitizeIpoBulletList(ipo.risks);
  const applyTarget = !isUs ? resolveSafeApplyTarget(ipo.applyUrl) : null;
  const isKiteHost = Boolean(applyTarget && (applyTarget.host === 'kite.zerodha.com' || applyTarget.host === 'zerodha.com'));

  const videoSummary = ipo.videoSummary && typeof ipo.videoSummary === 'object' ? ipo.videoSummary : null;
  const videoAnalyses = Array.isArray(ipo.videoAnalyses)
    ? ipo.videoAnalyses.filter((v) => v && resolveSafeYoutubeWatchUrl(v.videoId))
    : [];
  const primaryWatchUrl = videoSummary ? resolveSafeYoutubeWatchUrl(videoSummary.primaryVideoId) : null;
  const verdictMeta = videoSummary ? getVerdictBadgeMeta(videoSummary.verdictCode) : null;

  const pLow = optNum(ipo.priceLow);
  const pHigh = optNum(ipo.priceHigh);
  const lotSizeNum = optNum(ipo.lotSize);
  const subQib = optNum(ipo.subscription?.qib);
  const subNii = optNum(ipo.subscription?.nii);
  const subRetail = optNum(ipo.subscription?.retail);
  const subTotal = optNum(ipo.subscription?.total);
  const hasSubscription = Boolean(ipo.subscription && typeof ipo.subscription === 'object' && (subQib != null || subNii != null || subRetail != null || subTotal != null));

  const priceSub =
    isUs && usCurrency === 'INR' && pLow != null && pLow > 0
      ? pHigh != null && pHigh > 0 && pHigh !== pLow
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
            {videoSummary && verdictMeta && (
              <span
                className={`ipo-vid-badge ${verdictMeta.cls}`}
                title={`${videoSummary.channelName} YouTube IPO Analysis: ${videoSummary.verdictLabel || verdictMeta.shortLabel}`}
              >
                <PlayCircle size={11} /> {videoSummary.verdictLabel || verdictMeta.shortLabel}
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
              : lotSizeNum != null && lotSizeNum > 0
              ? `${lotSizeNum.toLocaleString('en-IN')} sh`
              : 'TBA'}
          </strong>
          {ipo.minInvestment && <span className="muted" style={{ fontSize: '0.68rem' }}>{ipo.minInvestment}</span>}
        </div>
      </div>

      {hasSubscription && (
        <div className="ipo-sub-bar num">
          <span className="muted" style={{ fontSize: '0.72rem', fontWeight: 600 }}>Subscription:</span>
          {subQib != null && <span>QIB <strong>{subQib}x</strong></span>}
          {subNii != null && <span>NII <strong>{subNii}x</strong></span>}
          {subRetail != null && <span>Retail <strong>{subRetail}x</strong></span>}
          {subTotal != null && <span className="pos">Total <strong>{subTotal}x</strong></span>}
        </div>
      )}

      {videoSummary && !expanded && (
        <div
          className="ipo-vid-preview"
          onClick={() => setExpanded(true)}
        >
          <div className="ipo-vid-preview-head">
            <button
              type="button"
              className="ipo-vid-author"
              style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer', font: 'inherit', textAlign: 'left' }}
              onClick={(e) => {
                e.stopPropagation();
                setExpanded(true);
              }}
              aria-label={`Expand ${ipo.name} analyst video review by ${videoSummary.channelName}`}
            >
              <PlayCircle size={13} aria-hidden="true" />
              <strong>{videoSummary.channelName}</strong>
              <span className="muted">({videoSummary.videoCount} video{videoSummary.videoCount > 1 ? 's' : ''})</span>
            </button>
            <div className="ipo-vid-chips num">
              {videoSummary.expectedListingGain && (
                <span className="ipo-vid-chip">Est. Listing: <strong>{videoSummary.expectedListingGain}</strong></span>
              )}
              {primaryWatchUrl && (
                <a
                  href={primaryWatchUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="ipo-vid-link"
                  onClick={(e) => e.stopPropagation()}
                >
                  Watch <ExternalLink size={11} aria-hidden="true" />
                </a>
              )}
            </div>
          </div>
          <p className="ipo-vid-preview-text">{videoSummary.summary}</p>
        </div>
      )}

      {expanded && (
        <div className="ipo-details">
          <IpoVideoAnalysisPanel
            videoSummary={videoSummary}
            videoAnalyses={videoAnalyses}
            verdictMeta={verdictMeta}
            fmtDate={fmtDate}
          />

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
                  <div className="ipo-pc-title"><CheckCircle2 size={13} aria-hidden="true" /> Key strengths (RHP)</div>
                  <ul>{safeStrengths.map((s, i) => <li key={`str-${i}-${s.slice(0, 24)}`}>{s}</li>)}</ul>
                </div>
              )}
              {safeRisks.length > 0 && (
                <div className="ipo-pc-box ipo-pc-con">
                  <div className="ipo-pc-title"><AlertTriangle size={13} aria-hidden="true" /> Key risks (RHP)</div>
                  <ul>{safeRisks.map((r, i) => <li key={`rsk-${i}-${r.slice(0, 24)}`}>{r}</li>)}</ul>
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
