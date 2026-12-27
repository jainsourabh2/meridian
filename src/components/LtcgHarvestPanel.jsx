import React, { useEffect, useMemo, useState } from 'react';
import { CalendarClock, ListPlus, Sparkles } from 'lucide-react';
import { computeLtcgCountdownAndHarvest } from '../utils/planningAdvanced';
import { fmtInr, fmtPrice } from '../utils/format';
import { safePositiveFx } from '../utils/planningMath';

export default function LtcgHarvestPanel({
  lots = [],
  holdings = [],
  fxRate = 86,
  realizedLtcgInr = 0,
  onBatchQueue,
  onAddAction,
  onToast,
}) {
  const safeFx = safePositiveFx(fxRate, 86);
  const [windowDays, setWindowDays] = useState(60);
  const [realizedInput, setRealizedInput] = useState(String(Math.max(0, Number(realizedLtcgInr) || 0)));

  useEffect(() => {
    setRealizedInput(String(Math.max(0, Number(realizedLtcgInr) || 0)));
  }, [realizedLtcgInr]);

  const plan = useMemo(() => computeLtcgCountdownAndHarvest({
    lots,
    holdings,
    fxRate: safeFx,
    windowDays,
    annualExemptionInr: 125_000,
    realizedLtcgInr: realizedInput === '' ? 0 : Number(realizedInput),
  }), [lots, holdings, safeFx, windowDays, realizedInput]);

  const usedPct = Math.min(100, Math.round((plan.realizedLtcgInr / Math.max(1, plan.annualExemptionInr)) * 100));
  const plannedPct = Math.min(100 - usedPct, Math.round((plan.plannedHarvestGainInr / Math.max(1, plan.annualExemptionInr)) * 100));

  const handleStageHarvest = () => {
    if ((!onBatchQueue && !onAddAction) || !plan.harvestPlan.length) return;
    const validRows = plan.harvestPlan.filter((r) => r.qtyToHarvest > 0 && r.curPrice > 0);
    if (!validRows.length) return;
    const items = [];
    for (const row of validRows) {
      items.push(
        {
          sym: row.sym,
          exch: row.exch || 'NSE',
          action: 'Tax-Gain Harvest (Sell CNC)',
          qty: row.qtyToHarvest,
          triggerPrice: row.curPrice,
          limitPrice: null,
          estProceeds: row.turnoverInr,
          estPnl: row.bookedGainInr,
          note: `₹1.25L LTCG step-up harvest (buy ${row.buyDate}) · est. future tax saved ${fmtInr(row.futureTaxSavedInr)}`,
        },
        {
          sym: row.sym,
          exch: row.exch || 'NSE',
          action: 'Tax-Gain Harvest (Rebuy Next Day)',
          qty: row.qtyToHarvest,
          triggerPrice: row.curPrice,
          limitPrice: null,
          estProceeds: 0,
          estPnl: 0,
          note: `Rebuy to reset cost basis to ${fmtPrice(row.curPrice)} after LTCG harvest`,
        }
      );
    }
    if (onBatchQueue) {
      onBatchQueue(items);
    } else {
      for (const it of items) onAddAction(it);
      onToast?.(`Staged ${validRows.length} sell + rebuy tax-gain harvest pair(s) into Action Queue`);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* LTCG Countdown Calendar */}
      <section className="card">
        <div className="section-head" style={{ marginBottom: 10 }}>
          <div>
            <h3 style={{ display: 'flex', alignItems: 'center', gap: 7, margin: 0 }}>
              <CalendarClock size={16} /> LTCG Crossover Countdown Calendar
            </h3>
            <p className="muted" style={{ fontSize: 'var(--text-xs)', margin: '3px 0 0' }}>
              Open tax lots approaching India 365-day or US 730-day LTCG eligibility — avoid premature STCG tax
            </p>
          </div>
          <div className="pill-row">
            {[30, 60, 90].map((d) => (
              <button
                key={d}
                type="button"
                className={`chip ${windowDays === d ? 'active' : ''}`}
                aria-pressed={windowDays === d}
                onClick={() => setWindowDays(d)}
              >
                Next {d}d
              </button>
            ))}
          </div>
        </div>

        {plan.countdown.length === 0 ? (
          <div className="muted" style={{ fontSize: 'var(--text-xs)' }}>
            No open tax lots cross the LTCG threshold in the next {windowDays} days. Add buy lots above to track exact holding periods.
          </div>
        ) : (
          <>
            <div className="notice info" style={{ marginBottom: 10, fontSize: 'var(--text-xs)' }}>
              <strong>{plan.countdown.length} lot(s)</strong> turn long-term within {windowDays} days.
              Waiting avoids an estimated <strong className="pos">{fmtInr(plan.totalCountdownTaxSavedInr)}</strong> in extra STCG tax.
            </div>
            <div className="table-wrap">
              <table className="num">
                <thead>
                  <tr>
                    <th style={{ textAlign: 'left' }}>Stock</th>
                    <th>Buy Date</th>
                    <th>LTCG Date</th>
                    <th>Days Left</th>
                    <th>Qty</th>
                    <th>Unrealized Gain</th>
                    <th>Tax Saved by Waiting</th>
                  </tr>
                </thead>
                <tbody>
                  {plan.countdown.map((c) => (
                    <tr key={c.id}>
                      <td style={{ textAlign: 'left', fontWeight: 600 }}>
                        {c.sym} <span className="muted" style={{ fontSize: '0.68rem' }}>{c.market}</span>
                      </td>
                      <td>{c.buyDate}</td>
                      <td><strong>{c.ltcgDate}</strong></td>
                      <td>
                        <span className={`pat-pill ${c.daysLeft <= 15 ? 'pat-bull' : 'pat-neut'}`}>
                          {c.daysLeft}d
                        </span>
                      </td>
                      <td>{c.qty}</td>
                      <td className={c.unrealizedGainInr >= 0 ? 'pos' : 'neg'}>
                        {fmtInr(c.unrealizedGainInr, true)}
                      </td>
                      <td className="pos" style={{ fontWeight: 600 }}>
                        {fmtInr(c.taxSavedByWaiting)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      {/* ₹1.25L Annual Tax-Gain Harvester */}
      <section className="card">
        <div className="section-head" style={{ marginBottom: 10 }}>
          <div>
            <h3 style={{ display: 'flex', alignItems: 'center', gap: 7, margin: 0 }}>
              <Sparkles size={16} /> ₹1.25L Annual Tax-Gain Harvester (Cost-Basis Step-Up)
            </h3>
            <p className="muted" style={{ fontSize: 'var(--text-xs)', margin: '3px 0 0' }}>
              Books tax-free India equity LTCG up to ₹1,25,000/FY and rebuys to step up cost basis — saving 12.5% future tax
            </p>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 'var(--text-xs)' }}>
              <span className="muted">Already realized FY LTCG (₹)</span>
              <input
                className="input num"
                type="number"
                min="0"
                step="5000"
                style={{ width: 96, padding: '4px 6px' }}
                value={realizedInput}
                onChange={(e) => setRealizedInput(e.target.value)}
              />
            </label>
            {onAddAction && plan.harvestPlan.length > 0 && (
              <button type="button" className="btn btn-primary" onClick={handleStageHarvest}>
                <ListPlus size={14} /> Stage harvest legs
              </button>
            )}
          </div>
        </div>

        <div className="kv-grid" style={{ marginBottom: 10 }}>
          <div className="kv-item">
            <div className="kv-label">FY Exemption Used</div>
            <div className="kv-val num">{fmtInr(plan.realizedLtcgInr)}</div>
            <div className="muted" style={{ fontSize: 'var(--text-xs)' }}>of ₹1,25,000 limit</div>
          </div>
          <div className="kv-item">
            <div className="kv-label">Remaining Exemption</div>
            <div className="kv-val num">{fmtInr(plan.remainingExemptionInr)}</div>
          </div>
          <div className="kv-item">
            <div className="kv-label">Planned Tax-Free Harvest</div>
            <div className="kv-val num pos">{fmtInr(plan.plannedHarvestGainInr)}</div>
          </div>
          <div className="kv-item">
            <div className="kv-label">Future LTCG Tax Saved (12.5%)</div>
            <div className="kv-val num pos">{fmtInr(plan.futureTaxSavedInr)}</div>
          </div>
        </div>

        {/* Progress Bar */}
        <div className="ltcg-bar-wrap" role="group" aria-label="LTCG exemption utilization">
          <div className="ltcg-bar-track">
            <div className="ltcg-bar-used" style={{ width: `${usedPct}%` }} title={`Used: ${fmtInr(plan.realizedLtcgInr)}`} />
            <div className="ltcg-bar-plan" style={{ width: `${plannedPct}%` }} title={`Planned harvest: ${fmtInr(plan.plannedHarvestGainInr)}`} />
          </div>
          <div className="muted num" style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.7rem', marginTop: 4 }}>
            <span>Used {usedPct}%</span>
            <span>Planned +{plannedPct}%</span>
            <span>Unused {Math.max(0, 100 - usedPct - plannedPct)}%</span>
          </div>
        </div>

        {plan.harvestPlan.length === 0 ? (
          <div className="muted" style={{ fontSize: 'var(--text-xs)', marginTop: 8 }}>
            {plan.remainingExemptionInr <= 0
              ? 'Your ₹1,25,000 annual India LTCG exemption is already fully utilized this FY.'
              : 'No profitable India equity lots held > 365 days found in your Tax Lots ledger yet.'}
          </div>
        ) : (
          <div className="table-wrap" style={{ marginTop: 10 }}>
            <table className="num">
              <thead>
                <tr>
                  <th style={{ textAlign: 'left' }}>Stock</th>
                  <th>Buy Date</th>
                  <th>Sell &amp; Rebuy Qty</th>
                  <th>Buy → LTP</th>
                  <th>Booked Gain</th>
                  <th>Future Tax Saved</th>
                </tr>
              </thead>
              <tbody>
                {plan.harvestPlan.map((row) => (
                  <tr key={row.id}>
                    <td style={{ textAlign: 'left', fontWeight: 600 }}>{row.sym}</td>
                    <td>{row.buyDate}</td>
                    <td>
                      <strong>{row.qtyToHarvest}</strong>
                      <span className="muted"> / {row.totalLotQty}</span>
                    </td>
                    <td>{fmtPrice(row.buyPrice)} → {fmtPrice(row.curPrice)}</td>
                    <td className="pos"><strong>{fmtInr(row.bookedGainInr)}</strong></td>
                    <td className="pos">{fmtInr(row.futureTaxSavedInr)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
