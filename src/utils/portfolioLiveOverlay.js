import { isUsHolding } from './format.js';
import { recomputePortfolioAggregates } from './portfolioScope.js';
import { optNum } from './safePrimitives.js';

const GOV_CAPPED_IN_SYMS = new Set(['MISHTANN', 'TTML', 'ASIANTILES', 'MOREPENLAB-BE', 'GOLDBEES']);

function rN(v, dec = 1) {
  if (!Number.isFinite(v)) return null;
  return Number(v.toFixed(dec)) || 0;
}

export function signalFromScoreWithEtfCap(score, isEtf = false) {
  const s = optNum(score);
  if (s == null) return 'Hold';
  if (isEtf) {
    if (s >= 60) return 'Buy';
    if (s >= 46) return 'Hold';
    if (s >= 32) return 'Sell';
    return 'Strong Sell';
  }
  if (s >= 74) return 'Strong Buy';
  if (s >= 60) return 'Buy';
  if (s >= 46) return 'Hold';
  if (s >= 32) return 'Sell';
  return 'Strong Sell';
}

function classifySmaTrend(px, s20, s50, s200, fallback = null) {
  if (s200 != null && s50 != null && s20 != null) {
    if (px > s20 && s20 > s50 && s50 > s200) return 'Strong Up';
    if (px > s50 && px > s200) return 'Uptrend';
    if (px < s20 && s20 < s50 && s50 < s200) return 'Strong Down';
    if (px < s50 && px < s200) return 'Downtrend';
    if (px > s50 && px < s200) return 'Recovering';
    if (px < s50 && px > s200) return 'Pullback';
    return 'Mixed';
  }
  if (s50 != null && s20 != null) {
    if (px > s20 && px > s50) return 'Uptrend';
    if (px < s20 && px < s50) return 'Downtrend';
    return 'Sideways';
  }
  return fallback;
}

function computeTrendSubscore(px, s20, s50, s200, fallback = 8) {
  if (s200 != null && s50 != null && s20 != null) {
    return (px > s20 ? 4 : 0) + (px > s50 ? 6 : 0) + (px > s200 ? 6 : 0);
  }
  if (s50 != null && s20 != null) {
    return (px > s20 ? 7 : 0) + (px > s50 ? 9 : 0);
  }
  if (s20 != null) return px > s20 ? 11 : 5;
  return fallback;
}

function computeReturnsSubscore(r3m, r1m, fromHi) {
  let retSc = 0;
  if (r3m != null) {
    retSc += r3m > 12 ? 4 : r3m > 3 ? 3 : r3m > -6 ? 2 : r3m > -18 ? 1 : 0;
  } else if (r1m != null) {
    retSc += r1m > 6 ? 4 : r1m > 1 ? 3 : r1m > -4 ? 2 : 0;
  } else {
    retSc += 2;
  }
  if (fromHi != null) {
    retSc += fromHi > -10 ? 4 : fromHi > -20 ? 3 : fromHi > -35 ? 2 : fromHi > -50 ? 1 : 0;
  } else {
    retSc += 2;
  }
  return retSc;
}

/**
 * Keep all LTP-dependent technical indicators (52W range, returns, BB %B, Donchian %, Williams %R,
 * SuperTrend/PSAR/Ichimoku directional biases, SMA trend, SL %, and trend/returns subscores)
 * mathematically consistent with a live LTP without mutating the input object.
 */
