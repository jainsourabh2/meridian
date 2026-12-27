import React from 'react';
import { CheckCircle2, ClipboardCheck, Plus } from 'lucide-react';
import { fmtInr, fmtInrExact, fmtLakh, fmtPct, fmtUsd } from '../utils/format';
import { SidePill } from './PaperTradePills';

export const PAPER_SIGNALS = ['Strong Buy', 'Buy', 'Hold', 'Sell', 'Strong Sell', 'Manual'];

export function PaperSandboxKpis({ activePf }) {
  if (!activePf) return null;
  return (
    <div className="admin-kpis num">
      <div className="admin-kpi">
        <span>Total Virtual Equity</span>
        <strong>{fmtLakh(activePf.totalEquityInr)}</strong>
        <small>Started {fmtLakh(activePf.initialCash)}</small>
      </div>
      <div className="admin-kpi">
        <span>Total Return</span>
        <strong className={activePf.totalPnlInr >= 0 ? 'pos' : 'neg'}>{fmtInr(activePf.totalPnlInr, true)}</strong>
        <small>{fmtPct(activePf.totalReturnPct, true)}</small>
      </div>
      <div className="admin-kpi">
        <span>Signal Hit Rate</span>
        <strong className={activePf.hitRatePct != null && activePf.hitRatePct >= 50 ? 'pos' : activePf.hitRatePct != null ? 'neg' : ''}>
          {activePf.hitRatePct != null ? `${activePf.hitRatePct}%` : '—'}
        </strong>
        <small>{activePf.rightCount || 0} Right ✓ · {activePf.wrongCount || 0} Wrong ✗</small>
      </div>
      <div className="admin-kpi">
        <span>Available Cash</span>
        <strong>{fmtLakh(activePf.cash)}</strong>
        <small>Deployed {fmtLakh(activePf.openValInr)}</small>
      </div>
      <div className="admin-kpi">
        <span>Positions &amp; Follow-Ups</span>
        <strong>{activePf.openCount} Open · {activePf.closedCount} Closed</strong>
        <small className={activePf.dueCount > 0 ? 'warn-text' : ''}>
          {activePf.dueCount > 0 ? `${activePf.dueCount} due for review` : `Realized ${fmtInr(activePf.realizedPnlInr, true)}`}
        </small>
      </div>
    </div>
  );
}

export function PaperCheckinStrip({ trade, form, todayIso, busy, onChange, onSubmit, onCancel }) {
  if (!trade) return null;
  return (
    <form
      onSubmit={onSubmit}
      style={{
        padding: 12,
        borderRadius: 10,
        border: '1px solid var(--accent)',
        background: 'var(--accent-soft)',
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6, fontSize: 'var(--text-sm)', fontWeight: 600 }}>
          <ClipboardCheck size={15} style={{ color: 'var(--accent)' }} />
          Log Weekly / Monthly Follow-Up Check-In for <SidePill side={trade.side} /> {trade.sym}
          <span className="muted" style={{ fontWeight: 400, fontSize: 'var(--text-xs)' }}>
            (Entry {trade.entryDate} @ {trade.market === 'US' ? fmtUsd(trade.entryPrice) : fmtInrExact(trade.entryPrice)})
          </span>
        </div>
        <button type="button" className="btn btn-ghost" style={{ padding: '2px 8px', fontSize: 'var(--text-xs)' }} onClick={onCancel}>
          Cancel
        </button>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 8 }}>
        <input className="input" type="date" aria-label="Follow-up check-in date" min={trade.entryDate} max={todayIso} value={form.date} onChange={(e) => onChange((f) => ({ ...f, date: e.target.value }))} required title="Follow-up date" />
        <input
          className="input num"
          type="number"
          min="0.01"
          step="any"
          aria-label="Check-in price"
          placeholder={trade.market === 'US' ? 'Check-in price ($)' : 'Check-in price (₹)'}
          value={form.price}
          onChange={(e) => onChange((f) => ({ ...f, price: e.target.value }))}
          required
        />
        <input
          className="input"
          aria-label="Follow-up review note"
          placeholder="Review note (e.g. Week 2 check: signal still intact)"
          value={form.note}
          onChange={(e) => onChange((f) => ({ ...f, note: e.target.value }))}
        />
        <button type="submit" className="btn btn-primary" disabled={busy}>
          <CheckCircle2 size={14} /> Save Check-In
        </button>
      </div>
    </form>
  );
}

