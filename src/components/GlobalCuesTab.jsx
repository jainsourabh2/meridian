import React, { useCallback, useEffect, useRef, useState } from 'react';
import '../styles/features-global-cues.css';
import {
  Activity,
  Clock,
  Globe,
  Info,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import { apiGet, apiPost } from '../utils/api';
import { fmtDateTime } from '../utils/format';
import { optNum } from '../utils/safePrimitives';
import { useMountedRef } from '../hooks/useMountedRef';
import GlobalCuesTapeTable from './GlobalCuesTapeTable';
import GlobalCuesWhatsappBar from './GlobalCuesWhatsappBar';
import {
  GlobalCuesDriversGrid,
  GlobalCuesPillarsGrid,
  GlobalCuesPortfolioExposure,
  GlobalCuesSectorsGrid,
} from './GlobalCuesSections';
import { OpeningGauge, fmtSignedPct } from './GlobalCuesVisuals';
import LoadErrorBanner from './LoadErrorBanner';

export default function GlobalCuesTab({ initialData = null, onDataUpdated = null, onSelectStock, onToast }) {
  const hasInitial = Boolean(initialData?.ok && initialData.verdict);
  const [data, setData] = useState(() => (hasInitial ? initialData : null));
  const [loading, setLoading] = useState(() => !hasInitial);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState('');
  const mountedRef = useMountedRef();
  const reqIdRef = useRef(0);
  const hasDataRef = useRef(hasInitial);
  hasDataRef.current = Boolean(data);
  const onDataUpdatedRef = useRef(onDataUpdated);
  onDataUpdatedRef.current = onDataUpdated;

  useEffect(() => {
    if (initialData?.ok && initialData.verdict && !hasDataRef.current) {
      setData(initialData);
      setLoading(false);
    }
  }, [initialData]);

  const loadData = useCallback(async ({ silent = false } = {}) => {
    const reqId = ++reqIdRef.current;
    if (!silent) {
      setLoading(true);
      setLoadError('');
    }
    try {
      const r = await apiGet('/api/market/global-cues', { fresh: true });
      if (!mountedRef.current || reqId !== reqIdRef.current) return;
      if (r?.ok) {
        setData(r);
        setLoadError('');
        onDataUpdatedRef.current?.(r);
      } else if (!r?.aborted && !silent) {
        setLoadError(r?.error || 'Could not load global market cues right now.');
      }
    } catch {
      if (mountedRef.current && reqId === reqIdRef.current && !silent) {
        setLoadError('Could not load global market cues right now.');
      }
    } finally {
      if (mountedRef.current && reqId === reqIdRef.current && !silent) setLoading(false);
    }
  }, [mountedRef]);

  useEffect(() => {
    if (hasDataRef.current) return () => { reqIdRef.current += 1; };
    loadData();
    return () => { reqIdRef.current += 1; };
  }, [loadData]);

  const handleRefresh = async () => {
    if (refreshing) return;
    const reqId = ++reqIdRef.current;
    setRefreshing(true);
    setLoadError('');
    try {
      const r = await apiPost('/api/market/global-cues/refresh', { force: true });
      if (!mountedRef.current || reqId !== reqIdRef.current) return;
      if (r?.ok) {
        setData(r);
        setLoadError('');
        onDataUpdatedRef.current?.(r);
        onToast?.(r.cached ? 'Global cues are already up to date' : 'Refreshed live global market cues');
      } else if (!r?.aborted) {
        const msg = r?.error || 'Could not refresh global market cues';
        setLoadError(msg);
        onToast?.(msg);
      }
    } finally {
      if (mountedRef.current && reqId === reqIdRef.current) {
        setRefreshing(false);
        setLoading(false);
      }
    }
  };

  if ((loading || refreshing) && !data) {
    return (
      <section className="sheet">
        <div className="sheet-body" style={{ padding: 48, textAlign: 'center', color: 'var(--ink-muted)' }}>
          <Loader2 size={20} className="spin" style={{ marginBottom: 8 }} />
          <div>Loading live global markets &amp; India pre-open impact model...</div>
        </div>
      </section>
    );
  }

  if (!data) {
    if (!loadError) return null;
    return (
      <section className="sheet">
        <div className="sheet-body" style={{ padding: 36, textAlign: 'center' }}>
          <p className="neg" role="alert">{loadError}</p>
          <button type="button" className="btn btn-primary" onClick={handleRefresh} disabled={refreshing}>
            <RefreshCw size={14} /> Retry live fetch
          </button>
        </div>
      </section>
    );
  }

  const {
    compositeScore,
    verdict,
    confidence,
    coveragePct,
    availableGlobal,
    totalGlobal,
    niftyProjection: np = {},
    sessionTone,
    playbook,
    schedule = {},
    pillars = [],
    sectorImpacts = [],
    bullishDrivers = [],
    riskFactors = [],
    portfolioImpact = {},
    instruments = [],
    history = [],
    updatedAt,
    triggerSource,
    snapshotSlot,
  } = data;

  return (
    <section className="sheet">
      <div className="sheet-head">
        <div>
          <h2 className="sheet-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Globe size={18} /> Global Cues &amp; India Pre-Open Impact
          </h2>
          <p className="sheet-desc">
            Tracks 23 live US, Asian, European, India ADR/ETF, crude, FX &amp; VIX benchmarks to gauge how global markets may drive the Indian NSE opening bell. Automatically refreshes every NSE trading day at <strong>08:15 IST</strong> (1 hour before the 09:15 IST market open).
          </p>
        </div>
        <button type="button" className="btn btn-primary" onClick={handleRefresh} disabled={refreshing}>
          {refreshing ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />}
          {refreshing ? 'Refreshing...' : 'Refresh live cues'}
        </button>
      </div>

      <div className="sheet-body" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <LoadErrorBanner error={loadError} onRetry={handleRefresh} retrying={refreshing} />
        <div className="gc-sched-bar">
          <div className="gc-sched-items">
            <span className="gc-sched-item">
              <Clock size={14} style={{ color: 'var(--accent)' }} />
              <strong>Auto-Refresh Schedule:</strong>
              <span>08:15 IST daily (1 hr before NSE 09:15 open, skips NSE holidays)</span>
            </span>
            <span className="gc-sched-item">
              <strong>Next 08:15 Update:</strong>
              <span className="num">{schedule.nextUpdateLabel} (in {schedule.nextUpdateIn})</span>
            </span>
            <span className="gc-sched-item">
              <strong>Next NSE Open:</strong>
              <span className="num">{schedule.nextOpenLabel} (in {schedule.nextOpenIn})</span>
            </span>
          </div>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span className={`pat-pill ${snapshotSlot === '08:15' ? 'pat-bull' : 'pat-neut'}`}>
              {snapshotSlot === '08:15' ? '08:15 IST Pre-Open Ready' : triggerSource === 'manual' ? 'Manual Live Pull' : 'Auto Snapshot'}
            </span>
            <span className="muted num">
              {updatedAt ? `Updated ${fmtDateTime(updatedAt)}` : 'Not synced yet'}
            </span>
          </div>
        </div>

        <GlobalCuesWhatsappBar data={data} onToast={onToast} />

        <div className="gc-hero">
          <OpeningGauge score={compositeScore} verdict={verdict} />
          <div className="gc-hero-right">
            <div className="kpi-grid" style={{ marginBottom: 0 }}>
              <div className="kpi-card">
                <div className="kpi-label">Indicative Nifty 50 Gap</div>
                {(() => {
                  const gapPct = optNum(np.estGapPct);
                  const gapPts = optNum(np.estGapPts);
                  const openLo = optNum(np.openLow);
                  const openHi = optNum(np.openHigh);
                  return (
                    <>
                      <div className={`kpi-val num ${gapPct == null ? 'muted' : gapPct >= 0 ? 'pos' : 'neg'}`}>
                        {fmtSignedPct(gapPct)}
                      </div>
                      <div className="kpi-sub num">
                        {gapPts != null ? `~${gapPts >= 0 ? '+' : ''}${gapPts} pts` : 'Awaiting ref'}
                        {openLo != null && openHi != null ? ` · Est. ${openLo.toLocaleString('en-IN')}–${openHi.toLocaleString('en-IN')}` : ''}
                      </div>
                    </>
                  );
                })()}
              </div>
              <div className="kpi-card">
                <div className="kpi-label">Signal Confidence</div>
                <div className="kpi-val">{confidence}</div>
                <div className="kpi-sub num">{availableGlobal}/{totalGlobal} global feeds ({coveragePct}%)</div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">Nifty 50 &amp; Bank Nifty Ref</div>
                {(() => {
                  const prevClose = optNum(np.prevClose);
                  const bankClose = optNum(np.bankNiftyClose);
                  const vixVal = optNum(np.indiaVix);
                  return (
                    <>
                      <div className="kpi-val num">
                        {prevClose != null ? prevClose.toLocaleString('en-IN', { maximumFractionDigits: 1 }) : '-'}
                      </div>
                      <div className="kpi-sub num">
                        Bank {bankClose != null ? bankClose.toLocaleString('en-IN', { maximumFractionDigits: 0 }) : '-'}
                        {vixVal != null ? ` · India VIX ${vixVal.toFixed(2)}` : ''}
                      </div>
                    </>
                  );
                })()}
              </div>
              <div className="kpi-card">
                <div className="kpi-label">NSE Session Phase</div>
                <div className="kpi-val" style={{ fontSize: '0.96rem', lineHeight: 1.25 }}>{schedule.phaseLabel || '-'}</div>
                <div className="kpi-sub num">{schedule.istTime} · Target {schedule.targetSessionDay}</div>
              </div>
            </div>
            <div className="gc-playbook-box">
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 'var(--text-sm)', fontWeight: 700 }}>
                <Activity size={15} style={{ color: 'var(--accent)' }} />
                <span>Expected Session Tone: {sessionTone}</span>
              </div>
              <p className="muted" style={{ margin: 0, fontSize: 'var(--text-xs)', lineHeight: 1.5 }}>{playbook}</p>
            </div>
          </div>
        </div>

        <GlobalCuesDriversGrid bullishDrivers={bullishDrivers} riskFactors={riskFactors} />
        <GlobalCuesPillarsGrid pillars={pillars} />
        <GlobalCuesSectorsGrid sectorImpacts={sectorImpacts} />
        <GlobalCuesPortfolioExposure portfolioImpact={portfolioImpact} onSelectStock={onSelectStock} />
        <GlobalCuesTapeTable instruments={instruments} history={history} />

        <div className="muted" style={{ fontSize: '0.72rem', display: 'flex', alignItems: 'flex-start', gap: 6, lineHeight: 1.45 }}>
          <Info size={14} style={{ flexShrink: 0, marginTop: 2 }} />
          <span>
            Model-derived pre-open indication synthesized from live US index futures, overnight Wall Street &amp; European closes, live Asian indices, US-listed India ETFs/ADRs, Brent crude, USD/INR, DXY, US 10Y yields, and CBOE VIX. Updates automatically at 08:15 IST on NSE trading days (1 hour before the 09:15 IST open). For analytical preparation only; not a live GIFT Nifty exchange feed or investment advice.
          </span>
        </div>
      </div>
    </section>
  );
}
