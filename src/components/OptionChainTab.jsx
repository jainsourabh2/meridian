import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import '../styles/features-option-chain.css';
import {
  AlertTriangle,
  Clock,
  Crosshair,
  Download,
  FileText,
  Loader2,
  Pause,
  Play,
  Radio,
  RefreshCw,
  SlidersHorizontal,
} from 'lucide-react';
import { apiGet, apiPost } from '../utils/api';
import { csvCell, downloadFile, fmtDateTime, fmtIsoDayShort } from '../utils/format';
import { formatOptionChainMarkdown } from '../utils/optionChainAnalytics';
import { fmtOc2 as fmt2, fmtOcGreek as fmtGreek, fmtOcOi as fmtOiCell, fmtOcTimeSec as fmtTimeSec } from '../utils/optionChainFormat';
import { applyLiveTicksToOptionChain } from '../utils/optionChainLiveOverlay';
import { optNum } from '../utils/safePrimitives';
import { useMountedRef } from '../hooks/useMountedRef';
import OptionChainAnalysis from './OptionChainAnalysis';
import OptionChainCharts from './OptionChainCharts';
import OptionChainNextDaySignals from './OptionChainNextDaySignals';

const SYMBOLS = [
  { id: 'NIFTY', label: 'NIFTY 50' },
  { id: 'BANKNIFTY', label: 'BANKNIFTY' },
];
const STRIKE_WINDOWS = [10, 15, 20];
const AUTO_POLL_MS = 30_000;

function buildupBadge(code) {
  if (code === 'LONG_BUILDUP') return { short: 'LB', cls: 'oc-b-lb', title: 'Long Buildup (Price ↑ · OI ↑)' };
  if (code === 'SHORT_BUILDUP') return { short: 'SB', cls: 'oc-b-sb', title: 'Short Buildup (Price ↓ · OI ↑)' };
  if (code === 'SHORT_COVERING') return { short: 'SC', cls: 'oc-b-sc', title: 'Short Covering (Price ↑ · OI ↓)' };
  if (code === 'LONG_UNWINDING') return { short: 'LU', cls: 'oc-b-lu', title: 'Long Unwinding (Price ↓ · OI ↓)' };
  return null;
}

