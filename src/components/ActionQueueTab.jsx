import React, { useMemo } from 'react';
import { Copy, Download, LineChart, Trash2, CheckCircle2 } from 'lucide-react';
import {
  buildMcpPrompt,
  csvCell,
  downloadFile,
  fmtDateTime,
  fmtInr,
  fmtPrice,
  fmtUsd,
  isUsHolding,
} from '../utils/format';
import { buildKiteBasketOrders } from '../utils/planningMath';
import { safePositiveFx } from '../utils/safePrimitives';
import DeployCashPanel from './DeployCashPanel';

const VALID_STATUSES = new Set(['queued', 'ready', 'done']);

function safeQueueText(val, fallback = '') {
  if (typeof val === 'string') return val.replace(/[\r\n\u0000-\u001f\u007f]+/g, ' ').trim() || fallback;
  if (typeof val === 'number' && Number.isFinite(val)) return String(val);
  return fallback;
}

function safeQueueNum(val) {
  if (val == null || val === '' || typeof val === 'boolean' || typeof val === 'symbol' || typeof val === 'object') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

export default function ActionQueueTab({
  userState,
  portfolio,
  marketFilter = 'ALL',
  usCurrency = 'USD',
  fxRate = 86,
  onUpdateItemStatus,
  onRemoveItem,
  onClearDone,
  onBatchQueue,
  onAddAction,
  onSelectStock,
  onOpenChart,
  onToast,
}) {
  const safeFx = safePositiveFx(fxRate, 86);
  const queue = (Array.isArray(userState?.queue) ? userState.queue : []).filter(
    (q) => q && typeof q === 'object' && !Array.isArray(q)
  );

  const pending = useMemo(() => queue.filter((q) => q.status === 'queued' || q.status === 'ready'), [queue]);
  const basketItems = useMemo(() => buildKiteBasketOrders(queue), [queue]);
  const promptText = useMemo(() => buildMcpPrompt(queue), [queue]);

  const actText = (q) => safeQueueText(q?.action).toLowerCase();
  const isBuyExplicit = (t) => /\b(buy|rebuy|add|accumulate)\b/.test(t) && !/\b(sell|trim|exit)\b/.test(t);
  const isSellAct = (q) => {
    const t = actText(q);
    return !isBuyExplicit(t) && (t.includes('sell') || t.includes('harvest') || t.includes('trim') || t.includes('exit'));
  };
  const sellProceeds = pending
    .filter(isSellAct)
    .reduce((acc, q) => acc + (safeQueueNum(q.estProceeds) ?? 0), 0);

  const harvestLoss = pending
    .filter((q) => {
      const t = actText(q);
      return !isBuyExplicit(t) && (t.includes('harvest') || t.includes('sell'));
    })
    .reduce((acc, q) => acc + Math.min(0, safeQueueNum(q.estPnl) ?? 0), 0);

  const dpFeeCount = pending.filter((q) => {
    const est = safeQueueNum(q.estProceeds);
    return isSellAct(q) && est != null && est > 0 && est < 300;
  }).length;

  const copyPrompt = async () => {
    if (!promptText) return;
    try {
      await navigator.clipboard.writeText(promptText);
      onToast('Copied Antigravity MCP prompt to clipboard');
    } catch {
      onToast('Select and copy the prompt box below');
    }
  };

  const exportCsv = () => {
    const header = 'id,sym,exch,action,qty,triggerPrice,limitPrice,status,note,createdAt';
    const rows = queue.map((q) =>
      [
        safeQueueText(q.id),
        safeQueueText(q.sym),
        safeQueueText(q.exch),
        safeQueueText(q.action),
        safeQueueNum(q.qty) ?? '',
        safeQueueNum(q.triggerPrice) ?? '',
        safeQueueNum(q.limitPrice) ?? '',
        VALID_STATUSES.has(q.status) ? q.status : 'queued',
        safeQueueText(q.note) || safeQueueText(q.reason),
        safeQueueText(q.createdAt),
      ]
        .map((v) => csvCell(v))
        .join(',')
    );
    downloadFile('kitedesk-actions.csv', [header, ...rows].join('\n'), 'text/csv;charset=utf-8');
  };

  const exportJson = () => {
    downloadFile('actions.json', JSON.stringify(userState, null, 2), 'application/json');
  };

  const exportKiteBasketCsv = () => {
    if (!basketItems.length) return;
    const header = 'tradingsymbol,exchange,transaction_type,order_type,quantity,product,price,trigger_price';
    const rows = basketItems.map((o) =>
      [o.tradingsymbol, o.exchange, o.transaction_type, o.order_type, o.quantity, o.product, o.price, o.trigger_price]
        .map((v) => csvCell(v))
        .join(',')
    );
    downloadFile('meridian-kite-basket.csv', [header, ...rows].join('\n'), 'text/csv;charset=utf-8');
    onToast(`Exported ${basketItems.length} pending Indian order${basketItems.length === 1 ? '' : 's'} to Kite basket CSV (review before uploading)`);
  };

  const copyKiteBasketJson = async () => {
    if (!basketItems.length) return;
    try {
      await navigator.clipboard.writeText(JSON.stringify(basketItems, null, 2));
      onToast(`Copied ${basketItems.length} Kite basket order${basketItems.length === 1 ? '' : 's'} as JSON`);
    } catch {
      downloadFile('meridian-kite-basket.json', JSON.stringify(basketItems, null, 2), 'application/json');
      onToast('Downloaded Kite basket JSON');
    }
  };

  return (
    <>
      {portfolio?.holdings?.length > 0 && (
        <DeployCashPanel
          holdings={portfolio.holdings}
          marketFilter={marketFilter}
          usCurrency={usCurrency}
          fxRate={safeFx}
          onBatchQueue={onBatchQueue}
          onAddAction={onAddAction}
          onSelectStock={(st) => onSelectStock?.(st.sym, isUsHolding(st) ? 'US' : 'IN')}
          onToast={onToast}
        />
      )}
      <section className="sheet">
        <div className="sheet-head">
          <div>
            <h2 className="sheet-title">Saved action queue</h2>
            <p className="sheet-desc">
              Every change persists to SQLite (<code>data/meridian.db</code>) on disk. Nothing is sent to
              Zerodha until you approve it in Kite Web or ask Antigravity to execute via Kite MCP.
            </p>
          </div>
          <div className="toolbar-group">
            <button type="button" className="btn" onClick={exportKiteBasketCsv} disabled={!basketItems.length} title="Download pending Indian buy/sell orders formatted for manual Zerodha Kite basket review">
              <Download size={14} /> Kite basket CSV
            </button>
            <button type="button" className="btn" onClick={copyKiteBasketJson} disabled={!basketItems.length} title="Copy pending Indian buy/sell orders as Kite Publisher / Basket JSON (no live execution)">
              <Copy size={14} /> Copy Kite JSON
            </button>
            <button type="button" className="btn" onClick={exportCsv} disabled={!queue.length}>
              <Download size={14} /> Export CSV
            </button>
            <button type="button" className="btn" onClick={exportJson} disabled={!queue.length}>
              <Download size={14} /> Export JSON
            </button>
            {queue.some((q) => q.status === 'done') && (
              <button type="button" className="btn" onClick={onClearDone}>
                Clear completed
              </button>
            )}
          </div>
        </div>

        <div className="summary-bar">
          <div className="summary-metrics num">
            <span>Pending <strong>{pending.length}</strong></span>
            <span>Total saved <strong>{queue.length}</strong></span>
            <span>Est. sell proceeds <strong className="privacy-sensitive">{fmtInr(sellProceeds)}</strong></span>
            <span>Est. loss harvested <strong className="neg privacy-sensitive">{fmtInr(harvestLoss, true)}</strong></span>
          </div>
          {userState.updatedAt && (
            <span className="muted" style={{ fontSize: 'var(--text-xs)' }}>
              Saved {fmtDateTime(userState.updatedAt)}
            </span>
          )}
        </div>

        {dpFeeCount > 0 && (
          <div style={{ padding: '12px 20px 0' }}>
            <div className="notice">
              {dpFeeCount} queued sell {dpFeeCount === 1 ? 'order is' : 'orders are'} under ₹300.
              Zerodha charges ~₹15.34 DP fee per scrip, which takes a meaningful share of tiny exits.
            </div>
          </div>
        )}

        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Symbol</th>
                <th>Action</th>
                <th className="r">Qty</th>
                <th className="r">Trigger</th>
                <th className="r">Limit</th>
                <th>Note</th>
                <th>Status</th>
                <th className="r">Controls</th>
              </tr>
            </thead>
            <tbody>
              {queue.length === 0 ? (
                <tr>
                  <td colSpan={8} className="empty-state">
                    Your action queue is empty. Open any stock in the Loss analyzer to queue a GTT
                    stop-loss, price alert, or tax-loss harvest order.
                  </td>
                </tr>
              ) : (
                queue.map((item, idx) => {
                  const symText = safeQueueText(item.sym, '-');
                  const exchText = safeQueueText(item.exch);
                  const actionText = safeQueueText(item.action, 'Action');
                  const qtyVal = safeQueueNum(item.qty);
                  const trigVal = safeQueueNum(item.triggerPrice);
                  const limVal = safeQueueNum(item.limitPrice);
                  const noteText = safeQueueText(item.note) || safeQueueText(item.reason) || '-';
                  const statusVal = VALID_STATUSES.has(item.status) ? item.status : 'queued';
                  const itemId = safeQueueText(item.id);
                  const rowKey = itemId || `${symText}-${idx}`;
                  const itemIsUs = isUsHolding({ exch: exchText, market: item.market });
                  const itemMkt = itemIsUs ? 'US' : 'IN';
                  const showItemUsd = itemIsUs && usCurrency === 'USD';
                  const fmtItemPx = (v) => (v != null && v > 0 ? (showItemUsd ? fmtUsd(v / safeFx) : fmtPrice(v)) : '-');
                  return (
                    <tr key={rowKey} style={statusVal === 'done' ? { background: 'var(--surface-subtle)' } : undefined}>
                      <td>
                        {onSelectStock && symText !== '-' ? (
                          <button
                            type="button"
                            className="link-btn"
                            style={{ fontWeight: 700, padding: 0 }}
                            onClick={() => onSelectStock(symText, itemMkt)}
                          >
                            {symText}
                          </button>
                        ) : (
                          <strong>{symText}</strong>
                        )}{' '}
                        <span className="muted" style={{ fontSize: 'var(--text-xs)' }}>{exchText}</span>
                      </td>
                      <td>{actionText}</td>
                      <td className="r num privacy-sensitive">{qtyVal != null ? qtyVal : '-'}</td>
                      <td className="r num">{fmtItemPx(trigVal)}</td>
                      <td className="r num">{fmtItemPx(limVal)}</td>
                      <td className="muted" style={{ maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {noteText}
                      </td>
                      <td>
                        <select
                          className="select"
                          aria-label={`Order status for ${symText}`}
                          value={statusVal}
                          onChange={(e) => onUpdateItemStatus(item.id, e.target.value)}
                          style={{ padding: '3px 7px' }}
                        >
                          <option value="queued">Queued</option>
                          <option value="ready">Ready for MCP</option>
                          <option value="done">Done</option>
                        </select>
                      </td>
                      <td className="r">
                        <div style={{ display: 'inline-flex', gap: 4 }}>
                          <button
                            type="button"
                            className="btn btn-ghost"
                            title={`View ${symText} daily chart`}
                            aria-label={`View ${symText} daily chart`}
                            onClick={() => onOpenChart && symText !== '-' && onOpenChart(symText, isUsHolding({ exch: exchText, market: item.market }) ? 'US' : 'IN')}
                          >
                            <LineChart size={14} />
                          </button>
                          {statusVal !== 'done' && (
                            <button
                              type="button"
                              className="btn btn-ghost"
                              title="Mark done"
                              aria-label={`Mark ${symText} done`}
                              onClick={() => onUpdateItemStatus(item.id, 'done')}
                            >
                              <CheckCircle2 size={14} />
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn btn-ghost"
                            title="Remove"
                            aria-label={`Remove ${symText} from action queue`}
                            onClick={() => onRemoveItem(item.id)}
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="sheet">
        <div className="sheet-head">
          <div>
            <h2 className="sheet-title">Execute via Antigravity Kite MCP</h2>
            <p className="sheet-desc">
              Copy and paste this prompt into Antigravity chat. Your queued actions are included inline
              below (and persisted in <code>data/meridian.db</code> → <code>user_state.queue_json</code>)
              so Antigravity can create alerts or submit GTT/order approval cards one by one.
            </p>
          </div>
          <button type="button" className="btn btn-primary" onClick={copyPrompt} disabled={!pending.length}>
            <Copy size={14} /> Copy MCP prompt ({pending.length})
          </button>
        </div>
        <div className="sheet-body">
          {pending.length === 0 ? (
            <p className="muted" style={{ margin: 0, fontSize: 'var(--text-sm)' }}>
              Add at least one pending action above to generate an execution prompt.
            </p>
          ) : (
            <pre className="prompt-box">{promptText}</pre>
          )}
        </div>
      </section>
    </>
  );
}
