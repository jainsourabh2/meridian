import React from 'react';
import { fmtInr, fmtLakh, fmtPct, fmtUsd } from '../utils/format';
import { safePositiveFx } from '../utils/safePrimitives';

export default function OverviewMarketSplit({ inStats, usStats, usInUsd, fxRate, onSelectMarket }) {
  const safeFx = safePositiveFx(fxRate, 86);
  return (
    <section className="sheet">
      <div className="sheet-head">
        <div>
          <h2 className="sheet-title">Market allocation (India vs US)</h2>
          <p className="sheet-desc">
            Click a market to filter KPIs, holdings, fundamentals, and technicals to that region.
            US values are converted at 1 USD = ₹{safeFx.toFixed(2)}.
          </p>
        </div>
      </div>
      <div className="sheet-body">
        <div className="market-split">
          <button
            type="button"
            className="market-card market-card-in"
            onClick={() => onSelectMarket && onSelectMarket('IN')}
          >
            <span className="market-card-head">
              <span className="btn-blk">
                <span className="market-card-title btn-blk">India equities</span>
                <span className="muted btn-blk" style={{ fontSize: 'var(--text-xs)' }}>
                  NSE / BSE · {inStats.count} stocks ({inStats.up} up · {inStats.down} down)
                </span>
              </span>
              <span className="market-wt num">{inStats.wt.toFixed(1)}%</span>
            </span>
            <span className="market-card-val num btn-blk">{fmtLakh(inStats.cur)}</span>
            <span className="market-card-meta num">
              <span>Invested <span className="privacy-sensitive">{fmtLakh(inStats.inv)}</span></span>
              <span className={inStats.pnl >= 0 ? 'pos' : 'neg'}>
                <span className="privacy-sensitive">{fmtLakh(inStats.pnl, true)}</span> ({fmtPct(inStats.pnlPct)})
              </span>
            </span>
            <span className="market-card-meta num" style={{ marginTop: 4, fontSize: 'var(--text-xs)' }}>
              <span className="muted">Today</span>
              <span className={inStats.day >= 0 ? 'pos' : 'neg'}>
                <span className="privacy-sensitive">{fmtInr(inStats.day, true)}</span> ({fmtPct(inStats.dayPct, true, 2)})
              </span>
            </span>
          </button>

          <button
            type="button"
            className="market-card market-card-us"
            onClick={() => onSelectMarket && onSelectMarket('US')}
          >
            <span className="market-card-head">
              <span className="btn-blk">
                <span className="market-card-title btn-blk">US equities</span>
                <span className="muted btn-blk" style={{ fontSize: 'var(--text-xs)' }}>
                  NASDAQ / NYSE · {usStats.count} stocks ({usInUsd ? (usStats.upUsd ?? usStats.up) : usStats.up} up · {usInUsd ? (usStats.downUsd ?? usStats.down) : usStats.down} down)
                </span>
              </span>
              <span className="market-wt num">{usStats.wt.toFixed(1)}%</span>
            </span>
            <span className="market-card-val num btn-blk">
              {usInUsd ? fmtUsd(usStats.curUsd ?? usStats.cur / safeFx) : fmtLakh(usStats.cur)}{' '}
              <span className="muted" style={{ fontSize: 'var(--text-sm)', fontWeight: 500 }}>
                ({usInUsd ? fmtLakh(usStats.cur) : fmtUsd(usStats.curUsd ?? usStats.cur / safeFx)})
              </span>
            </span>
            <span className="market-card-meta num">
              <span>
                Invested <span className="privacy-sensitive">{usInUsd ? fmtUsd(usStats.invUsd ?? usStats.inv / safeFx) : fmtLakh(usStats.inv)}</span>
              </span>
              <span className={(usInUsd ? (usStats.pnlUsd ?? usStats.pnl) : usStats.pnl) >= 0 ? 'pos' : 'neg'}>
                <span className="privacy-sensitive">{usInUsd ? fmtUsd(usStats.pnlUsd ?? usStats.pnl / safeFx, true) : fmtLakh(usStats.pnl, true)}</span> ({fmtPct(usInUsd ? (usStats.pnlPctUsd ?? usStats.pnlPct) : usStats.pnlPct)})
              </span>
            </span>
            <span className="market-card-meta num" style={{ marginTop: 4, fontSize: 'var(--text-xs)' }}>
              <span className="muted">Today</span>
              <span className={usStats.day >= 0 ? 'pos' : 'neg'}>
                <span className="privacy-sensitive">{usInUsd ? fmtUsd(usStats.dayUsd ?? usStats.day / safeFx, true) : fmtInr(usStats.day, true)}</span> ({fmtPct(usStats.dayPct, true, 2)})
              </span>
            </span>
          </button>
        </div>
      </div>
    </section>
  );
}
