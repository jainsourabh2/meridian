export const BROKERS = [
  { name: 'Zerodha Kite', logo: '/logos/zerodha.png', mode: 'Kite API · Auto 09:00 WS · CSV' },
  { name: 'INDmoney', logo: '/logos/indmoney.png', mode: 'Live sync · CSV' },
  { name: 'Groww', logo: '/logos/groww.png', mode: 'Live sync · CSV' },
  { name: 'Upstox', logo: '/logos/upstox.png', mode: 'Live sync · CSV' },
  { name: 'Dhan', logo: '/logos/dhan.png', mode: 'Live sync · CSV' },
  { name: 'Angel One', logo: '/logos/angelone.png', mode: 'CSV · Live sync' },
  { name: 'ICICI Direct', logo: '/logos/icicidirect.png', mode: 'CSV · Live sync' },
  { name: 'Other CSV', logo: null, mode: 'Auto-detected' },
];

export const HERO_STATS = [
  ['8', 'Brokers + 09:00 IST Kite WS'],
  ['1,050+', '2-decimal India & US stocks'],
  ['Nifty / BNF', 'Live Option Chain · Greeks · GEX'],
  ['10 strats', '5m Desk · MIS Tax · Post-Day'],
  ['7-Gate', 'Live integrity audit & 63 guides'],
];

