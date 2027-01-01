import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Clock,
  Compass,
  Download,
  FileSearch,
  Layers,
  Loader2,
  RefreshCw,
  Search,
  TrendingDown,
  TrendingUp,
  XCircle,
} from 'lucide-react';
import { apiGet } from '../utils/api';
import { downloadFile, fmtInrExact } from '../utils/format';
import {
  DEFAULT_INTRADAY_STRATEGY_ID,
  DEFAULT_INTRADAY_TRADE_CAPITAL,
  INTRADAY_CAPITAL_PRESETS,
} from '../utils/intradayConstants';
import { formatPostDayAnalysisMarkdown } from '../utils/intradayPostDayAnalysis';
import { optNum } from '../utils/safePrimitives';
import { useMountedRef } from '../hooks/useMountedRef';

const ATTRIB_TABS = [
  { id: 'byPillar', label: 'Setup Pillars' },
  { id: 'bySide', label: 'BUY vs SELL' },
  { id: 'byWindow', label: 'Time Windows' },
  { id: 'bySector', label: 'Sectors' },
  { id: 'byExit', label: 'Exit Types' },
  { id: 'byCause', label: 'Root Causes' },
  { id: 'scoreboard', label: 'All 10 Strategies' },
];

function fmtSignedPct(v) {
  const n = optNum(v);
  if (n == null) return '—';
  return `${n >= 0 ? '+' : ''}${n.toFixed(2)}%`;
}

function fmtCapLabel(cap) {
  if (cap === 0) return '1 Share / trade';
  return `₹${Number(cap).toLocaleString('en-IN')} / trade`;
}

function verdictPillClass(verdict) {
  const v = String(verdict || '').toUpperCase();
  if (v === 'WORKED') return 'pda-tone-profit';
  if (v === 'HURT') return 'pda-tone-loss';
  return 'pda-tone-warn';
}

function formatVerdictLabel(verdict) {
  const v = String(verdict || '').toUpperCase();
  if (v === 'WORKED') return 'Worked';
  if (v === 'HURT') return 'Hurt';
  return 'Mixed';
}

function toneClass(tone) {
  if (tone === 'profit') return 'pda-tone-profit';
  if (tone === 'loss') return 'pda-tone-loss';
  if (tone === 'accent') return 'pda-tone-accent';
  if (tone === 'warn') return 'pda-tone-warn';
  return 'pda-tone-muted';
}

