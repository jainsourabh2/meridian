import React from 'react';
import {
  dayMoveInfo,
  fmtPct,
  fmtPrice,
  fmtUsd,
  isUsHolding as isUs,
  parseMetricNum,
  resolveUsPositionUsd,
  resolveUsdPrice,
  signalClass,
} from '../utils/format';
import { optNum } from '../utils/safePrimitives';
import { SECTOR_FAMILY, getRelatedSectorName, getSectorPeers } from '../utils/sectorHelpers';

export { SECTOR_FAMILY, getRelatedSectorName, getSectorPeers };

export const rowKeyOf = (r) => {
  const us = isUs(r);
  const sym = String(r?.sym || '').trim().toUpperCase();
  return `${us ? 'US' : 'IN'}:${us ? sym.replace(/\.US$/i, '') : sym}`;
};

export function medianOf(nums) {
  const clean = nums.filter((n) => n !== null && Number.isFinite(n)).sort((a, b) => a - b);
  if (!clean.length) return null;
  const mid = Math.floor(clean.length / 2);
  return clean.length % 2 ? clean[mid] : (clean[mid - 1] + clean[mid]) / 2;
}

export function bestSymSet(rows, getter, mode) {
  if (!mode || rows.length < 2) return new Set();
  const valid = rows
    .map((r) => ({ key: rowKeyOf(r), v: parseMetricNum(getter(r)) }))
    .filter(({ v }) => v !== null && (mode === 'low_pos' ? v > 0 : mode === 'low_nonneg' ? v >= 0 : true));
  if (valid.length < 2) return new Set();
  const target = mode === 'high' ? Math.max(...valid.map((x) => x.v)) : Math.min(...valid.map((x) => x.v));
  return new Set(valid.filter((x) => x.v === target).map((x) => x.key));
}

export function fmtMed(v, suffix = '', digits = 1, plus = false) {
  if (v === null || !Number.isFinite(v)) return '-';
  const sign = plus && v > 0 ? '+' : '';
  return `${sign}${v.toFixed(digits)}${suffix}`;
}

export function parseMcapCr(s, safeFx = 86) {
  const direct = optNum(s?.mcapCr);
  if (direct != null && direct > 0) return direct;
  const raw = s?.fundamentals?.mcap;
  if (typeof raw !== 'string') return optNum(raw);
  const m = raw.trim().match(/^([₹$])?\s*([\d,]+(?:\.\d+)?)\s*(L\s*Cr|Cr|T|B|M|K)?\b/i);
  if (!m) return parseMetricNum(raw);
  const val = Number(m[2].replace(/,/g, ''));
  if (!Number.isFinite(val)) return null;
  const ccy = m[1] || '';
  const unit = (m[3] || '').replace(/\s+/g, '').toLowerCase();
  if (unit === 'lcr') return val * 1e5;
  if (unit === 'cr') return val;
  if (unit === 't') return ccy === '₹' ? val * 1e5 : val * safeFx * 1e5;
  if (unit === 'b') return ccy === '₹' ? val * 100 : val * safeFx * 100;
  if (unit === 'm') return ccy === '₹' ? val * 0.1 : val * safeFx * 0.1;
  if (unit === 'k') return ccy === '₹' ? val * 0.0001 : val * safeFx * 0.0001;
  return ccy === '$' ? (val * safeFx) / 1e7 : val;
}

