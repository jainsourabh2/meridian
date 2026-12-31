import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  FileSpreadsheet,
  Link2,
  Loader2,
  RefreshCw,
  Unlink,
  Upload,
} from 'lucide-react';
import { safeHttpsUrl } from '../utils/format';
import KiteConnectPanel from './KiteConnectPanel';
import IndmoneyConnectPanel from './IndmoneyConnectPanel';

export const BROKER_CATALOG = [
  { id: 'zerodha', label: 'Zerodha Kite', short: 'ZK', color: '#C8370B', logo: '/logos/zerodha.png', methods: ['mcp', 'csv'], mcpOfficial: true, mcpUrl: 'https://mcp.kite.trade/mcp', modeLabel: 'Live MCP or CSV', exportHint: 'Sync live via official Kite MCP, or in Kite Console open Portfolio → Holdings → Download CSV.' },
  { id: 'indmoney', label: 'INDmoney', short: 'IM', color: '#0F172A', logo: '/logos/indmoney.png', methods: ['mcp', 'csv'], mcpOfficial: true, mcpUrl: 'https://mcp.indmoney.com/mcp', modeLabel: 'Live MCP or CSV', exportHint: 'Sync live via official INDmoney MCP (Indian and US stocks), or export Holdings → Download CSV.' },
  { id: 'groww', label: 'Groww', short: 'GR', color: '#007A5C', logo: '/logos/groww.png', methods: ['mcp', 'csv'], mcpOfficial: true, mcpUrl: 'https://mcp.groww.in/mcp', modeLabel: 'Live MCP or CSV', exportHint: 'Sync live via official Groww MCP (mcp.groww.in/mcp), or go to Profile → Reports → Holdings Statement → Download CSV.' },
  { id: 'upstox', label: 'Upstox', short: 'UP', color: '#5A298B', logo: '/logos/upstox.png', methods: ['mcp', 'csv'], mcpOfficial: true, mcpUrl: 'https://mcp.upstox.com/mcp', modeLabel: 'Live MCP or CSV', exportHint: 'Sync live via official Upstox MCP (mcp.upstox.com/mcp), or open Account → Reports → Holdings → Download CSV.' },
  { id: 'dhan', label: 'Dhan', short: 'DH', color: '#0F766E', logo: '/logos/dhan.png', methods: ['mcp', 'csv'], mcpOfficial: true, mcpUrl: 'https://mcp.dhan.co/mcp', modeLabel: 'Live MCP or CSV', exportHint: 'Sync live via official Dhan MCP (mcp.dhan.co/mcp), or open Money → Portfolio → Holdings → Export CSV.' },
  { id: 'angelone', label: 'Angel One', short: 'AO', color: '#2563EB', logo: '/logos/angelone.png', methods: ['mcp', 'csv'], mcpOfficial: false, mcpUrl: null, modeLabel: 'CSV or local MCP', exportHint: 'Angel One does not host an official MCP server yet. Upload Portfolio → Equity → CSV, or attach a local SmartAPI MCP server named "angelone".' },
  { id: 'icicidirect', label: 'ICICI Direct', short: 'IC', color: '#B45309', logo: '/logos/icicidirect.png', methods: ['mcp', 'csv'], mcpOfficial: false, mcpUrl: null, modeLabel: 'CSV or local MCP', exportHint: 'ICICI Direct does not host an official MCP server yet. Upload Portfolio → Equity → CSV, or attach a local Breeze MCP server named "icicidirect".' },
  { id: 'custom', label: 'Other broker', short: 'CSV', color: '#475569', logo: null, methods: ['csv'], mcpOfficial: false, mcpUrl: null, modeLabel: 'Generic CSV', exportHint: 'Upload any CSV with columns such as Symbol, Qty, Avg. cost, and LTP (auto-detected).' },
];

export function BrokerLogo({ broker, size = 32 }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [broker?.logo]);
  if (!broker.logo) {
    return (
      <span className="broker-logo-wrap broker-logo-csv" style={{ width: size, height: size }}>
        <FileSpreadsheet size={Math.round(size * 0.56)} />
      </span>
    );
  }
  if (failed) {
    return (
      <span className="broker-badge" style={{ background: broker.color, width: size, height: size }}>
        {broker.short}
      </span>
    );
  }
  return (
    <span className="broker-logo-wrap" style={{ width: size, height: size }}>
      <img
        src={broker.logo}
        alt=""
        className="broker-logo-img"
        onError={() => setFailed(true)}
        loading="lazy"
      />
    </span>
  );
}

