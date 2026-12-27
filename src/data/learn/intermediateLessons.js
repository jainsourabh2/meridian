export const INTERMEDIATE_LESSONS = [
  {
    id: 'i-sr-trend',
    level: 'intermediate',
    title: 'Support, Resistance & Trend Structure',
    readMin: 5,
    tag: 'Technicals',
    summary: 'Identify uptrends vs downtrends, horizontal S1/S2/R1/R2 zones, role reversal, and closing-basis breaks.',
    sections: [
      {
        heading: 'Defining the trend',
        bullets: [
          'Uptrend: a sequence of higher highs (HH) and higher lows (HL).',
          'Downtrend: a sequence of lower highs (LH) and lower lows (LL).',
          'Sideways / Range: price bounces between roughly flat support and resistance.',
        ],
      },
      {
        heading: 'Zones, not razor-thin lines',
        body: 'Support is a price zone where buying previously overwhelmed selling; resistance is where selling capped rallies. Treat S1/R1 as bands rather than exact rupees, because intraday wicks often poke slightly past a level before reversing.',
      },
      {
        heading: 'Role reversal (polarity)',
        body: 'Once a major resistance level breaks decisively upward, it frequently turns into support on the next pullback (and vice versa).',
      },
    ],
    example: {
      title: 'Waiting for a closing-basis confirmation',
      text: 'If R1 sits at ₹1,000 and price spikes to ₹1,012 at noon before closing at ₹988, that is a failed intraday breakout. Waiting for a daily close above ₹1,000 filters out many traps.',
    },
    keyTakeaways: [
      'Always map the broader trend first; fighting a strong downtrend lowers your win rate.',
      'Validate breakouts and stop-loss hits on a daily closing basis, not noisy intraday ticks.',
      'More prior touches on a support or resistance zone generally make the eventual break more significant.',
    ],
    inMeridian: { label: 'Check S/R in Loss analyzer', tab: 'losers' },
    quiz: {
      question: 'When a stock decisively breaks above a long-standing resistance zone at ₹500, that ₹500 zone often becomes:',
      options: ['A new resistance zone', 'A new support zone on pullbacks', 'Irrelevant immediately', 'Its 52-week low'],
      answerIdx: 1,
      explanation: 'This is the principle of polarity (role reversal): prior supply zones often attract buyers who missed the breakout.',
    },
  },
  {
    id: 'i-ma-mom',
    level: 'intermediate',
    title: 'Moving Averages & Momentum (SMA, EMA, RSI, MACD)',
    readMin: 5,
    tag: 'Indicators',
    summary: 'Combine trend-following moving averages with momentum oscillators to time entries and spot exhaustion.',
    sections: [
      {
        heading: 'SMA vs EMA',
        bullets: [
          'SMA (Simple Moving Average) weights all days equally. SMA 50 tracks medium-term trend; SMA 200 tracks long-term trend.',
          'EMA (Exponential Moving Average) gives more weight to recent candles, reacting faster (e.g., EMA 9 and EMA 21).',
          'Golden Cross: SMA 50 crosses above SMA 200 (long-term bullish). Death Cross: SMA 50 crosses below SMA 200 (bearish).',
        ],
      },
      {
        heading: 'RSI (14) & MACD',
        bullets: [
          'RSI (0-100): below 30-35 is oversold (watch for bounce); 50-68 is a healthy uptrend; above 70 is overbought.',
          'RSI Divergence: if price makes a lower low while RSI makes a higher low, selling momentum is fading (bullish divergence).',
          'MACD Histogram: measures the gap between MACD and its signal line. Crossing from negative to positive signals rising upward momentum.',
        ],
      },
    ],
    example: {
      title: 'Overbought does not mean "sell immediately"',
      text: 'In a strong uptrend, a stock can stay at RSI 70-80 for weeks while climbing 30%. Combine overbought RSI with resistance or a breakdown below EMA 21 before trimming.',
    },
    keyTakeaways: [
      'Use moving averages in trending markets and oscillators (RSI/Stochastic) in ranging markets.',
      'Pair one trend indicator (SMA 50/200) with one momentum indicator (RSI or MACD) instead of ten overlapping ones.',
      'A rising stock pulling back to SMA 50 with RSI cooling near 45-50 is a classic positional setup.',
    ],
    inMeridian: { label: 'Open Technical scanner', tab: 'technicals' },
    quiz: {
      question: 'What is a bullish RSI divergence?',
      options: [
        'Price hits a higher high and RSI hits a higher high',
        'Price makes a lower low while RSI makes a higher low',
        'RSI stays above 80 for five days',
        'RSI drops below 20 during an uptrend',
      ],
      answerIdx: 1,
      explanation: 'A higher low on RSI during a lower low in price shows downside momentum is weakening, often preceding a reversal.',
    },
  },
  {
    id: 'i-vol',
    level: 'intermediate',
    title: 'Volatility & Volume: Bollinger Bands, ATR, OBV & SuperTrend',
    readMin: 5,
    tag: 'Indicators',
    summary: 'Spot coiled breakouts with BB squeezes, size stops with ATR, and track smart money flow with OBV.',
    sections: [
      {
        heading: 'Bollinger Bands & Squeeze',
        body: 'Bollinger Bands sit 2 standard deviations above and below SMA 20. When the bands pinch tightly together (a BB Squeeze, bandwidth under 10%), volatility is compressed and a sharp directional expansion often follows.',
      },
      {
        heading: 'ATR (Average True Range)',
        body: 'ATR measures average daily high-low range. A volatile stock with 5% ATR needs a wider stop-loss than a calm stock with 1.5% ATR so routine noise does not knock you out prematurely.',
      },
      {
        heading: 'OBV & SuperTrend',
        bullets: [
          'OBV (On-Balance Volume) adds volume on up days and subtracts it on down days. Rising OBV during flat price action hints at accumulation.',
          'SuperTrend uses ATR to plot a clean trailing support/resistance line that flips between Bullish and Bearish.',
        ],
      },
    ],
    example: {
      title: 'ATR-adjusted stop-loss',
      text: 'If S1 support is ₹250 and 14-day ATR is ₹8, placing a closing stop-loss at S1 - 0.5 x ATR = ₹246 gives the stock breathing room below S1 without exposing you to a deep slide.',
    },
    keyTakeaways: [
      'A Bollinger Band squeeze tells you a big move is likely coming, not which direction; wait for the breakout close.',
      'Always adapt stop-loss distance to the stock own ATR instead of using a flat 3% rule everywhere.',
      'OBV accumulation alongside a tight base strengthens breakout conviction.',
    ],
    inMeridian: { label: 'Filter BB Squeeze in Technicals', tab: 'technicals' },
    quiz: {
      question: 'What does a tight Bollinger Band squeeze indicate?',
      options: [
        'Guaranteed upward rally tomorrow',
        'Very low recent volatility, often preceding a sharp move in either direction',
        'The company is about to pay a dividend',
        'Extreme overbought conditions',
      ],
      answerIdx: 1,
      explanation: 'Volatility is cyclical: quiet compression (narrow bands) tends to be followed by directional expansion.',
    },
  },
  {
    id: 'i-patterns',
    level: 'intermediate',
    title: 'Classical Chart Patterns: Reversals, Wedges & Continuations',
    readMin: 6,
    tag: 'Patterns',
    summary: 'How to read Double Bottoms, Head & Shoulders, Wedges, Triangles, Rounding Bottoms, Cup & Handle, and Flags.',
    sections: [
      {
        heading: 'Reversal patterns',
        bullets: [
          'Double Bottom (W) / Double Top (M): two similar lows or highs separated by a peak/trough (the neckline). Confirmed only when price closes across the neckline.',
          'Head & Shoulders / Inverse H&S: three swings with the middle one most extreme. Neckline break signals trend change.',
          'Rounding Bottom / Top: slow, gradual U-shaped shift from selling to accumulation (or inverted U from buying to distribution).',
        ],
      },
      {
        heading: 'Wedges & Triangles',
        bullets: [
          'Rising Wedge (typically bearish): higher highs and steeper higher lows converging upward as momentum fades.',
          'Falling Wedge (typically bullish): steeper lower highs and shallower lower lows squeezing downward.',
          'Ascending / Descending Triangle: flat horizontal level pressured by rising lows (bullish) or falling highs (bearish).',
        ],
      },
      {
        heading: 'Continuation patterns',
        bullets: [
          'Cup & Handle: U-shaped base followed by a shallow, low-volume pullback (the handle) before breaking above the rim.',
          'Bull / Bear Flag: sharp flagpole move followed by a tight, brief consolidation that pauses before resuming the trend.',
        ],
      },
    ],
    example: {
      title: 'Avoiding premature pattern trades',
      text: 'A "Forming" Double Bottom is only a hypothesis. The actual signal triggers when price closes above the neckline, ideally on above-average volume, with a stop-loss below the second low or recent swing.',
    },
    keyTakeaways: [
      'A pattern is only confirmed on a breakout/breakdown across its neckline, rim, or trendline.',
      'Higher timeframe patterns (110D-180D) are generally more reliable than tiny 10-day shapes.',
      'Watch for fakeouts: if price breaks out and immediately closes back inside the pattern, step aside.',
    ],
    inMeridian: { label: 'Scan Chart Patterns', tab: 'technicals' },
    quiz: {
      question: 'Which pattern is generally considered a bearish reversal or breakdown warning?',
      options: ['Falling Wedge', 'Rising Wedge', 'Cup & Handle', 'Inverse Head & Shoulders'],
      answerIdx: 1,
      explanation: 'A Rising Wedge shows narrowing upward swings with fading momentum and statistically resolves downward more often than upward.',
    },
  },
  {
    id: 'i-quality',
    level: 'intermediate',
    title: 'Deep-Dive Fundamentals & Quality Screening',
    readMin: 5,
    tag: 'Fundamentals',
    summary: 'Go past P/E using ROCE, OPM, revenue vs PAT growth, promoter holding, and peer medians.',
    sections: [
      {
        heading: 'ROCE vs ROE',
        body: 'ROCE (Return on Capital Employed) measures return on both equity and debt combined. If a company has 28% ROE but only 11% ROCE, heavy borrowing is doing the lifting rather than operational excellence.',
      },
      {
        heading: 'Margins & Growth Quality',
        bullets: [
          'OPM (Operating Profit Margin): shows pricing power. Stable or expanding OPM indicates a durable moat.',
          'Revenue vs PAT growth: ideally both grow together. If PAT jumps while revenue is flat, check whether it came from real cost cuts or one-off other income.',
        ],
      },
      {
        heading: 'Promoter skin in the game',
        body: 'Steady or rising promoter holding (with zero or minimal pledged shares) aligns management with minority investors. Exception: widely held, professionally managed firms (like HDFC Bank or BSE) have 0% promoter holding by design.',
      },
    ],
    example: {
      title: 'Spotting a quality compounder',
      text: 'A business with ROCE > 20%, OPM > 18%, D/E < 0.3, and 15%+ revenue & PAT growth can justify a higher P/E than a slow-growing, high-debt peer trading at half the multiple.',
    },
    keyTakeaways: [
      'Compare ROE and ROCE together; a huge gap between them points to leverage.',
      'Check sector medians so you know whether a company is a leader or laggard in its own industry.',
      'Consistent promoter selling or rising share pledging is an early red flag worth investigating.',
    ],
    inMeridian: { label: 'Compare Sector peers', tab: 'sectors' },
    quiz: {
      question: 'A non-financial company reports 30% ROE and 10% ROCE. What should you check first?',
      options: [
        'Its logo design',
        'Whether high debt (leverage) is inflating its ROE',
        'Its 52-week high date',
        'Whether it is listed on BSE or NSE',
      ],
      answerIdx: 1,
      explanation: 'ROE looks only at equity, while ROCE includes debt. A large gap usually means heavy borrowing is magnifying returns and risk.',
    },
  },
  {
    id: 'i-risk',
    level: 'intermediate',
    title: 'Stop-Losses, Risk-Reward & Investor Psychology',
    readMin: 5,
    tag: 'Risk & Mind',
    summary: 'Position sizing by risk per trade, asymmetric math of losses, and beating the disposition effect.',
    sections: [
      {
        heading: 'The asymmetric math of losses',
        body: 'A 10% loss needs an 11.1% gain to break even. A 50% loss needs a 100% gain. Protecting downside is mathematically far more powerful than chasing slightly bigger winners.',
      },
      {
        heading: 'Risk-reward & the 1-2% rule',
        bullets: [
          'Define your exit (stop-loss) before entering a trade, and aim for at least a 2:1 reward-to-risk ratio.',
          'At 2:1 reward-to-risk, you only need to be right 40% of the time to be profitable.',
          'Risk at most 1% to 2% of total portfolio capital on a single trade stop-loss.',
        ],
      },
      {
        heading: 'Common behavioral traps',
        bullets: [
          'Disposition effect: selling winners too early to "lock in" small gains while holding losers indefinitely hoping to break even.',
          'Anchoring: fixating on your buy price ("I will sell when it gets back to ₹1,000"). The market does not know or care what you paid.',
          'Sunk-cost fallacy: keeping weak Tier-C stocks because you have already waited years.',
        ],
      },
    ],
    example: {
      title: 'The "would I buy it today?" test',
      text: 'Look at a stock down 35% in your portfolio. If you had that same cash today, would you buy this exact stock over every other opportunity? If not, holding it is just anchoring.',
    },
    keyTakeaways: [
      'Cutting a loss at -10% preserves capital for your highest-conviction ideas.',
      'Your buy price is irrelevant to a stock future direction; judge every holding on today fundamentals and chart.',
      'Trail your stop-loss upward on strong winners to protect profits without capping upside.',
    ],
    inMeridian: { label: 'Audit losers in Loss analyzer', tab: 'losers' },
    quiz: {
      question: 'If a stock drops 50% from ₹200 to ₹100, what percentage gain is needed just to break even?',
      options: ['50%', '75%', '100%', '150%'],
      answerIdx: 2,
      explanation: 'Going from ₹100 back to ₹200 requires a +₹100 gain on ₹100, which is +100%.',
    },
  },
  {
    id: 'i-breadth',
    level: 'intermediate',
    title: 'Market Breadth, Regimes & Internal Health',
    readMin: 5,
    tag: 'Markets',
    summary: 'Look beneath the headline index using % above 20/50/200 DMA, Advance-Decline ratios, and 52-week highs to spot regime shifts early.',
    sections: [
      {
        heading: 'Why headline indices can fool you',
        body: 'Market-cap weighted indices like Nifty 50 or the S&P 500 can climb to new highs driven by just 5 or 6 mega-cap stocks while 70% of the broader market quietly enters a downtrend. Market breadth measures how many individual stocks are actually participating.',
      },
      {
        heading: 'Core breadth indicators',
        bullets: [
          '% Stocks above 200 DMA: measures long-term structural health. Above 65% indicates a broad bull market; below 30% signals broad bear territory or deep oversold washouts.',
          '% Stocks above 20 & 50 DMA: captures short- and medium-term momentum thrusts and overheated pullbacks (>85% often cools off; <15% often bounces).',
          'Advance-Decline Ratio & Net 52W Highs vs Lows: healthy rallies expand new 52-week highs; major tops often show shrinking new highs weeks before the index breaks.',
        ],
      },
      {
        heading: 'Adapting your sizing to the regime',
        body: 'In a Strong Bull or Healthy Uptrend regime, breakouts follow through reliably and holding winners pays off. In a Narrow or Defensive Bear regime, tighten stops, hold more cash, avoid chasing extended breakouts, and focus only on top relative-strength leaders.',
      },
    ],
    example: {
      title: 'Spotting a bearish breadth divergence',
      text: 'Nifty 50 hits a fresh all-time high, yet only 38% of Nifty 500 stocks trade above their 50 DMA (down from 74% two months earlier) and 52-week lows exceed 52-week highs. That divergence warns to reduce aggressive mid-cap exposure before the broader correction arrives.',
    },
    keyTakeaways: [
      'Never judge market health solely from the headline Nifty 50 or S&P 500 level; check broader Nifty 500 / US 500 participation.',
      'Extreme breadth readings (<15% above 20 DMA) often mark capitulation bottoms worth watching for reversals.',
      'Match your position sizing and breakout aggression to the current Market Regime.',
    ],
    inMeridian: { label: 'Open Market Breadth & Regime', tab: 'indices' },
    quiz: {
      question: 'If the headline Nifty 50 makes a new high while the percentage of Nifty 500 stocks above their 50-day moving average falls sharply, this signals:',
      options: [
        'Broad-based healthy participation across all sectors',
        'Narrow breadth divergence driven by only a few heavyweights, raising pullback risk',
        'That every small-cap stock is hitting 52-week highs',
        'Guaranteed zero volatility ahead',
      ],
      answerIdx: 1,
      explanation: 'When fewer stocks participate in an index rally, leadership narrows and the market becomes fragile if the few mega-cap leaders stumble.',
    },
  },
  {
    id: 'i-screening',
    level: 'intermediate',
    title: 'Building Systematic Stock Screens & Backtesting Ideas',
    readMin: 5,
    tag: 'Screening',
    summary: 'Combine quality, valuation, and momentum rules across 1,000+ stocks without falling into overfitting or survivorship traps.',
    sections: [
      {
        heading: 'The 3-pillar screener recipe',
        bullets: [
          'Quality filter (weed out fragile businesses): ROE > 15%, ROCE > 15%, Debt/Equity < 0.8, Sales & PAT growth > 10%.',
          'Valuation guardrail (avoid overpaying): P/E below sector median or PEG < 2.0, paired with healthy OPM.',
          'Technical confirmation (avoid falling knives): Price > SMA 50 and SMA 200, RSI between 48 and 68, and within 15% of 52-week high.',
        ],
      },
      {
        heading: 'Testing rules before risking real money',
        body: 'Backtesting shows how a factor combination (such as Quality + Momentum) behaved historically, while paper trading tests your actual execution discipline live. Together they keep you from trading on gut feelings or social-media hype.',
      },
      {
        heading: 'Avoid overfitting & bias',
        body: 'If you tweak ten hyper-specific thresholds ("RSI between 53.2 and 57.8 and P/E < 21.4") until only 3 past winners match, you are curve-fitting noise. Keep screens to 3 to 5 intuitive rules grounded in economic logic.',
      },
    ],
    example: {
      title: 'Filtering 1,018 stocks down to a focused watchlist',
      text: 'Start with Nifty 500 + US 518 stocks (1,018 total). Apply ROCE > 18% & D/E < 0.5 (narrows to ~190). Add PAT growth > 15% & P/E < 35 (~62). Require Price > SMA 50 & RSI 50-68 (~14 actionable candidates ready for deep research).',
    },
    keyTakeaways: [
      'A stock screen is a funnel to generate research candidates, never a blind buy list.',
      'Simple, 3-to-5-rule screens generalize far better out of sample than over-tuned 15-rule formulas.',
      'Save winning screens as automated alerts and test new strategies in a paper portfolio first.',
    ],
    inMeridian: { label: 'Launch 41-Factor Custom Screener', tab: 'indices' },
    quiz: {
      question: 'Why is a 12-rule screen tuned to exact decimal numbers from last year top winners usually dangerous?',
      options: [
        'It runs too fast on modern computers',
        'It overfits historical noise and tends to fail on future market data',
        'Exchanges ban custom stock screens',
        'It always selects zero-debt companies',
      ],
      answerIdx: 1,
      explanation: 'Overfitting memorizes past quirks instead of capturing durable economic drivers like profitability, reasonable valuation, and trend strength.',
    },
  },
  {
    id: 'i-risk-metrics',
    level: 'intermediate',
    title: 'Portfolio Risk Metrics: Sharpe, Sortino, Beta, Drawdown & Overlap',
    readMin: 5,
    tag: 'Portfolio',
    summary: 'Evaluate return per unit of risk, measure peak-to-trough drawdown pain, and uncover hidden correlation and ETF/MF overlap.',
    sections: [
      {
        heading: 'Return is only half the story',
        bullets: [
          'Sharpe Ratio: (Portfolio Return - Risk-Free Rate) / Total Volatility. Above 1.0 is solid; above 1.5 is strong.',
          'Sortino Ratio: improves on Sharpe by penalizing ONLY downside volatility, not sharp upward rallies.',
          'Maximum Drawdown (Max DD): the largest peak-to-trough drop you had to endure. A portfolio with 18% return and -12% Max DD is far easier to hold than one with 20% return and -45% Max DD.',
        ],
      },
      {
        heading: 'Beta, Active Share & Correlation',
        bullets: [
          'Beta measures sensitivity to the benchmark (Nifty 50 / S&P 500). Beta 1.3 tends to move ~1.3x as much as the index.',
          'Correlation (-1 to +1): owning 6 different IT stocks or 5 private banks gives high correlation (>0.75) because they fall together on the same news.',
          'Active Share & Overlap X-Ray: if your stock portfolio plus 3 mutual funds hold 22% combined weight in the same two mega-cap banks, your true concentration is far higher than it looks.',
        ],
      },
    ],
    example: {
      title: 'Why Sortino beats Sharpe for growth investors',
      text: 'Two portfolios both return 22% with a 7% risk-free rate. Portfolio A swings gently up and down (Sortino 1.4). Portfolio B has explosive upside months and shallow dips (Sortino 2.6). Sharpe penalizes Portfolio B for upside volatility; Sortino rewards it.',
    },
    keyTakeaways: [
      'Always judge portfolio performance alongside Max Drawdown and Sortino Ratio, not return alone.',
      'Check pairwise correlation so your diversification actually holds up during market sell-offs.',
      'Run a look-through Overlap X-Ray across your direct stocks, ETFs, and mutual funds once a quarter.',
    ],
    inMeridian: { label: 'Open Risk & Attribution Analytics', tab: 'analytics' },
    quiz: {
      question: 'How does the Sortino Ratio improve upon the Sharpe Ratio?',
      options: [
        'It ignores the risk-free interest rate',
        'It only penalizes harmful downside volatility instead of treating big upside gains as risk',
        'It doubles the portfolio beta',
        'It measures only dividend income',
      ],
      answerIdx: 1,
      explanation: 'Sharpe treats upside spikes and downside crashes identically as volatility; Sortino focuses purely on downside deviation.',
    },
  },
  {
    id: 'i-earnings-events',
    level: 'intermediate',
    title: 'Earnings Season, Guidance, Bulk Deals & Insider Signals',
    readMin: 4,
    tag: 'Research',
    summary: 'Decode why stocks drop on "good" earnings, read YoY vs QoQ growth, and distinguish noisy filings from high-signal insider buys.',
    sections: [
      {
        heading: 'Expectations & Guidance move stocks, not past headlines',
        body: 'Stock prices already discount what analysts expect. If a company grows profit 18% YoY when the market priced in 25%, or if management lowers next-quarter margin guidance, the stock often gaps down despite a "record profit" headline.',
      },
      {
        heading: 'YoY vs QoQ & margin quality',
        bullets: [
          'Compare Year-over-Year (YoY, e.g., Q3 vs last year Q3) for seasonal businesses like retail, AC makers, and travel.',
          'Compare Quarter-over-Quarter (QoQ) for fast-shifting sectors like IT services, semiconductors, or turnaround cyclicals.',
          'Watch EBITDA/Operating Margin alongside revenue: volume-led growth with steady margins beats one-off tax or other-income boosts.',
        ],
      },
      {
        heading: 'Reading insider trades & bulk/block deals',
        body: 'Insiders sell shares for many innocent reasons (taxes, buying a home, diversification), so a small sale is rarely fatal. Open-market buying by promoters or senior executives with their own cash, or sustained institutional block accumulation, is a far stronger positive signal.',
      },
    ],
    example: {
      title: 'The "Beat & Cut" post-earnings drop',
      text: 'A software company beats Q4 EPS by +4%, yet the stock falls -9% at the open because full-year revenue guidance was trimmed from 16% to 11%. Forward guidance almost always outweighs backward-looking beats.',
    },
    keyTakeaways: [
      'Avoid oversized leveraged bets right before earnings announcements because overnight gap risk bypasses stop-losses.',
      'Log every quarterly thesis check (guidance, margins, order book) in your earnings journal to track execution over time.',
      'Weight open-market promoter buying much higher than routine ESOP sales.',
    ],
    inMeridian: { label: 'Open Earnings & Thesis Tracker', tab: 'earnings' },
    quiz: {
      question: 'Why does a stock frequently fall right after announcing record quarterly revenue and profit?',
      options: [
        'Because exchanges automatically lower prices on earnings day',
        'Because actual results or forward guidance came in below what the market had already priced in',
        'Because quarterly results do not include dividends',
        'Because P/E becomes undefined after earnings',
      ],
      answerIdx: 1,
      explanation: 'Markets are forward-looking: prices react to the surprise versus expectations and especially to management guidance for upcoming quarters.',
    },
  },
];
