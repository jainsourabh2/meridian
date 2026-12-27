import React, { useMemo, useState } from 'react';
import { Calendar, Loader2, RefreshCw } from 'lucide-react';
import BrokerIcons from './BrokerIcons';
import CompanyHoverCard from './CompanyHoverCard';
import InfoTip from './InfoTip';
import { caTypeBadgeClass, daysFromToday, fmtInr, fmtQty, fmtShortDate, fmtUsd, isUsHolding } from '../utils/format';
import { safePositiveFx } from '../utils/planningMath';
import { optNum } from '../utils/safePrimitives';

const CA_TYPES = [
  ['ALL', 'All events'],
  ['DIVIDEND', 'Dividends'],
  ['SPLIT_BONUS', 'Bonus / Split'],
  ['EARNINGS', 'Earnings'],
  ['OTHER', 'Other'],
];

export default function CorporateActionsTab({
  holdings = [],
  marketFilter = 'ALL',
  usCurrency = 'USD',
  fxRate = 86,
  corporateActions,
  caRefreshing = false,
  autoFetchEnabled = false,
  onRefreshCorporateActions,
  onSelectStock,
}) {
  const safeFx = safePositiveFx(fxRate, 86);
  const [caTypeFilter, setCaTypeFilter] = useState('ALL');

  const caKeyOf = (x) => {
    const us = isUsHolding(x);
    const s = String(x?.sym || '').toUpperCase();
    return `${us ? 'US' : 'IN'}:${us ? s.replace(/\.US$/i, '') : s}`;
  };

  const holdingByKey = useMemo(() => {
    const m = new Map();
    for (const h of holdings) {
      if (h?.sym) m.set(caKeyOf(h), h);
    }
    return m;
  }, [holdings]);

  const portfolioActions = useMemo(() => {
    const raw = corporateActions?.items || [];
    const matched = [];
    for (const item of raw) {
      const h = item?.sym ? holdingByKey.get(caKeyOf(item)) : null;
      if (!h) continue;
      const exDays = daysFromToday(item.exDate);
      const exUpcoming = Boolean(item.exDate && exDays !== null && exDays >= 0);
      const keyDate = exUpcoming ? item.exDate : (item.payDate || item.exDate);
      const days = daysFromToday(keyDate);
      if (days !== null && days < -7) continue;
      const dateKind = exUpcoming ? 'Ex-date' : item.payDate ? 'Pay date' : 'Date';
      let estInr = null;
      let estUsd = null;
      const rawAmt = optNum(item.amountPerShare);
      const qtyNum = optNum(h.qty);
      if (rawAmt != null && rawAmt > 0 && qtyNum != null && qtyNum > 0) {
        if (item.currency === 'USD') {
          estUsd = rawAmt * qtyNum;
          estInr = estUsd * safeFx;
        } else {
          estInr = rawAmt * qtyNum;
          estUsd = estInr / safeFx;
        }
      }
      matched.push({ ...item, holding: h, keyDate, days, dateKind, estInr, estUsd });
    }
    matched.sort((a, b) => (a.keyDate || '9999').localeCompare(b.keyDate || '9999'));
    return matched;
  }, [corporateActions, holdingByKey, safeFx]);

  const filteredActions = useMemo(() => {
    if (caTypeFilter === 'ALL') return portfolioActions;
    if (caTypeFilter === 'SPLIT_BONUS') return portfolioActions.filter((a) => ['SPLIT', 'BONUS', 'RIGHTS'].includes(a.type));
    return portfolioActions.filter((a) => a.type === caTypeFilter);
  }, [portfolioActions, caTypeFilter]);

  const soonActions = useMemo(
    () => portfolioActions.filter((a) => a.status === 'confirmed' && a.days !== null && a.days >= 0 && a.days <= 30),
    [portfolioActions]
  );

  const soonEstDivInr = useMemo(
    () => soonActions.filter((a) => a.type === 'DIVIDEND' && a.estInr != null).reduce((s, a) => s + a.estInr, 0),
    [soonActions]
  );

  const totalEstDivInr = useMemo(
    () => portfolioActions.filter((a) => a.type === 'DIVIDEND' && a.estInr != null && a.status === 'confirmed').reduce((s, a) => s + a.estInr, 0),
    [portfolioActions]
  );

  const fmtActionPayout = (a) => {
    if (a.estInr == null) return '-';
    if (isUsHolding(a) && usCurrency === 'USD') return fmtUsd(a.estUsd);
    return fmtInr(a.estInr);
  };

  return (
    <>
      {soonActions.length > 0 && (
        <section className="sheet ca-strip-sheet">
          <div className="ca-strip-head">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <Calendar size={16} style={{ color: 'var(--accent)' }} />
              <strong>Next 30 days</strong>
              <span className="muted num" style={{ fontSize: 'var(--text-xs)' }}>
                {soonActions.length} confirmed · Est. payout{' '}
                {marketFilter === 'US' && usCurrency === 'USD'
                  ? fmtUsd(soonEstDivInr / safeFx)
                  : fmtInr(soonEstDivInr)}
              </span>
            </div>
          </div>
          <div className="ca-strip-row">
            {soonActions.slice(0, 6).map((a) => (
              <button
                key={a.id}
                type="button"
                className="ca-pill-card"
                onClick={() => onSelectStock && onSelectStock(a.sym, isUsHolding(a) ? 'US' : 'IN')}
              >
                <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <span className="sym-row-inline">
                    <BrokerIcons brokers={a.holding.brokers} size={14} />
                    <CompanyHoverCard stock={a.holding}><strong>{a.sym}</strong></CompanyHoverCard>
                  </span>
                  <span className={caTypeBadgeClass(a.type)}>{a.type === 'OTHER' ? 'EVENT' : a.type}</span>
                </span>
                <span className="muted btn-blk" style={{ fontSize: 'var(--text-xs)' }}>{a.detail}</span>
                <span className="ca-pill-foot num">
                  <span>{a.dateKind} {fmtShortDate(a.keyDate)}</span>
                  <strong className={a.estInr != null ? 'pos' : ''}>
                    {a.estInr != null ? fmtActionPayout(a) : a.days === 0 ? 'Today' : `In ${a.days}d`}
                  </strong>
                </span>
              </button>
            ))}
          </div>
        </section>
      )}

      <section className="sheet">
        <div className="sheet-head">
          <div>
            <h2 className="sheet-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Calendar size={18} /> Corporate actions ({portfolioActions.length})
            </h2>
            <p className="sheet-desc">
              Upcoming dividends, bonuses, stock splits, rights issues, and earnings dates for your India &amp; US holdings. Refresh on demand or during broker sync.
            </p>
          </div>
        </div>

        <div className="toolbar">
          <div className="segmented" role="tablist" aria-label="Filter corporate actions">
            {CA_TYPES.map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={caTypeFilter === k}
                className={`seg-btn ${caTypeFilter === k ? 'active' : ''}`}
                onClick={() => setCaTypeFilter(k)}
              >
                {lbl}
              </button>
            ))}
          </div>
          <div className="toolbar-group">
            {typeof corporateActions?.updatedAt === 'string' && corporateActions.updatedAt && (
              <span className="muted num" style={{ fontSize: 'var(--text-xs)' }}>
                Updated {fmtShortDate(corporateActions.updatedAt.slice(0, 10))} · On-demand &amp; broker sync
              </span>
            )}
            {autoFetchEnabled && onRefreshCorporateActions && (
              <button
                type="button"
                className="btn"
                title="Trigger an Antigravity MCP refresh for upcoming India & US corporate actions"
                onClick={onRefreshCorporateActions}
                disabled={caRefreshing}
              >
                {caRefreshing ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />}
                Refresh via MCP
              </button>
            )}
          </div>
        </div>

        <div className="summary-bar">
          <div className="summary-metrics num">
            <span>Showing <strong>{filteredActions.length}</strong> events</span>
            <span>
              Confirmed est. dividend payout{' '}
              <strong className="pos">
                {marketFilter === 'US' && usCurrency === 'USD'
                  ? fmtUsd(totalEstDivInr / safeFx)
                  : fmtInr(totalEstDivInr)}
              </strong>
            </span>
          </div>
          <span className="muted" style={{ fontSize: 'var(--text-xs)' }}>
            Buy at least 1 trading day before ex-date to qualify (T+1 settlement).
          </span>
        </div>

        {filteredActions.length === 0 ? (
          <div className="empty-state">No upcoming corporate actions found for the selected market and filter.</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Stock</th>
                  <th>Type</th>
                  <th>Event &amp; details</th>
                  <th><InfoTip id="exDate">Key date</InfoTip></th>
                  <th>Pay / result</th>
                  <th className="r">Qty held</th>
                  <th className="r">Est. payout</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {filteredActions.map((a) => (
                  <tr key={a.id} className="clickable" onClick={() => onSelectStock && onSelectStock(a.sym, isUsHolding(a) ? 'US' : 'IN')}>
                    <td>
                      <div className="sym-row-inline">
                        <BrokerIcons brokers={a.holding.brokers} size={15} />
                        <CompanyHoverCard stock={a.holding}>
                          <button
                            type="button"
                            className="sym-link-btn"
                            onClick={(e) => { e.stopPropagation(); onSelectStock && onSelectStock(a.sym, isUsHolding(a) ? 'US' : 'IN'); }}
                          >
                            {a.sym}
                          </button>
                        </CompanyHoverCard>
                        <span className={`mkt-tag ${isUsHolding(a) ? 'mkt-tag-us' : 'mkt-tag-in'}`}>
                          {a.exch}
                        </span>
                      </div>
                    </td>
                    <td>
                      <span className={caTypeBadgeClass(a.type)}>
                        {a.type === 'OTHER' ? 'EVENT' : a.type}
                      </span>
                    </td>
                    <td style={{ whiteSpace: 'normal', minWidth: 180, maxWidth: 300 }}>
                      <div style={{ fontWeight: 500, lineHeight: 1.35 }}>{a.title}</div>
                      <div className="muted" style={{ fontSize: 'var(--text-xs)', lineHeight: 1.35 }}>{a.detail}</div>
                    </td>
                    <td className="num">
                      <div><strong>{fmtShortDate(a.keyDate)}</strong></div>
                      <div className="muted" style={{ fontSize: 'var(--text-xs)' }}>
                        {a.days == null ? '-' : a.days === 0 ? 'Today' : a.days > 0 ? `In ${a.days} days` : `${Math.abs(a.days)}d ago`}
                      </div>
                    </td>
                    <td className="num muted">{a.payDate ? fmtShortDate(a.payDate) : '-'}</td>
                    <td className="r num">{fmtQty(a.holding.qty)}</td>
                    <td className={`r num ${a.estInr != null ? 'pos' : 'muted'}`} style={{ fontWeight: a.estInr != null ? 600 : 400 }}>
                      {fmtActionPayout(a)}
                    </td>
                    <td>
                      <span className={`ca-status ${a.status === 'confirmed' ? 'ca-confirmed' : 'ca-est'}`}>
                        {a.status === 'confirmed' ? 'Confirmed' : 'Estimated'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
