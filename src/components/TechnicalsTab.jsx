import React, { useEffect, useMemo, useState } from 'react';
import { ChevronRight, RefreshCw } from 'lucide-react';
import InfoTip from './InfoTip';
import BrokerIcons from './BrokerIcons';
import CompanyHoverCard from './CompanyHoverCard';
import RangeBar from './RangeBar';
import IndicatorCustomizer from './IndicatorCustomizer';
import { IndicatorHeaders, TechnicalIndicatorCells } from './IndicatorCells';
import TechnicalPatternsView, { patBiasClass } from './TechnicalPatternsView';
import TechnicalsCardsView from './TechnicalsCardsView';
import {
  TECHNICAL_INDICATORS,
  getVisibleIndicators,
} from '../utils/indicatorCatalog';
import { dayMoveInfo, fmtPrice, fmtUsd, isIpoStub, isUsHolding as isUs, lookupPatternsForStock, resolveUsdPrice, signalClass } from '../utils/format';
import { cmpNullableMetric } from '../utils/scoringProfiles';
import { optNum, safePositiveFx } from '../utils/safePrimitives';
import { useProgressiveSlice } from '../hooks/useProgressiveSlice';

const TECH_PAGE_SIZE = 35;

export default function TechnicalsTab({
  holdings,
  marketFilter = 'ALL',
  usCurrency = 'USD',
  fxRate = 86,
  userState,
  patternsMap = {},
  hiddenIndicators = [],
  onUpdateHiddenIndicators,
  indicatorsRefreshing = false,
  onRefreshIndicators,
  onSelectStock,
  onOpenChart,
}) {
  const [trendFilter, setTrendFilter] = useState('ALL');
  const [stFilter, setStFilter] = useState('ALL');
  const [obvFilter, setObvFilter] = useState('ALL');
  const [patternFilter, setPatternFilter] = useState('ALL');
  const [biasFilter, setBiasFilter] = useState('ALL');
  const [viewMode, setViewMode] = useState('table');
  const [query, setQuery] = useState('');
  const [sortBy, setSortBy] = useState('rsi_asc');
  const [onlySqueeze, setOnlySqueeze] = useState(false);
  const [onlyTtmSqueeze, setOnlyTtmSqueeze] = useState(false);
  const [onlyIchiBull, setOnlyIchiBull] = useState(false);
  const [onlyOversold, setOnlyOversold] = useState(false);
  const [onlyGolden, setOnlyGolden] = useState(false);
  const [hideStubs, setHideStubs] = useState(false);
  const [visibleCount, setVisibleCount] = useState(TECH_PAGE_SIZE);

  useEffect(() => {
    setVisibleCount(TECH_PAGE_SIZE);
  }, [trendFilter, stFilter, obvFilter, patternFilter, biasFilter, query, sortBy, onlySqueeze, onlyTtmSqueeze, onlyIchiBull, onlyOversold, onlyGolden, hideStubs]);

  const visibleIndicators = useMemo(
    () => getVisibleIndicators('technical', hiddenIndicators),
    [hiddenIndicators]
  );

  const safeFx = safePositiveFx(fxRate, 86);
  const getPats = (h) => lookupPatternsForStock(patternsMap, h);
  const resolveSl = (sym, defSl) => {
    const raw = userState?.customSLs && Object.hasOwn(userState.customSLs, sym) ? userState.customSLs[sym] : null;
    const cn = optNum(raw);
    if (cn != null && cn > 0) return cn;
    const dn = optNum(defSl);
    return dn != null && dn > 0 ? dn : null;
  };
  const fmtVal = (showUsd, v) => {
    const n = optNum(v);
    if (n == null) return '-';
    return showUsd ? fmtUsd(n / safeFx) : fmtPrice(n);
  };
  const ipoSet = useMemo(() => new Set(userState.ipoStubs || []), [userState.ipoStubs]);

  const patternCounts = useMemo(() => {
    const map = new Map();
    let totalWith = 0;
    for (const h of holdings) {
      const pats = getPats(h);
      if (pats.length) totalWith += 1;
      for (const p of pats) {
        map.set(p.name, (map.get(p.name) || 0) + 1);
      }
    }
    return {
      totalWith,
      list: [...map.entries()].sort((a, b) => b[1] - a[1]),
    };
  }, [holdings, patternsMap]);

  // Reset stale patternFilter when switching market scope (IN <-> US)
  useEffect(() => {
    if (patternFilter !== 'ALL' && patternFilter !== 'ANY' && !patternCounts.list.some(([name]) => name === patternFilter)) {
      setPatternFilter('ALL');
    }
  }, [patternFilter, patternCounts.list]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return holdings
      .filter((h) => {
        const t = h.tech || {};
        const pats = getPats(h);
        if (hideStubs && isIpoStub(h, ipoSet)) return false;
        if (trendFilter === 'UP' && !['Strong Up', 'Uptrend'].includes(t.trend)) return false;
        if (trendFilter === 'MID' && !['Recovering', 'Pullback', 'Sideways', 'Mixed'].includes(t.trend)) return false;
        if (trendFilter === 'DOWN' && !['Strong Down', 'Downtrend'].includes(t.trend)) return false;
        if (stFilter !== 'ALL' && t.stDir !== stFilter) return false;
        if (obvFilter !== 'ALL' && t.obvTrend !== obvFilter) return false;
        if (patternFilter === 'ANY' && pats.length === 0) return false;
        if (patternFilter !== 'ALL' && patternFilter !== 'ANY' && !pats.some((p) => p.name === patternFilter)) return false;
        if (biasFilter !== 'ALL' && !pats.some((p) => p.bias === biasFilter)) return false;
        if (onlySqueeze && !t.bbSqueeze) return false;
        if (onlyTtmSqueeze && !t.kcSqueeze) return false;
        if (onlyIchiBull && t.ichimokuBias !== 'Above Cloud') return false;
        const rsiN = optNum(t.rsi);
        if (onlyOversold && (rsiN == null || rsiN >= 35)) return false;
        if (onlyGolden && t.cross !== 'Golden') return false;
        if (
          q &&
          !(h.sym || '').toLowerCase().includes(q) &&
          !(h.name || '').toLowerCase().includes(q) &&
          !(h.sector || '').toLowerCase().includes(q)
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        const cmpNullLast = (x, y, dir = 'desc') => cmpNullableMetric(x, y, a.sym, b.sym, dir);
        const ta = a.tech || {};
        const tb = b.tech || {};
        if (sortBy === 'pat_conf') {
          const pa = getPats(a)[0]?.confidence ?? -1;
          const pb = getPats(b)[0]?.confidence ?? -1;
          return pb - pa || cmpNullLast(a.score, b.score, 'desc');
        }
        if (sortBy === 'rsi_asc') return cmpNullLast(ta.rsi, tb.rsi, 'asc');
        if (sortBy === 'rsi_desc') return cmpNullLast(ta.rsi, tb.rsi, 'desc');
        if (sortBy === 'roc14_desc') return cmpNullLast(ta.roc14, tb.roc14, 'desc');
        if (sortBy === 'aroon_desc') return cmpNullLast(ta.aroonOsc, tb.aroonOsc, 'desc');
        if (sortBy === 'hv20_desc') return cmpNullLast(ta.hv20, tb.hv20, 'desc');
        if (sortBy === 'cmf20_desc') return cmpNullLast(ta.cmf20, tb.cmf20, 'desc');
        if (sortBy === 'adx_desc') return cmpNullLast(ta.adx, tb.adx, 'desc');
        if (sortBy === 'vrat_desc') return cmpNullLast(ta.vrat, tb.vrat, 'desc');
        if (sortBy === 'bw_asc') return cmpNullLast(ta.bbBw, tb.bbBw, 'asc');
        if (sortBy === 'score_desc') return cmpNullLast(a.score, b.score, 'desc');
        if (sortBy === 'cur_desc') return cmpNullLast(a.cur, b.cur, 'desc');
        return 0;
      });
  }, [holdings, patternsMap, trendFilter, stFilter, obvFilter, patternFilter, biasFilter, query, sortBy, onlySqueeze, onlyTtmSqueeze, onlyIchiBull, onlyOversold, onlyGolden, hideStubs, ipoSet]);

  const displayed = useMemo(() => filtered.slice(0, visibleCount), [filtered, visibleCount]);
  const visibleFiltered = useProgressiveSlice(displayed, 16, 24);

  const stats = useMemo(() => {
    let bull = 0, acc = 0, sq = 0;
    filtered.forEach((h) => {
      if (h.tech?.stDir === 'Bullish') bull += 1;
      if (h.tech?.obvTrend === 'Accumulation') acc += 1;
      if (h.tech?.bbSqueeze) sq += 1;
    });
    return { bull, acc, sq };
  }, [filtered]);

  return (
    <section className="sheet">
      <div className="sheet-head">
        <div>
          <h2 className="sheet-title">Technical scanner (all {holdings.length} holdings)</h2>
          <p className="sheet-desc">
            {TECHNICAL_INDICATORS.length} indicators computed from 1-year daily OHLCV (showing {visibleIndicators.length}) — including Ichimoku Cloud, Parabolic SAR, Keltner TTM Squeeze, Aroon, Donchian, StochRSI, ROC, Ultimate Oscillator, HV20 &amp; CMF. Use Indicators to keep or hide metrics.
          </p>
        </div>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {onRefreshIndicators && (
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              disabled={indicatorsRefreshing}
              onClick={() => onRefreshIndicators({ market: marketFilter === 'IN' || marketFilter === 'US' ? marketFilter : 'ALL' })}
              title="Recompute all 29 OHLCV technical & 20 fundamental indicators from NSE Bhavcopy, TickerTape, Screener.in & Yahoo Finance (also auto-runs daily EOD: India 19:30 IST · US 06:30 IST)"
            >
              <RefreshCw size={13} className={indicatorsRefreshing ? 'spin' : ''} />
              <span>{indicatorsRefreshing ? 'Refreshing...' : 'Refresh indicators'}</span>
            </button>
          )}
          <IndicatorCustomizer
            kind="technical"
            hiddenIndicators={hiddenIndicators}
            onChange={onUpdateHiddenIndicators}
          />
          <div className="segmented" role="tablist" aria-label="View mode">
            <button type="button" role="tab" aria-selected={viewMode === 'table'} className={`seg-btn ${viewMode === 'table' ? 'active' : ''}`} title="Compact indicator table across all holdings" onClick={() => setViewMode('table')}>
              Table
            </button>
            <button type="button" role="tab" aria-selected={viewMode === 'cards'} className={`seg-btn ${viewMode === 'cards' ? 'active' : ''}`} title="Detailed card view showing all visible indicators per stock" onClick={() => setViewMode('cards')}>
              Cards
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'patterns'}
              className={`seg-btn ${viewMode === 'patterns' ? 'active' : ''}`}
              title="Visual gallery of auto-detected classical chart patterns with sparklines"
              onClick={() => {
                setViewMode('patterns');
                setSortBy('pat_conf');
              }}
            >
              Patterns ({patternCounts.totalWith})
            </button>
          </div>
        </div>
      </div>

      <div className="toolbar">
        <div className="segmented" role="tablist" aria-label="Filter by trend">
          {[
            ['ALL', 'All trends'],
            ['UP', 'Uptrend'],
            ['MID', 'Recovering / Pullback'],
            ['DOWN', 'Downtrend'],
          ].map(([k, label]) => (
            <button key={k} type="button" role="tab" aria-selected={trendFilter === k} className={`seg-btn ${trendFilter === k ? 'active' : ''}`} onClick={() => setTrendFilter(k)}>
              {label}
            </button>
          ))}
        </div>

        <div className="toolbar-group">
          <select className="select" value={patternFilter} onChange={(e) => setPatternFilter(e.target.value)} aria-label="Chart pattern filter">
            <option value="ALL">Pattern: All</option>
            <option value="ANY">Pattern: Any detected ({patternCounts.totalWith})</option>
            {patternCounts.list.map(([name, cnt]) => (
              <option key={name} value={name}>{name} ({cnt})</option>
            ))}
          </select>
          <select className="select" value={biasFilter} onChange={(e) => setBiasFilter(e.target.value)} aria-label="Pattern bias filter">
            <option value="ALL">Bias: All</option>
            <option value="Bullish">Bias: Bullish</option>
            <option value="Bearish">Bias: Bearish</option>
            <option value="Neutral">Bias: Neutral</option>
          </select>
          <select className="select" value={stFilter} onChange={(e) => setStFilter(e.target.value)} aria-label="SuperTrend filter">
            <option value="ALL">SuperTrend: All</option>
            <option value="Bullish">SuperTrend: Bullish</option>
            <option value="Bearish">SuperTrend: Bearish</option>
          </select>
          <select className="select" value={obvFilter} onChange={(e) => setObvFilter(e.target.value)} aria-label="OBV filter">
            <option value="ALL">OBV: All</option>
            <option value="Accumulation">OBV: Accumulation</option>
            <option value="Distribution">OBV: Distribution</option>
            <option value="Flat">OBV: Flat</option>
          </select>
          <input
            type="search"
            className="input"
            aria-label="Search technicals by symbol"
            placeholder="Search symbol..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            style={{ width: 155 }}
          />
          <select className="select" value={sortBy} onChange={(e) => setSortBy(e.target.value)} aria-label="Sort">
            <option value="pat_conf">Sort: Strongest pattern</option>
            <option value="rsi_asc">Sort: Lowest RSI</option>
            <option value="rsi_desc">Sort: Highest RSI</option>
            <option value="roc14_desc">Sort: Strongest ROC (14D)</option>
            <option value="aroon_desc">Sort: Strongest Aroon (25)</option>
            <option value="adx_desc">Sort: Strongest ADX</option>
            <option value="cmf20_desc">Sort: Highest CMF (20)</option>
            <option value="hv20_desc">Sort: Highest HV (20D)</option>
            <option value="vrat_desc">Sort: Highest Volume spike</option>
            <option value="bw_asc">Sort: Tightest BB squeeze</option>
            <option value="score_desc">Sort: Highest score</option>
            <option value="cur_desc">Sort: Current value</option>
          </select>
        </div>
      </div>

      <div className="summary-bar">
        <div className="toolbar-group">
          <label className="check-label" title="Show only stocks whose Bollinger Band width is below 10% (low volatility, potential breakout)">
            <input type="checkbox" checked={onlySqueeze} onChange={(e) => setOnlySqueeze(e.target.checked)} />
            BB Squeeze (&lt;10%)
          </label>
          <label className="check-label" title="Show only stocks in TTM Squeeze (Bollinger Bands compressed inside Keltner Channels)">
            <input type="checkbox" checked={onlyTtmSqueeze} onChange={(e) => setOnlyTtmSqueeze(e.target.checked)} />
            TTM Squeeze
          </label>
          <label className="check-label" title="Show only stocks trading above the Ichimoku Cloud">
            <input type="checkbox" checked={onlyIchiBull} onChange={(e) => setOnlyIchiBull(e.target.checked)} />
            Above Ichimoku
          </label>
          <label className="check-label" title="Show only stocks with RSI(14) under 35 (oversold bounce watch)">
            <input type="checkbox" checked={onlyOversold} onChange={(e) => setOnlyOversold(e.target.checked)} />
            Oversold (RSI &lt; 35)
          </label>
          <label className="check-label" title="Show only stocks where SMA 50 is above SMA 200 (long-term bullish regime)">
            <input type="checkbox" checked={onlyGolden} onChange={(e) => setOnlyGolden(e.target.checked)} />
            Golden Cross (50 &gt; 200)
          </label>
          <label className="check-label" title="Hide tiny 1-share holdings kept only for IPO shareholder quota">
            <input type="checkbox" checked={hideStubs} onChange={(e) => setHideStubs(e.target.checked)} />
            Hide 1-share stubs
          </label>
        </div>
        <div className="summary-metrics num">
          <span>Showing <strong>{filtered.length}</strong></span>
          <span>SuperTrend bull <strong className="pos">{stats.bull}</strong></span>
          <span>OBV accum. <strong className="pos">{stats.acc}</strong></span>
          <span>BB squeeze <strong>{stats.sq}</strong></span>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="empty-state">No holdings match the selected technical filters.</div>
      ) : viewMode === 'table' ? (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Symbol</th>
                <th><InfoTip id="signal">Signal</InfoTip></th>
                <th><InfoTip id="chartPattern">Pattern</InfoTip></th>
                <th className="r"><InfoTip id="ltp">LTP</InfoTip></th>
                <IndicatorHeaders indicators={visibleIndicators} />
                <th className="c"><InfoTip id="rangeBar">SL · LTP · R1</InfoTip></th>
                <th />
              </tr>
            </thead>
            <tbody>
              {visibleFiltered.map((h) => {
                const t = h.tech || {};
                const sl = resolveSl(h.sym, t.sl);
                const mkt = isUs(h) ? 'US' : 'IN';
                const showUsd = mkt === 'US' && usCurrency === 'USD';
                const ctx = { showUsd, safeFx };
                return (
                  <tr key={`${mkt}:${h.sym}`} className="clickable" onClick={() => onSelectStock(h.sym, mkt)}>
                    <td>
                      <div className="sym-cell">
                        <span className="sym-name">
                          <BrokerIcons brokers={h.brokers} size={15} />
                          <CompanyHoverCard stock={h}>
                            <button
                              type="button"
                              className="sym-link-btn"
                              onClick={(e) => { e.stopPropagation(); onSelectStock(h.sym, mkt); }}
                            >
                              {h.sym}
                            </button>
                          </CompanyHoverCard>
                        </span>
                        <span className="sym-sub">
                          {t.trend}
                          {t.cross && t.cross !== 'N/A' ? ` · ${t.cross}` : ''}
                        </span>
                      </div>
                    </td>
                    <td>
                      <span className={`sig-pill ${signalClass(h.signal)}`}>{h.signal}</span>
                    </td>
                    <td>
                      {(() => {
                        const pats = getPats(h);
                        if (!pats.length) return <span className="muted">-</span>;
                        const top = pats[0];
                        return (
                          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 2 }}>
                            <span
                              className={`pat-pill ${patBiasClass(top.bias)}`}
                              title={`${top.name} (${top.bias} · ${top.confidence}% · ${top.status} · ${top.window}): ${top.desc}`}
                            >
                              {top.name}
                            </span>
                            <span className="muted num" style={{ fontSize: '0.65rem', whiteSpace: 'nowrap' }}>
                              {top.status} · {top.confidence}%{pats.length > 1 ? ` +${pats.length - 1}` : ''}
                            </span>
                          </div>
                        );
                      })()}
                    </td>
                    <td className="r num">
                      <div><strong>{showUsd ? fmtUsd(resolveUsdPrice(h.ltpUsd, h.ltp, safeFx)) : fmtPrice(h.ltp)}</strong></div>
                      {(() => {
                        const dm = dayMoveInfo(h, showUsd, safeFx);
                        return dm ? (
                          <div className={dm.cls} style={{ fontSize: '0.7rem', whiteSpace: 'nowrap' }}>
                            {dm.text}
                          </div>
                        ) : null;
                      })()}
                    </td>
                    <TechnicalIndicatorCells stock={h} indicators={visibleIndicators} ctx={ctx} />
                    <td className="c">
                      {sl != null && t.s1 != null && t.r1 != null ? (
                        <RangeBar sl={sl} s1={t.s1} ltp={h.ltp} r1={t.r1} />
                      ) : '-'}
                    </td>
                    <td className="r"><ChevronRight size={15} className="muted" /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {filtered.length > visibleCount && (
            <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 10, padding: '12px 16px', borderTop: '1px solid var(--border)' }}>
              <span className="muted num" style={{ fontSize: 'var(--text-xs)' }}>
                Showing {visibleCount} of {filtered.length} holdings
              </span>
              <button type="button" className="btn btn-sm" onClick={() => setVisibleCount((c) => c + TECH_PAGE_SIZE)}>
                Show {Math.min(TECH_PAGE_SIZE, filtered.length - visibleCount)} more
              </button>
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => setVisibleCount(filtered.length)}>
                Show all {filtered.length}
              </button>
            </div>
          )}
        </div>
      ) : viewMode === 'patterns' ? (
        <TechnicalPatternsView
          filtered={filtered}
          patternsMap={patternsMap}
          patternCounts={patternCounts}
          patternFilter={patternFilter}
          setPatternFilter={setPatternFilter}
          usCurrency={usCurrency}
          safeFx={safeFx}
          fmtVal={fmtVal}
          onSelectStock={onSelectStock}
          onOpenChart={onOpenChart}
        />
      ) : (
        <TechnicalsCardsView
          filtered={filtered}
          patternsMap={patternsMap}
          visibleIndicators={visibleIndicators}
          hiddenIndicators={hiddenIndicators}
          onUpdateHiddenIndicators={onUpdateHiddenIndicators}
          usCurrency={usCurrency}
          safeFx={safeFx}
          resolveSl={resolveSl}
          fmtVal={fmtVal}
          onSelectStock={onSelectStock}
        />
      )}
    </section>
  );
}
