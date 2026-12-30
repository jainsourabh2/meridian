/**
 * Canonical catalog of Meridian's market data sources, fallback feeds,
 * cross-source validation safeguards, formula references, and scope notes.
 * Pure static data — zero runtime side effects.
 */

export const DATA_SOURCE_FILTERS = [
  { id: 'ALL', label: 'All feeds' },
  { id: 'IN', label: 'India' },
  { id: 'US', label: 'US' },
  { id: 'GLOBAL', label: 'FX & Global' },
];

export const DATA_SOURCES_LIST = [
  {
    id: 'holdings',
    category: 'Portfolio Holdings & Cash',
    market: 'IN + US',
    filterGroup: 'IN',
    filterGroups: ['IN', 'US'],
    cadence: 'On broker sync / CSV import',
    primary: 'Zerodha Kite Connect API (/portfolio/holdings & /user/margins/equity when signed in), INDmoney MCP sync, or uploaded broker CSV (Zerodha, INDmoney, Groww, Upstox, Dhan, Angel One, ICICI Direct, or generic CSV)',
    fallback: 'Persisted per-account SQLite snapshot (data/meridian.db)',
    detail: 'Stores quantity, average buy price (INR & native USD), exchange, ISIN, and multi-broker attribution locally on your machine with HKDF-SHA256 + AAD AES-256-GCM encrypted broker secrets and daily tokens.',
  },
  {
    id: 'in_prices',
    category: 'Indian Live Prices (WebSocket & REST)',
    market: 'IN',
    filterGroup: 'IN',
    cadence: 'Auto-on at 09:00 IST NSE pre-market (WS: Live through 15:35 IST) + manual toggle / interval refresh',
    primary: 'Zerodha Kite Connect Ticker WebSocket (wss://ws.kite.trade over local SSE) & REST /quote/ohlc across Holdings, Watchlist, all 500 Nifty 500 equities, and NSE Index Benchmarks (Nifty 50/100/500, Bank Nifty, India VIX)',
    fallback: 'TickerTape live screener API (api.tickertape.in), Official NSE Daily CM Bhavcopy, & Yahoo Finance (.NS / .BO) only when Kite session is inactive or for missing tickers',
    detail: 'Zero-dependency binary WebSocket decoder automatically connects at 09:00 IST when NSE pre-market begins (through 15:35 IST close buffer, staying WS: Off after hours unless manually enabled) to stream live NSE/BSE ticks into Portfolio, Watchlist, Overview, Stock Drawer, and the active Intraday 5m candle without spawning interim bars, and stops automatically if the Kite session ends.',
  },
  {
    id: 'in_intraday',
    category: 'Indian Intraday 5-Minute Candles (Nifty 50)',
    market: 'IN',
    filterGroup: 'IN',
    cadence: 'Realtime Kite WebSocket 5m bar aggregation + 15m REST reconciliation (2m REST fallback when Kite is off)',
    primary: 'Zerodha Kite Connect Binary WebSocket (wss://ws.kite.trade) aggregated in real time + Historical API (/instruments/historical/{token}/5minute, 25 calendar days)',
    fallback: 'Yahoo Finance /v8/finance/chart 5m range=1mo (.NS) when Kite daily session is expired or disconnected',
    detail: 'Retains 15 NSE trading days (~1,125 bars/stock, 09:15–15:25 IST) to power EMA(200), Daily EMA(5), 15m HTF trend, TTM Volatility Squeeze, CPR, ADR exhaustion, Time-of-Day Slot RVOL, and live Nifty 50 breadth + 15m index momentum; aggregates real-time WebSocket ticks in place with exact incremental volume deltas (zero interim candles), re-evaluates 10 walk-forward optimized v5 strategies live, and purges prior-day Trade Book entries at 08:30 IST.',
  },
  {
    id: 'in_ohlcv',
    category: 'Indian 1-Year Daily OHLCV & Technicals',
    market: 'IN',
    filterGroup: 'IN',
    cadence: 'Auto EOD at 19:30 IST (NSE days) + 1-click Refresh',
    primary: 'Zerodha Kite Connect split-adjusted Daily Historical API (/instruments/historical/{token}/day) across Portfolio Holdings, Watchlist, AND all 500 Nifty 500 stocks (auto-syncing NSE/BSE instrument master daily via /instruments/NSE & /instruments/BSE)',
    fallback: 'Official NSE Daily CM Bhavcopy archives (nsearchives.nseindia.com) & Yahoo Finance /v8/finance/chart (.NS / .BO) only when Kite daily session is inactive or for unresolved tickers',
    detail: 'Provides up to ~251 official split/bonus-adjusted daily OHLCV bars per Indian stock (stamped "Kite Connect 1D" when sourced from Kite) to compute all 29 technical indicators, patterns, RRG rotation, and backtests. Automatic corporate-action discontinuity detection protects Bhavcopy/Yahoo fallback series.',
  },
  {
    id: 'in_fundamentals',
    category: 'Indian Fundamental Ratios',
    market: 'IN',
    filterGroup: 'IN',
    cadence: 'Auto EOD at 19:30 IST (NSE days) + 1-click Refresh',
    primary: 'Screener.in consolidated/standalone TTM filings (with BSE search lookup & staleness guard) for portfolio, watchlist & Nifty 50 stocks, plus TickerTape bulk screener for Nifty 500',
    fallback: 'TickerTape bulk screener & Yahoo Finance quoteSummary; Screener.in also resolves Nifty 500 anomalies and syncs overlapping portfolio stocks',
    detail: 'Zerodha Kite Connect does not provide fundamental ratios or financial statements, so Screener.in and TickerTape remain active behind Meridian’s 7-gate integrity audit, physical bounds check, and quarantine guard.',
  },
  {
    id: 'nifty_rosters',
    category: 'Nifty 50 / 100 / 500 Rosters & Benchmarks',
    market: 'IN',
    filterGroup: 'IN',
    cadence: 'Auto EOD at 19:30 IST (NSE days) + live Kite price sync',
    primary: 'Zerodha Kite Connect /quote/ohlc (NSE:NIFTY 50, NSE:NIFTY 100, NSE:NIFTY 500) for live benchmark quotes + NSE Nifty Indices official constituent CSVs (niftyindices.com) & EOD index valuation archives (ind_close_all_*.csv for index P/E, P/B, Div Yield)',
    fallback: 'NSE EOD index close CSV & cached SQLite constituent roster when Kite session is inactive or upstream archives are transiently unavailable',
    detail: 'Tracks constituent membership, market cap, live Kite benchmark OHLC/change, and official NSE index P/E, P/B, dividend yield, and turnover across Nifty 50, Nifty 100, and Nifty 500.',
  },
  {
    id: 'us_equities',
    category: 'US Stocks (Holdings, Nasdaq 100 & S&P 500)',
    market: 'US',
    filterGroup: 'US',
    cadence: 'Auto EOD at 06:30 IST (post-US close) + 1-click Refresh',
    primary: 'Yahoo Finance authenticated session + crumb: /v8/finance/chart (split-adjusted 1Y OHLCV), /v7/finance/quote (batch LTP), /v10/finance/quoteSummary (TTM ratios & financials)',
    fallback: 'Nasdaq API (api.nasdaq.com) for Nasdaq 100 roster/GAAP fallback (e.g. FISV), public S&P 500 constituents CSV, and local SQLite roster fallback',
    detail: 'Zerodha Kite Connect covers Indian exchanges only (NSE/BSE), so US equities use Yahoo Finance and Nasdaq API behind Meridian’s 7-gate audit & quarantine guard, computing real US ROCE from EBIT / Capital Employed.',
  },
  {
    id: 'usd_inr_fx',
    category: 'USD / INR Exchange Rate',
    market: 'FX',
    filterGroup: 'GLOBAL',
    cadence: 'Auto-synced daily at 08:00 IST + manual refresh',
    primary: 'Yahoo Finance INR=X (/v8/finance/chart)',
    fallback: '1) Frankfurter / ECB (api.frankfurter.app) -> 2) Open Exchange Rates (open.er-api.com) -> 3) Saved SQLite rate',
    detail: 'Atomically revalues all US equity holdings, watchlists, US technical price levels (including signed MACD), and chart OHLC series across every portfolio.',
  },
  {
    id: 'global_cues',
    category: 'Global Cues (India Pre-Open Impact)',
    market: 'Global',
    filterGroup: 'GLOBAL',
    cadence: 'Auto-refreshed at 08:15 IST (trading days) + manual',
    primary: 'Zerodha Kite Connect (/quote/ohlc + 1D historical sparkline) for the 3 Indian reference indices (Nifty 50, Bank Nifty, India VIX) + Yahoo Finance /v8/finance/chart for 23 international feeds (US futures/indices, Asia, Europe, ADRs, Brent, USD/INR, DXY, US 10Y, Gold, VIX)',
    fallback: 'Yahoo Finance (^NSEI, ^NSEBANK, ^INDIAVIX) when Kite session is inactive, and last verified SQLite snapshot if a feed times out',
    detail: 'Uses official Kite quotes for Indian benchmarks when signed in, deduplicates same-day intraday Yahoo bars for global feeds, applies inverse polarity for Brent crude, USD/INR, DXY, US 10Y & VIX, estimates Nifty opening gap, and supports automated 08:15 IST WhatsApp alerts.',
  },
  {
    id: 'amfi_nav',
    category: 'Indian Mutual Fund NAVs',
    market: 'IN',
    filterGroup: 'IN',
    cadence: 'On-demand sync / daily IST schedule',
    primary: 'AMFI India official daily NAV file (portal.amfiindia.com/spages/NAVAll.txt)',
    fallback: 'Secondary AMFI mirror (www.amfiindia.com/spages/NAVAll.txt)',
    detail: 'Matches AMFI scheme codes and ISINs to update mutual fund current values, detect Direct vs Regular plans, and calculate expense-ratio drag.',
  },
  {
    id: 'derived_model',
    category: 'Derived Indicators (49) & 100-Point Model',
    market: 'IN + US',
    filterGroup: 'GLOBAL',
    cadence: 'Computed locally on every sync & profile switch',
    primary: 'Local Python & JavaScript engines (29 OHLCV technical indicators, 9 algebraic fundamental derivations, 5 customizable scoring profiles)',
    fallback: 'Displays "-" or "N/A" cleanly whenever a source input is missing or non-positive (never fabricated)',
    detail: 'Zero AI guessing in numerical indicators or scores — every technical value, derived ratio, and Buy/Hold/Sell signal is deterministic and auditable.',
  },
];

