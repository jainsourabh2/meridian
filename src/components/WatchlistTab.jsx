import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, Copy, Loader2, RefreshCw, Trash2 } from 'lucide-react';
import InfoTip from './InfoTip';
import CompanyHoverCard from './CompanyHoverCard';
import WatchlistAddBar from './WatchlistAddBar';
import { apiGet } from '../utils/api';
import { dayMoveInfo, fmtPct, fmtPrice, fmtUsd, isUsHolding, resolveUsdPrice, signalClass } from '../utils/format';
import { formatStoredFund } from '../utils/indicatorFundamentals';
import { optNum, safePositiveFx } from '../utils/safePrimitives';
import { useMountedRef } from '../hooks/useMountedRef';

function TargetBuyCellInput({ sym, mkt, targetBuy, showUsd, safeFx, onUpdateTarget }) {
  const tbNum = optNum(targetBuy);
  const displayVal = tbNum != null && tbNum > 0
    ? String(Number((showUsd ? tbNum / safeFx : tbNum).toFixed(2)))
    : '';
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
      if (targetBuy != null) onUpdateTarget(sym, null, mkt);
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
    if (targetBuy == null || Math.abs(nextInr - Number(targetBuy)) > 0.005) {
      onUpdateTarget(sym, nextInr, mkt);
    }
  };

  return (
    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
      <span className="muted num" style={{ fontSize: 'var(--text-xs)' }}>{showUsd ? '$' : '₹'}</span>
      <input
        type="number"
        min="0.01"
        step="any"
        className="input input-sm num"
        placeholder="-"
        value={draft}
        aria-label={`Target buy price for ${sym} (${showUsd ? 'USD' : 'INR'})`}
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
    </div>
  );
}

