/**
 * Read-Only Portfolio Hedging & Options Payoff Engine (Black-Scholes + Greeks).
 * Purely analytical — zero order placement, preserving Meridian's read-only posture.
 */

import { finiteOr } from './planningMath.js';

function normPdf(x) {
  return Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI);
}

// Abramowitz & Stegun 7.1.26 approximation (accuracy ~7.5e-8)
export function normCdf(x) {
  if (!Number.isFinite(x)) return x > 0 ? 1 : x < 0 ? 0 : 0.5;
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x) / Math.sqrt(2);
  const t = 1 / (1 + 0.3275911 * ax);
  const poly =
    (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t);
  const erf = 1 - poly * Math.exp(-ax * ax);
  return 0.5 * (1 + sign * erf);
}

export function blackScholes({
  spot = 1000,
  strike = 1000,
  daysToExpiry = 30,
  rate = 0.065,
  vol = 0.22,
  type = 'call',
} = {}) {
  const S = Math.min(1e9, Math.max(0.01, finiteOr(spot, 1000)));
  const K = Math.min(1e9, Math.max(0.01, finiteOr(strike, 1000)));
  const dte = Math.max(0, Math.min(3650, finiteOr(daysToExpiry, 30)));
  const r = Math.max(-0.2, Math.min(0.5, finiteOr(rate, 0.065)));
  const sigma = Math.max(0.01, Math.min(5.0, finiteOr(vol, 0.22)));
  const isCall = type !== 'put';
  const intrinsic = isCall ? Math.max(0, S - K) : Math.max(0, K - S);

  if (dte === 0) {
    const delta = isCall ? (S > K ? 1 : S < K ? 0 : 0.5) : (S < K ? -1 : S > K ? 0 : -0.5);
    return {
      type: isCall ? 'call' : 'put',
      price: Number(intrinsic.toFixed(2)),
      intrinsic: Number(intrinsic.toFixed(2)),
      timeValue: 0,
      delta,
      gamma: 0,
      thetaPerDay: 0,
      vegaPerPct: 0,
    };
  }

  const T = dte / 365;
  const sqrtT = Math.sqrt(T);

  const d1 = (Math.log(S / K) + (r + 0.5 * sigma * sigma) * T) / (sigma * sqrtT);
  const d2 = d1 - sigma * sqrtT;
  const disc = Math.exp(-r * T);
  const pdfD1 = normPdf(d1);

  const price = isCall
    ? S * normCdf(d1) - K * disc * normCdf(d2)
    : K * disc * normCdf(-d2) - S * normCdf(-d1);
  const delta = isCall ? normCdf(d1) : normCdf(d1) - 1;
  const gamma = pdfD1 / (S * sigma * sqrtT);
  const thetaAnnual = isCall
    ? -(S * pdfD1 * sigma) / (2 * sqrtT) - r * K * disc * normCdf(d2)
    : -(S * pdfD1 * sigma) / (2 * sqrtT) + r * K * disc * normCdf(-d2);
  const thetaPerDay = thetaAnnual / 365;
  const vegaPerPct = (S * pdfD1 * sqrtT) / 100;

  return {
    type: isCall ? 'call' : 'put',
    price: Number(Math.max(0, price).toFixed(2)),
    intrinsic: Number(intrinsic.toFixed(2)),
    timeValue: Number(Math.max(0, price - intrinsic).toFixed(2)),
    delta: Number(delta.toFixed(4)) || 0,
    gamma: Number(gamma.toFixed(8)) || 0,
    thetaPerDay: Number(thetaPerDay.toFixed(2)) || 0,
    vegaPerPct: Number(vegaPerPct.toFixed(2)) || 0,
  };
}

