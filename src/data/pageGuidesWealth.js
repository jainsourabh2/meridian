// Step-by-step guidebooks and benefits for Wealth & Tax workspaces (Net Worth, Tax & ITR, Goals & FIRE).

export const WEALTH_PAGE_GUIDES = {
  networth: {
    id: 'networth',
    title: 'Net Worth, Mutual Funds & Overlap',
    group: 'Wealth & Tax',
    tagline: 'Unified multi-asset wealth tracker with live AMFI mutual fund NAV sync, CAS import, FD ladder, and Stock+Fund Overlap X-Ray.',
    summary:
      'See your complete net worth beyond direct equities — add Indian mutual funds (with live AMFI NAV updates and CAMS/KFintech CAS import), fixed deposits, gold, EPF/PPF, debt, and cash, plus uncover hidden double-exposure between your stocks and mutual funds/ETFs.',
    benefits: [
      { title: 'True asset allocation clarity', detail: 'Combines India equities, US equities, mutual funds, fixed income, gold, and cash into one pie.' },
      { title: 'Live AMFI NAVs & Regular-plan fee alert', detail: 'Auto-syncs official AMFI NAVs, imports CAMS/KFintech CAS files, and estimates annual commission drag on Regular plans vs. Direct.' },
      { title: 'Uncover hidden stock-fund overlap', detail: 'Overlap X-Ray looks through your ETFs and mutual funds to calculate your true combined single-stock concentration.' },
      { title: 'FD maturity ladder tracking', detail: 'Track FD interest rates and upcoming maturity dates so renewals never slip.' },
    ],
    steps: [
      { title: 'Review total Net Worth & Asset Split', detail: 'Inspect the combined wealth bar spanning Direct Equities, Mutual Funds, FDs, Gold, EPF/PPF, and Cash.' },
      { title: 'Add Mutual Funds via AMFI Search or CAS Import', detail: 'Search any Indian scheme by name/AMFI code (or upload a CAMS/KFintech CAS CSV/JSON) and click Sync Live AMFI NAVs to update valuations.' },
      { title: 'Add FDs, Gold, EPF/PPF & Cash', detail: 'Use the Add Other Asset form to record FDs (with maturity date & interest rate), EPF/PPF, sovereign gold, or cash reserves.' },
      { title: 'Inspect the Stock + Fund Overlap X-Ray', detail: 'Scroll to the Overlap X-Ray section to see stocks you hold both directly and indirectly through ETFs/mutual funds and check your top combined concentrations.' },
    ],
    proTips: [
      'Check the Direct vs. Regular MF drag summary to see how much extra expense ratio Regular plans cost you every year.',
    ],
    relatedTabs: ['wealth', 'overview', 'tax', 'analytics'],
  },

  tax: {
    id: 'tax',
    title: 'Tax & ITR Compliance',
    group: 'Wealth & Tax',
    tagline: 'FIFO tradebook importer, ₹1.25L LTCG tax-gain harvester, STCG/LTCG countdown, ITR Schedule 112A & US Schedule FA / Form 67, Dividends, and FX Attribution.',
    summary:
      'Plan Indian and US equity taxes proactively all year. Import your broker tradebook CSV with automatic FIFO lot matching, harvest your tax-free ₹1.25 lakh annual LTCG limit, track lots nearing the 365-day LTCG crossover, adjust lots for splits/bonuses/demergers, and export ITR Schedule 112A and Schedule FA CSV packs.',
    benefits: [
      { title: 'Maximize the ₹1.25L tax-free LTCG exemption', detail: 'Identifies exact long-term profitable lots to harvest and rebuy each FY so you step up cost basis tax-free.' },
      { title: 'Avoid costly 20% STCG mistakes', detail: 'LTCG Countdown highlights holdings within days of crossing 365 days so you don’t sell a week early at 20% instead of 12.5%.' },
      { title: 'CA-ready ITR 112A & Schedule FA exports', detail: 'Generates Schedule 112A (with Jan 31, 2018 grandfathering FMV & Budget 2024 rate split), Section 211 advance tax schedule, and US Schedule FA + Form 67 DTAA 25% WHT credit tables.' },
      { title: 'True US FX vs. Price return split', detail: 'FX Attribution separates how much of your US gain came from stock appreciation versus USD/INR movement.' },
    ],
    steps: [
      { title: 'Import your broker tradebook CSV (or add lots)', detail: 'Upload a Zerodha/Groww/INDmoney/generic tradebook CSV (preview with Dry Run first) to auto-match closed trades and open FIFO tax lots.' },
      { title: 'Plan ₹1.25L LTCG Harvesting', detail: 'On the LTCG Harvester tab, review eligible long-term lots, check holdings near the 365-day crossover, and queue harvest + rebuy pairs.' },
      { title: 'Generate ITR Schedule 112A & Schedule FA', detail: 'Switch to ITR 112A & FA, pick your Financial Year / Calendar Year, enter optional Jan 31, 2018 FMVs or SBI TTBR rate, and export CA-ready CSVs.' },
      { title: 'Adjust lots for splits, bonuses, or demergers', detail: 'Use the Corporate-Action Cost-Basis Adjuster to atomically rescale historical tax-lot quantities and buy prices.' },
      { title: 'Project Dividends & US FX Attribution', detail: 'Use the Dividends tab for a 12-month income calendar (with 25% US WHT) and FX Attribution to dissect USD/INR impact.' },
    ],
    subGuides: {
      tax: {
        id: 'tax',
        label: 'LTCG Harvester',
        summary: 'Tracks open FIFO tax lots, STCG vs. LTCG holding periods, 365-day crossover countdowns, and ₹1.25L annual LTCG tax-gain harvesting.',
        benefits: [
          { title: 'Save up to ₹15,625+ in LTCG tax every year', detail: 'Systematically uses your annual ₹1.25L Indian LTCG exemption before March 31.' },
          { title: 'One-click FIFO tradebook import', detail: 'Eliminates manual lot entry by parsing broker execution CSVs cleanly.' },
        ],
        steps: [
          { title: 'Import Tradebook CSV or log lots', detail: 'Upload your tradebook CSV or add open tax lots manually with buy date, qty, and price.' },
          { title: 'Check 365-day crossover alerts', detail: 'See lots about to turn long-term so you wait out the final few days.' },
          { title: 'Queue LTCG harvest orders', detail: 'Use the ₹1.25L Harvester panel to stage harvest sells (and optional rebuys) in your Action Queue.' },
        ],
      },
      itr: {
        id: 'itr',
        label: 'ITR 112A & FA',
        summary: 'Produces Indian ITR Schedule 112A / Section 111A capital gains summaries, Section 211 advance tax milestones, and US Schedule FA Table A3 + Form 67 reports.',
        benefits: [
          { title: 'Budget 2024 & grandfathering compliant', detail: 'Automatically splits pre/post July 23, 2024 rates, applies Sec 70 loss set-offs, and supports Jan 31, 2018 FMV grandfathering.' },
          { title: 'Mandatory foreign asset disclosure', detail: 'Computes Initial, Peak, and Closing INR values at SBI TTBR plus 25% US dividend withholding credit for Form 67.' },
        ],
        steps: [
          { title: 'Select Financial Year & Calendar Year', detail: 'Choose the FY for Schedule 112A and Jan–Dec CY for US Schedule FA.' },
          { title: 'Set SBI TTBR FX rate & optional FMVs', detail: 'Verify the SBI TTBR exchange rate and enter any Jan 31, 2018 FMV overrides if applicable.' },
          { title: 'Export CSV packs', detail: 'Download Schedule 112A CSV and Schedule FA / Form 67 CSV for your tax filing or CA.' },
        ],
      },
      dividends: {
        id: 'dividends',
        label: 'Dividends',
        summary: 'Projects 12-month dividend income by month across Indian and US holdings, computing Yield on Cost and US 25% withholding tax.',
        benefits: [
          { title: 'Predict passive cashflow by month', detail: 'Visualizes dividend payout seasonality and highlights your highest Yield-on-Cost payers.' },
          { title: 'Accurate net post-WHT totals', detail: 'Automatically deducts 25% US withholding tax so India + US projected income is realistic.' },
        ],
        steps: [
          { title: 'Inspect the 12-month bar chart', detail: 'Compare monthly Indian vs. net US dividend inflows.' },
          { title: 'Check top dividend contributors', detail: 'Review Current Yield, Yield on Cost, annual net income, and upcoming ex-dividend dates.' },
          { title: 'Cross-check upcoming ex-dates', detail: 'Use the Corporate Actions tab alongside your monthly dividend calendar to confirm ex-dates and annual cashflow budgets.' },
        ],
      },
      fx: {
        id: 'fx',
        label: 'FX Attribution',
        summary: 'Decomposes each US holding’s INR return into pure USD stock performance versus USD/INR currency appreciation or drag using Meridian’s daily 08:00 IST USD/INR FX sync.',
        benefits: [
          { title: 'See real stock-picking skill in US equities', detail: 'Prevents mistaking rupee depreciation for strong underlying stock performance.' },
          { title: 'Quantify portfolio currency tailwind', detail: 'Shows exact rupee gain or loss contributed solely by USD/INR exchange-rate moves.' },
        ],
        steps: [
          { title: 'Verify entry FX rates on US lots', detail: 'Record your actual USD/INR rate at purchase on US tax lots for pinpoint accuracy.' },
          { title: 'Compare Stock Return vs. FX Return', detail: 'Review each US holding’s local USD %, FX tailwind/headwind %, and combined INR return.' },
          { title: 'Factor FX into US allocation sizing', detail: 'Use the aggregate FX share to decide whether to hedge or rebalance US exposure.' },
        ],
      },
    },
    proTips: [
      'Always verify exported tax packs with your Chartered Accountant and broker console tax P&L before filing.',
    ],
    relatedTabs: ['losers', 'networth', 'wealth', 'intelligence'],
  },

  wealth: {
    id: 'wealth',
    title: 'Goals, Monte Carlo FIRE & Family',
    group: 'Wealth & Tax',
    tagline: 'Goal corpus projections, 1,000-path Monte Carlo retirement & Coast-FIRE simulator, SIP tracker, and Household PAN LTCG roll-up.',
    summary:
      'Connect today’s portfolio to long-term life milestones. Track financial goals, stress-test retirement readiness across 1,000 randomized market return sequences, manage recurring SIPs, and optimize household net worth and per-PAN ₹1.25L LTCG exemptions across family members.',
    benefits: [
      { title: 'Probabilistic retirement confidence', detail: 'Monte Carlo simulates 1,000 bull/bear/sequence-of-returns paths instead of relying on an unrealistic flat straight-line CAGR.' },
      { title: 'Clear Coast-FIRE & gap numbers', detail: 'Instantly shows if your current corpus can grow to your FIRE target on its own — or exact extra monthly SIP needed.' },
      { title: 'Household tax-exemption optimization', detail: 'Track each family member’s equity wealth and remaining annual ₹1.25L LTCG exemption in one consolidated view.' },
    ],
    steps: [
      { title: 'Add life milestones in Goals', detail: 'Create goals (Retirement, Home, Education) with target corpus, target year, monthly SIP, and expected CAGR to see projected surplus or shortfall.' },
      { title: 'Run 1,000-Path Monte Carlo & FIRE', detail: 'Switch to Monte Carlo & FIRE, adjust monthly expenses, SIP, inflation, expected return, volatility, and safe withdrawal rate to inspect Success Rate % and P10/P50/P90 wealth bands.' },
      { title: 'Track recurring SIPs', detail: 'Open SIPs to log monthly/weekly/quarterly equity and MF SIPs, pause/resume them, and view total monthly commitment.' },
      { title: 'Consolidate Household Wealth', detail: 'Open Household to add family members’ equity/other wealth and monitor combined household ₹1.25L LTCG exemptions.' },
    ],
    subGuides: {
      goals: {
        id: 'goals',
        label: 'Goals',
        summary: 'Goal-based wealth planner projecting future corpus from current savings + monthly SIPs against your target year.',
        benefits: [
          { title: 'Spot funding gaps early', detail: 'Shows exact extra monthly SIP required if a goal is projected to fall short.' },
          { title: 'Link investing to concrete milestones', detail: 'Keeps long-term goals visible so short-term market noise doesn’t derail your plan.' },
        ],
        steps: [
          { title: 'Add a goal', detail: 'Enter goal name, target amount, current earmarked value, monthly SIP, target year, and expected CAGR.' },
          { title: 'Check funded % & status', detail: 'Review On-Track vs. Gap badges and inspect projected corpus at target year.' },
          { title: 'Adjust monthly SIPs to close gaps', detail: 'Increase SIP or refine target timelines until each critical milestone shows On-Track.' },
        ],
      },
      montecarlo: {
        id: 'montecarlo',
        label: 'Monte Carlo & FIRE',
        summary: 'Runs 1,000 stochastic market simulations modeling accumulation, inflation, sequence-of-returns risk, FIRE corpus, and Coast-FIRE age.',
        benefits: [
          { title: 'Realistic downside planning', detail: 'Inspect P10 (unlucky market), P50 (median), and P90 (strong market) corpus trajectories.' },
          { title: 'Instant Coast-FIRE clarity', detail: 'See the exact age or corpus at which compounding alone reaches your retirement goal.' },
        ],
        steps: [
          { title: 'Tune retirement inputs', detail: 'Adjust horizon (3–35 years), monthly expenses, monthly SIP, inflation %, return %, volatility %, and withdrawal rate %.' },
          { title: 'Check Success Rate & Coast-FIRE', detail: 'Aim for ≥ 85% probability of lasting through retirement and inspect P10 downside resilience.' },
          { title: 'Test sensitivity scenarios', detail: 'Stress-test +1% higher inflation or -2% lower returns to ensure your plan has a safety margin.' },
        ],
      },
      sips: {
        id: 'sips',
        label: 'SIPs',
        summary: 'Central ledger for all active and paused recurring stock, ETF, and mutual fund SIPs.',
        benefits: [
          { title: 'Know your exact monthly commitment', detail: 'Aggregates weekly, monthly, and quarterly SIPs into a single monthly cashflow total.' },
          { title: 'Zero forgotten bank debits', detail: 'Track debit day of month across brokers and mutual fund platforms in one schedule.' },
        ],
        steps: [
          { title: 'Add each SIP', detail: 'Enter scheme/stock name, optional symbol, amount, debit day of month, and frequency.' },
          { title: 'Review monthly cashflow total', detail: 'Verify that total active monthly SIPs match your savings budget and goal plans.' },
          { title: 'Pause or resume anytime', detail: 'Toggle individual SIPs active/paused as your cashflow or allocation priorities change.' },
        ],
      },
      family: {
        id: 'family',
        label: 'Household',
        summary: 'Rolls up net worth and annual ₹1.25L LTCG exemption utilization across multiple family PAN accounts.',
        benefits: [
          { title: 'Multiply tax-free LTCG harvesting', detail: 'A 3-PAN household unlocks ₹3.75L in annual tax-free LTCG harvesting instead of ₹1.25L.' },
          { title: 'Unified family wealth view', detail: 'See total household equity and non-equity assets together without sharing broker logins.' },
        ],
        steps: [
          { title: 'Add family members', detail: 'Enter member name, relation, equity value, other assets, and LTCG exemption used this FY.' },
          { title: 'Inspect combined household roll-up', detail: 'Review total family net worth and asset balance across all members.' },
          { title: 'Track remaining family exemption', detail: 'Use the remaining ₹1.25L per-PAN tracker to plan year-end harvesting across accounts.' },
        ],
      },
    },
    proTips: [
      'Your live portfolio value and Net Worth assets automatically pre-fill the Monte Carlo & FIRE simulator baseline.',
    ],
    relatedTabs: ['networth', 'tax', 'overview', 'profile'],
  },
};
