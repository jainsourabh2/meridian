import React from 'react';
import InfoTip from './InfoTip';
import BrokerIcons from './BrokerIcons';
import CompanyHoverCard from './CompanyHoverCard';
import { patBiasClass } from './TechnicalPatternsView';
import { TECHNICAL_IDS, applyIndicatorPreset } from '../utils/indicatorCatalog';
import { dayMoveInfo, fmtPrice, fmtUsd, isUsHolding as isUs, resolveUsdPrice, signalClass } from '../utils/format';
import { lookupPatternsForStock } from '../utils/planningMath';

export default function TechnicalsCardsView({
  filtered,
  patternsMap,
  visibleIndicators,
  hiddenIndicators,
  onUpdateHiddenIndicators,
  usCurrency,
  safeFx,
  resolveSl,
  fmtVal,
  onSelectStock,
}) {
  return (
    <div className="fund-grid">
      {filtered.map((h) => {
        const t = h.tech || {};
        const sl = resolveSl(h.sym, t.sl);
        const mkt = isUs(h) ? 'US' : 'IN';
        const showUsd = mkt === 'US' && usCurrency === 'USD';
        const fp = (v) => fmtVal(showUsd, v);
        const dm = dayMoveInfo(h, showUsd, safeFx);
        const ctx = { showUsd, safeFx };

        return (
          <article
            key={`${mkt}:${h.sym}`}
            className="fund-card"
            onClick={() => onSelectStock(h.sym, mkt)}
          >
            <div className="fund-card-head">
              <div>
                <div className="fund-card-title">
                  <BrokerIcons brokers={h.brokers} size={17} />
                  <CompanyHoverCard stock={h}>
                    <button
                      type="button"
                      className="sym-link-btn"
                      onClick={(e) => { e.stopPropagation(); onSelectStock(h.sym, mkt); }}
                    >
                      {h.sym}
                    </button>
                  </CompanyHoverCard>
                  <span className={`sig-pill ${signalClass(h.signal)}`}>{h.signal}</span>
                  <span className="num muted" style={{ fontSize: 'var(--text-xs)' }}>
                    Tech {h.techScore}/{h.techMax ?? 40}
                  </span>
                </div>
                <div className="muted" style={{ fontSize: 'var(--text-xs)', marginTop: 2 }}>
                  {t.trend} · SuperTrend{' '}
                  <span className={t.stDir === 'Bullish' ? 'pos' : t.stDir === 'Bearish' ? 'neg' : 'muted'}>
                    {t.stDir || 'N/A'}
                  </span>
                  {t.cross && t.cross !== 'N/A' ? ` · ${t.cross} Cross` : ''}
                </div>
                {(() => {
                  const pats = lookupPatternsForStock(patternsMap, h);
                  return pats.length > 0 ? (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 4 }}>
                      {pats.map((p) => (
                        <span
                          key={p.name}
                          className={`pat-pill ${patBiasClass(p.bias)}`}
                          title={`${p.status} · ${p.confidence}% · ${p.desc}`}
                        >
                          {p.name}
                        </span>
                      ))}
                    </div>
                  ) : null;
                })()}
              </div>
              <div className="r num" style={{ textAlign: 'right' }}>
                <div>
                  <strong>{showUsd ? fmtUsd(resolveUsdPrice(h.ltpUsd, h.ltp, safeFx)) : fmtPrice(h.ltp)}</strong>
                  {dm && (
                    <span className={dm.cls} style={{ fontSize: 'var(--text-xs)', marginLeft: 6, whiteSpace: 'nowrap' }}>
                      {dm.text}
                    </span>
                  )}
                </div>
                <div className="muted" style={{ fontSize: 'var(--text-xs)' }}>
                  SL {sl ? fp(sl) : '-'} · S1 {t.s1 ? fp(t.s1) : '-'} · R1 {t.r1 ? fp(t.r1) : '-'}
                </div>
              </div>
            </div>

            {visibleIndicators.length > 0 ? (
              <div className="tech-metrics num">
                {visibleIndicators.map((ind) => {
                  const cls = ind.tone ? ind.tone(h, ctx) : '';
                  const sub = ind.subText ? ind.subText(h, ctx) : '';
                  return (
                    <div key={ind.id}>
                      <InfoTip id={ind.tipId} className="muted">{ind.shortLabel}</InfoTip>
                      <strong className={cls} title={sub || undefined}>
                        {ind.format(h, ctx)}
                        {sub ? (
                          <span className="muted" style={{ fontWeight: 400, fontSize: '0.64rem', marginLeft: 3 }}>
                            {sub}
                          </span>
                        ) : null}
                      </strong>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="muted" style={{ fontSize: 'var(--text-xs)', padding: '6px 0' }}>
                All technical indicators are hidden.{' '}
                {onUpdateHiddenIndicators && (
                  <button
                    type="button"
                    className="auth-link-btn"
                    style={{ fontSize: 'var(--text-xs)' }}
                    onClick={(e) => {
                      e.stopPropagation();
                      onUpdateHiddenIndicators(applyIndicatorPreset(hiddenIndicators, 'technical', TECHNICAL_IDS));
                    }}
                  >
                    Show all
                  </button>
                )}
              </div>
            )}
          </article>
        );
      })}
    </div>
  );
}
