import React from 'react';
import { LineChart } from 'lucide-react';
import BrokerIcons from './BrokerIcons';
import CompanyHoverCard from './CompanyHoverCard';
import { dayMoveInfo, fmtPrice, fmtUsd, isUsHolding as isUs, resolveUsdPrice, signalClass } from '../utils/format';
import { lookupPatternsEntry } from '../utils/planningMath';

export function patBiasClass(bias) {
  if (bias === 'Bullish') return 'pat-bull';
  if (bias === 'Bearish') return 'pat-bear';
  return 'pat-neut';
}

function PatternSparkline({ spark, keyLevel, bias }) {
  const clean = Array.isArray(spark) ? spark.filter(Number.isFinite) : [];
  if (clean.length < 3) return null;
  const W = 132;
  const H = 38;
  const pad = 3;
  let min = Math.min(...clean);
  let max = Math.max(...clean);
  if (keyLevel != null && Number.isFinite(keyLevel) && keyLevel >= min * 0.9 && keyLevel <= max * 1.1) {
    min = Math.min(min, keyLevel);
    max = Math.max(max, keyLevel);
  }
  const span = max - min || 1;
  const xOf = (i) => pad + (i / (clean.length - 1)) * (W - pad * 2);
  const yOf = (v) => pad + ((max - v) / span) * (H - pad * 2);
  const d = clean.map((v, i) => `${i === 0 ? 'M' : 'L'}${xOf(i).toFixed(1)},${yOf(v).toFixed(1)}`).join(' ');
  const stroke = bias === 'Bullish' ? '#0d9488' : bias === 'Bearish' ? '#dc2626' : '#64748b';
  const showKey = keyLevel != null && Number.isFinite(keyLevel) && keyLevel >= min && keyLevel <= max;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="pat-spark" aria-hidden="true">
      {showKey && (
        <line x1={pad} x2={W - pad} y1={yOf(keyLevel)} y2={yOf(keyLevel)} stroke={stroke} strokeWidth="0.9" strokeDasharray="2.5 2.5" opacity="0.6" />
      )}
      <path d={d} fill="none" stroke={stroke} strokeWidth="1.6" strokeLinejoin="round" />
    </svg>
  );
}

export default function TechnicalPatternsView({
  filtered,
  patternsMap,
  patternCounts,
  patternFilter,
  setPatternFilter,
  usCurrency,
  safeFx,
  fmtVal,
  onSelectStock,
  onOpenChart,
}) {
  const getPatsEntry = (h) => lookupPatternsEntry(patternsMap, h);
  const patHoldings = filtered.filter((h) => (getPatsEntry(h)?.patterns || []).length > 0);
  return (
    <>
      <div className="sec-pills" style={{ paddingTop: 12 }}>
        <button
          type="button"
          className={`sec-pill ${patternFilter === 'ALL' || patternFilter === 'ANY' ? 'active' : ''}`}
          aria-pressed={patternFilter === 'ALL' || patternFilter === 'ANY'}
          onClick={() => setPatternFilter('ANY')}
        >
          <span>All detected</span>
          <span className="sec-pill-cnt num">{patternCounts.totalWith}</span>
        </button>
        {patternCounts.list.map(([name, cnt]) => (
          <button
            key={name}
            type="button"
            className={`sec-pill ${patternFilter === name ? 'active' : ''}`}
            aria-pressed={patternFilter === name}
            onClick={() => setPatternFilter(patternFilter === name ? 'ANY' : name)}
          >
            <span>{name}</span>
            <span className="sec-pill-cnt num">{cnt}</span>
          </button>
        ))}
      </div>
      {!patHoldings.length ? (
        <div className="empty-state">No detected chart patterns match your current filters.</div>
      ) : (
        <div className="pat-grid">
          {patHoldings.map((h) => {
            const entry = getPatsEntry(h);
            const pats = entry.patterns;
            const top = patternFilter !== 'ALL' && patternFilter !== 'ANY'
              ? (pats.find((p) => p.name === patternFilter) || pats[0])
              : pats[0];
            const mkt = isUs(h) ? 'US' : 'IN';
            const showUsd = mkt === 'US' && usCurrency === 'USD';
            const fp = (v) => fmtVal(showUsd, v);
            const dm = dayMoveInfo(h, showUsd, safeFx);
            return (
              <article
                key={`${mkt}:${h.sym}`}
                className="pat-card"
                onClick={() => onSelectStock(h.sym, mkt)}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
                  <div>
                    <div className="sym-row-inline">
                      <BrokerIcons brokers={h.brokers} size={16} />
                      <CompanyHoverCard stock={h}>
                        <button
                          type="button"
                          className="sym-link-btn"
                          onClick={(e) => { e.stopPropagation(); onSelectStock(h.sym, mkt); }}
                        >
                          {h.sym}
                        </button>
                      </CompanyHoverCard>
                      <span className={`mkt-tag ${isUs(h) ? 'mkt-tag-us' : 'mkt-tag-in'}`}>{h.exch}</span>
                      <span className={`sig-pill ${signalClass(h.signal)}`} style={{ fontSize: '0.64rem', padding: '1px 6px' }}>{h.signal}</span>
                    </div>
                    <div className="num" style={{ fontSize: '0.78rem', marginTop: 3 }}>
                      <strong>{showUsd ? fmtUsd(resolveUsdPrice(h.ltpUsd, h.ltp, safeFx)) : fmtPrice(h.ltp)}</strong>
                      {dm && <span className={dm.cls} style={{ fontSize: '0.7rem', marginLeft: 6 }}>{dm.pctText}</span>}
                      <span className="muted" style={{ fontSize: '0.68rem', marginLeft: 6 }}>{h.sector}</span>
                    </div>
                  </div>
                  <PatternSparkline spark={entry.spark} keyLevel={top.keyLevel} bias={top.bias} />
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginTop: 8 }}>
                  {pats.map((p) => (
                    <span key={p.name} className={`pat-pill ${patBiasClass(p.bias)}`}>
                      {p.name} · {p.confidence}%
                    </span>
                  ))}
                </div>

                <div className="muted" style={{ fontSize: '0.72rem', marginTop: 6, lineHeight: 1.4 }}>
                  {top.desc}
                </div>

                <div className="pat-card-foot num">
                  <span>
                    <span className="pat-status">{top.status}</span>
                    <span className="muted" style={{ marginLeft: 6 }}>{top.window}</span>
                    {top.keyLevel != null && (
                      <span className="muted" style={{ marginLeft: 6 }}>· {top.keyLabel} <strong>{fp(top.keyLevel)}</strong></span>
                    )}
                  </span>
                  {onOpenChart && (
                    <button
                      type="button"
                      className="btn btn-ghost"
                      style={{ padding: '2px 6px', fontSize: '0.7rem' }}
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenChart(h.sym, mkt);
                      }}
                    >
                      <LineChart size={13} /> Chart
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </>
  );
}
