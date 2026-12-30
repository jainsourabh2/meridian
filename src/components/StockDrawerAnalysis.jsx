import React, { useMemo } from 'react';
import { GitCompareArrows } from 'lucide-react';
import InfoTip from './InfoTip';
import CompanyHoverCard from './CompanyHoverCard';
import IndicatorCustomizer from './IndicatorCustomizer';
import {
  FUNDAMENTAL_IDS,
  FUNDAMENTAL_INDICATORS,
  TECHNICAL_IDS,
  TECHNICAL_INDICATORS,
  applyIndicatorPreset,
  deriveFundamentals,
  getVisibleIndicators,
} from '../utils/indicatorCatalog';
import { formatStoredFund } from '../utils/indicatorFundamentals';
import { fmtPct, fmtPrice, fmtUsd, isUsHolding, signalClass } from '../utils/format';
import { optNum } from '../utils/safePrimitives';

export default function StockDrawerAnalysis({
  stock,
  hasTech,
  detectedPatterns,
  selectedPatternName,
  setSelectedPatternName,
  fp,
  f,
  sectorPeers,
  relatedSectorName,
  includeRelatedPeers,
  setIncludeRelatedPeers,
  usCurrency,
  safeFx,
  hiddenIndicators = [],
  onUpdateHiddenIndicators,
  onSelectStock,
  onOpenSector,
  onCompareSyms,
}) {
  const showUsd = isUsHolding(stock) && usCurrency === 'USD';
  const visibleTech = useMemo(
    () => getVisibleIndicators('technical', hiddenIndicators),
    [hiddenIndicators]
  );
  const visibleFund = useMemo(
    () => getVisibleIndicators('fundamental', hiddenIndicators),
    [hiddenIndicators]
  );
  const derivedFund = useMemo(
    () => deriveFundamentals(stock, { usCurrency, fxRate: safeFx }),
    [stock, usCurrency, safeFx]
  );
  const techCtx = { showUsd, safeFx };
  const fundCtx = { derived: derivedFund, usCurrency, fxRate: safeFx };
  return (
    <>
      {hasTech && detectedPatterns.length > 0 && (
        <section className="drawer-section" style={{ marginTop: 10 }}>
          <h3 style={{ marginBottom: 8 }}>
            Detected chart patterns{' '}
            <span className="muted" style={{ fontWeight: 400, fontSize: '0.7rem' }}>(click to highlight on chart)</span>
          </h3>
          <div className="pat-list">
            {detectedPatterns.map((p, idx) => {
              const bCls = p.bias === 'Bullish' ? 'pat-bull' : p.bias === 'Bearish' ? 'pat-bear' : 'pat-neut';
              const isActivePat = (selectedPatternName || detectedPatterns[0]?.name) === p.name && (idx === 0 || selectedPatternName === p.name);
              return (
                <div
                  key={p.name}
                  role="button"
                  tabIndex={0}
                  aria-pressed={isActivePat}
                  className={`pat-drawer-item clickable ${isActivePat ? 'active' : ''}`}
                  onClick={() => setSelectedPatternName(p.name)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setSelectedPatternName(p.name);
                    }
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <span className={`pat-pill ${bCls}`}>{p.name}</span>
                      <span className="pat-status">{p.status}</span>
                      <span className="muted num" style={{ fontSize: '0.68rem' }}>{p.window}</span>
                    </div>
                    <span className="num" style={{ fontSize: '0.72rem', fontWeight: 600 }}>
                      {p.confidence}% match
                      {p.keyLevel != null && (
                        <span className="muted" style={{ fontWeight: 400 }}> · {p.keyLabel} {fp(p.keyLevel)}</span>
                      )}
                    </span>
                  </div>
                  <div className="muted" style={{ fontSize: '0.72rem', marginTop: 3, lineHeight: 1.4 }}>
                    {p.desc}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {hasTech && (
        <section className="drawer-section">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
            <h3 style={{ margin: 0 }}>
              Technical indicators ({visibleTech.length}/{TECHNICAL_INDICATORS.length})
            </h3>
            {onUpdateHiddenIndicators && (
              <IndicatorCustomizer
                kind="technical"
                hiddenIndicators={hiddenIndicators}
                onChange={onUpdateHiddenIndicators}
                compact
                label="Customize"
              />
            )}
          </div>
          {visibleTech.length === 0 ? (
            <div className="muted" style={{ fontSize: 'var(--text-xs)' }}>
              All technical indicators are hidden.{' '}
              {onUpdateHiddenIndicators && (
                <button
                  type="button"
                  className="auth-link-btn"
                  style={{ fontSize: 'var(--text-xs)' }}
                  onClick={() => onUpdateHiddenIndicators(applyIndicatorPreset(hiddenIndicators, 'technical', TECHNICAL_IDS))}
                >
                  Show all
                </button>
              )}
            </div>
          ) : (
            <div className="kv-grid">
              {visibleTech.map((ind) => {
                const cls = ind.tone ? ind.tone(stock, techCtx) : '';
                const sub = ind.subText ? ind.subText(stock, techCtx) : '';
                return (
                  <div key={ind.id} className="kv-item">
                    <div className="kv-label">
                      <InfoTip id={ind.tipId}>{ind.label}</InfoTip>
                    </div>
                    <div className={`kv-val num ${cls}`} style={{ fontSize: 'var(--text-xs)' }}>
                      {ind.format(stock, techCtx)}
                      {sub ? <span className="muted" style={{ fontWeight: 400, marginLeft: 4 }}>({sub})</span> : null}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      <section className="drawer-section">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
          <h3 style={{ margin: 0 }}>
            Fundamental overview ({visibleFund.length}/{FUNDAMENTAL_INDICATORS.length})
          </h3>
          {onUpdateHiddenIndicators && (
            <IndicatorCustomizer
              kind="fundamental"
              hiddenIndicators={hiddenIndicators}
              onChange={onUpdateHiddenIndicators}
              compact
              label="Customize"
            />
          )}
        </div>
        {visibleFund.length === 0 ? (
          <div className="muted" style={{ fontSize: 'var(--text-xs)', marginBottom: 10 }}>
            All fundamental indicators are hidden.{' '}
            {onUpdateHiddenIndicators && (
              <button
                type="button"
                className="auth-link-btn"
                style={{ fontSize: 'var(--text-xs)' }}
                onClick={() => onUpdateHiddenIndicators(applyIndicatorPreset(hiddenIndicators, 'fundamental', FUNDAMENTAL_IDS))}
              >
                Show all
              </button>
            )}
          </div>
        ) : (
          <div className="fund-metrics num" style={{ marginBottom: 10 }}>
            {visibleFund.map((ind) => {
              const cls = ind.tone ? ind.tone(stock, fundCtx) : '';
              return (
                <div key={ind.id}>
                  <InfoTip id={ind.tipId} className="muted">{ind.shortLabel}</InfoTip>
                  <strong className={cls}>{ind.format(stock, fundCtx)}</strong>
                </div>
              );
            })}
          </div>
        )}
        <p>{f.summary}</p>
        <div className="bull-bear">
          <div className="bb-box">
            <strong>Key strength</strong>
            {f.bull}
          </div>
          <div className="bb-box bear">
            <strong>Key risk</strong>
            {f.bear}
          </div>
        </div>
      </section>

      {stock.sector && (sectorPeers.length > 1 || relatedSectorName) && (
        <section className="drawer-section">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
            <h3 style={{ margin: 0 }}>
              Sector peers · {stock.sector} ({sectorPeers.length})
            </h3>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              {relatedSectorName && (
                <label className="check-label" style={{ fontSize: '0.7rem' }}>
                  <input
                    type="checkbox"
                    checked={includeRelatedPeers}
                    onChange={(e) => setIncludeRelatedPeers(e.target.checked)}
                  />
                  <span>+ {relatedSectorName}</span>
                </label>
              )}
              {sectorPeers.length >= 2 && onCompareSyms && (
                <button
                  type="button"
                  className="btn"
                  style={{ padding: '3px 8px', fontSize: '0.7rem' }}
                  onClick={() => {
                    const keyFor = (p) => {
                      const us = isUsHolding(p);
                      const sym = String(p?.sym || '').trim().toUpperCase();
                      return `${us ? 'US' : 'IN'}:${us ? sym.replace(/\.US$/i, '') : sym}`;
                    };
                    const curKey = keyFor(stock);
                    const others = sectorPeers
                      .filter((p) => keyFor(p) !== curKey)
                      .slice(0, 4)
                      .map(keyFor);
                    onCompareSyms([curKey, ...others]);
                  }}
                >
                  <GitCompareArrows size={12} /> Compare
                </button>
              )}
              {onOpenSector && (
                <button
                  type="button"
                  className="auth-link-btn"
                  style={{ fontSize: '0.72rem' }}
                  onClick={() => onOpenSector(stock.sector)}
                >
                  Full view →
                </button>
              )}
            </div>
          </div>
          <div className="table-wrap" style={{ maxHeight: 240, overflowY: 'auto' }}>
            <table>
              <thead>
                <tr>
                  <th>Stock</th>
                  <th className="r">LTP</th>
                  <th className="r">Score</th>
                  <th className="r">P/E</th>
                  <th className="r">ROE</th>
                  <th className="r">RSI</th>
                  <th className="r">1Y</th>
                </tr>
              </thead>
              <tbody>
                {sectorPeers.map((p) => {
                  const pUs = isUsHolding(p);
                  const curUs = isUsHolding(stock);
                  const pKey = `${pUs ? 'US' : 'IN'}:${p.sym}`;
                  const isCur = p.sym === stock.sym && pUs === curUs;
                  const pLtpN = optNum(p.ltp);
                  const pLtpUsdN = optNum(p.ltpUsd);
                  const pRsiN = optNum(p.tech?.rsi);
                  const pRet1YN = optNum(p.tech?.ret1Y);
                  const pLtp = pLtpN == null
                    ? '-'
                    : pUs && usCurrency === 'USD'
                    ? fmtUsd(pLtpUsdN != null && pLtpUsdN > 0 ? pLtpUsdN : pLtpN / safeFx)
                    : fmtPrice(pLtpN);
                  return (
                    <tr
                      key={pKey}
                      className={`${isCur ? 'peer-current-row' : 'clickable'}`}
                      onClick={() => !isCur && onSelectStock && onSelectStock(p.sym, pUs ? 'US' : 'IN')}
                    >
                      <td>
                        <div className="sym-row-inline">
                          <CompanyHoverCard stock={p}>
                            {isCur || !onSelectStock ? (
                              <strong>{p.sym}</strong>
                            ) : (
                              <button
                                type="button"
                                className="sym-link-btn"
                                onClick={(e) => { e.stopPropagation(); onSelectStock(p.sym, pUs ? 'US' : 'IN'); }}
                              >
                                {p.sym}
                              </button>
                            )}
                          </CompanyHoverCard>
                          {isCur && <span className="muted" style={{ fontSize: '0.64rem' }}>Current</span>}
                          {p.sector !== stock.sector && <span className="muted" style={{ fontSize: '0.62rem' }}>Rel</span>}
                        </div>
                      </td>
                      <td className="r num">{pLtp}</td>
                      <td className="r num">
                        {p.score != null ? (
                          <span className={`sig-pill ${signalClass(p.signal)}`} style={{ fontSize: '0.64rem', padding: '1px 5px' }}>
                            {p.score}
                          </span>
                        ) : '-'}
                      </td>
                      <td className="r num">{formatStoredFund('pe', p)}</td>
                      <td className="r num">{formatStoredFund('roe', p)}</td>
                      <td className="r num">{pRsiN != null ? Math.round(pRsiN) : '-'}</td>
                      <td className="r num">
                        {pRet1YN != null ? (
                          <span className={pRet1YN >= 0 ? 'pos' : 'neg'}>{fmtPct(pRet1YN)}</span>
                        ) : '-'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
}
