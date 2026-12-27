import React, { useEffect, useRef, useState } from 'react';
import { Briefcase, ExternalLink, LineChart, Plus, RotateCcw } from 'lucide-react';
import { apiPost } from '../utils/api';
import { kiteHoldingsUrl, resolveUsdPrice } from '../utils/format';
import { getIstToday, safePositiveFx } from '../utils/planningMath';
import { optNum } from '../utils/safePrimitives';
import { useMountedRef } from '../hooks/useMountedRef';

export default function StockDrawerActions({
  stock,
  stateKey: stateKeyProp,
  isWatchlist,
  isOwnedHolding = !isWatchlist,
  isUsStock,
  showUsd = false,
  safeFx: safeFxProp = 86,
  activeSl,
  customSl,
  defaultSl,
  fp,
  isStub,
  personalNote,
  savedNote,
  setPersonalNote,
  onUpdateSl,
  onResetSl,
  onToggleStub,
  onUpdateNote,
  actionType,
  setActionType,
  qty,
  setQty,
  triggerPrice,
  setTriggerPrice,
  limitPrice,
  setLimitPrice,
  actionNote,
  setActionNote,
  onSubmit,
  onOpenChart,
  onPaperTradeSaved,
  onToast,
}) {
  const safeFx = safePositiveFx(safeFxProp, 86);
  const nativeLtp = isUsStock
    ? resolveUsdPrice(stock.ltpUsd, stock.ltp, safeFx)
    : (optNum(stock.ltp) ?? 0);
  const defaultPaperSide = stock.signal === 'Sell' || stock.signal === 'Strong Sell' ? 'SELL' : 'BUY';
  const defaultPaperQty = nativeLtp > 0 ? Math.max(1, Math.round((isUsStock ? 300 : 25000) / nativeLtp)) : 1;

  const [showPaperLog, setShowPaperLog] = useState(false);
  const [paperBusy, setPaperBusy] = useState(false);
  const paperBusyRef = useRef(false);
  const mountedRef = useMountedRef();
  const [paperSide, setPaperSide] = useState(defaultPaperSide);
  const [paperDate, setPaperDate] = useState(() => getIstToday());
  const [paperQty, setPaperQty] = useState(String(defaultPaperQty));
  const [paperPrice, setPaperPrice] = useState(() => (nativeLtp > 0 ? String(Number(nativeLtp).toFixed(2)) : ''));
  const [paperCadence, setPaperCadence] = useState('weekly');
  const [paperNote, setPaperNote] = useState('');
  const paperDirtyRef = useRef({ side: false, qty: false, price: false, note: false });

  useEffect(() => {
    paperDirtyRef.current = { side: false, qty: false, price: false, note: false };
    setPaperSide(stock.signal === 'Sell' || stock.signal === 'Strong Sell' ? 'SELL' : 'BUY');
    setPaperDate(getIstToday());
    setPaperQty(String(defaultPaperQty));
    setPaperPrice(nativeLtp > 0 ? String(Number(nativeLtp).toFixed(2)) : '');
    setPaperNote(stock.signal ? `${stock.signal}${stock.score != null ? ` (${stock.score}/100)` : ''}` : '');
    setShowPaperLog(false);
  }, [stock.sym, isUsStock]);

  // Allow async index hydration to populate untouched paper-trade defaults without clobbering user edits
  useEffect(() => {
    if (!paperDirtyRef.current.side) {
      setPaperSide(stock.signal === 'Sell' || stock.signal === 'Strong Sell' ? 'SELL' : 'BUY');
    }
    if (!paperDirtyRef.current.qty && nativeLtp > 0) {
      setPaperQty(String(defaultPaperQty));
    }
    if (!paperDirtyRef.current.price && nativeLtp > 0) {
      setPaperPrice(String(Number(nativeLtp).toFixed(2)));
    }
    if (!paperDirtyRef.current.note && stock.signal) {
      setPaperNote(`${stock.signal}${stock.score != null ? ` (${stock.score}/100)` : ''}`);
    }
  }, [nativeLtp, defaultPaperQty, stock.signal, stock.score]);

  const submitPaperTrade = async (e) => {
    e.preventDefault();
    if (paperBusyRef.current) return;
    paperBusyRef.current = true;
    setPaperBusy(true);
    try {
      const symClean = isUsStock ? String(stock.sym || '').replace(/\.US$/i, '') : String(stock.sym || '');
      const toNat = (v) => {
        const n = optNum(v);
        return n != null && n > 0 ? Number((isUsStock ? n / safeFx : n).toFixed(2)) : null;
      };
      const entryN = optNum(paperPrice) ?? nativeLtp;
      const slLong = toNat(activeSl);
      const s1Nat = toNat(stock.s1 ?? stock.tech?.s1);
      const r1Nat = toNat(stock.r1 ?? stock.tech?.r1);
      const nativeSl = paperSide === 'SELL'
        ? (r1Nat != null && r1Nat > entryN ? r1Nat : null)
        : (slLong != null && slLong < entryN ? slLong : null);
      const nativeTgt = paperSide === 'SELL'
        ? (s1Nat != null && s1Nat < entryN ? s1Nat : (slLong != null && slLong < entryN ? slLong : null))
        : (r1Nat != null && r1Nat > entryN ? r1Nat : null);
      const r = await apiPost('/api/labs/paper/order', {
        sym: symClean,
        market: isUsStock ? 'US' : 'IN',
        side: paperSide,
        entryDate: paperDate,
        qty: paperQty,
        entryPrice: paperPrice,
        signalAtEntry: stock.signal || 'Manual',
        scoreAtEntry: stock.score,
        fundScoreAtEntry: stock.fundScore,
        techScoreAtEntry: stock.techScore,
        reviewCadence: paperCadence,
        sl: nativeSl,
        target: nativeTgt,
        note: paperNote,
      });
      if (!mountedRef.current) return;
      if (r?.ok) {
        setShowPaperLog(false);
        onPaperTradeSaved?.();
        onToast?.(`Logged paper ${paperSide} for ${symClean} — track weekly/monthly in Risk & Labs → Paper Lab`);
      } else if (!r?.aborted) {
        onToast?.(r?.error || 'Could not log paper trade');
      }
    } finally {
      paperBusyRef.current = false;
      if (mountedRef.current) setPaperBusy(false);
    }
  };
  const fmtSlVal = (v) => {
    const n = optNum(v);
    if (n == null || n <= 0) return '';
    return String(Number((showUsd ? n / safeFx : n).toFixed(2)));
  };
  const [slDraft, setSlDraft] = useState(() => fmtSlVal(activeSl));
  const slFocusedRef = useRef(false);
  const slDirtyRef = useRef(false);
  useEffect(() => {
    if (!slFocusedRef.current) {
      slDirtyRef.current = false;
      setSlDraft(fmtSlVal(activeSl));
    }
  }, [stock.sym, isUsStock, activeSl, showUsd, safeFx]);
  useEffect(() => {
    slFocusedRef.current = false;
    slDirtyRef.current = false;
    setSlDraft(fmtSlVal(activeSl));
  }, [stock.sym, isUsStock]);

  const stateKey = stateKeyProp || stock.sym;
  const skipNextSlBlurRef = useRef(false);

  const commitSl = () => {
    const curDisp = fmtSlVal(activeSl);
    if (!slDirtyRef.current) {
      setSlDraft(curDisp);
      return;
    }
    slDirtyRef.current = false;
    const raw = slDraft.trim();
    if (!raw) {
      setSlDraft(curDisp);
      return;
    }
    const v = Number(raw);
    const roundedDisp = Number.isFinite(v) && v > 0 ? Number(v.toFixed(2)) : 0;
    if (roundedDisp > 0) {
      if (curDisp !== '' && Math.abs(roundedDisp - Number(curDisp)) < 0.005) {
        setSlDraft(curDisp);
        return;
      }
      const nextInr = showUsd ? Number((roundedDisp * safeFx).toFixed(2)) : roundedDisp;
      if (nextInr > 0 && Math.abs(nextInr - (Number(activeSl) || 0)) > 0.005) {
        onUpdateSl(stateKey, nextInr);
      } else {
        setSlDraft(curDisp);
      }
    } else {
      setSlDraft(curDisp);
    }
  };

  return (
    <>
      {/* Stop-loss override & personal notes */}
      <section className="drawer-section">
        <h3>Custom stop-loss and tracking</h3>
        <div className="toolbar-group" style={{ marginBottom: 12 }}>
          <div className="field">
            <label htmlFor="drawer-sl">Closing stop-loss ({showUsd ? '$' : '₹'})</label>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
              <input
                id="drawer-sl"
                type="number"
                min="0.01"
                step="any"
                className="input num"
                value={slDraft}
                style={{ width: 120 }}
                onFocus={() => {
                  slFocusedRef.current = true;
                  slDirtyRef.current = false;
                  skipNextSlBlurRef.current = false;
                }}
                onChange={(e) => {
                  slDirtyRef.current = true;
                  skipNextSlBlurRef.current = false;
                  setSlDraft(e.target.value);
                }}
                onBlur={() => {
                  slFocusedRef.current = false;
                  if (skipNextSlBlurRef.current) {
                    skipNextSlBlurRef.current = false;
                    return;
                  }
                  commitSl();
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    skipNextSlBlurRef.current = true;
                    slFocusedRef.current = false;
                    commitSl();
                    e.currentTarget.blur();
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    skipNextSlBlurRef.current = true;
                    slFocusedRef.current = false;
                    slDirtyRef.current = false;
                    setSlDraft(fmtSlVal(activeSl));
                    e.currentTarget.blur();
                  }
                }}
              />
              {customSl != null && (
                <button type="button" className="btn" onClick={() => onResetSl(stateKey)}>
                  <RotateCcw size={13} /> Reset ({fp(defaultSl)})
                </button>
              )}
            </div>
          </div>
          {isOwnedHolding && !isUsStock && (
            <label className="check-label" style={{ marginTop: 6 }}>
              <input
                type="checkbox"
                checked={isStub}
                onChange={() => onToggleStub(stock.sym)}
              />
              Keep as shareholder-quota IPO stub
            </label>
          )}
        </div>
        <div className="field">
          <label htmlFor="drawer-note">Personal note (saved automatically)</label>
          <textarea
            id="drawer-note"
            className="textarea"
            placeholder="Add your thesis, exit condition, or tax-harvest plan..."
            value={personalNote}
            onChange={(e) => setPersonalNote(e.target.value)}
            onBlur={() => {
              if (personalNote !== savedNote) onUpdateNote(stateKey, personalNote);
            }}
          />
        </div>
      </section>

      {/* Action composer */}
      <section className="drawer-section">
        <h3>{isUsStock ? 'Queue action for US broker' : 'Queue action for Zerodha Kite'}</h3>
        <form onSubmit={onSubmit}>
          <div className="form-grid">
            <div className="field full">
              <label htmlFor="act-type">Action type</label>
              <select
                id="act-type"
                className="select"
                value={actionType}
                onChange={(e) => setActionType(e.target.value)}
              >
                <option value="Set Price Alert">Set Price Alert (non-binding)</option>
                {!isOwnedHolding ? (
                  <>
                    <option value="Set Buy GTT (CNC)">Set Buy GTT (CNC)</option>
                    <option value="Buy (CNC)">Buy (CNC)</option>
                  </>
                ) : (
                  <>
                    <option value="Set GTT Stop-Loss (CNC)">
                      {stock.pnl > 0 ? 'Set Trailing GTT Stop-Loss (CNC)' : 'Set GTT Stop-Loss (CNC)'}
                    </option>
                    {stock.pnl > 0 ? (
                      <option value="Book Profit (Sell CNC)">Book Profit (Sell CNC)</option>
                    ) : (
                      <option value="Tax-Loss Harvest (Sell CNC)">Tax-Loss Harvest (Sell CNC)</option>
                    )}
                    <option value="Exit / Sell (CNC)">Exit / Sell (CNC)</option>
                    <option value="Trim 50% (Sell CNC)">Trim 50% (Sell CNC)</option>
                  </>
                )}
              </select>
            </div>

            <div className="field">
              <label htmlFor="act-qty">{!isOwnedHolding ? 'Quantity' : `Quantity (max ${stock.qty})`}</label>
              <input
                id="act-qty"
                type="number"
                min={isUsStock ? 0.0001 : 1}
                step={isUsStock ? 'any' : 1}
                max={!isOwnedHolding ? undefined : stock.qty}
                className="input num"
                value={qty}
                onChange={(e) => setQty(e.target.value)}
              />
            </div>

            <div className="field">
              <label htmlFor="act-trigger">
                {actionType.includes('GTT') || actionType.includes('Alert') ? `Trigger price (${showUsd ? '$' : '₹'})` : `Reference price (${showUsd ? '$' : '₹'})`}
              </label>
              <input
                id="act-trigger"
                type="number"
                min="0.01"
                step="any"
                className="input num"
                value={triggerPrice}
                onChange={(e) => setTriggerPrice(e.target.value)}
              />
            </div>

            {actionType.includes('GTT') && (
              <div className="field full">
                <label htmlFor="act-limit">
                  GTT limit price ({showUsd ? '$' : '₹'}, {actionType.includes('Buy') ? '~0.5% above trigger to improve fill' : '~0.8% below trigger to improve fill'})
                </label>
                <input
                  id="act-limit"
                  type="number"
                  min="0.01"
                  step="any"
                  className="input num"
                  value={limitPrice}
                  onChange={(e) => setLimitPrice(e.target.value)}
                />
              </div>
            )}

            <div className="field full">
              <label htmlFor="act-note">Note for queue / MCP prompt</label>
              <input
                id="act-note"
                type="text"
                className="input"
                placeholder="Optional reason or condition"
                value={actionNote}
                onChange={(e) => setActionNote(e.target.value)}
              />
            </div>
          </div>

          <div className="action-row">
            <button type="submit" className="btn btn-primary">
              <Plus size={14} /> Add to action queue
            </button>
            <button
              type="button"
              className={`btn ${showPaperLog ? 'btn-primary' : ''}`}
              aria-expanded={showPaperLog}
              onClick={() => setShowPaperLog((v) => !v)}
            >
              <Briefcase size={14} /> Paper trade signal
            </button>
            {onOpenChart && (
              <button
                type="button"
                className="btn"
                onClick={() => onOpenChart(stock.sym, isUsStock ? 'US' : 'IN')}
              >
                <LineChart size={14} /> Full daily chart
              </button>
            )}
            {!isUsStock && (
              <a
                href={kiteHoldingsUrl()}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-ghost"
              >
                Kite holdings <ExternalLink size={13} />
              </a>
            )}
          </div>
        </form>

        {showPaperLog && (
          <form
            onSubmit={submitPaperTrade}
            style={{
              marginTop: 12,
              padding: 12,
              borderRadius: 10,
              border: '1px solid var(--border)',
              background: 'var(--surface-2)',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <strong style={{ fontSize: 'var(--text-sm)', display: 'flex', alignItems: 'center', gap: 6 }}>
                <Briefcase size={14} style={{ color: 'var(--accent)' }} />
                Log in Paper Trading ({stock.signal || 'Manual'}{stock.score != null ? ` · ${stock.score}/100` : ''})
              </strong>
              <span className="muted" style={{ fontSize: 'var(--text-xs)' }}>
                Tracks weekly/monthly Right vs. Wrong P&amp;L in Paper Lab
              </span>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))', gap: 6 }}>
              <select
                className="select"
                aria-label="Paper trade side"
                value={paperSide}
                onChange={(e) => {
                  paperDirtyRef.current.side = true;
                  setPaperSide(e.target.value);
                }}
                style={{ fontWeight: 700, color: paperSide === 'SELL' ? 'var(--loss)' : 'var(--profit)' }}
              >
                <option value="BUY">BUY (Long)</option>
                <option value="SELL">SELL (Short / Avoid)</option>
              </select>
              <input className="input" type="date" aria-label="Signal or entry date" max={getIstToday()} value={paperDate} onChange={(e) => setPaperDate(e.target.value)} required title="Signal / entry date" />
              <input className="input num" type="number" min="0.0001" step="any" aria-label="Paper trade quantity" placeholder="Qty" value={paperQty} onChange={(e) => { paperDirtyRef.current.qty = true; setPaperQty(e.target.value); }} required />
              <input className="input num" type="number" min="0.01" step="any" aria-label="Paper trade entry price" placeholder={isUsStock ? 'Price ($)' : 'Price (₹)'} value={paperPrice} onChange={(e) => { paperDirtyRef.current.price = true; setPaperPrice(e.target.value); }} required />
              <select className="select" aria-label="Paper trade review cadence" value={paperCadence} onChange={(e) => setPaperCadence(e.target.value)}>
                <option value="weekly">Weekly review</option>
                <option value="monthly">Monthly review</option>
              </select>
            </div>
            <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
              <input
                className="input"
                style={{ flex: 1, minWidth: 160 }}
                aria-label="Paper trade thesis or note"
                placeholder="Thesis or signal note..."
                value={paperNote}
                onChange={(e) => { paperDirtyRef.current.note = true; setPaperNote(e.target.value); }}
              />
              <button
                type="submit"
                className="btn btn-primary"
                disabled={paperBusy}
                style={paperSide === 'SELL' ? { background: 'var(--loss)', borderColor: 'var(--loss)', color: 'var(--on-loss)' } : undefined}
              >
                <Plus size={14} /> Save Paper {paperSide}
              </button>
            </div>
          </form>
        )}
      </section>
    </>
  );
}
