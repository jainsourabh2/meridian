import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, Calculator, CheckSquare, ChevronDown, ChevronUp, FileText, Layers, X } from 'lucide-react';
import PriceChart from './PriceChart';
import InfoTip from './InfoTip';
import BrokerIcons from './BrokerIcons';
import CompanyHoverCard from './CompanyHoverCard';
import StockDrawerSummary from './StockDrawerSummary';
import StockDrawerAnalysis from './StockDrawerAnalysis';
import StockDrawerActions from './StockDrawerActions';
import { getRelatedSectorName, getSectorPeers } from '../utils/sectorHelpers';
import { detectChartPatterns } from '../utils/chartPatterns';
import { apiGet } from '../utils/api';
import { optNum, safePositiveFx } from '../utils/safePrimitives';
import { useEscapeKey } from '../hooks/useEscapeKey';
import {
  fmtInr,
  fmtPct,
  fmtPrice,
  fmtUsd,
  signalClass,
  tierLabel,
  isUsHolding,
} from '../utils/format';

const PositionSizerAndJournal = lazy(() => import('./PositionSizerAndJournal'));
const FilingVaultPanel = lazy(() => import('./FilingVaultPanel'));
const DcfCalculatorPanel = lazy(() => import('./DcfCalculatorPanel'));
const TranchePlannerPanel = lazy(() => import('./TranchePlannerPanel'));
const ConvictionChecklistPanel = lazy(() => import('./ConvictionChecklistPanel'));

