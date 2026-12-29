import React from 'react';
import { Activity, Search } from 'lucide-react';
import { fmtInrExact } from '../utils/format';
import { describeTradeSettlement } from '../utils/intradayConstants';
import { optNum } from '../utils/safePrimitives';

export default function IntradayScannerPane({
  stocks = [],
  filteredStocks = [],
  buyBiasCount = 0,
  sellBiasCount = 0,
  selectedSym,
  scannerQuery,
  setScannerQuery,
  scannerFilter,
  setScannerFilter,
  scannerSort,
  setScannerSort,
  effectiveBias,
  onSelectStock,
}) {
  return (
    <aside className="intraday-scanner-pane" aria-label="Nifty 50 5-minute scanner">
      <div className="intraday-scanner-head">
        <div className="intraday-search-box">
          <Search size={13} />
          <input
            type="text"
            placeholder="Search Nifty 50..."
            value={scannerQuery}
            onChange={(e) => setScannerQuery(e.target.value)}
            aria-label="Search Nifty 50 stocks"
          />
        </div>
        <div className="intraday-scanner-filters">
          {[
            { id: 'ALL', label: `All (${stocks.length})` },
            { id: 'BUY', label: `BUY (${buyBiasCount})` },
            { id: 'SELL', label: `SELL (${sellBiasCount})` },
            { id: 'SIGNALS', label: 'Today' },
          ].map((f) => (
            <button
              key={f.id}
              type="button"
              className={`intraday-mini-pill ${scannerFilter === f.id ? 'active' : ''}`}
              aria-pressed={scannerFilter === f.id}
              onClick={() => setScannerFilter(f.id)}
            >
              {f.label}
            </button>
          ))}
          <select
            className="intraday-sort-select"
            value={scannerSort}
            onChange={(e) => setScannerSort(e.target.value)}
            aria-label="Sort Nifty 50 list"
          >
            <option value="SIGNAL">Sort: Signals</option>
            <option value="PCT_DESC">Sort: Top Gainers</option>
            <option value="PCT_ASC">Sort: Top Losers</option>
            <option value="SYM">Sort: A–Z</option>
          </select>
        </div>
      </div>

      <div className="intraday-scanner-list">
        {filteredStocks.length === 0 ? (
          <div className="intraday-scanner-empty">
            <Activity size={16} />
            <span>
              {scannerFilter === 'SIGNALS'
                ? 'No signals fired yet today — resets daily at 08:30 IST before NSE open.'
                : 'No Nifty 50 stocks match this filter.'}
            </span>
          </div>
        ) : (
          filteredStocks.map((st) => {
            const sym = String(st?.sym || '');
            const isSel = sym === selectedSym;
            const todaySig = st?.latestTodaySignal || null;
            const bias = effectiveBias(st);
            const dp = optNum(st?.dayPct);
            const sigPnl = optNum(todaySig?.pnlPct);
            const rawExit = todaySig?.status && todaySig.status !== 'OPEN'
              ? String(todaySig.status)
              : (st?.activePosition && st.activePosition !== 'FLAT' ? 'OPEN' : '');
            const todaySettle = todaySig ? describeTradeSettlement(todaySig) : null;
            const exitCode = todaySettle?.code || rawExit;
            const exitLabel = todaySettle
              ? todaySettle.shortBadge
              : (rawExit === 'OPEN' ? 'OPEN' : rawExit);
            const exitTitle = todaySettle?.detail || '';
            return (
              <button
                key={sym}
                type="button"
                className={`intraday-stock-row ${isSel ? 'selected' : ''}`}
                aria-pressed={isSel}
                onClick={() => onSelectStock?.(sym)}
              >
                <span className="intraday-stock-row-l btn-blk">
                  <span className="intraday-row-sym-line">
                    <strong>{sym}</strong>
                    {bias !== 'FLAT' && (
                      <span className={`intraday-sig-chip sig-${bias.toLowerCase()}`}>
                        {bias}
                      </span>
                    )}
                    {rawExit && (
                      <span className={`intraday-mini-exit st-${exitCode.toLowerCase()}`} title={exitTitle}>
                        {exitLabel}
                      </span>
                    )}
                  </span>
                  <span className="intraday-row-sub btn-blk">
                    {todaySig
                      ? `${todaySig.signal} @ ${todaySig.istTime || '—'}${sigPnl != null ? ` (${sigPnl >= 0 ? '+' : ''}${sigPnl.toFixed(2)}%)` : ''}`
                      : (st?.sector || 'Nifty 50')}
                    {st?.todaySignalCount > 0 ? ` · ${st.todaySignalCount} today` : ''}
                  </span>
                </span>
                <span className="intraday-stock-row-r num btn-blk">
                  <span className="intraday-row-ltp btn-blk">{fmtInrExact(optNum(st?.ltp))}</span>
                  <span className={`intraday-row-pct ${dp == null ? 'muted' : dp >= 0 ? 'pos' : 'neg'} btn-blk`}>
                    {dp == null ? '—' : `${dp >= 0 ? '+' : ''}${dp.toFixed(2)}%`}
                  </span>
                </span>
              </button>
            );
          })
        )}
      </div>
    </aside>
  );
}
