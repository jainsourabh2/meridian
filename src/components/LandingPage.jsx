import React from 'react';
import '../styles/landing.css';
import '../styles/landing-sections.css';
import {
  Activity,
  ArrowRight,
  Check,
  Cpu,
  FileSpreadsheet,
  Layers,
  MessageSquare,
  Receipt,
  Share2,
  Target,
} from 'lucide-react';
import BrandMark from './BrandMark';
import GuidebookTrigger from './GuidebookTrigger';
import LandingHeroPreview from './LandingHeroPreview';
import LandingLowerSections, { LandingFooter } from './LandingLowerSections';
import {
  BROKERS,
  FEATURE_GROUPS,
  HERO_STATS,
} from '../data/landingData';

const GROUP_ICONS = {
  layers: Layers,
  activity: Activity,
  cpu: Cpu,
  receipt: Receipt,
  target: Target,
  share: Share2,
};

export default function LandingPage({ authenticated, onOpenAuth, onGoWorkbench }) {
  const primaryCta = (label, authLabel, lg = false) => (
    <button
      type="button"
      className={`lp-btn-accent${lg ? ' lp-btn-lg' : ''}`}
      onClick={authenticated ? onGoWorkbench : () => onOpenAuth()}
    >
      {authenticated ? authLabel : label} <ArrowRight size={lg ? 16 : 14} />
    </button>
  );

  return (
    <div className="lp">
      {/* Sticky dark header */}
      <header className="lp-header">
        <div className="lp-container lp-header-inner">
          <a href="#top" className="lp-brand-link" aria-label="Meridian home">
            <BrandMark size={24} light />
          </a>
          <nav className="lp-nav" aria-label="Landing sections">
            <a href="#capabilities">Capabilities</a>
            <a href="#why-meridian">Why Meridian</a>
            <a href="#brokers">Brokers</a>
            <a href="#how-it-works">How it works</a>
          </nav>
          <div className="lp-header-actions">
            <GuidebookTrigger
              tab="landing"
              className="lp-btn-ghost-dark"
              title="Guidebook: How to use Meridian and key benefits"
              ariaLabel="Open Meridian Guidebook"
            />
            {primaryCta('Log in', 'Open workbench')}
          </div>
        </div>
      </header>

      <main>
      {/* Hero */}
      <section className="lp-hero" id="top">
        <div className="lp-hero-bg" aria-hidden="true" />
        <div className="lp-container lp-hero-grid">
          <div className="lp-hero-copy">
            <h1 className="lp-h1">
              One portfolio workbench for{' '}
              <span className="lp-h1-accent">India and US</span> equities.
            </h1>
            <p className="lp-lead">
              Unify 8 brokers (with official <strong>Zerodha Kite Connect API</strong> &amp;
              auto-enabled <strong>09:00 IST pre-market WebSocket live ticks</strong>), AMFI mutual
              funds, and FDs in one fast, private workspace with exact{' '}
              <strong>2-decimal stock prices</strong> and automatic{' '}
              <strong>08:00 IST USD/INR FX</strong> revaluation. Every metric is backed by a single
              verified data store, in-portal <strong>Data Sources</strong> provenance, and a live{' '}
              <strong>7-Gate Integrity Audit</strong> with daily India (19:30 IST) &amp; US (06:30
              IST) EOD sync. Start each morning with an automatic{' '}
              <strong>08:15 IST Global Cues</strong> brief on <strong>WhatsApp</strong> and a daily{' '}
              <strong>08:20 IST YouTube IPO Video Scanner</strong> (Vibhor Varshney verdicts,
              listing-day plans &amp; red flags), trade zoomable{' '}
              <strong>Nifty 50 5-minute candlesticks</strong> across 15 days and{' '}
              <strong>10 walk-forward &amp; forensic-optimized strategies</strong> with a clean{' '}
              <strong>08:30 IST morning reset</strong>, a live-tick Trade Book featuring
              Target/SL/Trail &amp; <strong>15:20 IST auto-settlement</strong> plus{' '}
              <strong>Zerodha MIS Brokerage &amp; Tax hover breakdowns</strong> and Final Net
              P&amp;L, and a full <strong>Post-Day Intraday Forensic Analysis</strong> debrief
              explaining what worked, what failed, and why (with Session Grade, tape regime,
              MFE/MAE, 10-strategy same-day scoreboard, 15D historical replay &amp; Markdown
              export). Decode live derivatives positioning with the{' '}
              <strong>Nifty 50 &amp; BankNifty Option Chain</strong> (official Kite NFO quotes,
              Black-Scholes Greeks, 25-Delta IV skew, ATM Straddle 1σ expected move, Call/Put OI
              walls, Max Pain, Dealer Net GEX, interactive SVG charts &amp; spot-derived playbooks).
              Research 1,050+ India &amp; US stocks with 49 customizable indicators, DCF valuation,
              5-Factor &amp; Brinson attribution, VaR stress replays, LTCG ₹1.25L &amp; ITR 112A /
              Schedule FA packs, Signal Paper Trading, Monte Carlo FIRE, and Options hedging. Press{' '}
              <strong>⌘K</strong> to jump anywhere, <strong>⌘J</strong> to ask in plain English, or{' '}
              <strong>?</strong> for a step-by-step Guidebook on every page.
            </p>
            <div className="lp-hero-cta">
              {primaryCta('Log in to Meridian', 'Open your workbench', true)}
              <a href="#capabilities" className="lp-btn-ghost-dark lp-btn-lg">
                Explore capabilities
              </a>
            </div>
            <p className="lp-trust">
              Google, GitHub, or LinkedIn sign-in · Private on-device storage · Read-only sync, never places orders
            </p>
          </div>

          <LandingHeroPreview />
        </div>

        <div className="lp-container">
          <div className="lp-stats-strip">
            {HERO_STATS.map(([num, label]) => (
              <div key={label} className="lp-stat-item">
                <strong className="num">{num}</strong>
                <span>{label}</span>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Brokers strip */}
      <section className="lp-brokers" id="brokers">
        <div className="lp-container">
          <p className="lp-brokers-label">Connect directly or import CSV statements from</p>
          <div className="lp-broker-grid">
            {BROKERS.map((b) => (
              <div key={b.name} className="lp-broker-card">
                {b.logo ? (
                  <span className="broker-logo-wrap" style={{ width: 26, height: 26 }}>
                    <img src={b.logo} alt="" className="broker-logo-img" loading="lazy" />
                  </span>
                ) : (
                  <span className="broker-logo-wrap broker-logo-csv" style={{ width: 26, height: 26 }}>
                    <FileSpreadsheet size={14} />
                  </span>
                )}
                <div>
                  <div className="lp-broker-name">{b.name}</div>
                  <div className="lp-broker-mode">{b.mode}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Spotlight Bento + Compact Full Feature Directory */}
      <section className="lp-section" id="capabilities">
        <div className="lp-container">
          <div className="lp-section-head">
            <h2 className="lp-h2">Built for the decisions after you buy</h2>
            <p className="lp-section-desc">
              Broker apps are built to place orders. Meridian brings sizing, research, charts,
              taxes, goals, and downside protection across your whole book into one view.
            </p>
          </div>

          {/* 4 flagship visual cards (2 compact rows: 7+5, 5+7) */}
          <div className="bento">
            <article className="bento-card bento-7">
              <div className="bento-copy">
                <h3>India &amp; US unified: Kite Live WebSocket, Treemaps, Cash &amp; Tax</h3>
                <p>
                  Connect official <strong>Zerodha Kite Connect</strong> (live WebSocket ticks,
                  direct holdings sync &amp; split-adjusted 1D/5m feeds) or CSVs across 8 brokers
                  with daily <strong>08:00 IST USD/INR</strong> FX auto-revaluation and instant
                  currency flip. Explore proportional Portfolio &amp; Index Treemap heatmaps, deploy
                  fresh cash with cap-aware whole-share allocation, sync AMFI mutual funds &amp; FD
                  ladders, harvest ₹1.25L LTCG, and export India ITR 112A &amp; US Schedule FA packs.
                </p>
              </div>
              <div className="bento-visual">
                <div className="bv-alloc-bar" aria-hidden="true">
                  <div className="bv-alloc-in" style={{ width: '94.8%' }} />
                  <div className="bv-alloc-us" style={{ width: '5.2%' }} />
                </div>
                <div className="bv-alloc-pair">
                  <div className="bv-mini-box">
                    <span className="bv-dot bv-dot-in" />
                    <div><small>India · Kite WS &amp; Treemap</small><strong className="num">₹40.18L · 94.8%</strong></div>
                  </div>
                  <div className="bv-mini-box">
                    <span className="bv-dot bv-dot-us" />
                    <div><small>US equities · LTCG &amp; FX</small><strong className="num">$2,366 · 5.2%</strong></div>
                  </div>
                </div>
              </div>
            </article>

            <article className="bento-card bento-5 bento-dark">
              <div className="bento-copy">
                <h3>7-Gate Verified Indicators, Custom Scoring &amp; DCF Valuation</h3>
                <p>
                  Every ratio and technical level is audited by a live{' '}
                  <strong>7-Gate Integrity Audit</strong> with bad-data quarantine and visible
                  source provenance across Portfolio, Indices, Compare &amp; Drawer. Tune 6-pillar
                  scoring weights across 1,050+ stocks, run DCF &amp; Reverse-DCF with 5x5 grids,
                  customize 49 indicators, hover company profiles, and run 41-factor screens.
                </p>
              </div>
              <div className="bv-score-box">
                <div className="bv-score-head">
                  <div className="sym-row-inline">
                    <strong style={{ color: '#fff' }}>AVGO</strong>
                    <span className="sig-pill sig-strong-buy">Strong Buy</span>
                  </div>
                  <span className="bv-score-num num">81<small>/100</small></span>
                </div>
                <div className="bv-score-row">
                  <span>Fundamentals</span>
                  <div className="bv-track"><div style={{ width: '73%', background: '#60A5FA' }} /></div>
                  <span className="num">44/60</span>
                </div>
                <div className="bv-score-row">
                  <span>Technicals</span>
                  <div className="bv-track"><div style={{ width: '92%', background: '#2DD4BF' }} /></div>
                  <span className="num">37/40</span>
                </div>
                <div className="num" style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '4px 8px', fontSize: '0.68rem', color: '#94A3B8', paddingTop: 4, borderTop: '1px solid rgba(255,255,255,0.08)' }}>
                  <span>DCF Fair: <strong style={{ color: '#2DD4BF' }}>$425 (+9.4%)</strong></span>
                  <span>Audit: <strong style={{ color: '#2DD4BF' }}>7/7 Gates · 0 Drift</strong></span>
                </div>
              </div>
            </article>

            <article className="bento-card bento-5 bento-dark">
              <div className="bento-copy">
                <div className="bento-title-row">
                  <MessageSquare size={17} className="bento-ico" style={{ color: '#2DD4BF' }} />
                  <h3>08:15 Global Cues, 08:20 IPO Video Scan &amp; Ask Meridian</h3>
                </div>
                <p>
                  Get an automatic <strong>08:15 IST</strong> India market opening outlook from 23
                  global benchmarks delivered to <strong>WhatsApp</strong>, plus a daily{' '}
                  <strong>08:20 IST YouTube IPO Video Scanner</strong> that matches Vibhor Varshney
                  reviews against listed IPOs with verdicts, expected listing gains, listing-day
                  strategies, and red flags. Review India &amp; US Post-Close Summaries, run VaR
                  crisis stress replays, decompose 5-Factor &amp; Brinson alpha, and ask anything
                  via <strong>⌘K / ⌘J</strong>.
                </p>
              </div>
              <div className="bv-score-box" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ alignSelf: 'flex-end', background: 'rgba(45, 212, 191, 0.16)', border: '1px solid rgba(45, 212, 191, 0.32)', color: '#F8FAFC', borderRadius: 8, padding: '5px 10px', fontSize: '0.74rem' }}>
                  Nifty 50 stocks with ROE &gt; 20 and P/E &lt; 30?
                </div>
                <div style={{ background: 'rgba(255, 255, 255, 0.06)', border: '1px solid rgba(255, 255, 255, 0.1)', color: '#E2E8F0', borderRadius: 8, padding: '7px 10px', fontSize: '0.74rem', display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '2px 8px' }}>
                    <span><strong style={{ color: '#fff' }}>TCS</strong> · ROE 51% · P/E 27x</span>
                    <span className="num" style={{ color: '#2DD4BF' }}>Strong Buy · 74/100</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '2px 8px' }}>
                    <span><strong style={{ color: '#fff' }}>ITC</strong> · ROE 28% · P/E 25x</span>
                    <span className="num" style={{ color: '#60A5FA' }}>Strong Buy · 81/100</span>
                  </div>
                </div>
              </div>
            </article>

            <article className="bento-card bento-7">
              <div className="bento-copy">
                <h3>Nifty &amp; BankNifty Option Chain, Intraday 5m Desk &amp; Post-Day Forensics</h3>
                <p>
                  Analyze the live <strong>Nifty 50 &amp; BankNifty Option Chain</strong> straight
                  from official <strong>Kite NFO</strong> quotes across all active weekly &amp;
                  monthly expiries, complete with Black-Scholes IV &amp; Greeks (Delta, Gamma,
                  Theta, Vega), ATM Straddle 1σ expected move from current spot, Futures Basis
                  &amp; carry, Call/Put OI walls, Max Pain curve, Dealer Net GEX &amp; Gamma Flip,
                  25-Delta IV skew, interactive SVG charts, clickable Strike Inspector, 6
                  spot-derived institutional insights, and 3 read-only scenario playbooks. Alongside
                  it, trade zoomable 5-minute Nifty 50 candlesticks (15D history, clean{' '}
                  <strong>08:30 IST morning reset</strong>, auto <strong>09:00 IST Kite WS</strong>{' '}
                  ticks) across <strong>10 walk-forward &amp; forensic-optimized strategies</strong>{' '}
                  (Alpha Consensus, Trend Sniper, Opening Gap-Fill, TTM Squeeze, SuperTrend 15m
                  HTF, VWAP Reclaim, CPR Breakout, ORB Failure Trap, MACD + VWAP, and Bollinger +
                  VWAP-SD) with live Trade Book settlement (Target, SL, Trail &amp;{' '}
                  <strong>15:20 IST</strong>), <strong>Zerodha MIS Brokerage &amp; Tax hover breakdowns</strong>, and full{' '}
                  <strong>Post-Day Intraday Forensic Analysis</strong> (Session Grade, tape regime,
                  MFE/MAE, What Worked vs Failed &amp; Why &amp; Markdown export). Plus Signal Paper
                  Trading, 16 chart patterns, Rebased-100 RS, RRG rotation, 1Y backtests, and
                  1,000-path Monte Carlo FIRE.
                </p>
              </div>
              <div className="bv-chart-box">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6, marginBottom: 4 }}>
                  <span className="pat-pill pat-bull" style={{ fontSize: '0.66rem' }}>Nifty/BNF Option Chain · 5m Kite WS · Post-Day Forensics</span>
                  <span className="muted num" style={{ fontSize: '0.66rem' }}>Greeks &amp; Dealer GEX · 15:20 Auto-Settle · MIS Tax Hover</span>
                </div>
                <svg viewBox="0 0 380 92" fill="none" className="bv-chart-svg" aria-hidden="true">
                  <rect x="26" y="30" width="282" height="20" fill="#7C3AED" opacity="0.08" />
                  <line x1="26" y1="30" x2="308" y2="30" stroke="#7C3AED" strokeWidth="0.9" strokeDasharray="3 3" opacity="0.7" />
                  <line x1="26" y1="50" x2="308" y2="50" stroke="#7C3AED" strokeWidth="1" strokeDasharray="3 3" opacity="0.85" />
                  <line x1="26" y1="16" x2="308" y2="16" stroke="var(--profit)" strokeWidth="1" strokeDasharray="4 3" />
                  <text x="311" y="19" fill="var(--profit)" fontSize="8" fontWeight="600">R1 ₹1,452.00</text>
                  <line x1="26" y1="62" x2="308" y2="62" stroke="var(--warn)" strokeWidth="1" strokeDasharray="4 3" />
                  <text x="311" y="65" fill="var(--warn)" fontSize="8" fontWeight="600">S1 ₹1,412.00</text>
                  <line x1="26" y1="78" x2="308" y2="78" stroke="var(--loss)" strokeWidth="1.3" />
                  <text x="311" y="81" fill="var(--loss)" fontSize="8" fontWeight="600">SL ₹1,398.00</text>
                  <path d="M26 52 L308 32" stroke="#F59E0B" strokeWidth="1.1" strokeDasharray="5 3" opacity="0.75" />
                  <path d="M96 34 L120 52 L168 26 L216 48 L288 18" stroke="#0D9488" strokeWidth="1.5" strokeDasharray="4 3" opacity="0.85" />
                  {[
                    [48, 48, 38, 56, 40, true], [72, 40, 30, 44, 32, true], [96, 32, 28, 46, 42, false],
                    [120, 42, 36, 54, 50, false], [144, 50, 38, 52, 40, true], [168, 40, 24, 42, 26, true],
                    [192, 26, 20, 34, 30, false], [216, 30, 26, 48, 44, false], [240, 44, 34, 50, 36, true],
                    [264, 36, 22, 38, 24, true], [288, 24, 14, 30, 18, true],
                  ].map(([x, o, h, l, c, bull]) => (
                    <g key={x}>
                      <line x1={x} y1={h} x2={x} y2={l} stroke={bull ? '#15803D' : '#B91C1C'} strokeWidth="1.2" />
                      <rect x={x - 5} y={Math.min(o, c)} width="10" height={Math.max(2, Math.abs(c - o))} rx="1" fill={bull ? '#15803D' : '#B91C1C'} />
                    </g>
                  ))}
                </svg>
              </div>
            </article>
          </div>

          {/* Complete 3x2 feature directory — every feature visible at a glance */}
          <div className="feat-dir">
            <div className="feat-dir-head">
              <h3>Everything included in Meridian</h3>
              <span className="muted" style={{ fontSize: 'var(--text-xs)' }}>
                100+ capabilities · Nifty/BNF Option Chain &amp; Dealer GEX · Auto 09:00 Kite WS · 7-Gate Audit · 10 Net+ 5m Strategies &amp; Post-Day Forensics · 08:20 IPO Video Scan
              </span>
            </div>
            <div className="feat-dir-grid">
              {FEATURE_GROUPS.map((g) => {
                const Icon = GROUP_ICONS[g.icon] || Layers;
                return (
                  <div key={g.id} className="feat-dir-card">
                    <div className="feat-dir-title">
                      <Icon size={15} className="bento-ico" />
                      <h4>{g.title}</h4>
                    </div>
                    <ul className="feat-dir-list">
                      {g.items.map((item) => (
                        <li key={item}>
                          <Check size={12} className="feat-dir-check" aria-hidden="true" />
                          <span>{item}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      <LandingLowerSections renderPrimaryCta={primaryCta} />
      </main>
      <LandingFooter />
    </div>
  );
}
