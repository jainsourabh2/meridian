// Quantitative Global Markets → India Pre-Open Impact Model.
// Zero external dependencies — shared across Node server and React client.

import { fmtCountdown, formatIsoDate, getIstParts, isTradingDayIso } from './marketClock.js';
import { optNum } from './safePrimitives.js';
import {
  buildSectorDefinitions,
  classifySectorBias,
  computePortfolioOpeningExposure,
} from './globalCuesSectors.js';
import {
  GLOBAL_CUE_INSTRUMENTS,
  GLOBAL_CUE_PILLARS,
  GLOBAL_CUE_SYMBOLS,
  PREOPEN_UPDATE_HHMM,
  PREOPEN_UPDATE_HOUR_IST,
  PREOPEN_UPDATE_MIN_IST,
} from '../data/globalCuesCatalog.js';

export {
  GLOBAL_CUE_INSTRUMENTS,
  GLOBAL_CUE_PILLARS,
  GLOBAL_CUE_SYMBOLS,
  PREOPEN_UPDATE_HHMM,
  PREOPEN_UPDATE_HOUR_IST,
  PREOPEN_UPDATE_MIN_IST,
};

const PREOPEN_UPDATE_TOTAL_MIN = PREOPEN_UPDATE_HOUR_IST * 60 + PREOPEN_UPDATE_MIN_IST;
const NSE_OPEN_TOTAL_MIN = 9 * 60 + 15;
const NSE_CLOSE_TOTAL_MIN = 15 * 60 + 30;

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const round = (v, dp = 2) => {
  if (!Number.isFinite(v)) return 0;
  const f = 10 ** dp;
  const r = Math.round(v * f) / f;
  return Object.is(r, -0) ? 0 : r;
};

function classifyBias(score) {
  if (score >= 35) return { code: 'strong_bull', label: 'Strong Gap-Up Expected', shortLabel: 'Strong Positive', tone: 'pos' };
  if (score >= 12) return { code: 'bull', label: 'Positive / Mild Gap-Up', shortLabel: 'Positive', tone: 'pos' };
  if (score > -12) return { code: 'neutral', label: 'Flat / Range-Bound Open', shortLabel: 'Flat / Mixed', tone: 'neut' };
  if (score > -35) return { code: 'bear', label: 'Weak / Mild Gap-Down', shortLabel: 'Cautious / Weak', tone: 'neg' };
  return { code: 'strong_bear', label: 'Sharp Gap-Down Risk', shortLabel: 'Weak / Risk-Off', tone: 'neg' };
}

function findNextTradingSlot(safeNow, p, todayOk, targetMin) {
  if (todayOk && p.mins < targetMin) {
    return { date: p.isoDate, minsUntil: targetMin - p.mins };
  }
  for (let offset = 1; offset <= 15; offset += 1) {
    const pp = getIstParts(new Date(safeNow.getTime() + offset * 86400000));
    if (isTradingDayIso(pp.isoDate, pp.weekday).ok) {
      return {
        date: pp.isoDate,
        minsUntil: (1440 - p.mins) + (offset - 1) * 1440 + targetMin,
      };
    }
  }
  return { date: p.isoDate, minsUntil: 0 };
}

/**
 * Compute exact IST schedule metadata for the automatic 08:15 IST (1 hour before NSE 09:15 open) refresh.
 */
