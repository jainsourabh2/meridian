import React, { useMemo, useState } from 'react';
import { fmtDateTime } from '../utils/format';
import { optNum } from '../utils/safePrimitives';
import { MiniSparkline, fmtInstrumentPrice, fmtSignedPct } from './GlobalCuesVisuals';

const REGION_FILTERS = [
  { id: 'ALL', label: 'All feeds' },
  { id: 'US', label: 'US & Futures' },
  { id: 'Asia', label: 'Asia Live' },
  { id: 'Offshore IN', label: 'India ADRs & ETFs' },
  { id: 'Macro', label: 'Crude, FX & Yields' },
  { id: 'Europe', label: 'Europe & VIX' },
  { id: 'India Ref', label: 'India Ref' },
];

export default function GlobalCuesTapeTable({ instruments = [], history = [] }) {
  const [regionFilter, setRegionFilter] = useState('ALL');

  const filteredTape = useMemo(() => {
    if (regionFilter === 'ALL') return instruments;
    if (regionFilter === 'Europe') return instruments.filter((it) => it.region === 'Europe' || it.region === 'Volatility');
    return instruments.filter((it) => it.region === regionFilter);
  }, [instruments, regionFilter]);

  return (
    <>
      <div>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 10 }}>
          <h3 style={{ margin: 0, fontSize: 'var(--text-base)' }}>Global Benchmarks &amp; Macro Tape</h3>
          <div className="segmented" role="tablist" aria-label="Filter global benchmarks by region">
            {REGION_FILTERS.map((rf) => (
              <button
                key={rf.id}
                type="button"
                role="tab"
                aria-selected={regionFilter === rf.id}
                className={`seg-btn ${regionFilter === rf.id ? 'active' : ''}`}
                onClick={() => setRegionFilter(rf.id)}
              >
                {rf.label}
              </button>
            ))}
          </div>
        </div>

        <div className="table-wrap" style={{ border: '1px solid var(--border)', borderRadius: 10 }}>
          <table>
            <thead>
              <tr>
                <th>Benchmark</th>
                <th>Region</th>
                <th className="r">Latest</th>
                <th className="r">1D Move</th>
                <th className="r">5D Trend</th>
                <th className="c">5D Chart</th>
                <th>India Polarity</th>
                <th>India Impact</th>
                <th>Transmission Note</th>
              </tr>
            </thead>
            <tbody>
              {filteredTape.map((it) => {
                const chg = optNum(it.changePct);
                const fiveD = optNum(it.fiveDayPct);
                return (
                <tr key={it.sym}>
                  <td>
                    <strong>{it.name}</strong>
                    <div className="muted" style={{ fontSize: '0.68rem' }}>{it.sym}</div>
                  </td>
                  <td><span className="gc-driver-tag">{it.region}</span></td>
                  <td className="r num"><strong>{fmtInstrumentPrice(it)}</strong></td>
                  <td className={`r num ${chg == null ? 'muted' : chg >= 0 ? 'pos' : 'neg'}`}>
                    <strong>{fmtSignedPct(chg)}</strong>
                  </td>
                  <td className={`r num ${fiveD == null ? 'muted' : fiveD >= 0 ? 'pos' : 'neg'}`}>
                    {fmtSignedPct(fiveD)}
                  </td>
                  <td className="c"><MiniSparkline values={it.sparkline} tone={it.impactTone} /></td>
                  <td>
                    <span className="muted" style={{ fontSize: 'var(--text-xs)' }}>
                      {it.pillar === 'india_ref' ? 'Reference' : it.polarity > 0 ? 'Direct (+)' : 'Inverse (−)'}
                    </span>
                  </td>
                  <td>
                    {it.pillar === 'india_ref' ? (
                      <span className="pat-pill pat-neut">Ref</span>
                    ) : (
                      <span className={`pat-pill ${it.impactTone === 'pos' ? 'pat-bull' : it.impactTone === 'neg' ? 'pat-bear' : 'pat-neut'}`}>
                        {it.indiaImpact}
                      </span>
                    )}
                  </td>
                  <td className="muted" style={{ fontSize: 'var(--text-xs)', whiteSpace: 'normal', minWidth: 220 }}>{it.note}</td>
                </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {history.length > 0 && (
        <div>
          <h3 style={{ margin: '0 0 8px', fontSize: 'var(--text-base)' }}>Saved Pre-Open Snapshot History</h3>
          <div className="table-wrap" style={{ maxHeight: 240, border: '1px solid var(--border)', borderRadius: 10 }}>
            <table>
              <thead>
                <tr>
                  <th>IST Date</th>
                  <th>Update Slot</th>
                  <th className="r">Composite Score</th>
                  <th>Opening Verdict</th>
                  <th className="r">Indicative Gap</th>
                  <th className="r">Nifty Ref Close</th>
                  <th className="r">Captured At</th>
                </tr>
              </thead>
              <tbody>
                {history.map((h, idx) => {
                  const sc = optNum(h.score);
                  const gap = optNum(h.estGapPct);
                  const prevClose = optNum(h.niftyPrevClose);
                  return (
                    <tr key={`${h.day || idx}-${h.fetchedAt || idx}`}>
                      <td className="num"><strong>{h.day || '-'}</strong></td>
                      <td>
                        <span className={`pat-pill ${h.slot === '08:15' ? 'pat-bull' : 'pat-neut'}`}>
                          {h.slot === '08:15' ? '08:15 IST Auto' : 'Live Sync'}
                        </span>
                      </td>
                      <td className={`r num ${sc == null ? 'muted' : sc >= 12 ? 'pos' : sc <= -12 ? 'neg' : ''}`}>
                        <strong>{sc != null ? `${sc >= 0 ? '+' : ''}${sc.toFixed(1)}` : '-'}</strong>
                      </td>
                      <td>{h.verdict || '-'}</td>
                      <td className={`r num ${gap == null ? 'muted' : gap >= 0 ? 'pos' : 'neg'}`}>
                        <strong>{fmtSignedPct(gap)}</strong>
                      </td>
                      <td className="r num">{prevClose != null ? prevClose.toLocaleString('en-IN', { maximumFractionDigits: 1 }) : '-'}</td>
                      <td className="r muted num" style={{ fontSize: 'var(--text-xs)' }}>{fmtDateTime(h.fetchedAt)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  );
}
