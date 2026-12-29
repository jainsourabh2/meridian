import { US_EXCHANGES, isIpoStub, isUsHolding, resolveUsPositionUsd } from './format.js';
import { finiteOr, safePositiveFx } from './safePrimitives.js';

function getHoldingMarket(h) {
  return isUsHolding(h) ? 'US' : 'IN';
}

/**
 * Recomputes portfolio holdings weights, sector breakdown, and summary aggregates
 * for any holdings list and market scope ('ALL' | 'IN' | 'US').
 */
export function recomputePortfolioAggregates(rawHoldings, portfolio, marketFilter = 'ALL') {
  const safeFx = safePositiveFx(portfolio?.summary?.usdInr, 86);
  const list = Array.isArray(rawHoldings) ? rawHoldings.filter(Boolean) : [];
  const totalInv = list.reduce((a, h) => a + finiteOr(h.inv, 0), 0);
  const totalCur = list.reduce((a, h) => a + finiteOr(h.cur, 0), 0);
  const totalPnl = list.reduce((a, h) => a + finiteOr(h.pnl, 0), 0);
  const totalDay = list.reduce((a, h) => a + finiteOr(h.dayChg, 0), 0);
  const prevTotal = totalCur - totalDay;
  let investedUsd = null;
  let currentUsd = null;
  let pnlUsd = null;
  let pnlPctUsd = null;
  let dayChgUsd = null;
  let winnersCountUsd = null;
  let losersCountUsd = null;
  if (marketFilter === 'US') {
    investedUsd = 0;
    currentUsd = 0;
    dayChgUsd = 0;
    winnersCountUsd = 0;
    losersCountUsd = 0;
    for (const h of list) {
      const u = resolveUsPositionUsd(h, safeFx);
      investedUsd += u.invUsd;
      currentUsd += u.curUsd;
      dayChgUsd += u.dayChgUsd;
      if (u.pnlUsd >= 0) winnersCountUsd += 1;
      else losersCountUsd += 1;
    }
    pnlUsd = currentUsd - investedUsd;
    pnlPctUsd = investedUsd > 0 ? (pnlUsd / investedUsd) * 100 : 0;
  }

  const holdings = list.map((h) => ({
    ...h,
    wt: totalCur > 0 ? Number(((finiteOr(h.cur, 0) / totalCur) * 100).toFixed(2)) : 0,
  }));

  const winners = holdings.filter((h) => finiteOr(h.pnl, 0) >= 0);
  const losersH = holdings.filter((h) => finiteOr(h.pnl, 0) < 0);
  const secMap = new Map();
  for (const h of holdings) {
    const key = h.sector || (marketFilter === 'US' ? 'US Equities' : 'Other');
    const cur = secMap.get(key) || { sector: key, count: 0, inv: 0, cur: 0, pnl: 0, invUsd: 0, curUsd: 0, pnlUsd: 0 };
    cur.count += 1;
    cur.inv += finiteOr(h.inv, 0);
    cur.cur += finiteOr(h.cur, 0);
    cur.pnl += finiteOr(h.pnl, 0);
    if (marketFilter === 'US') {
      const u = resolveUsPositionUsd(h, safeFx);
      cur.invUsd += u.invUsd;
      cur.curUsd += u.curUsd;
      cur.pnlUsd += u.pnlUsd;
    }
    secMap.set(key, cur);
  }
  const sectors = [...secMap.values()]
    .map((s) => ({
      ...s,
      wt: totalCur > 0 ? (Number(((s.cur / totalCur) * 100).toFixed(2)) || 0) : 0,
      retPct: s.inv > 0 ? (Number(((s.pnl / s.inv) * 100).toFixed(2)) || 0) : 0,
      ...(marketFilter === 'US'
        ? { retPctUsd: s.invUsd > 0 ? (Number(((s.pnlUsd / s.invUsd) * 100).toFixed(2)) || 0) : 0 }
        : {}),
    }))
    .sort((a, b) => b.cur - a.cur);

  const signalCounts = { 'Strong Buy': 0, Buy: 0, Hold: 0, Sell: 0, 'Strong Sell': 0 };
  let inCount = 0;
  let usCount = 0;
  for (const h of holdings) {
    if (isUsHolding(h)) usCount += 1;
    else inCount += 1;
    if (typeof h.signal === 'string' && Object.hasOwn(signalCounts, h.signal)) signalCounts[h.signal] += 1;
  }
  const byCur = [...holdings].sort((a, b) => finiteOr(b.cur, 0) - finiteOr(a.cur, 0));
  const byPnl = [...winners].sort((a, b) => finiteOr(b.pnl, 0) - finiteOr(a.pnl, 0));
  const psu = holdings.filter((h) => h.isPsu);
  const psuCur = psu.reduce((a, h) => a + finiteOr(h.cur, 0), 0);
  const investedRounded = Number(totalInv.toFixed(2)) || 0;
  const currentRounded = Number(totalCur.toFixed(2)) || 0;
  const pnlRounded = Number(totalPnl.toFixed(2)) || 0;
  const dayChgRounded = Number(totalDay.toFixed(2)) || 0;

  return {
    ...portfolio,
    cash: marketFilter === 'US' ? 0 : finiteOr(portfolio?.cash, 0),
    holdings,
    sectors,
    summary: {
      ...(portfolio?.summary || {}),
      count: holdings.length,
      inCount: marketFilter === 'US' ? 0 : inCount,
      usCount: marketFilter === 'IN' ? 0 : usCount,
      nseCount: holdings.filter((h) => h.exch === 'NSE').length,
      bseCount: holdings.filter((h) => h.exch === 'BSE').length,
      invested: investedRounded,
      current: currentRounded,
      pnl: pnlRounded,
      pnlPct: totalInv > 0 ? (Number(((totalPnl / totalInv) * 100).toFixed(2)) || 0) : 0,
      ...(marketFilter === 'US'
        ? { investedUsd, currentUsd, pnlUsd, pnlPctUsd, dayChgUsd, winnersCountUsd, losersCountUsd }
        : {}),
      dayChg: dayChgRounded,
      dayPct: prevTotal > 0 ? (Number(((totalDay / prevTotal) * 100).toFixed(2)) || 0) : 0,
      winnersCount: winners.length,
      winnersInv: winners.reduce((a, h) => a + finiteOr(h.inv, 0), 0),
      winnersCur: winners.reduce((a, h) => a + finiteOr(h.cur, 0), 0),
      winnersPnl: winners.reduce((a, h) => a + finiteOr(h.pnl, 0), 0),
      losersCount: losersH.length,
      losersInv: losersH.reduce((a, h) => a + finiteOr(h.inv, 0), 0),
      losersCur: losersH.reduce((a, h) => a + finiteOr(h.cur, 0), 0),
      losersPnl: losersH.reduce((a, h) => a + finiteOr(h.pnl, 0), 0),
      psuCount: psu.length,
      psuCur,
      psuWt: totalCur > 0 ? Number(((psuCur / totalCur) * 100).toFixed(1)) : 0,
      financialsWt: Number(
        sectors
          .filter((s) => /bank|financ/i.test(s.sector))
          .reduce((a, s) => a + s.wt, 0)
          .toFixed(1)
      ),
      top2PnlShare: totalPnl > 0 ? Number(((byPnl.slice(0, 2).reduce((a, h) => a + finiteOr(h.pnl, 0), 0) / totalPnl) * 100).toFixed(1)) : 0,
      top5Wt: Number(byCur.slice(0, 5).reduce((a, h) => a + sNum(h.wt), 0).toFixed(1)),
      top10Wt: Number(byCur.slice(0, 10).reduce((a, h) => a + sNum(h.wt), 0).toFixed(1)),
      signalCounts,
    },
  };
}

