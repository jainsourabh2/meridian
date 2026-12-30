import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import '../styles/features-intraday.css';
import {
  Clock,
  FileSearch,
  Loader2,
  Pause,
  Play,
  Radio,
  RefreshCw,
  Zap,
} from 'lucide-react';
import { apiGet, apiPost } from '../utils/api';
import { fmtDateTime } from '../utils/format';
import {
  DEFAULT_INTRADAY_STRATEGY_ID,
  INTRADAY_MAX_DAYS,
  INTRADAY_PULL_INTERVAL_MS,
} from '../utils/intradayConstants';
import { getPurgeCutoffDate } from '../utils/intradayIndicators';
import { applyLiveTickToSelectedStock, applyLiveTicksToIntraday } from '../utils/intradayLiveOverlay';
import { optNum } from '../utils/safePrimitives';
import { useMountedRef } from '../hooks/useMountedRef';
import IntradayAutoPullPill from './IntradayAutoPullPill';
import IntradayChart from './IntradayChart';
import IntradayPostDayAnalysis from './IntradayPostDayAnalysis';
import IntradayScannerPane from './IntradayScannerPane';
import IntradayStrategyGrid from './IntradayStrategyGrid';
import IntradayTradeBook from './IntradayTradeBook';

export default function IntradayTab({
  userSub = '',
  marketStatus,
  onToast,
  kiteSessionActive = false,
  liveStreamEnabled = false,
  liveStreamStatus = null,
  liveTicks = null,
  onToggleLiveStream = null,
}) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [syncingAll, setSyncingAll] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [clearSeq, setClearSeq] = useState(0);
  const [selectedSym, setSelectedSym] = useState('RELIANCE');
  const [strategyId, setStrategyId] = useState(DEFAULT_INTRADAY_STRATEGY_ID);
  const [autoPull, setAutoPull] = useState(true);
  const [pullResetSeq, setPullResetSeq] = useState(0);
  const [pullCount, setPullCount] = useState(0);
  const [scannerQuery, setScannerQuery] = useState('');
  const [scannerFilter, setScannerFilter] = useState('ALL');
  const [scannerSort, setScannerSort] = useState('SIGNAL');

  const isNseOpen = marketStatus?.state === 'open';
  const isNsePreOpen = marketStatus?.state === 'preopen';
  const wsLive = Boolean(liveStreamEnabled && liveStreamStatus?.state === 'connected');
  const wsConnecting = Boolean(liveStreamEnabled && liveStreamStatus?.state === 'connecting');
  const busy = refreshing || syncingAll || clearing;

  const mountedRef = useMountedRef();
  const refreshingRef = useRef(false);
  const clearingRef = useRef(false);
  const tbSyncInFlightRef = useRef(false);
  const navSeqRef = useRef(0);
  const clearSeqRef = useRef(0);
  const selectedSymRef = useRef(selectedSym);
  const strategyIdRef = useRef(strategyId);
  const loadedSymRef = useRef(selectedSym);
  const loadedStratRef = useRef(strategyId);
  const chartPaneRef = useRef(null);
  const postDayRef = useRef(null);

  const applyPayload = useCallback((res, incrementPull = false, { preserveTradeBook = false } = {}) => {
    if (!mountedRef.current || !res?.ok) return;
    setData((prev) => (preserveTradeBook && prev?.tradeBook ? { ...res, tradeBook: prev.tradeBook } : res));
    setLoadError('');
    if (res.selectedStock?.sym) {
      selectedSymRef.current = res.selectedStock.sym;
      loadedSymRef.current = res.selectedStock.sym;
      setSelectedSym(res.selectedStock.sym);
    }
    if (res.activeStrategy?.id) {
      strategyIdRef.current = res.activeStrategy.id;
      loadedStratRef.current = res.activeStrategy.id;
      setStrategyId(res.activeStrategy.id);
    }
    if (incrementPull) {
      setPullCount((c) => c + 1);
      setPullResetSeq((n) => n + 1);
    }
  }, [mountedRef]);

  const loadWorkspace = useCallback(async (sym, strat, showSpinner = false) => {
    const seq = ++navSeqRef.current;
    const reqClearSeq = clearSeqRef.current;
    if (showSpinner) {
      setLoading(true);
      setLoadError('');
    }
    try {
      const qs = new URLSearchParams();
      if (strat) qs.set('strategy', strat);
      if (sym) qs.set('sym', sym);
      const r = await apiGet(`/api/market/intraday?${qs.toString()}`, { fresh: true });
      if (!mountedRef.current || seq !== navSeqRef.current) return;
      if (r?.ok) {
        applyPayload(r, showSpinner, { preserveTradeBook: clearingRef.current || clearSeqRef.current !== reqClearSeq });
      } else if (!r?.aborted) {
        const msg = r?.error || 'Could not load Nifty 50 5-minute intraday data.';
        if (showSpinner) setLoadError(msg);
        onToast?.(msg);
      }
    } finally {
      if (mountedRef.current && showSpinner && seq === navSeqRef.current) setLoading(false);
    }
  }, [mountedRef, applyPayload, onToast]);

  // Initial load on mount
  useEffect(() => {
    loadWorkspace(selectedSymRef.current, strategyIdRef.current, true);
    return () => { navSeqRef.current += 1; };
  }, [loadWorkspace]);

  // Auto-reset an open overnight tab the moment IST crosses the 08:30 morning reset boundary
  // (or when NSE transitions into pre-market/open), so prior-day signals never linger on screen.
  const loadedCutoffRef = useRef('');
  loadedCutoffRef.current = data?.meta?.cutoffDay || '';
  const prevMarketStateRef = useRef(marketStatus?.state || '');
  useEffect(() => {
    const nextState = marketStatus?.state || '';
    const prevState = prevMarketStateRef.current;
    prevMarketStateRef.current = nextState;
    if (
      prevState &&
      prevState !== nextState &&
      (nextState === 'preopen' || nextState === 'open' || (prevState === 'open' && nextState === 'closed')) &&
      !refreshingRef.current &&
      !clearingRef.current
    ) {
      loadWorkspace(selectedSymRef.current, strategyIdRef.current, false);
    }
  }, [marketStatus?.state, loadWorkspace]);

  useEffect(() => {
    const checkRollover = () => {
      if (document.visibilityState !== 'visible') return;
      const loadedCutoff = loadedCutoffRef.current;
      if (!loadedCutoff || refreshingRef.current || clearingRef.current) return;
      const { cutoffExclusive } = getPurgeCutoffDate(new Date());
      if (cutoffExclusive && cutoffExclusive > loadedCutoff) {
        loadedCutoffRef.current = cutoffExclusive;
        loadWorkspace(selectedSymRef.current, strategyIdRef.current, false);
      }
    };
    const timer = setInterval(checkRollover, 30_000);
    document.addEventListener('visibilitychange', checkRollover);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', checkRollover);
    };
  }, [loadWorkspace]);

  const triggerPull = useCallback(async ({ mode = 'manual', force = false, syncAllStrategies = false } = {}) => {
    if (refreshingRef.current || clearingRef.current) return;
    refreshingRef.current = true;
    const reqSym = selectedSymRef.current;
    const reqStrat = strategyIdRef.current;
    const reqClearSeq = clearSeqRef.current;
    if (syncAllStrategies) setSyncingAll(true);
    else setRefreshing(true);
    try {
      const r = await apiPost('/api/market/intraday/refresh', {
        mode,
        force,
        syncAllStrategies,
        strategy: reqStrat,
        sym: reqSym,
      });
      if (!mountedRef.current) return;
      if (r?.ok) {
        const clearedMidPull = clearSeqRef.current !== reqClearSeq;
        const stratChangedMidPull = strategyIdRef.current !== reqStrat;
        const symChangedMidPull = selectedSymRef.current !== reqSym;
        if (stratChangedMidPull || symChangedMidPull || clearedMidPull) {
          // Never paint stale-strategy stock list or resurrect cleared tradeBook items mid-pull:
          // increment pull counter and fetch fresh aligned workspace for current selection
          setPullCount((c) => c + 1);
          setPullResetSeq((n) => n + 1);
          const seq = ++navSeqRef.current;
          const qs = new URLSearchParams({ sym: selectedSymRef.current, strategy: strategyIdRef.current });
          apiGet(`/api/market/intraday/stock?${qs.toString()}`, { fresh: true }).then((freshSel) => {
            if (mountedRef.current && seq === navSeqRef.current && freshSel?.ok) applyPayload(freshSel, false);
          });
        } else {
          applyPayload(r, true);
        }
        if (r.pullWarning && (mode === 'manual' || syncAllStrategies)) {
          onToast?.(r.pullWarning);
        } else if (syncAllStrategies) {
          const stratCount = r.strategies?.length || 10;
          onToast?.(`Scanned all ${stratCount} strategies across Nifty 50 (${r.tradeBook?.items?.length ?? 0} trade book entries)`);
        } else if (mode === 'manual') {
          onToast?.(r.cached ? '5-minute candles are already up to date' : 'Pulled latest 5-minute Nifty 50 candles');
        }
      } else if (!r?.aborted && (mode === 'manual' || syncAllStrategies)) {
        onToast?.(r?.error || 'Could not pull 5-minute Nifty 50 candles');
      }
    } finally {
      refreshingRef.current = false;
      if (mountedRef.current) {
        setRefreshing(false);
        setSyncingAll(false);
      }
    }
  }, [mountedRef, applyPayload, onToast]);

  const handleAutoPull = useCallback(() => {
    triggerPull({ mode: 'auto', force: false });
  }, [triggerPull]);

  const handleBarCloseSync = useCallback(() => {
    if (refreshingRef.current || clearingRef.current) return;
    loadWorkspace(selectedSymRef.current, strategyIdRef.current, false);
  }, [loadWorkspace]);

  const handleTradeBookLiveSync = useCallback(async () => {
    if (refreshingRef.current || clearingRef.current || tbSyncInFlightRef.current) return;
    tbSyncInFlightRef.current = true;
    const reqClearSeq = clearSeqRef.current;
    const reqStrat = strategyIdRef.current;
    try {
      const qs = new URLSearchParams();
      if (reqStrat) qs.set('activeStrategy', reqStrat);
      const r = await apiGet(`/api/market/intraday/tradebook?${qs.toString()}`, { fresh: true });
      if (!mountedRef.current || clearingRef.current || clearSeqRef.current !== reqClearSeq) return;
      if (r?.ok && Array.isArray(r.items)) {
        setData((prev) =>
          prev
            ? {
                ...prev,
                tradeBook: {
                  ...prev.tradeBook,
                  items: r.items,
                  stats: r.stats || prev.tradeBook?.stats,
                  todayIst: r.todayIst || prev.tradeBook?.todayIst,
                  hhmm: r.hhmm || prev.tradeBook?.hhmm,
                  purgeHhmmIst: r.purgeHhmmIst || prev.tradeBook?.purgeHhmmIst,
                  purgedCount: r.purgedCount ?? prev.tradeBook?.purgedCount ?? 0,
                },
              }
            : prev
        );
      }
    } finally {
      tbSyncInFlightRef.current = false;
    }
  }, [mountedRef]);

  const handleSyncAllStrategies = useCallback(() => {
    triggerPull({ mode: 'manual', force: false, syncAllStrategies: true });
  }, [triggerPull]);

  const handleSelectStock = useCallback(async (sym, nextStrat = null) => {
    if (clearingRef.current) return;
    const targetSym = String(sym || loadedSymRef.current || 'RELIANCE').trim().toUpperCase();
    if (!targetSym) return;
    const seq = ++navSeqRef.current;
    const reqClearSeq = clearSeqRef.current;
    const targetStrat = nextStrat || strategyIdRef.current;
    selectedSymRef.current = targetSym;
    strategyIdRef.current = targetStrat;
    setSelectedSym(targetSym);
    if (nextStrat) setStrategyId(nextStrat);
    const qs = new URLSearchParams({ sym: targetSym, strategy: targetStrat });
    const r = await apiGet(`/api/market/intraday/stock?${qs.toString()}`, { fresh: true });
    if (!mountedRef.current || seq !== navSeqRef.current) return;
    if (r?.ok) {
      applyPayload(r, false, { preserveTradeBook: clearingRef.current || clearSeqRef.current !== reqClearSeq });
    } else {
      selectedSymRef.current = loadedSymRef.current;
      strategyIdRef.current = loadedStratRef.current;
      setSelectedSym(loadedSymRef.current);
      setStrategyId(loadedStratRef.current);
      if (!r?.aborted) onToast?.(r?.error || `Could not load 5-minute chart for ${targetSym}`);
    }
  }, [mountedRef, applyPayload, onToast]);

  const handleSelectStrategy = useCallback(async (nextStrat) => {
    if (!nextStrat || clearingRef.current) return;
    const seq = ++navSeqRef.current;
    const reqClearSeq = clearSeqRef.current;
    strategyIdRef.current = nextStrat;
    setStrategyId(nextStrat);
    const qs = new URLSearchParams({ sym: selectedSymRef.current || loadedSymRef.current || 'RELIANCE', strategy: nextStrat });
    const r = await apiGet(`/api/market/intraday?${qs.toString()}`, { fresh: true });
    if (!mountedRef.current || seq !== navSeqRef.current) return;
    if (r?.ok) {
      applyPayload(r, false, { preserveTradeBook: clearingRef.current || clearSeqRef.current !== reqClearSeq });
    } else {
      strategyIdRef.current = loadedStratRef.current;
      setStrategyId(loadedStratRef.current);
      if (!r?.aborted) onToast?.(r?.error || 'Could not switch intraday strategy');
    }
  }, [mountedRef, applyPayload, onToast]);

  const handleJumpToTradeChart = useCallback((sym, nextStrat = null) => {
    handleSelectStock(sym, nextStrat);
    chartPaneRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [handleSelectStock]);

  const handleScrollToPostDay = useCallback(() => {
    postDayRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, []);

  const handleClearTradeBook = useCallback(async () => {
    if (refreshingRef.current || clearingRef.current) return;
    clearingRef.current = true;
    setClearing(true);
    navSeqRef.current += 1;
    clearSeqRef.current += 1;
    try {
      const r = await apiPost('/api/market/intraday/tradebook/clear', {});
      if (!mountedRef.current) return;
      if (r?.ok) {
        setClearSeq((n) => n + 1);
        onToast?.(`Cleared ${r.cleared ?? 0} trade book entries`);
        setData((prev) =>
          prev
            ? {
                ...prev,
                tradeBook: {
                  ...prev.tradeBook,
                  items: [],
                  stats: { total: 0, buys: 0, sells: 0, reversals: 0, openLegs: 0, targetLegs: 0, trailLegs: 0, stopLegs: 0, reversedLegs: 0, closedLegs: 0, winRatePct: null, avgPnlPct: null, netPnlPct: null, profitFactor: null },
                },
              }
            : prev
        );
      } else if (!r?.aborted) {
        onToast?.(r?.error || 'Could not clear trade book');
      }
    } finally {
      clearSeqRef.current += 1;
      clearingRef.current = false;
      if (mountedRef.current) setClearing(false);
    }
  }, [mountedRef, onToast]);

  const wsOverlayActive = Boolean(
    liveStreamEnabled && (liveStreamStatus?.state === 'connected' || (liveTicks && Object.keys(liveTicks).length > 0))
  );
  const loadedStrategyId = data?.activeStrategy?.id || strategyId;
  const selSymKey = data?.selectedStock?.sym
    ? String(data.selectedStock.sym).trim().toUpperCase().replace(/\.(?:IN|NS|BO)$/i, '')
    : '';
  const selTick = wsOverlayActive && selSymKey && liveTicks && Object.hasOwn(liveTicks, selSymKey)
    ? liveTicks[selSymKey]
    : null;
  // Recompute 15-day indicators & chart strategy ONLY when the selected symbol itself receives a new tick
  const precomputedSelected = useMemo(() => {
    if (!wsOverlayActive || !data?.selectedStock || !selTick) return null;
    return applyLiveTickToSelectedStock(data.selectedStock, selTick, {
      meta: data.meta,
      activeStrategyId: data.activeStrategy?.id,
      isNseOpen,
      strategyId: loadedStrategyId,
      baseUpdatedAtMs: Date.parse(data.meta?.lastPulledAt || ''),
    });
  }, [wsOverlayActive, data?.selectedStock, data?.meta, data?.activeStrategy?.id, selTick, isNseOpen, loadedStrategyId]);

  const liveData = useMemo(
    () => (wsOverlayActive
      ? applyLiveTicksToIntraday(data, liveTicks, { isNseOpen, strategyId: loadedStrategyId, precomputedSelected })
      : data),
    [data, wsOverlayActive, liveTicks, isNseOpen, loadedStrategyId, precomputedSelected]
  );

  const stocks = useMemo(() => liveData?.stocks || [], [liveData?.stocks]);
  const strategies = useMemo(() => liveData?.strategies || [], [liveData?.strategies]);
  const activeStrategy = liveData?.activeStrategy || strategies[0] || null;
  const meta = liveData?.meta || {};
  const retainedDays = meta.retainedDays || [];
  const retainedDaysCount = retainedDays.length || meta.maxDays || INTRADAY_MAX_DAYS;

  const effectiveBias = useCallback(
    (s) => (s?.activePosition && s.activePosition !== 'FLAT' ? s.activePosition : (s?.sessionBias || 'FLAT')),
    []
  );

  const filteredStocks = useMemo(() => {
    const q = scannerQuery.trim().toUpperCase();
    const list = stocks.filter((s) => {
      const bias = effectiveBias(s);
      if (scannerFilter === 'BUY' && bias !== 'BUY') return false;
      if (scannerFilter === 'SELL' && bias !== 'SELL') return false;
      if (scannerFilter === 'SIGNALS' && !(s.todaySignalCount > 0)) return false;
      if (q && !s.sym.includes(q) && !(s.name || '').toUpperCase().includes(q) && !(s.sector || '').toUpperCase().includes(q)) {
        return false;
      }
      return true;
    });
    const posRank = (s) => {
      const b = effectiveBias(s);
      if (s.activePosition === 'BUY') return 4;
      if (s.activePosition === 'SELL') return 3;
      if (b === 'BUY') return 2;
      if (b === 'SELL') return 1;
      return 0;
    };
    return [...list].sort((a, b) => {
      if (scannerSort === 'PCT_DESC') return (optNum(b.dayPct) ?? 0) - (optNum(a.dayPct) ?? 0);
      if (scannerSort === 'PCT_ASC') return (optNum(a.dayPct) ?? 0) - (optNum(b.dayPct) ?? 0);
      if (scannerSort === 'SYM') return a.sym.localeCompare(b.sym);
      const rDiff = posRank(b) - posRank(a);
      if (rDiff !== 0) return rDiff;
      const tDiff = (b.todaySignalCount ?? 0) - (a.todaySignalCount ?? 0);
      if (tDiff !== 0) return tDiff;
      return Math.abs(optNum(b.dayPct) ?? 0) - Math.abs(optNum(a.dayPct) ?? 0);
    });
  }, [stocks, scannerQuery, scannerFilter, scannerSort, effectiveBias]);

  const buyBiasCount = useMemo(() => stocks.filter((s) => effectiveBias(s) === 'BUY').length, [stocks, effectiveBias]);
  const sellBiasCount = useMemo(() => stocks.filter((s) => effectiveBias(s) === 'SELL').length, [stocks, effectiveBias]);
  const activeBench = activeStrategy?.bench || null;

  if (loading && !data) {
    return (
      <section className="sheet">
        <div className="sheet-body" style={{ padding: 48, textAlign: 'center', color: 'var(--ink-muted)' }}>
          <Loader2 size={22} className="spin" style={{ marginBottom: 10 }} />
          <div>Fetching {INTRADAY_MAX_DAYS}-day 5-minute OHLCV candles for all 50 Nifty 50 stocks...</div>
        </div>
      </section>
    );
  }

  if (!data && loadError) {
    return (
      <section className="sheet">
        <div className="sheet-body" style={{ padding: 40, textAlign: 'center' }}>
          <p className="neg" role="alert" style={{ marginBottom: 12 }}>{loadError}</p>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => loadWorkspace(selectedSymRef.current, strategyIdRef.current, true)}
          >
            <RefreshCw size={13} /> Retry loading Intraday 5m
          </button>
        </div>
      </section>
    );
  }
  if (!data) return null;

  return (
    <section className="sheet">
      <div className="sheet-head intraday-sheet-head">
        <div>
          <h2 className="sheet-title" style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <Zap size={18} /> Intraday 5-Min Desk · Nifty 50
            <IntradayAutoPullPill
              autoPull={autoPull}
              isNseOpen={isNseOpen}
              isNsePreOpen={isNsePreOpen}
              kiteSessionActive={kiteSessionActive}
              wsLive={wsLive}
              wsConnecting={wsConnecting}
              intervalMs={INTRADAY_PULL_INTERVAL_MS}
              resetSeq={pullResetSeq}
              onAutoPull={handleAutoPull}
              onBarCloseSync={handleBarCloseSync}
              onTradeBookLiveSync={handleTradeBookLiveSync}
            />
          </h2>
          <p className="sheet-desc">
            Realtime Kite WebSocket 5-minute candlesticks &amp; multi-day v5 strategies across all{' '}
            <strong>{meta.stockCount || stocks.length || 50} Nifty 50</strong> stocks (<strong>{retainedDaysCount} trading days</strong> history
            {retainedDays.length ? `: ${retainedDays[0]} → ${retainedDays[retainedDays.length - 1]}` : ''} for EMA200, Daily EMA5, CPR &amp; Slot RVOL), with live in-place bar evaluation and an auto-clearing daily Trade Book &amp; Post-Day Analysis (purges every morning at{' '}
            <strong>{meta.purgeHhmmIst || '08:30'} IST</strong>).
          </p>
        </div>

        <div className="intraday-head-actions">
          {kiteSessionActive && onToggleLiveStream && (
            <button
              type="button"
              className={`btn btn-sm ws-live-btn ${liveStreamEnabled ? 'active' : ''}`}
              onClick={onToggleLiveStream}
              aria-pressed={liveStreamEnabled}
              style={!liveStreamEnabled && liveStreamStatus?.state === 'error' ? { borderColor: 'var(--loss)', color: 'var(--loss)' } : undefined}
              title={
                liveStreamEnabled
                  ? `Kite WebSocket ${liveStreamStatus?.state === 'connected' ? 'streaming live NSE ticks into active 5m bar' : 'connecting...'} — click to stop`
                  : liveStreamStatus?.state === 'error'
                  ? `${liveStreamStatus.error || 'Live stream disconnected'} — click to reconnect`
                  : 'Auto-connects at 09:00 IST when NSE pre-market begins — click to connect now'
              }
            >
              {liveStreamEnabled ? (
                <span className={`ws-live-dot ${liveStreamStatus?.state === 'connected' ? 'on' : 'connecting'}`} aria-hidden="true" />
              ) : (
                <Radio size={12} aria-hidden="true" />
              )}
              <span>
                {liveStreamEnabled
                  ? (liveStreamStatus?.state === 'connected' ? 'WS: Live' : 'WS: ...')
                  : liveStreamStatus?.state === 'error'
                  ? 'WS: Err'
                  : 'WS: Off'}
              </span>
            </button>
          )}
          <button
            type="button"
            className="btn btn-sm"
            onClick={handleScrollToPostDay}
            title="Jump to Post-Day Intraday Analysis (what worked, what failed, and causal reasons)"
          >
            <FileSearch size={13} aria-hidden="true" />
            Post-Day Analysis
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              const next = !autoPull;
              if (next) setPullResetSeq((n) => n + 1);
              setAutoPull(next);
            }}
            title={autoPull ? 'Pause 2-minute automatic candle pull' : 'Resume 2-minute automatic candle pull'}
          >
            {autoPull ? <Pause size={13} /> : <Play size={13} />}
            {autoPull ? 'Pause 2m' : 'Resume 2m'}
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => triggerPull({ mode: 'manual', force: true })}
            disabled={busy}
          >
            {refreshing ? <Loader2 size={13} className="spin" /> : <RefreshCw size={13} />}
            {refreshing ? 'Pulling 50 stocks...' : 'Pull Now'}
          </button>
        </div>
      </div>

      {/* Meta Status Strip */}
      <div className="intraday-meta-strip">
        <span>
          <Clock size={12} /> Last pull: <strong>{meta.lastPulledAt ? fmtDateTime(meta.lastPulledAt) : 'Not pulled yet'}</strong>
        </span>
        <span>
          Feed: <strong>{wsLive ? 'Zerodha Kite WebSocket (Realtime 5m)' : (meta.source || 'Zerodha Kite Connect (NSE 5m)')}</strong>
        </span>
        {meta.latestBreadth && (
          <span className="num">
            {meta.latestBreadth.isCurrentSession === false
              ? `Prev Breadth (${meta.latestBreadth.day || 'Last session'}): `
              : 'Nifty 50 Breadth: '}
            <strong className={meta.latestBreadth.aboveVwapPct >= 52 ? 'pos' : meta.latestBreadth.aboveVwapPct <= 48 ? 'neg' : ''}>{meta.latestBreadth.aboveVwapPct}% &gt; VWAP</strong>
          </span>
        )}
        <span>
          NSE status: <strong>{marketStatus?.label || 'Checking'}</strong>
        </span>
        <span>
          Session Bias ({activeStrategy?.shortName || 'Strategy'}):{' '}
          <strong className="pos num">{buyBiasCount} BUY</strong> · <strong className="neg num">{sellBiasCount} SELL</strong> ·{' '}
          <span className="num">{Math.max(0, stocks.length - buyBiasCount - sellBiasCount)} Flat</span>
        </span>
        {activeBench && activeBench.trades > 0 && (
          <span className="num">
            {retainedDaysCount}D Nifty 50 ({activeBench.trades} trades):{' '}
            <strong className={activeBench.netPnlPct >= 0 ? 'pos' : 'neg'}>
              {activeBench.netPnlPct >= 0 ? '+' : ''}{activeBench.netPnlPct.toFixed(2)}%
            </strong>
            {activeBench.winRatePct != null && <> · WR <strong>{activeBench.winRatePct}%</strong></>}
            {activeBench.profitFactor != null && <> · PF <strong>{activeBench.profitFactor.toFixed(2)}</strong></>}
          </span>
        )}
        {data?.pullWarning && <span className="neg">{data.pullWarning}</span>}
      </div>

      <IntradayStrategyGrid
        strategies={strategies}
        strategyId={strategyId}
        activeStrategy={activeStrategy}
        daysCount={retainedDaysCount}
        onSelectStrategy={handleSelectStrategy}
      />

      {/* Main Split Workspace: Left Nifty 50 Scanner + Right 5-Min Interactive Chart */}
      <div className="intraday-workspace-grid">
        <IntradayScannerPane
          stocks={stocks}
          filteredStocks={filteredStocks}
          buyBiasCount={buyBiasCount}
          sellBiasCount={sellBiasCount}
          selectedSym={selectedSym}
          scannerQuery={scannerQuery}
          setScannerQuery={setScannerQuery}
          scannerFilter={scannerFilter}
          setScannerFilter={setScannerFilter}
          scannerSort={scannerSort}
          setScannerSort={setScannerSort}
          effectiveBias={effectiveBias}
          onSelectStock={handleSelectStock}
        />

        <div className="intraday-chart-pane" ref={chartPaneRef}>
          <IntradayChart
            stock={liveData?.selectedStock}
            strategyId={strategyId}
            strategies={strategies}
            onSelectStrategy={handleSelectStrategy}
            pullCount={pullCount}
            isMarketLive={Boolean(isNseOpen)}
            todayIst={liveData?.tradeBook?.todayIst || ''}
          />
        </div>
      </div>

      {/* Bottom Full-Width Daily Intraday Trade Book */}
      <IntradayTradeBook
        userSub={userSub}
        tradeBook={liveData?.tradeBook}
        strategies={strategies}
        activeStrategyId={strategyId}
        syncingAll={syncingAll}
        busy={busy}
        wsLive={wsLive}
        isMarketLive={Boolean(isNseOpen)}
        lastTickAt={liveStreamStatus?.lastTickAt || null}
        onSelectEntry={handleSelectStock}
        onSyncAllStrategies={handleSyncAllStrategies}
        onClearBook={handleClearTradeBook}
      />

      {/* Post-Day Intraday Forensic Analysis */}
      <div ref={postDayRef}>
        <IntradayPostDayAnalysis
          activeStrategyId={strategyId}
          strategies={strategies}
          resetSignal={`${meta.cutoffDay || ''}|${clearSeq}`}
          refreshVersion={`${meta.cutoffDay || ''}|${clearSeq}|${meta.lastPulledAt || ''}|${pullCount}|${liveData?.tradeBook?.items?.length || 0}`}
          onSelectEntry={handleJumpToTradeChart}
          onToast={onToast}
        />
      </div>
    </section>
  );
}
