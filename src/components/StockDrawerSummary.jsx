import React from 'react';
import { ShieldCheck } from 'lucide-react';
import InfoTip from './InfoTip';
import { dayMoveInfo, fmtPct, fmtQty, fmtUsd, resolveUsPositionUsd } from '../utils/format';
import { clamp, finiteOr } from '../utils/planningMath';
import { optNum } from '../utils/safePrimitives';

const SOURCE_LABELS = {
  screener: 'Screener.in TTM',
  tickertape: 'TickerTape',
  yahoo: 'Yahoo TTM',
  nasdaq: 'Nasdaq GAAP',
  etf: 'ETF Floor',
  bhavcopy: 'NSE Bhavcopy',
  kite: 'Kite Connect 1D',
  indmoney: 'INDmoney 1D',
};

const FLAG_PILLS = {
  PE_DISTORTED: { label: 'One-off P/E guarded', tone: 'warn-text' },
  LOSS_MAKER: { label: 'Loss-maker PAT guarded', tone: 'muted' },
  NASDAQ_FALLBACK: { label: 'Nasdaq GAAP fallback', tone: 'pos' },
  HIGH_PAYOUT: { label: 'Payout >200%', tone: 'neg' },
  ETF_BASELINE: { label: 'ETF neutral baseline', tone: 'muted' },
  NEG_EQUITY: { label: 'Negative equity', tone: 'neg' },
  QUARANTINED_NA_WIPEOUT: { label: 'Quarantine protected', tone: 'warn-text' },
  QUARANTINED_SHORT_SERIES: { label: 'OHLCV quarantine active', tone: 'warn-text' },
  QUARANTINED_IMPOSSIBLE_BOUNDS: { label: 'Out-of-bounds guarded', tone: 'warn-text' },
  QUARANTINED_SCALE_JUMP: { label: 'Scale-jump quarantined', tone: 'warn-text' },
};

