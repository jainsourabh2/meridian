import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, CheckCircle2, Loader2, LogOut, Trash2, X } from 'lucide-react';
import BrandMark from './BrandMark';
import BrokerDetailPanel, { BROKER_CATALOG, BrokerLogo } from './BrokerDetailPanel';
import GuidebookTrigger from './GuidebookTrigger';
import { useEscapeKey } from '../hooks/useEscapeKey';

export default function BrokerConnectView({
  user,
  brokers,
  holdingsCount,
  autoFetch,
  syncPrompts,
  busyBroker,
  isAdmin = false,
  isModal = false,
  onSyncMcp,
  onImportCsv,
  onDisconnectBroker,
  onOpenPurge,
  onContinue,
  onClose,
  onLogout,
  onDataSynced,
  onToast,
}) {
  const [selectedId, setSelectedId] = useState('zerodha');
  const [modeTab, setModeTab] = useState(() => (isAdmin ? 'mcp' : 'csv'));
  const [cashInput, setCashInput] = useState('');
  const [selectedFile, setSelectedFile] = useState(null);
  const [csvError, setCsvError] = useState('');
  const [csvSuccess, setCsvSuccess] = useState('');
  const [uploading, setUploading] = useState(false);
  const [copied, setCopied] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const fileRef = useRef(null);
  const copyTimerRef = useRef(null);
  const mountedRef = useRef(true);
  const selectedIdRef = useRef(selectedId);
  const backdropMouseDownRef = useRef(false);
  selectedIdRef.current = selectedId;

  useEscapeKey(() => onClose?.(), Boolean(isModal && onClose));

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearTimeout(copyTimerRef.current);
    };
  }, []);

  const brokerMap = brokers || {};
  const connectedList = useMemo(
    () => BROKER_CATALOG.filter((b) => brokerMap[b.id]?.connected),
    [brokerMap]
  );

  const selected = BROKER_CATALOG.find((b) => b.id === selectedId) || BROKER_CATALOG[0];
  const st = brokerMap[selected.id] || { connected: false, status: 'disconnected' };
  const supportsMcp = Boolean(isAdmin) && selected.methods.includes('mcp');
  const isConnected = Boolean(st.connected);
  const isSyncing = st.status === 'syncing' || busyBroker === selected.id;
  const needsLogin = st.status === 'needs_login';
  const showCsvPanel = !supportsMcp || modeTab === 'csv';
  const syncPrompt = syncPrompts?.[selected.id] || '';
  const mcpName = selected.id === 'zerodha' ? 'Kite MCP' : `${selected.label} MCP`;

  const pickBroker = (id) => {
    if (uploading) return;
    const next = BROKER_CATALOG.find((b) => b.id === id);
    setSelectedId(id);
    setModeTab(isAdmin && next?.methods?.includes('mcp') && next?.mcpOfficial ? 'mcp' : 'csv');
    setCsvError('');
    setCsvSuccess('');
    setSelectedFile(null);
    setCashInput('');
    setDragOver(false);
    if (fileRef.current) fileRef.current.value = '';
  };

  const handleFile = (file) => {
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      setCsvError('File is too large. Please upload a CSV under 5 MB.');
      return;
    }
    setSelectedFile(file);
    setCsvError('');
    setCsvSuccess('');
  };

  const handleUpload = async () => {
    if (uploading) return;
    if (!selectedFile) {
      setCsvError('Please choose a CSV file first.');
      return;
    }
    if (cashInput !== '') {
      const rawCash = Number(cashInput);
      if (!Number.isFinite(rawCash) || rawCash < 0) {
        setCsvError('Available cash must be zero or positive.');
        return;
      }
    }
    const reqBrokerId = selected.id;
    const reqBrokerLabel = selected.label;
    setUploading(true);
    setCsvError('');
    setCsvSuccess('');
    try {
      const csvText = await selectedFile.text();
      const rawCash = Number(cashInput || 0);
      const safeCash = Number.isFinite(rawCash) && rawCash >= 0 ? rawCash : 0;
      const res = await onImportCsv({
        broker: reqBrokerId,
        csvText,
        cash: safeCash,
        fileName: selectedFile.name,
      });
      if (!mountedRef.current || selectedIdRef.current !== reqBrokerId) return;
      if (!res?.ok) {
        if (!res?.aborted) setCsvError(res?.error || 'Could not import CSV.');
      } else {
        setCsvSuccess(`Imported ${res.importedCount} holdings from ${reqBrokerLabel}. Unified portfolio now has ${res.holdingsCount} stocks.`);
        setSelectedFile(null);
        setCashInput('');
        if (fileRef.current) fileRef.current.value = '';
      }
    } catch (err) {
      if (mountedRef.current && selectedIdRef.current === reqBrokerId) setCsvError(err.message || 'Could not read CSV file.');
    } finally {
      if (mountedRef.current) setUploading(false);
    }
  };

  const copyPrompt = async () => {
    if (!syncPrompt) return;
    try {
      await navigator.clipboard.writeText(syncPrompt);
      if (!mountedRef.current) return;
      setCopied(true);
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => {
        if (mountedRef.current) setCopied(false);
      }, 2000);
    } catch {
      if (mountedRef.current) setCopied(false);
    }
  };

  const body = (
    <div className={isModal ? 'modal-card modal-card-wide' : 'auth-card auth-card-brokers'}>
      <div className="connect-head">
        <div>
          {!isModal && (
            <div className="auth-brand" style={{ marginBottom: 12 }}>
              <BrandMark size={24} sub={user?.email} />
            </div>
          )}
          <h1 className="auth-title" style={isModal ? { fontSize: 'var(--text-lg)' } : undefined}>
            Connect your brokers
          </h1>
          <p className="auth-desc" style={{ marginBottom: 0 }}>
            Sync holdings from Zerodha, INDmoney, Groww, Upstox, and more. You can connect multiple
            brokers and Meridian automatically merges overlapping stocks using weighted-average cost.
          </p>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
          <GuidebookTrigger
            tab="connect"
            title="Guidebook: How to connect brokers & benefits"
            ariaLabel="Open Connect Brokers guidebook"
          />
          {isModal && onClose && (
            <button type="button" className="btn btn-ghost" onClick={onClose} aria-label="Close">
              <X size={18} />
            </button>
          )}
        </div>
      </div>

      {connectedList.length > 0 && (
        <div className="connected-summary-bar">
          <div className="status-inline status-ok">
            <CheckCircle2 size={15} />
            <span>
              {connectedList.length} {connectedList.length === 1 ? 'broker' : 'brokers'} connected ·{' '}
              {holdingsCount} merged holdings
            </span>
          </div>
          {!isModal && onContinue && (
            <button type="button" className="btn btn-primary" onClick={onContinue}>
              Open workbench <ArrowRight size={14} />
            </button>
          )}
        </div>
      )}

      <div className="broker-grid" role="group" aria-label="Supported brokers">
        {BROKER_CATALOG.map((b) => {
          const bst = brokerMap[b.id] || {};
          const active = b.id === selected.id;
          const bConn = Boolean(bst.connected);
          const bSync = bst.status === 'syncing';
          return (
            <button
              key={b.id}
              type="button"
              aria-pressed={active}
              className={`broker-tile ${active ? 'active' : ''} ${bConn ? 'connected' : ''}`}
              onClick={() => pickBroker(b.id)}
            >
              <span className="broker-tile-top">
                <BrokerLogo broker={b} size={32} />
                {bSync ? (
                  <Loader2 size={14} className="spin" style={{ color: 'var(--accent)' }} />
                ) : bConn ? (
                  <CheckCircle2 size={15} style={{ color: 'var(--profit)' }} />
                ) : null}
              </span>
              <span className="broker-tile-name btn-blk">{b.label}</span>
              <span className="broker-tile-sub btn-blk">
                {bConn ? `${bst.holdingsCount ?? 0} stocks` : b.modeLabel}
              </span>
            </button>
          );
        })}
      </div>

      <BrokerDetailPanel
        selected={selected}
        st={st}
        supportsMcp={supportsMcp}
        modeTab={modeTab}
        setModeTab={setModeTab}
        showCsvPanel={showCsvPanel}
        mcpName={mcpName}
        isConnected={isConnected}
        isSyncing={isSyncing}
        needsLogin={needsLogin}
        autoFetch={autoFetch}
        syncPrompt={syncPrompt}
        copied={copied}
        copyPrompt={copyPrompt}
        onSyncMcp={onSyncMcp}
        onDisconnectBroker={onDisconnectBroker}
        csvError={csvError}
        csvSuccess={csvSuccess}
        dragOver={dragOver}
        setDragOver={setDragOver}
        selectedFile={selectedFile}
        fileRef={fileRef}
        handleFile={handleFile}
        cashInput={cashInput}
        setCashInput={setCashInput}
        uploading={uploading}
        handleUpload={handleUpload}
        onDataSynced={onDataSynced}
        onToast={onToast}
      />

      {onOpenPurge && (
        <div className="connect-danger" style={{ marginTop: 14, borderRadius: 10 }}>
          <div>
            <strong style={{ fontSize: 'var(--text-xs)' }}>Data management</strong>
            <div className="muted" style={{ fontSize: 'var(--text-xs)' }}>
              Wipe all locally fetched holdings, charts, caches, and corporate actions from SQLite and optionally repull fresh.
            </div>
          </div>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => {
              if (isModal && onClose) onClose();
              onOpenPurge();
            }}
            style={{ color: 'var(--loss)', whiteSpace: 'nowrap' }}
          >
            <Trash2 size={14} /> Purge &amp; repull...
          </button>
        </div>
      )}

      {!isModal && (
        <div className="broker-footer">
          {onContinue && (
            <button type="button" className="btn" onClick={onContinue}>
              {connectedList.length > 0 ? 'Continue to workbench' : 'Skip for now'}
            </button>
          )}
          {onLogout && (
            <button type="button" className="btn btn-ghost" onClick={onLogout}>
              <LogOut size={14} /> Sign out
            </button>
          )}
        </div>
      )}
    </div>
  );

  if (isModal) {
    return (
      <div
        className="modal-backdrop"
        role="dialog"
        aria-modal="true"
        aria-label="Connect your brokers"
        onMouseDown={(e) => {
          backdropMouseDownRef.current = e.target === e.currentTarget;
        }}
        onClick={(e) => {
          if (backdropMouseDownRef.current && e.target === e.currentTarget && onClose) onClose();
          backdropMouseDownRef.current = false;
        }}
      >
        {body}
      </div>
    );
  }

  return <main className="auth-shell">{body}</main>;
}
