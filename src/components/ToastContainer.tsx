import React, { useState } from 'react';
import { CheckCircle2, AlertCircle, Info, X, ShieldAlert, ChevronDown, ChevronUp } from 'lucide-react';

export interface ToastNotification {
  id: string;
  type: 'SUCCESS' | 'ERROR' | 'INFO' | 'WARNING';
  title: string;
  message: string;
  timestamp: string;
  count?: number;
}

export type ToastPosition = 'top' | 'bottom-right' | 'compact';
export type BlockedReasonMode = 'always' | 'important-only' | 'muted';

interface ToastContainerProps {
  toasts: ToastNotification[];
  onDismiss: (id: string) => void;
  onClearAll: () => void;
  position?: ToastPosition;
  blockedReasonMode?: BlockedReasonMode;
}

const getBlockedTradeAction = (message: string): string => {
  const reason = message.toLowerCase();
  if (reason.includes('quote') || reason.includes('ltp') || reason.includes('depth') || reason.includes('unverified')) {
    return 'Reconnect Alpaca if needed, then verify the instrument token, quote timestamp, bid/ask and market depth.';
  }
  if (reason.includes('expired') || reason.includes('expiry')) {
    return 'Select a currently valid contract and refresh the option chain before retrying.';
  }
  if (reason.includes('duplicate') || reason.includes('in-flight')) {
    return 'Wait for the existing order attempt to finish and confirm broker/orderbook status before retrying.';
  }
  if (reason.includes('risk') || reason.includes('loss') || reason.includes('capital') || reason.includes('limit')) {
    return 'Review the active risk limit and current positions; do not bypass a Live risk gate.';
  }
  return 'Review the stated gate, current market data and broker status before retrying. Shadow exploration can be broad, but executable quote evidence is still required.';
};

export const ToastContainer: React.FC<ToastContainerProps> = ({
  toasts,
  onDismiss,
  onClearAll,
  position = 'bottom-right',
  blockedReasonMode = 'always'
}) => {
  const [expandedBlockedToastId, setExpandedBlockedToastId] = useState<string | null>(null);

  if (toasts.length === 0) return null;

  const trayPositionClass =
    position === 'top'
      ? 'fixed top-4 left-1/2 -translate-x-1/2 z-50 flex w-[min(24rem,calc(100vw-2rem))] flex-col space-y-2 items-center pointer-events-none'
      : position === 'compact'
        ? 'fixed bottom-4 left-4 z-50 flex w-[min(18rem,calc(100vw-2rem))] flex-col space-y-2 pointer-events-none'
        : 'fixed bottom-4 right-4 z-50 flex w-[min(24rem,calc(100vw-2rem))] flex-col space-y-2 pointer-events-none';

  const showBlockedReason = (type: ToastNotification['type']) =>
    blockedReasonMode === 'always' || (blockedReasonMode === 'important-only' && (type === 'ERROR' || type === 'WARNING'));

  return (
    <div
      id="global-bottom-toast-tray"
      className={trayPositionClass}
      role="region"
      aria-label="Notifications"
    >
      {toasts.length > 2 && (
        <div className="flex justify-end pointer-events-auto">
          <button
            type="button"
            onClick={onClearAll}
            className="text-[10px] bg-[#1F2937]/90 hover:bg-[#374151] text-gray-300 px-2 py-0.5 rounded shadow border border-gray-700 uppercase font-mono transition-colors"
          >
            Clear All ({toasts.length})
          </button>
        </div>
      )}

      {toasts.filter((t,i,all)=> all.length - 1 - [...all].reverse().findIndex(other=>other.title===t.title && other.message===t.message) === i).slice(-2).map((toast) => {
        const isBlockedTrade = /blocked|rejected|no trade|unverified/i.test(`${toast.title} ${toast.message}`);
        const isBlockedReasonExpanded = expandedBlockedToastId === toast.id;
        let borderClass = 'border-blue-500/50 bg-[#111827]/95 text-blue-300';
        let Icon = Info;
        let titleColor = 'text-blue-400';

        if (toast.type === 'SUCCESS') {
          borderClass = 'border-emerald-500/60 bg-[#064E3B]/95 text-emerald-200';
          Icon = CheckCircle2;
          titleColor = 'text-emerald-300';
        } else if (toast.type === 'ERROR') {
          borderClass = 'border-rose-500/80 bg-[#4C0519]/95 text-rose-200 shadow-rose-900/30';
          Icon = AlertCircle;
          titleColor = 'text-rose-300';
        } else if (toast.type === 'WARNING') {
          borderClass = 'border-amber-500/70 bg-[#451A03]/95 text-amber-200';
          Icon = ShieldAlert;
          titleColor = 'text-amber-300';
        }

        return (
          <div
            key={toast.id}
            id={`toast-${toast.id}`}
            // Errors/warnings act as alerts (announced immediately); routine
            // confirmations are polite status updates.
            role={toast.type === 'ERROR' || toast.type === 'WARNING' ? 'alert' : 'status'}
            aria-live={toast.type === 'ERROR' || toast.type === 'WARNING' ? 'assertive' : 'polite'}
            className={`pointer-events-auto flex items-start space-x-2 p-2 rounded-md border shadow-lg backdrop-blur-md transition-all duration-300 ${borderClass}`}
          >
            <div className="mt-0.5 shrink-0">
              <Icon className="w-4 h-4" />
            </div>

            <div className="flex-1 min-w-0 font-mono">
              <div className="flex items-center justify-between">
                <span className={`text-xs font-bold uppercase tracking-wider ${titleColor}`}>
                  {toast.title}
                </span>
                <span className="text-[9px] text-gray-400 ml-2">{toast.timestamp}</span>
              </div>
              <p className={`text-[10px] mt-0.5 leading-snug break-words text-gray-200 ${isBlockedReasonExpanded ? '' : 'line-clamp-2'}`}>
                {toast.message}
              </p>
              {isBlockedTrade && showBlockedReason(toast.type) && (
                <div className="mt-1.5 border-t border-white/10 pt-1.5">
                  <button
                    type="button"
                    onClick={() => setExpandedBlockedToastId(isBlockedReasonExpanded ? null : toast.id)}
                    className="flex items-center gap-1 text-[9px] font-black uppercase tracking-wider text-amber-300 hover:text-amber-200"
                    aria-expanded={isBlockedReasonExpanded}
                  >
                    {isBlockedReasonExpanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                    {isBlockedReasonExpanded ? 'Hide details' : 'Why blocked?'}
                  </button>
                  {isBlockedReasonExpanded && (
                    <div className="mt-1 rounded border border-amber-400/20 bg-black/20 p-1.5 text-[9px] leading-snug text-gray-200">
                      <span className="font-bold text-amber-300">Next action: </span>
                      {getBlockedTradeAction(toast.message)}
                    </div>
                  )}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => onDismiss(toast.id)}
              className="text-gray-400 hover:text-white p-1 rounded transition-colors shrink-0"
              aria-label="Dismiss notification"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        );
      })}
    </div>
  );
};
