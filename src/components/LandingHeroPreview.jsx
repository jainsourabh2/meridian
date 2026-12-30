import React, { useMemo, useState } from 'react';
import {
  PREVIEW_GLOBAL_CUES_ROWS,
  PREVIEW_INTRADAY_ROWS,
  PREVIEW_IPO_VIDEO_ROWS,
  PREVIEW_NIFTY_ROWS,
  PREVIEW_OPTION_CHAIN_ROWS,
  PREVIEW_POST_DAY_ROWS,
  PREVIEW_ROWS,
  PREVIEW_US_INDEX_ROWS,
} from '../data/landingData';

const PREVIEW_TABS = [
  ['ALL', 'All'],
  ['IN', 'India'],
  ['US', 'US'],
  ['OPTCHAIN', 'Option Chain'],
  ['GLOBAL', '08:15 Open'],
  ['INTRADAY', 'Intraday 5m'],
  ['POSTDAY', 'Post-Day'],
  ['IPOS', 'IPOs · Video'],
  ['NIFTY', 'Nifty 500'],
  ['USIDX', 'Nasdaq / S&P'],
];

export default function LandingHeroPreview() {
  const [previewUsd, setPreviewUsd] = useState(true);
  const [previewMkt, setPreviewMkt] = useState('ALL');

  const visibleRows = useMemo(() => {
    if (previewMkt === 'ALL') return PREVIEW_ROWS.slice(0, 5);
    return PREVIEW_ROWS.filter((r) => r.market === previewMkt);
  }, [previewMkt]);

  const isOptChainPreview = previewMkt === 'OPTCHAIN';
  const isGlobalPreview = previewMkt === 'GLOBAL';
  const isIntradayPreview = previewMkt === 'INTRADAY';
  const isPostDayPreview = previewMkt === 'POSTDAY';
  const isIpoPreview = previewMkt === 'IPOS';
  const isNiftyPreview = previewMkt === 'NIFTY';
  const isUsIdxPreview = previewMkt === 'USIDX';

  const kpi = useMemo(() => {
    if (previewMkt === 'OPTCHAIN') {
      return {
        label1: 'Nifty 50 Option Chain (Kite NFO)',
        val: '25,274.85 Spot',
        valSub: 'ATM 25,250 Straddle ₹319.20 · 1σ ±271.32 pts',
        label2: 'Dealer GEX & Max Pain',
        pnl: '+₹5,710 Cr GEX',
        pnlSub: 'Max Pain 25,300 · Near PCR 0.89 · Pinning',
      };
    }
    if (previewMkt === 'POSTDAY') {
      return {
        label1: 'Post-Day Debrief (Grade A)',
        val: '+₹3,971.78 Net',
        valSub: '70% Net WR · PF 1.83 · 20 trades after MIS tax',
        label2: 'Tape Regime & Excursion',
        pnl: 'Bearish Reversal',
        pnlSub: 'Breadth 92% to 20% · Avg MFE +0.83% / MAE −0.45%',
      };
    }
    if (previewMkt === 'IPOS') {
      return {
        label1: 'IPO Video Scan (08:20 IST)',
        val: '7 Mainboard Analyzed',
        valSub: 'Vibhor Varshney YouTube · Auto daily scan',
        label2: 'Verdicts & Listing Plans',
        pnl: 'Apply / Wait / Avoid',
        pnlSub: 'Est. listing gain, positives, red flags & strategies',
      };
    }
    if (previewMkt === 'INTRADAY') {
      return {
        label1: 'Nifty 50 Intraday Desk (5m)',
        val: '50 Stocks · Auto Kite WS',
        valSub: '09:00 IST auto-start · 15D zoom · 10 strategies',
        label2: 'Live Trade Book (Net P&L)',
        pnl: '15:20 Auto-Settle',
        pnlSub: 'Live paise · MIS Brokerage & Tax hover · 08:30 purge',
      };
    }
    if (previewMkt === 'GLOBAL') {
      return {
        label1: 'India opening cue (08:15 IST)',
        val: 'Strong Gap-Up',
        valSub: 'Score +42.7/100 · Auto 08:15 IST & WhatsApp',
        label2: 'Indicative Nifty 50 gap',
        pnl: '+0.62% (~+160 pts)',
        pnlSub: '23 global feeds · 8 NSE sectors · WhatsApp ready',
      };
    }
    if (previewMkt === 'USIDX') {
      return {
        label1: 'Nasdaq 100 (NDX)',
        val: '21,642.40',
        valSub: '101 Nasdaq 100 · 518 US tracked',
        label2: 'Market breadth & regime',
        pnl: '52.5% > 20 DMA',
        pnlSub: '49 indicators · 41-factor screen',
      };
    }
    if (previewMkt === 'NIFTY') {
      return {
        label1: 'Nifty 50 index',
        val: '25,728.55',
        valSub: 'P/E 21.0x · 50 / 100 / 500 tracked',
        label2: 'Market breadth & regime',
        pnl: 'Healthy Uptrend · 67/100',
        pnlSub: '74% > 50 DMA · 68% > 200 DMA',
      };
    }
    if (previewMkt === 'US') {
      return {
        label1: 'Current value',
        val: previewUsd ? '$2,366.55' : '₹2.18L',
        valSub: previewUsd ? '₹2,18,433 · 7 stocks · 08:00 IST FX' : '$2,366.55 · 7 stocks · 08:00 IST FX',
        label2: 'Net unrealized P&L',
        pnl: previewUsd ? '+$170.01' : '+₹15,692',
        pnlSub: '+7.7% overall · 1 USD = ₹92.30',
      };
    }
    if (previewMkt === 'IN') {
      return { label1: 'Current value', val: '₹40.18L', valSub: 'NSE / BSE · 102 stocks · 2-dec LTP', label2: 'Net unrealized P&L', pnl: '+₹13.92L', pnlSub: '+53.0% overall' };
    }
    return { label1: 'Current value', val: '₹42.36L', valSub: 'India 94.8% · US 5.2% · 2-dec LTP', label2: 'Net unrealized P&L', pnl: '+₹14.08L', pnlSub: '+49.8% overall' };
  }, [previewMkt, previewUsd]);

  return (
    <div className="lp-preview-stage">
      <div className="lp-preview" role="region" aria-label="Interactive Meridian workbench preview">
        <div className="lp-preview-chrome">
          <div className="lp-preview-dots" aria-hidden="true"><span /><span /><span /></div>
          <div className="lp-preview-tabs" role="tablist" aria-label="Preview market">
            {PREVIEW_TABS.map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={previewMkt === k}
                className={`lp-ptab ${previewMkt === k ? 'active' : ''}`}
                onClick={() => setPreviewMkt(k)}
              >
                {lbl}
              </button>
            ))}
          </div>
          {previewMkt !== 'IN' && !isNiftyPreview && !isOptChainPreview && !isGlobalPreview && !isIntradayPreview && !isPostDayPreview && !isIpoPreview && (
            <div className="segmented lp-preview-toggle" role="group" aria-label="Preview US currency">
              <button type="button" aria-pressed={previewUsd} className={`seg-btn ${previewUsd ? 'active' : ''}`} onClick={() => setPreviewUsd(true)}>US: $</button>
              <button type="button" aria-pressed={!previewUsd} className={`seg-btn ${!previewUsd ? 'active' : ''}`} onClick={() => setPreviewUsd(false)}>US: ₹</button>
            </div>
          )}
        </div>

        <div className="lp-preview-top">
          <div className="lp-preview-kpis num">
            <div>
              <span>{kpi.label1}</span>
              <strong>{kpi.val}</strong>
              <small className="muted">{kpi.valSub}</small>
            </div>
            <div>
              <span>{kpi.label2}</span>
              <strong className="pos">{kpi.pnl}</strong>
              <small className="pos">{kpi.pnlSub}</small>
            </div>
          </div>
          <svg className="lp-preview-spark" viewBox="0 0 180 56" fill="none" aria-hidden="true">
            <defs>
              <linearGradient id="sparkFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#0F766E" stopOpacity="0.22" />
                <stop offset="100%" stopColor="#0F766E" stopOpacity="0" />
              </linearGradient>
            </defs>
            <path d="M2 46 L22 41 L42 44 L62 34 L82 36 L102 25 L122 27 L142 16 L160 18 L178 8 L178 54 L2 54 Z" fill="url(#sparkFill)" />
            <path d="M2 46 L22 41 L42 44 L62 34 L82 36 L102 25 L122 27 L142 16 L160 18 L178 8" stroke="#0F766E" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
            <circle cx="178" cy="8" r="3.2" fill="#0F766E" />
          </svg>
        </div>

        <div className="lp-preview-table-wrap">
          {isOptChainPreview ? (
            <table className="lp-preview-table">
              <thead>
                <tr><th>Strike</th><th className="r">Call OI · LTP</th><th className="r">Put LTP · OI</th><th>Derived Cue</th></tr>
              </thead>
              <tbody>
                {PREVIEW_OPTION_CHAIN_ROWS.map((row) => (
                  <tr key={row.strike}>
                    <td>
                      <div className="lp-prev-sym">
                        <strong>{row.strike}</strong>
                        <span className="mkt-tag mkt-tag-in">{row.tag}</span>
                      </div>
                    </td>
                    <td className="r num" style={{ fontSize: '0.70rem', whiteSpace: 'nowrap' }}>{row.callOi}</td>
                    <td className="r num" style={{ fontSize: '0.70rem', whiteSpace: 'nowrap' }}>{row.putOi}</td>
                    <td><span className={`sig-pill ${row.cls}`}>{row.gex}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : isPostDayPreview ? (
            <table className="lp-preview-table">
              <thead>
                <tr><th>Session Driver</th><th className="r">Why / Evidence</th><th className="r">Net P&amp;L</th><th>Verdict</th></tr>
              </thead>
              <tbody>
                {PREVIEW_POST_DAY_ROWS.map((row) => (
                  <tr key={row.driver}>
                    <td>
                      <div className="lp-prev-sym">
                        <strong>{row.driver}</strong>
                        <span className="mkt-tag mkt-tag-in">{row.tag}</span>
                      </div>
                    </td>
                    <td className="r muted num" style={{ fontSize: '0.68rem', whiteSpace: 'nowrap' }}>{row.stat}</td>
                    <td className={`r num ${row.pos ? 'pos' : 'neg'}`} style={{ fontSize: '0.72rem', whiteSpace: 'nowrap' }}>{row.net}</td>
                    <td><span className={`sig-pill ${row.cls}`}>{row.verdict}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : isIpoPreview ? (
            <table className="lp-preview-table">
              <thead>
                <tr><th>India IPO</th><th className="r">Price Band</th><th className="r">Video Outlook</th><th>Verdict</th></tr>
              </thead>
              <tbody>
                {PREVIEW_IPO_VIDEO_ROWS.map((row) => (
                  <tr key={row.name}>
                    <td>
                      <div className="lp-prev-sym">
                        <strong>{row.name}</strong>
                        <span className="mkt-tag mkt-tag-in">{row.tag}</span>
                      </div>
                    </td>
                    <td className="r num" style={{ fontSize: '0.72rem', whiteSpace: 'nowrap' }}>{row.band}</td>
                    <td className="r muted num" style={{ fontSize: '0.68rem', whiteSpace: 'nowrap' }}>{row.gain}</td>
                    <td><span className={`sig-pill ${row.cls}`}>{row.verdict}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : isIntradayPreview ? (
            <table className="lp-preview-table">
              <thead>
                <tr><th>Nifty 50</th><th className="r">Strategy / IST</th><th className="r">Entry / Net P&amp;L</th><th>Status</th></tr>
              </thead>
              <tbody>
                {PREVIEW_INTRADAY_ROWS.map((row) => (
                  <tr key={row.sym}>
                    <td>
                      <div className="lp-prev-sym">
                        <strong>{row.sym}</strong>
                        <span className="mkt-tag mkt-tag-in">5m</span>
                      </div>
                    </td>
                    <td className="r num">
                      <div style={{ fontSize: '0.72rem' }}>{row.strat}</div>
                      <div className="muted" style={{ fontSize: '0.64rem', whiteSpace: 'nowrap' }}>{row.time}</div>
                    </td>
                    <td className="r num">
                      <div>{row.entry}</div>
                      <div className={row.pos ? 'pos' : 'neg'} style={{ fontSize: '0.64rem', whiteSpace: 'nowrap' }}>
                        {row.netPnl}
                      </div>
                    </td>
                    <td><span className={`sig-pill ${row.cls}`}>{row.sig}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : isGlobalPreview ? (
            <table className="lp-preview-table">
              <thead>
                <tr><th>Global cue</th><th className="r">Latest / 1D</th><th className="r">Polarity</th><th>India impact</th></tr>
              </thead>
              <tbody>
                {PREVIEW_GLOBAL_CUES_ROWS.map((row) => (
                  <tr key={row.name}>
                    <td>
                      <div className="lp-prev-sym">
                        <strong>{row.name}</strong>
                        <span className="mkt-tag mkt-tag-us">{row.tag}</span>
                      </div>
                    </td>
                    <td className="r num">
                      <div>{row.price}</div>
                      <div className={row.movePos ? 'pos' : 'neg'} style={{ fontSize: '0.64rem', whiteSpace: 'nowrap' }}>
                        {row.move}
                      </div>
                    </td>
                    <td className="r muted" style={{ fontSize: '0.72rem' }}>{row.polarity}</td>
                    <td><span className={`sig-pill ${row.cls}`}>{row.impact}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : isNiftyPreview || isUsIdxPreview ? (
            <table className="lp-preview-table">
              <thead>
                <tr><th>Stock</th><th className="r">LTP / Day</th><th className="r">P/E · RSI</th><th>Signal</th></tr>
              </thead>
              <tbody>
                {(isUsIdxPreview ? PREVIEW_US_INDEX_ROWS : PREVIEW_NIFTY_ROWS).map((row) => (
                  <tr key={row.sym}>
                    <td>
                      <div className="lp-prev-sym">
                        <strong>{row.sym}</strong>
                        <span className={`mkt-tag ${isUsIdxPreview ? 'mkt-tag-us' : 'mkt-tag-in'}`}>{row.indexTag}</span>
                      </div>
                    </td>
                    <td className="r num">
                      <div>{isUsIdxPreview ? (previewUsd ? row.ltpUsd : row.ltpInr) : row.ltp}</div>
                      <div className={row.dayPos ? 'pos' : 'neg'} style={{ fontSize: '0.64rem', whiteSpace: 'nowrap' }}>
                        {row.dayPct}
                      </div>
                    </td>
                    <td className="r num">
                      {row.pe} <small className="muted">· RSI {row.rsi}</small>
                    </td>
                    <td><span className={`sig-pill ${row.cls}`}>{row.sig}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <table className="lp-preview-table">
              <thead>
                <tr><th>Stock</th><th className="r">LTP</th><th className="r">P&amp;L</th><th>Signal</th></tr>
              </thead>
              <tbody>
                {visibleRows.map((row) => (
                  <tr key={row.sym}>
                    <td>
                      <div className="sym-row-inline">
                        <span className="broker-icon-chip" style={{ width: 16, height: 16 }}>
                          <img src={row.broker} alt={row.brokerName} className="broker-icon-img" />
                        </span>
                        <div className="lp-prev-sym">
                          <strong>{row.sym}</strong>
                          <span className={`mkt-tag ${row.market === 'US' ? 'mkt-tag-us' : 'mkt-tag-in'}`}>{row.exch}</span>
                        </div>
                      </div>
                    </td>
                    <td className="r num">
                      <div>{row.market === 'US' && previewUsd ? row.ltpUsd : row.ltpInr}</div>
                      <div className={row.dayPos ? 'pos' : 'neg'} style={{ fontSize: '0.64rem', whiteSpace: 'nowrap' }}>
                        {row.market === 'US' && previewUsd ? row.dayUsd : row.dayInr} ({row.dayPct})
                      </div>
                    </td>
                    <td className={`r num ${row.pos ? 'pos' : 'neg'}`}>
                      {row.market === 'US' && previewUsd ? row.pnlUsd : row.pnlInr} <small>({row.pct})</small>
                    </td>
                    <td><span className={`sig-pill ${row.cls}`}>{row.sig}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        <div className="lp-preview-foot muted" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
          <span>Interactive sample · Nifty/BNF Option Chain, Kite WS, 10-Strat 5m Desk, Post-Day Forensics &amp; Guidebook (?)</span>
          <span style={{ display: 'inline-flex', flexWrap: 'wrap', gap: 5, alignItems: 'center' }}>
            <span className="mkt-pill mkt-open" style={{ padding: '1px 6px', fontSize: '0.64rem' }}>7/7 Audit</span>
            <span className="mkt-pill mkt-closed" style={{ padding: '1px 6px', fontSize: '0.64rem' }}>1 USD = ₹92.30</span>
            <span className="mkt-pill mkt-closed" style={{ padding: '1px 6px', fontSize: '0.64rem' }}><span className="mkt-dot" />IN</span>
            <span className="mkt-pill mkt-open" style={{ padding: '1px 6px', fontSize: '0.64rem' }}><span className="mkt-dot" />US</span>
          </span>
        </div>
      </div>
    </div>
  );
}
