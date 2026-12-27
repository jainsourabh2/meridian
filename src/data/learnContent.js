import { BEGINNER_LESSONS } from './learn/beginnerLessons.js';
import { INTERMEDIATE_LESSONS } from './learn/intermediateLessons.js';
import { ADVANCED_LESSONS } from './learn/advancedLessons.js';
export { GLOSSARY } from './learn/glossary.js';

export const LEVELS = [
  {
    id: 'beginner',
    label: 'Beginner',
    desc: 'Market basics, orders, candlesticks, IPOs, financial statements, mutual funds, dividends, XIRR & sizing.',
  },
  {
    id: 'intermediate',
    label: 'Intermediate',
    desc: 'S/R, indicators, volatility, chart patterns, quality screening, breadth regimes, risk metrics & earnings.',
  },
  {
    id: 'advanced',
    label: 'Advanced',
    desc: 'Fibonacci, valuation beyond P/E, macro & FX, forensics, behavioral edge, Monte Carlo FIRE, ITR 112A & hedging.',
  },
];

export const LESSONS = [
  ...BEGINNER_LESSONS,
  ...INTERMEDIATE_LESSONS,
  ...ADVANCED_LESSONS,
];
