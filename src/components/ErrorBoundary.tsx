// src/components/ErrorBoundary.tsx
// MarineDrive Terminal Global Crash ErrorBoundary (GG-065)
// Prevents white-screen crashes and provides safe diagnostic recovery controls

import React, { Component, ErrorInfo, ReactNode } from 'react';
import { AlertTriangle, RefreshCw, Trash2, ShieldAlert, Terminal } from 'lucide-react';
import { performManualStoragePrune } from '../utils/safeStorage';

interface Props {
  children: ReactNode;
  fallback?: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
  errorInfo: ErrorInfo | null;
}

export class ErrorBoundary extends Component<Props, State> {
  override state: State = {
    hasError: false,
    error: null,
    errorInfo: null
  };

  public static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error, errorInfo: null };
  }

  public override componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('[MarineDrive ErrorBoundary] Uncaught UI Crash:', error, errorInfo);
    this.setState({ error, errorInfo });
  }

  private handleReload = () => {
    window.location.reload();
  };

  private handlePruneAndReload = () => {
    try {
      performManualStoragePrune();
    } catch {
      // Ignore
    }
    window.location.reload();
  };

  private handleResetCacheAndReload = () => {
    try {
      // Clear non-critical keys while preserving legacy broker keys.
      // Alpaca secrets are never stored in the browser (server env/file only),
      // so there is nothing Alpaca-specific to preserve here.
      const keysToKeep = ['zerodha_api_key', 'zerodha_api_secret'];
      const preserved: Record<string, string> = {};
      for (const k of keysToKeep) {
        const val = localStorage.getItem(k);
        if (val) preserved[k] = val;
      }
      localStorage.clear();
      sessionStorage.clear();
      for (const [k, v] of Object.entries(preserved)) {
        localStorage.setItem(k, v);
      }
    } catch {
      // Ignore
    }
    window.location.reload();
  };

  public render() {
    if (this.state.hasError) {
      if (this.props.fallback) {
        return this.props.fallback;
      }

      return (
        <div className="min-h-screen bg-[#070D18] text-[#E2E8F0] flex items-center justify-center p-4 font-sans selection:bg-cyan-500 selection:text-black">
          <div className="w-full max-w-2xl bg-[#0B132B] border border-cyan-500/30 rounded-2xl p-6 sm:p-8 shadow-2xl shadow-cyan-950/50 space-y-6">
            
            {/* Header Icon & Title */}
            <div className="flex items-center space-x-4">
              <div className="w-12 h-12 rounded-xl bg-rose-500/20 border border-rose-500/40 flex items-center justify-center text-rose-400 shrink-0">
                <AlertTriangle className="w-7 h-7 animate-pulse" />
              </div>
              <div>
                <h1 className="text-xl sm:text-2xl font-black text-white uppercase tracking-wider flex items-center space-x-2">
                  <span>MarineDrive Crash Protection</span>
                </h1>
                <p className="text-xs text-slate-400 mt-0.5">
                  An unexpected render exception was safely intercepted by the ErrorBoundary.
                </p>
              </div>
            </div>

            {/* Error Details Container */}
            <div className="bg-[#070D18] border border-slate-800 rounded-xl p-4 font-mono text-xs text-rose-300 space-y-2 overflow-hidden">
              <div className="flex items-center space-x-2 text-slate-400 border-b border-slate-800/80 pb-2">
                <Terminal className="w-4 h-4 text-cyan-400 shrink-0" />
                <span className="font-bold text-[11px] uppercase tracking-wider text-cyan-300">Diagnostic Trace</span>
              </div>
              <p className="font-bold break-words text-rose-200">
                {this.state.error?.name}: {this.state.error?.message || 'Unknown render error'}
              </p>
              {this.state.errorInfo?.componentStack && (
                <details className="mt-2 text-[10.5px] text-slate-400">
                  <summary className="cursor-pointer text-cyan-400 hover:text-cyan-300 select-none">
                    View Component Stack Details
                  </summary>
                  <pre className="mt-2 p-2 bg-slate-950/80 rounded border border-slate-800/60 overflow-x-auto text-[10px] leading-relaxed text-slate-300 whitespace-pre-wrap max-h-48">
                    {this.state.errorInfo.componentStack}
                  </pre>
                </details>
              )}
            </div>

            {/* Recovery Action Buttons */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2">
              <button
                onClick={this.handleReload}
                className="px-4 py-3 bg-gradient-to-r from-cyan-600 to-teal-600 hover:from-cyan-500 hover:to-teal-500 text-slate-950 font-black rounded-xl shadow-lg transition-all flex items-center justify-center space-x-2 text-xs uppercase tracking-wider active:scale-95 cursor-pointer"
              >
                <RefreshCw className="w-4 h-4 text-slate-950" />
                <span>Reload App</span>
              </button>

              <button
                onClick={this.handlePruneAndReload}
                className="px-4 py-3 bg-slate-800 hover:bg-slate-700 text-cyan-300 border border-cyan-500/30 font-bold rounded-xl shadow transition-all flex items-center justify-center space-x-2 text-xs uppercase tracking-wider active:scale-95 cursor-pointer"
                title="Clears disposable replay buffers and cached candles then reloads"
              >
                <Trash2 className="w-4 h-4 text-cyan-400" />
                <span>Prune & Reload</span>
              </button>

              <button
                onClick={this.handleResetCacheAndReload}
                className="px-4 py-3 bg-rose-950/40 hover:bg-rose-900/60 text-rose-300 border border-rose-500/30 font-bold rounded-xl shadow transition-all flex items-center justify-center space-x-2 text-xs uppercase tracking-wider active:scale-95 cursor-pointer"
                title="Clears all transient caches while keeping broker credentials intact"
              >
                <ShieldAlert className="w-4 h-4 text-rose-400" />
                <span>Reset Cache</span>
              </button>
            </div>

            <div className="text-center pt-2">
              <p className="text-[11px] text-slate-400">
                Operating under MarineDrive quantitative safety standards. Credentials remain securely preserved.
              </p>
            </div>

          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
