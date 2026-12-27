// Static catalog of global market benchmarks, macro pillars, and India pre-open schedule constants.
// Zero external dependencies — shared across Node server and React client.

export const PREOPEN_UPDATE_HOUR_IST = 8;
export const PREOPEN_UPDATE_MIN_IST = 15; // 08:15 IST — 1 hour before NSE 09:15 IST open
export const PREOPEN_UPDATE_HHMM = '08:15';

export const GLOBAL_CUE_PILLARS = [
  {
    id: 'us_futures',
    label: 'US Equities & Futures',
    shortLabel: 'US & Futures',
    weight: 0.32,
    desc: 'Wall Street close and live S&P/Nasdaq futures set overnight global risk appetite for FII flows.',
  },
  {
    id: 'asia_live',
    label: 'Asia Live Session',
    shortLabel: 'Asia Live',
    weight: 0.22,
    desc: 'Nikkei, Hang Seng, KOSPI & Straits Times trade live at 08:15 IST alongside regional EM flows.',
  },
  {
    id: 'india_offshore',
    label: 'India Offshore & ADRs',
    shortLabel: 'India ADRs',
    weight: 0.20,
    desc: 'US-listed India 50/MSCI ETFs and HDFC, ICICI, Infosys & Wipro ADRs price India overnight.',
  },
  {
    id: 'macro_fx',
    label: 'Crude, USD/INR & Yields',
    shortLabel: 'Macro & FX',
    weight: 0.18,
    desc: 'Brent crude, USD/INR, Dollar Index (DXY) & US 10Y yields drive India CAD, inflation & FII flows.',
  },
  {
    id: 'vol_europe',
    label: 'Global VIX & Europe',
    shortLabel: 'VIX & Europe',
    weight: 0.08,
    desc: 'CBOE VIX fear gauge and FTSE/DAX close indicate broader cross-asset risk-on/risk-off tone.',
  },
];

