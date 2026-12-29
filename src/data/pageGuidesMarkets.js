// Step-by-step guidebooks and benefits for Markets workspaces (Indices & Scanners, IPOs, Corporate Actions, Earnings, Holidays).

export const MARKETS_PAGE_GUIDES = {
  globalcues: {
    id: 'globalcues',
    title: 'Global Cues & India Pre-Open Impact',
    group: 'Markets',
    tagline: 'See how overnight US, live Asian, European, India ADR, crude oil, USD/INR, and VIX moves may shape the NSE opening bell, auto-updated daily at 08:15 IST.',
    summary:
      'Every NSE trading day at 08:15 IST (exactly 1 hour before the 09:15 IST Indian market open), Meridian synthesizes 23 live global benchmarks across 5 macro pillars into a -100 to +100 India Opening Score, indicative Nifty 50 gap range, 8 Indian sector biases, and your personal Indian portfolio opening exposure.',
    benefits: [
      { title: 'Automatic 08:15 IST pre-open & WhatsApp briefing', detail: 'Refreshes automatically 1 hour before the NSE opening bell (after the 08:00 IST USD/INR FX sync) on Indian trading days, with optional WhatsApp delivery via Meta Cloud API, Twilio, or 1-click share.' },
      { title: 'Correct macro polarity for India', detail: 'Treats falling Brent crude, calmer VIX, softer DXY, and firmer INR as India tailwinds rather than naive green/red percentages.' },
      { title: 'Sector & personal portfolio impact', detail: 'Translates global moves and NYSE ADRs (HDFC, ICICI, Infosys, Wipro) into expected opening tailwinds and headwinds across your own Indian holdings.' },
      { title: 'Actionable pre-open playbook', detail: 'Combines cross-pillar confidence with session tone guidance so you avoid chasing extended gaps or getting caught off-guard by macro headwinds.' },
    ],
    steps: [
      { title: 'Check the Composite Score & Indicative Nifty Gap', detail: 'Start at the Opening Gauge (-100 to +100) and Indicative Nifty 50 Gap card to see whether global cues point to a gap-up, flat, or weak NSE open.' },
      { title: 'Read the Session Tone & Top Drivers', detail: 'Review the Expected Session Tone playbook alongside the ranked Key Opening Tailwinds and Headwinds to see what is driving the bias.' },
      { title: 'Inspect the 5 Macro Pillars', detail: 'Compare US Futures, Asia Live, India Offshore ETFs/ADRs, Crude/USD-INR/Yields, and VIX/Europe to check whether global markets agree or conflict.' },
      { title: 'Review Indian Sector & Portfolio Exposure', detail: 'Scan the 8 NSE sector cards and click any highlighted holding in Your Indian Portfolio Opening Exposure to inspect stops and levels before 09:15 IST.' },
      { title: 'Configure WhatsApp Alerts or Refresh on Demand', detail: 'Use the WhatsApp Morning Alert bar to connect Meta Cloud API / Twilio or copy/send today’s brief, click Refresh live cues anytime, or browse Saved Pre-Open Snapshot History.' },
    ],
    proTips: [
      'USD/INR automatically refreshes every morning at 08:00 IST right before the 08:15 IST Global Cues run.',
      'You can enable automated morning WhatsApp alerts directly from the bar on this page or under Profile → Automated IST Scheduler.',
    ],
    relatedTabs: ['intraday', 'brief', 'indices', 'profile'],
  },
  intraday: {
    id: 'intraday',
    title: 'Intraday 5-Min Desk · Nifty 50',
    group: 'Markets',
    tagline: 'Realtime Kite WebSocket 5-minute candlesticks (auto-on 09:00 IST pre-market) for all 50 Nifty 50 stocks, 15-day multi-week history, 10 walk-forward optimized v5 strategies, and Target-Met Trade Book.',
    summary:
      'Stream official Zerodha Kite Connect binary WebSocket ticks automatically from 09:00 IST NSE pre-market into exact 5-minute OHLCV candles across all 50 Nifty 50 stocks with 15 trading days of history (~1,125 bars/stock) powering EMA(200), 5-day Daily EMA, 15m HTF trend, TTM Volatility Squeeze, CPR, ADR exhaustion, Time-of-Day Slot RVOL, and live Nifty 50 breadth + 15m tape momentum. Zoom across 1D–15D, hover any bar for OHLCV + IST datetime, switch across 10 walk-forward optimized v5 strategies, and track highlighted Target-Met closures in a daily Trade Book that clears automatically at 08:30 IST.',
    benefits: [
      { title: 'Realtime Kite WebSocket 5m bar aggregation & live strategy ticks', detail: 'Auto-connects at 09:00 IST pre-market and aggregates official wss://ws.kite.trade ticks directly into exact 09:15–15:25 IST 5-minute bars (zero interim candles) with real incremental bar volume and live browser strategy re-evaluation, falling back smoothly to 2-minute REST pulls when Kite is inactive.' },
      { title: '15-day history with 1D–15D viewport, zoom, pan & OHLCV hover', detail: 'Retains 15 NSE trading days (~1,125 bars/stock) to warm up EMA(200), Daily EMA(5), 15m HTF trend, CPR, and 12-day Time-of-Day Slot RVOL, with a crisp 3D default chart viewport, 1D/3D/5D/10D/15D switching, wheel/pinch zoom, and exact OHLCV hover tooltips.' },
      { title: '10 walk-forward & MIS-charge optimized v5 strategies', detail: 'Compare Alpha Consensus (10-pillar flagship including Gap-Fill, 1-or-2-Bar PDH/PDL & 3D Swing Sweeps, ORB Trap & BB/±2.05σ VWAP Exhaustion), Trend Sniper (low-DD 9-pillar), Opening Gap-Fill, Fresh TTM Squeeze, AM SuperTrend + 15m HTF, VWAP Reclaim, Tight CPR Breakout, 15m ORB Failure Trap, AM MACD + VWAP, and Range-Regime BB + VWAP-SD with 15D 50-stock Win Rate, Net Return %, and Profit Factor.' },
      { title: 'Target-Met Trade Book with 08:30 IST auto-purge', detail: 'Captures every BUY, SELL, and exit outcome, distinctly highlights TARGET HIT successful closures (with a 1-click Target-Met filter), computes exact Zerodha MIS brokerage & taxes, and deletes prior-day rows automatically at 08:30 IST the next morning.' },
      { title: 'Post-Day Intraday Forensic Analysis & Markdown Debrief', detail: 'Diagnoses every session across your logged Trade Book or any of the 10 strategies over all 15 retained Nifty 50 trading days — classifying market tape regime, Nifty 50 VWAP breadth shifts, MFE/MAE & profit giveback, post-stop follow-through, setup/window/sector attribution, What Worked vs What Did Not Work & Why, and 1-click .md debrief export.' },
    ],
    steps: [
      { title: 'Choose a v5 Intraday Strategy', detail: 'Compare the 15D 50-stock Net Return %, Win Rate, and Profit Factor across all 10 walk-forward optimized strategy cards (starting with Alpha Consensus or low-DD Trend Sniper) or switch directly via the Strategy on Chart dropdown.' },
      { title: 'Pick any Nifty 50 stock from the Live Scanner', detail: 'Filter the scanner by All, BUY bias, SELL bias, or Today signals, and click any symbol to inspect its 5-minute candlestick chart and live Nifty 50 breadth reading.' },
      { title: 'Zoom, pan & hover candles across 1D, 3D, 5D, 10D, or 15D', detail: 'Use 1D–15D window buttons, EMA 200 / CPR overlay toggles, Zoom In/Out, Ctrl/Cmd+wheel, or 2-finger touch pinch, and hover/touch any bar for exact Open/High/Low/Close/Volume, IST datetime, VWAP, EMA 200, CPR, PDC, and signal SL/Target.' },
      { title: 'Auto-stream live from NSE Pre-Market (09:00 IST)', detail: 'When your daily Zerodha Kite Connect session is active, WS: Live turns on automatically at 09:00 IST when NSE pre-market begins (through 15:35 IST) for sub-second tick updates, 5-minute bar aggregation, and live strategy re-evaluation (with 15-min REST reconciliation, or 2-min Auto-Pull fallback when Kite is off). Manual WS toggles are respected for the rest of the day.' },
      { title: 'Track Target-Met closures in the Daily Trade Book', detail: 'Review all logged BUY/SELL entries and highlighted TARGET HIT closures, filter by Target-Met / status / strategy, run Scan All 10 Strategies, export CSV, or click any row to jump directly to its chart — prior-day rows auto-purge at 08:30 IST.' },
      { title: 'Debrief the session in Post-Day Intraday Analysis', detail: 'Click Post-Day Analysis (or scroll below the Trade Book) to inspect the Session Grade, Nifty 50 tape regime, What Worked vs What Did Not Work & Why, setup/side/window/sector/10-strategy attribution, and trade-by-trade root causes across any of the 15 retained sessions, or export a .md debrief.' },
    ],
    proTips: [
      'When your daily Zerodha Kite Connect session is active, 15 trading days of official 5m history backfill automatically and live wss://ws.kite.trade ticks update active 5m candles and strategy evaluations in real time.',
      'Use Alpha Consensus for maximum 10-pillar net return or Trend Sniper for low-drawdown 9-pillar trend, liquidity-sweep & range entries with zero overnight gap-fade exposure; toggle EMA 200 and CPR to inspect multi-day structure.',
    ],
    relatedTabs: ['globalcues', 'optionchain', 'indices', 'technicals'],
  },
  optionchain: {
    id: 'optionchain',
    title: 'Nifty & BankNifty Option Chain & Deep Analysis',
    group: 'Markets',
    tagline: 'Official Kite NFO Option Chain for NIFTY 50 & BANKNIFTY with real-time Black-Scholes IV, Greeks, Max Pain, OI Walls, Dealer Net GEX, 25Δ IV Skew, and spot-derived scenario playbooks.',
    summary:
      'Analyze live NIFTY 50 and BANKNIFTY derivatives positioning directly from official Zerodha Kite Connect NFO quotes across all active weekly and monthly expiries. Every refresh computes Black-Scholes Implied Volatility and Greeks (Delta, Gamma, Theta, Vega), Overall/Near-Spot/Volume PCR, Call Resistance & Put Support OI Walls, Max Pain payout curve, Dealer Net Gamma Exposure (GEX) & Gamma Flip, ATM Straddle 1σ expected move from current spot, Futures Basis & Annualized Carry, 25-Delta IV Skew, 6 spot-derived institutional insights, and 3 read-only educational payoff playbooks.',
    benefits: [
      { title: 'Spot-anchored institutional positioning in one view', detail: 'Combines live Index Spot, Nearest Future Basis, India VIX regime, ATM Straddle 1σ expected move, and a 6-pillar Composite Derivatives Bias score (−100 to +100) so you read the full derivatives picture in seconds.' },
      { title: 'Dealer Gamma (GEX), Max Pain & OI Wall Guardrails', detail: 'Reveals whether dealers are in Positive Gamma (volatility compression and pinning) or Negative Gamma (breakout acceleration), along with exact Support/Resistance OI walls and Max Pain pull.' },
      { title: 'Interactive SVG visualizations & Strike Inspector', detail: 'Switch across OI Walls, IV Smile & Skew, and Dealer Net GEX + Max Pain charts, or click any strike row in the symmetric Calls | Strike | Puts table to inspect full Greeks, Intrinsic vs Time Value, and Bid/Ask liquidity.' },
      { title: '1-click CSV & Markdown Deep Analysis export', detail: 'Export the live option chain grid as CSV or download a complete Markdown (.md) derivatives brief covering spot, expected range, key walls, insights, and playbooks.' },
    ],
    steps: [
      { title: 'Pick NIFTY 50 or BANKNIFTY & an Active Expiry', detail: 'Toggle between NIFTY 50 and BANKNIFTY in the top toolbar, choose any active weekly or monthly expiry (with DTE count), and set your strike window (±10, ±15, or ±20 strikes around ATM).' },
      { title: 'Read the Spot, Futures, VIX & Expected Move Strip', detail: 'Check live Spot vs Nearest Future basis, India VIX volatility regime, and the ATM Straddle 1σ expected move corridor to calibrate realistic expiry range expectations.' },
      { title: 'Check the Composite Bias Score & Deep Derived Insights', detail: 'Inspect the 6-pillar scorecard and the 6 "What Can Be Derived From Current Spot & Option Chain" insight cards to spot OI wall traps, Max Pain gravity, and IV skew extremes.' },
      { title: 'Explore OI Walls, IV Smile & Dealer GEX Charts', detail: 'Use the interactive 3-tab SVG charts to visualize Call vs Put OI concentration, Put-Call IV skew curvature, and positive vs negative Dealer GEX strikes relative to Spot.' },
      { title: 'Inspect Strikes & Toggle Greeks in the Option Chain Table', detail: 'Toggle Greeks (Δ Γ Θ) or Bid/Ask columns, use Jump ATM to recenter on spot, click any strike row for a side-by-side CE/PE deep inspector, or export CSV / Markdown report.' },
    ],
    proTips: [
      'When Dealer Net GEX is strongly positive and Spot sits near Max Pain inside major OI walls, iron-condor / mean-reversion regimes typically outperform breakout chasing.',
      'Near-Spot PCR (±8 strikes around ATM) often reacts faster to institutional intraday shifts than total chain OI PCR, which can be anchored by far-OTM round-number hedges.',
    ],
    relatedTabs: ['intraday', 'globalcues', 'indices', 'intelligence'],
  },
  indices: {
    id: 'indices',
    title: 'Indices & Market Scanners',
    group: 'Markets',
    tagline: 'Monitor 1,018 India (Nifty 50/100/500) & US (Nasdaq 100/S&P 500) stocks with Breadth Regime, 41-Factor Screener, Pattern Scanner, Sector RRG, and 1Y Backtester.',
    summary:
      'Go beyond your current portfolio and scan the broader Indian and US markets. Track Nifty 50/100/500 and Nasdaq 100/S&P 500 with live prices and full indicators, diagnose overall market regime, run custom 41-factor queries, spot breakouts, map sector rotation (RRG), and backtest multi-factor strategies over 1 year.',
    benefits: [
      { title: 'Discover high-conviction ideas beyond holdings', detail: 'Screen 1,018 Indian and US stocks using the same 49 indicators and 100-point scoring engine used on your portfolio.' },
      { title: 'Read market weather before buying', detail: 'Breadth & Regime shows % of stocks above 50/200 DMA, Advance/Decline ratio, and Bull vs. Distribution regime.' },
      { title: 'Validate strategies with data', detail: '1Y Strategy Backtester compares your custom multi-factor rule set directly against a cap-weighted Nifty 50 benchmark.' },
      { title: 'One-click watchlist & comparison', detail: 'Add promising scanner discoveries to your Watchlist or inspect their full chart and drawer immediately.' },
    ],
    steps: [
      { title: 'Browse India or US Index Monitors', detail: 'Start on Nifty 50/100/500 or Nasdaq & S&P 500 to filter by index tier, sector, signal, or view the interactive index Treemap.' },
      { title: 'Check Market Breadth & Regime', detail: 'Open Breadth & Regime to judge overall India and US market health (% > 200 DMA, new highs vs. lows, sector breadth heatmap).' },
      { title: 'Build custom queries in 41-Factor Screener', detail: 'Open 41-Factor Screener, pick a preset or type rules like "ROE > 18 AND PE < 25 AND ABOVE_SMA200 = 1", and save your screen for automated alerts.' },
      { title: 'Scan breakouts, sector rotation & backtests', detail: 'Use Pattern Scanner for setups, Sector RRG to find Leading/Improving sectors, and 1Y Backtester to simulate rule-based baskets.' },
      { title: 'Add winners to Watchlist', detail: 'Click any row to inspect full details or click Add to Watchlist to track it alongside your portfolio.' },
    ],
    subGuides: {
      india: {
        id: 'india',
        label: 'Nifty 50/100/500',
        summary: 'Full fundamental, technical, and live-price monitor for Nifty 50, Nifty 100, and Nifty 500 constituents with owned/watchlist badges and Treemap view.',
        benefits: [
          { title: 'See owned vs. unowned leaders', detail: 'Badges show which index stocks you already hold or watch so you can spot unowned sector leaders immediately.' },
          { title: 'Customizable columns & scoring', detail: 'Show/hide indicators and apply your custom 100-point scoring weights across all 500 stocks.' },
        ],
        steps: [
          { title: 'Switch between Nifty 50, 100, and 500', detail: 'Use the index pills and optional sector, signal, or Owned/Unowned filters.' },
          { title: 'Toggle Table or Treemap view', detail: 'Inspect the sortable grid or switch to Treemap to visualize index leadership.' },
          { title: 'Refresh prices or click any stock', detail: 'Click Refresh Prices to pull latest quotes, or click any ticker for its full drawer, chart, or Watchlist add.' },
        ],
      },
      us: {
        id: 'us',
        label: 'Nasdaq & S&P 500',
        summary: 'Monitors Nasdaq 100 and S&P 500 US stocks with live USD/INR prices, fundamentals, technicals, and composite scores.',
        benefits: [
          { title: 'Seamless USD & INR viewing', detail: 'View US index leaders in USD or INR using your live USD/INR FX rate.' },
          { title: 'Same 100-point lens across borders', detail: 'Compare US megacaps and Indian leaders using identical quality, valuation, and trend scores.' },
        ],
        steps: [
          { title: 'Choose Nasdaq 100 or S&P 500', detail: 'Switch between Nasdaq 100 and S&P 500, and filter by sector, signal, or search by ticker or company name.' },
          { title: 'Sort by score, return, or valuation', detail: 'Rank US constituents by Meridian Score, P/E, ROE, or 1Y return to spot top ideas.' },
          { title: 'Inspect details or add to Watchlist', detail: 'Hover company names for business descriptions or click any row for full ratios, 1Y chart, and Watchlist add.' },
        ],
      },
      breadth: {
        id: 'breadth',
        label: 'Breadth & Regime',
        summary: 'Market-wide internal health dashboard across Nifty 500, Nifty 50, S&P 500/Nasdaq 100 showing % above 20/50/200 DMA, A/D ratio, RSI distribution, and regime score.',
        benefits: [
          { title: 'Avoid buying blindly into weak internals', detail: 'Distinguishes healthy broad bull trends from narrow distribution phases where most stocks are falling.' },
          { title: 'Spot early breadth thrusts', detail: 'Tracks % above 20/50/200 DMA and New Highs vs. New Lows to time aggressive vs. defensive deployment.' },
        ],
        steps: [
          { title: 'Check the Regime Health Score (0–100)', detail: 'Compare India Nifty 500 vs. US market breadth scores and regime labels.' },
          { title: 'Scan the Sector Breadth Heatmap', detail: 'Spot which sectors have the highest % of stocks trading above their 50 & 200 DMA.' },
          { title: 'Align position sizing with regime', detail: 'Deploy aggressively in broad Bull regimes and favor hedges or quality leaders during Weak/Distribution regimes.' },
        ],
      },
      screener: {
        id: 'screener',
        label: '41-Factor Screener',
        summary: 'Multi-factor rule builder & expression engine across all 1,018 India + US stocks supporting 41 fundamental, technical, and derived metrics.',
        benefits: [
          { title: 'Combine quality + valuation + trend', detail: 'Filter by metrics like ROE, ROCE, PEG, Graham MoS, Debt/Equity, RSI, ADX, TTM Squeeze, and % vs SMA 200 together.' },
          { title: 'Save & schedule screens', detail: 'Save custom screens and enable scheduled alerts so Meridian notifies you when new matches appear.' },
        ],
        steps: [
          { title: 'Pick a universe & preset (or add rules)', detail: 'Choose ALL, Nifty 50/100/500, or US Nasdaq/S&P 500, then click a preset or add rules / type an expression.' },
          { title: 'Run Screen & sort matches', detail: 'Click Run Screen and sort results by Composite Score, ROE, P/E, or 1Y Return.' },
          { title: 'Save Screen for recurring alerts', detail: 'Give your query a name and click Save Screen (optionally enabling alert notifications).' },
        ],
      },
      scanner: {
        id: 'scanner',
        label: 'Pattern Scanner',
        summary: 'Scans all 500 Nifty stocks for active technical setups (52W High, R1 Breakout, BB Squeeze, Golden Cross, Oversold) and 16 chart patterns.',
        benefits: [
          { title: 'Find breakouts in seconds', detail: 'Replaces hours of manual chart flipping by ranking highest-confidence bullish/bearish patterns with sparklines.' },
          { title: 'Combine technicals with quality floors', detail: 'Layer minimum Meridian Score, ROE, and max P/E floors so you only trade fundamentally sound setups.' },
        ],
        steps: [
          { title: 'Filter by setup, pattern, or bias', detail: 'Combine technical setup filters with fundamental floors (Min Score, Min ROE, Max P/E).' },
          { title: 'Inspect sparklines & key levels', detail: 'Click any matched stock to open its full chart and verify breakout volume and risk/reward.' },
          { title: 'Save top setups to Watchlist', detail: 'Add confirmed breakout candidates to your Watchlist with target entry and stop-loss levels.' },
        ],
      },
      rotation: {
        id: 'rotation',
        label: 'Sector RRG',
        summary: 'Relative Rotation Graph (RRG) plotting Nifty 500 sectors across Leading, Weakening, Lagging, and Improving quadrants with 4-week momentum trails (5 weekly checkpoints).',
        benefits: [
          { title: 'Catch sector leadership shifts early', detail: 'Sectors rotating clockwise from Lagging → Improving → Leading often precede multi-month sector outperformance.' },
          { title: 'Overlay your portfolio weights', detail: 'Each sector shows your current portfolio weight % so you spot exposure to Weakening/Lagging groups.' },
        ],
        steps: [
          { title: 'Read the 4 quadrants', detail: 'Leading (top-right) = strong trend + rising momentum; Improving (top-left) = turning up; Weakening (bottom-right) = losing steam; Lagging (bottom-left) = underperforming.' },
          { title: 'Inspect sector trails & leaders', detail: 'Hover or tap any sector dot or table row (scroll horizontally on phones) to pin its 4-week trail, 1M/3M/1Y returns, and top-scoring constituent leaders.' },
          { title: 'Compare against your portfolio weights', detail: 'Check if you are heavily overweight Weakening/Lagging sectors and explore Improving/Leading leaders.' },
        ],
      },
      backtest: {
        id: 'backtest',
        label: '1Y Backtester',
        summary: 'Simulates an equal-weight strategy portfolio of the top N Nifty stocks matching your fundamental + technical filters over the past 1 year vs. Nifty 50.',
        benefits: [
          { title: 'Evidence-based rule design', detail: 'Measures strategy return, Alpha vs. Nifty 50, Sharpe ratio, Max Drawdown, and win months before putting capital to work.' },
          { title: 'Compare rebalance frequencies', detail: 'Test Hold vs. Monthly vs. Quarterly rebalancing to see how turnover affects net performance.' },
        ],
        steps: [
          { title: 'Configure factor criteria & rebalance cadence', detail: 'Set universe, Min Score/ROE, Max P/E/DE, Above SMA 200, Top N stocks, and Hold / Monthly / Quarterly rebalancing.' },
          { title: 'Run 1Y Backtest', detail: 'Compare the strategy equity curve, Alpha, Sharpe, and Max Drawdown against the Nifty 50 benchmark.' },
          { title: 'Audit individual contributors', detail: 'Inspect the selected stock table to verify returns came from broad breadth rather than a single lucky outlier.' },
        ],
      },
    },
    proTips: [
      'Hover over any company name across all 1,018 India & US index stocks to read curated business descriptions, and check the green Shield badge in the header for 7-Gate canonical parity across Indices and Portfolio.',
    ],
    relatedTabs: ['watchlist', 'compare', 'fundamentals', 'technicals'],
  },

  ipos: {
    id: 'ipos',
    title: 'IPO Calendar',
    group: 'Markets',
    tagline: 'Track open, upcoming, closed, and recently listed India (Mainboard/SME/InvIT) & US IPOs with price bands, GMP, subscription demand, and automated 08:20 IST YouTube video reviews.',
    summary:
      'Stay ahead of primary market opportunities across India and the US. Inspect issue sizes, lot minimums, live QIB/NII/Retail subscription demand, indicative GMP, RHP strengths/risks, and daily 08:20 IST YouTube IPO video analyses (Vibhor Varshney verdicts, expected listing gains, listing-day strategies, and red flags).',
    benefits: [
      { title: 'Daily 08:20 IST YouTube IPO video analysis', detail: 'Automatically scans @VibhorVarshney every morning against listed India IPOs and attaches transcript-backed verdicts (Apply / Wait Day 3 / Avoid), expected listing gains, listing-day plans, and direct YouTube links.' },
      { title: 'Live demand & GMP context', detail: 'Track QIB, NII, and Retail subscription multiples alongside indicative grey-market premium before applying.' },
      { title: 'Balanced due diligence', detail: 'Displays Fresh Issue vs. OFS split, valuation, video & RHP strengths, and key red flags side by side — not just GMP hype.' },
    ],
    steps: [
      { title: 'Filter by status, market, board or video reviews', detail: 'Switch between Open, Upcoming, and Closed/Listed, or click Filter Video Reviews to isolate IPOs with analyzed YouTube verdicts.' },
      { title: 'Expand an IPO card', detail: 'Inspect the Analyst Video Review panel (verdict, listing gain outlook, listing-day strategy, positives & red flags), timeline dates, lot size, and Fresh vs. OFS split.' },
      { title: 'Trigger on-demand YouTube scans anytime', detail: 'Click Scan IPO Videos in the header (or let the 08:20 IST morning scheduler run automatically) to check for newly posted review or listing-day strategy videos.' },
    ],
    proTips: [
      'Past-close IPOs are automatically archived after 14 days so the calendar stays fresh and focused, while video analyses remain preserved across calendar refreshes.',
    ],
    relatedTabs: ['brief', 'actions', 'watchlist'],
  },

  actions: {
    id: 'actions',
    title: 'Corporate Actions',
    group: 'Markets',
    tagline: 'Upcoming dividends, stock splits, bonus issues, rights, and buybacks mapped to your holdings.',
    summary:
      'Track confirmed and estimated corporate actions across Indian and US equities, automatically highlighting actions that impact stocks in your portfolio along with estimated dividend payouts.',
    benefits: [
      { title: 'Never miss an ex-date', detail: 'Shows exact ex-date, record date, pay date, and per-share payout sorted chronologically.' },
      { title: 'Instant portfolio payout math', detail: 'Multiplies per-share dividends by your held quantity to show expected cash inflow.' },
    ],
    steps: [
      { title: 'Review portfolio-matched actions', detail: 'Inspect confirmed and estimated events matched directly against your current India and US holdings.' },
      { title: 'Filter by action type', detail: 'Filter by All events, Dividends, Bonus / Split, Earnings, or Other.' },
      { title: 'Adjust tax lots after splits/bonuses', detail: 'After a split or bonus ex-date, visit Tax & ITR → Cost-Basis Adjuster to rescale your open tax lots cleanly.' },
    ],
    proTips: [
      'Dividend corporate actions automatically enrich your 12-month projected payout calendar on the Tax & ITR → Dividends tab.',
    ],
    relatedTabs: ['tax', 'earnings', 'brief', 'holdings'],
  },

  earnings: {
    id: 'earnings',
    title: 'Earnings Calendar & Log',
    group: 'Markets',
    tagline: 'Track upcoming quarterly result dates and build your own beat/inline/miss earnings journal.',
    summary:
      'Keep a structured quarterly results log for your portfolio companies. Track upcoming result dates, record Revenue/PAT YoY growth, tag verdicts (Beat, Inline, Miss), and capture key management commentary.',
    benefits: [
      { title: 'Build institutional memory', detail: 'Reviewing 4 consecutive quarters of your own Beat/Miss notes reveals thesis acceleration or drift far better than headlines.' },
      { title: 'Stay ready ahead of volatile result days', detail: 'Know which holdings report next so you avoid surprises or tighten stop-losses consciously.' },
    ],
    steps: [
      { title: 'Check upcoming result dates', detail: 'Review scheduled earnings dates synced from corporate actions at the top.' },
      { title: 'Log a quarterly result note', detail: 'Select a holding, enter the quarter (e.g., Q3 FY27), result date, verdict (Upcoming / Beat / Inline / Miss), Revenue & PAT YoY %, and commentary.' },
      { title: 'Review Beat vs. Miss history', detail: 'Scan logged quarterly notes chronologically or click any stock symbol to open its full research drawer.' },
    ],
    proTips: [
      'Pair Earnings notes with each stock’s Filing & Thesis-Drift Vault inside the Stock Drawer to track promoter pledge, CFO/PAT, and guidance changes.',
    ],
    relatedTabs: ['pulse', 'fundamentals', 'actions', 'brief'],
  },

  holidays: {
    id: 'holidays',
    title: 'Market Holidays & Hours',
    group: 'Markets',
    tagline: 'Live NSE/BSE and NYSE/NASDAQ session clocks plus complete annual exchange holiday calendars.',
    summary:
      'Check whether Indian and US equity markets are currently open, pre-market, or closed (in both IST and US ET), and browse upcoming official exchange holidays and special sessions.',
    benefits: [
      { title: 'Zero timezone confusion', detail: 'Shows live NSE/BSE IST hours alongside NYSE/NASDAQ Eastern Time and IST-equivalent session windows.' },
      { title: 'Plan settlement & order timing', detail: 'See upcoming exchange closures before planning tax-harvesting sells, SIP dates, or weekend reviews.' },
    ],
    steps: [
      { title: 'Check the live session cards', detail: 'View real-time Open / Pre-Open / Closed status and countdown to the next market open or close.' },
      { title: 'Browse India & US holiday tables', detail: 'Review upcoming NSE/BSE and NYSE/NASDAQ holidays; the next upcoming holiday is highlighted automatically.' },
      { title: 'Plan order staging & auto-refresh windows', detail: 'Use the IST and ET session windows to stage Action Queue orders before market open and understand when Meridian auto-refreshes live prices.' },
    ],
    proTips: [
      'Click either the India or US live market status pill in the top header from any page to jump straight here.',
    ],
    relatedTabs: ['brief', 'actions', 'ipos'],
  },
};
