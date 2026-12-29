import React from 'react';
import { ArrowRight, Link2, ShieldCheck } from 'lucide-react';
import { prefetchTab } from '../utils/tabPreloader';

const QUICK_LAUNCH_GROUPS = [
  {
    label: 'Portfolio & Live Operations',
    items: [
      ['holdings', null, 'All Holdings'],
      ['brief', null, 'Daily Brief (IN & US)'],
      ['watchlist', null, 'Watchlist & Checklists'],
      ['queue', null, 'Action Queue & Kite Baskets'],
      ['alerts', null, 'Alerts & Trailing Stops'],
    ],
    actions: [
      { key: 'brokers', label: 'Brokers, Kite Connect & Auto 09:00 WS', kind: 'brokers' },
      { key: 'sources', label: 'Data Sources & 7-Gate Audit', kind: 'sources' },
    ],
  },
  {
    label: 'Markets, Intraday & Scanners',
    items: [
      ['globalcues', null, 'Global Cues (08:15 IST + WhatsApp)'],
      ['intraday', null, 'Intraday 5m Desk & Post-Day Forensics (10 Net+ Strategies · MIS Tax · 15:20 Settle)'],
      ['optionchain', null, 'Nifty & BankNifty Option Chain & Deep Analysis (Greeks · Max Pain · GEX · IV Skew)'],
      ['indices', 'india', 'Nifty 50 / 100 / 500'],
      ['indices', 'us', 'Nasdaq 100 & S&P 500'],
      ['indices', 'breadth', 'Market Breadth & Regime'],
      ['indices', 'screener', '41-Factor Screener'],
      ['indices', 'scanner', 'Nifty 500 Pattern Scanner'],
      ['indices', 'rotation', 'Sector Rotation (RRG)'],
      ['indices', 'backtest', '1Y Strategy Backtester'],
      ['ipos', null, 'IPO Calendar & YouTube Video Analysis (08:20 IST Scan)'],
      ['actions', null, 'Corporate Actions'],
      ['earnings', null, 'Earnings Log'],
      ['holidays', null, 'Market Holidays & Hours'],
    ],
  },
  {
    label: 'Research, Valuation & Quant Labs',
    items: [
      ['fundamentals', null, 'Fundamentals & 49 Indicators'],
      ['technicals', null, 'Technicals & 16 Patterns'],
      ['compare', null, 'Compare, RS & DCF'],
      ['losers', null, 'Loss Analyzer'],
      ['sectors', null, 'Sector Peers'],
      ['analytics', 'xray', 'Portfolio vs Nifty X-Ray'],
      ['analytics', 'risk', 'VaR / CVaR & Crisis Stress'],
      ['analytics', 'performance', 'Monthly Returns Matrix'],
      ['analytics', 'rebalance', 'Target Rebalancer'],
      ['intelligence', 'factors', '5-Factor & Brinson'],
      ['intelligence', 'whatif', 'What-If Shocks'],
      ['intelligence', 'trades', 'Tradebook FIFO'],
      ['intelligence', 'behavior', 'Edge & Behavior'],
      ['intelligence', 'paper', 'Signal Paper Lab'],
      ['intelligence', 'hedge', 'Options & Beta Hedge'],
      ['intelligence', 'xirr', 'True XIRR & Style Box'],
      ['pulse', 'health', 'Market Pulse, News & Insider Deals'],
    ],
  },
  {
    label: 'Wealth, Tax, Automation & Learn',
    items: [
      ['networth', null, 'Net Worth, AMFI MF, CAS & Overlap'],
      ['tax', 'tax', 'LTCG ₹1.25L Harvester'],
      ['tax', 'itr', 'ITR 112A & Schedule FA'],
      ['tax', 'dividends', 'Dividends & FX Attribution'],
      ['wealth', 'goals', 'Goals, SIPs & Household'],
      ['wealth', 'montecarlo', 'Monte Carlo & FIRE'],
      ['learn', null, 'Market Academy (30 Lessons)'],
      ['profile', null, 'Scoring, IST Scheduler (08:00–09:00) & Backup'],
    ],
  },
];

export default function OverviewQuickLaunch({ onGoTab, onOpenBrokers, onOpenDataSources }) {
  if (!onGoTab) return null;
  return (
    <section className="sheet">
      <div className="sheet-head" style={{ paddingBottom: 10 }}>
        <div>
          <h2 className="sheet-title">Quick launch: All Meridian workspaces</h2>
          <p className="sheet-desc">
            Jump straight into any live feed, intraday strategy, scanner, valuation, risk, tax, or wealth tool · Hover any ticker for business profiles · Press <strong>⌘K</strong> to search, <strong>⌘J</strong> to ask Meridian, or <strong>?</strong> for a step-by-step Guidebook on any page.
          </p>
        </div>
      </div>
      <div className="sheet-body" style={{ display: 'flex', flexDirection: 'column', gap: 10, paddingTop: 4 }}>
        {QUICK_LAUNCH_GROUPS.map((grp) => (
          <div key={grp.label} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div className="muted" style={{ fontSize: '0.7rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
              {grp.label}
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {grp.items.map(([tabId, subTab, label]) => (
                <button
                  key={`${tabId}:${subTab || 'root'}`}
                  type="button"
                  className="btn"
                  style={{ fontSize: 'var(--text-xs)', padding: '5px 10px', whiteSpace: 'normal', textAlign: 'left', maxWidth: '100%' }}
                  onMouseEnter={() => prefetchTab(tabId)}
                  onFocus={() => prefetchTab(tabId)}
                  onClick={() => onGoTab(tabId, subTab)}
                >
                  {label} <ArrowRight size={12} />
                </button>
              ))}
              {(grp.actions || []).map((act) => {
                const handler = act.kind === 'brokers' ? onOpenBrokers : onOpenDataSources;
                if (!handler) return null;
                const Icon = act.kind === 'brokers' ? Link2 : ShieldCheck;
                return (
                  <button
                    key={act.key}
                    type="button"
                    className="btn"
                    style={{ fontSize: 'var(--text-xs)', padding: '5px 10px', whiteSpace: 'normal', textAlign: 'left', maxWidth: '100%' }}
                    onClick={handler}
                  >
                    <Icon size={12} /> {act.label}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
