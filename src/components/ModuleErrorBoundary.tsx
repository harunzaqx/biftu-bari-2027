import React, {Component, ErrorInfo, ReactNode} from 'react';
import {AlertCircle, Home, RefreshCw} from 'lucide-react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  error?: Error;
}

export class ModuleErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
  };

  public static getDerivedStateFromError(error: Error): State {
    return {hasError: true, error};
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('ModuleErrorBoundary caught an error:', error, errorInfo);
  }

  private handleReload = async () => {
    if ('serviceWorker' in navigator) {
      try {
        const regs = await navigator.serviceWorker.getRegistrations();
        for (const reg of regs) {
          await reg.unregister();
        }
      } catch {
        // ignore unregister errors
      }
    }
    window.location.reload();
  };

  private handleBackToDashboard = () => {
    this.setState({hasError: false});
    window.location.hash = '';
    window.location.href = window.location.pathname;
  };

  public render() {
    if (this.state.hasError) {
      const safeMsg = this.state.error?.message
        ? this.state.error.message.length > 120
          ? `${this.state.error.message.slice(0, 120)}...`
          : this.state.error.message
        : '';

      return (
        <div className="max-w-md mx-auto my-12 p-4 sm:p-6">
          <div
            className="bb-card rounded-2xl p-6 sm:p-8 text-center space-y-4 border shadow-lg"
            style={{borderColor: 'var(--status-danger-border)'}}
          >
            <div
              className="w-12 h-12 rounded-full mx-auto flex items-center justify-center"
              style={{
                backgroundColor: 'var(--status-danger-bg)',
                color: 'var(--status-danger-text)',
              }}
            >
              <AlertCircle className="w-6 h-6" />
            </div>
            <div className="space-y-1.5">
              <h2 className="text-base font-bold" style={{color: 'var(--text-primary)'}}>
                Module failed to load — tap Reload to update
              </h2>
              <p className="text-xs" style={{color: 'var(--text-muted)'}}>
                A new version may have been deployed or the connection was interrupted.
              </p>
              {safeMsg && (
                <p
                  className="text-xs font-mono opacity-90 px-3 py-1.5 rounded-lg bg-black/5 dark:bg-white/5 break-words whitespace-normal max-w-sm mx-auto mt-2 text-left"
                  title={safeMsg}
                >
                  Error: {safeMsg}
                </p>
              )}
            </div>
            <div className="flex flex-col sm:flex-row gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => void this.handleReload()}
                className="bb-btn-primary min-h-[44px] w-full sm:flex-1 text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                style={{backgroundColor: '#0B2545'}}
              >
                <RefreshCw className="w-4 h-4" />
                <span>Reload App</span>
              </button>
              <button
                type="button"
                onClick={this.handleBackToDashboard}
                className="bb-btn-secondary min-h-[44px] w-full sm:flex-1 text-xs font-semibold inline-flex items-center justify-center gap-1.5"
              >
                <Home className="w-4 h-4" />
                <span>Back to Dashboard</span>
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
