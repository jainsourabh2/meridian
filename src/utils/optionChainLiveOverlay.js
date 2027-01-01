/**
 * Pure real-time WebSocket tick overlay for Nifty 50 & BankNifty Option Chain.
 * Applies live Spot, Nearest Future, India VIX, and per-strike CE/PE WebSocket ticks
 * (LTP, OHLC, Volume, OI, Bid/Ask) onto the Option Chain analysis without mutating inputs.
 */
import { optNum } from './safePrimitives.js';

function roundN(v, digits = 2) {
  const n = optNum(v);
  if (n == null) return null;
  const f = 10 ** digits;
  const r = Math.round(n * f) / f;
  return Object.is(r, -0) ? 0 : r;
}

function tickIso(t) {
  if (!t) return null;
  if (typeof t.updatedAt === 'string' && t.updatedAt) return t.updatedAt;
  const ms = optNum(t.ts);
  if (ms != null && ms > 1e11) {
    try { return new Date(ms).toISOString(); } catch {}
  }
  return null;
}

function latestIso(a, b) {
  if (!a) return b || null;
  if (!b) return a;
  return a >= b ? a : b;
}

function overlayLeg(leg, tick, liveSpot, type) {
  if (!leg || !tick) return { leg, updated: false, ts: null };
  const ltp = roundN(optNum(tick.ltp), 2);
  if (ltp == null || ltp <= 0) return { leg, updated: false, ts: null };

  const prevClose = optNum(leg.prevClose) ?? optNum(tick.close);
  const change = prevClose != null && prevClose > 0 ? roundN(ltp - prevClose, 2) : leg.change;
  const changePct = prevClose != null && prevClose > 0 && change != null
    ? roundN((change / prevClose) * 100, 2)
    : leg.changePct;

  const nextOiRaw = optNum(tick.oi);
  const oi = nextOiRaw != null && nextOiRaw >= 0 ? Math.round(nextOiRaw) : leg.oi;
  const prevOi = optNum(leg.prevOi);
  const chgOi = prevOi != null ? Math.round(oi - prevOi) : leg.chgOi;
  const chgOiPct = prevOi != null && prevOi > 0 && chgOi != null
    ? roundN((chgOi / prevOi) * 100, 2)
    : leg.chgOiPct;

  const nextVolRaw = optNum(tick.volume);
  const volume = nextVolRaw != null && nextVolRaw >= 0 ? Math.max(leg.volume || 0, Math.round(nextVolRaw)) : leg.volume;

  const bid = roundN(optNum(tick.bid) ?? leg.bid, 2);
  const ask = roundN(optNum(tick.ask) ?? leg.ask, 2);
  const spreadPct = bid != null && ask != null && bid > 0 && ask >= bid
    ? roundN(((ask - bid) / ((ask + bid) / 2)) * 100, 2)
    : leg.spreadPct;

  const spotVal = optNum(liveSpot);
  const strike = optNum(leg.strike);
  const intrinsic = spotVal != null && strike != null
    ? (roundN(type === 'call' ? Math.max(0, spotVal - strike) : Math.max(0, strike - spotVal), 2) ?? leg.intrinsic)
    : leg.intrinsic;
  const timeValue = roundN(Math.max(0, ltp - (intrinsic ?? 0)), 2) ?? leg.timeValue;

  const ts = tickIso(tick);
  return {
    updated: true,
    ts,
    leg: {
      ...leg,
      ltp,
      change,
      changePct,
      oi,
      chgOi,
      chgOiPct,
      volume,
      bid,
      ask,
      spreadPct,
      intrinsic,
      timeValue,
      wsLive: true,
      wsUpdatedAt: ts,
    },
  };
}

/**
 * Overlay live WebSocket ticks onto a computed Option Chain analysis object.
 * Returns the original `analysis` unchanged if no matching WebSocket ticks are present.
 */