export const FEATURE_GROUPS = [
  {
    id: 'portfolio',
    title: 'Portfolio, sync & live feeds',
    icon: 'layers',
    items: [
      'Official Zerodha Kite Connect API + auto-enabled 09:00 IST pre-market WebSocket ticks (WS: Live)',
      'Exact 2-decimal stock price precision portal-wide across India (NSE/BSE) & US (NASDAQ/NYSE)',
      'Daily 08:00 IST USD/INR FX auto-revaluation & 8-broker read-only sync / FIFO CSV import',
      'Cross-broker merging with weighted-average buy prices & source logos',
      'Data Sources & 7-Gate Integrity Audit drawer verifying single-source indicator accuracy',
      'Daily EOD indicator sync (India 19:30 IST & US 06:30 IST) + pinned scroll tables',
      'Global ⌘K Spotlight, Ask Meridian (⌘J) & step-by-step Guidebook (?) on every page',
      'Interactive proportional Treemap Heatmap & Deploy Fresh Cash smart allocator',
    ],
  },
  {
    id: 'charts',
    title: 'Charts, options, intraday & scanners',
    icon: 'activity',
    items: [
      'Live Nifty 50 & BankNifty Option Chain (Kite NFO): Black-Scholes Greeks, IV Smile & 25-Delta Skew across active expiries',
      'Spot-Derived Option Chain Analysis: ATM Straddle 1-Sigma Move, Call/Put OI Walls, Max Pain, Dealer Net GEX, 6 Insights & Playbooks',
      'Nifty 50 Intraday 5m Desk: 15-day history (1D–15D), auto 09:00 IST Kite WS candles, EMA200/CPR & zoom',
      '10 walk-forward & forensic-optimized net-positive intraday strategies with clean 08:30 IST morning reset',
      'Automatic Target, Stop-Loss, Trailing Stop & 15:20 IST (10m pre-close) Trade Book auto-settlement',
      'Zerodha MIS Brokerage & Statutory Tax column with live hover breakdown (STT, GST, SEBI, Stamp) + Final Net P&L',
      'Post-Day Intraday Forensic Analysis: Session Grade, tape regime, MFE/MAE, What Worked vs Failed & Why, 15D replay & .md debrief',
      '1M to 1Y interactive Line & OHLC Candlestick charts with vs-Index overlay & 2-decimal price axes',
      '16 auto-detected chart patterns + 500-stock Pattern & Breakout Scanner (52W high, R1, BB squeeze)',
      'Nifty 500 & US Market Breadth & Regime dashboard + Custom 41-factor Screener across 1,018 stocks',
      'Relative Rotation Graph (RRG) for Nifty 500 sectors with 4-week momentum trails (5 weekly checkpoints)',
      '49 customizable indicators (20 Fundamental + 29 Technical) + instant hover Company Business Profiles',
    ],
  },
  {
    id: 'intelligence',
    title: 'Intelligence, paper lab & backtesting',
    icon: 'cpu',
    items: [
      'Transparent 100-point signals with 5 strategy presets & custom 6-pillar weights',
      'Signal Paper-Trading Sandboxes: log BUY/SELL calls with weekly & monthly accuracy checks',
      'Interactive DCF & Reverse-DCF intrinsic value calculator with 5x5 sensitivity grid',
      '5-Factor Style Exposure & Brinson Performance Attribution vs Nifty 50 / S&P 500',
      'Ask Meridian (⌘J) plain-English Q&A across holdings, Nifty 500 & Nasdaq 100',
      'Multi-Factor Screener & 1-Year Strategy Backtester vs Nifty 50 curve',
      'Cross-universe 5-stock Compare with Rebased-100 & Relative-Strength Ratio charts',
      'What-if crash, sector & USD/INR shock simulator + true XIRR ledger',
      'Behavioral Edge & Disposition Effect diagnostics + Black-Scholes Covered Call / Beta Hedge lab',
    ],
  },
  {
    id: 'risk-tax',
    title: 'X-Ray, overlap & tax',
    icon: 'receipt',
    items: [
      'Portfolio vs Nifty 50/500 X-Ray: Active Share, Beta, Alpha & Up/Down Capture',
      'Stock + ETF & Mutual Fund Look-Through Overlap X-Ray for true concentration',
      'Portfolio VaR / CVaR tail-risk & 6 Historical Crisis Stress Replay scenarios',
      'Year x Month Returns Calendar Matrix, 14x14 correlation heatmap, Sharpe & Sortino',
      'LTCG Crossover Countdown Calendar & ₹1.25L Annual Tax-Gain Step-Up Harvester',
      'Tradebook CSV FIFO auto-importer for closed trades, open lots & cashflows',
      'India ITR Schedule 112A (grandfathering FMV, Sec 70 netting) & US Schedule FA / Form 67',
      '12-month dividend calendar, Yield-on-Cost & Split/Bonus/Demerger lot adjuster',
    ],
  },
  {
    id: 'markets-wealth',
    title: 'Global cues, IPO videos & wealth',
    icon: 'target',
    items: [
      '08:15 IST Global Cues & India Pre-Open Impact with morning WhatsApp alerts (Meta / Twilio)',
      'Daily 08:20 IST YouTube IPO Video Scanner (Vibhor Varshney): verdicts, listing gains, strategies & red flags',
      'Mainboard, InvIT, SME & US IPOs (14-day history), corporate actions, earnings & market holidays',
      'Daily AM/PM Briefs & Post-Close Summaries for India & US movers, stop-losses, breadth & open IPO verdicts',
      'Nifty 50, Nifty 100 & Nifty 500 + US Nasdaq 100 & S&P 500 monitors (49 indicators, Treemaps, 1Y charts)',
      'Weekly health scorecard, curated news sentiment & insider/bulk deals',
      'Live AMFI mutual fund NAV sync, CAS importer, Regular-vs-Direct drag & FD ladder',
      '1,000-path Monte Carlo retirement & FIRE / Coast-FIRE planner + family roll-up',
      'Same-sector Nifty 500 upgrade ideas, Loss Analyzer & Sector Peers benchmark tables',
    ],
  },
  {
    id: 'alerts-share',
    title: 'Stops, integrity & academy',
    icon: 'share',
    items: [
      'In-portal Data Sources & Validation transparency + live 7-Gate Integrity Audit & source badges',
      'Contextual Step-by-Step Guidebook (?) on every page & sub-tab with benefits & checklists',
      'Dynamic Trailing Stop-Loss tracker & 3-Tranche Entry / Partial-Exit Pyramid planner',
      '8-Point Pre-Trade Conviction Checklist & Thesis Scorecard synced to your Watchlist',
      'Automated IST Scheduler: 08:00 FX, 08:15 WhatsApp cues, 08:20 IPO video scan, 09:00 Kite WS & EOD sync',
      'Filing & Thesis-Drift forensic red-flag vault (pledge, CFO/PAT, guidance cuts)',
      'Passphrase-encrypted backups, expiring redacted share links (% weights only) & PDF reports',
      '30-lesson Market Academy (30 visual snapshots, 6 topics, 46-term glossary) & Kite baskets',
    ],
  },
];

