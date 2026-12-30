// Lightweight Compare constants & key helpers (split out of compareExport.js so CompareTab
// never eagerly bundles the 29 KB table/PNG/canvas export engine before the user clicks Share).

import { US_EXCHANGES, isUsHolding as isUs, parseMetricNum } from './format.js';

export const COLORS = ['#2563eb', '#0d9488', '#d97706', '#7c3aed', '#e11d48'];
export const MAX_ITEMS = 5;

export const RANGES = [
  { id: '1M', label: '1M', days: 32 },
  { id: '3M', label: '3M', days: 95 },
  { id: '6M', label: '6M', days: 186 },
  { id: '1Y', label: '1Y', days: 370 },
];

export function stockCompareKey(st) {
  if (!st?.sym) return '';
  const us = isUs(st);
  const mkt = us ? 'US' : 'IN';
  const raw = String(st.sym).trim().toUpperCase();
  const bare = us ? raw.replace(/\.US$/i, '') : raw.replace(/\.(?:IN|NS|BO)$/i, '');
  return `${mkt}:${bare}`;
}

export function bestIndices(stocks, getter, mode) {
  if (!mode || stocks.length < 2) return new Set();
  const vals = stocks.map((s) => {
    const raw = getter(s);
    if (typeof raw === 'string' && (raw.includes('*') || /\b(?:bank|nbfc|loss)\b/i.test(raw))) return null;
    return parseMetricNum(raw);
  });
  const valid = vals
    .map((v, i) => ({ v, i }))
    .filter(({ v }) => v !== null && (mode === 'low_pos' ? v > 0 : mode === 'low_nonneg' ? v >= 0 : true));
  if (valid.length < 2) return new Set();
  const target =
    mode === 'high'
      ? Math.max(...valid.map((x) => x.v))
      : Math.min(...valid.map((x) => x.v));
  return new Set(valid.filter((x) => x.v === target).map((x) => x.i));
}

export { US_EXCHANGES, isUs, parseMetricNum };