export function buildSectorPeerColumns(view, usCurrency, safeFx, techMax = 40) {
  const fp = (st, v) => {
    const n = optNum(v);
    if (n == null) return '-';
    return isUs(st) && usCurrency === 'USD' ? fmtUsd(n / safeFx) : fmtPrice(n);
  };
  const fmtLtp = (st) => {
    const ltp = optNum(st?.ltp);
    if (ltp == null) return '-';
    return isUs(st) && usCurrency === 'USD' ? fmtUsd(resolveUsdPrice(st.ltpUsd, ltp, safeFx)) : fmtPrice(ltp);
  };
  const ltpCol = {
    key: 'ltp',
    label: 'LTP / Day',
    get: (s) => s.dayPct,
    render: (s) => {
      const dm = dayMoveInfo(s, isUs(s) && usCurrency === 'USD', safeFx);
      return (
        <div>
          <div><strong>{fmtLtp(s)}</strong></div>
          {dm && <div className={dm.cls} style={{ fontSize: '0.68rem', whiteSpace: 'nowrap' }}>{dm.pctText}</div>}
        </div>
      );
    },
  };

  const fmtRetCell = (raw) => {
    const n = optNum(raw);
    return n != null ? <span className={n >= 0 ? 'pos' : 'neg'}>{fmtPct(n)}</span> : '-';
  };
  const fmtRoundInt = (raw) => {
    const n = optNum(raw);
    return n != null ? Math.round(n) : '-';
  };
  const scaledMacd = (st) => {
    const n = optNum(st?.tech?.macdHist);
    if (n == null) return null;
    const val = isUs(st) && usCurrency === 'USD' ? n / safeFx : n;
    return Number(val.toFixed(2));
  };
  const fmtMacdCell = (st) => {
    const n = scaledMacd(st);
    return n != null ? <span className={n >= 0 ? 'pos' : 'neg'}>{n >= 0 ? `+${n.toFixed(2)}` : n.toFixed(2)}</span> : '-';
  };

  if (view === 'fundamentals') {
    return [
      { key: 'score', label: 'Signal / Score', tip: 'signal', best: 'high', get: (s) => s.score, render: (s) => (
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 2 }}>
          {s.signal && <span className={`sig-pill ${signalClass(s.signal)}`}>{s.signal}</span>}
          <span className="muted" style={{ fontSize: '0.68rem' }}>{s.score ?? '-'}/100 (F {s.fundScore ?? '-'})</span>
        </div>
      ) },
      { key: 'mcap', label: 'M.Cap', get: (s) => parseMcapCr(s, safeFx), render: (s) => s.fundamentals?.mcap || '-' },
      { key: 'pe', label: 'P/E', tip: 'pe', best: 'low_pos', get: (s) => s.fundamentals?.pe, medFmt: (v) => fmtMed(v, 'x', 1) },
      { key: 'pb', label: 'P/B', tip: 'pb', best: 'low_pos', get: (s) => s.fundamentals?.pb, medFmt: (v) => fmtMed(v, 'x', 1) },
      { key: 'roe', label: 'ROE', tip: 'roe', best: 'high', get: (s) => s.fundamentals?.roe, medFmt: (v) => fmtMed(v, '%', 1) },
      { key: 'roce', label: 'ROCE', tip: 'roce', best: 'high', get: (s) => s.fundamentals?.roce, medFmt: (v) => fmtMed(v, '%', 1) },
      { key: 'de', label: 'D/E', tip: 'de', best: 'low_nonneg', get: (s) => s.fundamentals?.de, medFmt: (v) => fmtMed(v, '', 2) },
      { key: 'divYield', label: 'Div %', tip: 'divYield', best: 'high', get: (s) => s.fundamentals?.divYield, medFmt: (v) => fmtMed(v, '%', 2) },
      { key: 'opm', label: 'OPM', tip: 'opm', best: 'high', get: (s) => s.fundamentals?.opm, medFmt: (v) => fmtMed(v, '%', 1) },
      { key: 'promoter', label: 'Promoter', tip: 'promoter', best: 'high', get: (s) => s.fundamentals?.promoter, medFmt: (v) => fmtMed(v, '%', 1) },
      { key: 'revGrowth', label: 'Rev Gr', tip: 'revGrowth', best: 'high', get: (s) => s.fundamentals?.revGrowth, medFmt: (v) => fmtMed(v, '%', 1) },
      { key: 'patGrowth', label: 'PAT Gr', tip: 'patGrowth', best: 'high', get: (s) => s.fundamentals?.patGrowth, medFmt: (v) => fmtMed(v, '%', 1) },
    ];
  }
  if (view === 'technicals') {
    return [
      ltpCol,
      { key: 'techScore', label: 'T-Score', best: 'high', get: (s) => s.techScore, render: (s) => s.techScore != null ? `${s.techScore}/${s.techMax ?? techMax}` : '-', medFmt: (v) => fmtMed(v, `/${techMax}`, 0) },
      { key: 'trend', label: 'Trend', align: 'l', get: (s) => s.tech?.trend || '', render: (s) => s.tech?.trend || '-' },
      { key: 'rsi', label: 'RSI', tip: 'rsi', get: (s) => s.tech?.rsi, render: (s) => fmtRoundInt(s.tech?.rsi), medFmt: (v) => fmtMed(v, '', 0) },
      { key: 'stDir', label: 'SuperTrend', tip: 'supertrend', align: 'l', get: (s) => s.tech?.stDir || '', render: (s) => s.tech?.stDir ? <span className={s.tech.stDir === 'Bullish' ? 'pos' : s.tech.stDir === 'Bearish' ? 'neg' : ''}>{s.tech.stDir}</span> : '-' },
      { key: 'macdHist', label: 'MACD', tip: 'macd', get: (s) => scaledMacd(s), render: (s) => fmtMacdCell(s), medFmt: (v) => fmtMed(v, '', 2, true) },
      { key: 'adx', label: 'ADX', tip: 'adx', get: (s) => s.tech?.adx, render: (s) => fmtRoundInt(s.tech?.adx), medFmt: (v) => fmtMed(v, '', 0) },
      { key: 'ret1M', label: '1M', best: 'high', get: (s) => s.tech?.ret1M, render: (s) => fmtRetCell(s.tech?.ret1M), medFmt: (v) => fmtMed(v, '%', 1, true) },
      { key: 'ret3M', label: '3M', best: 'high', get: (s) => s.tech?.ret3M, render: (s) => fmtRetCell(s.tech?.ret3M), medFmt: (v) => fmtMed(v, '%', 1, true) },
      { key: 'ret6M', label: '6M', best: 'high', get: (s) => s.tech?.ret6M, render: (s) => fmtRetCell(s.tech?.ret6M), medFmt: (v) => fmtMed(v, '%', 1, true) },
      { key: 'ret1Y', label: '1Y', best: 'high', get: (s) => s.tech?.ret1Y, render: (s) => fmtRetCell(s.tech?.ret1Y), medFmt: (v) => fmtMed(v, '%', 1, true) },
      { key: 'sr', label: 'S1 / R1', tip: 'support', get: (s) => s.tech?.s1, render: (s) => s.tech?.s1 != null ? <span style={{ whiteSpace: 'nowrap' }}>{fp(s, s.tech.s1)} / {fp(s, s.tech.r1)}</span> : '-' },
      { key: 'sl', label: 'Stop-loss', tip: 'sl', get: (s) => s.tech?.sl, render: (s) => s.tech?.sl != null ? <span className="neg">{fp(s, s.tech.sl)}</span> : '-' },
    ];
  }
  return [
    ltpCol,
    { key: 'score', label: 'Signal / Score', tip: 'signal', best: 'high', get: (s) => s.score, render: (s) => (
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 2 }}>
        {s.signal && <span className={`sig-pill ${signalClass(s.signal)}`}>{s.signal}</span>}
        <span className="muted" style={{ fontSize: '0.68rem' }}>{s.score ?? '-'}/100</span>
      </div>
    ), medFmt: (v) => fmtMed(v, '/100', 0) },
    { key: 'pe', label: 'P/E', tip: 'pe', best: 'low_pos', get: (s) => s.fundamentals?.pe, medFmt: (v) => fmtMed(v, 'x', 1) },
    { key: 'pb', label: 'P/B', tip: 'pb', best: 'low_pos', get: (s) => s.fundamentals?.pb, medFmt: (v) => fmtMed(v, 'x', 1) },
    { key: 'roe', label: 'ROE', tip: 'roe', best: 'high', get: (s) => s.fundamentals?.roe, medFmt: (v) => fmtMed(v, '%', 1) },
    { key: 'roce', label: 'ROCE', tip: 'roce', best: 'high', get: (s) => s.fundamentals?.roce, medFmt: (v) => fmtMed(v, '%', 1) },
    { key: 'de', label: 'D/E', tip: 'de', best: 'low_nonneg', get: (s) => s.fundamentals?.de, medFmt: (v) => fmtMed(v, '', 2) },
    { key: 'rsi', label: 'RSI', tip: 'rsi', get: (s) => s.tech?.rsi, render: (s) => fmtRoundInt(s.tech?.rsi), medFmt: (v) => fmtMed(v, '', 0) },
    { key: 'trend', label: 'Trend', align: 'l', get: (s) => s.tech?.trend || '', render: (s) => s.tech?.trend || '-' },
    { key: 'stDir', label: 'SuperTrend', tip: 'supertrend', align: 'l', get: (s) => s.tech?.stDir || '', render: (s) => s.tech?.stDir ? <span className={s.tech.stDir === 'Bullish' ? 'pos' : s.tech.stDir === 'Bearish' ? 'neg' : ''}>{s.tech.stDir}</span> : '-' },
    { key: 'ret1Y', label: '1Y', best: 'high', get: (s) => s.tech?.ret1Y, render: (s) => fmtRetCell(s.tech?.ret1Y), medFmt: (v) => fmtMed(v, '%', 1, true) },
    { key: 'pnlPct', label: 'P&L %', best: 'high', get: (s) => (s.isWatchlist ? null : (isUs(s) && usCurrency === 'USD' ? resolveUsPositionUsd(s, safeFx).pnlPctUsd : s.pnlPct)), render: (s) => {
      if (s.isWatchlist) return <span className="muted">Watchlist</span>;
      const p = optNum(isUs(s) && usCurrency === 'USD' ? resolveUsPositionUsd(s, safeFx).pnlPctUsd : s.pnlPct);
      return <span className={p == null ? 'muted' : p >= 0 ? 'pos' : 'neg'}>{fmtPct(p)}</span>;
    }, medFmt: (v) => fmtMed(v, '%', 1, true) },
  ];
}