export function getNextPreOpenSchedule(now = new Date()) {
  const safeNow = now instanceof Date && Number.isFinite(now.getTime()) ? now : new Date();
  const p = getIstParts(safeNow);
  const todayCheck = isTradingDayIso(p.isoDate, p.weekday);

  let phase = 'holiday_weekend';
  let phaseLabel = `NSE Closed (${todayCheck.reason || 'Holiday'})`;
  if (todayCheck.ok) {
    if (p.mins < PREOPEN_UPDATE_TOTAL_MIN) {
      phase = 'pre_update';
      phaseLabel = 'Awaiting 08:15 IST Pre-Open Update';
    } else if (p.mins < NSE_OPEN_TOTAL_MIN) {
      phase = 'pre_open_ready';
      phaseLabel = 'Pre-Open Window (NSE opens 09:15 IST)';
    } else if (p.mins < NSE_CLOSE_TOTAL_MIN) {
      phase = 'live_session';
      phaseLabel = 'NSE Regular Session Open';
    } else {
      phase = 'post_close';
      phaseLabel = 'Post-Close (Next 08:15 IST Preview)';
    }
  }

  const nextUpd = findNextTradingSlot(safeNow, p, todayCheck.ok, PREOPEN_UPDATE_TOTAL_MIN);
  const nextOpen = findNextTradingSlot(safeNow, p, todayCheck.ok, NSE_OPEN_TOTAL_MIN);
  const fmtNextUpd = formatIsoDate(nextUpd.date);
  const fmtNextOpen = formatIsoDate(nextOpen.date);

  return {
    istDate: p.isoDate,
    istTime: p.timeStr,
    isTradingDay: todayCheck.ok,
    closedReason: todayCheck.ok ? '' : todayCheck.reason,
    phase,
    phaseLabel,
    scheduledTimeIst: `${PREOPEN_UPDATE_HHMM} IST`,
    nextUpdateDate: nextUpd.date,
    nextUpdateLabel: `${fmtNextUpd.dayShort}, ${fmtNextUpd.short} · 08:15 AM IST`,
    nextUpdateIn: fmtCountdown(nextUpd.minsUntil),
    minsUntilUpdate: nextUpd.minsUntil,
    nextOpenDate: nextOpen.date,
    nextOpenLabel: `${fmtNextOpen.dayShort}, ${fmtNextOpen.short} · 09:15 AM IST`,
    nextOpenIn: fmtCountdown(nextOpen.minsUntil),
    minsUntilOpen: nextOpen.minsUntil,
    targetSessionDay: nextOpen.date,
  };
}

function buildSessionGuidance(compositeScore) {
  if (compositeScore >= 35) {
    return {
      sessionTone: 'Strong Risk-On Gap-Up — Watch Opening Follow-Through',
      playbook: 'Broad global alignment points to a firm NSE open. Avoid chasing extended gap-ups in the first 10 minutes; look for dips toward VWAP or opening range support in high-beta & leader sectors.',
    };
  }
  if (compositeScore >= 12) {
    return {
      sessionTone: 'Constructive Positive Bias — Buy-on-Dips Structure',
      playbook: 'Overnight cues lean supportive for Indian equities. Monitor first-hour breadth (advance/decline) and Bank Nifty leadership to confirm whether the opening tick extends into a trend session.',
    };
  }
  if (compositeScore <= -35) {
    return {
      sessionTone: 'Defensive Risk-Off Open — Elevated Volatility',
      playbook: 'Global stress signals a weak open with risk of early stop-loss sweeps. Protect capital, respect trailing stops, and wait for selling exhaustion before deploying fresh cash.',
    };
  }
  if (compositeScore <= -12) {
    return {
      sessionTone: 'Cautious / Soft Open — Selective Defensive Tilt',
      playbook: 'External headwinds point to early pressure on index heavyweights. Watch key Nifty support levels and track whether domestic institutional (DII) buying absorbs early FII supply.',
    };
  }
  return {
    sessionTone: 'Balanced / Two-Way Consolidation',
    playbook: 'Global cues are mixed without a dominant directional impulse. Expect stock-specific rotation and wait for the first 15-minute Nifty opening range to break before taking directional trades.',
  };
}

/**
 * Normalize raw quote records and compute composite India opening impact,
 * indicative Nifty 50 gap range, 5-pillar attribution, 8-sector biases,
 * and optional user Indian-portfolio exposure.
 */