const IntradayPostDayAnalysis = memo(function IntradayPostDayAnalysis({
  activeStrategyId = DEFAULT_INTRADAY_STRATEGY_ID,
  strategies = [],
  resetSignal = '',
  refreshVersion = '',
  onSelectEntry,
  onToast,
}) {
  const [payload, setPayload] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedDate, setSelectedDate] = useState('');
  const [scope, setScope] = useState('AUTO'); // AUTO | TRADEBOOK | STRATEGY
  const [replayStrategyId, setReplayStrategyId] = useState(activeStrategyId || DEFAULT_INTRADAY_STRATEGY_ID);
  const [capitalPerTrade, setCapitalPerTrade] = useState(DEFAULT_INTRADAY_TRADE_CAPITAL);
  const [attribTab, setAttribTab] = useState('byPillar');
  const [outcomeFilter, setOutcomeFilter] = useState('ALL'); // ALL | WINS | LOSSES
  const [causeFilter, setCauseFilter] = useState('ALL');
  const [tradeQuery, setTradeQuery] = useState('');

  const mountedRef = useMountedRef();
  const reqSeqRef = useRef(0);
  const userPickedStrategyRef = useRef(false);
  const prevResetSignalRef = useRef(resetSignal);

  // Follow the active chart strategy until the user manually overrides the replay strategy picker
  useEffect(() => {
    if (!userPickedStrategyRef.current && activeStrategyId) {
      setReplayStrategyId(activeStrategyId);
    }
  }, [activeStrategyId]);

  // Auto-clear Post-Day Analysis state whenever the 08:30 IST morning boundary rolls over or the Trade Book is cleared
  useEffect(() => {
    if (prevResetSignalRef.current && resetSignal && resetSignal !== prevResetSignalRef.current) {
      setSelectedDate('');
      setScope('AUTO');
      setOutcomeFilter('ALL');
      setCauseFilter('ALL');
      setTradeQuery('');
    }
    if (resetSignal) {
      prevResetSignalRef.current = resetSignal;
    }
  }, [resetSignal]);

  const fetchAnalysis = useCallback(async ({
    date = selectedDate,
    nextScope = scope,
    strat = replayStrategyId,
    cap = capitalPerTrade,
    showSpinner = false,
  } = {}) => {
    const seq = ++reqSeqRef.current;
    if (showSpinner || !payload) setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams();
      if (date) qs.set('date', date);
      if (nextScope) qs.set('scope', nextScope);
      if (strat) qs.set('strategy', strat);
      qs.set('capital', String(cap));
      const res = await apiGet(`/api/market/intraday/post-day-analysis?${qs.toString()}`, { fresh: true });
      if (!mountedRef.current || seq !== reqSeqRef.current) return;
      if (res?.ok && res.analysis) {
        setPayload(res);
        setError('');
      } else if (!res?.aborted) {
        setError(res?.error || 'Could not compute post-day intraday analysis.');
      }
    } catch {
      if (mountedRef.current && seq === reqSeqRef.current) {
        setError('Could not load post-day intraday analysis.');
      }
    } finally {
      if (mountedRef.current && seq === reqSeqRef.current) {
        setLoading(false);
      }
    }
  }, [selectedDate, scope, replayStrategyId, capitalPerTrade, payload, mountedRef]);

  useEffect(() => {
    fetchAnalysis({
      date: selectedDate,
      nextScope: scope,
      strat: replayStrategyId,
      cap: capitalPerTrade,
      showSpinner: !payload,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedDate, scope, replayStrategyId, capitalPerTrade, refreshVersion]);

  const availableDates = useMemo(() => payload?.availableDates || [], [payload?.availableDates]);
  const analysis = payload?.analysis || null;
  const scoreboard = useMemo(() => payload?.strategyScoreboard || [], [payload?.strategyScoreboard]);
  const summary = analysis?.summary || null;
  const tape = analysis?.tape || null;
  const trades = useMemo(() => analysis?.trades || [], [analysis?.trades]);
  const attribution = analysis?.attribution || {};

  const activeDateMeta = useMemo(
    () => availableDates.find((d) => d.date === (analysis?.tradeDate || selectedDate)) || null,
    [availableDates, analysis?.tradeDate, selectedDate]
  );
  const selectedDateTbCount = activeDateMeta?.tradeBookCount || 0;
  const resolvedScope = analysis?.scope || (scope === 'AUTO' ? 'TRADEBOOK' : scope);
  const purgeHhmmIst = payload?.purgeHhmmIst || '08:30';
  const unlockHhmmIst = payload?.unlockHhmmIst || '16:00';
  const lockedUntilPostClose = Boolean(payload?.lockedUntilPostClose);
  const currentIstHhmm = payload?.currentIstHhmm || '';
  const morningCleared = Boolean(payload?.morningCleared);
  const clearedForSession = Boolean(payload?.clearedForSession);
  const lastHistoricalDate = payload?.lastHistoricalDate || null;

  // Auto-unlock and run Post-Day Analysis the moment IST crosses 16:00 (30m post NSE close)
  useEffect(() => {
    if (!lockedUntilPostClose) return undefined;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        fetchAnalysis({ showSpinner: false });
      }
    }, 30_000);
    return () => clearInterval(timer);
  }, [lockedUntilPostClose, fetchAnalysis]);

  const handleDateChange = (nextDate) => {
    const meta = availableDates.find((d) => d.date === nextDate);
    setSelectedDate(nextDate);
    setOutcomeFilter('ALL');
    setCauseFilter('ALL');
    if (meta && (meta.tradeBookCount > 0 || meta.isCurrentSession)) {
      setScope('AUTO');
    } else {
      setScope('STRATEGY');
    }
  };

  const handleScopeChange = (nextScope) => {
    setScope(nextScope);
    setOutcomeFilter('ALL');
    setCauseFilter('ALL');
  };

  const handleReplayStrategyChange = (nextId) => {
    userPickedStrategyRef.current = true;
    setReplayStrategyId(nextId);
    setScope('STRATEGY');
    setOutcomeFilter('ALL');
    setCauseFilter('ALL');
  };

  const handleExportMarkdown = () => {
    if (!analysis) return;
    const md = formatPostDayAnalysisMarkdown(analysis);
    const scopeSlug = analysis.scope === 'TRADEBOOK' ? 'tradebook' : (analysis.strategyId || 'strategy');
    downloadFile(
      `meridian-post-day-analysis-${analysis.tradeDate || 'session'}-${scopeSlug}.md`,
      md,
      'text/markdown;charset=utf-8;'
    );
    onToast?.('Exported Post-Day Analysis debrief (.md)');
  };

  const causeOptions = useMemo(() => attribution.byCause || [], [attribution.byCause]);

  const filteredTrades = useMemo(() => {
    const q = tradeQuery.trim().toUpperCase();
    return trades.filter((t) => {
      if (outcomeFilter === 'WINS' && !(t.netPnlInr > 0)) return false;
      if (outcomeFilter === 'LOSSES' && t.netPnlInr > 0) return false;
      if (causeFilter !== 'ALL' && t.causeCode !== causeFilter) return false;
      if (
        q &&
        !String(t.symbol || '').toUpperCase().includes(q) &&
        !String(t.pillar || '').toUpperCase().includes(q) &&
        !String(t.causeLabel || '').toUpperCase().includes(q) &&
        !String(t.sector || '').toUpperCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [trades, outcomeFilter, causeFilter, tradeQuery]);

  const activeAttribRows = useMemo(() => {
    if (attribTab === 'scoreboard') return [];
    return attribution[attribTab] || [];
  }, [attribution, attribTab]);

  const bestSector = tape?.sectorLeaderboard?.[0] || null;
  const worstSector = tape?.sectorLeaderboard?.length > 1
    ? tape.sectorLeaderboard[tape.sectorLeaderboard.length - 1]
    : null;

  return (
    <section className="intraday-pda-section" aria-label="Post-Day Intraday Analysis">
      {/* Header & Controls */}
      <div className="intraday-pda-header">
        <div>
          <h3 className="intraday-pda-title">
            <FileSearch size={17} aria-hidden="true" />
            Post-Day Intraday Analysis
            {analysis?.tradeDate && (
              <span className="pill-subtle num">
                {analysis.tradeDate} · {resolvedScope === 'TRADEBOOK' ? 'Logged Trade Book' : (analysis.strategyName || 'Strategy Replay')}
              </span>
            )}
            <span className={`pill-subtle num ${lockedUntilPostClose ? 'pda-tone-warn' : ''}`} title="Post-Day Intraday Analysis unlocks 30 minutes after NSE 15:30 IST close">
              <Clock size={11} aria-hidden="true" />{' '}
              {lockedUntilPostClose ? `Unlocks ${unlockHhmmIst} IST (30m post-close)` : `Runs ${unlockHhmmIst} IST (30m post-close)`}
            </span>
            {summary?.sessionGrade && summary.totalTrades > 0 && (
              <span
                className={`intraday-pda-grade-pill ${toneClass(summary.sessionGrade.tone)}`}
                title={`Session Grade: ${summary.sessionGrade.label}`}
              >
                Grade {summary.sessionGrade.grade} · {summary.sessionGrade.label}
              </span>
            )}
          </h3>
          <p className="intraday-pda-sub">
            Forensic post-session debrief of what worked, what failed, and why — combining Nifty 50 tape regime, VWAP breadth shifts,
            trade-level MFE/MAE &amp; profit giveback, post-stop follow-through, and exact Zerodha NSE MIS charges. Runs only after{' '}
            <strong>{unlockHhmmIst} IST</strong> (30 minutes post NSE market closure) and auto-clears at{' '}
            <strong>{purgeHhmmIst} IST</strong> the next morning.
          </p>
        </div>

        <div className="intraday-pda-actions">
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => fetchAnalysis({ showSpinner: true })}
            disabled={loading}
            title="Recompute Post-Day Analysis from latest candles & trade book"
          >
            {loading ? <Loader2 size={13} className="spin" aria-hidden="true" /> : <RefreshCw size={13} aria-hidden="true" />}
            Refresh
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={handleExportMarkdown}
            disabled={!analysis || !trades.length}
            title="Download complete Post-Day Analysis report as Markdown (.md)"
          >
            <Download size={13} aria-hidden="true" /> Export Debrief (.md)
          </button>
        </div>
      </div>

      {/* Controls Bar */}
      <div className="intraday-pda-controls">
        <div className="intraday-pda-ctrl-group">
          <label className="intraday-pda-ctrl-label" htmlFor="pda-date-select">Session</label>
          <select
            id="pda-date-select"
            value={selectedDate || analysis?.tradeDate || ''}
            onChange={(e) => handleDateChange(e.target.value)}
            aria-label="Select trading session date for post-day analysis"
          >
            {availableDates.map((d) => (
              <option key={d.date} value={d.date}>
                {d.date}
                {d.tradeBookCount > 0
                  ? ` (${d.tradeBookCount} logged)`
                  : d.isCurrentSession && !d.hasCandles
                  ? ` (Today · cleared at ${purgeHhmmIst} IST)`
                  : d.isCurrentSession
                  ? ' (Today)'
                  : ''}
              </option>
            ))}
          </select>
        </div>

        <div className="intraday-pda-scope-toggle" role="group" aria-label="Post-day analysis trade scope">
          <button
            type="button"
            aria-pressed={resolvedScope === 'TRADEBOOK'}
            className={`intraday-pda-scope-btn ${resolvedScope === 'TRADEBOOK' ? 'active' : ''}`}
            onClick={() => handleScopeChange('TRADEBOOK')}
            title="Analyze trades logged in your Daily Intraday Trade Book for this session"
          >
            Logged Trade Book{selectedDateTbCount > 0 ? ` (${selectedDateTbCount})` : ''}
          </button>
          <button
            type="button"
            aria-pressed={resolvedScope === 'STRATEGY'}
            className={`intraday-pda-scope-btn ${resolvedScope === 'STRATEGY' ? 'active' : ''}`}
            onClick={() => handleScopeChange('STRATEGY')}
            title="Replay and diagnose all Nifty 50 signals from a specific strategy for this session"
          >
            Strategy Replay (Nifty 50)
          </button>
        </div>

        {resolvedScope === 'STRATEGY' && (
          <div className="intraday-pda-ctrl-group">
            <label className="intraday-pda-ctrl-label" htmlFor="pda-strat-select">Strategy</label>
            <select
              id="pda-strat-select"
              value={replayStrategyId}
              onChange={(e) => handleReplayStrategyChange(e.target.value)}
              aria-label="Select strategy to analyze for session"
            >
              {strategies.map((s) => (
                <option key={s.id} value={s.id}>{s.shortName} — {s.name}</option>
              ))}
            </select>
          </div>
        )}

        <div className="intraday-pda-ctrl-group">
          <label className="intraday-pda-ctrl-label" htmlFor="pda-cap-select">Sizing</label>
          <select
            id="pda-cap-select"
            value={capitalPerTrade}
            onChange={(e) => {
              const n = optNum(e.target.value);
              if (n != null && INTRADAY_CAPITAL_PRESETS.includes(n)) setCapitalPerTrade(n);
            }}
            aria-label="Capital per trade for post-day net P&L calculation"
          >
            {INTRADAY_CAPITAL_PRESETS.map((cap) => (
              <option key={cap} value={cap}>{fmtCapLabel(cap)}</option>
            ))}
          </select>
        </div>
      </div>

      {/* Error State */}
      {error && (
        <div className="intraday-pda-error" role="alert">
          <AlertTriangle size={14} aria-hidden="true" />
          <span>{error}</span>
          <button type="button" className="btn btn-sm" onClick={() => fetchAnalysis({ showSpinner: true })}>
            Retry
          </button>
        </div>
      )}

      {/* Initial Loading State */}
      {loading && !analysis && (
        <div className="intraday-pda-loading">
          <Loader2 size={18} className="spin" aria-hidden="true" />
          <span>Running bar-by-bar intraday forensics across Nifty 50...</span>
        </div>
      )}

      {analysis && summary && tape && (
        <>
          {/* Session Tape & Regime Banner (hidden when morning-cleared before today's first candle) */}
          {tape.barCount > 0 && (
          <div className={`intraday-pda-tape ${toneClass(tape.regimeTone)}`}>
            <div className="intraday-pda-tape-main">
              <div className="intraday-pda-tape-head">
                <span className={`intraday-pda-regime-badge ${toneClass(tape.regimeTone)}`}>
                  {tape.regimeTone === 'profit' ? <TrendingUp size={13} aria-hidden="true" /> :
                   tape.regimeTone === 'loss' ? <TrendingDown size={13} aria-hidden="true" /> :
                   <BarChart3 size={13} aria-hidden="true" />}
                  {tape.regimeLabel}
                </span>
                <span className="muted-xs num">
                  {tape.stockSessionCount} Nifty 50 stocks · {tape.barCount} 5m bars
                </span>
              </div>
              <p className="intraday-pda-tape-desc">{tape.regimeSummary}</p>
            </div>

            <div className="intraday-pda-tape-metrics num">
              <div className="intraday-pda-tstat">
                <span>Nifty Gap</span>
                <strong className={tape.niftyGapPct >= 0 ? 'pos' : 'neg'}>{fmtSignedPct(tape.niftyGapPct)}</strong>
              </div>
              <div className="intraday-pda-tstat">
                <span>Open → 15:20</span>
                <strong className={tape.closeRetPct >= 0 ? 'pos' : 'neg'}>{fmtSignedPct(tape.closeRetPct)}</strong>
              </div>
              <div className="intraday-pda-tstat">
                <span>Session Range</span>
                <strong>{tape.intradayRangePct.toFixed(2)}%</strong>
                <span className="muted-xs">H {tape.highTimeIst || '—'} · L {tape.lowTimeIst || '—'}</span>
              </div>
              <div className="intraday-pda-tstat">
                <span>Breadth Arc (&gt; VWAP)</span>
                <strong>
                  {tape.breadth0930 != null ? `${Math.round(tape.breadth0930)}%` : '—'}
                  {' → '}
                  {tape.breadth1130 != null ? `${Math.round(tape.breadth1130)}%` : '—'}
                  {' → '}
                  {tape.breadthClose != null ? `${Math.round(tape.breadthClose)}%` : '—'}
                </strong>
                <span className="muted-xs">09:30 → 11:30 → 15:20</span>
              </div>
              {bestSector && (
                <div className="intraday-pda-tstat">
                  <span>Sector Extremes</span>
                  <strong>
                    <span className="pos">{bestSector.sector} {fmtSignedPct(bestSector.avgRetPct)}</span>
                    {worstSector ? (
                      <> · <span className="neg">{worstSector.sector} {fmtSignedPct(worstSector.avgRetPct)}</span></>
                    ) : null}
                  </strong>
                </div>
              )}
            </div>
          </div>
          )}

          {/* Empty / Post-Close Locked / Morning-Cleared State */}
          {summary.totalTrades === 0 ? (
            <div className="intraday-pda-empty">
              {lockedUntilPostClose ? (
                <p>
                  Post-Day Intraday Analysis for <strong>{analysis.tradeDate}</strong> runs only{' '}
                  <strong>30 minutes after NSE market closure ({unlockHhmmIst} IST)</strong> so all final 5-minute candles and closing settlements are complete
                  {currentIstHhmm ? <> (current time: <strong>{currentIstHhmm} IST</strong>)</> : null}.
                  It will unlock and run automatically at <strong>{unlockHhmmIst} IST</strong>
                  {lastHistoricalDate ? (
                    <> — or{' '}
                      <button
                        type="button"
                        className="intraday-pda-link-btn"
                        onClick={() => handleDateChange(lastHistoricalDate)}
                      >
                        review {lastHistoricalDate} completed session
                      </button>
                      .
                    </>
                  ) : '.'}
                </p>
              ) : morningCleared ? (
                <p>
                  Post-Day Intraday Analysis cleared at <strong>{purgeHhmmIst} IST</strong> along with the Daily Trade Book for today&apos;s session (<strong>{analysis.tradeDate}</strong>).
                  Insights will populate automatically once today&apos;s intraday trades are logged
                  {lastHistoricalDate ? (
                    <> — or{' '}
                      <button
                        type="button"
                        className="intraday-pda-link-btn"
                        onClick={() => handleDateChange(lastHistoricalDate)}
                      >
                        review {lastHistoricalDate} Strategy Replay
                      </button>
                      .
                    </>
                  ) : '.'}
                </p>
              ) : (
                <p>
                  No {resolvedScope === 'TRADEBOOK' ? 'logged Trade Book' : 'strategy'} trades recorded for{' '}
                  <strong>{analysis.tradeDate}</strong>.
                  {resolvedScope === 'TRADEBOOK' && (
                    <> Daily Trade Book &amp; Post-Day Analysis auto-clear at {purgeHhmmIst} IST every morning
                      {clearedForSession && tape.barCount === 0 && lastHistoricalDate ? (
                        <> —{' '}
                          <button
                            type="button"
                            className="intraday-pda-link-btn"
                            onClick={() => handleDateChange(lastHistoricalDate)}
                          >
                            review {lastHistoricalDate} Strategy Replay
                          </button>
                        </>
                      ) : (
                        <> — switch to{' '}
                          <button
                            type="button"
                            className="intraday-pda-link-btn"
                            onClick={() => handleScopeChange('STRATEGY')}
                          >
                            Strategy Replay (Nifty 50)
                          </button>{' '}
                          to run full post-day diagnostics on this session.
                        </>
                      )}
                    </>
                  )}
                </p>
              )}
            </div>
          ) : (
            <>
              {/* Executive Scorecard KPI Strip */}
              <div className="intraday-pda-kpis">
                <div className="intraday-pda-kpi">
                  <span className="intraday-pda-kpi-lbl">Final Net P&amp;L</span>
                  <strong className={`num ${summary.totalNetPnlInr >= 0 ? 'pos' : 'neg'}`}>
                    {fmtInrExact(summary.totalNetPnlInr, true)}
                  </strong>
                  <span className="muted-xs num">
                    Avg {fmtInrExact(summary.avgNetPnlInr, true)} / trade
                  </span>
                </div>
                <div className="intraday-pda-kpi">
                  <span className="intraday-pda-kpi-lbl">Gross P&amp;L &amp; MIS Cost</span>
                  <strong className={`num ${summary.totalGrossPnlInr >= 0 ? 'pos' : 'neg'}`}>
                    {fmtInrExact(summary.totalGrossPnlInr, true)}
                  </strong>
                  <span className="muted-xs num">
                    Charges {fmtInrExact(summary.totalChargesInr)}
                    {summary.chargeEatenCount > 0 ? ` · ${summary.chargeEatenCount} flipped red` : ''}
                  </span>
                </div>
                <div className="intraday-pda-kpi">
                  <span className="intraday-pda-kpi-lbl">Net Win Rate &amp; PF</span>
                  <strong className="num">
                    {summary.netWinRatePct != null ? `${summary.netWinRatePct}%` : '—'}
                    {summary.netProfitFactor != null ? ` · PF ${summary.netProfitFactor.toFixed(2)}` : ''}
                  </strong>
                  <span className="muted-xs num">
                    {summary.netWins}W / {summary.netLosses}L ({summary.totalTrades} trades)
                  </span>
                </div>
                <div className="intraday-pda-kpi">
                  <span className="intraday-pda-kpi-lbl">Avg Excursion (MFE / MAE)</span>
                  <strong className="num">
                    <span className="pos">+{summary.avgMfePct.toFixed(2)}%</span>
                    {' / '}
                    <span className="neg">−{summary.avgMaePct.toFixed(2)}%</span>
                  </strong>
                  <span className="muted-xs num">
                    Avg Giveback {summary.avgGivebackPct.toFixed(2)}%
                  </span>
                </div>
                <div className="intraday-pda-kpi">
                  <span className="intraday-pda-kpi-lbl">Best Trade</span>
                  {summary.bestTrade ? (
                    <>
                      <strong className="pos num">
                        {summary.bestTrade.symbol} {fmtInrExact(summary.bestTrade.netPnlInr, true)}
                      </strong>
                      <span className="muted-xs">
                        {summary.bestTrade.signal} · {summary.bestTrade.pillar}
                      </span>
                    </>
                  ) : <strong>—</strong>}
                </div>
                <div className="intraday-pda-kpi">
                  <span className="intraday-pda-kpi-lbl">Worst Trade</span>
                  {summary.worstTrade ? (
                    <>
                      <strong className="neg num">
                        {summary.worstTrade.symbol} {fmtInrExact(summary.worstTrade.netPnlInr, true)}
                      </strong>
                      <span className="muted-xs">
                        {summary.worstTrade.signal} · {summary.worstTrade.pillar}
                      </span>
                    </>
                  ) : <strong>—</strong>}
                </div>
              </div>

              {/* Two-Column What Worked vs What Did Not Work & Why */}
              <div className="intraday-pda-insights-grid">
                <div className="intraday-pda-insight-card worked">
                  <div className="intraday-pda-card-head">
                    <CheckCircle2 size={15} className="pos" aria-hidden="true" />
                    <h4>What Worked</h4>
                    <span className="pill-subtle num">{analysis.whatWorked?.length || 0}</span>
                  </div>
                  {analysis.whatWorked?.length ? (
                    <ul className="intraday-pda-insight-list">
                      {analysis.whatWorked.map((item, idx) => (
                        <li key={`${item.tag}-${idx}`} className="intraday-pda-insight-item">
                          <div className="intraday-pda-insight-top">
                            <span className="intraday-pda-tag pda-tone-profit">{item.tag}</span>
                            <strong>{item.title}</strong>
                          </div>
                          <p>{item.detail}</p>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="intraday-pda-empty-note">No net-positive performance drivers recorded in this session.</p>
                  )}
                </div>

                <div className="intraday-pda-insight-card failed">
                  <div className="intraday-pda-card-head">
                    <XCircle size={15} className="neg" aria-hidden="true" />
                    <h4>What Did Not Work &amp; Why</h4>
                    <span className="pill-subtle num">{analysis.whatDidNotWork?.length || 0}</span>
                  </div>
                  {analysis.whatDidNotWork?.length ? (
                    <ul className="intraday-pda-insight-list">
                      {analysis.whatDidNotWork.map((item, idx) => (
                        <li key={`${item.tag}-${idx}`} className="intraday-pda-insight-item">
                          <div className="intraday-pda-insight-top">
                            <span className="intraday-pda-tag pda-tone-loss">{item.tag}</span>
                            <strong>{item.title}</strong>
                          </div>
                          <p>{item.detail}</p>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="intraday-pda-empty-note">No significant drag or failure patterns detected in this session.</p>
                  )}
                </div>
              </div>

              {/* Actionable Next-Session Takeaways */}
              {analysis.takeaways?.length > 0 && (
                <div className="intraday-pda-takeaways">
                  <div className="intraday-pda-takeaways-head">
                    <Compass size={14} aria-hidden="true" />
                    <strong>Actionable Takeaways for Next Session</strong>
                  </div>
                  <ul>
                    {analysis.takeaways.map((tip, idx) => (
                      <li key={idx}>{tip}</li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Multi-Dimensional Attribution Breakdown + Same-Day 10-Strategy Scoreboard */}
              <div className="intraday-pda-block">
                <div className="intraday-pda-block-head">
                  <div className="intraday-pda-block-title">
                    <Layers size={14} aria-hidden="true" />
                    <h4>Performance Attribution</h4>
                  </div>
                  <div className="intraday-pda-tabs" role="tablist" aria-label="Post-day attribution dimensions">
                    {ATTRIB_TABS.map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={attribTab === tab.id}
                        className={`intraday-pda-tab-btn ${attribTab === tab.id ? 'active' : ''}`}
                        onClick={() => setAttribTab(tab.id)}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="table-wrap intraday-pda-table-wrap">
                  {attribTab === 'scoreboard' ? (
                    <table>
                      <thead>
                        <tr>
                          <th>Strategy ({analysis.tradeDate})</th>
                          <th>Category</th>
                          <th className="num">Trades</th>
                          <th className="num">Net Win Rate</th>
                          <th className="num">Net PF</th>
                          <th className="num">Gross P&amp;L</th>
                          <th className="num">MIS Charges</th>
                          <th className="num">Final Net P&amp;L</th>
                          <th>Inspect</th>
                        </tr>
                      </thead>
                      <tbody>
                        {scoreboard.map((s) => {
                          const isCurrent = resolvedScope === 'STRATEGY' && analysis.strategyId === s.id;
                          return (
                            <tr
                              key={s.id}
                              className={`clickable ${isCurrent ? 'intraday-pda-row-active' : ''}`}
                              onClick={() => handleReplayStrategyChange(s.id)}
                            >
                              <td>
                                <strong>{s.shortName}</strong>
                                <div className="muted-xs">{s.name}</div>
                              </td>
                              <td><span className="intraday-strat-pill">{s.category}</span></td>
                              <td className="num">{s.trades}</td>
                              <td className="num">
                                {s.winRatePct != null ? `${s.winRatePct}% (${s.netWins}W)` : '—'}
                              </td>
                              <td className="num">{s.netProfitFactor != null ? s.netProfitFactor.toFixed(2) : '—'}</td>
                              <td className={`num ${s.grossPnlInr >= 0 ? 'pos' : 'neg'}`}>
                                {fmtInrExact(s.grossPnlInr, true)}
                              </td>
                              <td className="num muted">{fmtInrExact(s.totalChargesInr)}</td>
                              <td className={`num ${s.netPnlInr >= 0 ? 'pos' : 'neg'}`}>
                                <strong>{fmtInrExact(s.netPnlInr, true)}</strong>
                              </td>
                              <td>
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleReplayStrategyChange(s.id);
                                  }}
                                >
                                  {isCurrent ? 'Viewing' : 'Diagnose'}
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  ) : (
                    <table>
                      <thead>
                        <tr>
                          <th>{ATTRIB_TABS.find((t) => t.id === attribTab)?.label || 'Group'}</th>
                          <th className="num">Trades</th>
                          <th className="num">Net Win Rate</th>
                          <th className="num">Gross P&amp;L</th>
                          <th className="num">MIS Charges</th>
                          <th className="num">Final Net P&amp;L</th>
                          <th className="num">Avg MFE / MAE</th>
                          <th>Verdict</th>
                          <th>Key Symbols</th>
                        </tr>
                      </thead>
                      <tbody>
                        {activeAttribRows.map((row) => (
                          <tr key={row.key}>
                            <td><strong>{row.label}</strong></td>
                            <td className="num">{row.trades}</td>
                            <td className="num">{row.winRatePct != null ? `${row.winRatePct}% (${row.netWins}W)` : '—'}</td>
                            <td className={`num ${row.grossPnlInr >= 0 ? 'pos' : 'neg'}`}>
                              {fmtInrExact(row.grossPnlInr, true)}
                            </td>
                            <td className="num muted">{fmtInrExact(row.totalChargesInr)}</td>
                            <td className={`num ${row.netPnlInr >= 0 ? 'pos' : 'neg'}`}>
                              <strong>{fmtInrExact(row.netPnlInr, true)}</strong>
                              <div className="muted-xs">{fmtSignedPct(row.avgNetPct)} avg</div>
                            </td>
                            <td className="num">
                              <span className="pos">+{row.avgMfePct.toFixed(2)}%</span>
                              {' / '}
                              <span className="neg">−{row.avgMaePct.toFixed(2)}%</span>
                            </td>
                            <td>
                              <span className={`intraday-pda-tag ${verdictPillClass(row.verdict)}`}>
                                {formatVerdictLabel(row.verdict)}
                              </span>
                            </td>
                            <td className="muted-xs">{(row.symbols || []).join(', ')}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>

              {/* Trade-by-Trade Forensic Diagnostics Table */}
              <div className="intraday-pda-block">
                <div className="intraday-pda-block-head">
                  <div className="intraday-pda-block-title">
                    <FileSearch size={14} aria-hidden="true" />
                    <h4>Trade-by-Trade Forensics</h4>
                    <span className="pill-subtle num">{filteredTrades.length} / {trades.length}</span>
                  </div>

                  <div className="intraday-pda-trade-filters">
                    <div className="intraday-search-box">
                      <Search size={13} aria-hidden="true" />
                      <input
                        type="text"
                        placeholder="Filter symbol, setup, cause..."
                        value={tradeQuery}
                        onChange={(e) => setTradeQuery(e.target.value)}
                        aria-label="Filter forensic trade breakdown"
                      />
                    </div>
                    <div className="intraday-pda-outcome-pills" role="group" aria-label="Filter trades by net outcome">
                      <button
                        type="button"
                        aria-pressed={outcomeFilter === 'ALL'}
                        className={`intraday-pda-tab-btn ${outcomeFilter === 'ALL' ? 'active' : ''}`}
                        onClick={() => setOutcomeFilter('ALL')}
                      >
                        All ({trades.length})
                      </button>
                      <button
                        type="button"
                        aria-pressed={outcomeFilter === 'WINS'}
                        className={`intraday-pda-tab-btn ${outcomeFilter === 'WINS' ? 'active' : ''}`}
                        onClick={() => setOutcomeFilter('WINS')}
                      >
                        Net Wins ({summary.netWins})
                      </button>
                      <button
                        type="button"
                        aria-pressed={outcomeFilter === 'LOSSES'}
                        className={`intraday-pda-tab-btn ${outcomeFilter === 'LOSSES' ? 'active' : ''}`}
                        onClick={() => setOutcomeFilter('LOSSES')}
                      >
                        Net Losses ({summary.netLosses})
                      </button>
                    </div>
                    <select
                      value={causeFilter}
                      onChange={(e) => setCauseFilter(e.target.value)}
                      aria-label="Filter trades by root cause"
                    >
                      <option value="ALL">All Root Causes</option>
                      {causeOptions.map((c) => (
                        <option key={c.key} value={c.key}>
                          {c.label} ({c.trades})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="table-wrap intraday-pda-table-wrap intraday-pda-trades-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Symbol</th>
                        <th>Time (IST)</th>
                        <th>Setup &amp; Side</th>
                        <th className="num">Entry → Exit</th>
                        <th className="num">MFE / MAE</th>
                        <th className="num">Breadth Arc</th>
                        <th className="num">MIS Cost</th>
                        <th className="num">Final Net</th>
                        <th>Exit</th>
                        <th>Root Cause &amp; Why</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredTrades.length === 0 ? (
                        <tr>
                          <td colSpan={10} className="intraday-tb-empty-cell">
                            No trades match the selected forensic filters.
                          </td>
                        </tr>
                      ) : (
                        filteredTrades.map((tr) => (
                          <tr
                            key={tr.id}
                            className={`clickable ${tr.netPnlInr > 0 ? 'intraday-pda-win-row' : 'intraday-pda-loss-row'}`}
                            onClick={() => onSelectEntry?.(tr.symbol, tr.strategyId)}
                            title={`Click to open ${tr.symbol} 5m chart (${tr.strategyName || tr.pillar})`}
                          >
                            <td>
                              <button
                                type="button"
                                className="intraday-sym-btn"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onSelectEntry?.(tr.symbol, tr.strategyId);
                                }}
                              >
                                {tr.symbol}
                              </button>
                              <div className="muted-xs">{tr.sector}</div>
                            </td>
                            <td className="num">
                              <div>{tr.candleTimeIst} → {tr.exitTimeIst || '—'}</div>
                              <div className="muted-xs">{tr.holdMinutes != null ? `${tr.holdMinutes}m hold` : tr.windowLabel}</div>
                            </td>
                            <td>
                              <div className="intraday-pda-setup-cell">
                                <span className={`intraday-sig-chip sig-${String(tr.signal || '').toLowerCase()}`}>
                                  {tr.signal}
                                </span>
                                <span>{tr.pillar}</span>
                              </div>
                            </td>
                            <td className="num">
                              <div>{fmtInrExact(tr.price)} → {fmtInrExact(tr.exitPrice)}</div>
                              <div className="muted-xs">{tr.qty} sh · Gross {fmtSignedPct(tr.grossPnlPct)}</div>
                            </td>
                            <td className="num">
                              <div>
                                <span className="pos">+{tr.mfePct.toFixed(2)}%</span>
                                {' / '}
                                <span className="neg">−{tr.maePct.toFixed(2)}%</span>
                              </div>
                              {tr.givebackPct >= 0.25 && (
                                <div className="muted-xs">Giveback {tr.givebackPct.toFixed(2)}%</div>
                              )}
                            </td>
                            <td className="num">
                              {tr.entryBreadthPct != null && tr.exitBreadthPct != null ? (
                                <>
                                  <div>{Math.round(tr.entryBreadthPct)}% → {Math.round(tr.exitBreadthPct)}%</div>
                                  {tr.tapeMoveWithSidePct != null && (
                                    <div className={`muted-xs ${tr.tapeMoveWithSidePct >= 0 ? 'pos' : 'neg'}`}>
                                      Tape {fmtSignedPct(tr.tapeMoveWithSidePct)}
                                    </div>
                                  )}
                                </>
                              ) : '—'}
                            </td>
                            <td className="num muted">
                              <div>{fmtInrExact(tr.totalCharges)}</div>
                              <div className="muted-xs">{tr.chargesPct.toFixed(2)}%</div>
                            </td>
                            <td className={`num ${tr.netPnlInr >= 0 ? 'pos' : 'neg'}`}>
                              <strong>{fmtInrExact(tr.netPnlInr, true)}</strong>
                              <div className="muted-xs">{fmtSignedPct(tr.netPnlPct)}</div>
                            </td>
                            <td>
                              <span className={`intraday-status-pill ${tr.targetMet ? 'st-target-met' : tr.status === 'STOP' ? 'st-stop' : tr.status === 'TRAIL' ? 'st-trail' : tr.netPnlInr >= 0 ? 'st-closed-pos' : 'st-closed-neg'}`}>
                                {tr.settlementBadge}
                              </span>
                            </td>
                            <td className="intraday-pda-cause-cell">
                              <span className={`intraday-pda-tag ${toneClass(tr.causeTone)}`}>
                                {tr.causeLabel}
                              </span>
                              <div className="intraday-pda-why">{tr.forensicReason}</div>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
});

export default IntradayPostDayAnalysis;