export function syncLiveTechForLtp(tech, liveLtp, { allow52wStretch = true, fallbackTechSub = null } = {}) {
  const px = optNum(liveLtp);
  if (!tech || typeof tech !== 'object' || px == null || px <= 0) return tech;
  const t = { ...tech };
  const prec = px < 1 ? 4 : 2;

  let hi52 = optNum(t.hi52);
  let lo52 = optNum(t.lo52);
  if (allow52wStretch) {
    if (hi52 != null && px > hi52) hi52 = rN(px, prec);
    if (lo52 != null && lo52 > 0 && px < lo52) lo52 = rN(px, prec);
  }
  if (hi52 != null && hi52 > 0) {
    t.hi52 = hi52;
    t.fromHi = rN(((px - hi52) / hi52) * 100, 1);
  }
  if (lo52 != null && lo52 > 0) {
    t.lo52 = lo52;
    t.fromLo = rN(((px - lo52) / lo52) * 100, 1);
  }

  for (const [retKey, refKey, dec] of [
    ['ret1M', 'refC1M', 1],
    ['ret3M', 'refC3M', 1],
    ['ret6M', 'refC6M', 1],
    ['ret1Y', 'refC1Y', 1],
    ['roc14', 'refC14', 2],
  ]) {
    const refC = optNum(t[refKey]);
    if (refC != null && refC > 0) {
      t[retKey] = rN(((px - refC) / refC) * 100, dec);
    }
  }

  const bbLo = optNum(t.bbLo);
  const bbUp = optNum(t.bbUp);
  if (bbLo != null && bbUp != null && bbUp > bbLo) {
    t.bbPctB = rN(((px - bbLo) / (bbUp - bbLo)) * 100, 1);
  }

  let dcLo = optNum(t.dcLo);
  let dcUp = optNum(t.dcUp);
  if (allow52wStretch) {
    if (dcUp != null && px > dcUp) dcUp = rN(px, prec);
    if (dcLo != null && dcLo > 0 && px < dcLo) dcLo = rN(px, prec);
  }
  if (dcLo != null && dcUp != null && dcUp > dcLo) {
    t.dcUp = dcUp;
    t.dcLo = dcLo;
    t.dcPos = rN(Math.max(0, Math.min(100, ((px - dcLo) / (dcUp - dcLo)) * 100)), 1);
  }

  const hh14 = optNum(t.hh14);
  const ll14 = optNum(t.ll14);
  if (hh14 != null && ll14 != null && hh14 > ll14) {
    const effHh = allow52wStretch ? Math.max(hh14, px) : hh14;
    const effLl = allow52wStretch ? Math.min(ll14, px) : ll14;
    const rawWill = ((effHh - px) / (effHh - effLl)) * -100;
    t.willR = rN(Math.max(-100, Math.min(0, rawWill)), 1);
  }

  const stVal = optNum(t.superTrend);
  if (stVal != null && stVal > 0 && t.stDir) {
    t.stDir = px >= stVal ? 'Bullish' : 'Bearish';
  }
  const psar = optNum(t.psar);
  if (psar != null && psar > 0 && t.psarDir) {
    t.psarDir = px >= psar ? 'Bullish' : 'Bearish';
  }
  const icTop = optNum(t.ichiSpanTop);
  const icBot = optNum(t.ichiSpanBot);
  if (icTop != null && icBot != null && t.ichimokuBias) {
    const hiC = Math.max(icTop, icBot);
    const loC = Math.min(icTop, icBot);
    t.ichimokuBias = px > hiC ? 'Above Cloud' : px < loC ? 'Below Cloud' : 'Inside Cloud';
  }

  const atr = optNum(t.atr);
  if (atr != null && atr >= 0) {
    t.atrPct = rN((atr / px) * 100, 1);
  }
  const sl = optNum(t.sl);
  if (sl != null && sl > 0) {
    const effSl = sl >= px ? rN(px * 0.975, prec) : sl;
    t.sl = effSl;
    t.slPct = rN(((effSl - px) / px) * 100, 1);
  }

  const s20 = optNum(t.s20);
  const s50 = optNum(t.s50);
  const s200 = optNum(t.s200);
  const nextTrend = classifySmaTrend(px, s20, s50, s200, t.trend ?? null);
  if (nextTrend) t.trend = nextTrend;

  const techSubSrc = (t.techSub && typeof t.techSub === 'object')
    ? t.techSub
    : (fallbackTechSub && typeof fallbackTechSub === 'object' ? fallbackTechSub : null);
  if (techSubSrc) {
    const momSc = optNum(techSubSrc.momentum);
    const macdSc = optNum(techSubSrc.macd);
    if (momSc != null && macdSc != null) {
      const trSc = computeTrendSubscore(px, s20, s50, s200, optNum(techSubSrc.trend) ?? 8);
      const retSc = computeReturnsSubscore(optNum(t.ret3M), optNum(t.ret1M), optNum(t.fromHi));
      t.techSub = { trend: trSc, momentum: momSc, macd: macdSc, returns: retSc };
      t.t_score = Math.max(0, Math.min(40, Math.round(trSc + momSc + macdSc + retSc)));
    }
  }
  return t;
}

