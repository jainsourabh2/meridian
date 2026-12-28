import React from 'react';
import { AlertTriangle, CheckCircle2, ExternalLink, PlayCircle, Sparkles } from 'lucide-react';
import { optNum } from '../utils/safePrimitives';

const VALID_YT_ID_RE = /^[A-Za-z0-9_-]{11}$/;

const VIDEO_TYPE_LABELS = {
  review: 'IPO Review',
  comparison: 'IPO Comparison',
  listing_strategy: 'Listing Day Strategy',
};

export function resolveSafeYoutubeWatchUrl(videoId) {
  const id = typeof videoId === 'string' ? videoId.trim() : '';
  return VALID_YT_ID_RE.test(id) ? `https://www.youtube.com/watch?v=${id}` : null;
}

export function getVerdictBadgeMeta(code) {
  switch (String(code || '').toUpperCase()) {
    case 'APPLY_BOTH':
    case 'APPLY_LONG_TERM':
    case 'APPLY_LISTING':
      return { cls: 'ipo-vid-verdict-apply', shortLabel: 'Apply' };
    case 'AVOID':
      return { cls: 'ipo-vid-verdict-avoid', shortLabel: 'Avoid' };
    case 'WAIT_DAY3':
      return { cls: 'ipo-vid-verdict-wait', shortLabel: 'Wait Day 3' };
    default:
      return { cls: 'ipo-vid-verdict-wait', shortLabel: 'Neutral' };
  }
}

export function sanitizeIpoBulletList(raw, maxLen = 500) {
  return Array.isArray(raw)
    ? raw.filter((s) => typeof s === 'string' && s.trim().length > 0).map((s) => s.trim().slice(0, maxLen))
    : [];
}

function fmtDuration(sec) {
  const n = optNum(sec);
  if (n == null || n <= 0) return '';
  const m = Math.floor(n / 60);
  const s = Math.floor(n % 60);
  return `${m}m ${String(s).padStart(2, '0')}s`;
}

export default function IpoVideoAnalysisPanel({ videoSummary, videoAnalyses, verdictMeta, fmtDate }) {
  if (!videoSummary) return null;
  const vidPositives = sanitizeIpoBulletList(videoSummary.keyPositives);
  const vidRisks = sanitizeIpoBulletList(videoSummary.keyRisks);

  return (
    <div className="ipo-vid-panel">
      <div className="ipo-vid-panel-head">
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <PlayCircle size={15} className="ipo-vid-icon" aria-hidden="true" />
          <span className="ipo-detail-label" style={{ marginBottom: 0 }}>
            Analyst Video Review · {videoSummary.channelName} ({videoSummary.channelHandle})
          </span>
          {videoSummary.analysisSource === 'llm_transcript' && (
            <span className="ipo-vid-src-tag">
              <Sparkles size={10} aria-hidden="true" /> Transcript Analyzed
            </span>
          )}
        </div>
        {verdictMeta && (
          <span className={`ipo-vid-badge ${verdictMeta.cls}`}>
            {videoSummary.verdictLabel || verdictMeta.shortLabel}
          </span>
        )}
      </div>

      {(videoSummary.expectedListingGain || videoSummary.expectedSubscription || videoSummary.gmpMentioned) && (
        <div className="ipo-vid-kpis num">
          {videoSummary.expectedListingGain && (
            <div>
              <span className="ipo-m-label">Analyst Est. Listing Gain</span>
              <strong>{videoSummary.expectedListingGain}</strong>
            </div>
          )}
          {videoSummary.expectedSubscription && (
            <div>
              <span className="ipo-m-label">Subscription View</span>
              <strong>{videoSummary.expectedSubscription}</strong>
            </div>
          )}
          {videoSummary.gmpMentioned && (
            <div>
              <span className="ipo-m-label">GMP Cited in Video</span>
              <strong>{videoSummary.gmpMentioned}</strong>
            </div>
          )}
        </div>
      )}

      <p className="ipo-prose">{videoSummary.summary}</p>

      {videoSummary.listingStrategy && (
        <div className="ipo-vid-strategy">
          <div className="ipo-detail-label" style={{ marginBottom: 4 }}>Listing Day Strategy</div>
          <p className="ipo-prose">{videoSummary.listingStrategy}</p>
        </div>
      )}

      {(vidPositives.length > 0 || vidRisks.length > 0) && (
        <div className="ipo-pros-cons">
          {vidPositives.length > 0 && (
            <div className="ipo-pc-box ipo-pc-pro">
              <div className="ipo-pc-title"><CheckCircle2 size={13} aria-hidden="true" /> Video Positives</div>
              <ul>{vidPositives.map((s, i) => <li key={`vp-${i}-${s.slice(0, 24)}`}>{s}</li>)}</ul>
            </div>
          )}
          {vidRisks.length > 0 && (
            <div className="ipo-pc-box ipo-pc-con">
              <div className="ipo-pc-title"><AlertTriangle size={13} aria-hidden="true" /> Video Red Flags</div>
              <ul>{vidRisks.map((r, i) => <li key={`vr-${i}-${r.slice(0, 24)}`}>{r}</li>)}</ul>
            </div>
          )}
        </div>
      )}

      {videoAnalyses.length > 0 && (
        <div className="ipo-vid-list">
          <div className="ipo-detail-label" style={{ marginBottom: 4 }}>
            Source Video{videoAnalyses.length > 1 ? 's' : ''} Analyzed
          </div>
          {videoAnalyses.map((v) => {
            const watchUrl = resolveSafeYoutubeWatchUrl(v.videoId);
            if (!watchUrl) return null;
            const dur = fmtDuration(v.durationSec);
            const pubIso = typeof v.publishedAt === 'string' ? v.publishedAt.slice(0, 10) : '';
            return (
              <div key={v.videoId} className="ipo-vid-row">
                <div style={{ minWidth: 0, flex: 1 }}>
                  <span className="ipo-vid-type">{VIDEO_TYPE_LABELS[v.videoType] || 'IPO Review'}</span>
                  <span className="ipo-vid-title-txt">{v.videoTitle}</span>
                  <span className="muted num" style={{ fontSize: '0.68rem', marginLeft: 6 }}>
                    {[pubIso ? fmtDate(pubIso) : '', dur].filter(Boolean).join(' · ')}
                  </span>
                </div>
                <a
                  href={watchUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="ipo-vid-link"
                >
                  Watch <ExternalLink size={11} aria-hidden="true" />
                </a>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