export const COMPARE_ROWS = [
  ['Official Zerodha Kite Connect API + auto 09:00 IST pre-market WebSocket ticks (WS: Live) & 1D/5m feeds', true, 'Partial', false],
  ['Live Nifty 50 & BankNifty Option Chain (Kite NFO, Greeks, Max Pain, OI Walls, Dealer Net GEX & Playbooks)', true, 'Chain only', false],
  ['Nifty 50 Intraday 5m Desk (15D history, 10 net+ strategies, 08:30 clean reset & 15:20 IST auto-settlement)', true, 'Chart only', false],
  ['Post-Day Intraday Forensic Analysis (What Worked / Failed & Why, MFE/MAE, 15D replay & .md debrief)', true, false, false],
  ['Intraday Trade Book Zerodha MIS Brokerage & Statutory Tax hover breakdown + Final Net P&L', true, false, 'Manual'],
  ['Daily 08:20 IST YouTube IPO Video Scanner (Vibhor Varshney verdicts, listing-day plans & red flags)', true, false, false],
  ['7-Gate Indicator Integrity Audit, bad-data quarantine & exact 2-decimal stock prices portal-wide', true, false, false],
  ['India + US equities, cross-broker merge & 08:00 IST daily USD/INR FX revaluation', true, false, 'Manual'],
  ['08:15 IST Global Cues & India Pre-Open Impact + morning WhatsApp alerts (Meta / Twilio)', true, false, false],
  ['Nifty 50/100/500 + US Nasdaq 100 & S&P 500 live monitor & Market Breadth Regime', true, false, false],
  ['Custom 41-factor Screener, 49 show/hide indicators, RRG Rotation & 1Y Backtester', true, false, false],
  ['Portfolio vs Nifty X-Ray (Active Share, Beta, Alpha) & Stock+Fund Look-Through Overlap', true, false, false],
  ['In-app candlesticks, vs-Index overlay, Fibonacci & 16 auto-detected chart patterns', true, 'Chart only', false],
  ['Dynamic % / ATR trailing stops, alerts & IST Scheduler (FX, cues, IPO videos, EOD sync & summaries)', true, 'Partial', false],
  ['FIFO Tradebook import, Behavioral Disposition Effect & Signal Paper-Trading Accuracy Lab', true, false, 'Manual'],
  ['India ITR Schedule 112A, US Schedule FA / Form 67, Split/Bonus adjuster & Dividend YoC', true, 'Partial', 'Manual'],
  ['Live AMFI Mutual Fund NAV sync, CAS import, Regular-vs-Direct drag & FD Maturity Ladder', true, 'Partial', 'Manual'],
  ['1,000-path Monte Carlo retirement, FIRE / Coast-FIRE & Black-Scholes Beta Hedge lab', true, false, false],
  ['Interactive DCF & Reverse-DCF valuation, 5-Factor Style & Brinson Attribution', true, false, false],
  ['Portfolio VaR / CVaR, 6 Crisis Stress Replays, Monthly Returns Matrix & Treemap Heatmaps', true, false, false],
  ['Deploy Fresh Cash allocator, 3-Tranche Pyramids, Conviction Checklists & LTCG ₹1.25L Harvester', true, false, false],
  ['Custom 100-point Scoring Profiles (5 presets + tunable 6-pillar weights)', true, false, false],
  ['Hover Company Business Profiles, pinned scroll headers/symbols & Filing Forensic Vault', true, false, false],
  ['Built-in Step-by-Step Guidebook (?) on every page + 30-lesson visual Market Academy', true, false, false],
  ['Global ⌘K Spotlight, Ask Meridian (⌘J) Q&A & fast sub-second tab switching', true, false, false],
  ['Private on-device storage, encrypted backups & read-only posture (CSV or Kite API)', true, false, true],
];

