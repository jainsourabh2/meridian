import React from 'react';

export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidUpdate(prevProps) {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false });
    }
  }

  render() {
    if (!this.state.hasError) return this.props.children;
    const { label = 'this view', compact = false, floating = false, onReset } = this.props;
    const baseStyle = floating
      ? {
          position: 'fixed',
          bottom: 16,
          right: 16,
          zIndex: 1200,
          maxWidth: 'min(460px, calc(100vw - 32px))',
          backgroundColor: 'var(--surface, #ffffff)',
          backgroundImage: 'linear-gradient(var(--loss-soft, #fef2f2), var(--loss-soft, #fef2f2))',
          boxShadow: '0 8px 24px rgba(15, 23, 42, 0.25)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          flexWrap: 'wrap',
        }
      : compact
        ? { margin: 12, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }
        : { padding: 32, maxWidth: 480, margin: '32px auto' };
    const handleReset = () => {
      onReset?.();
      this.setState({ hasError: false });
    };
    return (
      <div className={compact || floating ? 'notice neg' : 'empty-state neg'} role="alert" style={baseStyle}>
        <div style={compact || floating ? undefined : { marginBottom: 12 }}>
          Could not load {label}. The app may have updated or the connection dropped.
        </div>
        <div style={{ display: 'inline-flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
          <button type="button" className="btn btn-sm" onClick={handleReset}>
            {onReset ? 'Dismiss' : 'Try again'}
          </button>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => window.location.reload()}>
            Reload page
          </button>
        </div>
      </div>
    );
  }
}
