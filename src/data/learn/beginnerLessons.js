export const BEGINNER_LESSONS = [
  {
    id: 'b-markets',
    level: 'beginner',
    title: 'How Stock Markets Work (India & US)',
    readMin: 4,
    tag: 'Foundations',
    summary: 'Exchanges, brokers, depositories (CDSL/NSDL), primary vs secondary markets, and trading hours.',
    sections: [
      {
        heading: 'What a share represents',
        body: 'Buying a share makes you a fractional owner of a business. When the company grows its earnings and cash flows, the value of that ownership slice tends to rise, and some companies also distribute profits directly as dividends.',
      },
      {
        heading: 'Key participants',
        bullets: [
          'Exchanges (NSE, BSE in India; NYSE, NASDAQ in the US) match buyers and sellers transparently.',
          'Brokers (such as Zerodha Kite or INDMoney) give you the platform to place orders on the exchange.',
          'Depositories (CDSL and NSDL in India) safely hold your shares electronically in a demat account.',
          'Regulators (SEBI in India, SEC in the US) enforce disclosure rules and protect retail investors.',
        ],
      },
      {
        heading: 'Primary vs secondary market',
        body: 'In the primary market, a company raises fresh capital by issuing shares directly to investors (for example, an IPO). In the secondary market, investors trade existing shares with each other on an exchange; the company does not receive that money.',
      },
    ],
    example: {
      title: 'Regular session hours (IST)',
      text: 'NSE & BSE trade 9:15 AM to 3:30 PM IST (Mon-Fri). NYSE & NASDAQ trade 9:30 AM to 4:00 PM Eastern Time, which is 8:00 PM to 2:30 AM IST in winter (EST) and 7:00 PM to 1:30 AM IST during US daylight saving time (EDT).',
    },
    keyTakeaways: [
      'Your shares sit safely with the depository (CDSL/NSDL), not on the broker balance sheet.',
      'Stock prices move whenever buyers are willing to pay more (or sellers accept less) based on changing expectations.',
      'Check holiday calendars separately for India and the US before planning trades or deposits.',
    ],
    inMeridian: { label: 'Check trading hours & holidays', tab: 'holidays' },
    quiz: {
      question: 'Where are your Indian equity delivery shares actually stored?',
      options: [
        'Inside your broker bank account',
        'In your demat account at CDSL or NSDL',
        'Directly with the company you bought',
        'On the NSE server only during market hours',
      ],
      answerIdx: 1,
      explanation: 'Brokers execute orders, while depositories (CDSL/NSDL) hold your electronic shares in your demat account.',
    },
  },
  {
    id: 'b-orders',
    level: 'beginner',
    title: 'Order Types: CNC, MIS, Limit, Market & GTT',
    readMin: 4,
    tag: 'Execution',
    summary: 'Choose the right product and order type to control your execution price and avoid slippage.',
    sections: [
      {
        heading: 'Delivery (CNC) vs Intraday (MIS)',
        bullets: [
          'CNC (Cash and Carry) is for holding shares overnight or long term. You pay 100% of the trade value and shares enter your demat account.',
          'MIS (Margin Intraday Square-off) is for same-day trades. Brokers auto-square-off open MIS positions around 3:20 PM IST if you do not close them.',
        ],
      },
      {
        heading: 'Market vs Limit vs Stop-Loss',
        bullets: [
          'Market order executes immediately at the best available price. Fast, but risky in thinly traded stocks due to slippage.',
          'Limit order executes only at your chosen price or better. Protects you from overpaying, though it may stay unfilled.',
          'Stop-Loss (SL) triggers a limit sell/buy once price touches your trigger. Always place the limit slightly below the trigger on a sell SL so it actually fills.',
        ],
      },
      {
        heading: 'GTT (Good Till Triggered)',
        body: 'Normal exchange orders expire at the end of the trading day. A GTT order stays active for up to a year (on Zerodha Kite) and automatically fires a limit order when price hits your trigger, making it ideal for resting stop-losses or profit targets.',
      },
    ],
    example: {
      title: 'Setting a sell SL-Limit with buffer',
      text: 'Suppose a stock trades at ₹520 and your stop-loss is ₹490. Set Trigger = ₹490 and Limit = ₹486 (~0.8% below trigger). If price slips rapidly to ₹488, a ₹490 limit might stay unfilled, whereas ₹486 lets you exit near ₹488.',
    },
    keyTakeaways: [
      'Use Limit orders instead of Market orders for mid-caps, small-caps, and SME stocks.',
      'Use CNC for investing; never accidentally hold an intended investment in MIS.',
      'Always leave a small 0.5% to 1% buffer between trigger and limit on stop-loss sell orders.',
    ],
    inMeridian: { label: 'Open Action queue', tab: 'queue' },
    quiz: {
      question: 'Why should you put the limit price slightly below the trigger on a GTT sell stop-loss?',
      options: [
        'To pay lower brokerage fees',
        'To give the order room to fill if price drops quickly past the trigger',
        'Because exchanges reject identical trigger and limit prices',
        'To convert the order into an intraday MIS trade',
      ],
      answerIdx: 1,
      explanation: 'Fast moves or small gaps can jump past a tight limit; a modest buffer improves the odds your exit actually executes.',
    },
  },
  {
    id: 'b-candles',
    level: 'beginner',
    title: 'Reading Price Charts & Candlesticks',
    readMin: 4,
    tag: 'Charts',
    summary: 'Understand OHLC candlesticks, wicks, timeframes, and why volume matters behind a price move.',
    sections: [
      {
        heading: 'Line charts vs Candlesticks',
        body: 'A line chart connects only the closing prices, which keeps long-term trends easy to read. A candlestick shows all four prices of a session: Open, High, Low, and Close (OHLC).',
      },
      {
        heading: 'Anatomy of a single candle',
        bullets: [
          'Body: the rectangle between Open and Close. Green means Close > Open (buyers won); red means Close < Open (sellers won).',
          'Upper wick: how high price pushed before sellers pulled it back down.',
          'Lower wick: how low price fell before buyers stepped in to support it.',
        ],
      },
      {
        heading: 'What volume confirms',
        body: 'Volume counts how many shares changed hands. A breakout on 2x normal volume reflects broad participation, while the same move on tiny volume is easier to reverse.',
      },
    ],
    example: {
      title: 'Reading a long lower wick',
      text: 'A stock opens at ₹200, drops to ₹184 midday, then recovers to close at ₹198. Even though the candle is slightly red, the ₹14 lower wick shows strong buying demand near ₹184.',
    },
    keyTakeaways: [
      'A single candle is context-dependent; always judge it alongside the broader trend and support/resistance.',
      'Daily candles smooth out intraday noise and are best for swing and positional investors.',
      'Strong price moves backed by above-average volume are more reliable than low-volume drift.',
    ],
    inMeridian: { label: 'Inspect charts in All holdings', tab: 'holdings' },
    quiz: {
      question: 'A green daily candlestick with a very long upper wick and small body near the low usually signals:',
      options: [
        'Uninterrupted buying all day',
        'Buyers pushed price up, but sellers rejected the higher levels before the close',
        'The stock hit a lower circuit',
        'Trading volume was zero',
      ],
      answerIdx: 1,
      explanation: 'A long upper wick shows intraday rallies met heavy selling pressure, leaving the close near the bottom of the range.',
    },
  },
  {
    id: 'b-ipos-ca',
    level: 'beginner',
    title: 'IPOs, Corporate Actions & T+1 Settlement',
    readMin: 4,
    tag: 'Markets',
    summary: 'How Mainboard vs SME IPOs work, Fresh issue vs OFS, and ex-dates for dividends, splits, and bonuses.',
    sections: [
      {
        heading: 'Understanding IPOs',
        bullets: [
          'Fresh issue: new shares are created and proceeds go to the company (for expansion, capex, or debt repayment).',
          'Offer for Sale (OFS): existing promoters or investors sell their shares; the company receives no cash.',
          'Mainboard vs SME: Mainboard IPOs are larger, more liquid, and listed on main NSE/BSE boards. SME IPOs require larger minimum lot sizes and carry much higher liquidity risk.',
        ],
      },
      {
        heading: 'Corporate actions & T+1 settlement',
        bullets: [
          'Dividend: cash paid per share out of profits. The stock price normally adjusts down by roughly the dividend amount on the ex-date.',
          'Bonus & Stock Split: increases share count and reduces share price proportionally (e.g., 1:1 bonus doubles shares and halves price). Your total value stays unchanged.',
          'Ex-date rule (T+1): In India and the US, you must buy at least 1 trading day before the ex-date to qualify for the dividend, bonus, or split.',
        ],
      },
    ],
    example: {
      title: 'Why a stock drops on ex-dividend date',
      text: 'If a stock closes at ₹400 before its ex-date for a ₹15 dividend, it typically opens near ₹385 on the ex-date. You still hold ₹400 of total value (₹385 share + ₹15 cash receivable).',
    },
    keyTakeaways: [
      'A stock split or bonus does not create free wealth by itself; earnings growth does.',
      'Check subscription numbers (especially QIB demand) and Fresh vs OFS split before applying to an IPO.',
      'Never buy a stock solely on the ex-date expecting the dividend; you missed the cutoff by one day.',
    ],
    inMeridian: { label: 'Browse Upcoming IPOs', tab: 'ipos' },
    quiz: {
      question: 'A company announces a dividend with ex-date Friday (assuming no holidays). When is the last day to buy and still receive it?',
      options: ['Friday before 3:30 PM', 'Thursday', 'Monday after the ex-date', 'Any day before the payout date'],
      answerIdx: 1,
      explanation: 'Under T+1 settlement, you must buy before the ex-date (Thursday) so shares settle into your demat account by the record date.',
    },
  },
  {
    id: 'b-ratios',
    level: 'beginner',
    title: 'Core Fundamental Ratios: P/E, P/B, ROE & D/E',
    readMin: 5,
    tag: 'Fundamentals',
    summary: 'The four essential ratios to gauge whether a company is reasonably priced, profitable, and financially safe.',
    sections: [
      {
        heading: 'Valuation: P/E and P/B',
        bullets: [
          'P/E (Price / Earnings): how many rupees you pay for ₹1 of annual profit. Lower can mean cheaper, or it can mean the market expects shrinking profits (a value trap).',
          'P/B (Price / Book): price divided by net asset value per share. Especially useful for banks, NBFCs, and capital-heavy businesses.',
        ],
      },
      {
        heading: 'Quality & Safety: ROE and Debt/Equity',
        bullets: [
          'ROE (Return on Equity): profit generated per ₹100 of shareholders equity. Consistently above 15-18% signals efficient compounding.',
          'Debt-to-Equity (D/E): total borrowings divided by equity. Under 0.5 is conservative; above 1.0 adds risk during slowdowns (ignore D/E for banks/NBFCs since deposits and debt are their raw material).',
        ],
      },
    ],
    example: {
      title: 'Always compare within the same sector',
      text: 'A PSU bank at P/E 9x is not automatically "better" than an IT firm at P/E 28x. Compare the bank to other banks (median P/E 10-14x) and the IT firm to other IT peers (median P/E 25-32x).',
    },
    keyTakeaways: [
      'A low P/E alone is never enough; always check if revenue and profit are actually growing.',
      'High debt can artificially inflate ROE; verify D/E or look at ROCE alongside ROE.',
      'Ratios are most meaningful when compared against sector peers and the stock own historical range.',
    ],
    inMeridian: { label: 'Explore Fundamentals', tab: 'fundamentals' },
    quiz: {
      question: 'Which ratio is the best fit for comparing two banks or NBFCs?',
      options: ['Debt-to-Equity (D/E)', 'Price-to-Book (P/B) alongside ROE', 'Inventory turnover', 'EV/EBITDA'],
      answerIdx: 1,
      explanation: 'Banks treat debt as raw material, making D/E and EV/EBITDA misleading. P/B paired with ROE (and asset quality) is the standard yardstick.',
    },
  },
  {
    id: 'b-portfolio',
    level: 'beginner',
    title: 'Building Your First Portfolio & Position Sizing',
    readMin: 4,
    tag: 'Portfolio',
    summary: 'Diversification, sizing rules, SIP vs lump sum, and keeping single-stock risk manageable.',
    sections: [
      {
        heading: 'Before you buy your first stock',
        body: 'Keep 6 to 12 months of living expenses in a liquid emergency fund and exclude any money you need within the next 3 to 5 years. Equities can easily drop 15-30% during normal corrections.',
      },
      {
        heading: 'Diversification without over-crowding',
        bullets: [
          'Owning 2-3 stocks exposes you to single-company blowups.',
          'Owning 80-100 stocks can dilute your best ideas and make monitoring hard unless you intentionally keep small core weights.',
          'For most active retail investors, 15 to 30 well-researched stocks across 5-7 sectors balances safety and focus.',
        ],
      },
      {
        heading: 'Position sizing & capital allocation',
        body: 'Notice how much capital sits in winning vs losing positions. A common beginner mistake is putting tiny sums into strong winners while averaging down heavily into weak businesses.',
      },
    ],
    example: {
      title: 'Why equal-weight vs conviction-weight differs',
      text: 'On a ₹10L portfolio, a 10% core position (₹1L) that rises 50% adds ₹50,000. A 1% position (₹10,000) that doubles adds only ₹10,000. Sizing matters as much as picking.',
    },
    keyTakeaways: [
      'Cap any single stock at 8-12% of your portfolio and any single sector at 20-25% unless you accept concentrated risk.',
      'Staggering entries (SIP or tranches) reduces the stress of timing exact market bottoms.',
      'Avoid averaging down blindly into a stock whose fundamentals are deteriorating.',
    ],
    inMeridian: { label: 'Review Portfolio Overview', tab: 'overview' },
    quiz: {
      question: 'What is the main risk of putting 40% of your entire portfolio into one stock?',
      options: [
        'Higher dividend tax',
        'A single company-specific setback can wipe out a huge share of your wealth',
        'You cannot place GTT orders',
        'The stock stops moving with the market',
      ],
      answerIdx: 1,
      explanation: 'Concentration amplifies upside if you are right, but a single earnings shock or governance issue can cause severe permanent loss.',
    },
  },
  {
    id: 'b-mf-etf',
    level: 'beginner',
    title: 'Mutual Funds, ETFs & Direct vs Regular Plans',
    readMin: 5,
    tag: 'Funds',
    summary: 'How NAV, expense ratios, index ETFs, Direct vs Regular plans, and hidden fund overlap affect long-term wealth.',
    sections: [
      {
        heading: 'Mutual Funds vs ETFs',
        bullets: [
          'Mutual Funds pool investor money into a basket of stocks or bonds and settle once a day at end-of-day NAV (published by AMFI in India).',
          'ETFs (Exchange Traded Funds) track an index like Nifty 50 or Nasdaq 100 and trade live on exchanges like stocks with intraday liquidity and ultra-low fees.',
          'Index funds and ETFs charge as little as 0.05% to 0.25% per year, whereas active equity mutual funds typically charge 0.6% to 1.8%.',
        ],
      },
      {
        heading: 'Direct vs Regular plans: the hidden fee leak',
        body: 'Every Indian mutual fund comes in two variants with the exact same portfolio and fund manager: Direct (bought without distributor commission) and Regular (includes an ongoing 0.7% to 1.2% annual distributor trail fee deducted daily from your NAV). Over 15 to 20 years, that tiny annual gap compounds into a massive wealth leak.',
      },
      {
        heading: 'Watch out for "diworsification" and overlap',
        body: 'Owning five different large-cap or flexi-cap funds often means owning the same top 15 blue-chip stocks five times over while paying active fees for index-like returns.',
      },
    ],
    example: {
      title: '1% annual fee drag over 20 years',
      text: 'Invest ₹10,00,000 for 20 years in a fund earning 13% gross return. In a Direct plan (0.6% expense ratio -> 12.4% net), it grows to ~₹1.04 Cr. In a Regular plan (1.6% expense ratio -> 11.4% net), it grows to ~₹86.6L. The identical portfolio costs you ~₹17.0L in compounded commissions.',
    },
    keyTakeaways: [
      'Always check whether your existing mutual funds say "Direct" or "Regular" in your CAS statement.',
      'Before switching Regular units to Direct, check exit loads (typically 1% within 1 year) and capital gains tax.',
      'Use ETF/MF overlap analysis so your funds genuinely diversify your individual stock holdings.',
    ],
    inMeridian: { label: 'Audit Direct vs Regular drag & AMFI NAV', tab: 'networth' },
    quiz: {
      question: 'What is the ONLY structural difference between a Direct plan and a Regular plan of the same mutual fund scheme?',
      options: [
        'Direct plans invest in riskier small-cap stocks',
        'Regular plans include an ongoing distributor commission inside a higher expense ratio',
        'Regular plans guarantee downside protection',
        'Direct plans cannot be bought via SIP',
      ],
      answerIdx: 1,
      explanation: 'Both plans hold the exact same portfolio managed by the same team; Regular plans simply deduct a higher expense ratio to pay distributor commissions.',
    },
  },
  {
    id: 'b-dividends',
    level: 'beginner',
    title: 'Dividend Investing, Yield-on-Cost & Payout Cycles',
    readMin: 4,
    tag: 'Income',
    summary: 'Separate durable dividend growers from high-yield traps, track Yield-on-Cost (YoC), and understand India vs US dividend tax.',
    sections: [
      {
        heading: 'Dividend Yield vs Payout Ratio',
        bullets: [
          'Dividend Yield = Annual Dividend per Share / Current Share Price. A 3% yield means ₹30 cash per year for every ₹1,000 invested.',
          'Payout Ratio = Dividends Paid / Net Profit. A 30% to 60% payout leaves room to reinvest and maintain payouts during lean years; above 90% can signal an unsustainable dividend.',
          'Beware the "Yield Trap": if a stock drops 50% because profits are collapsing, its trailing yield suddenly doubles right before management cuts the dividend.',
        ],
      },
      {
        heading: 'The quiet superpower: Yield-on-Cost (YoC)',
        body: 'Yield-on-Cost divides today annual dividend by your original purchase price. When a quality business grows its dividend 12% to 15% per year, a modest 2.5% starting yield can become a 10%+ annual cash return on your original cost a decade later.',
      },
      {
        heading: 'India vs US dividend taxation',
        body: 'In India, dividends are taxed at your income tax slab rate (with 10% TDS if annual dividend from a company exceeds ₹10,000 under Section 194). On US stocks, Indian residents face a flat 25% US withholding tax under the India-US DTAA, which can be claimed as foreign tax credit via Form 67.',
      },
    ],
    example: {
      title: 'How Yield-on-Cost compounds quietly',
      text: 'Suppose you buy a steady cash-generating stock at ₹200 paying ₹6/share (3% yield). Over 10 years, earnings and dividends quadruple to ₹24/share while the stock trades at ₹800. New buyers see a 3% current yield, while your Yield-on-Cost is ₹24 / ₹200 = 12% every single year.',
    },
    keyTakeaways: [
      'Favor moderate yields backed by growing free cash flow over eye-popping yields on shrinking businesses.',
      'Track upcoming ex-dates across the year so you know when cash inflows arrive for reinvestment.',
      'Always evaluate total return (price appreciation + dividends), never dividend yield in isolation.',
    ],
    inMeridian: { label: 'View 12-Month Dividend Calendar', tab: 'tax' },
    quiz: {
      question: 'You bought a stock at ₹250 when it paid ₹5/share in annual dividends. Five years later, it trades at ₹500 and pays ₹15/share. What is your Yield-on-Cost?',
      options: ['2%', '3%', '6%', '15%'],
      answerIdx: 2,
      explanation: 'Yield-on-Cost divides the current annual dividend (₹15) by your original buy price (₹250): 15 / 250 = 6%, even though current yield is 3%.',
    },
  },
  {
    id: 'b-xirr-sip',
    level: 'beginner',
    title: 'CAGR, XIRR & Why SIP Consistency Wins',
    readMin: 4,
    tag: 'Returns',
    summary: 'Know when absolute return lies, why XIRR is the true yardstick for SIPs, and how step-up SIPs accelerate compounding.',
    sections: [
      {
        heading: 'Absolute Return vs CAGR vs XIRR',
        bullets: [
          'Absolute Return ignores time: +40% in 1 year is stellar; +40% over 7 years barely beats a savings account.',
          'CAGR (Compound Annual Growth Rate) works strictly for a single lump-sum investment with no cash added or removed in between.',
          'XIRR (Extended Internal Rate of Return) accounts for the exact date and amount of every SIP, lump-sum top-up, dividend, and partial withdrawal.',
        ],
      },
      {
        heading: 'Rupee-Cost Averaging & Step-Up SIPs',
        body: 'Investing a fixed amount every month automatically buys more shares when markets dip and fewer when markets surge. Increasing your SIP by just 10% every year as your salary grows (a Step-Up SIP) can nearly double your 15-year corpus compared to a flat SIP.',
      },
    ],
    example: {
      title: 'Why absolute % misleads SIP investors',
      text: 'You invest ₹10,000/month for 12 months (₹1,20,000 total) and end the year at ₹1,32,000. Absolute gain is +10%, but your average rupee was invested for only ~6.5 months, so your true annualized XIRR is closer to ~19.5%.',
    },
    keyTakeaways: [
      'Always use XIRR (never plain absolute gain or CAGR) to judge a portfolio with ongoing deposits or withdrawals.',
      'Pausing SIPs during market corrections defeats rupee-cost averaging right when units are on sale.',
      'A modest annual 10% SIP step-up is one of the highest-leverage habits for long-term wealth creation.',
    ],
    inMeridian: { label: 'Track XIRR in Trade Intelligence', tab: 'intelligence' },
    quiz: {
      question: 'Which return metric accurately measures annualized performance when you make monthly SIPs and occasional lump-sum withdrawals?',
      options: ['Simple absolute return', 'Standard lump-sum CAGR', 'XIRR (Extended Internal Rate of Return)', 'Dividend yield'],
      answerIdx: 2,
      explanation: 'XIRR weights every individual cash inflow and outflow by its exact calendar date to calculate your true annualized return.',
    },
  },
  {
    id: 'b-statements',
    level: 'beginner',
    title: 'Reading Financial Statements: P&L, Balance Sheet & Cash Flow',
    readMin: 5,
    tag: 'Fundamentals',
    summary: 'Understand how revenue turns into profit, how debt sits on the balance sheet, and why cash flow is the ultimate truth detector.',
    sections: [
      {
        heading: '1. Profit & Loss (Income Statement)',
        body: 'The P&L measures business performance over a quarter or year: Revenue (sales) minus operating costs gives EBITDA / Operating Profit (OPM %), and after subtracting depreciation, interest, and taxes you arrive at Net Profit (PAT) and Earnings Per Share (EPS).',
      },
      {
        heading: '2. Balance Sheet (Snapshot on a single date)',
        body: 'The Balance Sheet obeys Assets = Liabilities + Shareholders Equity. Check cash & investments versus total debt, and watch whether receivables (unpaid customer bills) or inventory are piling up faster than sales.',
      },
      {
        heading: '3. Cash Flow Statement (The reality check)',
        bullets: [
          'Cash Flow from Operations (CFO): actual cash collected from customers minus cash paid to suppliers and staff.',
          'Free Cash Flow (FCF) = CFO minus Capital Expenditure (Capex). FCF funds dividends, buybacks, and debt reduction without new borrowing.',
          'Rule of thumb: over a 3 to 5 year period, cumulative CFO should equal at least 80% to 100% of cumulative Net Profit (PAT).',
        ],
      },
    ],
    example: {
      title: 'Profit on paper vs cash in the bank',
      text: 'Company X reports ₹500 Cr of Net Profit for three years straight, yet Cash Flow from Operations totals only ₹90 Cr because customers are not paying on time. Even if P/E looks low, weak cash conversion warns of hidden stress.',
    },
    keyTakeaways: [
      'Revenue is vanity, operating profit is sanity, and free cash flow is reality.',
      'Always read all three statements together because an aggressive P&L can hide rising debt on the balance sheet.',
      'Strong compounders convert most of their accounting profit into real operating cash flow year after year.',
    ],
    inMeridian: { label: 'Inspect Fundamentals & ratios', tab: 'fundamentals' },
    quiz: {
      question: 'A manufacturing company reports growing Net Profit (PAT) every year, but its Cash Flow from Operations (CFO) is consistently negative. What does this usually warn of?',
      options: [
        'Excess cash sitting idle in the bank',
        'Profits may be stuck in unpaid receivables or unsold inventory rather than real cash',
        'The company has zero debt',
        'A guaranteed upcoming bonus issue',
      ],
      answerIdx: 1,
      explanation: 'Accounting profit can be booked before cash is collected. Persistently weak CFO relative to PAT signals working-capital stress or aggressive revenue recognition.',
    },
  },
];