export const VALIDATION_PILLARS = [
  {
    id: 'cross_source',
    title: 'Official Exchange Feeds, Cross-Checks & Split Adjustment',
    badge: 'Kite + Multi-Source',
    summary: 'Indian prices and candles prioritize official Zerodha Kite Connect APIs when signed in, while fallback and fundamental feeds are cross-checked before reaching your tables.',
    checks: [
      'Official Zerodha Kite Connect primary path: When your daily Kite Connect session is active, Indian live quotes (opt-in binary WebSocket & REST /quote/ohlc), Nifty 50 5-minute intraday bars (merged in-place with zero interim candles), Zerodha holdings, and split-adjusted 1Y daily OHLCV candles pull directly from api.kite.trade / wss://ws.kite.trade under global rate-limit pacing.',
      '3-source India fundamental validation: Portfolio, watchlist, and Nifty 50/flagged Nifty 500 stocks pull coherent TTM P/E, P/B, ROE, ROCE, OPM, NPM, D/E, Div Yield, Promoter %, and TTM Sales/PAT Growth directly from Screener.in — auto-selecting fresher TTM standalone filings over stale consolidated shells, deriving 4-quarter TTM when annual P&L omits TTM, and flagging one-off Other Income distortions.',
      'Automatic stock-split, bonus & demerger adjustment: Kite Connect daily bars arrive split-adjusted; for NSE Bhavcopy and Yahoo fallback series, 1.5x–10x corporate-action jumps are detected and retroactively rescaled, and Gate 7 scans every stored chart for unadjusted split cliffs.',
      'Full NSE instrument series coverage: Bhavcopy fallback ingestion includes EQ, BE, BZ, SM, ST, plus RR (REITs like BIRET & EMBASSY) and IV (InvITs) so REITs get full 251-bar technicals instead of 1-bar stubs.',
    ],
  },
  {
    id: 'math_invariants',
    title: 'Textbook Mathematical & Structural Invariants',
    badge: '49 Indicators Verified',
    summary: 'Every technical and derived fundamental indicator is audited against textbook formulas and mathematical domain bounds across all canonical tracked stocks.',
    checks: [
      'Independent textbook verification: SMA 20/50/200, Wilder RSI (14), Wilder ADX (14), ATR (14), MACD (12/26/9), Bollinger Bands (20, 2), ROC (14), Williams %R, and 20D annualized HV match independent calculations to the decimal.',
      'Strict indicator conventions: StochRSI uses 3-period SMA %K smoothing (matching TradingView 14,14,3); Ichimoku Cloud bias strictly requires >= 78 bars for the 26-period shifted Senkou cloud.',
      'Domain & ordering bounds: Oscillators are verified inside [0, 100] (RSI, MFI, StochRSI, UO, ADX, DI, Aroon, Donchian %), [-100, 0] (Williams %R), and [-1, 1] (CMF 20); bands enforce Lo <= Up; price levels enforce lo52 <= LTP <= hi52 and SL < S1 < LTP < R1.',
      'Live LTP synchronization: Every live price update resyncs 52W High/Low, From High/Low %, ROC (14D), 1M/3M/6M/1Y returns, Williams %R, Donchian %, Ichimoku Cloud bias, SuperTrend/PSAR direction, Trend label, and stop-loss anchors so cached candle metrics never drift behind live LTP.',
    ],
  },
  {
    id: 'scoring_guards',
    title: 'Canonical Master, Quarantine Circuit Breaker & Scoring Guards',
    badge: '7 Live DB Gates',
    summary: 'All views hydrate from one canonical market_instruments store protected by an automated write-time quarantine breaker and 7 post-sync audit gates.',
    checks: [
      'Single canonical truth & exact Fund + Tech = Total parity: Portfolio, Watchlist, Nifty 50/100/500, and US index views hydrate from market_instruments with exact F+T=Total parity across all 5 scoring profiles (Balanced, GARP, Deep Value, Momentum, Quality & Dividend).',
      'Write-time Bad-Data Quarantine Circuit Breaker: Blocks mass N/A scraper wipeouts, short OHLCV overwrites, impossible physical bounds (OPM > 100%, Div Yield > 40%, Promoter > 100%), and unsubstantiated >=5x multi-ratio scale jumps — preserving last verified ratios and surfacing a guard pill.',
      'Bank, ETF & governance rules: Banks/NBFCs are exempt from industrial D/E & ROCE penalties; ETFs receive a neutral 50% fundamental baseline (30/60) with a Hold floor for GOLDBEES; governance caps (MISHTANN <= 18, TTML <= 22, ASIANTILES <= 40, MOREPENLAB-BE <= 54) persist across all profiles.',
      'Fundamental contradiction guards: Positive P/E contradicting GAAP TTM net losses is corrected to Negative; loss-maker positive PAT growth is suppressed to Loss; US ROCE is calculated from real EBIT / Capital Employed and never copied from ROE.',
    ],
  },
  {
    id: 'security_evals',
    title: 'Network Hygiene, FX Parity & Automated Regression Suite',
    badge: '7 Gates & 124 Evals',
    summary: 'Every ingestion path, live audit gate, encryption boundary, and UI surface is guarded against corrupt feeds, currency mismatches, and regressions.',
    checks: [
      'Consistent USD / INR scaling everywhere: Price-denominated US technicals (SMAs, EMAs, Bollinger, Keltner, Donchian, VWAP, SuperTrend, PSAR, Ichimoku, S1/R1/SL, and signed MACD Line & Histogram) scale proportionally across Technicals, Compare, Sector Peers, Stock Drawer, and Exports.',
      'Strict outbound feed & credential security: All external fetchers enforce HTTPS-only, explicit host allowlists, DNS-pinned SSRF blocks, response byte caps, Kite API rate-limit pacing (360ms historical / 1,050ms quote chunks), and HKDF-SHA256 + AAD AES-256-GCM encryption for stored broker & channel secrets.',
      '7-Gate Live Integrity Audit + Anomaly Alerts: Automatically verifies canonical coverage, cross-table parity, score conservation, accounting invariants, OHLCV recomputation parity, freshness/canary checks, and split-cliff continuity after every sync — surfacing live health in the top bar.',
      'Automated 124-test eval suite across 17 suites (npm run eval:full): Re-validates domain math, Kite Connect parsers/binary WebSocket decoder, 10 intraday v5 strategies, Python pipelines, canonical DB parity, static security & cross-device responsive invariants, and live HTTP API smoke tests on every update.',
    ],
  },
];

