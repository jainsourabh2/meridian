import React, { useRef, useState } from 'react';
import { CheckCircle2, FileSpreadsheet, Loader2, Upload } from 'lucide-react';
import { apiPost } from '../utils/api';
import { fmtInr } from '../utils/format';
import { useMountedRef } from '../hooks/useMountedRef';

export default function TradebookImportCard({ onImported, onToast }) {
  const [csvText, setCsvText] = useState('');
  const [defaultMarket, setDefaultMarket] = useState('IN');
  const [importClosed, setImportClosed] = useState(true);
  const [importOpenLots, setImportOpenLots] = useState(true);
  const [importCashflows, setImportCashflows] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const fileRef = useRef(null);
  const mountedRef = useMountedRef();

  const handleFile = (e) => {
    const input = e.target;
    const file = input.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      input.value = '';
      onToast?.('CSV file too large (max 2 MB)');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (!mountedRef.current) return;
      setCsvText(String(reader.result || ''));
      setResult(null);
      input.value = '';
    };
    reader.onerror = () => {
      input.value = '';
      if (mountedRef.current) onToast?.('Could not read CSV file');
    };
    reader.readAsText(file);
  };

  const runImport = async (dryRun) => {
    if (busy) return;
    if (!csvText.trim()) {
      onToast?.('Upload or paste a tradebook / P&L CSV first');
      return;
    }
    setBusy(true);
    try {
      const r = await apiPost('/api/wealth/import-tradebook', {
        csvText,
        defaultMarket,
        importClosed,
        importOpenLots,
        importCashflows,
        dryRun,
      });
      if (!mountedRef.current) return;
      if (r.ok) {
        setResult(r);
        if (!dryRun) {
          onToast?.(`Imported ${r.insertedClosed} closed trades & ${r.insertedLots} open tax lots`);
          onImported?.(r);
        }
      } else if (!r?.aborted) {
        onToast?.(r?.error || 'Tradebook import failed');
      }
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  return (
    <div style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        <div>
          <strong style={{ fontSize: 'var(--text-sm)', display: 'flex', alignItems: 'center', gap: 6 }}>
            <FileSpreadsheet size={15} /> Tradebook &amp; Tax P&amp;L CSV Importer (FIFO Auto-Population)
          </strong>
          <p className="muted" style={{ margin: '2px 0 0', fontSize: 'var(--text-xs)' }}>
            Import Zerodha Console, Groww, INDmoney, or generic tradebook CSVs to auto-match FIFO closed trades, open STCG/LTCG tax lots, and XIRR cashflows with automatic deduplication.
          </p>
        </div>
        <div>
          <button type="button" className="btn" onClick={() => fileRef.current?.click()}>
            <Upload size={13} /> Choose CSV file
          </button>
          <input ref={fileRef} type="file" accept=".csv,text/csv" aria-label="Choose tradebook CSV file" style={{ display: 'none' }} onChange={handleFile} aria-hidden="true" tabIndex={-1} />
        </div>
      </div>

      <textarea
        className="input"
        rows={4}
        aria-label="Paste tradebook CSV rows"
        style={{ fontFamily: 'monospace', fontSize: '0.72rem', width: '100%', resize: 'vertical' }}
        placeholder={'Paste CSV rows or upload file above...\nExample: symbol,trade_date,exchange,trade_type,quantity,price,charges\nINFY,2024-06-10,NSE,BUY,10,1520,18\nINFY,2025-08-12,NSE,SELL,4,1840,14'}
        value={csvText}
        onChange={(e) => { setCsvText(e.target.value); setResult(null); }}
      />

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, fontSize: 'var(--text-xs)' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <input type="checkbox" checked={importClosed} onChange={(e) => setImportClosed(e.target.checked)} />
            Closed Trades (Realized P&amp;L)
          </label>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <input type="checkbox" checked={importOpenLots} onChange={(e) => setImportOpenLots(e.target.checked)} />
            Open Tax Lots (STCG/LTCG)
          </label>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <input type="checkbox" checked={importCashflows} onChange={(e) => setImportCashflows(e.target.checked)} />
            XIRR Cashflows
          </label>
          <select className="select input-compact" aria-label="Default import market" style={{ fontSize: '0.72rem' }} value={defaultMarket} onChange={(e) => setDefaultMarket(e.target.value)}>
            <option value="IN">Default: India (NSE/BSE)</option>
            <option value="US">Default: US (NASDAQ/NYSE)</option>
          </select>
        </div>

        <div style={{ display: 'inline-flex', flexWrap: 'wrap', gap: 8 }}>
          <button type="button" className="btn" disabled={busy || !csvText.trim()} onClick={() => runImport(true)}>
            Preview FIFO
          </button>
          <button type="button" className="btn btn-primary" disabled={busy || !csvText.trim()} onClick={() => runImport(false)}>
            {busy ? <Loader2 size={13} className="spin" /> : <CheckCircle2 size={13} />} Import to Ledger
          </button>
        </div>
      </div>

      {result && (
        <div style={{ padding: 10, borderRadius: 8, background: 'var(--surface-subtle)', fontSize: 'var(--text-xs)', display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div>
            <strong>{result.dryRun ? 'Preview' : 'Imported'} ({result.mode === 'pnl' ? 'Direct P&L CSV' : 'Tradebook FIFO'}):</strong>{' '}
            {result.parsedRows} rows parsed · <strong>{result.dryRun ? result.matchedClosedCount : result.insertedClosed}</strong> closed trades ·{' '}
            <strong>{result.dryRun ? result.openLotsCount : result.insertedLots}</strong> open tax lots
            {(result.dryRun ? (importCashflows && result.cashflowsCount > 0) : result.insertedFlows > 0) && ` · ${result.dryRun ? result.cashflowsCount : result.insertedFlows} cashflows`}
            {result.duplicatesSkipped > 0 && ` · ${result.duplicatesSkipped} duplicates skipped`}
            {result.skippedCount > 0 && ` · ${result.skippedCount} invalid/non-equity rows skipped`}
            {result.realizedPnlEstimate !== 0 && ` · Est. realized P&L ${fmtInr(result.realizedPnlEstimate, true)}`}
          </div>
          {result.capWarning && (
            <div className="neg">
              Limit reached: {result.capWarning}. Earlier rows before the cap were saved.
            </div>
          )}
          {result.unmatchedSellsCount > 0 && (
            <div className="warn-text">
              Note: {result.unmatchedSellsCount} SELL row(s) had no matching earlier BUY lot in this CSV (likely bought prior to the CSV start date).
            </div>
          )}
        </div>
      )}
    </div>
  );
}
