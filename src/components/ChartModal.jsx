import React, { useEffect, useRef, useState } from 'react';
import { Loader2, PanelRightOpen, X } from 'lucide-react';
import BrokerIcons from './BrokerIcons';
import PriceChart from './PriceChart';
import { useEscapeKey } from '../hooks/useEscapeKey';
import { apiGet } from '../utils/api';
import { dayMoveInfo, fmtPct, fmtPrice, fmtUsd, isUsHolding, resolveUsdPrice, signalClass } from '../utils/format';
import { optNum, safePositiveFx } from '../utils/safePrimitives';

export default function ChartModal({
  stock,
  customSl,
  usCurrency = 'USD',
  fxRate = 86,
  chartPrefs = {},
  onChangeChartType,
  onOpenDetails,
  onClose,
}) {
  const [series, setSeries] = useState(stock?.series || null);
  const [loading, setLoading] = useState(!stock?.series?.length);
  const backdropMouseDownRef = useRef(false);
  const isUs = stock ? isUsHolding(stock) : false;

  useEffect(() => {
    if (!stock?.sym) return;
    if (Array.isArray(stock.series) && stock.series.length > 0) {
      setSeries(stock.series);
      setLoading(false);
      return;
    }
    let active = true;
    const ac = typeof AbortController !== 'undefined' ? new AbortController() : null;
    setSeries(null);
    setLoading(true);
    const chartUrl = `/api/chart?sym=${encodeURIComponent(stock.sym)}&market=${isUs ? 'US' : 'IN'}`;
    apiGet(chartUrl, ac ? { signal: ac.signal } : undefined)
      .then((r) => {
        if (!active || r?.aborted) return;
        setSeries(r?.ok && Array.isArray(r.data) ? r.data : []);
      })
      .catch(() => {
        if (active) setSeries([]);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      try { ac?.abort(); } catch {}
    };
  }, [stock?.sym, stock?.series, isUs]);

  useEscapeKey(onClose, Boolean(stock));

  if (!stock) return null;

  const showUsd = isUs && usCurrency === 'USD';
  const safeFx = safePositiveFx(fxRate, 86);
  const fp = (v) => (v == null || v === '' || typeof v === 'boolean' || !Number.isFinite(Number(v)) ? '-' : showUsd ? fmtUsd(Number(v) / safeFx) : fmtPrice(Number(v)));
  const dm = dayMoveInfo(stock, showUsd, safeFx);
  const t = stock.tech || {};
  const mergedStock = {
    ...stock,
    s1: stock.s1 ?? t.s1,
    s2: stock.s2 ?? t.s2,
    r1: stock.r1 ?? t.r1,
    r2: stock.r2 ?? t.r2,
    sl: stock.sl ?? t.sl,
    bars: stock.bars ?? t.bars ?? series?.length ?? 0,
    series: series || [],
  };
  const customSlNum = optNum(customSl);
  const activeSl = customSlNum != null && customSlNum > 0 ? customSlNum : mergedStock.sl;

  const hasOwnedPos = !stock.isWatchlist && !stock.isIndexStock && Number(stock.qty) > 0;
  const avgBuyDisplay = hasOwnedPos && stock.avg
    ? (showUsd ? fmtUsd(resolveUsdPrice(stock.avgUsd, stock.avg, safeFx)) : fp(stock.avg))
    : '-';

  const rsiNum = optNum(stock.rsi ?? t.rsi);
  const ret1YNum = optNum(stock.ret1Y ?? t.ret1Y);

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`${stock.sym} daily price chart`}
      onMouseDown={(e) => {
        backdropMouseDownRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (backdropMouseDownRef.current && e.target === e.currentTarget) onClose();
        backdropMouseDownRef.current = false;
      }}
    >
      <div className="chart-modal">
        <div className="chart-modal-head">
          <div style={{ minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <BrokerIcons brokers={stock.brokers} size={20} />
              <h2 style={{ margin: 0, fontSize: '1.1rem', fontWeight: 700 }}>{stock.sym}</h2>
              <span className={`mkt-tag ${isUs ? 'mkt-tag-us' : 'mkt-tag-in'}`}>{stock.exch}</span>
              {stock.signal && (
                <span className={`sig-pill ${signalClass(stock.signal)}`}>
                  {stock.signal} {stock.score != null ? `· ${stock.score}/100` : ''}
                </span>
              )}
            </div>
            <div className="muted" style={{ fontSize: 'var(--text-xs)', marginTop: 2 }}>
              {stock.name || stock.sym}{stock.sector ? ` · ${stock.sector}` : ''}
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
            <div className="num" style={{ textAlign: 'right' }}>
              <div style={{ fontSize: '1.15rem', fontWeight: 700 }}>
                {showUsd
                  ? stock.ltpUsd != null && stock.ltpUsd !== '' && typeof stock.ltpUsd !== 'boolean' && Number.isFinite(Number(stock.ltpUsd)) && Number(stock.ltpUsd) > 0
                    ? fmtUsd(Number(stock.ltpUsd))
                    : fp(stock.ltp)
                  : fp(stock.ltp)}
              </div>
              {dm && (
                <div className={dm.cls} style={{ fontSize: 'var(--text-xs)', fontWeight: 600 }}>
                  {dm.text} today
                </div>
              )}
            </div>
            {onOpenDetails && (
              <button
                type="button"
                className="btn"
                style={{ fontSize: 'var(--text-xs)' }}
                onClick={() => {
                  onClose();
                  onOpenDetails(stock.sym, isUs ? 'US' : 'IN');
                }}
              >
                <PanelRightOpen size={14} /> Full details
              </button>
            )}
            <button type="button" className="btn btn-ghost" onClick={onClose} aria-label="Close chart">
              <X size={18} />
            </button>
          </div>
        </div>

        <div className="chart-modal-stats num">
          <div><span className="muted">Prev close</span><strong>{fp(stock.close)}</strong></div>
          <div><span className="muted">52W High</span><strong>{fp(stock.hi52 ?? t.hi52)}</strong></div>
          <div><span className="muted">52W Low</span><strong>{fp(stock.lo52 ?? t.lo52)}</strong></div>
          <div><span className="muted">Avg buy</span><strong>{avgBuyDisplay}</strong></div>
          <div><span className="muted">S1 / R1</span><strong>{fp(mergedStock.s1)} / {fp(mergedStock.r1)}</strong></div>
          <div><span className="muted">Stop-loss</span><strong className="neg">{fp(activeSl)}</strong></div>
          <div><span className="muted">RSI (14)</span><strong>{rsiNum != null ? Math.round(rsiNum) : '-'}</strong></div>
          <div>
            <span className="muted">1Y Return</span>
            <strong className={ret1YNum == null ? '' : ret1YNum >= 0 ? 'pos' : 'neg'}>
              {ret1YNum != null ? fmtPct(ret1YNum) : '-'}
            </strong>
          </div>
        </div>

        <div className="chart-modal-body">
          {loading ? (
            <div className="empty-state" style={{ padding: 64, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
              <Loader2 size={18} className="spin" /> Loading daily chart...
            </div>
          ) : (
            <PriceChart
              stock={mergedStock}
              customSl={activeSl}
              showUsd={showUsd}
              fxRate={safeFx}
              large
              defaultRange={chartPrefs.chartRange || '1Y'}
              defaultType={chartPrefs.chartType}
              defaultSma={chartPrefs.showSma50 ?? true}
              defaultBb={chartPrefs.showBollinger ?? false}
              defaultFib={chartPrefs.showFibonacci ?? true}
              defaultLevels={chartPrefs.showSrLevels ?? true}
              onChangeChartType={onChangeChartType}
            />
          )}
        </div>
      </div>
    </div>
  );
}
