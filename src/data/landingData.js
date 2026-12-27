export const BROKERS = [
  { name: 'Zerodha Kite', logo: '/logos/zerodha.png', mode: 'Kite API · Live WS · CSV' },
  { name: 'INDmoney', logo: '/logos/indmoney.png', mode: 'Live sync · CSV' },
  { name: 'Groww', logo: '/logos/groww.png', mode: 'Live sync · CSV' },
  { name: 'Upstox', logo: '/logos/upstox.png', mode: 'Live sync · CSV' },
  { name: 'Dhan', logo: '/logos/dhan.png', mode: 'Live sync · CSV' },
  { name: 'Angel One', logo: '/logos/angelone.png', mode: 'CSV · Live sync' },
  { name: 'ICICI Direct', logo: '/logos/icicidirect.png', mode: 'CSV · Live sync' },
  { name: 'Other CSV', logo: null, mode: 'Auto-detected' },
];

export const HERO_STATS = [
  ['8', 'Brokers + Kite WebSocket'],
  ['1,050+', 'Verified India & US stocks'],
  ['7-Gate', 'Live indicator integrity audit'],
  ['5m / 08:15', 'Intraday desk, FX & WhatsApp cues'],
  ['62 guides', 'Page walkthroughs, 30 lessons & ⌘K'],
];

