// Field catalog, operators, and starter presets for the 41-Factor Custom Screener.

export const SCREENER_FIELDS = [
  ['score', 'Composite Score (0-100)'],
  ['fundScore', 'Fundamental Score (0-60)'],
  ['techScore', 'Technical Score (0-40)'],
  ['roe', 'ROE %'],
  ['roce', 'ROCE %'],
  ['pe', 'P/E Ratio'],
  ['pb', 'P/B Ratio'],
  ['peg', 'PEG Ratio'],
  ['earningsYield', 'Earnings Yield %'],
  ['grahamMos', 'Graham Margin of Safety %'],
  ['peToRoe', 'P/E to ROE'],
  ['divYield', 'Dividend Yield %'],
  ['payoutRatio', 'Div. Payout Ratio %'],
  ['debtEq', 'Debt / Equity'],
  ['opm', 'Operating Margin %'],
  ['npm', 'Net Profit Margin %'],
  ['promoter', 'Promoter Holding %'],
  ['revGrowth', 'Revenue Growth %'],
  ['epsGrowth', 'EPS / PAT Growth %'],
  ['opLeverage', 'Op. Leverage (PAT−Rev %)'],
  ['rsi', 'RSI (14)'],
  ['stochRsi', 'StochRSI (14)'],
  ['roc14', 'ROC (14D) %'],
  ['uo', 'Ultimate Osc. (7/14/28)'],
  ['adx', 'ADX (14)'],
  ['aroonOsc', 'Aroon (25) Oscillator'],
  ['dcPos', 'Donchian 20D % Pos'],
  ['hv20', 'Hist. Volatility 20D %'],
  ['cmf20', 'Chaikin Money Flow (20)'],
  ['ret1Y', '1Y Return %'],
  ['dayPct', 'Day Change %'],
  ['fromHi', '% From 52W High'],
  ['vsSma20', '% vs SMA 20'],
  ['vsSma50', '% vs SMA 50'],
  ['vsSma200', '% vs SMA 200'],
  ['mcapCr', 'Market Cap (Cr)'],
  ['aboveSma200', 'Above SMA 200 (1/0)'],
  ['goldenCross', 'Golden Cross (1/0)'],
  ['bbSqueeze', 'BB Squeeze (1/0)'],
  ['kcSqueeze', 'TTM Keltner Squeeze (1/0)'],
  ['ichimokuBull', 'Above Ichimoku Cloud (1/0)'],
];

export const SCREENER_SORT_FIELDS = SCREENER_FIELDS.filter(
  ([k]) => !['aboveSma200', 'goldenCross', 'bbSqueeze', 'kcSqueeze', 'ichimokuBull'].includes(k)
);

export const SCREENER_OPS = ['>', '>=', '<', '<=', '==', '!='];

export const SCREENER_PRESETS = [
  {
    name: 'Quality Value Compounders',
    universe: 'ALL',
    rules: [
      { field: 'roe', op: '>=', value: 18 },
      { field: 'pe', op: '<=', value: 28 },
      { field: 'pe', op: '>', value: 0 },
      { field: 'score', op: '>=', value: 65 },
    ],
  },
  {
    name: 'Oversold Uptrend Pullbacks',
    universe: 'NIFTY500',
    rules: [
      { field: 'aboveSma200', op: '==', value: 1 },
      { field: 'rsi', op: '<=', value: 42 },
      { field: 'fundScore', op: '>=', value: 32 },
    ],
  },
  {
    name: 'Breakout Momentum Leaders',
    universe: 'ALL',
    rules: [
      { field: 'goldenCross', op: '==', value: 1 },
      { field: 'fromHi', op: '>=', value: -8 },
      { field: 'ret1Y', op: '>=', value: 20 },
    ],
  },
  {
    name: 'High-Yield Cash Cows',
    universe: 'NIFTY500',
    rules: [
      { field: 'divYield', op: '>=', value: 2.5 },
      { field: 'roe', op: '>=', value: 14 },
      { field: 'debtEq', op: '<=', value: 1 },
    ],
  },
  {
    name: 'US Tech Quality Leaders',
    universe: 'US',
    rules: [
      { field: 'score', op: '>=', value: 68 },
      { field: 'aboveSma200', op: '==', value: 1 },
    ],
  },
  {
    name: 'GARP Value (PEG ≤ 1.5)',
    universe: 'ALL',
    rules: [
      { field: 'peg', op: '>', value: 0 },
      { field: 'peg', op: '<=', value: 1.5 },
      { field: 'roe', op: '>=', value: 15 },
      { field: 'opLeverage', op: '>=', value: 0 },
    ],
  },
  {
    name: 'TTM Squeeze + Ichimoku Bull',
    universe: 'ALL',
    rules: [
      { field: 'kcSqueeze', op: '==', value: 1 },
      { field: 'ichimokuBull', op: '==', value: 1 },
      { field: 'aroonOsc', op: '>=', value: 20 },
    ],
  },
];
