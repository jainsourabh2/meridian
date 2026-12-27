import React from 'react';

export default function LoadErrorBanner({ error, onRetry, retrying = false, style }) {
  if (!error) return null;
  return (
    <div
      className="notice neg"
      role="alert"
      style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', ...style }}
    >
      <span>{error}</span>
      {onRetry && (
        <button type="button" className="btn btn-sm" disabled={retrying} onClick={onRetry}>
          {retrying ? 'Retrying…' : 'Retry'}
        </button>
      )}
    </div>
  );
}
