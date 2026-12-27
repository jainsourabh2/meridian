import React from 'react';
import { fmtPct } from '../utils/format';
import { optNum } from '../utils/safePrimitives';

const INDEX_META = {
  NIFTY50: { short: 'Nifty 50', desc: 'Top 50 NSE large-cap leaders' },
  NIFTY100: { short: 'Nifty 100', desc: 'Large-cap universe (Nifty 50 + Next 50)' },
  NIFTY500: { short: 'Nifty 500', desc: 'Broad market (~94% NSE free-float mcap)' },
};

export default function NiftyBenchmarkStrip({ benchmarks = [], activeIndex, onSelectIndex }) {
  const byCode = new Map(benchmarks.map((b) => [b.code, b]));
  const cards = ['NIFTY50', 'NIFTY100', 'NIFTY500'].map((code) => ({
    code,
    meta: INDEX_META[code],
    b: byCode.get(code) || null,
  }));

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(220px, 100%), 1fr))', gap: 10 }}>
      {cards.map(({ code, meta, b }) => {
        const active = activeIndex === code;
        const lastVal = optNum(b?.lastValue) ?? 0;
        const pct = optNum(b?.pctChange) ?? 0;
        const pts = optNum(b?.pointsChange) ?? 0;
        const pe = optNum(b?.pe);
        const pb = optNum(b?.pb);
        const divY = optNum(b?.divYield);
        const pos = pct >= 0;
        return (
          <button
            key={code}
            type="button"
            aria-pressed={active}
            onClick={() => onSelectIndex(code)}
            style={{
              textAlign: 'left',
              padding: '12px 14px',
              borderRadius: 10,
              border: active ? '2px solid var(--accent)' : '1px solid var(--border)',
              background: active ? 'var(--surface-subtle)' : 'var(--surface)',
              cursor: 'pointer',
              font: 'inherit',
              color: 'var(--ink)',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'stretch',
              gap: 6,
            }}
          >
            <span style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <strong style={{ fontSize: 'var(--text-sm)', color: 'var(--ink)' }}>{meta.short}</strong>
              <span className="mkt-tag mkt-tag-in num">{b?.constituentCount || (code === 'NIFTY50' ? 50 : code === 'NIFTY100' ? 100 : 500)} stocks</span>
            </span>
            <span style={{ display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }} className="num">
              <strong style={{ fontSize: '1.15rem', color: 'var(--ink)' }}>
                {lastVal > 0 ? lastVal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '-'}
              </strong>
              {lastVal > 0 && (
                <span className={pos ? 'pos' : 'neg'} style={{ fontSize: 'var(--text-xs)', fontWeight: 600 }}>
                  {pts >= 0 ? '+' : ''}{pts.toFixed(2)} ({fmtPct(pct, true, 2)})
                </span>
              )}
            </span>
            <span className="muted num" style={{ fontSize: '0.7rem', display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <span>P/E <strong>{pe != null ? `${pe.toFixed(1)}x` : '-'}</strong></span>
              <span>P/B <strong>{pb != null ? `${pb.toFixed(2)}x` : '-'}</strong></span>
              <span>Yield <strong>{divY != null ? `${divY.toFixed(2)}%` : '-'}</strong></span>
            </span>
            <span className="muted btn-blk" style={{ fontSize: '0.68rem' }}>
              {meta.desc}
            </span>
          </button>
        );
      })}
    </div>
  );
}
