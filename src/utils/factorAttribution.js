// Five-Factor Style Exposure & Brinson Performance Attribution Engine.
// Zero external dependencies — shared across browser and Node evals.

import { isUsHolding, parseMetricNum } from './format.js';
import { isLenderFinancial, readTypedMetric } from './indicatorFundamentals.js';
import { clamp, finiteOr, round1, round2, safePositiveFx } from './planningMath.js';

export function scoreStockFactors(st, fxRate = 86) {
  const safeFx = safePositiveFx(fxRate, 86);
  const f = st?.fundamentals || {};
  const t = st?.tech || {};
  const peM = readTypedMetric(f, 'pe');
  const pbM = readTypedMetric(f, 'pb');
  const pe = peM.status === 'ok' ? peM.val : null;
  const pb = pbM.status === 'ok' ? pbM.val : null;
  const divY = readTypedMetric(f, 'divYield').val;
  const roeM = readTypedMetric(f, 'roe');
  const roceM = readTypedMetric(f, 'roce');
  const deM = readTypedMetric(f, 'de');
  const roe = roeM.val;
  const roce = roceM.val;
  const opm = readTypedMetric(f, 'opm').val;
  const de = deM.val;
  const ret1Y = finiteOr(t.ret1Y, NaN);
  const rsi = finiteOr(t.rsi, NaN);
  const hv20 = finiteOr(t.hv20, NaN);
  const atrPct = finiteOr(t.atrPct, NaN);
  const fromHi = finiteOr(t.fromHi, NaN);
  const ltp = finiteOr(st?.ltp, 0);
  const s50 = finiteOr(t.s50, 0);
  const s200 = finiteOr(t.s200, 0);

  const valParts = [];
  if (pe != null && pe > 0) valParts.push(clamp(100 - ((pe - 8) / 42) * 85, 10, 100));
  if (pb != null && pb > 0) valParts.push(clamp(100 - ((pb - 1) / 9) * 85, 10, 100));
  if (divY != null && divY >= 0) valParts.push(clamp(25 + divY * 18, 25, 95));
  const value = valParts.length ? valParts.reduce((a, b) => a + b, 0) / valParts.length : 50;

  const isFin = isLenderFinancial(st);
  const negNwText = deM.status === 'negative' || pbM.status === 'negative';
  const qualParts = [];
  if (roe != null) qualParts.push(clamp(20 + roe * 2.8, 5, 100));
  else if (roeM.status === 'negative' || /neg/i.test(String(f.roe || ''))) qualParts.push(10);
  if (!isFin && roce != null && roceM.status !== 'bank' && !String(f.roce || '').includes('*')) qualParts.push(clamp(20 + roce * 2.5, 5, 100));
  if (!isFin && opm != null) qualParts.push(clamp(20 + opm * 2.2, 5, 100));
  if (isFin) {
    qualParts.push(65);
  } else if (negNwText) {
    qualParts.push(10);
  } else if (de != null && de >= 0) {
    qualParts.push(clamp(95 - de * 38, 10, 95));
  } else if (de != null && de < 0) {
    qualParts.push(10);
  }
  const quality = qualParts.length ? qualParts.reduce((a, b) => a + b, 0) / qualParts.length : 50;

  const momParts = [];
  if (Number.isFinite(ret1Y)) momParts.push(clamp(50 + ret1Y * 0.9, 5, 100));
  if (ltp > 0 && s200 > 0) momParts.push(ltp >= s200 ? 78 : 28);
  if (ltp > 0 && s50 > 0) momParts.push(ltp >= s50 ? 75 : 32);
  if (Number.isFinite(rsi)) momParts.push(clamp(rsi, 10, 95));
  if (t.stDir === 'Bullish') momParts.push(82);
  else if (t.stDir === 'Bearish') momParts.push(24);
  const momentum = momParts.length ? momParts.reduce((a, b) => a + b, 0) / momParts.length : 50;

  const lvParts = [];
  if (Number.isFinite(hv20) && hv20 > 0) lvParts.push(clamp(105 - hv20 * 1.4, 10, 96));
  if (Number.isFinite(atrPct) && atrPct > 0) lvParts.push(clamp(100 - atrPct * 14, 10, 95));
  if (Number.isFinite(fromHi)) lvParts.push(clamp(95 + fromHi * 1.6, 15, 95));
  const lowVol = lvParts.length ? lvParts.reduce((a, b) => a + b, 0) / lvParts.length : 50;

  let mcapInrCr = finiteOr(st?.mcapCr, 0);
  if (!(mcapInrCr > 0) && finiteOr(st?.mcapUsd, 0) > 0) {
    mcapInrCr = (Number(st.mcapUsd) * safeFx) / 1e7;
  }
  if (!(mcapInrCr > 0) && f.mcap) {
    const rawM = String(f.mcap).replace(/,/g, '').trim();
    if (!/^[₹$\s]*-/.test(rawM) && !/^\d{4}[-/]\d{2}[-/]\d{2}(?:[T\s]|$)/.test(rawM)) {
      const m = rawM.match(/^(?:rs\.?|inr|usd|₹|\$|~|≈|\s)*(\d+(?:\.\d+)?)\s*(L\s*Cr(?:ores?)?|Lakhs?\s*Cr(?:ores?)?|Lakhs?|Cr(?:ores?)?|T(?:rillion)?|B(?:n|illion)?|M(?:n|illion)?)\b/i);
      if (m) {
        const n = Number(m[1]);
        const u = m[2].toLowerCase().replace(/\s+/g, '');
        if (Number.isFinite(n) && n > 0) {
          if (/^(?:l|lakhs?)cr(?:ores?)?$/.test(u)) mcapInrCr = n * 1e5;
          else if (u === 'lakh' || u === 'lakhs') mcapInrCr = n / 100;
          else if (u === 'cr' || u === 'crore' || u === 'crores') mcapInrCr = n;
          else if (u.startsWith('t')) mcapInrCr = (n * 1e12 * safeFx) / 1e7;
          else if (u.startsWith('b')) mcapInrCr = (n * 1e9 * safeFx) / 1e7;
          else if (u.startsWith('m')) mcapInrCr = (n * 1e6 * safeFx) / 1e7;
        }
      }
    }
  }
  let size = 50;
  if (mcapInrCr > 0) {
    size = clamp((Math.log10(mcapInrCr) - 2.3) * 23, 12, 98);
  } else if (st?.inNifty50 || st?.inNasdaq100) {
    size = 88;
  } else if (st?.inNifty100 || st?.inSp500) {
    size = 76;
  }

  return {
    value: round1(value),
    quality: round1(quality),
    momentum: round1(momentum),
    lowVol: round1(lowVol),
    size: round1(size),
  };
}

