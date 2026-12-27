import React from 'react';
import BrokerIcons from './BrokerIcons';
import CompanyHoverCard from './CompanyHoverCard';
import { dayMoveInfo, fmtPct, isUsHolding, resolveUsPositionUsd } from '../utils/format';

export default function OverviewMoversGrid({
  topGainers = [],
  topLosers = [],
  viewUsd = false,
  fxRate = 86,
  fmtRowAmt,
  onOpenLoser,
}) {
  return (
    <div className="grid-2">
      <section className="sheet">
        <div className="sheet-head">
          <h2 className="sheet-title">Top gainers by {viewUsd ? 'dollar' : 'rupee'} P&amp;L</h2>
          <span className="muted" style={{ fontSize: 'var(--text-sm)' }}>Click a row to inspect</span>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Symbol</th>
                <th className="r">Invested</th>
                <th className="r">Current</th>
                <th className="r">P&amp;L</th>
                <th className="r">Return</th>
              </tr>
            </thead>
            <tbody>
              {topGainers.length === 0 ? (
                <tr><td colSpan={5} className="empty-state">No gaining holdings yet.</td></tr>
              ) : topGainers.map((h) => {
                const dm = dayMoveInfo(h, viewUsd, fxRate);
                const mkt = isUsHolding(h) ? 'US' : 'IN';
                const u = viewUsd ? resolveUsPositionUsd(h, fxRate) : null;
                return (
                  <tr key={`${mkt}:${h.sym}`} className="clickable" onClick={() => onOpenLoser(h.sym, mkt)}>
                    <td>
                      <div className="sym-row-inline">
                        <BrokerIcons brokers={h.brokers} size={15} />
                        <CompanyHoverCard stock={h}>
                          <button
                            type="button"
                            className="sym-link-btn"
                            onClick={(e) => { e.stopPropagation(); onOpenLoser(h.sym, mkt); }}
                          >
                            {h.sym}
                          </button>
                        </CompanyHoverCard>
                      </div>
                      {dm && (
                        <div className={`num ${dm.cls}`} style={{ fontSize: '0.7rem', marginTop: 1 }}>
                          {dm.text}
                        </div>
                      )}
                    </td>
                    <td className="r num privacy-sensitive">{fmtRowAmt(u ? u.invUsd : h.inv)}</td>
                    <td className="r num privacy-sensitive">{fmtRowAmt(u ? u.curUsd : h.cur)}</td>
                    <td className="r num pos privacy-sensitive">{fmtRowAmt(u ? u.pnlUsd : h.pnl, true)}</td>
                    <td className="r num pos">{fmtPct(u ? u.pnlPctUsd : h.pnlPct)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <section className="sheet">
        <div className="sheet-head">
          <h2 className="sheet-title">Largest losers by {viewUsd ? 'dollar' : 'rupee'} P&amp;L</h2>
          <span className="muted" style={{ fontSize: 'var(--text-sm)' }}>Click a row to inspect</span>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Symbol</th>
                <th className="r">Invested</th>
                <th className="r">Current</th>
                <th className="r">P&amp;L</th>
                <th className="r">Tier</th>
              </tr>
            </thead>
            <tbody>
              {topLosers.length === 0 ? (
                <tr><td colSpan={5} className="empty-state">No losing holdings.</td></tr>
              ) : topLosers.map((l) => {
                const dm = dayMoveInfo(l, viewUsd, fxRate);
                const mkt = isUsHolding(l) ? 'US' : 'IN';
                const u = viewUsd ? resolveUsPositionUsd(l, fxRate) : null;
                return (
                  <tr key={`${mkt}:${l.sym}`} className="clickable" onClick={() => onOpenLoser(l.sym, mkt)}>
                    <td>
                      <div className="sym-row-inline">
                        <BrokerIcons brokers={l.brokers} size={15} />
                        <CompanyHoverCard stock={l}>
                          <button
                            type="button"
                            className="sym-link-btn"
                            onClick={(e) => { e.stopPropagation(); onOpenLoser(l.sym, mkt); }}
                          >
                            {l.sym}
                          </button>
                        </CompanyHoverCard>
                      </div>
                      {dm && (
                        <div className={`num ${dm.cls}`} style={{ fontSize: '0.7rem', marginTop: 1 }}>
                          {dm.text}
                        </div>
                      )}
                    </td>
                    <td className="r num privacy-sensitive">{fmtRowAmt(u ? u.invUsd : l.inv)}</td>
                    <td className="r num privacy-sensitive">{fmtRowAmt(u ? u.curUsd : l.cur)}</td>
                    <td className={`r num ${(u ? u.pnlUsd : l.pnl) >= 0 ? 'pos' : 'neg'} privacy-sensitive`}>{fmtRowAmt(u ? u.pnlUsd : l.pnl, true)}</td>
                    <td className="r"><span className={`tier-pill tier-${l.tier}`}>{l.tier}</span></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
