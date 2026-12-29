import React, { memo } from 'react';
import {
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
import { fmtPrice } from '../utils/format';
import { INTRADAY_MAX_DAYS, describeTradeSettlement } from '../utils/intradayConstants';
import { fmtCandlePx, fmtSigned, volFmt } from '../utils/intradayChartGeom';
import { optNum } from '../utils/safePrimitives';

const DAY_WINDOWS = [
  { d: 1, label: '1D' },
  { d: 3, label: '3D' },
  { d: 5, label: '5D' },
  { d: 10, label: '10D' },
  { d: INTRADAY_MAX_DAYS, label: `${INTRADAY_MAX_DAYS}D` },
];

const IntradayChartHeader = memo(function IntradayChartHeader({
  stock,
  displayPos,
  posBadgeLabel,
  dayChgNum,
  snap,
  snapRsi,
  allDaysLen,
  dayWindow,
  effectiveDayWindow,
  setDayWindow,
  zoom,
  candlesLen,
  daySlicedLen,
  keptDaysLen,
  isLatestBarLiveForming,
  pullCount,
  strategyId,
  strategies,
  onSelectStrategy,
  overlayChips,
  activeBar,
  activeIdx,
  activeSig,
  isActiveLiveForming,
  sliced,
  overlayFlags,
}) {
  return (
    <>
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
              {dayChgNum != null && (dayChgNum >= 0 ? <ArrowUpRight size={14} aria-hidden="true" /> : <ArrowDownRight size={14} aria-hidden="true" />)}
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
            {DAY_WINDOWS.map((w) => {
              const isDisabled = allDaysLen < w.d && w.d > 1 && w.d !== allDaysLen;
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
              <ZoomOut size={13} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="intraday-zoom-btn"
              onClick={() => zoom.zoomIn(1)}
              disabled={!zoom.canZoomIn}
              aria-label="Zoom in chart"
              title="Zoom in toward latest candles (Ctrl + scroll or pinch at cursor)"
            >
              <ZoomIn size={13} aria-hidden="true" />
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
                  <ChevronLeft size={13} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="intraday-zoom-btn"
                  onClick={zoom.panRight}
                  disabled={!zoom.canPanRight}
                  aria-label="Pan later"
                  title="Pan right (or drag chart)"
                >
                  <ChevronRight size={13} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="intraday-zoom-btn intraday-zoom-reset num"
                  onClick={zoom.resetZoom}
                  aria-label="Reset chart zoom"
                  title="Reset zoom to full view (or double-click chart)"
                >
                  <RotateCcw size={11} aria-hidden="true" /> {zoom.zoomFactor.toFixed(1)}x
                </button>
              </>
            )}
          </div>
          <span className="intraday-badge-muted num" title={`Rolling 5-minute history stores up to ${INTRADAY_MAX_DAYS} trading days for EMA(200), Daily EMA(5), CPR & Slot RVOL; live WebSocket ticks update the active 5m candle in real time`}>
            {zoom.isZoomed
              ? `5m · ${candlesLen}/${daySlicedLen} bars · Drag to pan`
              : `5m · ${candlesLen} bars · ${keptDaysLen}/${allDaysLen}d · ${isLatestBarLiveForming ? 'Live 5m updating · ' : ''}Pull #${pullCount || 1}`}
          </span>
        </div>
      </div>

      {/* Strategy selector bar bound directly to current chart & stock */}
      <div className="intraday-strat-inline">
        <label className="intraday-strat-inline-label" htmlFor="intraday-chart-strategy">
          <Layers size={13} aria-hidden="true" /> Strategy on chart:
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
          {overlayChips.map((ov) => (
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
        {overlayFlags.showEma200 && sliced.ema200[activeIdx] != null && <span className="num">E200 <strong>{fmtCandlePx(sliced.ema200[activeIdx])}</strong></span>}
        {overlayFlags.showCpr && sliced.cprBc[activeIdx] != null && sliced.cprTc[activeIdx] != null && (
          <span className="num">CPR <strong>{fmtCandlePx(sliced.cprBc[activeIdx])}–{fmtCandlePx(sliced.cprTc[activeIdx])}</strong></span>
        )}
        {overlayFlags.showSuperTrend && sliced.stLine[activeIdx] != null && (
          <span className="num">
            ST <strong className={sliced.stDir[activeIdx] === 1 ? 'pos' : sliced.stDir[activeIdx] === -1 ? 'neg' : ''}>{fmtCandlePx(sliced.stLine[activeIdx])}</strong>
          </span>
        )}
        {overlayFlags.showBb && sliced.bbUp[activeIdx] != null && sliced.bbLo[activeIdx] != null && (
          <span className="num">BB <strong>{fmtCandlePx(sliced.bbLo[activeIdx])}–{fmtCandlePx(sliced.bbUp[activeIdx])}</strong></span>
        )}
        {overlayFlags.showOrb && sliced.orbHigh[activeIdx] != null && sliced.orbLow[activeIdx] != null && (
          <span className="num">ORB <strong>{fmtCandlePx(sliced.orbLow[activeIdx])}–{fmtCandlePx(sliced.orbHigh[activeIdx])}</strong></span>
        )}
        {overlayFlags.showPdc && sliced.prevDayClose[activeIdx] != null && (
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
              <span className="intraday-hover-sig-kv"><ShieldAlert size={12} aria-hidden="true" /> SL {fmtPrice(activeSig.stopLoss)}</span>
              <span className="intraday-hover-sig-kv"><Target size={12} aria-hidden="true" /> Target {fmtPrice(activeSig.target)}</span>
              <strong className="intraday-hover-sig-detail">{settle.detail}</strong>
              <span className="intraday-hover-sig-reason">{activeSig.reason}</span>
            </span>
          </div>
        );
      })()}
    </>
  );
});

export default IntradayChartHeader;
