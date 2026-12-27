// Step-by-step guidebooks and benefits for Risk & Labs workspaces (Analytics, Strategy & Quant Labs, Market Pulse).

export const ADVANCED_PAGE_GUIDES = {
  analytics: {
    id: 'analytics',
    title: 'Analytics & Risk',
    group: 'Risk & Labs',
    tagline: 'Track monthly returns, Nifty 50/500 benchmark X-Ray, VaR & 6 crisis stress replays, correlations, and drift rebalancing.',
    summary:
      'Analytics & Risk evaluates how your portfolio behaves as a system — measuring historical drawdowns, Sharpe/Sortino ratios, beta and active share vs. Nifty, historical crisis impact, hidden stock correlations, and allocation drift.',
    benefits: [
      { title: 'Institutional risk clarity', detail: 'Quantify 95%/99% Value at Risk (VaR), CVaR, and expected rupee drawdowns under 6 historical market crashes before volatility hits.' },
      { title: 'True benchmark accountability', detail: 'Nifty X-Ray shows your Active Share, Beta, Alpha, Up/Down Capture, and overweight/underweight sector bets.' },
      { title: 'Uncover hidden concentration', detail: 'Pairwise correlation matrix exposes stocks that move in lockstep even when they belong to different sectors.' },
      { title: 'Rule-based rebalancing', detail: 'Set target India/US splits and single-stock/sector caps to generate exact rebalance trims or buys automatically.' },
    ],
    steps: [
      { title: 'Record or review Performance snapshots', detail: 'On the Monthly Matrix tab, inspect your equity curve, Sharpe/Sortino, max drawdown, and monthly calendar heatmap. Click Save Today’s Snapshot to log a daily checkpoint.' },
      { title: 'Run the Nifty Benchmark X-Ray', detail: 'Switch to Nifty X-Ray to inspect cap-tier exposure (Nifty 50 / Next 50 / Mid-Small 400), sector deltas, beta/alpha, and missing index heavyweights.' },
      { title: 'Stress-test in VaR & Stress', detail: 'Open VaR & Stress to inspect 1D/10D VaR, CVaR, 6 crisis crash replays (2020 Liquidity Crash, 2022 Tech Drawdown, India Correction, INR Shock, Rate Hike, Global Risk-Off & Commodity Spike), and high-correlation pairs.' },
      { title: 'Rebalance drift cleanly', detail: 'Switch to Rebalancer, set your target India/US %, max stock weight %, and sector caps, save targets, and queue trim or top-up actions with one click.' },
    ],
    subGuides: {
      performance: {
        id: 'performance',
        label: 'Monthly Matrix',
        summary: 'Visualizes your backcasted equity curve, risk-adjusted ratios (Sharpe, Sortino, Volatility, Max DD), and month-by-month return calendar.',
        benefits: [
          { title: 'Spot seasonal & drawdown regimes', detail: 'Color-coded monthly cells make winning streaks and drawdown clusters immediately obvious.' },
          { title: 'Measure return per unit of risk', detail: 'Compare annualized return against volatility, Sharpe, and downside-only Sortino ratios.' },
        ],
        steps: [
          { title: 'Check headline risk KPIs', detail: 'Review Annualized Return, Volatility, Max Drawdown, Sharpe, and Sortino at the top.' },
          { title: 'Inspect the Equity Curve & Monthly Grid', detail: 'Hover/read each year’s Jan–Dec cells and YTD column to judge consistency.' },
          { title: 'Save daily snapshots', detail: 'Click Save Snapshot (or enable auto-snapshots in Profile → Scheduler) to build a permanent live track record.' },
        ],
      },
      xray: {
        id: 'xray',
        label: 'Nifty X-Ray',
        summary: 'Benchmarks your Indian equity portfolio against Nifty 50 and Nifty 500 across Active Share, Beta, Alpha, Capture Ratios, and sector deltas.',
        benefits: [
          { title: 'Know if you are closet-indexing', detail: 'Active Share shows how truly differentiated your portfolio is from a low-cost Nifty 50 ETF.' },
          { title: 'Asymmetric upside check', detail: 'Up-Capture > Down-Capture confirms your portfolio rises faster in rallies than it falls in corrections.' },
        ],
        steps: [
          { title: 'Read Active Share, Beta & Alpha', detail: 'Check whether your portfolio takes more or less market risk (Beta) than Nifty 50 and whether it generates positive annualized Alpha.' },
          { title: 'Review Cap-Tier & Sector Deltas', detail: 'See where you are heavily overweight or underweight compared to Nifty 50 and Nifty 500.' },
          { title: 'Review Missing Heavyweights', detail: 'Scan top Nifty 50/100 leaders you do not own and click any stock to inspect its drawer.' },
        ],
      },
      risk: {
        id: 'risk',
        label: 'VaR & Stress',
        summary: 'Computes parametric/historical Value at Risk (VaR 95%/99%), Expected Shortfall (CVaR), 6 historical crisis replays, and pairwise correlations.',
        benefits: [
          { title: 'Prepare for tail events calmly', detail: 'See estimated INR impact of scenarios like 2020 Liquidity Crash, 2022 Tech Drawdown, India -15% Correction, INR -10% Shock, +100 bps Rate Hike, or Global Risk-Off & Commodity Spike.' },
          { title: 'De-duplicate correlated bets', detail: 'Identify stock pairs with correlation ≥ 0.65 so you avoid unintentional double exposure.' },
        ],
        steps: [
          { title: 'Check 1D & 10D VaR / CVaR', detail: 'Note the expected tail loss in both % and INR terms so position sizing matches your sleep-at-night threshold.' },
          { title: 'Inspect the 6 Crisis Stress Scenarios', detail: 'See which holdings contribute most to drawdowns under each shock.' },
          { title: 'Scan the Correlation Matrix', detail: 'Look for dark-red high-correlation clusters (≥ 0.65) among your top 14 holdings.' },
        ],
      },
      rebalance: {
        id: 'rebalance',
        label: 'Rebalancer',
        summary: 'Compares your current India/US split, single-stock weights, and sector weights against custom guardrails and generates rebalance actions.',
        benefits: [
          { title: 'Systematic profit-booking', detail: 'Flags runaway winners that breach your max single-stock cap so you trim greed mechanically.' },
          { title: 'Direct queue integration', detail: 'Push suggested trims or allocations straight into your Action Queue without manual spreadsheet work.' },
        ],
        steps: [
          { title: 'Set target limits', detail: 'Enter desired Target India % (auto-sets US %), Max single stock weight %, Max sector weight %, and Fresh cash to deploy.' },
          { title: 'Save your caps', detail: 'Click Save caps to persist your guardrails across sessions.' },
          { title: 'Review drift & stage market rebalances', detail: 'Compare current vs. target India and US weights and click Queue to stage rebalance orders into your Action Queue (stock and sector cap breaches appear under Risk & correlation).' },
        ],
      },
    },
    proTips: [
      'Check VaR & Stress alongside Strategy & Quant Labs → Options Hedge to calculate exact Nifty Put hedges for your beta-adjusted exposure.',
    ],
    relatedTabs: ['intelligence', 'overview', 'queue', 'indices'],
  },

  intelligence: {
    id: 'intelligence',
    title: 'Strategy & Quant Labs',
    group: 'Risk & Labs',
    tagline: '8 specialized quant workspaces: What-If Shocks, 5-Factor & Brinson Attribution, Tradebook, Behavioral Edge, Paper Lab, Options Hedge, XIRR, and Style Box.',
    summary:
      'Strategy & Quant Labs houses Meridian’s institutional modeling toolkit: simulate macro shocks, decompose returns into factor and Brinson sector effects, audit trading psychology, test ideas risk-free in Paper Trading sandboxes, size Nifty options hedges, and measure true money-weighted XIRR.',
    benefits: [
      { title: 'Know *why* you made or lost money', detail: '5-Factor tilts and Brinson Attribution separate stock-selection skill from lucky sector allocation.' },
      { title: 'Fix hidden behavioral leaks', detail: 'Behavioral Edge measures your Disposition Effect, Win Rate, Profit Factor, and Expectancy from real closed trades.' },
      { title: 'Test strategies with zero real-money risk', detail: 'Paper Trading sandboxes track virtual cash, live P&L, stop-loss hits, and targets across India & US tickers.' },
      { title: 'Quantify hedges & true cashflow returns', detail: 'Size protective Nifty puts/covered calls via Options Hedge and compute exact money-weighted XIRR.' },
    ],
    steps: [
      { title: 'Pick a lab from the top tab strip', detail: 'Choose from What-If Shocks, 5-Factor & Brinson, Tradebook, Edge & Behavior, Paper Lab, Options Hedge, XIRR, or Style Box.' },
      { title: 'Simulate or log your inputs', detail: 'Adjust shock sliders (What-If), log closed trades or cashflows (Tradebook/XIRR), or open a virtual sandbox (Paper Lab).' },
      { title: 'Interpret attribution & edge metrics', detail: 'Review active allocation vs. selection alpha in Brinson, factor exposures in 5-Factor, and win/loss asymmetry in Edge & Behavior.' },
      { title: 'Translate insights into action', detail: 'Use Options Hedge contract sizing, Style Box gaps, or Paper Lab winners to refine your real portfolio plan.' },
    ],
    subGuides: {
      whatif: {
        id: 'whatif',
        label: 'What-If Shocks',
        summary: 'Interactive macro simulator letting you drag sliders for India market drop, US market drop, USD/INR move, and sector shocks.',
        benefits: [
          { title: 'Test custom scenarios instantly', detail: 'See exact rupee P&L impact of combined equity + currency moves in real time.' },
          { title: 'Discover natural currency hedges', detail: 'Observe how USD appreciation cushions Indian investors during global selloffs.' },
        ],
        steps: [
          { title: 'Pick a preset or drag sliders', detail: 'Adjust India %, US %, USD/INR %, or click a quick crash preset.' },
          { title: 'Inspect portfolio & holding impact', detail: 'Review projected new portfolio value, net rupee swing, and hardest-hit positions.' },
          { title: 'Stress-check sector & FX cushions', detail: 'Compare how US holdings or defensive sectors soften local drawdowns, then reset sliders to test another regime.' },
        ],
      },
      factors: {
        id: 'factors',
        label: '5-Factor & Brinson',
        summary: 'Measures your portfolio tilt across Value, Quality, Momentum, Low Volatility, and Size, plus Brinson-Hood-Beebower sector allocation vs. selection attribution.',
        benefits: [
          { title: 'Identify hidden style bets', detail: 'See if your portfolio is overly tilted toward high-beta momentum or lacks quality/value balance.' },
          { title: 'Separate luck from skill', detail: 'Brinson attribution splits outperformance into Sector Allocation effect vs. Stock Selection effect.' },
        ],
        steps: [
          { title: 'Inspect the 5-Factor scorecard', detail: 'Read each factor score (0–100) and check which holdings drive your strongest and weakest tilts.' },
          { title: 'Review Brinson sector attribution', detail: 'Check Allocation Effect (being in the right sector) vs. Selection Effect (picking the right stocks inside each sector).' },
          { title: 'Balance factor gaps intentionally', detail: 'If Quality or Low-Volatility scores lag, use the 41-Factor Screener to discover complementary additions.' },
        ],
      },
      trades: {
        id: 'trades',
        label: 'Tradebook',
        summary: 'Closed-trade realized P&L ledger with setup tagging, brokerage charges, holding duration, and FIFO CSV import support.',
        benefits: [
          { title: 'Accurate realized P&L record', detail: 'Feeds directly into Behavioral Edge analytics and India ITR Schedule 112A capital gains reports.' },
          { title: 'Tag winning setups', detail: 'Track which trade setups (Breakout, Value Pullback, Earnings) generate your highest net profit.' },
        ],
        steps: [
          { title: 'Log a closed trade (or import CSV)', detail: 'Enter symbol, buy/sell dates, quantity, prices, charges, and setup tag — or bulk import your broker tradebook CSV on the Tax tab.' },
          { title: 'Review realized summary', detail: 'Track net realized P&L, win rate, and per-setup performance.' },
          { title: 'Feed Behavioral Edge & ITR reports', detail: 'Switch to Edge & Behavior or Tax → ITR 112A to analyze expectancy and capital gains from your logged trades.' },
        ],
      },
      behavior: {
        id: 'behavior',
        label: 'Edge & Behavior',
        summary: 'Quantifies your trading edge (Expectancy, Profit Factor, Payoff Ratio) and psychological biases such as the Disposition Effect.',
        benefits: [
          { title: 'Catch premature winner-selling', detail: 'Disposition Effect flags if you sell winners far too early while holding losers far too long.' },
          { title: 'Measure mathematical expectancy', detail: 'Shows your average net profit per trade and Profit Factor across logged closed trades.' },
        ],
        steps: [
          { title: 'Ensure closed trades are logged', detail: 'Add closed trades in Tradebook or import your broker tradebook CSV first.' },
          { title: 'Review Profit Factor & Disposition Ratio', detail: 'Check average holding days for winners vs. losers and identify your most profitable setup.' },
          { title: 'Refine your trading rules', detail: 'Double down on setups with positive expectancy and tighten stop-losses where loser holding periods drag returns.' },
        ],
      },
      paper: {
        id: 'paper',
        label: 'Paper Lab',
        summary: 'Directional BUY & SELL signal paper-trading sandboxes with custom entry/exit dates, automatic 1W/2W/1M/3M OHLCV checkpoints, weekly & monthly follow-up cohorts, and a Signal Accuracy Scorecard.',
        benefits: [
          { title: 'Audit if signals are right or wrong', detail: 'Track both BUY calls (right when price rises) and SELL calls (right when price falls / avoids loss) with per-signal hit rates.' },
          { title: 'Weekly & monthly follow-up cadence', detail: 'Auto-evaluates +1W, +2W, +1M, and +3M historical checkpoints and flags open trades due for weekly or monthly check-ins.' },
        ],
        steps: [
          { title: 'Pick a live signal or backdate a call', detail: 'Use the 1-Click Live Signal Picker (or log from any Stock Drawer) to record BUY/SELL, signal tier, date, price, and Weekly/Monthly cadence.' },
          { title: 'Follow up weekly or monthly', detail: 'Open the Weekly / Monthly Follow-Up view to check 1W/2W/1M/3M checkpoints, log check-in reviews, and inspect cohort returns.' },
          { title: 'Measure signal accuracy', detail: 'Open the Signal Accuracy Scorecard to see your hit rate across Strong Buy, Buy, Hold, Sell, and Strong Sell tiers.' },
        ],
      },
      hedge: {
        id: 'hedge',
        label: 'Options Hedge',
        summary: 'Black-Scholes single-stock overlays (Covered Call, Protective Put, Collar) plus a 100% beta-weighted Nifty 50 Protective Put portfolio crash hedge calculator.',
        benefits: [
          { title: 'Exact contract sizing', detail: 'Calculates the right number of Nifty lots based on your total combined portfolio value (editable) and portfolio beta.' },
          { title: 'Clear hedge cost vs. protection', detail: 'Estimates premium cost as a % of portfolio and net drawdown cushion under 5%–30% Nifty drops.' },
        ],
        steps: [
          { title: 'Verify Nifty spot, lot size & beta', detail: 'Adjust index spot, lot size, implied volatility (IV %), and days to expiry (DTE).' },
          { title: 'Choose overlay or Put OTM %', detail: 'Compare Covered Call, Protective Put, or Collar payoffs on a stock, or set your Nifty 50 Protective Put OTM strike % for full beta-weighted portfolio coverage.' },
          { title: 'Inspect payoff & cost breakdown', detail: 'Compare unhedged vs. hedged P&L across crash scenarios before executing at your broker.' },
        ],
      },
      xirr: {
        id: 'xirr',
        label: 'XIRR',
        summary: 'Computes true annualized money-weighted return (XIRR) accounting for the exact timing and size of every deposit, withdrawal, and dividend.',
        benefits: [
          { title: 'True personal CAGR', detail: 'Unlike simple P&L %, XIRR accurately reflects SIPs, staggered lumpsums, and partial withdrawals.' },
          { title: 'Benchmark apples-to-apples', detail: 'Compare your annualized cashflow-weighted XIRR fairly against FD rates or index CAGR.' },
        ],
        steps: [
          { title: 'Log cashflows', detail: 'Add deposits (inflows to broker), withdrawals, and dividends with their exact dates — or auto-populate them during Tradebook CSV import.' },
          { title: 'Read annualized XIRR %', detail: 'Meridian pairs your historical cashflows with today’s live portfolio value to solve your exact annualized return.' },
          { title: 'Benchmark your money-weighted CAGR', detail: 'Compare your true XIRR against Nifty 50 / S&P 500 returns and debt rates to judge active investing payoff.' },
        ],
      },
      style: {
        id: 'style',
        label: 'Style Box',
        summary: 'Morningstar-style 3×3 equity matrix mapping your portfolio across Market Cap (Large / Mid / Small) and Style (Value / Blend / Growth) in a responsive scrollable grid.',
        benefits: [
          { title: 'Visualize portfolio balance', detail: 'Instantly see if you are crowded into Small-Cap Growth or missing Large-Cap Value ballast.' },
          { title: 'Check diversification across factors', detail: 'Click or inspect each cell to see exact weight % and holdings inside that cap/style bucket.' },
        ],
        steps: [
          { title: 'Scan the 3×3 Style Grid', detail: 'Identify your heaviest shaded cells across Large/Mid/Small and Value/Blend/Growth.' },
          { title: 'Check cap & style summary bars', detail: 'Verify that your Large/Mid/Small allocation aligns with your personal risk tolerance.' },
          { title: 'Spot underrepresented style buckets', detail: 'Use empty or light buckets to guide future diversification when deploying fresh cash.' },
        ],
      },
    },
    proTips: [
      'Importing your broker tradebook CSV on the Tax & ITR tab simultaneously populates Tradebook, Behavioral Edge, Tax Lots, and XIRR cashflows.',
      'Paper Lab automatically pulls live prices and 1Y OHLCV history across Holdings, Watchlist, Nifty 500, and US indices for automated +1W/+2W/+1M/+3M signal accuracy checkpoints.',
    ],
    relatedTabs: ['analytics', 'tax', 'indices', 'losers'],
  },

  pulse: {
    id: 'pulse',
    title: 'Market Pulse',
    group: 'Risk & Labs',
    tagline: 'Weekly portfolio health checkup, curated sentiment news log, and insider / promoter pledge tracker.',
    summary:
      'Market Pulse monitors the qualitative and technical pulse of your portfolio through a weekly 100-point health score, high-impact news tracking, and promoter/bulk/block/pledge disclosures.',
    benefits: [
      { title: 'Early warning on governance risk', detail: 'Track promoter share pledges, insider selling, and negative catalysts alongside price trends.' },
      { title: 'Structured weekly review', detail: 'Weekly Health Check scores breadth, 200 DMA posture, overbought/oversold extremes, and concentration in one checklist.' },
    ],
    steps: [
      { title: 'Run the Weekly Health Check', detail: 'Review your overall health score, % of holdings above 200 DMA, red-flag holdings, and suggested focus items.' },
      { title: 'Log key catalysts in News Feed', detail: 'Save important earnings, regulatory, or order-win headlines tagged as Bullish, Neutral, or Bearish with optional HTTPS source links.' },
      { title: 'Track Insider Deals & Promoter Pledges', detail: 'Switch to Insider & Pledge to record promoter buying/selling, bulk/block deals, or pledge % changes.' },
    ],
    subGuides: {
      health: {
        id: 'health',
        label: 'Health Check',
        summary: 'Automated weekly checkup scoring trend health, valuation balance, overbought/oversold stretch, and governance posture.',
        benefits: [
          { title: 'Objective weekly scorecard', detail: 'Summarizes portfolio vitality without noise so you focus on true warning signs.' },
          { title: 'Immediate action triage', detail: 'Highlights overextended or broken-trend positions that need stop-loss or valuation review.' },
        ],
        steps: [
          { title: 'Review the Health Score', detail: 'Check overall score and green/amber/red diagnostic pills.' },
          { title: 'Inspect breadth & trend metrics', detail: 'Check % of holdings above 200 DMA, overbought RSI clusters, and concentration flags.' },
          { title: 'Click flagged stocks', detail: 'Open any flagged holding’s drawer to review fundamentals, stop-losses, or thesis drift.' },
        ],
      },
      news: {
        id: 'news',
        label: 'News Feed',
        summary: 'Curated, sentiment-tagged news and catalyst journal linked to your symbols.',
        benefits: [
          { title: 'Remember why stocks moved', detail: 'Keep an auditable timeline of major announcements and high-impact catalysts per company.' },
          { title: 'Filter signal from market noise', detail: 'Tag sentiment and impact level so material thesis shifts stand out during reviews.' },
        ],
        steps: [
          { title: 'Add a headline', detail: 'Enter symbol, headline, source, sentiment (Bullish/Neutral/Bearish), and optional HTTPS link.' },
          { title: 'Filter high-impact items', detail: 'Review high-impact catalysts across your holdings before making buy/sell decisions.' },
          { title: 'Audit sentiment shifts over time', detail: 'Look for clusters of bearish catalysts on a single stock to spot early thesis erosion.' },
        ],
      },
      deals: {
        id: 'deals',
        label: 'Insider & Pledge',
        summary: 'Tracks promoter open-market buys/sells, bulk & block institutional deals, and promoter share pledging percentages.',
        benefits: [
          { title: 'Spot skin-in-the-game signals', detail: 'Consistent promoter buying often signals confidence, whereas rising pledges warn of forced-selling risk.' },
          { title: 'Monitor institutional flows', detail: 'Log bulk and block deals to see where smart money is entering or exiting your holdings.' },
        ],
        steps: [
          { title: 'Record a deal or pledge update', detail: 'Choose symbol, deal type (Promoter Buy/Sell, Bulk, Block, Pledge), actor, value or pledge %, and date.' },
          { title: 'Watch pledge warnings', detail: 'Review any stock where promoter pledge exceeds safe comfort thresholds.' },
          { title: 'Cross-check with price action', detail: 'Open the stock drawer or chart to confirm whether insider buying aligns with technical accumulation.' },
        ],
      },
    },
    proTips: [
      'You can also log forensic filing and concall red flags inside any stock’s drawer under the Filing Vault section.',
    ],
    relatedTabs: ['brief', 'earnings', 'losers', 'fundamentals'],
  },
};