export default function OptionChainTab({
  marketStatus,
  onToast,
  kiteSessionActive = false,
  liveStreamEnabled = false,
  liveStreamStatus = null,
  liveTicks = null,
  onToggleLiveStream = null,
}) {
  const [symbol, setSymbol] = useState('NIFTY');
  const [expiry, setExpiry] = useState('');
  const [strikes, setStrikes] = useState(15);
  const [payload, setPayload] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [showGreeks, setShowGreeks] = useState(false);
  const [showBidAsk, setShowBidAsk] = useState(false);
  const [selectedStrike, setSelectedStrike] = useState(null);
  const [nextDayData, setNextDayData] = useState(null);
  const [nextDayLoading, setNextDayLoading] = useState(true);
  const [nextDayRefreshing, setNextDayRefreshing] = useState(false);

  const mountedRef = useMountedRef();
  const reqSeqRef = useRef(0);
  const refreshSeqRef = useRef(0);
  const nextDaySeqRef = useRef(0);
  const hydrationRetriesRef = useRef(0);
  const atmRowRef = useRef(null);
  const isNseOpen = marketStatus?.state === 'open';

  const loadChain = useCallback(async ({ sym, exp, win, silent = false } = {}) => {
    const reqId = ++reqSeqRef.current;
    if (!silent) setLoading(true);
    try {
      const params = new URLSearchParams({ symbol: sym, strikes: String(win) });
      if (exp) params.set('expiry', exp);
      const res = await apiGet(`/api/market/option-chain?${params.toString()}`, { fresh: true });
      if (!mountedRef.current || reqId !== reqSeqRef.current || res?.aborted) return;
      if (!res?.ok) {
        setError(res?.error || 'Failed to load Option Chain.');
        return;
      }
      setPayload(res);
      setError('');
    } catch (err) {
      if (!mountedRef.current || reqId !== reqSeqRef.current) return;
      setError(err?.message || 'Failed to load Option Chain.');
    } finally {
      if (mountedRef.current && reqId === reqSeqRef.current) {
        setLoading(false);
      }
    }
  }, [mountedRef]);

  useEffect(() => {
    hydrationRetriesRef.current = 0;
    loadChain({ sym: symbol, exp: expiry, win: strikes, silent: false });
  }, [symbol, expiry, strikes, loadChain]);

  const loadNextDaySignals = useCallback(async ({ silent = false } = {}) => {
    const seq = ++nextDaySeqRef.current;
    if (!silent) setNextDayLoading(true);
    try {
      const res = await apiGet('/api/market/option-chain/next-day-signals', { fresh: true });
      if (!mountedRef.current || seq !== nextDaySeqRef.current || res?.aborted) return;
      if (res?.ok) {
        setNextDayData({ brief: res.brief || null, schedule: res.schedule || null });
      }
    } catch {
      // Non-fatal: Next-Day Signals panel remains interactive for manual run
    } finally {
      if (mountedRef.current && seq === nextDaySeqRef.current) {
        setNextDayLoading(false);
      }
    }
  }, [mountedRef]);

  useEffect(() => {
    loadNextDaySignals({ silent: false });
  }, [loadNextDaySignals]);

  const handleRefreshNextDaySignals = useCallback(async () => {
    if (nextDayRefreshing) return;
    const seq = ++nextDaySeqRef.current;
    setNextDayRefreshing(true);
    try {
      const res = await apiPost('/api/market/option-chain/next-day-signals/refresh', {});
      if (!mountedRef.current || seq !== nextDaySeqRef.current || res?.aborted) return;
      if (!res?.ok) {
        onToast?.(res?.error || 'Could not refresh Next-Day Option Chain signals.', 'error');
        return;
      }
      setNextDayData({ brief: res.brief || null, schedule: res.schedule || null });
      onToast?.('Updated Next-Day Spot Signals for NIFTY 50 & BANKNIFTY.', 'success');
    } catch (err) {
      if (!mountedRef.current || seq !== nextDaySeqRef.current) return;
      onToast?.(err?.message || 'Could not refresh Next-Day Option Chain signals.', 'error');
    } finally {
      if (mountedRef.current && seq === nextDaySeqRef.current) {
        setNextDayRefreshing(false);
      }
    }
  }, [nextDayRefreshing, mountedRef, onToast]);

  // Automatic 30s live refresh while NSE is open
  useEffect(() => {
    if (!autoRefresh || !isNseOpen) return undefined;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        loadChain({ sym: symbol, exp: expiry, win: strikes, silent: true });
      }
    }, AUTO_POLL_MS);
    return () => clearInterval(timer);
  }, [autoRefresh, isNseOpen, symbol, expiry, strikes, loadChain]);

  // Bounded follow-up polls (up to 4 × 9s) while background prevOi EOD hydration finishes.
  // Depend on `payload` object identity so retries 2-4 continue past the 15s server cache TTL even when fetchedAt matches.
  useEffect(() => {
    if (!payload?.prevOiHydrating || hydrationRetriesRef.current >= 4) return undefined;
    const t = setTimeout(() => {
      hydrationRetriesRef.current += 1;
      loadChain({ sym: symbol, exp: expiry, win: strikes, silent: true });
    }, 9_000);
    return () => clearTimeout(t);
  }, [payload, symbol, expiry, strikes, loadChain]);

  const handleSymbolChange = (nextSym) => {
    if (nextSym === symbol) return;
    setSymbol(nextSym);
    setExpiry('');
    setSelectedStrike(null);
    setPayload(null);
    setError('');
  };

  const handleForceRefresh = async () => {
    if (refreshing) return;
    const reqId = ++reqSeqRef.current;
    const refId = ++refreshSeqRef.current;
    setRefreshing(true);
    try {
      const res = await apiPost('/api/market/option-chain/refresh', {
        symbol,
        expiry: expiry || undefined,
        strikes,
      });
      if (!mountedRef.current || reqId !== reqSeqRef.current || res?.aborted) return;
      if (!res?.ok) {
        setError(res?.error || 'Refresh failed.');
        onToast?.(res?.error || 'Option Chain refresh failed.', 'error');
        return;
      }
      setPayload(res);
      setError('');
      setLoading(false);
      onToast?.(`${res.analysis?.label || symbol} Option Chain refreshed.`, 'success');
    } catch (err) {
      if (!mountedRef.current || reqId !== reqSeqRef.current) return;
      const msg = err?.message || 'Option Chain refresh failed.';
      setError(msg);
      onToast?.(msg, 'error');
    } finally {
      if (mountedRef.current && refId === refreshSeqRef.current) {
        setRefreshing(false);
      }
    }
  };

  const rawAnalysis = payload?.analysis || null;
  const wsMeta = payload?.wsMeta || null;
  const wsConnected = Boolean(liveStreamEnabled && liveStreamStatus?.state === 'connected');
  const wsConnecting = Boolean(liveStreamEnabled && liveStreamStatus?.state === 'connecting');
  const prevWsConnectedRef = useRef(wsConnected);
  // When WebSocket finishes connecting while Option Chain is open, re-register current strikes on the server ticker
  useEffect(() => {
    const wasConn = prevWsConnectedRef.current;
    prevWsConnectedRef.current = wsConnected;
    if (wsConnected && !wasConn) {
      loadChain({ sym: symbol, exp: expiry, win: strikes, silent: true });
    }
  }, [wsConnected, symbol, expiry, strikes, loadChain]);
  const wsOverlayActive = Boolean(
    liveStreamEnabled && (wsConnected || (liveTicks && Object.keys(liveTicks).length > 0))
  );
  const analysis = useMemo(
    () => (wsOverlayActive && rawAnalysis
      ? applyLiveTicksToOptionChain(rawAnalysis, liveTicks, wsMeta)
      : rawAnalysis),
    [rawAnalysis, wsOverlayActive, liveTicks, wsMeta]
  );
  const wsStats = analysis?.wsStats || null;
  const activeProvider = liveStreamStatus?.provider || payload?.provider || wsMeta?.provider || (payload?.source === 'indmoney_nfo_live' ? 'indmoney' : 'kite');
  const providerLabel = activeProvider === 'indmoney' ? 'INDmoney' : 'Kite';
  const wsSubscribedCount = optNum(liveStreamStatus?.optionChainSubscribedCount) || optNum(wsMeta?.subscribedCount) || 0;
  const wsLastTickAt = wsStats?.lastTickAt || liveStreamStatus?.lastTickAt || null;
  const rows = useMemo(() => (Array.isArray(analysis?.rows) ? analysis.rows : []), [analysis]);
  const expiries = useMemo(() => (Array.isArray(payload?.expiries) ? payload.expiries : []), [payload]);

  const inspectedRow = useMemo(() => {
    if (selectedStrike == null || !rows.length) return null;
    return rows.find((r) => r.strike === selectedStrike) || null;
  }, [rows, selectedStrike]);

  const scrollToAtm = () => {
    atmRowRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const handleExportCsv = () => {
    if (!analysis || !rows.length) return;
    const header = [
      'Call OI', 'Call Chg OI', 'Call Vol', 'Call IV%', 'Call Delta', 'Call LTP', 'Call Chg',
      'Strike', 'Net GEX (Cr)',
      'Put Chg', 'Put LTP', 'Put Delta', 'Put IV%', 'Put Vol', 'Put Chg OI', 'Put OI',
    ];
    const lines = [header.map((c) => csvCell(c, { quoteAll: false })).join(',')];
    for (const r of rows) {
      lines.push([
        r.ce?.oi ?? '', r.ce?.chgOi ?? '', r.ce?.volume ?? '', r.ce?.iv ?? '', r.ce?.delta ?? '', r.ce?.ltp ?? '', r.ce?.change ?? '',
        r.strike, r.netGexCr ?? '',
        r.pe?.change ?? '', r.pe?.ltp ?? '', r.pe?.delta ?? '', r.pe?.iv ?? '', r.pe?.volume ?? '', r.pe?.chgOi ?? '', r.pe?.oi ?? '',
      ].map((c) => csvCell(c, { quoteAll: false })).join(','));
    }
    downloadFile(
      `${analysis.symbol.toLowerCase()}-option-chain-${analysis.expiry || 'latest'}.csv`,
      lines.join('\n'),
      'text/csv;charset=utf-8'
    );
    onToast?.('Exported Option Chain CSV.', 'success');
  };

  const handleExportMd = () => {
    if (!analysis) return;
    const md = formatOptionChainMarkdown(analysis);
    downloadFile(
      `${analysis.symbol.toLowerCase()}-option-analysis-${analysis.expiry || 'latest'}.md`,
      md,
      'text/markdown;charset=utf-8'
    );
    onToast?.('Exported Option Chain Deep Analysis report (.md).', 'success');
  };

  const oiBasisLabel = analysis?.oiChangeBasis === 'prev_close'
    ? 'Chg OI: vs Prev Session Close'
    : (analysis?.oiChangeBasis === 'intraday_range'
      ? (payload?.prevOiHydrating ? 'Chg OI: Intraday Range (hydrating EOD OI…)' : 'Chg OI: Intraday OI Range')
      : 'Chg OI: Unavailable');

  const legColCount = 5 + (showGreeks ? 3 : 0) + (showBidAsk ? 1 : 0);

  return (
    <section className="oc-page">
      {/* Page Header & Controls */}
      <div className="sheet-head oc-header">
        <div>
          <div className="oc-title-row">
            <h2>Nifty & BankNifty Option Chain</h2>
            <span className={`oc-live-pill ${wsConnected ? 'ws-live' : (payload?.isLive ? 'live' : 'cached')}`}>
              <span className={`oc-live-dot${wsConnected ? ' pulse' : ''}`} />
              {wsConnected
                ? `${providerLabel} WS Live`
                : (wsConnecting
                  ? `${providerLabel} WS Connecting…`
                  : (payload?.isLive ? `${providerLabel} NFO Live` : 'Cached Snapshot'))}
            </span>
          </div>
          <p className="oc-subtitle">
            Live {providerLabel} NFO derivatives chain with real-time WebSocket ticks, Black-Scholes Greeks, IV skew, Max Pain, Dealer Net GEX, OI walls, and spot-derived playbooks.
          </p>
        </div>

        <div className="oc-toolbar-controls">
          <div className="oc-seg-group" role="group" aria-label="Select Index Underlying">
            {SYMBOLS.map((sItem) => (
              <button
                key={sItem.id}
                type="button"
                aria-pressed={symbol === sItem.id}
                className={`oc-seg-btn${symbol === sItem.id ? ' active' : ''}`}
                onClick={() => handleSymbolChange(sItem.id)}
              >
                {sItem.label}
              </button>
            ))}
          </div>

          <label className="oc-select-wrap">
            <span className="oc-sr-only">Expiry Date</span>
            <select
              className="oc-select"
              value={expiry || payload?.expiry || ''}
              onChange={(e) => {
                setExpiry(e.target.value);
                setSelectedStrike(null);
              }}
              aria-label="Option Expiry Date"
            >
              {expiries.map((eItem) => (
                <option key={eItem.expiry} value={eItem.expiry}>
                  {fmtIsoDayShort(eItem.expiry)} ({eItem.dte?.toFixed(1)}d · {eItem.isMonthly ? 'Monthly' : 'Weekly'})
                </option>
              ))}
            </select>
          </label>

          <div className="oc-seg-group" role="group" aria-label="Strikes Around ATM">
            {STRIKE_WINDOWS.map((w) => (
              <button
                key={w}
                type="button"
                aria-pressed={strikes === w}
                className={`oc-seg-btn oc-seg-sm${strikes === w ? ' active' : ''}`}
                onClick={() => setStrikes(w)}
                title={`Display ±${w} strikes around ATM`}
              >
                ±{w}
              </button>
            ))}
          </div>

          <button
            type="button"
            aria-pressed={liveStreamEnabled}
            className={`btn btn-sm oc-ws-btn${wsConnected ? ' live' : (wsConnecting ? ' connecting' : '')}`}
            onClick={() => onToggleLiveStream?.()}
            disabled={!onToggleLiveStream}
            title={kiteSessionActive
              ? `Toggle ${providerLabel} real-time WebSocket stream for Spot, Future, VIX & visible option strikes`
              : 'Connect Zerodha Kite or INDmoney API token in Connected Brokers to enable WebSocket streaming'}
          >
            <Radio size={13} />
            <span>{wsConnected ? 'WS: Live' : (wsConnecting ? 'WS: Connecting…' : 'WS: Off')}</span>
          </button>

          <button
            type="button"
            aria-pressed={autoRefresh}
            className="btn btn-sm"
            onClick={() => setAutoRefresh((v) => !v)}
            title={isNseOpen ? 'Toggle 30s live auto-refresh during NSE market hours' : 'Auto-refresh resumes automatically when NSE opens'}
          >
            {autoRefresh ? <Pause size={13} /> : <Play size={13} />}
            <span>{autoRefresh ? (isNseOpen ? 'Auto 30s' : 'Auto Ready') : 'Paused'}</span>
          </button>

          <button
            type="button"
            className="btn btn-sm btn-primary"
            onClick={handleForceRefresh}
            disabled={refreshing}
          >
            {refreshing ? <Loader2 size={13} className="spin" /> : <RefreshCw size={13} />}
            <span>{refreshing ? 'Refreshing…' : 'Refresh'}</span>
          </button>

          <button type="button" className="btn btn-sm" onClick={handleExportCsv} disabled={!rows.length} title="Export Option Chain table as CSV">
            <Download size={13} />
            <span>CSV</span>
          </button>

          <button type="button" className="btn btn-sm" onClick={handleExportMd} disabled={!analysis} title="Export Deep Analysis Report as Markdown">
            <FileText size={13} />
            <span>Report</span>
          </button>
        </div>
      </div>

      {/* WebSocket Live Telemetry Bar */}
      <div className={`oc-ws-bar${wsConnected ? ' live' : (wsConnecting ? ' connecting' : '')}`}>
        <div className="oc-ws-bar-main">
          <span className={`oc-ws-state${wsConnected ? ' live' : (wsConnecting ? ' connecting' : '')}`}>
            <Radio size={13} />
            <strong>
              {wsConnected
                ? `${providerLabel} WebSocket Connected`
                : (wsConnecting
                  ? `Connecting to ${providerLabel} WebSocket…`
                  : (kiteSessionActive ? `${providerLabel} WebSocket Ready (Off)` : 'WebSocket Inactive'))}
            </strong>
          </span>
          <span className="oc-ws-sep">·</span>
          <span>Mode: <strong>{wsConnected ? 'Full Depth + OI' : 'REST Snapshot'}</strong></span>
          {wsSubscribedCount > 0 && (
            <>
              <span className="oc-ws-sep">·</span>
              <span className="num">Subscribed: <strong>{wsSubscribedCount}</strong> instruments (Spot · Fut · VIX · ±{strikes} strikes)</span>
            </>
          )}
          {wsStats && (
            <>
              <span className="oc-ws-sep">·</span>
              <span className="num">
                Live Streams:{' '}
                <strong>
                  {[
                    wsStats.spotLive ? 'Spot' : null,
                    wsStats.futureLive ? 'Fut' : null,
                    wsStats.vixLive ? 'VIX' : null,
                    wsStats.liveLegsCount > 0 ? `${wsStats.liveLegsCount}/${wsStats.totalLegsCount} option legs` : null,
                  ].filter(Boolean).join(' · ') || 'Waiting for ticks…'}
                </strong>
              </span>
            </>
          )}
        </div>
        <div className="oc-ws-bar-right num">
          {wsConnected && optNum(liveStreamStatus?.ticksReceived) > 0 && (
            <span>Ticks: <strong>{liveStreamStatus.ticksReceived.toLocaleString('en-IN')}</strong></span>
          )}
          {wsLastTickAt && (
            <span>Last Tick: <strong>{fmtTimeSec(wsLastTickAt)}</strong></span>
          )}
          {!wsConnected && kiteSessionActive && onToggleLiveStream && (
            <button type="button" className="btn btn-sm" onClick={() => onToggleLiveStream()}>
              Enable Live WS
            </button>
          )}
        </div>
      </div>

      {/* Meta / Freshness Strip */}
      <div className="oc-meta-strip">
        <span>
          <Clock size={12} /> Updated:{' '}
          {wsConnected && wsLastTickAt
            ? `${fmtTimeSec(wsLastTickAt)} IST (Live WS)`
            : (payload?.fetchedAt ? fmtDateTime(payload.fetchedAt) : '—')}
        </span>
        <span>{oiBasisLabel}</span>
        {analysis?.totalStrikesAnalyzed > 0 && (
          <span>Analyzed {analysis.totalStrikesAnalyzed} strikes (showing ±{strikes} around ATM)</span>
        )}
        <span>Risk-free rate 6.50% · Lot Size {analysis?.lotSize ?? '—'}</span>
      </div>

      {/* Accessible Error Banner */}
      {error && (
        <div className="oc-alert oc-alert-error" role="alert">
          <AlertTriangle size={16} />
          <span>{error}</span>
        </div>
      )}

      {/* Stale / Cached Snapshot Notice */}
      {payload?.staleWarning && !error && (
        <div className="oc-alert oc-alert-warn" role="status">
          <AlertTriangle size={16} />
          <span>{payload.staleWarning}</span>
        </div>
      )}

      {/* Post-Close Next-Day Spot Signals (Both NIFTY 50 & BANKNIFTY · Auto 16:00 IST) */}
      <OptionChainNextDaySignals
        brief={nextDayData?.brief || null}
        schedule={nextDayData?.schedule || null}
        loading={nextDayLoading}
        refreshing={nextDayRefreshing}
        activeSymbol={symbol}
        onSelectSymbol={handleSymbolChange}
        onRefresh={handleRefreshNextDaySignals}
      />

      {loading && !analysis ? (
        <div className="oc-loading-card">
          <Loader2 size={24} className="spin" />
          <p>Fetching official Kite NFO Option Chain & computing Black-Scholes Greeks, Max Pain, and Dealer GEX…</p>
        </div>
      ) : analysis ? (
        <>
          {/* Deep Spot-Derived Analysis Dashboard */}
          <OptionChainAnalysis analysis={analysis} />

          {/* Interactive SVG Charts */}
          <OptionChainCharts
            analysis={analysis}
            selectedStrike={selectedStrike}
            onSelectStrike={(k) => setSelectedStrike((prev) => (prev === k ? null : k))}
          />

          {/* Classic Symmetric Option Chain Table */}
          <div className="oc-table-card">
            <div className="oc-table-head-bar">
              <div>
                <h3>{analysis.label} Option Chain — {fmtIsoDayShort(analysis.expiry)}</h3>
                <p>Click any strike row to inspect full Call vs Put Greeks, Bid/Ask liquidity, and straddle pricing.</p>
              </div>
              <div className="oc-table-actions">
                <button
                  type="button"
                  aria-pressed={showGreeks}
                  className={`btn btn-sm${showGreeks ? ' btn-primary' : ''}`}
                  onClick={() => setShowGreeks((v) => !v)}
                >
                  <SlidersHorizontal size={13} />
                  <span>Greeks (Δ Γ Θ)</span>
                </button>
                <button
                  type="button"
                  aria-pressed={showBidAsk}
                  className={`btn btn-sm${showBidAsk ? ' btn-primary' : ''}`}
                  onClick={() => setShowBidAsk((v) => !v)}
                >
                  <span>Bid / Ask</span>
                </button>
                <button type="button" className="btn btn-sm" onClick={scrollToAtm}>
                  <Crosshair size={13} />
                  <span>Jump ATM</span>
                </button>
              </div>
            </div>

            {/* Selected Strike Deep Inspector Drawer */}
            {inspectedRow && (
              <div className="oc-inspector">
                <div className="oc-inspector-top">
                  <div className="oc-inspector-title num">
                    <strong>Strike {inspectedRow.strike.toLocaleString('en-IN')}</strong>
                    <span>
                      ({fmt2(inspectedRow.distFromSpotPts, true)} pts / {optNum(inspectedRow.distFromSpotPct)?.toFixed(2) ?? '—'}% vs Spot)
                    </span>
                    <span className="oc-mini-pill">Strike PCR {inspectedRow.strikePcr != null ? inspectedRow.strikePcr.toFixed(2) : '—'}</span>
                    <span className={`oc-mini-pill ${inspectedRow.netGexCr >= 0 ? 'oc-tone-profit' : 'oc-tone-loss'}`}>
                      Net GEX {inspectedRow.netGexCr >= 0 ? '+' : '−'}₹{Math.abs(inspectedRow.netGexCr).toFixed(2)} Cr
                    </span>
                    {inspectedRow.ce?.ltp > 0 && inspectedRow.pe?.ltp > 0 && (
                      <span className="oc-mini-pill oc-tone-accent">
                        Straddle ₹{fmt2(inspectedRow.ce.ltp + inspectedRow.pe.ltp)} (₹{Math.round((inspectedRow.ce.ltp + inspectedRow.pe.ltp) * (analysis.lotSize || 1)).toLocaleString('en-IN')}/lot)
                      </span>
                    )}
                  </div>
                  <button type="button" className="btn btn-sm" onClick={() => setSelectedStrike(null)}>Close</button>
                </div>
                <div className="oc-inspector-grid num">
                  <div className="oc-insp-side">
                    <div className="oc-insp-head neg">CALL ({inspectedRow.ce?.tradingsymbol || `${inspectedRow.strike} CE`})</div>
                    <div className="oc-insp-metrics">
                      <div><span>LTP / Chg</span><strong>₹{fmt2(inspectedRow.ce?.ltp)} ({fmt2(inspectedRow.ce?.change, true)})</strong></div>
                      <div><span>OI / Chg OI</span><strong>{fmtOiCell(inspectedRow.ce?.oi)} ({fmtOiCell(inspectedRow.ce?.chgOi, true)})</strong></div>
                      <div><span>IV / Vol</span><strong>{inspectedRow.ce?.iv != null ? `${inspectedRow.ce.iv.toFixed(2)}%` : '—'} · {fmtOiCell(inspectedRow.ce?.volume)}</strong></div>
                      <div><span>Δ / Γ / Θ / ν</span><strong>{fmtGreek(inspectedRow.ce?.delta, 3)} / {fmtGreek(inspectedRow.ce?.gamma, 5)} / {fmtGreek(inspectedRow.ce?.theta, 2)} / {fmtGreek(inspectedRow.ce?.vega, 2)}</strong></div>
                      <div><span>Intrinsic / Time</span><strong>₹{fmt2(inspectedRow.ce?.intrinsic)} / ₹{fmt2(inspectedRow.ce?.timeValue)}</strong></div>
                      <div><span>Bid / Ask (Sprd)</span><strong>{fmt2(inspectedRow.ce?.bid)} / {fmt2(inspectedRow.ce?.ask)} ({inspectedRow.ce?.spreadPct != null ? `${inspectedRow.ce.spreadPct.toFixed(2)}%` : '—'})</strong></div>
                    </div>
                  </div>
                  <div className="oc-insp-side">
                    <div className="oc-insp-head pos">PUT ({inspectedRow.pe?.tradingsymbol || `${inspectedRow.strike} PE`})</div>
                    <div className="oc-insp-metrics">
                      <div><span>LTP / Chg</span><strong>₹{fmt2(inspectedRow.pe?.ltp)} ({fmt2(inspectedRow.pe?.change, true)})</strong></div>
                      <div><span>OI / Chg OI</span><strong>{fmtOiCell(inspectedRow.pe?.oi)} ({fmtOiCell(inspectedRow.pe?.chgOi, true)})</strong></div>
                      <div><span>IV / Vol</span><strong>{inspectedRow.pe?.iv != null ? `${inspectedRow.pe.iv.toFixed(2)}%` : '—'} · {fmtOiCell(inspectedRow.pe?.volume)}</strong></div>
                      <div><span>Δ / Γ / Θ / ν</span><strong>{fmtGreek(inspectedRow.pe?.delta, 3)} / {fmtGreek(inspectedRow.pe?.gamma, 5)} / {fmtGreek(inspectedRow.pe?.theta, 2)} / {fmtGreek(inspectedRow.pe?.vega, 2)}</strong></div>
                      <div><span>Intrinsic / Time</span><strong>₹{fmt2(inspectedRow.pe?.intrinsic)} / ₹{fmt2(inspectedRow.pe?.timeValue)}</strong></div>
                      <div><span>Bid / Ask (Sprd)</span><strong>{fmt2(inspectedRow.pe?.bid)} / {fmt2(inspectedRow.pe?.ask)} ({inspectedRow.pe?.spreadPct != null ? `${inspectedRow.pe.spreadPct.toFixed(2)}%` : '—'})</strong></div>
                    </div>
                  </div>
                </div>
              </div>
            )}

            <div className="oc-table-wrap">
              <table className="oc-table num">
                <thead>
                  <tr className="oc-super-head">
                    <th colSpan={legColCount} className="oc-th-calls">CALLS (CE — Resistance & Overhead Supply)</th>
                    <th className="oc-th-strike-super">STRIKE</th>
                    <th colSpan={legColCount} className="oc-th-puts">PUTS (PE — Support & Downside Cushion)</th>
                  </tr>
                  <tr>
                    <th>OI</th>
                    <th>Chg OI</th>
                    <th>Vol</th>
                    <th>IV%</th>
                    {showGreeks && <th>Δ</th>}
                    {showGreeks && <th>Γ</th>}
                    {showGreeks && <th>Θ</th>}
                    {showBidAsk && <th>Bid/Ask</th>}
                    <th>LTP (Chg)</th>
                    <th className="oc-col-strike">Strike</th>
                    <th>LTP (Chg)</th>
                    {showBidAsk && <th>Bid/Ask</th>}
                    {showGreeks && <th>Θ</th>}
                    {showGreeks && <th>Γ</th>}
                    {showGreeks && <th>Δ</th>}
                    <th>IV%</th>
                    <th>Vol</th>
                    <th>Chg OI</th>
                    <th>OI</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => {
                    const ce = r.ce || {};
                    const pe = r.pe || {};
                    const ceChg = optNum(ce.change);
                    const peChg = optNum(pe.change);
                    const ceChgOi = optNum(ce.chgOi);
                    const peChgOi = optNum(pe.chgOi);
                    const ceB = buildupBadge(ce.buildupCode);
                    const peB = buildupBadge(pe.buildupCode);
                    const isSelected = selectedStrike === r.strike;
                    return (
                      <React.Fragment key={r.strike}>
                        <tr
                          ref={r.isAtm ? atmRowRef : null}
                          tabIndex={0}
                          aria-selected={isSelected}
                          className={`oc-row${r.isAtm ? ' oc-row-atm' : ''}${isSelected ? ' oc-row-selected' : ''}`}
                          onClick={() => setSelectedStrike((prev) => (prev === r.strike ? null : r.strike))}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              setSelectedStrike((prev) => (prev === r.strike ? null : r.strike));
                            }
                          }}
                        >
                          {/* CALL SIDE */}
                          <td className={`oc-oi-cell${r.ceItm ? ' oc-itm-ce' : ''}`}>
                            <div className="oc-oi-bar oc-oi-bar-ce" style={{ width: `${Math.min(100, r.ceOiBarPct || 0)}%` }} />
                            <span className="oc-oi-val">{fmtOiCell(ce.oi)}</span>
                          </td>
                          <td className={`${r.ceItm ? 'oc-itm-ce ' : ''}${ceChgOi != null ? (ceChgOi >= 0 ? 'pos' : 'neg') : ''}`}>
                            {fmtOiCell(ce.chgOi, true)}
                            {ceB && <span className={`oc-b-pill ${ceB.cls}`} title={ceB.title}>{ceB.short}</span>}
                          </td>
                          <td className={r.ceItm ? 'oc-itm-ce' : ''}>{fmtOiCell(ce.volume)}</td>
                          <td className={r.ceItm ? 'oc-itm-ce' : ''}>{ce.iv != null ? `${ce.iv.toFixed(1)}%` : '—'}</td>
                          {showGreeks && <td className={r.ceItm ? 'oc-itm-ce' : ''}>{fmtGreek(ce.delta, 2)}</td>}
                          {showGreeks && <td className={r.ceItm ? 'oc-itm-ce' : ''}>{fmtGreek(ce.gamma, 4)}</td>}
                          {showGreeks && <td className={r.ceItm ? 'oc-itm-ce' : ''}>{fmtGreek(ce.theta, 1)}</td>}
                          {showBidAsk && <td className={`oc-ba-cell${r.ceItm ? ' oc-itm-ce' : ''}`}>{fmt2(ce.bid)}/{fmt2(ce.ask)}</td>}
                          <td className={`oc-ltp-cell${r.ceItm ? ' oc-itm-ce' : ''}${ce.wsLive ? ' oc-ws-ticked' : ''}`}>
                            <span className="oc-ltp-val">{fmt2(ce.ltp)}</span>
                            <span className={`oc-ltp-chg ${ceChg != null ? (ceChg >= 0 ? 'pos' : 'neg') : ''}`}>
                              {ceChg != null ? fmt2(ceChg, true) : ''}
                            </span>
                          </td>

                          {/* CENTER STRIKE */}
                          <td className="oc-col-strike">
                            <div className="oc-strike-wrap">
                              <strong>{r.strike.toLocaleString('en-IN')}</strong>
                              <span className="oc-strike-badges">
                                {r.isAtm && <span className="oc-sb oc-sb-atm" title="At-The-Money Strike">ATM</span>}
                                {r.isMaxCallOi && <span className="oc-sb oc-sb-res" title="Highest Call OI (Resistance Wall)">R</span>}
                                {r.isMaxPutOi && <span className="oc-sb oc-sb-sup" title="Highest Put OI (Support Wall)">S</span>}
                                {r.isMaxPain && <span className="oc-sb oc-sb-mp" title="Max Pain Strike">MP</span>}
                              </span>
                            </div>
                          </td>

                          {/* PUT SIDE */}
                          <td className={`oc-ltp-cell${r.peItm ? ' oc-itm-pe' : ''}${pe.wsLive ? ' oc-ws-ticked' : ''}`}>
                            <span className="oc-ltp-val">{fmt2(pe.ltp)}</span>
                            <span className={`oc-ltp-chg ${peChg != null ? (peChg >= 0 ? 'pos' : 'neg') : ''}`}>
                              {peChg != null ? fmt2(peChg, true) : ''}
                            </span>
                          </td>
                          {showBidAsk && <td className={`oc-ba-cell${r.peItm ? ' oc-itm-pe' : ''}`}>{fmt2(pe.bid)}/{fmt2(pe.ask)}</td>}
                          {showGreeks && <td className={r.peItm ? 'oc-itm-pe' : ''}>{fmtGreek(pe.theta, 1)}</td>}
                          {showGreeks && <td className={r.peItm ? 'oc-itm-pe' : ''}>{fmtGreek(pe.gamma, 4)}</td>}
                          {showGreeks && <td className={r.peItm ? 'oc-itm-pe' : ''}>{fmtGreek(pe.delta, 2)}</td>}
                          <td className={r.peItm ? 'oc-itm-pe' : ''}>{pe.iv != null ? `${pe.iv.toFixed(1)}%` : '—'}</td>
                          <td className={r.peItm ? 'oc-itm-pe' : ''}>{fmtOiCell(pe.volume)}</td>
                          <td className={`${r.peItm ? 'oc-itm-pe ' : ''}${peChgOi != null ? (peChgOi >= 0 ? 'pos' : 'neg') : ''}`}>
                            {peB && <span className={`oc-b-pill ${peB.cls}`} title={peB.title}>{peB.short}</span>}
                            {fmtOiCell(pe.chgOi, true)}
                          </td>
                          <td className={`oc-oi-cell oc-oi-cell-pe${r.peItm ? ' oc-itm-pe' : ''}`}>
                            <div className="oc-oi-bar oc-oi-bar-pe" style={{ width: `${Math.min(100, r.peOiBarPct || 0)}%` }} />
                            <span className="oc-oi-val">{fmtOiCell(pe.oi)}</span>
                          </td>
                        </tr>
                      </React.Fragment>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="oc-totals-row">
                    <td>{fmtOiCell(analysis.summary?.totalCallOi)}</td>
                    <td>{fmtOiCell(analysis.summary?.totalCallChgOi, true)}</td>
                    <td>{fmtOiCell(analysis.summary?.totalCallVol)}</td>
                    <td colSpan={legColCount - 3} className="oc-tot-note">Total Calls</td>
                    <td className="oc-col-strike">PCR {analysis.summary?.pcrOi != null ? analysis.summary.pcrOi.toFixed(2) : '—'}</td>
                    <td colSpan={legColCount - 3} className="oc-tot-note">Total Puts</td>
                    <td>{fmtOiCell(analysis.summary?.totalPutVol)}</td>
                    <td>{fmtOiCell(analysis.summary?.totalPutChgOi, true)}</td>
                    <td>{fmtOiCell(analysis.summary?.totalPutOi)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>

            <div className="oc-table-legend">
              <span><strong>Shaded cells:</strong> In-The-Money (ITM)</span>
              <span><strong className="oc-sb oc-sb-atm">ATM</strong> Nearest Spot</span>
              <span><strong className="oc-sb oc-sb-res">R</strong> Call Wall</span>
              <span><strong className="oc-sb oc-sb-sup">S</strong> Put Wall</span>
              <span><strong className="oc-sb oc-sb-mp">MP</strong> Max Pain</span>
              <span><strong>LB</strong> Long Buildup · <strong>SB</strong> Short Buildup · <strong>SC</strong> Short Covering · <strong>LU</strong> Long Unwinding</span>
            </div>
          </div>
        </>
      ) : null}
    </section>
  );
}