export const PREVIEW_ROWS = [
  { sym: 'AVGO', exch: 'US', market: 'US', broker: '/logos/indmoney.png', brokerName: 'INDmoney', ltpInr: '₹35,875.00', ltpUsd: '$388.68', dayInr: '+₹2,584.00', dayUsd: '+$28.00', dayPct: '+7.76%', dayPos: true, pnlInr: '+₹3,273', pnlUsd: '+$35.46', pct: '+17.8%', pos: true, sig: 'Strong Buy', cls: 'sig-strong-buy' },
  { sym: 'TCS', exch: 'NSE', market: 'IN', broker: '/logos/zerodha.png', brokerName: 'Zerodha Kite', ltpInr: '₹3,680.00', ltpUsd: '₹3,680.00', dayInr: '+₹42.50', dayUsd: '+₹42.50', dayPct: '+1.17%', dayPos: true, pnlInr: '+₹24,500', pnlUsd: '+₹24,500', pct: '+14.2%', pos: true, sig: 'Strong Buy', cls: 'sig-strong-buy' },
  { sym: 'META', exch: 'US', market: 'US', broker: '/logos/indmoney.png', brokerName: 'INDmoney', ltpInr: '₹65,087.00', ltpUsd: '$705.17', dayInr: '+₹812.00', dayUsd: '+$8.80', dayPct: '+1.26%', dayPos: true, pnlInr: '+₹1,520', pnlUsd: '+$16.47', pct: '+33.1%', pos: true, sig: 'Strong Buy', cls: 'sig-strong-buy' },
  { sym: 'HDFCBANK', exch: 'NSE', market: 'IN', broker: '/logos/groww.png', brokerName: 'Groww', ltpInr: '₹1,725.00', ltpUsd: '₹1,725.00', dayInr: '−₹8.40', dayUsd: '−₹8.40', dayPct: '−0.48%', dayPos: false, pnlInr: '+₹18,200', pnlUsd: '+₹18,200', pct: '+11.6%', pos: true, sig: 'Strong Buy', cls: 'sig-strong-buy' },
  { sym: 'NVDA', exch: 'US', market: 'US', broker: '/logos/indmoney.png', brokerName: 'INDmoney', ltpInr: '₹12,734.00', ltpUsd: '$137.96', dayInr: '−₹224.00', dayUsd: '−$2.43', dayPct: '−1.73%', dayPos: false, pnlInr: '−₹3,038', pnlUsd: '−$32.92', pct: '−4.5%', pos: false, sig: 'Hold', cls: 'sig-hold' },
  { sym: 'INFY', exch: 'NSE', market: 'IN', broker: '/logos/zerodha.png', brokerName: 'Zerodha Kite', ltpInr: '₹1,510.00', ltpUsd: '₹1,510.00', dayInr: '+₹14.20', dayUsd: '+₹14.20', dayPct: '+0.95%', dayPos: true, pnlInr: '−₹2,093', pnlUsd: '−₹2,093', pct: '−4.4%', pos: false, sig: 'Buy', cls: 'sig-buy' },
];

export const PREVIEW_NIFTY_ROWS = [
  { sym: 'RELIANCE', indexTag: 'N50', sector: 'Oil & Gas', ltp: '₹1,428.00', dayPct: '+0.84%', dayPos: true, pe: '24.6x', rsi: '56', sig: 'Buy', cls: 'sig-buy' },
  { sym: 'HDFCBANK', indexTag: 'N50', sector: 'Banking', ltp: '₹1,725.00', dayPct: '−0.48%', dayPos: false, pe: '18.9x', rsi: '58', sig: 'Strong Buy', cls: 'sig-strong-buy' },
  { sym: 'BHARTIARTL', indexTag: 'N50', sector: 'Telecom', ltp: '₹1,682.00', dayPct: '+1.45%', dayPos: true, pe: '49.2x', rsi: '63', sig: 'Strong Buy', cls: 'sig-strong-buy' },
  { sym: 'TCS', indexTag: 'N50', sector: 'IT Services', ltp: '₹3,680.00', dayPct: '+1.17%', dayPos: true, pe: '27.4x', rsi: '48', sig: 'Strong Buy', cls: 'sig-strong-buy' },
  { sym: 'ICICIBANK', indexTag: 'N50', sector: 'Banking', ltp: '₹1,312.00', dayPct: '−0.32%', dayPos: false, pe: '19.5x', rsi: '52', sig: 'Strong Buy', cls: 'sig-strong-buy' },
];

