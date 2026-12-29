import React from 'react';
import { Check, GraduationCap, Lock, Minus, Sparkles } from 'lucide-react';
import BrandMark from './BrandMark';
import { COMPARE_ROWS } from '../data/landingData';

function CellMark({ val }) {
  if (val === true) return <span className="cmp-yes" role="img" aria-label="Yes"><Check size={14} aria-hidden="true" /></span>;
  if (val === false) return <span className="cmp-no" role="img" aria-label="No"><Minus size={14} aria-hidden="true" /></span>;
  return <span className="cmp-partial">{val}</span>;
}

export default function LandingLowerSections({ renderPrimaryCta }) {
  return (
    <>
      {/* Why Meridian */}
      <section className="lp-section lp-section-alt" id="why-meridian">
        <div className="lp-container">
          <div className="lp-section-head">
            <h2 className="lp-h2">Why investors switch to Meridian</h2>
            <p className="lp-section-desc">
              Replace scattered broker tabs and manual spreadsheets with one transparent, read-only workflow.
            </p>
          </div>

          <div className="sheet lp-compare-sheet">
            <div className="table-wrap">
              <table className="lp-compare-table">
                <thead>
                  <tr>
                    <th>Capability</th>
                    <th className="c lp-cmp-col-highlight">Meridian</th>
                    <th className="c">Broker apps</th>
                    <th className="c">Spreadsheets</th>
                  </tr>
                </thead>
                <tbody>
                  {COMPARE_ROWS.map(([label, m, b, s]) => (
                    <tr key={label}>
                      <td><strong>{label}</strong></td>
                      <td className="c lp-cmp-col-highlight"><CellMark val={m} /></td>
                      <td className="c"><CellMark val={b} /></td>
                      <td className="c"><CellMark val={s} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="lp-pillars">
            <div className="lp-pillar">
              <span className="lp-cap-icon"><Lock size={17} /></span>
              <h3>Private, verified &amp; read-only</h3>
              <p>
                Isolated on-device storage, encrypted broker and alert credentials, one-click
                privacy blur, and passwordless sign-in. A built-in <strong>Data Sources</strong>{' '}
                drawer and live <strong>7-Gate Integrity Audit</strong> keep indicators synchronized
                across every view with bad-data quarantine protection, while Meridian stays strictly
                read-only and never places orders automatically.
              </p>
            </div>
            <div className="lp-pillar">
              <span className="lp-cap-icon"><Sparkles size={17} /></span>
              <h3>Official Kite Connect API or zero-fee CSV</h3>
              <p>
                Sign in with official <strong>Zerodha Kite Connect</strong> for direct holdings
                sync, automatic <strong>09:00 IST pre-market WebSocket live ticks</strong> (WS:
                Live), live <strong>Nifty 50 &amp; BankNifty NFO Option Chains</strong>, and
                official 1D/5m candles, or sync and import CSVs from all 8 brokers with no paid
                add-ons required.
              </p>
            </div>
            <div className="lp-pillar">
              <span className="lp-cap-icon"><GraduationCap size={17} /></span>
              <h3>Guided on every page</h3>
              <p>
                Press <strong>?</strong> on any screen for a step-by-step Guidebook covering how to
                use that tool and its benefits, hover any ticker for company profiles, and explore
                the 30-lesson Market Academy (46 glossary terms, quizzes, and live stock examples).
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* How it works + Closing CTA */}
      <section className="lp-section" id="how-it-works">
        <div className="lp-container">
          <div className="lp-section-head">
            <h2 className="lp-h2">Up and running in two minutes</h2>
          </div>
          <div className="lp-steps">
            <div className="lp-step">
              <span className="lp-step-badge num">01</span>
              <h3>Sign in &amp; personalize</h3>
              <p>
                Continue with Google, GitHub, or LinkedIn. A quick 4-step wizard sets your markets,
                currency, theme, accent color, and chart defaults in 30 seconds.
              </p>
            </div>
            <div className="lp-step">
              <span className="lp-step-badge num">02</span>
              <h3>Connect brokers &amp; live feeds</h3>
              <p>
                Connect official Zerodha Kite Connect (direct sync, opt-in WebSocket live ticks,
                and official 1D/5m feeds) or upload holdings CSVs from any of 8 supported brokers.
                Overlapping stocks merge automatically with weighted-average buy prices.
              </p>
            </div>
            <div className="lp-step">
              <span className="lp-step-badge num">03</span>
              <h3>Track options, intraday, debrief, verify &amp; learn</h3>
              <p>
                Start each morning with automatic <strong>08:00 IST USD/INR FX</strong> updates,{' '}
                <strong>08:15 IST Global Cues</strong> delivered to <strong>WhatsApp</strong>, a{' '}
                <strong>08:20 IST YouTube IPO Video Scan</strong> (Vibhor Varshney verdicts,
                expected listing gains &amp; listing-day plans), and a clean{' '}
                <strong>08:30 IST morning intraday reset</strong>. At <strong>09:00 IST</strong>,
                Meridian auto-enables Kite WebSocket streaming for zoomable{' '}
                <strong>Nifty 50 5-minute candles</strong> (15D history, 10 walk-forward &amp;
                forensic-optimized strategies, real-time Trade Book with Target/SL/Trail &amp;{' '}
                <strong>15:20 IST auto-settlement</strong>, and{' '}
                <strong>Zerodha MIS Brokerage &amp; Tax hover breakdowns</strong> with Final Net
                P&amp;L) alongside the live <strong>Nifty 50 &amp; BankNifty Option Chain</strong>{' '}
                (Black-Scholes Greeks, ATM Straddle 1σ expected move, Call/Put OI walls, Max Pain,
                Dealer Net GEX, 25-Delta IV skew, interactive SVG charts, and spot-derived scenario
                playbooks). After market close, review <strong>Post-Day Intraday Analysis</strong>{' '}
                to see your Session Grade, Nifty 50 tape regime, What Worked vs What Did Not Work
                &amp; Why, MFE/MAE, same-day 10-strategy attribution, and downloadable Markdown
                debriefs. Verify every 2-decimal price and ratio via the{' '}
                <strong>Data Sources &amp; 7-Gate Integrity Audit</strong> drawer, explore Treemap
                heatmaps and 49 indicators across 1,050+ India &amp; US stocks, run DCF valuation,
                5-Factor &amp; Brinson attribution, VaR stress replays, Deploy Fresh Cash,
                3-tranche pyramids, LTCG ₹1.25L harvesting, Signal Paper Trading, Monte Carlo FIRE,
                ITR 112A / Schedule FA packs, India/US Day-End Summaries, and built-in page
                Guidebooks (<strong>?</strong>).
              </p>
            </div>
          </div>
        </div>
      </section>

      <section className="lp-cta-wrap">
        <div className="lp-container">
          <div className="lp-cta-card">
            <div className="lp-cta-glow" aria-hidden="true" />
            <div style={{ position: 'relative' }}>
              <h2>See your entire portfolio in one calm view.</h2>
              <p>Connect your brokers anytime and keep full control over every trade.</p>
            </div>
            <div className="lp-cta-actions" style={{ position: 'relative' }}>
              {renderPrimaryCta('Log in', 'Open workbench', true)}
            </div>
          </div>
        </div>
      </section>
    </>
  );
}

export function LandingFooter() {
  return (
    <footer className="lp-footer">
      <div className="lp-container lp-footer-inner">
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
          <BrandMark size={20} light />
          <span style={{ fontSize: 'var(--text-xs)', color: '#94A3B8' }}>
            India &amp; US portfolio workbench
          </span>
        </div>
        <p style={{ margin: 0, fontSize: 'var(--text-xs)', color: '#94A3B8', maxWidth: '62ch' }}>
          For portfolio analytics and educational use only, not SEBI-registered investment advice.
        </p>
      </div>
    </footer>
  );
}
