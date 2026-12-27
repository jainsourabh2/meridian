import React from 'react';
import { Frame } from './LearnVisualFrame';

export function renderBeginnerVisual(lessonId) {
  switch (lessonId) {
    case 'b-markets':
      return (
        <Frame
          title="Snapshot: How an order travels & India vs US market hours (IST)"
          caption="Brokers route orders to exchanges; depositories (CDSL/NSDL) hold your shares safely."
        >
          <svg viewBox="0 0 680 185" className="lv-svg">
            {[
              { x: 14, w: 126, top: 'YOU', sub: 'Investor', col: 'var(--accent)' },
              { x: 184, w: 140, top: 'BROKER', sub: 'Kite / INDMoney', col: 'var(--profit)' },
              { x: 368, w: 144, top: 'EXCHANGE', sub: 'NSE/BSE · NYSE', col: 'var(--warn)' },
              { x: 552, w: 114, top: 'DEMAT', sub: 'CDSL / NSDL', col: 'var(--profit)' },
            ].map((b, i) => (
              <g key={b.top}>
                <rect x={b.x} y={18} width={b.w} height={60} rx={10} fill={b.col} fillOpacity="0.12" stroke={b.col} strokeWidth="1.4" />
                <text x={b.x + b.w / 2} y={43} textAnchor="middle" fontSize="11.5" fontWeight="700" fill={b.col}>{b.top}</text>
                <text x={b.x + b.w / 2} y={61} textAnchor="middle" fontSize="10" fill="currentColor" opacity="0.75">{b.sub}</text>
                {i < 3 && (
                  <g>
                    <line x1={b.x + b.w + 4} y1={48} x2={b.x + b.w + 36} y2={48} stroke="currentColor" strokeOpacity="0.45" strokeWidth="1.5" />
                    <polygon points={`${b.x + b.w + 38},48 ${b.x + b.w + 31},44 ${b.x + b.w + 31},52`} fill="currentColor" fillOpacity="0.55" />
                  </g>
                )}
              </g>
            ))}
            <text x={14} y={110} fontSize="10.5" fontWeight="700" fill="currentColor" opacity="0.75">24-HOUR TRADING CLOCK (IST)</text>
            <rect x={14} y={120} width={652} height={24} rx={6} fill="currentColor" fillOpacity="0.06" stroke="currentColor" strokeOpacity="0.14" />
            {/* India 9:15 - 15:30 */}
            <rect x={14 + (9.25 / 24) * 652} y={120} width={(6.25 / 24) * 652} height={24} rx={4} fill="#0f766e" fillOpacity="1" />
            <text x={14 + (12.37 / 24) * 652} y={136} textAnchor="middle" fontSize="9.5" fontWeight="700" fill="#fff">IN 9:15–15:30</text>
            {/* US EST 20:00 - 24:00 & 0:00 - 2:30 */}
            <rect x={14 + (20 / 24) * 652} y={120} width={(4 / 24) * 652} height={24} rx={4} fill="#1d4ed8" fillOpacity="1" />
            <text x={14 + (22 / 24) * 652} y={136} textAnchor="middle" fontSize="9.2" fontWeight="700" fill="#fff">US 20:00+</text>
            <rect x={14} y={120} width={(2.5 / 24) * 652} height={24} rx={4} fill="#1d4ed8" fillOpacity="1" />
            <text x={14 + (1.25 / 24) * 652} y={136} textAnchor="middle" fontSize="8.8" fontWeight="700" fill="#fff">–02:30</text>
            {[0, 6, 12, 18, 24].map((h) => (
              <text key={h} x={14 + (h / 24) * 652} y={160} textAnchor={h === 0 ? 'start' : h === 24 ? 'end' : 'middle'} fontSize="9.5" fill="currentColor" opacity="0.6">
                {h === 0 || h === 24 ? '12 AM' : h === 12 ? '12 PM' : h < 12 ? `${h} AM` : `${h - 12} PM`}
              </text>
            ))}
          </svg>
        </Frame>
      );

    case 'b-orders':
      return (
        <Frame
          title="Snapshot: GTT Sell Stop-Loss price ladder (0.8% fill buffer)"
          caption="Leaving a small gap between Trigger (₹490) and Limit (₹486) protects you from skipped fills during fast drops."
        >
          <div className="lv-split">
            <svg viewBox="0 0 340 165" className="lv-svg">
              <line x1={55} y1={20} x2={55} y2={145} stroke="currentColor" strokeOpacity="0.25" strokeWidth="2" />
              {/* LTP */}
              <circle cx={55} cy={35} r={6} fill="var(--accent)" />
              <line x1={65} y1={35} x2={120} y2={35} stroke="var(--accent)" strokeDasharray="3 2" />
              <rect x={120} y={22} width={196} height={26} rx={6} fill="var(--accent)" fillOpacity="0.12" stroke="var(--accent)" />
              <text x={130} y={39} fontSize="10.5" fontWeight="700" fill="var(--accent)">LTP ₹520 · Current price</text>
              {/* Buffer shaded zone */}
              <rect x={44} y={82} width={22} height={40} rx={4} fill="var(--warn)" fillOpacity="0.25" />
              {/* Trigger */}
              <circle cx={55} cy={82} r={6} fill="var(--warn)" />
              <line x1={65} y1={82} x2={120} y2={82} stroke="var(--warn)" strokeDasharray="3 2" />
              <rect x={120} y={69} width={196} height={26} rx={6} fill="var(--warn)" fillOpacity="0.12" stroke="var(--warn)" />
              <text x={130} y={86} fontSize="10.5" fontWeight="700" fill="var(--warn)">Trigger ₹490 · Order fires</text>
              {/* Limit */}
              <circle cx={55} cy={122} r={6} fill="var(--loss)" />
              <line x1={65} y1={122} x2={120} y2={122} stroke="var(--loss)" strokeDasharray="3 2" />
              <rect x={120} y={109} width={196} height={26} rx={6} fill="var(--loss)" fillOpacity="0.12" stroke="var(--loss)" />
              <text x={130} y={126} fontSize="10.5" fontWeight="700" fill="var(--loss)">Limit ₹486 · Min sell price</text>
              <text x={14} y={106} fontSize="8.5" fontWeight="700" fill="var(--warn)">0.8%</text>
            </svg>
            <div className="lv-mock-ticket">
              <div className="lv-ticket-head">SELL · CNC · GTT</div>
              <div className="lv-ticket-row"><span>Stock</span><strong>INFY (NSE)</strong></div>
              <div className="lv-ticket-row"><span>Order type</span><strong>SL-Limit</strong></div>
              <div className="lv-ticket-row"><span>Trigger price</span><strong>₹490.00</strong></div>
              <div className="lv-ticket-row"><span>Limit price</span><strong>₹486.00</strong></div>
              <div className="lv-ticket-row"><span>Validity</span><strong>1 year (GTT)</strong></div>
              <div className="lv-ticket-note">If price drops fast to ₹488, fills near ₹488.</div>
            </div>
          </div>
        </Frame>
      );

    case 'b-candles':
      return (
        <Frame
          title="Snapshot: Candlestick anatomy & 4 classic single/two-candle signals"
          caption="Wicks show price rejection. Always read candles alongside the surrounding trend and support/resistance."
        >
          <svg viewBox="0 0 680 185" className="lv-svg">
            {/* Bullish candle */}
            <line x1={70} y1={24} x2={70} y2={152} stroke="var(--profit)" strokeWidth="2.5" />
            <rect x={52} y={56} width={36} height={62} rx={3} fill="var(--profit)" />
            <text x={98} y={29} fontSize="9.5" fill="currentColor" opacity="0.75">High</text>
            <text x={98} y={60} fontSize="9.5" fontWeight="700" fill="var(--profit)">Close</text>
            <text x={98} y={91} fontSize="9" fill="currentColor" opacity="0.6">Body</text>
            <text x={98} y={120} fontSize="9.5" fontWeight="700" fill="var(--profit)">Open</text>
            <text x={98} y={154} fontSize="9.5" fill="currentColor" opacity="0.75">Low</text>
            <text x={70} y={173} textAnchor="middle" fontSize="10" fontWeight="700" fill="var(--profit)">Bullish (Green)</text>

            {/* Bearish candle */}
            <line x1={196} y1={24} x2={196} y2={152} stroke="var(--loss)" strokeWidth="2.5" />
            <rect x={178} y={56} width={36} height={62} rx={3} fill="var(--loss)" />
            <text x={224} y={29} fontSize="9.5" fill="currentColor" opacity="0.75">High</text>
            <text x={224} y={60} fontSize="9.5" fontWeight="700" fill="var(--loss)">Open</text>
            <text x={224} y={120} fontSize="9.5" fontWeight="700" fill="var(--loss)">Close</text>
            <text x={224} y={154} fontSize="9.5" fill="currentColor" opacity="0.75">Low</text>
            <text x={196} y={173} textAnchor="middle" fontSize="10" fontWeight="700" fill="var(--loss)">Bearish (Red)</text>

            <line x1={276} y1={20} x2={276} y2={170} stroke="currentColor" strokeOpacity="0.14" />

            {/* 4 mini patterns */}
            {/* Hammer */}
            <rect x={294} y={22} width={84} height={130} rx={8} fill="currentColor" fillOpacity="0.04" stroke="currentColor" strokeOpacity="0.12" />
            <line x1={336} y1={42} x2={336} y2={122} stroke="var(--profit)" strokeWidth="2" />
            <rect x={324} y={46} width={24} height={22} rx={2} fill="var(--profit)" />
            <text x={336} y={142} textAnchor="middle" fontSize="9.5" fontWeight="700" fill="var(--profit)">Hammer</text>
            <text x={336} y={168} textAnchor="middle" fontSize="8.5" fill="currentColor" opacity="0.65">Buyer rejection</text>

            {/* Shooting star */}
            <rect x={390} y={22} width={84} height={130} rx={8} fill="currentColor" fillOpacity="0.04" stroke="currentColor" strokeOpacity="0.12" />
            <line x1={432} y1={36} x2={432} y2={118} stroke="var(--loss)" strokeWidth="2" />
            <rect x={420} y={94} width={24} height={22} rx={2} fill="var(--loss)" />
            <text x={432} y={142} textAnchor="middle" fontSize="9.5" fontWeight="700" fill="var(--loss)">Shooting Star</text>
            <text x={432} y={168} textAnchor="middle" fontSize="8.5" fill="currentColor" opacity="0.65">Seller rejection</text>

            {/* Bullish engulfing */}
            <rect x={486} y={22} width={84} height={130} rx={8} fill="currentColor" fillOpacity="0.04" stroke="currentColor" strokeOpacity="0.12" />
            <line x1={516} y1={62} x2={516} y2={108} stroke="var(--loss)" strokeWidth="1.8" />
            <rect x={508} y={70} width={16} height={28} rx={2} fill="var(--loss)" />
            <line x1={542} y1={42} x2={542} y2={118} stroke="var(--profit)" strokeWidth="1.8" />
            <rect x={532} y={52} width={20} height={58} rx={2} fill="var(--profit)" />
            <text x={528} y={142} textAnchor="middle" fontSize="9.5" fontWeight="700" fill="var(--profit)">Engulfing</text>
            <text x={528} y={168} textAnchor="middle" fontSize="8.5" fill="currentColor" opacity="0.65">Momentum flip</text>

            {/* Doji */}
            <rect x={582} y={22} width={84} height={130} rx={8} fill="currentColor" fillOpacity="0.04" stroke="currentColor" strokeOpacity="0.12" />
            <line x1={624} y1={38} x2={624} y2={118} stroke="var(--ink-muted)" strokeWidth="2" />
            <line x1={610} y1={78} x2={638} y2={78} stroke="var(--ink-muted)" strokeWidth="3.2" />
            <text x={624} y={142} textAnchor="middle" fontSize="9.5" fontWeight="700" fill="currentColor">Doji</text>
            <text x={624} y={168} textAnchor="middle" fontSize="8.5" fill="currentColor" opacity="0.65">Indecision</text>
          </svg>
        </Frame>
      );

    case 'b-ipos-ca':
      return (
        <Frame
          title="Snapshot: T+1 dividend ex-date & 1:1 bonus adjustment"
          caption="Buying on the ex-date misses the dividend. Stock splits and bonuses change share count, not total value."
        >
          <div className="lv-split">
            <svg viewBox="0 0 360 135" className="lv-svg">
              <text x={10} y={18} fontSize="10" fontWeight="700" fill="currentColor" opacity="0.7">DIVIDEND ₹15 · T+1 CUTOFF</text>
              <line x1={48} y1={62} x2={312} y2={62} stroke="currentColor" strokeOpacity="0.25" strokeWidth="2" />
              {[
                { x: 48, col: 'var(--profit)', top: 'THU', mid: 'Buy ✓', bot: '₹400' },
                { x: 180, col: 'var(--loss)', top: 'FRI (Ex-Date)', mid: 'Too late ✕', bot: 'Opens ~₹385' },
                { x: 312, col: 'var(--accent)', top: 'PAYOUT', mid: '+₹15 cash', bot: 'Total ₹400' },
              ].map((n) => (
                <g key={n.top}>
                  <circle cx={n.x} cy={62} r={10} fill={n.col} />
                  <text x={n.x} y={40} textAnchor="middle" fontSize="9.5" fontWeight="700" fill={n.col}>{n.top}</text>
                  <text x={n.x} y={90} textAnchor="middle" fontSize="9.5" fontWeight="600" fill="currentColor">{n.mid}</text>
                  <text x={n.x} y={106} textAnchor="middle" fontSize="9" fill="currentColor" opacity="0.65">{n.bot}</text>
                </g>
              ))}
            </svg>
            <div className="lv-mock-ticket">
              <div className="lv-ticket-head">1:1 BONUS EXAMPLE</div>
              <div className="lv-ticket-row"><span>Before</span><strong>10 sh × ₹400 = ₹4,000</strong></div>
              <div className="lv-ticket-row"><span>After</span><strong>20 sh × ₹200 = ₹4,000</strong></div>
              <div className="lv-ticket-note">Total wealth unchanged. Liquidity improves.</div>
              <div className="lv-ticket-head" style={{ marginTop: 8 }}>IPO PROCEEDS</div>
              <div className="lv-ticket-row"><span>Fresh issue</span><strong className="pos">Goes to company</strong></div>
              <div className="lv-ticket-row"><span>OFS</span><strong className="muted">Goes to sellers</strong></div>
            </div>
          </div>
        </Frame>
      );

    case 'b-ratios':
      return (
        <Frame
          title="Snapshot: Why you must compare ratios within the same sector"
          caption="A 9x P/E bank and a 28x P/E IT firm can both be fairly valued relative to their own peers."
        >
          <div className="lv-cards-3">
            <div className="lv-mini-card">
              <div className="lv-mini-tag" style={{ color: 'var(--profit)' }}>Quality Compounder</div>
              <div className="lv-ticket-row"><span>P/E</span><strong>28x (Med 30x)</strong></div>
              <div className="lv-ticket-row"><span>ROE</span><strong className="pos">24%</strong></div>
              <div className="lv-ticket-row"><span>D/E</span><strong className="pos">0.05</strong></div>
              <div className="lv-ticket-row"><span>PAT growth</span><strong className="pos">+19%</strong></div>
            </div>
            <div className="lv-mini-card">
              <div className="lv-mini-tag" style={{ color: 'var(--loss)' }}>Classic Value Trap</div>
              <div className="lv-ticket-row"><span>P/E</span><strong>6x (looks cheap!)</strong></div>
              <div className="lv-ticket-row"><span>ROE</span><strong className="neg">5%</strong></div>
              <div className="lv-ticket-row"><span>D/E</span><strong className="neg">2.10</strong></div>
              <div className="lv-ticket-row"><span>PAT growth</span><strong className="neg">-22%</strong></div>
            </div>
            <div className="lv-mini-card">
              <div className="lv-mini-tag" style={{ color: 'var(--accent)' }}>Bank (use P/B)</div>
              <div className="lv-ticket-row"><span>P/E</span><strong>9x (Med 11x)</strong></div>
              <div className="lv-ticket-row"><span>P/B</span><strong>1.6x (Med 1.8x)</strong></div>
              <div className="lv-ticket-row"><span>ROE</span><strong className="pos">17%</strong></div>
              <div className="lv-ticket-row"><span>D/E</span><strong className="muted">Ignore for banks</strong></div>
            </div>
          </div>
        </Frame>
      );

    case 'b-portfolio':
      return (
        <Frame
          title="Snapshot: Sizing impact on a ₹10L portfolio"
          caption="A 50% winner in a 10% core bet moves your portfolio 5x more than a 100% double in a tiny 1% bet."
        >
          <div className="lv-split">
            <svg viewBox="0 0 340 135" className="lv-svg">
              <text x={10} y={20} fontSize="10" fontWeight="700" fill="var(--loss)">RISKY: OVER-CONCENTRATED</text>
              <rect x={10} y={28} width={180} height={22} rx={4} fill="#b91c1c" fillOpacity="1" />
              <text x={100} y={43} textAnchor="middle" fontSize="9.5" fontWeight="700" fill="#fff">1 Stock (56%)</text>
              <rect x={194} y={28} width={80} height={22} rx={4} fill="var(--warn)" fillOpacity="0.82" />
              <rect x={278} y={28} width={52} height={22} rx={4} fill="var(--ink-muted)" fillOpacity="0.55" />

              <text x={10} y={80} fontSize="10" fontWeight="700" fill="var(--profit)">BALANCED: 6 SECTORS (CAP ~20%)</text>
              {[
                { x: 10, w: 62, c: '#1d4ed8', l: '20%' },
                { x: 75, w: 56, c: '#0f766e', l: '18%' },
                { x: 134, w: 52, c: '#6d28d9', l: '16%' },
                { x: 189, w: 50, c: '#b45309', l: '16%' },
                { x: 242, w: 46, c: '#047857', l: '15%' },
                { x: 291, w: 39, c: '#475569', l: '15%' },
              ].map((s) => (
                <g key={s.x}>
                  <rect x={s.x} y={88} width={s.w} height={22} rx={4} fill={s.c} fillOpacity="1" />
                  <text x={s.x + s.w / 2} y={103} textAnchor="middle" fontSize="8.8" fontWeight="700" fill="#fff">{s.l}</text>
                </g>
              ))}
            </svg>
            <div className="lv-mock-ticket">
              <div className="lv-ticket-head">SIZING VS RETURN</div>
              <div className="lv-ticket-row"><span>10% bet (₹1,00,000) × +50%</span><strong className="pos">+₹50,000</strong></div>
              <div className="lv-ticket-row"><span>1% bet (₹10,000) × +100%</span><strong className="pos">+₹10,000</strong></div>
              <div className="lv-ticket-note">Put larger capital in high-conviction, Tier-A names.</div>
            </div>
          </div>
        </Frame>
      );

    case 'b-mf-etf':
      return (
        <Frame
          title="Snapshot: 20-year ₹10L Direct vs Regular mutual fund fee drag (1% gap)"
          caption="The identical portfolio and fund manager costs ~₹17.0L over 20 years in a Regular plan due to compounded trail commissions."
        >
          <div className="lv-split">
            <svg viewBox="0 0 360 165" className="lv-svg">
              <text x={12} y={18} fontSize="9.5" fontWeight="700" fill="currentColor" opacity="0.75">₹10L INVESTED AT 13% GROSS (20 YRS)</text>
              <line x1={32} y1={142} x2={340} y2={142} stroke="currentColor" strokeOpacity="0.2" />
              <line x1={32} y1={28} x2={32} y2={142} stroke="currentColor" strokeOpacity="0.2" />
              {/* Shaded fee drag gap */}
              <path d="M36,136 Q180,108 326,32 L326,56 Q180,118 36,136 Z" fill="var(--loss)" fillOpacity="0.14" />
              {/* Direct curve */}
              <path d="M36,136 Q180,108 326,32" fill="none" stroke="var(--profit)" strokeWidth="2.6" />
              <circle cx={326} cy={32} r={4.5} fill="var(--profit)" />
              <text x={252} y={29} fontSize="9.2" fontWeight="700" fill="var(--profit)">Direct · ₹1.04 Cr</text>
              {/* Regular curve */}
              <path d="M36,136 Q180,118 326,56" fill="none" stroke="var(--loss)" strokeWidth="2.2" strokeDasharray="4 2" />
              <circle cx={326} cy={56} r={4.5} fill="var(--loss)" />
              <text x={244} y={72} fontSize="9.2" fontWeight="700" fill="var(--loss)">Regular · ₹86.6L</text>
              <text x={212} y={96} fontSize="8.8" fontWeight="700" fill="var(--loss)">−₹17.0L lost to fees</text>
              <text x={36} y={155} fontSize="8.5" fill="currentColor" opacity="0.6">Yr 0</text>
              <text x={180} y={155} textAnchor="middle" fontSize="8.5" fill="currentColor" opacity="0.6">Yr 10</text>
              <text x={326} y={155} textAnchor="end" fontSize="8.5" fill="currentColor" opacity="0.6">Yr 20</text>
            </svg>
            <div className="lv-mock-ticket">
              <div className="lv-ticket-head">MUTUAL FUND VS ETF</div>
              <div className="lv-ticket-row"><span>Index ETF TER</span><strong className="pos">0.05% – 0.25%</strong></div>
              <div className="lv-ticket-row"><span>Direct Equity MF</span><strong>0.50% – 0.90%</strong></div>
              <div className="lv-ticket-row"><span>Regular Equity MF</span><strong className="neg">1.40% – 2.10%</strong></div>
              <div className="lv-ticket-row"><span>Pricing</span><strong>ETF live / MF EOD NAV</strong></div>
              <div className="lv-ticket-note">Check CAS folios &amp; sync AMFI NAVs in Net Worth.</div>
            </div>
          </div>
        </Frame>
      );

    case 'b-dividends':
      return (
        <Frame
          title="Snapshot: How Yield-on-Cost (YoC) grows from 3% to 12% over 10 years"
          caption="Buying a steady dividend grower at ₹200 delivers rising cash yield on original cost, unlike high-yield traps."
        >
          <div className="lv-split">
            <svg viewBox="0 0 360 155" className="lv-svg">
              <text x={12} y={18} fontSize="9.5" fontWeight="700" fill="currentColor" opacity="0.75">YIELD-ON-COST ON ₹200 BUY PRICE</text>
              {[
                { yr: 'Yr 1', div: '₹6', yoc: '3.0%', h: 24, bar: '#1d4ed8', txt: 'var(--accent)' },
                { yr: 'Yr 4', div: '₹10', yoc: '5.0%', h: 42, bar: '#0369a1', txt: 'var(--accent)' },
                { yr: 'Yr 7', div: '₹16', yoc: '8.0%', h: 68, bar: '#0f766e', txt: 'var(--profit)' },
                { yr: 'Yr 10', div: '₹24', yoc: '12.0%', h: 100, bar: '#047857', txt: 'var(--profit)' },
              ].map((b, i) => (
                <g key={b.yr} transform={`translate(${28 + i * 82}, 0)`}>
                  <rect x={0} y={132 - b.h} width={44} height={b.h} rx={5} fill={b.bar} fillOpacity="1" />
                  <text x={22} y={125 - b.h} textAnchor="middle" fontSize="9.5" fontWeight="700" fill={b.txt}>{b.yoc}</text>
                  <text x={22} y={132 - b.h / 2 + 4} textAnchor="middle" fontSize="8.8" fontWeight="700" fill="#fff">{b.div}</text>
                  <text x={22} y={147} textAnchor="middle" fontSize="9" fill="currentColor" opacity="0.7">{b.yr}</text>
                </g>
              ))}
            </svg>
            <div className="lv-mock-ticket">
              <div className="lv-ticket-head">HEALTHY VS YIELD TRAP</div>
              <div className="lv-ticket-row"><span>Healthy grower</span><strong className="pos">3% yield · 45% payout</strong></div>
              <div className="lv-ticket-row"><span>Yield trap</span><strong className="neg">11% yield · 115% payout</strong></div>
              <div className="lv-ticket-head" style={{ marginTop: 6 }}>TAXATION</div>
              <div className="lv-ticket-row"><span>India dividend</span><strong>Slab (10% TDS &gt; ₹10k)</strong></div>
              <div className="lv-ticket-row"><span>US dividend</span><strong>25% WHT (Form 67)</strong></div>
            </div>
          </div>
        </Frame>
      );

    case 'b-xirr-sip':
      return (
        <Frame
          title="Snapshot: Why XIRR (~19.5%) differs from absolute gain (+10%) on a 12-month SIP"
          caption="In a monthly SIP, your average rupee works for only ~6.5 months — XIRR adjusts for exact deposit dates."
        >
          <div className="lv-split">
            <svg viewBox="0 0 360 150" className="lv-svg">
              <text x={12} y={18} fontSize="9.5" fontWeight="700" fill="currentColor" opacity="0.75">MONTHLY ₹10K SIP CASHFLOW TIMELINE</text>
              <line x1={20} y1={86} x2={340} y2={86} stroke="currentColor" strokeOpacity="0.25" strokeWidth="1.5" />
              {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((m) => (
                <g key={m}>
                  <rect x={24 + m * 23} y={88} width={12} height={24} rx={2} fill="var(--loss)" fillOpacity="0.7" />
                </g>
              ))}
              <text x={156} y={128} textAnchor="middle" fontSize="8.8" fontWeight="600" fill="var(--loss)">12 × ₹10k outflows (−₹1.20L total)</text>
              <rect x={312} y={30} width={22} height={54} rx={3} fill="var(--profit)" fillOpacity="0.88" />
              <text x={323} y={24} textAnchor="middle" fontSize="9" fontWeight="700" fill="var(--profit)">₹1.32L</text>
              <rect x={24} y={32} width={132} height={34} rx={6} fill="var(--accent)" fillOpacity="0.1" stroke="var(--accent)" strokeOpacity="0.35" />
              <text x={90} y={46} textAnchor="middle" fontSize="8.5" fill="currentColor" opacity="0.75">Absolute: +10.0%</text>
              <text x={90} y={60} textAnchor="middle" fontSize="9.5" fontWeight="700" fill="var(--profit)">True XIRR: ~19.5%</text>
            </svg>
            <div className="lv-mock-ticket">
              <div className="lv-ticket-head">15-YR SIP POWER (12% XIRR)</div>
              <div className="lv-ticket-row"><span>Flat ₹25k/mo SIP</span><strong>₹1.19 Cr</strong></div>
              <div className="lv-ticket-row"><span>+10% Step-Up/yr</span><strong className="pos">₹2.07 Cr (+74%)</strong></div>
              <div className="lv-ticket-note">Stepping up SIPs with salary growth beats trying to time market bottoms.</div>
            </div>
          </div>
        </Frame>
      );

    case 'b-statements':
      return (
        <Frame
          title="Snapshot: How the 3 financial statements connect (Cash Conversion Check)"
          caption="Strong businesses convert 80%+ of reported Net Profit (PAT) into real Operating Cash Flow (CFO)."
        >
          <svg viewBox="0 0 680 165" className="lv-svg">
            {[
              { x: 14, w: 196, col: 'var(--accent)', head: '1. P&L (INCOME)', rows: ['Revenue (Sales)', '− Operating Costs = EBITDA', '− Tax/Int = Net Profit (PAT)'] },
              { x: 242, w: 196, col: 'var(--warn)', head: '2. BALANCE SHEET', rows: ['Assets = Liab + Equity', 'Check: Debt vs Cash', 'Watch: Receivables & Inventory'] },
              { x: 470, w: 196, col: 'var(--profit)', head: '3. CASH FLOW', rows: ['CFO: Real cash collected', 'FCF = CFO − Capex', 'Goal: CFO / PAT >= 0.80'] },
            ].map((b, i) => (
              <g key={b.head}>
                <rect x={b.x} y={14} width={b.w} height={106} rx={9} fill={b.col} fillOpacity="0.08" stroke={b.col} strokeOpacity="0.4" strokeWidth="1.4" />
                <text x={b.x + 12} y={35} fontSize="10" fontWeight="800" fill={b.col}>{b.head}</text>
                {b.rows.map((r, ri) => (
                  <text key={r} x={b.x + 12} y={58 + ri * 21} fontSize="9.2" fill="currentColor" opacity="0.82">{r}</text>
                ))}
                {i < 2 && (
                  <g>
                    <line x1={b.x + b.w + 4} y1={66} x2={b.x + b.w + 24} y2={66} stroke="currentColor" strokeOpacity="0.45" strokeWidth="1.6" />
                    <polygon points={`${b.x + b.w + 26},66 ${b.x + b.w + 19},62 ${b.x + b.w + 19},70`} fill="currentColor" fillOpacity="0.55" />
                  </g>
                )}
              </g>
            ))}
            <rect x={14} y={130} width={316} height={24} rx={6} fill="var(--profit)" fillOpacity="0.12" stroke="var(--profit)" strokeOpacity="0.4" />
            <text x={172} y={146} textAnchor="middle" fontSize="9.2" fontWeight="700" fill="var(--profit)">Healthy: PAT ₹500 Cr → CFO ₹460 Cr (92% cash)</text>
            <rect x={350} y={130} width={316} height={24} rx={6} fill="var(--loss)" fillOpacity="0.12" stroke="var(--loss)" strokeOpacity="0.4" />
            <text x={508} y={146} textAnchor="middle" fontSize="9.2" fontWeight="700" fill="var(--loss)">Warning: PAT ₹500 Cr → CFO ₹90 Cr (18% cash!)</text>
          </svg>
        </Frame>
      );

    default:
      return null;
  }
}
