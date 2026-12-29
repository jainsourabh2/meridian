import React, { memo } from 'react';
import { fmtIsoDayShort, fmtPrice } from '../utils/format';
import { describeTradeSettlement } from '../utils/intradayConstants';
import { fmtCandlePx, fmtSigned, volFmt } from '../utils/intradayChartGeom';
import { optNum } from '../utils/safePrimitives';

export const IntradayHoverTooltip = memo(function IntradayHoverTooltip({ tooltip }) {
  if (!tooltip) return null;
  return (
    <div className="candle-hover-tooltip candle-hover-tooltip-docked" style={tooltip.style} role="tooltip" aria-live="off">
      <div className="candle-tip-head">
        <span className="candle-tip-dt num">
          {fmtIsoDayShort(tooltip.bar.istDate)} · {tooltip.bar.istTime} IST
          {tooltip.isLiveForming && (
            <span className="intraday-forming-pill">
              <span className="intraday-live-dot" />
              Live 5m
            </span>
          )}
        </span>
        <span className={`candle-tip-chg num ${tooltip.isUp ? 'pos' : 'neg'}`}>
          {tooltip.chg >= 0 ? '+' : ''}{tooltip.chg.toFixed(2)} ({tooltip.chgPct >= 0 ? '+' : ''}{tooltip.chgPct.toFixed(2)}%)
        </span>
      </div>
      <div className="candle-tip-grid num">
        <div className="candle-tip-kv">
          <span>Open</span>
          <strong>{fmtCandlePx(tooltip.bar.o)}</strong>
        </div>
        <div className="candle-tip-kv">
          <span>High</span>
          <strong className="pos">{fmtCandlePx(tooltip.bar.h)}</strong>
        </div>
        <div className="candle-tip-kv">
          <span>Low</span>
          <strong className="neg">{fmtCandlePx(tooltip.bar.l)}</strong>
        </div>
        <div className="candle-tip-kv">
          <span>Close</span>
          <strong className={tooltip.isUp ? 'pos' : 'neg'}>{fmtCandlePx(tooltip.bar.c)}</strong>
        </div>
      </div>
      <div className="candle-tip-foot num">
        <span>Vol <strong>{volFmt.format(optNum(tooltip.bar.v) ?? 0)}</strong></span>
        {tooltip.vwap != null && <span>VWAP <strong>{fmtCandlePx(tooltip.vwap)}</strong></span>}
        {tooltip.rsi14 != null && <span>RSI <strong>{tooltip.rsi14}</strong></span>}
        {tooltip.ema9 != null && <span>E9 <strong>{fmtCandlePx(tooltip.ema9)}</strong></span>}
        {tooltip.ema21 != null && <span>E21 <strong>{fmtCandlePx(tooltip.ema21)}</strong></span>}
        {tooltip.ema200 != null && <span>E200 <strong>{fmtCandlePx(tooltip.ema200)}</strong></span>}
        {tooltip.cprBc != null && tooltip.cprTc != null && (
          <span>CPR <strong>{fmtCandlePx(tooltip.cprBc)}–{fmtCandlePx(tooltip.cprTc)}</strong></span>
        )}
        {tooltip.stLine != null && (
          <span>
            ST <strong className={tooltip.stDir === 1 ? 'pos' : tooltip.stDir === -1 ? 'neg' : ''}>{fmtCandlePx(tooltip.stLine)}</strong>
          </span>
        )}
        {tooltip.bbUp != null && tooltip.bbLo != null && (
          <span>BB <strong>{fmtCandlePx(tooltip.bbLo)}–{fmtCandlePx(tooltip.bbUp)}</strong></span>
        )}
        {tooltip.orbHigh != null && tooltip.orbLow != null && (
          <span>ORB <strong>{fmtCandlePx(tooltip.orbLow)}–{fmtCandlePx(tooltip.orbHigh)}</strong></span>
        )}
        {tooltip.prevDayClose != null && <span>PDC <strong>{fmtCandlePx(tooltip.prevDayClose)}</strong></span>}
      </div>
      {tooltip.sig && (() => {
        const settle = describeTradeSettlement(tooltip.sig);
        return (
          <div className={`candle-tip-sig sig-${tooltip.sig.signal.toLowerCase()} num`}>
            <strong>
              {tooltip.sig.signal}{tooltip.sig.isReversal ? ' REV' : ''} · {settle.badge}
              {tooltip.sig.pnlPct != null ? ` ${fmtSigned(tooltip.sig.pnlPct)}` : ''}
            </strong>
            <span>SL {fmtCandlePx(tooltip.sig.stopLoss)} · Tgt {fmtCandlePx(tooltip.sig.target)}</span>
            <span className="candle-tip-exit">{settle.detail}</span>
          </div>
        );
      })()}
      {tooltip.exitSig && (() => {
        const settle = describeTradeSettlement(tooltip.exitSig);
        return (
          <div className={`candle-tip-sig sig-${tooltip.exitSig.signal.toLowerCase()} num`}>
            <strong>
              EXIT ({tooltip.exitSig.signal} from {tooltip.exitSig.istTime}) · {settle.badge}
              {tooltip.exitSig.pnlPct != null ? ` ${fmtSigned(tooltip.exitSig.pnlPct)}` : ''}
            </strong>
            <span className="candle-tip-exit">{settle.detail}</span>
          </div>
        );
      })()}
    </div>
  );
});

