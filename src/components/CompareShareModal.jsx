import React, { useRef } from 'react';
import { Check, Copy, Download, FileSpreadsheet, Image as ImageIcon, Share2, Table2, X } from 'lucide-react';

export default function CompareShareModal({
  selected,
  range,
  exportSections,
  exportRowCount,
  onClose,
  shareMode,
  setShareMode,
  includePosition,
  setIncludePosition,
  privacyMode = false,
  includeSummary,
  setIncludeSummary,
  pngPreview,
  handleDownloadPng,
  handleCopyImage,
  copiedImg,
  tableFmt,
  setTableFmt,
  tabularText,
  handleCopyTable,
  copiedText,
  handleDownloadCsv,
  pasteKey,
  fileSlug,
  shareHint,
  handleSocial,
}) {
  const backdropMouseDownRef = useRef(false);
  const isPrivacyMode = Boolean(privacyMode) || (typeof document !== 'undefined' && document.documentElement?.dataset?.privacy === 'true');
  return (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Share stock comparison"
          onMouseDown={(e) => {
            backdropMouseDownRef.current = e.target === e.currentTarget;
          }}
          onClick={(e) => {
            if (backdropMouseDownRef.current && e.target === e.currentTarget) onClose();
            backdropMouseDownRef.current = false;
          }}
        >
          <div className="modal-card share-modal">
            <div className="share-modal-head">
              <div>
                <h3 className="share-modal-title">Share comparison</h3>
                <p className="muted" style={{ fontSize: '0.76rem', margin: '2px 0 0' }}>
                  {selected.map((s) => s.sym).join(' vs ')} · {range} · {exportSections.length} sections ({exportRowCount} rows)
                </p>
              </div>
              <button type="button" className="btn btn-ghost" style={{ padding: 6 }} onClick={() => onClose()} aria-label="Close share dialog">
                <X size={16} />
              </button>
            </div>

            <div className="share-seg" role="tablist" aria-label="Share format">
              <button
                type="button"
                role="tab"
                aria-selected={shareMode === 'image'}
                className={`share-seg-btn ${shareMode === 'image' ? 'active' : ''}`}
                onClick={() => setShareMode('image')}
              >
                <ImageIcon size={14} /> Image (PNG)
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={shareMode === 'tabular'}
                className={`share-seg-btn ${shareMode === 'tabular' ? 'active' : ''}`}
                onClick={() => setShareMode('tabular')}
              >
                <Table2 size={14} /> Tabular
              </button>
            </div>

            <div className="share-opts">
              <label className="share-check" title={isPrivacyMode ? 'Disabled while Privacy Mode is active' : undefined}>
                <input
                  type="checkbox"
                  checked={!isPrivacyMode && includePosition}
                  disabled={isPrivacyMode}
                  onChange={(e) => setIncludePosition(e.target.checked)}
                />
                <span>Include my position details{isPrivacyMode ? ' (disabled in Privacy Mode)' : ''}</span>
              </label>
              <label className="share-check">
                <input
                  type="checkbox"
                  checked={includeSummary}
                  onChange={(e) => setIncludeSummary(e.target.checked)}
                />
                <span>Include qualitative notes</span>
              </label>
            </div>
            <p className="share-privacy-hint">
              {isPrivacyMode
                ? 'Privacy Mode is active: personal quantity, avg buy, invested amount, and P&L are blocked from exports.'
                : includePosition
                ? 'Heads up: your quantity, avg buy, invested amount, and P&L are included in this export. External share URLs omit personal balances and copy the full table to your clipboard instead.'
                : 'Personal position sizes and P&L are hidden by default.'}
            </p>

            {shareMode === 'image' ? (
              <div className="share-pane">
                <div className="share-img-preview">
                  {pngPreview.url && !pngPreview.loading ? (
                    <img src={pngPreview.url} alt="Full stock comparison preview" />
                  ) : (
                    <div className="muted" style={{ padding: 48, textAlign: 'center', fontSize: '0.8rem' }}>
                      {pngPreview.loading ? 'Rendering full comparison PNG...' : 'Preview unavailable'}
                    </div>
                  )}
                </div>
                <div className="muted" style={{ fontSize: '0.72rem', display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
                  <span>
                    {pngPreview.height ? `${pngPreview.width} × ${pngPreview.height} px (2× retina)` : '1200 px wide (2× retina)'} · Scroll preview to inspect all rows
                  </span>
                  <span>Includes {range} chart &amp; best-value highlights</span>
                </div>
                <div className="share-actions-row">
                  <button type="button" className="btn btn-primary" onClick={() => handleDownloadPng(false)}>
                    <Download size={14} /> Download full PNG
                  </button>
                  <button type="button" className="btn" onClick={handleCopyImage}>
                    {copiedImg ? <Check size={14} /> : <Copy size={14} />} {copiedImg ? 'Copied PNG' : 'Copy PNG image'}
                  </button>
                </div>
              </div>
            ) : (
              <div className="share-pane">
                <div className="share-subseg">
                  <button
                    type="button"
                    className={`chart-range-btn ${tableFmt === 'aligned' ? 'active' : ''}`}
                    aria-pressed={tableFmt === 'aligned'}
                    onClick={() => setTableFmt('aligned')}
                  >
                    Aligned (WhatsApp / Telegram / LinkedIn)
                  </button>
                  <button
                    type="button"
                    className={`chart-range-btn ${tableFmt === 'markdown' ? 'active' : ''}`}
                    aria-pressed={tableFmt === 'markdown'}
                    onClick={() => setTableFmt('markdown')}
                  >
                    Markdown (Reddit / Notion / GitHub)
                  </button>
                </div>
                <pre className="share-preview">{tabularText}</pre>
                <div className="share-actions-row">
                  <button type="button" className="btn btn-primary" onClick={handleCopyTable}>
                    {copiedText ? <Check size={14} /> : <Copy size={14} />} {copiedText ? 'Copied table' : 'Copy full table'}
                  </button>
                  <button type="button" className="btn" onClick={handleDownloadCsv}>
                    <FileSpreadsheet size={14} /> Download CSV
                  </button>
                </div>
              </div>
            )}

            <div className="share-channels">
              <div className="share-channels-label">
                {shareMode === 'image'
                  ? `Share on social media (copies PNG & opens composer: press ${pasteKey} in the post box to paste)`
                  : 'Share on social media (copies full table & opens composer)'}
              </div>
              {shareMode === 'image' && (
                <div className="share-callout">
                  Web browsers and social sites do not allow links to auto-attach an image. Click a channel below to copy the PNG, download <code>meridian-{fileSlug}.png</code>, and open the composer. Then press <strong>{pasteKey}</strong> to paste the image (or click the photo icon to upload it).
                </div>
              )}
              {shareHint && (
                <div className="share-callout share-callout-ok" role="status">
                  {shareHint}
                </div>
              )}
              <div className="share-channels-grid">
                <button type="button" className="btn share-ch-btn" onClick={() => handleSocial('whatsapp')}>WhatsApp</button>
                <button type="button" className="btn share-ch-btn" onClick={() => handleSocial('telegram')}>Telegram</button>
                <button type="button" className="btn share-ch-btn" onClick={() => handleSocial('linkedin')}>LinkedIn</button>
                <button type="button" className="btn share-ch-btn" onClick={() => handleSocial('x')}>X (Twitter)</button>
                <button type="button" className="btn share-ch-btn" onClick={() => handleSocial('reddit')}>Reddit</button>
                {typeof navigator !== 'undefined' && typeof navigator.share === 'function' && (
                  <button type="button" className="btn share-ch-btn" onClick={() => handleSocial('native')}>
                    <Share2 size={13} /> More apps...
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
  );
}