export function PaperCloseStrip({ trade, form, todayIso, busy, onChange, onSubmit, onCancel }) {
  if (!trade) return null;
  return (
    <form
      onSubmit={onSubmit}
      style={{
        padding: 12,
        borderRadius: 10,
        border: '1px solid var(--border-strong)',
        background: 'var(--surface-2)',
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6, fontSize: 'var(--text-sm)', fontWeight: 600 }}>
          <CheckCircle2 size={15} style={{ color: 'var(--profit)' }} />
          Close Paper <SidePill side={trade.side} /> {trade.sym}
          <span className="muted" style={{ fontWeight: 400, fontSize: 'var(--text-xs)' }}>
            (Opened {trade.entryDate} @ {trade.market === 'US' ? fmtUsd(trade.entryPrice) : fmtInrExact(trade.entryPrice)})
          </span>
        </div>
        <button type="button" className="btn btn-ghost" style={{ padding: '2px 8px', fontSize: 'var(--text-xs)' }} onClick={onCancel}>
          Cancel
        </button>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8 }}>
        <input className="input" type="date" aria-label="Paper trade exit date" min={trade.entryDate} max={todayIso} value={form.exitDate} onChange={(e) => onChange((f) => ({ ...f, exitDate: e.target.value }))} required title="Exit date" />
        <input
          className="input num"
          type="number"
          min="0.01"
          step="any"
          aria-label="Paper trade exit price"
          placeholder={trade.market === 'US' ? 'Exit price ($)' : 'Exit price (₹)'}
          value={form.exitPrice}
          onChange={(e) => onChange((f) => ({ ...f, exitPrice: e.target.value }))}
          required
        />
        <button type="submit" className="btn btn-primary" disabled={busy}>
          <CheckCircle2 size={14} /> Confirm Close &amp; Lock Verdict
        </button>
      </div>
    </form>
  );
}

