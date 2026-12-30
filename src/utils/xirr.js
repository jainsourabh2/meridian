import { isUsHolding } from './format.js';
import { comparableFundNum } from './indicatorFundamentals.js';
import { safePositiveFx } from './safePrimitives.js';
import { parseDateOrIsoMs } from './planningMath.js';
import { optNum } from './safePrimitives.js';

function evalNpv(parsed, yrs, r) {
  const base = 1 + r;
  if (base <= 1e-6) return { npv: NaN, dnpv: NaN };
  let npv = 0;
  let dnpv = 0;
  for (let i = 0; i < parsed.length; i++) {
    const denom = Math.pow(base, yrs[i]);
    npv += parsed[i].a / denom;
    dnpv -= (yrs[i] * parsed[i].a) / (denom * base);
  }
  return { npv, dnpv };
}

export function computeXirr(flows, guess = 0.12) {
  if (!Array.isArray(flows) || flows.length < 2) return null;
  const parsed = flows
    .filter((f) => f && typeof f.date === 'string')
    .map((f) => ({ t: parseDateOrIsoMs(f.date), a: optNum(f.amount) }))
    .filter((f) => Number.isFinite(f.t) && f.a != null && f.a !== 0)
    .sort((a, b) => a.t - b.t);
  if (parsed.length < 2) return null;
  if (!parsed.some((f) => f.a > 0) || !parsed.some((f) => f.a < 0)) return null;

  const t0 = parsed[0].t;
  const yrs = parsed.map((f) => (f.t - t0) / (365 * 86400000));
  if (yrs[yrs.length - 1] < 0.002) return null;

  const scale = parsed.reduce((acc, f) => acc + Math.abs(f.a), 0);
  const tol = Math.max(1e-4, scale * 1e-7);

  // Fast Newton-Raphson pass
  let r = Number.isFinite(guess) && guess > -0.95 && guess < 10 ? guess : 0.12;
  for (let iter = 0; iter < 80; iter++) {
    const { npv, dnpv } = evalNpv(parsed, yrs, r);
    if (!Number.isFinite(npv)) break;
    if (Math.abs(npv) <= tol) return Number((r * 100).toFixed(2)) || 0;
    if (!Number.isFinite(dnpv) || Math.abs(dnpv) < 1e-12) break;
    const next = r - npv / dnpv;
    if (!Number.isFinite(next) || next <= -0.99 || next > 20) break;
    r = next;
  }

  // Robust bisection fallback for steep losses or sharp multi-cashflow curves
  let lo = -0.99;
  let hi = 20;
  let fLo = evalNpv(parsed, yrs, lo).npv;
  const fHi = evalNpv(parsed, yrs, hi).npv;
  if (!Number.isFinite(fLo) || !Number.isFinite(fHi) || fLo * fHi > 0) return null;
  for (let iter = 0; iter < 100; iter++) {
    const mid = (lo + hi) / 2;
    const fMid = evalNpv(parsed, yrs, mid).npv;
    if (!Number.isFinite(fMid)) return null;
    if (Math.abs(fMid) <= tol || (hi - lo) < 1e-8) return Number((mid * 100).toFixed(2)) || 0;
    if (fLo * fMid <= 0) hi = mid;
    else { lo = mid; fLo = fMid; }
  }
  return null;
}

export function parseMcapCr(raw, market = 'IN', fxRate = 86) {
  if (typeof raw !== 'number' && typeof raw !== 'string') return null;
  if (typeof raw === 'number' && !Number.isFinite(raw)) return null;
  const s = String(raw).replace(/,/g, '').replace(/−/g, '-').replace(/–/g, '-').trim();
  if (!s || /^[₹$\s]*-/.test(s) || /^\d{4}[-/]\d{2}[-/]\d{2}(?:[T\s]|$)/.test(s) || /\b(?:tba|pending|nil|none|nan|inf)\b|n\/a/i.test(s)) return null;
  const m = s.match(/^(?:rs\.?|inr|usd|₹|\$|~|≈|\s)*(\d+(?:\.\d+)?)(?:\s*(L\s*Cr(?:ores?)?|Lakhs?\s*Cr(?:ores?)?|Lakhs?|Cr(?:ores?)?|T(?:rillion)?|B(?:n|illion)?|M(?:n|illion)?)\b)?/i);
  if (!m) return null;
  const n = Number(m[1]);
  if (!Number.isFinite(n) || n <= 0) return null;
  const u = (m[2] || '').toLowerCase().replace(/\s+/g, '');
  if (/^(?:l|lakhs?)cr(?:ores?)?$/.test(u)) return n * 100000;
  if (u === 'lakh' || u === 'lakhs') return n / 100;
  if (u === 'cr' || u === 'crore' || u === 'crores') return n;
  if (u.startsWith('t') || u.startsWith('b') || u.startsWith('m') || market === 'US') {
    const usdB = u.startsWith('t') ? n * 1000 : u.startsWith('b') ? n : u.startsWith('m') ? n / 1000 : n;
    return usdB * safePositiveFx(fxRate, 86) * 100; // exact USD Bn -> INR Cr at live FX
  }
  return n;
}

export function classifyCapAndStyle(h, fxRate = 86) {
  const us = isUsHolding(h);
  const cr = parseMcapCr(h?.fundamentals?.mcap, us ? 'US' : 'IN', fxRate);
  let cap = 'Mid';
  if (cr == null) cap = us ? 'Large' : 'Mid';
  else if (cr >= 20000) cap = 'Large';
  else if (cr >= 5000) cap = 'Mid';
  else cap = 'Small';

  const pe = comparableFundNum(h?.fundamentals, 'pe');
  let style = 'Blend';
  if (pe != null && Number.isFinite(pe) && pe > 0) {
    if (pe <= 20) style = 'Value';
    else if (pe >= 40) style = 'Growth';
  }
  return { cap, style, cr };
}
