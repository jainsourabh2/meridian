/**
 * Institutional-grade Nifty 50 & BankNifty Option Chain Analytics Engine.
 * Computes Black-Scholes Implied Volatility, Greeks (Delta, Gamma, Theta, Vega),
 * Max Pain, OI/Volume/Near-Spot PCR, Support & Resistance OI Walls, Dealer Net GEX,
 * IV Smile & 25-Delta Skew, ATM Straddle Expected Move, Futures Basis, 4-Quadrant OI Buildup,
 * and deep spot-derived market insights + analytical payoff playbooks.
 *
 * Pure deterministic module (zero I/O, shared by Node server and React client).
 */

import { blackScholes } from './optionsMath.js';
import { optNum } from './safePrimitives.js';

export const OPTION_CHAIN_UNDERLYINGS = {
  NIFTY: {
    symbol: 'NIFTY',
    label: 'NIFTY 50',
    spotInstrument: 'NSE:NIFTY 50',
    strikeStep: 50,
    defaultLotSize: 65,
  },
  BANKNIFTY: {
    symbol: 'BANKNIFTY',
    label: 'BANKNIFTY',
    spotInstrument: 'NSE:NIFTY BANK',
    strikeStep: 100,
    defaultLotSize: 30,
  },
};

export const RISK_FREE_RATE = 0.065; // 6.5% India 91-day T-bill benchmark

function roundN(v, digits = 2) {
  const n = optNum(v);
  if (n == null) return null;
  const f = 10 ** digits;
  const r = Math.round(n * f) / f;
  return Object.is(r, -0) ? 0 : r;
}

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}

