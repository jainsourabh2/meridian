/**
 * Canonical barrel & visibility controller for Fundamental (20) and Technical (29) indicators.
 * Shared across frontend UI components and backend db/connection.mjs settings sanitization.
 */
import {
  FUNDAMENTAL_GROUPS,
  FUNDAMENTAL_IDS,
  FUNDAMENTAL_INDICATORS,
  FUNDAMENTAL_PRESETS,
  deriveFundamentals,
  readTypedMetric,
} from './indicatorFundamentals.js';
import {
  TECHNICAL_GROUPS,
  TECHNICAL_IDS,
  TECHNICAL_INDICATORS,
  TECHNICAL_PRESETS,
  getTech,
} from './indicatorTechnicals.js';

export {
  FUNDAMENTAL_GROUPS,
  FUNDAMENTAL_IDS,
  FUNDAMENTAL_INDICATORS,
  FUNDAMENTAL_PRESETS,
  TECHNICAL_GROUPS,
  TECHNICAL_IDS,
  TECHNICAL_INDICATORS,
  TECHNICAL_PRESETS,
  deriveFundamentals,
  readTypedMetric,
  getTech,
};

export const ALL_INDICATOR_IDS = [...FUNDAMENTAL_IDS, ...TECHNICAL_IDS];
export const ALL_INDICATOR_ID_SET = new Set(ALL_INDICATOR_IDS);

export function sanitizeHiddenIndicators(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const id = item.trim();
    if (!ALL_INDICATOR_ID_SET.has(id) || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
    if (out.length >= ALL_INDICATOR_IDS.length) break;
  }
  return out;
}

export function getVisibleIndicators(kind, hiddenIndicators = []) {
  const list = kind === 'fundamental' ? FUNDAMENTAL_INDICATORS : TECHNICAL_INDICATORS;
  const hidden = new Set(sanitizeHiddenIndicators(hiddenIndicators));
  return list.filter((i) => !hidden.has(i.id));
}

export function toggleIndicatorHidden(hiddenIndicators = [], id) {
  if (!ALL_INDICATOR_ID_SET.has(id)) return sanitizeHiddenIndicators(hiddenIndicators);
  const set = new Set(sanitizeHiddenIndicators(hiddenIndicators));
  if (set.has(id)) set.delete(id);
  else set.add(id);
  return [...set];
}

export function applyIndicatorPreset(hiddenIndicators = [], kind, keepIds = []) {
  const scopeIds = kind === 'fundamental' ? FUNDAMENTAL_IDS : TECHNICAL_IDS;
  const keepSet = new Set(Array.isArray(keepIds) ? keepIds : []);
  const current = new Set(sanitizeHiddenIndicators(hiddenIndicators));
  for (const id of scopeIds) {
    if (keepSet.has(id)) current.delete(id);
    else current.add(id);
  }
  return [...current];
}
