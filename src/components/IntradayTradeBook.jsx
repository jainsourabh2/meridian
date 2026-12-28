import React, { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  CheckCircle2,
  Clock,
  Download,
  Filter,
  Loader2,
  Radar,
  Search,
  Trash2,
  XCircle,
} from 'lucide-react';
import { csvCell, downloadFile, fmtInrExact } from '../utils/format';
import {
  INTRADAY_AUTO_SETTLE_HHMM,
  computeTradeBookStats,
  describeTradeSettlement,
  isTradeTargetMet,
} from '../utils/intradayConstants';
import { optNum } from '../utils/safePrimitives';

function fmtSignedPct(v) {
  const n = optNum(v);
  if (n == null) return '—';
  return `${n >= 0 ? '+' : ''}${n.toFixed(2)}%`;
}

function fmtIsoToIstTime(iso) {
  if (!iso) return '';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  const ist = new Date(ms + 19_800_000);
  const hh = String(ist.getUTCHours()).padStart(2, '0');
  const mm = String(ist.getUTCMinutes()).padStart(2, '0');
  const ss = String(ist.getUTCSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

const IntradayTradeBook = memo(function IntradayTradeBook({
  tradeBook,
  strategies = [],
  activeStrategyId,
  syncingAll = false,
  busy = false,
  wsLive = false,
  isMarketLive = false,
  lastTickAt = null,
  onSelectEntry,
  onSyncAllStrategies,
  onClearBook,
}) {
  const [stratFilter, setStratFilter] = useState('ALL');
  const [sideFilter, setSideFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [query, setQuery] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);
  const [tickDirById, setTickDirById] = useState(() => ({}));
  const prevPxByIdRef = useRef(new Map());

  const items = tradeBook?.items || [];
  const purgeTime = tradeBook?.purgeHhmmIst || '08:30';
  const todayIst = tradeBook?.todayIst || '';
  const hhmm = tradeBook?.hhmm || '';
  const activeSessionDate = items[0]?.tradeDate || todayIst;
  const clearsThisMorning = Boolean(hhmm && hhmm < purgeTime && activeSessionDate && todayIst && activeSessionDate < todayIst);
  const purgePhrase = clearsThisMorning ? `this morning at ${purgeTime} IST` : `tomorrow morning at ${purgeTime} IST`;
  const lastLiveTickIst = useMemo(
    () => fmtIsoToIstTime(lastTickAt || tradeBook?.liveUpdatedAt || ''),
    [lastTickAt, tradeBook?.liveUpdatedAt]
  );

  // Track per-row live price tick direction (up/down) so WebSocket updates visibly pulse
  useEffect(() => {
    const prevMap = prevPxByIdRef.current;
    const nextDirs = {};
    let hasNewMove = false;
    const activeIds = new Set();
    for (let i = 0; i < items.length; i += 1) {
      const r = items[i];
      if (!r?.id) continue;
      activeIds.add(r.id);
      const px = optNum(r.exitPrice);
      if (px == null || px <= 0) continue;
      if (r.status === 'OPEN' && prevMap.has(r.id)) {
        const prev = prevMap.get(r.id);
        if (px > prev) {
          nextDirs[r.id] = 'up';
          hasNewMove = true;
        } else if (px < prev) {
          nextDirs[r.id] = 'down';
          hasNewMove = true;
        }
      }
      prevMap.set(r.id, px);
    }
    for (const k of prevMap.keys()) {
      if (!activeIds.has(k)) prevMap.delete(k);
    }
    if (!hasNewMove) return undefined;
    setTickDirById((cur) => ({ ...cur, ...nextDirs }));
    const clearIds = Object.keys(nextDirs);
    const timer = setTimeout(() => {
      setTickDirById((cur) => {
        let changed = false;
        const copy = { ...cur };
        for (const id of clearIds) {
          if (copy[id]) {
            delete copy[id];
            changed = true;
          }
        }
        return changed ? copy : cur;
      });
    }, 900);
    return () => clearTimeout(timer);
  }, [items]);

  useEffect(() => {
    if (!items.length && confirmClear) setConfirmClear(false);
  }, [items.length, confirmClear]);

  const totalTargetMetCount = useMemo(
    () => (tradeBook?.stats?.targetLegs != null ? tradeBook.stats.targetLegs : items.filter((row) => isTradeTargetMet(row)).length),
    [tradeBook?.stats?.targetLegs, items]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toUpperCase();
    return items.filter((row) => {
      if (stratFilter === 'ACTIVE' && row.strategyId !== activeStrategyId) return false;
      if (stratFilter !== 'ALL' && stratFilter !== 'ACTIVE' && row.strategyId !== stratFilter) return false;
      if (sideFilter !== 'ALL' && row.signal !== sideFilter) return false;
      if (statusFilter === 'TARGET') {
        if (!isTradeTargetMet(row)) return false;
      } else if (statusFilter === 'TRAIL' || statusFilter === 'REVERSED' || statusFilter === 'CLOSED') {
        if (row.status !== statusFilter || isTradeTargetMet(row)) return false;
      } else if (statusFilter !== 'ALL' && row.status !== statusFilter) {
        return false;
      }
      if (q && !String(row?.symbol || '').toUpperCase().includes(q) && !String(row?.strategyName || '').toUpperCase().includes(q)) return false;
      return true;
    });
  }, [items, stratFilter, activeStrategyId, sideFilter, statusFilter, query]);

  const isFiltered = stratFilter !== 'ALL' || sideFilter !== 'ALL' || statusFilter !== 'ALL' || Boolean(query.trim());
  const displayStats = useMemo(() => {
    if (!isFiltered && tradeBook?.stats) return tradeBook.stats;
    return computeTradeBookStats(filtered);
  }, [isFiltered, tradeBook?.stats, filtered]);
  const strategyCount = strategies.length || 10;
  const strategyShortById = useMemo(() => {
    const map = new Map();
    for (const s of strategies) {
      if (s?.id && s?.shortName) map.set(s.id, s.shortName);
    }
    return map;
  }, [strategies]);

  const handleExportCsv = () => {
    const headers = [
      'Symbol', 'Trade Date', 'Time (IST)', 'Strategy', 'Signal', 'Reversal',
      'Entry Price', 'Stop-Loss', 'Target', 'Exit / Live', 'Exit Time (IST)', 'P&L %', 'Settlement', 'Settlement Detail', 'Target Met', 'Reason',
    ];
    const rows = filtered.map((r) => {
      const settle = describeTradeSettlement(r);
      return [
        r.symbol,
        r.tradeDate,
        r.candleTimeIst,
        r.strategyName,
        r.signal,
        r.isReversal ? 'Yes' : 'No',
        r.price,
        r.stopLoss ?? '',
        r.target ?? '',
        r.exitPrice ?? '',
        r.exitTimeIst || '',
        r.pnlPct ?? '',
        settle.badge,
        settle.detail,
        settle.targetMet ? 'Yes' : 'No',
        r.reason,
      ];
    });
    const csv = [headers.map((v) => csvCell(v)).join(','), ...rows.map((row) => row.map((v) => csvCell(v)).join(','))].join('\n');
    downloadFile(`meridian-intraday-tradebook-${activeSessionDate || 'session'}.csv`, csv, 'text/csv;charset=utf-8;');
  };

  return (
    <div className="intraday-tb-section">
      <div className="intraday-tb-header">
        <div>
          <h3 className="intraday-tb-title">
            Daily Intraday Signal Trade Book
            <span className="pill-subtle num">{filtered.length} / {items.length}</span>
            {wsLive && isMarketLive ? (
              <span className="intraday-tb-live-pill live num" title="Open legs & settlements update in real time from Kite WebSocket live prices">
                <span className="intraday-live-dot" aria-hidden="true" />
                Live WS Prices{lastLiveTickIst ? ` · ${lastLiveTickIst}` : ''}
              </span>
            ) : isMarketLive ? (
              <span className="intraday-tb-live-pill syncing" title="Open legs & settlements update automatically with live market prices">
                <span className="intraday-live-dot" aria-hidden="true" />
                Live Market Sync
              </span>
            ) : null}
          </h3>
          <p className="intraday-tb-sub">
            <Clock size={12} /> Trades settle automatically on <strong>Target Hit</strong>, <strong>Stop-Loss Hit</strong>, <strong>Trailing Stop</strong>, or at{' '}
            <strong>{INTRADAY_AUTO_SETTLE_HHMM} IST</strong> (10 mins before 15:30 close) at current price irrespective of P&amp;L. Session ({activeSessionDate || 'current session'}) entries{' '}
            <strong>auto-delete {purgePhrase}</strong>.
          </p>
        </div>

        <div className="intraday-tb-actions">
          <button
            type="button"
            className="btn btn-sm"
            onClick={onSyncAllStrategies}
            disabled={syncingAll || busy}
            title={`Run all ${strategyCount} intraday strategies across all 50 Nifty 50 stocks and log every signal into today's Trade Book`}
          >
            {syncingAll ? <Loader2 size={13} className="spin" /> : <Radar size={13} />}
            Scan All {strategyCount} Strategies
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={handleExportCsv}
            disabled={!filtered.length}
          >
            <Download size={13} /> CSV
          </button>
          {!confirmClear ? (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setConfirmClear(true)}
              disabled={!items.length || busy}
              title="Clear today's intraday trade book"
            >
              <Trash2 size={13} /> Clear Book
            </button>
          ) : (
            <span className="intraday-confirm-inline">
              <span>Delete {items.length} entries?</span>
              <button
                type="button"
                className="btn btn-sm btn-danger"
                disabled={busy}
                onClick={() => {
                  setConfirmClear(false);
                  onClearBook?.();
                }}
              >
                Confirm
              </button>
              <button type="button" className="btn btn-sm" onClick={() => setConfirmClear(false)}>
                Cancel
              </button>
            </span>
          )}
        </div>
      </div>

      {/* Trade Book KPI Strip (reacts live to active filters) */}
      <div className="intraday-tb-kpis">
        <div className="intraday-tb-kpi">
          <span>{isFiltered ? 'Matching Rows' : 'Logged Today'}</span>
          <strong className="num">{displayStats.total}</strong>
        </div>
        <div className="intraday-tb-kpi">
          <span>BUY Signals</span>
          <strong className="num pos">{displayStats.buys}</strong>
        </div>
        <div className="intraday-tb-kpi">
          <span>SELL Signals</span>
          <strong className="num neg">{displayStats.sells}</strong>
        </div>
        <div className="intraday-tb-kpi">
          <span>Reversals (B↔S)</span>
          <strong className="num">{displayStats.reversals}</strong>
        </div>
        <div className={`intraday-tb-kpi ${displayStats.targetLegs > 0 ? 'intraday-tb-kpi-target' : ''}`}>
          <span>Target / Trail / SL / 15:20</span>
          <strong className="num">
            <span className="pos">{displayStats.targetLegs}</span> · <span className="pos">{displayStats.trailLegs}</span> / <span className="neg">{displayStats.stopLegs}</span> / <span className="muted">{displayStats.closedLegs ?? 0}</span>
            {displayStats.openLegs > 0 ? ` (${displayStats.openLegs} open)` : ''}
          </strong>
        </div>
        <div className="intraday-tb-kpi">
          <span>Hit Rate / PF</span>
          <strong className="num">
            {displayStats.winRatePct != null ? `${displayStats.winRatePct}%` : '—'}
            {displayStats.profitFactor != null ? ` · ${displayStats.profitFactor.toFixed(2)}` : ''}
          </strong>
        </div>
        <div className="intraday-tb-kpi">
          <span>Session Net / Avg</span>
          <strong className={`num ${displayStats.netPnlPct == null ? 'muted' : displayStats.netPnlPct >= 0 ? 'pos' : 'neg'}`}>
            {fmtSignedPct(displayStats.netPnlPct)}
            {displayStats.avgPnlPct != null ? ` (${fmtSignedPct(displayStats.avgPnlPct)})` : ''}
          </strong>
        </div>
      </div>

      {/* Trade Book Filter Bar */}
      <div className="intraday-tb-filters">
        <div className="intraday-search-box">
          <Search size={13} />
          <input
            type="text"
            placeholder="Filter symbol or strategy..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Filter trade book"
          />
        </div>
        <div className="intraday-filter-group">
          <Filter size={13} />
          <select
            value={stratFilter}
            onChange={(e) => setStratFilter(e.target.value)}
            aria-label="Filter by strategy"
          >
            <option value="ALL">All Logged Strategies</option>
            <option value="ACTIVE">Active Chart Strategy Only</option>
            {strategies.map((s) => (
              <option key={s.id} value={s.id}>{s.shortName}</option>
            ))}
          </select>
          <select
            value={sideFilter}
            onChange={(e) => setSideFilter(e.target.value)}
            aria-label="Filter by signal side"
          >
            <option value="ALL">BUY + SELL</option>
            <option value="BUY">BUY Only</option>
            <option value="SELL">SELL Only</option>
          </select>
          <button
            type="button"
            className={`intraday-target-filter-btn ${statusFilter === 'TARGET' ? 'active' : ''}`}
            aria-pressed={statusFilter === 'TARGET'}
            onClick={() => setStatusFilter((cur) => (cur === 'TARGET' ? 'ALL' : 'TARGET'))}
            title="Show only trades that met their target and closed successfully"
          >
            <CheckCircle2 size={12} />
            Target Met ({totalTargetMetCount})
          </button>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Filter by trade settlement status"
          >
            <option value="ALL">All Settlements</option>
            <option value="OPEN">OPEN (Active)</option>
            <option value="TARGET">TARGET HIT (Settled)</option>
            <option value="TRAIL">TRAIL SL (Profit Locked)</option>
            <option value="STOP">SL HIT (Stop-Loss)</option>
            <option value="CLOSED">AUTO-SETTLED ({INTRADAY_AUTO_SETTLE_HHMM} IST)</option>
            <option value="REVERSED">REVERSED</option>
          </select>
        </div>
      </div>

      {/* Scrollable Trade Book Table with sticky header & pinned symbol */}
      <div className="table-wrap intraday-tb-wrap">
        <table>
          <thead>
            <tr>
              <th>Symbol</th>
              <th>Time (IST)</th>
              <th>Strategy</th>
              <th>Signal</th>
              <th className="num">Entry</th>
              <th className="num">Stop-Loss</th>
              <th className="num">Target</th>
              <th className="num">Live / Exit</th>
              <th className="num">P&amp;L %</th>
              <th>Settlement</th>
              <th>Trigger Reason</th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={11} className="intraday-tb-empty-cell">
                  {items.length === 0
                    ? `No intraday signals logged for today (${todayIst || 'current session'}) yet. Trades settle automatically on Target/SL or at ${INTRADAY_AUTO_SETTLE_HHMM} IST (10m pre-close) and clear every morning at ${purgeTime} IST.`
                    : 'No trade book rows match your current filters.'}
                </td>
              </tr>
            ) : (
              filtered.map((row) => {
                const settle = describeTradeSettlement(row);
                const targetMet = settle.targetMet;
                const isStopHit = settle.code === 'STOP';
                const sigStr = String(row?.signal || '');
                const pillClass = targetMet
                  ? 'st-target-met'
                  : settle.tone === 'closed-pos'
                  ? 'st-closed-pos'
                  : settle.tone === 'closed-neg'
                  ? 'st-closed-neg'
                  : `st-${settle.code.toLowerCase()}`;
                return (
                  <tr
                    key={row.id}
                    className={`intraday-tb-row clickable ${targetMet ? 'intraday-tb-row-target-hit' : isStopHit ? 'intraday-tb-row-stop-hit' : ''}`}
                    data-target-met={targetMet ? 'true' : undefined}
                    data-settlement={settle.code}
                    onClick={() => onSelectEntry?.(row.symbol, row.strategyId)}
                    title={`${settle.detail} (${fmtSignedPct(row.pnlPct)}). Click to view ${row.symbol} on ${row.strategyName}.`}
                  >
                    <td>
                      <button
                        type="button"
                        className="intraday-sym-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectEntry?.(row.symbol, row.strategyId);
                        }}
                      >
                        {targetMet && <CheckCircle2 size={13} className="intraday-target-hit-icon" aria-hidden="true" />}
                        {isStopHit && <XCircle size={13} className="intraday-stop-hit-icon" aria-hidden="true" />}
                        {row.symbol}
                      </button>
                    </td>
                    <td className="num">
                      <div>{row.candleTimeIst}</div>
                      <div className="muted-xs">{row.tradeDate}</div>
                    </td>
                    <td>
                      <span className="intraday-strat-pill" title={row.strategyName}>
                        {strategyShortById.get(row.strategyId) || row.strategyName}
                      </span>
                    </td>
                    <td>
                      <span className={`intraday-sig-chip sig-${sigStr.toLowerCase()}`}>
                        {sigStr || '—'}
                      </span>
                      {row.isReversal && (
                        <span className="intraday-rev-tag" title="Opposite-side reversal (BUY ↔ SELL)">
                          <ArrowLeftRight size={10} /> REV
                        </span>
                      )}
                    </td>
                    <td className="num">{fmtInrExact(row.price)}</td>
                    <td className={`num neg ${isStopHit ? 'intraday-stop-cell-hit' : ''}`}>
                      {row.stopLoss != null ? fmtInrExact(row.stopLoss) : '—'}
                    </td>
                    <td className={`num pos ${targetMet ? 'intraday-target-cell-hit' : ''}`}>
                      {row.target != null ? (
                        <span className="intraday-target-val">
                          {fmtInrExact(row.target)}
                          {targetMet && <span className="intraday-target-check" title="Target price reached">✓</span>}
                        </span>
                      ) : '—'}
                    </td>
                    <td className={`num ${targetMet ? 'pos' : isStopHit ? 'neg' : ''} ${tickDirById[row.id] ? `intraday-tick-${tickDirById[row.id]}` : ''}`}>
                      {row.exitPrice != null ? (
                        <>
                          <div className={settle.isSettled ? 'intraday-exit-hit-px' : (row.liveUpdated ? 'intraday-live-px' : undefined)}>
                            {fmtInrExact(row.exitPrice)}
                          </div>
                          {(row.exitTimeSecIst || row.exitTimeIst) && (
                            <div className={`muted-xs ${!settle.isSettled && (row.liveUpdated || (wsLive && isMarketLive)) ? 'intraday-live-time' : ''}`}>
                              {settle.isSettled
                                ? `Settled ${row.exitTimeIst || row.exitTimeSecIst}`
                                : `Live ${row.exitTimeSecIst || row.exitTimeIst}`}
                            </div>
                          )}
                        </>
                      ) : '—'}
                    </td>
                    <td className={`num ${row.pnlPct == null ? 'muted' : row.pnlPct >= 0 ? 'pos' : 'neg'}`}>
                      <strong>{fmtSignedPct(row.pnlPct)}</strong>
                    </td>
                    <td>
                      <div className="intraday-settle-cell">
                        <span className={`intraday-status-pill ${pillClass}`} title={settle.detail}>
                          {targetMet && <CheckCircle2 size={11} aria-hidden="true" />}
                          {isStopHit && <XCircle size={11} aria-hidden="true" />}
                          {settle.code === 'CLOSED' && <Clock size={11} aria-hidden="true" />}
                          {settle.badge}
                        </span>
                        <span className="intraday-settle-sub">{settle.subLabel}</span>
                      </div>
                    </td>
                    <td className="intraday-reason-cell">{row.reason}</td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
});

export default IntradayTradeBook;
