import React from 'react';
import InfoTip from './InfoTip';
import BrokerIcons from './BrokerIcons';
import CompanyHoverCard from './CompanyHoverCard';
import { FUNDAMENTAL_IDS, applyIndicatorPreset, deriveFundamentals } from '../utils/indicatorCatalog';
import { caTypeBadgeClass, dayMoveInfo, fmtInr, fmtPct, fmtPrice, fmtShortDate, fmtUsd, isUsHolding as isUs, resolveUsPositionUsd, resolveUsdPrice, signalClass } from '../utils/format';
import { clamp, finiteOr } from '../utils/safePrimitives';

function earningsBadgeLabel(ca) {
  const title = typeof ca?.title === 'string' ? ca.title : '';
  const m = title.match(/\b(Q[1-4](?:\s*FY\d{2,4})?)\b/i);
  return m ? m[1].toUpperCase() : 'Earnings';
}

function FundamentalsCard({
  holding: h,
  derived: derivedProp,
  userState,
  usCurrency,
  safeFx,
  nextCa,
  visibleIndicators,
  hiddenIndicators,
  onUpdateHiddenIndicators,
  onSelectStock,
}) {
  const f = h.fundamentals || {};
  const t = h.tech || {};
  const rawCustomSl = userState.customSLs && Object.hasOwn(userState.customSLs, h.sym) ? userState.customSLs[h.sym] : null;
  const customSlNum = rawCustomSl != null && rawCustomSl !== '' && typeof rawCustomSl !== 'boolean' ? Number(rawCustomSl) : NaN;
  const slVal = Number.isFinite(customSlNum) && customSlNum > 0 ? customSlNum : t.sl;
  const showUsd = isUs(h) && usCurrency === 'USD';
  const usPos = showUsd ? resolveUsPositionUsd(h, safeFx) : null;
  const fp = (v) => (v == null || v === '' || typeof v === 'boolean' || !Number.isFinite(Number(v)) ? '-' : (showUsd ? fmtUsd(Number(v) / safeFx) : fmtPrice(Number(v))));
  const dm = dayMoveInfo(h, showUsd, safeFx);
  const derived = derivedProp || deriveFundamentals(h, { usCurrency, fxRate: safeFx });
  const ctx = { derived, usCurrency, fxRate: safeFx };

  const mkt = isUs(h) ? 'US' : 'IN';
  return (
    <article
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
            <span className="num" style={{ fontSize: 'var(--text-xs)', fontWeight: 600, color: 'var(--ink-secondary)' }}>
              {h.score}/100
            </span>
            {nextCa && (
              <span className={caTypeBadgeClass(nextCa.type)} title={`${nextCa.title}: ${nextCa.detail} (${fmtShortDate(nextCa.keyDate)})`}>
                {nextCa.type === 'DIVIDEND' ? 'Div' : nextCa.type === 'EARNINGS' ? earningsBadgeLabel(nextCa) : 'Event'} · {fmtShortDate(nextCa.keyDate).replace(/ \d{4}$/, '')}
              </span>
            )}
          </div>
          <div className="muted" style={{ fontSize: 'var(--text-xs)', marginTop: 2 }}>
            <CompanyHoverCard stock={h}>{h.name}</CompanyHoverCard> · {f.mcap} · {h.sector}
          </div>
        </div>
        <div className="r num" style={{ textAlign: 'right' }}>
          <div className={(showUsd ? usPos.pnlUsd : h.pnl) >= 0 ? 'pos' : 'neg'} style={{ fontWeight: 600 }}>
            <span className="privacy-sensitive">{showUsd ? fmtUsd(usPos.pnlUsd, true) : fmtInr(h.pnl, true)}</span> ({fmtPct(showUsd ? usPos.pnlPctUsd : h.pnlPct)})
          </div>
          <div className="muted" style={{ fontSize: 'var(--text-xs)' }}>
            LTP {showUsd ? fmtUsd(resolveUsdPrice(h.ltpUsd, h.ltp, safeFx)) : fmtPrice(h.ltp)}
            {dm ? (
              <span className={dm.cls} style={{ marginLeft: 5, whiteSpace: 'nowrap' }}>
                {dm.text}
              </span>
            ) : null}
            {' '}· SL {slVal ? fp(slVal) : '-'}
          </div>
        </div>
      </div>

      <div>
        <div className="score-bar-track" aria-hidden="true">
          <div className="score-bar-f" style={{ width: `${clamp(finiteOr(h.fundScore, 0), 0, 100)}%` }} />
          <div className="score-bar-t" style={{ width: `${clamp(finiteOr(h.techScore, 0), 0, 100)}%` }} />
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 'var(--text-xs)', color: 'var(--ink-muted)', marginTop: 3 }}>
          <span className="num">
            <InfoTip id="score">Fundamental {h.fundScore}/{h.fundMax ?? 60} · Technical {h.techScore}/{h.techMax ?? 40}</InfoTip>
          </span>
          <span>
            <InfoTip id="trend">{t.trend}</InfoTip>
            {t.rsi != null ? (
              <> · <InfoTip id="rsi">RSI {Math.round(t.rsi)}</InfoTip></>
            ) : ''}
          </span>
        </div>
      </div>

      {visibleIndicators.length > 0 ? (
        <div className="fund-metrics num">
          {visibleIndicators.map((ind) => {
            const cls = ind.tone ? ind.tone(h, ctx) : '';
            return (
              <div key={ind.id}>
                <InfoTip id={ind.tipId} className="muted">{ind.shortLabel}</InfoTip>
                <strong className={cls}>{ind.format(h, ctx)}</strong>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="muted" style={{ fontSize: 'var(--text-xs)', padding: '6px 0' }}>
          All fundamental indicators are hidden.{' '}
          {onUpdateHiddenIndicators && (
            <button
              type="button"
              className="auth-link-btn"
              style={{ fontSize: 'var(--text-xs)' }}
              onClick={(e) => {
                e.stopPropagation();
                onUpdateHiddenIndicators(applyIndicatorPreset(hiddenIndicators, 'fundamental', FUNDAMENTAL_IDS));
              }}
            >
              Show all
            </button>
          )}
        </div>
      )}

      <div className="ret-strip num">
        {[
          ['1M', t.ret1M],
          ['3M', t.ret3M],
          ['6M', t.ret6M],
          ['1Y', t.ret1Y],
        ].map(([lbl, val]) => (
          <div key={lbl} className="ret-chip">
            <InfoTip id="ret" className="muted">{lbl}</InfoTip>
            <strong className={val == null ? '' : val >= 0 ? 'pos' : 'neg'}>
              {val != null ? fmtPct(val) : '-'}
            </strong>
          </div>
        ))}
      </div>

      <p className="fund-summary">{h.signalReason} {f.summary}</p>
    </article>
  );
}

export default React.memo(FundamentalsCard);