function buildScopedPortfolio(portfolio, marketFilter) {
  if (!portfolio) return null;
  if (marketFilter === 'ALL') return portfolio;
  const rawHoldings = (portfolio.holdings || []).filter((h) => h && getHoldingMarket(h) === marketFilter);
  return recomputePortfolioAggregates(rawHoldings, portfolio, marketFilter);
}

function sNum(v) {
  return finiteOr(v, 0);
}

const EMPTY_STATE = {
  updatedAt: null,
  customSLs: {},
  notes: {},
  ipoStubs: [],
  queue: [],
};

const NAV_GROUPS = [
  {
    id: 'portfolio',
    label: 'Portfolio',
    tip: 'Overview, holdings, daily brief, watchlist, action queue & alerts',
    items: [
      {
        id: 'overview',
        label: 'Overview',
        desc: 'KPIs, allocation heatmap, deploy cash & signals',
        keywords: 'home dashboard summary kpi sector treemap heatmap deploy fresh cash sizing concentration',
        subItems: [
          { subTab: 'heatmap', label: 'Treemap Heatmap', keywords: 'treemap heatmap visual sector map' },
          { subTab: 'deploy', label: 'Deploy Fresh Cash', keywords: 'deploy fresh cash allocator topup buy sizing' },
        ],
      },
      {
        id: 'holdings',
        label: 'Holdings',
        desc: 'Full India + US table, smart screens & patterns',
        keywords: 'stocks equity positions zerodha indmoney groww csv brokers',
      },
      {
        id: 'brief',
        label: 'Daily brief',
        desc: 'AM/PM digest, overnight US movers & SL watch',
        keywords: 'morning evening digest briefing movers near stop loss',
      },
      {
        id: 'watchlist',
        label: 'Watchlist',
        desc: 'Tracked ideas, target prices & 8-pt checklists',
        keywords: 'ideas targets conviction checklist pre-trade 8-point thesis',
      },
      {
        id: 'queue',
        label: 'Action queue',
        desc: 'Staged buys/sells, tranches & Kite basket export',
        keywords: 'orders staged basket kite csv json tranche pyramid execution',
      },
      {
        id: 'alerts',
        label: 'Alerts & stops',
        desc: 'Price, RSI, patterns & dynamic ATR trailing stops',
        keywords: 'trailing stop atr price alert rsi target telegram notification',
      },
    ],
  },
  {
    id: 'research',
    label: 'Research',
    tip: '49-indicator fundamentals, technicals, DCF compare, loss analyzer & sector peers',
    items: [
      {
        id: 'fundamentals',
        label: 'Fundamentals',
        desc: '49 indicators (show/hide), Custom Scoring & profiles',
        keywords: 'ratios pe pb roe roce piotroski altman beneish scoring profile custom weights company profile hover',
      },
      {
        id: 'technicals',
        label: 'Technicals',
        desc: '29 indicators & 16-pattern breakout scanner',
        keywords: 'rsi macd supertrend ichimoku adx bollinger fibonacci vcp cup handle head shoulders golden cross',
      },
      {
        id: 'compare',
        label: 'Compare & DCF',
        desc: 'Side-by-side 5 stocks, Rebased-100 RS & DCF',
        keywords: 'compare side by side relative strength rs ratio rebased 100 dcf reverse dcf intrinsic valuation margin of safety',
      },
      {
        id: 'losers',
        label: 'Loss analyzer',
        desc: 'Tiers A–D, custom stop-loss & tax-loss harvest',
        keywords: 'losers underwater drawdown tier support resistance stop loss harvest ipo stub',
      },
      {
        id: 'sectors',
        label: 'Sector peers',
        desc: 'Benchmark holdings against sector medians',
        keywords: 'peers industry median benchmark sector comparison',
      },
    ],
  },
  {
    id: 'insights',
    label: 'Risk & Labs',
    tip: 'Performance, VaR & crisis stress, 5-Factor & Brinson, Paper Lab, Options Hedge & Pulse',
    items: [
      {
        id: 'analytics',
        label: 'Analytics & risk',
        desc: 'Monthly returns, Nifty X-Ray, VaR/stress & rebalancer',
        keywords: 'equity curve monthly returns calendar matrix var cvar crisis stress correlation beta alpha active share rebalance',
        subItems: [
          { subTab: 'performance', label: 'Monthly Matrix', keywords: 'equity curve monthly returns calendar heatmap performance' },
          { subTab: 'xray', label: 'Nifty X-Ray', keywords: 'nifty x-ray active share up down capture alpha beta' },
          { subTab: 'risk', label: 'VaR & Stress', keywords: 'var cvar value at risk crisis stress 2008 covid correlation concentration' },
          { subTab: 'rebalance', label: 'Rebalancer', keywords: 'rebalance drift target allocation cap fresh cash' },
        ],
      },
      {
        id: 'intelligence',
        label: 'Strategy & quant labs',
        desc: '5-Factor, Brinson, What-If, Behavioral, Paper & Hedge',
        keywords: 'what-if shock factor brinson attribution tradebook behavioral disposition paper trading options beta hedge xirr style box',
        subItems: [
          { subTab: 'whatif', label: 'What-If Shocks', keywords: 'what-if shock crash scenario simulator fx' },
          { subTab: 'factors', label: '5-Factor & Brinson', keywords: '5-factor value quality momentum low vol size brinson sector attribution' },
          { subTab: 'trades', label: 'Tradebook', keywords: 'realized pnl closed trades tradebook log' },
          { subTab: 'behavior', label: 'Edge & Behavior', keywords: 'disposition effect expectancy profit factor behavioral edge journal' },
          { subTab: 'paper', label: 'Paper Lab', keywords: 'paper trading virtual sandbox simulation signal accuracy buy sell weekly monthly follow up hit rate right wrong' },
          { subTab: 'hedge', label: 'Options Hedge', keywords: 'options hedge protective put covered call beta delta nifty' },
          { subTab: 'xirr', label: 'XIRR', keywords: 'xirr cashflow money-weighted return' },
          { subTab: 'style', label: 'Style Box', keywords: 'style box large mid small cap value blend growth' },
        ],
      },
      {
        id: 'pulse',
        label: 'Market pulse',
        desc: 'Weekly health score, news feed & insider deals',
        keywords: 'health check score news sentiment insider bulk block deals promoter pledge',
        subItems: [
          { subTab: 'health', label: 'Health Check', keywords: 'weekly health check score sma200 overbought' },
          { subTab: 'news', label: 'News Feed', keywords: 'news feed sentiment catalyst high impact' },
          { subTab: 'deals', label: 'Insider & Pledge', keywords: 'insider trading promoter buy sell bulk deal pledge' },
        ],
      },
    ],
  },
  {
    id: 'wealth',
    label: 'Wealth & Tax',
    tip: 'Net worth & AMFI MF overlap, LTCG harvester & ITR 112A, Monte Carlo FIRE & family',
    items: [
      {
        id: 'networth',
        label: 'Net worth & MF',
        desc: 'Equities, live AMFI NAVs, CAS import, FD & overlap',
        keywords: 'net worth mutual fund amfi nav cas import fd ladder gold cash stock fund overlap x-ray',
      },
      {
        id: 'tax',
        label: 'Tax & ITR compliance',
        desc: 'LTCG countdown, ₹1.25L harvester, ITR 112A & FA',
        keywords: 'tax stcg ltcg 1.25l harvester crossover countdown itr 112a schedule fa us dividend fx attribution tradebook fifo',
        subItems: [
          { subTab: 'tax', label: 'LTCG Harvester', keywords: 'ltcg 1.25 lakh tax gain harvesting crossover countdown lots' },
          { subTab: 'itr', label: 'ITR 112A & FA', keywords: 'itr 112a schedule fa foreign assets compliance csv' },
          { subTab: 'dividends', label: 'Dividends', keywords: 'dividend calendar income yield projection' },
          { subTab: 'fx', label: 'FX Attribution', keywords: 'fx attribution usd inr currency gain' },
        ],
      },
      {
        id: 'wealth',
        label: 'Goals, FIRE & family',
        desc: 'Financial goals, 1,000-path Monte Carlo, SIPs & family',
        keywords: 'goals fire coast fire monte carlo 1000 path sip household family ltcg exemption',
        subItems: [
          { subTab: 'goals', label: 'Goals', keywords: 'financial goals target corpus projection' },
          { subTab: 'montecarlo', label: 'Monte Carlo & FIRE', keywords: 'monte carlo 1000 path fire coast fire retirement probability' },
          { subTab: 'sips', label: 'SIPs', keywords: 'sip recurring investment schedule' },
          { subTab: 'family', label: 'Household', keywords: 'family household pan ltcg exemption roll-up' },
        ],
      },
    ],
  },
  {
    id: 'markets',
    label: 'Markets',
    tip: 'Global cues, Nifty 50 5-min intraday desk, Nifty & BankNifty Option Chain, Nifty 500, US Nasdaq/S&P, screener, breadth, RRG, IPOs & calendars',
    items: [
      {
        id: 'globalcues',
        label: 'Global cues',
        desc: '08:15 IST India opening impact from US, Asia, ADRs, crude & FX',
        keywords: 'global cues pre-open india opening gift nifty us futures nikkei hang seng brent crude usd inr vix adr sector impact 8:15 ist',
      },
      {
        id: 'intraday',
        label: 'Intraday 5m',
        desc: 'Nifty 50 5-min candles (15d), realtime Kite WS & daily trade book',
        keywords: 'intraday 5m 5-min candles nifty 50 live chart websocket vwap ema200 cpr supertrend orb bollinger macd buy sell reversal trade book 15d',
      },
      {
        id: 'optionchain',
        label: 'Option chain',
        desc: 'Nifty & BankNifty live chain, Greeks, IV skew, Max Pain & Dealer GEX',
        keywords: 'option chain nifty banknifty bank nifty calls puts ce pe oi pcr max pain gamma gex iv skew greeks delta theta straddle futures basis kite nfo',
      },
      {
        id: 'indices',
        label: 'Indices & scanners',
        desc: 'Nifty 500, US Nasdaq/S&P, screener, breadth, RRG & backtest',
        keywords: 'nifty 50 100 500 nasdaq 100 sp500 s&p 500 treemap heatmap breadth regime 41-factor custom screener breakout scanner rrg rotation 1y backtester',
        subItems: [
          { subTab: 'india', label: 'Nifty 50/100/500', keywords: 'nifty 50 100 500 india index treemap' },
          { subTab: 'us', label: 'Nasdaq & S&P 500', keywords: 'us nasdaq 100 s&p 500 sp500' },
          { subTab: 'breadth', label: 'Breadth & Regime', keywords: 'market breadth advance decline regime bullish bearish' },
          { subTab: 'screener', label: '41-Factor Screener', keywords: '41-factor custom screener filter presets' },
          { subTab: 'scanner', label: 'Pattern Scanner', keywords: '500 stock breakout pattern scanner' },
          { subTab: 'rotation', label: 'Sector RRG', keywords: 'sector rotation rrg relative rotation graph' },
          { subTab: 'backtest', label: '1Y Backtester', keywords: 'backtest backtester 1y strategy equity curve' },
        ],
      },
      {
        id: 'ipos',
        label: 'IPOs',
        desc: 'India & US open, upcoming, closed & listed IPOs',
        keywords: 'ipo open upcoming closed listed gmp subscription',
      },
      {
        id: 'actions',
        label: 'Corporate actions',
        desc: 'Dividends, splits, bonuses & rights',
        keywords: 'corporate actions dividend ex-date split bonus rights',
      },
      {
        id: 'earnings',
        label: 'Earnings',
        desc: 'Result dates & quarterly beat/miss log',
        keywords: 'earnings results quarterly eps revenue beat miss',
      },
      {
        id: 'holidays',
        label: 'Market holidays',
        desc: 'NSE/BSE & NYSE/NASDAQ exchange schedules',
        keywords: 'holidays trading calendar nse bse nyse nasdaq market hours',
      },
    ],
  },
];

export const DEFAULT_SETTINGS = {
  theme: 'light',
  accent: 'cobalt',
  density: 'comfortable',
  defaultMarket: 'ALL',
  defaultTab: 'overview',
  usCurrency: 'USD',
  priceIntervalMin: 5,
  chartType: 'line',
  chartRange: '1Y',
  showFibonacci: true,
  showSrLevels: true,
  showSma50: true,
  showBollinger: false,
  privacyMode: false,
  showToasts: true,
  onboardingCompleted: false,
  hiddenIndicators: [],
  scoringProfile: {
    preset: 'balanced',
    weights: { valuation: 20, profitability: 20, growth: 10, balanceSheet: 10, trend: 16, momentum: 24 },
  },
};

export { US_EXCHANGES, isIpoStub, getHoldingMarket, buildScopedPortfolio, EMPTY_STATE, NAV_GROUPS };
