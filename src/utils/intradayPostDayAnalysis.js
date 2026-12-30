import {
  DEFAULT_INTRADAY_TRADE_CAPITAL,
  INTRADAY_AUTO_SETTLE_HHMM,
  calcIntradayPnlPct,
  computeIntradayTradeCosts,
  describeTradeSettlement,
} from './intradayConstants.js';
import { round2 } from './intradayIndicators.js';
import { optNum } from './safePrimitives.js';

const ENTRY_WINDOWS = [
  { id: '09:20-09:45', label: '09:20–09:45 · Open Drive', start: '09:15', end: '09:45' },
  { id: '09:50-10:30', label: '09:50–10:30 · Prime AM', start: '09:46', end: '10:30' },
  { id: '10:35-11:30', label: '10:35–11:30 · Mid-AM', start: '10:31', end: '11:30' },
  { id: '11:35-13:00', label: '11:35–13:00 · Midday', start: '11:31', end: '13:00' },
  { id: '13:05-14:45', label: '13:05–14:45 · Afternoon', start: '13:01', end: '15:30' },
];

export function classifyIntradaySetupPillar(reason = '', strategyId = '', strategyName = '') {
  const r = String(reason || '');
  if (/Gap-Down|Gap-Up|Gap Fill/i.test(r)) return 'Gap-Fill Reversion';
  if (/PDL Liquidity|PDH Liquidity|Prev-Day Low|Prev-Day High/i.test(r)) return 'PDH/PDL Liquidity Sweep';
  if (/3D Swing/i.test(r)) return '3D Swing Sweep';
  if (/15m ORB|ORB Bear Trap|ORB Bull Trap/i.test(r)) return '15m ORB Failure Trap';
  if (/Tight CPR|CPR Breakout|CPR Breakdown/i.test(r)) return 'Tight CPR Breakout';
  if (/TTM Squeeze/i.test(r)) return 'TTM Squeeze Breakout';
  if (/SuperTrend/i.test(r)) return 'SuperTrend + 15m HTF';
  if (/VWAP\s+(?:Pullback\s+)?(?:Reclaim|Rejection)/i.test(r)) return 'VWAP Reclaim';
  if (/MACD Signal/i.test(r)) return 'MACD + VWAP Cross';
  if (/Range-Regime RSI|VWAP Exhaustion|Lower BB|Upper BB/i.test(r)) return 'BB / VWAP-SD Reversion';
  if (strategyId === 'gap_fill_reversion') return 'Gap-Fill Reversion';
  if (strategyId === 'orb_15m') return '15m ORB Failure Trap';
  if (strategyId === 'opening_drive_30m') return 'Tight CPR Breakout';
  if (strategyId === 'ttm_squeeze_break') return 'TTM Squeeze Breakout';
  if (strategyId === 'supertrend_rsi') return 'SuperTrend + 15m HTF';
  if (strategyId === 'vwap_ema') return 'VWAP Reclaim';
  if (strategyId === 'ema_macd_cross') return 'MACD + VWAP Cross';
  if (strategyId === 'bb_rsi_reversion') return 'BB / VWAP-SD Reversion';
  return strategyName || 'Intraday Setup';
}

export function classifyEntryWindow(hhmm = '') {
  const t = String(hhmm || '').slice(0, 5);
  for (let i = 0; i < ENTRY_WINDOWS.length; i += 1) {
    const w = ENTRY_WINDOWS[i];
    if (t >= w.start && t <= w.end) return w;
  }
  return ENTRY_WINDOWS[0];
}

