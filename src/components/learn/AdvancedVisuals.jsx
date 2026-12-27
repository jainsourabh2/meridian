import React from 'react';
import { Frame } from './LearnVisualFrame';

export function renderAdvancedVisual(lessonId) {
  switch (lessonId) {
    case 'a-fib':
      return (
        <Frame
          title="Snapshot: Fibonacci retracement & 3-factor confluence (Golden Pocket)"
          caption="The 38.2%-61.8% golden pocket becomes high-probability when it lines up with horizontal support (S1) and SMA 50."
        >
          <svg viewBox="0 0 680 185" className="lv-svg">
            {/* Golden pocket */}
            <rect x={60} y={76} width={560} height={42} fill="var(--accent)" fillOpacity="0.14" />
            <text x={612} y={70} textAnchor="end" fontSize="9.5" fontWeight="700" fill="var(--accent)">Golden Pocket (38.2% - 61.8%)</text>
            {[
              { y: 26, l: '0% · ₹600' },
              { y: 76, l: '38.2% · ₹524' },
              { y: 97, l: '50.0% · ₹500' },
              { y: 118, l: '61.8% · ₹476' },
              { y: 162, l: '100% · ₹400' },
            ].map((f) => (
              <g key={f.l}>
                <line x1={60} y1={f.y} x2={620} y2={f.y} stroke="var(--accent)" strokeOpacity="0.45" strokeDasharray="4 3" />
                <text x={54} y={f.y + 3} textAnchor="end" fontSize="8.8" fill="var(--accent)" fontWeight="600">{f.l.split(' · ')[0]}</text>
              </g>
            ))}
            {/* SMA 50 */}
            <path d="M70,152 Q240,122 415,99 T610,56" fill="none" stroke="var(--accent)" strokeWidth="1.6" strokeDasharray="4 2" />
            {/* Price upswing + pullback */}
            <path d="M70,162 L180,104 L265,26 L345,74 L415,98 L525,46 L610,18" fill="none" stroke="var(--profit)" strokeWidth="2.5" strokeLinejoin="round" />
            {/* Confluence ring */}
            <circle cx={415} cy={98} r={14} fill="var(--profit)" fillOpacity="0.18" stroke="var(--profit)" strokeWidth="2" />
            <text x={415} y={136} textAnchor="middle" fontSize="9.5" fontWeight="700" fill="var(--profit)">Confluence: 50% Fib + S1 + SMA 50</text>
          </svg>
        </Frame>
      );

    case 'a-valuation':
      return (
        <Frame
          title="Snapshot: The Cyclical P/E Trap"
          caption="For commodity/cyclical stocks, buy when earnings are depressed (high P/E) rather than at peak profits (tiny P/E)."
        >
          <svg viewBox="0 0 680 175" className="lv-svg">
            {/* Price curve */}
            <path d="M40,128 Q190,10 340,86 T640,42" fill="none" stroke="var(--accent)" strokeWidth="2.6" />
            <text x={60} y={144} fontSize="9.5" fontWeight="700" fill="var(--accent)">Stock Price</text>
            {/* P/E curve (inverted) */}
            <path d="M40,56 Q190,156 340,88 T640,132" fill="none" stroke="var(--warn)" strokeWidth="2" strokeDasharray="5 3" />
            <text x={60} y={48} fontSize="9.5" fontWeight="700" fill="var(--warn)">P/E Ratio</text>
            {/* Peak trap */}
            <circle cx={190} cy={48} r={6} fill="var(--loss)" />
            <text x={190} y={32} textAnchor="middle" fontSize="9.5" fontWeight="700" fill="var(--loss)">Peak price · P/E 6x (Trap!)</text>
            {/* Trough opportunity */}
            <circle cx={490} cy={126} r={6} fill="var(--profit)" />
            <text x={490} y={154} textAnchor="middle" fontSize="9.5" fontWeight="700" fill="var(--profit)">Cycle bottom · P/E 40x</text>
          </svg>
        </Frame>
      );

    case 'a-macro':
      return (
        <Frame
          title="Snapshot: 4-Stage Sector Rotation across the economic cycle"
          caption="Different sectors lead as interest rates and growth move from recovery to slowdown."
        >
          <svg viewBox="0 0 680 170" className="lv-svg">
            <path d="M24,116 Q180,10 340,88 T656,64" fill="none" stroke="var(--accent)" strokeWidth="2.5" />
            {[
              { x: 16, w: 152, t: '1. Early Recovery', s: 'Banks · Autos · Realty', c: 'var(--profit)' },
              { x: 180, w: 152, t: '2. Mid-Cycle', s: 'IT · Industrials · CapGoods', c: 'var(--accent)' },
              { x: 344, w: 152, t: '3. Late Cycle', s: 'Energy · Metals · Oil', c: 'var(--warn)' },
              { x: 508, w: 156, t: '4. Slowdown', s: 'Pharma · FMCG · Gold', c: 'var(--ink-muted)' },
            ].map((st) => (
              <g key={st.t}>
                <rect x={st.x} y={118} width={st.w} height={42} rx={7} fill={st.c} fillOpacity="0.1" stroke={st.c} strokeOpacity="0.35" />
                <text x={st.x + st.w / 2} y={135} textAnchor="middle" fontSize="9.5" fontWeight="700" fill={st.c}>{st.t}</text>
                <text x={st.x + st.w / 2} y={150} textAnchor="middle" fontSize="8.5" fill="currentColor" opacity="0.75">{st.s}</text>
              </g>
            ))}
          </svg>
        </Frame>
      );

    case 'a-fx-alloc':
      return (
        <Frame
          title="Snapshot: How USD/INR affects your real US stock return"
          caption="A weaker rupee adds a tailwind to US holdings; a stronger rupee reduces the INR-translated gain."
        >
          <div className="lv-cards-3">
            <div className="lv-mini-card">
              <div className="lv-mini-tag" style={{ color: 'var(--accent)' }}>Pure Stock Return</div>
              <div className="lv-big-num">+10.0%</div>
              <div className="lv-ticket-note">Measured in USD ($100 → $110)</div>
            </div>
            <div className="lv-mini-card">
              <div className="lv-mini-tag" style={{ color: 'var(--profit)' }}>If Rupee Weakens 3%</div>
              <div className="lv-big-num pos">+13.3%</div>
              <div className="lv-ticket-note">INR return (1.10 × 1.03 − 1)</div>
            </div>
            <div className="lv-mini-card">
              <div className="lv-mini-tag" style={{ color: 'var(--warn)' }}>If Rupee Strengthens 3%</div>
              <div className="lv-big-num">+6.7%</div>
              <div className="lv-ticket-note">INR return (1.10 × 0.97 − 1)</div>
            </div>
          </div>
        </Frame>
      );

    case 'a-tax':
      return (
        <Frame
          title="Snapshot: Tax-loss harvesting before March 31"
          caption="Offsetting realized short-term gains with genuine Tier-C losses lowers your taxable gain."
        >
          <div className="lv-cards-3">
            <div className="lv-mini-card">
              <div className="lv-mini-tag" style={{ color: 'var(--accent)' }}>Booked STCG</div>
              <div className="lv-big-num">₹1,00,000</div>
              <div className="lv-ticket-note">Realized during the FY</div>
            </div>
            <div className="lv-mini-card">
              <div className="lv-mini-tag" style={{ color: 'var(--loss)' }}>− Harvested Loss</div>
              <div className="lv-big-num neg">−₹40,000</div>
              <div className="lv-ticket-note">Weak Tier-C stock sold</div>
            </div>
            <div className="lv-mini-card">
              <div className="lv-mini-tag" style={{ color: 'var(--profit)' }}>= Net Taxable Gain</div>
              <div className="lv-big-num pos">₹60,000</div>
              <div className="lv-ticket-note">40% smaller taxable base</div>
            </div>
          </div>
        </Frame>
      );

    case 'a-micro':
      return (
        <Frame
          title="Snapshot: Tight vs wide bid-ask spread & Protective Put payoff"
          caption="Wide spreads act as a hidden fee. A protective put caps downside below the strike price like insurance."
        >
          <div className="lv-split">
            <div className="lv-mock-ticket">
              <div className="lv-ticket-head">ORDER BOOK SPREAD</div>
              <div className="lv-ticket-row"><span>Liquid large-cap</span><strong className="pos">₹1,000.00 / ₹1,000.10 (0.01%)</strong></div>
              <div className="lv-ticket-row"><span>Illiquid micro-cap</span><strong className="neg">₹98.00 / ₹103.50 (5.6% spread)</strong></div>
              <div className="lv-ticket-note">A market buy at ₹103.50 marked to the ₹98.00 bid starts −5.3% instantly.</div>
            </div>
            <svg viewBox="0 0 280 125" className="lv-svg">
              <text x={12} y={18} fontSize="9.5" fontWeight="700" fill="currentColor" opacity="0.75">PROTECTIVE PUT PAYOFF</text>
              <line x1={20} y1={74} x2={260} y2={74} stroke="currentColor" strokeOpacity="0.25" strokeDasharray="3 2" />
              <path d="M24,96 L124,96 L248,26" fill="none" stroke="var(--profit)" strokeWidth="2.5" strokeLinejoin="round" />
              <text x={74} y={112} textAnchor="middle" fontSize="8.8" fontWeight="700" fill="var(--loss)">Max loss capped</text>
              <text x={200} y={40} textAnchor="middle" fontSize="8.8" fontWeight="700" fill="var(--profit)">Unlimited upside</text>
            </svg>
          </div>
        </Frame>
      );

    case 'a-forensics':
      return (
        <Frame
          title="Snapshot: Forensic Accounting Scorecard — Clean vs Red-Flag Company"
          caption="Checking cash conversion, debtor days, promoter pledge, and auditor stability protects you from governance blowups."
        >
          <div className="lv-cards-3">
            <div className="lv-mini-card">
              <div className="lv-mini-tag" style={{ color: 'var(--profit)' }}>Clean Compounder</div>
              <div className="lv-ticket-row"><span>5Y CFO / PAT</span><strong className="pos">0.96 (Cash real)</strong></div>
              <div className="lv-ticket-row"><span>Debtor days</span><strong className="pos">42d (Steady)</strong></div>
              <div className="lv-ticket-row"><span>Promoter pledge</span><strong className="pos">0%</strong></div>
              <div className="lv-ticket-row"><span>Auditor</span><strong className="pos">Clean opinion</strong></div>
            </div>
            <div className="lv-mini-card">
              <div className="lv-mini-tag" style={{ color: 'var(--warn)' }}>Yellow Watchlist</div>
              <div className="lv-ticket-row"><span>5Y CFO / PAT</span><strong style={{ color: 'var(--warn)' }}>0.58 (Lagging)</strong></div>
              <div className="lv-ticket-row"><span>Debtor days</span><strong style={{ color: 'var(--warn)' }}>65d → 92d</strong></div>
              <div className="lv-ticket-row"><span>Promoter pledge</span><strong style={{ color: 'var(--warn)' }}>18%</strong></div>
              <div className="lv-ticket-row"><span>RPT Loans</span><strong style={{ color: 'var(--warn)' }}>Rising notes</strong></div>
            </div>
            <div className="lv-mini-card">
              <div className="lv-mini-tag" style={{ color: 'var(--loss)' }}>Red-Flag Avoid</div>
              <div className="lv-ticket-row"><span>5Y CFO / PAT</span><strong className="neg">0.28 (Paper PAT)</strong></div>
              <div className="lv-ticket-row"><span>Debtor days</span><strong className="neg">165d (Bloated)</strong></div>
              <div className="lv-ticket-row"><span>Promoter pledge</span><strong className="neg">52% (Risk!)</strong></div>
              <div className="lv-ticket-row"><span>Auditor</span><strong className="neg">Mid-term exit</strong></div>
            </div>
          </div>
        </Frame>
      );

    case 'a-behavioral':
      return (
        <Frame
          title="Snapshot: Expectancy Math (45% Wins > 70% Wins) & Disposition Effect"
          caption="Cutting losers quickly and letting winners run creates positive mathematical edge even below a 50% win rate."
        >
          <div className="lv-split">
            <div className="lv-mock-ticket">
              <div className="lv-ticket-head">EXPECTANCY COMPARISON</div>
              <div className="lv-ticket-row"><span>System A (70% win)</span><strong className="neg">−₹800 / trade</strong></div>
              <div className="lv-ticket-note">Avg Win ₹4k · Avg Loss ₹12k (cuts winners early)</div>
              <div className="lv-ticket-row" style={{ marginTop: 6 }}><span>System B (45% win)</span><strong className="pos">+₹3,450 / trade</strong></div>
              <div className="lv-ticket-note">Avg Win ₹15k · Avg Loss ₹6k (2.5:1 payoff ratio)</div>
            </div>
            <svg viewBox="0 0 320 140" className="lv-svg">
              <text x={12} y={18} fontSize="9.5" fontWeight="700" fill="currentColor" opacity="0.75">DISPOSITION EFFECT (HOLD TIME BIAS)</text>
              <text x={12} y={46} fontSize="9" fill="currentColor" opacity="0.8">Avg Winner Held</text>
              <rect x={12} y={54} width={68} height={18} rx={4} fill="var(--profit)" />
              <text x={88} y={67} fontSize="9.2" fontWeight="700" fill="var(--profit)">18 days (Too fast!)</text>

              <text x={12} y={96} fontSize="9" fill="currentColor" opacity="0.8">Avg Loser Held</text>
              <rect x={12} y={104} width={224} height={18} rx={4} fill="var(--loss)" />
              <text x={244} y={117} fontSize="9.2" fontWeight="700" fill="var(--loss)">95 days</text>
            </svg>
          </div>
        </Frame>
      );

    case 'a-fire-mc':
      return (
        <Frame
          title="Snapshot: 1,000-Path Monte Carlo Cone (P10/P50/P90) & Sequence Risk"
          caption="Plan around conservative P10 outcomes and hold a 2-3 yr FD bucket to neutralize early retirement crashes."
        >
          <div className="lv-split">
            <svg viewBox="0 0 360 155" className="lv-svg">
              <text x={12} y={18} fontSize="9.5" fontWeight="700" fill="currentColor" opacity="0.75">MONTE CARLO WEALTH CONE (20 YRS)</text>
              <line x1={26} y1={136} x2={342} y2={136} stroke="currentColor" strokeOpacity="0.2" />
              {/* P10-P90 fan */}
              <path d="M30,126 Q180,96 332,24 L332,102 Q180,122 30,126 Z" fill="var(--accent)" fillOpacity="0.14" />
              {/* P90 */}
              <path d="M30,126 Q180,96 332,24" fill="none" stroke="var(--profit)" strokeWidth="2" strokeDasharray="4 2" />
              <text x={260} y={24} fontSize="8.8" fontWeight="700" fill="var(--profit)">P90 Bullish</text>
              {/* P50 */}
              <path d="M30,126 Q180,108 332,62" fill="none" stroke="var(--accent)" strokeWidth="2.6" />
              <text x={260} y={60} fontSize="9" fontWeight="700" fill="var(--accent)">P50 Median</text>
              {/* P10 */}
              <path d="M30,126 Q180,122 332,102" fill="none" stroke="var(--loss)" strokeWidth="2" strokeDasharray="4 2" />
              <text x={246} y={118} fontSize="8.8" fontWeight="700" fill="var(--loss)">P10 Conservative</text>
            </svg>
            <div className="lv-mock-ticket">
              <div className="lv-ticket-head">SEQUENCE-OF-RETURNS RISK</div>
              <div className="lv-ticket-row"><span>Crash in Year 15</span><strong className="pos">Corpus survives</strong></div>
              <div className="lv-ticket-row"><span>Crash in Year 1</span><strong className="neg">Depletes by Yr 16</strong></div>
              <div className="lv-ticket-head" style={{ marginTop: 6 }}>INDIA FIRE BENCHMARK</div>
              <div className="lv-ticket-row"><span>3.5% SWR target</span><strong>~29× annual spend</strong></div>
              <div className="lv-ticket-note">Keep 2-3 yrs spend in an FD ladder to avoid crash selling.</div>
            </div>
          </div>
        </Frame>
      );

    case 'a-itr-options':
      return (
        <Frame
          title="Snapshot: Schedule FA vs India FY Calendar & Zero-Cost Collar Payoff"
          caption="Left: US Schedule FA tracks Jan-Dec Calendar Year while India ITR 112A tracks Apr-Mar FY. Right: Collar floor + cap."
        >
          <div className="lv-split">
            <div className="lv-mock-ticket">
              <div className="lv-ticket-head">DUAL-MARKET TAX WINDOWS</div>
              <div className="lv-ticket-row"><span>India ITR 112A</span><strong>Apr 1 – Mar 31 (FY)</strong></div>
              <div className="lv-ticket-row"><span>Grandfathered buy</span><strong>max(Buy, min(FMV18, Sale))</strong></div>
              <div className="lv-ticket-row"><span>US Schedule FA A3</span><strong style={{ color: 'var(--accent)' }}>Jan 1 – Dec 31 (CY!)</strong></div>
              <div className="lv-ticket-row"><span>US 25% Div WHT</span><strong>Claim via Form 67</strong></div>
              <div className="lv-ticket-note">Beta Hedge: Contracts = (Portfolio × Beta) / (Index × Lot).</div>
            </div>
            <svg viewBox="0 0 290 140" className="lv-svg">
              <text x={12} y={18} fontSize="9.2" fontWeight="700" fill="currentColor" opacity="0.75">COLLAR PAYOFF (PUT FLOOR + CALL CAP)</text>
              <line x1={18} y1={76} x2={274} y2={76} stroke="currentColor" strokeOpacity="0.25" strokeDasharray="3 2" />
              {/* Stock only dashed */}
              <line x1={28} y1={124} x2={262} y2={24} stroke="var(--ink-muted)" strokeWidth="1.4" strokeDasharray="3 3" />
              {/* Collar payoff */}
              <path d="M24,102 L96,102 L192,46 L268,46" fill="none" stroke="var(--accent)" strokeWidth="2.6" strokeLinejoin="round" />
              <circle cx={96} cy={102} r={4} fill="var(--loss)" />
              <circle cx={192} cy={46} r={4} fill="var(--profit)" />
              <text x={60} y={118} textAnchor="middle" fontSize="8.5" fontWeight="700" fill="var(--loss)">Put Floor</text>
              <text x={230} y={38} textAnchor="middle" fontSize="8.5" fontWeight="700" fill="var(--profit)">Call Cap</text>
              <text x={144} y={92} textAnchor="middle" fontSize="8" fill="currentColor" opacity="0.65">Protected band</text>
            </svg>
          </div>
        </Frame>
      );

    default:
      return null;
  }
}