export function PaperOrderEntryForm({
  ordForm,
  setOrdForm,
  todayIso,
  busy,
  slTargetHint,
  qtyInputRef,
  onSymChange,
  onMarketChange,
  onSubmit,
}) {
  const handleSideChange = (nextSide) => {
    setOrdForm((f) => {
      const px = Number(f.entryPrice);
      const slN = Number(f.sl);
      const tgtN = Number(f.target);
      let nextSl = f.sl;
      let nextTgt = f.target;
      if (Number.isFinite(px) && px > 0) {
        const inverted = nextSide === 'SELL'
          ? ((Number.isFinite(slN) && slN > 0 && slN < px) || (Number.isFinite(tgtN) && tgtN > 0 && tgtN > px))
          : ((Number.isFinite(slN) && slN > 0 && slN > px) || (Number.isFinite(tgtN) && tgtN > 0 && tgtN < px));
        if (inverted) {
          nextSl = f.target;
          nextTgt = f.sl;
        }
        const checkSl = Number(nextSl);
        const checkTgt = Number(nextTgt);
        if (nextSide === 'SELL') {
          if (Number.isFinite(checkSl) && checkSl > 0 && checkSl <= px) nextSl = '';
          if (Number.isFinite(checkTgt) && checkTgt > 0 && checkTgt >= px) nextTgt = '';
        } else {
          if (Number.isFinite(checkSl) && checkSl > 0 && checkSl >= px) nextSl = '';
          if (Number.isFinite(checkTgt) && checkTgt > 0 && checkTgt <= px) nextTgt = '';
        }
      }
      return {
        ...f,
        side: nextSide,
        sl: nextSl,
        target: nextTgt,
        signalAtEntry:
          nextSide === 'SELL' && (f.signalAtEntry === 'Buy' || f.signalAtEntry === 'Strong Buy')
            ? 'Sell'
            : nextSide === 'BUY' && (f.signalAtEntry === 'Sell' || f.signalAtEntry === 'Strong Sell')
              ? 'Buy'
              : f.signalAtEntry,
      };
    });
  };

  return (
    <form
      onSubmit={onSubmit}
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        padding: 12,
        border: '1px solid var(--border)',
        borderRadius: 10,
        background: 'var(--surface)',
      }}
    >
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(112px, 1fr))', gap: 6 }}>
        <select
          className="select"
          aria-label="Paper trade side"
          value={ordForm.side}
          onChange={(e) => handleSideChange(e.target.value)}
          title="Paper trade direction"
          style={{
            fontWeight: 700,
            color: ordForm.side === 'SELL' ? 'var(--loss)' : 'var(--profit)',
          }}
        >
          <option value="BUY">BUY (Long)</option>
          <option value="SELL">SELL (Short / Avoid)</option>
        </select>
        <input className="input" aria-label="Paper trade stock symbol" placeholder="Symbol (e.g. TCS)" value={ordForm.sym} onChange={(e) => onSymChange(e.target.value)} required />
        <select className="select" aria-label="Paper trade market" value={ordForm.market} onChange={(e) => onMarketChange(e.target.value)} title="Market">
          <option value="IN">IN (₹)</option>
          <option value="US">US ($)</option>
        </select>
        <input className="input" type="date" aria-label="Paper trade entry date" max={todayIso} value={ordForm.entryDate} onChange={(e) => setOrdForm((f) => ({ ...f, entryDate: e.target.value }))} required title="Signal / entry date (supports past dates)" />
        <input ref={qtyInputRef} className="input num" type="number" min="0.0001" step="any" aria-label="Paper trade quantity" placeholder="Qty" value={ordForm.qty} onChange={(e) => setOrdForm((f) => ({ ...f, qty: e.target.value }))} required />
        <input
          className="input num"
          type="number"
          min="0.01"
          step="any"
          aria-label="Paper trade entry price"
          placeholder={ordForm.market === 'US' ? 'Entry px ($)' : 'Entry px (₹)'}
          value={ordForm.entryPrice}
          onChange={(e) => setOrdForm((f) => ({ ...f, entryPrice: e.target.value }))}
          required
        />
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(115px, 1fr))', gap: 6 }}>
        <select className="select" aria-label="Signal at entry" value={ordForm.signalAtEntry} onChange={(e) => setOrdForm((f) => ({ ...f, signalAtEntry: e.target.value }))} title="Signal at entry">
          {PAPER_SIGNALS.map((s) => <option key={s} value={s}>Signal: {s}</option>)}
        </select>
        <select className="select" aria-label="Follow-up review cadence" value={ordForm.reviewCadence} onChange={(e) => setOrdForm((f) => ({ ...f, reviewCadence: e.target.value }))} title="Follow-up cadence">
          <option value="weekly">Review: Weekly</option>
          <option value="monthly">Review: Monthly</option>
        </select>
        <input className="input num" type="number" min="0" step="any" aria-label="Paper trade stop-loss" placeholder="Stop-Loss" value={ordForm.sl} onChange={(e) => setOrdForm((f) => ({ ...f, sl: e.target.value }))} />
        <input className="input num" type="number" min="0" step="any" aria-label="Paper trade target price" placeholder="Target" value={ordForm.target} onChange={(e) => setOrdForm((f) => ({ ...f, target: e.target.value }))} />
        <input className="input" aria-label="Paper trade thesis or note" placeholder="Signal thesis / note" value={ordForm.note} onChange={(e) => setOrdForm((f) => ({ ...f, note: e.target.value }))} />
        <button
          type="submit"
          className="btn btn-primary"
          disabled={busy}
          style={ordForm.side === 'SELL' ? { background: 'var(--loss)', borderColor: 'var(--loss)', color: 'var(--on-loss)' } : undefined}
        >
          <Plus size={14} /> Log Paper {ordForm.side}
        </button>
      </div>

      {slTargetHint && (
        <div className="warn-text" role="alert" style={{ fontSize: 'var(--text-xs)' }}>
          {slTargetHint}
        </div>
      )}

      {ordForm.side === 'SELL' && (
        <div className="muted" style={{ fontSize: 'var(--text-xs)' }}>
          <strong>SELL signal mode:</strong> Profits (and is marked <strong>Right ✓</strong>) if price drops below entry — ideal for auditing whether a Sell / Strong Sell signal saved you from losses.
        </div>
      )}
    </form>
  );
}
