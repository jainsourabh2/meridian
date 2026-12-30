import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { ArrowRight, ChevronDown, Rocket, Scale, ShieldCheck, Wallet, Zap } from 'lucide-react';
import OverviewMarketSplit from './OverviewMarketSplit';
import OverviewSizingCard from './OverviewSizingCard';
import OverviewMoversGrid from './OverviewMoversGrid';
import OverviewQuickLaunch from './OverviewQuickLaunch';
import { prefetchTab } from '../utils/tabPreloader';
import { fmtInr, fmtLakh, fmtPct, fmtUsd, isUsHolding as isUs, resolveUsPositionUsd, signalClass } from '../utils/format';
import { finiteOr, safePositiveFx } from '../utils/safePrimitives';

const PortfolioTreemap = lazy(() => import('./PortfolioTreemap'));
const GlobalCuesStrip = lazy(() => import('./GlobalCuesStrip'));
const DeployCashPanel = lazy(() => import('./DeployCashPanel'));

export default function OverviewTab({
  portfolio,
  fullPortfolio,
  marketFilter = 'ALL',
  usCurrency = 'USD',
  fxRate: fxProp,
  onSelectMarket,
  losers,
  onOpenLoser,
  onGoTab,
  subTabJump = null,
  onSubTabChange,
  onFilterSignal,
  onOpenSector,
  onBatchQueue,
  onAddAction,
  onOpenBrokers,
  onOpenDataSources,
  globalCues = null,
  onToast,
}) {
  const [allocView, setAllocView] = useState(() => (subTabJump?.tab === 'overview' && subTabJump.subTab === 'heatmap' ? 'heatmap' : 'bars')); // 'bars' | 'heatmap'
  const [deployMounted, setDeployMounted] = useState(() => Boolean(subTabJump?.tab === 'overview' && subTabJump.subTab === 'deploy'));
  const [deployExpandSeq, setDeployExpandSeq] = useState(0);
  const heatmapRef = useRef(null);
  const deployRef = useRef(null);
  const onSubTabChangeRef = useRef(onSubTabChange);
  onSubTabChangeRef.current = onSubTabChange;

  useEffect(() => {
    if (subTabJump?.tab !== 'overview') return;
    if (subTabJump.subTab === 'heatmap') {
      setAllocView('heatmap');
      onSubTabChangeRef.current?.('heatmap');
      requestAnimationFrame(() => heatmapRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
    } else if (subTabJump.subTab === 'deploy') {
      setDeployMounted(true);
      setDeployExpandSeq((n) => n + 1);
      onSubTabChangeRef.current?.('deploy');
      requestAnimationFrame(() => deployRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
    } else if (subTabJump.subTab === 'bars') {
      setAllocView('bars');
      onSubTabChangeRef.current?.('bars');
    }
  }, [subTabJump]);
  const { summary = {}, sectors = [], holdings = [] } = portfolio || {};
  const maxSectorWt = Math.max(...sectors.map((s) => (s?.wt != null && s.wt !== '' && typeof s.wt !== 'boolean' && Number.isFinite(Number(s.wt)) ? Number(s.wt) : 0)), 1);

  const baseHoldings = (fullPortfolio || portfolio)?.holdings || [];
  const inHoldings = baseHoldings.filter((h) => !isUs(h));
  const usHoldings = baseHoldings.filter((h) => isUs(h));
  const showMarketSplit = marketFilter === 'ALL' && inHoldings.length > 0 && usHoldings.length > 0;
  const fxRate = safePositiveFx(fxProp, safePositiveFx((fullPortfolio || portfolio)?.summary?.usdInr, 86));
  const usInUsd = usCurrency === 'USD';
  const viewUsd = marketFilter === 'US' && usInUsd;

  const posNums = (h, useUsd) => {
    if (useUsd) {
      const u = resolveUsPositionUsd(h, fxRate);
      return { inv: u.invUsd, cur: u.curUsd, pnl: u.pnlUsd, pnlPct: u.pnlPctUsd };
    }
    return { inv: h.inv || 0, cur: h.cur || 0, pnl: h.pnl || 0, pnlPct: h.pnlPct || 0 };
  };

  const activeLosers = viewUsd ? holdings.filter((h) => posNums(h, true).pnl < 0) : (losers || []);
  const topGainers = [...holdings]
    .filter((h) => posNums(h, viewUsd).pnl > 0)
    .sort((a, b) => posNums(b, viewUsd).pnl - posNums(a, viewUsd).pnl)
    .slice(0, 8);
  const topLosers = [...activeLosers]
    .sort((a, b) => posNums(a, viewUsd).pnl - posNums(b, viewUsd).pnl)
    .slice(0, 8);
  const tierC = activeLosers.filter((l) => l.tier === 'C');
  const tierCLoss = tierC.reduce((acc, x) => acc + posNums(x, viewUsd).pnl, 0);
  const nearLowCount = activeLosers.filter((l) => {
    const note = l.note || l.tech?.note;
    return note === 'AT_52W_LOW' || note === 'NEAR_52W_LOW';
  }).length;
  const sigCounts = summary.signalCounts || {};
  const goldWt = holdings
    .filter((h) => /gold|silver/i.test(`${h.sym || ''} ${h.sector || ''}`))
    .reduce((acc, h) => acc + finiteOr(h.wt, 0), 0);
  const beStocks = holdings.filter((h) => /-BE$/i.test(h.sym || ''));
  const oneShareStubs = (losers || []).filter((l) => !isUs(l) && l.qty === 1);

  const fmtAmt = (v, sign = false) => (v == null || v === '' || typeof v === 'boolean' || !Number.isFinite(Number(v)) ? '-' : viewUsd ? fmtUsd(Number(v), sign) : fmtLakh(Number(v), sign));
  const fmtRowAmt = (v, sign = false) => (v == null || v === '' || typeof v === 'boolean' || !Number.isFinite(Number(v)) ? '-' : viewUsd ? fmtUsd(Number(v), sign) : fmtInr(Number(v), sign));
  const calcSizing = (list, useUsd = false) => {
    const items = list.map((h) => posNums(h, useUsd));
    const win = items.filter((x) => x.pnl >= 0);
    const los = items.filter((x) => x.pnl < 0);
    const winInv = win.reduce((a, x) => a + x.inv, 0);
    const winCur = win.reduce((a, x) => a + x.cur, 0);
    const winPnl = win.reduce((a, x) => a + x.pnl, 0);
    const losInv = los.reduce((a, x) => a + x.inv, 0);
    const losCur = los.reduce((a, x) => a + x.cur, 0);
    const losPnl = los.reduce((a, x) => a + x.pnl, 0);
    const totInv = winInv + losInv;
    return {
      count: list.length,
      winCount: win.length,
      winInv,
      winCur,
      winPnl,
      winInvPct: totInv > 0 ? (winInv / totInv) * 100 : 0,
      losCount: los.length,
      losInv,
      losCur,
      losPnl,
      losInvPct: totInv > 0 ? (losInv / totInv) * 100 : 0,
      totInv,
      totPnl: winPnl + losPnl,
    };
  };

  const activeSizing = calcSizing(holdings, viewUsd);
  const inSizing = inHoldings.length > 0 ? calcSizing(inHoldings, false) : null;
  const usSizing = usHoldings.length > 0 ? calcSizing(usHoldings, usInUsd) : null;
  const hasBothMarkets = Boolean(inSizing && usSizing);

  const byInvTop5 = [...holdings].sort((a, b) => posNums(b, viewUsd).inv - posNums(a, viewUsd).inv).slice(0, 5);
  const top5Underwater = byInvTop5.filter((h) => posNums(h, viewUsd).pnl < 0).length;

  const top2Win = [...holdings].filter((h) => posNums(h, viewUsd).pnl > 0).sort((a, b) => posNums(b, viewUsd).pnl - posNums(a, viewUsd).pnl).slice(0, 2);
  const top2Pnl = top2Win.reduce((a, h) => a + posNums(h, viewUsd).pnl, 0);
  const top2Inv = top2Win.reduce((a, h) => a + posNums(h, viewUsd).inv, 0);
  const restCount = holdings.length - top2Win.length;
  const restPnl = activeSizing.totPnl - top2Pnl;
  const restInv = activeSizing.totInv - top2Inv;
  const restPct = restInv > 0 ? (restPnl / restInv) * 100 : 0;
  const top2Share = activeSizing.totPnl > 0 ? (top2Pnl / activeSizing.totPnl) * 100 : 0;

  const marketStats = (list, totalCur) => {
    const inv = list.reduce((a, h) => a + (h.inv || 0), 0);
    const cur = list.reduce((a, h) => a + (h.cur || 0), 0);
    const pnl = list.reduce((a, h) => a + (h.pnl || 0), 0);
    const day = list.reduce((a, h) => a + (h.dayChg || 0), 0);
    const prev = cur - day;
    const up = list.filter((h) => h.pnl >= 0).length;
    let invUsd = 0;
    let curUsd = 0;
    let dayUsd = 0;
    let upUsd = 0;
    for (const h of list) {
      const u = resolveUsPositionUsd(h, fxRate);
      invUsd += u.invUsd;
      curUsd += u.curUsd;
      dayUsd += u.dayChgUsd;
      if (u.pnlUsd >= 0) upUsd += 1;
    }
    const pnlUsd = curUsd - invUsd;
    const pnlPctUsd = invUsd > 0 ? (pnlUsd / invUsd) * 100 : 0;
    return {
      count: list.length,
      inv,
      cur,
      pnl,
      pnlPct: inv > 0 ? (pnl / inv) * 100 : 0,
      invUsd,
      curUsd,
      pnlUsd,
      pnlPctUsd,
      dayUsd,
      day,
      dayPct: prev > 0 ? (day / prev) * 100 : 0,
      wt: totalCur > 0 ? (cur / totalCur) * 100 : 0,
      up,
      down: list.length - up,
      upUsd,
      downUsd: list.length - upUsd,
    };
  };
  const totalBaseCur = (fullPortfolio || portfolio)?.summary?.current || 0;
  const inStats = showMarketSplit ? marketStats(inHoldings, totalBaseCur) : null;
  const usStats = showMarketSplit ? marketStats(usHoldings, totalBaseCur) : null;

  return (
    <>
      {showMarketSplit && (
        <OverviewMarketSplit
          inStats={inStats}
          usStats={usStats}
          usInUsd={usInUsd}
          fxRate={fxRate}
          onSelectMarket={onSelectMarket}
        />
      )}
      {globalCues && (
        <div style={{ marginBottom: 16 }}>
          <Suspense fallback={null}>
            <GlobalCuesStrip initialData={globalCues} onGoTab={onGoTab} />
          </Suspense>
        </div>
      )}
      <section className="sheet ov-spotlight-sheet" aria-label="Live market desks and newly added features">
        <div className="sheet-head" style={{ paddingBottom: 10 }}>
          <div>
            <h2 className="sheet-title">Live desks &amp; newly added capabilities</h2>
            <p className="sheet-desc">
              Jump directly into real-time Kite NFO derivatives analytics, 5-minute intraday execution &amp; post-day forensics, automated IPO video verdicts, and the 7-gate data audit.
            </p>
          </div>
        </div>
        <div className="sheet-body" style={{ paddingTop: 4 }}>
          <div className="ov-spotlight-grid">
            <button
              type="button"
              className="ov-spot-card ov-spot-featured"
              onMouseEnter={() => prefetchTab('optionchain')}
              onFocus={() => prefetchTab('optionchain')}
              onClick={() => onGoTab('optionchain')}
            >
              <div className="ov-spot-head">
                <span className="ov-spot-ico"><Scale size={15} /></span>
                <span className="ov-spot-badge ov-spot-badge-new">New · Kite NFO</span>
              </div>
              <strong className="ov-spot-title">Nifty &amp; BankNifty Option Chain</strong>
              <span className="ov-spot-desc">Live Greeks, 1σ Straddle move, OI walls, Max Pain, Dealer Net GEX, 25Δ skew &amp; spot-derived playbooks.</span>
              <span className="ov-spot-cta">Open Option Chain <ArrowRight size={12} /></span>
            </button>

            <button
              type="button"
              className="ov-spot-card"
              onMouseEnter={() => prefetchTab('intraday')}
              onFocus={() => prefetchTab('intraday')}
              onClick={() => onGoTab('intraday')}
            >
              <div className="ov-spot-head">
                <span className="ov-spot-ico"><Zap size={15} /></span>
                <span className="ov-spot-badge">09:00 WS · 10 Strats</span>
              </div>
              <strong className="ov-spot-title">Intraday 5m &amp; Post-Day Forensics</strong>
              <span className="ov-spot-desc">15D Nifty 50 5m desk, MIS brokerage &amp; tax hover, 15:20 auto-settle &amp; Post-Day What Worked / Failed debrief.</span>
              <span className="ov-spot-cta">Open Intraday Desk <ArrowRight size={12} /></span>
            </button>

            <button
              type="button"
              className="ov-spot-card"
              onMouseEnter={() => prefetchTab('ipos')}
              onFocus={() => prefetchTab('ipos')}
              onClick={() => onGoTab('ipos')}
            >
              <div className="ov-spot-head">
                <span className="ov-spot-ico"><Rocket size={15} /></span>
                <span className="ov-spot-badge">08:20 IST Scan</span>
              </div>
              <strong className="ov-spot-title">IPO Calendar &amp; Video Analysis</strong>
              <span className="ov-spot-desc">Daily Vibhor Varshney YouTube IPO scan with Apply/Wait/Avoid verdicts, listing gains &amp; red flags.</span>
              <span className="ov-spot-cta">Open IPOs <ArrowRight size={12} /></span>
            </button>

            {onOpenDataSources && (
              <button
                type="button"
                className="ov-spot-card"
                onClick={onOpenDataSources}
              >
                <div className="ov-spot-head">
                  <span className="ov-spot-ico"><ShieldCheck size={15} /></span>
                  <span className="ov-spot-badge">7-Gate Audit</span>
                </div>
                <strong className="ov-spot-title">Data Sources &amp; Integrity Audit</strong>
                <span className="ov-spot-desc">Single-source indicator parity, split/bonus checks, bad-data quarantine &amp; 2-decimal precision.</span>
                <span className="ov-spot-cta">Inspect Audit <ArrowRight size={12} /></span>
              </button>
            )}
          </div>
        </div>
      </section>
      <section className="sheet">
        <div className="sheet-head">
          <div>
            <h2 className="sheet-title">Model recommendation breakdown (all {summary.count})</h2>
            <p className="sheet-desc">
              Rule-based 100-point score combining fundamental &amp; technical pillars (tunable via
              Custom Scoring Profiles across 49 indicators). Click any bucket to filter Fundamentals.
            </p>
          </div>
        </div>
        <div className="sheet-body">
          <div className="signal-strip">
            {['Strong Buy', 'Buy', 'Hold', 'Sell', 'Strong Sell'].map((sig) => (
              <button
                key={sig}
                type="button"
                className="signal-box"
                onClick={() => onFilterSignal(sig)}
              >
                <span className={`sig-pill ${signalClass(sig)}`}>{sig}</span>
                <span className="signal-box-count num btn-blk">{sigCounts[sig] ?? 0}</span>
                <span className="muted btn-blk" style={{ fontSize: 'var(--text-xs)' }}>holdings</span>
              </button>
            ))}
          </div>
        </div>
      </section>
      <div className="grid-2">
        <OverviewSizingCard
          activeSizing={activeSizing}
          inSizing={inSizing}
          usSizing={usSizing}
          hasBothMarkets={hasBothMarkets}
          marketFilter={marketFilter}
          usInUsd={usInUsd}
          byInvTop5={byInvTop5}
          top5Underwater={top5Underwater}
          top2Win={top2Win}
          top2Share={top2Share}
          top2Inv={top2Inv}
          restCount={restCount}
          restPnl={restPnl}
          restPct={restPct}
          fmtAmt={fmtAmt}
          fmtRowAmt={fmtRowAmt}
          onSelectMarket={onSelectMarket}
        />

        <section className="sheet">
          <div className="sheet-head">
            <div>
              <h2 className="sheet-title">Key concentration and risk cues</h2>
              <p className="sheet-desc">
                High-beta cyclical tilt with {summary.financialsWt ?? 0}% in combined financials and{' '}
                {summary.psuWt ?? 0}% in PSU and PSU-subsidiary stocks.
              </p>
            </div>
            <button type="button" className="btn btn-primary" onClick={() => onGoTab('losers')}>
              Open loss analyzer <ArrowRight size={14} />
            </button>
          </div>
          <div className="sheet-body">
            <div className="kv-grid-3">
              <div className="kv-item">
                <div className="kv-label">Top 5 / Top 10 weight</div>
                <div className="kv-val num">{summary.top5Wt ?? 0}% / {summary.top10Wt ?? 0}%</div>
              </div>
              <div className="kv-item">
                <div className="kv-label">Combined financials</div>
                <div className="kv-val num">{summary.financialsWt ?? 0}%</div>
              </div>
              <div className="kv-item">
                <div className="kv-label">PSU exposure ({summary.psuCount ?? 0})</div>
                <div className="kv-val num">{summary.psuWt ?? 0}%</div>
              </div>
              <div className="kv-item">
                <div className="kv-label">Near 52-week low</div>
                <div className="kv-val num neg">{nearLowCount} losing stocks</div>
              </div>
              <div className="kv-item">
                <div className="kv-label">Tier C red-flag loss</div>
                <div className="kv-val num neg">
                  <span className="privacy-sensitive">{fmtAmt(tierCLoss, true)}</span> ({tierC.length})
                </div>
              </div>
              <div className="kv-item">
                <div className="kv-label">{goldWt > 0 ? 'Gold hedge + cash' : 'Available cash'}</div>
                <div className="kv-val num">
                  {goldWt > 0 ? (
                    <>{goldWt.toFixed(1)}% + <span className="privacy-sensitive">{fmtInr(portfolio?.cash ?? 0)}</span></>
                  ) : (
                    <span className="privacy-sensitive">{fmtInr(portfolio?.cash ?? 0)}</span>
                  )}
                </div>
              </div>
            </div>
            {(beStocks.length > 0 || oneShareStubs.length > 0) && (
              <p className="sheet-desc" style={{ marginTop: 14 }}>
                Note:{' '}
                {beStocks.length > 0 && (
                  <>
                    <strong>{beStocks.map((b) => b.sym).join(', ')}</strong>{' '}
                    {beStocks.length === 1 ? 'trades' : 'trade'} in the Trade-to-Trade (BE) segment.{' '}
                  </>
                )}
                {oneShareStubs.length > 0 && (
                  <>
                    {oneShareStubs.length} losing 1-share holding{oneShareStubs.length === 1 ? ' is' : 's are'} flagged as optional shareholder-quota IPO stubs in the analyzer.
                  </>
                )}
              </p>
            )}
          </div>
        </section>
      </div>

      <section className="sheet" ref={heatmapRef}>
        <div className="sheet-head">
          <div>
            <h2 className="sheet-title">Sector allocation &amp; portfolio heatmap</h2>
            <p className="sheet-desc">
              Sorted by current market value across all {summary.count} holdings. Toggle Heatmap for an interactive proportional treemap.
            </p>
          </div>
          <div className="segmented" role="tablist" aria-label="Allocation view">
            <button type="button" role="tab" aria-selected={allocView === 'bars'} className={`seg-btn ${allocView === 'bars' ? 'active' : ''}`} onClick={() => { setAllocView('bars'); onSubTabChangeRef.current?.('bars'); }}>
              Sector Bars
            </button>
            <button type="button" role="tab" aria-selected={allocView === 'heatmap'} className={`seg-btn ${allocView === 'heatmap' ? 'active' : ''}`} onClick={() => { setAllocView('heatmap'); onSubTabChangeRef.current?.('heatmap'); }}>
              Treemap Heatmap
            </button>
          </div>
        </div>
        <div className="sheet-body">
          {allocView === 'heatmap' ? (
            <Suspense fallback={<div className="muted" style={{ padding: 24 }}>Loading heatmap…</div>}>
              <PortfolioTreemap
                items={holdings}
                sizeBy="cur"
                defaultColorBy="dayPct"
                title="Portfolio Treemap Heatmap"
                subtitle="Sized by current position value, grouped by sector"
                usCurrency={usCurrency}
                fxRate={fxRate}
                onSelectStock={(st) => onOpenLoser(st.sym, isUs(st) ? 'US' : 'IN')}
              />
            </Suspense>
          ) : sectors.map((s) => (
            <div
              className={`bar-row ${onOpenSector ? 'clickable' : ''}`}
              key={s.sector}
              role={onOpenSector ? 'button' : undefined}
              tabIndex={onOpenSector ? 0 : undefined}
              onClick={() => onOpenSector && onOpenSector(s.sector)}
              onKeyDown={(e) => {
                if (onOpenSector && (e.key === 'Enter' || e.key === ' ')) {
                  e.preventDefault();
                  onOpenSector(s.sector);
                }
              }}
              title={onOpenSector ? `View ${s.sector} peers` : undefined}
            >
              <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {s.sector} <span className="muted num">({s.count})</span>
              </div>
              <div className="bar-track">
                <div
                  className={`bar-fill ${(viewUsd && s.pnlUsd != null ? s.pnlUsd : s.pnl) >= 0 ? 'pos-bg' : 'neg-bg'}`}
                  style={{ width: `${Math.max(0, Math.min(100, (finiteOr(s.wt, 0) / maxSectorWt) * 100))}%` }}
                />
              </div>
              <div className="num r" style={{ textAlign: 'right' }}>
                <span className="privacy-sensitive">{fmtAmt(viewUsd && s.curUsd != null ? s.curUsd : s.cur)}</span> <span className="muted">{s.wt}%</span>
              </div>
              <div className={`num bar-ret ${(viewUsd && s.retPctUsd != null ? s.retPctUsd : s.retPct) >= 0 ? 'pos' : 'neg'}`} style={{ textAlign: 'right' }}>
                {fmtPct(viewUsd && s.retPctUsd != null ? s.retPctUsd : s.retPct)}
              </div>
            </div>
          ))}
        </div>
      </section>

      <div ref={deployRef}>
        {deployMounted ? (
          <Suspense fallback={<section className="sheet"><div className="empty-state">Loading fresh cash planner…</div></section>}>
            <DeployCashPanel
              holdings={holdings}
              marketFilter={marketFilter}
              usCurrency={usCurrency}
              fxRate={fxRate}
              onBatchQueue={onBatchQueue}
              onAddAction={onAddAction}
              onSelectStock={(st) => onOpenLoser(st.sym, isUs(st) ? 'US' : 'IN')}
              onToast={onToast}
              defaultExpanded
              expandSeq={deployExpandSeq}
            />
          </Suspense>
        ) : (
          <section className="sheet">
            <div className="sheet-head">
              <div>
                <h2 className="sheet-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Wallet size={17} /> Deploy Fresh Cash
                </h2>
                <p className="sheet-desc">
                  Enter an INR budget to auto-generate a balanced buy plan across your underweight, high-conviction, or dip-buy holdings.
                </p>
              </div>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setDeployMounted(true);
                  setDeployExpandSeq((n) => n + 1);
                }}
              >
                Plan cash deployment <ChevronDown size={14} />
              </button>
            </div>
          </section>
        )}
      </div>

      <OverviewMoversGrid
        topGainers={topGainers}
        topLosers={topLosers}
        viewUsd={viewUsd}
        fxRate={fxRate}
        fmtRowAmt={fmtRowAmt}
        onOpenLoser={onOpenLoser}
      />

      <OverviewQuickLaunch
        onGoTab={onGoTab}
        onOpenBrokers={onOpenBrokers}
        onOpenDataSources={onOpenDataSources}
      />
    </>
  );
}