export function computeStrategyPayoff({
  strategy = 'covered_call', // 'covered_call' | 'protective_put' | 'collar'
  spot = 1000,
  qty = 100,
  callStrike = 1060,
  putStrike = 940,
  daysToExpiry = 30,
  vol = 0.24,
  rate = 0.065,
} = {}) {
  const S = Math.min(1e9, Math.max(0.01, finiteOr(spot, 1000)));
  const q = Math.min(1e9, Math.max(1, finiteOr(qty, 100)));
  const cStrike = Math.min(1e9, Math.max(0.01, finiteOr(callStrike, S * 1.06)));
  const pStrike = Math.min(1e9, Math.max(0.01, finiteOr(putStrike, S * 0.94)));
  const dte = Math.max(1, Math.min(365, Math.round(finiteOr(daysToExpiry, 30))));

  const callBs = blackScholes({ spot: S, strike: cStrike, daysToExpiry: dte, rate, vol, type: 'call' });
  const putBs = blackScholes({ spot: S, strike: pStrike, daysToExpiry: dte, rate, vol, type: 'put' });

  const points = [];
  for (let i = -25; i <= 25; i += 2.5) {
    const px = Number((S * (1 + i / 100)).toFixed(2));
    const stockPnl = (px - S) * q;
    let optPnl = 0;
    if (strategy === 'covered_call') {
      optPnl = (callBs.price - Math.max(0, px - cStrike)) * q;
    } else if (strategy === 'protective_put') {
      optPnl = (Math.max(0, pStrike - px) - putBs.price) * q;
    } else {
      // Zero/low-cost collar: long stock + long put + short call
      optPnl = (Math.max(0, pStrike - px) - putBs.price + callBs.price - Math.max(0, px - cStrike)) * q;
    }
    points.push({
      movePct: i,
      expiryPrice: px,
      stockOnlyPnl: Math.round(stockPnl) || 0,
      hedgedPnl: Math.round(stockPnl + optPnl) || 0,
    });
  }

  const positionVal = S * q;
  let netOptionCashflow = 0;
  let breakeven = S;
  let maxProfit = null;
  let maxLoss = null;
  let annualizedYieldPct = null;

  if (strategy === 'covered_call') {
    netOptionCashflow = callBs.price * q; // credit
    breakeven = Number(Math.max(0, S - callBs.price).toFixed(2));
    maxProfit = Math.round((cStrike - S + callBs.price) * q) || 0;
    maxLoss = Math.round(-((S - callBs.price) * q)) || 0;
    annualizedYieldPct = Number(((callBs.price / S) * (365 / dte) * 100).toFixed(1));
  } else if (strategy === 'protective_put') {
    netOptionCashflow = -putBs.price * q; // debit
    breakeven = Number((S + putBs.price).toFixed(2));
    maxLoss = Math.round(-((S - pStrike + putBs.price) * q)) || 0;
  } else {
    netOptionCashflow = (callBs.price - putBs.price) * q;
    const netCreditPerSh = callBs.price - putBs.price;
    if (pStrike <= cStrike) {
      const rawBe = Number(Math.max(0, S - netCreditPerSh).toFixed(2));
      breakeven = rawBe >= pStrike && rawBe <= cStrike ? rawBe : null;
      maxProfit = Math.round((cStrike - S + netCreditPerSh) * q) || 0;
      maxLoss = Math.round((pStrike - S + netCreditPerSh) * q) || 0;
    } else {
      // Inverted collar (pStrike > cStrike): payoff slopes down from cStrike to pStrike
      const rawBe = Number((pStrike + cStrike - S + netCreditPerSh).toFixed(2));
      breakeven = rawBe >= cStrike && rawBe <= pStrike ? rawBe : null;
      maxProfit = Math.round((pStrike - S + netCreditPerSh) * q) || 0;
      maxLoss = Math.round((cStrike - S + netCreditPerSh) * q) || 0;
    }
  }

  return {
    strategy,
    positionVal: Math.round(positionVal),
    callBs,
    putBs,
    netOptionCashflow: Math.round(netOptionCashflow) || 0,
    costOrCreditPct: Number(((netOptionCashflow / positionVal) * 100).toFixed(2)) || 0,
    breakeven,
    maxProfit,
    maxLoss,
    annualizedYieldPct,
    points,
  };
}

export function computePortfolioBetaHedge({
  portfolioValue = 4_000_000,
  portfolioBeta = 1.05,
  indexSpot = 24500,
  indexLotSize = 65,
  putOtmPct = 5, // 5% OTM put (0 = ATM)
  daysToExpiry = 60,
  indexVol = 0.16,
  rate = 0.065,
} = {}) {
  const pv = Math.min(1e14, Math.max(0, finiteOr(portfolioValue, 0)));
  const beta = Math.max(0.2, Math.min(2.5, finiteOr(portfolioBeta, 1)));
  const idx = Math.min(1e9, Math.max(100, finiteOr(indexSpot, 24500)));
  const lot = Math.min(1e6, Math.max(1, Math.round(finiteOr(indexLotSize, 65))));
  const otm = Math.max(0, Math.min(25, finiteOr(putOtmPct, 5)));
  const dte = Math.max(1, Math.min(365, Math.round(finiteOr(daysToExpiry, 60))));
  const strike = Math.max(50, Math.round((idx * (1 - otm / 100)) / 50) * 50);

  const putBs = blackScholes({ spot: idx, strike, daysToExpiry: dte, rate, vol: indexVol, type: 'put' });
  const notionalPerLot = idx * lot;
  const rawLots = notionalPerLot > 0 ? (pv * beta) / notionalPerLot : 0;
  const lotsNeeded = pv > 0 ? Math.max(1, Math.round(rawLots)) : 0;
  const totalPremium = Math.round(lotsNeeded * lot * putBs.price);
  const premiumPct = pv > 0 ? Number(((totalPremium / pv) * 100).toFixed(2)) : 0;
  const annualizedCostPct = Number((premiumPct * (365 / dte)).toFixed(1));

  const shockScenarios = [-5, -10, -15, -20, -30].map((idxDrop) => {
    const idxAtExp = idx * (1 + idxDrop / 100);
    const unhedgedPnl = Math.round(pv * (idxDrop / 100) * beta) || 0;
    const putPayoff = Math.round(lotsNeeded * lot * Math.max(0, strike - idxAtExp) - totalPremium) || 0;
    const hedgedPnl = (unhedgedPnl + putPayoff) || 0;
    return {
      idxDrop,
      unhedgedPnl,
      putPayoff,
      hedgedPnl,
      unhedgedPct: Number((idxDrop * beta).toFixed(1)) || 0,
      hedgedPct: pv > 0 ? (Number(((hedgedPnl / pv) * 100).toFixed(1)) || 0) : 0,
    };
  });

  return {
    portfolioValue: Math.round(pv),
    portfolioBeta: beta,
    indexSpot: idx,
    strike,
    indexLotSize: lot,
    lotsNeeded,
    putPrice: putBs.price,
    putDelta: putBs.delta,
    totalPremium,
    premiumPct,
    annualizedCostPct,
    shockScenarios,
  };
}