export const IntradayStatsStrip = memo(function IntradayStatsStrip({ stats = {}, latestSignal = null, daysCount = 15 }) {
  const dLbl = `${daysCount || 15}D`;
  const latestSettle = latestSignal ? describeTradeSettlement(latestSignal) : null;
  return (
    <div className="intraday-stats-strip">
      <div className="intraday-stat-box">
        <span className="intraday-stat-lbl">Signals (Today / {dLbl})</span>
        <strong className="num">{stats.todayCount ?? 0} / {stats.totalSignals ?? 0}</strong>
      </div>
      <div className="intraday-stat-box">
        <span className="intraday-stat-lbl">Settled (Tgt / Trail / SL / 15:20)</span>
        <strong className="num">
          <span className="pos">{stats.targetHits ?? 0}T</span> · <span className="pos">{stats.trailHits ?? 0}Tr</span> · <span className="neg">{stats.stopHits ?? 0}SL</span> · <span className="muted">{stats.autoSettledHits ?? 0}C</span>
        </strong>
      </div>
      <div className="intraday-stat-box">
        <span className="intraday-stat-lbl">{dLbl} Win Rate / PF</span>
        <strong className="num">
          {stats.winRatePct != null ? `${stats.winRatePct}% (${stats.wins}/${stats.completedTrades})` : '—'}
          {stats.profitFactor != null ? ` · PF ${stats.profitFactor.toFixed(2)}` : ''}
        </strong>
      </div>
      <div className="intraday-stat-box">
        <span className="intraday-stat-lbl">{dLbl} Net Return</span>
        <strong className={`num ${stats.netPnlPct == null ? 'muted' : stats.netPnlPct >= 0 ? 'pos' : 'neg'}`}>
          {fmtSigned(stats.netPnlPct)}
        </strong>
      </div>
      <div className="intraday-stat-box">
        <span className="intraday-stat-lbl">Latest Trade &amp; Settlement</span>
        <strong className="num">
          {latestSignal && latestSettle
            ? `${latestSignal.signal} @ ${fmtPrice(latestSignal.price)} (${latestSignal.istDate ? `${latestSignal.istDate} ` : ''}${latestSignal.istTime}) → ${latestSettle.badge}${latestSignal.pnlPct != null ? ` ${fmtSigned(latestSignal.pnlPct)}` : ''}`
            : 'No signal in window'}
        </strong>
      </div>
    </div>
  );
});
