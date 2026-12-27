import React from 'react';
import { fmtLakh, fmtPct, fmtUsd } from '../utils/format';

export default function OverviewSizingCard({
  activeSizing,
  inSizing,
  usSizing,
  hasBothMarkets,
  marketFilter,
  usInUsd,
  byInvTop5,
  top5Underwater,
  top2Win,
  top2Share,
  top2Inv,
  restCount,
  restPnl,
  restPct,
  fmtAmt,
  fmtRowAmt,
  onSelectMarket,
}) {
  return (
    <section className="sheet">
      <div className="sheet-head">
        <div>
          <h2 className="sheet-title">Winners vs losers capital sizing</h2>
          <p className="sheet-desc">
            {activeSizing.losInv > activeSizing.winInv
              ? `More invested capital sits in losing positions (${activeSizing.losInvPct.toFixed(1)}%) than in winners (${activeSizing.winInvPct.toFixed(1)}%).`
              : `More invested capital sits in winning positions (${activeSizing.winInvPct.toFixed(1)}%) than in losers (${activeSizing.losInvPct.toFixed(1)}%).`}{' '}
            {byInvTop5.length > 0
              ? `${top5Underwater} of your ${byInvTop5.length} largest invested bets ${top5Underwater === 1 ? 'is' : 'are'} currently underwater.`
              : ''}
          </p>
        </div>
        {hasBothMarkets && marketFilter !== 'ALL' && onSelectMarket && (
          <button
            type="button"
            className="btn btn-ghost"
            style={{ fontSize: 'var(--text-xs)', whiteSpace: 'nowrap' }}
            onClick={() => onSelectMarket('ALL')}
          >
            Show India &amp; US
          </button>
        )}
      </div>
      <div className="sheet-body">
        <div className="sizing-compare">
          <div className="sizing-col">
            <h3>{activeSizing.winCount} gaining stocks</h3>
            <div className="sizing-stat">
              <span>Invested</span>
              <strong className="num"><span className="privacy-sensitive">{fmtAmt(activeSizing.winInv)}</span> ({activeSizing.winInvPct.toFixed(1)}%)</strong>
            </div>
            <div className="sizing-stat">
              <span>Current value</span>
              <strong className="num privacy-sensitive">{fmtAmt(activeSizing.winCur)}</strong>
            </div>
            <div className="sizing-stat">
              <span>Gross gain</span>
              <strong className="num pos privacy-sensitive">{fmtAmt(activeSizing.winPnl, true)}</strong>
            </div>
          </div>
          <div className="sizing-col losers">
            <h3>{activeSizing.losCount} losing stocks</h3>
            <div className="sizing-stat">
              <span>Invested</span>
              <strong className="num"><span className="privacy-sensitive">{fmtAmt(activeSizing.losInv)}</span> ({activeSizing.losInvPct.toFixed(1)}%)</strong>
            </div>
            <div className="sizing-stat">
              <span>Current value</span>
              <strong className="num privacy-sensitive">{fmtAmt(activeSizing.losCur)}</strong>
            </div>
            <div className="sizing-stat">
              <span>Gross loss</span>
              <strong className="num neg privacy-sensitive">{fmtAmt(activeSizing.losPnl, true)}</strong>
            </div>
          </div>
        </div>

        {hasBothMarkets && (
          <div className="sizing-market-split">
            <div className="sizing-mkt-box">
              <div className="sizing-mkt-head">
                <strong>India (NSE / BSE)</strong>
                <span className="muted num">
                  <span className="pos">{inSizing.winCount} up</span> · <span className="neg">{inSizing.losCount} down</span>
                </span>
              </div>
              <div className="sizing-mkt-row num">
                <span className="muted">Winners</span>
                <span>
                  Inv <span className="privacy-sensitive">{fmtLakh(inSizing.winInv)}</span> ({inSizing.winInvPct.toFixed(1)}%) ·{' '}
                  <strong className="pos privacy-sensitive">{fmtLakh(inSizing.winPnl, true)}</strong>
                </span>
              </div>
              <div className="sizing-mkt-row num">
                <span className="muted">Losers</span>
                <span>
                  Inv <span className="privacy-sensitive">{fmtLakh(inSizing.losInv)}</span> ({inSizing.losInvPct.toFixed(1)}%) ·{' '}
                  <strong className="neg privacy-sensitive">{fmtLakh(inSizing.losPnl, true)}</strong>
                </span>
              </div>
            </div>
            <div className="sizing-mkt-box">
              <div className="sizing-mkt-head">
                <strong>US (NASDAQ / NYSE)</strong>
                <span className="muted num">
                  <span className="pos">{usSizing.winCount} up</span> · <span className="neg">{usSizing.losCount} down</span>
                </span>
              </div>
              <div className="sizing-mkt-row num">
                <span className="muted">Winners</span>
                <span>
                  Inv <span className="privacy-sensitive">{usInUsd ? fmtUsd(usSizing.winInv) : fmtLakh(usSizing.winInv)}</span> ({usSizing.winInvPct.toFixed(1)}%) ·{' '}
                  <strong className="pos privacy-sensitive">{usInUsd ? fmtUsd(usSizing.winPnl, true) : fmtLakh(usSizing.winPnl, true)}</strong>
                </span>
              </div>
              <div className="sizing-mkt-row num">
                <span className="muted">Losers</span>
                <span>
                  Inv <span className="privacy-sensitive">{usInUsd ? fmtUsd(usSizing.losInv) : fmtLakh(usSizing.losInv)}</span> ({usSizing.losInvPct.toFixed(1)}%) ·{' '}
                  <strong className="neg privacy-sensitive">{usInUsd ? fmtUsd(usSizing.losPnl, true) : fmtLakh(usSizing.losPnl, true)}</strong>
                </span>
              </div>
            </div>
          </div>
        )}

        {top2Win.length === 2 && activeSizing.totPnl > 0 && (
          <div className="notice info" style={{ marginTop: 14 }}>
            Top 2 gainers (<strong>{top2Win[0].sym}</strong> and <strong>{top2Win[1].sym}</strong>) generated{' '}
            <strong>{top2Share.toFixed(1)}%</strong> of net P&amp;L from <span className="privacy-sensitive">{fmtRowAmt(top2Inv)}</span> invested.
            {restCount > 0 && (
              <>
                {' '}Excluding them, the remaining {restCount} stocks are {restPnl >= 0 ? 'up' : 'down'}{' '}
                <strong className="privacy-sensitive">{fmtAmt(restPnl, true)}</strong> ({fmtPct(restPct)}).
              </>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
