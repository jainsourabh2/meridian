import React from 'react';
import InfoTip from './InfoTip';

/**
 * Shared table header and cell renderers for visible Fundamental & Technical indicators.
 * Eliminates duplicated indicator-table markup across FundamentalsTab, TechnicalsTab,
 * NiftyIndiaTable, and UsIndicesTable.
 */
export function IndicatorHeaders({ indicators = [], alignDefault = 'r' }) {
  return indicators.map((ind) => {
    const align = ind.align || alignDefault;
    return (
      <th key={ind.id} className={align === 'r' ? 'r' : undefined}>
        <InfoTip id={ind.tipId}>{ind.shortLabel}</InfoTip>
      </th>
    );
  });
}

export function FundamentalIndicatorCells({ stock, indicators = [], ctx }) {
  return indicators.map((ind) => {
    const cls = ind.tone ? ind.tone(stock, ctx) : '';
    return (
      <td key={ind.id} className={`r num ${cls}`}>
        {ind.format(stock, ctx)}
      </td>
    );
  });
}

export function TechnicalIndicatorCells({ stock, indicators = [], ctx, subFontSize = '0.65rem' }) {
  return indicators.map((ind) => {
    const cls = ind.tone ? ind.tone(stock, ctx) : '';
    const sub = ind.subText ? ind.subText(stock, ctx) : '';
    return (
      <td
        key={ind.id}
        className={`${ind.align === 'r' ? 'r num' : 'num'} ${cls}`}
        style={{ fontSize: 'var(--text-xs)', whiteSpace: 'nowrap' }}
      >
        <div style={ind.align === 'l' ? { fontWeight: 600 } : undefined}>
          {ind.format(stock, ctx)}
        </div>
        {sub && (
          <div className="muted" style={{ fontSize: subFontSize }}>
            {sub}
          </div>
        )}
      </td>
    );
  });
}
