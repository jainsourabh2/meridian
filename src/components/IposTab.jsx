import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Clock, ExternalLink, Loader2, PlayCircle, RefreshCw } from 'lucide-react';
import IpoCard from './IpoCard';
import { apiPost, clearApiCache } from '../utils/api';
import { fmtDateTime } from '../utils/format';
import { effectiveIpoStatus as effectiveStatus } from '../utils/planningMath';
import { optNum } from '../utils/safePrimitives';
import { useMountedRef } from '../hooks/useMountedRef';

const VIBHOR_CHANNEL_URL = 'https://www.youtube.com/@VibhorVarshney/videos';

export default function IposTab({
  iposData,
  marketFilter = 'ALL',
  usCurrency = 'USD',
  fxRate = 86,
  autoFetch = false,
  refreshing = false,
  onRefresh,
  onIposUpdated,
  onToast,
}) {
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [boardFilter, setBoardFilter] = useState('ALL');
  const [localMarket, setLocalMarket] = useState('ALL');
  const [videoOnly, setVideoOnly] = useState(false);
  const [query, setQuery] = useState('');
  const [scannedData, setScannedData] = useState(null);
  const [scanningVideos, setScanningVideos] = useState(false);
  const mountedRef = useMountedRef();
  const scanInFlightRef = useRef(false);

  useEffect(() => {
    setScannedData(null);
  }, [iposData]);

  const effectiveData = scannedData || iposData;
  const items = effectiveData?.items || [];
  const videoScan = effectiveData?.videoScan || null;
  const activeMarket = marketFilter !== 'ALL' ? marketFilter : localMarket;

  const handleScanVideos = async () => {
    if (scanInFlightRef.current) return;
    scanInFlightRef.current = true;
    setScanningVideos(true);
    try {
      const r = await apiPost('/api/ipos/videos/scan', {});
      if (!mountedRef.current) return;
      if (r?.ok) {
        if (r.ipos && Array.isArray(r.ipos.items)) {
          setScannedData(r.ipos);
        }
        clearApiCache();
        onIposUpdated?.();
        if (r.alreadyRunning) {
          onToast?.('IPO YouTube scan is already running...');
        } else {
          onToast?.(
            `Scanned ${r.videosChecked ?? 0} videos · ${r.matchedIpos ?? 0} IPOs analyzed (${r.newVideosFound ?? 0} new${r.deepAnalysisTriggered ? ', AI deep analysis started' : ''})`
          );
        }
      } else if (!r?.aborted) {
        onToast?.(r?.error || 'Could not scan YouTube IPO videos');
      }
    } finally {
      scanInFlightRef.current = false;
      if (mountedRef.current) setScanningVideos(false);
    }
  };

  const counts = useMemo(() => {
    let total = 0;
    let open = 0;
    let upcoming = 0;
    let closed = 0;
    let inCount = 0;
    let usCount = 0;
    let videoReviewed = 0;
    let totalVideos = 0;
    for (const it of items) {
      if (it.market === 'US') usCount += 1;
      else inCount += 1;
      if (activeMarket !== 'ALL' && it.market !== activeMarket) continue;
      total += 1;
      if (it.videoSummary) {
        videoReviewed += 1;
        totalVideos += optNum(it.videoSummary.videoCount) ?? it.videoAnalyses?.length ?? 1;
      }
      const st = effectiveStatus(it);
      if (st === 'open') open += 1;
      else if (st === 'upcoming') upcoming += 1;
      else closed += 1;
    }
    return { total, open, upcoming, closed, inCount, usCount, videoReviewed, totalVideos };
  }, [items, activeMarket]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((it) => {
      if (activeMarket !== 'ALL' && it.market !== activeMarket) return false;
      if (videoOnly && !it.videoSummary) return false;
      const st = effectiveStatus(it);
      if (statusFilter === 'closed') {
        if (st !== 'closed' && st !== 'listed') return false;
      } else if (statusFilter !== 'ALL' && st !== statusFilter) {
        return false;
      }
      if (activeMarket !== 'US' && boardFilter !== 'ALL') {
        if (it.market === 'US') return false;
        if ((it.board || '').toLowerCase() !== boardFilter.toLowerCase()) return false;
      }
      if (q) {
        const vidText = it.videoSummary
          ? `${it.videoSummary.verdictLabel || ''} ${it.videoSummary.summary || ''}`
          : '';
        const hay = `${it.name} ${it.sym} ${it.sector} ${it.exch} ${it.board} ${it.about} ${vidText}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [items, activeMarket, statusFilter, boardFilter, videoOnly, query]);

  const groups = useMemo(() => {
    const inMain = [];
    const inInvit = [];
    const inSme = [];
    const us = [];
    for (const it of filtered) {
      if (it.market === 'US') {
        us.push(it);
      } else {
        const b = (it.board || '').toLowerCase();
        if (b === 'sme') inSme.push(it);
        else if (b === 'invit') inInvit.push(it);
        else inMain.push(it);
      }
    }
    const splitByStatus = (list) => {
      const buckets = { open: [], upcoming: [], closed: [], listed: [] };
      for (const it of list) {
        const st = effectiveStatus(it);
        (buckets[st] || buckets.upcoming).push(it);
      }
      return [
        { id: 'open', label: 'Currently open', cls: 'ipo-st-open', items: buckets.open },
        { id: 'upcoming', label: 'Upcoming', cls: 'ipo-st-upcoming', items: buckets.upcoming },
        { id: 'closed', label: 'Closed (past 14 days)', cls: 'ipo-st-closed', items: buckets.closed },
        { id: 'listed', label: 'Listed (closed within 14 days)', cls: 'ipo-st-listed', items: buckets.listed },
      ].filter((s) => s.items.length > 0);
    };
    return [
      { id: 'in-main', title: 'India · Mainboard IPOs (NSE / BSE)', items: inMain },
      { id: 'in-invit', title: 'India · InvIT Public Issues (NSE / BSE)', items: inInvit },
      { id: 'in-sme', title: 'India · SME IPOs (NSE Emerge / BSE SME)', items: inSme },
      { id: 'us', title: 'US IPOs (NASDAQ / NYSE)', items: us },
    ]
      .filter((g) => g.items.length > 0)
      .map((g) => ({ ...g, subgroups: splitByStatus(g.items) }));
  }, [filtered]);

  return (
    <section className="sheet">
      <div className="sheet-head">
        <div>
          <h2 className="sheet-title">Upcoming &amp; open IPOs (India &amp; US)</h2>
          <p className="sheet-desc">
            Mainboard, InvIT, and SME issues across NSE/BSE alongside NASDAQ &amp; NYSE offerings and active S-1 filings, enriched with automated YouTube video analysis. Closed IPOs stay visible for 14 days after close.
            {effectiveData?.updatedAt && (
              <>
                {' '}Calendar updated{' '}
                <strong>{fmtDateTime(effectiveData.updatedAt)}</strong>
                .
              </>
            )}
          </p>
        </div>
        <div style={{ display: 'inline-flex', gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={handleScanVideos}
            disabled={scanningVideos}
            title="Check Vibhor Varshney YouTube channel for newly posted IPO review videos"
          >
            {scanningVideos ? <Loader2 size={14} className="spin" /> : <PlayCircle size={14} />}
            {scanningVideos ? 'Scanning YouTube...' : 'Scan IPO Videos'}
          </button>
          {autoFetch && onRefresh && (
            <button type="button" className="btn btn-primary" onClick={onRefresh} disabled={refreshing}>
              {refreshing ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />}
              {refreshing ? 'Refreshing...' : 'Refresh IPOs'}
            </button>
          )}
        </div>
      </div>

      <div className="sheet-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div className="ipo-kpi-strip num">
          <div className="ipo-kpi">
            <span className="muted">Open now</span>
            <strong className="pos">{counts.open}</strong>
          </div>
          <div className="ipo-kpi">
            <span className="muted">Upcoming</span>
            <strong>{counts.upcoming}</strong>
          </div>
          <div className="ipo-kpi">
            <span className="muted">Video Analyzed</span>
            <strong style={{ color: 'var(--accent)' }}>{counts.videoReviewed}</strong>
          </div>
          <div className="ipo-kpi">
            <span className="muted">India (NSE/BSE)</span>
            <strong>{counts.inCount}</strong>
          </div>
          <div className="ipo-kpi">
            <span className="muted">US (NASDAQ/NYSE)</span>
            <strong>{counts.usCount}</strong>
          </div>
        </div>

        <div className="ipo-vid-scan-bar">
          <div className="ipo-vid-scan-info">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span className="ipo-vid-scan-pill">
                <Clock size={12} /> Morning Auto-Scan · Daily {videoScan?.scheduleHhmm || '08:20'} IST
              </span>
              <a
                href={VIBHOR_CHANNEL_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="ipo-vid-link"
              >
                Vibhor Varshney (@VibhorVarshney) <ExternalLink size={11} />
              </a>
            </div>
            <div className="muted num" style={{ fontSize: '0.72rem', marginTop: 3 }}>
              {counts.videoReviewed > 0 ? (
                <>
                  <strong>{counts.videoReviewed}</strong> listed IPO{counts.videoReviewed > 1 ? 's' : ''} enriched with transcript analysis ({counts.totalVideos} video{counts.totalVideos > 1 ? 's' : ''})
                </>
              ) : (
                'No matching YouTube IPO videos analyzed yet'
              )}
              {videoScan?.lastScanAt && <> · Last scanned {fmtDateTime(videoScan.lastScanAt)}</>}
              {videoScan?.unmatchedIndiaIpos?.length > 0 && (
                <> · {videoScan.unmatchedIndiaIpos.length} SME/InvIT/other issue{videoScan.unmatchedIndiaIpos.length > 1 ? 's' : ''} awaiting video coverage</>
              )}
            </div>
          </div>
          {counts.videoReviewed > 0 && (
            <button
              type="button"
              className={`btn btn-sm ${videoOnly ? 'btn-primary' : 'btn-ghost'}`}
              onClick={() => setVideoOnly((v) => !v)}
              aria-pressed={videoOnly}
            >
              <PlayCircle size={13} /> {videoOnly ? `Showing Video Reviews (${counts.videoReviewed})` : `Filter Video Reviews (${counts.videoReviewed})`}
            </button>
          )}
        </div>

        <div className="toolbar" style={{ padding: 0, border: 0 }}>
          <div className="toolbar-group" style={{ flexWrap: 'wrap' }}>
            <div className="segmented" role="tablist" aria-label="Filter IPO status">
              {[
                ['ALL', `All (${counts.total})`],
                ['open', `Open (${counts.open})`],
                ['upcoming', `Upcoming (${counts.upcoming})`],
                ...(counts.closed > 0 || statusFilter === 'closed' ? [['closed', `Closed (${counts.closed})`]] : []),
              ].map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  role="tab"
                  aria-selected={statusFilter === k}
                  className={`seg-btn ${statusFilter === k ? 'active' : ''}`}
                  onClick={() => setStatusFilter(k)}
                >
                  {label}
                </button>
              ))}
            </div>

            {marketFilter === 'ALL' && (
              <div className="segmented" role="tablist" aria-label="Filter IPO market">
                {[
                  ['ALL', 'Both markets'],
                  ['IN', `India (${counts.inCount})`],
                  ['US', `US (${counts.usCount})`],
                ].map(([k, label]) => (
                  <button
                    key={k}
                    type="button"
                    role="tab"
                    aria-selected={localMarket === k}
                    className={`seg-btn ${localMarket === k ? 'active' : ''}`}
                    onClick={() => setLocalMarket(k)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="toolbar-group">
            {activeMarket !== 'US' && (
              <select className="select" value={boardFilter} onChange={(e) => setBoardFilter(e.target.value)} aria-label="Filter India board">
                <option value="ALL">All India boards</option>
                <option value="Mainboard">Mainboard</option>
                <option value="InvIT">InvIT</option>
                <option value="SME">SME</option>
              </select>
            )}
            <input
              type="search"
              className="input"
              aria-label="Search IPO, ticker, or sector"
              placeholder="Search IPO, ticker, verdict..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              style={{ width: 210 }}
            />
          </div>
        </div>

        {groups.length === 0 ? (
          <div className="empty-state">No IPOs match the selected filters.</div>
        ) : (
          groups.map((grp) => (
            <div key={grp.id} className="ipo-group">
              <h3 className="ipo-group-head">
                {grp.title} · {grp.items.length}
              </h3>
              <div className="ipo-subgroups">
                {grp.subgroups.map((sub) => (
                  <div key={`${grp.id}-${sub.id}`}>
                    <div className="ipo-sub-head">
                      <span className={`ipo-st ${sub.cls}`}>{sub.label}</span>
                      <span className="muted num" style={{ fontSize: 'var(--text-xs)' }}>
                        {sub.items.length}
                      </span>
                    </div>
                    <div className="ipo-grid">
                      {sub.items.map((ipo) => (
                        <IpoCard key={ipo.id} ipo={ipo} usCurrency={usCurrency} fxRate={fxRate} />
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))
        )}

        <div className="notice" style={{ fontSize: 'var(--text-xs)' }}>
          <strong>Note:</strong> Grey Market Premium (GMP) is unofficial, unregulated, and changes frequently. YouTube video analyses summarize third-party SEBI-registered research analyst commentary (Vibhor Varshney) for informational purposes only — always verify final price bands, financials, and risks in the official RHP/DRHP (SEBI) or Form S-1 (SEC EDGAR) before applying.
        </div>
      </div>
    </section>
  );
}