export function computeFiveFactorProfile(holdings = [], benchmarkStocks = [], fxRate = 86) {
  const safeFx = safePositiveFx(fxRate, 86);
  const list = (Array.isArray(holdings) ? holdings : []).filter((h) => h && finiteOr(h.cur, 0) > 0);
  const totalCur = list.reduce((a, h) => a + finiteOr(h.cur, 0), 0);
  const keys = ['value', 'quality', 'momentum', 'lowVol', 'size'];
  const labels = {
    value: 'Value',
    quality: 'Quality',
    momentum: 'Momentum',
    lowVol: 'Low Volatility',
    size: 'Large-Cap Size',
  };

  const agg = { value: 0, quality: 0, momentum: 0, lowVol: 0, size: 0 };
  const perStock = list.map((h) => {
    const exactW = totalCur > 0 ? finiteOr(h.cur, 0) / totalCur : 0;
    const factors = scoreStockFactors(h, safeFx);
    for (const k of keys) agg[k] += factors[k] * exactW;
    return {
      sym: h.sym,
      sector: h.sector || 'Other',
      wt: round2(exactW * 100),
      factors,
    };
  });

  const benchList = Array.isArray(benchmarkStocks) ? benchmarkStocks.filter(Boolean) : [];
  const benchAgg = { value: 52, quality: 58, momentum: 54, lowVol: 55, size: 78 };
  if (benchList.length >= 10) {
    const bSums = { value: 0, quality: 0, momentum: 0, lowVol: 0, size: 0 };
    for (const st of benchList) {
      const sf = scoreStockFactors(st, safeFx);
      for (const k of keys) bSums[k] += sf[k];
    }
    for (const k of keys) benchAgg[k] = round1(bSums[k] / benchList.length);
  }

  const factors = keys.map((k) => {
    const portScore = list.length ? round1(agg[k]) : 0;
    const benchScore = benchAgg[k];
    const tilt = round1(portScore - benchScore);
    const leaders = [...perStock]
      .sort((a, b) => b.factors[k] - a.factors[k])
      .slice(0, 3)
      .map((x) => `${x.sym} (${Math.round(x.factors[k])})`);
    return {
      key: k,
      label: labels[k],
      portfolio: portScore,
      benchmark: benchScore,
      tilt,
      leaders,
    };
  });

  const dominant = [...factors].sort((a, b) => b.portfolio - a.portfolio)[0] || null;
  const weakest = [...factors].sort((a, b) => a.portfolio - b.portfolio)[0] || null;

  return { factors, perStock, dominant, weakest };
}

