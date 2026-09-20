import React, { useState } from 'react';
import { AlertOctagon, Loader2, ShieldAlert, X } from 'lucide-react';

interface EmergencyStopModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirmKillSwitch: () => Promise<void> | void;
  activePositionsCount: number;
}

export const EmergencyStopModal: React.FC<EmergencyStopModalProps> = ({
  isOpen,
  onClose,
  onConfirmKillSwitch,
  activePositionsCount
}) => {
  // Keep the modal open with an in-flight label until every exit request has
  // actually been dispatched, instead of closing instantly and leaving the
  // operator unsure whether anything happened.
  const [isDispatching, setIsDispatching] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleConfirm = async () => {
    if (isDispatching) return;
    setIsDispatching(true);
    setErrorMsg(null);
    try {
      await Promise.resolve(onConfirmKillSwitch());
      // Only close once the server-authoritative halt actually succeeded.
      setIsDispatching(false);
      onClose();
    } catch (err) {
      // Keep the modal open so the operator knows the halt did NOT complete.
      const msg = err instanceof Error ? err.message : String(err);
      console.error('[KillSwitch] dispatch failed:', err);
      setErrorMsg(msg || 'Emergency halt did not complete.');
      setIsDispatching(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/90 backdrop-blur-md z-50 flex items-center justify-center p-3 sm:p-5 font-mono text-xs">
      <div className="bg-[#18080A] border-2 border-rose-500/90 rounded-md w-full max-w-lg shadow-2xl overflow-hidden text-gray-200 relative animate-in fade-in zoom-in-95 duration-150">
        
        {/* Top Warning Stripe */}
        <div className="h-1.5 w-full bg-gradient-to-r from-rose-600 via-red-500 to-amber-500 animate-pulse" />

        {/* Modal Header */}
        <div className="bg-[#240A0D] p-4 border-b border-rose-900/60 flex items-center justify-between">
          <div className="flex items-center space-x-2.5">
            <div className="p-2 rounded bg-rose-500/20 text-rose-400 border border-rose-500/60 animate-bounce">
              <AlertOctagon className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm font-black text-rose-200 uppercase tracking-wider">
                🚨 Emergency Stop
              </h2>
              <p className="text-[10px] text-rose-400 font-bold mt-0.5">
                Immediate Containment: Halt, Exit All Trades & Unhook Broker API
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-1.5 bg-gray-800 hover:bg-gray-700 text-gray-300 rounded border border-gray-600 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 space-y-4">
          <div className="bg-[#0D0405] p-3.5 rounded border border-rose-900/80 space-y-2">
            <div className="font-extrabold text-rose-300 text-xs uppercase flex items-center space-x-1.5">
              <ShieldAlert className="w-4 h-4 text-rose-400" />
              <span>Unified Emergency Stop Containment</span>
            </div>

            <p className="text-[11px] text-gray-300 leading-relaxed">
              Activating <strong>Emergency Stop</strong> executes all containment actions immediately:
            </p>

            <ul className="space-y-1.5 text-[11px] text-rose-200 pt-1 font-sans">
              <li className="flex items-start space-x-2">
                <span className="text-rose-400 font-bold">•</span>
                <span><strong>Halt Auto-Trader & Server Engine:</strong> Shuts down the trading bot and stops all new order evaluations.</span>
              </li>
              <li className="flex items-start space-x-2">
                <span className="text-rose-400 font-bold">•</span>
                <span>
                  <strong>Exit All Open Trades ({activePositionsCount}):</strong> Dispatches exit square-off orders to close all open positions.
                </span>
              </li>
              <li className="flex items-start space-x-2">
                <span className="text-rose-400 font-bold">•</span>
                <span><strong>Cancel Pending Broker Orders:</strong> Cancels all unfilled and open broker orders.</span>
              </li>
              <li className="flex items-start space-x-2">
                <span className="text-rose-400 font-bold">•</span>
                <span><strong>Unhook Broker API Connection:</strong> Sever stream feeds and disarm broker connection.</span>
              </li>
            </ul>
          </div>

          {errorMsg && (
            <div className="rounded border border-rose-500/60 bg-rose-950/50 p-2.5 text-[11px] text-rose-200">
              <strong>Emergency stop NOT confirmed:</strong> {errorMsg}
              <div className="mt-1 text-[10px] text-rose-300/80">
                The server halt was not acknowledged. Do not assume trading stopped — retry immediately.
              </div>
            </div>
          )}

          <p className="text-[10px] text-gray-400 italic text-center">
            This action is immediate and safeguards your capital in volatile or unexpected market conditions.
          </p>
        </div>

        {/* Footer */}
        <div className="p-3 bg-[#240A0D] border-t border-rose-900/60 flex items-center justify-end space-x-2">
          <button
            type="button"
            onClick={onClose}
            disabled={isDispatching}
            className="px-4 py-2 bg-gray-800 hover:bg-gray-700 disabled:opacity-50 disabled:cursor-not-allowed text-gray-300 font-bold rounded text-xs transition-colors"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={isDispatching}
            aria-busy={isDispatching}
            className="px-5 py-2 bg-gradient-to-r from-rose-700 via-red-600 to-rose-700 hover:from-rose-600 hover:to-red-500 disabled:from-gray-700 disabled:via-gray-700 disabled:to-gray-700 disabled:text-gray-400 disabled:cursor-wait text-white font-black rounded text-xs shadow-xl border border-rose-400 transition-all uppercase tracking-wider flex items-center space-x-1.5 active:scale-95"
          >
            {isDispatching
              ? <Loader2 className="w-4 h-4 animate-spin" />
              : <AlertOctagon className="w-4 h-4 text-white" />}
            <span>{isDispatching ? 'DISPATCHING EXITS…' : '🚨 EXECUTE EMERGENCY STOP'}</span>
          </button>
        </div>

      </div>
    </div>
  );
};
