import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import {
  Briefcase,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  Plus,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { apiDelete, apiGet, apiPost } from '../utils/api';
import LoadErrorBanner from './LoadErrorBanner';
import { fmtInr, fmtInrExact, fmtPct, fmtUsd, isUsHolding, resolveUsdPrice, signalClass } from '../utils/format';
import { getIstToday, safePositiveFx } from '../utils/planningMath';
import { optNum } from '../utils/safePrimitives';
import {
  PAPER_SIGNALS as SIGNALS,
  PaperCheckinStrip,
  PaperCloseStrip,
  PaperOrderEntryForm,
  PaperSandboxKpis,
} from './PaperTradeForms';
import { CheckpointPills, SidePill, VerdictPill } from './PaperTradePills';

const SignalPickerStrip = lazy(() => import('./PaperSignalAuditViews').then((m) => ({ default: m.SignalPickerStrip })));
const WeeklyMonthlyFollowUpView = lazy(() => import('./PaperSignalAuditViews').then((m) => ({ default: m.WeeklyMonthlyFollowUpView })));
const SignalAccuracyScorecardView = lazy(() => import('./PaperSignalAuditViews').then((m) => ({ default: m.SignalAccuracyScorecardView })));

const STRATEGIES = [
  ['signals', 'Signal Audit (Buy & Sell)'],
  ['general', 'General Sandbox'],
  ['core', 'Core Compounders'],
  ['momentum', 'Momentum / Breakout'],
  ['swing', 'Swing / Technical'],
  ['value', 'Deep Value'],
  ['us_growth', 'US Growth'],
  ['dividend', 'Dividend Income'],
];

const TRADE_FILTERS = [
  ['ALL', 'All'],
  ['OPEN', 'Open'],
  ['CLOSED', 'Closed'],
  ['BUY', 'BUY'],
  ['SELL', 'SELL'],
  ['RIGHT', 'Right ✓'],
  ['WRONG', 'Wrong ✗'],
  ['DUE', 'Due Review'],
];

const EMPTY_PF = { name: '', strategy: 'signals', initialCash: '1000000', notes: '' };
const makeEmptyOrder = (todayIso) => ({
  sym: '',
  market: 'IN',
  side: 'BUY',
  entryDate: todayIso || getIstToday(),
  qty: '',
  entryPrice: '',
  signalAtEntry: 'Buy',
  scoreAtEntry: '',
  fundScoreAtEntry: '',
  techScoreAtEntry: '',
  reviewCadence: 'weekly',
  sl: '',
  target: '',
  note: '',
});

export default function PaperTradingPanel({ holdings = [], fxRate = 86, refreshEpoch = 0, onToast }) {
  const [portfolios, setPortfolios] = useState([]);
  const [trades, setTrades] = useState([]);
  const [signalCandidates, setSignalCandidates] = useState([]);
  const [todayIso, setTodayIso] = useState(() => getIstToday());
  const [activeId, setActiveId] = useState('');
  const [viewMode, setViewMode] = useState('positions');
  const [tradeFilter, setTradeFilter] = useState('ALL');
  const [showPicker, setShowPicker] = useState(false);

  const [pfForm, setPfForm] = useState(EMPTY_PF);
  const [ordForm, setOrdForm] = useState(() => makeEmptyOrder(getIstToday()));
  const [showNewPf, setShowNewPf] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [retrySeq, setRetrySeq] = useState(0);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [confirmDelId, setConfirmDelId] = useState('');

  // Inline Check-in modal/strip state
  const [checkinTrade, setCheckinTrade] = useState(null);
  const [checkinForm, setCheckinForm] = useState({ date: '', price: '', note: '' });

  // Inline Close strip state (customizable exit date & exit price)
  const [closeTrade, setCloseTrade] = useState(null);
  const [closeForm, setCloseForm] = useState({ exitDate: '', exitPrice: '' });

  const qtyInputRef = useRef(null);
  const autoFilledSymRef = useRef('');
  const mountedRef = useRef(true);

  const safeFx = safePositiveFx(fxRate, 86);

  const hydrate = (r) => {
    if (!r?.ok) return;
    setLoadError('');
    const pfs = r.portfolios || [];
    setPortfolios(pfs);
    setTrades(r.trades || []);
    if (Array.isArray(r.signalCandidates)) setSignalCandidates(r.signalCandidates);
    if (r.todayIso) setTodayIso(r.todayIso);
    setActiveId((prev) => (prev && pfs.some((p) => p.id === prev) ? prev : (pfs[0]?.id || '')));
  };

  useEffect(() => {
    mountedRef.current = true;
    let alive = true;
    setLoading(true);
    setLoadError('');
    apiGet('/api/labs/paper', (refreshEpoch > 0 || retrySeq > 0) ? { fresh: true } : undefined).then((r) => {
      if (!alive) return;
      if (r?.ok) {
        hydrate(r);
        if ((r.trades || []).length === 0) setShowPicker(true);
      } else if (!r?.aborted) {
        const msg = r?.error || 'Could not load paper trading sandboxes';
        setLoadError(msg);
        onToast?.(msg);
      }
      setLoading(false);
    });
    return () => { alive = false; mountedRef.current = false; };
  }, [refreshEpoch, retrySeq]);

  const activePf = useMemo(() => portfolios.find((p) => p.id === activeId) || null, [portfolios, activeId]);
  const pfTrades = useMemo(() => trades.filter((t) => t.portfolioId === activeId), [trades, activeId]);

  const filteredTrades = useMemo(() => {
    return pfTrades.filter((t) => {
      if (tradeFilter === 'OPEN') return t.status === 'open';
      if (tradeFilter === 'CLOSED') return t.status === 'closed';
      if (tradeFilter === 'BUY') return t.side !== 'SELL';
      if (tradeFilter === 'SELL') return t.side === 'SELL';
      if (tradeFilter === 'RIGHT') return t.verdict === 'right';
      if (tradeFilter === 'WRONG') return t.verdict === 'wrong';
      if (tradeFilter === 'DUE') return Boolean(t.reviewDue);
      return true;
    });
  }, [pfTrades, tradeFilter]);

  const createSandbox = async (e) => {
    e.preventDefault();
    if (busyRef.current) return;
    const cleanName = String(pfForm.name || '').trim();
    if (!cleanName) {
      onToast?.('Enter a sandbox name');
      return;
    }
    busyRef.current = true;
    setBusy(true);
    try {
      const r = await apiPost('/api/labs/paper', { ...pfForm, name: cleanName, notes: String(pfForm.notes || '').trim() });
      if (!mountedRef.current) return;
      if (r?.ok) {
        hydrate(r);
        setActiveId(r.id);
        setCloseTrade(null);
        setCheckinTrade(null);
        setPfForm(EMPTY_PF);
        setShowNewPf(false);
        setShowPicker(true);
        onToast?.('Created paper-trading sandbox');
      } else if (!r?.aborted) {
        onToast?.(r?.error || 'Could not create sandbox');
      }
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setBusy(false);
    }
  };

  const deleteSandbox = async (id) => {
    if (busyRef.current) return;
    if (confirmDelId !== id) {
      setConfirmDelId(id);
      return;
    }
    busyRef.current = true;
    setBusy(true);
    try {
      const r = await apiDelete(`/api/labs/paper?id=${encodeURIComponent(id)}`);
      if (!mountedRef.current) return;
      if (r?.ok) {
        setConfirmDelId('');
        setCloseTrade(null);
        setCheckinTrade(null);
        hydrate(r);
        onToast?.('Deleted paper sandbox');
      } else if (!r?.aborted) {
        onToast?.(r?.error || 'Could not delete sandbox');
      }
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setBusy(false);
    }
  };

  const slTargetHint = useMemo(() => {
    const px = optNum(ordForm.entryPrice);
    if (px == null || px <= 0) return '';
    const slN = optNum(ordForm.sl);
    const tgtN = optNum(ordForm.target);
    if (ordForm.side === 'SELL') {
      if (slN != null && slN > 0 && slN <= px) {
        return 'For SELL orders, Stop-Loss should be above Entry price.';
      }
      if (tgtN != null && tgtN > 0 && tgtN >= px) {
        return 'For SELL orders, Target should be below Entry price.';
      }
    } else {
      if (slN != null && slN > 0 && slN >= px) {
        return 'For BUY orders, Stop-Loss should be below Entry price.';
      }
      if (tgtN != null && tgtN > 0 && tgtN <= px) {
        return 'For BUY orders, Target should be above Entry price.';
      }
    }
    return '';
  }, [ordForm.entryPrice, ordForm.sl, ordForm.target, ordForm.side]);

  const placeOrder = async (e) => {
    e.preventDefault();
    if (!activeId || busyRef.current) return;
    const rawSym = String(ordForm.sym || '').trim().toUpperCase();
    const hasUsSuffix = /\.US$/i.test(rawSym);
    const effectiveMarket = hasUsSuffix ? 'US' : (ordForm.market === 'US' ? 'US' : 'IN');
    const cleanSym = effectiveMarket === 'US' ? rawSym.replace(/\.US$/i, '') : rawSym;
    const qtyNum = optNum(ordForm.qty);
    const pxNum = optNum(ordForm.entryPrice);
    if (!cleanSym) {
      onToast?.('Enter a valid ticker symbol');
      return;
    }
    if (qtyNum == null || qtyNum <= 0 || pxNum == null || pxNum <= 0) {
      onToast?.('Enter positive quantity and entry price');
      return;
    }
    if (slTargetHint) {
      onToast?.(slTargetHint);
      return;
    }
    busyRef.current = true;
    setBusy(true);
    try {
      const r = await apiPost('/api/labs/paper/order', { ...ordForm, sym: cleanSym, market: effectiveMarket, portfolioId: activeId });
      if (!mountedRef.current) return;
      if (r?.ok) {
        hydrate(r);
        const sideLabel = ordForm.side === 'SELL' ? 'SELL' : 'BUY';
        setOrdForm(makeEmptyOrder(todayIso));
        onToast?.(`Logged paper ${sideLabel} in ${cleanSym} (${ordForm.signalAtEntry})`);
      } else if (!r?.aborted) {
        onToast?.(r?.error || 'Could not place paper order');
      }
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setBusy(false);
    }
  };

  const openClosePrompt = (t) => {
    const rawLive = optNum(t.livePrice);
    const px = rawLive != null && rawLive > 0 ? rawLive : optNum(t.entryPrice);
    setCheckinTrade(null);
    setCloseTrade(t);
    setCloseForm({
      exitDate: todayIso || getIstToday(),
      exitPrice: px != null && px > 0 ? String(px.toFixed(2)) : '',
    });
  };

  const submitClose = async (e) => {
    e.preventDefault();
    if (!closeTrade || busyRef.current) return;
    const exitPx = optNum(closeForm.exitPrice);
    if (exitPx == null || exitPx <= 0) {
      onToast?.('Enter a valid positive exit price');
      return;
    }
    busyRef.current = true;
    setBusy(true);
    try {
      const r = await apiPost('/api/labs/paper/close', {
        id: closeTrade.id,
        exitPrice: exitPx,
        exitDate: closeForm.exitDate,
      });
      if (!mountedRef.current) return;
      if (r?.ok) {
        hydrate(r);
        onToast?.(`Closed paper ${closeTrade.side} ${closeTrade.sym} at ${closeTrade.market === 'US' ? fmtUsd(exitPx) : fmtInrExact(exitPx)}`);
        setCloseTrade(null);
      } else if (!r?.aborted) {
        onToast?.(r?.error || 'Could not close trade');
      }
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setBusy(false);
    }
  };

  const openCheckinPrompt = (t) => {
    const rawLive = optNum(t.livePrice);
    const px = rawLive != null && rawLive > 0 ? rawLive : optNum(t.entryPrice);
    setCloseTrade(null);
    setCheckinTrade(t);
    setCheckinForm({
      date: todayIso || getIstToday(),
      price: px != null && px > 0 ? String(px.toFixed(2)) : '',
      note: '',
    });
  };

  const submitCheckin = async (e) => {
    e.preventDefault();
    if (!checkinTrade || busyRef.current) return;
    const px = optNum(checkinForm.price);
    if (px == null || px <= 0) {
      onToast?.('Enter a valid positive check-in price');
      return;
    }
    busyRef.current = true;
    setBusy(true);
    try {
      const r = await apiPost('/api/labs/paper/checkin', {
        id: checkinTrade.id,
        date: checkinForm.date,
        price: px,
        note: checkinForm.note,
      });
      if (!mountedRef.current) return;
      if (r?.ok) {
        hydrate(r);
        onToast?.(`Saved follow-up check-in for ${checkinTrade.sym} (${checkinForm.date})`);
        setCheckinTrade(null);
      } else if (!r?.aborted) {
        onToast?.(r?.error || 'Could not save check-in');
      }
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setBusy(false);
    }
  };

  const removeTrade = async (id) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const r = await apiDelete(`/api/labs/paper/trade?id=${encodeURIComponent(id)}`);
      if (!mountedRef.current) return;
      if (r?.ok) {
        hydrate(r);
        if (closeTrade?.id === id) setCloseTrade(null);
        if (checkinTrade?.id === id) setCheckinTrade(null);
      } else if (!r?.aborted) {
        onToast?.(r?.error || 'Could not delete paper trade');
      }
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setBusy(false);
    }
  };

  const handlePickCandidate = (c) => {
    const defaultBudget = c.market === 'US' ? 300 : 25000;
    const cPx = optNum(c.price);
    const estQty = cPx != null && cPx > 0 ? Math.max(1, Math.round(defaultBudget / cPx)) : 1;
    setViewMode('positions');
    setOrdForm({
      sym: c.sym,
      market: c.market,
      side: c.suggestedSide,
      entryDate: todayIso || getIstToday(),
      qty: String(estQty),
      entryPrice: cPx != null && cPx > 0 ? String(cPx.toFixed(2)) : '',
      signalAtEntry: c.signal || (c.suggestedSide === 'SELL' ? 'Sell' : 'Buy'),
      scoreAtEntry: c.score != null ? String(c.score) : '',
      fundScoreAtEntry: c.fundScore != null ? String(c.fundScore) : '',
      techScoreAtEntry: c.techScore != null ? String(c.techScore) : '',
      reviewCadence: 'weekly',
      sl: c.sl != null ? String(c.sl) : '',
      target: c.target != null ? String(c.target) : '',
      note: `${c.signal}${c.score != null ? ` (${c.score}/100)` : ''} · ${c.source}`,
    });
    setTimeout(() => qtyInputRef.current?.focus(), 20);
  };

  const applyResolvedStock = (sym, preferredMarket = null) => {
    const rawUp = String(sym || '').trim().toUpperCase();
    const hasUsSuffix = /\.US$/i.test(rawUp);
    const effPreferred = preferredMarket || (hasUsSuffix ? 'US' : null);
    const clean = hasUsSuffix || effPreferred === 'US' ? rawUp.replace(/\.US$/i, '') : rawUp;
    const symMatches = (h) => h && (h.sym === clean || String(h.sym || '').replace(/\.US$/i, '') === clean);
    const match = effPreferred
      ? (holdings || []).find((h) => symMatches(h) && (isUsHolding(h) ? 'US' : 'IN') === effPreferred)
      : ((holdings || []).find((h) => symMatches(h) && (isUsHolding(h) ? 'US' : 'IN') === ordForm.market)
        || (holdings || []).find(symMatches));
    if (match) {
      const isUs = isUsHolding(match);
      const rawLtp = Number(match.ltp);
      const px = isUs
        ? resolveUsdPrice(match.ltpUsd, match.ltp, safeFx)
        : (Number.isFinite(rawLtp) && rawLtp > 0 ? rawLtp : null);
      const sig = match.signal && SIGNALS.includes(match.signal) ? match.signal : 'Manual';
      const suggestedSide = sig === 'Sell' || sig === 'Strong Sell' ? 'SELL' : 'BUY';
      const rawSl = Number(match.tech?.sl ?? match.sl);
      const rawS1 = Number(match.tech?.s1 ?? match.s1);
      const rawR1 = Number(match.tech?.r1 ?? match.r1);
      const toNat = (v) => (Number.isFinite(v) && v > 0 ? Number((isUs ? v / safeFx : v).toFixed(2)) : null);
      const slNat = toNat(rawSl);
      const s1Nat = toNat(rawS1);
      const r1Nat = toNat(rawR1);
      autoFilledSymRef.current = isUs ? clean : rawUp;
      setOrdForm((f) => ({
        ...f,
        sym: isUs ? clean : rawUp,
        market: isUs ? 'US' : 'IN',
        side: suggestedSide,
        entryPrice: Number.isFinite(px) && px > 0 ? String(px.toFixed(2)) : '',
        signalAtEntry: sig,
        scoreAtEntry: match.score != null ? String(match.score) : '',
        fundScoreAtEntry: match.fundScore != null ? String(match.fundScore) : '',
        techScoreAtEntry: match.techScore != null ? String(match.techScore) : '',
        sl: suggestedSide === 'SELL'
          ? (r1Nat != null && px != null && r1Nat > px ? String(r1Nat) : '')
          : (slNat != null && px != null && slNat < px ? String(slNat) : ''),
        target: suggestedSide === 'SELL'
          ? (s1Nat != null && px != null && s1Nat < px ? String(s1Nat) : (slNat != null && px != null && slNat < px ? String(slNat) : ''))
          : (r1Nat != null && px != null && r1Nat > px ? String(r1Nat) : ''),
      }));
      return true;
    }
    const cand = effPreferred
      ? signalCandidates.find((c) => c.sym === clean && c.market === effPreferred)
      : (signalCandidates.find((c) => c.sym === clean && c.market === ordForm.market)
        || signalCandidates.find((c) => c.sym === clean));
    if (cand) {
      const candPx = optNum(cand.price);
      autoFilledSymRef.current = cand.market === 'US' ? clean : rawUp;
      setOrdForm((f) => ({
        ...f,
        sym: cand.market === 'US' ? clean : rawUp,
        market: cand.market,
        side: cand.suggestedSide,
        entryPrice: candPx != null && candPx > 0 ? String(candPx.toFixed(2)) : '',
        signalAtEntry: cand.signal || f.signalAtEntry,
        scoreAtEntry: cand.score != null ? String(cand.score) : '',
        fundScoreAtEntry: cand.fundScore != null ? String(cand.fundScore) : '',
        techScoreAtEntry: cand.techScore != null ? String(cand.techScore) : '',
        sl: cand.sl != null ? String(cand.sl) : '',
        target: cand.target != null ? String(cand.target) : '',
      }));
      return true;
    }
    return false;
  };

  const onSymChange = (val) => {
    const sym = val.toUpperCase();
    if (!applyResolvedStock(sym, null)) {
      const suffixedUs = /\.US$/i.test(sym.trim());
      const wasAutoFilled = Boolean(autoFilledSymRef.current && autoFilledSymRef.current !== sym.trim());
      if (wasAutoFilled) autoFilledSymRef.current = '';
      setOrdForm((f) => ({
        ...f,
        sym,
        ...(suffixedUs && f.market !== 'US'
          ? { market: 'US', entryPrice: '', sl: '', target: '' }
          : (wasAutoFilled ? { entryPrice: '', sl: '', target: '' } : {})),
        scoreAtEntry: '',
        fundScoreAtEntry: '',
        techScoreAtEntry: '',
      }));
    }
  };

  const onMarketChange = (nextMarket) => {
    if (ordForm.sym.trim() && applyResolvedStock(ordForm.sym, nextMarket)) return;
    setOrdForm((f) => ({
      ...f,
      market: nextMarket,
      entryPrice: '',
      sl: '',
      target: '',
      scoreAtEntry: '',
      fundScoreAtEntry: '',
      techScoreAtEntry: '',
    }));
  };

  const createFormOpen = showNewPf || (!loading && !loadError && portfolios.length === 0);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <LoadErrorBanner error={loadError} onRetry={() => setRetrySeq((n) => n + 1)} retrying={loading} />
      {/* Sandbox Selector & Create Button */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {portfolios.map((pf) => (
            <button
              key={pf.id}
              type="button"
              className={`btn ${pf.id === activeId ? 'btn-primary' : ''}`}
              aria-pressed={pf.id === activeId}
              onClick={() => { setActiveId(pf.id); setConfirmDelId(''); setCloseTrade(null); setCheckinTrade(null); }}
              style={{ padding: '5px 10px', fontSize: '0.78rem' }}
            >
              <Briefcase size={13} /> {pf.name} ({fmtPct(pf.totalReturnPct, true, 1)}
              {pf.hitRatePct != null ? ` · ${pf.hitRatePct}% hit` : ''})
              {pf.dueCount > 0 && (
                <span
                  style={{
                    marginLeft: 4,
                    padding: '0 5px',
                    borderRadius: 99,
                    fontSize: '0.66rem',
                    fontWeight: 700,
                    background: pf.id === activeId ? 'var(--surface)' : 'var(--warn-soft)',
                    color: 'var(--warn)',
                  }}
                >
                  {pf.dueCount} due
                </span>
              )}
            </button>
          ))}
        </div>
        <button type="button" className="btn" aria-expanded={createFormOpen} onClick={() => setShowNewPf((v) => !v)}>
          <Plus size={13} /> New strategy sandbox
        </button>
      </div>

      {/* Create Sandbox Form */}
      {createFormOpen && (
        <form onSubmit={createSandbox} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8, padding: 12, border: '1px solid var(--border)', borderRadius: 10 }}>
          <input className="input" aria-label="Paper sandbox name" placeholder="Sandbox name (e.g. Signal Audit 2026)" value={pfForm.name} onChange={(e) => setPfForm((f) => ({ ...f, name: e.target.value }))} required />
          <select className="select" aria-label="Sandbox strategy" value={pfForm.strategy} onChange={(e) => setPfForm((f) => ({ ...f, strategy: e.target.value }))}>
            {STRATEGIES.map(([k, lbl]) => <option key={k} value={k}>{lbl}</option>)}
          </select>
          <input className="input num" type="number" min="10000" step="any" aria-label="Virtual starting cash in INR" placeholder="Virtual cash (₹)" value={pfForm.initialCash} onChange={(e) => setPfForm((f) => ({ ...f, initialCash: e.target.value }))} required />
          <input className="input" aria-label="Sandbox strategy rules or notes" placeholder="Strategy rules / notes" value={pfForm.notes} onChange={(e) => setPfForm((f) => ({ ...f, notes: e.target.value }))} />
          <button type="submit" className="btn btn-primary" disabled={busy}><Plus size={14} /> Create sandbox</button>
        </form>
      )}

      {activePf && (
        <>
          {/* KPI Strip */}
          <PaperSandboxKpis activePf={activePf} />

          {/* Sub-view Switcher */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <div className="segmented" role="tablist" aria-label="Paper trading views">
              <button type="button" role="tab" aria-selected={viewMode === 'positions'} className={`seg-btn ${viewMode === 'positions' ? 'active' : ''}`} onClick={() => setViewMode('positions')}>
                Positions &amp; Signal Entry ({pfTrades.length})
              </button>
              <button type="button" role="tab" aria-selected={viewMode === 'followup'} className={`seg-btn ${viewMode === 'followup' ? 'active' : ''}`} onClick={() => setViewMode('followup')}>
                Weekly / Monthly Follow-Up
                {activePf.dueCount > 0 && (
                  <span style={{ marginLeft: 5, padding: '0 5px', borderRadius: 99, fontSize: '0.66rem', background: 'var(--warn-soft)', color: 'var(--warn)', fontWeight: 700 }}>
                    {activePf.dueCount}
                  </span>
                )}
              </button>
              <button type="button" role="tab" aria-selected={viewMode === 'scorecard'} className={`seg-btn ${viewMode === 'scorecard' ? 'active' : ''}`} onClick={() => setViewMode('scorecard')}>
                Signal Accuracy Scorecard
              </button>
            </div>

            {viewMode === 'positions' && (
              <button type="button" className={`btn ${showPicker ? 'btn-primary' : ''}`} aria-expanded={showPicker} style={{ fontSize: 'var(--text-xs)' }} onClick={() => setShowPicker((v) => !v)}>
                <Sparkles size={13} /> {showPicker ? 'Hide Live Signal Picker' : `Pick from Live Signals (${signalCandidates.length})`}
              </button>
            )}
          </div>

          {/* Inline Check-In & Close Position Drawers */}
          <PaperCheckinStrip
            trade={checkinTrade}
            form={checkinForm}
            todayIso={todayIso}
            busy={busy}
            onChange={setCheckinForm}
            onSubmit={submitCheckin}
            onCancel={() => setCheckinTrade(null)}
          />
          <PaperCloseStrip
            trade={closeTrade}
            form={closeForm}
            todayIso={todayIso}
            busy={busy}
            onChange={setCloseForm}
            onSubmit={submitClose}
            onCancel={() => setCloseTrade(null)}
          />

          {viewMode === 'followup' ? (
            <Suspense fallback={<div className="empty-state">Loading follow-up reviews…</div>}>
              <WeeklyMonthlyFollowUpView
                trades={pfTrades}
                todayIso={todayIso}
                busy={busy}
                onOpenCheckin={openCheckinPrompt}
              />
            </Suspense>
          ) : viewMode === 'scorecard' ? (
            <Suspense fallback={<div className="empty-state">Loading signal scorecard…</div>}>
              <SignalAccuracyScorecardView trades={pfTrades} />
            </Suspense>
          ) : (
            <>
              {showPicker && (
                <Suspense fallback={<div className="empty-state">Loading live signal picker…</div>}>
                  <SignalPickerStrip
                    candidates={signalCandidates}
                    onPickCandidate={handlePickCandidate}
                  />
                </Suspense>
              )}

              {/* Signal Paper Order Entry Form */}
              <PaperOrderEntryForm
                ordForm={ordForm}
                setOrdForm={(updater) => {
                  setOrdForm((prev) => {
                    const next = typeof updater === 'function' ? updater(prev) : updater;
                    if (next && (next.entryPrice !== prev.entryPrice || next.sl !== prev.sl || next.target !== prev.target)) {
                      autoFilledSymRef.current = '';
                    }
                    return next;
                  });
                }}
                todayIso={todayIso}
                busy={busy}
                slTargetHint={slTargetHint}
                qtyInputRef={qtyInputRef}
                onSymChange={onSymChange}
                onMarketChange={onMarketChange}
                onSubmit={placeOrder}
              />

              {/* Positions Filter Strip */}
              {pfTrades.length > 0 && (
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                  {TRADE_FILTERS.map(([k, lbl]) => (
                    <button
                      key={k}
                      type="button"
                      className={`btn ${tradeFilter === k ? 'btn-primary' : 'btn-ghost'}`}
                      aria-pressed={tradeFilter === k}
                      style={{ padding: '3px 9px', fontSize: '0.72rem' }}
                      onClick={() => setTradeFilter(k)}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              )}

              {/* Positions Table */}
              {pfTrades.length === 0 ? (
                <div className="empty-state">
                  No paper trades in &ldquo;{activePf.name}&rdquo; yet. Pick a live BUY or SELL signal above (or backdate an entry date) to track automatic 1W / 2W / 1M / 3M checkpoints and whether the signal was Right or Wrong.
                </div>
              ) : filteredTrades.length === 0 ? (
                <div className="empty-state">No paper trades match the current filter.</div>
              ) : (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Stock &amp; Side</th>
                        <th>Signal @ Entry</th>
                        <th className="r">Entry → Live / Exit</th>
                        <th>1W / 2W / 1M / 3M Checkpoints</th>
                        <th className="r">Directional P&amp;L</th>
                        <th>Verdict &amp; Review</th>
                        <th className="r">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredTrades.map((t) => {
                        const fp = (v) => (v == null ? '-' : t.market === 'US' ? fmtUsd(v) : fmtInrExact(v));
                        const alertBadge =
                          t.alertState === 'sl_hit'
                            ? <span className="pat-pill pat-bear" style={{ fontSize: '0.64rem' }}>SL Hit</span>
                            : t.alertState === 'target_hit'
                            ? <span className="pat-pill pat-bull" style={{ fontSize: '0.64rem' }}>Target Hit</span>
                            : t.status === 'closed'
                            ? <span className="pat-pill pat-neut" style={{ fontSize: '0.64rem' }}>Closed {t.exitDate || ''}</span>
                            : null;
                        return (
                          <tr key={t.id}>
                            <td>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
                                <SidePill side={t.side} />
                                <strong>{t.sym}</strong>
                                {t.market === 'US' && <span className="mkt-tag mkt-tag-us" style={{ fontSize: '0.54rem' }}>US</span>}
                              </div>
                              <div className="muted num" style={{ fontSize: '0.68rem', marginTop: 2 }}>
                                {t.entryDate} · {t.daysHeld}d · Qty {t.qty}
                              </div>
                            </td>
                            <td>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
                                <span className={`sig-pill ${signalClass(t.signalAtEntry)}`} style={{ fontSize: '0.66rem', padding: '1px 6px' }}>
                                  {t.signalAtEntry}{t.scoreAtEntry != null ? ` · ${t.scoreAtEntry}` : ''}
                                </span>
                              </div>
                              {t.currentSignal && t.currentSignal !== t.signalAtEntry && (
                                <div className="muted" style={{ fontSize: '0.66rem', marginTop: 2 }}>
                                  Now: {t.currentSignal}{t.currentScore != null ? ` (${t.currentScore})` : ''}
                                </div>
                              )}
                              {t.note && (
                                <div className="muted" style={{ fontSize: '0.66rem', marginTop: 2, maxWidth: 165, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={t.note}>
                                  {t.note}
                                </div>
                              )}
                            </td>
                            <td className="r num">
                              <div>{fp(t.entryPrice)} → <strong>{fp(t.livePrice)}</strong></div>
                              <div className="muted" style={{ fontSize: '0.66rem' }}>
                                SL {fp(t.sl)} / Tgt {fp(t.target)}
                              </div>
                            </td>
                            <td style={{ minWidth: 210 }}>
                              <CheckpointPills checkpoints={t.checkpoints} compact />
                              {Array.isArray(t.checkins) && t.checkins.length > 0 && (
                                <div className="muted" style={{ fontSize: '0.64rem', marginTop: 3 }}>
                                  {t.checkins.length} check-in{t.checkins.length > 1 ? 's' : ''} (last {t.checkins[t.checkins.length - 1].date})
                                </div>
                              )}
                            </td>
                            <td className={`r num ${optNum(t.pnlInr) == null ? 'muted' : optNum(t.pnlInr) >= 0 ? 'pos' : 'neg'}`}>
                              <strong>{fmtInr(t.pnlInr, true)}</strong>
                              <div style={{ fontSize: '0.68rem' }}>{fmtPct(t.pnlPct, true)}</div>
                            </td>
                            <td>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
                                <VerdictPill verdict={t.verdict} compact />
                                {alertBadge}
                              </div>
                              {t.status === 'open' && (
                                <div style={{ fontSize: '0.66rem', marginTop: 3 }} className={t.reviewDue ? 'warn-text' : 'muted'}>
                                  {t.reviewDue ? (
                                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3, fontWeight: 600 }}>
                                      <CalendarClock size={11} /> Due ({t.reviewCadence})
                                    </span>
                                  ) : (
                                    <span>Next {t.reviewCadence}: {t.nextReviewDate || '—'}</span>
                                  )}
                                </div>
                              )}
                            </td>
                            <td className="r" style={{ whiteSpace: 'nowrap' }}>
                              {t.status === 'open' && (
                                <>
                                  <button
                                    type="button"
                                    className="btn"
                                    style={{ padding: '3px 7px', fontSize: '0.68rem', marginRight: 4 }}
                                    disabled={busy}
                                    onClick={() => openCheckinPrompt(t)}
                                    title="Record weekly or monthly follow-up check-in"
                                  >
                                    <ClipboardCheck size={11} /> Check-in
                                  </button>
                                  <button
                                    type="button"
                                    className="btn"
                                    style={{ padding: '3px 7px', fontSize: '0.68rem', marginRight: 4 }}
                                    disabled={busy}
                                    onClick={() => openClosePrompt(t)}
                                    title="Close trade with exit date & price"
                                  >
                                    <CheckCircle2 size={11} /> Close
                                  </button>
                                </>
                              )}
                              <button type="button" className="btn btn-ghost" style={{ padding: 4 }} disabled={busy} onClick={() => removeTrade(t.id)} aria-label="Delete paper trade">
                                <Trash2 size={12} />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}

          {/* Delete Sandbox Footer */}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
            {confirmDelId === activePf.id && (
              <button type="button" className="btn btn-ghost" style={{ fontSize: 'var(--text-xs)' }} onClick={() => setConfirmDelId('')}>
                Cancel
              </button>
            )}
            <button type="button" className="btn btn-ghost" style={{ color: 'var(--loss)', fontSize: 'var(--text-xs)' }} disabled={busy} onClick={() => deleteSandbox(activePf.id)}>
              <Trash2 size={12} /> {confirmDelId === activePf.id ? `Confirm delete "${activePf.name}"?` : `Delete "${activePf.name}" sandbox`}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
