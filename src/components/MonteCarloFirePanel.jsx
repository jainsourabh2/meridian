import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Flame, TrendingUp } from 'lucide-react';
import { computeFireMetrics, runMonteCarloSimulation } from '../utils/advancedAnalytics';
import { fmtInr, fmtLakh } from '../utils/format';
import { finiteOr } from '../utils/planningMath';

export default function MonteCarloFirePanel({ portfolio, monthlySipTotal = 0 }) {
  const portVal = Number(portfolio?.summary?.current || 0);
  const initCorpus = portVal > 0 ? Math.round(portVal) : 2_500_000;
  const [corpus, setCorpus] = useState(initCorpus);
  const [sip, setSip] = useState(monthlySipTotal > 0 ? Math.round(monthlySipTotal) : 50_000);
  const [years, setYears] = useState(15);
  const [cagr, setCagr] = useState(12);
  const [vol, setVol] = useState(16);
  const [inflation, setInflation] = useState(6);
  const [targetCr, setTargetCr] = useState(3.5); // in Crore
  const [crashMode, setCrashMode] = useState('none'); // 'none' | 'yr1' | 'yr3' | 'pre_retire'
  const [crashPct] = useState(-30);

  // FIRE sliders
  const [monthlyExp, setMonthlyExp] = useState(100_000);
  const [swr, setSwr] = useState(3.5);

  const corpusEditedRef = useRef(portVal > 0);
  const sipEditedRef = useRef(monthlySipTotal > 0);

  useEffect(() => {
    if (!corpusEditedRef.current && portVal > 0) {
      corpusEditedRef.current = true;
      setCorpus(Math.round(portVal));
    }
  }, [portVal]);

  useEffect(() => {
    if (!sipEditedRef.current && monthlySipTotal > 0) {
      sipEditedRef.current = true;
      setSip(Math.round(monthlySipTotal));
    }
  }, [monthlySipTotal]);

  const safeCorpus = Math.min(1e13, Math.max(0, finiteOr(corpus, 0)));
  const safeSip = Math.min(1e9, Math.max(0, finiteOr(sip, 0)));
  const safeMonthlyExp = Math.min(1e9, Math.max(10_000, finiteOr(monthlyExp, 10_000)));
  const preRetireYear = Math.max(1, years - 1);
  const crashYear =
    crashMode === 'yr1' ? 1
      : crashMode === 'yr3' ? Math.min(3, years)
      : crashMode === 'pre_retire' ? preRetireYear
      : 0;

  const mc = useMemo(
    () =>
      runMonteCarloSimulation({
        currentCorpus: safeCorpus,
        monthlySip: safeSip,
        years,
        expectedCagr: cagr,
        annualVol: vol,
        inflationPct: inflation,
        targetAmount: targetCr * 10_000_000,
        paths: 1000,
        crashYear,
        crashPct,
      }),
    [safeCorpus, safeSip, years, cagr, vol, inflation, targetCr, crashYear, crashPct]
  );

  const fire = useMemo(
    () =>
      computeFireMetrics({
        currentCorpus: safeCorpus,
        monthlyExpense: safeMonthlyExp,
        monthlySip: safeSip,
        expectedCagr: cagr,
        inflationPct: inflation,
        swrPct: swr,
        retirementHorizonYears: years,
      }),
    [safeCorpus, safeMonthlyExp, safeSip, cagr, inflation, swr, years]
  );

  // SVG Fan Chart
  const W = 600;
  const H = 220;
  const pad = { l: 64, r: 18, t: 16, b: 26 };
  const peakP90 = mc.bands.reduce((m, b) => Math.max(m, b.p90), 0);
  const maxVal = Math.max(peakP90, mc.targetAmount * 1.05, 1);
  const sx = (y) => pad.l + (y / Math.max(1, mc.years)) * (W - pad.l - pad.r);
  const sy = (v) => pad.t + ((maxVal - v) / maxVal) * (H - pad.t - pad.b);

  const areaPath = (hiKey, loKey) => {
    const top = mc.bands.map((b, i) => `${i === 0 ? 'M' : 'L'}${sx(b.year).toFixed(1)},${sy(b[hiKey]).toFixed(1)}`).join(' ');
    const bot = [...mc.bands].reverse().map((b) => `L${sx(b.year).toFixed(1)},${sy(b[loKey]).toFixed(1)}`).join(' ');
    return `${top} ${bot} Z`;
  };
  const linePath = (key) => mc.bands.map((b, i) => `${i === 0 ? 'M' : 'L'}${sx(b.year).toFixed(1)},${sy(b[key]).toFixed(1)}`).join(' ');
  const targetY = sy(mc.targetAmount);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Monte Carlo Simulation Controls */}
      <div style={{ border: '1px solid var(--border)', borderRadius: 12, padding: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <div>
            <h3 style={{ margin: 0, fontSize: 'var(--text-sm)', display: 'flex', alignItems: 'center', gap: 6 }}>
              <TrendingUp size={15} /> 1,000-Path Monte Carlo Wealth Stress-Tester
            </h3>
            <div className="muted" style={{ fontSize: 'var(--text-xs)' }}>
              Log-normal geometric Brownian motion across 1,000 simulated return paths with optional sequence-of-returns crash stress.
            </div>
          </div>
          <span className={`pat-pill ${mc.successRate >= 75 ? 'pat-bull' : mc.successRate >= 50 ? 'pat-neut' : 'pat-bear'} num`} style={{ fontSize: '0.82rem' }}>
            {mc.successRate}% probability of reaching ₹{targetCr.toFixed(1)} Cr
          </span>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10 }}>
          <label style={{ fontSize: 'var(--text-xs)', display: 'flex', flexDirection: 'column', gap: 3 }}>
            <span className="muted">Starting Corpus (₹)</span>
            <input className="input num" type="number" step="100000" min="0" value={corpus} onChange={(e) => { corpusEditedRef.current = true; setCorpus(e.target.value); }} style={{ height: 30 }} />
          </label>
          <label style={{ fontSize: 'var(--text-xs)', display: 'flex', flexDirection: 'column', gap: 3 }}>
            <span className="muted">Monthly SIP (₹)</span>
            <input className="input num" type="number" step="5000" min="0" value={sip} onChange={(e) => { sipEditedRef.current = true; setSip(e.target.value); }} style={{ height: 30 }} />
          </label>
          <label style={{ fontSize: 'var(--text-xs)' }}>
            Target Goal: <strong>₹{targetCr.toFixed(1)} Cr</strong>
            <input type="range" min="0.5" max="25" step="0.5" value={targetCr} onChange={(e) => setTargetCr(Number(e.target.value))} style={{ width: '100%' }} />
          </label>
          <label style={{ fontSize: 'var(--text-xs)' }}>
            Horizon: <strong>{years} yrs</strong>
            <input type="range" min="3" max="35" value={years} onChange={(e) => setYears(Number(e.target.value))} style={{ width: '100%' }} />
          </label>
          <label style={{ fontSize: 'var(--text-xs)' }}>
            Expected CAGR: <strong>{cagr}%</strong>
            <input type="range" min="6" max="20" step="0.5" value={cagr} onChange={(e) => setCagr(Number(e.target.value))} style={{ width: '100%' }} />
          </label>
          <label style={{ fontSize: 'var(--text-xs)' }}>
            Volatility (σ): <strong>{vol}%</strong>
            <input type="range" min="6" max="30" value={vol} onChange={(e) => setVol(Number(e.target.value))} style={{ width: '100%' }} />
          </label>
          <label style={{ fontSize: 'var(--text-xs)' }}>
            Inflation: <strong>{inflation}%</strong>
            <input type="range" min="3" max="10" step="0.5" value={inflation} onChange={(e) => setInflation(Number(e.target.value))} style={{ width: '100%' }} />
          </label>
          <label style={{ fontSize: 'var(--text-xs)', display: 'flex', flexDirection: 'column', gap: 3 }}>
            <span className="muted">Sequence Crash Stress</span>
            <select className="select" value={crashMode} onChange={(e) => setCrashMode(e.target.value)} style={{ height: 30, minHeight: 30 }}>
              <option value="none">None (Organic)</option>
              <option value="yr1">Year 1 Crash ({crashPct}%)</option>
              <option value="yr3">Year {Math.min(3, years)} Crash ({crashPct}%)</option>
              <option value="pre_retire">Pre-Retirement Year {preRetireYear} ({crashPct}%)</option>
            </select>
          </label>
        </div>

        <div className="admin-kpis num">
          <div className="admin-kpi"><span>10th Percentile (Bear)</span><strong className="warn-text">{fmtLakh(mc.p10Final)}</strong><small>Unlucky markets</small></div>
          <div className="admin-kpi"><span>50th Percentile (Median)</span><strong className="pos">{fmtLakh(mc.p50Final)}</strong><small>Inflation-adj: {fmtLakh(mc.realP50Final)}</small></div>
          <div className="admin-kpi"><span>90th Percentile (Bull)</span><strong className="pos">{fmtLakh(mc.p90Final)}</strong><small>Favorable compounding</small></div>
          <div className="admin-kpi"><span>Total Invested Capital</span><strong>{fmtLakh(mc.totalContributed)}</strong><small>Success rate {mc.successRate}%</small></div>
        </div>

        <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', maxHeight: 240, display: 'block' }} role="img" aria-label="Monte Carlo percentile wealth cone">
          <path d={areaPath('p90', 'p10')} fill="rgba(29, 78, 216, 0.12)" />
          <path d={areaPath('p75', 'p25')} fill="rgba(29, 78, 216, 0.22)" />
          <path d={linePath('p50')} fill="none" stroke="var(--accent)" strokeWidth="2.4" />
          <path d={linePath('realP50')} fill="none" stroke="var(--profit)" strokeWidth="1.6" strokeDasharray="4 4" />
          <line x1={pad.l} y1={targetY} x2={W - pad.r} y2={targetY} stroke="var(--warn)" strokeWidth="1.5" strokeDasharray="5 3" />
          <text x={W - pad.r} y={Math.max(pad.t + 10, targetY - 4)} textAnchor="end" fontSize="10" fill="var(--warn)">Target {fmtLakh(mc.targetAmount)}</text>
          <text x={pad.l - 6} y={pad.t + 8} textAnchor="end" fontSize="10" fill="var(--ink-muted)">{fmtLakh(maxVal)}</text>
          <text x={pad.l - 6} y={H - pad.b} textAnchor="end" fontSize="10" fill="var(--ink-muted)">₹0</text>
          {[...new Set([0, Math.round(mc.years / 2), mc.years])].map((y) => (
            <text key={y} x={sx(y)} y={H - 6} textAnchor="middle" fontSize="10" fill="var(--ink-muted)">Yr {y}</text>
          ))}
        </svg>
        <div className="muted" style={{ fontSize: '0.7rem', display: 'flex', gap: 14, flexWrap: 'wrap' }}>
          <span>Blue cone = 10th–90th &amp; 25th–75th percentiles</span>
          <span>Solid blue = Median nominal wealth</span>
          <span>Dashed teal = Median inflation-adjusted (today's ₹)</span>
        </div>
      </div>

      {/* FIRE / Coast-FIRE Planner */}
      <div style={{ border: '1px solid var(--border)', borderRadius: 12, padding: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <h3 style={{ margin: 0, fontSize: 'var(--text-sm)', display: 'flex', alignItems: 'center', gap: 6 }}>
            <Flame size={15} /> Financial Independence (FIRE &amp; Coast-FIRE) Planner
          </h3>
          <span className="muted num" style={{ fontSize: 'var(--text-xs)' }}>Real return: {fire.realReturnPct}% / yr · Progress: {fire.progressPct}%</span>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
          <label style={{ fontSize: 'var(--text-xs)', display: 'flex', flexDirection: 'column', gap: 3 }}>
            <span className="muted">Monthly Living Expenses (today's ₹)</span>
            <input className="input num" type="number" step="10000" min="10000" value={monthlyExp} onChange={(e) => setMonthlyExp(e.target.value)} style={{ height: 30 }} />
          </label>
          <label style={{ fontSize: 'var(--text-xs)' }}>
            Safe Withdrawal Rate (SWR): <strong>{swr.toFixed(1)}% ({Math.round(100 / swr)}x annual)</strong>
            <input type="range" min="2.5" max="5.0" step="0.25" value={swr} onChange={(e) => setSwr(Number(e.target.value))} style={{ width: '100%' }} />
          </label>
        </div>

        <div className="admin-kpis num">
          <div className="admin-kpi"><span>Standard FIRE Number</span><strong>{fmtLakh(fire.fireCorpusToday)}</strong><small>Lean {fmtLakh(fire.leanFireCorpus)} · Fat {fmtLakh(fire.fatFireCorpus)}</small></div>
          <div className="admin-kpi"><span>Years to FIRE (Real)</span><strong className="pos">{fire.yearsToFire != null ? (fire.yearsToFire === 0 ? 'Achieved!' : `${fire.yearsToFire} years`) : '> 60 years'}</strong><small>At current SIP {fmtInr(safeSip)}/mo</small></div>
          <div className="admin-kpi"><span>Coast-FIRE Threshold</span><strong className={fire.coastReached ? 'pos' : ''}>{fmtLakh(fire.coastFireNow)}</strong><small>{fire.coastReached ? 'Coast-FIRE unlocked!' : `Need ${fmtLakh(Math.max(0, fire.coastFireNow - safeCorpus))} more`}</small></div>
          <div className="admin-kpi"><span>Safe Monthly Draw Today</span><strong>{fmtInr(fire.safeMonthlyWithdrawalNow)}/mo</strong><small>At {swr.toFixed(1)}% SWR</small></div>
        </div>
      </div>
    </div>
  );
}