export default function WatchlistTab({
  watchlist,
  holdingsMap,
  autoFetchEnabled,
  usCurrency = 'USD',
  fxRate = 86,
  onAddSymbols,
  onRemoveSymbol,
  onUpdateTarget,
  onMarkRefresh,
  onTriggerFetch,
  onSelectStock,
  onToast,
  checklistsEpoch = 0,
}) {
  const safeFx = safePositiveFx(fxRate, 86);
  const [checklists, setChecklists] = useState({});
  const mountedRef = useMountedRef();

  useEffect(() => {
    let alive = true;
    apiGet('/api/labs/checklists', checklistsEpoch > 0 ? { fresh: true } : undefined).then((r) => {
      if (!alive || !mountedRef.current || !r?.ok) return;
      const map = {};
      for (const c of r.checklists || []) {
        if (!c?.sym) continue;
        const mkt = c.market === 'US' ? 'US' : 'IN';
        const normC = mkt === 'US' ? String(c.sym).trim().toUpperCase().replace(/\.US$/i, '') : String(c.sym).trim().toUpperCase();
        if (normC) map[`${normC}:${mkt}`] = c;
      }
      setChecklists(map);
    });
    return () => {
      alive = false;
    };
  }, [watchlist?.updatedAt, checklistsEpoch, mountedRef]);

  const items = watchlist.items || [];
  const pending = useMemo(() => items.filter((i) => i.status === 'pending_fetch'), [items]);
  const fetching = useMemo(() => items.filter((i) => i.status === 'fetching'), [items]);
  const ready = useMemo(() => items.filter((i) => i.status === 'ready'), [items]);

  const fetchPrompt = useMemo(() => {
    if (!pending.length) return '';
    const list = pending.map((i) => `${i.exch}:${i.sym}`).join(', ');
    return `Please fetch full fundamentals (10 indicators), 1-year Zerodha Kite daily OHLCV technicals (16+ indicators, S1/S2/R1/R2/SL), 100-point model signal, and chart series for my pending Meridian watchlist stocks: ${list}. Save each via save_watchlist_item.py into data/meridian.db with status "ready".`;
  }, [pending]);

  const copyPrompt = async () => {
    if (!fetchPrompt) return;
    try {
      await navigator.clipboard.writeText(fetchPrompt);
      onToast('Copied fetch prompt — paste it into Antigravity chat');
    } catch {
      onToast('Select and copy the prompt box below');
    }
  };

  return (
    <>
      <section className="sheet">
        <div className="sheet-head">
          <div>
            <h2 className="sheet-title">Stock watchlist</h2>
            <p className="sheet-desc">
              {autoFetchEnabled
                ? 'Add one or more symbols (comma-separated). Meridian automatically asks Antigravity to fetch all 10 fundamentals, 16+ technicals, S/R/SL levels, 1-year chart, and 100-point signal. Rows update live when ready.'
                : 'Add one or more symbols (comma-separated). Start the server from Antigravity for automatic one-click fetching, or copy the fetch prompt below.'}
            </p>
          </div>
        </div>

        <WatchlistAddBar onAddSymbols={onAddSymbols} usCurrency={usCurrency} fxRate={safeFx} />

        <div className="summary-bar">
          <div className="summary-metrics num">
            <span>Total <strong>{items.length}</strong></span>
            <span>Analyzed <strong className="pos">{ready.length}</strong></span>
            {fetching.length > 0 && (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, color: 'var(--accent)', fontWeight: 600 }}>
                <Loader2 size={13} className="spin" /> Fetching {fetching.length}...
              </span>
            )}
            {pending.length > 0 && (
              <span>Pending <strong className="warn-text">{pending.length}</strong></span>
            )}
          </div>
          {pending.length > 0 && (
            <div className="toolbar-group">
              {autoFetchEnabled && (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => onTriggerFetch(pending.map((i) => ({ sym: i.sym, exch: i.exch, market: isUsHolding(i) ? 'US' : 'IN' })))}
                >
                  <RefreshCw size={14} /> Fetch {pending.length} now
                </button>
              )}
              <button type="button" className="btn" onClick={copyPrompt}>
                <Copy size={14} /> Copy prompt
              </button>
            </div>
          )}
        </div>

        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Symbol</th>
                <th><InfoTip id="signal">Signal / Status</InfoTip></th>
                <th className="r">LTP</th>
                <th className="r">Target buy (₹/$)</th>
                <th className="r">Vs target</th>
                <th className="r"><InfoTip id="rsi">RSI</InfoTip> / <InfoTip id="supertrend">ST</InfoTip></th>
                <th className="r"><InfoTip id="support">S1</InfoTip> / <InfoTip id="resistance">R1</InfoTip></th>
                <th className="r"><InfoTip id="peRoe">P/E / ROE</InfoTip></th>
                <th>Note</th>
                <th className="r">Controls</th>
              </tr>
            </thead>
            <tbody>
              {items.length === 0 ? (
                <tr>
                  <td colSpan={10} className="empty-state">
                    Your watchlist is empty. Add any India (NSE/BSE) or US (NASDAQ/NYSE) symbol above, then paste the fetch
                    prompt in Antigravity to populate its full analysis.
                  </td>
                </tr>
              ) : (
                items.map((item) => {
                  const isReady = item.status === 'ready';
                  const isFetching = item.status === 'fetching';
                  const isUsItem = isUsHolding(item);
                  const itemMkt = isUsItem ? 'US' : 'IN';
                  const showUsd = isUsItem && usCurrency === 'USD';
                  const fp = (v) => (v == null || v === '' || typeof v === 'boolean' || !Number.isFinite(Number(v)) ? '-' : showUsd ? fmtUsd(Number(v) / safeFx) : fmtPrice(Number(v)));
                  const normSym = isUsItem ? String(item.sym || '').replace(/\.US$/i, '') : item.sym;
                  const owned = Boolean(
                    holdingsMap?.[`${itemMkt}:${item.sym}`]
                    || holdingsMap?.[`${itemMkt}:${normSym}`]
                    || (holdingsMap?.[item.sym] && (isUsHolding(holdingsMap[item.sym]) ? 'US' : 'IN') === itemMkt)
                  );
                  const t = item.tech || {};
                  const f = item.fundamentals || {};
                  const tbN = item.targetBuy != null && item.targetBuy !== '' && typeof item.targetBuy !== 'boolean' ? Number(item.targetBuy) : NaN;
                  const ltpN = item.ltp != null && item.ltp !== '' && typeof item.ltp !== 'boolean' ? Number(item.ltp) : NaN;
                  const vsTarget =
                    isReady && Number.isFinite(tbN) && tbN > 0 && Number.isFinite(ltpN) && ltpN > 0
                      ? ((ltpN - tbN) / tbN) * 100
                      : null;
                  const atTarget = vsTarget !== null && vsTarget <= 0;

                  return (
                    <tr
                      key={`${isUsItem ? 'US' : 'IN'}:${item.sym}`}
                      className={isReady ? 'clickable' : undefined}
                      onClick={isReady ? () => onSelectStock(item.sym, isUsItem ? 'US' : 'IN') : undefined}
                    >
                      <td>
                        <div className="sym-cell">
                          <span className="sym-name">
                            <CompanyHoverCard stock={item}>
                              {isReady ? (
                                <button
                                  type="button"
                                  className="sym-link-btn"
                                  onClick={(e) => { e.stopPropagation(); onSelectStock(item.sym, isUsItem ? 'US' : 'IN'); }}
                                >
                                  {item.sym}
                                </button>
                              ) : (
                                item.sym
                              )}
                            </CompanyHoverCard>
                            <span className="muted" style={{ fontSize: 'var(--text-xs)', fontWeight: 400 }}>
                              {item.exch}
                            </span>
                          </span>
                          <span className="sym-sub">
                            {owned
                              ? 'Already in portfolio'
                              : isReady
                              ? item.sector
                              : isFetching
                              ? 'Antigravity is fetching...'
                              : 'Waiting for fetch'}
                          </span>
                        </div>
                      </td>
                      <td>
                        {isReady ? (
                          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 2 }}>
                            <span className={`sig-pill ${signalClass(item.signal)}`}>{item.signal}</span>
                            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                              <span className="muted num" style={{ fontSize: 'var(--text-xs)' }}>
                                {item.score}/100
                              </span>
                              {(() => {
                                const chk = checklists[`${String(normSym || '').trim().toUpperCase()}:${isUsItem ? 'US' : 'IN'}`];
                                if (!chk) return null;
                                return (
                                  <span
                                    className={`pat-pill ${chk.score >= 6 ? 'pat-bull' : chk.score >= 4 ? 'pat-neut' : 'pat-bear'}`}
                                    style={{ fontSize: '0.62rem', padding: '1px 5px' }}
                                    title={`Conviction checklist: ${chk.verdict}`}
                                  >
                                    ✓ {chk.score}/{chk.maxScore}
                                  </span>
                                );
                              })()}
                            </div>
                          </div>
                        ) : isFetching ? (
                          <span className="tier-pill tier-D" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                            <Loader2 size={11} className="spin" /> Fetching...
                          </span>
                        ) : (
                          <span className="tier-pill tier-B">Pending fetch</span>
                        )}
                      </td>
                      <td className="r num">
                        {isReady ? (
                          <>
                            <div><strong>{showUsd ? fmtUsd(resolveUsdPrice(item.ltpUsd, item.ltp, safeFx)) : fp(item.ltp)}</strong></div>
                            {(() => {
                              const dm = dayMoveInfo(item, showUsd, safeFx);
                              return dm ? (
                                <div className={dm.cls} style={{ fontSize: 'var(--text-xs)', whiteSpace: 'nowrap' }}>
                                  {dm.text}
                                </div>
                              ) : null;
                            })()}
                          </>
                        ) : (
                          <span className="muted">-</span>
                        )}
                      </td>
                      <td className="r" onClick={(e) => e.stopPropagation()}>
                        <TargetBuyCellInput
                          sym={item.sym}
                          mkt={itemMkt}
                          targetBuy={item.targetBuy}
                          showUsd={showUsd}
                          safeFx={safeFx}
                          onUpdateTarget={onUpdateTarget}
                        />
                      </td>
                      <td className={`r num ${atTarget ? 'pos' : 'muted'}`} style={{ fontWeight: atTarget ? 600 : 400 }}>
                        {vsTarget === null ? '-' : atTarget ? `At target (${fmtPct(vsTarget)})` : `${fmtPct(vsTarget)} above`}
                      </td>
                      <td className="r num">
                        {isReady ? (
                          <>
                            <div>{t.rsi != null ? Math.round(t.rsi) : '-'}</div>
                            <div className={t.stDir === 'Bullish' ? 'pos' : t.stDir === 'Bearish' ? 'neg' : 'muted'} style={{ fontSize: 'var(--text-xs)' }}>
                              {t.stDir || '-'}
                            </div>
                          </>
                        ) : '-'}
                      </td>
                      <td className="r num">
                        {isReady ? (
                          <>
                            <div>{t.s1 != null && t.s1 !== '' && typeof t.s1 !== 'boolean' && Number.isFinite(Number(t.s1)) ? fp(t.s1) : '-'}</div>
                            <div className="muted" style={{ fontSize: 'var(--text-xs)' }}>{t.r1 != null && t.r1 !== '' && typeof t.r1 !== 'boolean' && Number.isFinite(Number(t.r1)) ? fp(t.r1) : '-'}</div>
                          </>
                        ) : '-'}
                      </td>
                      <td className="r num">
                        {isReady ? (
                          <>
                            <div>{formatStoredFund('pe', item)}</div>
                            <div className="muted" style={{ fontSize: 'var(--text-xs)' }}>{formatStoredFund('roe', item)}</div>
                          </>
                        ) : '-'}
                      </td>
                      <td className="muted" style={{ maxWidth: 200, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {item.note || '-'}
                      </td>
                      <td className="r" onClick={(e) => e.stopPropagation()}>
                        <div style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>
                          {isReady && (
                            <button
                              type="button"
                              className="btn btn-ghost"
                              title="Mark for re-fetch"
                              aria-label={`Mark ${item.sym} for re-fetch`}
                              onClick={() => onMarkRefresh(item.sym, itemMkt)}
                            >
                              <RefreshCw size={14} />
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn btn-ghost"
                            title="Remove from watchlist"
                            aria-label={`Remove ${item.sym} from watchlist`}
                            onClick={() => onRemoveSymbol(item.sym, itemMkt)}
                          >
                            <Trash2 size={14} />
                          </button>
                          {isReady && <ChevronRight size={15} className="muted" />}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {pending.length > 0 && (
        <section className="sheet">
          <div className="sheet-head">
            <div>
              <h2 className="sheet-title">Fetch details via Antigravity</h2>
              <p className="sheet-desc">
                Saved to SQLite (<code>data/meridian.db</code>). Paste this prompt into Antigravity chat
                (or just say &ldquo;fetch my watchlist&rdquo;) and refresh this page once done.
              </p>
            </div>
            <button type="button" className="btn btn-primary" onClick={copyPrompt}>
              <Copy size={14} /> Copy fetch prompt
            </button>
          </div>
          <div className="sheet-body">
            <pre className="prompt-box">{fetchPrompt}</pre>
          </div>
        </section>
      )}
    </>
  );
}