function fmtSyncTime(iso) {
  if (!iso) return 'Never';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function BrokerDetailPanel({
  selected,
  st,
  supportsMcp,
  modeTab,
  setModeTab,
  showCsvPanel,
  mcpName,
  isConnected,
  isSyncing,
  needsLogin,
  autoFetch,
  syncPrompt,
  copied,
  copyPrompt,
  onSyncMcp,
  onDisconnectBroker,
  csvError,
  csvSuccess,
  dragOver,
  setDragOver,
  selectedFile,
  fileRef,
  handleFile,
  cashInput,
  setCashInput,
  uploading,
  handleUpload,
  onDataSynced,
  onToast,
}) {
  return (
    <div className="broker-detail">
      <div className="broker-detail-head">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <BrokerLogo broker={selected} size={34} />
          <div>
            <div className="broker-detail-title">{selected.label}</div>
            <div className="muted" style={{ fontSize: 'var(--text-xs)' }}>
              {isSyncing
                ? `Syncing via ${mcpName}...`
                : needsLogin
                ? `${selected.label} login required`
                : isConnected
                ? `Connected (${st.method === 'mcp' ? mcpName : 'CSV'}) · ${st.holdingsCount ?? 0} holdings · Updated ${fmtSyncTime(st.lastSyncedAt)}`
                : selected.modeLabel}
            </div>
          </div>
        </div>

        {supportsMcp && (
          <div className="segmented" role="tablist" aria-label="Broker sync method">
            <button
              type="button"
              role="tab"
              aria-selected={modeTab === 'mcp'}
              className={`seg-btn ${modeTab === 'mcp' ? 'active' : ''}`}
              onClick={() => setModeTab('mcp')}
            >
              {selected.mcpOfficial ? `Live ${mcpName}` : 'Local MCP'}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={modeTab === 'csv'}
              className={`seg-btn ${modeTab === 'csv' ? 'active' : ''}`}
              onClick={() => setModeTab('csv')}
            >
              Upload CSV
            </button>
          </div>
        )}
      </div>

      <p className="broker-hint">{selected.exportHint}</p>

      {st.error && !showCsvPanel && (
        <div className="auth-alert auth-alert-error" role="alert">
          {st.error}
        </div>
      )}
      {csvError && (
        <div className="auth-alert auth-alert-error" role="alert">
          {csvError}
        </div>
      )}
      {csvSuccess && (
        <div className="auth-alert auth-alert-ok" role="status">
          {csvSuccess}
        </div>
      )}

      {!showCsvPanel ? (
        <div>
          {!selected.mcpOfficial && (
            <div className="auth-alert auth-alert-warn">
              {selected.label} does not publish an official hosted MCP server yet. If you have
              configured a local community MCP server named <code>{selected.id}</code> in
              Antigravity MCP settings, click sync below; otherwise switch to{' '}
              <strong>Upload CSV</strong>.
            </div>
          )}
          {needsLogin && (
            <div className="auth-alert auth-alert-warn">
              <p style={{ margin: '0 0 10px' }}>
                Authorize your {selected.label} session first, then click retry.
              </p>
              <div className="connect-actions">
                {safeHttpsUrl(st.loginUrl) && (
                  <a href={safeHttpsUrl(st.loginUrl)} target="_blank" rel="noopener noreferrer" className="btn btn-primary">
                    Open {selected.label} login <ExternalLink size={14} />
                  </a>
                )}
                <button type="button" className="btn" onClick={() => onSyncMcp(selected.id)} disabled={isSyncing}>
                  <RefreshCw size={14} /> I have signed in, retry
                </button>
              </div>
            </div>
          )}

          <div className="connect-actions">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => onSyncMcp(selected.id)}
              disabled={isSyncing}
            >
              {isSyncing ? (
                <>
                  <Loader2 size={14} className="spin" /> Syncing holdings...
                </>
              ) : isConnected ? (
                <>
                  <RefreshCw size={14} /> Re-sync via {mcpName}
                </>
              ) : (
                <>
                  <Link2 size={14} /> Connect and sync {selected.label}
                </>
              )}
            </button>
            <span className="muted" style={{ fontSize: 'var(--text-xs)' }}>
              {autoFetch ? `Uses Antigravity ${mcpName} (no API key required).` : 'Manual prompt mode.'}
            </span>
          </div>

          {isSyncing && (
            <p className="muted" style={{ fontSize: 'var(--text-xs)', margin: '10px 0 0' }}>
              Background Antigravity task is importing your holdings. This screen refreshes automatically.
            </p>
          )}

          {!autoFetch && syncPrompt && (
            <div className="auth-setup-box" style={{ marginTop: 14 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <h2 style={{ margin: 0 }}>Run this prompt in Antigravity chat</h2>
                <button type="button" className="btn btn-ghost" onClick={copyPrompt}>
                  {copied ? <Check size={14} /> : <Copy size={14} />}
                  {copied ? 'Copied' : 'Copy'}
                </button>
              </div>
              <pre className="connect-prompt">{syncPrompt}</pre>
            </div>
          )}
        </div>
      ) : (
        <div className="csv-panel">
          <div
            role="button"
            tabIndex={0}
            aria-label={`Choose ${selected.label} holdings CSV file`}
            className={`csv-dropzone ${dragOver ? 'over' : ''}`}
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              handleFile(e.dataTransfer.files?.[0]);
            }}
            onClick={() => fileRef.current?.click()}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                fileRef.current?.click();
              }
            }}
          >
            <Upload size={18} className="muted" />
            <div>
              <strong>{selectedFile ? selectedFile.name : `Choose ${selected.label} holdings CSV`}</strong>
              <div className="muted" style={{ fontSize: 'var(--text-xs)' }}>
                {selectedFile
                  ? `${(selectedFile.size / 1024).toFixed(1)} KB · Click to replace`
                  : 'Drag and drop or click to browse (.csv)'}
              </div>
            </div>
          </div>
          <input
            ref={fileRef}
            type="file"
            accept=".csv,text/csv"
            aria-label="Choose broker CSV holdings file"
            aria-hidden="true"
            tabIndex={-1}
            style={{ display: 'none' }}
            onChange={(e) => handleFile(e.target.files?.[0])}
          />

          <div className="csv-controls">
            <label className="auth-field" style={{ flex: 1, minWidth: 160 }}>
              <span>Available cash in {selected.label} (₹, optional)</span>
              <input
                type="number"
                step="0.01"
                min="0"
                className="input num"
                placeholder="0"
                value={cashInput}
                onChange={(e) => setCashInput(e.target.value)}
              />
            </label>
            <button
              type="button"
              className="btn btn-primary"
              onClick={handleUpload}
              disabled={uploading || !selectedFile}
            >
              {uploading ? (
                <>
                  <Loader2 size={14} className="spin" /> Importing...
                </>
              ) : (
                <>
                  <Upload size={14} /> Import holdings
                </>
              )}
            </button>
            <a href="/api/brokers/sample-csv" className="btn btn-ghost" download>
              <Download size={14} /> Sample CSV
            </a>
          </div>
        </div>
      )}

      {selected.id === 'zerodha' && (
        <KiteConnectPanel onDataSynced={onDataSynced} onToast={onToast} />
      )}

      {selected.id === 'indmoney' && (
        <IndmoneyConnectPanel onDataSynced={onDataSynced} onToast={onToast} />
      )}

      {isConnected && (
        <div className="connect-danger">
          <span className="muted" style={{ fontSize: 'var(--text-xs)' }}>
            {st.userId ? `Client ID: ${st.userId}` : st.fileName ? `Last file: ${st.fileName}` : 'Disconnecting removes holdings imported from this broker.'}
          </span>
          <button
            type="button"
            className="btn btn-danger"
            onClick={() => onDisconnectBroker(selected.id)}
            disabled={isSyncing || uploading}
          >
            <Unlink size={14} /> Disconnect {selected.label}
          </button>
        </div>
      )}
    </div>
  );
}
