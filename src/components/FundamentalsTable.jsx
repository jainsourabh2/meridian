import React from 'react';
import { ChevronRight } from 'lucide-react';
import BrokerIcons from './BrokerIcons';
import CompanyHoverCard from './CompanyHoverCard';
import InfoTip from './InfoTip';
import { FundamentalIndicatorCells, IndicatorHeaders } from './IndicatorCells';
import { fmtPct, isUsHolding, signalClass } from '../utils/format';
import { deriveFundamentals } from '../utils/indicatorCatalog';
import { optNum } from '../utils/safePrimitives';

export default function FundamentalsTable({
  rows,
  derivedByKey = null,
  visibleIndicators,
  usCurrency,
  safeFx,
  onSelectStock,
}) {
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Symbol</th>
            <th><InfoTip id="signal">Signal</InfoTip></th>
            <th className="r"><InfoTip id="score">Score</InfoTip></th>
            <IndicatorHeaders indicators={visibleIndicators} />
            <th className="r"><InfoTip id="ret">3M / 1Y</InfoTip></th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map((h) => {
            const t = h.tech || {};
            const mkt = isUsHolding(h) ? 'US' : 'IN';
            const derived = derivedByKey?.get(`${mkt}:${h.sym}`) || deriveFundamentals(h, { usCurrency, fxRate: safeFx });
            const ctx = { derived, usCurrency, fxRate: safeFx };
            const ret3M = optNum(t.ret3M);
            const ret1Y = optNum(t.ret1Y);
            return (
              <tr key={`${mkt}:${h.sym}`} className="clickable" onClick={() => onSelectStock(h.sym, mkt)}>
                <td>
                  <div className="sym-cell">
                    <span className="sym-name">
                      <BrokerIcons brokers={h.brokers} size={15} />
                      <CompanyHoverCard stock={h}>
                        <button
                          type="button"
                          className="sym-link-btn"
                          onClick={(e) => { e.stopPropagation(); onSelectStock(h.sym, mkt); }}
                        >
                          {h.sym}
                        </button>
                      </CompanyHoverCard>
                    </span>
                    <span className="sym-sub">
                      <CompanyHoverCard stock={h}>{h.name || h.sector}</CompanyHoverCard>
                    </span>
                  </div>
                </td>
                <td>
                  <span className={`sig-pill ${signalClass(h.signal)}`}>{h.signal}</span>
                </td>
                <td className="r num">
                  <div><strong>{h.score}</strong></div>
                  <div className="muted" style={{ fontSize: 'var(--text-xs)' }}>{h.fundScore}+{h.techScore}</div>
                </td>
                <FundamentalIndicatorCells stock={h} indicators={visibleIndicators} ctx={ctx} />
                <td className="r num" style={{ fontSize: 'var(--text-xs)' }}>
                  <div className={ret3M == null ? 'muted' : ret3M >= 0 ? 'pos' : 'neg'}>
                    {ret3M != null ? fmtPct(ret3M) : '-'}
                  </div>
                  <div className={ret1Y == null ? 'muted' : ret1Y >= 0 ? 'pos' : 'neg'}>
                    {ret1Y != null ? fmtPct(ret1Y) : '-'}
                  </div>
                </td>
                <td className="r">
                  <ChevronRight size={15} className="muted" />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