export function applyLiveTechAndScore(item, liveLtp, { allow52wStretch = true } = {}) {
  const px = optNum(liveLtp);
  if (!item || !item.tech || typeof item.tech !== 'object' || px == null || px <= 0) return null;
  const fallbackTechSub = item.scoreBreakdown?.technical || null;
  const nextTech = syncLiveTechForLtp(item.tech, px, { allow52wStretch, fallbackTechSub });
  const bare = String(item.sym || '').trim().toUpperCase().replace(/\.(?:IN|NS|BO|US)$/i, '');
  const isGovCapped = !isUsHolding(item) && GOV_CAPPED_IN_SYMS.has(bare);
  const isEtf = item.tier === 'D' || String(item.fundamentals?.pe || '').trim().toLowerCase() === 'etf';
  const nextTScore = optNum(nextTech?.t_score);
  const fundScore = optNum(item.fundScore);
  if (isGovCapped || nextTScore == null || fundScore == null) {
    return { tech: nextTech };
  }
  const nextTotal = Math.max(0, Math.min(100, Number((fundScore + nextTScore).toFixed(1))));
  const nextSignal = signalFromScoreWithEtfCap(nextTotal, isEtf);
  const prevSb = item.scoreBreakdown && typeof item.scoreBreakdown === 'object' ? item.scoreBreakdown : null;
  const nextSb = prevSb
    ? {
        ...prevSb,
        ...(nextTech.techSub ? { technical: { ...nextTech.techSub } } : {}),
        fundScore,
        techScore: nextTScore,
        total: nextTotal,
      }
    : prevSb;
  return {
    tech: nextTech,
    techScore: nextTScore,
    score: nextTotal,
    signal: nextSignal,
    ...(nextSb ? { scoreBreakdown: nextSb } : {}),
  };
}

export function posNum(v, fb) {
  const n = optNum(v);
  return n != null && n > 0 ? n : fb;
}

export function resolveTickClose(tick, fallbackClose, ltp) {
  const tc = optNum(tick?.close);
  if (tc != null && tc > 0) return tc;
  const fc = optNum(fallbackClose);
  return fc != null && fc > 0 ? fc : ltp;
}

export function resolveTickEpochSec(tick, nowMs) {
  const exTs = optNum(tick?.exchangeTs);
  if (exTs != null && exTs >= 946_684_800 && exTs <= 4_102_444_800) return Math.floor(exTs);
  const rawTs = optNum(tick?.ts);
  if (rawTs != null && rawTs > 0) {
    const sec = rawTs > 1e12 ? Math.floor(rawTs / 1000) : Math.floor(rawTs);
    if (sec >= 946_684_800 && sec <= 4_102_444_800) return sec;
  }
  return Math.floor(nowMs / 1000);
}

export function resolveTickTimeMs(tick) {
  const rawTs = optNum(tick?.ts);
  if (rawTs != null && rawTs > 0) {
    return rawTs > 1e12 ? rawTs : rawTs * 1000;
  }
  const exTs = optNum(tick?.exchangeTs);
  if (exTs != null && exTs >= 946_684_800 && exTs <= 4_102_444_800) return exTs * 1000;
  return null;
}

