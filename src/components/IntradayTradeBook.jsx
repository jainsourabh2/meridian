import React, { memo, useEffect, useMemo, useState } from 'react';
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
} from 'lucide-react';
import { csvCell, downloadFile, fmtPrice } from '../utils/format';
import { computeTradeBookStats, isTradeTargetMet } from '../utils/intradayConstants';
import { optNum } from '../utils/safePrimitives';

function fmtSignedPct(v) {
  const n = optNum(v);
  if (n == null) return '—';
  return `${n >= 0 ? '+' : ''}${n.toFixed(2)}%`;
}

const IntradayTradeBook = memo(function IntradayTradeBook({
  tradeBook,
  strategies = [],
  activeStrategyId,
  syncingAll = false,
  busy = false,
  onSelectEntry,
  onSyncAllStrategies,
  onClearBook,
}) {
  const [stratFilter, setStratFilter] = useState('ALL');
  const [sideFilter, setSideFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [query, setQuery] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);

  const items = tradeBook?.items || [];
  const purgeTime = tradeBook?.purgeHhmmIst || '08:30';
  const todayIst = tradeBook?.todayIst || '';
  const hhmm = tradeBook?.hhmm || '';
  const activeSessionDate = items[0]?.tradeDate || todayIst;
  const clearsThisMorning = Boolean(hhmm && hhmm < purgeTime && activeSessionDate && todayIst && activeSessionDate < todayIst);
  const purgePhrase = clearsThisMorning ? `this morning at ${purgeTime} IST` : `tomorrow morning at ${purgeTime} IST`;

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
  const strategyCount = strategies.length || 8;

  const handleExportCsv = () => {
    const headers = [
      'Symbol', 'Trade Date', 'Time (IST)', 'Strategy', 'Signal', 'Reversal',
      'Entry Price', 'Stop-Loss', 'Target', 'Exit / Live', 'Exit Time (IST)', 'P&L %', 'Status', 'Target Met', 'Reason',
    ];
    const rows = filtered.map((r) => [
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
      isTradeTargetMet(r) ? 'TARGET MET' : r.status,
      isTradeTargetMet(r) ? 'Yes' : 'No',
      r.reason,
    ]);
    const csv = [headers.map(csvCell).join(','), ...rows.map((row) => row.map(csvCell).join(','))].join('\n');
    downloadFile(`meridian-intraday-tradebook-${activeSessionDate || 'session'}.csv`, csv, 'text/csv;charset=utf-8;');
  };

  return (
    <div className="intraday-tb-section">
      <div className="intraday-tb-header">
        <div>
          <h3 className="intraday-tb-title">
            Daily Intraday Signal Trade Book
            <span className="pill-subtle num">{filtered.length} / {items.length}</span>
          </h3>
          <p className="intraday-tb-sub">
            <Clock size={12} /> Every BUY, SELL &amp; reversal signal generated for session ({activeSessionDate || 'current session'}) is logged here and{' '}
            <strong>automatically deleted {purgePhrase}</strong> before market open.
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
          <span>Target Met / Trail / Stop</span>
          <strong className="num">
            <span className="pos">{displayStats.targetLegs}</span> · <span className="pos">{displayStats.trailLegs}</span> / <span className="neg">{displayStats.stopLegs}</span>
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
            aria-label="Filter by trade status"
          >
            <option value="ALL">All Statuses</option>
            <option value="OPEN">OPEN Legs</option>
            <option value="TARGET">TARGET Met (Closed)</option>
            <option value="TRAIL">TRAIL Locked</option>
            <option value="STOP">STOP Hit</option>
            <option value="REVERSED">REVERSED Legs</option>
            <option value="CLOSED">CLOSED (EOD)</option>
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
              <th>Status</th>
              <th>Trigger Reason</th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={11} className="intraday-tb-empty-cell">
                  {items.length === 0
                    ? `No intraday signals logged for today (${todayIst || 'current session'}) yet. Signals automatically populate on each 2-minute pull during market sessions and clear every morning at ${purgeTime} IST.`
                    : 'No trade book rows match your current filters.'}
                </td>
              </tr>
            ) : (
              filtered.map((row) => {
                const targetMet = isTradeTargetMet(row);
                const sigStr = String(row?.signal || '');
                const statusStr = String(row?.status || 'OPEN');
                return (
                  <tr
                    key={row.id}
                    className={`intraday-tb-row clickable ${targetMet ? 'intraday-tb-row-target-hit' : ''}`}
                    data-target-met={targetMet ? 'true' : undefined}
                    onClick={() => onSelectEntry?.(row.symbol, row.strategyId)}
                    title={
                      targetMet
                        ? `Target met — closed successfully at ${fmtPrice(row.exitPrice)} (${fmtSignedPct(row.pnlPct)}). Click to view ${row.symbol} on ${row.strategyName}.`
                        : `Click to view ${row.symbol} on ${row.strategyName}`
                    }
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
                        {row.symbol}
                      </button>
                    </td>
                    <td className="num">
                      <div>{row.candleTimeIst}</div>
                      <div className="muted-xs">{row.tradeDate}</div>
                    </td>
                    <td>
                      <span className="intraday-strat-pill">{row.strategyName}</span>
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
                    <td className="num">{fmtPrice(row.price)}</td>
                    <td className="num neg">{row.stopLoss != null ? fmtPrice(row.stopLoss) : '—'}</td>
                    <td className={`num pos ${targetMet ? 'intraday-target-cell-hit' : ''}`}>
                      {row.target != null ? (
                        <span className="intraday-target-val">
                          {fmtPrice(row.target)}
                          {targetMet && <span className="intraday-target-check" title="Target price reached">✓</span>}
                        </span>
                      ) : '—'}
                    </td>
                    <td className={`num ${targetMet ? 'pos' : ''}`}>
                      {row.exitPrice != null ? (
                        <>
                          <div className={targetMet ? 'intraday-exit-hit-px' : undefined}>{fmtPrice(row.exitPrice)}</div>
                          {row.exitTimeIst && (
                            <div className="muted-xs">
                              {targetMet ? `Closed ${row.exitTimeIst}` : row.exitTimeIst}
                            </div>
                          )}
                        </>
                      ) : '—'}
                    </td>
                    <td className={`num ${row.pnlPct == null ? 'muted' : row.pnlPct >= 0 ? 'pos' : 'neg'}`}>
                      <strong>{fmtSignedPct(row.pnlPct)}</strong>
                    </td>
                    <td>
                      {targetMet ? (
                        <span
                          className="intraday-status-pill st-target-met"
                          title="Trade met target and closed successfully"
                        >
                          <CheckCircle2 size={11} aria-hidden="true" />
                          TARGET MET
                        </span>
                      ) : (
                        <span className={`intraday-status-pill st-${statusStr.toLowerCase()}`}>
                          {statusStr}
                        </span>
                      )}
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
