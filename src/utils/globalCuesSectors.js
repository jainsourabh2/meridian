// Sector transmission rules & Indian portfolio opening exposure for Global Cues.
// Pure ES module (zero external dependencies) shared across Node server and React client.

import { isUsHolding } from './format.js';
import { optNum } from './safePrimitives.js';

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const round = (v, dp = 2) => {
  if (!Number.isFinite(v)) return 0;
  const f = 10 ** dp;
  const r = Math.round(v * f) / f;
  return Object.is(r, -0) ? 0 : r;
};

export function classifySectorBias(score) {
  if (score >= 32) return { label: 'Strong Tailwind', tone: 'pos' };
  if (score >= 12) return { label: 'Mild Tailwind', tone: 'pos' };
  if (score > -12) return { label: 'Neutral', tone: 'neut' };
  if (score > -32) return { label: 'Mild Headwind', tone: 'neg' };
  return { label: 'Strong Headwind', tone: 'neg' };
}

export function buildSectorDefinitions(pctOf) {
  const wAvg = (pairs) => {
    let s = 0;
    let w = 0;
    for (const [sym, wt, pol = 1, scale = 1.8] of pairs) {
      const pct = pctOf(sym);
      if (pct == null) continue;
      s += clamp(Math.tanh((pct * pol) / scale) * 105, -100, 100) * wt;
      w += wt;
    }
    return w > 0 ? round(s / w, 1) : 0;
  };
  const cueTag = (sym, label) => {
    const p = pctOf(sym);
    return p == null ? null : `${label} ${p >= 0 ? '+' : ''}${p.toFixed(2)}%`;
  };

  return [
    {
      id: 'it',
      sector: 'IT Services & Tech',
      matchRe: /\bit\b|software|\btech|digital|telecom|internet|semiconductor/i,
      adrSyms: ['INFY', 'WIPRO', 'TCS', 'HCLTECH', 'TECHM'],
      score: wAvg([['NQ=F', 0.30, 1, 1.8], ['^IXIC', 0.22, 1, 1.8], ['INFY', 0.25, 1, 2.0], ['WIT', 0.13, 1, 2.0], ['INR=X', 0.10, 1, 0.7]]),
      drivers: [cueTag('NQ=F', 'Nasdaq Fut'), cueTag('INFY', 'INFY ADR'), cueTag('INR=X', 'USD/INR')].filter(Boolean),
      rationale: 'Tracks US Nasdaq/tech momentum, Infosys & Wipro NYSE ADRs, plus USD/INR export realizations.',
    },
    {
      id: 'banking',
      sector: 'Banking & Financials',
      matchRe: /bank|nbfc|financ|capital market|wealth|insur|broking/i,
      adrSyms: ['HDFCBANK', 'ICICIBANK', 'AXISBANK', 'KOTAKBANK', 'SBIN'],
      score: wAvg([['HDB', 0.30, 1, 1.8], ['IBN', 0.25, 1, 1.8], ['INDY', 0.20, 1, 1.5], ['^TNX', 0.15, -1, 3.5], ['DX-Y.NYB', 0.10, -1, 0.8]]),
      drivers: [cueTag('HDB', 'HDFC ADR'), cueTag('IBN', 'ICICI ADR'), cueTag('^TNX', 'US 10Y')].filter(Boolean),
      rationale: 'Driven by HDFC/ICICI ADR moves and FII flow sensitivity to US Treasury yields & DXY.',
    },
    {
      id: 'gold',
      sector: 'Gold ETFs & Jewellery',
      matchRe: /\b(?:gold|silver|bullion)\b|jewel/i,
      adrSyms: [],
      score: wAvg([['GC=F', 0.75, 1, 1.8], ['INR=X', 0.25, 1, 0.7]]),
      drivers: [cueTag('GC=F', 'Gold Fut'), cueTag('INR=X', 'USD/INR')].filter(Boolean),
      rationale: 'Domestic landed gold prices track COMEX Gold futures multiplied by USD/INR.',
    },
    {
      id: 'oil_users',
      sector: 'OMCs, Paints, Aviation & Tyres',
      matchRe: /paint|aviation|airline|tyre|chemical|logistics|refin|\bomc\b|consumer|fmcg/i,
      adrSyms: [],
      score: wAvg([['BZ=F', 0.72, -1, 2.6], ['INR=X', 0.28, -1, 0.7]]),
      drivers: [cueTag('BZ=F', 'Brent Crude'), cueTag('INR=X', 'USD/INR')].filter(Boolean),
      rationale: 'Direct margin beneficiaries when Brent crude oil falls and INR remains stable.',
    },
    {
      id: 'metals',
      sector: 'Metals & Mining',
      matchRe: /metal|mining|steel|alumin|copper|zinc|commodit/i,
      adrSyms: [],
      score: wAvg([['^HSI', 0.40, 1, 2.0], ['DX-Y.NYB', 0.35, -1, 0.8], ['^KS11', 0.25, 1, 1.6]]),
      drivers: [cueTag('^HSI', 'Hang Seng'), cueTag('DX-Y.NYB', 'DXY'), cueTag('^KS11', 'KOSPI')].filter(Boolean),
      rationale: 'Sensitive to China/Hong Kong demand proxy and inverse US Dollar Index moves.',
    },
    {
      id: 'pharma',
      sector: 'Pharma & Healthcare',
      matchRe: /pharma|health|hospital|diagnostic|biotech/i,
      adrSyms: [],
      score: wAvg([['^GSPC', 0.45, 1, 1.5], ['INR=X', 0.35, 1, 0.7], ['^VIX', 0.20, -1, 10.0]]),
      drivers: [cueTag('^GSPC', 'S&P 500'), cueTag('INR=X', 'USD/INR')].filter(Boolean),
      rationale: 'US generics exporters gain from firmer USD/INR and act as defensive ballast in choppy opens.',
    },
    {
      id: 'auto_infra',
      sector: 'Auto, Capital Goods & Infra',
      matchRe: /\bauto|infra|capital goods|defen[cs]e|engineer|rail|power|real estate|\brealty\b|cement|construc/i,
      adrSyms: [],
      score: wAvg([['ES=F', 0.35, 1, 1.5], ['BZ=F', 0.35, -1, 3.0], ['^N225', 0.30, 1, 1.8]]),
      drivers: [cueTag('ES=F', 'S&P Fut'), cueTag('BZ=F', 'Brent'), cueTag('^N225', 'Nikkei')].filter(Boolean),
      rationale: 'Domestic cyclicals respond to global risk-on sentiment and lower energy/fuel input costs.',
    },
    {
      id: 'upstream_energy',
      sector: 'Oil & Gas Exploration',
      matchRe: /\b(?:oil|gas)\b|energy|petroleum|upstream/i,
      adrSyms: [],
      score: wAvg([['BZ=F', 0.80, 1, 2.8], ['^FTSE', 0.20, 1, 1.5]]),
      drivers: [cueTag('BZ=F', 'Brent Crude'), cueTag('^FTSE', 'FTSE 100')].filter(Boolean),
      rationale: 'Upstream producers move directly with Brent crude realizations.',
    },
  ];
}