export const DERIVED_FORMULA_REFERENCE = [
  { name: 'Implied EPS', formula: 'Price / P/E', note: 'Only computed when P/E > 0 and Price > 0.' },
  { name: 'Book Value / Share (BVPS)', formula: 'Price / P/B', note: 'Only computed when P/B > 0 and Price > 0.' },
  { name: 'Earnings Yield', formula: '(100 / P/E) %', note: 'Inverse of P/E; useful to compare equities against bond yields.' },
  { name: 'PEG Ratio', formula: 'P/E / PAT Growth %', note: 'Uses 1-year / TTM PAT growth when positive (not 3–5Y consensus CAGR).' },
  { name: 'Graham Number', formula: 'sqrt(22.5 * EPS * BVPS)', note: 'Benjamin Graham defensive valuation ceiling (15x P/E x 1.5x P/B).' },
  { name: 'Graham Margin of Safety', formula: '((Graham # - Price) / Price) %', note: 'Expressed as upside/downside vs current price.' },
  { name: 'P/E to ROE', formula: 'P/E / ROE %', note: 'Valuation multiple per unit of return on equity (lower is cheaper).' },
  { name: 'Dividend Payout (est.)', formula: '(Div. Yield % * P/E) %', note: 'Algebraic identity: (DPS/P * 100) * (P/EPS) = DPS/EPS %; numeric value capped at 999% for screening and displayed as >200% when above 200%.' },
  { name: 'Operating Leverage Spread', formula: 'PAT Growth % - Rev. Growth %', note: 'Positive spread indicates expanding net profitability on revenue growth.' },
  { name: 'US ROCE', formula: 'EBIT / (Total Equity + Total Debt)', note: 'Computed from Yahoo Finance income statement & balance sheet.' },
];

