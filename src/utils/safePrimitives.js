/**
 * Shared zero-dependency numeric and prototype-safe object primitives.
 * Works identically in browser (Vite/React) and Node.js (server/ & db/).
 */

/** Return a finite Number, rejecting null, undefined, empty/whitespace strings, booleans, symbols, objects/arrays, NaN, and Infinity. */
export function optNum(v) {
  if (v == null || typeof v === 'boolean' || typeof v === 'symbol' || typeof v === 'object') return null;
  if (typeof v === 'string' && v.trim() === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? (n === 0 ? 0 : n) : null;
}

/** Return a finite Number or finite `fallback` (default 0), rejecting booleans and empty strings. */
export function safeNum(v, fallback = 0) {
  const fb = Number.isFinite(fallback) ? (fallback === 0 ? 0 : fallback) : 0;
  const n = optNum(v);
  return n !== null ? n : fb;
}

/** Prototype-safe own-property lookup (`Object.hasOwn`). */
export function ownGet(obj, key, fallback = undefined) {
  return obj && key != null && Object.hasOwn(obj, key) ? obj[key] : fallback;
}

/** Return a finite positive FX rate or a positive fallback (default 86). */
export function safePositiveFx(raw, fallback = 86) {
  const n = optNum(raw);
  if (n !== null && n > 0) return n;
  const fb = optNum(fallback);
  return fb !== null && fb > 0 ? fb : 86;
}

/** Return a finite Number or `fallback`, rejecting null/empty/boolean/object/NaN/Infinity. */
export function finiteOr(val, fallback) {
  const n = optNum(val);
  return n !== null ? n : fallback;
}

/** Clamp a numeric value into [lo, hi], preserving Infinity bounds and rejecting booleans. */
export function clamp(v, lo, hi) {
  if (v === Infinity) return hi;
  if (v === -Infinity) return lo;
  const n = optNum(v);
  if (n === null) return lo;
  return Math.max(lo, Math.min(hi, n));
}

/** Round a finite number to `dp` decimal places, normalizing `-0` to `0` and non-finite inputs to `fallback`. */
export function roundTo(v, dp = 2, fallback = 0) {
  const n = optNum(v);
  if (n === null) return fallback;
  const f = 10 ** dp;
  const r = Math.round(n * f) / f;
  return Object.is(r, -0) ? 0 : r;
}
