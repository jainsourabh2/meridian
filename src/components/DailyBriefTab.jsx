import React, { useMemo } from 'react';
import { Activity, AlertTriangle, Calendar, Printer, Sunrise, TrendingDown, TrendingUp } from 'lucide-react';
import GlobalCuesStrip from './GlobalCuesStrip';
import { fmtInr, fmtLakh, fmtPct, fmtPrice, fmtUsd, isUsHolding, lookupPatternsForStock, resolveUsdPrice } from '../utils/format';
import { effectiveIpoStatus } from '../utils/planningMath';
import { optNum, safePositiveFx } from '../utils/safePrimitives';

export default function DailyBriefTab({
  portfolio,
  userState,
  patternsMap = {},
  corporateActions,
  iposData,
  globalCues = null,
  usCurrency = 'USD',
  fxRate = 86,
  onSelectStock,
  onGoTab,
}) {
  const holdings = portfolio?.holdings || [];
  const summary = portfolio?.summary || {};
  const customSLs = userState?.customSLs || {};
  const safeFx = safePositiveFx(fxRate, 86);
  const fmtHoldingLtp = (h) => (
    isUsHolding(h) && usCurrency === 'USD'
      ? fmtUsd(resolveUsdPrice(h.ltpUsd, h.ltp, safeFx))
      : fmtPrice(h.ltp)
  );

  const brief = useMemo(() => {
    const byDay = [...holdings].filter((h) => Number.isFinite(h.dayPct));
    const gainers = [...byDay].filter((h) => h.dayPct > 0).sort((a, b) => b.dayPct - a.dayPct).slice(0, 5);
    const losers = [...byDay].filter((h) => h.dayPct < 0).sort((a, b) => a.dayPct - b.dayPct).slice(0, 5);
    const usMoves = [...holdings].filter((h) => isUsHolding(h)).sort((a, b) => Math.abs(b.dayPct || 0) - Math.abs(a.dayPct || 0));

    const nearSl = holdings
      .map((h) => {
        const rawCustom = Object.hasOwn(customSLs, h.sym) ? customSLs[h.sym] : null;
        const customNum = rawCustom != null && rawCustom !== '' && typeof rawCustom !== 'boolean' ? Number(rawCustom) : NaN;
        const techSl = h.tech?.sl != null && h.tech.sl !== '' && typeof h.tech.sl !== 'boolean' ? Number(h.tech.sl) : NaN;
        const ltpNum = h.ltp != null && h.ltp !== '' && typeof h.ltp !== 'boolean' ? Number(h.ltp) : NaN;
        const sl = Number.isFinite(customNum) && customNum > 0
          ? customNum
          : (Number.isFinite(techSl) ? techSl : null);
        if (!Number.isFinite(sl) || sl <= 0 || !Number.isFinite(ltpNum) || ltpNum <= 0) return null;
        const distPct = ((ltpNum - sl) / ltpNum) * 100;
        return distPct <= 3.5 ? { ...h, sl, distPct } : null;
      })
      .filter(Boolean)
      .sort((a, b) => a.distPct - b.distPct);

    const patterns = [];
    for (const h of holdings) {
      const pats = lookupPatternsForStock(patternsMap, h);
      if (pats.length) patterns.push({ sym: h.sym, pat: pats[0], ltp: h.ltp, ltpUsd: h.ltpUsd, exch: h.exch, market: isUsHolding(h) ? 'US' : 'IN' });
    }

    const now = Date.now();
    const in14 = now + 14 * 86400000;
    const caKeyOf = (x) => {
      const us = isUsHolding(x);
      const s = String(x?.sym || '').toUpperCase();
      return `${us ? 'US' : 'IN'}:${us ? s.replace(/\.US$/i, '') : s}`;
    };
    const hSet = new Set(holdings.filter((h) => h?.sym).map(caKeyOf));
    const upcomingCa = (corporateActions?.items || [])
      .filter((c) => {
        if (!c?.sym || !hSet.has(caKeyOf(c))) return false;
        const dt = Date.parse(c.exDate || c.payDate || c.keyDate || '');
        return Number.isFinite(dt) && dt >= now - 86400000 && dt <= in14;
      })
      .slice(0, 10);

    const openIpos = (iposData?.items || []).filter((i) => effectiveIpoStatus(i) === 'open');
    return { gainers, losers, usMoves, nearSl, patterns: patterns.slice(0, 10), upcomingCa, openIpos };
  }, [holdings, customSLs, patternsMap, corporateActions, iposData]);

  const hr = new Date().getHours();
  const edition = hr < 12 ? 'Morning brief' : hr < 16 ? 'Mid-day brief' : 'Closing brief';

  return (
    <section className="sheet">
      <div className="sheet-head">
        <div>
          <h2 className="sheet-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Sunrise size={18} /> {edition} · {portfolio?.asOf || 'Today'}
          </h2>
          <p className="sheet-desc">
            One-screen digest of overnight US moves, today&apos;s biggest movers, stocks near stop-loss, chart patterns, upcoming events, and open IPOs.
          </p>
        </div>
        <button type="button" className="btn" onClick={() => window.print()}>
          <Printer size={14} /> Print / Save PDF
        </button>
      </div>

      <div className="sheet-body" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <GlobalCuesStrip initialData={globalCues} onGoTab={onGoTab} />
        <div className="admin-kpis num">
          <div className="admin-kpi"><span>Portfolio value</span><strong className="privacy-sensitive">{fmtLakh(summary.current)}</strong><small>Invested <span className="privacy-sensitive">{fmtLakh(summary.invested)}</span></small></div>
          <div className="admin-kpi"><span>Day change</span><strong className={`${optNum(summary.dayChg) == null ? 'muted' : optNum(summary.dayChg) >= 0 ? 'pos' : 'neg'} privacy-sensitive`}>{fmtInr(summary.dayChg, true)}</strong><small>{fmtPct(summary.dayPct, true, 2)}</small></div>
          <div className="admin-kpi"><span>Near stop-loss (≤3.5%)</span><strong className={brief.nearSl.length ? 'neg' : 'pos'}>{brief.nearSl.length}</strong><small>Needs review</small></div>
          <div className="admin-kpi"><span>Open IPOs / 14d events</span><strong>{brief.openIpos.length} / {brief.upcomingCa.length}</strong><small>Actionable calendar</small></div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(300px, 100%), 1fr))', gap: 12 }}>
          <div style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 12 }}>
            <h3 style={{ fontSize: 'var(--text-sm)', margin: '0 0 8px', display: 'flex', alignItems: 'center', gap: 6 }}>
              <TrendingUp size={15} className="pos" /> Top 5 gainers today
            </h3>
            {brief.gainers.length === 0 ? (
              <p className="muted" style={{ fontSize: 'var(--text-xs)', margin: 0 }}>No advancing stocks today.</p>
            ) : brief.gainers.map((h) => {
              const mkt = isUsHolding(h) ? 'US' : 'IN';
              return (
                <div key={`${mkt}:${h.sym}`} style={{ display: 'flex', justifyContent: 'space-between', padding: '5px 0', borderBottom: '1px solid var(--border)', fontSize: 'var(--text-xs)' }}>
                  <button type="button" className="sym-link-btn" onClick={() => onSelectStock?.(h.sym, mkt)}>{h.sym}</button>
                  <span className="num pos"><strong>{fmtPct(h.dayPct, true, 2)}</strong> ({fmtHoldingLtp(h)})</span>
                </div>
              );
            })}
          </div>

          <div style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 12 }}>
            <h3 style={{ fontSize: 'var(--text-sm)', margin: '0 0 8px', display: 'flex', alignItems: 'center', gap: 6 }}>
              <TrendingDown size={15} className="neg" /> Top 5 losers today
            </h3>
            {brief.losers.length === 0 ? (
              <p className="muted" style={{ fontSize: 'var(--text-xs)', margin: 0 }}>No declining stocks today.</p>
            ) : brief.losers.map((h) => {
              const mkt = isUsHolding(h) ? 'US' : 'IN';
              return (
                <div key={`${mkt}:${h.sym}`} style={{ display: 'flex', justifyContent: 'space-between', padding: '5px 0', borderBottom: '1px solid var(--border)', fontSize: 'var(--text-xs)' }}>
                  <button type="button" className="sym-link-btn" onClick={() => onSelectStock?.(h.sym, mkt)}>{h.sym}</button>
                  <span className="num neg"><strong>{fmtPct(h.dayPct, true, 2)}</strong> ({fmtHoldingLtp(h)})</span>
                </div>
              );
            })}
          </div>

          <div style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 12 }}>
            <h3 style={{ fontSize: 'var(--text-sm)', margin: '0 0 8px', display: 'flex', alignItems: 'center', gap: 6 }}>
              <AlertTriangle size={15} style={{ color: '#d97706' }} /> Within 3.5% of stop-loss
            </h3>
            {brief.nearSl.length === 0 ? (
              <p className="muted" style={{ fontSize: 'var(--text-xs)', margin: 0 }}>No holdings currently close to their stop-loss.</p>
            ) : brief.nearSl.slice(0, 8).map((h) => {
              const mkt = isUsHolding(h) ? 'US' : 'IN';
              return (
                <div key={`${mkt}:${h.sym}`} style={{ display: 'flex', justifyContent: 'space-between', padding: '5px 0', borderBottom: '1px solid var(--border)', fontSize: 'var(--text-xs)' }}>
                  <button type="button" className="sym-link-btn" onClick={() => onSelectStock?.(h.sym, mkt)}>{h.sym}</button>
                  <span className={`num ${h.distPct <= 0 ? 'neg' : 'warn-text'}`}>
                    SL {mkt === 'US' && usCurrency === 'USD' ? fmtUsd(h.sl / safeFx) : fmtPrice(h.sl)} ({h.distPct <= 0 ? 'BREACHED' : `${h.distPct.toFixed(1)}% away`})
                  </span>
                </div>
              );
            })}
          </div>

          <div style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 12 }}>
            <h3 style={{ fontSize: 'var(--text-sm)', margin: '0 0 8px', display: 'flex', alignItems: 'center', gap: 6 }}>
              <Calendar size={15} /> Upcoming events &amp; open IPOs
            </h3>
            {brief.openIpos.map((i) => {
              const vc = String(i.videoSummary?.verdictCode || '').toUpperCase();
              const vCls = vc.startsWith('APPLY') ? 'ipo-vid-verdict-apply' : vc === 'AVOID' ? 'ipo-vid-verdict-avoid' : 'ipo-vid-verdict-wait';
              return (
                <div key={i.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, flexWrap: 'wrap', padding: '5px 0', borderBottom: '1px solid var(--border)', fontSize: 'var(--text-xs)' }}>
                  <button type="button" className="sym-link-btn" style={{ textAlign: 'left', fontWeight: 400 }} onClick={() => onGoTab?.('ipos')}>
                    <span className="ipo-st ipo-st-open" style={{ fontSize: '0.6rem', marginRight: 5 }}>IPO</span>
                    <strong>{i.name}</strong>
                  </button>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    {i.videoSummary?.verdictLabel && (
                      <span className={`ipo-vid-badge ${vCls}`} style={{ fontSize: '0.62rem', padding: '1px 6px' }}>
                        {i.videoSummary.verdictLabel}
                      </span>
                    )}
                    <span className="muted num">Closes {i.closeDate || 'TBA'}</span>
                  </span>
                </div>
              );
            })}
            {brief.upcomingCa.map((c) => (
              <div key={c.id} style={{ display: 'flex', justifyContent: 'space-between', padding: '5px 0', borderBottom: '1px solid var(--border)', fontSize: 'var(--text-xs)' }}>
                <span><button type="button" className="sym-link-btn" onClick={() => onSelectStock?.(c.sym, isUsHolding(c) ? 'US' : 'IN')}>{c.sym}</button> · {c.type}</span>
                <span className="muted num">{c.exDate || c.payDate || c.keyDate}</span>
              </div>
            ))}
            {brief.openIpos.length === 0 && brief.upcomingCa.length === 0 && (
              <p className="muted" style={{ fontSize: 'var(--text-xs)', margin: 0 }}>No open IPOs or portfolio events in the next 14 days.</p>
            )}
          </div>

          <div style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 12 }}>
            <h3 style={{ fontSize: 'var(--text-sm)', margin: '0 0 8px', display: 'flex', alignItems: 'center', gap: 6 }}>
              <Activity size={15} /> Detected chart patterns ({brief.patterns.length})
            </h3>
            {brief.patterns.length === 0 ? (
              <p className="muted" style={{ fontSize: 'var(--text-xs)', margin: 0 }}>No active classical chart patterns detected across your holdings today.</p>
            ) : brief.patterns.map((entry) => {
              const bias = String(entry.pat?.bias || '');
              const patCls = bias === 'Bullish' ? 'pat-bull' : bias === 'Bearish' ? 'pat-bear' : 'pat-neut';
              return (
                <div key={`${entry.market}:${entry.sym}`} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, padding: '5px 0', borderBottom: '1px solid var(--border)', fontSize: 'var(--text-xs)' }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                    <button type="button" className="sym-link-btn" onClick={() => onSelectStock?.(entry.sym, entry.market)}>{entry.sym}</button>
                    <span className={`pat-pill ${patCls}`} style={{ fontSize: '0.62rem', padding: '1px 6px' }}>
                      {entry.pat?.name || 'Pattern'}
                    </span>
                  </span>
                  <span className="num muted" style={{ whiteSpace: 'nowrap' }}>
                    {entry.pat?.confidence != null ? `${entry.pat.confidence}% · ` : ''}{fmtHoldingLtp(entry)}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        {brief.usMoves.length > 0 && (
          <div style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 12 }}>
            <h3 style={{ fontSize: 'var(--text-sm)', margin: '0 0 8px' }}>Overnight US moves</h3>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {brief.usMoves.map((h) => (
                <button key={`US:${h.sym}`} type="button" className="btn" style={{ padding: '4px 9px', fontSize: '0.74rem' }} onClick={() => onSelectStock?.(h.sym, 'US')}>
                  <strong>{h.sym}</strong>{' '}
                  <span className={`num ${optNum(h.dayPct) == null ? 'muted' : optNum(h.dayPct) >= 0 ? 'pos' : 'neg'}`}>{fmtPct(h.dayPct, true, 2)}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
