/**
 * Shared formatting and tone helpers for Option Chain UI components.
 */
import { fmtDateTime } from './format';
import { optNum } from './safePrimitives';

export function fmtOc2(v, signed = false) {
  const n = optNum(v);
  if (n == null) return '—';
  const sign = n < 0 ? '−' : (signed && n > 0 ? '+' : '');
  return `${sign}${Math.abs(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function fmtOcPct2(v, signed = false) {
  const n = optNum(v);
  if (n == null) return '—';
  const sign = n < 0 ? '−' : (signed && n > 0 ? '+' : '');
  return `${sign}${Math.abs(n).toFixed(2)}%`;
}

export function fmtOcStrike(v) {
  const n = optNum(v);
  if (n == null) return '—';
  return Math.round(n).toLocaleString('en-IN');
}

export function fmtOcOi(v, signed = false) {
  const n = optNum(v);
  if (n == null) return '—';
  const abs = Math.abs(n);
  const sign = n < 0 ? '−' : (signed && n > 0 ? '+' : '');
  if (abs >= 1e7) return `${sign}${(abs / 1e7).toFixed(2)} Cr`;
  if (abs >= 1e5) return `${sign}${(abs / 1e5).toFixed(2)} L`;
  if (abs >= 1e3) return `${sign}${(abs / 1e3).toFixed(1)} K`;
  return `${sign}${Math.round(abs)}`;
}

export function fmtOcCr(v, signed = true) {
  const n = optNum(v);
  if (n == null) return '—';
  const sign = n < 0 ? '−' : (signed && n > 0 ? '+' : '');
  const abs = Math.abs(n);
  const digits = abs >= 100 ? 0 : 1;
  return `${sign}₹${abs.toLocaleString('en-IN', { minimumFractionDigits: digits, maximumFractionDigits: digits })} Cr`;
}

export function fmtOcGreek(v, digits = 2) {
  const n = optNum(v);
  if (n == null) return '—';
  return n.toFixed(digits);
}

export function fmtOcTimeSec(iso) {
  if (!iso) return '—';
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleTimeString('en-IN', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true,
    });
  } catch {
    return fmtDateTime(iso);
  }
}

export function ocToneCls(tone) {
  if (tone === 'profit') return 'oc-tone-profit';
  if (tone === 'loss') return 'oc-tone-loss';
  if (tone === 'accent') return 'oc-tone-accent';
  if (tone === 'warn') return 'oc-tone-warn';
  return 'oc-tone-muted';
}
