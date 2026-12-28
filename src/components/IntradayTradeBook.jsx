import React, { memo, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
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
  DEFAULT_INTRADAY_TRADE_CAPITAL,
  INTRADAY_AUTO_SETTLE_HHMM,
  INTRADAY_CAPITAL_PRESETS,
  computeIntradayTradeCosts,
  computeTradeBookNetSummary,
  computeTradeBookStats,
  describeTradeSettlement,
  isTradeTargetMet,
} from '../utils/intradayConstants';
import { optNum } from '../utils/safePrimitives';

const CAPITAL_STORAGE_KEY = 'meridian_intraday_tb_capital';

function loadSavedTradeCapital() {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return DEFAULT_INTRADAY_TRADE_CAPITAL;
    const raw = window.localStorage.getItem(CAPITAL_STORAGE_KEY);
    if (raw == null || raw === '') return DEFAULT_INTRADAY_TRADE_CAPITAL;
    const n = Number(raw);
    if (Number.isFinite(n) && INTRADAY_CAPITAL_PRESETS.includes(n)) return n;
  } catch {}
  return DEFAULT_INTRADAY_TRADE_CAPITAL;
}

function fmtCapitalOption(cap) {
  if (cap === 0) return '1 Share / trade';
  return `₹${Number(cap).toLocaleString('en-IN')} / trade`;
}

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
  const [capitalPerTrade, setCapitalPerTrade] = useState(loadSavedTradeCapital);
  const [confirmClear, setConfirmClear] = useState(false);
  const [tickDirById, setTickDirById] = useState(() => ({}));
  const [chargeTip, setChargeTip] = useState(null); // { kind: 'row' | 'summary', rowId?, left, top, placeBelow, width }
  const chargeTipId = useId();
  const prevPxByIdRef = useRef(new Map());

  const showChargeTip = useCallback((el, meta) => {
    if (!el || typeof window === 'undefined') return;
    const rect = el.getBoundingClientRect();
    const width = Math.min(316, Math.max(230, window.innerWidth - 20));
    let left = rect.left + rect.width / 2 - width / 2;
    left = Math.max(10, Math.min(window.innerWidth - width - 10, left));
    const placeBelow = rect.top < 275;
    const top = placeBelow ? rect.bottom + 8 : rect.top - 8;
    setChargeTip({ ...meta, left, top, placeBelow, width });
  }, []);

  const hideChargeTip = useCallback(() => setChargeTip(null), []);

  useEffect(() => {
    if (!chargeTip) return undefined;
    const dismiss = () => setChargeTip(null);
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setChargeTip(null);
      }
    };
    window.addEventListener('scroll', dismiss, true);
    window.addEventListener('resize', dismiss);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('scroll', dismiss, true);
      window.removeEventListener('resize', dismiss);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [chargeTip]);

  const handleCapitalChange = (nextVal) => {
    const num = Number(nextVal);
    if (!Number.isFinite(num) || !INTRADAY_CAPITAL_PRESETS.includes(num)) return;
    setCapitalPerTrade(num);
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(CAPITAL_STORAGE_KEY, String(num));
      }
    } catch {}
  };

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
  const netSummary = useMemo(
    () => computeTradeBookNetSummary(filtered, { capitalPerTrade }),
    [filtered, capitalPerTrade]
  );
  const activeChargeTipData = useMemo(() => {
    if (!chargeTip) return null;
    if (chargeTip.kind === 'summary') {
      if (!netSummary.pricedCount) return null;
      const effPct = netSummary.totalCapital > 0
        ? (netSummary.totalChargesInr / netSummary.totalCapital) * 100
        : 0;
      return {
        heading: `Session Brokerage & Tax (${netSummary.pricedCount} trades)`,
        subline: `Turnover ${fmtInrExact(netSummary.totalTurnover)} · Zerodha NSE MIS`,
        rows: [
          { label: 'Brokerage (0.03% / ₹20 cap)', value: netSummary.totalBrokerage },
          { label: 'STT (0.025% sell side)', value: netSummary.totalStt },
          { label: 'NSE Txn + IPFT (0.00307%)', value: netSummary.totalExchangeTxn },
          { label: 'SEBI Turnover Fee (0.0001%)', value: netSummary.totalSebi },
          { label: 'GST (18% on brok + txn + SEBI)', value: netSummary.totalGst },
          { label: 'Stamp Duty (0.003% buy side)', value: netSummary.totalStampDuty },
        ],
        totalCharges: netSummary.totalChargesInr,
        chargesPct: effPct,
        grossPnlInr: netSummary.totalGrossPnlInr,
        netPnlInr: netSummary.totalNetPnlInr,
        netPnlPct: netSummary.netPnlPctSum,
      };
    }
    const row = filtered.find((r) => r.id === chargeTip.rowId);
    if (!row) return null;
    const cost = computeIntradayTradeCosts(row, { capitalPerTrade });
    if (!cost) return null;
    return {
      heading: `${row.symbol} (${row.signal}) · Zerodha NSE MIS`,
      subline: `${cost.qty} sh · Buy ${fmtInrExact(cost.buyValue)} · Sell ${fmtInrExact(cost.sellValue)}`,
      rows: [
        { label: `Brokerage (${fmtInrExact(cost.buyBrokerage)} + ${fmtInrExact(cost.sellBrokerage)})`, value: cost.brokerage },
        { label: 'STT (0.025% sell side)', value: cost.stt },
        { label: 'NSE Txn + IPFT (0.00307%)', value: cost.exchangeTxn },
        { label: 'SEBI Turnover Fee (0.0001%)', value: cost.sebi },
        { label: 'GST (18% on brok + txn + SEBI)', value: cost.gst },
        { label: 'Stamp Duty (0.003% buy side)', value: cost.stampDuty },
      ],
      totalCharges: cost.totalCharges,
      chargesPct: cost.chargesPct,
      grossPnlInr: cost.grossPnlInr,
      netPnlInr: cost.netPnlInr,
      netPnlPct: cost.netPnlPct,
    };
  }, [chargeTip, filtered, capitalPerTrade, netSummary]);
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
      'Qty', 'Entry Price', 'Stop-Loss', 'Target', 'Exit / Live', 'Exit Time (IST)',
      'Gross P&L %', 'Gross P&L (INR)', 'Brokerage (INR)', 'STT (INR)', 'NSE Txn+IPFT (INR)',
      'SEBI (INR)', 'GST (INR)', 'Stamp Duty (INR)', 'Total Brokerage & Tax (INR)',
      'Final Net P&L (INR)', 'Final Net P&L %', 'Settlement', 'Settlement Detail', 'Target Met', 'Reason',
    ];
    const rows = filtered.map((r) => {
      const settle = describeTradeSettlement(r);
      const cost = computeIntradayTradeCosts(r, { capitalPerTrade });
      return [
        r.symbol,
        r.tradeDate,
        r.candleTimeIst,
        r.strategyName,
        r.signal,
        r.isReversal ? 'Yes' : 'No',
        cost?.qty ?? '',
        r.price,
        r.stopLoss ?? '',
        r.target ?? '',
        r.exitPrice ?? '',
        r.exitTimeIst || '',
        r.pnlPct ?? '',
        cost?.grossPnlInr ?? '',
        cost?.brokerage ?? '',
        cost?.stt ?? '',
        cost?.exchangeTxn ?? '',
        cost?.sebi ?? '',
        cost?.gst ?? '',
        cost?.stampDuty ?? '',
        cost?.totalCharges ?? '',
        cost?.netPnlInr ?? '',
        cost?.netPnlPct ?? '',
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

      {/* Trade Book KPI Strip (reacts live to live prices, filters & trade capital sizing) */}
      <div className="intraday-tb-kpis">
        <div className="intraday-tb-kpi">
          <span>{isFiltered ? 'Matching Rows' : 'Logged Today'}</span>
          <strong className="num">
            {displayStats.total}
            <span className="muted-xs" style={{ marginLeft: 6 }}>
              <span className="pos">{displayStats.buys}B</span> · <span className="neg">{displayStats.sells}S</span>
              {displayStats.reversals > 0 ? ` · ${displayStats.reversals}R` : ''}
            </span>
          </strong>
        </div>
        <div className={`intraday-tb-kpi ${displayStats.targetLegs > 0 ? 'intraday-tb-kpi-target' : ''}`}>
          <span>Target / Trail / SL / 15:20</span>
          <strong className="num">
            <span className="pos">{displayStats.targetLegs}</span> · <span className="pos">{displayStats.trailLegs}</span> / <span className="neg">{displayStats.stopLegs}</span> / <span className="muted">{displayStats.closedLegs ?? 0}</span>
            {displayStats.openLegs > 0 ? ` (${displayStats.openLegs} open)` : ''}
          </strong>
        </div>
        <div className="intraday-tb-kpi">
          <span>Gross Hit Rate / PF</span>
          <strong className="num">
            {displayStats.winRatePct != null ? `${displayStats.winRatePct}%` : '—'}
            {displayStats.profitFactor != null ? ` · ${displayStats.profitFactor.toFixed(2)}` : ''}
          </strong>
        </div>
        <div className="intraday-tb-kpi">
          <span>Net Hit Rate / PF (Post-Tax)</span>
          <strong className="num">
            {netSummary.netWinRatePct != null ? `${netSummary.netWinRatePct}%` : '—'}
            {netSummary.netProfitFactor != null ? ` · ${netSummary.netProfitFactor.toFixed(2)}` : ''}
          </strong>
        </div>
        <div className="intraday-tb-kpi">
          <span>Gross Session P&amp;L</span>
          <strong className={`num ${netSummary.pricedCount === 0 ? 'muted' : netSummary.totalGrossPnlInr >= 0 ? 'pos' : 'neg'}`}>
            {netSummary.pricedCount > 0 ? fmtInrExact(netSummary.totalGrossPnlInr, true) : '—'}
            {displayStats.netPnlPct != null ? ` (${fmtSignedPct(displayStats.netPnlPct)})` : ''}
          </strong>
        </div>
        <div
          className="intraday-tb-kpi intraday-tb-kpi-charges"
          tabIndex={netSummary.pricedCount > 0 ? 0 : undefined}
          aria-describedby={chargeTip?.kind === 'summary' && activeChargeTipData ? chargeTipId : undefined}
          onMouseEnter={(e) => {
            if (netSummary.pricedCount > 0) showChargeTip(e.currentTarget, { kind: 'summary' });
          }}
          onMouseLeave={hideChargeTip}
          onFocus={(e) => {
            if (netSummary.pricedCount > 0) showChargeTip(e.currentTarget, { kind: 'summary' });
          }}
          onBlur={hideChargeTip}
        >
          <span>Total Brokerage &amp; Tax</span>
          <strong className="num intraday-charges-val">
            {netSummary.pricedCount > 0 ? fmtInrExact(netSummary.totalChargesInr) : '—'}
          </strong>
        </div>
        <div
          className={`intraday-tb-kpi ${netSummary.pricedCount > 0 ? (netSummary.totalNetPnlInr >= 0 ? 'intraday-tb-kpi-net-pos' : 'intraday-tb-kpi-net-neg') : ''}`}
          title="Final session profit or loss after deducting all brokerage fees and statutory taxes"
        >
          <span>Final Net P&amp;L (After Tax)</span>
          <strong className={`num ${netSummary.pricedCount === 0 ? 'muted' : netSummary.totalNetPnlInr >= 0 ? 'pos' : 'neg'}`}>
            {netSummary.pricedCount > 0 ? fmtInrExact(netSummary.totalNetPnlInr, true) : '—'}
            {netSummary.netPnlPctSum != null ? ` (${fmtSignedPct(netSummary.netPnlPctSum)})` : ''}
          </strong>
        </div>
        <div className="intraday-tb-kpi">
          <span>Avg Net P&amp;L / Trade</span>
          <strong className={`num ${netSummary.avgNetPnlPct == null ? 'muted' : netSummary.avgNetPnlPct >= 0 ? 'pos' : 'neg'}`}>
            {netSummary.pricedCount > 0 ? fmtInrExact(netSummary.totalNetPnlInr / netSummary.pricedCount, true) : '—'}
            {netSummary.avgNetPnlPct != null ? ` (${fmtSignedPct(netSummary.avgNetPnlPct)})` : ''}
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
          <select
            value={capitalPerTrade}
            onChange={(e) => handleCapitalChange(e.target.value)}
            aria-label="Capital per intraday trade for brokerage and tax calculation"
            title="Position sizing used to calculate exact Zerodha NSE MIS brokerage, STT, NSE txn, SEBI, GST, and stamp duty per trade"
          >
            {INTRADAY_CAPITAL_PRESETS.map((cap) => (
              <option key={cap} value={cap}>{fmtCapitalOption(cap)}</option>
            ))}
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
              <th className="num">Gross P&amp;L</th>
              <th className="num" title="Total Zerodha NSE MIS brokerage + STT + NSE Txn/IPFT + SEBI + 18% GST + Stamp Duty">Brokerage &amp; Tax</th>
              <th className="num" title="Final net profit or loss after deducting total brokerage and statutory taxes">Final P&amp;L</th>
              <th>Settlement</th>
              <th>Trigger Reason</th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={13} className="intraday-tb-empty-cell">
                  {items.length === 0
                    ? `No intraday signals logged for today (${todayIst || 'current session'}) yet. Trades settle automatically on Target/SL or at ${INTRADAY_AUTO_SETTLE_HHMM} IST (10m pre-close) and clear every morning at ${purgeTime} IST.`
                    : 'No trade book rows match your current filters.'}
                </td>
              </tr>
            ) : (
              filtered.map((row) => {
                const settle = describeTradeSettlement(row);
                const cost = computeIntradayTradeCosts(row, { capitalPerTrade });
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
                    title={`${settle.detail} (${fmtSignedPct(row.pnlPct)})${cost ? ` · Net ${fmtInrExact(cost.netPnlInr, true)} after ${fmtInrExact(cost.totalCharges)} charges` : ''}. Click to view ${row.symbol} on ${row.strategyName}.`}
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
                    <td className="num">
                      <div>{fmtInrExact(row.price)}</div>
                      {cost && <div className="muted-xs">{cost.qty} sh</div>}
                    </td>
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
                      <div>{fmtSignedPct(row.pnlPct)}</div>
                      {cost && (
                        <div className="muted-xs">
                          {fmtInrExact(cost.grossPnlInr, true)}
                        </div>
                      )}
                    </td>
                    <td
                      className="num intraday-charges-cell"
                      title=""
                      tabIndex={cost ? 0 : undefined}
                      aria-describedby={chargeTip?.kind === 'row' && chargeTip.rowId === row.id && activeChargeTipData ? chargeTipId : undefined}
                      onMouseEnter={(e) => {
                        if (cost) showChargeTip(e.currentTarget, { kind: 'row', rowId: row.id });
                      }}
                      onMouseLeave={hideChargeTip}
                      onFocus={(e) => {
                        if (cost) showChargeTip(e.currentTarget, { kind: 'row', rowId: row.id });
                      }}
                      onBlur={hideChargeTip}
                      onClick={(e) => {
                        if ((e.pointerType || e.nativeEvent?.pointerType) === 'touch' && cost) {
                          e.stopPropagation();
                          if (chargeTip?.kind === 'row' && chargeTip.rowId === row.id) hideChargeTip();
                          else showChargeTip(e.currentTarget, { kind: 'row', rowId: row.id });
                        }
                      }}
                    >
                      {cost ? (
                        <>
                          <div className="intraday-charges-val">{fmtInrExact(cost.totalCharges)}</div>
                          <div className="muted-xs">{cost.chargesPct.toFixed(2)}%</div>
                        </>
                      ) : '—'}
                    </td>
                    <td
                      className={`num intraday-final-pnl-cell ${!cost ? 'muted' : cost.netPnlInr >= 0 ? 'pos' : 'neg'}`}
                      title={cost ? `Gross ${fmtInrExact(cost.grossPnlInr, true)} − Charges ${fmtInrExact(cost.totalCharges)} = Final ${fmtInrExact(cost.netPnlInr, true)} (${fmtSignedPct(cost.netPnlPct)})` : ''}
                    >
                      {cost ? (
                        <>
                          <strong>{fmtInrExact(cost.netPnlInr, true)}</strong>
                          <div className="muted-xs">{fmtSignedPct(cost.netPnlPct)}</div>
                        </>
                      ) : '—'}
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

      {chargeTip && activeChargeTipData && typeof document !== 'undefined' &&
        createPortal(
          <div
            id={chargeTipId}
            role="tooltip"
            className="intraday-charge-popover"
            style={{
              left: chargeTip.left,
              top: chargeTip.top,
              width: chargeTip.width,
              transform: chargeTip.placeBelow ? 'translateY(0)' : 'translateY(-100%)',
            }}
          >
            <div className="intraday-charge-pop-head">{activeChargeTipData.heading}</div>
            <div className="intraday-charge-pop-sub num">{activeChargeTipData.subline}</div>
            <div className="intraday-charge-pop-list">
              {activeChargeTipData.rows.map((item) => (
                <div key={item.label} className="intraday-charge-pop-row">
                  <span>{item.label}</span>
                  <span className="num">{fmtInrExact(item.value)}</span>
                </div>
              ))}
            </div>
            <div className="intraday-charge-pop-total">
              <span>Total Brokerage &amp; Tax ({activeChargeTipData.chargesPct.toFixed(2)}%)</span>
              <strong className="num intraday-charges-val">{fmtInrExact(activeChargeTipData.totalCharges)}</strong>
            </div>
            <div className="intraday-charge-pop-net num">
              <span>Gross {fmtInrExact(activeChargeTipData.grossPnlInr, true)} − {fmtInrExact(activeChargeTipData.totalCharges)}</span>
              <strong className={activeChargeTipData.netPnlInr >= 0 ? 'pos' : 'neg'}>
                Final {fmtInrExact(activeChargeTipData.netPnlInr, true)}
                {activeChargeTipData.netPnlPct != null ? ` (${fmtSignedPct(activeChargeTipData.netPnlPct)})` : ''}
              </strong>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
});

export default IntradayTradeBook;