export function computeIndiaOpeningImpact(
  rawQuotes = {},
  { portfolioHoldings = [], updatedAt = null, triggerSource = 'manual', now = new Date() } = {}
) {
  const qMap = new Map();
  if (Array.isArray(rawQuotes)) {
    for (const q of rawQuotes) {
      if (q && q.sym) qMap.set(q.sym, q);
    }
  } else if (rawQuotes && typeof rawQuotes === 'object') {
    for (const [k, v] of Object.entries(rawQuotes)) {
      if (v && typeof v === 'object') qMap.set(v.sym || k, v);
    }
  }

  const instruments = GLOBAL_CUE_INSTRUMENTS.map((meta) => {
    const raw = qMap.get(meta.sym) || null;
    const rawPrice = optNum(raw?.price);
    const price = rawPrice != null && rawPrice > 0 ? rawPrice : null;
    const rawPrev = optNum(raw?.prevClose);
    const prevClose = rawPrev != null && rawPrev > 0 ? rawPrev : null;
    let change = optNum(raw?.change);
    let changePct = optNum(raw?.changePct);
    if (price != null && prevClose != null) {
      if (change == null) change = round(price - prevClose, 4);
      if (changePct == null) changePct = round(((price - prevClose) / prevClose) * 100, 2);
    }
    const maxAbsPct = meta.region === 'Volatility' || meta.sym === '^INDIAVIX' ? 250 : 80;
    if (changePct != null && Math.abs(changePct) > maxAbsPct) {
      changePct = null;
      change = null;
    }
    const rawFiveDay = optNum(raw?.fiveDayPct);
    const fiveDayPct = rawFiveDay != null && Math.abs(rawFiveDay) <= maxAbsPct * 2 ? rawFiveDay : null;
    const sparkline = Array.isArray(raw?.sparkline)
      ? raw.sparkline.map(optNum).filter((n) => n != null && n > 0)
      : [];

    let impactScore = null;
    let indiaImpact = 'Unavailable';
    let impactTone = 'neut';
    if (changePct != null) {
      impactScore = round(clamp(Math.tanh((changePct * meta.polarity) / Math.max(meta.scalePct, 0.25)) * 105, -100, 100), 1);
      if (impactScore >= 14) { indiaImpact = 'Tailwind'; impactTone = 'pos'; }
      else if (impactScore <= -14) { indiaImpact = 'Headwind'; impactTone = 'neg'; }
      else { indiaImpact = 'Neutral'; impactTone = 'neut'; }
    }

    return {
      ...meta,
      price,
      prevClose,
      change: change != null ? round(change, meta.decimals) : null,
      changePct: changePct != null ? round(changePct, 2) : null,
      fiveDayPct: fiveDayPct != null ? round(fiveDayPct, 2) : null,
      sparkline,
      asOf: raw?.asOf || null,
      sessionDate: raw?.sessionDate || null,
      available: price != null && changePct != null,
      impactScore,
      indiaImpact,
      impactTone,
    };
  });

  const bySym = new Map(instruments.map((it) => [it.sym, it]));
  const pctOf = (sym) => bySym.get(sym)?.changePct ?? null;

  const pillars = GLOBAL_CUE_PILLARS.map((p) => {
    const members = instruments.filter((it) => it.pillar === p.id);
    const avail = members.filter((it) => it.available && it.impactScore != null);
    const wSum = avail.reduce((a, it) => a + it.weight, 0);
    const score = wSum > 0 ? round(avail.reduce((a, it) => a + it.impactScore * it.weight, 0) / wSum, 1) : 0;
    const tone = score >= 14 ? 'pos' : score <= -14 ? 'neg' : 'neut';
    const topDriver = [...avail].sort((a, b) => Math.abs(b.impactScore * b.weight) - Math.abs(a.impactScore * a.weight))[0] || null;
    return {
      ...p,
      score,
      verdict: tone === 'pos' ? 'Tailwind' : tone === 'neg' ? 'Headwind' : 'Neutral',
      tone,
      availableCount: avail.length,
      totalCount: members.length,
      topDriver: topDriver ? `${topDriver.name} (${topDriver.changePct >= 0 ? '+' : ''}${topDriver.changePct.toFixed(2)}%)` : 'Awaiting data',
      items: members,
    };
  });

  const activePillars = pillars.filter((p) => p.availableCount > 0);
  const activeWeightSum = activePillars.reduce((a, p) => a + p.weight, 0);
  let compositeScore = activeWeightSum > 0
    ? round(activePillars.reduce((a, p) => a + p.score * p.weight, 0) / activeWeightSum, 1)
    : 0;
  const vixRef = bySym.get('^VIX');
  const vixPrice = vixRef?.available ? vixRef.price : null;
  if (activeWeightSum > 0 && vixPrice != null && vixPrice >= 26) {
    compositeScore = round(clamp(compositeScore - Math.min(12, (vixPrice - 25) * 1.4), -100, 100), 1);
  }

  const verdict = classifyBias(compositeScore);
  const directionalPillars = activePillars.filter((p) => Math.abs(p.score) >= 10);
  const agreement = directionalPillars.length >= 2
    ? directionalPillars.filter((p) => (compositeScore >= 0 ? p.score >= 0 : p.score < 0)).length / directionalPillars.length
    : 0.5;
  const totalGlobal = instruments.filter((it) => it.pillar !== 'india_ref').length;
  const availableGlobal = instruments.filter((it) => it.pillar !== 'india_ref' && it.available).length;
  const coveragePct = totalGlobal > 0 ? round((availableGlobal / totalGlobal) * 100, 0) : 0;
  const confidence = availableGlobal < 6
    ? 'Low'
    : Math.abs(compositeScore) >= 25 && agreement >= 0.75 && coveragePct >= 75
      ? 'High'
      : agreement < 0.55 ? 'Low' : 'Moderate';

  const niftyRef = bySym.get('^NSEI');
  const bankRef = bySym.get('^NSEBANK');
  const indiaVixRef = bySym.get('^INDIAVIX');
  const niftyClose = niftyRef?.price ?? null;
  const volScale = clamp((indiaVixRef?.price ?? 14.5) / 14.5, 0.75, 1.55);
  const indyRaw = pctOf('INDY');
  const esRaw = pctOf('ES=F') ?? pctOf('^GSPC');
  const indyPct = indyRaw != null ? clamp(indyRaw, -6, 6) : null;
  const esPct = esRaw != null ? clamp(esRaw, -6, 6) : null;
  const scoreImpliedPct = (compositeScore / 100) * 1.15 * volScale;
  const blendedGap = indyPct != null && esPct != null
    ? scoreImpliedPct * 0.65 + indyPct * 0.20 + esPct * 0.15
    : indyPct != null ? scoreImpliedPct * 0.75 + indyPct * 0.25 : scoreImpliedPct;
  const estGapPct = round(clamp(blendedGap, -2.5, 2.5), 2);
  const spreadPct = round(clamp(0.18 * volScale + (confidence === 'Low' ? 0.12 : 0), 0.15, 0.45), 2);
  const lowPct = round(estGapPct - spreadPct, 2);
  const highPct = round(estGapPct + spreadPct, 2);
  const estGapPts = niftyClose != null ? round((niftyClose * estGapPct) / 100, 0) : null;
  const lowPts = niftyClose != null ? round((niftyClose * lowPct) / 100, 0) : null;
  const highPts = niftyClose != null ? round((niftyClose * highPct) / 100, 0) : null;

  const { sessionTone, playbook } = buildSessionGuidance(compositeScore);
  const sectorDefs = buildSectorDefinitions(pctOf);
  const sectorImpacts = sectorDefs
    .map((s) => {
      const b = classifySectorBias(s.score);
      return { id: s.id, sector: s.sector, score: s.score, bias: b.label, tone: b.tone, drivers: s.drivers, rationale: s.rationale };
    })
    .sort((a, b) => Math.abs(b.score) - Math.abs(a.score));

  const rankedDrivers = instruments
    .filter((it) => it.pillar !== 'india_ref' && it.available && it.impactScore != null)
    .map((it) => {
      const pWeight = GLOBAL_CUE_PILLARS.find((p) => p.id === it.pillar)?.weight || 0.1;
      return {
        sym: it.sym,
        name: it.name,
        region: it.region,
        changePct: it.changePct,
        impactScore: it.impactScore,
        weightedImpact: round(it.impactScore * it.weight * pWeight, 2),
        note: it.note,
      };
    });

  return {
    updatedAt: updatedAt || null,
    triggerSource,
    schedule: getNextPreOpenSchedule(now),
    compositeScore,
    verdict,
    confidence,
    coveragePct,
    availableGlobal,
    totalGlobal,
    niftyProjection: {
      prevClose: niftyClose,
      prevChangePct: niftyRef?.changePct ?? null,
      bankNiftyClose: bankRef?.price ?? null,
      bankNiftyChangePct: bankRef?.changePct ?? null,
      indiaVix: indiaVixRef?.price ?? null,
      indiaVixChangePct: indiaVixRef?.changePct ?? null,
      estGapPct,
      estGapPts,
      lowPct,
      highPct,
      lowPts,
      highPts,
      openLow: niftyClose != null && lowPts != null ? round(niftyClose + lowPts, 0) : null,
      openHigh: niftyClose != null && highPts != null ? round(niftyClose + highPts, 0) : null,
    },
    sessionTone,
    playbook,
    pillars,
    sectorImpacts,
    bullishDrivers: rankedDrivers.filter((d) => d.impactScore >= 10).sort((a, b) => b.weightedImpact - a.weightedImpact).slice(0, 4),
    riskFactors: rankedDrivers.filter((d) => d.impactScore <= -10).sort((a, b) => a.weightedImpact - b.weightedImpact).slice(0, 4),
    portfolioImpact: computePortfolioOpeningExposure(portfolioHoldings, sectorDefs, compositeScore),
    instruments,
  };
}