export default function StockDrawerSummary({
  stock,
  isWatchlist,
  showUsd,
  safeFx,
  hasTech,
  customSl,
  activeSl,
  slPct,
  risk,
  fp,
  fa,
}) {
  const dm = dayMoveInfo(stock, showUsd, safeFx);
  const usPos = showUsd ? resolveUsPositionUsd(stock, safeFx) : null;
  const ltpFormatted = showUsd
    ? (usPos?.ltpUsd > 0 ? fmtUsd(usPos.ltpUsd) : fp(stock.ltp))
    : fp(stock.ltp);
  const avgFormatted = showUsd
    ? (usPos?.avgUsd > 0 ? fmtUsd(usPos.avgUsd) : fp(stock.avg))
    : fp(stock.avg);
  const pnlVal = optNum(showUsd ? (usPos?.pnlUsd ?? stock.pnl) : stock.pnl);
  const pnlTone = pnlVal == null ? '' : pnlVal >= 0 ? 'pos' : 'neg';
  const dayChgVal = optNum(showUsd ? usPos?.dayChgUsd : stock.dayChg);
  const techNote = stock.tech?.note ?? stock.note;
  const is52wNote = techNote === 'AT_52W_LOW' || techNote === 'NEAR_52W_LOW' || techNote === 'NEAR_52W_HIGH';

  const provStrip = (() => {
    const meta = stock.indicatorMeta || {};
    const typed = stock.fundamentals?._typed || {};
    const fSrc = meta.fundSource || typed.fundSource || '';
    const tSrc = meta.techSource || typed.techSource || '';
    const asOf = meta.asOfDate || typed.asOfDate || stock.tech?.lastDate || '';
    const flags = Array.isArray(meta.qualityFlags)
      ? meta.qualityFlags
      : (Array.isArray(typed.flags) ? typed.flags : []);
    const visibleFlags = flags.filter((fl) => Object.hasOwn(FLAG_PILLS, fl));
    if (!fSrc && !asOf && !visibleFlags.length) return null;
    return (
      <div className="indicator-prov-strip">
        <span className="indicator-prov-item">
          <ShieldCheck size={12} style={{ color: 'var(--profit)' }} aria-hidden="true" />
          <span>Canonical</span>
          {fSrc && <strong>{SOURCE_LABELS[fSrc] || fSrc}</strong>}
          {tSrc && <span className="muted">· {SOURCE_LABELS[tSrc] || tSrc}</span>}
          {asOf && <span className="muted num">· {asOf}</span>}
        </span>
        {visibleFlags.map((fl) => (
          <span key={fl} className={`indicator-guard-pill ${FLAG_PILLS[fl].tone}`}>
            {FLAG_PILLS[fl].label}
          </span>
        ))}
      </div>
    );
  })();

  return (
    <>
      <div className="kv-grid">
        <div className="kv-item">
          <div className="kv-label">{isWatchlist ? 'LTP' : 'LTP / Avg'}</div>
          <div className="kv-val num">
            {isWatchlist ? ltpFormatted : `${ltpFormatted} / ${avgFormatted}`}
          </div>
          {dm && (
            <div className={`num ${dm.cls}`} style={{ fontSize: 'var(--text-xs)', marginTop: 2 }}>
              {dm.text} today
            </div>
          )}
        </div>
        <div className="kv-item">
          <div className="kv-label">{isWatchlist ? 'Status' : 'Qty / Value'}</div>
          <div className={`kv-val num${isWatchlist ? '' : ' privacy-sensitive'}`}>
            {isWatchlist
              ? (stock.isIndexStock ? 'Index' : 'Watchlist')
              : `${fmtQty(stock.qty)} · ${showUsd ? fmtUsd(usPos.curUsd) : fa(stock.cur)}`}
          </div>
        </div>
        <div className="kv-item">
          <div className="kv-label">{isWatchlist ? 'Target buy' : 'Unrealized P&L'}</div>
          <div className={`kv-val num ${isWatchlist ? '' : pnlTone}`}>
            {isWatchlist
              ? stock.targetBuy
                ? fp(stock.targetBuy)
                : 'Not set'
              : showUsd
              ? <><span className="privacy-sensitive">{fmtUsd(usPos.pnlUsd, true)}</span> ({fmtPct(usPos.pnlPctUsd)})</>
              : <><span className="privacy-sensitive">{fa(stock.pnl, true)}</span> ({fmtPct(stock.pnlPct)})</>}
          </div>
          {!isWatchlist && dayChgVal != null && (
            <div className={`num ${dayChgVal >= 0 ? 'pos' : 'neg'}`} style={{ fontSize: 'var(--text-xs)', marginTop: 2 }}>
              Today: <span className="privacy-sensitive">{showUsd ? fmtUsd(dayChgVal, true) : fa(dayChgVal, true)}</span>
            </div>
          )}
        </div>
        <div className="kv-item">
          <div className="kv-label">
            {isWatchlist
              ? 'Ref. stop-loss'
              : hasTech || customSl != null
              ? `Risk to SL (${fp(activeSl)})`
              : 'Portfolio weight'}
          </div>
          <div className={`kv-val num ${isWatchlist ? '' : hasTech || customSl != null ? 'neg' : ''}`}>
            {isWatchlist
              ? `${fp(activeSl)} (${fmtPct(slPct)})`
              : hasTech || customSl != null
              ? <><span className="privacy-sensitive">{fa(risk)}</span> ({fmtPct(slPct)})</>
              : `${finiteOr(stock.wt, 0).toFixed(2)}%`}
          </div>
        </div>
      </div>

      {is52wNote && (
        <div className={`notice ${techNote === 'NEAR_52W_HIGH' ? 'info' : ''}`}>
          {techNote === 'AT_52W_LOW'
            ? `Trading right at its 52-week low. Wait for a daily close below stop-loss (${fp(activeSl)}) to confirm a breakdown.`
            : techNote === 'NEAR_52W_HIGH'
            ? `Trading within 3% of its 52-week high. Watch resistance and trail your stop-loss (${fp(activeSl)}) to protect gains.`
            : `Trading within 2 to 4% of its 52-week low. Wait for a daily close below stop-loss (${fp(activeSl)}) to confirm a breakdown.`}
        </div>
      )}

      {(() => {
        const vratVal = optNum(stock.tech?.vrat ?? stock.vrat);
        return vratVal != null && vratVal >= 2.0 ? (
          <div className="notice info">
            Unusual recent volume: 5-day average volume is <strong>{vratVal}x</strong> the
            20-day average.
          </div>
        ) : null;
      })()}

      {/-BE$/i.test(String(stock.sym || '')) && (
        <div className="notice">
          Trades in the <strong>BE (Trade-to-Trade)</strong> surveillance segment. Delivery-only
          settlement with tighter circuits; check liquidity before placing orders.
        </div>
      )}

      {stock.signal && stock.scoreBreakdown && (
        <section className="drawer-section">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6, gap: 8, flexWrap: 'wrap' }}>
            <h3 style={{ margin: 0 }}>
              Model recommendation score
              {stock.scoringProfileLabel && (
                <span className="pill-tag" style={{ marginLeft: 8, fontSize: '0.68rem', fontWeight: 500 }}>
                  {stock.scoringProfileLabel}
                </span>
              )}
            </h3>
            <span className="num" style={{ fontSize: 'var(--text-sm)', fontWeight: 600 }}>
              {stock.score}/100 (F: {stock.fundScore}/{stock.fundMax ?? 60} · T: {stock.techScore}/{stock.techMax ?? 40})
            </span>
          </div>
          <div className="score-bar-track" style={{ height: 8, marginBottom: 8 }}>
            <div className="score-bar-f" style={{ width: `${clamp(finiteOr(stock.fundScore, 0), 0, 100)}%` }} />
            <div className="score-bar-t" style={{ width: `${clamp(finiteOr(stock.techScore, 0), 0, 100)}%` }} />
          </div>
          <p style={{ fontSize: 'var(--text-sm)', marginBottom: 8 }}>
            {stock.scoringProfileLabel
              ? `Re-weighted with ${stock.scoringProfileLabel} profile (${stock.fundMax ?? 60}% fundamental / ${stock.techMax ?? 40}% technical${stock.scoreDelta ? `, ${stock.scoreDelta > 0 ? '+' : ''}${stock.scoreDelta} vs balanced` : ''}).`
              : stock.signalReason}{' '}
            Rule-based analytical model, not SEBI-registered investment advice.
          </p>
          {stock.scoringProfileBreakdown ? (
            <div className="kv-grid-3">
              {Object.entries(stock.scoringProfileBreakdown).map(([k, p]) => (
                <div key={k} className="kv-item">
                  <div className="kv-label">{p.label}</div>
                  <div className="kv-val num">{p.score} / {p.max}</div>
                </div>
              ))}
            </div>
          ) : stock.tier === 'D' || /^etf$/i.test(String(stock.fundamentals?.pe || '').trim()) ? (
            <div className="kv-grid">
              <div className="kv-item">
                <div className="kv-label">ETF fundamental baseline</div>
                <div className="kv-val num">{stock.fundScore ?? 30} / {stock.fundMax ?? 60}</div>
                <div className="muted" style={{ fontSize: 'var(--text-xs)', marginTop: 2 }}>
                  Neutral floor (ETFs are not equity-ratio scored)
                </div>
              </div>
              <div className="kv-item">
                <div className="kv-label"><InfoTip id="scTech">Trend / Mom / MACD / Ret</InfoTip></div>
                <div className="kv-val num" style={{ fontSize: 'var(--text-xs)' }}>
                  {stock.scoreBreakdown.technical?.trend ?? '-'}/16 · {stock.scoreBreakdown.technical?.momentum ?? '-'}/8 · {stock.scoreBreakdown.technical?.macd ?? '-'}/8 · {stock.scoreBreakdown.technical?.returns ?? '-'}/8
                </div>
              </div>
            </div>
          ) : (
            <div className="kv-grid-3">
              <div className="kv-item">
                <div className="kv-label"><InfoTip id="scVal">Valuation</InfoTip></div>
                <div className="kv-val num">{stock.scoreBreakdown.fundamental?.valuation ?? '-'} / 15</div>
              </div>
              <div className="kv-item">
                <div className="kv-label"><InfoTip id="scProf">Profitability</InfoTip></div>
                <div className="kv-val num">{stock.scoreBreakdown.fundamental?.profitability ?? '-'} / 20</div>
              </div>
              <div className="kv-item">
                <div className="kv-label"><InfoTip id="scGr">Growth</InfoTip></div>
                <div className="kv-val num">{stock.scoreBreakdown.fundamental?.growth ?? '-'} / 10</div>
              </div>
              <div className="kv-item">
                <div className="kv-label"><InfoTip id="scBs">Balance sheet</InfoTip></div>
                <div className="kv-val num">{stock.scoreBreakdown.fundamental?.balanceSheet ?? '-'} / 10</div>
              </div>
              <div className="kv-item">
                <div className="kv-label"><InfoTip id="scInc">Dividend income</InfoTip></div>
                <div className="kv-val num">{stock.scoreBreakdown.fundamental?.income ?? '-'} / 5</div>
              </div>
              <div className="kv-item">
                <div className="kv-label"><InfoTip id="scTech">Trend / Mom / MACD / Ret</InfoTip></div>
                <div className="kv-val num" style={{ fontSize: 'var(--text-xs)' }}>
                  {stock.scoreBreakdown.technical?.trend ?? '-'}/16 · {stock.scoreBreakdown.technical?.momentum ?? '-'}/8 · {stock.scoreBreakdown.technical?.macd ?? '-'}/8 · {stock.scoreBreakdown.technical?.returns ?? '-'}/8
                </div>
              </div>
            </div>
          )}
          {provStrip}
        </section>
      )}
      {!(stock.signal && stock.scoreBreakdown) && provStrip && (
        <section className="drawer-section" style={{ paddingTop: 0 }}>
          {provStrip}
        </section>
      )}
    </>
  );
}