export function canonicalBrinsonSector(raw) {
  if (typeof raw !== 'string') return 'Other';
  const s = raw.trim();
  if (!s || /^(?:[+-]?(?:nan|infinity)|null|undefined)$/i.test(s)) return 'Other';
  const low = s.toLowerCase();
  if (/bank|nbfc|financial|capital markets|wealth|insurance|finserv/.test(low)) return 'Financials';
  if (/^it$|^us technology$|information technology|it services|it,\s*cloud|\bit\s*&|software|semiconductor|\btechnology\b/.test(low)) return 'Information Technology';
  if (/pharma|health|hospital|diagnostic|biotech/.test(low)) return 'Healthcare';
  if (/\bauto(?:mobile|motive|s)?\b|auto ancillar|\bmobility\b/.test(low)) return 'Automobiles & Auto';
  if (/\boil\b|\bgas\b|\benergy\b|consumable fuels|petroleum/.test(low)) return 'Energy & Oil/Gas';
  if (/real estate|\brealty\b/.test(low)) return 'Real Estate';
  if (/\bpower\b|renewable|utilit/.test(low)) return 'Power & Utilities';
  if (/telecom|communication|\bmedia\b|entertainment/.test(low)) return 'Telecom & Media';
  if (/\bmetal|\bmining\b|\bcoal\b|chemical|material|cement/.test(low)) return 'Materials & Metals';
  if (/capital goods|industrial|defence|defense|aerospace|\binfra\b|\bports\b|railway|\bconstruction\b/.test(low)) return 'Industrials & Infra';
  if (/consumer|fmcg|retail|textile|fast moving/.test(low)) return 'Consumer & Retail';
  return s;
}

export function computeBrinsonAttribution(holdings = [], benchmarkStocks = [], fxMovePct = 3.0) {
  const list = (Array.isArray(holdings) ? holdings : []).filter((h) => h && finiteOr(h.cur, 0) > 0);
  const totalCur = list.reduce((a, h) => a + finiteOr(h.cur, 0), 0);
  if (!list.length || !(totalCur > 0)) {
    return { portfolioRetPct: 0, benchmarkRetPct: 0, activeRetPct: 0, allocationEffect: 0, selectionEffect: 0, interactionEffect: 0, fxEffect: 0, usWeightPct: 0, sectors: [] };
  }

  const bench = (Array.isArray(benchmarkStocks) ? benchmarkStocks : []).filter((s) => s && Number.isFinite(finiteOr(s.tech?.ret1Y, NaN)));
  const portBySec = new Map();
  let usWt = 0;

  for (const h of list) {
    const sec = canonicalBrinsonSector(h.sector);
    const cur = finiteOr(h.cur, 0);
    const w = cur / totalCur;
    if (isUsHolding(h)) usWt += w;
    const ret = finiteOr(h.tech?.ret1Y, finiteOr(h.pnlPct, 0));
    const e = portBySec.get(sec) || { cur: 0, wRetSum: 0, count: 0 };
    e.cur += cur;
    e.wRetSum += w * ret;
    e.count += 1;
    portBySec.set(sec, e);
  }

  const benchBySec = new Map();
  let benchRetSum = 0;
  let benchN = 0;
  for (const s of bench) {
    const sec = canonicalBrinsonSector(s.sector);
    const r = Number(s.tech.ret1Y);
    const e = benchBySec.get(sec) || { n: 0, retSum: 0 };
    e.n += 1;
    e.retSum += r;
    benchBySec.set(sec, e);
    benchRetSum += r;
    benchN += 1;
  }

  const benchTotalRet = benchN > 0 ? benchRetSum / benchN : 12.0;
  const allSectors = new Set([...portBySec.keys(), ...benchBySec.keys()]);
  const rows = [];
  let totAlloc = 0;
  let totSelect = 0;
  let totInteract = 0;
  let portTotalRet = 0;

  for (const sec of allSectors) {
    const pe = portBySec.get(sec);
    const be = benchBySec.get(sec);
    const wp = pe ? pe.cur / totalCur : 0;
    // Preserve Brinson identity sum(wb) === 1: sectors absent from benchmark have wb = 0
    const wb = benchN > 0 ? (be ? be.n / benchN : 0) : (1 / Math.max(1, allSectors.size));
    const rb = be && be.n > 0 ? be.retSum / be.n : benchTotalRet;
    const rp = pe && wp > 0 ? pe.wRetSum / wp : rb;
    if (wp > 0) portTotalRet += wp * rp;

    const alloc = (wp - wb) * (rb - benchTotalRet);
    const select = wb * (rp - rb);
    const interact = (wp - wb) * (rp - rb);
    totAlloc += alloc;
    totSelect += select;
    totInteract += interact;
    if (wp > 0.001 || wb > 0.03) {
      rows.push({
        sector: sec,
        portWt: round1(wp * 100),
        benchWt: round1(wb * 100),
        portRet: round1(rp),
        benchRet: round1(rb),
        allocation: round2(alloc),
        selection: round2(select),
        interaction: round2(interact),
        totalEffect: round2(alloc + select + interact),
      });
    }
  }

  rows.sort((a, b) => Math.abs(b.totalEffect) - Math.abs(a.totalEffect));
  const safeFxMove = finiteOr(fxMovePct, 0);
  const fxEffect = round2(usWt * safeFxMove);

  return {
    portfolioRetPct: round1(portTotalRet),
    benchmarkRetPct: round1(benchTotalRet),
    activeRetPct: round1(portTotalRet - benchTotalRet),
    allocationEffect: round2(totAlloc),
    selectionEffect: round2(totSelect),
    interactionEffect: round2(totInteract),
    fxEffect,
    usWeightPct: round1(usWt * 100),
    sectors: rows.slice(0, 15),
  };
}
