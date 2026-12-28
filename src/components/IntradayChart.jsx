import React, { memo, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Layers,
  RotateCcw,
  ShieldAlert,
  Target,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useChartZoom } from '../hooks/useChartZoom';
import { fmtPrice } from '../utils/format';
import { INTRADAY_DEFAULT_CHART_DAYS, INTRADAY_MAX_DAYS, describeTradeSettlement } from '../utils/intradayConstants';
import {
  CHART_H,
  CHART_INNER_W,
  CHART_PAD,
  CHART_W,
  alignIntraday5mSeries,
  computeIntradayChartGeometry,
  fmtCandlePx,
  fmtSigned,
  volFmt,
} from '../utils/intradayChartGeom';
import { optNum } from '../utils/safePrimitives';
import { IntradayHoverTooltip, IntradayStatsStrip } from './IntradayChartChrome';
import IntradayChartStaticLayers from './IntradayChartStaticLayers';

const IntradayChart = memo(function IntradayChart({
  stock,
  strategyId,
  strategies = [],
  onSelectStrategy,
  pullCount = 0,
  isMarketLive = false,
  todayIst = '',
}) {
  const [dayWindow, setDayWindow] = useState(INTRADAY_DEFAULT_CHART_DAYS); // Default to crisp 3-day viewport while computing & allowing zoom across full 15-day history
  const [hoverIdx, setHoverIdx] = useState(null);

  const stratDef = useMemo(
    () => strategies.find((s) => s.id === strategyId) || strategies[0] || { overlays: ['vwap', 'ema9', 'ema21'] },
    [strategies, strategyId]
  );
  const defaultOvKey = (stratDef.overlays || []).join(',');

  const [showVwap, setShowVwap] = useState(true);
  const [showEma, setShowEma] = useState(true);
  const [showEma200, setShowEma200] = useState(true);
  const [showCpr, setShowCpr] = useState(false);
  const [showSuperTrend, setShowSuperTrend] = useState(false);
  const [showBb, setShowBb] = useState(false);
  const [showOrb, setShowOrb] = useState(false);
  const [showPdc, setShowPdc] = useState(false);
  const [showSignals, setShowSignals] = useState(true);
  const [showVol, setShowVol] = useState(true);

  // Auto-sync chart overlays ONLY when strategy ID or its overlay signature actually changes
  // (never reset user's custom overlay toggles on stock switches or live ticks)
  useEffect(() => {
    const ov = new Set(defaultOvKey ? defaultOvKey.split(',') : []);
    setShowVwap(ov.has('vwap'));
    setShowEma(ov.has('ema9') || ov.has('ema21'));
    setShowEma200(ov.has('ema200'));
    setShowCpr(ov.has('cpr'));
    setShowSuperTrend(ov.has('supertrend'));
    setShowBb(ov.has('bb'));
    setShowOrb(ov.has('orb'));
    setShowPdc(ov.has('pdc'));
  }, [strategyId, defaultOvKey]);

  useEffect(() => {
    setHoverIdx(null);
  }, [stock?.sym, dayWindow, strategyId]);

  const rawCandles = stock?.candles || [];
  const rawDays = stock?.days || [];
  const evalData = stock?.strategyEval || {};
  const rawOverlays = evalData.overlays || {};
  const rawSignals = evalData.signals || [];

  const alignedSeries = useMemo(
    () => alignIntraday5mSeries(rawCandles, rawDays, rawOverlays, rawSignals),
    [rawCandles, rawDays, rawOverlays, rawSignals]
  );

  const fullCandles = alignedSeries.candles;
  const allDays = alignedSeries.days;
  const overlays = alignedSeries.overlays;
  const allSignals = alignedSeries.signals;
  const latestFullBar = fullCandles.length ? fullCandles[fullCandles.length - 1] : null;
  const isLatestBarLiveForming = Boolean(
    isMarketLive && latestFullBar && (!todayIst || latestFullBar.istDate === todayIst)
  );
  const effectiveDayWindow = Math.min(dayWindow, Math.max(1, allDays.length));

  const W = CHART_W;
  const H = CHART_H;
  const pad = CHART_PAD;
  const innerW = CHART_INNER_W;
  const volH = showVol ? 54 : 0;
  const priceH = H - pad.top - pad.bottom - volH - (showVol ? 10 : 0);

  const daySliced = useMemo(() => {
    if (!fullCandles.length) {
      return {
        candles: [],
        offset: 0,
        keptDays: [],
        vwap: [],
        ema9: [],
        ema21: [],
        ema200: [],
        cprTc: [],
        cprBc: [],
        stLine: [],
        stDir: [],
        bbUp: [],
        bbMid: [],
        bbLo: [],
        orbHigh: [],
        orbLow: [],
        prevDayClose: [],
        rsi14: [],
        signals: [],
      };
    }
    const maxD = Math.min(INTRADAY_MAX_DAYS, Math.max(1, effectiveDayWindow));
    const keptDays = allDays.slice(-maxD);
    const daySet = new Set(keptDays);
    let firstIdx = 0;
    for (let i = 0; i < fullCandles.length; i += 1) {
      if (daySet.has(fullCandles[i].istDate)) {
        firstIdx = i;
        break;
      }
    }
    const baseCandles = fullCandles.slice(firstIdx);
    const sliceArr = (arr) => (Array.isArray(arr) ? arr.slice(firstIdx) : []);
    const baseSignals = allSignals
      .filter((s) => s.idx >= firstIdx && s.idx < fullCandles.length)
      .map((s) => ({
        ...s,
        relIdx: s.idx - firstIdx,
        exitRelIdx: s.exitIdx != null && s.exitIdx >= firstIdx && s.exitIdx < fullCandles.length ? s.exitIdx - firstIdx : null,
      }));

    return {
      candles: baseCandles,
      offset: firstIdx,
      keptDays,
      vwap: sliceArr(overlays.vwap),
      ema9: sliceArr(overlays.ema9),
      ema21: sliceArr(overlays.ema21),
      ema200: sliceArr(overlays.ema200),
      cprTc: sliceArr(overlays.cprTc),
      cprBc: sliceArr(overlays.cprBc),
      stLine: sliceArr(overlays.stLine),
      stDir: sliceArr(overlays.stDir),
      bbUp: sliceArr(overlays.bbUp),
      bbMid: sliceArr(overlays.bbMid),
      bbLo: sliceArr(overlays.bbLo),
      orbHigh: sliceArr(overlays.orbHigh),
      orbLow: sliceArr(overlays.orbLow),
      prevDayClose: sliceArr(overlays.prevDayClose),
      rsi14: sliceArr(overlays.rsi14),
      signals: baseSignals,
    };
  }, [fullCandles, allDays, overlays, allSignals, effectiveDayWindow]);

  const zoom = useChartZoom({
    total: daySliced.candles.length,
    resetKey: `${stock?.sym || ''}|${effectiveDayWindow}`,
    minBars: 12,
    svgWidth: W,
    padLeft: pad.left,
    innerW,
  });

  useEffect(() => {
    setHoverIdx(null);
  }, [zoom.viewStart, zoom.viewEnd]);

  const sliced = useMemo(() => {
    const start = zoom.viewStart;
    const end = zoom.viewEnd;
    const visCandles = daySliced.candles.slice(start, end);
    const visDays = [];
    for (const b of visCandles) {
      if (!visDays.length || visDays[visDays.length - 1] !== b.istDate) visDays.push(b.istDate);
    }
    const visSignals = daySliced.signals
      .filter((s) => (s.relIdx >= start && s.relIdx < end) || (s.exitRelIdx != null && s.exitRelIdx >= start && s.exitRelIdx < end))
      .map((s) => ({
        ...s,
        relIdx: s.relIdx >= start && s.relIdx < end ? s.relIdx - start : null,
        exitRelIdx: s.exitRelIdx != null && s.exitRelIdx >= start && s.exitRelIdx < end ? s.exitRelIdx - start : null,
      }));
    const signalByRelIdx = new Map();
    const exitByRelIdx = new Map();
    for (const s of visSignals) {
      if (s.relIdx != null) signalByRelIdx.set(s.relIdx, s);
      if (s.exitRelIdx != null && s.status && s.status !== 'OPEN') {
        exitByRelIdx.set(s.exitRelIdx, s);
      }
    }

    return {
      candles: visCandles,
      keptDays: visDays,
      vwap: daySliced.vwap.slice(start, end),
      ema9: daySliced.ema9.slice(start, end),
      ema21: daySliced.ema21.slice(start, end),
      ema200: daySliced.ema200.slice(start, end),
      cprTc: daySliced.cprTc.slice(start, end),
      cprBc: daySliced.cprBc.slice(start, end),
      stLine: daySliced.stLine.slice(start, end),
      stDir: daySliced.stDir.slice(start, end),
      bbUp: daySliced.bbUp.slice(start, end),
      bbMid: daySliced.bbMid.slice(start, end),
      bbLo: daySliced.bbLo.slice(start, end),
      orbHigh: daySliced.orbHigh.slice(start, end),
      orbLow: daySliced.orbLow.slice(start, end),
      prevDayClose: daySliced.prevDayClose.slice(start, end),
      rsi14: daySliced.rsi14.slice(start, end),
      signals: visSignals,
      signalByRelIdx,
      exitByRelIdx,
    };
  }, [daySliced, zoom.viewStart, zoom.viewEnd]);

  const candles = sliced.candles;

  const geom = useMemo(
    () =>
      computeIntradayChartGeometry(candles, sliced, {
        showVwap,
        showEma,
        showEma200,
        showCpr,
        showSuperTrend,
        showBb,
        showOrb,
        showPdc,
        innerW,
        priceH,
        padLeft: pad.left,
        padTop: pad.top,
      }),
    [candles, sliced, showVwap, showEma, showEma200, showCpr, showSuperTrend, showBb, showOrb, showPdc, innerW, priceH, pad.left, pad.top]
  );

  if (!stock || !candles.length || !geom) {
    return (
      <div className="intraday-chart-empty">
        <Activity size={20} />
        <div>Select a Nifty 50 stock or pull 5-minute candles to load the live chart.</div>
      </div>
    );
  }

  const hoveredIdx = hoverIdx != null && hoverIdx >= 0 && hoverIdx < candles.length && !zoom.isDragging ? hoverIdx : null;
  const hoveredBar = hoveredIdx != null ? candles[hoveredIdx] : null;
  const hoveredSig = hoveredIdx != null ? (sliced.signalByRelIdx.get(hoveredIdx) || null) : null;
  const hoveredExitSig = hoveredIdx != null ? (sliced.exitByRelIdx.get(hoveredIdx) || null) : null;
  const activeIdx = hoveredIdx != null ? hoveredIdx : candles.length - 1;
  const activeBar = candles[activeIdx];
  const activeSig = sliced.signalByRelIdx.get(activeIdx) || sliced.exitByRelIdx.get(activeIdx) || null;
  const isActiveLiveForming = Boolean(isLatestBarLiveForming && latestFullBar && activeBar?.ts === latestFullBar.ts);
  const snap = evalData.latestSnapshot || {};
  const snapRsi = optNum(snap.rsi14);
  const stats = evalData.stats || {};
  const activePos = evalData.activePosition || 'FLAT';
  const sessionBias = evalData.sessionBias || activePos;
  const activeEntry = evalData.activeEntry || null;
  const latestTodaySig = evalData.latestTodaySignal || null;
  const latestSettlement = latestTodaySig ? describeTradeSettlement(latestTodaySig) : null;
  const displayPos = activePos !== 'FLAT' ? activePos : sessionBias;
  const posBadgeLabel = activePos !== 'FLAT'
    ? `${activePos === 'BUY' ? 'LONG OPEN' : 'SHORT OPEN'}${activeEntry?.mtmPct != null ? ` (${fmtSigned(activeEntry.mtmPct)})` : ''}`
    : latestTodaySig && latestSettlement
      ? `${latestTodaySig.signal} · ${latestSettlement.badge}${latestTodaySig.pnlPct != null ? ` (${fmtSigned(latestTodaySig.pnlPct)})` : ''}`
      : 'FLAT';
  const dayChgNum = optNum(stock.dayChg);

  const hoverTooltip = (() => {
    if (hoveredIdx == null || !hoveredBar || !geom) return null;
    const hbO = optNum(hoveredBar.o);
    const hbC = optNum(hoveredBar.c);
    if (hbO == null || hbC == null) return null;
    const cx = geom.xOf(hoveredIdx);
    const cy = geom.yOf(hbC);
    const xPct = (cx / W) * 100;
    const yPct = (cy / H) * 100;
    const flipLeft = xPct > 50;
    const anchorBottom = yPct > 55;
    const chg = hbC - hbO;
    const chgPct = hbO > 0 ? (chg / hbO) * 100 : 0;
    const horizStyle = flipLeft
      ? { right: `${Math.max(8, Math.min(78, 100 - xPct + 1.8)).toFixed(2)}%` }
      : { left: `${Math.max(2, Math.min(64, xPct + 1.8)).toFixed(2)}%` };
    const vertStyle = anchorBottom
      ? { bottom: `${Math.max(12, Math.min(68, 100 - yPct + 4)).toFixed(2)}%` }
      : { top: `${Math.max(6, Math.min(54, yPct - 10)).toFixed(2)}%` };
    const style = { ...horizStyle, ...vertStyle };
    return {
      bar: hoveredBar,
      close: hbC,
      sig: hoveredSig,
      exitSig: hoveredExitSig && hoveredExitSig !== hoveredSig ? hoveredExitSig : null,
      isLiveForming: Boolean(isLatestBarLiveForming && latestFullBar && hoveredBar.ts === latestFullBar.ts),
      cx,
      cy,
      chg,
      chgPct,
      isUp: chg >= 0,
      vwap: sliced.vwap[hoveredIdx],
      rsi14: sliced.rsi14[hoveredIdx],
      ema9: showEma ? sliced.ema9[hoveredIdx] : null,
      ema21: showEma ? sliced.ema21[hoveredIdx] : null,
      ema200: showEma200 ? sliced.ema200[hoveredIdx] : null,
      cprTc: showCpr ? sliced.cprTc[hoveredIdx] : null,
      cprBc: showCpr ? sliced.cprBc[hoveredIdx] : null,
      stLine: showSuperTrend ? sliced.stLine[hoveredIdx] : null,
      stDir: showSuperTrend ? sliced.stDir[hoveredIdx] : null,
      bbUp: showBb ? sliced.bbUp[hoveredIdx] : null,
      bbLo: showBb ? sliced.bbLo[hoveredIdx] : null,
      orbHigh: showOrb ? sliced.orbHigh[hoveredIdx] : null,
      orbLow: showOrb ? sliced.orbLow[hoveredIdx] : null,
      prevDayClose: showPdc ? sliced.prevDayClose[hoveredIdx] : null,
      style,
    };
  })();

  const inspectClientX = (clientX, target) => {
    const rect = target.getBoundingClientRect();
    if (!(rect.width > 0)) return;
    const svgX = ((clientX - rect.left) / rect.width) * W;
    if (svgX < pad.left || svgX > W - pad.right) {
      setHoverIdx(null);
      return;
    }
    const rel = Math.floor((svgX - pad.left) / geom.slot);
    if (rel >= 0 && rel < candles.length) setHoverIdx(rel);
    else setHoverIdx(null);
  };

  const handleMouseMove = (e) => {
    if (zoom.handleDragMove(e.clientX)) {
      setHoverIdx(null);
      return;
    }
    inspectClientX(e.clientX, e.currentTarget);
  };

  return (
    <div className="intraday-chart-card">
      {/* Stock Header Strip */}
      <div className="intraday-chart-head">
        <div className="intraday-stock-meta">
          <div className="intraday-stock-title-row">
            <h3 className="intraday-stock-sym">{stock.sym}</h3>
            <span className="intraday-stock-name">{stock.name}</span>
            <span className="pill-subtle">{stock.sector}</span>
            <span className={`intraday-pos-badge pos-${displayPos.toLowerCase()}`}>
              {posBadgeLabel}
            </span>
          </div>
          <div className="intraday-stock-price-row">
            <span className="intraday-ltp num">{fmtPrice(stock.ltp)}</span>
            <span className={`intraday-chg num ${dayChgNum == null ? 'muted' : dayChgNum >= 0 ? 'pos' : 'neg'}`}>
              {dayChgNum != null && (dayChgNum >= 0 ? <ArrowUpRight size={14} /> : <ArrowDownRight size={14} />)}
              {fmtSigned(stock.dayChg, '')} ({fmtSigned(stock.dayPct)})
            </span>
            <span className="intraday-mini-kv">O: <strong className="num">{fmtPrice(stock.sessionOpen)}</strong></span>
            <span className="intraday-mini-kv">H: <strong className="num">{fmtPrice(stock.sessionHigh)}</strong></span>
            <span className="intraday-mini-kv">L: <strong className="num">{fmtPrice(stock.sessionLow)}</strong></span>
            <span className="intraday-mini-kv">VWAP: <strong className="num">{snap.vwap != null ? fmtPrice(snap.vwap) : '—'}</strong></span>
            <span className="intraday-mini-kv">RSI(14): <strong className="num">{snapRsi != null ? snapRsi.toFixed(1) : '—'}</strong></span>
          </div>
        </div>

        <div className="intraday-chart-controls">
          <div className="intraday-window-pills" role="group" aria-label={`Historical window (up to ${INTRADAY_MAX_DAYS} trading days)`}>
            {[
              { d: 1, label: '1D' },
              { d: 3, label: '3D' },
              { d: 5, label: '5D' },
              { d: 10, label: '10D' },
              { d: INTRADAY_MAX_DAYS, label: `${INTRADAY_MAX_DAYS}D` },
            ].map((w) => {
              const isDisabled = allDays.length < w.d && w.d > 1 && w.d !== allDays.length;
              const isActive = !isDisabled && (effectiveDayWindow === w.d || (w.d === INTRADAY_MAX_DAYS && dayWindow >= INTRADAY_MAX_DAYS));
              return (
                <button
                  key={w.d}
                  type="button"
                  aria-pressed={isActive}
                  className={`intraday-win-btn ${isActive ? 'active' : ''}`}
                  disabled={isDisabled}
                  onClick={() => setDayWindow(w.d)}
                >
                  {w.label}
                </button>
              );
            })}
          </div>
          <div className="intraday-zoom-pills" role="group" aria-label="Chart zoom and pan controls">
            <button
              type="button"
              className="intraday-zoom-btn"
              onClick={() => zoom.zoomOut(0.5)}
              disabled={!zoom.canZoomOut}
              aria-label="Zoom out chart"
              title="Zoom out (Ctrl + scroll down)"
            >
              <ZoomOut size={13} />
            </button>
            <button
              type="button"
              className="intraday-zoom-btn"
              onClick={() => zoom.zoomIn(1)}
              disabled={!zoom.canZoomIn}
              aria-label="Zoom in chart"
              title="Zoom in toward latest candles (Ctrl + scroll or pinch at cursor)"
            >
              <ZoomIn size={13} />
            </button>
            {zoom.isZoomed && (
              <>
                <button
                  type="button"
                  className="intraday-zoom-btn"
                  onClick={zoom.panLeft}
                  disabled={!zoom.canPanLeft}
                  aria-label="Pan earlier"
                  title="Pan left (or drag chart)"
                >
                  <ChevronLeft size={13} />
                </button>
                <button
                  type="button"
                  className="intraday-zoom-btn"
                  onClick={zoom.panRight}
                  disabled={!zoom.canPanRight}
                  aria-label="Pan later"
                  title="Pan right (or drag chart)"
                >
                  <ChevronRight size={13} />
                </button>
                <button
                  type="button"
                  className="intraday-zoom-btn intraday-zoom-reset num"
                  onClick={zoom.resetZoom}
                  aria-label="Reset chart zoom"
                  title="Reset zoom to full view (or double-click chart)"
                >
                  <RotateCcw size={11} /> {zoom.zoomFactor.toFixed(1)}x
                </button>
              </>
            )}
          </div>
          <span className="intraday-badge-muted num" title={`Rolling 5-minute history stores up to ${INTRADAY_MAX_DAYS} trading days for EMA(200), Daily EMA(5), CPR & Slot RVOL; live WebSocket ticks update the active 5m candle in real time`}>
            {zoom.isZoomed
              ? `5m · ${candles.length}/${daySliced.candles.length} bars · Drag to pan`
              : `5m · ${candles.length} bars · ${sliced.keptDays.length}/${allDays.length}d · ${isLatestBarLiveForming ? 'Live 5m updating · ' : ''}Pull #${pullCount || 1}`}
          </span>
        </div>
      </div>

      {/* Strategy selector bar bound directly to current chart & stock */}
      <div className="intraday-strat-inline">
        <label className="intraday-strat-inline-label" htmlFor="intraday-chart-strategy">
          <Layers size={13} /> Strategy on chart:
        </label>
        <select
          id="intraday-chart-strategy"
          className="intraday-strat-select"
          value={strategyId}
          onChange={(e) => onSelectStrategy?.(e.target.value)}
        >
          {strategies.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name} ({s.category})
            </option>
          ))}
        </select>

        <div className="intraday-overlay-toggles">
          {[
            { key: 'vwap', label: 'VWAP', active: showVwap, toggle: () => setShowVwap((v) => !v), color: '#7c3aed' },
            { key: 'ema', label: 'EMA 9/21', active: showEma, toggle: () => setShowEma((v) => !v), color: '#0284c7' },
            { key: 'ema200', label: 'EMA 200', active: showEma200, toggle: () => setShowEma200((v) => !v), color: '#e11d48' },
            { key: 'cpr', label: 'CPR', active: showCpr, toggle: () => setShowCpr((v) => !v), color: '#d97706' },
            { key: 'st', label: 'SuperTrend', active: showSuperTrend, toggle: () => setShowSuperTrend((v) => !v), color: '#0d9488' },
            { key: 'bb', label: 'BB(20,2)', active: showBb, toggle: () => setShowBb((v) => !v), color: '#6366f1' },
            { key: 'orb', label: 'ORB 15m', active: showOrb, toggle: () => setShowOrb((v) => !v), color: '#d97706' },
            { key: 'pdc', label: 'PDC', active: showPdc, toggle: () => setShowPdc((v) => !v), color: '#b45309' },
            { key: 'sig', label: 'Signals', active: showSignals, toggle: () => setShowSignals((v) => !v), color: '#15803d' },
            { key: 'vol', label: 'Vol', active: showVol, toggle: () => setShowVol((v) => !v), color: '#64748b' },
          ].map((ov) => (
            <button
              key={ov.key}
              type="button"
              aria-pressed={ov.active}
              className={`intraday-ov-chip ${ov.active ? 'active' : ''}`}
              onClick={ov.toggle}
            >
              <span className="intraday-ov-dot" style={{ background: ov.color }} />
              {ov.label}
            </button>
          ))}
        </div>
      </div>

      {/* Live OHLCV + Indicator Hover Readout Bar */}
      <div className="intraday-ohlc-readout">
        <span className="num">
          <strong>{activeBar.istDate} {activeBar.istTime} IST</strong>
          {isActiveLiveForming && (
            <span className="intraday-forming-pill" title="Current 5-minute candle updates in place on every 2-minute live refresh">
              <span className="intraday-live-dot" />
              Live 5m
            </span>
          )}
        </span>
        <span className="num">O <strong>{fmtCandlePx(activeBar.o)}</strong></span>
        <span className="num">H <strong className="pos">{fmtCandlePx(activeBar.h)}</strong></span>
        <span className="num">L <strong className="neg">{fmtCandlePx(activeBar.l)}</strong></span>
        <span className="num">C <strong>{fmtCandlePx(activeBar.c)}</strong></span>
        <span className="num">Vol <strong>{volFmt.format(optNum(activeBar.v) ?? 0)}</strong></span>
        {sliced.vwap[activeIdx] != null && <span className="num">VWAP <strong>{fmtCandlePx(sliced.vwap[activeIdx])}</strong></span>}
        {sliced.ema9[activeIdx] != null && <span className="num">E9 <strong>{fmtCandlePx(sliced.ema9[activeIdx])}</strong></span>}
        {sliced.ema21[activeIdx] != null && <span className="num">E21 <strong>{fmtCandlePx(sliced.ema21[activeIdx])}</strong></span>}
        {showEma200 && sliced.ema200[activeIdx] != null && <span className="num">E200 <strong>{fmtCandlePx(sliced.ema200[activeIdx])}</strong></span>}
        {showCpr && sliced.cprBc[activeIdx] != null && sliced.cprTc[activeIdx] != null && (
          <span className="num">CPR <strong>{fmtCandlePx(sliced.cprBc[activeIdx])}–{fmtCandlePx(sliced.cprTc[activeIdx])}</strong></span>
        )}
        {showSuperTrend && sliced.stLine[activeIdx] != null && (
          <span className="num">
            ST <strong className={sliced.stDir[activeIdx] === 1 ? 'pos' : sliced.stDir[activeIdx] === -1 ? 'neg' : ''}>{fmtCandlePx(sliced.stLine[activeIdx])}</strong>
          </span>
        )}
        {showBb && sliced.bbUp[activeIdx] != null && sliced.bbLo[activeIdx] != null && (
          <span className="num">BB <strong>{fmtCandlePx(sliced.bbLo[activeIdx])}–{fmtCandlePx(sliced.bbUp[activeIdx])}</strong></span>
        )}
        {showOrb && sliced.orbHigh[activeIdx] != null && sliced.orbLow[activeIdx] != null && (
          <span className="num">ORB <strong>{fmtCandlePx(sliced.orbLow[activeIdx])}–{fmtCandlePx(sliced.orbHigh[activeIdx])}</strong></span>
        )}
        {showPdc && sliced.prevDayClose[activeIdx] != null && (
          <span className="num">PDC <strong>{fmtCandlePx(sliced.prevDayClose[activeIdx])}</strong></span>
        )}
        {sliced.rsi14[activeIdx] != null && <span className="num">RSI <strong>{sliced.rsi14[activeIdx]}</strong></span>}
      </div>

      {activeSig && (() => {
        const settle = describeTradeSettlement(activeSig);
        return (
          <div className={`intraday-hover-sig-banner sig-${activeSig.signal.toLowerCase()}`}>
            <strong>
              {activeSig.signal} {activeSig.isReversal ? 'REVERSAL' : 'SIGNAL'} · {activeSig.istDate} {activeSig.istTime} IST @ {fmtPrice(activeSig.price)}
              {' · '}{settle.badge}
              {activeSig.pnlPct != null ? ` (${fmtSigned(activeSig.pnlPct)})` : ''}
            </strong>
            <span className="intraday-hover-sig-meta">
              <span className="intraday-hover-sig-kv"><ShieldAlert size={12} /> SL {fmtPrice(activeSig.stopLoss)}</span>
              <span className="intraday-hover-sig-kv"><Target size={12} /> Target {fmtPrice(activeSig.target)}</span>
              <strong className="intraday-hover-sig-detail">{settle.detail}</strong>
              <span className="intraday-hover-sig-reason">{activeSig.reason}</span>
            </span>
          </div>
        );
      })()}

      {/* Main 5-Min OHLC Candlestick SVG */}
      <div className="intraday-svg-wrap">
        <svg
          ref={zoom.svgRef}
          viewBox={`0 0 ${W} ${H}`}
          className="intraday-svg"
          style={{
            cursor: zoom.isDragging ? 'grabbing' : zoom.isZoomed ? 'grab' : 'crosshair',
            touchAction: zoom.isZoomed ? 'none' : 'pan-y',
          }}
          role="img"
          aria-label={`${stock.sym} 5-minute intraday candlestick chart with ${stratDef.name} buy and sell signals`}
          onMouseDown={zoom.handleMouseDown}
          onMouseMove={handleMouseMove}
          onMouseUp={zoom.handleDragEnd}
          onMouseLeave={() => setHoverIdx(null)}
          onDoubleClick={zoom.resetZoom}
          onTouchStart={(e) => {
            if (e.touches.length === 2 || zoom.isZoomed) {
              zoom.handleTouchStart(e);
              setHoverIdx(null);
            } else if (e.touches[0]) {
              inspectClientX(e.touches[0].clientX, e.currentTarget);
            }
          }}
          onTouchMove={(e) => {
            if (e.touches.length !== 1) return;
            if (zoom.handleDragMove(e.touches[0].clientX)) {
              setHoverIdx(null);
              return;
            }
            inspectClientX(e.touches[0].clientX, e.currentTarget);
          }}
          onTouchEnd={() => { zoom.handleDragEnd(); setHoverIdx(null); }}
          onTouchCancel={() => { zoom.handleDragEnd(); setHoverIdx(null); }}
        >
          <IntradayChartStaticLayers
            allDays={allDays}
            geom={geom}
            showVol={showVol}
            candles={candles}
            showSignals={showSignals}
            signals={sliced.signals}
            isLatestBarLiveForming={isLatestBarLiveForming}
            latestFullBar={latestFullBar}
            W={W}
            H={H}
            pad={pad}
            volH={volH}
            priceH={priceH}
          />

          {/* Latest LTP Right Y-Axis Pill (hidden while hover price pill is within 20px vertically to avoid overlap) */}
          {(() => {
            const lastBar = candles[candles.length - 1];
            const lastC = optNum(lastBar?.c);
            const lastO = optNum(lastBar?.o) ?? lastC;
            if (lastC == null) return null;
            const lastY = geom.yOf(lastC);
            if (hoverTooltip && Math.abs(hoverTooltip.cy - lastY) < 20) return null;
            return (
              <g pointerEvents="none">
                <rect
                  x={W - pad.right + 2}
                  y={lastY - 9}
                  width={70}
                  height={18}
                  rx={4}
                  fill={lastC >= lastO ? '#047857' : '#b91c1c'}
                />
                <text x={W - pad.right + 37} y={lastY + 3.5} textAnchor="middle" fill="#ffffff" fontSize="9.5" fontWeight="700" className="num">
                  {lastC.toFixed(2)}
                </text>
              </g>
            );
          })()}

          {/* Interactive Crosshair + Axis Date/Price Pills */}
          {hoverTooltip && (
            <g pointerEvents="none">
              <rect
                x={hoverTooltip.cx - Math.max(geom.candleW + 4, geom.slot) / 2}
                y={pad.top}
                width={Math.max(geom.candleW + 4, geom.slot)}
                height={H - pad.bottom - pad.top}
                fill="var(--accent)"
                opacity="0.08"
              />
              <line
                x1={hoverTooltip.cx}
                x2={hoverTooltip.cx}
                y1={pad.top}
                y2={H - pad.bottom}
                className="intraday-crosshair"
              />
              <line
                x1={pad.left}
                x2={W - pad.right}
                y1={hoverTooltip.cy}
                y2={hoverTooltip.cy}
                className="intraday-crosshair"
              />
              <circle
                cx={hoverTooltip.cx}
                cy={hoverTooltip.cy}
                r="3.5"
                className="intraday-crosshair-dot"
              />
              {/* Hovered close price badge on right Y-axis */}
              <rect
                x={W - pad.right + 2}
                y={hoverTooltip.cy - 9}
                width={70}
                height={18}
                rx={4}
                className="chart-axis-pill"
              />
              <text
                x={W - pad.right + 37}
                y={hoverTooltip.cy + 3.5}
                textAnchor="middle"
                fontSize="9.5"
                fontWeight="700"
                className="chart-axis-pill-text num"
              >
                {hoverTooltip.close.toFixed(2)}
              </text>
              {/* Hovered datetime badge on bottom X-axis */}
              {(() => {
                const pillW = 82;
                const px = Math.max(pad.left, Math.min(W - pad.right - pillW, hoverTooltip.cx - pillW / 2));
                return (
                  <g>
                    <rect x={px} y={H - pad.bottom + 4} width={pillW} height={17} rx={4} className="chart-axis-pill" />
                    <text
                      x={px + pillW / 2}
                      y={H - pad.bottom + 15.5}
                      textAnchor="middle"
                      fontSize="9.5"
                      fontWeight="600"
                      className="chart-axis-pill-text num"
                    >
                      {hoverTooltip.bar.istDate.slice(5)} {hoverTooltip.bar.istTime}
                    </text>
                  </g>
                );
              })()}
            </g>
          )}

          {/* Zoom viewport spatial scrollbar indicator (clamped strictly inside plot bounds) */}
          {zoom.isZoomed && daySliced.candles.length > 0 && (() => {
            const thumbW = Math.min(innerW, Math.max(18, (zoom.visibleCount / daySliced.candles.length) * innerW));
            const thumbX = pad.left + Math.min(innerW - thumbW, (zoom.viewStart / daySliced.candles.length) * innerW);
            return (
              <g pointerEvents="none">
                <rect
                  x={pad.left}
                  y={H - 4}
                  width={innerW}
                  height={3}
                  rx={1.5}
                  className="intraday-zoom-track"
                />
                <rect
                  x={thumbX}
                  y={H - 4}
                  width={thumbW}
                  height={3}
                  rx={1.5}
                  className="intraday-zoom-thumb"
                />
              </g>
            );
          })()}
        </svg>

        <IntradayHoverTooltip tooltip={hoverTooltip} />
      </div>

      {/* Multi-Day Strategy Performance Summary for Selected Stock */}
      <IntradayStatsStrip stats={stats} latestSignal={evalData.latestSignal} daysCount={allDays.length || INTRADAY_MAX_DAYS} />
    </div>
  );
});

export default IntradayChart;
