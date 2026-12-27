// Single source of truth for the 8-point Pre-Trade Conviction Checklist.
// Shared across browser UI (ConvictionChecklistPanel.jsx) and SQLite persistence (db/labsResearch.mjs).

import { optNum } from './safePrimitives.js';

export const DEFAULT_CHECKLIST_ITEMS = [
  { id: 'moat', label: 'Durable moat & clear business model understood' },
  { id: 'balance_sheet', label: 'Clean balance sheet (manageable debt & strong cash conversion)' },
  { id: 'valuation', label: 'Valuation offers margin of safety vs DCF / sector median' },
  { id: 'earnings', label: 'Earnings & revenue growth trajectory aligned with thesis' },
  { id: 'technical', label: 'Favorable technical entry near support / confirmed trend' },
  { id: 'sizing', label: 'Position size respects single-stock & sector weight caps' },
  { id: 'governance', label: 'No governance, pledge, or auditor red flags' },
  { id: 'exit_plan', label: 'Stop-loss, target, and thesis invalidation defined before buying' },
];

export const CHECKLIST_ITEM_IDS = new Set(DEFAULT_CHECKLIST_ITEMS.map((i) => i.id));

export function createBlankChecklistItems() {
  return DEFAULT_CHECKLIST_ITEMS.map((d) => ({ ...d, checked: false }));
}

export function sanitizeChecklistItems(rawItems) {
  const checkedMap = new Map();
  if (Array.isArray(rawItems)) {
    for (const it of rawItems) {
      if (it && typeof it === 'object' && typeof it.id === 'string' && CHECKLIST_ITEM_IDS.has(it.id)) {
        checkedMap.set(it.id, Boolean(it.checked));
      }
    }
  } else if (rawItems && typeof rawItems === 'object') {
    for (const [k, v] of Object.entries(rawItems)) {
      if (CHECKLIST_ITEM_IDS.has(k)) checkedMap.set(k, Boolean(v));
    }
  }
  return DEFAULT_CHECKLIST_ITEMS.map((def) => ({
    id: def.id,
    label: def.label,
    checked: Boolean(checkedMap.get(def.id)),
  }));
}

export function computeChecklistVerdict(score, maxScore = DEFAULT_CHECKLIST_ITEMS.length) {
  const s = optNum(score) ?? 0;
  const rawMax = optNum(maxScore);
  const m = rawMax != null && rawMax > 0 ? rawMax : DEFAULT_CHECKLIST_ITEMS.length;
  if (s >= Math.ceil(m * 0.75)) return 'High Conviction';
  if (s >= Math.ceil(m * 0.5)) return 'Moderate';
  return 'Needs Work';
}