export function isTickStaleAgainstBase(tick, baseUpdatedAtMs) {
  if (!Number.isFinite(baseUpdatedAtMs) || baseUpdatedAtMs <= 0) return false;
  const tickMs = resolveTickTimeMs(tick);
  // Allow a small 5-second clock skew tolerance; skip ticks strictly older than the REST snapshot
  return tickMs != null && tickMs + 5_000 < baseUpdatedAtMs;
}

/**
 * Overlay live Kite WebSocket ticks onto Indian holdings and recompute portfolio summary + sector totals.
 * Also re-syncs LTP-dependent technical indicators and preserves _baseLtp so derived trailing EPS/BVPS/Graham
 * remain invariant while live P/E, P/B, and Margin of Safety update accurately.
 */
export function applyLiveTicksToPortfolio(portfolio, liveTicks) {
  if (!portfolio || !Array.isArray(portfolio.holdings) || !portfolio.holdings.length) return portfolio;
  if (!liveTicks || typeof liveTicks !== 'object') return portfolio;
  const tickKeys = Object.keys(liveTicks);
  if (!tickKeys.length) return portfolio;
  const baseUpdatedAtMs = Date.parse(portfolio.pricesUpdatedAt || '');

  let changed = false;
  const nextHoldings = portfolio.holdings.map((h) => {
    if (!h) return h;
    const isUs = isUsHolding(h);
    const bare = String(h.sym || '').trim().toUpperCase().replace(isUs ? /\.US$/i : /\.(?:IN|NS|BO)$/i, '');
    const tickKey = isUs ? `US:${bare}` : bare;
    const tick = Object.hasOwn(liveTicks, tickKey) ? liveTicks[tickKey] : null;
    if (!tick || isTickStaleAgainstBase(tick, baseUpdatedAtMs)) return h;
    if (isUs) {
      const ltpUsd = optNum(tick?.ltpUsd);
      const tickFx = posNum(tick?.fxRate, posNum(portfolio?.fxRate, posNum(h.ltpUsd > 0 ? h.ltp / h.ltpUsd : null, 86)));
      const ltp = ltpUsd != null && ltpUsd > 0
        ? (Number((ltpUsd * tickFx).toFixed(2)) || 0)
        : optNum(tick?.ltp);
      if (ltp == null || ltp <= 0) return h;
      const close = resolveTickClose(tick, h.close, ltp);
      const nextLtpUsd = ltpUsd != null && ltpUsd > 0 ? Number(ltpUsd.toFixed(4)) : posNum(h.ltpUsd, null);
      if (ltp === h.ltp && nextLtpUsd === h.ltpUsd && close === h.close) return h;
      changed = true;
      const qty = optNum(h.qty) ?? 0;
      const inv = optNum(h.inv) ?? 0;
      const cur = Number((ltp * qty).toFixed(2)) || 0;
      const pnl = Number((cur - inv).toFixed(2)) || 0;
      const pnlPct = inv > 0 ? (Number(((pnl / inv) * 100).toFixed(2)) || 0) : 0;
      const dayChg = close > 0 ? (Number(((ltp - close) * qty).toFixed(2)) || 0) : (optNum(h.dayChg) ?? 0);
      const dayPct = close > 0 ? (Number((((ltp - close) / close) * 100).toFixed(2)) || 0) : (optNum(h.dayPct) ?? 0);
      const baseLtp = posNum(h._baseLtp, posNum(h.ltp, null));
      const techPatch = applyLiveTechAndScore(h, ltp, { allow52wStretch: true });
      return {
        ...h,
        ...(baseLtp != null ? { _baseLtp: baseLtp } : {}),
        ...(nextLtpUsd != null ? { ltpUsd: nextLtpUsd } : {}),
        ltp,
        close,
        cur,
        pnl,
        pnlPct,
        dayChg,
        dayPct,
        isLoser: pnl < 0,
        ...(techPatch || {}),
      };
    }
    const ltp = optNum(tick?.ltp);
    if (ltp == null || ltp <= 0) return h;
    const close = resolveTickClose(tick, h.close, ltp);
    if (ltp === h.ltp && close === h.close) return h;
    changed = true;
    const qty = optNum(h.qty) ?? 0;
    const inv = optNum(h.inv) ?? 0;
    const cur = Number((ltp * qty).toFixed(2)) || 0;
    const pnl = Number((cur - inv).toFixed(2)) || 0;
    const pnlPct = inv > 0 ? (Number(((pnl / inv) * 100).toFixed(2)) || 0) : 0;
    const dayChg = close > 0 ? (Number(((ltp - close) * qty).toFixed(2)) || 0) : (optNum(h.dayChg) ?? 0);
    const dayPct = close > 0 ? (Number((((ltp - close) / close) * 100).toFixed(2)) || 0) : (optNum(h.dayPct) ?? 0);
    const baseLtp = posNum(h._baseLtp, posNum(h.ltp, null));
    const techPatch = applyLiveTechAndScore(h, ltp, { allow52wStretch: true });
    return {
      ...h,
      ...(baseLtp != null ? { _baseLtp: baseLtp } : {}),
      ltp,
      close,
      cur,
      pnl,
      pnlPct,
      dayChg,
      dayPct,
      isLoser: pnl < 0,
      ...(techPatch || {}),
    };
  });

  if (!changed) return portfolio;
  return recomputePortfolioAggregates(nextHoldings, portfolio, 'ALL');
}

