// Barrel re-export preserving full backward compatibility for execution/tax planning
// and visual analytics (treemap, monthly calendar matrix, relative-strength overlay).

export {
  planFreshCashDeployment,
  computeLtcgCountdownAndHarvest,
  computeTranchePlan,
} from './executionPlanning.js';

export {
  computeTreemapLayout,
  computeMonthlyReturnsMatrix,
  computeRelativeStrengthOverlay,
} from './visualAnalytics.js';
