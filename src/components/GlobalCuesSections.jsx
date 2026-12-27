import React from 'react';
import { Layers, ShieldCheck, TrendingDown, TrendingUp } from 'lucide-react';
import { optNum } from '../utils/safePrimitives';
import { MiniSparkline, ScoreBar, fmtInstrumentPrice, fmtSignedPct } from './GlobalCuesVisuals';

function DriverListCard({ title, icon: Icon, iconCls, emptyText, items, positive }) {
  return (
    <div className="gc-driver-card">
      <h3 style={{ margin: 0, fontSize: 'var(--text-sm)', display: 'flex', alignItems: 'center', gap: 6 }}>
        <Icon size={15} className={iconCls} /> {title}
      </h3>
      {items.length === 0 ? (
        <p className="muted" style={{ margin: 0, fontSize: 'var(--text-xs)' }}>{emptyText}</p>
      ) : items.map((d) => {
        const chg = optNum(d.changePct);
        const imp = optNum(d.impactScore);
        return (
          <div key={d.sym} className="gc-driver-row">
            <div>
              <strong>{d.name}</strong> <span className="muted">({d.region})</span>
              <div className="muted" style={{ fontSize: '0.68rem' }}>{d.note}</div>
            </div>
            <div style={{ textAlign: 'right', flexShrink: 0 }}>
              <div className={`num ${chg == null ? 'muted' : chg >= 0 ? 'pos' : 'neg'}`} style={{ fontWeight: 700 }}>{fmtSignedPct(chg)}</div>
              <span className={`pat-pill ${positive ? 'pat-bull' : 'pat-bear'}`} style={{ fontSize: '0.62rem' }}>
                {positive ? '+' : ''}{imp != null ? imp.toFixed(0) : '0'} cue
              </span>
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function GlobalCuesDriversGrid({ bullishDrivers, riskFactors }) {
  return (
    <div className="gc-drivers-grid">
      <DriverListCard
        title="Key Opening Tailwinds"
        icon={TrendingUp}
        iconCls="pos"
        emptyText="No strong positive global tailwinds right now."
        items={bullishDrivers}
        positive
      />
      <DriverListCard
        title="Key Opening Headwinds & Risks"
        icon={TrendingDown}
        iconCls="neg"
        emptyText="No material global macro headwinds flagged right now."
        items={riskFactors}
        positive={false}
      />
    </div>
  );
}

export function GlobalCuesPillarsGrid({ pillars }) {
  return (
    <div>
      <h3 style={{ margin: '0 0 10px', fontSize: 'var(--text-base)', display: 'flex', alignItems: 'center', gap: 7 }}>
        <Layers size={16} /> 5-Pillar Global Transmission Breakdown
      </h3>
      <div className="gc-pillars-grid">
        {pillars.map((p) => (
          <div key={p.id} className="gc-pillar-card">
            <div className="gc-pillar-head">
              <div>
                <strong style={{ fontSize: 'var(--text-sm)' }}>{p.label}</strong>
                <div className="muted" style={{ fontSize: '0.69rem' }}>Weight {Math.round(p.weight * 100)}% · Top: {p.topDriver}</div>
              </div>
              <span className={`pat-pill ${p.tone === 'pos' ? 'pat-bull' : p.tone === 'neg' ? 'pat-bear' : 'pat-neut'} num`}>
                {p.verdict} ({p.score >= 0 ? '+' : ''}{p.score})
              </span>
            </div>
            <ScoreBar score={p.score} tone={p.tone} />
            <div className="muted" style={{ fontSize: '0.7rem', lineHeight: 1.4 }}>{p.desc}</div>
            <div>
              {p.items.map((it) => {
                const chg = optNum(it.changePct);
                return (
                  <div key={it.sym} className="gc-inst-row">
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{it.name}</div>
                      <div className="muted" style={{ fontSize: '0.65rem' }}>
                        {it.sym}{it.polarity < 0 ? ' · Inverse for IN' : ''}
                      </div>
                    </div>
                    <MiniSparkline values={it.sparkline} tone={it.impactTone} />
                    <div className="num" style={{ textAlign: 'right' }}>
                      <div style={{ fontWeight: 600 }}>{fmtInstrumentPrice(it)}</div>
                      <div className={chg == null ? 'muted' : chg >= 0 ? 'pos' : 'neg'} style={{ fontSize: '0.7rem' }}>
                        {fmtSignedPct(chg)}
                      </div>
                    </div>
                    <span className={`pat-pill ${it.impactTone === 'pos' ? 'pat-bull' : it.impactTone === 'neg' ? 'pat-bear' : 'pat-neut'}`} style={{ fontSize: '0.62rem' }}>
                      {it.indiaImpact}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function GlobalCuesSectorsGrid({ sectorImpacts }) {
  return (
    <div>
      <h3 style={{ margin: '0 0 10px', fontSize: 'var(--text-base)', display: 'flex', alignItems: 'center', gap: 7 }}>
        <ShieldCheck size={16} /> Expected Indian Sector Impact at Open
      </h3>
      <div className="gc-sectors-grid">
        {sectorImpacts.map((sec) => (
          <div key={sec.id} className="gc-sector-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <strong style={{ fontSize: 'var(--text-sm)' }}>{sec.sector}</strong>
              <span className={`pat-pill ${sec.tone === 'pos' ? 'pat-bull' : sec.tone === 'neg' ? 'pat-bear' : 'pat-neut'}`}>
                {sec.bias}
              </span>
            </div>
            <ScoreBar score={sec.score} tone={sec.tone} />
            {sec.drivers.length > 0 && (
              <div className="gc-sector-drivers num">
                {sec.drivers.map((drv, idx) => <span key={`${sec.id}-${idx}`} className="gc-driver-tag">{drv}</span>)}
              </div>
            )}
            <div className="muted" style={{ fontSize: '0.71rem', lineHeight: 1.4 }}>{sec.rationale}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

function ExposureHoldingsColumn({ heading, cls, emptyText, holdings, onSelectStock }) {
  return (
    <div>
      <div className={cls} style={{ fontSize: 'var(--text-xs)', fontWeight: 700, marginBottom: 6 }}>{heading}</div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        {holdings.length === 0 ? (
          <span className="muted" style={{ fontSize: 'var(--text-xs)' }}>{emptyText}</span>
        ) : holdings.map((h) => (
          <button
            key={h.sym}
            type="button"
            className="gc-holding-chip num"
            onClick={() => onSelectStock?.(h.sym, 'IN')}
            title={`${h.name} · ${h.sector} · ${h.bias}`}
          >
            <strong>{h.sym}</strong>
            <span className="muted">{h.wt}% wt</span>
            <span className={cls}>{h.bias.replace('Mild ', '').replace('Strong ', '')}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

export function GlobalCuesPortfolioExposure({ portfolioImpact, onSelectStock }) {
  if (!portfolioImpact || !(portfolioImpact.indianHoldingsCount > 0)) return null;
  return (
    <div className="gc-driver-card">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        <div>
          <h3 style={{ margin: 0, fontSize: 'var(--text-base)' }}>
            Your Indian Portfolio Opening Exposure ({portfolioImpact.indianHoldingsCount} NSE/BSE holdings)
          </h3>
          <p className="muted" style={{ margin: '2px 0 0', fontSize: 'var(--text-xs)' }}>
            Maps today&apos;s global cues and NYSE ADR moves onto your actual Indian holdings by weight.
          </p>
        </div>
        <div className="num" style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 12px', fontSize: 'var(--text-xs)', fontWeight: 600 }}>
          <span className="pos">Tailwind: {portfolioImpact.tailwindWeightPct}%</span>
          <span className="muted">Neutral: {portfolioImpact.neutralWeightPct}%</span>
          <span className="neg">Headwind: {portfolioImpact.headwindWeightPct}%</span>
        </div>
      </div>
      <div
        className="gc-exp-bar"
        role="img"
        aria-label={`Portfolio opening exposure: ${portfolioImpact.tailwindWeightPct}% tailwind, ${portfolioImpact.neutralWeightPct}% neutral, ${portfolioImpact.headwindWeightPct}% headwind`}
      >
        {portfolioImpact.tailwindWeightPct > 0 && <div className="gc-exp-seg-pos" style={{ width: `${portfolioImpact.tailwindWeightPct}%` }} />}
        {portfolioImpact.neutralWeightPct > 0 && <div className="gc-exp-seg-neut" style={{ width: `${portfolioImpact.neutralWeightPct}%` }} />}
        {portfolioImpact.headwindWeightPct > 0 && <div className="gc-exp-seg-neg" style={{ width: `${portfolioImpact.headwindWeightPct}%` }} />}
      </div>
      <div className="gc-drivers-grid">
        <ExposureHoldingsColumn
          heading="Top Holdings with Opening Tailwind"
          cls="pos"
          emptyText="No concentrated sector tailwinds in your Indian holdings today."
          holdings={portfolioImpact.tailwindHoldings}
          onSelectStock={onSelectStock}
        />
        <ExposureHoldingsColumn
          heading="Top Holdings Facing Opening Headwind"
          cls="neg"
          emptyText="No major sector headwinds flagged across your Indian holdings."
          holdings={portfolioImpact.headwindHoldings}
          onSelectStock={onSelectStock}
        />
      </div>
    </div>
  );
}
