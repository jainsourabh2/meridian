import React, { memo } from 'react';
import { fmtInrExact } from '../utils/format';
import { fmtSignedPct } from './IntradayChargePopover';

const IntradayTradeBookKpis = memo(function IntradayTradeBookKpis({
  isFiltered,
  displayStats,
  netSummary,
  chargeTip,
  hasActiveChargeTip,
  chargeTipId,
  onShowChargeTip,
  onHideChargeTip,
}) {
  return (
    <div className="intraday-tb-kpis">
      <div className="intraday-tb-kpi">
        <span>{isFiltered ? 'Matching Rows' : 'Logged Today'}</span>
        <strong className="num">
          {displayStats.total}
          <span className="muted-xs" style={{ marginLeft: 6 }}>
            <span className="pos">{displayStats.buys}B</span> · <span className="neg">{displayStats.sells}S</span>
            {displayStats.reversals > 0 ? ` · ${displayStats.reversals}R` : ''}
          </span>
        </strong>
      </div>
      <div className={`intraday-tb-kpi ${displayStats.targetLegs > 0 ? 'intraday-tb-kpi-target' : ''}`}>
        <span>Target / Trail / SL / 15:20</span>
        <strong className="num">
          <span className="pos">{displayStats.targetLegs}</span> · <span className="pos">{displayStats.trailLegs}</span> / <span className="neg">{displayStats.stopLegs}</span> / <span className="muted">{displayStats.closedLegs ?? 0}</span>
          {displayStats.openLegs > 0 ? ` (${displayStats.openLegs} open)` : ''}
        </strong>
      </div>
      <div className="intraday-tb-kpi">
        <span>Gross Hit Rate / PF</span>
        <strong className="num">
          {displayStats.winRatePct != null ? `${displayStats.winRatePct}%` : '—'}
          {displayStats.profitFactor != null ? ` · ${displayStats.profitFactor.toFixed(2)}` : ''}
        </strong>
      </div>
      <div className="intraday-tb-kpi">
        <span>Net Hit Rate / PF (Post-Tax)</span>
        <strong className="num">
          {netSummary.netWinRatePct != null ? `${netSummary.netWinRatePct}%` : '—'}
          {netSummary.netProfitFactor != null ? ` · ${netSummary.netProfitFactor.toFixed(2)}` : ''}
        </strong>
      </div>
      <div
        className="intraday-tb-kpi"
        title={netSummary.pricedCount > 0
          ? `Total capital invested across ${netSummary.pricedCount} priced trade(s) (Σ Qty × Entry Price). Est. 5× MIS margin: ${fmtInrExact(netSummary.totalCapital / 5)}.`
          : 'Total capital invested across priced trades (Σ Qty × Entry Price)'}
      >
        <span>Total Amount Invested</span>
        <strong className="num">
          {netSummary.pricedCount > 0 ? fmtInrExact(netSummary.totalCapital) : '—'}
          {netSummary.pricedCount > 0 && (
            <span className="muted-xs" style={{ marginLeft: 5 }}>
              · ~{fmtInrExact(netSummary.totalCapital / 5)} 5× MIS
            </span>
          )}
        </strong>
      </div>
      <div
        className={`intraday-tb-kpi ${netSummary.pricedCount > 0 ? 'intraday-tb-kpi-gross' : ''}`}
        tabIndex={netSummary.pricedCount > 0 ? 0 : undefined}
        aria-describedby={chargeTip?.kind === 'gross-summary' && hasActiveChargeTip ? chargeTipId : undefined}
        onMouseEnter={(e) => {
          if (netSummary.pricedCount > 0) onShowChargeTip(e.currentTarget, { kind: 'gross-summary' });
        }}
        onMouseLeave={onHideChargeTip}
        onFocus={(e) => {
          if (netSummary.pricedCount > 0) onShowChargeTip(e.currentTarget, { kind: 'gross-summary' });
        }}
        onBlur={onHideChargeTip}
        onClick={(e) => {
          if ((e.pointerType || e.nativeEvent?.pointerType) === 'touch' && netSummary.pricedCount > 0) {
            if (chargeTip?.kind === 'gross-summary') onHideChargeTip();
            else onShowChargeTip(e.currentTarget, { kind: 'gross-summary' });
          }
        }}
      >
        <span>Gross Session P&amp;L</span>
        <strong className={`num ${netSummary.pricedCount > 0 ? 'intraday-gross-val ' : ''}${netSummary.pricedCount === 0 ? 'muted' : netSummary.totalGrossPnlInr >= 0 ? 'pos' : 'neg'}`}>
          {netSummary.pricedCount > 0 ? fmtInrExact(netSummary.totalGrossPnlInr, true) : '—'}
          {(netSummary.totalGrossPnlPct ?? displayStats.netPnlPct) != null ? ` (${fmtSignedPct(netSummary.totalGrossPnlPct ?? displayStats.netPnlPct)})` : ''}
        </strong>
      </div>
      <div
        className="intraday-tb-kpi intraday-tb-kpi-charges"
        tabIndex={netSummary.pricedCount > 0 ? 0 : undefined}
        aria-describedby={chargeTip?.kind === 'summary' && hasActiveChargeTip ? chargeTipId : undefined}
        onMouseEnter={(e) => {
          if (netSummary.pricedCount > 0) onShowChargeTip(e.currentTarget, { kind: 'summary' });
        }}
        onMouseLeave={onHideChargeTip}
        onFocus={(e) => {
          if (netSummary.pricedCount > 0) onShowChargeTip(e.currentTarget, { kind: 'summary' });
        }}
        onBlur={onHideChargeTip}
      >
        <span>Total Brokerage &amp; Tax</span>
        <strong className="num intraday-charges-val">
          {netSummary.pricedCount > 0 ? fmtInrExact(netSummary.totalChargesInr) : '—'}
        </strong>
      </div>
      <div
        className={`intraday-tb-kpi ${netSummary.pricedCount > 0 ? (netSummary.totalNetPnlInr >= 0 ? 'intraday-tb-kpi-net-pos' : 'intraday-tb-kpi-net-neg') : ''}`}
        title="Final session profit or loss after deducting all brokerage fees and statutory taxes"
      >
        <span>Final Net P&amp;L (After Tax)</span>
        <strong className={`num ${netSummary.pricedCount === 0 ? 'muted' : netSummary.totalNetPnlInr >= 0 ? 'pos' : 'neg'}`}>
          {netSummary.pricedCount > 0 ? fmtInrExact(netSummary.totalNetPnlInr, true) : '—'}
          {(netSummary.totalNetPnlPct ?? netSummary.netPnlPctSum) != null ? ` (${fmtSignedPct(netSummary.totalNetPnlPct ?? netSummary.netPnlPctSum)})` : ''}
        </strong>
      </div>
      <div
        className={`intraday-tb-kpi ${netSummary.totalNetPnlPct != null ? (netSummary.totalNetPnlPct >= 0 ? 'intraday-tb-kpi-net-pos' : 'intraday-tb-kpi-net-neg') : ''}`}
        title={netSummary.pricedCount > 0 && netSummary.totalCapital > 0
          ? `Net ROI = Final Net P&L (${fmtInrExact(netSummary.totalNetPnlInr, true)}) ÷ Total Invested (${fmtInrExact(netSummary.totalCapital)}) = ${fmtSignedPct(netSummary.totalNetPnlPct)} · Gross ROI: ${fmtSignedPct(netSummary.totalGrossPnlPct)}`
          : 'Return on total capital invested (Final Net P&L ÷ Total Invested)'}
      >
        <span>Net ROI (on Invested)</span>
        <strong className={`num ${netSummary.totalNetPnlPct == null ? 'muted' : netSummary.totalNetPnlPct >= 0 ? 'pos' : 'neg'}`}>
          {netSummary.totalNetPnlPct != null ? fmtSignedPct(netSummary.totalNetPnlPct) : '—'}
          {netSummary.totalGrossPnlPct != null && (
            <span className="muted-xs" style={{ marginLeft: 5 }}>
              (Gross {fmtSignedPct(netSummary.totalGrossPnlPct)})
            </span>
          )}
        </strong>
      </div>
      <div className="intraday-tb-kpi" title="Average net rupees per trade (equal-weighted average net % per trade shown in parentheses)">
        <span>Avg Net P&amp;L / Trade</span>
        <strong className={`num ${netSummary.pricedCount === 0 ? 'muted' : netSummary.totalNetPnlInr >= 0 ? 'pos' : 'neg'}`}>
          {netSummary.pricedCount > 0 ? fmtInrExact(netSummary.totalNetPnlInr / netSummary.pricedCount, true) : '—'}
          {netSummary.avgNetPnlPct != null ? (
            <span className={netSummary.avgNetPnlPct >= 0 ? 'pos' : 'neg'}>
              {` (${fmtSignedPct(netSummary.avgNetPnlPct)})`}
            </span>
          ) : null}
        </strong>
      </div>
    </div>
  );
});

export default IntradayTradeBookKpis;
