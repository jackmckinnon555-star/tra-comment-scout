import { Component, type ReactNode } from 'react';

interface State { error: Error | null }

// Top-level catch so a render-time exception inside any page (e.g. a future
// stale-data shape we haven't normalized) shows a recovery screen instead of
// a blank white page. The user can always reload and at minimum see what
// went wrong.
export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: { componentStack?: string }) {
    console.error('ErrorBoundary caught:', error, info.componentStack);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="grid min-h-screen place-items-center bg-bg px-6">
          <div className="max-w-lg rounded-lg border border-border bg-white p-8 shadow-sm">
            <h1 className="text-xl font-semibold">Something broke rendering this page.</h1>
            <p className="mt-2 text-sm text-ink2">The error is below. Click reload to start over.</p>
            <pre className="mt-3 overflow-auto rounded bg-bg p-3 text-xs text-red-700">{this.state.error.message}</pre>
            <button
              onClick={() => { this.setState({ error: null }); location.reload(); }}
              className="mt-4 rounded bg-accent px-4 py-2 text-sm font-semibold text-white hover:bg-accentHover"
            >
              Reload
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
