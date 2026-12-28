import React, { useEffect, useState } from 'react';
import '../styles/features-global-cues.css';
import { ArrowRight, Clock, Globe } from 'lucide-react';
import { apiGet } from '../utils/api';
import { optNum } from '../utils/safePrimitives';
import { prefetchTab } from '../utils/tabPreloader';
import { fmtSignedPct } from './GlobalCuesVisuals';

const KEY_STRIP_SYMS = [
  ['ES=F', 'S&P Fut'],
  ['NQ=F', 'Nasdaq Fut'],
  ['^N225', 'Nikkei'],
  ['INDY', 'India ETF'],
  ['BZ=F', 'Brent'],
  ['INR=X', 'USD/INR'],
  ['^VIX', 'VIX'],
];

export default function GlobalCuesStrip({ initialData = null, onGoTab }) {
  const [data, setData] = useState(() => (initialData?.ok && initialData.verdict ? initialData : null));

  useEffect(() => {
    if (initialData?.ok && initialData.verdict) {
      setData(initialData);
      return undefined;
    }
    let alive = true;
    apiGet('/api/market/global-cues').then((r) => {
      if (alive && r?.ok && r.verdict) setData(r);
    }).catch(() => {});
    return () => { alive = false; };
  }, [initialData]);

  if (!data) return null;

  const { verdict, compositeScore, confidence, niftyProjection, schedule, instruments = [] } = data;
  const safeScore = optNum(compositeScore) ?? 0;
  const bySym = new Map(instruments.map((it) => [it.sym, it]));
  const gapPct = optNum(niftyProjection?.estGapPct);
  const gapPts = optNum(niftyProjection?.estGapPts);

  return (
    <section className="gc-strip" aria-label="Global markets pre-open impact for India">
      <div className="gc-strip-top">
        <div className="gc-strip-left">
          <span className="gc-strip-title">
            <Globe size={15} /> India Opening Cue
          </span>
          <span className={`gc-verdict-pill ${verdict.tone}`}>
            {verdict.label}
          </span>
          <span className={`num ${safeScore >= 0 ? 'pos' : 'neg'}`} style={{ fontSize: 'var(--text-xs)', fontWeight: 700 }}>
            Score {safeScore >= 0 ? '+' : ''}{safeScore}/100
          </span>
          {gapPct != null && (
            <span className="muted num" style={{ fontSize: 'var(--text-xs)' }}>
              Est. Nifty {fmtSignedPct(gapPct, 2, '%')}
              {gapPts != null ? ` (~${gapPts >= 0 ? '+' : ''}${gapPts} pts)` : ''} · {confidence} conf.
            </span>
          )}
        </div>

        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span className="muted" style={{ fontSize: '0.7rem', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <Clock size={12} /> Auto-updates 08:15 IST (1h pre-open) · Next in {schedule?.nextUpdateIn || '-'}
          </span>
          {onGoTab && (
            <button
              type="button"
              className="btn"
              style={{ fontSize: 'var(--text-xs)', padding: '4px 10px' }}
              onMouseEnter={() => prefetchTab('globalcues')}
              onClick={() => onGoTab('globalcues')}
            >
              Global Cues <ArrowRight size={12} />
            </button>
          )}
        </div>
      </div>

      <div className="gc-strip-cues">
        {KEY_STRIP_SYMS.map(([sym, label]) => {
          const it = bySym.get(sym);
          if (!it || !it.available) return null;
          const chg = optNum(it.changePct);
          return (
            <span
              key={sym}
              className="gc-cue-chip num"
              title={`${it.name}: ${fmtSignedPct(chg)} · India impact: ${it.indiaImpact} (${it.note})`}
            >
              <span className={`gc-cue-dot ${it.impactTone}`} />
              <strong>{label}</strong>
              <span className={chg == null ? 'muted' : chg >= 0 ? 'pos' : 'neg'}>{fmtSignedPct(chg)}</span>
            </span>
          );
        })}
      </div>
    </section>
  );
}
