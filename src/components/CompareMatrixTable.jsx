import React, { useMemo } from 'react';
import { LineChart, X } from 'lucide-react';
import BrokerIcons from './BrokerIcons';
import CompanyHoverCard from './CompanyHoverCard';
import InfoTip from './InfoTip';
import { deriveFundamentals, getVisibleIndicators } from '../utils/indicatorCatalog';
import { dayMoveInfo, fmtInr, fmtPct, fmtPrice, fmtQty, fmtUsd, resolveUsPositionUsd, resolveUsdPrice, signalClass, tierLabel } from '../utils/format';
import { computeDcfValuation, deriveStockDcfInputs, solveReverseDcf } from '../utils/dcfValuation';
import { COLORS, bestIndices, isUs, stockCompareKey } from '../utils/compareBasics';
import { optNum } from '../utils/safePrimitives';

export default function CompareMatrixTable({
  selected,
  usCurrency,
  safeFx,
  hiddenIndicators = [],
  onSelectStock,
  onOpenChart,
  onRemoveSym,
}) {
  const visibleFund = useMemo(
    () => getVisibleIndicators('fundamental', hiddenIndicators),
    [hiddenIndicators]
  );
  const visibleTech = useMemo(
    () => getVisibleIndicators('technical', hiddenIndicators),
    [hiddenIndicators]
  );
  const fmtVal = (st, v) => {
    const n = optNum(v);
    if (n == null) return '-';
    return isUs(st) && usCurrency === 'USD' ? fmtUsd(n / safeFx) : fmtPrice(n);
  };

  const dcfMap = useMemo(() => {
    const m = new Map();
    for (const st of selected || []) {
      const showUsd = isUs(st) && usCurrency === 'USD';
      const inp = deriveStockDcfInputs(st, showUsd, safeFx);
      const dcf = computeDcfValuation(inp);
      const rev = solveReverseDcf(inp);
      m.set(stockCompareKey(st), { showUsd, dcf, rev });
    }
    return m;
  }, [selected, usCurrency, safeFx]);

  const sections = [
    {
      title: 'Price & model signal',
      rows: [
        {
          label: 'LTP',
          render: (st) => {
            const showUsd = isUs(st) && usCurrency === 'USD';
            return <strong>{showUsd ? fmtUsd(resolveUsdPrice(st.ltpUsd, st.ltp, safeFx)) : fmtPrice(st.ltp)}</strong>;
          },
        },
        {
          label: 'Day change',
          render: (st) => {
            const dm = dayMoveInfo(st, isUs(st) && usCurrency === 'USD', safeFx);
            return dm ? <span className={dm.cls}>{dm.text}</span> : '-';
          },
          best: 'high',
          get: (st) => st.dayPct,
        },
        {
          label: 'Signal',
          tip: 'signal',
          render: (st) => st.signal ? <span className={`sig-pill ${signalClass(st.signal)}`}>{st.signal}</span> : '-',
        },
        { label: 'Total score', render: (st) => st.score != null ? <strong>{st.score}/100</strong> : '-', best: 'high', get: (st) => st.score },
        { label: 'Fundamental score', render: (st) => st.fundScore != null ? `${st.fundScore}/${st.fundMax ?? 60}` : '-', best: 'high', get: (st) => st.fundScore },
        { label: 'Technical score', render: (st) => st.techScore != null ? `${st.techScore}/${st.techMax ?? 40}` : '-', best: 'high', get: (st) => st.techScore },
        { label: 'Tier', render: (st) => st.tier ? <span className={`tier-pill tier-${st.tier}`}>Tier {st.tier}: {tierLabel(st.tier)}</span> : '-' },
        { label: 'Sector', render: (st) => st.sector || '-' },
        { label: 'Market cap', render: (st) => st.fundamentals?.mcap || '-' },
        {
          label: 'DCF intrinsic value',
          best: 'high',
          get: (st) => dcfMap.get(stockCompareKey(st))?.dcf?.upsidePct ?? null,
          render: (st) => {
            const entry = dcfMap.get(stockCompareKey(st));
            if (!entry || !(entry.dcf.intrinsicValue > 0)) return '-';
            const px = entry.showUsd ? fmtUsd(entry.dcf.intrinsicValue) : fmtPrice(entry.dcf.intrinsicValue);
            const cls = entry.dcf.upsidePct >= 15 ? 'pos' : entry.dcf.upsidePct <= -15 ? 'neg' : '';
            return <span className={cls}><strong>{px}</strong> ({fmtPct(entry.dcf.upsidePct)})</span>;
          },
        },
        {
          label: 'Reverse-DCF implied CAGR',
          best: 'low',
          get: (st) => dcfMap.get(stockCompareKey(st))?.rev?.impliedGrowthPct ?? null,
          render: (st) => {
            const rev = dcfMap.get(stockCompareKey(st))?.rev;
            if (!rev?.feasible || rev.impliedGrowthPct == null) return '-';
            return `${rev.clamped === 'high' ? '>' : rev.clamped === 'low' ? '<' : ''}${rev.impliedGrowthPct}% / yr`;
          },
        },
      ],
    },
    {
      title: 'Your position',
      rows: [
        { label: 'Quantity', render: (st) => (st.isIndexStock ? 'Index' : st.isWatchlist ? 'Watchlist' : <span className="privacy-sensitive">{fmtQty(st.qty)}</span>) },
        {
          label: 'Avg buy',
          render: (st) => {
            if (st.isWatchlist) return '-';
            return (
              <span className="privacy-sensitive">
                {isUs(st) && usCurrency === 'USD'
                  ? fmtUsd(resolveUsPositionUsd(st, safeFx).avgUsd)
                  : fmtPrice(st.avg)}
              </span>
            );
          },
        },
        {
          label: 'Invested',
          render: (st) => {
            if (st.isWatchlist) return '-';
            return (
              <span className="privacy-sensitive">
                {isUs(st) && usCurrency === 'USD'
                  ? fmtUsd(resolveUsPositionUsd(st, safeFx).invUsd)
                  : fmtInr(st.inv)}
              </span>
            );
          },
        },
        {
          label: 'Current value',
          render: (st) => {
            if (st.isWatchlist) return '-';
            return (
              <span className="privacy-sensitive">
                {isUs(st) && usCurrency === 'USD'
                  ? fmtUsd(resolveUsPositionUsd(st, safeFx).curUsd)
                  : fmtInr(st.cur)}
              </span>
            );
          },
        },
        { label: 'Portfolio weight', render: (st) => st.isWatchlist ? '-' : `${(optNum(st.wt) ?? 0).toFixed(2)}%` },
        {
          label: 'Unrealized P&L',
          render: (st) => {
            if (st.isWatchlist) return '-';
            const showUsd = isUs(st) && usCurrency === 'USD';
            const u = showUsd ? resolveUsPositionUsd(st, safeFx) : null;
            const pnlVal = optNum(showUsd ? u.pnlUsd : st.pnl);
            const pctVal = showUsd ? u.pnlPctUsd : st.pnlPct;
            return (
              <span className={pnlVal == null ? 'muted' : pnlVal >= 0 ? 'pos' : 'neg'}>
                <span className="privacy-sensitive">{showUsd ? fmtUsd(u.pnlUsd, true) : fmtInr(st.pnl, true)}</span> ({fmtPct(pctVal)})
              </span>
            );
          },
          best: 'high',
          get: (st) => {
            if (st.isWatchlist) return null;
            return isUs(st) && usCurrency === 'USD' ? resolveUsPositionUsd(st, safeFx).pnlPctUsd : st.pnlPct;
          },
        },
        {
          label: 'Day P&L',
          render: (st) => {
            if (st.isWatchlist || optNum(st.dayChg) == null) return '-';
            const showUsd = isUs(st) && usCurrency === 'USD';
            const dayVal = optNum(showUsd ? resolveUsPositionUsd(st, safeFx).dayChgUsd : st.dayChg);
            return (
              <span className={`${dayVal == null ? 'muted' : dayVal >= 0 ? 'pos' : 'neg'} privacy-sensitive`}>
                {showUsd ? fmtUsd(dayVal, true) : fmtInr(st.dayChg, true)}
              </span>
            );
          },
        },
      ],
    },
    {
      title: `Fundamentals (${visibleFund.length} indicators)`,
      rows: visibleFund.map((ind) => ({
        label: ind.label,
        tip: ind.tipId,
        best: ind.compareBest,
        get: (st) => {
          const derived = deriveFundamentals(st, { usCurrency, fxRate: safeFx });
          return ind.numVal ? ind.numVal(st, { derived, usCurrency, fxRate: safeFx }) : null;
        },
        render: (st) => {
          const derived = deriveFundamentals(st, { usCurrency, fxRate: safeFx });
          const ctx = { derived, usCurrency, fxRate: safeFx };
          const cls = ind.tone ? ind.tone(st, ctx) : '';
          const txt = ind.format(st, ctx);
          return cls ? <span className={cls}>{txt}</span> : txt;
        },
      })),
    },
    {
      title: `Technicals & key levels (${visibleTech.length} indicators)`,
      rows: [
        { label: 'Trend', render: (st) => st.tech?.trend || '-' },
        ...visibleTech.map((ind) => ({
          label: ind.label,
          tip: ind.tipId,
          render: (st) => {
            const showUsd = isUs(st) && usCurrency === 'USD';
            const ctx = { showUsd, safeFx };
            const cls = ind.tone ? ind.tone(st, ctx) : '';
            const txt = ind.format(st, ctx);
            const sub = ind.subText ? ind.subText(st, ctx) : '';
            return (
              <span className={cls}>
                {txt}
                {sub ? <span className="muted" style={{ fontSize: '0.7rem', marginLeft: 4 }}>({sub})</span> : null}
              </span>
            );
          },
        })),
        { label: '1M return', get: (st) => st.tech?.ret1M, best: 'high', render: (st) => st.tech?.ret1M != null ? <span className={st.tech.ret1M >= 0 ? 'pos' : 'neg'}>{fmtPct(st.tech.ret1M)}</span> : '-' },
        { label: '3M return', get: (st) => st.tech?.ret3M, best: 'high', render: (st) => st.tech?.ret3M != null ? <span className={st.tech.ret3M >= 0 ? 'pos' : 'neg'}>{fmtPct(st.tech.ret3M)}</span> : '-' },
        { label: '6M return', get: (st) => st.tech?.ret6M, best: 'high', render: (st) => st.tech?.ret6M != null ? <span className={st.tech.ret6M >= 0 ? 'pos' : 'neg'}>{fmtPct(st.tech.ret6M)}</span> : '-' },
        { label: '1Y return', get: (st) => st.tech?.ret1Y, best: 'high', render: (st) => st.tech?.ret1Y != null ? <span className={st.tech.ret1Y >= 0 ? 'pos' : 'neg'}>{fmtPct(st.tech.ret1Y)}</span> : '-' },
        { label: '52W High / From hi', render: (st) => st.tech?.hi52 != null ? `${fmtVal(st, st.tech.hi52)} (${fmtPct(st.tech.fromHi)})` : '-' },
        { label: '52W Low / From lo', render: (st) => st.tech?.lo52 != null ? `${fmtVal(st, st.tech.lo52)} (${fmtPct(st.tech.fromLo)})` : '-' },
        { label: 'Stop-loss', tip: 'sl', render: (st) => st.tech?.sl != null ? <span className="neg">{fmtVal(st, st.tech.sl)}</span> : '-' },
      ],
    },
    {
      title: 'Qualitative summary',
      rows: [
        { label: 'Overview', render: (st) => <span className="cmp-prose">{st.fundamentals?.summary || '-'}</span>, align: 'top' },
        { label: 'Bull case', render: (st) => <span className="cmp-prose pos">{st.fundamentals?.bull || '-'}</span>, align: 'top' },
        { label: 'Bear case', render: (st) => <span className="cmp-prose neg">{st.fundamentals?.bear || '-'}</span>, align: 'top' },
      ],
    },
  ];

  return (
    <div className="table-wrap">
      <table className="cmp-matrix">
        <thead>
          <tr>
            <th className="cmp-sticky-col">Metric</th>
            {selected.map((st, idx) => {
              const sk = stockCompareKey(st);
              return (
              <th key={sk} style={{ minWidth: 165 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                  <button
                    type="button"
                    className="cmp-col-head-btn"
                    onClick={() => onSelectStock && onSelectStock(st.sym, isUs(st) ? 'US' : 'IN')}
                    title={`Open ${st.sym} details`}
                  >
                    <span className="cmp-chip-dot" style={{ background: COLORS[idx % COLORS.length] }} />
                    <BrokerIcons brokers={st.brokers} size={15} />
                    <CompanyHoverCard stock={st}><strong>{st.sym}</strong></CompanyHoverCard>
                  </button>
                  <div style={{ display: 'inline-flex', gap: 2 }}>
                    {onOpenChart && (
                      <button
                        type="button"
                        className="btn btn-ghost"
                        style={{ padding: 3 }}
                        title={`Open ${st.sym} chart`}
                        aria-label={`Open ${st.sym} chart`}
                        onClick={() => onOpenChart(st.sym, isUs(st) ? 'US' : 'IN')}
                      >
                        <LineChart size={13} />
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-ghost"
                      style={{ padding: 3 }}
                      title={`Remove ${st.sym}`}
                      aria-label={`Remove ${st.sym} from comparison`}
                      onClick={() => onRemoveSym(sk)}
                    >
                      <X size={13} />
                    </button>
                  </div>
                </div>
                <div className="muted" style={{ fontSize: '0.68rem', fontWeight: 400, marginTop: 2 }}>
                  {st.exch}{st.isIndexStock ? ' · Index' : st.isWatchlist ? ' · Watchlist' : ''}
                </div>
              </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {sections.map((sec) => (
            <React.Fragment key={sec.title}>
              <tr className="cmp-sec-row">
                <td colSpan={selected.length + 1}>{sec.title}</td>
              </tr>
              {sec.rows.map((row) => {
                const winners = row.best && row.get ? bestIndices(selected, row.get, row.best) : new Set();
                return (
                  <tr key={`${sec.title}-${row.label}`}>
                    <td className="cmp-sticky-col cmp-metric-label">
                      {row.tip ? <InfoTip id={row.tip}>{row.label}</InfoTip> : row.label}
                    </td>
                    {selected.map((st, idx) => {
                      const isBest = winners.has(idx);
                      const content = row.render ? row.render(st) : (row.get ? row.get(st) ?? '-' : '-');
                      return (
                        <td
                          key={stockCompareKey(st)}
                          className={`num ${isBest ? 'cmp-best' : ''}`}
                          style={row.align === 'top' ? { verticalAlign: 'top' } : undefined}
                        >
                          {content}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </React.Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}
