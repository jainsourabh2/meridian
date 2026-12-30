import React from 'react';
import { createPortal } from 'react-dom';
import { fmtInrExact } from '../utils/format';
import { computeIntradayTradeCosts } from '../utils/intradayConstants';
import { optNum } from '../utils/safePrimitives';

export function fmtSignedPct(v) {
  const n = optNum(v);
  if (n == null) return '—';
  return `${n >= 0 ? '+' : ''}${n.toFixed(2)}%`;
}

export function buildChargePopoverData(chargeTip, filtered, capitalPerTrade, netSummary) {
  if (!chargeTip) return null;
  if (chargeTip.kind === 'summary') {
    if (!netSummary.pricedCount) return null;
    const effPct = netSummary.totalCapital > 0
      ? (netSummary.totalChargesInr / netSummary.totalCapital) * 100
      : 0;
    return {
      heading: `Session Brokerage & Tax (${netSummary.pricedCount} trades)`,
      subline: `Turnover ${fmtInrExact(netSummary.totalTurnover)} · Zerodha NSE MIS`,
      rows: [
        { label: 'Brokerage (0.03% / ₹20 cap)', value: netSummary.totalBrokerage },
        { label: 'STT (0.025% sell side)', value: netSummary.totalStt },
        { label: 'NSE Txn + IPFT (0.00307%)', value: netSummary.totalExchangeTxn },
        { label: 'SEBI Turnover Fee (0.0001%)', value: netSummary.totalSebi },
        { label: 'GST (18% on brok + txn + SEBI)', value: netSummary.totalGst },
        { label: 'Stamp Duty (0.003% buy side)', value: netSummary.totalStampDuty },
      ],
      totalCharges: netSummary.totalChargesInr,
      chargesPct: effPct,
      grossPnlInr: netSummary.totalGrossPnlInr,
      netPnlInr: netSummary.totalNetPnlInr,
      netPnlPct: netSummary.totalNetPnlPct ?? netSummary.netPnlPctSum,
    };
  }
  const row = filtered.find((r) => r.id === chargeTip.rowId);
  if (!row) return null;
  const cost = computeIntradayTradeCosts(row, { capitalPerTrade });
  if (!cost) return null;
  return {
    heading: `${row.symbol} (${row.signal}) · Zerodha NSE MIS`,
    subline: `${cost.qty} sh · Buy ${fmtInrExact(cost.buyValue)} · Sell ${fmtInrExact(cost.sellValue)}`,
    rows: [
      { label: `Brokerage (${fmtInrExact(cost.buyBrokerage)} + ${fmtInrExact(cost.sellBrokerage)})`, value: cost.brokerage },
      { label: 'STT (0.025% sell side)', value: cost.stt },
      { label: 'NSE Txn + IPFT (0.00307%)', value: cost.exchangeTxn },
      { label: 'SEBI Turnover Fee (0.0001%)', value: cost.sebi },
      { label: 'GST (18% on brok + txn + SEBI)', value: cost.gst },
      { label: 'Stamp Duty (0.003% buy side)', value: cost.stampDuty },
    ],
    totalCharges: cost.totalCharges,
    chargesPct: cost.chargesPct,
    grossPnlInr: cost.grossPnlInr,
    netPnlInr: cost.netPnlInr,
    netPnlPct: cost.netPnlPct,
  };
}

export default function IntradayChargePopover({ chargeTip, data, id }) {
  if (!chargeTip || !data || typeof document === 'undefined') return null;
  return createPortal(
    <div
      id={id}
      role="tooltip"
      className="intraday-charge-popover"
      style={{
        left: chargeTip.left,
        top: chargeTip.top,
        width: chargeTip.width,
        transform: chargeTip.placeBelow ? 'translateY(0)' : 'translateY(-100%)',
      }}
    >
      <div className="intraday-charge-pop-head">{data.heading}</div>
      <div className="intraday-charge-pop-sub num">{data.subline}</div>
      <div className="intraday-charge-pop-list">
        {data.rows.map((item) => (
          <div key={item.label} className="intraday-charge-pop-row">
            <span>{item.label}</span>
            <span className="num">{fmtInrExact(item.value)}</span>
          </div>
        ))}
      </div>
      <div className="intraday-charge-pop-total">
        <span>Total Brokerage &amp; Tax ({data.chargesPct.toFixed(2)}%)</span>
        <strong className="num intraday-charges-val">{fmtInrExact(data.totalCharges)}</strong>
      </div>
      <div className="intraday-charge-pop-net num">
        <span>Gross {fmtInrExact(data.grossPnlInr, true)} − {fmtInrExact(data.totalCharges)}</span>
        <strong className={data.netPnlInr >= 0 ? 'pos' : 'neg'}>
          Final {fmtInrExact(data.netPnlInr, true)}
          {data.netPnlPct != null ? ` (${fmtSignedPct(data.netPnlPct)})` : ''}
        </strong>
      </div>
    </div>,
    document.body
  );
}