export const PREVIEW_US_INDEX_ROWS = [
  { sym: 'NVDA', indexTag: 'NDX', ltpUsd: '$137.96', ltpInr: '₹12,734.00', dayPct: '−1.73%', dayPos: false, pe: '42.1x', rsi: '54', sig: 'Hold', cls: 'sig-hold' },
  { sym: 'AAPL', indexTag: 'NDX', ltpUsd: '$248.10', ltpInr: '₹22,900.00', dayPct: '+0.94%', dayPos: true, pe: '33.8x', rsi: '55', sig: 'Buy', cls: 'sig-buy' },
  { sym: 'MSFT', indexTag: 'NDX', ltpUsd: '$442.50', ltpInr: '₹40,843.00', dayPct: '+1.18%', dayPos: true, pe: '34.2x', rsi: '57', sig: 'Strong Buy', cls: 'sig-strong-buy' },
  { sym: 'AVGO', indexTag: 'NDX', ltpUsd: '$388.68', ltpInr: '₹35,875.00', dayPct: '+7.76%', dayPos: true, pe: '36.5x', rsi: '64', sig: 'Strong Buy', cls: 'sig-strong-buy' },
  { sym: 'META', indexTag: 'NDX', ltpUsd: '$705.17', ltpInr: '₹65,087.00', dayPct: '+1.26%', dayPos: true, pe: '26.9x', rsi: '62', sig: 'Strong Buy', cls: 'sig-strong-buy' },
];

export const PREVIEW_GLOBAL_CUES_ROWS = [
  { name: 'S&P 500 Futures', tag: 'US', price: '7,372.00', move: '+2.44%', movePos: true, polarity: 'Direct', impact: 'Tailwind', cls: 'sig-strong-buy' },
  { name: 'Nikkei 225', tag: 'Asia', price: '60,482.40', move: '+1.20%', movePos: true, polarity: 'Direct', impact: 'Tailwind', cls: 'sig-buy' },
  { name: 'Brent Crude Oil', tag: 'Macro', price: '$87.80', move: '−2.07%', movePos: false, polarity: 'Inverse', impact: 'Tailwind', cls: 'sig-strong-buy' },
  { name: 'USD / INR', tag: 'FX', price: '₹92.30', move: '+0.02%', movePos: true, polarity: 'Inverse', impact: 'Neutral', cls: 'sig-hold' },
  { name: 'CBOE VIX', tag: 'Vol', price: '17.39', move: '−14.67%', movePos: false, polarity: 'Inverse', impact: 'Tailwind', cls: 'sig-strong-buy' },
];

export const PREVIEW_INTRADAY_ROWS = [
  { sym: 'RELIANCE', strat: 'Alpha Consensus', time: '14:10 IST', entry: '₹1,428.00', netPnl: '+₹742.10 net (tax ₹82.40)', pos: true, sig: 'TARGET HIT', cls: 'sig-strong-buy' },
  { sym: 'KOTAKBANK', strat: 'Alpha Consensus', time: '13:50 IST', entry: '₹514.95', netPnl: '+₹227.67 net (tax ₹82.73)', pos: true, sig: 'AUTO 15:20', cls: 'sig-buy' },
  { sym: 'SBIN', strat: 'Trend Sniper', time: '10:35 IST', entry: '₹1,087.60', netPnl: '+₹412.50 net (tax ₹81.90)', pos: true, sig: 'TRAIL STOP', cls: 'sig-strong-buy' },
  { sym: 'EICHERMOT', strat: 'TTM Squeeze', time: '11:35 IST', entry: '₹8,354.00', netPnl: '+₹518.20 net (tax ₹81.80)', pos: true, sig: 'TARGET HIT', cls: 'sig-strong-buy' },
  { sym: 'TECHM', strat: 'SuperTrend 15m', time: '12:45 IST', entry: '₹927.40', netPnl: '−₹315.40 net (tax ₹81.45)', pos: false, sig: 'SL HIT', cls: 'sig-sell' },
];