function fmtPts(v, signed = false) {
  const n = optNum(v);
  if (n == null) return '—';
  const sign = n < 0 ? '−' : (signed && n > 0 ? '+' : '');
  return `${sign}${Math.abs(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fmtPct(v, signed = false) {
  const n = optNum(v);
  if (n == null) return '—';
  const sign = n < 0 ? '−' : (signed && n > 0 ? '+' : '');
  return `${sign}${Math.abs(n).toFixed(2)}%`;
}

function fmtOiShort(v) {
  const n = optNum(v);
  if (n == null) return '—';
  const abs = Math.abs(n);
  const sign = n < 0 ? '−' : '';
  if (abs >= 1e7) return `${sign}${(abs / 1e7).toFixed(2)} Cr`;
  if (abs >= 1e5) return `${sign}${(abs / 1e5).toFixed(2)} L`;
  if (abs >= 1e3) return `${sign}${(abs / 1e3).toFixed(1)} K`;
  return `${sign}${Math.round(abs)}`;
}

function isValidIsoDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, mo, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

/**
 * Compute fractional calendar days to expiry (15:30 IST on `expiryDate`) floored safely at 0.15d
 * so expiry-day Greeks remain smooth and finite.
 */
export function computeDaysToExpiry(expiryDate, nowDate = new Date()) {
  if (!isValidIsoDate(expiryDate)) return 7;
  const expMs = Date.parse(`${expiryDate}T15:30:00+05:30`);
  const nowMs = nowDate instanceof Date && !Number.isNaN(nowDate.getTime()) ? nowDate.getTime() : Date.now();
  if (!Number.isFinite(expMs)) return 7;
  const rawDays = (expMs - nowMs) / 86_400_000;
  return roundN(Math.max(0.15, Math.min(400, rawDays)), 3) ?? 0.15;
}

/**
 * Solve annualized Implied Volatility (as percentage, e.g. 13.45) via guarded bisection.
 * Returns null if option price is below intrinsic or non-positive.
 */
export function solveImpliedVolPct({
  marketPrice,
  spot,
  strike,
  daysToExpiry,
  type = 'call',
  rate = RISK_FREE_RATE,
}) {
  const px = optNum(marketPrice);
  const S = optNum(spot);
  const K = optNum(strike);
  const dte = optNum(daysToExpiry);
  if (px == null || px <= 0.05 || S == null || S <= 0 || K == null || K <= 0 || dte == null || dte <= 0) {
    return null;
  }
  const T = dte / 365;
  const disc = Math.exp(-rate * T);
  const minBound = type === 'call' ? Math.max(0, S - K * disc) : Math.max(0, K * disc - S);
  if (px <= minBound + 0.02) return null;

  let lo = 0.015;
  let hi = 3.0;
  const pLo = blackScholes({ spot: S, strike: K, daysToExpiry: dte, rate, vol: lo, type }).price;
  const pHi = blackScholes({ spot: S, strike: K, daysToExpiry: dte, rate, vol: hi, type }).price;
  if (px < pLo || px > pHi) return null;

  let mid = 0.20;
  for (let iter = 0; iter < 32; iter += 1) {
    mid = 0.5 * (lo + hi);
    const pMid = blackScholes({ spot: S, strike: K, daysToExpiry: dte, rate, vol: mid, type }).price;
    const diff = pMid - px;
    if (Math.abs(diff) < 0.01 || (hi - lo) < 1e-4) break;
    if (diff > 0) hi = mid;
    else lo = mid;
  }
  return roundN(mid * 100, 2);
}

/**
 * Compute full option metrics (IV, Delta, Gamma, Theta, Vega, Intrinsic, Time Value, Buildup)
 * for one side (CE or PE) of a strike.
 */
export function enrichOptionLeg(
  rawLeg,
  { spot, pricingSpot = null, useBlack76 = false, strike, daysToExpiry, type, fallbackVolPct = 14, rate = RISK_FREE_RATE, oiChangeBasis = 'none' }
) {
  if (!rawLeg || typeof rawLeg !== 'object') return null;
  const ltp = roundN(optNum(rawLeg.ltp) ?? 0, 2) ?? 0;
  const prevClose = optNum(rawLeg.prevClose);
  const change = prevClose != null && prevClose > 0
    ? roundN(ltp - prevClose, 2)
    : roundN(optNum(rawLeg.change), 2);
  const changePct = prevClose != null && prevClose > 0 && change != null
    ? roundN((change / prevClose) * 100, 2)
    : null;
  const oi = Math.max(0, Math.round(optNum(rawLeg.oi) ?? 0));
  const prevOi = optNum(rawLeg.prevOi);
  // In prev_close mode, do not mix intraday-range heuristics from unhydrated outer strikes into prev_close deltas
  const rawChg = optNum(rawLeg.chgOi);
  const chgOi = prevOi != null
    ? Math.round(oi - prevOi)
    : (oiChangeBasis !== 'prev_close' && rawChg != null ? Math.round(rawChg) : null);
  const chgOiPct = prevOi != null && prevOi > 0 && chgOi != null
    ? roundN((chgOi / prevOi) * 100, 2)
    : null;
  const volume = Math.max(0, Math.round(optNum(rawLeg.volume) ?? 0));
  const bid = roundN(optNum(rawLeg.bid), 2);
  const ask = roundN(optNum(rawLeg.ask), 2);
  const spreadPct = bid != null && ask != null && bid > 0 && ask >= bid
    ? roundN(((ask - bid) / ((ask + bid) / 2)) * 100, 2)
    : null;

  const modelSpot = optNum(pricingSpot) != null && optNum(pricingSpot) > 0 ? optNum(pricingSpot) : spot;
  const solvedIv = ltp > 0.05
    ? solveImpliedVolPct({ marketPrice: ltp, spot: modelSpot, strike, daysToExpiry, type, rate })
    : null;
  const effVol = (solvedIv != null ? solvedIv : fallbackVolPct) / 100;
  const bs = blackScholes({
    spot: modelSpot,
    strike,
    daysToExpiry,
    rate,
    vol: clamp(effVol, 0.04, 3.0),
    type,
  });
  // Exact Black-76 Greek adjustments when pricingSpot = F * exp(-rT):
  // dS_eff/dF = exp(-rT), dS_eff/dT = -r * S_eff => Theta_76 = Theta_BS + r * S_eff * Delta_BS
  const b76Disc = useBlack76 ? Math.exp(-rate * (Math.max(0.01, daysToExpiry) / 365)) : 1;
  const legDelta = useBlack76 ? (roundN(b76Disc * bs.delta, 4) ?? bs.delta) : bs.delta;
  const legGamma = useBlack76 ? (roundN(b76Disc * b76Disc * bs.gamma, 8) ?? bs.gamma) : bs.gamma;
  const legTheta = useBlack76
    ? (roundN(bs.thetaPerDay + (rate * modelSpot * bs.delta) / 365, 2) ?? bs.thetaPerDay)
    : bs.thetaPerDay;

  const intrinsic = roundN(type === 'call' ? Math.max(0, spot - strike) : Math.max(0, strike - spot), 2) ?? 0;
  const timeValue = roundN(Math.max(0, ltp - intrinsic), 2) ?? 0;

  // 4-Quadrant OI Buildup classification (strictly requires real price change + real OI delta)
  let buildupCode = 'NEUTRAL';
  let buildupLabel = 'Neutral';
  if (change != null && chgOi != null && Math.abs(chgOi) > 0 && Math.abs(change) >= 0.05) {
    if (change > 0 && chgOi > 0) {
      buildupCode = 'LONG_BUILDUP';
      buildupLabel = 'Long Buildup';
    } else if (change < 0 && chgOi > 0) {
      buildupCode = 'SHORT_BUILDUP';
      buildupLabel = 'Short Buildup';
    } else if (change > 0 && chgOi < 0) {
      buildupCode = 'SHORT_COVERING';
      buildupLabel = 'Short Covering';
    } else if (change < 0 && chgOi < 0) {
      buildupCode = 'LONG_UNWINDING';
      buildupLabel = 'Long Unwinding';
    }
  }

  return {
    tradingsymbol: String(rawLeg.tradingsymbol || ''),
    token: optNum(rawLeg.token) ?? null,
    ltp,
    prevClose: prevClose != null ? roundN(prevClose, 2) : null,
    change,
    changePct,
    open: roundN(optNum(rawLeg.open), 2),
    high: roundN(optNum(rawLeg.high), 2),
    low: roundN(optNum(rawLeg.low), 2),
    oi,
    prevOi: prevOi != null ? Math.round(prevOi) : null,
    chgOi,
    chgOiPct,
    oiDayHigh: optNum(rawLeg.oiDayHigh) != null ? Math.round(optNum(rawLeg.oiDayHigh)) : null,
    oiDayLow: optNum(rawLeg.oiDayLow) != null ? Math.round(optNum(rawLeg.oiDayLow)) : null,
    volume,
    bid,
    ask,
    bidQty: optNum(rawLeg.bidQty) != null ? Math.round(optNum(rawLeg.bidQty)) : null,
    askQty: optNum(rawLeg.askQty) != null ? Math.round(optNum(rawLeg.askQty)) : null,
    spreadPct,
    iv: solvedIv,
    delta: legDelta,
    gamma: legGamma,
    theta: legTheta,
    vega: bs.vegaPerPct,
    intrinsic,
    timeValue,
    buildupCode,
    buildupLabel,
  };
}

/**
 * Compute institutional Max Pain strike and full pain payout curve across all strikes.
 * Returns null maxPainStrike when total OI is zero and breaks exact ties toward `spot`.
 */
export function computeMaxPain(rows = [], spot = null) {
  const valid = (Array.isArray(rows) ? rows : []).filter((r) => optNum(r?.strike) != null);
  if (!valid.length) return { maxPainStrike: null, curve: [] };

  let totalOi = 0;
  for (let i = 0; i < valid.length; i += 1) {
    totalOi += (valid[i].ce?.oi || 0) + (valid[i].pe?.oi || 0);
  }
  const refSpot = optNum(spot);

  let bestStrike = totalOi > 0 ? valid[0].strike : null;
  let minPain = Infinity;
  const curve = [];

  for (let i = 0; i < valid.length; i += 1) {
    const k = valid[i].strike;
    let callPain = 0;
    let putPain = 0;
    for (let j = 0; j < valid.length; j += 1) {
      const row = valid[j];
      const kj = row.strike;
      const cOi = row.ce?.oi || 0;
      const pOi = row.pe?.oi || 0;
      if (k > kj && cOi > 0) callPain += (k - kj) * cOi;
      if (k < kj && pOi > 0) putPain += (kj - k) * pOi;
    }
    const totalPain = callPain + putPain;
    if (totalOi > 0) {
      if (totalPain < minPain) {
        minPain = totalPain;
        bestStrike = k;
      } else if (totalPain === minPain && refSpot != null && bestStrike != null) {
        if (Math.abs(k - refSpot) < Math.abs(bestStrike - refSpot)) {
          bestStrike = k;
        }
      }
    }
    curve.push({
      strike: k,
      callPainCr: roundN(callPain / 1e7, 2) ?? 0,
      putPainCr: roundN(putPain / 1e7, 2) ?? 0,
      totalPainCr: roundN(totalPain / 1e7, 2) ?? 0,
    });
  }
  return { maxPainStrike: bestStrike, curve };
}

/**
 * Run complete deep option-chain & spot-derived analytics on a normalized Nifty / BankNifty chain.
 */
export function analyzeOptionChain({
  symbol = 'NIFTY',
  expiry = '',
  lotSize = null,
  spot = 0,
  spotPrevClose = null,
  spotOpen = null,
  spotHigh = null,
  spotLow = null,
  future = null, // { tradingsymbol, expiry, ltp, prevClose, oi, volume }
  vix = null,    // { ltp, prevClose, change }
  rawRows = [],  // [{ strike, ce: {...}, pe: {...} }]
  oiChangeBasis = 'none', // 'prev_close' | 'intraday_range' | 'none'
  nowDate = new Date(),
} = {}) {
  const symKey = String(symbol || 'NIFTY').toUpperCase() === 'BANKNIFTY' ? 'BANKNIFTY' : 'NIFTY';
  const spec = OPTION_CHAIN_UNDERLYINGS[symKey];
  const safeLot = Math.max(1, Math.round(optNum(lotSize) ?? spec.defaultLotSize));
  const safeSpot = roundN(optNum(spot) ?? 0, 2) ?? 0;
  const safeSpotPrev = optNum(spotPrevClose);
  const spotChange = safeSpotPrev != null && safeSpotPrev > 0 ? roundN(safeSpot - safeSpotPrev, 2) : null;
  const spotChangePct = safeSpotPrev != null && safeSpotPrev > 0 && spotChange != null
    ? roundN((spotChange / safeSpotPrev) * 100, 2)
    : null;
  const dte = computeDaysToExpiry(expiry, nowDate);
  const vixLtp = roundN(optNum(vix?.ltp), 2);
  const vixChange = vixLtp != null && optNum(vix?.prevClose) != null
    ? roundN(vixLtp - optNum(vix.prevClose), 2)
    : roundN(optNum(vix?.change), 2);
  const fallbackVolPct = vixLtp != null && vixLtp >= 6 && vixLtp <= 80 ? vixLtp : 14;

  // Determine nearest ATM strike
  const sortedRaw = [...(Array.isArray(rawRows) ? rawRows : [])]
    .filter((r) => optNum(r?.strike) != null)
    .sort((a, b) => a.strike - b.strike);

  let atmStrike = safeSpot > 0 ? Math.round(safeSpot / spec.strikeStep) * spec.strikeStep : null;
  if (sortedRaw.length && safeSpot > 0) {
    let bestDist = Infinity;
    for (let i = 0; i < sortedRaw.length; i += 1) {
      const d = Math.abs(sortedRaw[i].strike - safeSpot);
      if (d < bestDist) {
        bestDist = d;
        atmStrike = sortedRaw[i].strike;
      }
    }
  }

  // Derive expiry-consistent Black-76 discounted forward from ATM Put-Call Parity:
  // F = K + (C - P) * exp(rT), discounted spot S_eff = F * exp(-rT) = K * exp(-rT) + (C - P).
  // Preserves exact Call/Put IV parity across ITM/OTM strikes even with index dividend yield / basis.
  const T = dte / 365;
  const rawAtmRow = sortedRaw.find((r) => r.strike === atmStrike) || null;
  const rawAtmCe = optNum(rawAtmRow?.ce?.ltp) ?? 0;
  const rawAtmPe = optNum(rawAtmRow?.pe?.ltp) ?? 0;
  const rawSyntheticFwd = rawAtmRow && rawAtmCe > 0 && rawAtmPe > 0
    ? rawAtmRow.strike + (rawAtmCe - rawAtmPe) * Math.exp(RISK_FREE_RATE * T)
    : null;
  const useBlack76 = rawSyntheticFwd != null && safeSpot > 0
    && Math.abs(rawSyntheticFwd - safeSpot) / safeSpot <= 0.10;
  const pricingSpot = useBlack76
    ? rawSyntheticFwd * Math.exp(-RISK_FREE_RATE * T)
    : safeSpot;

  // Enrich every strike with BS IV, Greeks, Intrinsic/TimeValue, GEX, Buildup
  let totalCallOi = 0;
  let totalPutOi = 0;
  let totalCallVol = 0;
  let totalPutVol = 0;
  let totalCallChgOi = 0;
  let totalPutChgOi = 0;
  let hasChgOi = false;
  let maxCallOi = 0;
  let maxPutOi = 0;
  let totalNetGexCr = 0;

  const rows = sortedRaw.map((raw) => {
    const k = Number(raw.strike);
    const ce = enrichOptionLeg(raw.ce, { spot: safeSpot, pricingSpot, useBlack76, strike: k, daysToExpiry: dte, type: 'call', fallbackVolPct, oiChangeBasis });
    const pe = enrichOptionLeg(raw.pe, { spot: safeSpot, pricingSpot, useBlack76, strike: k, daysToExpiry: dte, type: 'put', fallbackVolPct, oiChangeBasis });
    const cOi = ce?.oi || 0;
    const pOi = pe?.oi || 0;
    totalCallOi += cOi;
    totalPutOi += pOi;
    totalCallVol += ce?.volume || 0;
    totalPutVol += pe?.volume || 0;
    if (ce?.chgOi != null) { totalCallChgOi += ce.chgOi; hasChgOi = true; }
    if (pe?.chgOi != null) { totalPutChgOi += pe.chgOi; hasChgOi = true; }
    if (cOi > maxCallOi) maxCallOi = cOi;
    if (pOi > maxPutOi) maxPutOi = pOi;

    // Dealer Net Gamma Exposure per 1% move in Spot (₹ Crores)
    // Convention: Dealers net long Calls (+GEX), net short Puts (-GEX) -> NetGEX = (CallOI*GammaC - PutOI*GammaP) * Spot^2 * 0.01
    const cGex = cOi * (ce?.gamma || 0) * safeSpot * safeSpot * 0.01;
    const pGex = pOi * (pe?.gamma || 0) * safeSpot * safeSpot * 0.01;
    const netGexCr = roundN((cGex - pGex) / 1e7, 2) ?? 0;
    totalNetGexCr += netGexCr;

    const strikePcr = cOi > 0 ? roundN(pOi / cOi, 2) : null;
    return {
      strike: k,
      isAtm: atmStrike != null && k === atmStrike,
      ceItm: safeSpot > 0 && k < safeSpot,
      peItm: safeSpot > 0 && k > safeSpot,
      distFromSpotPts: safeSpot > 0 ? roundN(k - safeSpot, 2) : null,
      distFromSpotPct: safeSpot > 0 ? roundN(((k - safeSpot) / safeSpot) * 100, 2) : null,
      strikePcr,
      netGexCr,
      ce,
      pe,
    };
  });

  // Near-spot window (±8 strikes around ATM) for institutional active positioning
  const atmIdx = rows.findIndex((r) => r.isAtm);
  const nearRows = atmIdx >= 0
    ? rows.slice(Math.max(0, atmIdx - 8), Math.min(rows.length, atmIdx + 9))
    : rows;
  let nearCallOi = 0;
  let nearPutOi = 0;
  let nearCallChgOi = 0;
  let nearPutChgOi = 0;
  for (let i = 0; i < nearRows.length; i += 1) {
    nearCallOi += nearRows[i].ce?.oi || 0;
    nearPutOi += nearRows[i].pe?.oi || 0;
    nearCallChgOi += nearRows[i].ce?.chgOi || 0;
    nearPutChgOi += nearRows[i].pe?.chgOi || 0;
  }

  const pcrOi = totalCallOi > 0 ? roundN(totalPutOi / totalCallOi, 2) : null;
  const pcrNear = nearCallOi > 0 ? roundN(nearPutOi / nearCallOi, 2) : null;
  const pcrVolume = totalCallVol > 0 ? roundN(totalPutVol / totalCallVol, 2) : null;
  const pcrChgOi = hasChgOi && totalCallChgOi > 0 && totalPutChgOi > 0
    ? roundN(totalPutChgOi / totalCallChgOi, 2)
    : null;

  // Resistance (Call OI walls >= ATM) & Support (Put OI walls <= ATM)
  const callCandidates = rows.filter((r) => (atmStrike == null || r.strike >= atmStrike) && (r.ce?.oi || 0) > 0)
    .sort((a, b) => (b.ce?.oi || 0) - (a.ce?.oi || 0));
  const putCandidates = rows.filter((r) => (atmStrike == null || r.strike <= atmStrike) && (r.pe?.oi || 0) > 0)
    .sort((a, b) => (b.pe?.oi || 0) - (a.pe?.oi || 0));

  const resistanceWall = callCandidates[0]
    ? {
        strike: callCandidates[0].strike,
        oi: callCandidates[0].ce.oi,
        chgOi: callCandidates[0].ce.chgOi,
        ltp: callCandidates[0].ce.ltp,
        distPts: roundN(callCandidates[0].strike - safeSpot, 2),
        distPct: safeSpot > 0 ? roundN(((callCandidates[0].strike - safeSpot) / safeSpot) * 100, 2) : null,
      }
    : null;
  const secondaryResistance = callCandidates[1]
    ? { strike: callCandidates[1].strike, oi: callCandidates[1].ce.oi, distPts: roundN(callCandidates[1].strike - safeSpot, 2) }
    : null;
  const supportWall = putCandidates[0]
    ? {
        strike: putCandidates[0].strike,
        oi: putCandidates[0].pe.oi,
        chgOi: putCandidates[0].pe.chgOi,
        ltp: putCandidates[0].pe.ltp,
        distPts: roundN(safeSpot - putCandidates[0].strike, 2),
        distPct: safeSpot > 0 ? roundN(((safeSpot - putCandidates[0].strike) / safeSpot) * 100, 2) : null,
      }
    : null;
  const secondarySupport = putCandidates[1]
    ? { strike: putCandidates[1].strike, oi: putCandidates[1].pe.oi, distPts: roundN(safeSpot - putCandidates[1].strike, 2) }
    : null;

  // Fresh writing hotspots (highest positive chgOi)
  const topFreshCallWriter = hasChgOi
    ? [...rows].filter((r) => (r.ce?.chgOi || 0) > 0).sort((a, b) => b.ce.chgOi - a.ce.chgOi)[0] || null
    : null;
  const topFreshPutWriter = hasChgOi
    ? [...rows].filter((r) => (r.pe?.chgOi || 0) > 0).sort((a, b) => b.pe.chgOi - a.pe.chgOi)[0] || null
    : null;

  // Max Pain & curve
  const { maxPainStrike, curve: maxPainCurve } = computeMaxPain(rows, safeSpot);
  const maxPainDistPts = maxPainStrike != null && safeSpot > 0 ? roundN(maxPainStrike - safeSpot, 2) : null;
  const maxPainDistPct = maxPainDistPts != null && safeSpot > 0 ? roundN((maxPainDistPts / safeSpot) * 100, 2) : null;

  // ATM Straddle, Implied Move (0.85x Straddle), 1-Sigma Move, Synthetic Forward, ATM IV & 25-Delta Skew
  const atmRow = atmIdx >= 0 ? rows[atmIdx] : null;
  const atmCeLtp = atmRow?.ce?.ltp ?? 0;
  const atmPeLtp = atmRow?.pe?.ltp ?? 0;
  const atmStraddle = atmRow && atmCeLtp > 0 && atmPeLtp > 0 ? roundN(atmCeLtp + atmPeLtp, 2) : null;
  const atmStraddlePct = atmStraddle != null && safeSpot > 0 ? roundN((atmStraddle / safeSpot) * 100, 2) : null;
  const expectedMovePts = atmStraddle != null ? roundN(atmStraddle * 0.85, 2) : null;
  const expectedMovePct = expectedMovePts != null && safeSpot > 0 ? roundN((expectedMovePts / safeSpot) * 100, 2) : null;
  const expectedRangeLow = expectedMovePts != null && safeSpot > 0 ? roundN(safeSpot - expectedMovePts, 2) : null;
  const expectedRangeHigh = expectedMovePts != null && safeSpot > 0 ? roundN(safeSpot + expectedMovePts, 2) : null;
  const straddleBeLow = atmStrike != null && atmStraddle != null ? roundN(atmStrike - atmStraddle, 2) : null;
  const straddleBeHigh = atmStrike != null && atmStraddle != null ? roundN(atmStrike + atmStraddle, 2) : null;
  const syntheticForward = rawSyntheticFwd != null ? roundN(rawSyntheticFwd, 2) : null;
  const atmThetaPerDay = atmRow
    ? roundN(Math.max(0, -((atmRow.ce?.theta || 0) + (atmRow.pe?.theta || 0))), 2)
    : null;

  const atmIvs = [atmRow?.ce?.iv, atmRow?.pe?.iv].filter((x) => x != null && x > 0);
  const atmIvPct = atmIvs.length ? roundN(atmIvs.reduce((a, b) => a + b, 0) / atmIvs.length, 2) : null;
  const oneSigmaMovePts = atmIvPct != null && safeSpot > 0 ? roundN(safeSpot * (atmIvPct / 100) * Math.sqrt(dte / 365), 2) : null;
  const oneSigmaMovePct = oneSigmaMovePts != null && safeSpot > 0 ? roundN((oneSigmaMovePts / safeSpot) * 100, 2) : null;
  const dailyImpliedMovePct = atmIvPct != null ? roundN(atmIvPct / Math.sqrt(252), 2) : null;
  const dailyImpliedMovePts = dailyImpliedMovePct != null && safeSpot > 0
    ? roundN(safeSpot * (dailyImpliedMovePct / 100), 2)
    : null;

  // 25-Delta IV Skew (OTM Put ~ -0.25Δ vs OTM Call ~ +0.25Δ), gated to <= 0.12Δ tolerance
  let put25Row = null;
  let put25Diff = Infinity;
  let call25Row = null;
  let call25Diff = Infinity;
  for (let i = 0; i < rows.length; i += 1) {
    const r = rows[i];
    if (r.pe?.iv != null && r.pe.delta != null && r.strike <= safeSpot) {
      const diff = Math.abs(Math.abs(r.pe.delta) - 0.25);
      if (diff <= 0.12 && diff < put25Diff) { put25Diff = diff; put25Row = r; }
    }
    if (r.ce?.iv != null && r.ce.delta != null && r.strike >= safeSpot) {
      const diff = Math.abs(r.ce.delta - 0.25);
      if (diff <= 0.12 && diff < call25Diff) { call25Diff = diff; call25Row = r; }
    }
  }
  const put25Iv = put25Row?.pe?.iv ?? null;
  const call25Iv = call25Row?.ce?.iv ?? null;
  const ivSkewPts = put25Iv != null && call25Iv != null ? roundN(put25Iv - call25Iv, 2) : null;

  // Gamma Exposure summary + Peak Gamma Magnet + True Portfolio-Level Gamma Flip Strike
  totalNetGexCr = roundN(totalNetGexCr, 2) ?? 0;
  let peakPosGex = null;
  let peakNegGex = null;
  for (let i = 0; i < rows.length; i += 1) {
    const r = rows[i];
    if (!peakPosGex || r.netGexCr > peakPosGex.netGexCr) peakPosGex = { strike: r.strike, netGexCr: r.netGexCr };
    if (!peakNegGex || r.netGexCr < peakNegGex.netGexCr) peakNegGex = { strike: r.strike, netGexCr: r.netGexCr };
  }
  let gammaFlipStrike = null;
  const activeGexStrikes = rows.filter((r) => (r.ce?.oi || 0) > 0 || (r.pe?.oi || 0) > 0);
  if (activeGexStrikes.length >= 2 && safeSpot > 0) {
    const fwdRatio = pricingSpot / safeSpot;
    const evalPortfolioGex = (candSpot) => {
      let sum = 0;
      const effCandSpot = candSpot * fwdRatio;
      for (let j = 0; j < activeGexStrikes.length; j += 1) {
        const rr = activeGexStrikes[j];
        const cOi = rr.ce?.oi || 0;
        const pOi = rr.pe?.oi || 0;
        if (cOi > 0) {
          const v = clamp(((rr.ce.iv ?? fallbackVolPct) / 100), 0.04, 3.0);
          sum += cOi * blackScholes({ spot: effCandSpot, strike: rr.strike, daysToExpiry: dte, rate: RISK_FREE_RATE, vol: v, type: 'call' }).gamma;
        }
        if (pOi > 0) {
          const v = clamp(((rr.pe.iv ?? fallbackVolPct) / 100), 0.04, 3.0);
          sum -= pOi * blackScholes({ spot: effCandSpot, strike: rr.strike, daysToExpiry: dte, rate: RISK_FREE_RATE, vol: v, type: 'put' }).gamma;
        }
      }
      return sum;
    };
    let lastNzK = null;
    let lastNzG = 0;
    let zeroKs = [];
    for (let i = 0; i < activeGexStrikes.length; i += 1) {
      const curK = activeGexStrikes[i].strike;
      const curG = evalPortfolioGex(curK);
      if (Math.abs(curG) < 1e-12) {
        zeroKs.push(curK);
        continue;
      }
      if (lastNzK != null && ((lastNzG < 0 && curG > 0) || (lastNzG > 0 && curG < 0))) {
        const crossK = zeroKs.length
          ? zeroKs.reduce((best, k) => (Math.abs(k - safeSpot) < Math.abs(best - safeSpot) ? k : best), zeroKs[0])
          : Math.round((lastNzK + (Math.abs(lastNzG) / Math.max(1e-12, Math.abs(lastNzG) + Math.abs(curG))) * (curK - lastNzK)) / spec.strikeStep) * spec.strikeStep;
        if (gammaFlipStrike == null || Math.abs(crossK - safeSpot) < Math.abs(gammaFlipStrike - safeSpot)) {
          gammaFlipStrike = crossK;
        }
      }
      zeroKs = [];
      lastNzK = curK;
      lastNzG = curG;
    }
  }

  // Futures Basis & Annualized Cost of Carry
  const futLtp = roundN(optNum(future?.ltp), 2);
  const futBasisPts = futLtp != null && safeSpot > 0 ? roundN(futLtp - safeSpot, 2) : null;
  const futBasisPct = futBasisPts != null && safeSpot > 0 ? roundN((futBasisPts / safeSpot) * 100, 2) : null;
  const futDte = future?.expiry ? computeDaysToExpiry(future.expiry, nowDate) : dte;
  const futCarryAnnPct = futBasisPct != null && futDte >= 1
    ? roundN(futBasisPct * (365 / futDte), 2)
    : null;

  // Spot position inside OI-defined corridor (0% = at Support Wall, 100% = at Resistance Wall)
  const oiRangeWidth = supportWall && resistanceWall && resistanceWall.strike > supportWall.strike
    ? resistanceWall.strike - supportWall.strike
    : null;
  const spotInOiRangePct = oiRangeWidth != null && safeSpot > 0
    ? roundN(clamp(((safeSpot - supportWall.strike) / oiRangeWidth) * 100, 0, 100), 1)
    : null;

  // Mark special badges directly onto rows for instant visual highlighting
  const enrichedRows = rows.map((r) => ({
    ...r,
    isMaxCallOi: Boolean(resistanceWall && r.strike === resistanceWall.strike),
    isMaxPutOi: Boolean(supportWall && r.strike === supportWall.strike),
    isMaxPain: Boolean(maxPainStrike != null && r.strike === maxPainStrike),
    ceOiBarPct: maxCallOi > 0 ? roundN(((r.ce?.oi || 0) / maxCallOi) * 100, 1) : 0,
    peOiBarPct: maxPutOi > 0 ? roundN(((r.pe?.oi || 0) / maxPutOi) * 100, 1) : 0,
  }));

  // =========================================================================
  // 6-PILLAR COMPOSITE DERIVATIVES SCORE (-100 to +100) & DEEP INSIGHTS
  // =========================================================================
  const pillars = [];

  // Pillar 1: Active Near-Spot & Overall OI PCR
  const effPcr = pcrNear ?? pcrOi;
  let pcrScore = 0;
  let pcrTone = 'warn';
  let pcrNote = 'Balanced Call and Put writing near spot.';
  if (effPcr != null) {
    if (effPcr >= 1.50) {
      pcrScore = 10; pcrTone = 'warn';
      pcrNote = `Extreme Put writing (Near PCR ${effPcr.toFixed(2)}) — bullish cushion, watch for overbought pullback.`;
    } else if (effPcr >= 1.15) {
      pcrScore = 24; pcrTone = 'profit';
      pcrNote = `Strong Put writers defending below spot (Near PCR ${effPcr.toFixed(2)}, All ${pcrOi?.toFixed(2) ?? '—'}).`;
    } else if (effPcr >= 0.90) {
      pcrScore = 4; pcrTone = 'warn';
      pcrNote = `Two-way balanced writing (Near PCR ${effPcr.toFixed(2)}, All ${pcrOi?.toFixed(2) ?? '—'}) favors range-bound trade.`;
    } else if (effPcr >= 0.65) {
      pcrScore = -22; pcrTone = 'loss';
      pcrNote = `Heavy Call writing capping rallies (Near PCR ${effPcr.toFixed(2)}, All ${pcrOi?.toFixed(2) ?? '—'}).`;
    } else {
      pcrScore = -12; pcrTone = 'warn';
      pcrNote = `Heavily shorted Calls (Near PCR ${effPcr.toFixed(2)}) — bearish cap, but vulnerable to sharp short-covering squeeze.`;
    }
  }
  pillars.push({ id: 'pcr', label: 'OI PCR Balance', score: pcrScore, maxScore: 25, tone: pcrTone, detail: pcrNote });

  // Pillar 2: Spot Asymmetry vs Put Support Wall & Call Resistance Wall
  let wallScore = 0;
  let wallTone = 'warn';
  let wallNote = 'Insufficient OI wall concentration.';
  if (supportWall && resistanceWall && oiRangeWidth != null) {
    const putDist = supportWall.distPts ?? 0;
    const callDist = resistanceWall.distPts ?? 0;
    const oiRatio = supportWall.oi > 0 && resistanceWall.oi > 0 ? supportWall.oi / resistanceWall.oi : 1;
    if (spotInOiRangePct <= 30 && oiRatio >= 0.85) {
      wallScore = 18; wallTone = 'profit';
      wallNote = `Spot sits near strong Put Support (${supportWall.strike}, ${fmtPts(putDist)} pts below) with ${fmtPts(callDist)} pts of open upside to Call Wall ${resistanceWall.strike}.`;
    } else if (spotInOiRangePct >= 70 && oiRatio <= 1.15) {
      wallScore = -18; wallTone = 'loss';
      wallNote = `Spot is pressing right against Call Wall ${resistanceWall.strike} (${fmtPts(callDist)} pts overhead) with ${fmtPts(putDist)} pts room down to Put Wall ${supportWall.strike}.`;
    } else if (oiRatio >= 1.25) {
      wallScore = 12; wallTone = 'profit';
      wallNote = `Put Wall ${supportWall.strike} (${fmtOiShort(supportWall.oi)}) outweighs Call Wall ${resistanceWall.strike} (${fmtOiShort(resistanceWall.oi)}).`;
    } else if (oiRatio <= 0.78) {
      wallScore = -12; wallTone = 'loss';
      wallNote = `Call Wall ${resistanceWall.strike} (${fmtOiShort(resistanceWall.oi)}) dominates Put Wall ${supportWall.strike} (${fmtOiShort(supportWall.oi)}).`;
    } else {
      wallNote = `Spot is centered (${spotInOiRangePct}%) between Put Wall ${supportWall.strike} and Call Wall ${resistanceWall.strike}.`;
    }
  }
  pillars.push({ id: 'walls', label: 'OI Wall Structure', score: wallScore, maxScore: 20, tone: wallTone, detail: wallNote });

  // Pillar 3: Max Pain Gravitational Pull
  let mpScore = 0;
  let mpTone = 'warn';
  let mpNote = 'Max Pain unavailable.';
  if (maxPainStrike != null && maxPainDistPct != null) {
    if (maxPainDistPct >= 0.40) {
      mpScore = 15; mpTone = 'profit';
      mpNote = `Max Pain ${maxPainStrike} sits ${fmtPts(maxPainDistPts, true)} pts (${fmtPct(maxPainDistPct, true)}) above spot — gravitational expiry pull favors upside.`;
    } else if (maxPainDistPct <= -0.40) {
      mpScore = -15; mpTone = 'loss';
      mpNote = `Max Pain ${maxPainStrike} sits ${fmtPts(maxPainDistPts, true)} pts (${fmtPct(maxPainDistPct, true)}) below spot — expiry pin favors drift lower.`;
    } else {
      mpNote = `Spot is already pinned within ${fmtPct(Math.abs(maxPainDistPct))} of Max Pain ${maxPainStrike} (${fmtPts(maxPainDistPts, true)} pts).`;
    }
  }
  pillars.push({ id: 'maxpain', label: 'Max Pain Pull', score: mpScore, maxScore: 15, tone: mpTone, detail: mpNote });

  // Pillar 4: Futures Basis & Cost of Carry
  let futScore = 0;
  let futTone = 'warn';
  let futNote = 'Futures quote unavailable.';
  if (futBasisPts != null && futBasisPct != null) {
    if (futBasisPts < -5) {
      futScore = -15; futTone = 'loss';
      futNote = `Futures trading at discount (${fmtPts(futBasisPts, true)} pts / ${fmtPct(futBasisPct, true)}) — institutional short hedging / backwardation.`;
    } else if (futCarryAnnPct != null && futCarryAnnPct >= 10) {
      futScore = 12; futTone = 'profit';
      futNote = `Strong futures premium (+${fmtPts(futBasisPts)} pts, ${futCarryAnnPct.toFixed(2)}% ann. carry) signals long rollover demand.`;
    } else {
      futScore = 4; futTone = 'accent';
      futNote = `Normal fair-value carry (${fmtPts(futBasisPts, true)} pts / ${fmtPct(futBasisPct, true)} vs spot).`;
    }
  }
  pillars.push({ id: 'futures', label: 'Futures Basis', score: futScore, maxScore: 15, tone: futTone, detail: futNote });

  // Pillar 5: Dealer Gamma Regime (GEX)
  let gexTone = 'accent';
  let gexScore = 0;
  let gexNote = '';
  if (totalNetGexCr >= 50) {
    gexScore = 5; gexTone = 'profit';
    gexNote = `Positive Dealer Net GEX (+₹${totalNetGexCr.toFixed(0)} Cr/1%) — dealer hedging dampens swings and favors mean-reversion / iron-condor pinning.`;
  } else if (totalNetGexCr <= -50) {
    gexScore = -5; gexTone = 'loss';
    gexNote = `Negative Dealer Net GEX (−₹${Math.abs(totalNetGexCr).toFixed(0)} Cr/1%) — dealer hedging amplifies breakouts and accelerates directional trends.`;
  } else {
    gexNote = `Neutral Dealer Net GEX (${totalNetGexCr >= 0 ? '+' : '−'}₹${Math.abs(totalNetGexCr).toFixed(0)} Cr/1%) — low mechanical gamma pinning.`;
  }
  pillars.push({ id: 'gex', label: 'Dealer Gamma (GEX)', score: gexScore, maxScore: 10, tone: gexTone, detail: gexNote });

  // Pillar 6: IV Skew & India VIX Pricing
  let skewScore = 0;
  let skewTone = 'warn';
  let skewNote = 'Implied volatility skew balanced.';
  if (ivSkewPts != null) {
    if (ivSkewPts >= 2.5) {
      skewScore = -10; skewTone = 'loss';
      skewNote = `Steep Put Skew (+${ivSkewPts.toFixed(2)}% — 25Δ Put IV ${put25Iv?.toFixed(1)}% vs Call ${call25Iv?.toFixed(1)}%) shows elevated institutional downside hedging.`;
    } else if (ivSkewPts <= -1.5) {
      skewScore = 10; skewTone = 'profit';
      skewNote = `Call-Bid Skew (${ivSkewPts.toFixed(2)}% — 25Δ Call IV ${call25Iv?.toFixed(1)}% > Put ${put25Iv?.toFixed(1)}%) indicates upside chase / squeeze demand.`;
    } else {
      skewNote = `Balanced 25Δ Skew (${ivSkewPts >= 0 ? '+' : ''}${ivSkewPts.toFixed(2)}% · Put ${put25Iv?.toFixed(1)}% vs Call ${call25Iv?.toFixed(1)}%).`;
    }
  }
  pillars.push({ id: 'skew', label: 'IV Smile & Skew', score: skewScore, maxScore: 15, tone: skewTone, detail: skewNote });

  const compositeScore = clamp(pillars.reduce((a, p) => a + p.score, 0), -100, 100);
  let verdict = 'Range-Bound / Balanced';
  let verdictTone = 'warn';
  if (compositeScore >= 32) { verdict = 'Bullish Derivatives Bias'; verdictTone = 'profit'; }
  else if (compositeScore >= 14) { verdict = 'Mildly Bullish Tilt'; verdictTone = 'profit'; }
  else if (compositeScore <= -32) { verdict = 'Bearish Derivatives Bias'; verdictTone = 'loss'; }
  else if (compositeScore <= -14) { verdict = 'Mildly Bearish Tilt'; verdictTone = 'loss'; }
  else if (totalNetGexCr <= -80) { verdict = 'Negative-Gamma Breakout Watch'; verdictTone = 'accent'; }

  const vixRegime = vixLtp == null
    ? { label: 'VIX N/A', tone: 'muted', desc: 'India VIX unavailable.' }
    : vixLtp < 12
    ? { label: 'Low Vol / Complacent', tone: 'accent', desc: `India VIX ${vixLtp.toFixed(2)} — option premiums are cheap; debit spreads / long gamma have lower carry cost, while sudden vol spikes hurt naked sellers.` }
    : vixLtp <= 16.5
    ? { label: 'Normal Vol Regime', tone: 'profit', desc: `India VIX ${vixLtp.toFixed(2)} — healthy balanced pricing suitable for both defined-risk credit spreads outside OI walls and directional debit spreads.` }
    : vixLtp <= 22
    ? { label: 'Elevated Vol', tone: 'warn', desc: `India VIX ${vixLtp.toFixed(2)} — wide implied moves and rich extrinsic theta; favor hedged credit spreads over naked buying.` }
    : { label: 'High Fear / Event Vol', tone: 'loss', desc: `India VIX ${vixLtp.toFixed(2)} — extreme intraday swings; strict defined-risk positioning only.` };

  // =========================================================================
  // DEEP SPOT-DERIVED INSIGHTS ("What Can Be Derived From This Option Chain")
  // =========================================================================
  const derivedInsights = [];

  if (atmStraddle != null && expectedRangeLow != null && expectedRangeHigh != null) {
    derivedInsights.push({
      tag: 'Expected Move',
      tone: 'accent',
      title: `Market prices a ±${fmtPts(expectedMovePts)} pt (±${expectedMovePct?.toFixed(2) ?? '—'}%) implied expiry move from Spot ${fmtPts(safeSpot)}`,
      detail: `ATM ${atmStrike} Straddle trades at ₹${fmtPts(atmStraddle)} (${atmStraddlePct?.toFixed(2) ?? '—'}% of spot; CE ₹${fmtPts(atmCeLtp)} + PE ₹${fmtPts(atmPeLtp)}, ~₹${Math.round(atmStraddle * safeLot).toLocaleString('en-IN')}/lot). 0.85× Straddle band is ${fmtPts(expectedRangeLow)} to ${fmtPts(expectedRangeHigh)} (Straddle BE: ${fmtPts(straddleBeLow)} – ${fmtPts(straddleBeHigh)}).${oneSigmaMovePts != null ? ` Theoretical 1σ move: ±${fmtPts(oneSigmaMovePts)} pts (±${oneSigmaMovePct?.toFixed(2) ?? '—'}%).` : ''} Daily 1σ move: ±${fmtPts(dailyImpliedMovePts)} pts (±${dailyImpliedMovePct != null ? dailyImpliedMovePct.toFixed(2) : '—'}%).`,
    });
  }

  if (supportWall && resistanceWall) {
    const resDist = resistanceWall.distPts ?? 0;
    const supDist = supportWall.distPts ?? 0;
    const closeToRes = resistanceWall.distPct != null && Math.abs(resistanceWall.distPct) <= 0.60;
    const closeToSup = supportWall.distPct != null && Math.abs(supportWall.distPct) <= 0.60;
    const trapMsg = closeToRes
      ? (resDist < 0
        ? `Spot is already ${fmtPts(Math.abs(resDist))} pts (${fmtPct(Math.abs(resistanceWall.distPct))}) above Call Wall ${resistanceWall.strike} — active Call-writer short-covering pressure.`
        : `Spot is only ${fmtPts(resDist)} pts (${fmtPct(resistanceWall.distPct)}) below Call Wall ${resistanceWall.strike} — a sustained break above ${resistanceWall.strike} can force Call-writer short covering.`)
      : closeToSup
      ? (supDist < 0
        ? `Spot is already ${fmtPts(Math.abs(supDist))} pts (${fmtPct(Math.abs(supportWall.distPct))}) below Put Wall ${supportWall.strike} — active Put-writer liquidation risk.`
        : `Spot is only ${fmtPts(supDist)} pts (${fmtPct(supportWall.distPct)}) above Put Wall ${supportWall.strike} — a breakdown below ${supportWall.strike} risks Put-writer panic liquidation.`)
      : `Spot sits ${spotInOiRangePct}% across the ${supportWall.strike}–${resistanceWall.strike} OI corridor (${fmtPts(Math.abs(supDist))} pts ${supDist >= 0 ? 'above' : 'below'} support, ${fmtPts(Math.abs(resDist))} pts ${resDist >= 0 ? 'below' : 'above'} resistance).`;
    derivedInsights.push({
      tag: 'Key OI Walls & Trap Zone',
      tone: closeToRes ? 'loss' : closeToSup ? 'profit' : 'accent',
      title: `Institutional Guardrails: Support ${supportWall.strike} (${fmtOiShort(supportWall.oi)}) ↔ Resistance ${resistanceWall.strike} (${fmtOiShort(resistanceWall.oi)})`,
      detail: `${trapMsg}${secondarySupport ? ` Next Put cushion at ${secondarySupport.strike}.` : ''}${secondaryResistance ? ` Next Call cap at ${secondaryResistance.strike}.` : ''}`,
    });
  }

  if (maxPainStrike != null) {
    derivedInsights.push({
      tag: 'Max Pain Magnet',
      tone: maxPainDistPct > 0.35 ? 'profit' : maxPainDistPct < -0.35 ? 'loss' : 'warn',
      title: `Max Pain at ${maxPainStrike} (${fmtPts(maxPainDistPts, true)} pts / ${fmtPct(maxPainDistPct, true)} vs Spot)`,
      detail: `Option writers suffer minimum aggregate payout if ${spec.label} settles near ${maxPainStrike} on ${expiry} (${dte.toFixed(1)}d left). ${
        Math.abs(maxPainDistPct ?? 0) <= 0.35
          ? 'Spot is already in the pinning zone — expect choppy mean-reversion unless a macro catalyst breaks an OI wall.'
          : maxPainDistPts > 0
          ? 'Max Pain sits meaningfully above spot, creating gentle upside dip-buying support into expiry.'
          : 'Max Pain sits meaningfully below spot, creating overhead supply pressure on bounces into expiry.'
      }`,
    });
  }

  derivedInsights.push({
    tag: 'Dealer Gamma & Tape Behavior',
    tone: gexTone,
    title: totalNetGexCr >= 50
      ? `Positive Gamma (+₹${totalNetGexCr.toFixed(0)} Cr) favors Volatility Compression & Pinning`
      : totalNetGexCr <= -50
      ? `Negative Gamma (−₹${Math.abs(totalNetGexCr).toFixed(0)} Cr) warns of Trend Expansion & Whipsaws`
      : `Balanced Dealer Gamma (${totalNetGexCr >= 0 ? '+' : '−'}₹${Math.abs(totalNetGexCr).toFixed(0)} Cr)`,
    detail: `${gexNote}${peakPosGex && peakPosGex.netGexCr > 0 ? ` Strongest pinning magnet: ${peakPosGex.strike} (+₹${peakPosGex.netGexCr.toFixed(1)} Cr).` : ''}${gammaFlipStrike ? ` Gamma Flip level near ${gammaFlipStrike}.` : ''}`,
  });

  if (atmIvPct != null || vixLtp != null) {
    const ivSpread = atmIvPct != null && vixLtp != null ? roundN(atmIvPct - vixLtp, 2) : null;
    derivedInsights.push({
      tag: 'Volatility, Skew & Theta Decay',
      tone: vixRegime.tone,
      title: `ATM IV ${atmIvPct != null ? `${atmIvPct.toFixed(2)}%` : '—'} vs India VIX ${vixLtp != null ? vixLtp.toFixed(2) : '—'}${ivSpread != null ? ` (${ivSpread >= 0 ? '+' : ''}${ivSpread.toFixed(2)}% spread)` : ''}`,
      detail: `${vixRegime.desc} ${skewNote}${atmThetaPerDay != null ? ` ATM Straddle decays ~₹${fmtPts(atmThetaPerDay)}/day (~₹${Math.round(atmThetaPerDay * safeLot).toLocaleString('en-IN')}/lot/day).` : ''}`,
    });
  }

  if (futLtp != null || syntheticForward != null) {
    derivedInsights.push({
      tag: 'Futures Basis & Parity',
      tone: futTone,
      title: futLtp != null
        ? `${future.tradingsymbol || 'Nearest Future'} at ${fmtPts(futLtp)} (${fmtPts(futBasisPts, true)} pts / ${fmtPct(futBasisPct, true)} basis)`
        : `Synthetic ATM Forward at ${fmtPts(syntheticForward)}`,
      detail: `${futNote}${syntheticForward != null && safeSpot > 0 ? ` Put-Call Parity synthetic forward implies ${fmtPts(syntheticForward)} (${fmtPts(syntheticForward - safeSpot, true)} pts vs spot).` : ''}${topFreshPutWriter || topFreshCallWriter ? ` Active fresh writing: ${topFreshPutWriter ? `Put ${topFreshPutWriter.strike} (+${fmtOiShort(topFreshPutWriter.pe?.chgOi)})` : ''}${topFreshPutWriter && topFreshCallWriter ? ' · ' : ''}${topFreshCallWriter ? `Call ${topFreshCallWriter.strike} (+${fmtOiShort(topFreshCallWriter.ce?.chgOi)})` : ''}.` : ''}`,
    });
  }

  // =========================================================================
  // DERIVED ANALYTICAL PLAYBOOKS (Read-only educational archetypes anchored to live strikes)
  // =========================================================================
  const rowByStrike = new Map(enrichedRows.map((r) => [r.strike, r]));
  const findNearestStrikeRow = (targetK) => {
    if (!enrichedRows.length) return null;
    let best = enrichedRows[0];
    let bestD = Math.abs(best.strike - targetK);
    for (let i = 1; i < enrichedRows.length; i += 1) {
      const d = Math.abs(enrichedRows[i].strike - targetK);
      if (d < bestD) { best = enrichedRows[i]; bestD = d; }
    }
    return best;
  };

  const playbooks = [];
  if (atmRow && supportWall && resistanceWall) {
    const spreadWidth = spec.strikeStep * 4; // 200 pts Nifty, 400 pts BankNifty
    // 1. Bullish Setup (Bull Call Spread anchored on Spot/Resistance)
    const bullShortRow = findNearestStrikeRow(Math.min(resistanceWall.strike, atmRow.strike + spreadWidth));
    const bullSpan = bullShortRow ? bullShortRow.strike - atmRow.strike : 0;
    const bullDebit = bullSpan > 0 && atmRow.ce?.ltp > 0 && bullShortRow.ce?.ltp > 0
      ? roundN(atmRow.ce.ltp - bullShortRow.ce.ltp, 2)
      : null;
    const bullValid = bullDebit != null && bullDebit > 0 && bullDebit < bullSpan;
    playbooks.push({
      id: 'bullish',
      bias: 'Bullish Continuation / Reclaim',
      tone: 'profit',
      archetype: bullValid ? `Bull Call Spread (${atmRow.strike} CE / ${bullShortRow.strike} CE)` : `Long Call / Bull Put above ${supportWall.strike}`,
      trigger: `Sustained hold above Spot ${fmtPts(safeSpot)} or breakout > Call Wall ${resistanceWall.strike}`,
      target: `${resistanceWall.strike}${secondaryResistance ? ` → ${secondaryResistance.strike}` : ''}`,
      invalidation: `Close below Put Wall ${supportWall.strike}`,
      metrics: bullValid
        ? `Est. Debit ₹${fmtPts(bullDebit)} (₹${Math.round(bullDebit * safeLot).toLocaleString('en-IN')}/lot) · Max Reward ₹${fmtPts(bullSpan - bullDebit)} · BE ${fmtPts(atmRow.strike + bullDebit)}`
        : `Anchored to Put support ${supportWall.strike} (${fmtOiShort(supportWall.oi)} OI) targeting ${resistanceWall.strike}.`,
    });

    // 2. Bearish Setup (Bear Put Spread anchored toward Support Wall)
    const bearShortRow = findNearestStrikeRow(Math.max(supportWall.strike, atmRow.strike - spreadWidth));
    const bearSpan = bearShortRow ? atmRow.strike - bearShortRow.strike : 0;
    const bearDebit = bearSpan > 0 && atmRow.pe?.ltp > 0 && bearShortRow.pe?.ltp > 0
      ? roundN(atmRow.pe.ltp - bearShortRow.pe.ltp, 2)
      : null;
    const bearValid = bearDebit != null && bearDebit > 0 && bearDebit < bearSpan;
    playbooks.push({
      id: 'bearish',
      bias: 'Bearish Rejection / Breakdown',
      tone: 'loss',
      archetype: bearValid ? `Bear Put Spread (${atmRow.strike} PE / ${bearShortRow.strike} PE)` : `Bear Call Spread below ${resistanceWall.strike}`,
      trigger: `Rejection near Call Wall ${resistanceWall.strike} or breakdown < ${atmRow.strike}`,
      target: `${supportWall.strike}${secondarySupport ? ` → ${secondarySupport.strike}` : ''}`,
      invalidation: `Sustained break above Call Wall ${resistanceWall.strike}`,
      metrics: bearValid
        ? `Est. Debit ₹${fmtPts(bearDebit)} (₹${Math.round(bearDebit * safeLot).toLocaleString('en-IN')}/lot) · Max Reward ₹${fmtPts(bearSpan - bearDebit)} · BE ${fmtPts(atmRow.strike - bearDebit)}`
        : `Anchored below Call Wall ${resistanceWall.strike} (${fmtOiShort(resistanceWall.oi)} OI) targeting ${supportWall.strike}.`,
    });

    // 3. Range / Theta Setup (Iron Condor anchored to Implied Move / near-spot OI Walls)
    const expMove = expectedMovePts ?? (spec.strikeStep * 4);
    const maxShortDist = Math.max(expMove * 1.45, spec.strikeStep * 4);
    const idealPutK = Math.floor((safeSpot - expMove) / spec.strikeStep) * spec.strikeStep;
    const idealCallK = Math.ceil((safeSpot + expMove) / spec.strikeStep) * spec.strikeStep;
    const shortPutK = supportWall.strike <= atmRow.strike - spec.strikeStep * 2 && (safeSpot - supportWall.strike) <= maxShortDist
      ? supportWall.strike
      : Math.min(atmRow.strike - spec.strikeStep * 2, idealPutK);
    const shortCallK = resistanceWall.strike >= atmRow.strike + spec.strikeStep * 2 && (resistanceWall.strike - safeSpot) <= maxShortDist
      ? resistanceWall.strike
      : Math.max(atmRow.strike + spec.strikeStep * 2, idealCallK);
    const spRow = rowByStrike.get(shortPutK) || findNearestStrikeRow(shortPutK);
    const scRow = rowByStrike.get(shortCallK) || findNearestStrikeRow(shortCallK);
    const lpRow = findNearestStrikeRow((spRow?.strike ?? shortPutK) - spreadWidth);
    const lcRow = findNearestStrikeRow((scRow?.strike ?? shortCallK) + spreadWidth);
    const orderedCondor = Boolean(lpRow && spRow && scRow && lcRow && lpRow.strike < spRow.strike && spRow.strike < scRow.strike && scRow.strike < lcRow.strike);
    const putSpreadCredit = orderedCondor && spRow.pe?.ltp > 0 && lpRow.pe?.ltp > 0 ? spRow.pe.ltp - lpRow.pe.ltp : null;
    const callSpreadCredit = orderedCondor && scRow.ce?.ltp > 0 && lcRow.ce?.ltp > 0 ? scRow.ce.ltp - lcRow.ce.ltp : null;
    const minWingWidth = orderedCondor ? Math.min(spRow.strike - lpRow.strike, lcRow.strike - scRow.strike) : 0;
    const condorCredit = putSpreadCredit != null && callSpreadCredit != null && putSpreadCredit > 0 && callSpreadCredit > 0
      ? roundN(putSpreadCredit + callSpreadCredit, 2)
      : null;
    const condorValid = orderedCondor && condorCredit != null && condorCredit > 0 && condorCredit < minWingWidth;
    playbooks.push({
      id: 'range',
      bias: totalNetGexCr >= 0 ? 'Range-Bound / Theta Pin (Favored by +GEX)' : 'Defined-Risk Range (Caution: −GEX)',
      tone: 'accent',
      archetype: condorValid
        ? `Iron Condor (${lpRow.strike}/${spRow.strike} PE · ${scRow.strike}/${lcRow.strike} CE)`
        : `Short Strangle Corridor (${supportWall.strike} PE · ${resistanceWall.strike} CE)`,
      trigger: `Spot stays inside ${condorValid ? spRow.strike : supportWall.strike} – ${condorValid ? scRow.strike : resistanceWall.strike} corridor near Max Pain ${maxPainStrike ?? atmRow.strike}`,
      target: `Theta decay toward Max Pain ${maxPainStrike ?? atmRow.strike}`,
      invalidation: `Breakout outside ${condorValid ? spRow.strike : supportWall.strike} or ${condorValid ? scRow.strike : resistanceWall.strike} wall`,
      metrics: condorValid
        ? `Est. Net Credit ₹${fmtPts(condorCredit)} (₹${Math.round(condorCredit * safeLot).toLocaleString('en-IN')}/lot) · Breakevens ${fmtPts(spRow.strike - condorCredit)} – ${fmtPts(scRow.strike + condorCredit)}`
        : `Short corridor anchored near OI Walls (${supportWall.strike} PE / ${resistanceWall.strike} CE).`,
    });
  }

  return {
    symbol: symKey,
    label: spec.label,
    strikeStep: spec.strikeStep,
    lotSize: safeLot,
    expiry,
    daysToExpiry: dte,
    oiChangeBasis,
    spot: {
      ltp: safeSpot,
      prevClose: safeSpotPrev != null ? roundN(safeSpotPrev, 2) : null,
      open: roundN(optNum(spotOpen), 2),
      high: roundN(optNum(spotHigh), 2),
      low: roundN(optNum(spotLow), 2),
      change: spotChange,
      changePct: spotChangePct,
    },
    future: futLtp != null
      ? {
          tradingsymbol: String(future.tradingsymbol || ''),
          expiry: String(future.expiry || ''),
          ltp: futLtp,
          oi: Math.max(0, Math.round(optNum(future.oi) ?? 0)),
          volume: Math.max(0, Math.round(optNum(future.volume) ?? 0)),
          basisPts: futBasisPts,
          basisPct: futBasisPct,
          carryAnnPct: futCarryAnnPct,
        }
      : null,
    vix: {
      ltp: vixLtp,
      change: vixChange,
      regime: vixRegime,
    },
    summary: {
      atmStrike,
      atmCeLtp,
      atmPeLtp,
      atmStraddle,
      atmStraddlePct,
      expectedMovePts,
      expectedMovePct,
      oneSigmaMovePts,
      oneSigmaMovePct,
      expectedRangeLow,
      expectedRangeHigh,
      straddleBeLow,
      straddleBeHigh,
      syntheticForward,
      atmThetaPerDay,
      atmIvPct,
      dailyImpliedMovePct,
      dailyImpliedMovePts,
      put25Iv,
      call25Iv,
      ivSkewPts,
      totalCallOi,
      totalPutOi,
      totalCallVol,
      totalPutVol,
      totalCallChgOi: hasChgOi ? totalCallChgOi : null,
      totalPutChgOi: hasChgOi ? totalPutChgOi : null,
      pcrOi,
      pcrNear,
      pcrVolume,
      pcrChgOi,
      maxPainStrike,
      maxPainDistPts,
      maxPainDistPct,
      resistanceWall,
      secondaryResistance,
      supportWall,
      secondarySupport,
      spotInOiRangePct,
      totalNetGexCr,
      peakPosGex,
      peakNegGex,
      gammaFlipStrike,
      compositeScore,
      verdict,
      verdictTone,
    },
    pillars,
    derivedInsights,
    playbooks,
    maxPainCurve,
    rows: enrichedRows,
  };
}

/**
 * Format an Option Chain Deep Analysis report as clean Markdown for export.
 */
export function formatOptionChainMarkdown(analysis) {
  if (!analysis || typeof analysis !== 'object') return '';
  const s = analysis.summary || {};
  const sp = analysis.spot || {};
  const netGexNum = optNum(s.totalNetGexCr) ?? 0;
  const lines = [
    `# ${analysis.label || analysis.symbol} Option Chain Deep Analysis — Expiry ${analysis.expiry || ''}`,
    '',
    `- **Spot Price:** ${fmtPts(sp.ltp)} (${fmtPts(sp.change, true)} / ${fmtPct(sp.changePct, true)}) · **Lot Size:** ${analysis.lotSize} · **DTE:** ${analysis.daysToExpiry}d`,
    ...(analysis.future ? [`- **Nearest Future (${analysis.future.tradingsymbol}):** ${fmtPts(analysis.future.ltp)} (Basis ${fmtPts(analysis.future.basisPts, true)} pts / ${fmtPct(analysis.future.basisPct, true)})`] : []),
    `- **Composite Derivatives Bias:** **${s.verdict || '—'}** (Score ${s.compositeScore >= 0 ? '+' : ''}${s.compositeScore ?? 0}/100)`,
    `- **OI PCR:** Overall ${s.pcrOi != null ? s.pcrOi.toFixed(2) : '—'} · Near-Spot (±8) ${s.pcrNear != null ? s.pcrNear.toFixed(2) : '—'} · Volume PCR ${s.pcrVolume != null ? s.pcrVolume.toFixed(2) : '—'}`,
    `- **Key Levels:** Support Wall **${s.supportWall?.strike ?? '—'}** (${fmtOiShort(s.supportWall?.oi)}) · Max Pain **${s.maxPainStrike ?? '—'}** (${fmtPts(s.maxPainDistPts, true)} pts) · Resistance Wall **${s.resistanceWall?.strike ?? '—'}** (${fmtOiShort(s.resistanceWall?.oi)})`,
    `- **ATM ${s.atmStrike ?? '—'} Straddle & Implied Move:** ₹${fmtPts(s.atmStraddle)} (±${fmtPts(s.expectedMovePts)} pts / ±${s.expectedMovePct != null ? s.expectedMovePct.toFixed(2) : '—'}% → **${fmtPts(s.expectedRangeLow)} – ${fmtPts(s.expectedRangeHigh)}**)`,
    `- **Volatility & Gamma:** ATM IV ${s.atmIvPct != null ? `${s.atmIvPct.toFixed(2)}%` : '—'} · India VIX ${analysis.vix?.ltp != null ? analysis.vix.ltp.toFixed(2) : '—'} · 25Δ Skew ${s.ivSkewPts != null ? `${s.ivSkewPts >= 0 ? '+' : ''}${s.ivSkewPts.toFixed(2)}%` : '—'} · Dealer Net GEX ${netGexNum >= 0 ? '+' : '−'}₹${Math.abs(netGexNum).toFixed(0)} Cr`,
    '',
    '## What Can Be Derived From Current Spot & Chain',
    ...(analysis.derivedInsights || []).map((ins) => `- **[${ins.tag}] ${ins.title}** — ${ins.detail}`),
    '',
    '## Derived Analytical Paybooks (Educational · Read-Only)',
    ...(analysis.playbooks || []).map((pb) => `- **${pb.bias} (${pb.archetype})**: Trigger: ${pb.trigger} | Target: ${pb.target} | Invalidation: ${pb.invalidation} | ${pb.metrics}`),
    '',
    '## Option Chain Snapshot (Near-Spot Strikes)',
    '| Call OI | Call IV | Call Δ | Call LTP | **Strike** | Put LTP | Put Δ | Put IV | Put OI | Net GEX (₹Cr) |',
    '| ---: | ---: | ---: | ---: | :---: | ---: | ---: | ---: | ---: | ---: |',
    ...(analysis.rows || []).map((r) => (
      `| ${fmtOiShort(r.ce?.oi)} | ${r.ce?.iv != null ? `${r.ce.iv.toFixed(1)}%` : '—'} | ${r.ce?.delta != null ? r.ce.delta.toFixed(2) : '—'} | ${fmtPts(r.ce?.ltp)} | **${r.strike}${r.isAtm ? ' (ATM)' : ''}** | ${fmtPts(r.pe?.ltp)} | ${r.pe?.delta != null ? r.pe.delta.toFixed(2) : '—'} | ${r.pe?.iv != null ? `${r.pe.iv.toFixed(1)}%` : '—'} | ${fmtOiShort(r.pe?.oi)} | ${r.netGexCr >= 0 ? '+' : '−'}${Math.abs(r.netGexCr).toFixed(1)} |`
    )),
    '',
    '*For analytical and educational use only — not SEBI-registered investment advice.*',
    '',
  ];
  return lines.join('\n');
}