export const FEATURE_GROUPS = [
  {
    id: 'portfolio',
    title: 'Portfolio, sync & live feeds',
    icon: 'layers',
    items: [
      'Official Zerodha Kite Connect API + opt-in real-time WebSocket live ticks (WS: Live)',
      'India (NSE/BSE) & US (NASDAQ/NYSE) split with 08:00 IST daily USD/INR FX auto-revaluation',
      '8 brokers with read-only sync, holdings CSV & FIFO tradebook import',
      'Cross-broker merging with weighted-average buy prices & source logos',
      'Data Sources & 7-Gate Integrity Audit drawer verifying single-source indicator accuracy',
      'Daily EOD indicator sync (India 19:30 IST & US 06:30 IST) + pinned scroll tables',
      'Global ⌘K Spotlight, Ask Meridian (⌘J) & step-by-step Guidebook (?) on every page',
      'Interactive proportional Treemap Heatmap & Deploy Fresh Cash smart allocator',
    ],
  },
  {
    id: 'charts',
    title: 'Charts, intraday & scanners',
    icon: 'activity',
    items: [
      'Nifty 50 Intraday 5m Desk: 15-day history, realtime Kite WebSocket 5m candles, EMA200/CPR overlays & zoom/pan',
      '8 optimized intraday BUY/SELL strategies & Target-Met highlighted Trade Book (clears 08:30 IST)',
      '1M to 1Y interactive Line & OHLC Candlestick charts with vs-Index overlay & Kite 1D bars',
      '16 auto-detected chart patterns overlaid with necklines, wedges & targets',
      '500-stock Pattern & Breakout Scanner (52W high, R1, BB squeeze, golden cross)',
      'Nifty 500 & US Market Breadth & Regime dashboard (20/50/200 DMA, A/D, heatmap)',
      'Custom 41-factor Stock Screener across 1,018 IN + US stocks with saved alerts',
      'Relative Rotation Graph (RRG) for Nifty 500 sectors with 4-week momentum trails (5 weekly checkpoints)',
      '49 customizable indicators (20 Fundamental + 29 Technical) + instant Company Business Profiles',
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
    title: 'Global indices & wealth',
    icon: 'target',
    items: [
      '08:15 IST Global Cues & India Pre-Open Impact with morning WhatsApp alerts (Meta / Twilio)',
      'Daily AM/PM Briefs & Post-Close Summaries for India & US movers, stop-losses & breadth',
      'Nifty 50, Nifty 100 & Nifty 500 monitor (49 indicators, Treemap heatmaps, 1Y charts)',
      'US Nasdaq 100 & S&P 500 monitor with Treemaps, live USD/INR refresh & breadth stats',
      'Weekly health scorecard, curated news sentiment & insider/bulk deals',
      'Mainboard, InvIT, SME & US IPOs (14-day history), corporate actions, earnings & holidays',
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
      'Automated IST Scheduler: 08:00 FX, 08:15 WhatsApp cues, Post-Close & 19:30/06:30 EOD sync',
      'Filing & Thesis-Drift forensic red-flag vault (pledge, CFO/PAT, guidance cuts)',
      'Passphrase-encrypted backups, expiring redacted share links (% weights only) & PDF reports',
      '30-lesson Market Academy (30 visual snapshots, 6 topics, 46-term glossary) & Kite baskets',
    ],
  },
];

export const COMPARE_ROWS = [
  ['Official Zerodha Kite Connect API + auto 09:00 IST pre-market WebSocket live ticks (WS: Live) & 1D/5m feeds', true, 'Partial', false],
  ['7-Gate Indicator Integrity Audit, bad-data quarantine & source provenance badges across all views', true, false, false],
  ['India + US equities, cross-broker merge & 08:00 IST daily USD/INR FX revaluation', true, false, 'Manual'],
  ['08:15 IST Global Cues & India Pre-Open Impact + morning WhatsApp alerts (Meta / Twilio)', true, false, false],
  ['Nifty 50 Intraday 5-min Desk (15D zoom/hover candles, 10 v5 strategies & Target-Met Trade Book)', true, 'Chart only', false],
  ['Nifty 50/100/500 + US Nasdaq 100 & S&P 500 live monitor & Market Breadth Regime', true, false, false],
  ['Custom 41-factor Screener, 49 show/hide indicators, RRG Rotation & 1Y Backtester', true, false, false],
  ['Portfolio vs Nifty X-Ray (Active Share, Beta, Alpha) & Stock+Fund Look-Through Overlap', true, false, false],
  ['In-app candlesticks, vs-Index overlay, Fibonacci & 16 auto-detected chart patterns', true, 'Chart only', false],
  ['Dynamic % / ATR trailing stops, alerts & IST Scheduler (FX, WhatsApp cues, EOD sync & summaries)', true, 'Partial', false],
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
  { sym: 'AVGO', exch: 'US', market: 'US', broker: '/logos/indmoney.png', brokerName: 'INDmoney', ltpInr: '₹35,875', ltpUsd: '$388.68', dayInr: '+₹2,584', dayUsd: '+$28.00', dayPct: '+7.76%', dayPos: true, pnlInr: '+₹3,273', pnlUsd: '+$35.46', pct: '+17.8%', pos: true, sig: 'Strong Buy', cls: 'sig-strong-buy' },
  { sym: 'TCS', exch: 'NSE', market: 'IN', broker: '/logos/zerodha.png', brokerName: 'Zerodha Kite', ltpInr: '₹3,680', ltpUsd: '₹3,680', dayInr: '+₹42.50', dayUsd: '+₹42.50', dayPct: '+1.17%', dayPos: true, pnlInr: '+₹24,500', pnlUsd: '+₹24,500', pct: '+14.2%', pos: true, sig: 'Strong Buy', cls: 'sig-strong-buy' },
  { sym: 'META', exch: 'US', market: 'US', broker: '/logos/indmoney.png', brokerName: 'INDmoney', ltpInr: '₹65,087', ltpUsd: '$705.17', dayInr: '+₹812.00', dayUsd: '+$8.80', dayPct: '+1.26%', dayPos: true, pnlInr: '+₹1,520', pnlUsd: '+$16.47', pct: '+33.1%', pos: true, sig: 'Strong Buy', cls: 'sig-strong-buy' },
  { sym: 'HDFCBANK', exch: 'NSE', market: 'IN', broker: '/logos/groww.png', brokerName: 'Groww', ltpInr: '₹1,725', ltpUsd: '₹1,725', dayInr: '−₹8.40', dayUsd: '−₹8.40', dayPct: '−0.48%', dayPos: false, pnlInr: '+₹18,200', pnlUsd: '+₹18,200', pct: '+11.6%', pos: true, sig: 'Strong Buy', cls: 'sig-strong-buy' },
  { sym: 'NVDA', exch: 'US', market: 'US', broker: '/logos/indmoney.png', brokerName: 'INDmoney', ltpInr: '₹12,734', ltpUsd: '$137.96', dayInr: '−₹224.00', dayUsd: '−$2.43', dayPct: '−1.73%', dayPos: false, pnlInr: '−₹3,038', pnlUsd: '−$32.92', pct: '−4.5%', pos: false, sig: 'Hold', cls: 'sig-hold' },
  { sym: 'INFY', exch: 'NSE', market: 'IN', broker: '/logos/zerodha.png', brokerName: 'Zerodha Kite', ltpInr: '₹1,510', ltpUsd: '₹1,510', dayInr: '+₹14.20', dayUsd: '+₹14.20', dayPct: '+0.95%', dayPos: true, pnlInr: '−₹2,093', pnlUsd: '−₹2,093', pct: '−4.4%', pos: false, sig: 'Buy', cls: 'sig-buy' },
];

export const PREVIEW_NIFTY_ROWS = [
  { sym: 'RELIANCE', indexTag: 'N50', sector: 'Oil & Gas', ltp: '₹1,428', dayPct: '+0.84%', dayPos: true, pe: '24.6x', rsi: '56', sig: 'Buy', cls: 'sig-buy' },
  { sym: 'HDFCBANK', indexTag: 'N50', sector: 'Banking', ltp: '₹1,725', dayPct: '−0.48%', dayPos: false, pe: '18.9x', rsi: '58', sig: 'Strong Buy', cls: 'sig-strong-buy' },
  { sym: 'BHARTIARTL', indexTag: 'N50', sector: 'Telecom', ltp: '₹1,682', dayPct: '+1.45%', dayPos: true, pe: '49.2x', rsi: '63', sig: 'Strong Buy', cls: 'sig-strong-buy' },
  { sym: 'TCS', indexTag: 'N50', sector: 'IT Services', ltp: '₹3,680', dayPct: '+1.17%', dayPos: true, pe: '27.4x', rsi: '48', sig: 'Strong Buy', cls: 'sig-strong-buy' },
  { sym: 'ICICIBANK', indexTag: 'N50', sector: 'Banking', ltp: '₹1,312', dayPct: '−0.32%', dayPos: false, pe: '19.5x', rsi: '52', sig: 'Strong Buy', cls: 'sig-strong-buy' },
];

export const PREVIEW_US_INDEX_ROWS = [
  { sym: 'NVDA', indexTag: 'NDX', ltpUsd: '$137.96', ltpInr: '₹12,734', dayPct: '−1.73%', dayPos: false, pe: '42.1x', rsi: '54', sig: 'Hold', cls: 'sig-hold' },
  { sym: 'AAPL', indexTag: 'NDX', ltpUsd: '$248.10', ltpInr: '₹22,900', dayPct: '+0.94%', dayPos: true, pe: '33.8x', rsi: '55', sig: 'Buy', cls: 'sig-buy' },
  { sym: 'MSFT', indexTag: 'NDX', ltpUsd: '$442.50', ltpInr: '₹40,843', dayPct: '+1.18%', dayPos: true, pe: '34.2x', rsi: '57', sig: 'Strong Buy', cls: 'sig-strong-buy' },
  { sym: 'AVGO', indexTag: 'NDX', ltpUsd: '$388.68', ltpInr: '₹35,875', dayPct: '+7.76%', dayPos: true, pe: '36.5x', rsi: '64', sig: 'Strong Buy', cls: 'sig-strong-buy' },
  { sym: 'META', indexTag: 'NDX', ltpUsd: '$705.17', ltpInr: '₹65,087', dayPct: '+1.26%', dayPos: true, pe: '26.9x', rsi: '62', sig: 'Strong Buy', cls: 'sig-strong-buy' },
];

export const PREVIEW_GLOBAL_CUES_ROWS = [
  { name: 'S&P 500 Futures', tag: 'US', price: '7,372.0', move: '+2.44%', movePos: true, polarity: 'Direct', impact: 'Tailwind', cls: 'sig-strong-buy' },
  { name: 'Nikkei 225', tag: 'Asia', price: '60,482.4', move: '+1.20%', movePos: true, polarity: 'Direct', impact: 'Tailwind', cls: 'sig-buy' },
  { name: 'Brent Crude Oil', tag: 'Macro', price: '$87.80', move: '−2.07%', movePos: false, polarity: 'Inverse', impact: 'Tailwind', cls: 'sig-strong-buy' },
  { name: 'USD / INR', tag: 'FX', price: '₹92.30', move: '+0.02%', movePos: true, polarity: 'Inverse', impact: 'Neutral', cls: 'sig-hold' },
  { name: 'CBOE VIX', tag: 'Vol', price: '17.39', move: '−14.67%', movePos: false, polarity: 'Inverse', impact: 'Tailwind', cls: 'sig-strong-buy' },
];

export const PREVIEW_INTRADAY_ROWS = [
  { sym: 'RELIANCE', strat: 'Alpha Consensus', time: '14:10 IST', entry: '₹1,428.0', pnl: '+0.82% Target', pos: true, sig: 'TARGET HIT', cls: 'sig-strong-buy' },
  { sym: 'EICHERMOT', strat: 'ORB 15m', time: '11:35 IST', entry: '₹8,354.0', pnl: '+0.60%', pos: true, sig: 'BUY', cls: 'sig-buy' },
  { sym: 'SBIN', strat: 'VWAP + EMA', time: '13:20 IST', entry: '₹1,087.6', pnl: '+0.40%', pos: true, sig: 'BUY · REV', cls: 'sig-strong-buy' },
  { sym: 'TECHM', strat: 'SuperTrend', time: '12:45 IST', entry: '₹927.4', pnl: '+0.36%', pos: true, sig: 'SELL · REV', cls: 'sig-sell' },
  { sym: 'BAJAJ-AUTO', strat: 'Opening Drive', time: '10:50 IST', entry: '₹10,325', pnl: '+0.54% Target', pos: true, sig: 'TARGET HIT', cls: 'sig-strong-buy' },
];
