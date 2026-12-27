// Barrel re-export preserving full backward compatibility for institutional
// valuation, 5-factor & Brinson attribution, VaR/crisis stress, and custom scoring.

export {
  deriveStockDcfInputs,
  computeDcfValuation,
  solveReverseDcf,
} from './dcfValuation.js';

export {
  scoreStockFactors,
  computeFiveFactorProfile,
  canonicalBrinsonSector,
  computeBrinsonAttribution,
} from './factorAttribution.js';

export { computeVarAndStress } from './varAndStress.js';

export {
  SCORING_PILLARS,
  SCORING_PRESETS,
  normalizeScoringWeights,
  resolveScoringProfile,
  signalFromScore,
  scoreStockWithProfile,
  applyScoringProfileToStocks,
  cmpNullableMetric,
} from './scoringProfiles.js';
