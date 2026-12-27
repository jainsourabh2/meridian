import React from 'react';
import { ArrowDown, ArrowUp, LineChart } from 'lucide-react';
import { rowKeyOf } from './SectorPeersColumns';
import BrokerIcons from './BrokerIcons';
import CompanyHoverCard from './CompanyHoverCard';
import InfoTip from './InfoTip';
import { isUsHolding as isUs, parseMetricNum } from '../utils/format';

export default function SectorPeersTable({
  columns,
  sortedRows,
  winnersByKey,
  sort,
  onToggleSort,
  checked,
  onToggleCheck,
  includeRelated,
  selectedSector,
  onSelectStock,
  onOpenChart,
  medianOf,
}) {
  return (
    <div className="table-wrap">
      <table className="table-sticky-col2">
        <thead>
          <tr>
            <th aria-label="Select" />
            <th aria-sort={sort.key === 'sym' ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
              <button type="button" className={`th-sort-btn ${sort.key === 'sym' ? 'active' : ''}`} onClick={() => onToggleSort('sym')}>
                Stock {sort.key === 'sym' && (sort.dir === 'asc' ? <ArrowUp size={11} /> : <ArrowDown size={11} />)}
              </button>
            </th>
            {columns.map((c) => (
              <th
                key={c.key}
                className={c.align === 'l' ? '' : 'r'}
                aria-sort={sort.key === c.key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: c.align === 'l' ? 'flex-start' : 'flex-end', gap: 3 }}>
                  <button
                    type="button"
                    className={`th-sort-btn ${sort.key === c.key ? 'active' : ''}`}
                    onClick={() => onToggleSort(c.key)}
                  >
                    {c.label}
                    {sort.key === c.key && (sort.dir === 'asc' ? <ArrowUp size={11} /> : <ArrowDown size={11} />)}
                  </button>
                  {c.tip && <InfoTip id={c.tip} />}
                </span>
              </th>
            ))}
            <th style={{ width: 32 }} aria-label="Chart" />
          </tr>
        </thead>
        <tbody>
          {sortedRows.map((s) => {
            const mkt = isUs(s) ? 'US' : 'IN';
            const rowKey = rowKeyOf(s);
            const isChecked = checked.includes(rowKey);
            const isRel = includeRelated && s.sector !== selectedSector;
            return (
              <tr key={rowKey} className="clickable" onClick={() => onSelectStock && onSelectStock(s.sym, mkt)}>
                <td onClick={(e) => e.stopPropagation()}>
                  <input
                    type="checkbox"
                    checked={isChecked}
                    disabled={!isChecked && checked.length >= 5}
                    onChange={() => onToggleCheck(rowKey)}
                    aria-label={`Select ${s.sym} (${mkt}) to compare`}
                  />
                </td>
                <td>
                  <div className="sym-row-inline">
                    <BrokerIcons brokers={s.brokers} size={15} />
                    <CompanyHoverCard stock={s}>
                      <button
                        type="button"
                        className="sym-link-btn"
                        onClick={(e) => { e.stopPropagation(); onSelectStock && onSelectStock(s.sym, mkt); }}
                      >
                        {s.sym}
                      </button>
                    </CompanyHoverCard>
                    <span className={`mkt-tag ${isUs(s) ? 'mkt-tag-us' : 'mkt-tag-in'}`}>{s.exch}</span>
                    {isRel && <span className="muted" style={{ fontSize: '0.64rem' }}>Related</span>}
                  </div>
                  <div className="muted" style={{ fontSize: '0.68rem', maxWidth: 165, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    <CompanyHoverCard stock={s}>{s.name}</CompanyHoverCard>
                  </div>
                </td>
                {columns.map((c) => {
                  const isBest = winnersByKey[c.key]?.has(rowKey);
                  const content = c.render ? c.render(s) : (c.get(s) ?? '-');
                  return (
                    <td key={c.key} className={`num ${c.align === 'l' ? '' : 'r'} ${isBest ? 'cmp-best' : ''}`}>
                      {content}
                    </td>
                  );
                })}
                <td className="r" onClick={(e) => e.stopPropagation()}>
                  {onOpenChart && (
                    <button
                      type="button"
                      className="btn btn-ghost"
                      style={{ padding: 4 }}
                      title={`Open ${s.sym} chart`}
                      aria-label={`Open ${s.sym} chart`}
                      onClick={() => onOpenChart(s.sym, mkt)}
                    >
                      <LineChart size={14} />
                    </button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
        {sortedRows.length >= 2 && (
          <tfoot>
            <tr className="sec-avg-row">
              <td />
              <td><strong><InfoTip id="sectorMedian">Sector median</InfoTip></strong></td>
              {columns.map((c) => {
                if (!c.medFmt) return <td key={c.key} className="r muted">-</td>;
                const nums = sortedRows.map((s) => {
                  const n = parseMetricNum(c.get(s));
                  return c.best === 'low_pos' ? (n !== null && n > 0 ? n : null) : n;
                });
                const med = medianOf(nums);
                return <td key={c.key} className="r num"><strong>{c.medFmt(med)}</strong></td>;
              })}
              <td />
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}
