import React, { useEffect, useRef, useState } from 'react';
import { Clock, Play, RefreshCw, Save } from 'lucide-react';
import { apiGet, apiPost, clearApiCache } from '../utils/api';
import { fmtDateTime } from '../utils/format';
import { optNum } from '../utils/safePrimitives';
import LoadErrorBanner from './LoadErrorBanner';
import SchedulerTaskGrid from './SchedulerTaskGrid';

const MAX_IND_STATUS_POLLS = 45;

export default function SchedulerCard({
  isAdmin = false,
  onToast,
  refreshEpoch = 0,
  onFxUpdated,
  indicatorsRefreshing = false,
}) {
  const [cfg, setCfg] = useState(null);
  const [lastRuns, setLastRuns] = useState({});
  const [fxInfo, setFxInfo] = useState(null);
  const [indStatus, setIndStatus] = useState(null);
  const [ipoVidStatus, setIpoVidStatus] = useState(null);
  const [morningEventsStatus, setMorningEventsStatus] = useState(null);
  const [saving, setSaving] = useState(false);
  const [runningTask, setRunningTask] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [retrySeq, setRetrySeq] = useState(0);
  const mountedRef = useRef(true);
  const savingRef = useRef(false);
  const runningTaskRef = useRef('');

  useEffect(() => {
    mountedRef.current = true;
    let alive = true;
    const ac = new AbortController();
    setLoading(true);
    setLoadError('');
    const opts = { ...(refreshEpoch > 0 || retrySeq > 0 ? { fresh: true } : {}), signal: ac.signal };
    Promise.all([
      apiGet('/api/wealth/scheduler', opts),
      apiGet('/api/market/fx', opts),
      apiGet('/api/market/indicators/status', opts),
      apiGet('/api/ipos/videos/status', opts),
      apiGet('/api/market/morning-events/status', opts),
    ]).then(([r, fx, ind, ipoVid, morningEvt]) => {
      if (!alive || ac.signal.aborted) return;
      if (r?.ok) {
        setCfg(r.config);
        setLastRuns(r.lastRuns || {});
      } else if (!r?.aborted) {
        setLoadError(r?.error || 'Could not load scheduler settings.');
      }
      if (fx?.ok) setFxInfo(fx.fx || null);
      if (ind?.ok) setIndStatus(ind);
      if (ipoVid?.ok) setIpoVidStatus(ipoVid.status && typeof ipoVid.status === 'object' ? ipoVid.status : null);
      if (morningEvt?.ok) setMorningEventsStatus(morningEvt.status && typeof morningEvt.status === 'object' ? morningEvt.status : null);
    }).catch(() => {
      if (alive && !ac.signal.aborted) setLoadError('Could not load scheduler settings.');
    }).finally(() => {
      if (alive && !ac.signal.aborted) setLoading(false);
    });
    return () => {
      alive = false;
      mountedRef.current = false;
      try { ac.abort(); } catch {}
    };
  }, [refreshEpoch, retrySeq]);

  useEffect(() => {
    if (!indStatus?.running && !indicatorsRefreshing) return undefined;
    let alive = true;
    let inFlight = false;
    let polls = 0;
    const ac = new AbortController();
    const timer = setInterval(async () => {
      if (inFlight) return;
      polls += 1;
      if (polls > MAX_IND_STATUS_POLLS) {
        clearInterval(timer);
        if (runningTaskRef.current === 'indicators_in' || runningTaskRef.current === 'indicators_us') {
          runningTaskRef.current = '';
        }
        if (alive && mountedRef.current) {
          setRunningTask((prev) => (prev === 'indicators_in' || prev === 'indicators_us' ? '' : prev));
        }
        return;
      }
      inFlight = true;
      try {
        const ind = await apiGet('/api/market/indicators/status', { fresh: true, signal: ac.signal }).catch(() => null);
        if (!alive || !mountedRef.current || ac.signal.aborted || !ind?.ok) return;
        setIndStatus(ind);
        if (!ind.running) {
          clearInterval(timer);
          if (runningTaskRef.current === 'indicators_in' || runningTaskRef.current === 'indicators_us') {
            runningTaskRef.current = '';
          }
          setRunningTask((prev) => (prev === 'indicators_in' || prev === 'indicators_us' ? '' : prev));
          clearApiCache();
          onFxUpdated?.();
        }
      } finally {
        inFlight = false;
      }
    }, 3000);
    return () => {
      alive = false;
      try { ac.abort(); } catch {}
      clearInterval(timer);
    };
  }, [indStatus?.running, indicatorsRefreshing, onFxUpdated]);

  if (!cfg) {
    if (loadError) {
      return (
        <section className="sheet">
          <div className="sheet-body" style={{ textAlign: 'center', padding: 24 }}>
            <div className="empty-state neg" role="alert" style={{ padding: '0 0 12px' }}>{loadError}</div>
            <button type="button" className="btn btn-sm" onClick={() => setRetrySeq((n) => n + 1)}>Retry</button>
          </div>
        </section>
      );
    }
    return loading ? <section className="sheet"><div className="empty-state">Loading scheduler settings...</div></section> : null;
  }

  const save = async (nextCfg, rollbackCfg = null) => {
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    try {
      const r = await apiPost('/api/wealth/scheduler', nextCfg || cfg);
      if (!mountedRef.current) return;
      if (r?.ok) {
        setCfg(r.config);
        setLastRuns(r.lastRuns || {});
        setLoadError('');
        onToast?.('Saved IST automation schedule');
      } else {
        if (rollbackCfg) setCfg(rollbackCfg);
        if (!r?.aborted) onToast?.(r?.error || 'Could not save schedule');
      }
    } finally {
      savingRef.current = false;
      if (mountedRef.current) setSaving(false);
    }
  };

  const runNow = async (task) => {
    if (runningTaskRef.current) return;
    runningTaskRef.current = task;
    setRunningTask(task);
    try {
      const r = await apiPost('/api/wealth/scheduler/run', { task });
      if (!mountedRef.current) return;
      if (r?.ok) {
        setLastRuns(r.lastRuns || {});
        onToast?.(r.result?.summary || 'Scheduled task ran');
      } else if (!r?.aborted) {
        onToast?.(r?.error || 'Task failed');
      }
    } finally {
      runningTaskRef.current = '';
      if (mountedRef.current) setRunningTask('');
    }
  };

  const refreshFxNow = async () => {
    if (runningTaskRef.current) return;
    runningTaskRef.current = 'fx_rate';
    setRunningTask('fx_rate');
    try {
      const r = await apiPost('/api/market/fx/refresh', { force: true });
      if (!mountedRef.current) return;
      if (r?.ok && r.fx) {
        setFxInfo(r.fx);
        onFxUpdated?.();
        const rateNum = optNum(r.fx.rate);
        onToast?.(
          rateNum != null
            ? `USD/INR updated to ₹${rateNum.toFixed(2)}${r.fx.source ? ` (${r.fx.source})` : ''}`
            : `USD/INR updated${r.fx.source ? ` (${r.fx.source})` : ''}`
        );
      } else if (!r?.aborted) {
        onToast?.(r?.error || 'Could not update USD/INR rate');
      }
    } finally {
      runningTaskRef.current = '';
      if (mountedRef.current) setRunningTask('');
    }
  };

  const refreshIndicatorsNow = async (market) => {
    if (runningTaskRef.current || indicatorsRefreshing || indStatus?.running) return;
    const key = market === 'IN' ? 'indicators_in' : 'indicators_us';
    runningTaskRef.current = key;
    setRunningTask(key);
    onToast?.(`Refreshing ${market === 'IN' ? 'India' : 'US'} EOD fundamentals & technicals...`);
    let keepBusy = false;
    try {
      const r = await apiPost('/api/market/indicators/refresh', { market, includeIndices: Boolean(isAdmin) });
      if (!mountedRef.current) return;
      if (r?.status && typeof r.status === 'object') setIndStatus(r.status);
      if (r?.alreadyRunning) {
        keepBusy = true;
        setIndStatus((prev) => ({ ...(prev || {}), running: true }));
        onToast?.('Indicator refresh is already running — syncing status...');
      } else if (r?.ok) {
        clearApiCache();
        onFxUpdated?.();
        const parts = [];
        if (r.holdingsUpdated > 0) parts.push(`${r.holdingsUpdated} holdings`);
        if (r.niftyUpdated > 0) parts.push(`${r.niftyUpdated} Nifty 500`);
        if (r.usUpdated > 0) parts.push(`${r.usUpdated} US index`);
        onToast?.(`${market === 'IN' ? 'India' : 'US'} indicators updated (${parts.join(' · ') || 'up to date'})`);
      } else if (!r?.aborted) {
        onToast?.(r?.error || `Could not refresh ${market} indicators`);
      }
    } finally {
      if (!keepBusy) {
        runningTaskRef.current = '';
        if (mountedRef.current) setRunningTask('');
      }
    }
  };

  const refreshMorningEventsNow = async () => {
    if (runningTaskRef.current) return;
    runningTaskRef.current = 'morning_events';
    setRunningTask('morning_events');
    try {
      const r = await apiPost('/api/market/morning-events/refresh', { force: true });
      if (!mountedRef.current) return;
      if (r?.status && typeof r.status === 'object') setMorningEventsStatus(r.status);
      if (r?.ok) {
        clearApiCache();
        onFxUpdated?.();
        onToast?.(
          r.alreadyRunning
            ? 'Morning IPO & corporate actions refresh is already running...'
            : 'Dispatched IPO calendar & corporate actions refresh'
        );
      } else if (!r?.aborted) {
        onToast?.(r?.error || 'Could not dispatch morning IPO & corporate actions refresh');
      }
    } finally {
      runningTaskRef.current = '';
      if (mountedRef.current) setRunningTask('');
    }
  };

  const scanIpoVideosNow = async () => {
    if (runningTaskRef.current) return;
    runningTaskRef.current = 'ipo_video_scan';
    setRunningTask('ipo_video_scan');
    try {
      const r = await apiPost('/api/ipos/videos/scan', {});
      if (!mountedRef.current) return;
      if (r?.status && typeof r.status === 'object') setIpoVidStatus(r.status);
      if (r?.ok) {
        clearApiCache();
        onFxUpdated?.();
        onToast?.(
          r.alreadyRunning
            ? 'IPO YouTube video scan is already running...'
            : `Scanned ${r.videosChecked ?? 0} video(s) · ${r.matchedIpos ?? 0} IPO(s) analyzed (${r.newVideosFound ?? 0} new)`
        );
      } else if (!r?.aborted) {
        onToast?.(r?.error || 'Could not scan IPO videos');
      }
    } finally {
      runningTaskRef.current = '';
      if (mountedRef.current) setRunningTask('');
    }
  };

  const handleToggleEnabled = (checked) => {
    if (savingRef.current) return;
    const prev = cfg;
    const next = { ...cfg, enabled: checked };
    setCfg(next);
    save(next, prev);
  };

  const patch = (p) => setCfg((c) => ({ ...c, ...p }));
  const activeIndMkt = runningTask === 'indicators_in'
    ? 'IN'
    : runningTask === 'indicators_us'
      ? 'US'
      : (indStatus?.running ? (indStatus.activeMarket || 'ALL') : (indicatorsRefreshing ? 'ALL' : null));
  const inSyncing = activeIndMkt === 'IN' || activeIndMkt === 'ALL';
  const usSyncing = activeIndMkt === 'US' || activeIndMkt === 'ALL';

  return (
    <section className="sheet">
      <div className="sheet-head">
        <div>
          <h3 className="sheet-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Clock size={17} /> Automated IST Scheduler (Snapshots, Alerts &amp; Digests)
          </h3>
          <p className="sheet-desc">
            Runs locally inside Meridian on Indian Standard Time (IST). Auto-records daily equity curve snapshots, evaluates price/trailing stops &amp; custom screens, and pushes digests to Telegram or Webhooks.
          </p>
        </div>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 'var(--text-xs)', fontWeight: 600 }}>
          <input type="checkbox" checked={cfg.enabled} disabled={saving} onChange={(e) => handleToggleEnabled(e.target.checked)} />
          {cfg.enabled ? 'Scheduler Active' : 'Scheduler Paused'}
        </label>
      </div>

      <div className="sheet-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <LoadErrorBanner error={loadError} onRetry={() => setRetrySeq((n) => n + 1)} retrying={loading} />
        <div style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 10, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', background: 'var(--surface-subtle)' }}>
          <div>
            <div style={{ fontSize: 'var(--text-xs)', fontWeight: 600 }}>
              Daily USD/INR Exchange Rate Sync · Every morning at 08:00 IST
            </div>
            <div className="muted num" style={{ fontSize: '0.7rem', marginTop: 2 }}>
              {(() => {
                const rateNum = optNum(fxInfo?.rate);
                return rateNum != null
                  ? `Current: 1 USD = ₹${rateNum.toFixed(2)}${fxInfo.source ? ` (${fxInfo.source})` : ''}${fxInfo.updatedAt ? ` · Updated ${fmtDateTime(fxInfo.updatedAt)}` : ''}`
                  : 'Runs automatically every morning at 08:00 IST and revalues all US holdings.';
              })()}
            </div>
          </div>
          <button
            type="button"
            className="btn btn-ghost"
            style={{ padding: '4px 10px', fontSize: '0.72rem' }}
            disabled={Boolean(runningTask)}
            onClick={refreshFxNow}
          >
            <RefreshCw size={12} className={runningTask === 'fx_rate' ? 'spin' : ''} /> {runningTask === 'fx_rate' ? 'Updating...' : 'Update USD/INR now'}
          </button>
        </div>

        <div style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 10, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', background: 'var(--surface-subtle)' }}>
          <div style={{ minWidth: 0, flex: '1 1 280px' }}>
            <div style={{ fontSize: 'var(--text-xs)', fontWeight: 600 }}>
              Daily EOD Indicator Sync · India 19:30 IST (NSE days) · US 06:30 IST (post-US close)
            </div>
            <div className="muted num" style={{ fontSize: '0.7rem', marginTop: 2 }}>
              India EOD:{' '}
              {indStatus?.inLastRun?.at ? (
                <>
                  {fmtDateTime(indStatus.inLastRun.at)}{' '}
                  {indStatus.inLastRun.ok === false ? (
                    <span className="neg" title={indStatus.inLastRun.error || 'Sync failed'}>(Failed)</span>
                  ) : (
                    `(${[
                      indStatus.inLastRun.holdingsUpdated != null ? `${indStatus.inLastRun.holdingsUpdated} holdings` : '',
                      indStatus.inLastRun.niftyUpdated ? `${indStatus.inLastRun.niftyUpdated} Nifty` : '',
                    ].filter(Boolean).join(' · ') || 'OK'})`
                  )}
                </>
              ) : (
                `Scheduled next ${indStatus?.schedule?.inSchedule?.nextDay || 'NSE day'} at 19:30 IST`
              )}
              {' · '}
              US EOD:{' '}
              {indStatus?.usLastRun?.at ? (
                <>
                  {fmtDateTime(indStatus.usLastRun.at)}{' '}
                  {indStatus.usLastRun.ok === false ? (
                    <span className="neg" title={indStatus.usLastRun.error || 'Sync failed'}>(Failed)</span>
                  ) : (
                    `(${[
                      indStatus.usLastRun.holdingsUpdated != null ? `${indStatus.usLastRun.holdingsUpdated} holdings` : '',
                      indStatus.usLastRun.usUpdated ? `${indStatus.usLastRun.usUpdated} US` : '',
                    ].filter(Boolean).join(' · ') || 'OK'})`
                  )}
                </>
              ) : (
                `Scheduled next ${indStatus?.schedule?.usSchedule?.nextDay || 'US post-close'} at 06:30 IST`
              )}
            </div>
          </div>
          <div style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-ghost"
              style={{ padding: '4px 10px', fontSize: '0.72rem' }}
              disabled={Boolean(runningTask) || indicatorsRefreshing || Boolean(indStatus?.running)}
              onClick={() => refreshIndicatorsNow('IN')}
            >
              <RefreshCw size={12} className={inSyncing ? 'spin' : ''} /> {inSyncing ? 'Syncing IN...' : 'Refresh India EOD'}
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              style={{ padding: '4px 10px', fontSize: '0.72rem' }}
              disabled={Boolean(runningTask) || indicatorsRefreshing || Boolean(indStatus?.running)}
              onClick={() => refreshIndicatorsNow('US')}
            >
              <RefreshCw size={12} className={usSyncing ? 'spin' : ''} /> {usSyncing ? 'Syncing US...' : 'Refresh US EOD'}
            </button>
          </div>
        </div>

        <div style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 10, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', background: 'var(--surface-subtle)' }}>
          <div style={{ minWidth: 0, flex: '1 1 280px' }}>
            <div style={{ fontSize: 'var(--text-xs)', fontWeight: 600 }}>
              Daily IPO Calendar &amp; Corporate Actions Refresh · Every morning at {morningEventsStatus?.scheduleHhmm || '07:00'} IST
            </div>
            <div className="muted num" style={{ fontSize: '0.7rem', marginTop: 2 }}>
              IPOs: {morningEventsStatus?.ipoCount ?? 0}
              {morningEventsStatus?.iposUpdatedAt ? ` (${fmtDateTime(morningEventsStatus.iposUpdatedAt)})` : ''}
              {' · '}
              Corporate Actions: {morningEventsStatus?.caCount ?? 0}
              {morningEventsStatus?.caUpdatedAt ? ` (${fmtDateTime(morningEventsStatus.caUpdatedAt)})` : ''}
              {morningEventsStatus?.lastRunAt && (
                <>
                  {' · '}Last dispatch: {fmtDateTime(morningEventsStatus.lastRunAt)}
                  {morningEventsStatus.ok === false && (
                    <span className="neg" title={morningEventsStatus.error || 'Refresh failed'}> (Failed)</span>
                  )}
                </>
              )}
            </div>
          </div>
          <button
            type="button"
            className="btn btn-ghost"
            style={{ padding: '4px 10px', fontSize: '0.72rem' }}
            disabled={!isAdmin || Boolean(runningTask) || Boolean(morningEventsStatus?.running)}
            title={!isAdmin ? 'Admin access required to trigger global IPO & corporate actions refresh' : undefined}
            onClick={refreshMorningEventsNow}
          >
            <RefreshCw size={12} className={runningTask === 'morning_events' || morningEventsStatus?.running ? 'spin' : ''} />{' '}
            {runningTask === 'morning_events' || morningEventsStatus?.running ? 'Refreshing...' : 'Refresh IPOs & Actions now'}
          </button>
        </div>

        <div style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 10, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', background: 'var(--surface-subtle)' }}>
          <div style={{ minWidth: 0, flex: '1 1 280px' }}>
            <div style={{ fontSize: 'var(--text-xs)', fontWeight: 600 }}>
              Daily IPO YouTube Video Scan · Every morning at {ipoVidStatus?.scheduleHhmm || '08:20'} IST
            </div>
            <div className="muted num" style={{ fontSize: '0.7rem', marginTop: 2 }}>
              Channel: {ipoVidStatus?.channelName || 'Vibhor Varshney'} ({ipoVidStatus?.channelHandle || '@VibhorVarshney'})
              {ipoVidStatus?.lastScanAt ? (
                <>
                  {' · '}Last scan: {fmtDateTime(ipoVidStatus.lastScanAt)}
                  {ipoVidStatus.ok === false ? (
                    <span className="neg" title={ipoVidStatus.error || 'Scan failed'}> (Failed)</span>
                  ) : (
                    ` (${ipoVidStatus.matchedIpos || 0} IPOs / ${ipoVidStatus.matchedVideos || 0} videos matched)`
                  )}
                </>
              ) : (
                ' · Checks for new IPO review videos against listed IPOs and triggers transcript analysis.'
              )}
            </div>
          </div>
          <button
            type="button"
            className="btn btn-ghost"
            style={{ padding: '4px 10px', fontSize: '0.72rem' }}
            disabled={Boolean(runningTask) || Boolean(ipoVidStatus?.running)}
            onClick={scanIpoVideosNow}
          >
            <RefreshCw size={12} className={runningTask === 'ipo_video_scan' || ipoVidStatus?.running ? 'spin' : ''} />{' '}
            {runningTask === 'ipo_video_scan' || ipoVidStatus?.running ? 'Scanning...' : 'Scan IPO videos now'}
          </button>
        </div>

        <SchedulerTaskGrid
          cfg={cfg}
          lastRuns={lastRuns}
          runningTask={runningTask}
          onPatch={patch}
          onRunNow={runNow}
        />

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
          <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', fontSize: 'var(--text-xs)' }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <input type="checkbox" checked={cfg.evaluateAlerts} onChange={(e) => patch({ evaluateAlerts: e.target.checked })} />
              Evaluate Price Alerts &amp; Trailing Stops
            </label>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <input type="checkbox" checked={cfg.evaluateScreens} onChange={(e) => patch({ evaluateScreens: e.target.checked })} />
              Evaluate Alert-Enabled Custom Screens
            </label>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="btn" disabled={Boolean(runningTask)} onClick={() => runNow('evaluate_alerts')}>
              <Play size={13} /> Evaluate Alerts Now
            </button>
            <button type="button" className="btn" disabled={Boolean(runningTask)} onClick={() => runNow('custom_screens')}>
              <Play size={13} /> Run Screens Now
            </button>
            <button type="button" className="btn btn-primary" disabled={saving} onClick={() => save(cfg)}>
              <Save size={13} /> {saving ? 'Saving...' : 'Save schedule'}
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
