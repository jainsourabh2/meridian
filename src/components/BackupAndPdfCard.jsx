import React, { useRef, useState } from 'react';
import { Download, FileText, Lock, Upload } from 'lucide-react';
import { apiPost } from '../utils/api';
import { downloadFile, fmtInr, fmtLakh, fmtPct, fmtPrice, isUsHolding } from '../utils/format';
import { getIstToday } from '../utils/planningMath';
import { optNum } from '../utils/safePrimitives';
import { useMountedRef } from '../hooks/useMountedRef';

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export default function BackupAndPdfCard({ portfolio, user, onRestored, onToast }) {
  const [pass, setPass] = useState('');
  const [restorePass, setRestorePass] = useState('');
  const [busy, setBusy] = useState(false);
  const fileRef = useRef(null);
  const mountedRef = useMountedRef();

  const handleExport = async () => {
    if (busy) return;
    if (pass.length < 8) {
      onToast?.('Enter a passphrase of at least 8 characters');
      return;
    }
    setBusy(true);
    try {
      const r = await apiPost('/api/backup/export', { passphrase: pass });
      if (!mountedRef.current) return;
      if (r.ok && r.backup) {
        downloadFile(`meridian-backup-${getIstToday()}.meridian-backup`, JSON.stringify(r.backup, null, 2), 'application/json');
        setPass('');
        onToast?.('Downloaded AES-256-GCM encrypted backup');
      } else if (!r?.aborted) {
        onToast?.(r?.error || 'Backup export failed');
      }
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const handleRestoreFile = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (busy) { e.target.value = ''; return; }
    if (file.size > 6 * 1024 * 1024) {
      onToast?.('Backup file is too large (max 6 MB)');
      e.target.value = '';
      return;
    }
    if (!restorePass) {
      onToast?.('Enter the backup passphrase first');
      e.target.value = '';
      return;
    }
    setBusy(true);
    try {
      const text = await file.text();
      const backup = JSON.parse(text);
      const r = await apiPost('/api/backup/restore', { passphrase: restorePass, backup });
      if (!mountedRef.current) return;
      if (r.ok) {
        setRestorePass('');
        onRestored?.();
        const c = r.counts || {};
        onToast?.(`Restored ${c.alerts || 0} alerts, ${c.journal || 0} journal, ${c.otherAssets || 0} assets, ${c.taxLots || 0} tax lots`);
      } else if (!r?.aborted) {
        onToast?.(r?.error || 'Restore failed');
      }
    } catch {
      if (mountedRef.current) onToast?.('Invalid backup file');
    } finally {
      if (mountedRef.current) setBusy(false);
      e.target.value = '';
    }
  };

  const handlePdfReport = () => {
    const privacyOn = typeof document !== 'undefined' && document.documentElement?.dataset?.privacy === 'true';
    const maskAmt = (s) => (privacyOn ? '••••' : s);
    const summ = portfolio?.summary || {};
    const holdings = [...(portfolio?.holdings || [])].sort((a, b) => (b.cur || 0) - (a.cur || 0));
    const sectors = portfolio?.sectors || [];
    const userLabel = privacyOn ? 'Private Account' : `${user?.name || ''} (${user?.email || ''})`;
    const html = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; object-src 'none'; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none';"><title>Meridian Portfolio Report</title>
      <style>
        body{font-family:-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif;color:#0f172a;margin:28px;font-size:12px}
        h1{margin:0 0 4px;font-size:20px} .muted{color:#64748b;font-size:11px}
        .kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin:16px 0}
        .kpi{border:1px solid #e2e8f0;border-radius:8px;padding:10px}
        .kpi strong{display:block;font-size:16px;margin-top:2px}
        table{width:100%;border-collapse:collapse;margin-top:10px}
        th,td{border-bottom:1px solid #e2e8f0;padding:5px 6px;text-align:left;font-size:11px}
        th.r,td.r{text-align:right} .pos{color:#0f766e} .neg{color:#dc2626}
        @media print{body{margin:12px}}
      </style></head><body>
      <h1>Meridian Portfolio Report</h1>
      <div class="muted">${esc(userLabel)} · As of ${esc(portfolio?.asOf || getIstToday())}${privacyOn ? ' · Privacy Mode (amounts masked)' : ''}</div>
      <div class="kpis">
        <div class="kpi"><span class="muted">Invested</span><strong>${esc(maskAmt(fmtLakh(summ.invested)))}</strong></div>
        <div class="kpi"><span class="muted">Current value</span><strong>${esc(maskAmt(fmtLakh(summ.current)))}</strong></div>
        <div class="kpi"><span class="muted">Unrealized P&amp;L</span><strong class="${(summ.pnl || 0) >= 0 ? 'pos' : 'neg'}">${esc(maskAmt(fmtLakh(summ.pnl, true)))} (${esc(fmtPct(summ.pnlPct))})</strong></div>
        <div class="kpi"><span class="muted">Holdings</span><strong>${esc(summ.count || 0)} (${esc(summ.winnersCount || 0)} up / ${esc(summ.losersCount || 0)} down)</strong></div>
      </div>
      <h3>Top sectors</h3>
      <table><thead><tr><th>Sector</th><th class="r">Count</th><th class="r">Value</th><th class="r">Weight</th><th class="r">Return</th></tr></thead><tbody>
        ${sectors.slice(0, 12).map((s) => `<tr><td>${esc(s.sector)}</td><td class="r">${esc(s.count)}</td><td class="r">${esc(maskAmt(fmtLakh(s.cur)))}</td><td class="r">${esc((optNum(s.wt) ?? 0).toFixed(1))}%</td><td class="r ${(s.retPct || 0) >= 0 ? 'pos' : 'neg'}">${esc(fmtPct(s.retPct))}</td></tr>`).join('')}
      </tbody></table>
      <h3 style="margin-top:18px">Top 30 holdings by value</h3>
      <table><thead><tr><th>Stock</th><th>Market</th><th class="r">Qty</th><th class="r">Avg</th><th class="r">LTP</th><th class="r">Current</th><th class="r">P&amp;L %</th><th>Signal</th></tr></thead><tbody>
        ${holdings.slice(0, 30).map((h) => `<tr><td><strong>${esc(h.sym)}</strong></td><td>${esc(isUsHolding(h) ? 'US' : 'IN')}</td><td class="r">${esc(maskAmt(h.qty))}</td><td class="r">${esc(fmtPrice(h.avg))}</td><td class="r">${esc(fmtPrice(h.ltp))}</td><td class="r">${esc(maskAmt(fmtInr(h.cur)))}</td><td class="r ${(h.pnlPct || 0) >= 0 ? 'pos' : 'neg'}">${esc(fmtPct(h.pnlPct))}</td><td>${esc(h.signal || '-')}</td></tr>`).join('')}
      </tbody></table>
      <p class="muted" style="margin-top:16px">For personal analytics and educational use only, not SEBI-registered investment advice.</p>
      </body></html>`;
    // Print via an isolated sandboxed iframe (no blob: URL lifetime, no window.opener exposure, no load-event race)
    const iframe = document.createElement('iframe');
    iframe.setAttribute('sandbox', 'allow-modals allow-same-origin');
    iframe.setAttribute('aria-hidden', 'true');
    iframe.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden;';
    let cleaned = false;
    let fallbackTimer = null;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      if (fallbackTimer) {
        clearTimeout(fallbackTimer);
        fallbackTimer = null;
      }
      try { iframe.remove(); } catch {}
    };
    const triggerPrint = () => {
      try {
        const w = iframe.contentWindow;
        if (!w) { cleanup(); return; }
        w.addEventListener('afterprint', cleanup, { once: true });
        w.focus();
        w.print();
      } catch {
        onToast?.('Could not open print dialog for PDF report');
      } finally {
        if (!cleaned) fallbackTimer = setTimeout(cleanup, 60_000);
      }
    };
    iframe.addEventListener('load', triggerPrint, { once: true });
    iframe.srcdoc = html;
    document.body.appendChild(iframe);
  };

  return (
    <div style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 14, display: 'flex', flexDirection: 'column', gap: 12, marginTop: 14 }}>
      <div>
        <h3 style={{ margin: '0 0 4px', fontSize: 'var(--text-sm)', display: 'flex', alignItems: 'center', gap: 6 }}>
          <Lock size={15} /> Encrypted backup &amp; PDF report
        </h3>
        <p className="muted" style={{ margin: 0, fontSize: 'var(--text-xs)' }}>
          Export a printable PDF portfolio report, or download/restore a passphrase-encrypted (AES-256-GCM) backup of your alerts, journal, earnings notes, other assets, tax lots, targets, and snapshots.
        </p>
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
        <button type="button" className="btn" onClick={handlePdfReport}>
          <FileText size={14} /> Export PDF report
        </button>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(265px, 100%), 1fr))', gap: 10 }}>
        <div style={{ display: 'flex', gap: 6 }}>
          <input className="input" type="password" autoComplete="new-password" aria-label="Backup encryption passphrase" placeholder="Passphrase (min 8 chars)" value={pass} onChange={(e) => setPass(e.target.value)} style={{ flex: 1, minWidth: 0 }} />
          <button type="button" className="btn btn-primary" onClick={handleExport} disabled={busy}>
            <Download size={14} /> Backup
          </button>
        </div>
        <div style={{ display: 'flex', gap: 6 }}>
          <input className="input" type="password" autoComplete="new-password" aria-label="Backup restore passphrase" placeholder="Restore passphrase" value={restorePass} onChange={(e) => setRestorePass(e.target.value)} style={{ flex: 1, minWidth: 0 }} />
          <input ref={fileRef} type="file" accept=".meridian-backup,.json" aria-label="Choose encrypted backup file" aria-hidden="true" tabIndex={-1} style={{ display: 'none' }} onChange={handleRestoreFile} />
          <button type="button" className="btn" onClick={() => fileRef.current?.click()} disabled={busy}>
            <Upload size={14} /> Restore
          </button>
        </div>
      </div>
    </div>
  );
}
