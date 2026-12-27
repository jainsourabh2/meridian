export const ADVANCED_LESSONS = [
  {
    id: 'a-fib',
    level: 'advanced',
    title: 'Fibonacci Retracements & Confluence Zones',
    readMin: 5,
    tag: 'Technicals',
    summary: 'Use the 38.2% to 61.8% golden pocket together with S/R, moving averages, and RSI for high-probability setups.',
    sections: [
      {
        heading: 'How Fibonacci retracements work',
        body: 'In a strong trend, pullbacks rarely go in a straight line back to zero. Traders watch key ratios of the prior swing high-to-low range: 23.6%, 38.2%, 50%, 61.8%, and 78.6%.',
      },
      {
        heading: 'The golden pocket (38.2% - 61.8%)',
        body: 'Healthy trend pullbacks frequently stall and reverse inside the 38.2% to 61.8% zone. Shallow pullbacks stopping at 23.6%-38.2% signal very strong momentum; breaks past 78.6% often invalidate the swing.',
      },
      {
        heading: 'Confluence is everything',
        body: 'Never buy blindly just because price touches 61.8%. Look for confluence: at least two or three independent signals lining up at the same price, such as the 50% Fib level + prior horizontal support (S1) + rising SMA 50 + bullish reversal candle.',
      },
    ],
    example: {
      title: 'Building a 3-factor confluence entry',
      text: 'A stock rallies from ₹400 to ₹600. Its 50% Fib retracement is ₹500. If prior resistance (now S1) is ₹498 and SMA 50 sits at ₹502, the ₹498-₹502 band is a high-conviction zone to watch for a bounce.',
    },
    keyTakeaways: [
      'Fibonacci levels are self-fulfilling watch zones, not magic walls.',
      'Stack confluence (Fib + S/R + SMA + momentum) to dramatically cut false signals.',
      'Anchor your retracement on the clear swing high and swing low of the active timeframe.',
    ],
    inMeridian: { label: 'Toggle Fibonacci on any chart', tab: 'holdings' },
    quiz: {
      question: 'What is "confluence" in technical analysis?',
      options: [
        'Using only one indicator on a 1-minute chart',
        'Multiple independent technical signals lining up around the same price zone',
        'Buying two stocks in the same sector',
        'When a stock crosses its IPO price',
      ],
      answerIdx: 1,
      explanation: 'Confluence combines unrelated tools (e.g., Fib + S/R + SMA 50) at the same zone to improve odds.',
    },
  },
  {
    id: 'a-valuation',
    level: 'advanced',
    title: 'Valuation Beyond P/E: EV/EBITDA, PEG, P/S & DCF',
    readMin: 6,
    tag: 'Valuation',
    summary: 'Value cyclicals, capital-intensive firms, and high-growth companies when plain P/E breaks down.',
    sections: [
      {
        heading: 'When P/E misleads',
        bullets: [
          'Cyclicals (metals, oil, shipping) look "cheap" (low P/E) right at peak earnings and "expensive" (high P/E) at the bottom of the cycle.',
          'Early-stage / high-growth companies reinvesting heavily may show tiny or negative earnings.',
          'High-debt companies distort P/E because Enterprise Value includes debt while market cap does not.',
        ],
      },
      {
        heading: 'Better tools for the job',
        bullets: [
          'EV/EBITDA: compares total business value (market cap + debt - cash) to operating cash earnings. Neutral to capital structure and great for manufacturing, telecom, and infra.',
          'PEG ratio (P/E divided by annual EPS growth %): under 1.0 suggests you are paying a modest price for growth (GARP).',
          'Price-to-Sales (P/S): useful for fast-growing software/tech firms not yet maximizing net profit, paired with gross margin.',
          'DCF intuition: a business is worth the present value of all future free cash flows it will ever generate. Higher interest rates reduce the present value of distant cash flows.',
        ],
      },
    ],
    example: {
      title: 'Why rising interest rates hurt high-P/E tech stocks',
      text: 'When risk-free bond yields rise from 4% to 6%, profits expected 10 years from now are discounted more heavily. High-growth tech stocks with most cash flows far in the future drop more than steady cash-cow value stocks.',
    },
    keyTakeaways: [
      'Match the valuation multiple to the business model (P/B for banks, EV/EBITDA for infra/cyclicals, PEG/FCF for growth).',
      'Always demand a margin of safety when valuation relies on optimistic multi-year growth assumptions.',
      'Free cash flow (operating cash flow minus capex) is harder to dress up than accounting net profit.',
    ],
    inMeridian: { label: 'Compare ratios side by side', tab: 'compare' },
    quiz: {
      question: 'Why do cyclical commodity stocks often look "cheapest" on P/E right before a downturn?',
      options: [
        'Because investors forget about them',
        'Because peak-cycle profits inflate the denominator (E), making P/E temporarily tiny',
        'Because they have no revenue',
        'Because dividends are subtracted from P/E',
      ],
      answerIdx: 1,
      explanation: 'At the top of a commodity cycle, earnings are temporarily unsustainable; P/E looks low just before earnings normalize downward.',
    },
  },
  {
    id: 'a-macro',
    level: 'advanced',
    title: 'Sector Rotation, Macro Cycles & Relative Strength',
    readMin: 5,
    tag: 'Macro',
    summary: 'How interest rates, inflation, and currency trends rotate leadership across sectors and geographies.',
    sections: [
      {
        heading: 'How sectors rotate across the cycle',
        bullets: [
          'Early recovery (falling/low rates): financials, autos, real estate, consumer discretionary.',
          'Mid-cycle expansion: industrials, capital goods, technology, materials.',
          'Late cycle (rising inflation/rates): energy, commodities, metals.',
          'Slowdown / recession: pharma, healthcare, FMCG/staples, utilities, gold.',
        ],
      },
      {
        heading: 'Relative strength (RS)',
        body: 'During a market correction, watch which stocks fall the least and recover to new highs first. Those stocks are displaying strong relative strength and often lead the next rally.',
      },
      {
        heading: 'USD/INR sensitivity (for Indian investors)',
        body: 'A weaker rupee boosts INR revenues for export-heavy sectors (IT services, export pharma) and increases the INR value of your US holdings. It raises input costs for oil marketing and import-heavy firms.',
      },
    ],
    example: {
      title: 'Using normalized % return comparison',
      text: 'Rebasing 3-4 stocks to 0% on the same start date strips out share-price differences (e.g., ₹200 vs ₹4,000) so you can immediately see which sector peer is delivering superior relative strength.',
    },
    keyTakeaways: [
      'No single sector leads forever; tracking your sector allocation prevents being stuck in last cycle winners.',
      'Relative strength during market pullbacks is one of the cleanest institutional footprints.',
      'Track interest-rate and currency trends because they quietly shift margins across entire sectors.',
    ],
    inMeridian: { label: 'Compare normalized returns', tab: 'compare' },
    quiz: {
      question: 'Which Indian sector generally benefits when the Indian Rupee weakens against the US Dollar?',
      options: [
        'Crude oil importers',
        'IT services exporters earning in USD',
        'Domestic airlines paying USD lease costs',
        'Purely domestic fertilizer importers',
      ],
      answerIdx: 1,
      explanation: 'Exporters earning in USD convert each dollar into more rupees while paying most employee/operating costs in INR.',
    },
  },
  {
    id: 'a-fx-alloc',
    level: 'advanced',
    title: 'Multi-Market Investing, FX Risk & Rebalancing',
    readMin: 5,
    tag: 'Allocation',
    summary: 'Combining India and US equities, measuring return in INR vs USD, and rebalancing winners vs losers.',
    sections: [
      {
        heading: 'Why own both India and US equities',
        body: 'India offers high domestic GDP growth, banking, infra, and manufacturing. The US gives direct exposure to global frontier technology, semiconductors, AI platforms, and USD-denominated reserve-currency assets.',
      },
      {
        heading: 'Your real return = Stock return + FX return',
        body: 'If a US stock rises +10% in USD while USD/INR rises +3% (rupee weakens), your INR return is roughly +13.3%. Conversely, if the rupee strengthens 3%, your INR return shrinks to ~+6.7%. Always evaluate your US stocks in both currencies.',
      },
      {
        heading: 'Disciplined rebalancing',
        body: 'Once a quarter or twice a year, review your India/US split and sector weights. Trim oversized positions that have drifted far above target and redeploy into underrepresented, high-conviction opportunities rather than chasing what just doubled.',
      },
    ],
    example: {
      title: 'Toggling USD vs INR in Meridian',
      text: 'Switch the top bar between US: $ USD and US: ₹ INR to separate pure company performance (USD) from currency-translated wealth impact (INR).',
    },
    keyTakeaways: [
      'Geographic diversification reduces single-country regulatory and macro risk.',
      'Historically, gradual INR depreciation (~3-4%/yr) has been a mild tailwind for Indian investors holding US assets.',
      'Factor in remittance fees, FX spreads, and LRS/TCS rules when funding foreign brokerage accounts.',
    ],
    inMeridian: { label: 'Check India vs US split', tab: 'overview' },
    quiz: {
      question: 'A US stock is flat (0% in USD) over a year, while USD/INR moves from ₹85 to ₹90. For an Indian investor, the holding INR value is:',
      options: ['Down ~5.9%', 'Unchanged (0%)', 'Up ~5.9%', 'Halved'],
      answerIdx: 2,
      explanation: 'Each dollar is now worth ₹90 instead of ₹85 (+5.88%), so the INR value rises even though the USD share price was flat.',
    },
  },
  {
    id: 'a-tax',
    level: 'advanced',
    title: 'Tax Efficiency & Tax-Loss Harvesting',
    readMin: 5,
    tag: 'Taxation',
    summary: 'How holding periods (STCG vs LTCG), offsetting losses against gains, and turnover impact after-tax compounding.',
    sections: [
      {
        heading: 'Short-term vs long-term holding periods',
        body: 'In India, listed equity shares held for more than 12 months qualify as long-term capital gains (LTCG), which enjoy a lower tax rate and an annual exemption threshold compared to short-term capital gains (STCG). Always verify current Finance Act rates before filing.',
      },
      {
        heading: 'Tax-loss harvesting',
        bullets: [
          'If you booked realized capital gains during the financial year, selling genuine underperformers (weak Tier-C losers) before March 31 lets you offset those losses against your gains.',
          'Short-term capital losses can generally offset both STCG and LTCG; long-term capital losses can offset LTCG.',
          'Unabsorbed losses can be carried forward up to 8 assessment years if you file your ITR on time.',
        ],
      },
      {
        heading: 'Watch US equity taxation separately',
        body: 'Foreign listed equities follow different holding-period thresholds for Indian residents (24 months for LTCG) and US dividends face 25% US withholding tax under the India-US DTAA (claimable via Form 67). Always consult a CA for your exact filing.',
      },
    ],
    example: {
      title: 'Harvesting a loss before March 31',
      text: 'You booked ₹1,00,000 in short-term gains this year. You also hold a weak stock sitting at a ₹40,000 unrealized short-term loss that you no longer want. Selling it lowers your taxable gain to ₹60,000 while freeing cash for better ideas.',
    },
    keyTakeaways: [
      'Never sell a great compounder solely to dodge tax; harvest only stocks you genuinely want to exit or trim.',
      'Check holding period dates (11.5 months vs 12+ months) before booking a profitable Indian equity.',
      'File your ITR before the due date to preserve the right to carry forward capital losses.',
    ],
    inMeridian: { label: 'Review Tier-C losers', tab: 'losers' },
    quiz: {
      question: 'In India, what can a realized Short-Term Capital Loss (STCL) on listed equities be set off against?',
      options: [
        'Salary income',
        'Both Short-Term and Long-Term Capital Gains',
        'Only dividend income',
        'Nothing; it expires immediately',
      ],
      answerIdx: 1,
      explanation: 'Under Indian tax rules, STCL can offset both STCG and LTCG (and excess can be carried forward up to 8 years if filed on time).',
    },
  },
  {
    id: 'a-micro',
    level: 'advanced',
    title: 'Microstructure, Liquidity & Options Hedging Basics',
    readMin: 6,
    tag: 'Advanced',
    summary: 'Bid-ask spreads, T2T (BE) surveillance, circuit limits, and how protective puts and covered calls work.',
    sections: [
      {
        heading: 'Liquidity & T2T (BE) stocks',
        bullets: [
          'Bid-ask spread: the gap between the highest buyer and lowest seller. Wide spreads act as a hidden transaction fee on entry and exit.',
          'BE (Trade-to-Trade) series: stocks placed under exchange surveillance. No intraday netting is allowed; every buy must result in delivery and every sell must come from existing holdings.',
          'Circuit limits (2%, 5%, 10%, 20%): when a stock locks at lower circuit with zero buyers, even a stop-loss order cannot execute until liquidity returns.',
        ],
      },
      {
        heading: 'Options as hedging tools (not lottery tickets)',
        bullets: [
          'Protective Put: buying a put option on an index or stock acts like insurance, capping downside below the strike price for a fixed premium.',
          'Covered Call: owning shares and selling an out-of-the-money call option earns extra premium income in flat markets, in exchange for capping upside above the strike.',
          'Key Greeks to know: Delta (price sensitivity), Theta (time decay working against option buyers), and Vega (sensitivity to implied volatility).',
        ],
      },
    ],
    example: {
      title: 'Why circuit locks defeat stop-losses',
      text: 'A micro-cap hits a 5% lower circuit for four straight sessions on bad news. Because there are zero bids at the circuit price, your stop-loss sits unfilled until day 5 when buyers finally reappear ~20% lower.',
    },
    keyTakeaways: [
      'Always check daily traded volume and bid-ask spread before sizing into small-caps or SME stocks.',
      'In BE-series stocks, plan entries/exits as strict delivery trades with smaller position sizes.',
      'Most retail losses in options come from buying short-dated out-of-the-money options eroded by Theta (time decay).',
    ],
    inMeridian: { label: 'Check Vol spikes in Technicals', tab: 'technicals' },
    quiz: {
      question: 'Which option Greek measures the rate at which an option loses value as time passes toward expiry?',
      options: ['Delta', 'Gamma', 'Theta', 'Vega'],
      answerIdx: 2,
      explanation: 'Theta quantifies time decay; every day closer to expiry, an option loses extrinsic value, hurting net buyers and helping sellers.',
    },
  },
  {
    id: 'a-forensics',
    level: 'advanced',
    title: 'Forensic Accounting & Red-Flag Filing Analysis',
    readMin: 6,
    tag: 'Forensics',
    summary: 'Spot earnings manipulation, promoter pledging, related-party leakage, and auditor warnings before a governance blowup.',
    sections: [
      {
        heading: 'The 5 classic forensic red flags',
        bullets: [
          'Weak Cash Conversion: cumulative Cash Flow from Operations (CFO) well below Net Profit (PAT) for 3+ years suggests fictitious or uncollectible revenue.',
          'Receivables & Inventory Bloat: debtor days jumping sharply faster than sales growth can signal channel stuffing or distressed customers.',
          'Auditor Churn & Qualified Opinions: sudden resignation of a reputed statutory auditor mid-term, or "Emphasis of Matter" notes on going-concern / internal controls.',
          'Rising Promoter Share Pledging: when promoters pledge >25-30% of their stake for personal loans, a 20% price drop can trigger forced lender margin-call liquidation cascades.',
          'Related-Party Leakage & Phantom Cash: loans/advances to promoter-owned entities, or massive reported "cash" earning suspiciously tiny bank interest yields (<2%).',
        ],
      },
      {
        heading: 'How to run a 10-minute filing audit',
        body: 'Before making any stock a core (>5%) portfolio position, scan the latest annual report auditor report, Related Party Transactions (RPT) note, Contingent Liabilities table, and 5-year CFO-to-PAT ratio. Log findings so you remember why you trusted or rejected management.',
      },
    ],
    example: {
      title: 'How a single governance check saves 80% downside',
      text: 'A high-flying mid-cap boasts 35% PAT growth and 26% ROE, yet its CFO/PAT ratio is 0.28, promoter pledge jumped from 10% to 52%, and its auditor resigned citing "pre-occupation". Exiting on those forensic flags avoids an eventual -75% governance collapse.',
    },
    keyTakeaways: [
      'A great chart never cures broken governance; forensic checks belong BEFORE sizing up a stock.',
      'Multiple simultaneous flags (weak CFO + auditor exit + rising pledge) are far more predictive than any single metric.',
      'Use Meridian Filing Forensic Vault inside any stock drawer to paste excerpts and auto-scan for 10+ red-flag patterns.',
    ],
    inMeridian: { label: 'Inspect Filing Vault on any stock', tab: 'holdings' },
    quiz: {
      question: 'Why is a high and rapidly rising promoter share pledge (>40%) a major risk for minority shareholders?',
      options: [
        'It forces the company to pay higher dividends',
        'A sharp share price decline can trigger forced selling by lenders, causing a downward price spiral',
        'It automatically converts equity shares into bonds',
        'It eliminates exchange circuit limits',
      ],
      answerIdx: 1,
      explanation: 'Lenders liquidate pledged shares on the open market when collateral coverage drops, creating heavy forced supply that crashes the stock further.',
    },
  },
  {
    id: 'a-behavioral',
    level: 'advanced',
    title: 'Trading Edge, Expectancy & Beating the Disposition Effect',
    readMin: 5,
    tag: 'Risk & Mind',
    summary: 'Quantify your true mathematical edge using Expectancy and Profit Factor, detect hold-time bias, and validate setups via journaling.',
    sections: [
      {
        heading: 'Win Rate lies, Expectancy tells the truth',
        body: 'Expectancy measures average profit per trade: E = (Win% x Avg Win) - (Loss% x Avg Loss). A trader with a 75% win rate who earns ₹5,000 on winners but loses ₹20,000 on losers has NEGATIVE expectancy (-₹1,250/trade). Meanwhile, a disciplined 45% win-rate system earning ₹25,000 on winners and cutting losers at ₹10,000 earns +₹5,750/trade.',
      },
      {
        heading: 'Measuring your real Disposition Effect',
        bullets: [
          'The Disposition Effect shows up quantitatively when your Average Hold Time on Losers is far longer than your Average Hold Time on Winners (e.g., holding losers 95 days while cashing winners in 18 days).',
          'Profit Factor = Gross Profits / Gross Losses. Above 1.5 shows healthy edge; below 1.0 loses money regardless of win rate.',
          'Tagging setups (Breakout, Pullback, Value, Earnings) reveals which exact playbook generates your alpha and which habit silently drains your account.',
        ],
      },
      {
        heading: 'Using Paper Trading as a behavioral sandbox',
        body: 'Before switching to a new strategy (like momentum breakouts or tighter trailing stops), run 15 to 20 trades in a dedicated paper portfolio to measure live Expectancy and discipline with zero financial cost.',
      },
    ],
    example: {
      title: 'Why 45% wins can crush 70% wins',
      text: 'System A: 70% win rate, Avg Win +₹4,000, Avg Loss -₹12,000 -> Expectancy = (0.70 x 4,000) - (0.30 x 12,000) = -₹800/trade (loses money!). System B: 45% win rate, Avg Win +₹15,000, Avg Loss -₹6,000 -> Expectancy = (0.45 x 15,000) - (0.55 x 6,000) = +₹3,450/trade.',
    },
    keyTakeaways: [
      'Stop obsessing over being right 80% of the time; focus on keeping Average Win >= 2x Average Loss.',
      'Compare your average holding period on closed winners vs closed losers to catch the Disposition Effect in your own tradebook.',
      'Eliminating your single worst-performing setup often boosts returns more than finding a new indicator.',
    ],
    inMeridian: { label: 'Audit Edge & Paper Lab in Intelligence', tab: 'intelligence' },
    quiz: {
      question: 'A strategy wins 40% of its trades with an average win of ₹20,000, and loses 60% with an average loss of ₹8,000. What is its Expectancy per trade?',
      options: ['-₹1,600 (losing strategy)', '+₹3,200 (positive edge)', '+₹12,000', '₹0 (break-even)'],
      answerIdx: 1,
      explanation: 'Expectancy = (0.40 x ₹20,000) - (0.60 x ₹8,000) = ₹8,000 - ₹4,800 = +₹3,200 per trade, proving you can thrive with a 40% win rate when losses stay small.',
    },
  },
  {
    id: 'a-fire-mc',
    level: 'advanced',
    title: 'Monte Carlo Simulation, Sequence Risk & FIRE Planning',
    readMin: 6,
    tag: 'Wealth',
    summary: 'Stress-test long-term goals across 1,000 randomized return paths, understand Sequence-of-Returns Risk, and size Safe Withdrawal Rates.',
    sections: [
      {
        heading: 'Why straight-line calculators mislead',
        body: 'Assuming a smooth 12% every single year hides the real volatility of equities (+32%, -18%, +4%, +24%). A Monte Carlo simulation runs 1,000 realistic market return paths to show your probability of success across conservative (P10), median (P50), and optimistic (P90) outcomes.',
      },
      {
        heading: 'Sequence-of-Returns Risk (The retirement killer)',
        body: 'During accumulation, an early crash helps because your SIP buys cheap shares. During retirement withdrawals, the opposite happens: suffering a -30% bear market in Year 1 while selling units to pay living expenses permanently depletes your base so it cannot recover when markets rebound.',
      },
      {
        heading: 'FIRE, Coast-FIRE & Bucket Laddering',
        bullets: [
          'FIRE Number = Annual Expenses / Safe Withdrawal Rate (SWR). At a 4% SWR, you need 25x annual expenses; for a 40+ year Indian retirement with higher inflation, many planners stress-test 3.25% to 3.5% SWR (~29x-31x).',
          'Coast-FIRE: the point where your existing invested corpus will compound to your full retirement target by age 60 even if you stop making new contributions.',
          'FD/Bond Bucket Ladder: keeping 2 to 3 years of near-term withdrawals in staggered FDs or liquid debt shields you from ever selling equities during a crash.',
        ],
      },
    ],
    example: {
      title: 'Two retirees with the exact same average return',
      text: 'Both Investor A and Investor B earn an 11% average return over 20 years while withdrawing ₹12L/yr from a ₹3 Cr corpus. Investor A gets strong returns first and a crash in Year 15 -> ends with ₹7.2 Cr. Investor B hits a -30% crash in Year 1 -> runs out of money by Year 16.',
    },
    keyTakeaways: [
      'Plan retirement and major goals around the conservative P10-P25 Monte Carlo outcome, not the optimistic P90 path.',
      'Build a 2-to-3-year FD or liquid debt maturity ladder before starting withdrawals to neutralize sequence risk.',
      'Adjust Indian FIRE numbers for 6%-7% domestic inflation and post-tax returns rather than blindly copying US 4% rules.',
    ],
    inMeridian: { label: 'Run 1,000-Path Monte Carlo & FIRE Lab', tab: 'wealth' },
    quiz: {
      question: 'When is a -30% equity market crash MOST damaging to a retiree withdrawing a fixed inflation-adjusted income each year?',
      options: [
        'In the first 1 to 3 years right after retirement begins',
        'In Year 25 of retirement',
        'Both have the exact same mathematical impact',
        'Only when the investor holds zero equities',
      ],
      answerIdx: 0,
      explanation: 'Selling depressed shares early in retirement locks in permanent capital depletion, known as Sequence-of-Returns Risk.',
    },
  },
  {
    id: 'a-itr-options',
    level: 'advanced',
    title: 'India ITR 112A, US Schedule FA & Black-Scholes Beta Hedging',
    readMin: 6,
    tag: 'Tax & Hedge',
    summary: 'Master Schedule 112A grandfathering, US Schedule FA & Form 67 reporting, split/bonus lot basis, and beta-weighted index hedging.',
    sections: [
      {
        heading: 'India ITR Schedule 112A & Split/Bonus Cost Basis',
        bullets: [
          'Schedule 112A (LTCG on Indian listed equity >12M): requires scrip-wise ISIN, buy/sell dates, sale value, and cost of acquisition. For shares bought before Jan 31, 2018, grandfathered cost = max(Buy Price, min(Jan 31, 2018 FMV, Sale Price)).',
          'Section 70 Intra-FY Loss Netting & Sec 211 Advance Tax: STCL offsets both STCG and LTCG; LTCL offsets LTCG; after the ₹1.25L annual LTCG exemption, Advance Tax installments fall due Jun 15 (15%), Sep 15 (45%), Dec 15 (75%), and Mar 15 (100%).',
          'Corporate Action Basis Adjustment: a 1:2 stock split multiplies lot share count and divides per-share cost basis while preserving total invested cost and the original purchase date. For Indian ITR filings on bonus shares (Sec 55(2)(aa)(iiia) & Sec 2(42A)), bonus shares carry ₹0 cost of acquisition and a new holding period starting from the bonus allotment date while original shares keep 100% of their original cost and date (pro-rata averaging is only a portfolio-tracking convenience).',
        ],
      },
      {
        heading: 'US Schedule FA Table A3 & Form 67 (Indian Residents)',
        body: 'Indian residents holding US stocks MUST report them in Schedule FA Table A3 on a Calendar Year basis (Jan 1 - Dec 31, NOT the Indian Apr-Mar FY), including initial value, peak value during the calendar year, closing value (even for positions sold mid-year), and dividends. Claim credit for the 25% US dividend withholding tax by filing Form 67 before your ITR.',
      },
      {
        heading: 'Beta-Weighted Index Put Hedging & Collars',
        body: 'Instead of buying expensive puts on 20 individual stocks, you can hedge crash risk using index puts (e.g., Nifty 50 or QQQ) sized by portfolio beta: Hedge Notional = Portfolio Value x Portfolio Beta. To offset put premium cost, a Zero-Cost Collar pairs a protective OTM put with a sold OTM covered call, defining both a downside floor and an upside cap.',
      },
    ],
    example: {
      title: 'Sizing a Nifty 50 protective put hedge',
      text: 'You hold a ₹30L Indian equity portfolio with a Portfolio Beta of 1.2 against Nifty 50 (at 24,000, lot size 75 -> ₹18L per contract). Beta-adjusted exposure = ₹30L x 1.2 = ₹36L -> 36L / 18L = 2 Nifty put contracts to hedge a sharp market drawdown.',
    },
    keyTakeaways: [
      'Schedule FA uses the Calendar Year (Jan-Dec) and applies even if you sold a US stock mid-year with ₹0 balance on Dec 31.',
      'Always adjust tax lots for stock splits and bonuses before computing capital gains so you never overpay tax on phantom gains.',
      'Beta-weighted index puts and collars provide disciplined, quantifiable crash insurance; verify Greeks and expiry payoff before acting.',
    ],
    inMeridian: { label: 'Open ITR 112A & Schedule FA Center', tab: 'tax' },
    quiz: {
      question: 'For an Indian resident filing ITR, which reporting period does Schedule FA (Foreign Assets, Table A3) cover for US stocks?',
      options: [
        'The Indian Financial Year (April 1 to March 31)',
        'The Calendar Year (January 1 to December 31) preceding the Assessment Year',
        'Only stocks held on March 31',
        'Only profitable US stock sales',
      ],
      answerIdx: 1,
      explanation: 'Schedule FA requires Calendar Year (Jan 1 - Dec 31) disclosure of foreign holdings, including peak balances and positions exited mid-year.',
    },
  },
];