export function applyLiveTicksToOptionChain(analysis, liveTicks, wsMeta = null) {
  if (!analysis || !liveTicks || typeof liveTicks !== 'object') return analysis;
  const sym = String(analysis.symbol || 'NIFTY').toUpperCase() === 'BANKNIFTY' ? 'BANKNIFTY' : 'NIFTY';
  const spotKey = wsMeta?.spotKey || `OC:SPOT:${sym}`;
  const vixKey = wsMeta?.vixKey || 'OC:VIX';
  const futKey = wsMeta?.futureKey || `OC:FUT:${sym}`;
  const strikePrefix = wsMeta?.strikePrefix || 'OC:OPT:';

  const spotTick = Object.hasOwn(liveTicks, spotKey) ? liveTicks[spotKey] : null;
  const vixTick = Object.hasOwn(liveTicks, vixKey) ? liveTicks[vixKey] : null;
  const futTick = Object.hasOwn(liveTicks, futKey) ? liveTicks[futKey] : null;

  let lastTickAt = null;

  // 1. Live Spot
  let spot = analysis.spot || {};
  let spotLive = false;
  const spotTickLtp = roundN(optNum(spotTick?.ltp), 2);
  if (spotTickLtp != null && spotTickLtp > 0) {
    spotLive = true;
    const prevClose = optNum(spot.prevClose) ?? optNum(spotTick.close);
    const change = prevClose != null && prevClose > 0 ? roundN(spotTickLtp - prevClose, 2) : spot.change;
    const changePct = prevClose != null && prevClose > 0 && change != null
      ? roundN((change / prevClose) * 100, 2)
      : spot.changePct;
    const high = roundN(Math.max(optNum(spot.high) ?? spotTickLtp, optNum(spotTick.high) ?? spotTickLtp, spotTickLtp), 2);
    const low = roundN(Math.min(optNum(spot.low) ?? spotTickLtp, optNum(spotTick.low) ?? spotTickLtp, spotTickLtp), 2);
    const ts = tickIso(spotTick);
    lastTickAt = latestIso(lastTickAt, ts);
    spot = {
      ...spot,
      ltp: spotTickLtp,
      change,
      changePct,
      high,
      low,
      wsLive: true,
      wsUpdatedAt: ts,
    };
  }
  const effSpot = optNum(spot.ltp);

  // 2. Live Nearest Future
  let future = analysis.future || null;
  let futureLive = false;
  const futTickLtp = roundN(optNum(futTick?.ltp), 2);
  if (future && futTickLtp != null && futTickLtp > 0) {
    futureLive = true;
    const basisPts = effSpot != null && effSpot > 0 ? roundN(futTickLtp - effSpot, 2) : future.basisPts;
    const basisPct = effSpot != null && effSpot > 0 && basisPts != null
      ? roundN((basisPts / effSpot) * 100, 2)
      : future.basisPct;
    const futOi = optNum(futTick.oi);
    const futVol = optNum(futTick.volume);
    const ts = tickIso(futTick);
    lastTickAt = latestIso(lastTickAt, ts);
    future = {
      ...future,
      ltp: futTickLtp,
      basisPts,
      basisPct,
      ...(futOi != null && futOi >= 0 ? { oi: Math.round(futOi) } : {}),
      ...(futVol != null && futVol >= 0 ? { volume: Math.max(future.volume || 0, Math.round(futVol)) } : {}),
      wsLive: true,
      wsUpdatedAt: ts,
    };
  } else if (future && spotLive && effSpot != null && effSpot > 0 && optNum(future.ltp) != null) {
    const basisPts = roundN(optNum(future.ltp) - effSpot, 2);
    const basisPct = basisPts != null ? roundN((basisPts / effSpot) * 100, 2) : future.basisPct;
    future = { ...future, basisPts, basisPct };
  }

  // 3. Live India VIX
  let vix = analysis.vix || null;
  let vixLive = false;
  const vixTickLtp = roundN(optNum(vixTick?.ltp), 2);
  if (vix && vixTickLtp != null && vixTickLtp > 0) {
    vixLive = true;
    const prevClose = optNum(vix.prevClose) ?? optNum(vixTick.close);
    const change = prevClose != null && prevClose > 0 ? roundN(vixTickLtp - prevClose, 2) : vix.change;
    const changePct = prevClose != null && prevClose > 0 && change != null
      ? roundN((change / prevClose) * 100, 2)
      : vix.changePct;
    const ts = tickIso(vixTick);
    lastTickAt = latestIso(lastTickAt, ts);
    vix = {
      ...vix,
      ltp: vixTickLtp,
      change,
      changePct,
      wsLive: true,
      wsUpdatedAt: ts,
    };
  }

  // 4. Live Option Strike Legs
  const baseRows = Array.isArray(analysis.rows) ? analysis.rows : [];
  let liveLegsCount = 0;
  let totalLegsCount = 0;
  let deltaCallOi = 0;
  let deltaPutOi = 0;
  let deltaCallVol = 0;
  let deltaPutVol = 0;
  let nearestAtmStrike = analysis.summary?.atmStrike ?? null;
  if (spotLive && effSpot != null && baseRows.length) {
    let bestD = Infinity;
    for (let i = 0; i < baseRows.length; i += 1) {
      const d = Math.abs(baseRows[i].strike - effSpot);
      if (d < bestD) {
        bestD = d;
        nearestAtmStrike = baseRows[i].strike;
      }
    }
  }

  let maxRowCeOi = 0;
  let maxRowPeOi = 0;
  const nextRows = baseRows.map((r) => {
    const ceTok = r?.ce?.token;
    const peTok = r?.pe?.token;
    if (ceTok) totalLegsCount += 1;
    if (peTok) totalLegsCount += 1;
    const ceTick = ceTok != null && Object.hasOwn(liveTicks, `${strikePrefix}${ceTok}`)
      ? liveTicks[`${strikePrefix}${ceTok}`]
      : null;
    const peTick = peTok != null && Object.hasOwn(liveTicks, `${strikePrefix}${peTok}`)
      ? liveTicks[`${strikePrefix}${peTok}`]
      : null;

    const ceRes = overlayLeg(r.ce ? { ...r.ce, strike: r.strike } : null, ceTick, effSpot, 'call');
    const peRes = overlayLeg(r.pe ? { ...r.pe, strike: r.strike } : null, peTick, effSpot, 'put');
    if (ceRes.updated) {
      liveLegsCount += 1;
      lastTickAt = latestIso(lastTickAt, ceRes.ts);
      deltaCallOi += (ceRes.leg.oi || 0) - (r.ce?.oi || 0);
      deltaCallVol += (ceRes.leg.volume || 0) - (r.ce?.volume || 0);
    }
    if (peRes.updated) {
      liveLegsCount += 1;
      lastTickAt = latestIso(lastTickAt, peRes.ts);
      deltaPutOi += (peRes.leg.oi || 0) - (r.pe?.oi || 0);
      deltaPutVol += (peRes.leg.volume || 0) - (r.pe?.volume || 0);
    }
    const nextCe = ceRes.updated ? ceRes.leg : r.ce;
    const nextPe = peRes.updated ? peRes.leg : r.pe;
    if ((nextCe?.oi || 0) > maxRowCeOi) maxRowCeOi = nextCe.oi || 0;
    if ((nextPe?.oi || 0) > maxRowPeOi) maxRowPeOi = nextPe.oi || 0;

    if (!ceRes.updated && !peRes.updated && !spotLive) return r;

    const distPts = effSpot != null ? roundN(r.strike - effSpot, 2) : r.distFromSpotPts;
    const distPct = effSpot != null && effSpot > 0 && distPts != null
      ? roundN((distPts / effSpot) * 100, 2)
      : r.distFromSpotPct;
    const strikePcr = nextCe?.oi > 0 && nextPe?.oi != null
      ? roundN(nextPe.oi / nextCe.oi, 2)
      : r.strikePcr;

    return {
      ...r,
      ce: nextCe,
      pe: nextPe,
      isAtm: nearestAtmStrike != null ? r.strike === nearestAtmStrike : r.isAtm,
      ceItm: effSpot != null ? r.strike < effSpot : r.ceItm,
      peItm: effSpot != null ? r.strike > effSpot : r.peItm,
      distFromSpotPts: distPts,
      distFromSpotPct: distPct,
      strikePcr,
    };
  });

  if (!spotLive && !futureLive && !vixLive && liveLegsCount === 0) {
    return analysis;
  }

  // Recompute relative OI bar percentages when live OI ticks shifted
  const finalRows = (deltaCallOi !== 0 || deltaPutOi !== 0)
    ? nextRows.map((r) => ({
        ...r,
        ceOiBarPct: maxRowCeOi > 0 ? roundN(((r.ce?.oi || 0) / maxRowCeOi) * 100, 1) : r.ceOiBarPct,
        peOiBarPct: maxRowPeOi > 0 ? roundN(((r.pe?.oi || 0) / maxRowPeOi) * 100, 1) : r.peOiBarPct,
      }))
    : nextRows;

  // 5. Recompute ATM straddle, expected range, and live OI/Volume/PCR totals
  let summary = analysis.summary ? { ...analysis.summary } : null;
  if (summary) {
    const atmRow = finalRows.find((r) => r.isAtm) || null;
    if (atmRow) {
      summary.atmStrike = atmRow.strike;
      if (optNum(atmRow.ce?.ltp) > 0 && optNum(atmRow.pe?.ltp) > 0) {
        const straddle = roundN(atmRow.ce.ltp + atmRow.pe.ltp, 2);
        summary.atmStraddle = straddle;
        const expPts = roundN(straddle * 0.85, 2);
        summary.expectedMovePts = expPts;
        if (effSpot != null && effSpot > 0) {
          summary.expectedMovePct = roundN((expPts / effSpot) * 100, 2);
          summary.expectedRangeHigh = roundN(effSpot + expPts, 2);
          summary.expectedRangeLow = roundN(effSpot - expPts, 2);
          summary.upperRange = Math.round(effSpot + expPts);
          summary.lowerRange = Math.round(effSpot - expPts);
        }
      }
    }
    if (deltaCallOi !== 0 && optNum(summary.totalCallOi) != null) {
      summary.totalCallOi = Math.max(0, Math.round(summary.totalCallOi + deltaCallOi));
      if (optNum(summary.totalCallChgOi) != null) {
        summary.totalCallChgOi = Math.round(summary.totalCallChgOi + deltaCallOi);
      }
    }
    if (deltaPutOi !== 0 && optNum(summary.totalPutOi) != null) {
      summary.totalPutOi = Math.max(0, Math.round(summary.totalPutOi + deltaPutOi));
      if (optNum(summary.totalPutChgOi) != null) {
        summary.totalPutChgOi = Math.round(summary.totalPutChgOi + deltaPutOi);
      }
    }
    if (deltaCallVol !== 0 && optNum(summary.totalCallVol) != null) {
      summary.totalCallVol = Math.max(0, Math.round(summary.totalCallVol + deltaCallVol));
    }
    if (deltaPutVol !== 0 && optNum(summary.totalPutVol) != null) {
      summary.totalPutVol = Math.max(0, Math.round(summary.totalPutVol + deltaPutVol));
    }
    if (optNum(summary.totalCallOi) > 0 && optNum(summary.totalPutOi) != null) {
      summary.pcrOi = roundN(summary.totalPutOi / summary.totalCallOi, 2);
    }
    if (optNum(summary.totalCallVol) > 0 && optNum(summary.totalPutVol) != null) {
      summary.pcrVol = roundN(summary.totalPutVol / summary.totalCallVol, 2);
    }
    // Recompute Near-ATM (±5 strikes) live PCR
    if (atmRow && (deltaCallOi !== 0 || deltaPutOi !== 0 || spotLive)) {
      const atmIdx = finalRows.indexOf(atmRow);
      if (atmIdx >= 0) {
        let nearC = 0;
        let nearP = 0;
        for (let i = Math.max(0, atmIdx - 5); i <= Math.min(finalRows.length - 1, atmIdx + 5); i += 1) {
          nearC += finalRows[i].ce?.oi || 0;
          nearP += finalRows[i].pe?.oi || 0;
        }
        if (nearC > 0) summary.pcrNear = roundN(nearP / nearC, 2);
      }
    }
    if (effSpot != null && optNum(summary.maxPainStrike) != null) {
      summary.maxPainDistPts = roundN(summary.maxPainStrike - effSpot, 2);
    }
  }

  return {
    ...analysis,
    spot,
    future,
    vix,
    summary,
    rows: finalRows,
    wsStats: {
      active: true,
      spotLive,
      futureLive,
      vixLive,
      liveLegsCount,
      totalLegsCount,
      lastTickAt,
    },
  };
}
