import React, { memo } from 'react';
import {
  Activity,
  AlertTriangle,
  Compass,
  Gauge,
  Layers,
  ShieldAlert,
  Sparkles,
  Target,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { optNum } from '../utils/safePrimitives';

function fmt2(v, signed = false) {
  const n = optNum(v);
  if (n == null) return '—';
  const sign = n < 0 ? '−' : (signed && n > 0 ? '+' : '');
  return `${sign}${Math.abs(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fmtPct2(v, signed = false) {
  const n = optNum(v);
  if (n == null) return '—';
  const sign = n < 0 ? '−' : (signed && n > 0 ? '+' : '');
  return `${sign}${Math.abs(n).toFixed(2)}%`;
}

function fmtStrike(v) {
  const n = optNum(v);
  if (n == null) return '—';
  return Math.round(n).toLocaleString('en-IN');
}

function fmtOi(v) {
  const n = optNum(v);
  if (n == null) return '—';
  const abs = Math.abs(n);
  const sign = n < 0 ? '−' : '';
  if (abs >= 1e7) return `${sign}${(abs / 1e7).toFixed(2)} Cr`;
  if (abs >= 1e5) return `${sign}${(abs / 1e5).toFixed(2)} L`;
  if (abs >= 1e3) return `${sign}${(abs / 1e3).toFixed(1)} K`;
  return `${sign}${Math.round(abs)}`;
}

function fmtCr(v, signed = true) {
  const n = optNum(v);
  if (n == null) return '—';
  const sign = n < 0 ? '−' : (signed && n > 0 ? '+' : '');
  const abs = Math.abs(n);
  const digits = abs >= 100 ? 0 : 1;
  return `${sign}₹${abs.toLocaleString('en-IN', { minimumFractionDigits: digits, maximumFractionDigits: digits })} Cr`;
}

function toneCls(tone) {
  if (tone === 'profit') return 'oc-tone-profit';
  if (tone === 'loss') return 'oc-tone-loss';
  if (tone === 'accent') return 'oc-tone-accent';
  if (tone === 'warn') return 'oc-tone-warn';
  return 'oc-tone-muted';
}

const OptionChainAnalysis = memo(function OptionChainAnalysis({ analysis }) {
  if (!analysis || !analysis.summary) return null;
  const s = analysis.summary;
  const sp = analysis.spot || {};
  const fut = analysis.future || null;
  const vix = analysis.vix || {};
  const lotSize = optNum(analysis.lotSize) ?? 1;
  const spotChg = optNum(sp.change);
  const spotCls = spotChg == null ? '' : (spotChg >= 0 ? 'pos' : 'neg');
  const futBasis = optNum(fut?.basisPts);
  const futCls = futBasis == null ? '' : (futBasis >= 0 ? 'pos' : 'neg');
  const score = optNum(s.compositeScore) ?? 0;
  const meterLeftPct = Math.max(2, Math.min(98, ((score + 100) / 200) * 100));
  const netGex = optNum(s.totalNetGexCr) ?? 0;
  const pcrOi = optNum(s.pcrOi);
  const pcrNear = optNum(s.pcrNear);
  const pcrCls = pcrNear == null ? '' : (pcrNear >= 1.1 ? 'pos' : (pcrNear <= 0.85 ? 'neg' : ''));
  const mpDist = optNum(s.maxPainDistPts);
  const mpCls = mpDist == null ? '' : (mpDist > 0 ? 'pos' : (mpDist < 0 ? 'neg' : ''));
  const straddlePerLot = optNum(s.atmStraddle) != null ? Math.round(optNum(s.atmStraddle) * lotSize) : null;
  const thetaPerLot = optNum(s.atmThetaPerDay) != null ? Math.round(optNum(s.atmThetaPerDay) * lotSize) : null;
  const spotRangePos = (() => {
    const hi = optNum(sp.high);
    const lo = optNum(sp.low);
    const ltp = optNum(sp.ltp);
    if (hi == null || lo == null || ltp == null || hi <= lo) return null;
    return Math.max(0, Math.min(100, ((ltp - lo) / (hi - lo)) * 100));
  })();

  return (
    <div className="oc-analysis-wrap">
      {/* 1. Live Spot / Futures / VIX / Expected Move Hero Strip */}
      <div className="oc-spot-grid">
        <div className="oc-spot-card oc-spot-primary">
          <div className="oc-spot-label">
            <span>{analysis.label} Spot</span>
            <span className="oc-mini-pill">Lot {lotSize} · {optNum(analysis.daysToExpiry)?.toFixed(1) ?? '—'}d DTE</span>
          </div>
          <div className="oc-spot-main num">
            <strong className="oc-spot-price">{fmt2(sp.ltp)}</strong>
            <span className={`oc-spot-chg ${spotCls}`}>
              {fmt2(sp.change, true)} ({fmtPct2(sp.changePct, true)})
            </span>
          </div>
          <div className="oc-spot-sub num">
            <span>O {fmt2(sp.open)}</span>
            <span>H {fmt2(sp.high)}</span>
            <span>L {fmt2(sp.low)}</span>
            <span>PC {fmt2(sp.prevClose)}</span>
          </div>
          {spotRangePos != null && (
            <div className="oc-day-range-track" title={`Spot position inside day's High-Low range (${spotRangePos.toFixed(0)}%)`}>
              <div className="oc-day-range-dot" style={{ left: `${spotRangePos}%` }} />
            </div>
          )}
        </div>

        <div className="oc-spot-card">
          <div className="oc-spot-label">
            <span>Nearest Future</span>
            {fut?.tradingsymbol && <span className="oc-mini-pill">{fut.tradingsymbol}</span>}
          </div>
          <div className="oc-spot-main num">
            <strong className="oc-spot-val">{fmt2(fut?.ltp)}</strong>
            <span className={`oc-spot-chg ${futCls}`}>
              {fmt2(fut?.basisPts, true)} pts ({fmtPct2(fut?.basisPct, true)})
            </span>
          </div>
          <div className="oc-spot-sub num">
            <span>Ann. Carry {fut?.carryAnnPct != null ? `${fut.carryAnnPct.toFixed(2)}%` : '—'}</span>
            <span>Synth Fwd {fmt2(s.syntheticForward)}</span>
          </div>
        </div>

        <div className="oc-spot-card">
          <div className="oc-spot-label">
            <span>ATM {fmtStrike(s.atmStrike)} Straddle & Implied Move</span>
            <span className="oc-mini-pill oc-tone-accent">±{fmtPct2(s.expectedMovePct ?? s.atmStraddlePct)}</span>
          </div>
          <div className="oc-spot-main num">
            <strong className="oc-spot-val">₹{fmt2(s.atmStraddle)}</strong>
            <span className="oc-spot-chg">±{fmt2(s.expectedMovePts)} pts</span>
          </div>
          <div className="oc-spot-sub num">
            <span>0.85× Band: {fmt2(s.expectedRangeLow)} – {fmt2(s.expectedRangeHigh)}</span>
            {straddlePerLot != null && <span>₹{straddlePerLot.toLocaleString('en-IN')}/lot</span>}
          </div>
        </div>

        <div className="oc-spot-card">
          <div className="oc-spot-label">
            <span>India VIX & Vol Regime</span>
            <span className={`oc-mini-pill ${toneCls(vix.regime?.tone)}`}>{vix.regime?.label || 'VIX'}</span>
          </div>
          <div className="oc-spot-main num">
            <strong className="oc-spot-val">{fmt2(vix.ltp)}</strong>
            <span className="oc-spot-chg">
              ATM IV {s.atmIvPct != null ? `${s.atmIvPct.toFixed(2)}%` : '—'}
            </span>
          </div>
          <div className="oc-spot-sub num">
            <span>Daily 1σ: ±{fmt2(s.dailyImpliedMovePts)} pts ({fmtPct2(s.dailyImpliedMovePct)})</span>
            {thetaPerLot != null && <span>Theta ~₹{thetaPerLot.toLocaleString('en-IN')}/lot/d</span>}
          </div>
        </div>
      </div>

      {/* 2. Composite Derivatives Bias Meter + 6-Pillar Breakdown */}
      <div className="oc-verdict-card">
        <div className="oc-verdict-top">
          <div className="oc-verdict-title-wrap">
            <Gauge size={18} />
            <div>
              <div className="oc-verdict-kicker">Composite Spot & Option-Chain Bias</div>
              <div className="oc-verdict-headline">
                <span className={`oc-verdict-badge ${toneCls(s.verdictTone)}`}>{s.verdict}</span>
                <span className={`oc-score-num num ${score > 10 ? 'pos' : (score < -10 ? 'neg' : '')}`}>
                  {score > 0 ? `+${score}` : score} / 100
                </span>
              </div>
            </div>
          </div>

          <div
            className="oc-meter-wrap"
            role="meter"
            aria-label="Composite derivatives bias score"
            aria-valuemin={-100}
            aria-valuemax={100}
            aria-valuenow={score}
            aria-valuetext={`${score > 0 ? `+${score}` : score} out of 100 (${s.verdict || 'Balanced'})`}
          >
            <div className="oc-meter-labels">
              <span>Bearish (−100)</span>
              <span>Balanced (0)</span>
              <span>Bullish (+100)</span>
            </div>
            <div className="oc-meter-track">
              <div className="oc-meter-zero" />
              <div className="oc-meter-thumb" style={{ left: `${meterLeftPct}%` }} />
            </div>
          </div>
        </div>

        <div className="oc-pillars-grid">
          {(analysis.pillars || []).map((p) => {
            const pScore = optNum(p.score) ?? 0;
            const pCls = pScore > 0 ? 'pos' : (pScore < 0 ? 'neg' : '');
            return (
              <div key={p.id} className="oc-pillar-item">
                <div className="oc-pillar-head">
                  <span className="oc-pillar-label">{p.label}</span>
                  <span className={`oc-pillar-score num ${pCls}`}>
                    {pScore > 0 ? `+${pScore}` : pScore}/{p.maxScore}
                  </span>
                </div>
                <p className="oc-pillar-detail">{p.detail}</p>
              </div>
            );
          })}
        </div>
      </div>

      {/* 3. 6 Executive KPI Cards */}
      <div className="oc-kpi-grid">
        <div className="oc-kpi-card">
          <div className="oc-kpi-label"><Activity size={13} /> OI PCR (All / Near ±8)</div>
          <strong className={`oc-kpi-val num ${pcrCls}`}>
            {pcrOi != null ? pcrOi.toFixed(2) : '—'}
            <span className="oc-kpi-inline"> / {pcrNear != null ? pcrNear.toFixed(2) : '—'}</span>
          </strong>
          <div className="oc-kpi-sub num">
            Vol PCR {s.pcrVolume != null ? s.pcrVolume.toFixed(2) : '—'} · Put {fmtOi(s.totalPutOi)} / Call {fmtOi(s.totalCallOi)}
          </div>
        </div>

        <div className="oc-kpi-card">
          <div className="oc-kpi-label"><Target size={13} /> Max Pain Magnet</div>
          <strong className={`oc-kpi-val num ${mpCls}`}>{fmtStrike(s.maxPainStrike)}</strong>
          <div className="oc-kpi-sub num">
            {fmt2(s.maxPainDistPts, true)} pts ({fmtPct2(s.maxPainDistPct, true)}) vs Spot
          </div>
        </div>

        <div className="oc-kpi-card">
          <div className="oc-kpi-label"><TrendingDown size={13} /> Call Resistance Wall</div>
          <strong className="oc-kpi-val num neg">{fmtStrike(s.resistanceWall?.strike)}</strong>
          <div className="oc-kpi-sub num">
            {fmtOi(s.resistanceWall?.oi)} OI · {fmt2(s.resistanceWall?.distPts, true)} pts ({fmtPct2(s.resistanceWall?.distPct, true)})
          </div>
        </div>

        <div className="oc-kpi-card">
          <div className="oc-kpi-label"><TrendingUp size={13} /> Put Support Wall</div>
          <strong className="oc-kpi-val num pos">{fmtStrike(s.supportWall?.strike)}</strong>
          <div className="oc-kpi-sub num">
            {fmtOi(s.supportWall?.oi)} OI · {fmt2(s.supportWall?.distPts != null ? -s.supportWall.distPts : null, true)} pts ({fmtPct2(s.supportWall?.distPct != null ? -s.supportWall.distPct : null, true)})
          </div>
        </div>

        <div className="oc-kpi-card">
          <div className="oc-kpi-label"><Layers size={13} /> Dealer Net GEX</div>
          <strong className={`oc-kpi-val num ${netGex >= 50 ? 'pos' : (netGex <= -50 ? 'neg' : '')}`}>
            {fmtCr(netGex)}
          </strong>
          <div className="oc-kpi-sub num">
            Flip {fmtStrike(s.gammaFlipStrike)} · {netGex >= 50 ? 'Pinning / Mean-Revert' : (netGex <= -50 ? 'Breakout Amplifier' : 'Neutral Gamma')}
          </div>
        </div>

        <div className="oc-kpi-card">
          <div className="oc-kpi-label"><Compass size={13} /> 25Δ IV Skew & Corridor</div>
          <strong className="oc-kpi-val num">
            {s.ivSkewPts != null ? `${s.ivSkewPts >= 0 ? '+' : ''}${s.ivSkewPts.toFixed(2)}%` : '—'}
          </strong>
          <div className="oc-kpi-sub num">
            Put {s.put25Iv != null ? `${s.put25Iv.toFixed(1)}%` : '—'} vs Call {s.call25Iv != null ? `${s.call25Iv.toFixed(1)}%` : '—'}
            {s.spotInOiRangePct != null ? ` · Spot @ ${s.spotInOiRangePct}%` : ''}
          </div>
        </div>
      </div>

      {/* 4. Deep Spot-Derived Intelligence ("What Can Be Derived Out Of This Option Chain") */}
      <div className="oc-section-box">
        <div className="oc-section-head">
          <div>
            <h3><Sparkles size={16} /> What Can Be Derived From Current Spot & Option Chain</h3>
            <p>Actionable institutional inferences computed directly from live spot ({fmt2(sp.ltp)}), OI walls, dealer gamma, implied volatility surface, and futures parity.</p>
          </div>
        </div>
        <div className="oc-insights-grid">
          {(analysis.derivedInsights || []).map((ins, idx) => (
            <article key={`${ins.tag}-${idx}`} className="oc-insight-card">
              <div className="oc-insight-head">
                <span className={`oc-mini-pill ${toneCls(ins.tone)}`}>{ins.tag}</span>
              </div>
              <h4 className="oc-insight-title">{ins.title}</h4>
              <p className="oc-insight-detail">{ins.detail}</p>
            </article>
          ))}
        </div>
      </div>

      {/* 5. Derived Analytical Playbooks (Read-Only Educational Frameworks) */}
      {Array.isArray(analysis.playbooks) && analysis.playbooks.length > 0 && (
        <div className="oc-section-box">
          <div className="oc-section-head">
            <div>
              <h3><ShieldAlert size={16} /> Derived Analytical Playbooks (Read-Only · Educational)</h3>
              <p>Strike-anchored scenario frameworks priced off live option premiums. Analytical reference only — not order execution or SEBI-registered investment advice.</p>
            </div>
          </div>
          <div className="oc-playbooks-grid">
            {analysis.playbooks.map((pb) => (
              <div key={pb.id} className={`oc-playbook-card oc-pb-${pb.tone || 'accent'}`}>
                <div className="oc-pb-head">
                  <span className={`oc-mini-pill ${toneCls(pb.tone)}`}>{pb.bias}</span>
                </div>
                <h4 className="oc-pb-arch">{pb.archetype}</h4>
                <dl className="oc-pb-meta">
                  <div>
                    <dt>Trigger</dt>
                    <dd>{pb.trigger}</dd>
                  </div>
                  <div>
                    <dt>Target Zone</dt>
                    <dd>{pb.target}</dd>
                  </div>
                  <div>
                    <dt>Invalidation</dt>
                    <dd>{pb.invalidation}</dd>
                  </div>
                </dl>
                <div className="oc-pb-metrics num">{pb.metrics}</div>
              </div>
            ))}
          </div>
          <div className="oc-disclaimer">
            <AlertTriangle size={13} />
            <span>
              Options carry substantial risk of capital loss. All Greeks, IV, GEX, Max Pain, and spread payoffs above are mathematical estimates derived from live market quotes for research and education only.
            </span>
          </div>
        </div>
      )}
    </div>
  );
});

export default OptionChainAnalysis;