function fmtInrShort(v, signed = false) {
  const n = optNum(v);
  if (n == null) return '—';
  const abs = Math.abs(n);
  const sign = n < 0 ? '−' : (signed && n > 0 ? '+' : '');
  return `${sign}₹${abs.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fmtPctSigned(v) {
  const n = optNum(v);
  if (n == null) return '—';
  return `${n >= 0 ? '+' : ''}${n.toFixed(2)}%`;
}

function fmtDec2(v) {
  const n = optNum(v);
  return n == null ? '0.00' : n.toFixed(2);
}

function normalizeBarDayMetrics(candles, tradeDate) {
  if (!Array.isArray(candles) || !candles.length) return [];
  const out = [];
  for (let i = 0; i < candles.length; i += 1) {
    const b = candles[i];
    if (b && b.istDate === tradeDate) out.push(b);
  }
  return out;
}

/**
 * Characterize the Nifty 50 intraday tape & sector breadth on `tradeDate`.
 */
export function analyzeSessionTape(tradeDate, marketBreadthByTs, rowBySym) {
  const points = [];
  if (marketBreadthByTs && typeof marketBreadthByTs.entries === 'function') {
    for (const [ts, rec] of marketBreadthByTs.entries()) {
      if (!rec || rec.day !== tradeDate) continue;
      points.push({ ts, ...rec });
    }
  }
  points.sort((a, b) => a.ts - b.ts);

  // Extract IST time for each breadth point using the first stock's bar timestamps (or exact +05:30 offset)
  const istOf = (ts) => new Date((ts + 19800) * 1000).toISOString().slice(11, 16);
  const enrichedPts = points.map((p) => ({ ...p, hhmm: istOf(p.ts) }));

  // Compute equal-weighted sector Open->Close performance on tradeDate
  const sectorAgg = new Map();
  let stockSessionCount = 0;
  if (rowBySym && typeof rowBySym.values === 'function') {
    for (const row of rowBySym.values()) {
      const dayBars = normalizeBarDayMetrics(row?.candles, tradeDate);
      if (!dayBars.length) continue;
      stockSessionCount += 1;
      const openPx = optNum(dayBars[0].o);
      const settleBar = dayBars.find((b) => b.istTime >= INTRADAY_AUTO_SETTLE_HHMM) || dayBars[dayBars.length - 1];
      const closePx = optNum(settleBar.istTime >= INTRADAY_AUTO_SETTLE_HHMM ? settleBar.o : settleBar.c);
      if (openPx == null || openPx <= 0 || closePx == null || closePx <= 0) continue;
      const retPct = ((closePx - openPx) / openPx) * 100;
      const sec = row.sector || 'Other';
      const cur = sectorAgg.get(sec) || { sector: sec, sum: 0, count: 0, adv: 0 };
      cur.sum += retPct;
      cur.count += 1;
      if (retPct > 0) cur.adv += 1;
      sectorAgg.set(sec, cur);
    }
  }
  const sectorReturns = new Map();
  const sectorLeaderboard = [];
  for (const [sec, v] of sectorAgg.entries()) {
    const avgRet = round2(v.sum / Math.max(1, v.count)) ?? 0;
    sectorReturns.set(sec, avgRet);
    sectorLeaderboard.push({
      sector: sec,
      avgRetPct: avgRet,
      stockCount: v.count,
      advancers: v.adv,
    });
  }
  sectorLeaderboard.sort((a, b) => b.avgRetPct - a.avgRetPct);

  if (!enrichedPts.length) {
    return {
      tradeDate,
      stockSessionCount,
      barCount: 0,
      niftyGapPct: 0,
      openRetPct: 0,
      closeRetPct: 0,
      highRetPct: 0,
      highTimeIst: '',
      lowRetPct: 0,
      lowTimeIst: '',
      intradayRangePct: 0,
      breadthOpen: null,
      breadth0930: null,
      breadth1130: null,
      breadth1330: null,
      breadthClose: null,
      breadthHigh: null,
      breadthLow: null,
      regimeCode: 'NO_DATA',
      regimeLabel: 'No Session Tape',
      regimeTone: 'muted',
      regimeSummary: 'No 5-minute Nifty 50 tape bars recorded for this date yet.',
      sectorReturns,
      sectorLeaderboard,
    };
  }

  const pickAt = (targetHhmm) => {
    let best = null;
    for (let i = 0; i < enrichedPts.length; i += 1) {
      if (enrichedPts[i].hhmm <= targetHhmm) best = enrichedPts[i];
      else break;
    }
    return best;
  };

  const first = enrichedPts[0];
  const settlePt = pickAt(INTRADAY_AUTO_SETTLE_HHMM) || enrichedPts[enrichedPts.length - 1];
  const pt0930 = pickAt('09:30') || first;
  const pt1130 = pickAt('11:30');
  const pt1330 = pickAt('13:30');

  let highPt = first;
  let lowPt = first;
  let brHigh = first.aboveVwapPct;
  let brHighTime = first.hhmm;
  let brLow = first.aboveVwapPct;
  let brLowTime = first.hhmm;
  let morningPeakBr = first.aboveVwapPct;
  let morningTroughBr = first.aboveVwapPct;
  let morningHighRet = first.niftyRetOpenPct;
  let morningLowRet = first.niftyRetOpenPct;

  for (let i = 0; i < enrichedPts.length; i += 1) {
    const p = enrichedPts[i];
    if (p.niftyRetOpenPct > highPt.niftyRetOpenPct) highPt = p;
    if (p.niftyRetOpenPct < lowPt.niftyRetOpenPct) lowPt = p;
    if (p.aboveVwapPct > brHigh) { brHigh = p.aboveVwapPct; brHighTime = p.hhmm; }
    if (p.aboveVwapPct < brLow) { brLow = p.aboveVwapPct; brLowTime = p.hhmm; }
    if (p.hhmm <= '11:30') {
      if (p.aboveVwapPct > morningPeakBr) morningPeakBr = p.aboveVwapPct;
      if (p.aboveVwapPct < morningTroughBr) morningTroughBr = p.aboveVwapPct;
      if (p.niftyRetOpenPct > morningHighRet) morningHighRet = p.niftyRetOpenPct;
      if (p.niftyRetOpenPct < morningLowRet) morningLowRet = p.niftyRetOpenPct;
    }
  }

  const niftyGapPct = round2(first.niftyGapPct) ?? 0;
  const closeRetPct = round2(settlePt.niftyRetOpenPct) ?? 0;
  const highRetPct = round2(highPt.niftyRetOpenPct) ?? 0;
  const lowRetPct = round2(lowPt.niftyRetOpenPct) ?? 0;
  const intradayRangePct = round2(highRetPct - lowRetPct) ?? 0;
  const bClose = round2(settlePt.aboveVwapPct) ?? 50;
  const b0930 = round2(pt0930.aboveVwapPct) ?? 50;
  const fadeFromMorningHi = round2(morningHighRet - closeRetPct) ?? 0;
  const bounceFromMorningLo = round2(closeRetPct - morningLowRet) ?? 0;

  let regimeCode = 'CHOPPY_RANGE';
  let regimeLabel = 'Range-Bound / Two-Way Tape';
  let regimeTone = 'warn';
  let regimeSummary = '';

  if (
    (morningPeakBr >= 56 && bClose <= 44 && fadeFromMorningHi >= 0.30) ||
    (morningHighRet >= 0.25 && closeRetPct <= -0.15 && fadeFromMorningHi >= 0.45)
  ) {
    regimeCode = 'MORNING_RALLY_BEAR_REVERSAL';
    regimeLabel = 'Morning Strength → Bearish Reversal';
    regimeTone = 'loss';
    regimeSummary = `Nifty 50 opened ${fmtPctSigned(niftyGapPct)} (breadth peaked at ${morningPeakBr.toFixed(0)}% > VWAP) before reversing ${fmtPctSigned(-fadeFromMorningHi)} off its morning high to settle ${fmtPctSigned(closeRetPct)} with breadth collapsing to ${bClose.toFixed(0)}%. Short/fade setups enjoyed strong tailwinds while early BUY entries faced breadth rollover.`;
  } else if (
    (morningTroughBr <= 44 && bClose >= 56 && bounceFromMorningLo >= 0.30) ||
    (morningLowRet <= -0.25 && closeRetPct >= 0.15 && bounceFromMorningLo >= 0.45)
  ) {
    regimeCode = 'MORNING_SELLOFF_BULL_REVERSAL';
    regimeLabel = 'Morning Dip → Bullish V-Reversal';
    regimeTone = 'profit';
    regimeSummary = `Nifty 50 saw early selling (breadth troughed at ${morningTroughBr.toFixed(0)}% > VWAP) before staging a ${fmtPctSigned(bounceFromMorningLo)} recovery to settle ${fmtPctSigned(closeRetPct)} at ${bClose.toFixed(0)}% breadth. Reclaim & long setups thrived while early shorts got squeezed.`;
  } else if (closeRetPct >= 0.35 && bClose >= 58) {
    regimeCode = 'BULL_TREND_DAY';
    regimeLabel = 'Broad Bull Trend Day';
    regimeTone = 'profit';
    regimeSummary = `Broad institutional buying pushed Nifty 50 ${fmtPctSigned(closeRetPct)} from open (range ${intradayRangePct.toFixed(2)}%) with ${bClose.toFixed(0)}% of constituents holding above VWAP into 15:20 IST.`;
  } else if (closeRetPct <= -0.35 && bClose <= 42) {
    regimeCode = 'BEAR_TREND_DAY';
    regimeLabel = 'Broad Bear Trend Day';
    regimeTone = 'loss';
    regimeSummary = `Persistent broad selling dragged Nifty 50 ${fmtPctSigned(closeRetPct)} from open (range ${intradayRangePct.toFixed(2)}%) with only ${bClose.toFixed(0)}% of stocks above VWAP into 15:20 IST.`;
  } else if (Math.abs(niftyGapPct) >= 0.40 && Math.sign(closeRetPct) === -Math.sign(niftyGapPct) && Math.abs(closeRetPct) >= 0.25) {
    regimeCode = 'GAP_AND_FADE';
    regimeLabel = niftyGapPct > 0 ? 'Gap-Up & Fade Session' : 'Gap-Down & Reclaim Session';
    regimeTone = 'accent';
    regimeSummary = `Nifty 50 gapped ${fmtPctSigned(niftyGapPct)} at the open and faded ${fmtPctSigned(closeRetPct)} intraday (${bClose.toFixed(0)}% > VWAP by close), rewarding mean-reversion gap fades over chasing the opening print.`;
  } else {
    regimeSummary = `Two-way balanced tape (open ${fmtPctSigned(niftyGapPct)}, open-to-close ${fmtPctSigned(closeRetPct)}, intraday range ${intradayRangePct.toFixed(2)}%, breadth ${b0930.toFixed(0)}% → ${bClose.toFixed(0)}%), favoring selective level traps and disciplined trailing over wide trend chasing.`;
  }

  return {
    tradeDate,
    stockSessionCount,
    barCount: enrichedPts.length,
    niftyGapPct,
    openRetPct: round2(first.niftyRetOpenPct) ?? 0,
    closeRetPct,
    highRetPct,
    highTimeIst: highPt.hhmm,
    lowRetPct,
    lowTimeIst: lowPt.hhmm,
    intradayRangePct,
    breadthOpen: round2(first.aboveVwapPct),
    breadth0930: b0930,
    breadth1130: pt1130 ? round2(pt1130.aboveVwapPct) : null,
    breadth1330: pt1330 ? round2(pt1330.aboveVwapPct) : null,
    breadthClose: bClose,
    breadthHigh: round2(brHigh),
    breadthHighTimeIst: brHighTime,
    breadthLow: round2(brLow),
    breadthLowTimeIst: brLowTime,
    regimeCode,
    regimeLabel,
    regimeTone,
    regimeSummary,
    sectorReturns,
    sectorLeaderboard,
  };
}

function diagnoseTradeCause({
  trade,
  cost,
  settle,
  mfePct,
  maePct,
  givebackPct,
  entryBreadthPct,
  exitBreadthPct,
  tapeMoveWithSidePct,
  breadthFlippedAgainst,
  postExitAdversePct,
  postExitRecoveryPct,
  sectorRetWithSidePct,
}) {
  const isNetWin = cost ? cost.netPnlInr > 0 : (optNum(trade.pnlPct) ?? 0) > 0;
  const isGrossWin = cost ? cost.grossPnlInr > 0 : (optNum(trade.pnlPct) ?? 0) > 0;
  const side = trade.signal;
  const isOpen = settle.code === 'OPEN';

  if (isOpen) {
    return {
      causeCode: 'ACTIVE_OPEN',
      causeLabel: 'Open Position',
      causeTone: isNetWin ? 'profit' : 'warn',
      forensicReason: `Position still active (MFE +${mfePct.toFixed(2)}%, MAE −${maePct.toFixed(2)}%, breadth ${entryBreadthPct ?? '—'}% → ${exitBreadthPct ?? '—'}%).`,
    };
  }

  // Gross winner turned net loser/flat by Zerodha MIS brokerage + taxes
  if (isGrossWin && !isNetWin) {
    return {
      causeCode: 'CHARGE_EATEN_GROSS_WIN',
      causeLabel: 'MIS Charge Drag',
      causeTone: 'warn',
      forensicReason: `Direction was right (gross ${fmtInrShort(cost.grossPnlInr, true)} / ${fmtPctSigned(trade.pnlPct)}), but the move fell below Zerodha MIS charges (${fmtInrShort(cost.totalCharges)} / ${cost.chargesPct.toFixed(2)}%), leaving ${fmtInrShort(cost.netPnlInr, true)} net.`,
    };
  }

  if (isNetWin) {
    if (settle.targetMet) {
      return {
        causeCode: 'TARGET_CLEAN',
        causeLabel: 'Clean Target Hit',
        causeTone: 'profit',
        forensicReason: `Hit full ${side} target at ${trade.exitTimeIst || '—'} with MAE only −${maePct.toFixed(2)}%${tapeMoveWithSidePct != null && tapeMoveWithSidePct >= 0.15 ? ` and ${fmtPctSigned(tapeMoveWithSidePct)} Nifty tailwind` : ''}.`,
      };
    }
    if (settle.code === 'TRAIL') {
      const savedTxt = postExitAdversePct != null && postExitAdversePct >= 0.20
        ? ` and avoided an extra −${postExitAdversePct.toFixed(2)}% post-exit reversal`
        : '';
      return {
        causeCode: 'TRAIL_LOCKED',
        causeLabel: 'Trail / BE Locked',
        causeTone: 'profit',
        forensicReason: `Reached +${mfePct.toFixed(2)}% MFE and locked ${fmtInrShort(cost?.netPnlInr, true)} net via trailing/breakeven stop at ${trade.exitTimeIst || '—'}${savedTxt}.`,
      };
    }
    if (tapeMoveWithSidePct != null && tapeMoveWithSidePct >= 0.20) {
      return {
        causeCode: 'TAPE_TAILWIND',
        causeLabel: 'Tape Tailwind',
        causeTone: 'profit',
        forensicReason: `Broad Nifty 50 tape moved ${fmtPctSigned(tapeMoveWithSidePct)} in trade direction (breadth ${entryBreadthPct ?? '—'}% → ${exitBreadthPct ?? '—'}%), carrying ${side} to ${fmtInrShort(cost?.netPnlInr, true)} net (MFE +${mfePct.toFixed(2)}%).`,
      };
    }
    if (givebackPct >= 0.65) {
      return {
        causeCode: 'WIN_WITH_GIVEBACK',
        causeLabel: 'Profit Giveback',
        causeTone: 'warn',
        forensicReason: `Finished net-positive (${fmtInrShort(cost?.netPnlInr, true)}), but gave back ${givebackPct.toFixed(2)}% from its +${mfePct.toFixed(2)}% peak before ${trade.exitTimeIst || INTRADAY_AUTO_SETTLE_HHMM} settlement.`,
      };
    }
    return {
      causeCode: 'ALPHA_OUTPERFORMER',
      causeLabel: 'Stock Alpha',
      causeTone: 'profit',
      forensicReason: `Delivered stock-specific ${side} follow-through (MFE +${mfePct.toFixed(2)}%, MAE −${maePct.toFixed(2)}%) to close ${fmtInrShort(cost?.netPnlInr, true)} net despite neutral/mixed index tape.`,
    };
  }

  // Losing trade forensic hierarchy
  if (settle.code === 'STOP') {
    if (breadthFlippedAgainst) {
      return {
        causeCode: 'TAPE_REVERSAL',
        causeLabel: 'Tape Reversal SL',
        causeTone: 'loss',
        forensicReason: `Entered ${side} at ${entryBreadthPct}% breadth, then market breadth flipped to ${exitBreadthPct}% (Nifty ${fmtPctSigned(tapeMoveWithSidePct)} against), triggering stop-loss at ${trade.exitTimeIst || '—'}.`,
      };
    }
    if (postExitAdversePct != null && postExitAdversePct >= 0.25) {
      const advVerb = side === 'BUY' ? 'fell' : 'rose';
      return {
        causeCode: 'STOP_SAVED_LOSS',
        causeLabel: 'SL Protected Tail',
        causeTone: 'loss',
        forensicReason: `Stopped out at ${trade.exitTimeIst || '—'} (${fmtInrShort(cost?.netPnlInr, true)}), and price ${advVerb} another ${postExitAdversePct.toFixed(2)}% afterward — hard SL prevented a deeper loss.`,
      };
    }
    if (postExitRecoveryPct != null && postExitRecoveryPct >= 0.45) {
      return {
        causeCode: 'STOP_HUNT_WHIPSAW',
        causeLabel: 'Stop-Hunt Whipsaw',
        causeTone: 'loss',
        forensicReason: `Hit SL at ${trade.exitTimeIst || '—'} before reversing +${postExitRecoveryPct.toFixed(2)}% back past entry later in the session — volatility whipsaw around stop level.`,
      };
    }
    return {
      causeCode: 'FAILED_SETUP_SL',
      causeLabel: 'Setup Failed (SL)',
      causeTone: 'loss',
      forensicReason: `${side} impulse failed quickly (MFE only +${mfePct.toFixed(2)}%) and hit hard stop-loss at ${trade.exitTimeIst || '—'} (${fmtInrShort(cost?.netPnlInr, true)} net).`,
    };
  }

  if (givebackPct >= 0.65 && mfePct >= 0.55) {
    return {
      causeCode: 'PROFIT_GIVEBACK',
      causeLabel: 'Winner Reversed',
      causeTone: 'loss',
      forensicReason: `Trade was up +${mfePct.toFixed(2)}% at its peak before giving back ${givebackPct.toFixed(2)}% into ${trade.exitTimeIst || INTRADAY_AUTO_SETTLE_HHMM} close (${fmtInrShort(cost?.netPnlInr, true)} net).`,
    };
  }
  if (breadthFlippedAgainst || (tapeMoveWithSidePct != null && tapeMoveWithSidePct <= -0.25)) {
    return {
      causeCode: 'TAPE_REVERSAL',
      causeLabel: 'Breadth Flip Against',
      causeTone: 'loss',
      forensicReason: `Market tape shifted against ${side} after entry (breadth ${entryBreadthPct ?? '—'}% → ${exitBreadthPct ?? '—'}%, Nifty ${fmtPctSigned(tapeMoveWithSidePct)}), dragging position into a ${fmtInrShort(cost?.netPnlInr, true)} close.`,
    };
  }
  if (sectorRetWithSidePct != null && sectorRetWithSidePct <= -0.60) {
    const rawSecRet = side === 'BUY' ? sectorRetWithSidePct : -sectorRetWithSidePct;
    return {
      causeCode: 'COUNTER_SECTOR_DRAG',
      causeLabel: 'Sector Headwind',
      causeTone: 'loss',
      forensicReason: `${trade.sector || 'Sector'} peers moved ${fmtPctSigned(rawSecRet)} against this ${side} setup across the session, capping follow-through (MFE +${mfePct.toFixed(2)}%).`,
    };
  }
  return {
    causeCode: 'LOW_FOLLOWTHROUGH_CHOP',
    causeLabel: 'Chop / No Follow-Through',
    causeTone: 'loss',
    forensicReason: `Stalled in low-momentum chop (MFE +${mfePct.toFixed(2)}%, MAE −${maePct.toFixed(2)}%) and bled into ${trade.exitTimeIst || INTRADAY_AUTO_SETTLE_HHMM} settlement plus ${fmtInrShort(cost?.totalCharges)} MIS charges.`,
  };
}

function buildGroupStats(items, keyFn, labelFn) {
  const map = new Map();
  for (let i = 0; i < items.length; i += 1) {
    const t = items[i];
    const key = keyFn(t);
    const label = labelFn ? labelFn(t, key) : key;
    let g = map.get(key);
    if (!g) {
      g = {
        key,
        label,
        trades: 0,
        netWins: 0,
        netLosses: 0,
        grossWins: 0,
        grossPnlInr: 0,
        totalChargesInr: 0,
        netPnlInr: 0,
        netPctSum: 0,
        mfeSum: 0,
        maeSum: 0,
        givebackSum: 0,
        symbols: [],
      };
      map.set(key, g);
    }
    g.trades += 1;
    if (t.grossPnlInr > 0) g.grossWins += 1;
    if (t.netPnlInr > 0) g.netWins += 1;
    else g.netLosses += 1;
    g.grossPnlInr += t.grossPnlInr;
    g.totalChargesInr += t.totalCharges;
    g.netPnlInr += t.netPnlInr;
    g.netPctSum += t.netPnlPct;
    g.mfeSum += t.mfePct;
    g.maeSum += t.maePct;
    g.givebackSum += t.givebackPct;
    if (g.symbols.length < 4 && !g.symbols.includes(t.symbol)) g.symbols.push(t.symbol);
  }
  const rows = [...map.values()].map((g) => {
    const netInr = round2(g.netPnlInr) ?? 0;
    const winRatePct = g.trades ? (round2((g.netWins / g.trades) * 100) ?? 0) : 0;
    const avgNetPct = g.trades ? (round2(g.netPctSum / g.trades) ?? 0) : 0;
    // Scale-invariant verdict thresholds so 1 Share / ₹1L / ₹5L presets classify consistently
    const verdict = netInr > 0 && avgNetPct >= 0.05 && winRatePct >= 45
      ? 'WORKED'
      : (netInr < 0 && avgNetPct <= -0.05 ? 'HURT' : 'MIXED');
    return {
      key: g.key,
      label: g.label,
      trades: g.trades,
      netWins: g.netWins,
      netLosses: g.netLosses,
      grossWins: g.grossWins,
      winRatePct,
      grossPnlInr: round2(g.grossPnlInr) ?? 0,
      totalChargesInr: round2(g.totalChargesInr) ?? 0,
      netPnlInr: netInr,
      avgNetPct,
      avgMfePct: g.trades ? (round2(g.mfeSum / g.trades) ?? 0) : 0,
      avgMaePct: g.trades ? (round2(g.maeSum / g.trades) ?? 0) : 0,
      avgGivebackPct: g.trades ? (round2(g.givebackSum / g.trades) ?? 0) : 0,
      verdict,
      symbols: g.symbols,
    };
  });
  return rows;
}

function computeSessionGrade(summary) {
  if (!summary.totalTrades) return { grade: '—', label: 'No Trades', tone: 'muted' };
  const net = summary.totalNetPnlInr;
  const pf = summary.netProfitFactor ?? 0;
  const wr = summary.netWinRatePct ?? 0;
  const avgPct = optNum(summary.avgNetPnlPct) ?? 0;
  if (net > 0 && pf >= 2.2 && wr >= 58) return { grade: 'A+', label: 'Strong Edge Capture', tone: 'profit' };
  if (net > 0 && pf >= 1.4 && wr >= 48) return { grade: 'A', label: 'Solid Positive Session', tone: 'profit' };
  if (net > 0) return { grade: 'B', label: 'Net Profitable', tone: 'profit' };
  if (net === 0 || (avgPct >= -0.25 && pf >= 0.8)) return { grade: 'C', label: 'Flat / Choppy Session', tone: 'warn' };
  return { grade: 'D', label: 'Drawdown Session', tone: 'loss' };
}

/**
 * Run a full deterministic Post-Day Forensic Analysis over a trading session's intraday trades.
 */
export function buildIntradayPostDayAnalysis({
  tradeDate,
  trades = [],
  rowBySym = new Map(),
  marketBreadthByTs = new Map(),
  capitalPerTrade = DEFAULT_INTRADAY_TRADE_CAPITAL,
  scope = 'TRADEBOOK',
  strategyId = '',
  strategyName = '',
} = {}) {
  const safeCap = optNum(capitalPerTrade) ?? DEFAULT_INTRADAY_TRADE_CAPITAL;
  const tape = analyzeSessionTape(tradeDate, marketBreadthByTs, rowBySym);
  const analyzedTrades = [];

  for (let i = 0; i < trades.length; i += 1) {
    const raw = trades[i];
    if (!raw || typeof raw !== 'object') continue;
    const sym = String(raw.symbol || '').trim().toUpperCase();
    const side = raw.signal === 'SELL' ? 'SELL' : (raw.signal === 'BUY' ? 'BUY' : '');
    const entryPx = optNum(raw.price);
    if (!sym || !side || entryPx == null || entryPx <= 0) continue;

    const row = rowBySym && typeof rowBySym.get === 'function' ? rowBySym.get(sym) : null;
    const sector = row?.sector || 'Other';
    const dayBars = normalizeBarDayMetrics(row?.candles, tradeDate);
    const entryTs = optNum(raw.candleTs);
    let exitTs = optNum(raw.exitTs);
    const normExitBucketTs = exitTs != null ? Math.floor(exitTs / 300) * 300 : null;

    let entryBarIdx = -1;
    let exitBarIdx = -1;
    for (let k = 0; k < dayBars.length; k += 1) {
      const b = dayBars[k];
      if (entryBarIdx === -1 && ((entryTs != null && b.ts === entryTs) || (raw.candleTimeIst && b.istTime === raw.candleTimeIst))) {
        entryBarIdx = k;
      }
      if ((exitTs != null && b.ts === exitTs) || (normExitBucketTs != null && b.ts === normExitBucketTs)) exitBarIdx = k;
      else if (exitBarIdx === -1 && raw.exitTimeIst && b.istTime === raw.exitTimeIst) exitBarIdx = k;
    }
    if (entryBarIdx >= 0 && exitBarIdx < entryBarIdx) {
      exitBarIdx = dayBars.length - 1;
      exitTs = dayBars[exitBarIdx]?.ts ?? exitTs;
    }

    const fallbackExitPx = dayBars.length ? dayBars[dayBars.length - 1].c : entryPx;
    const exitPx = optNum(raw.exitPrice) ?? fallbackExitPx;
    const pnlPct = optNum(raw.pnlPct) ?? calcIntradayPnlPct(side, entryPx, exitPx) ?? 0;
    const normTrade = {
      ...raw,
      symbol: sym,
      sector,
      signal: side,
      price: round2(entryPx) ?? entryPx,
      exitPrice: round2(exitPx) ?? exitPx,
      pnlPct: round2(pnlPct) ?? 0,
    };
    const settle = describeTradeSettlement(normTrade);
    const cost = computeIntradayTradeCosts(normTrade, { capitalPerTrade: safeCap });

    // Compute exact bar-by-bar MFE / MAE from entry+1 through exit, clamping post-fill overshoot on exit bar
    let mfePct = 0;
    let maePct = 0;
    let mfeTimeIst = normTrade.candleTimeIst || '';
    let maeTimeIst = normTrade.candleTimeIst || '';
    if (entryBarIdx >= 0 && exitBarIdx > entryBarIdx) {
      for (let k = entryBarIdx + 1; k <= exitBarIdx; k += 1) {
        const b = dayBars[k];
        const isExitBar = k === exitBarIdx;
        const isLastSettle1520 = isExitBar && settle.code === 'CLOSED' && b.istTime >= INTRADAY_AUTO_SETTLE_HHMM;
        let hi = isLastSettle1520 ? b.o : b.h;
        let lo = isLastSettle1520 ? b.o : b.l;
        if (isExitBar && !isLastSettle1520) {
          if (settle.code === 'TARGET') {
            if (side === 'BUY') hi = Math.min(hi, exitPx);
            else lo = Math.max(lo, exitPx);
          } else if (settle.code === 'STOP' || settle.code === 'TRAIL') {
            if (side === 'BUY') {
              lo = Math.max(lo, exitPx);
              hi = Math.min(hi, Math.max(b.o, exitPx));
            } else {
              hi = Math.min(hi, exitPx);
              lo = Math.max(lo, Math.min(b.o, exitPx));
            }
          }
        }
        const fav = side === 'BUY' ? ((hi - entryPx) / entryPx) * 100 : ((entryPx - lo) / entryPx) * 100;
        const adv = side === 'BUY' ? ((entryPx - lo) / entryPx) * 100 : ((hi - entryPx) / entryPx) * 100;
        if (fav > mfePct) { mfePct = fav; mfeTimeIst = b.istTime; }
        if (adv > maePct) { maePct = adv; maeTimeIst = b.istTime; }
      }
    } else {
      mfePct = Math.max(0, pnlPct);
      maePct = Math.max(0, -pnlPct);
    }
    mfePct = round2(mfePct) ?? 0;
    maePct = round2(maePct) ?? 0;
    // Profit giveback only applies when a trade actually reached meaningful unrealized profit (MFE >= +0.25%)
    // and then surrendered part or all of that peak before exit (never count a straight-to-SL loser as giveback).
    const givebackPct = mfePct >= 0.25 ? (round2(Math.max(0, mfePct - pnlPct)) ?? 0) : 0;
    const captureRatioPct = mfePct >= 0.15 ? (round2((pnlPct / mfePct) * 100) ?? null) : null;
    const holdMinutes = entryBarIdx >= 0 && exitBarIdx >= entryBarIdx ? (exitBarIdx - entryBarIdx) * 5 : null;

    // Post-exit follow-through check for STOP / TRAIL / REVERSED exits (through 15:20 IST)
    let postExitAdversePct = null;
    let postExitRecoveryPct = null;
    if (entryBarIdx >= 0 && exitBarIdx >= 0 && exitBarIdx < dayBars.length - 1 && (settle.code === 'STOP' || settle.code === 'TRAIL' || settle.code === 'REVERSED')) {
      let maxPostAdverse = 0;
      let maxPostRecovery = 0;
      for (let k = exitBarIdx + 1; k < dayBars.length; k += 1) {
        const b = dayBars[k];
        if (b.istTime > INTRADAY_AUTO_SETTLE_HHMM) break;
        const advFromExit = side === 'BUY' ? ((exitPx - b.l) / exitPx) * 100 : ((b.h - exitPx) / exitPx) * 100;
        const recFromEntry = side === 'BUY' ? ((b.h - entryPx) / entryPx) * 100 : ((entryPx - b.l) / entryPx) * 100;
        if (advFromExit > maxPostAdverse) maxPostAdverse = advFromExit;
        if (recFromEntry > maxPostRecovery) maxPostRecovery = recFromEntry;
      }
      postExitAdversePct = round2(maxPostAdverse);
      postExitRecoveryPct = round2(maxPostRecovery);
    }

    // Tape & breadth context at entry vs exit
    const entryBr = entryBarIdx >= 0 && marketBreadthByTs?.get ? marketBreadthByTs.get(dayBars[entryBarIdx].ts) : null;
    const exitBr = exitBarIdx >= 0 && marketBreadthByTs?.get ? marketBreadthByTs.get(dayBars[exitBarIdx].ts) : null;
    const entryBreadthPct = entryBr ? round2(entryBr.aboveVwapPct) : null;
    const exitBreadthPct = exitBr ? round2(exitBr.aboveVwapPct) : null;
    const entryNiftyRetPct = entryBr ? round2(entryBr.niftyRetOpenPct) : null;
    const exitNiftyRetPct = exitBr ? round2(exitBr.niftyRetOpenPct) : null;
    const rawTapeMove = entryNiftyRetPct != null && exitNiftyRetPct != null
      ? (exitNiftyRetPct - entryNiftyRetPct)
      : null;
    const tapeMoveWithSidePct = rawTapeMove != null
      ? (round2(side === 'BUY' ? rawTapeMove : -rawTapeMove) ?? 0)
      : null;
    const breadthFlippedAgainst = Boolean(
      entryBreadthPct != null && exitBreadthPct != null && (
        (side === 'BUY' && entryBreadthPct >= 50 && exitBreadthPct <= 44) ||
        (side === 'SELL' && entryBreadthPct <= 50 && exitBreadthPct >= 56)
      )
    );
    const rawSecRet = tape.sectorReturns.get(sector);
    const sectorRetWithSidePct = rawSecRet != null ? (round2(side === 'BUY' ? rawSecRet : -rawSecRet) ?? 0) : null;

    const pillar = classifyIntradaySetupPillar(normTrade.reason, normTrade.strategyId, normTrade.strategyName);
    const windowObj = classifyEntryWindow(normTrade.candleTimeIst);

    const diag = diagnoseTradeCause({
      trade: normTrade,
      cost,
      settle,
      mfePct,
      maePct,
      givebackPct,
      entryBreadthPct,
      exitBreadthPct,
      tapeMoveWithSidePct,
      breadthFlippedAgainst,
      postExitAdversePct,
      postExitRecoveryPct,
      sectorRetWithSidePct,
    });

    analyzedTrades.push({
      id: raw.id || `${tradeDate}_${sym}_${normTrade.strategyId || 'strat'}_${entryTs || i}`,
      symbol: sym,
      sector,
      tradeDate,
      candleTimeIst: normTrade.candleTimeIst || '',
      exitTimeIst: normTrade.exitTimeIst || '',
      strategyId: normTrade.strategyId || strategyId || '',
      strategyName: normTrade.strategyName || strategyName || '',
      pillar,
      windowId: windowObj.id,
      windowLabel: windowObj.label,
      signal: side,
      price: normTrade.price,
      stopLoss: normTrade.stopLoss ?? null,
      target: normTrade.target ?? null,
      exitPrice: normTrade.exitPrice,
      qty: cost?.qty ?? 0,
      grossPnlPct: normTrade.pnlPct,
      grossPnlInr: cost?.grossPnlInr ?? 0,
      totalCharges: cost?.totalCharges ?? 0,
      chargesPct: cost?.chargesPct ?? 0,
      netPnlInr: cost?.netPnlInr ?? 0,
      netPnlPct: cost?.netPnlPct ?? normTrade.pnlPct,
      status: settle.code,
      settlementBadge: settle.badge,
      targetMet: settle.targetMet,
      mfePct,
      mfeTimeIst,
      maePct,
      maeTimeIst,
      givebackPct,
      captureRatioPct,
      holdMinutes,
      entryBreadthPct,
      exitBreadthPct,
      tapeMoveWithSidePct,
      breadthFlippedAgainst,
      postExitAdversePct,
      postExitRecoveryPct,
      causeCode: diag.causeCode,
      causeLabel: diag.causeLabel,
      causeTone: diag.causeTone,
      forensicReason: diag.forensicReason,
      triggerReason: normTrade.reason || '',
    });
  }

  // Executive KPIs
  let grossInr = 0;
  let chargesInr = 0;
  let netInr = 0;
  let netPctSum = 0;
  let netWinSum = 0;
  let netLossSum = 0;
  let grossWins = 0;
  let netWins = 0;
  let chargeEatenCount = 0;
  let chargeEatenLossInr = 0;
  let mfeSum = 0;
  let maeSum = 0;
  let givebackSum = 0;
  let bestTrade = null;
  let worstTrade = null;

  for (let i = 0; i < analyzedTrades.length; i += 1) {
    const t = analyzedTrades[i];
    grossInr += t.grossPnlInr;
    chargesInr += t.totalCharges;
    netInr += t.netPnlInr;
    netPctSum += optNum(t.netPnlPct) ?? 0;
    if (t.grossPnlInr > 0) grossWins += 1;
    if (t.netPnlInr > 0) {
      netWins += 1;
      netWinSum += t.netPnlInr;
    } else {
      netLossSum += Math.abs(t.netPnlInr);
    }
    if (t.causeCode === 'CHARGE_EATEN_GROSS_WIN') {
      chargeEatenCount += 1;
      chargeEatenLossInr += t.netPnlInr;
    }
    mfeSum += t.mfePct;
    maeSum += t.maePct;
    givebackSum += t.givebackPct;
    if (!bestTrade || t.netPnlInr > bestTrade.netPnlInr) bestTrade = t;
    if (!worstTrade || t.netPnlInr < worstTrade.netPnlInr) worstTrade = t;
  }

  const totalTrades = analyzedTrades.length;
  const summary = {
    totalTrades,
    grossWins,
    netWins,
    netLosses: Math.max(0, totalTrades - netWins),
    grossWinRatePct: totalTrades ? (round2((grossWins / totalTrades) * 100) ?? 0) : null,
    netWinRatePct: totalTrades ? (round2((netWins / totalTrades) * 100) ?? 0) : null,
    totalGrossPnlInr: round2(grossInr) ?? 0,
    totalChargesInr: round2(chargesInr) ?? 0,
    totalNetPnlInr: round2(netInr) ?? 0,
    avgNetPnlInr: totalTrades ? (round2(netInr / totalTrades) ?? 0) : 0,
    avgNetPnlPct: totalTrades ? (round2(netPctSum / totalTrades) ?? 0) : 0,
    netProfitFactor: netLossSum > 0 ? (round2(netWinSum / netLossSum) ?? 0) : (netWinSum > 0 ? 99 : null),
    chargeEatenCount,
    chargeEatenLossInr: round2(chargeEatenLossInr) ?? 0,
    avgMfePct: totalTrades ? (round2(mfeSum / totalTrades) ?? 0) : 0,
    avgMaePct: totalTrades ? (round2(maeSum / totalTrades) ?? 0) : 0,
    avgGivebackPct: totalTrades ? (round2(givebackSum / totalTrades) ?? 0) : 0,
    bestTrade: bestTrade ? { symbol: bestTrade.symbol, signal: bestTrade.signal, pillar: bestTrade.pillar, netPnlInr: bestTrade.netPnlInr, netPnlPct: bestTrade.netPnlPct, candleTimeIst: bestTrade.candleTimeIst } : null,
    worstTrade: worstTrade ? { symbol: worstTrade.symbol, signal: worstTrade.signal, pillar: worstTrade.pillar, netPnlInr: worstTrade.netPnlInr, netPnlPct: worstTrade.netPnlPct, candleTimeIst: worstTrade.candleTimeIst } : null,
  };
  summary.sessionGrade = computeSessionGrade(summary);

  // Dimensional Attributions
  const byPillar = buildGroupStats(analyzedTrades, (t) => t.pillar).sort((a, b) => b.netPnlInr - a.netPnlInr);
  const bySide = buildGroupStats(analyzedTrades, (t) => t.signal, (t) => `${t.signal} Trades`).sort((a, b) => b.netPnlInr - a.netPnlInr);
  const byWindow = buildGroupStats(analyzedTrades, (t) => t.windowId, (t) => t.windowLabel)
    .sort((a, b) => a.key.localeCompare(b.key));
  const bySector = buildGroupStats(analyzedTrades, (t) => t.sector).sort((a, b) => b.netPnlInr - a.netPnlInr);
  const byExit = buildGroupStats(analyzedTrades, (t) => t.status, (t) => t.settlementBadge).sort((a, b) => b.netPnlInr - a.netPnlInr);
  const byCause = buildGroupStats(analyzedTrades, (t) => t.causeCode, (t) => t.causeLabel).sort((a, b) => a.netPnlInr - b.netPnlInr);

  // Generate concrete, evidence-backed "What Worked", "What Did Not Work & Why", and "Actionable Takeaways"
  const whatWorked = [];
  const whatDidNotWork = [];
  const takeaways = [];

  if (totalTrades > 0) {
    // 1. Top winning setup pillars
    const winningPillars = byPillar.filter((p) => p.netPnlInr > 0);
    if (winningPillars.length) {
      const top = winningPillars[0];
      whatWorked.push({
        tag: 'Top Setup',
        title: `${top.label} led session P&L (${fmtInrShort(top.netPnlInr, true)} net)`,
        detail: `${top.netWins}/${top.trades} net winners (${top.winRatePct}% WR, avg MFE +${top.avgMfePct.toFixed(2)}%, avg MAE −${top.avgMaePct.toFixed(2)}%) across ${top.symbols.join(', ')}.`,
      });
      if (winningPillars.length >= 2 && winningPillars[1].netPnlInr >= 150) {
        const second = winningPillars[1];
        whatWorked.push({
          tag: 'Runner-Up Setup',
          title: `${second.label} added ${fmtInrShort(second.netPnlInr, true)} net`,
          detail: `${second.netWins}/${second.trades} net winners (${second.winRatePct}% WR) in ${second.symbols.join(', ')}.`,
        });
      }
    }

    // 2. Dominant winning direction tied to tape regime
    const buySide = bySide.find((s) => s.key === 'BUY');
    const sellSide = bySide.find((s) => s.key === 'SELL');
    const winSide = bySide.find((s) => s.netPnlInr > 0);
    if (winSide) {
      whatWorked.push({
        tag: `${winSide.key} Bias`,
        title: `${winSide.key} side aligned with ${tape.regimeLabel} (${fmtInrShort(winSide.netPnlInr, true)})`,
        detail: `${winSide.netWins}/${winSide.trades} ${winSide.key} trades closed net-positive (${winSide.winRatePct}% WR, avg net ${fmtPctSigned(winSide.avgNetPct)}) as Nifty settled ${fmtPctSigned(tape.closeRetPct)} (${tape.breadthClose ?? '—'}% > VWAP).`,
      });
    }

    // 3. Best entry time window
    const bestWin = [...byWindow].sort((a, b) => b.netPnlInr - a.netPnlInr)[0];
    if (bestWin && bestWin.netPnlInr > 0) {
      whatWorked.push({
        tag: 'Best Clock Window',
        title: `${bestWin.label} produced ${fmtInrShort(bestWin.netPnlInr, true)} net`,
        detail: `${bestWin.netWins}/${bestWin.trades} winners (${bestWin.winRatePct}% WR, avg MFE +${bestWin.avgMfePct.toFixed(2)}%) — strongest follow-through window of the day.`,
      });
    }

    // 4. Risk-management protection wins (Targets, Trails, or Stops that saved deeper losses)
    const targetHits = analyzedTrades.filter((t) => t.targetMet);
    const trailLocked = analyzedTrades.filter((t) => t.causeCode === 'TRAIL_LOCKED');
    const slSaved = analyzedTrades.filter((t) => t.causeCode === 'STOP_SAVED_LOSS');
    if (targetHits.length || trailLocked.length) {
      const protSum = [...targetHits, ...trailLocked].reduce((a, t) => a + t.netPnlInr, 0);
      whatWorked.push({
        tag: 'Exit Execution',
        title: `${targetHits.length} Target Hit${targetHits.length === 1 ? '' : 's'} & ${trailLocked.length} Trail/BE Lock${trailLocked.length === 1 ? '' : 's'} (${fmtInrShort(protSum, true)})`,
        detail: `Automated exits banked gains cleanly on ${[...targetHits, ...trailLocked].slice(0, 4).map((t) => t.symbol).join(', ')}.`,
      });
    } else if (slSaved.length) {
      const avgAvoid = round2(slSaved.reduce((a, t) => a + (t.postExitAdversePct || 0), 0) / slSaved.length) ?? 0;
      whatWorked.push({
        tag: 'Risk Discipline',
        title: `Hard Stop-Loss protected capital on ${slSaved.length} failed setup${slSaved.length === 1 ? '' : 's'}`,
        detail: `Stocks (${slSaved.map((t) => t.symbol).join(', ')}) moved adversely an extra ${avgAvoid.toFixed(2)}% on average after stop-out — confirming SL discipline avoided larger tail losses.`,
      });
    }

    // 5. Best sector
    const topSec = bySector[0];
    if (topSec && topSec.netPnlInr > 0 && bySector.length > 1) {
      whatWorked.push({
        tag: 'Leading Sector',
        title: `${topSec.label} contributed ${fmtInrShort(topSec.netPnlInr, true)} net`,
        detail: `${topSec.netWins}/${topSec.trades} winning trades (${topSec.symbols.join(', ')}) with ${fmtPctSigned(tape.sectorReturns.get(topSec.key))} sector session return.`,
      });
    }

    // --- WHAT DID NOT WORK & WHY ---
    // 1. Tape-reversal casualties
    const tapeRevTrades = analyzedTrades.filter((t) => t.causeCode === 'TAPE_REVERSAL');
    if (tapeRevTrades.length) {
      const revLoss = tapeRevTrades.reduce((a, t) => a + t.netPnlInr, 0);
      const revSides = [...new Set(tapeRevTrades.map((t) => t.signal))].join('/');
      whatDidNotWork.push({
        tag: 'Tape Reversal',
        title: `${tapeRevTrades.length} ${revSides} trade${tapeRevTrades.length === 1 ? '' : 's'} caught in mid-session breadth flip (${fmtInrShort(revLoss, true)})`,
        detail: `${tapeRevTrades.slice(0, 5).map((t) => `${t.symbol} (${t.candleTimeIst})`).join(', ')} entered before Nifty 50 breadth reversed from ${tapeRevTrades[0].entryBreadthPct ?? '—'}% toward ${tape.breadthClose ?? '—'}%.`,
      });
    }

    // 2. Worst setup pillar
    const losingPillars = [...byPillar].filter((p) => p.netPnlInr < 0).sort((a, b) => a.netPnlInr - b.netPnlInr);
    if (losingPillars.length) {
      const worstP = losingPillars[0];
      whatDidNotWork.push({
        tag: 'Underperforming Setup',
        title: `${worstP.label} dragged P&L by ${fmtInrShort(worstP.netPnlInr, true)}`,
        detail: `Only ${worstP.netWins}/${worstP.trades} net winners (${worstP.winRatePct}% WR, avg MAE −${worstP.avgMaePct.toFixed(2)}%) across ${worstP.symbols.join(', ')}.`,
      });
    }

    // 3. Losing direction skew
    const loseSide = [...bySide].filter((s) => s.netPnlInr < 0).sort((a, b) => a.netPnlInr - b.netPnlInr)[0];
    if (loseSide && (!winSide || loseSide.key !== winSide.key)) {
      whatDidNotWork.push({
        tag: `${loseSide.key} Headwind`,
        title: `${loseSide.key} entries lost ${fmtInrShort(loseSide.netPnlInr, true)} across ${loseSide.trades} trades`,
        detail: `Only ${loseSide.netWins}/${loseSide.trades} ${loseSide.key} legs survived post-tax (${loseSide.winRatePct}% WR) against a ${tape.regimeLabel.toLowerCase()} tape.`,
      });
    }

    // 4. Profit giveback / winner reversal (only trades that genuinely reached >= +0.50% unrealized profit first)
    const givebackTrades = analyzedTrades.filter((t) => t.causeCode === 'PROFIT_GIVEBACK' || (t.mfePct >= 0.50 && t.givebackPct >= 0.55 && t.netPnlInr <= 0));
    if (givebackTrades.length) {
      const gbLoss = givebackTrades.reduce((a, t) => a + t.netPnlInr, 0);
      const avgGb = round2(givebackTrades.reduce((a, t) => a + t.givebackPct, 0) / givebackTrades.length) ?? 0;
      whatDidNotWork.push({
        tag: 'Profit Giveback',
        title: `${givebackTrades.length} trade${givebackTrades.length === 1 ? '' : 's'} gave back an avg ${avgGb.toFixed(2)}% from peak (${fmtInrShort(gbLoss, true)})`,
        detail: `${givebackTrades.slice(0, 4).map((t) => `${t.symbol} (peak +${t.mfePct.toFixed(2)}% → ${fmtPctSigned(t.grossPnlPct)})`).join(', ')} reversed before 15:20 settlement.`,
      });
    }

    // 5. MIS Brokerage & Tax drag eating gross winners
    if (chargeEatenCount > 0) {
      const ceTrades = analyzedTrades.filter((t) => t.causeCode === 'CHARGE_EATEN_GROSS_WIN');
      whatDidNotWork.push({
        tag: 'MIS Charge Drag',
        title: `${chargeEatenCount} gross winner${chargeEatenCount === 1 ? '' : 's'} flipped net-negative after Zerodha MIS charges`,
        detail: `${ceTrades.slice(0, 4).map((t) => `${t.symbol} (${fmtPctSigned(t.grossPnlPct)} gross)`).join(', ')} closed smaller than the ~0.082% round-trip MIS cost (${fmtInrShort(chargesInr)} total session taxes/brokerage).`,
      });
    }

    // 6. Stop-hunt whipsaws
    const whipsaws = analyzedTrades.filter((t) => t.causeCode === 'STOP_HUNT_WHIPSAW');
    if (whipsaws.length) {
      const wLoss = whipsaws.reduce((a, t) => a + t.netPnlInr, 0);
      whatDidNotWork.push({
        tag: 'Stop Whipsaw',
        title: `${whipsaws.length} stopped trade${whipsaws.length === 1 ? '' : 's'} later recovered past entry (${fmtInrShort(wLoss, true)})`,
        detail: `${whipsaws.map((t) => `${t.symbol} (recovered +${(optNum(t.postExitRecoveryPct) ?? 0).toFixed(2)}%)`).join(', ')} shook out on intraday noise before moving in the original direction.`,
      });
    }

    // 7. Weakest entry time window
    const worstWin = [...byWindow].sort((a, b) => a.netPnlInr - b.netPnlInr)[0];
    if (worstWin && worstWin.netPnlInr < -100 && (!bestWin || worstWin.key !== bestWin.key)) {
      whatDidNotWork.push({
        tag: 'Weakest Window',
        title: `${worstWin.label} entries lost ${fmtInrShort(worstWin.netPnlInr, true)}`,
        detail: `${worstWin.netWins}/${worstWin.trades} winners (${worstWin.winRatePct}% WR) — setups fired in this clock window lacked sustained follow-through.`,
      });
    }

    // --- ACTIONABLE TAKEAWAYS ---
    if (tapeRevTrades.length >= 2) {
      takeaways.push(`Respect mid-session breadth flips: ${tapeRevTrades.length} losses occurred when Nifty 50 breadth crossed 50% against open morning positions — avoid adding counter-breadth trades once tape regime flips.`);
    }
    if (winningPillars.length && losingPillars.length) {
      takeaways.push(`Press proven session edges (${winningPillars[0].label}: ${fmtInrShort(winningPillars[0].netPnlInr, true)}) and stay selective on ${losingPillars[0].label} during ${tape.regimeLabel.toLowerCase()} regimes.`);
    }
    if (chargeEatenCount > 0 || (chargesInr > 0 && Math.abs(grossInr) > 0 && chargesInr > Math.abs(grossInr) * 0.35)) {
      takeaways.push(`Total Zerodha MIS charges were ${fmtInrShort(chargesInr)} across ${totalTrades} trades (${chargeEatenCount} gross winners turned net-negative); focus on higher-ATR setups that easily clear the ~0.082% round-trip cost floor.`);
    }
    if (buySide && sellSide && Math.abs(buySide.netPnlInr - sellSide.netPnlInr) >= 1500) {
      const strong = buySide.netPnlInr > sellSide.netPnlInr ? buySide : sellSide;
      const weak = strong.key === 'BUY' ? sellSide : buySide;
      takeaways.push(`Directional dispersion was wide (${strong.key} ${fmtInrShort(strong.netPnlInr, true)} vs ${weak.key} ${fmtInrShort(weak.netPnlInr, true)}) — confirm 15m index momentum before taking trades opposite the developing session trend.`);
    }
    if (!takeaways.length) {
      takeaways.push(`Maintain 1-trade/stock/day discipline and let causal Target/Trail/15:20 exits work; average session MFE was +${summary.avgMfePct.toFixed(2)}% vs MAE −${summary.avgMaePct.toFixed(2)}%.`);
    }
  }

  // Sort forensic trade list by absolute impact or chronological time (chronological is clearest for debriefing the day)
  analyzedTrades.sort((a, b) => a.candleTimeIst.localeCompare(b.candleTimeIst) || a.symbol.localeCompare(b.symbol));

  return {
    tradeDate,
    scope,
    strategyId,
    strategyName,
    capitalPerTrade: safeCap,
    tape: {
      tradeDate: tape.tradeDate,
      stockSessionCount: tape.stockSessionCount,
      barCount: tape.barCount,
      niftyGapPct: tape.niftyGapPct,
      openRetPct: tape.openRetPct,
      closeRetPct: tape.closeRetPct,
      highRetPct: tape.highRetPct,
      highTimeIst: tape.highTimeIst,
      lowRetPct: tape.lowRetPct,
      lowTimeIst: tape.lowTimeIst,
      intradayRangePct: tape.intradayRangePct,
      breadthOpen: tape.breadthOpen,
      breadth0930: tape.breadth0930,
      breadth1130: tape.breadth1130,
      breadth1330: tape.breadth1330,
      breadthClose: tape.breadthClose,
      breadthHigh: tape.breadthHigh,
      breadthHighTimeIst: tape.breadthHighTimeIst,
      breadthLow: tape.breadthLow,
      breadthLowTimeIst: tape.breadthLowTimeIst,
      regimeCode: tape.regimeCode,
      regimeLabel: tape.regimeLabel,
      regimeTone: tape.regimeTone,
      regimeSummary: tape.regimeSummary,
      sectorLeaderboard: tape.sectorLeaderboard,
    },
    summary,
    whatWorked: whatWorked.slice(0, 5),
    whatDidNotWork: whatDidNotWork.slice(0, 5),
    takeaways: takeaways.slice(0, 4),
    attribution: {
      byPillar,
      bySide,
      byWindow,
      bySector,
      byExit,
      byCause,
    },
    trades: analyzedTrades,
  };
}

/**
 * Format a Post-Day Analysis report as clean Markdown for export/sharing.
 */
export function formatPostDayAnalysisMarkdown(report) {
  if (!report || typeof report !== 'object') return '';
  const s = report.summary || {};
  const t = report.tape || {};
  const lines = [
    `# Intraday Post-Day Analysis — ${report.tradeDate || 'Session'}`,
    '',
    `- **Scope:** ${report.scope === 'TRADEBOOK' ? 'Logged Daily Trade Book' : (report.strategyName || report.strategyId || 'Strategy')}`,
    `- **Market Regime:** ${t.regimeLabel || '—'} (Nifty Gap ${fmtPctSigned(t.niftyGapPct)}, Open→Close ${fmtPctSigned(t.closeRetPct)}, Breadth ${t.breadth0930 ?? '—'}% → ${t.breadthClose ?? '—'}%)`,
    `- **Session Grade:** ${s.sessionGrade?.grade || '—'} (${s.sessionGrade?.label || ''})`,
    `- **Trades:** ${s.totalTrades ?? 0} (${s.netWins ?? 0} Net Wins / ${s.netLosses ?? 0} Losses · ${s.netWinRatePct ?? '—'}% Net WR · Net PF ${s.netProfitFactor ?? '—'})`,
    `- **P&L (${report.capitalPerTrade === 0 ? '1 Share/trade' : `₹${Number(report.capitalPerTrade || 0).toLocaleString('en-IN')}/trade`}):** Gross ${fmtInrShort(s.totalGrossPnlInr, true)} − Charges ${fmtInrShort(s.totalChargesInr)} = **Final Net ${fmtInrShort(s.totalNetPnlInr, true)}**`,
    `- **Excursion Profile:** Avg MFE +${fmtDec2(s.avgMfePct)}% · Avg MAE −${fmtDec2(s.avgMaePct)}% · Avg Giveback ${fmtDec2(s.avgGivebackPct)}%`,
    '',
    '## Session Tape Summary',
    t.regimeSummary || '',
    '',
    '## What Worked',
    ...(report.whatWorked?.length
      ? report.whatWorked.map((w) => `- **${w.title}** — ${w.detail}`)
      : ['- No net-positive drivers recorded in this session.']),
    '',
    '## What Did Not Work & Why',
    ...(report.whatDidNotWork?.length
      ? report.whatDidNotWork.map((w) => `- **${w.title}** — ${w.detail}`)
      : ['- No major loss drivers recorded in this session.']),
    '',
    '## Actionable Takeaways',
    ...(report.takeaways || []).map((k) => `- ${k}`),
    '',
    '## Trade-by-Trade Forensics',
    '| Time | Symbol | Setup | Side | Entry | Exit | MFE | MAE | Charges | Final Net | Settlement | Root Cause | Why |',
    '| :--- | :--- | :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: | :--- | :--- | :--- |',
    ...(report.trades || []).map((tr) => (
      `| ${tr.candleTimeIst} | ${tr.symbol} | ${tr.pillar} | ${tr.signal} | ${fmtInrShort(tr.price)} | ${fmtInrShort(tr.exitPrice)} | +${tr.mfePct.toFixed(2)}% | −${tr.maePct.toFixed(2)}% | ${fmtInrShort(tr.totalCharges)} | ${fmtInrShort(tr.netPnlInr, true)} | ${tr.settlementBadge} | ${tr.causeLabel} | ${String(tr.forensicReason || '').replace(/\|/g, '/')} |`
    )),
    '',
  ];
  return lines.join('\n');
}
