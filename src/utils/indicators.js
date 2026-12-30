export const INDICATORS = {
  pe: {
    title: 'Price-to-Earnings (P/E)',
    desc: 'How many rupees you pay for ₹1 of annual profit (Price ÷ EPS). Lower can mean cheaper value; higher means the market expects faster growth.',
    guide: 'Typical: 15-30x · Rich: >50x · Banks/PSUs: often 5-18x · * = distorted by one-offs.',
  },
  pb: {
    title: 'Price-to-Book (P/B)',
    desc: 'Share price compared to net asset value (book value) per share. Especially useful for banks, NBFCs, and asset-heavy businesses.',
    guide: 'Value: <2x · Moderate: 2-5x · Asset-light/tech: often 8x+ · Negative = eroded net worth.',
  },
  roe: {
    title: 'Return on Equity (ROE)',
    desc: 'Profit earned for every ₹100 of shareholders’ equity. Shows how efficiently management compounds owners’ money.',
    guide: 'Strong: >18% · Solid: 12-18% · Weak: <10% (watch out for high debt inflating ROE).',
  },
  roce: {
    title: 'Return on Capital Employed (ROCE)',
    desc: 'Pre-tax operating return on all capital used (equity + debt). Better than ROE for comparing companies with different debt levels.',
    guide: 'Strong: >20% · Solid: 12-20% · Weak: <10% · *For banks/NBFCs, prefer ROE over ROCE.',
  },
  de: {
    title: 'Debt-to-Equity (D/E)',
    desc: 'Total borrowings divided by shareholders’ equity. Measures financial leverage and downside risk during tough cycles.',
    guide: 'Safe: <0.5 · Moderate: 0.5-1.0 · High: >1.0 · For banks/NBFCs, debt is raw material.',
  },
  divYield: {
    title: 'Dividend Yield',
    desc: 'Annual cash dividend per share as a percentage of current share price. Provides steady income and downside cushion.',
    guide: 'High income: >3% · Moderate: 1-3% · Growth stocks often pay 0% to reinvest profits.',
  },
  opm: {
    title: 'Operating Profit Margin (OPM)',
    desc: 'Percentage of revenue left after core operating costs (EBITDA ÷ Sales). Signals pricing power and cost efficiency.',
    guide: 'Strong: >20% · Healthy: 10-20% · Thin: <8% (compare within the same industry).',
  },
  promoter: {
    title: 'Promoter Holding',
    desc: 'Percentage of the company owned by founders, parent group, or the government (for PSUs). High stake aligns incentives with shareholders.',
    guide: 'High skin-in-game: >50% · 0% (Prof.) = widely held, professionally managed (e.g. HDFC Bank, BSE).',
  },
  revGrowth: {
    title: 'Revenue (Sales) Growth',
    desc: 'Rate at which top-line sales are expanding (latest YoY / multi-year trend). Sustains long-term profit compounding.',
    guide: 'Fast: >20% · Steady: 10-20% · Sluggish: <8% · Negative = shrinking demand.',
  },
  patGrowth: {
    title: 'Profit (PAT) Growth',
    desc: 'Rate at which net profit after tax is growing. Ideally matches or outpaces revenue growth (showing operating leverage).',
    guide: 'Strong: >20% · Solid: 10-20% · Weak/Negative = margin squeeze or one-off hit.',
  },
  peg: {
    title: 'PEG Ratio (P/E to Growth)',
    desc: 'Price-to-Earnings divided by annual PAT growth %. Adjusts valuation for growth speed so fast growers are compared fairly against slower peers.',
    guide: 'Attractive GARP: <1.2x · Fair: 1.2-2.0x · Expensive: >2.5x (requires positive P/E and PAT growth).',
  },
  earningsYield: {
    title: 'Earnings Yield (E/P %)',
    desc: 'Inverse of P/E (100 ÷ P/E). Shows annual earnings return per ₹100 or $100 invested, making it directly comparable to bond yields or FD rates.',
    guide: 'High value: ≥6% (beats typical debt yield) · Fair: 3-6% · Growth-priced: <2.5%.',
  },
  eps: {
    title: 'Implied EPS (Earnings Per Share)',
    desc: 'Trailing annual profit attributable to each share, derived from Price ÷ P/E in the active display currency.',
    guide: 'Compare EPS trend and magnitude against share price and Graham intrinsic value.',
  },
  bvps: {
    title: 'Book Value Per Share (BVPS)',
    desc: 'Net accounting equity per share (Price ÷ P/B). Represents tangible + intangible net asset backing per share.',
    guide: 'Particularly informative for banks, NBFCs, PSUs, and cyclical industrial stocks.',
  },
  grahamNum: {
    title: 'Graham Number (Intrinsic Anchor)',
    desc: 'Benjamin Graham’s defensive valuation ceiling: √(22.5 × EPS × BVPS), equivalent to P/E × P/B ≤ 22.5.',
    guide: 'Prices below the Graham Number suggest defensive value; asset-light compounders often trade well above it.',
  },
  grahamMos: {
    title: 'Graham Margin of Safety (%)',
    desc: 'Percentage discount (+) or premium (−) of current price versus the Graham Number: (Graham − Price) ÷ Graham × 100.',
    guide: 'Positive % = trading below Graham value (max <100%) · Negative % = priced for high growth or quality premium.',
  },
  peToRoe: {
    title: 'P/E to ROE Multiple',
    desc: 'Valuation paid per percentage point of Return on Equity (P/E ÷ ROE). Blends price discipline with capital quality.',
    guide: 'Attractive quality value: ≤1.25x · Fair: 1.25-2.5x · Stretched: >3.0x.',
  },
  npm: {
    title: 'Net Profit Margin (NPM)',
    desc: 'Bottom-line net profit left from every ₹100 or $100 of revenue after interest, depreciation, and tax.',
    guide: 'Strong: >15% · Solid: 8-15% · Thin: <5% (benchmark against industry peers).',
  },
  opLeverage: {
    title: 'Operating Leverage Spread (PAT − Rev Growth)',
    desc: 'Difference between net profit growth and revenue growth. Positive spread shows margins expanding as scale improves.',
    guide: '>+3% = expanding profitability · Near 0% = stable margins · <-5% = cost pressure or margin dilution.',
  },
  payoutRatio: {
    title: 'Estimated Dividend Payout Ratio',
    desc: 'Share of net earnings paid out as cash dividends (exact identity: Dividend Yield % × P/E).',
    guide: 'Balanced: 20-75% · Low (<20%): reinvesting for growth · >95%: check cash-flow sustainability.',
  },
  roc14: {
    title: 'ROC (14-Day Rate of Change)',
    desc: 'Pure percentage price velocity over the last 14 trading sessions: (Close ÷ Close 14d ago − 1) × 100.',
    guide: 'Positive & rising = accelerating upward thrust · Negative = downward momentum.',
  },
  stochRsi: {
    title: 'StochRSI (14)',
    desc: 'Applies the Stochastic formula to RSI itself (0 to 100), spotting rapid momentum turns faster than standard RSI.',
    guide: '≤20 = deeply oversold pullback · ≥80 = short-term overbought · Best paired with primary trend.',
  },
  uo: {
    title: 'Ultimate Oscillator (7 / 14 / 28)',
    desc: 'Larry Williams’ multi-timeframe momentum gauge blending 7, 14, and 28-day buying pressure to filter false single-period signals.',
    guide: '<30 = oversold buying zone · 45-65 = healthy balance · >70 = overbought.',
  },
  psar: {
    title: 'Parabolic SAR (0.02, 0.20)',
    desc: 'Wilder’s Stop-and-Reverse trailing trend dot. Sits below price in uptrends (Bullish) and flips above price in downtrends (Bearish).',
    guide: 'Useful as a dynamic trailing stop reference alongside SuperTrend and S1.',
  },
  ichimoku: {
    title: 'Ichimoku Cloud (9 / 26 / 52)',
    desc: 'All-in-one equilibrium system comparing price against the Kumo (Cloud) plus Tenkan-sen (9D) and Kijun-sen (26D) baselines.',
    guide: 'Above Cloud = bullish regime · Inside Cloud = consolidation/chop · Below Cloud = bearish pressure.',
  },
  keltner: {
    title: 'Keltner Channel & TTM Squeeze',
    desc: 'Volatility envelope set at EMA(20) ± 2×ATR(10). Triggers a TTM Squeeze when Bollinger Bands tighten completely inside Keltner Channels.',
    guide: 'TTM Squeeze flags extreme volatility compression that frequently precedes directional breakouts.',
  },
  donchian: {
    title: 'Donchian Channel (20D Position)',
    desc: 'Tracks the 20-session highest high and lowest low. Shows where today’s price sits (0% = 20D low, 100% = 20D high breakout).',
    guide: '≥85% = pressing 20D breakout highs · ≤15% = testing 20D breakdown lows.',
  },
  aroon: {
    title: 'Aroon (25) Oscillator',
    desc: 'Measures how recently a stock made a 25-day high (Aroon Up) vs 25-day low (Aroon Down). Oscillator = Up − Down (−100 to +100).',
    guide: '>+40 = fresh uptrend leadership · −40 to +40 = sideways consolidation · <-40 = persistent downtrend.',
  },
  hv20: {
    title: 'Historical Volatility (20D Annualized)',
    desc: 'Realized annualized standard deviation of daily log returns over the past 20 trading sessions.',
    guide: '<20% = calm blue-chip range · 20-40% = normal equity swings · >45% = high turbulence (size smaller).',
  },
  cmf20: {
    title: 'Chaikin Money Flow (20)',
    desc: 'Volume-weighted measure of where price closes inside its daily high-low range over 20 sessions (−1.00 to +1.00).',
    guide: '>+0.10 = sustained institutional accumulation · <-0.10 = distribution selling (requires volume data).',
  },
  rsi: {
    title: 'RSI (14-day Relative Strength Index)',
    desc: 'Momentum oscillator from 0 to 100 measuring speed of recent price gains vs. losses.',
    guide: 'Oversold: <35 (bounce watch) · Healthy uptrend: 50-68 · Overbought: >70.',
  },
  atr: {
    title: 'ATR% (Average True Range)',
    desc: 'Average daily high-low trading range as a % of price over 14 days. Measures daily volatility.',
    guide: 'Calm: <2% · Normal: 2-4% · Volatile: >5% (needs wider stop-loss to avoid noise).',
  },
  sma: {
    title: 'Simple Moving Averages (20 / 50 / 200)',
    desc: 'Average closing price over the last 20 (short), 50 (medium), and 200 (long-term) trading sessions.',
    guide: 'Price above SMA 50 & 200 = bullish trend · Below all three = sustained downtrend.',
  },
  support: {
    title: 'Support Levels (S1 / S2)',
    desc: 'Historical swing lows where buying previously stepped in. S1 is nearest support; S2 is deeper support if S1 breaks.',
    guide: 'A daily close below S1 signals weakening demand and possible drop toward S2.',
  },
  resistance: {
    title: 'Resistance Levels (R1 / R2)',
    desc: 'Historical swing highs or supply zones where rallies previously stalled.',
    guide: 'A decisive close above R1 confirms improving momentum and opens room toward R2.',
  },
  sl: {
    title: 'Stop-Loss (Closing Basis)',
    desc: 'Pre-set exit price placed just below S1 (S1 − 0.5 × ATR) to cap further downside without getting shaken out by minor noise.',
    guide: 'Validate on a daily close below SL. Click any box to edit and save your own custom SL.',
  },
  rangeBar: {
    title: 'Price Position Bar',
    desc: 'Visual snapshot of where today’s LTP (black dot) sits relative to Stop-Loss (red), S1 (amber), and R1 (teal).',
    guide: 'Dot near left = close to support/SL risk · Dot near right = testing resistance.',
  },
  vrat: {
    title: '5D / 20D Volume Ratio',
    desc: 'Compares average trading volume over the last 5 days against the 20-day average.',
    guide: '>1.5x = elevated activity (check news/breakout) · <0.6x = quiet, low conviction.',
  },
  range52: {
    title: '52-Week Low / High',
    desc: 'Lowest and highest traded prices over the past year (or since listing for recent IPOs).',
    guide: 'Near 52W low = weak trend or deep value · Near 52W high = strong leadership.',
  },
  trend: {
    title: 'Price Trend',
    desc: 'Summarizes how LTP aligns with the 20, 50, and 200-day simple moving averages.',
    guide: 'Strong Up / Uptrend = above key SMAs · Recovering = above 50 · Strong Down = below all.',
  },
  ret: {
    title: 'Past Price Return',
    desc: 'Percentage change in closing price over the selected trailing period (21, 63, 126, or ~248 trading sessions).',
    guide: 'Helps distinguish steady compounders from stocks stuck in a prolonged slide.',
  },
  signal: {
    title: 'Model Recommendation Signal',
    desc: 'Rule-based 5-point label derived from the 100-point composite score (60% fundamental + 40% technical/price movement).',
    guide: 'Strong Buy: 74+ · Buy: 60-73 · Hold: 46-59 · Sell: 32-45 · Strong Sell: <32 (not SEBI advice).',
  },
  score: {
    title: 'Composite Score (/100)',
    desc: 'Blue bar = Fundamental score (out of 60). Teal bar = Technical & momentum score (out of 40).',
    guide: 'Click any stock to inspect its exact sub-scores (Valuation, Profitability, Growth, Trend, etc.).',
  },
  scVal: {
    title: 'Valuation Score (/15)',
    desc: 'Scores P/E (up to 10 pts) and P/B (up to 5 pts). Lower multiples earn more points; negative or distorted earnings score lower.',
    guide: '12-15 = cheap · 7-11 = fair · 0-6 = expensive or loss-making.',
  },
  scProf: {
    title: 'Profitability Score (/20)',
    desc: 'Scores ROE, ROCE, and OPM (for banks/NBFCs, weighted primarily on ROE since ROCE/OPM are not comparable).',
    guide: '16-20 = elite capital efficiency · 10-15 = solid · <10 = weak margins/returns.',
  },
  scGr: {
    title: 'Growth Score (/10)',
    desc: 'Scores Revenue growth (up to 5 pts) and PAT growth (up to 5 pts).',
    guide: '8-10 = fast compounder · 5-7 = steady · <5 = sluggish or shrinking.',
  },
  scBs: {
    title: 'Balance Sheet Score (/10)',
    desc: 'Scores Debt-to-Equity (adjusted for banks/NBFCs) plus Promoter holding / institutional governance quality.',
    guide: '8-10 = fortress/low debt · 5-7 = manageable · <5 = high leverage or governance risk.',
  },
  scInc: {
    title: 'Dividend Income Score (/5)',
    desc: 'Scores annual dividend yield as a cash-return cushion.',
    guide: '5 = ≥4% yield · 4 = ≥2.5% · 3 = ≥1.2% · 2 = ≥0.4% · 0 = no/minimal dividend.',
  },
  scTech: {
    title: 'Technical Sub-Scores (/40)',
    desc: 'Trend vs. SMAs (/16), RSI momentum (/8), MACD direction (/8), and trailing 3M return + 52W high proximity (/8).',
    guide: '28+ = strong bullish momentum · 18-27 = neutral/recovering · <18 = bearish.',
  },
  peRoe: {
    title: 'P/E Ratio & ROE',
    desc: 'Top: Price-to-Earnings (valuation). Bottom: Return on Equity (profitability).',
    guide: 'Sweet spot: reasonable P/E (<30x) paired with high ROE (>15-18%).',
  },
  ret3mDay: {
    title: '3-Month & Day Return',
    desc: 'Top: trailing 3-month (63-session) price change. Bottom: latest single-day percentage change.',
    guide: 'Shows medium-term momentum alongside today’s move.',
  },
  macd: {
    title: 'MACD (12, 26, 9)',
    desc: 'Moving Average Convergence Divergence tracks momentum by subtracting the 26-day EMA from the 12-day EMA; histogram shows gap to the 9-day signal line.',
    guide: 'Histogram > 0 & rising = bullish acceleration · < 0 & falling = bearish momentum.',
  },
  ema: {
    title: 'EMA 9 / 21 (Fast Moving Averages)',
    desc: 'Exponential moving averages react faster to recent prices than SMAs. Widely used for short-term swing entries and exits.',
    guide: 'EMA 9 > EMA 21 = short-term bullish bias · EMA 9 < EMA 21 = short-term bearish bias.',
  },
  bb: {
    title: 'Bollinger Bands (20, 2σ)',
    desc: 'Volatility envelope two standard deviations around the 20-day SMA. %B shows where price sits (0% = lower band, 100% = upper band); Width measures band tightness.',
    guide: 'Width < 10% = Squeeze (coiled for a sharp move) · %B < 10% = stretched low · > 90% = stretched high.',
  },
  adx: {
    title: 'ADX (14) — Trend Strength',
    desc: 'Average Directional Index measures how strong a trend is (NOT its direction). Compare DI+ vs DI− to see whether buyers or sellers dominate.',
    guide: '<20 = weak/sideways · 20-40 = healthy trend · >40 = very strong trend.',
  },
  stoch: {
    title: 'Stochastic Oscillator (14, 3, 3)',
    desc: 'Compares today’s close to its 14-day high-low range (%K is fast line, %D is 3-day signal average). More sensitive than RSI in sideways markets.',
    guide: '<20 = oversold · >80 = overbought · %K crossing above %D from <20 = early bounce cue.',
  },
  cci: {
    title: 'CCI (20) — Commodity Channel Index',
    desc: 'Measures how far the current price has deviated from its 20-day statistical mean.',
    guide: '<-100 = oversold/unusually weak · -100 to +100 = normal range · >+100 = strong upward thrust.',
  },
  willr: {
    title: 'Williams %R (14)',
    desc: 'Momentum gauge from 0 to -100 showing where the close lands within the past 14-day range (inverted Stochastic).',
    guide: '-80 to -100 = oversold · -20 to 0 = overbought.',
  },
  mfi: {
    title: 'MFI (14) — Money Flow Index',
    desc: 'Volume-weighted RSI (0 to 100). Combines price AND volume to measure buying vs. selling pressure.',
    guide: '<20 = oversold outflow · 50-75 = healthy inflow · >80 = overbought/heavy buying.',
  },
  obv: {
    title: 'OBV (20-Day Volume Trend)',
    desc: 'On-Balance Volume adds volume on up-days and subtracts it on down-days to spot institutional accumulation or distribution.',
    guide: 'Accumulation = buyers absorbing supply · Distribution = net selling pressure.',
  },
  vwap: {
    title: 'Rolling 20D VWAP',
    desc: 'Volume-Weighted Average Price over the last 20 sessions — approximates the average price institutions paid this month.',
    guide: 'Price above VWAP = buyers in control · Below VWAP = recent buyers underwater.',
  },
  supertrend: {
    title: 'SuperTrend (10, 3)',
    desc: 'ATR-based trend-following line popular on NSE charts. Flips cleanly between acting as trailing support (Bullish) and resistance (Bearish).',
    guide: 'Bullish (below LTP) = trailing support · Bearish (above LTP) = overhead resistance.',
  },
  cross: {
    title: 'Golden / Death Cross (50 vs 200 SMA)',
    desc: 'Classic long-term regime signal comparing the 50-day SMA against the 200-day SMA.',
    guide: 'Golden (50 > 200) = bullish long-term regime · Death (50 < 200) = bearish long-term regime.',
  },
  pivot: {
    title: '20-Day Classic Pivot Point',
    desc: 'Equilibrium reference level calculated as (20D High + 20D Low + Close) ÷ 3.',
    guide: 'Trading above Pivot favors upside bias; below Pivot favors sellers.',
  },
  invested: {
    title: 'Invested Value',
    desc: 'Total cost basis of your open holdings (Quantity × Average buy price), excluding realized gains and cash.',
    guide: 'US holdings are converted to INR using the active USD/INR rate unless US: $ USD is selected.',
  },
  currentVal: {
    title: 'Current Value',
    desc: 'Live or latest market value of your holdings (Quantity × LTP) across connected brokers.',
    guide: 'Updates automatically every few minutes while India or US markets are open.',
  },
  unrealizedPnl: {
    title: 'Net Unrealized P&L',
    desc: 'Paper profit or loss on currently held shares (Current value − Invested value). Only locked in when you sell.',
    guide: 'Compare against invested weight to check if capital is concentrated in winners or losers.',
  },
  dayChange: {
    title: 'Day Change',
    desc: 'Change in portfolio value versus the previous trading session close across all open holdings.',
    guide: 'During US hours (after 8:00 PM IST), only US holdings continue moving.',
  },
  holdingsCash: {
    title: 'Holdings & Available Cash',
    desc: 'Total count of unique stocks/ETFs held plus available INR cash margin synced from your broker.',
    guide: 'Up / Down counts show how many positions are in overall profit vs loss.',
  },
  tier: {
    title: 'Quality & Risk Tier (A–D)',
    desc: 'Quick bucket based on fundamentals and valuation to prioritize reviews and sizing.',
    guide: 'A = Strong · B = Rich / Capex / Cyclical · C = Red flag / weak · D = ETFs.',
  },
  weight: {
    title: 'Portfolio Weight (%)',
    desc: 'Share of your current portfolio value sitting in this single holding.',
    guide: 'Keeping most single stocks under 8–12% limits company-specific blowup risk.',
  },
  ltp: {
    title: 'LTP (Last Traded Price)',
    desc: 'Most recent executed share price from the exchange, shown with today’s price and % move.',
  },
  avgBuy: {
    title: 'Average Buy Price',
    desc: 'Weighted average purchase price per share across all your buy lots for this holding.',
  },
  mcap: {
    title: 'Market Capitalization',
    desc: 'Total equity value of the company (Share price × Total outstanding shares).',
    guide: 'Larger caps generally offer deeper liquidity and lower volatility than small-caps.',
  },
  fibonacci: {
    title: 'Fibonacci Retracement',
    desc: 'Plots key pullback ratios (23.6%, 38.2%, 50%, 61.8%, 78.6%) of the visible swing high-to-low range.',
    guide: 'The shaded 38.2%–61.8% band is the “golden pocket” where healthy pullbacks often stall.',
  },
  chartPattern: {
    title: 'Detected Chart Patterns',
    desc: 'Classical price structures (Double Bottom/Top, Wedges, Triangles, Rounding Bottom, Cup & Handle, Flags, H&S) scanned across 60D, 110D, and 180D daily candles.',
    guide: 'Teal = bullish bias · Rose = bearish · Amber = neutral. Click any stock to view the pattern overlaid on its chart.',
  },
  sectorMedian: {
    title: 'Sector Median & Best-in-Sector',
    desc: 'Middle value across all stocks shown in this sector (less distorted by extreme outliers than a plain average).',
    guide: 'Green-highlighted cells mark the strongest value in the sector for each metric.',
  },
  ipoStub: {
    title: 'Shareholder-Quota IPO Stub',
    desc: 'A tiny holding (often 1 share) kept solely to qualify for the shareholder quota in a parent/group company’s upcoming IPO.',
    guide: 'Toggle to keep stubs separate from real investment losers.',
  },
  exDate: {
    title: 'Ex-Date & T+1 Settlement',
    desc: 'The first trading day a stock trades without its upcoming dividend, bonus, or split.',
    guide: 'Buy at least 1 trading day BEFORE the ex-date to qualify for the payout.',
  },
  gmp: {
    title: 'Grey Market Premium (GMP)',
    desc: 'Unofficial, unregulated premium quoted ahead of an IPO listing. Indicative only and can change rapidly.',
    guide: 'Never rely on GMP alone; verify valuation, QIB subscription, and business fundamentals.',
  },
  normalizedRet: {
    title: 'Normalized % Return',
    desc: 'Rebases every selected stock to 0% on the first date of the chosen range so you can compare relative performance regardless of share price.',
  },
};
