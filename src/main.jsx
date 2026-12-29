import React, { Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { startBootAuthPrefetch } from './utils/bootPrefetch';
import './styles/app.css';
import App from './App';
import ErrorBoundary from './components/ErrorBoundary';

startBootAuthPrefetch();

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <ErrorBoundary label="Meridian">
      <Suspense fallback={<div style={{ padding: 32, textAlign: 'center', color: '#64748b' }}>Loading Meridian…</div>}>
        <App />
      </Suspense>
    </ErrorBoundary>
  </React.StrictMode>
);

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}