export function computePortfolioOpeningExposure(portfolioHoldings, sectorDefs, compositeScore) {
  const inHoldings = (Array.isArray(portfolioHoldings) ? portfolioHoldings : [])
    .filter((h) => h && !isUsHolding(h) && (optNum(h.cur) || 0) > 0);
  const totalInCur = inHoldings.reduce((a, h) => a + (optNum(h.cur) || 0), 0);
  const out = {
    indianHoldingsCount: inHoldings.length,
    tailwindWeightPct: 0,
    headwindWeightPct: 0,
    neutralWeightPct: 0,
    tailwindHoldings: [],
    headwindHoldings: [],
  };
  if (!inHoldings.length || totalInCur <= 0) return out;

  const scored = inHoldings.map((h) => {
    const secStr = String(h.sector || '').trim();
    const symNameHay = `${h.sym || ''} ${h.name || ''}`;
    let matched = sectorDefs.find((sd) => sd.adrSyms.includes(String(h.sym || '').toUpperCase()));
    if (!matched && secStr) matched = sectorDefs.find((sd) => sd.matchRe.test(secStr));
    if (!matched) matched = sectorDefs.find((sd) => sd.matchRe.test(symNameHay));
    const hScore = matched ? matched.score : round(compositeScore * 0.6, 1);
    const wt = round(((optNum(h.cur) || 0) / totalInCur) * 100, 2);
    const b = classifySectorBias(hScore);
    return {
      sym: h.sym,
      name: h.name || h.sym,
      sector: matched ? matched.sector : (h.sector || 'Broad Market'),
      wt,
      cur: optNum(h.cur) || 0,
      score: hScore,
      bias: b.label,
      tone: b.tone,
    };
  });

  for (const sh of scored) {
    if (sh.tone === 'pos') out.tailwindWeightPct += sh.wt;
    else if (sh.tone === 'neg') out.headwindWeightPct += sh.wt;
    else out.neutralWeightPct += sh.wt;
  }
  out.tailwindWeightPct = clamp(round(out.tailwindWeightPct, 1), 0, 100);
  out.headwindWeightPct = clamp(round(out.headwindWeightPct, 1), 0, round(100 - out.tailwindWeightPct, 1));
  out.neutralWeightPct = round(Math.max(0, 100 - out.tailwindWeightPct - out.headwindWeightPct), 1);
  out.tailwindHoldings = scored.filter((x) => x.tone === 'pos').sort((a, b) => b.wt * b.score - a.wt * a.score).slice(0, 6);
  out.headwindHoldings = scored.filter((x) => x.tone === 'neg').sort((a, b) => a.wt * a.score - b.wt * b.score).slice(0, 6);
  return out;
}
