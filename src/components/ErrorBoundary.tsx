import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = {
    hasError: false,
    message: '',
  };

  static getDerivedStateFromError(error: Error): State {
    let readable = error.message || 'An unexpected error occurred.';
    try {
      const parsed = JSON.parse(error.message) as { error?: string; operationType?: string; path?: string };
      if (parsed && parsed.error) {
        readable = `${parsed.error}${parsed.path ? ` (${parsed.operationType ?? 'operation'} on ${parsed.path})` : ''}`;
      }
    } catch {
      // keep raw message
    }
    return { hasError: true, message: readable };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('ErrorBoundary caught error:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="sb-dome-bg min-h-screen flex items-center justify-center text-[var(--sb-ink)] p-6">
          <div className="max-w-md w-full rounded-2xl border border-[var(--sb-border)] bg-[var(--sb-surface)] p-8 text-center shadow-[var(--sb-shadow)]">
            <div className="mx-auto mb-4 flex h-11 w-11 items-center justify-center rounded-xl bg-red-500/15 text-red-500 dark:text-red-300">
              <AlertTriangle className="h-5 w-5" />
            </div>
            <h1 className="font-display text-lg font-semibold">Something went wrong</h1>
            <p className="mt-2 text-sm text-[var(--sb-ink-muted)] break-words">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-6 inline-flex items-center justify-center gap-2 rounded-lg bg-[var(--sb-accent)] px-4 py-2 text-sm font-medium text-[var(--sb-accent-ink)] hover:bg-[var(--sb-accent-hover)] transition-colors whitespace-nowrap"
            >
              <RotateCcw className="h-4 w-4" />
              Reload app
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
