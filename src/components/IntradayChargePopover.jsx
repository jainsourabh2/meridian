import React from 'react';
import { createPortal } from 'react-dom';
import { fmtInrExact } from '../utils/format';
import { computeIntradayTradeCosts, describeTradeSettlement } from '../utils/intradayConstants';
import { optNum } from '../utils/safePrimitives';

export function fmtSignedPct(v) {
  const n = optNum(v);
  if (n == null) return '—';
  return `${n >= 0 ? '+' : ''}${n.toFixed(2)}%`;
}

export function buildChargePopoverData(chargeTip, filtered, capitalPerTrade, netSummary) {
  if (!chargeTip) return null;
  if (chargeTip.kind === 'gross-summary') {
    if (!netSummary?.pricedCount) return null;
    const capVal = optNum(capitalPerTrade) ?? 0;
    const sizingLabel = capVal > 0
      ? `Sizing ₹${Math.round(capVal).toLocaleString('en-IN')}/trade (⌊Cap ÷ Entry⌋)`
      : 'Fixed 1 Share / trade';
    const grossPct = netSummary.totalGrossPnlPct;
    const grossTone = netSummary.totalGrossPnlInr >= 0 ? 'pos' : 'neg';
    const netTone = netSummary.totalNetPnlInr >= 0 ? 'pos' : 'neg';
    const lossLabel = netSummary.grossFlat > 0
      ? `Losing / Flat (${netSummary.grossLosers}L · ${netSummary.grossFlat}F)`
      : `Losing Trades (${netSummary.grossLosers})`;
    return {
      mode: 'gross',
      heading: `Gross Session P&L Calculation (${netSummary.pricedCount} trades)`,
      subline: `${sizingLabel} · Deployed ${fmtInrExact(netSummary.totalCapital)}`,
      rows: [
        { label: 'Total Sell Value (exits & shorts)', text: fmtInrExact(netSummary.totalSellValue) },
        { label: 'Total Buy Value (entries & covers)', text: fmtInrExact(netSummary.totalBuyValue) },
        {
          label: `Winning Trades (${netSummary.grossWinners})`,
          text: netSummary.grossWinInr > 0 ? fmtInrExact(netSummary.grossWinInr, true) : fmtInrExact(0),
          tone: netSummary.grossWinInr > 0 ? 'pos' : '',
        },
        {
          label: lossLabel,
          text: netSummary.grossLossInr > 0 ? fmtInrExact(-netSummary.grossLossInr, true) : fmtInrExact(0),
          tone: netSummary.grossLossInr > 0 ? 'neg' : '',
        },
        { label: 'Formula', text: 'Σ (Sell Value − Buy Value)' },
      ],
      totalLabel: `Gross Session P&L${grossPct != null ? ` (${fmtSignedPct(grossPct)})` : ''}`,
      totalText: fmtInrExact(netSummary.totalGrossPnlInr, true),
      totalTone: grossTone,
      footerFormula: netSummary.totalCapital > 0
        ? `Gross % = ${fmtInrExact(netSummary.totalGrossPnlInr, true)} ÷ ${fmtInrExact(netSummary.totalCapital)} = ${fmtSignedPct(grossPct)}`
        : 'Gross P&L = Σ (Sell Value − Buy Value)',
      footerHighlight: `Pre-tax · Less ${fmtInrExact(netSummary.totalChargesInr)} charges → Final ${fmtInrExact(netSummary.totalNetPnlInr, true)}`,
      footerTone: netTone,
    };
  }
  if (chargeTip.kind === 'gross-row') {
    const row = filtered.find((r) => r.id === chargeTip.rowId);
    if (!row) return null;
    const cost = computeIntradayTradeCosts(row, { capitalPerTrade });
    if (!cost) return null;
    const entryPx = optNum(row.price);
    const exitPx = optNum(row.exitPrice);
    if (entryPx == null || exitPx == null) return null;
    const isBuy = row.signal === 'BUY';
    const perShareDiff = isBuy ? exitPx - entryPx : entryPx - exitPx;
    const settle = describeTradeSettlement(row);
    const capVal = optNum(capitalPerTrade) ?? 0;
    const qtyFormula = capVal > 0
      ? `Qty = max(1, ⌊₹${Math.round(capVal).toLocaleString('en-IN')} ÷ ${fmtInrExact(entryPx)}⌋) = ${cost.qty} sh`
      : 'Qty = 1 sh (1 Share / trade)';
    const entrySideLabel = isBuy ? 'Buy' : 'Short Sell';
    const exitSideLabel = isBuy
      ? (settle.isSettled ? 'Sell' : 'MTM Sell')
      : (settle.isSettled ? 'Buy Cover' : 'MTM Cover');
    const exitTimeTag = settle.isSettled
      ? (row.exitTimeIst ? ` @ ${row.exitTimeIst}` : '')
      : (row.exitTimeSecIst || row.exitTimeIst ? ` @ ${row.exitTimeSecIst || row.exitTimeIst}` : '');
    const moveFormula = isBuy ? 'Exit − Entry' : 'Entry − Exit';
    return {
      mode: 'gross',
      heading: `${row.symbol} (${row.signal}) · Gross P&L Calculation`,
      subline: `${settle.isSettled ? settle.badge : 'Open MTM (Live Price)'} · ${qtyFormula}`,
      rows: [
        { label: `Entry (${entrySideLabel}${row.candleTimeIst ? ` @ ${row.candleTimeIst}` : ''})`, text: fmtInrExact(entryPx) },
        { label: `${settle.isSettled ? 'Exit' : 'Live Price'} (${exitSideLabel}${exitTimeTag})`, text: fmtInrExact(exitPx) },
        { label: `Per-Share (${moveFormula})`, text: fmtInrExact(perShareDiff, true), tone: perShareDiff >= 0 ? 'pos' : 'neg' },
        { label: `Entry Value (${cost.qty} sh × ${fmtInrExact(entryPx)})`, text: fmtInrExact(cost.entryValue) },
        { label: `Exit Value (${cost.qty} sh × ${fmtInrExact(exitPx)})`, text: fmtInrExact(cost.exitValue) },
      ],
      totalLabel: `Gross P&L (${fmtInrExact(perShareDiff, true)} × ${cost.qty} sh)`,
      totalText: fmtInrExact(cost.grossPnlInr, true),
      totalTone: cost.grossPnlInr >= 0 ? 'pos' : 'neg',
      footerFormula: `Gross % = (${moveFormula}) ÷ Entry = ${fmtSignedPct(cost.grossPnlPct)}`,
      footerHighlight: `Pre-tax · Less ${fmtInrExact(cost.totalCharges)} charges → Final ${fmtInrExact(cost.netPnlInr, true)} (${fmtSignedPct(cost.netPnlPct)})`,
      footerTone: cost.netPnlInr >= 0 ? 'pos' : 'neg',
    };
  }
  if (chargeTip.kind === 'summary') {
    if (!netSummary.pricedCount) return null;
    const effPct = netSummary.totalCapital > 0
      ? (netSummary.totalChargesInr / netSummary.totalCapital) * 100
      : 0;
    return {
      mode: 'charges',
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
    mode: 'charges',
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
  const isGross = data.mode === 'gross';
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
            <span className={`num ${item.tone || ''}`}>
              {item.text != null ? item.text : fmtInrExact(item.value)}
            </span>
          </div>
        ))}
      </div>
      {isGross ? (
        <>
          <div className="intraday-charge-pop-total">
            <span>{data.totalLabel}</span>
            <strong className={`num ${data.totalTone || ''}`}>{data.totalText}</strong>
          </div>
          <div className="intraday-charge-pop-net num">
            <span>{data.footerFormula}</span>
            <strong className={data.footerTone || ''}>{data.footerHighlight}</strong>
          </div>
        </>
      ) : (
        <>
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
        </>
      )}
    </div>,
    document.body
  );
}
