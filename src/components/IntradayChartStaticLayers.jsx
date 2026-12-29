import React, { memo } from 'react';
import { isTradeTargetMet } from '../utils/intradayConstants';
import { optNum } from '../utils/safePrimitives';

const IntradayChartStaticLayers = memo(function IntradayChartStaticLayers({
  allDays,
  geom,
  showVol,
  candles,
  showSignals,
  signals,
  isLatestBarLiveForming,
  latestFullBar,
  W,
  H,
  pad,
  volH,
  priceH,
}) {
  if (!candles.length || !geom) return null;
  const lastBar = candles[candles.length - 1];
  const lastClose = optNum(lastBar?.c);
  const lastOpen = optNum(lastBar?.o) ?? lastClose;
  const lastY = lastClose != null ? geom.yOf(lastClose) : null;

  return (
    <>
      {/* Subtle alternating background shading keyed to full session list so panning never flickers parity */}
      {allDays.length > 1 && geom.dayStarts.map((ds, i) => {
        const dayIdxInAll = allDays.indexOf(ds.date);
        const isLatestSession = ds.date === allDays[allDays.length - 1];
        if (isLatestSession || dayIdxInAll < 0 || dayIdxInAll % 2 !== 0) return null;
        const nextStart = geom.dayStarts[i + 1];
        const x1 = i === 0 ? pad.left : ds.x - geom.slot / 2;
        const x2 = nextStart ? nextStart.x - geom.slot / 2 : W - pad.right;
        const bw = Math.max(0, x2 - x1);
        return (
          <rect
            key={`bg-${ds.date}`}
            x={x1}
            y={pad.top}
            width={bw}
            height={H - pad.bottom - pad.top}
            className="intraday-prev-day-band"
          />
        );
      })}

      {/* Horizontal price grid + right Y-axis labels */}
      {geom.yTicks.map((t, i) => (
        <g key={i}>
          <line x1={pad.left} x2={W - pad.right} y1={t.y} y2={t.y} className="intraday-grid-line" />
          <text x={W - pad.right + 6} y={t.y + 3.5} className="intraday-axis-text num">
            {t.val.toFixed(2)}
          </text>
        </g>
      ))}

      {/* Session day vertical separators & date badges with full left/right overlap guard */}
      {geom.dayStarts.map((ds, i) => {
        const nearRightEdge = ds.x > W - pad.right - 72;
        const prevDs = i > 0 ? geom.dayStarts[i - 1] : null;
        const labelX = nearRightEdge ? W - pad.right - 2 : ds.x + 2;
        const minClearX = prevDs ? prevDs.x + 68 : -Infinity;
        const fitsWithoutOverlap = !prevDs || (nearRightEdge ? labelX - 42 > minClearX : labelX > minClearX);
        const labelText = nearRightEdge ? ds.date.slice(5) : ds.date;
        return (
          <g key={ds.date}>
            {i > 0 && (
              <line
                x1={ds.x - geom.slot / 2}
                x2={ds.x - geom.slot / 2}
                y1={pad.top}
                y2={H - pad.bottom}
                className="intraday-day-sep"
              />
            )}
            {fitsWithoutOverlap && (
              <text
                x={labelX}
                y={pad.top - 7}
                textAnchor={nearRightEdge ? 'end' : 'start'}
                className="intraday-day-label num"
              >
                {labelText}
              </text>
            )}
          </g>
        );
      })}

      {/* Bollinger Bands Shaded Channel */}
      {geom.bbArea && <path d={geom.bbArea} fill="rgba(129, 140, 248, 0.1)" />}
      {geom.bbUpPath && <path d={geom.bbUpPath} fill="none" stroke="#818cf8" strokeWidth="1.1" strokeDasharray="3 2" opacity="0.8" />}
      {geom.bbMidPath && <path d={geom.bbMidPath} fill="none" stroke="#818cf8" strokeWidth="1" opacity="0.6" />}
      {geom.bbLoPath && <path d={geom.bbLoPath} fill="none" stroke="#818cf8" strokeWidth="1.1" strokeDasharray="3 2" opacity="0.8" />}

      {/* Central Pivot Range (CPR TC/BC) Shaded Zone */}
      {geom.cprArea && <path d={geom.cprArea} fill="rgba(217, 119, 6, 0.11)" />}
      {geom.cprTcPath && <path d={geom.cprTcPath} fill="none" stroke="#d97706" strokeWidth="1.2" strokeDasharray="4 3" opacity="0.88" />}
      {geom.cprBcPath && <path d={geom.cprBcPath} fill="none" stroke="#d97706" strokeWidth="1.2" strokeDasharray="4 3" opacity="0.88" />}

      {/* ORB 15-min High/Low Bands & Previous Day Close (PDC) */}
      {geom.orbHiPath && <path d={geom.orbHiPath} fill="none" stroke="#10b981" strokeWidth="1.35" strokeDasharray="4 3" opacity="0.9" />}
      {geom.orbLoPath && <path d={geom.orbLoPath} fill="none" stroke="#ef4444" strokeWidth="1.35" strokeDasharray="4 3" opacity="0.9" />}
      {geom.pdcPath && <path d={geom.pdcPath} fill="none" stroke="#b45309" strokeWidth="1.3" strokeDasharray="6 4" opacity="0.85" />}

      {/* Volume Histogram */}
      {showVol && candles.map((b, i) => {
        const o = optNum(b?.o);
        const c = optNum(b?.c);
        if (o == null || c == null) return null;
        const up = c >= o;
        const vol = Math.max(0, optNum(b?.v) ?? 0);
        const vh = Math.max(1, (vol / geom.maxVol) * volH);
        const vy = H - pad.bottom - vh;
        return (
          <rect
            key={`v-${b.ts ?? i}`}
            x={geom.xOf(i) - geom.candleW / 2}
            y={vy}
            width={geom.candleW}
            height={vh}
            fill={up ? 'rgba(16, 185, 129, 0.3)' : 'rgba(239, 68, 68, 0.3)'}
          />
        );
      })}

      {/* OHLC Candlesticks */}
      {candles.map((b, i) => {
        const o = optNum(b?.o);
        const h = optNum(b?.h);
        const l = optNum(b?.l);
        const c = optNum(b?.c);
        if (o == null || h == null || l == null || c == null) return null;
        const cx = geom.xOf(i);
        const up = c >= o;
        const col = up ? '#10b981' : '#ef4444';
        const yHi = geom.yOf(h);
        const yLo = geom.yOf(l);
        const yO = geom.yOf(o);
        const yC = geom.yOf(c);
        const bodyTop = Math.min(yO, yC);
        const bodyH = Math.max(1.2, Math.abs(yC - yO));
        const isForming = isLatestBarLiveForming && latestFullBar && b.ts === latestFullBar.ts;
        return (
          <g key={b.ts ?? i}>
            {isForming && (
              <rect
                x={cx - geom.candleW / 2 - 2.5}
                y={Math.min(yHi, bodyTop) - 3}
                width={geom.candleW + 5}
                height={Math.max(yLo - yHi, bodyH) + 6}
                rx="2.5"
                fill={up ? 'rgba(16, 185, 129, 0.12)' : 'rgba(239, 68, 68, 0.12)'}
                stroke={col}
                strokeWidth="0.9"
                strokeDasharray="2 2"
              />
            )}
            <line x1={cx} x2={cx} y1={yHi} y2={yLo} stroke={col} strokeWidth="1" />
            <rect
              x={cx - geom.candleW / 2}
              y={bodyTop}
              width={geom.candleW}
              height={bodyH}
              fill={col}
              rx="0.6"
            />
          </g>
        );
      })}

      {/* VWAP, EMA 9/21/200, SuperTrend Lines */}
      {geom.ema200Path && <path d={geom.ema200Path} fill="none" stroke="#e11d48" strokeWidth="1.5" strokeDasharray="7 3" opacity="0.85" />}
      {geom.vwapPath && <path d={geom.vwapPath} fill="none" stroke="#8b5cf6" strokeWidth="1.65" strokeDasharray="5 3" />}
      {geom.ema9Path && <path d={geom.ema9Path} fill="none" stroke="#38bdf8" strokeWidth="1.4" />}
      {geom.ema21Path && <path d={geom.ema21Path} fill="none" stroke="#f59e0b" strokeWidth="1.4" />}
      {geom.stSegs.map((seg, idx) => (
        <path
          key={`st-${idx}`}
          d={seg.d}
          fill="none"
          stroke={seg.dir === 1 ? '#14b8a6' : '#f43f5e'}
          strokeWidth="1.85"
        />
      ))}

      {/* Latest LTP Dashed Reference Line */}
      {lastY != null && (
        <line
          x1={pad.left}
          x2={W - pad.right}
          y1={lastY}
          y2={lastY}
          stroke={lastClose >= lastOpen ? '#10b981' : '#ef4444'}
          strokeWidth="1"
          strokeDasharray="2 3"
          opacity="0.75"
        />
      )}

      {/* BUY (▲) and SELL (▼) Strategy Signal Markers + Trade Connector + Settlement Exit Markers (TARGET / TRAIL / SL / 15:20 AUTO) */}
      {showSignals && signals.map((sig) => {
        const b = sig.relIdx != null ? candles[sig.relIdx] : null;
        const bLo = optNum(b?.l);
        const bHi = optNum(b?.h);
        const hasEntry = Boolean(b && bLo != null && bHi != null);
        const exitPx = optNum(sig.exitPrice);
        const isSettled = sig.status && sig.status !== 'OPEN';
        const hasExitMarker = Boolean(isSettled && sig.exitRelIdx != null && candles[sig.exitRelIdx] && exitPx != null);
        if (!hasEntry && !hasExitMarker) return null;
        const cx = hasEntry ? geom.xOf(sig.relIdx) : null;
        const entryPx = hasEntry ? (optNum(sig.price) ?? optNum(b.c)) : null;
        const entryY = entryPx != null ? Math.max(pad.top + 8, Math.min(pad.top + priceH - 8, geom.yOf(entryPx))) : null;
        const isBuy = sig.signal === 'BUY';
        const baseY = hasEntry
          ? (isBuy
              ? Math.min(pad.top + priceH - 18, geom.yOf(bLo) + 12)
              : Math.max(pad.top + 22, geom.yOf(bHi) - 12))
          : null;
        const fill = isBuy ? '#10b981' : '#ef4444';
        const tri = hasEntry
          ? (isBuy
              ? `${cx},${baseY - 6} ${cx - 5.5},${baseY + 4} ${cx + 5.5},${baseY + 4}`
              : `${cx},${baseY + 6} ${cx - 5.5},${baseY - 4} ${cx + 5.5},${baseY - 4}`)
          : '';
        const exX = hasExitMarker ? geom.xOf(sig.exitRelIdx) : null;
        const exY = hasExitMarker ? Math.max(pad.top + 10, Math.min(pad.top + priceH - 10, geom.yOf(exitPx))) : null;
        const pnlNum = optNum(sig.pnlPct);
        const targetMet = isTradeTargetMet(sig);
        const isProfit = pnlNum == null ? targetMet || sig.status === 'TRAIL' : pnlNum >= 0;
        const exCol = targetMet
          ? '#047857'
          : sig.status === 'TRAIL'
          ? '#0d9488'
          : sig.status === 'STOP'
          ? '#dc2626'
          : sig.status === 'REVERSED' || sig.status === 'REVERSAL'
          ? '#d97706'
          : (isProfit ? '#0f766e' : '#b91c1c');
        const exGlyph = targetMet
          ? '✓'
          : sig.status === 'STOP'
          ? '✕'
          : sig.status === 'TRAIL'
          ? 'T'
          : sig.status === 'REVERSED' || sig.status === 'REVERSAL'
          ? '⇄'
          : 'C';
        return (
          <g key={`sig-${sig.ts}-${sig.signal}`} className="intraday-sig-marker">
            {hasEntry && hasExitMarker && entryY != null && exX != null && exY != null && sig.exitRelIdx !== sig.relIdx && (
              <line
                x1={cx}
                y1={entryY}
                x2={exX}
                y2={exY}
                stroke={isProfit ? '#10b981' : '#ef4444'}
                strokeWidth="1.2"
                strokeDasharray="3 2.5"
                opacity="0.72"
              />
            )}
            {hasEntry && sig.isReversal && (
              <circle cx={cx} cy={baseY} r="9" fill="none" stroke="#f59e0b" strokeWidth="1.5" opacity="0.95" />
            )}
            {hasEntry && <polygon points={tri} fill={fill} stroke="#ffffff" strokeWidth="0.9" />}
            {hasEntry && (
              <text
                x={cx}
                y={isBuy ? baseY + 13 : baseY - 8}
                textAnchor="middle"
                fill={isBuy ? 'var(--profit)' : 'var(--loss)'}
                fontSize="9"
                fontWeight="800"
              >
                {isBuy ? 'B' : 'S'}
              </text>
            )}
            {hasExitMarker && exX != null && exY != null && (() => {
              const isPlainAutoClose = sig.status === 'CLOSED' && !targetMet;
              return (
                <g>
                  <circle
                    cx={exX}
                    cy={exY}
                    r="6"
                    fill={isPlainAutoClose ? '#1e293b' : exCol}
                    stroke={isPlainAutoClose ? (isProfit ? '#10b981' : '#ef4444') : '#ffffff'}
                    strokeWidth={isPlainAutoClose ? '1.6' : '1.1'}
                  />
                  <text x={exX} y={exY + 3} textAnchor="middle" fill="#ffffff" fontSize="7.5" fontWeight="800">
                    {exGlyph}
                  </text>
                </g>
              );
            })()}
          </g>
        );
      })}

      {/* Bottom X-axis IST time ticks */}
      {geom.xTicks.map((xt, i) => {
        const anchor = i === 0 ? 'start' : xt.x > W - pad.right - 36 ? 'end' : 'middle';
        const tx = i === 0 ? pad.left : xt.x > W - pad.right - 36 ? W - pad.right : xt.x;
        return (
          <text
            key={`x-${xt.idx}`}
            x={tx}
            y={H - 10}
            textAnchor={anchor}
            className="intraday-axis-text num"
          >
            {xt.label}
          </text>
        );
      })}
    </>
  );
});

export default IntradayChartStaticLayers;
