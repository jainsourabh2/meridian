import React, { memo, useMemo } from 'react';
import { Check, LineChart, Plus } from 'lucide-react';
import InfoTip from './InfoTip';
import RangeBar from './RangeBar';
import CompanyHoverCard from './CompanyHoverCard';
import { FundamentalIndicatorCells, IndicatorHeaders, TechnicalIndicatorCells } from './IndicatorCells';
import { deriveFundamentals } from '../utils/indicatorCatalog';
import { formatStoredFund } from '../utils/indicatorFundamentals';
import { fmtPct, fmtPrice, fmtUsd, signalClass } from '../utils/format';
import { useProgressiveSlice } from '../hooks/useProgressiveSlice';

function fmtMcapUsd(mcap) {
  if (mcap == null || mcap === '' || typeof mcap === 'boolean') return '-';
  const n = Number(mcap);
  if (!Number.isFinite(n) || n <= 0) return '-';
  if (n >= 1e12) return `$${(n / 1e12).toFixed(2)}T`;
  if (n >= 1e9) return `$${(n / 1e9).toFixed(1)}B`;
  return `$${(n / 1e6).toFixed(0)}M`;
}

const UsIndicesTable = memo(function UsIndicesTable({
  viewMode,
  displayed,
  filteredCount,
  visibleCount,
  pageSize,
  addedSyms,
  isWatchBusy,
  usCurrency,
  showUsd,
  effectiveFx,
  visibleFund,
  visibleTech,
  onSelectIndexStock,
  onOpenIndexChart,
  onAddWatchlist,
  onQuickWatch,
  onShowMore,
  onShowAll,
}) {
  const progressiveRows = useProgressiveSlice(displayed, 24, 40);
  const derivedMap = useMemo(() => {
    if (viewMode !== 'fundamentals') return null;
    const map = new Map();
    for (const st of displayed) {
      map.set(st.sym, deriveFundamentals(st, { usCurrency, fxRate: effectiveFx }));
    }
    return map;
  }, [viewMode, displayed, usCurrency, effectiveFx]);
  const techCtx = useMemo(() => ({ showUsd, safeFx: effectiveFx }), [showUsd, effectiveFx]);
  const fmtUsPx = (usdVal) => {
    if (usdVal == null || usdVal === '' || typeof usdVal === 'boolean') return '-';
    const n = Number(usdVal);
    if (!Number.isFinite(n) || n <= 0) return '-';
    return showUsd ? fmtUsd(n) : fmtPrice(n * effectiveFx);
  };

  return (
    <>
      <div className="table-wrap">
        <table>
          <thead>
            {viewMode === 'overview' && (
              <tr>
                <th>Stock</th>
                <th>Sector</th>
                <th className="r">LTP</th>
                <th className="r">Day %</th>
                <th className="r">MCap</th>
                <th className="r"><InfoTip id="signal">Score / Signal</InfoTip></th>
                <th className="r"><InfoTip id="pe">P/E</InfoTip></th>
                <th className="r"><InfoTip id="roe">ROE</InfoTip></th>
                <th className="r"><InfoTip id="rsi">RSI</InfoTip></th>
                <th className="r">1Y</th>
                <th className="r">Actions</th>
              </tr>
            )}
            {viewMode === 'fundamentals' && (
              <tr>
                <th>Stock</th>
                <th className="r">LTP</th>
                <th className="r">MCap</th>
                <th className="r">Score</th>
                <IndicatorHeaders indicators={visibleFund} />
              </tr>
            )}
            {viewMode === 'technicals' && (
              <tr>
                <th>Stock</th>
                <th className="r">LTP / Day</th>
                <th>Trend</th>
                <IndicatorHeaders indicators={visibleTech} />
                <th>SL–R1 Range</th>
                <th className="r">1M / 6M / 1Y</th>
                <th className="r">Chart</th>
              </tr>
            )}
          </thead>
          <tbody>
            {progressiveRows.map((st) => {
              const f = st.fundamentals || {};
              const t = st.tech || {};
              const isWatched = st.inWatchlist || addedSyms.has(st.sym);
              const stockCell = (
                <td>
                  <div className="sym-row-inline">
                    <CompanyHoverCard stock={st}>
                      <button
                        type="button"
                        className="sym-link-btn"
                        onClick={(e) => { e.stopPropagation(); onSelectIndexStock?.(st); }}
                      >
                        {st.sym}
                      </button>
                    </CompanyHoverCard>
                    <span className="mkt-tag mkt-tag-us" style={{ fontSize: '0.58rem' }}>{st.exch || 'US'}</span>
                    {st.inPortfolio && <span className="pat-pill pat-bull" style={{ fontSize: '0.58rem', padding: '1px 5px' }}>Owned</span>}
                  </div>
                  <div className="muted" style={{ fontSize: '0.68rem', maxWidth: 185, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    <CompanyHoverCard stock={st}>{st.name}</CompanyHoverCard>
                  </div>
                </td>
              );

              if (viewMode === 'fundamentals') {
                const derived = derivedMap?.get(st.sym) || deriveFundamentals(st, { usCurrency, fxRate: effectiveFx });
                const fCtx = { derived, usCurrency, fxRate: effectiveFx };
                return (
                  <tr key={st.sym} className="clickable" onClick={() => onSelectIndexStock?.(st)}>
                    {stockCell}
                    <td className="r num"><strong>{fmtUsPx(st.ltpUsd)}</strong></td>
                    <td className="r num muted">{fmtMcapUsd(st.mcapUsd)}</td>
                    <td className="r num">
                      {st.score != null ? (
                        <span className={`sig-pill ${signalClass(st.signal)}`} style={{ fontSize: '0.66rem' }}>
                          {st.score} · {st.signal}
                        </span>
                      ) : '-'}
                    </td>
                    <FundamentalIndicatorCells stock={st} indicators={visibleFund} ctx={fCtx} />
                  </tr>
                );
              }

              if (viewMode === 'technicals') {
                return (
                  <tr key={st.sym} className="clickable" onClick={() => onSelectIndexStock?.(st)}>
                    {stockCell}
                    <td className="r num">
                      <div><strong>{fmtUsPx(st.ltpUsd)}</strong></div>
                      <div className={st.dayPct == null ? 'muted' : st.dayPct >= 0 ? 'pos' : 'neg'} style={{ fontSize: '0.68rem' }}>
                        {fmtPct(st.dayPct, true, 2)}
                      </div>
                    </td>
                    <td style={{ fontSize: 'var(--text-xs)', whiteSpace: 'nowrap' }}>{t.trend || '-'}</td>
                    <TechnicalIndicatorCells stock={st} indicators={visibleTech} ctx={techCtx} subFontSize="0.64rem" />
                    <td><RangeBar sl={t.sl} s1={t.s1} ltp={st.ltp} r1={t.r1} /></td>
                    <td className="r num" style={{ fontSize: '0.7rem', whiteSpace: 'nowrap' }}>
                      <span className={t.ret1M == null ? 'muted' : t.ret1M >= 0 ? 'pos' : 'neg'}>{t.ret1M != null ? fmtPct(t.ret1M, true, 0) : '-'}</span>{' / '}
                      <span className={t.ret6M == null ? 'muted' : t.ret6M >= 0 ? 'pos' : 'neg'}>{t.ret6M != null ? fmtPct(t.ret6M, true, 0) : '-'}</span>{' / '}
                      <span className={t.ret1Y == null ? 'muted' : t.ret1Y >= 0 ? 'pos' : 'neg'}>{t.ret1Y != null ? fmtPct(t.ret1Y, true, 0) : '-'}</span>
                    </td>
                    <td className="r">
                      <button type="button" className="btn btn-ghost" style={{ padding: 4 }} aria-label={`Open ${st.sym} chart`} title={`Open ${st.sym} chart`} onClick={(e) => { e.stopPropagation(); onOpenIndexChart?.(st); }}>
                        <LineChart size={14} />
                      </button>
                    </td>
                  </tr>
                );
              }

              return (
                <tr key={st.sym} className="clickable" onClick={() => onSelectIndexStock?.(st)}>
                  {stockCell}
                  <td className="muted" style={{ fontSize: '0.72rem', maxWidth: 145, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{st.sector}</td>
                  <td className="r num"><strong>{fmtUsPx(st.ltpUsd)}</strong></td>
                  <td className={`r num ${st.dayPct == null ? 'muted' : st.dayPct >= 0 ? 'pos' : 'neg'}`} style={{ fontWeight: 600 }}>{fmtPct(st.dayPct, true, 2)}</td>
                  <td className="r num muted">{fmtMcapUsd(st.mcapUsd)}</td>
                  <td className="r num">
                    {st.score != null ? (
                      <span className={`sig-pill ${signalClass(st.signal)}`} style={{ fontSize: '0.66rem' }}>
                        {st.score} · {st.signal}
                      </span>
                    ) : '-'}
                  </td>
                  <td className="r num">{formatStoredFund('pe', st)}</td>
                  <td className="r num">{formatStoredFund('roe', st)}</td>
                  <td className={`r num ${t.rsi != null && t.rsi < 35 ? 'neg' : t.rsi != null && t.rsi >= 60 ? 'pos' : ''}`}>{t.rsi != null ? Math.round(t.rsi) : '-'}</td>
                  <td className={`r num ${t.ret1Y == null ? 'muted' : t.ret1Y >= 0 ? 'pos' : 'neg'}`}>{t.ret1Y != null ? fmtPct(t.ret1Y) : '-'}</td>
                  <td className="r" style={{ whiteSpace: 'nowrap' }}>
                    <div style={{ display: 'inline-flex', gap: 4 }}>
                      <button type="button" className="btn btn-ghost" style={{ padding: 4 }} title={`Open ${st.sym} chart`} aria-label={`Open ${st.sym} chart`} onClick={(e) => { e.stopPropagation(); onOpenIndexChart?.(st); }}>
                        <LineChart size={14} />
                      </button>
                      {!st.inPortfolio && !isWatched && onAddWatchlist && (
                        <button type="button" className="btn" style={{ padding: '2px 7px', fontSize: '0.68rem' }} disabled={Boolean(isWatchBusy?.(st.sym))} title={`Add ${st.sym} to Watchlist`} onClick={(e) => onQuickWatch(e, st)}>
                          <Plus size={11} /> Watch
                        </button>
                      )}
                      {!st.inPortfolio && isWatched && <span className="muted" style={{ padding: '0 4px' }}><Check size={11} /></span>}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {filteredCount > visibleCount && (
        <div style={{ display: 'flex', justifyContent: 'center', gap: 10 }}>
          <button type="button" className="btn" onClick={onShowMore}>
            Show {Math.min(pageSize, filteredCount - visibleCount)} more ({filteredCount - visibleCount} remaining)
          </button>
          <button type="button" className="btn btn-ghost" onClick={onShowAll}>
            Show all {filteredCount}
          </button>
        </div>
      )}
    </>
  );
});

export default UsIndicesTable;
