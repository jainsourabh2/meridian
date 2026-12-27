import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Calculator, ChevronDown, ChevronUp, RotateCcw } from 'lucide-react';
import {
  computeDcfValuation,
  deriveStockDcfInputs,
  solveReverseDcf,
} from '../utils/dcfValuation';
import { fmtPct, fmtPrice, fmtUsd, isUsHolding } from '../utils/format';
import { safePositiveFx } from '../utils/safePrimitives';

export default function DcfCalculatorPanel({
  stock,
  usCurrency = 'USD',
  fxRate = 86,
  defaultExpanded = false,
}) {
  const isUs = isUsHolding(stock);
  const showUsd = Boolean(isUs && usCurrency === 'USD');
  const safeFx = safePositiveFx(fxRate, 86);

  const initial = useMemo(
    () => deriveStockDcfInputs(stock, showUsd, safeFx),
    [stock?.sym, stock?.tier, stock?.ltp, stock?.ltpUsd, stock?.fundamentals, isUs, showUsd, safeFx]
  );

  const [expanded, setExpanded] = useState(defaultExpanded);
  const [basePerShare, setBasePerShare] = useState(String(initial.basePerShare));
  const [growthRatePct, setGrowthRatePct] = useState(String(initial.growthRatePct));
  const [discountRatePct, setDiscountRatePct] = useState(String(initial.discountRatePct));
  const [terminalGrowthPct, setTerminalGrowthPct] = useState(String(initial.terminalGrowthPct));
  const [terminalMultiple, setTerminalMultiple] = useState(String(initial.terminalMultiple));
  const [terminalMethod, setTerminalMethod] = useState('blend');
  const [years, setYears] = useState(String(initial.years));
  const [marginOfSafetyPct, setMarginOfSafetyPct] = useState(String(initial.marginOfSafetyPct));
  const [netDebtPerShare, setNetDebtPerShare] = useState('0');

  const initialRef = useRef(initial);
  initialRef.current = initial;

  // Reset user-editable DCF inputs ONLY on stock or display-currency changes, never on live LTP ticks
  useEffect(() => {
    const init = initialRef.current;
    setBasePerShare(String(init.basePerShare));
    setGrowthRatePct(String(init.growthRatePct));
    setDiscountRatePct(String(init.discountRatePct));
    setTerminalGrowthPct(String(init.terminalGrowthPct));
    setTerminalMultiple(String(init.terminalMultiple));
    setYears(String(init.years));
    setMarginOfSafetyPct(String(init.marginOfSafetyPct));
    setNetDebtPerShare('0');
  }, [stock?.sym, isUs, showUsd]);

  const fmtVal = (v) => (showUsd ? fmtUsd(v) : fmtPrice(v));
  const parseOpt = (s) => (s === '' || s == null ? undefined : Number(s));

  const dcf = useMemo(() => computeDcfValuation({
    price: initial.price,
    basePerShare: parseOpt(basePerShare),
    growthRatePct: parseOpt(growthRatePct),
    discountRatePct: parseOpt(discountRatePct),
    terminalGrowthPct: parseOpt(terminalGrowthPct),
    terminalMultiple: parseOpt(terminalMultiple),
    terminalMethod,
    years: parseOpt(years),
    marginOfSafetyPct: parseOpt(marginOfSafetyPct),
    netDebtPerShare: netDebtPerShare === '' ? 0 : Number(netDebtPerShare),
  }), [
    initial.price,
    basePerShare,
    growthRatePct,
    discountRatePct,
    terminalGrowthPct,
    terminalMultiple,
    terminalMethod,
    years,
    marginOfSafetyPct,
    netDebtPerShare,
  ]);

  const reverseDcf = useMemo(() => solveReverseDcf({
    price: initial.price,
    basePerShare: parseOpt(basePerShare),
    discountRatePct: parseOpt(discountRatePct),
    terminalGrowthPct: parseOpt(terminalGrowthPct),
    terminalMultiple: parseOpt(terminalMultiple),
    terminalMethod,
    years: parseOpt(years),
    netDebtPerShare: netDebtPerShare === '' ? 0 : Number(netDebtPerShare),
  }), [
    initial.price,
    basePerShare,
    discountRatePct,
    terminalGrowthPct,
    terminalMultiple,
    terminalMethod,
    years,
    netDebtPerShare,
  ]);

  const handleReset = () => {
    setBasePerShare(String(initial.basePerShare));
    setGrowthRatePct(String(initial.growthRatePct));
    setDiscountRatePct(String(initial.discountRatePct));
    setTerminalGrowthPct(String(initial.terminalGrowthPct));
    setTerminalMultiple(String(initial.terminalMultiple));
    setTerminalMethod('blend');
    setYears(String(initial.years));
    setMarginOfSafetyPct(String(initial.marginOfSafetyPct));
    setNetDebtPerShare('0');
  };

  const verdictCls = dcf.verdict === 'Undervalued'
    ? 'pat-bull'
    : dcf.verdict === 'Overvalued'
    ? 'pat-bear'
    : 'pat-neut';

  return (
    <div className="adv-panel">
      <div className="adv-panel-head">
        <button
          type="button"
          className="adv-panel-toggle"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
        >
          <Calculator size={14} />
          <strong>DCF &amp; Reverse-DCF Intrinsic Value</strong>
          <span className={`pat-pill ${verdictCls}`} style={{ fontSize: '0.68rem' }}>
            {dcf.verdict} · {fmtVal(dcf.intrinsicValue)} ({fmtPct(dcf.upsidePct)})
          </span>
          {reverseDcf.feasible && reverseDcf.impliedGrowthPct != null && (
            <span className="muted num" style={{ fontSize: 'var(--text-xs)' }}>
              Market prices in {reverseDcf.clamped === 'high' ? '>' : reverseDcf.clamped === 'low' ? '<' : ''}{reverseDcf.impliedGrowthPct}% CAGR
            </span>
          )}
          <span style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center' }}>
            {expanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
          </span>
        </button>
      </div>

      {expanded && (
        <div className="adv-panel-body">
          <div className="kv-grid">
            <div className="kv-item">
              <div className="kv-label">Intrinsic Value</div>
              <div className={`kv-val num ${dcf.upsidePct >= 0 ? 'pos' : 'neg'}`}>
                {fmtVal(dcf.intrinsicValue)}
              </div>
              <div className={`num ${dcf.upsidePct >= 0 ? 'pos' : 'neg'}`} style={{ fontSize: 'var(--text-xs)' }}>
                {fmtPct(dcf.upsidePct)} vs {fmtVal(initial.price)}
              </div>
            </div>
            <div className="kv-item">
              <div className="kv-label">Buy Below ({marginOfSafetyPct === '' ? initial.marginOfSafetyPct : marginOfSafetyPct}% MoS)</div>
              <div className="kv-val num">{fmtVal(dcf.buyBelowPrice)}</div>
              <div className="muted" style={{ fontSize: 'var(--text-xs)' }}>
                {initial.price <= dcf.buyBelowPrice ? 'Inside safety margin' : 'Above safety entry'}
              </div>
            </div>
            <div className="kv-item">
              <div className="kv-label">Reverse-DCF Growth</div>
              <div className="kv-val num">
                {reverseDcf.feasible && reverseDcf.impliedGrowthPct != null
                  ? `${reverseDcf.clamped === 'high' ? '>' : reverseDcf.clamped === 'low' ? '<' : ''}${reverseDcf.impliedGrowthPct}% / yr`
                  : '-'}
              </div>
              <div className="muted" style={{ fontSize: 'var(--text-xs)' }}>
                Implied {years === '' ? initial.years : years}Y CAGR at LTP
              </div>
            </div>
            <div className="kv-item">
              <div className="kv-label">Gordon / Multiple</div>
              <div className="kv-val num" style={{ fontSize: 'var(--text-sm)' }}>
                {fmtVal(dcf.gordonFairValue)} / {fmtVal(dcf.multipleFairValue)}
              </div>
              <div className="muted" style={{ fontSize: 'var(--text-xs)' }}>
                PV Flows: {fmtVal(dcf.pvCashflows)}
              </div>
            </div>
          </div>

          <div className="adv-input-grid">
            <label className="adv-field">
              <span>Base EPS / FCF ({showUsd ? '$' : '₹'})</span>
              <input className="input num" type="number" min="0" step="0.5" value={basePerShare} onChange={(e) => setBasePerShare(e.target.value)} />
            </label>
            <label className="adv-field">
              <span>Growth CAGR (%)</span>
              <input className="input num" type="number" min="-30" max="80" step="0.5" value={growthRatePct} onChange={(e) => setGrowthRatePct(e.target.value)} />
            </label>
            <label className="adv-field">
              <span>WACC / Discount (%)</span>
              <input className="input num" type="number" min="4" max="30" step="0.5" value={discountRatePct} onChange={(e) => setDiscountRatePct(e.target.value)} />
            </label>
            <label className="adv-field">
              <span>Terminal Growth (%)</span>
              <input className="input num" type="number" min="0" max="8" step="0.25" value={terminalGrowthPct} onChange={(e) => setTerminalGrowthPct(e.target.value)} />
            </label>
            <label className="adv-field">
              <span>Exit Multiple (x)</span>
              <input className="input num" type="number" min="4" max="50" step="1" value={terminalMultiple} onChange={(e) => setTerminalMultiple(e.target.value)} />
            </label>
            <label className="adv-field">
              <span>Margin of Safety (%)</span>
              <input className="input num" type="number" min="0" max="60" step="5" value={marginOfSafetyPct} onChange={(e) => setMarginOfSafetyPct(e.target.value)} />
            </label>
            <label className="adv-field">
              <span>Horizon (Years)</span>
              <input className="input num" type="number" min="3" max="15" step="1" value={years} onChange={(e) => setYears(e.target.value)} />
            </label>
            <label className="adv-field">
              <span>Net Debt / Share</span>
              <input className="input num" type="number" step="1" value={netDebtPerShare} onChange={(e) => setNetDebtPerShare(e.target.value)} />
            </label>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <div className="pill-row">
              {[
                { id: 'blend', label: '50/50 Blend' },
                { id: 'gordon', label: 'Gordon Growth' },
                { id: 'multiple', label: 'Exit Multiple' },
              ].map((m) => (
                <button
                  key={m.id}
                  type="button"
                  className={`chip ${terminalMethod === m.id ? 'active' : ''}`}
                  aria-pressed={terminalMethod === m.id}
                  onClick={() => setTerminalMethod(m.id)}
                >
                  {m.label}
                </button>
              ))}
            </div>
            <button type="button" className="btn btn-ghost" style={{ padding: '4px 8px', fontSize: 'var(--text-xs)' }} onClick={handleReset}>
              <RotateCcw size={12} /> Reset assumptions
            </button>
          </div>

          {/* 5x5 Sensitivity Heatmap */}
          <div style={{ overflowX: 'auto' }}>
            <div className="muted" style={{ fontSize: 'var(--text-xs)', marginBottom: 4 }}>
              5×5 Fair Value Sensitivity — WACC (rows) × Terminal Growth (columns)
            </div>
            <table className="dcf-sens-table num">
              <thead>
                <tr>
                  <th>WACC \ TG</th>
                  {dcf.tgHeaders.map((tg, i) => (
                    <th key={i}>{tg.toFixed(1)}%</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {dcf.sensitivity.map((row, rIdx) => (
                  <tr key={rIdx}>
                    <td className="dcf-sens-rowhead">{row.waccPct.toFixed(1)}%</td>
                    {row.cells.map((cell, cIdx) => {
                      const isCenter = rIdx === 2 && cIdx === 2;
                      const isValidCell = cell.value > 0;
                      const cls = !isValidCell
                        ? 'dcf-cell-flat'
                        : cell.upsidePct >= 15
                        ? 'dcf-cell-pos'
                        : cell.upsidePct <= -15
                        ? 'dcf-cell-neg'
                        : 'dcf-cell-flat';
                      return (
                        <td
                          key={cIdx}
                          className={`${cls} ${isCenter ? 'dcf-cell-center' : ''}`}
                          title={isValidCell ? `WACC ${row.waccPct}%, TG ${cell.tgPct}%: ${fmtVal(cell.value)} (${fmtPct(cell.upsidePct)})` : `Invalid: WACC (${row.waccPct}%) must exceed TG (${cell.tgPct}%)`}
                        >
                          {isValidCell ? (
                            <>
                              <div>{fmtVal(cell.value)}</div>
                              <div style={{ fontSize: '0.64rem' }}>{fmtPct(cell.upsidePct)}</div>
                            </>
                          ) : (
                            <div className="muted">-</div>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
