import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Bell, ShieldAlert, ChevronRight } from 'lucide-react';
import RangeBar from './RangeBar';
import InfoTip from './InfoTip';
import BrokerIcons from './BrokerIcons';
import CompanyHoverCard from './CompanyHoverCard';
import UpgradeIdeasPanel from './UpgradeIdeasPanel';
import { dayMoveInfo, fmtInr, fmtLakh, fmtPct, fmtPrice, fmtQty, fmtUsd, isIpoStub, isUsHolding as isUs, resolveUsPositionUsd, resolveUsdPrice, signalClass } from '../utils/format';
import { formatStoredFund } from '../utils/indicatorFundamentals';
import { safePositiveFx } from '../utils/safePrimitives';

function SlCellInput({ sym, sl, showUsd, safeFx, isCustom, onUpdateSl }) {
  const displayVal = sl != null ? String(showUsd ? Number((sl / safeFx).toFixed(2)) : Number(sl.toFixed(2))) : '';
  const [draft, setDraft] = useState(displayVal);
  const focusedRef = useRef(false);
  const dirtyRef = useRef(false);
  const skipNextBlurRef = useRef(false);
  useEffect(() => {
    if (!focusedRef.current) {
      dirtyRef.current = false;
      setDraft(displayVal);
    }
  }, [displayVal]);

  const commit = () => {
    if (!dirtyRef.current) {
      setDraft(displayVal);
      return;
    }
    dirtyRef.current = false;
    const raw = draft.trim();
    if (!raw) {
      setDraft(displayVal);
      return;
    }
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0) {
      setDraft(displayVal);
      return;
    }
    const roundedDisp = Number(n.toFixed(2));
    if (displayVal !== '' && Math.abs(roundedDisp - Number(displayVal)) < 0.005) {
      setDraft(displayVal);
      return;
    }
    const nextInr = showUsd ? Number((roundedDisp * safeFx).toFixed(2)) : roundedDisp;
    if (sl == null || Math.abs(nextInr - sl) > 0.005) {
      onUpdateSl(sym, nextInr);
    }
  };

  return (
    <input
      type="number"
      min="0.01"
      step="any"
      className="input input-sm num"
      value={draft}
      aria-label={`Stop loss for ${sym} (${showUsd ? 'USD' : 'INR'})`}
      style={isCustom ? { borderColor: 'var(--accent)', background: 'var(--accent-soft)' } : undefined}
      onFocus={() => { focusedRef.current = true; dirtyRef.current = false; skipNextBlurRef.current = false; }}
      onChange={(e) => {
        dirtyRef.current = true;
        skipNextBlurRef.current = false;
        setDraft(e.target.value);
      }}
      onBlur={() => {
        focusedRef.current = false;
        if (skipNextBlurRef.current) {
          skipNextBlurRef.current = false;
          return;
        }
        commit();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          focusedRef.current = false;
          skipNextBlurRef.current = true;
          commit();
          e.currentTarget.blur();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          focusedRef.current = false;
          dirtyRef.current = false;
          skipNextBlurRef.current = true;
          setDraft(displayVal);
          e.currentTarget.blur();
        }
      }}
    />
  );
}