export const PREVIEW_POST_DAY_ROWS = [
  { driver: 'PDH/PDL Sweep', tag: '6/7 W', stat: 'MFE +1.07% · MAE −0.31%', net: '+₹3,371.80 net', pos: true, verdict: 'Worked', cls: 'sig-strong-buy' },
  { driver: 'SELL Bias (Tape)', tag: '13/16 W', stat: 'Aligned w/ breadth flip', net: '+₹5,088.40 net', pos: true, verdict: 'Worked', cls: 'sig-strong-buy' },
  { driver: '09:50–10:30 AM', tag: 'Prime', stat: 'Strongest follow-through', net: '+₹3,926.15 net', pos: true, verdict: 'Worked', cls: 'sig-buy' },
  { driver: 'Gap-Fill Reversion', tag: '4/5 W', stat: '80% WR · MARUTI +₹1,866', net: '+₹1,822.33 net', pos: true, verdict: 'Worked', cls: 'sig-strong-buy' },
  { driver: 'Early BUY (09:20)', tag: '1/4 W', stat: 'Breadth fell 92% to 20%', net: '−₹1,116.62 net', pos: false, verdict: 'Tape Flip', cls: 'sig-sell' },
];

export const PREVIEW_OPTION_CHAIN_ROWS = [
  { strike: '26,000', tag: 'R Wall', callOi: '63.97 L · ₹7.85', putOi: '₹728.40 · 4.12 L', gex: 'Resistance Cap', cls: 'sig-sell' },
  { strike: '25,500', tag: '1σ Hi', callOi: '44.20 L · ₹54.10', putOi: '₹268.25 · 19.60 L', gex: '+₹918 Cr GEX', cls: 'sig-hold' },
  { strike: '25,300', tag: 'Max Pain', callOi: '38.45 L · ₹149.80', putOi: '₹156.95 · 41.10 L', gex: 'Expiry Magnet', cls: 'sig-buy' },
  { strike: '25,250', tag: 'ATM', callOi: '27.80 L · ₹182.80', putOi: '₹136.40 · 31.25 L', gex: 'Straddle ₹319.20', cls: 'sig-strong-buy' },
  { strike: '25,000', tag: '1σ Lo', callOi: '12.40 L · ₹358.15', putOi: '₹59.35 · 52.80 L', gex: 'Put Cushion', cls: 'sig-strong-buy' },
];

export const PREVIEW_IPO_VIDEO_ROWS = [
  { name: 'Oswal Cables', tag: 'OPEN', band: '₹100.00–₹106.00', gain: 'Est. 5–10% · 20–30x', verdict: 'Apply (LT)', cls: 'sig-strong-buy' },
  { name: 'Transline Tech', tag: 'OPEN', band: '₹252.00–₹265.00', gain: 'Est. 2–4% · 100% OFS', verdict: 'Wait Day 3', cls: 'sig-hold' },
  { name: 'Shriram Food', tag: 'OPEN', band: '₹52.00–₹57.00', gain: 'Est. 1–2% · 1% QIB', verdict: 'Avoid', cls: 'sig-sell' },
  { name: 'Anjali Labtech', tag: 'LISTED', band: '₹512.00–₹539.00', gain: '30–40% · Listing Plan', verdict: 'Apply Both', cls: 'sig-strong-buy' },
  { name: 'Supreet Chem', tag: 'CLOSED', band: '₹134.00–₹142.00', gain: 'Est. 5–10% · #1 of 3', verdict: 'Top Pick #1', cls: 'sig-buy' },
];