// polarity: +1 = rising price is bullish/tailwind for India; -1 = rising price is bearish/headwind for India.
// scalePct: % move that maps to roughly ±100 directional pillar score before clamping.
export const GLOBAL_CUE_INSTRUMENTS = [
  // Pillar 1: US Equities & Live Futures
  { sym: 'ES=F', name: 'S&P 500 Futures', region: 'US', pillar: 'us_futures', weight: 0.30, polarity: 1, scalePct: 1.5, unit: '', decimals: 1, note: 'Live morning US futures gauge at 08:15 IST' },
  { sym: 'NQ=F', name: 'Nasdaq 100 Futures', region: 'US', pillar: 'us_futures', weight: 0.24, polarity: 1, scalePct: 1.8, unit: '', decimals: 1, note: 'Key directional cue for Nifty IT & growth stocks' },
  { sym: '^GSPC', name: 'S&P 500', region: 'US', pillar: 'us_futures', weight: 0.22, polarity: 1, scalePct: 1.5, unit: '', decimals: 1, note: 'Overnight US broad benchmark close' },
  { sym: '^IXIC', name: 'Nasdaq Composite', region: 'US', pillar: 'us_futures', weight: 0.14, polarity: 1, scalePct: 1.8, unit: '', decimals: 1, note: 'US tech & software bellwether' },
  { sym: '^DJI', name: 'Dow Jones', region: 'US', pillar: 'us_futures', weight: 0.10, polarity: 1, scalePct: 1.4, unit: '', decimals: 1, note: 'US cyclicals, industrials & financials tone' },

  // Pillar 2: Asia Live Session
  { sym: '^N225', name: 'Nikkei 225', region: 'Asia', pillar: 'asia_live', weight: 0.34, polarity: 1, scalePct: 1.8, unit: '', decimals: 1, note: 'Japan morning trend; leads Asian risk sentiment' },
  { sym: '^KS11', name: 'KOSPI', region: 'Asia', pillar: 'asia_live', weight: 0.24, polarity: 1, scalePct: 1.6, unit: '', decimals: 1, note: 'Export-sensitive Asian tech & cyclical barometer' },
  { sym: '^HSI', name: 'Hang Seng', region: 'Asia', pillar: 'asia_live', weight: 0.24, polarity: 1, scalePct: 2.0, unit: '', decimals: 1, note: 'Greater China risk & metals demand cue' },
  { sym: '^STI', name: 'Straits Times', region: 'Asia', pillar: 'asia_live', weight: 0.18, polarity: 1, scalePct: 1.2, unit: '', decimals: 1, note: 'ASEAN/Singapore regional institutional flow' },

  // Pillar 3: India Offshore ETFs & NYSE ADRs
  { sym: 'INDY', name: 'iShares India 50 ETF', region: 'Offshore IN', pillar: 'india_offshore', weight: 0.30, polarity: 1, scalePct: 1.5, unit: '$', decimals: 2, note: 'US-listed Nifty 50 tracker (offshore proxy)' },
  { sym: 'INDA', name: 'iShares MSCI India ETF', region: 'Offshore IN', pillar: 'india_offshore', weight: 0.24, polarity: 1, scalePct: 1.5, unit: '$', decimals: 2, note: 'Broad FII India allocation gauge' },
  { sym: 'HDB', name: 'HDFC Bank ADR', region: 'Offshore IN', pillar: 'india_offshore', weight: 0.18, polarity: 1, scalePct: 2.0, unit: '$', decimals: 2, note: 'Heavyweight (~13% Nifty 50) overnight ADR' },
  { sym: 'IBN', name: 'ICICI Bank ADR', region: 'Offshore IN', pillar: 'india_offshore', weight: 0.14, polarity: 1, scalePct: 2.0, unit: '$', decimals: 2, note: 'Private bank leader (~8% Nifty 50) ADR' },
  { sym: 'INFY', name: 'Infosys ADR', region: 'Offshore IN', pillar: 'india_offshore', weight: 0.10, polarity: 1, scalePct: 2.2, unit: '$', decimals: 2, note: 'Nifty IT bellwether overnight ADR' },
  { sym: 'WIT', name: 'Wipro ADR', region: 'Offshore IN', pillar: 'india_offshore', weight: 0.04, polarity: 1, scalePct: 2.2, unit: '$', decimals: 2, note: 'Tier-1 Indian IT export ADR' },

  // Pillar 4: Macro, Commodities & FX (inverse polarity where rising cost hurts India)
  { sym: 'BZ=F', name: 'Brent Crude Oil', region: 'Macro', pillar: 'macro_fx', weight: 0.34, polarity: -1, scalePct: 3.0, unit: '$', decimals: 2, note: 'India imports ~85% oil — falling crude is bullish' },
  { sym: 'INR=X', name: 'USD / INR', region: 'Macro', pillar: 'macro_fx', weight: 0.26, polarity: -1, scalePct: 0.7, unit: '₹', decimals: 2, note: 'Weaker INR (higher rate) pressures FIIs & importers' },
  { sym: 'DX-Y.NYB', name: 'US Dollar Index (DXY)', region: 'Macro', pillar: 'macro_fx', weight: 0.20, polarity: -1, scalePct: 0.8, unit: '', decimals: 2, note: 'Stronger dollar drains emerging-market flows' },
  { sym: '^TNX', name: 'US 10Y Yield', region: 'Macro', pillar: 'macro_fx', weight: 0.16, polarity: -1, scalePct: 3.5, unit: '%', decimals: 2, note: 'Rising US yields weigh on EM equity valuations' },
  { sym: 'GC=F', name: 'Gold Futures', region: 'Macro', pillar: 'macro_fx', weight: 0.04, polarity: -1, scalePct: 2.2, unit: '$', decimals: 1, note: 'Safe-haven gauge; tailwind for Gold ETFs & jewellers' },

  // Pillar 5: Global Volatility & Europe
  { sym: '^VIX', name: 'CBOE VIX', region: 'Volatility', pillar: 'vol_europe', weight: 0.50, polarity: -1, scalePct: 10.0, unit: '', decimals: 2, note: 'Global fear index — falling VIX supports risk-on opens' },
  { sym: '^GDAXI', name: 'DAX (Germany)', region: 'Europe', pillar: 'vol_europe', weight: 0.28, polarity: 1, scalePct: 1.6, unit: '', decimals: 1, note: 'Eurozone industrial & equity bellwether' },
  { sym: '^FTSE', name: 'FTSE 100 (UK)', region: 'Europe', pillar: 'vol_europe', weight: 0.22, polarity: 1, scalePct: 1.4, unit: '', decimals: 1, note: 'UK & global commodity/financial close' },

  // Reference Indian Benchmarks (not weighted in global score; used for indicative Nifty levels)
  { sym: '^NSEI', name: 'Nifty 50 (Prev Close)', region: 'India Ref', pillar: 'india_ref', weight: 0, polarity: 1, scalePct: 1.5, unit: '', decimals: 2, note: 'Reference NSE Nifty 50 close for gap projection' },
  { sym: '^NSEBANK', name: 'Nifty Bank (Prev Close)', region: 'India Ref', pillar: 'india_ref', weight: 0, polarity: 1, scalePct: 1.8, unit: '', decimals: 2, note: 'Reference NSE Nifty Bank close' },
  { sym: '^INDIAVIX', name: 'India VIX', region: 'India Ref', pillar: 'india_ref', weight: 0, polarity: -1, scalePct: 10.0, unit: '', decimals: 2, note: 'Domestic expected volatility (scales opening range)' },
];

export const GLOBAL_CUE_SYMBOLS = GLOBAL_CUE_INSTRUMENTS.map((x) => x.sym);
