import React from 'react';
import { Frame } from './LearnVisualFrame';

export function renderIntermediateVisual(lessonId) {
  switch (lessonId) {
    case 'i-sr-trend':
      return (
        <Frame
          title="Snapshot: Resistance turning into Support (Role Reversal)"
          caption="Notice the failed intraday wick before the real closing breakout, followed by a pullback retest of ₹500."
        >
          <svg viewBox="0 0 680 185" className="lv-svg">
            {/* Horizontal S/R zone */}
            <rect x={30} y={86} width={620} height={18} fill="var(--accent)" fillOpacity="0.12" />
            <line x1={30} y1={95} x2={650} y2={95} stroke="var(--accent)" strokeWidth="1.2" strokeDasharray="5 3" />
            <text x={38} y={80} fontSize="10" fontWeight="700" fill="var(--accent)">Old Resistance (₹500)</text>
            <text x={470} y={80} fontSize="10" fontWeight="700" fill="var(--profit)">New Support (₹500)</text>
            {/* Price path */}
            <path d="M40,152 L110,100 L170,136 L245,98 L305,126 L360,96 L392,62 L448,96 L525,44 L610,28" fill="none" stroke="var(--accent)" strokeWidth="2.5" strokeLinejoin="round" />
            {/* Failed wick */}
            <line x1={245} y1={98} x2={245} y2={76} stroke="var(--loss)" strokeWidth="2" />
            <text x={245} y={70} textAnchor="middle" fontSize="9" fontWeight="600" fill="var(--loss)">Fake wick</text>
            {/* Breakout */}
            <circle cx={392} cy={62} r={5} fill="var(--profit)" />
            <text x={392} y={50} textAnchor="middle" fontSize="9.5" fontWeight="700" fill="var(--profit)">Close breakout</text>
            {/* Retest */}
            <circle cx={448} cy={96} r={5.5} fill="var(--profit)" stroke="var(--surface)" strokeWidth="1.5" />
            <text x={448} y={120} textAnchor="middle" fontSize="9.5" fontWeight="700" fill="var(--profit)">Retest &amp; bounce</text>
            {/* Higher lows */}
            <text x={170} y={152} textAnchor="middle" fontSize="9" fill="currentColor" opacity="0.65">HL 1</text>
            <text x={305} y={142} textAnchor="middle" fontSize="9" fill="currentColor" opacity="0.65">HL 2</text>
            <line x1={160} y1={140} x2={330} y2={118} stroke="var(--profit)" strokeWidth="1.2" strokeDasharray="3 3" />
          </svg>
        </Frame>
      );

    case 'i-ma-mom':
      return (
        <Frame
          title="Snapshot: Golden Cross (SMA 50 > 200) & Bullish RSI Divergence"
          caption="Left: SMA 50 crossing above SMA 200 marks a long-term trend shift. Right: Price makes a lower low while RSI makes a higher low."
        >
          <svg viewBox="0 0 680 185" className="lv-svg">
            {/* Left panel: Golden cross */}
            <rect x={12} y={12} width={318} height={160} rx={8} fill="currentColor" fillOpacity="0.03" stroke="currentColor" strokeOpacity="0.12" />
            <text x={24} y={30} fontSize="10" fontWeight="700" fill="currentColor" opacity="0.8">GOLDEN CROSS (SMA 50 / 200)</text>
            <path d="M24,132 Q120,126 190,114 T316,90" fill="none" stroke="var(--ink-muted)" strokeWidth="2" strokeDasharray="4 2" />
            <path d="M24,150 Q110,148 168,118 T316,46" fill="none" stroke="var(--accent)" strokeWidth="2.4" />
            <circle cx={168} cy={118} r={6} fill="var(--profit)" stroke="var(--surface)" strokeWidth="1.5" />
            <text x={168} y={104} textAnchor="middle" fontSize="9.5" fontWeight="700" fill="var(--profit)">Golden Cross</text>
            <text x={270} y={44} fontSize="9" fontWeight="700" fill="var(--accent)">SMA 50</text>
            <text x={265} y={106} fontSize="9" fill="var(--ink-muted)">SMA 200</text>

            {/* Right panel: Bullish RSI divergence */}
            <rect x={350} y={12} width={318} height={160} rx={8} fill="currentColor" fillOpacity="0.03" stroke="currentColor" strokeOpacity="0.12" />
            <text x={362} y={30} fontSize="10" fontWeight="700" fill="currentColor" opacity="0.8">BULLISH RSI DIVERGENCE</text>
            {/* Price */}
            <path d="M366,46 L425,78 L480,58 L545,92 L650,42" fill="none" stroke="var(--accent)" strokeWidth="2" />
            <line x1={425} y1={78} x2={545} y2={92} stroke="var(--loss)" strokeWidth="1.4" strokeDasharray="3 2" />
            <text x={485} y={96} textAnchor="middle" fontSize="8.5" fontWeight="700" fill="var(--loss)">Lower Low (Price)</text>
            {/* RSI box */}
            <line x1={362} y1={112} x2={656} y2={112} stroke="currentColor" strokeOpacity="0.15" />
            <rect x={362} y={142} width={294} height={22} fill="var(--profit)" fillOpacity="0.08" />
            <path d="M366,132 L425,158 L480,136 L545,146 L650,118" fill="none" stroke="var(--profit)" strokeWidth="2" />
            <line x1={425} y1={158} x2={545} y2={146} stroke="var(--profit)" strokeWidth="1.4" strokeDasharray="3 2" />
            <text x={485} y={166} textAnchor="middle" fontSize="8.5" fontWeight="700" fill="var(--profit)">Higher Low (RSI)</text>
          </svg>
        </Frame>
      );

    case 'i-vol':
      return (
        <Frame
          title="Snapshot: Bollinger Band Squeeze followed by volume breakout"
          caption="Tight bandwidth (BW < 10%) coils energy; the directional breakout happens when price closes outside the band on high volume."
        >
          <svg viewBox="0 0 680 180" className="lv-svg">
            {/* BB shaded area */}
            <path d="M30,42 Q120,24 210,74 L370,76 Q460,74 540,34 L640,22 L640,112 L540,104 Q460,100 370,100 L210,102 Q120,132 30,116 Z" fill="var(--accent)" fillOpacity="0.1" />
            <path d="M30,42 Q120,24 210,74 L370,76 Q460,74 540,34 L640,22" fill="none" stroke="var(--accent)" strokeOpacity="0.65" strokeWidth="1.4" strokeDasharray="3 2" />
            <path d="M30,116 Q120,132 210,102 L370,100 Q460,100 540,104 L640,112" fill="none" stroke="var(--accent)" strokeOpacity="0.65" strokeWidth="1.4" strokeDasharray="3 2" />
            {/* Squeeze highlight */}
            <rect x={215} y={66} width={150} height={44} rx={8} fill="var(--warn)" fillOpacity="0.14" stroke="var(--warn)" strokeDasharray="3 2" />
            <text x={290} y={58} textAnchor="middle" fontSize="9.5" fontWeight="700" fill="var(--warn)">BB SQUEEZE (BW &lt; 10%)</text>
            {/* Price */}
            <path d="M35,88 L90,58 L150,108 L220,86 L260,92 L300,85 L340,91 L385,84 L435,62 L510,48 L625,30" fill="none" stroke="var(--profit)" strokeWidth="2.4" />
            <circle cx={435} cy={62} r={5} fill="var(--profit)" stroke="var(--surface)" strokeWidth="1.5" />
            <text x={455} y={48} fontSize="9.5" fontWeight="700" fill="var(--profit)">Breakout</text>
            {/* Volume bars */}
            {[16, 14, 18, 12, 9, 8, 7, 8, 7, 9, 11, 34, 28, 22, 20].map((h, i) => (
              <rect
                key={i}
                x={40 + i * 40}
                y={168 - h}
                width={18}
                height={h}
                rx={2}
                fill={i >= 11 ? 'var(--profit)' : 'var(--ink-muted)'}
                fillOpacity={i >= 11 ? 0.85 : 0.4}
              />
            ))}
            <text x={490} y={130} fontSize="8.8" fontWeight="700" fill="var(--profit)">2.2x Volume spike</text>
          </svg>
        </Frame>
      );

    case 'i-patterns':
      return (
        <Frame
          title="Visual cheat-sheet: 8 classical chart patterns (all auto-detected in Meridian)"
          caption="Teal = bullish bias, rose = bearish bias. Dashed line marks the confirmation neckline, rim, or breakout trigger."
        >
          <svg viewBox="0 0 680 250" className="lv-svg">
            {[
              { x: 10, y: 10, name: 'Double Bottom', bias: 'Bullish', col: 'var(--profit)', path: 'M16,28 L42,84 L74,46 L106,82 L138,26', neck: 'M24,46 L142,46' },
              { x: 178, y: 10, name: 'Double Top', bias: 'Bearish', col: 'var(--loss)', path: 'M16,84 L42,28 L74,66 L106,30 L138,86', neck: 'M24,66 L142,66' },
              { x: 346, y: 10, name: 'Rising Wedge', bias: 'Bearish', col: 'var(--loss)', path: 'M16,82 L44,50 L66,68 L98,40 L118,52 L140,80', top: 'M28,54 L126,34', bot: 'M16,82 L126,50', fill: '16,82 28,54 126,34 126,50' },
              { x: 514, y: 10, name: 'Falling Wedge', bias: 'Bullish', col: 'var(--profit)', path: 'M16,26 L44,60 L66,42 L98,70 L118,58 L140,30', top: 'M16,26 L126,58', bot: 'M28,56 L126,74', fill: '16,26 126,58 126,74 28,56' },
              { x: 10, y: 130, name: 'Rounding Bottom', bias: 'Bullish', col: 'var(--profit)', path: 'M16,38 Q78,108 140,34', neck: 'M16,38 L142,38' },
              { x: 178, y: 130, name: 'Cup & Handle', bias: 'Bullish', col: 'var(--profit)', path: 'M16,38 Q62,102 108,38 L124,54 L142,28', neck: 'M16,38 L142,38' },
              { x: 346, y: 130, name: 'Head & Shoulders', bias: 'Bearish', col: 'var(--loss)', path: 'M14,82 L36,44 L56,66 L78,24 L100,66 L120,46 L142,84', neck: 'M24,66 L142,66' },
              { x: 514, y: 130, name: 'Bull Flag', bias: 'Bullish', col: 'var(--profit)', path: 'M24,86 L58,28 L76,42 L94,32 L112,46 L140,22', top: 'M58,28 L116,36', bot: 'M58,44 L116,52', fill: '58,28 116,36 116,52 58,44' },
            ].map((p) => (
              <g key={p.name} transform={`translate(${p.x},${p.y})`}>
                <rect x={0} y={0} width={156} height={110} rx={8} fill="currentColor" fillOpacity="0.03" stroke="currentColor" strokeOpacity="0.13" />
                {p.fill && <polygon points={p.fill} fill={p.col} fillOpacity="0.13" />}
                {p.neck && <path d={p.neck} stroke={p.col} strokeWidth="1.2" strokeDasharray="3 3" opacity="0.75" />}
                {p.top && <path d={p.top} stroke={p.col} strokeWidth="1.2" opacity="0.8" />}
                {p.bot && <path d={p.bot} stroke={p.col} strokeWidth="1.2" opacity="0.8" />}
                <path d={p.path} fill="none" stroke={p.col} strokeWidth="2.2" strokeLinejoin="round" strokeLinecap="round" />
                <text x={78} y={100} textAnchor="middle" fontSize="9.5" fontWeight="700" fill={p.col}>{p.name}</text>
              </g>
            ))}
          </svg>
        </Frame>
      );

    case 'i-quality':
      return (
        <Frame
          title="Snapshot: ROE vs ROCE: spotting debt-inflated returns"
          caption="Company B looks higher on ROE, but its low ROCE reveals heavy borrowing is carrying the equity return."
        >
          <svg viewBox="0 0 680 140" className="lv-svg">
            {/* Company A */}
            <rect x={14} y={14} width={316} height={112} rx={8} fill="var(--profit)" fillOpacity="0.06" stroke="var(--profit)" strokeOpacity="0.3" />
            <text x={28} y={36} fontSize="11" fontWeight="700" fill="var(--profit)">Company A · Quality (D/E 0.1)</text>
            <text x={28} y={62} fontSize="9.5" fill="currentColor">ROE</text>
            <rect x={78} y={52} width={192} height={14} rx={4} fill="var(--profit)" />
            <text x={278} y={63} fontSize="9.5" fontWeight="700" fill="var(--profit)">24%</text>
            <text x={28} y={90} fontSize="9.5" fill="currentColor">ROCE</text>
            <rect x={78} y={80} width={184} height={14} rx={4} fill="var(--profit)" fillOpacity="0.72" />
            <text x={270} y={91} fontSize="9.5" fontWeight="700" fill="var(--profit)">23%</text>
            <text x={28} y={114} fontSize="8.8" fill="currentColor" opacity="0.7">Tiny gap = genuine operating strength</text>

            {/* Company B */}
            <rect x={350} y={14} width={316} height={112} rx={8} fill="var(--loss)" fillOpacity="0.05" stroke="var(--loss)" strokeOpacity="0.3" />
            <text x={364} y={36} fontSize="11" fontWeight="700" fill="var(--loss)">Company B · Leveraged (D/E 2.4)</text>
            <text x={364} y={62} fontSize="9.5" fill="currentColor">ROE</text>
            <rect x={414} y={52} width={220} height={14} rx={4} fill="var(--loss)" />
            <text x={640} y={63} fontSize="9.5" fontWeight="700" fill="var(--loss)">30%</text>
            <text x={364} y={90} fontSize="9.5" fill="currentColor">ROCE</text>
            <rect x={414} y={80} width={74} height={14} rx={4} fill="var(--loss)" fillOpacity="0.65" />
            <text x={496} y={91} fontSize="9.5" fontWeight="700" fill="var(--loss)">10%</text>
            <text x={364} y={114} fontSize="8.8" fill="currentColor" opacity="0.7">Huge 20% gap = debt magnifying risk</text>
          </svg>
        </Frame>
      );

    case 'i-risk':
      return (
        <Frame
          title="Snapshot: Asymmetric loss recovery math & 2:1 Reward-to-Risk box"
          caption="Cutting losses early keeps recovery realistic. A 50% drawdown demands a +100% rally just to break even."
        >
          <div className="lv-split">
            <svg viewBox="0 0 360 155" className="lv-svg">
              <text x={12} y={18} fontSize="10" fontWeight="700" fill="currentColor" opacity="0.75">GAIN NEEDED TO BREAK EVEN</text>
              {[
                { loss: '-10%', gain: '+11%', h: 12, c: 'var(--profit)' },
                { loss: '-25%', gain: '+33%', h: 30, c: 'var(--warn)' },
                { loss: '-50%', gain: '+100%', h: 68, c: 'var(--warn)' },
                { loss: '-75%', gain: '+300%', h: 108, c: 'var(--loss)' },
              ].map((b, i) => (
                <g key={b.loss} transform={`translate(${28 + i * 82}, 0)`}>
                  <rect x={0} y={132 - b.h} width={44} height={b.h} rx={5} fill={b.c} fillOpacity="0.82" />
                  <text x={22} y={126 - b.h} textAnchor="middle" fontSize="9.5" fontWeight="700" fill={b.c}>{b.gain}</text>
                  <text x={22} y={147} textAnchor="middle" fontSize="9.5" fill="currentColor" opacity="0.75">{b.loss}</text>
                </g>
              ))}
            </svg>
            <svg viewBox="0 0 280 155" className="lv-svg">
              <text x={12} y={18} fontSize="10" fontWeight="700" fill="currentColor" opacity="0.75">2:1 REWARD : RISK SETUP</text>
              <rect x={24} y={28} width={232} height={70} rx={6} fill="var(--profit)" fillOpacity="0.12" stroke="var(--profit)" />
              <text x={140} y={58} textAnchor="middle" fontSize="10.5" fontWeight="700" fill="var(--profit)">Target ₹560</text>
              <text x={140} y={76} textAnchor="middle" fontSize="9.5" fill="var(--profit)">Reward: +₹60 (+12%)</text>
              <line x1={16} y1={98} x2={264} y2={98} stroke="var(--accent)" strokeWidth="2.2" />
              <text x={140} y={113} textAnchor="middle" fontSize="9.5" fontWeight="700" fill="var(--accent)">Entry ₹500</text>
              <rect x={24} y={118} width={232} height={30} rx={6} fill="var(--loss)" fillOpacity="0.12" stroke="var(--loss)" />
              <text x={140} y={137} textAnchor="middle" fontSize="9.5" fontWeight="700" fill="var(--loss)">Stop ₹470 · Risk −₹30 (−6%)</text>
            </svg>
          </div>
        </Frame>
      );

    case 'i-breadth':
      return (
        <Frame
          title="Snapshot: Healthy Broad Uptrend vs Narrow Breadth Divergence"
          caption="Check % of Nifty 500 / US 500 stocks above 20, 50 & 200 DMA before getting aggressive on breakouts."
        >
          <svg viewBox="0 0 680 155" className="lv-svg">
            {/* Healthy */}
            <rect x={14} y={12} width={316} height={130} rx={9} fill="var(--profit)" fillOpacity="0.06" stroke="var(--profit)" strokeOpacity="0.35" />
            <text x={28} y={32} fontSize="10.5" fontWeight="700" fill="var(--profit)">Healthy Uptrend (Score 74/100)</text>
            {[
              { l: '> 20 DMA', v: 68, y: 54 },
              { l: '> 50 DMA', v: 74, y: 78 },
              { l: '> 200 DMA', v: 79, y: 102 },
            ].map((r) => (
              <g key={r.l}>
                <text x={28} y={r.y} fontSize="9" fill="currentColor" opacity="0.8">{r.l}</text>
                <rect x={92} y={r.y - 9} width={190} height={11} rx={4} fill="currentColor" fillOpacity="0.08" />
                <rect x={92} y={r.y - 9} width={(r.v / 100) * 190} height={11} rx={4} fill="var(--profit)" />
                <text x={290} y={r.y} fontSize="9" fontWeight="700" fill="var(--profit)">{r.v}%</text>
              </g>
            ))}
            <text x={28} y={128} fontSize="8.8" fill="currentColor" opacity="0.72">Action: Full sizing, breakouts follow through cleanly</text>

            {/* Narrow Divergence */}
            <rect x={350} y={12} width={316} height={130} rx={9} fill="var(--loss)" fillOpacity="0.05" stroke="var(--loss)" strokeOpacity="0.35" />
            <text x={364} y={32} fontSize="10.5" fontWeight="700" fill="var(--loss)">Narrow Divergence (Score 34/100)</text>
            {[
              { l: '> 20 DMA', v: 26, y: 54 },
              { l: '> 50 DMA', v: 34, y: 78 },
              { l: '> 200 DMA', v: 41, y: 102 },
            ].map((r) => (
              <g key={r.l}>
                <text x={364} y={r.y} fontSize="9" fill="currentColor" opacity="0.8">{r.l}</text>
                <rect x={428} y={r.y - 9} width={190} height={11} rx={4} fill="currentColor" fillOpacity="0.08" />
                <rect x={428} y={r.y - 9} width={(r.v / 100) * 190} height={11} rx={4} fill="var(--loss)" />
                <text x={626} y={r.y} fontSize="9" fontWeight="700" fill="var(--loss)">{r.v}%</text>
              </g>
            ))}
            <text x={364} y={128} fontSize="8.8" fill="currentColor" opacity="0.72">Action: Tighten stops, keep cash, avoid chasing highs</text>
          </svg>
        </Frame>
      );

    case 'i-screening':
      return (
        <Frame
          title="Snapshot: 4-Stage Systematic Stock Screening Funnel (1,018 -> 14 candidates)"
          caption="Simple 3-to-5-rule screens filter noise into a focused research shortlist without curve-fitting."
        >
          <svg viewBox="0 0 680 165" className="lv-svg">
            {[
              { x: 16, y: 14, w: 648, c: 'var(--ink-muted)', l: 'UNIVERSE: 1,018 Stocks (Nifty 500 + US Nasdaq 100 & S&P 500)' },
              { x: 76, y: 50, w: 528, c: 'var(--accent)', l: '1. QUALITY: ROCE > 18%  AND  D/E < 0.5  ->  ~190 stocks' },
              { x: 146, y: 86, w: 388, c: 'var(--warn)', l: '2. GROWTH & VALUE: PAT Gr > 15%  AND  P/E < 35  ->  ~62 stocks' },
              { x: 216, y: 122, w: 248, c: 'var(--profit)', l: '3. TREND: Price > SMA 50 & RSI 50–68 -> 14 Ideas' },
            ].map((s) => (
              <g key={s.l}>
                <rect x={s.x} y={s.y} width={s.w} height={28} rx={7} fill={s.c} fillOpacity="0.12" stroke={s.c} strokeWidth="1.3" />
                <text x={340} y={s.y + 18} textAnchor="middle" fontSize="9.6" fontWeight="700" fill={s.c}>{s.l}</text>
              </g>
            ))}
          </svg>
        </Frame>
      );

    case 'i-risk-metrics':
      return (
        <Frame
          title="Snapshot: Peak-to-Trough Maximum Drawdown & Hidden Fund Overlap"
          caption="Judge return alongside Max Drawdown, Sortino (downside-only volatility), and look-through ETF/MF overlap."
        >
          <div className="lv-split">
            <svg viewBox="0 0 360 155" className="lv-svg">
              <text x={12} y={18} fontSize="9.5" fontWeight="700" fill="currentColor" opacity="0.75">PORTFOLIO EQUITY CURVE &amp; MAX DRAWDOWN</text>
              {/* Peak line */}
              <line x1={122} y1={40} x2={278} y2={40} stroke="var(--loss)" strokeDasharray="3 2" strokeOpacity="0.6" />
              {/* Drawdown shaded region */}
              <path d="M122,40 L166,78 L206,112 L248,74 L278,40 Z" fill="var(--loss)" fillOpacity="0.14" />
              {/* Equity path */}
              <path d="M20,126 L74,88 L122,40 L166,78 L206,112 L248,74 L278,40 L342,22" fill="none" stroke="var(--accent)" strokeWidth="2.4" strokeLinejoin="round" />
              <circle cx={122} cy={40} r={4} fill="var(--profit)" />
              <circle cx={206} cy={112} r={4.5} fill="var(--loss)" />
              <line x1={206} y1={42} x2={206} y2={108} stroke="var(--loss)" strokeWidth="1.6" />
              <text x={206} y={132} textAnchor="middle" fontSize="9.2" fontWeight="700" fill="var(--loss)">Max DD: −24%</text>
              <text x={122} y={30} textAnchor="middle" fontSize="8.5" fontWeight="700" fill="var(--profit)">Peak</text>
              <text x={312} y={16} textAnchor="middle" fontSize="8.5" fontWeight="700" fill="var(--profit)">Recovery</text>
            </svg>
            <div className="lv-mock-ticket">
              <div className="lv-ticket-head">HIDDEN OVERLAP X-RAY</div>
              <div className="lv-ticket-row"><span>Direct HDFCBANK</span><strong>8.0%</strong></div>
              <div className="lv-ticket-row"><span>Nifty 50 ETF (12%)</span><strong>+3.6%</strong></div>
              <div className="lv-ticket-row"><span>Flexi-Cap MF (9%)</span><strong>+2.7%</strong></div>
              <div className="lv-ticket-row"><span>True exposure</span><strong className="neg">14.3% in 1 stock!</strong></div>
              <div className="lv-ticket-note">Check Sharpe &amp; Sortino in Analytics; Overlap X-Ray in Net Worth.</div>
            </div>
          </div>
        </Frame>
      );

    case 'i-earnings-events':
      return (
        <Frame
          title="Snapshot: Earnings Reaction Matrix (Surprise vs Forward Guidance)"
          caption="Prices react to expectations and forward guidance far more than backward-looking profit headlines."
        >
          <div className="lv-split">
            <svg viewBox="0 0 360 155" className="lv-svg">
              <rect x={14} y={16} width={160} height={60} rx={8} fill="var(--profit)" fillOpacity="0.12" stroke="var(--profit)" strokeOpacity="0.45" />
              <text x={94} y={38} textAnchor="middle" fontSize="9.5" fontWeight="700" fill="var(--profit)">Beat + Raise Guide</text>
              <text x={94} y={56} textAnchor="middle" fontSize="8.8" fill="currentColor" opacity="0.8">Strong gap up &amp; drift</text>

              <rect x={186} y={16} width={160} height={60} rx={8} fill="var(--warn)" fillOpacity="0.12" stroke="var(--warn)" strokeOpacity="0.45" />
              <text x={266} y={38} textAnchor="middle" fontSize="9.5" fontWeight="700" fill="var(--warn)">Beat + Cut Guide</text>
              <text x={266} y={56} textAnchor="middle" fontSize="8.8" fill="currentColor" opacity="0.8">Classic sell-the-news drop</text>

              <rect x={14} y={86} width={160} height={60} rx={8} fill="var(--accent)" fillOpacity="0.12" stroke="var(--accent)" strokeOpacity="0.4" />
              <text x={94} y={108} textAnchor="middle" fontSize="9.5" fontWeight="700" fill="var(--accent)">Miss + Raise Guide</text>
              <text x={94} y={126} textAnchor="middle" fontSize="8.8" fill="currentColor" opacity="0.8">Dip often bought fast</text>

              <rect x={186} y={86} width={160} height={60} rx={8} fill="var(--loss)" fillOpacity="0.12" stroke="var(--loss)" strokeOpacity="0.45" />
              <text x={266} y={108} textAnchor="middle" fontSize="9.5" fontWeight="700" fill="var(--loss)">Miss + Cut Guide</text>
              <text x={266} y={126} textAnchor="middle" fontSize="8.8" fill="currentColor" opacity="0.8">Sharp gap-down re-rating</text>
            </svg>
            <div className="lv-mock-ticket">
              <div className="lv-ticket-head">INSIDER &amp; BULK DEALS</div>
              <div className="lv-ticket-row"><span>Promoter open buy</span><strong className="pos">High signal</strong></div>
              <div className="lv-ticket-row"><span>Institutional block</span><strong className="pos">Watch trend</strong></div>
              <div className="lv-ticket-row"><span>Routine ESOP sale</span><strong className="muted">Usually noise</strong></div>
              <div className="lv-ticket-note">Log quarterly guidance checks in Earnings Tracker.</div>
            </div>
          </div>
        </Frame>
      );

    default:
      return null;
  }
}