function LazyDrawerPanel({ icon: Icon, title, subtitle, mounted, onMount, children, selfCollapsible = false }) {
  const [open, setOpen] = useState(false);

  if (selfCollapsible && mounted) {
    return (
      <Suspense fallback={<div className="adv-panel"><div className="adv-panel-head muted" style={{ padding: '10px 12px', fontSize: 'var(--text-xs)' }}>Loading {title}…</div></div>}>
        {children}
      </Suspense>
    );
  }

  const handleToggle = () => {
    if (!mounted) onMount?.();
    if (!selfCollapsible) setOpen((v) => !v);
  };

  return (
    <div className="adv-panel">
      <div className="adv-panel-head">
        <button
          type="button"
          className="adv-panel-toggle"
          onClick={handleToggle}
          aria-expanded={!selfCollapsible && open}
        >
          <Icon size={14} />
          <strong>{title}</strong>
          {subtitle && <span className="muted" style={{ fontSize: 'var(--text-xs)' }}>{subtitle}</span>}
          <span style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center' }}>
            {!selfCollapsible && open ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
          </span>
        </button>
      </div>
      {!selfCollapsible && open && mounted && (
        <div className="adv-panel-body">
          <Suspense fallback={<div className="muted" style={{ fontSize: 'var(--text-xs)', padding: '6px 0' }}>Loading {title}…</div>}>
            {children}
          </Suspense>
        </div>
      )}
    </div>
  );
}

export default function StockDrawer({
  stock,
  usCurrency = 'USD',
  fxRate = 86,
  userState,
  onClose,
  onUpdateSl,
  onResetSl,
  onUpdateNote,
  onToggleStub,
  onBatchQueue,
  onAddAction,
  onOpenChart,
  onChangeChartType,
  onChecklistSaved,
  onPaperTradeSaved,
  chartPrefs = {},
  hiddenIndicators = [],
  onUpdateHiddenIndicators,
  allStocks = [],
  onSelectStock,
  onOpenSector,
  onCompareSyms,
  patterns: patternsProp,
  portfolioValue,
  onToast,
}) {
  const [loadedSeries, setLoadedSeries] = useState(stock.series || null);
  const [includeRelatedPeers, setIncludeRelatedPeers] = useState(false);
  const [selectedPatternName, setSelectedPatternName] = useState(null);
  const backdropMouseDownRef = useRef(false);
  const [mountedPanels, setMountedPanels] = useState({
    dcf: false,
    tranche: false,
    checklist: false,
    sizer: false,
    filings: false,
  });
  const mountPanel = (key) => setMountedPanels((prev) => (prev[key] ? prev : { ...prev, [key]: true }));

  const detectedPatterns = useMemo(() => {
    if (Array.isArray(patternsProp)) return patternsProp;
    if (loadedSeries && loadedSeries.length >= 30) return detectChartPatterns(loadedSeries);
    return [];
  }, [patternsProp, loadedSeries]);

  const relatedSectorName = useMemo(() => {
    const rel = getRelatedSectorName(stock.sector);
    return rel && allStocks.some((u) => u.sector === rel) ? rel : null;
  }, [stock.sector, allStocks]);
  const sectorPeers = useMemo(
    () => getSectorPeers(stock, allStocks, includeRelatedPeers),
    [stock, allStocks, includeRelatedPeers]
  );

  const isWatchlist = Boolean(stock.isWatchlist && !stock.qty);
  const isUsStock = isUsHolding(stock);

  useEffect(() => {
    setIncludeRelatedPeers(false);
    setSelectedPatternName(null);
  }, [stock.sym, isUsStock]);

  useEffect(() => {
    if (stock.series && stock.series.length > 0) {
      setLoadedSeries(stock.series);
      return;
    }
    let alive = true;
    const ac = typeof AbortController !== 'undefined' ? new AbortController() : null;
    setLoadedSeries(null);
    const chartUrl = `/api/chart?sym=${encodeURIComponent(stock.sym)}&market=${isUsStock ? 'US' : 'IN'}`;
    apiGet(chartUrl, ac ? { signal: ac.signal } : undefined)
      .then((r) => {
        if (!alive || r?.aborted) return;
        setLoadedSeries(r?.ok && Array.isArray(r.data) ? r.data : []);
      })
      .catch(() => {
        if (alive) setLoadedSeries([]);
      });
    return () => {
      alive = false;
      try { ac?.abort(); } catch {}
    };
  }, [stock.sym, stock.series, isUsStock]);

  const showUsd = isUsStock && usCurrency === 'USD';
  const safeFx = safePositiveFx(fxRate, 86);
  const toFin = (v) => (v != null && v !== '' && typeof v !== 'boolean' && Number.isFinite(Number(v)) ? Number(v) : NaN);
  const fp = (v) => { const n = toFin(v); return !Number.isFinite(n) ? '-' : showUsd ? fmtUsd(n / safeFx) : fmtPrice(n); };
  const fa = (v, sign = false) => { const n = toFin(v); return !Number.isFinite(n) ? '-' : showUsd ? fmtUsd(n / safeFx, sign) : fmtInr(n, sign); };
  const hasTech = Boolean((stock.s1 ?? stock.tech?.s1) !== undefined && (stock.r1 ?? stock.tech?.r1) !== undefined);
  const isOwnedHolding = !isWatchlist && !stock.isIndexStock && Number(stock.qty) > 0;
  const bareStockSym = isUsStock ? String(stock.sym || '').replace(/\.US$/i, '') : String(stock.sym || '');
  const stateKey = isOwnedHolding ? stock.sym : `${bareStockSym}.${isUsStock ? 'US' : 'IN'}`;
  const customSl = userState?.customSLs && Object.hasOwn(userState.customSLs, stateKey) ? userState.customSLs[stateKey] : null;
  const customSlNum = toFin(customSl);
  const hasValidCustomSl = Number.isFinite(customSlNum) && customSlNum > 0;
  const stockSlNum = toFin(stock.sl ?? stock.tech?.sl);
  const stockS1Val = stock.s1 ?? stock.tech?.s1;
  const stockLtpNum = toFin(stock.ltp);
  const defaultSl = Number.isFinite(stockSlNum) && stockSlNum > 0
    ? stockSlNum
    : Number(((Number.isFinite(stockLtpNum) ? stockLtpNum : 0) * 0.92).toFixed(2));
  const activeSl = hasValidCustomSl ? customSlNum : defaultSl;
  const isStub = isOwnedHolding && (userState.ipoStubs || []).includes(stock.sym);
  const savedNote = (userState?.notes && Object.hasOwn(userState.notes, stateKey) ? userState.notes[stateKey] : '') || '';

  const stockPnlNum = toFin(stock.pnl);
  const isTierCLoss = isOwnedHolding && stock.tier === 'C' && Number.isFinite(stockPnlNum) && stockPnlNum < 0;
  const defaultAction = isTierCLoss ? 'Tax-Loss Harvest (Sell CNC)' : 'Set Price Alert';
  const defaultIsAlertOrGtt = defaultAction.includes('GTT') || defaultAction.includes('Alert');
  const defaultTrigBase = !isOwnedHolding ? (stock.targetBuy || stockS1Val || activeSl) : activeSl;
  const explicitSl = hasValidCustomSl
    ? customSlNum
    : (Number.isFinite(stockSlNum) && stockSlNum > 0 ? stockSlNum : null);
  const explicitTrigBase = !isOwnedHolding
    ? (stock.targetBuy || stockS1Val || explicitSl)
    : explicitSl;

  const toActionDisp = (inrVal) => {
    const n = toFin(inrVal);
    if (!Number.isFinite(n) || n <= 0) return '';
    return Number((showUsd ? n / safeFx : n).toFixed(2));
  };
  const initTrigInr = defaultIsAlertOrGtt ? defaultTrigBase : stock.ltp;

  const [actionType, setActionType] = useState(defaultAction);
  const [qty, setQty] = useState(isOwnedHolding ? (stock.qty || 1) : 1);
  const [triggerPrice, setTriggerPrice] = useState(() => toActionDisp(initTrigInr));
  const [limitPrice, setLimitPrice] = useState(() =>
    defaultIsAlertOrGtt ? toActionDisp(defaultTrigBase * (!isOwnedHolding ? 1.005 : 0.992)) : ''
  );
  const [actionNote, setActionNote] = useState('');
  const [personalNote, setPersonalNote] = useState(savedNote);
  const personalNoteRef = useRef(savedNote);
  personalNoteRef.current = personalNote;
  const savedNoteRef = useRef(savedNote);
  savedNoteRef.current = savedNote;
  const stateKeyRef = useRef(stateKey);
  stateKeyRef.current = stateKey;

  const handleClose = () => {
    if (personalNoteRef.current !== savedNoteRef.current) {
      onUpdateNote?.(stateKeyRef.current, personalNoteRef.current);
    }
    onClose?.();
  };

  useEscapeKey(handleClose);

  const stockResetKey = `${stock.sym}|${stateKey}|${isUsStock}|${isOwnedHolding}|${showUsd}`;
  useEffect(() => {
    const nextIsTierCLoss = isOwnedHolding && stock.tier === 'C' && Number.isFinite(stockPnlNum) && stockPnlNum < 0;
    const nextDefaultAction = nextIsTierCLoss ? 'Tax-Loss Harvest (Sell CNC)' : 'Set Price Alert';
    const nextIsAlertOrGtt = nextDefaultAction.includes('GTT') || nextDefaultAction.includes('Alert');
    const nextTrigger = !isOwnedHolding ? (stock.targetBuy || stockS1Val || activeSl) : activeSl;
    setActionType(nextDefaultAction);
    setQty(isOwnedHolding ? (stock.qty || 1) : 1);
    setTriggerPrice(toActionDisp(nextIsAlertOrGtt ? nextTrigger : stock.ltp));
    setLimitPrice(nextIsAlertOrGtt ? toActionDisp(nextTrigger * (!isOwnedHolding ? 1.005 : 0.992)) : '');
    setActionNote('');
    setPersonalNote((userState?.notes && Object.hasOwn(userState.notes, stateKey) ? userState.notes[stateKey] : '') || '');
  }, [stockResetKey]);

  const prevPnlSyncKeyRef = useRef(stockResetKey);
  useEffect(() => {
    if (prevPnlSyncKeyRef.current !== stockResetKey) {
      prevPnlSyncKeyRef.current = stockResetKey;
      return;
    }
    if (!isOwnedHolding) return;
    const inProfit = Number.isFinite(stockPnlNum) && stockPnlNum > 0;
    if (inProfit && actionType === 'Tax-Loss Harvest (Sell CNC)') {
      setActionType('Book Profit (Sell CNC)');
    } else if (!inProfit && actionType === 'Book Profit (Sell CNC)') {
      setActionType('Tax-Loss Harvest (Sell CNC)');
    }
  }, [stockResetKey, isOwnedHolding, stockPnlNum, actionType]);

  const prevActionTypeRef = useRef(actionType);
  const prevAlertTrigRef = useRef(explicitTrigBase);
  const prevActionSyncKeyRef = useRef(stockResetKey);
  useEffect(() => {
    const trig = !isOwnedHolding ? (stock.targetBuy || stockS1Val || activeSl) : activeSl;
    if (prevActionSyncKeyRef.current !== stockResetKey) {
      prevActionSyncKeyRef.current = stockResetKey;
      prevAlertTrigRef.current = explicitTrigBase;
      return;
    }
    const typeChanged = prevActionTypeRef.current !== actionType;
    prevActionTypeRef.current = actionType;
    const baseQty = isOwnedHolding ? (stock.qty || 1) : 1;
    const trigBaseChanged = prevAlertTrigRef.current !== explicitTrigBase;
    prevAlertTrigRef.current = explicitTrigBase;
    if (actionType.includes('GTT') || actionType.includes('Alert')) {
      // Never clobber user-typed trigger/limit prices when background live LTP ticks arrive
      if (typeChanged || trigBaseChanged) {
        setTriggerPrice(toActionDisp(trig));
        setLimitPrice(toActionDisp(trig * (!isOwnedHolding ? 1.005 : 0.992)));
      }
      if (typeChanged) setQty(baseQty);
    } else if (actionType.includes('Trim 50%')) {
      if (typeChanged) {
        setQty(isUsStock && baseQty < 2 ? Number(Math.max(0.0001, baseQty / 2).toFixed(4)) : Math.max(1, Math.floor(baseQty / 2)));
        setTriggerPrice(toActionDisp(stock.ltp));
        setLimitPrice('');
      }
    } else if (typeChanged) {
      setQty(baseQty);
      setTriggerPrice(toActionDisp(stock.ltp));
      setLimitPrice('');
    }
  }, [stockResetKey, actionType, activeSl, explicitTrigBase, stock.qty, stock.ltp, isOwnedHolding, isUsStock, stock.targetBuy, stockS1Val, showUsd, safeFx]);

  const handleSubmit = (e) => {
    e.preventDefault();
    const isSell =
      actionType.includes('Sell') ||
      actionType.includes('Harvest') ||
      actionType.includes('Trim');
    const rawQ = Number(qty);
    const boundedQ = Number.isFinite(rawQ) && rawQ > 0 ? Math.min(1e9, rawQ) : 1;
    const q = isUsStock
      ? Number(Math.max(0.0001, boundedQ).toFixed(4))
      : Math.max(1, Math.round(boundedQ));
    const trigN = triggerPrice !== '' && triggerPrice != null ? Number(triggerPrice) : NaN;
    const limN = limitPrice !== '' && limitPrice != null ? Number(limitPrice) : NaN;
    const trigInr = Number.isFinite(trigN) && trigN > 0 ? Number((showUsd ? trigN * safeFx : trigN).toFixed(2)) : null;
    const limInr = actionType.includes('GTT') && Number.isFinite(limN) && limN > 0 ? Number((showUsd ? limN * safeFx : limN).toFixed(2)) : null;
    const ltpN = Number.isFinite(stockLtpNum) ? stockLtpNum : 0;
    const rawAvg = toFin(stock.avg);
    const avgN = Number.isFinite(rawAvg) ? rawAvg : 0;
    onAddAction({
      sym: stock.sym,
      exch: stock.exch || (isUsStock ? 'NASDAQ' : 'NSE'),
      token: stock.token,
      action: actionType,
      qty: q,
      triggerPrice: trigInr,
      limitPrice: limInr,
      estProceeds: isSell ? Math.round(q * ltpN) : 0,
      estPnl: isSell ? Math.round((ltpN - avgN) * q) : 0,
      note: actionNote.trim() || (stock.tier ? `${stock.tier}: ${tierLabel(stock.tier)}` : (stock.signal || stock.sym)),
    });
    setActionNote('');
  };

  const slPct = Number.isFinite(stockLtpNum) && stockLtpNum > 0
    ? ((activeSl - stockLtpNum) / stockLtpNum) * 100
    : null;
  const risk = Math.max(0, ((Number.isFinite(stockLtpNum) ? stockLtpNum : 0) - activeSl) * (Number.isFinite(toFin(stock.qty)) ? toFin(stock.qty) : 0));
  const f = stock.fundamentals || {};

  return (
    <div
      className="drawer-backdrop"
      onMouseDown={(e) => {
        backdropMouseDownRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (backdropMouseDownRef.current && e.target === e.currentTarget) handleClose();
        backdropMouseDownRef.current = false;
      }}
      role="dialog"
      aria-modal="true"
      aria-label={`${stock.sym} details`}
    >
      <aside className="drawer" onClick={(e) => e.stopPropagation()}>
        <div className="drawer-head">
          <div>
            <h2 style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <BrokerIcons brokers={stock.brokers} size={20} />
              {stock.sym}
              {stock.signal && (
                <span className={`sig-pill ${signalClass(stock.signal)}`}>
                  {stock.signal} · {stock.score}/100
                </span>
              )}
              {stock.tier && (
                <span className={`tier-pill tier-${stock.tier}`}>
                  Tier {stock.tier}: {tierLabel(stock.tier)}
                </span>
              )}
            </h2>
            <div className="drawer-sub">
              <CompanyHoverCard stock={stock}>{stock.name}</CompanyHoverCard> · {stock.exch} · {stock.sector}
            </div>
          </div>
          <button type="button" className="btn btn-ghost" onClick={handleClose} aria-label="Close drawer">
            <X size={18} />
          </button>
        </div>

        <div className="drawer-body">
          <StockDrawerSummary
            stock={stock}
            isWatchlist={!isOwnedHolding}
            showUsd={showUsd}
            safeFx={safeFx}
            hasTech={hasTech}
            customSl={hasValidCustomSl ? customSlNum : null}
            activeSl={activeSl}
            slPct={slPct}
            risk={risk}
            fp={fp}
            fa={fa}
          />

          {hasTech || loadedSeries === null || (Array.isArray(loadedSeries) && loadedSeries.length > 0) ? (
            <>
              {loadedSeries ? (
                <PriceChart
                  stock={{
                    ...stock,
                    s1: stock.s1 ?? stock.tech?.s1,
                    s2: stock.s2 ?? stock.tech?.s2,
                    r1: stock.r1 ?? stock.tech?.r1,
                    r2: stock.r2 ?? stock.tech?.r2,
                    sl: stock.sl ?? stock.tech?.sl,
                    bars: stock.bars ?? stock.tech?.bars ?? loadedSeries.length,
                    series: loadedSeries,
                  }}
                  customSl={activeSl}
                  showUsd={showUsd}
                  fxRate={safeFx}
                  defaultRange={chartPrefs.chartRange || '1Y'}
                  defaultType={chartPrefs.chartType}
                  defaultSma={chartPrefs.showSma50 ?? true}
                  defaultBb={chartPrefs.showBollinger ?? false}
                  defaultFib={chartPrefs.showFibonacci ?? true}
                  defaultLevels={chartPrefs.showSrLevels ?? true}
                  activePatternName={selectedPatternName}
                  onExpand={onOpenChart ? () => onOpenChart(stock.sym, isUsStock ? 'US' : 'IN') : undefined}
                  onChangeChartType={onChangeChartType}
                />
              ) : (
                <div className="chart-wrap empty-state" style={{ padding: 28 }}>Loading 1-year price chart...</div>
              )}

              {hasTech && (
                <div className="ret-strip num">
                  {[
                    ['1M return', stock.ret1M ?? stock.tech?.ret1M],
                    ['3M return', stock.ret3M ?? stock.tech?.ret3M],
                    ['6M return', stock.ret6M ?? stock.tech?.ret6M],
                    ['1Y return', stock.ret1Y ?? stock.tech?.ret1Y],
                  ].map(([lbl, rVal]) => {
                    const rn = optNum(rVal);
                    return (
                      <div key={lbl} className="ret-chip">
                        <InfoTip id="ret" className="muted">{lbl}</InfoTip>
                        <strong className={rn == null ? '' : rn >= 0 ? 'pos' : 'neg'}>
                          {rn != null ? fmtPct(rn) : '-'}
                        </strong>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          ) : (
            <div className="notice info">
              1-year daily OHLCV chart and technical support/resistance levels are not cached for {stock.sym} yet.
              Open the full daily chart below or run Refresh indicators to populate them.
            </div>
          )}

          <StockDrawerAnalysis
            stock={stock}
            hasTech={hasTech}
            detectedPatterns={detectedPatterns}
            selectedPatternName={selectedPatternName}
            setSelectedPatternName={setSelectedPatternName}
            fp={fp}
            f={f}
            sectorPeers={sectorPeers}
            relatedSectorName={relatedSectorName}
            includeRelatedPeers={includeRelatedPeers}
            setIncludeRelatedPeers={setIncludeRelatedPeers}
            usCurrency={usCurrency}
            safeFx={safeFx}
            hiddenIndicators={hiddenIndicators}
            onUpdateHiddenIndicators={onUpdateHiddenIndicators}
            onSelectStock={onSelectStock}
            onOpenSector={onOpenSector}
            onCompareSyms={onCompareSyms}
          />

          <StockDrawerActions
            stock={stock}
            stateKey={stateKey}
            isOwnedHolding={isOwnedHolding}
            isWatchlist={isWatchlist}
            isUsStock={isUsStock}
            showUsd={showUsd}
            safeFx={safeFx}
            activeSl={activeSl}
            customSl={hasValidCustomSl ? customSlNum : null}
            defaultSl={defaultSl}
            fp={fp}
            isStub={isStub}
            personalNote={personalNote}
            savedNote={savedNote}
            setPersonalNote={setPersonalNote}
            onUpdateSl={onUpdateSl}
            onResetSl={onResetSl}
            onToggleStub={onToggleStub}
            onUpdateNote={onUpdateNote}
            actionType={actionType}
            setActionType={setActionType}
            qty={qty}
            setQty={setQty}
            triggerPrice={triggerPrice}
            setTriggerPrice={setTriggerPrice}
            limitPrice={limitPrice}
            setLimitPrice={setLimitPrice}
            actionNote={actionNote}
            setActionNote={setActionNote}
            onSubmit={handleSubmit}
            onOpenChart={onOpenChart}
            onPaperTradeSaved={onPaperTradeSaved}
            onToast={onToast}
          />
          <LazyDrawerPanel
            icon={Calculator}
            title="DCF & Reverse-DCF Intrinsic Value"
            subtitle="Fair value, MoS & 5×5 sensitivity"
            mounted={mountedPanels.dcf}
            onMount={() => mountPanel('dcf')}
            selfCollapsible
          >
            <DcfCalculatorPanel
              stock={stock}
              usCurrency={usCurrency}
              fxRate={safeFx}
              defaultExpanded
            />
          </LazyDrawerPanel>

          <LazyDrawerPanel
            icon={Layers}
            title="Multi-Tranche Entry & Partial-Exit Pyramid"
            subtitle="3-leg LTP/S1/S2 or R1/R2/ATR splits"
            mounted={mountedPanels.tranche}
            onMount={() => mountPanel('tranche')}
            selfCollapsible
          >
            <TranchePlannerPanel
              stock={stock}
              activeSl={activeSl}
              usCurrency={usCurrency}
              fxRate={safeFx}
              defaultExpanded
              onBatchQueue={onBatchQueue}
              onAddAction={onAddAction}
              onToast={onToast}
            />
          </LazyDrawerPanel>

          <LazyDrawerPanel
            icon={CheckSquare}
            title="Pre-Trade Conviction Checklist"
            subtitle="8-point thesis scorecard & invalidation"
            mounted={mountedPanels.checklist}
            onMount={() => mountPanel('checklist')}
            selfCollapsible
          >
            <ConvictionChecklistPanel
              stock={stock}
              defaultExpanded
              onSaved={onChecklistSaved}
              onToast={onToast}
            />
          </LazyDrawerPanel>

          <LazyDrawerPanel
            icon={BookOpen}
            title="Position Sizing & Investment Journal"
            subtitle="Risk-based share sizing & thesis log"
            mounted={mountedPanels.sizer}
            onMount={() => mountPanel('sizer')}
          >
            <PositionSizerAndJournal
              stock={stock}
              activeSl={activeSl}
              portfolioValue={portfolioValue}
              usCurrency={usCurrency}
              fxRate={safeFx}
              onAddAction={onAddAction}
              onToast={onToast}
            />
          </LazyDrawerPanel>

          <LazyDrawerPanel
            icon={FileText}
            title="Filing Vault & Forensic Check"
            subtitle="Quarterly filings, promoter pledge & CFO/PAT"
            mounted={mountedPanels.filings}
            onMount={() => mountPanel('filings')}
          >
            <FilingVaultPanel sym={stock.sym} market={isUsStock ? 'US' : 'IN'} onToast={onToast} />
          </LazyDrawerPanel>
        </div>
      </aside>
    </div>
  );
}
