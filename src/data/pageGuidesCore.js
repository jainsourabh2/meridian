// Step-by-step guidebooks and benefits for Portfolio, Research, Workspace, and Public views.

export const CORE_PAGE_GUIDES = {
  overview: {
    id: 'overview',
    title: 'Portfolio Overview',
    group: 'Portfolio',
    tagline: 'Command center for live KPIs, 08:15 IST Global Cues, visual sector heatmaps, cash deployment, and 1-click workspace launch.',
    summary:
      'Overview brings your unified India (NSE/BSE) and US (NASDAQ/NYSE) holdings into a single executive dashboard with headline P&L, optional Zerodha Kite WebSocket live ticks, 08:15 IST Global Cues pre-open outlook, winners vs. losers sizing, interactive treemap allocation, fresh-cash deployment, and a 4-group Quick Launch hub.',
    benefits: [
      { title: 'Instant portfolio & pre-open pulse', detail: 'Spot total invested value, live P&L (with opt-in Kite Connect WebSocket ticks), day change, 08:15 IST Global Cues outlook, and concentration risk (Top 5/10 weight) in seconds.' },
      { title: 'Visual sizing discipline', detail: 'Compare average winner vs. loser position sizes and 7-gate verified signal buckets so oversized laggards never hide behind a few winners.' },
      { title: 'Smarter fresh-cash deployment', detail: 'Allocate new capital into high-conviction or underweight ideas with automatic guardrails against sector over-concentration.' },
      { title: 'One-click drill-down & Quick Launch', detail: 'Click any mover, sector bar, treemap tile, signal chip, or Quick Launch workspace card to jump straight to any chart, audit drawer, or lab.' },
    ],
    steps: [
      { title: 'Check the headline KPI strip & live price mode', detail: 'Review Invested Value, Current Value, Net P&L, Day Change, and available cash. Switch between All Markets, India, or US, keep Auto: Off or pick an interval, and toggle opt-in WS: Live when your Zerodha Kite Connect session is active.', hint: 'Toggle US: $ USD or ₹ INR anytime, and click the green Shield icon in the top bar for live Data Sources & 7-Gate Integrity Audit.' },
      { title: 'Inspect Global Cues, Market Split & Sizing', detail: 'Check the 08:15 IST Global Cues strip, India vs. US weight split, and Winners vs. Losers average position size to see whether capital is concentrated in strong performers.' },
      { title: 'Explore the Treemap Heatmap', detail: 'Switch to the Heatmap view to visualize every stock sized by portfolio weight and colored by return or day move. Hover (or swipe on phones) to inspect details, or click to open its drawer.' },
      { title: 'Deploy Fresh Cash cleanly', detail: 'Open the Deploy Fresh Cash panel, enter the rupees you plan to invest, pick an allocation style, and stage recommended buys directly into your Action Queue.' },
      { title: 'Jump via movers, signals, or Quick Launch', detail: 'Click any Top Gainer, Top Loser, signal chip, or 4-group Quick Launch button at the bottom to reach Intraday 5m, Scanners, Tax, Brokers, or Data Validation in one click.' },
    ],
    subGuides: {
      heatmap: {
        id: 'heatmap',
        label: 'Treemap Heatmap',
        summary: 'A proportional visual map where each rectangle represents a holding sized by portfolio weight and shaded by performance.',
        benefits: [
          { title: 'Spot concentration at a glance', detail: 'Immediately see which 3 to 5 positions dominate your total equity risk.' },
          { title: 'Compare sector clusters', detail: 'Groupings reveal whether gains or drawdowns are isolated to one stock or sector-wide.' },
          { title: 'Fast interactive drill-down', detail: 'Hover for instant metrics or click any rectangle to open the stock research drawer.' },
        ],
        steps: [
          { title: 'Choose color metric', detail: 'Switch between Overall P&L % and Today’s Day Move % to inspect long-term winners vs. intraday swings.' },
          { title: 'Scan largest blocks first', detail: 'Large red or deep-amber tiles carry the biggest portfolio impact and deserve priority review.' },
          { title: 'Click any tile to act', detail: 'Open the stock drawer to inspect support/resistance levels, set a stop-loss, or queue a trim/add.' },
        ],
      },
      deploy: {
        id: 'deploy',
        label: 'Deploy Fresh Cash',
        summary: 'Turns a lump-sum cash inflow into a disciplined, position-capped buy plan across your portfolio.',
        benefits: [
          { title: 'Avoid emotional averaging down', detail: 'Prioritizes strong-score holdings and underweight leaders instead of blindly topping up weak stocks.' },
          { title: 'Respect single-stock & sector caps', detail: 'Automatically flags positions that would breach your concentration limits.' },
          { title: 'Zero manual math', detail: 'Computes exact whole-share quantities and pushes the plan into your Action Queue in one click.' },
        ],
        steps: [
          { title: 'Enter cash to deploy', detail: 'Type the amount you want to invest (in INR) and optionally adjust single-stock weight limits.' },
          { title: 'Select deployment strategy', detail: 'Pick between Rebalance Underweights, Top Conviction, Buy the Dip, or Equal Split across your portfolio.' },
          { title: 'Review share quantities', detail: 'Inspect each stock’s proposed allocation, share count, and resulting portfolio weight.' },
          { title: 'Stage to Action Queue', detail: 'Click Stage Plan to add every buy order to your Action Queue for final review or Kite basket export.' },
        ],
      },
    },
    proTips: [
      'Press Cmd+K (or Ctrl+K) — or tap Search / Menu on mobile phones — to jump to any stock, workspace tab, or action.',
      'Hover over any company name across tables to read one of 198 curated plain-English business profiles.',
      'Keep Auto: Off for manual control, or toggle WS: Live (when Zerodha Kite Connect is active) for real-time NSE/BSE tick streaming.',
    ],
    relatedTabs: ['holdings', 'brief', 'analytics', 'queue'],
  },

  holdings: {
    id: 'holdings',
    title: 'All Holdings',
    group: 'Portfolio',
    tagline: 'Complete unified India + US equity table with smart screens, chart pattern badges, and instant sorting.',
    summary:
      'View every stock and ETF synced from all connected brokers (including official Zerodha Kite Connect API & opt-in live WebSocket ticks) in one searchable, sortable, sticky-header table with canonical 7-gate verified scores, signals, and detected chart patterns.',
    benefits: [
      { title: 'Single verified source of truth', detail: 'Combines positions across Zerodha Kite Connect, INDmoney, Groww, Upstox, Dhan, Angel One, ICICI Direct, and CSV imports with merged weighted averages and identical canonical indicators across every view.' },
      { title: 'One-click smart screens', detail: 'Filter instantly for High Conviction Buys, Oversold Quality, Near 52W High, Pattern Breakouts, or Weak/Sell candidates.' },
      { title: 'Seamless research workflow', detail: 'Click any row to open the Stock Drawer or click the chart icon for a full interactive candlestick/line chart.' },
    ],
    steps: [
      { title: 'Scope by market or search', detail: 'Use the All / India / US segmented filter at the top or type a ticker, company name, or sector into the table filter.' },
      { title: 'Apply a Smart Screen chip', detail: 'Click preset screen pills (e.g., Strong Buy, Pattern Breakout, Oversold, Sell Watch) to slice your holdings immediately.' },
      { title: 'Sort any column', detail: 'Click column headers like Weight %, P&L %, Day %, or Score to rank positions from strongest to weakest.' },
      { title: 'Hover company names for business context', detail: 'Pause over any stock name to read what the company does, its core revenue drivers, and sector.' },
      { title: 'Open Stock Drawer or Full Chart', detail: 'Click a row for deep fundamentals, stop-loss editing, notes, and trade queuing, or click the chart icon to inspect price action.' },
    ],
    proTips: [
      'Duplicate tickers held across multiple Indian brokers are automatically merged into a single weighted-average line with broker tags.',
      'Save your favorite filter combinations using the Saved Screens bar so you can replay them in one click.',
    ],
    relatedTabs: ['fundamentals', 'technicals', 'losers', 'compare'],
  },

  brief: {
    id: 'brief',
    title: 'Daily Brief',
    group: 'Portfolio',
    tagline: 'Morning pre-market and evening post-close digest covering movers, stop-loss proximity, breakouts, and catalysts.',
    summary:
      'Daily Brief condenses everything you need to check before the opening bell or after market close into one scannable page: biggest portfolio movers, stocks trading close to stop-losses, fresh chart patterns, and upcoming corporate actions or IPOs.',
    benefits: [
      { title: 'Five-minute daily routine', detail: 'Eliminates checking five different tabs each morning by surfacing only actionable items.' },
      { title: 'Early stop-loss warnings', detail: 'Highlights positions drifting within a few percent of your custom or technical stop-loss before a small dip becomes a large loss.' },
      { title: 'Cross-market visibility', detail: 'Pairs overnight US session movers with Indian market catalysts in one chronological digest.' },
    ],
    steps: [
      { title: 'Review the session summary banner', detail: 'Check today’s overall day move, winners vs. losers count, and market status for India and the US.' },
      { title: 'Scan Top Movers & Laggards', detail: 'Click any big gainer or decliner to see if the move reflects a breakout, earnings news, or support breach.' },
      { title: 'Check the Stop-Loss Watchlist', detail: 'Review holdings trading near your custom or ATR stop-loss and queue a protective GTT or trim if invalidation is hit.' },
      { title: 'Inspect Pattern & Catalyst alerts', detail: 'Review newly detected chart setups, upcoming ex-dividend dates, and open IPOs closing soon.' },
    ],
    proTips: [
      'You can automate Morning Global Cues on WhatsApp (Meta Cloud API or Twilio) and Daily Brief / India & US Post-Close digests to Telegram or a pinned HTTPS webhook via Profile → Automated IST Scheduler.',
    ],
    relatedTabs: ['alerts', 'actions', 'ipos', 'queue'],
  },

  watchlist: {
    id: 'watchlist',
    title: 'Watchlist & Conviction Checklists',
    group: 'Portfolio',
    tagline: 'Track prospective India & US ideas with target buy prices, live gaps, and an 8-point pre-trade checklist.',
    summary:
      'Build a structured research pipeline for stocks you do not own yet. Set target entry prices, monitor distance-to-target live, grade each idea against an 8-point conviction checklist, and compare candidates before committing capital.',
    benefits: [
      { title: 'Disciplined entry pricing', detail: 'Define your target buy price calmly ahead of time so you buy on pullbacks rather than chasing rallies.' },
      { title: 'Eliminate impulse trades', detail: 'The 8-point pre-trade conviction checklist verifies moat, valuation, balance sheet, trend, and invalidation before you buy.' },
      { title: 'Full research parity with holdings', detail: 'Watchlist items carry full fundamental ratios, technical indicators, composite scores, and price charts.' },
    ],
    steps: [
      { title: 'Add symbols via autocomplete', detail: 'Type an NSE, BSE, or US ticker in the Add box, optionally enter a Target Buy price and thesis note, and click Add.' },
      { title: 'Monitor Target Gap %', detail: 'Track how close each stock’s live LTP is to your target entry price; green badges highlight stocks currently in your buy zone.' },
      { title: 'Complete the 8-Point Conviction Checklist', detail: 'Click any watchlist stock to open its drawer (or use the checklist section) and score it across 8 disciplined criteria plus your invalidation rule.' },
      { title: 'Create a price alert or queue a buy', detail: 'Once a candidate hits your zone and passes your checklist, stage a tranche buy in the Action Queue or set a target-buy alert.' },
    ],
    proTips: [
      'You can add any stock directly from the Nifty 500 or Nasdaq/S&P 500 Index Monitors with one click on the star/watchlist button.',
    ],
    relatedTabs: ['indices', 'compare', 'alerts', 'queue'],
  },

  queue: {
    id: 'queue',
    title: 'Action Queue & Basket Export',
    group: 'Portfolio',
    tagline: 'Stage buy/sell/GTT decisions, plan 3-tranche pyramids, check DP fees, and export Zerodha Kite baskets.',
    summary:
      'Action Queue acts as a calm staging desk between your research and broker execution. Queue buy, sell, trim, or stop-loss actions from anywhere in Meridian, split entries into 3-tranche pyramids, preview proceeds and DP charges, and export ready-to-upload Kite basket CSV/JSON files.',
    benefits: [
      { title: 'Separation of research and execution', detail: 'Review all queued buys and sells together before placing a single live order, reducing impulsive clicks.' },
      { title: 'Built-in 3-tranche scaling', detail: 'Split large entries or exits across three price levels instead of risking everything on one fill.' },
      { title: 'Zero-friction broker handoff', detail: 'Export clean Zerodha Kite basket CSV/JSON files or copy a structured review prompt in one click.' },
      { title: 'Small-lot DP fee guard', detail: 'Flags tiny sell orders where depository charges could eat disproportionately into proceeds.' },
    ],
    steps: [
      { title: 'Queue actions from any tab', detail: 'Use "Add to action queue" inside any Stock Drawer, Loss Analyzer, Rebalancer, LTCG Harvester, or Deploy Fresh Cash panel.' },
      { title: 'Deploy Cash or stage 3-Tranche plans', detail: 'Use the Deploy Fresh Cash planner right inside Action Queue to allocate new capital, or open any Stock Drawer’s Tranche Planner to stagger 3-leg entries and exits into this queue.' },
      { title: 'Review pending totals & status', detail: 'Check estimated sell proceeds, tax-harvest losses, and DP fee warnings. Mark items Ready or Done as you execute them.' },
      { title: 'Export Kite Basket CSV / JSON', detail: 'Click Export Kite Basket CSV (or Copy Basket JSON) to upload directly into Zerodha Kite for final confirmation.' },
      { title: 'Clean up completed orders', detail: 'Click Clear Done after execution to keep your staging desk tidy.' },
    ],
    proTips: [
      'Meridian is strictly analytical and never places live broker orders automatically; you always review and confirm every trade at your broker.',
    ],
    relatedTabs: ['overview', 'losers', 'tax', 'alerts'],
  },

  alerts: {
    id: 'alerts',
    title: 'Alerts & Dynamic Trailing Stops',
    group: 'Portfolio',
    tagline: 'Track price breakouts, RSI extremes, chart patterns, and automated % or ATR high-water trailing stop-losses.',
    summary:
      'Set custom rules for holdings, watchlist stocks, and index stocks. Combine fixed price/RSI/pattern alerts with dynamic Trailing Stop-Losses that automatically ratchet upward as your winners make new highs.',
    benefits: [
      { title: 'Lock in gains automatically', detail: 'Trailing stops follow price upward from each new peak and never move lower, protecting profits during trend reversals.' },
      { title: 'Volatility-aware ATR stops', detail: 'Switch between Fixed % trail and ATR-multiple trail so choppy stocks get room to breathe while calm stocks stay tightly protected.' },
      { title: 'One-click Auto-Alerts', detail: 'Instantly generate stop-loss and watchlist target alerts across your whole portfolio without entering them one by one.' },
      { title: 'External delivery ready', detail: 'Triggered alerts can be pushed to Telegram or a custom HTTPS webhook via Profile → Notifications & Scheduler.' },
    ],
    steps: [
      { title: 'Create a Price, RSI, or Pattern Alert', detail: 'Choose a stock symbol, pick the trigger type (Price Above/Below, Stop-Loss Hit, RSI Above/Below, Target Buy, or Chart Pattern), enter the threshold, and click Add Alert.' },
      { title: 'Use Auto-Generate for quick setup', detail: 'Click Auto-Generate Alerts to automatically seed stop-loss alerts for core holdings and target-buy alerts for watchlist ideas.' },
      { title: 'Configure Dynamic Trailing Stops', detail: 'In the Trailing Stops panel, pick a stock, choose % Trail (e.g., 10%) or ATR Multiplier (e.g., 2.5x ATR), and save. Meridian tracks the peak price and calculates live cushion %.' },
      { title: 'Evaluate alerts on demand', detail: 'Click Evaluate Now anytime after a price refresh to scan all active alerts and trailing stops immediately.' },
      { title: 'Pause or clear triggered items', detail: 'Toggle individual alerts active/paused or delete resolved ones to keep your notification badge focused.' },
    ],
    proTips: [
      'For US stocks, enter price alerts in USD when US Currency is set to USD; Meridian handles FX conversion automatically.',
    ],
    relatedTabs: ['brief', 'losers', 'profile', 'queue'],
  },

  fundamentals: {
    id: 'fundamentals',
    title: 'Fundamentals & Custom Scoring',
    group: 'Research',
    tagline: '49 customizable indicators, hover company profiles, forensic scores, and tunable 100-point scoring weights.',
    summary:
      'Analyze the financial quality, valuation, growth, balance-sheet strength, and forensic health of every holding in one dense institutional grid hydrated from the canonical market_instruments store (auto-synced EOD at 19:30 IST India & 06:30 IST US). Show or hide any of 49 metrics, hover company names for 198 curated profiles, inspect provenance badges, and customize the 100-point scoring weights.',
    benefits: [
      { title: 'Full 20-metric fundamental depth (49 total with technicals)', detail: 'Inspect P/E, P/B, PEG, Earnings Yield, EPS, BVPS, Graham Number, Graham Margin of Safety, P/E-to-ROE, Payout Ratio, Operating Leverage, ROE, ROCE, OPM, NPM, Debt/Equity, Revenue/PAT Growth, Dividend Yield, and Promoter Stake.' },
      { title: 'Zero screen clutter', detail: 'Use the Indicators customizer to keep only the metrics you care about and hide the rest; your preferences save automatically.' },
      { title: 'Your style, your score', detail: 'Switch between Meridian Balanced (60/40), GARP Compounder, Deep Value, Momentum Leader, Quality & Dividend, or Custom 6-pillar weights to re-rank holdings instantly.' },
      { title: 'Instant business understanding', detail: 'Hover any company name to see what the company does, key products, and competitive profile without leaving the table.' },
    ],
    steps: [
      { title: 'Filter by signal, tier, or search', detail: 'Filter holdings by Strong Buy / Buy / Hold / Sell, Tier A–D, or search by symbol or sector.' },
      { title: 'Customize visible indicators', detail: 'Click the Indicators button above the table to toggle individual fundamental columns on or off (or reset to defaults).' },
      { title: 'Tune the 100-Point Scoring Profile', detail: 'Open Scoring Weights to switch presets (Balanced, GARP Compounder, Deep Value, Momentum Leader, Quality & Dividend) or adjust the 6 pillar sliders to recalculate every stock’s score live.' },
      { title: 'Hover company names for business summaries', detail: 'Hover over any company name in the left column to read a concise overview of its business model and strengths.' },
      { title: 'Click any row for the full research drawer', detail: 'Open the drawer to inspect forensic flags, bull/bear points, filing notes, and 8-point conviction checklist.' },
    ],
    proTips: [
      'Hover or focus (or tap on touch devices) any metric column header with a dotted underline (InfoTip) to see its exact formula and healthy benchmark range.',
    ],
    relatedTabs: ['technicals', 'compare', 'sectors', 'indices'],
  },

  technicals: {
    id: 'technicals',
    title: 'Technicals & 16-Pattern Scanner',
    group: 'Research',
    tagline: '29 technical indicators (SuperTrend, Ichimoku, ADX, Bollinger, Keltner, CMF) and automated chart pattern detection.',
    summary:
      'Evaluate trend alignment, momentum, volatility squeezes, volume flow, support/resistance levels, and 16 classical chart patterns across your entire portfolio in one unified screener.',
    benefits: [
      { title: 'Institutional technical breadth', detail: 'Combines trend (SMA 20/50/200, EMA 9/21, SuperTrend, Ichimoku, PSAR, ADX, Aroon), momentum (RSI, StochRSI, MACD, ROC, CCI, Ultimate Osc), and volatility/volume (Bollinger, TTM Keltner Squeeze, Donchian, CMF, HV20).' },
      { title: 'Automated 16-pattern detection', detail: 'Detects Cup & Handle, Double Bottom/Top, Head & Shoulders, Rounding Bottom/Top, Bull/Bear Flags, Wedges, Triangles, and Price Channels automatically alongside Golden/Death Cross moving-average signals.' },
      { title: 'Actionable stop-loss & R1/S1 levels', detail: 'Every row displays nearest swing support, resistance, and ATR-anchored stop-loss so risk/reward is clear before acting.' },
    ],
    steps: [
      { title: 'Filter by technical setup', detail: 'Use quick chips (Golden Cross, Oversold RSI, BB/Keltner Squeeze, Bullish SuperTrend, Pattern Detected) to surface setups immediately.' },
      { title: 'Choose which indicators to display', detail: 'Click the Indicators customizer to show or hide any of the 29 technical columns so the grid fits your workflow.' },
      { title: 'Check trend alignment & S1/R1 levels', detail: 'Compare LTP against SMA 50/200, SuperTrend direction, and distance to Support (S1) and Resistance (R1).' },
      { title: 'Open the interactive zoomable chart', detail: 'Click the chart icon on any row to toggle candlesticks, Fibonacci retracements, Bollinger Bands, S/R lines, pattern overlays, wheel/button/2-finger pinch zoom, drag pan, and hover OHLCV readouts.' },
    ],
    proTips: [
      'Combine BB Squeeze or TTM Keltner Squeeze with ADX rising above 20 to catch high-energy volatility breakouts early.',
    ],
    relatedTabs: ['fundamentals', 'indices', 'alerts', 'losers'],
  },

  compare: {
    id: 'compare',
    title: 'Compare, Relative Strength & DCF',
    group: 'Research',
    tagline: 'Side-by-side comparison of up to 5 stocks with Rebased-100 charts, RS Ratio, DCF / Reverse-DCF valuation, and PNG/CSV share.',
    summary:
      'Pit up to 5 Indian or US stocks head-to-head across every fundamental and technical ratio, overlay Rebased-100 price curves, compute Relative Strength ratios, run interactive DCF & Reverse-DCF models, and export polished comparison cards.',
    benefits: [
      { title: 'Objective winner highlighting', detail: 'Automatically highlights the strongest stock in each row (lowest P/E, highest ROE, strongest momentum, lowest debt).' },
      { title: 'Built-in intrinsic valuation', detail: 'Run a 5-year default DCF model (configurable 3–15 years in the Stock Drawer) or Reverse-DCF to see the exact earnings growth rate the market is currently pricing in.' },
      { title: 'Relative Strength clarity', detail: 'Rebased-100 charts and Pairwise RS Ratios reveal which stock is genuinely outperforming over 1M, 3M, 6M, or 1Y.' },
      { title: 'Shareable research artifacts', detail: 'Export clean PNG comparison cards, Markdown tables, or CSV spreadsheets in one click.' },
    ],
    steps: [
      { title: 'Pick 2 to 5 stocks to compare', detail: 'Select stocks from your holdings, watchlist, or search bar to add them to the comparison tray.' },
      { title: 'Inspect the Rebased-100 & RS Chart', detail: 'Switch between 1M, 3M, 6M, and 1Y ranges to compare normalized returns and check the RS Ratio trend between your top two picks.' },
      { title: 'Review the Side-by-Side Matrix', detail: 'Scan highlighted green "best-in-row" cells across Valuation, Quality, Growth, Technicals, and Risk. Customize visible metrics via Indicators.' },
      { title: 'Review DCF & Reverse-DCF Valuation', detail: 'Inspect the DCF intrinsic value and Reverse-DCF implied growth rows in the matrix, or click any stock header to open its interactive DCF calculator in the Stock Drawer.' },
      { title: 'Export or share your comparison', detail: 'Use Download PNG, Copy Markdown, or Download CSV to save or share your research note.' },
    ],
    proTips: [
      'You can jump straight into Compare from Sector Peers or Loss Analyzer via the "Compare peers" button.',
    ],
    relatedTabs: ['fundamentals', 'sectors', 'watchlist', 'indices'],
  },

  losers: {
    id: 'losers',
    title: 'Loss Analyzer',
    group: 'Research',
    tagline: 'Triage underwater positions by fundamental Tier A–D, set custom stop-losses, tag IPO stubs, and batch-queue exits.',
    summary:
      'Loss Analyzer isolates every underwater holding and groups it by fundamental quality (Tier A Strong, Tier B Rich/Cyclical, Tier C Red Flag, Tier D ETF) so you can separate temporary drawdowns in great businesses from capital traps that should be trimmed or tax-harvested.',
    benefits: [
      { title: 'Prevent turning trades into permanent traps', detail: 'Highlights Tier C weak-fundamental losers separately from Tier A quality pullbacks.' },
      { title: 'Clear downside & support context', detail: 'Shows raw S2/S1 support prices, a visual SL–R1 range bar, and your custom stop-loss level alongside P&L drawdown.' },
      { title: 'Turn losses into tax savings', detail: 'Batch-queue weak losers for tax-loss harvesting directly into your Action Queue to offset STCG/LTCG gains.' },
    ],
    steps: [
      { title: 'Review Tier A–D triage buckets', detail: 'Start with Tier C (Red Flag) and Tier B stocks to identify weak businesses with deteriorating trends.' },
      { title: 'Edit custom stop-losses inline', detail: 'Adjust any stock’s custom stop-loss directly in the table or Stock Drawer; Meridian saves it to your account immediately.' },
      { title: 'Tag small IPO stubs', detail: 'Mark tiny leftover IPO allotment positions so they stay separated from your core capital allocation decisions.' },
      { title: 'Compare or batch-queue exits', detail: 'Use the Nifty 500 Upgrades view to compare weak holdings against stronger peers, or use the batch buttons to queue trim/harvest orders into the Action Queue.' },
    ],
    proTips: [
      'Never average down blindly into a Tier C stock below its 200 DMA; switch to the Nifty 500 Upgrades tab above for higher-scoring same-sector replacements first.',
    ],
    relatedTabs: ['tax', 'indices', 'alerts', 'queue'],
  },

  sectors: {
    id: 'sectors',
    title: 'Sector Peers',
    group: 'Research',
    tagline: 'Benchmark each holding against its sector median P/E, ROE, growth, and momentum.',
    summary:
      'Sector Peers groups your portfolio and watchlist by industry, computes live sector medians, and shows which holdings are sector leaders versus laggards.',
    benefits: [
      { title: 'Apples-to-apples valuation', detail: 'A 25x P/E is cheap for FMCG but expensive for PSU Banks — comparing against sector medians eliminates false conclusions.' },
      { title: 'Spot intra-sector concentration', detail: 'See total sector weight, average return, and every stock sharing the same macro tailwind or risk.' },
      { title: 'One-click peer comparison', detail: 'Launch the full Compare & DCF view with all stocks in a sector in a single click.' },
    ],
    steps: [
      { title: 'Select a sector pill', detail: 'Click any sector card or dropdown to inspect all holdings and watchlist candidates in that industry.' },
      { title: 'Compare holdings to sector medians', detail: 'Check each stock’s P/E, ROE, 1Y return, and score against the highlighted sector median row.' },
      { title: 'Launch Side-by-Side Compare', detail: 'Click Compare Sector to open up to 5 peers directly in the Compare & DCF workspace.' },
    ],
    proTips: [
      'Pair Sector Peers with Indices → Sector RRG to see whether your overweight sectors are currently Leading, Weakening, Lagging, or Improving.',
    ],
    relatedTabs: ['compare', 'indices', 'fundamentals', 'analytics'],
  },

  learn: {
    id: 'learn',
    title: 'Market Academy',
    group: 'Learn',
    tagline: '30 interactive lessons across 6 investing tracks, live portfolio snapshots, visual charts, and a 46-term glossary.',
    summary:
      'Master fundamental analysis, technical indicators, chart patterns, risk management, Indian & US taxation, wealth planning, and behavioral psychology using real examples pulled live from your own holdings.',
    benefits: [
      { title: 'Learn using your own portfolio', detail: 'Every concept connects directly to real live stocks you hold instead of abstract textbook tickers.' },
      { title: 'Structured mastery tracking', detail: 'Check off completed lessons across 6 tracks and track your overall completion progress locally.' },
      { title: 'Instant 46-term reference glossary', detail: 'Search any ratio or market term (ROCE, Sharpe / Sortino Ratio, RRG, XIRR, Schedule FA, Covered Call & Collar) for a concise explanation and formula.' },
    ],
    steps: [
      { title: 'Pick a learning track', detail: 'Filter lessons by topic (Foundations & Returns, Fundamentals & Forensics, Charts & Technicals, Markets & Screening, Portfolio & Wealth, Risk, Tax & Hedging).' },
      { title: 'Study the visual snapshot & live example', detail: 'Open any lesson to inspect its interactive diagram and live numbers calculated from your actual holdings.' },
      { title: 'Mark lessons complete', detail: 'Click Mark Completed as you finish each topic to track your progress bar.' },
      { title: 'Jump directly to the matching tool', detail: 'Use each lesson’s "Try it in Meridian" button to apply what you learned immediately in the corresponding workspace tab.' },
      { title: 'Use the Glossary tab for quick lookups', detail: 'Switch to Glossary to search any indicator, ratio, or tax rule in seconds.' },
    ],
    proTips: [
      'You can press ? on any page in Meridian to open that page’s contextual step-by-step guidebook without leaving your workflow.',
    ],
    relatedTabs: ['fundamentals', 'technicals', 'analytics', 'tax'],
  },

  profile: {
    id: 'profile',
    title: 'Profile, Scoring & Settings',
    group: 'Workspace',
    tagline: 'Personalize themes, 100-point scoring weights, 49 indicators, Kite Connect & brokers, WhatsApp/Telegram alerts, IST scheduler, and encrypted backups.',
    summary:
      'Control every aspect of your personal Meridian workspace: display preferences, touch-friendly privacy blur mode, custom scoring profiles, indicator visibility, Zerodha Kite Connect & broker links, WhatsApp (Meta Cloud API / Twilio), Telegram & pinned webhook alerts, automated daily IST schedules (08:00 FX, 08:15 Global Cues, 19:30 IN / 06:30 US EOD), and AES-256-GCM encrypted backups.',
    benefits: [
      { title: 'Tailored workspace defaults', detail: 'Choose light/dark theme, 5 accent palettes, compact density, default landing tab, and Privacy Mode (masks rupee/dollar amounts until hover, tap, or focus).' },
      { title: 'Automated IST workflow', detail: 'Track automatic 08:00 IST USD/INR FX sync, 08:15 IST Global Cues WhatsApp alerts, 19:30 IST India & 06:30 IST US EOD indicator refreshes, weekday snapshots, alerts, and post-close digests.' },
      { title: 'HKDF+AAD encrypted secrets & backups', detail: 'Broker tokens and notification secrets are encrypted at rest; export an AES-256-GCM passphrase-encrypted backup of all workspace data or download a printable PDF report.' },
    ],
    steps: [
      { title: 'Set appearance & workspace defaults', detail: 'Pick your theme, accent color, default tab, US currency display, and live price auto-refresh interval (Auto: Off by default), then click Save.' },
      { title: 'Customize Scoring Profile & Indicators', detail: 'Adjust your 6-pillar 100-point scoring weights and choose which of the 49 indicators stay visible across tables.' },
      { title: 'Connect WhatsApp, Telegram & Share Links', detail: 'Configure WhatsApp (Meta Cloud API or Twilio), Telegram bot, or a pinned HTTPS webhook to receive alerts, or generate expiring redacted portfolio share links.' },
      { title: 'Configure the Automated IST Scheduler', detail: 'Enable 08:15 IST WhatsApp Global Cues, weekday snapshots, pre-market/post-close briefs, alert evaluation, and weekly reviews, or trigger FX / EOD indicator refreshes with Run Now.' },
      { title: 'Download an Encrypted Backup or PDF Report', detail: 'Enter an 8+ character passphrase to export an encrypted backup file, or click Export PDF Report for a clean printable summary.' },
    ],
    proTips: [
      'Enable Privacy Mode (or press Cmd+K → Toggle Privacy Mode) before presenting your screen so exact rupee/dollar values stay masked.',
    ],
    relatedTabs: ['overview', 'alerts', 'wealth', 'learn'],
  },

  admin: {
    id: 'admin',
    title: 'Admin Console',
    group: 'Admin',
    tagline: 'Monitor accounts, database usage, 111-endpoint daily API telemetry, Kite Connect configuration, and live 7-Gate indicator audits.',
    summary:
      'Restricted to administrator accounts. Track user onboarding, connected brokers, holdings volume, SQLite database size, and daily API traffic across all 111 allowlisted endpoints, alongside admin controls for Zerodha Kite Connect API credentials and on-demand 7-Gate Live Indicator Integrity Audits.',
    benefits: [
      { title: 'Full operational visibility', detail: 'See daily hit counts, error rates, and busiest endpoints across 7, 14, or 30-day lookback windows (with 90-day log retention).' },
      { title: 'Clean user management', detail: 'Audit user activity, export formula-safe user directory CSVs, or remove inactive accounts with cascading cleanup.' },
    ],
    steps: [
      { title: 'Inspect platform KPIs', detail: 'Review total users, 24h/7d active users, connected brokers, total holdings, and SQLite database size.' },
      { title: 'Analyze daily API telemetry', detail: 'Switch the lookback window (7d / 14d / 30d) to inspect per-day endpoint hits, success vs. error counts, and last-hit timestamps in IST.' },
      { title: 'Export or manage users', detail: 'Click Export CSV to download a spreadsheet-safe user summary, or use Delete to cleanly purge a test account.' },
    ],
    proTips: [
      'Your own active admin account is protected against accidental self-deletion.',
    ],
    relatedTabs: ['profile', 'overview'],
  },

  connect: {
    id: 'connect',
    title: 'Connect Brokers & Import Holdings',
    group: 'Getting Started',
    tagline: 'Link Zerodha Kite Connect API (with live WebSocket) or sync up to 8 Indian & US brokers via live MCP or instant CSV upload.',
    summary:
      'Bring your existing holdings into Meridian in under a minute. Connect official Zerodha Kite Connect API v3 (unlocking live WebSocket ticks, official holdings sync, 5m intraday candles, and split-adjusted 1D history), or import via INDmoney, Groww, Upstox, Dhan, Angel One, ICICI Direct, or any generic broker CSV.',
    benefits: [
      { title: 'Official Zerodha Kite Connect + multi-broker unification', detail: 'Use official api.kite.trade / wss://ws.kite.trade for Zerodha live quotes, WebSocket streaming, 5m intraday, and holdings, while merging duplicate symbols cleanly across all 8 brokers.' },
      { title: 'Works with any broker CSV', detail: 'Auto-detects symbol, exchange, quantity, average cost, LTP, and ISIN columns — or download the sample CSV template.' },
      { title: 'Encrypted, local & read-only by design', detail: 'Kite API secrets and daily tokens are encrypted with HKDF+AAD AES-256-GCM locally; Meridian never requests trading permissions or places orders.' },
    ],
    steps: [
      { title: 'Select your broker card', detail: 'Click Zerodha Kite, INDmoney, Groww, Upstox, Dhan, Angel One, ICICI Direct, or Other Broker.' },
      { title: 'Connect Kite Connect API, Live MCP, or CSV Upload', detail: 'For Zerodha Kite, save your Kite API key/secret and complete the daily Kite login (or use Live MCP / drag-and-drop CSV upload for any broker).' },
      { title: 'Sync holdings or enter available cash', detail: 'Click Sync holdings from Kite (or enter uninvested broker cash alongside your CSV) so Overview and Cash Deployment reflect total buying power.' },
      { title: 'Import & continue to your workbench', detail: 'Open your full Meridian analytics workbench immediately — and toggle WS: Live in the market bar whenever you want real-time Indian tick streaming.' },
    ],
    proTips: [
      'No CSV handy right now? Click "Skip for now" to explore Meridian with Watchlist, Nifty 500, and US Index monitors first.',
    ],
    relatedTabs: ['overview', 'holdings', 'watchlist'],
  },

  share: {
    id: 'share',
    title: 'Shared Redacted Snapshot',
    group: 'Public View',
    tagline: 'Read-only, privacy-safe portfolio snapshot with all currency amounts hidden.',
    summary:
      'You are viewing a time-limited, redacted portfolio snapshot created in Meridian. It displays asset allocation weights, India/US split, percentage returns, and signals while hiding all exact rupee and dollar amounts.',
    benefits: [
      { title: 'Share insight without exposing net worth', detail: 'Every absolute currency figure is stripped server-side before the share link is generated.' },
      { title: 'Automatic expiration', detail: 'Share links expire automatically on their scheduled date and can be revoked anytime by the owner.' },
    ],
    steps: [
      { title: 'Inspect allocation & performance KPIs', detail: 'Review holding count, India/US percentage weights, overall P&L %, and day move %.' },
      { title: 'Scan the holdings table', detail: 'Review each stock’s market, sector, percentage weight, return %, and composite model signal.' },
      { title: 'Create your own workspace', detail: 'Click Open Meridian in the top-right to sign in and analyze your own portfolio.' },
    ],
    proTips: [
      'Owners can create or revoke expiring share links under Profile → Notifications & Shared Links.',
    ],
    relatedTabs: ['overview'],
  },

  landing: {
    id: 'landing',
    title: 'Welcome to Meridian',
    group: 'Getting Started',
    tagline: 'Unified dual-market portfolio workbench for India (NSE/BSE) and US (NASDAQ/NYSE) investors.',
    summary:
      'Meridian brings multi-broker holdings (including official Zerodha Kite Connect API & auto 09:00 IST pre-market WebSocket live ticks), exact 2-decimal stock prices across 1,050+ verified India & US stocks backed by a 7-Gate Integrity Audit, 49 customizable indicators, Nifty 50 5-minute Intraday Desk (10 strategies, live Trade Book, 15:20 auto-settlement & Zerodha MIS Brokerage/Tax Net P&L), 08:15 IST WhatsApp Global Cues, 08:20 IST YouTube IPO Video Analysis, Signal Paper Trading, institutional risk & attribution labs, Indian tax compliance, and Market Academy into one calm local-first workspace.',
    benefits: [
      { title: 'One verified view for India + US wealth', detail: 'Track Indian stocks (with automatic 09:00 IST Kite Connect WebSocket live ticks), US equities (USD/INR with 08:00 IST FX sync), mutual funds, FDs, and cash with 2-decimal precision and 7-Gate Integrity Audit provenance.' },
      { title: 'Intraday desk, IPO video scanner & quant labs', detail: 'Run zoomable 15D 5m Nifty 50 strategies with a live-tick Trade Book (15:20 auto-settle & MIS Brokerage/Tax hover breakdown), 08:15 IST WhatsApp Global Cues, 08:20 IST Vibhor Varshney IPO Video Analysis, Signal Paper Trading, VaR crisis stress tests, 5-Factor & Brinson attribution, DCF valuation, and 1,000-path FIRE simulations.' },
      { title: 'Tax & execution discipline', detail: 'Plan ₹1.25L LTCG harvesting, export ITR Schedule 112A & Schedule FA packs, and stage orders calmly before broker execution.' },
    ],
    steps: [
      { title: 'Sign in to open your workspace', detail: 'Click Log in or Open Workbench in the top header to sign in with Google, GitHub, or LinkedIn.' },
      { title: 'Connect Kite Connect or upload CSV', detail: 'Connect official Zerodha Kite Connect for auto 09:00 IST WebSocket live ticks & official 1D/5m feeds, sync INDmoney/Groww/Upstox/Dhan/Angel One/ICICI Direct, or upload a holdings CSV.' },
      { title: 'Use Guidebook (?) & Data Sources inside', detail: 'Once inside the workbench, click the Guidebook icon (?) for a step-by-step walkthrough on any screen, or open Data Sources to inspect live feed provenance and the 7-Gate Integrity Audit.' },
    ],
    proTips: [
      'Explore the interactive preview tabs (including 08:15 Open, Intraday 5m, and IPOs · Video), Capabilities directory, and How It Works sections below — cleanly responsive on desktop, tablet, and mobile.',
    ],
    relatedTabs: ['overview'],
  },
};