export const METHODOLOGY_NOTES = [
  {
    title: 'Upstream Reporting Conventions (TTM vs Forward)',
    body: 'Indian portfolio & watchlist fundamentals prioritize Screener.in trailing twelve-month (TTM) consolidated/standalone filings (with TickerTape bulk screening + Screener anomaly tie-breaks across Nifty 500); US fundamentals use Yahoo Finance trailing twelve-month (TTM) GAAP figures. Small differences compared with another broker portal can occur if that portal displays forward P/E, annual FY ratios, or non-GAAP adjusted EPS.',
  },
  {
    title: 'Derived Ratio Conventions',
    body: 'PEG uses 1Y/TTM PAT growth rather than multi-year analyst consensus estimates, and Graham MoS reports percentage upside relative to current price ((Graham # - Price) / Price). Whenever a required input is missing or negative (for example, loss-making P/E), derived ratios display "-" instead of extrapolating.',
  },
  {
    title: 'Technical Seeding & Short-History Listings',
    body: 'EMAs seed from the opening candle of the 1-year series. Over standard ~250-bar histories, convergence error vs. SMA-seeded EMA is under 0.00001; only very recent listings (<60 bars) can show minor variance. Ichimoku Cloud bias requires at least 78 daily bars; 50/200 Golden/Death Cross requires at least 200 bars.',
  },
  {
    title: 'Intraday 5-Minute Candle & Live Refresh Hygiene',
    body: 'Kite WebSocket auto-connects at 09:00 IST when NSE pre-market begins (through 15:35 IST). During regular NSE trading hours (09:15–15:25 IST), real-time WebSocket ticks and 15-minute REST reconciliation (or 2-minute fallback pulls) update only the single active 5-minute bar bucket in-place (ts % 300 === 0) so interim partial candles never appear on the chart. History retains 15 IST trading days (~1,125 bars/stock), all 10 v5 strategies evaluate causally bar-by-bar without look-ahead bias, Target-Met trade-book closures are highlighted automatically, and prior-day trade-book rows purge at 08:30 IST.',
  },
  {
    title: 'Honest Scope & Analytics Disclaimer',
    body: 'Meridian uses official Zerodha Kite Connect APIs for Indian live quotes, WebSocket streaming, Nifty 50 5m intraday candles, holdings, and split-adjusted 1D daily history (when signed in), and cross-validates fundamentals and US data against NSE, AMFI, TickerTape, Screener.in, Yahoo Finance, Nasdaq, and ECB/Frankfurter plus 7 deterministic integrity gates — it is not audited against paid institutional terminals (Bloomberg, FactSet, S&P Capital IQ) or raw PDF exchange filings. All scores and signals are rule-based analytics for personal research and education, not SEBI-registered investment advice.',
  },
];