/**
 * Overlay live Kite WebSocket ticks onto ready Indian watchlist items.
 */
export function applyLiveTicksToWatchlist(watchlist, liveTicks, { pricesUpdatedAt = '' } = {}) {
  if (!watchlist || !Array.isArray(watchlist.items) || !watchlist.items.length) return watchlist;
  if (!liveTicks || typeof liveTicks !== 'object' || !Object.keys(liveTicks).length) return watchlist;
  const globalQuoteMs = Date.parse(pricesUpdatedAt || '') || 0;

  let changed = false;
  const items = watchlist.items.map((w) => {
    if (!w || w.status !== 'ready') return w;
    const isUs = isUsHolding(w);
    const bare = String(w.sym || '').trim().toUpperCase().replace(isUs ? /\.US$/i : /\.(?:IN|NS|BO)$/i, '');
    const tickKey = isUs ? `US:${bare}` : bare;
    const tick = Object.hasOwn(liveTicks, tickKey) ? liveTicks[tickKey] : null;
    const itemQuoteMs = Math.max(Date.parse(w.fetchedAt || '') || 0, globalQuoteMs);
    if (!tick || isTickStaleAgainstBase(tick, itemQuoteMs)) return w;
    const ltp = isUs ? (optNum(tick?.ltpUsd) ?? optNum(tick?.ltp)) : optNum(tick?.ltp);
    if (ltp == null || ltp <= 0) return w;
    const close = resolveTickClose(tick, w.close, ltp);
    if (ltp === w.ltp && close === w.close) return w;
    changed = true;
    const dayChg = close > 0 ? (Number((ltp - close).toFixed(2)) || 0) : (optNum(w.dayChg) ?? 0);
    const dayPct = close > 0 ? (Number((((ltp - close) / close) * 100).toFixed(2)) || 0) : (optNum(w.dayPct) ?? 0);
    const baseLtp = posNum(w._baseLtp, posNum(w.ltp, null));
    const techPatch = applyLiveTechAndScore(w, ltp, { allow52wStretch: true });
    return {
      ...w,
      ...(baseLtp != null ? { _baseLtp: baseLtp } : {}),
      ltp,
      close,
      dayChg,
      dayPct,
      ...(techPatch || {}),
    };
  });

  return changed ? { ...watchlist, items } : watchlist;
}