export default function LossAnalyzerTab({
  losers,
  totalCount,
  marketFilter = 'ALL',
  usCurrency = 'USD',
  fxRate = 86,
  onViewAllHoldings,
  userState,
  onSelectStock,
  onUpdateSl,
  onBatchQueue,
  onCompareSyms,
  onToast,
}) {
  const [view, setView] = useState('losers'); // 'losers' | 'upgrades'
  const [tierFilter, setTierFilter] = useState('ALL');
  const [query, setQuery] = useState('');
  const [sortBy, setSortBy] = useState('pnl_asc');
  const [onlyNearLow, setOnlyNearLow] = useState(false);
  const [onlyOversold, setOnlyOversold] = useState(false);
  const [hideStubs, setHideStubs] = useState(false);

  const safeFx = safePositiveFx(fxRate, 86);
  const summaryInUsd = marketFilter === 'US' && usCurrency === 'USD';
  const ipoSet = useMemo(() => new Set(userState.ipoStubs || []), [userState.ipoStubs]);
  const isStub = (l) => isIpoStub(l, ipoSet);
  const stubCount = useMemo(() => losers.filter((l) => isStub(l)).length, [losers, ipoSet]);
  const queueCanonKey = (item) => {
    const mkt = isUs(item) ? 'US' : 'IN';
    const bare = String(item?.sym || '').trim().toUpperCase().replace(/\.(?:US|IN|NS|BO)$/i, '');
    return bare ? `${mkt}:${bare}` : '';
  };
  const queuedSyms = useMemo(
    () => new Set(
      (userState?.queue || [])
        .filter((q) => q && (q.status === 'queued' || q.status === 'ready'))
        .map((q) => queueCanonKey(q))
        .filter(Boolean)
    ),
    [userState?.queue]
  );

  const getSl = (l) => {
    const c = userState.customSLs && Object.hasOwn(userState.customSLs, l.sym) ? userState.customSLs[l.sym] : undefined;
    const cn = c !== undefined && c !== null && c !== '' && typeof c !== 'boolean' ? Number(c) : NaN;
    if (Number.isFinite(cn) && cn > 0) return cn;
    const def = l.sl != null && l.sl !== '' && typeof l.sl !== 'boolean' ? Number(l.sl) : NaN;
    return Number.isFinite(def) && def > 0 ? def : null;
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return losers
      .filter((l) => {
        if (tierFilter === 'STUB') {
          if (!isStub(l)) return false;
        } else {
          if (hideStubs && isStub(l)) return false;
          if (tierFilter !== 'ALL' && l.tier !== tierFilter) return false;
        }
        if (onlyNearLow && l.note !== 'AT_52W_LOW' && l.note !== 'NEAR_52W_LOW') return false;
        if (onlyOversold && (l.rsi == null || l.rsi >= 35)) return false;
        if (q && !(l.sym || '').toLowerCase().includes(q) && !(l.name || '').toLowerCase().includes(q) && !(l.sector || '').toLowerCase().includes(q)) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        const useUsdSort = usCurrency === 'USD' && marketFilter === 'US';
        if (sortBy === 'pnl_asc') {
          const pa = useUsdSort ? resolveUsPositionUsd(a, safeFx).pnlUsd : a.pnl;
          const pb = useUsdSort ? resolveUsPositionUsd(b, safeFx).pnlUsd : b.pnl;
          return pa - pb;
        }
        if (sortBy === 'pct_asc') {
          const pa = isUs(a) && usCurrency === 'USD' ? resolveUsPositionUsd(a, safeFx).pnlPctUsd : a.pnlPct;
          const pb = isUs(b) && usCurrency === 'USD' ? resolveUsPositionUsd(b, safeFx).pnlPctUsd : b.pnlPct;
          return pa - pb;
        }
        if (sortBy === 'cur_desc') return b.cur - a.cur;
        if (sortBy === 'rsi_asc') return (a.rsi ?? 99) - (b.rsi ?? 99);
        if (sortBy === 'risk_desc') {
          const slA = getSl(a);
          const slB = getSl(b);
          const rA = slA != null ? Math.max(0, (a.ltp - slA) * a.qty) : 0;
          const rB = slB != null ? Math.max(0, (b.ltp - slB) * b.qty) : 0;
          return rB - rA;
        }
        return 0;
      });
  }, [losers, tierFilter, query, sortBy, onlyNearLow, onlyOversold, hideStubs, ipoSet, userState.customSLs, usCurrency, marketFilter, safeFx]);

  const totals = useMemo(() => {
    return filtered.reduce(
      (acc, l) => {
        const sl = getSl(l);
        acc.inv += l.inv || 0;
        acc.cur += l.cur || 0;
        acc.pnl += l.pnl || 0;
        if (sl != null) acc.risk += Math.max(0, ((l.ltp || 0) - sl) * (l.qty || 0));
        const u = resolveUsPositionUsd(l, safeFx);
        acc.invUsd += u.invUsd;
        acc.curUsd += u.curUsd;
        acc.pnlUsd += u.pnlUsd;
        return acc;
      },
      { inv: 0, cur: 0, pnl: 0, risk: 0, invUsd: 0, curUsd: 0, pnlUsd: 0 }
    );
  }, [filtered, userState.customSLs, safeFx]);

  const tierCCount = losers.filter((l) => l.tier === 'C').length;
  const nearLowActive = losers.filter((l) => (l.note === 'AT_52W_LOW' || l.note === 'NEAR_52W_LOW') && !isStub(l));

  const queueTierCHarvest = () => {
    const items = losers
      .filter((l) => l.tier === 'C')
      .map((l) => ({
        sym: l.sym,
        exch: l.exch,
        token: l.token,
        action: 'Tax-Loss Harvest (Sell CNC)',
        qty: l.qty,
        triggerPrice: l.ltp,
        limitPrice: null,
        estProceeds: Math.round(l.cur || 0),
        estPnl: Math.round(l.pnl || 0),
        note: `Tier C red flag (${fmtPct(l.pnlPct)})`,
      }));
    onBatchQueue(items, `Queued ${items.length} Tier C tax-loss harvest items`);
  };

  const queueNearLowAlerts = () => {
    const items = nearLowActive.map((l) => {
      const sl = getSl(l);
      return {
        sym: l.sym,
        exch: l.exch,
        token: l.token,
        action: 'Set Price Alert',
        qty: l.qty,
        triggerPrice: sl,
        limitPrice: null,
        estProceeds: 0,
        estPnl: Math.round(l.pnl || 0),
        note: `Alert below S1/SL (${l.note === 'AT_52W_LOW' ? 'at 52W low' : 'near 52W low'})`,
      };
    });
    onBatchQueue(items, `Queued ${items.length} price alerts for stocks near 52-week lows`);
  };

  return (
    <section className="sheet">
      <div className="sheet-head">
        <div>
          <h2 className="sheet-title">
            Loss-making stocks ({losers.length}
            {totalCount != null && totalCount > losers.length ? ` of ${totalCount}` : ''})
          </h2>
          <p className="sheet-desc">
            Showing only holdings currently at a loss
            {marketFilter === 'US' ? ' in US equities' : marketFilter === 'IN' ? ' in India equities' : ''}.
            {totalCount != null && totalCount > losers.length ? (
              <>
                {' '}
                {totalCount - losers.length} other holdings are in profit or flat.{' '}
                {onViewAllHoldings && (
                  <button type="button" className="auth-link-btn" onClick={onViewAllHoldings}>
                    View all {totalCount} holdings →
                  </button>
                )}
              </>
            ) : (
              ' Click any row to view its chart, fundamentals, or queue an action.'
            )}
          </p>
        </div>
        <div className="toolbar-group">
          <div className="segmented" role="tablist" aria-label="Loss Analyzer view">
            <button type="button" role="tab" aria-selected={view === 'losers'} className={`seg-btn ${view === 'losers' ? 'active' : ''}`} onClick={() => setView('losers')}>Loss-making ({losers.length})</button>
            <button type="button" role="tab" aria-selected={view === 'upgrades'} className={`seg-btn ${view === 'upgrades' ? 'active' : ''}`} onClick={() => setView('upgrades')}>Nifty 500 Upgrades</button>
          </div>
          {view === 'losers' && (
            <>
              <button type="button" className="btn" onClick={queueNearLowAlerts} disabled={nearLowActive.length === 0}>
                <Bell size={14} /> Alert {nearLowActive.length} near 52W low
              </button>
              <button type="button" className="btn btn-danger" onClick={queueTierCHarvest} disabled={tierCCount === 0}>
                <ShieldAlert size={14} /> Queue Tier C harvest ({tierCCount})
              </button>
            </>
          )}
        </div>
      </div>

      {view === 'upgrades' ? (
        <div className="sheet-body">
          <UpgradeIdeasPanel onSelectStock={onSelectStock} onCompareSyms={onCompareSyms} onToast={onToast} />
        </div>
      ) : (
      <>
      <div className="toolbar">
        <div className="segmented" role="tablist" aria-label="Filter by fundamental tier">
          {[
            ['ALL', `All losers (${losers.length})`],
            ['A', 'Tier A: Strong'],
            ['B', 'Tier B: Rich'],
            ['C', 'Tier C: Red flag'],
            ['D', 'ETFs'],
            ['STUB', `IPO stubs (${stubCount})`],
          ].map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tierFilter === key}
              className={`seg-btn ${tierFilter === key ? 'active' : ''}`}
              onClick={() => {
                setTierFilter(key);
                if (key === 'STUB') setHideStubs(false);
              }}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="toolbar-group">
          <input
            type="search"
            className="input"
            aria-label="Search holdings by symbol or sector"
            placeholder="Search symbol or sector..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            style={{ width: 195 }}
          />
          <select className="select" value={sortBy} onChange={(e) => setSortBy(e.target.value)} aria-label="Sort holdings">
            <option value="pnl_asc">Sort: Largest {summaryInUsd ? '$' : '₹'} loss</option>
            <option value="pct_asc">Sort: Largest % loss</option>
            <option value="cur_desc">Sort: Largest current value</option>
            <option value="risk_desc">Sort: Largest {summaryInUsd ? '$' : '₹'} risk to SL</option>
            <option value="rsi_asc">Sort: Lowest RSI (oversold)</option>
          </select>
        </div>
      </div>

      <div className="summary-bar">
        <div className="toolbar-group">
          <label className="check-label">
            <input type="checkbox" checked={onlyNearLow} onChange={(e) => setOnlyNearLow(e.target.checked)} />
            At/near 52W low
          </label>
          <label className="check-label">
            <input type="checkbox" checked={onlyOversold} onChange={(e) => setOnlyOversold(e.target.checked)} />
            Oversold (RSI &lt; 35)
          </label>
          <label className="check-label">
            <input type="checkbox" checked={hideStubs} onChange={(e) => setHideStubs(e.target.checked)} />
            Hide IPO stubs
          </label>
        </div>

        <div className="summary-metrics num">
          {marketFilter === 'US' && usCurrency === 'USD' ? (
            <>
              <span>Showing <strong>{filtered.length}</strong></span>
              <span>Invested <strong className="privacy-sensitive">{fmtUsd(totals.invUsd)}</strong></span>
              <span>Current <strong className="privacy-sensitive">{fmtUsd(totals.curUsd)}</strong></span>
              <span>Loss <strong className={`${totals.pnlUsd >= 0 ? 'pos' : 'neg'} privacy-sensitive`}>{fmtUsd(totals.pnlUsd, true)}</strong></span>
              <span>Risk to SL <strong className="privacy-sensitive">{fmtUsd(totals.risk / safeFx)}</strong></span>
            </>
          ) : (
            <>
              <span>Showing <strong>{filtered.length}</strong></span>
              <span>Invested <strong className="privacy-sensitive">{fmtLakh(totals.inv)}</strong></span>
              <span>Current <strong className="privacy-sensitive">{fmtLakh(totals.cur)}</strong></span>
              <span>Loss <strong className="neg privacy-sensitive">{fmtLakh(totals.pnl, true)}</strong></span>
              <span>Risk to SL <strong className="privacy-sensitive">{fmtInr(totals.risk)}</strong></span>
            </>
          )}
        </div>
      </div>

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Symbol</th>
              <th className="r">LTP / Avg</th>
              <th className="r">P&amp;L</th>
              <th className="r"><InfoTip id="rsi">RSI</InfoTip></th>
              <th className="r"><InfoTip id="support">S1 / S2</InfoTip></th>
              <th className="c"><InfoTip id="rangeBar">SL · S1 · LTP · R1</InfoTip></th>
              <th className="r"><InfoTip id="resistance">R1 / R2</InfoTip></th>
              <th className="r"><InfoTip id="sl">Stop-loss ({marketFilter === 'US' && usCurrency === 'USD' ? '$' : marketFilter === 'IN' ? '₹' : '₹/$'})</InfoTip></th>
              <th className="r">SL % / Risk</th>
              <th className="r"><InfoTip id="peRoe">P/E / ROE</InfoTip></th>
              <th><InfoTip id="signal">Signal</InfoTip></th>
              <th />
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={12} className="empty-state">No holdings match the selected filters.</td>
              </tr>
            ) : (
              filtered.map((l) => {
                const sl = getSl(l);
                const slPct = sl != null && l.ltp > 0 ? ((sl - l.ltp) / l.ltp) * 100 : null;
                const risk = sl != null ? Math.max(0, ((l.ltp || 0) - sl) * (l.qty || 0)) : 0;
                const isCustom = Boolean(userState.customSLs && Object.hasOwn(userState.customSLs, l.sym) && userState.customSLs[l.sym] !== undefined);
                const mkt = isUs(l) ? 'US' : 'IN';
                const showUsd = mkt === 'US' && usCurrency === 'USD';
                const usPos = showUsd ? resolveUsPositionUsd(l, safeFx) : null;
                const fp = (v) => (v == null ? '-' : (showUsd ? fmtUsd(v / safeFx) : fmtPrice(v)));
                return (
                  <tr key={`${mkt}:${l.sym}`} className="clickable" onClick={() => onSelectStock(l.sym, mkt)}>
                    <td>
                      <div className="sym-cell">
                        <span className="sym-name">
                          <BrokerIcons brokers={l.brokers} size={15} />
                          <CompanyHoverCard stock={l}>
                            <button
                              type="button"
                              className="sym-link-btn"
                              onClick={(e) => { e.stopPropagation(); onSelectStock(l.sym, mkt); }}
                            >
                              {l.sym}
                            </button>
                          </CompanyHoverCard>
                          {isUs(l) && <span className="mkt-tag mkt-tag-us" style={{ marginLeft: 5 }}>{l.exch}</span>}
                          {(l.note === 'AT_52W_LOW' || l.note === 'NEAR_52W_LOW') && <span className="dot-flag" title="At or near 52-week low" />}
                          {queuedSyms.has(queueCanonKey(l)) && <span className="dot-queued" title="Has queued action" />}
                        </span>
                        <span className="sym-sub">
                          {isStub(l) ? 'IPO stub (1 sh)' : <><span className="privacy-sensitive">{fmtQty(l.qty)} sh</span> · {l.trend}</>}
                        </span>
                      </div>
                    </td>
                    <td className="r num">
                      <div><strong>{showUsd ? fmtUsd(resolveUsdPrice(l.ltpUsd, l.ltp, safeFx)) : fmtPrice(l.ltp)}</strong></div>
                      {(() => {
                        const dm = dayMoveInfo(l, showUsd, safeFx);
                        return dm ? (
                          <div className={dm.cls} style={{ fontSize: '0.7rem', whiteSpace: 'nowrap' }}>
                            {dm.text}
                          </div>
                        ) : null;
                      })()}
                      <div className="muted" style={{ fontSize: 'var(--text-xs)' }}>
                        {showUsd ? fmtUsd(resolveUsdPrice(l.avgUsd, l.avg, safeFx)) : fmtPrice(l.avg)}
                      </div>
                    </td>
                    <td className={`r num ${(showUsd ? usPos.pnlUsd : l.pnl) >= 0 ? 'pos' : 'neg'}`}>
                      <div className="privacy-sensitive"><strong>{showUsd ? fmtUsd(usPos.pnlUsd, true) : fmtInr(l.pnl, true)}</strong></div>
                      <div style={{ fontSize: 'var(--text-xs)' }}>{fmtPct(showUsd ? usPos.pnlPctUsd : l.pnlPct)}</div>
                    </td>
                    <td className={`r num ${l.rsi != null && l.rsi < 35 ? 'neg' : l.rsi != null && l.rsi >= 60 ? 'pos' : ''}`}>
                      {l.rsi != null ? Math.round(l.rsi) : '-'}
                    </td>
                    <td className="r num">
                      <div>{fp(l.s1)}</div>
                      <div className="muted" style={{ fontSize: 'var(--text-xs)' }}>{fp(l.s2)}</div>
                    </td>
                    <td className="c">
                      {sl != null && l.s1 != null && l.r1 != null ? (
                        <RangeBar sl={sl} s1={l.s1} ltp={l.ltp} r1={l.r1} />
                      ) : (
                        <span className="muted">-</span>
                      )}
                    </td>
                    <td className="r num">
                      <div>{fp(l.r1)}</div>
                      <div className="muted" style={{ fontSize: 'var(--text-xs)' }}>{fp(l.r2)}</div>
                    </td>
                    <td className="r" onClick={(e) => e.stopPropagation()}>
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                        <span className="muted num" style={{ fontSize: 'var(--text-xs)' }}>{showUsd ? '$' : '₹'}</span>
                        <SlCellInput
                          sym={l.sym}
                          sl={sl}
                          showUsd={showUsd}
                          safeFx={safeFx}
                          isCustom={isCustom}
                          onUpdateSl={onUpdateSl}
                        />
                      </div>
                    </td>
                    <td className="r num">
                      <div className="neg">{slPct != null ? fmtPct(slPct) : '-'}</div>
                      <div className="muted privacy-sensitive" style={{ fontSize: 'var(--text-xs)' }}>
                        {showUsd ? fmtUsd(risk / safeFx) : fmtInr(risk)}
                      </div>
                    </td>
                    <td className="r num">
                      <div>{formatStoredFund('pe', l)}</div>
                      <div className="muted" style={{ fontSize: 'var(--text-xs)' }}>{formatStoredFund('roe', l)}</div>
                    </td>
                    <td>
                      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 2 }}>
                        <span className={`sig-pill ${signalClass(l.signal)}`}>{l.signal}</span>
                        <span className="muted num" style={{ fontSize: 'var(--text-xs)' }}>
                          {l.score}/100 · T{l.tier}
                        </span>
                      </div>
                    </td>
                    <td className="r">
                      <ChevronRight size={15} className="muted" />
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
      </>
      )}
    </section>
  );
}
