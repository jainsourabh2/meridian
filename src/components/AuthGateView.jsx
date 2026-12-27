import React, { Suspense, lazy } from 'react';
import ErrorBoundary from './ErrorBoundary';

const LoginPage = lazy(() => import('./LoginPage'));
const LandingPage = lazy(() => import('./LandingPage'));
const AdminLoginPage = lazy(() => import('./AdminLoginPage'));
const SharedSnapshotView = lazy(() => import('./SharedSnapshotView'));
const OnboardingWizard = lazy(() => import('./OnboardingWizard'));
const BrokerConnectView = lazy(() => import('./BrokerConnectView'));
const PurgeDataModal = lazy(() => import('./PurgeDataModal'));

const pageFallback = (label = 'Loading…') => (
  <div className="page">
    <div className="empty-state">{label}</div>
  </div>
);

export function SharedRouteView({ pathname }) {
  const rawSeg = pathname.slice(7).split('/')[0] || '';
  let shareToken = rawSeg;
  try { shareToken = decodeURIComponent(rawSeg); } catch {}
  return (
    <Suspense fallback={pageFallback('Loading shared snapshot...')}>
      <SharedSnapshotView token={shareToken} />
    </Suspense>
  );
}

export function UnauthenticatedView({
  forceLanding,
  auth,
  authView,
  authError,
  setForceLanding,
  setAuthView,
  setAuthError,
  setTab,
  setSkipConnect,
  handleSignedIn,
}) {
  if (forceLanding) {
    return (
      <Suspense fallback={pageFallback()}>
        <LandingPage
          authenticated={auth.authenticated}
          onOpenAuth={() => {
            setForceLanding(false);
            setAuthView('login');
          }}
          onGoWorkbench={() => {
            setForceLanding(false);
            if (window.location.pathname === '/welcome') {
              window.history.replaceState({}, '', '/');
            }
          }}
        />
      </Suspense>
    );
  }

  if (authView === 'admin') {
    return (
      <Suspense fallback={pageFallback()}>
        <AdminLoginPage
          adminPasswordEnabled={Boolean(auth.adminPasswordEnabled)}
          onBack={() => {
            setAuthView('login');
            if (window.location.pathname === '/admin') window.history.replaceState({}, '', '/login');
          }}
          onSuccess={async (data) => {
            setTab('admin');
            setSkipConnect(true);
            await handleSignedIn(data.user, true);
          }}
        />
      </Suspense>
    );
  }

  if (authView === 'landing') {
    return (
      <Suspense fallback={pageFallback()}>
        <LandingPage
          authenticated={false}
          onOpenAuth={() => {
            setAuthError('');
            setAuthView('login');
          }}
        />
      </Suspense>
    );
  }

  return (
    <Suspense fallback={pageFallback()}>
      <LoginPage
        providers={auth.providers}
        authError={authError}
        onBack={() => {
          setAuthError('');
          setAuthView('landing');
        }}
        onSignedIn={handleSignedIn}
      />
    </Suspense>
  );
}

export function PreWorkbenchView({
  showOnboarding,
  user,
  userSettings,
  onPreviewSettings,
  handleCompleteOnboarding,
  brokers,
  portfolio,
  autoFetchEnabled,
  syncPrompts,
  busyBroker,
  handleSyncMcp,
  handleImportCsv,
  handleDisconnectBroker,
  showPurgeModal,
  setShowPurgeModal,
  handlePurgeData,
  isAdmin = false,
  setSkipConnect,
  setTab,
  handleLogout,
  onDataSynced,
  onToast,
}) {
  if (showOnboarding) {
    return (
      <Suspense fallback={pageFallback()}>
        <OnboardingWizard
          user={user}
          settings={userSettings}
          onPreviewSettings={onPreviewSettings}
          onComplete={handleCompleteOnboarding}
        />
      </Suspense>
    );
  }

  return (
    <>
      <Suspense fallback={pageFallback()}>
        <BrokerConnectView
          user={user}
          brokers={brokers}
          holdingsCount={portfolio?.summary?.count ?? 0}
          autoFetch={autoFetchEnabled}
          syncPrompts={syncPrompts}
          busyBroker={busyBroker}
          isAdmin={Boolean(isAdmin)}
          onSyncMcp={handleSyncMcp}
          onImportCsv={handleImportCsv}
          onDisconnectBroker={handleDisconnectBroker}
          onOpenPurge={() => setShowPurgeModal(true)}
          onDataSynced={onDataSynced}
          onToast={onToast}
          onContinue={() => {
            setSkipConnect(true);
            if ((portfolio?.summary?.count ?? 0) === 0) setTab('watchlist');
          }}
          onLogout={handleLogout}
        />
      </Suspense>
      {showPurgeModal && (
        <ErrorBoundary floating compact resetKey="open" label="data purge dialog" onReset={() => setShowPurgeModal?.(false)}>
          <Suspense fallback={null}>
            <PurgeDataModal
              isAdmin={Boolean(isAdmin)}
              onPurge={handlePurgeData}
              onClose={() => setShowPurgeModal(false)}
            />
          </Suspense>
        </ErrorBoundary>
      )}
    </>
  );
}
