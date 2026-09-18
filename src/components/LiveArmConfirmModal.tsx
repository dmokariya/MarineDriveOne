import React, { useEffect, useState } from 'react';
import { AlertOctagon, Loader2, ShieldAlert, X } from 'lucide-react';

interface LiveArmConfirmModalProps {
  isOpen: boolean;
  onClose: () => void;
  /**
   * Runs the server arm (POST /api/alpaca/live-arm { confirm: true }).
   * Must reject on failure so the modal can surface the real reason.
   */
  onConfirmArm: () => Promise<void>;
  /** Arm window in seconds, shown so the operator knows it self-expires. */
  armTtlSeconds?: number;
}

/**
 * Two explicit steps before real-money order placement:
 *   1. ARM LIVE   — the operator opens the live door.
 *   2. CONFIRM LIVE — the operator confirms the arm on the wire.
 * The arm then self-expires after a short window; it is never persisted, so a
 * restart can never resume live placement.
 */
export const LiveArmConfirmModal: React.FC<LiveArmConfirmModalProps> = ({
  isOpen,
  onClose,
  onConfirmArm,
  armTtlSeconds = 300
}) => {
  const [step, setStep] = useState<'ARM' | 'CONFIRM'>('ARM');
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setStep('ARM');
      setIsBusy(false);
      setError(null);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleConfirm = async () => {
    if (isBusy) return;
    setIsBusy(true);
    setError(null);
    try {
      await onConfirmArm();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Live arm failed.');
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/90 backdrop-blur-md z-50 flex items-center justify-center p-3 sm:p-5 font-mono text-xs">
      <div className="bg-[#170A08] border-2 border-amber-500/90 rounded-md w-full max-w-lg shadow-2xl overflow-hidden text-gray-200 relative">
        <div className="h-1.5 w-full bg-gradient-to-r from-amber-500 via-rose-500 to-amber-500 animate-pulse" />

        <div className="bg-[#241109] p-4 border-b border-amber-900/60 flex items-center justify-between">
          <div className="flex items-center space-x-2.5">
            <div className="p-2 rounded bg-amber-500/20 text-amber-300 border border-amber-500/60">
              <ShieldAlert className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm font-black text-amber-200 uppercase tracking-wider">
                {step === 'ARM' ? 'Step 1 — ARM LIVE' : 'Step 2 — CONFIRM LIVE'}
              </h2>
              <p className="text-[10px] text-amber-400 font-bold mt-0.5">
                Real-money order placement on your Alpaca account
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            disabled={isBusy}
            className="p-1.5 bg-gray-800 hover:bg-gray-700 disabled:opacity-50 text-gray-300 rounded border border-gray-600 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3">
          <div className="bg-[#0D0503] p-3.5 rounded border border-amber-900/80 space-y-2 text-[11px] text-gray-300 leading-relaxed">
            {step === 'ARM' ? (
              <p>
                Arming enables <strong className="text-amber-200">real orders</strong> to be dispatched to your
                authenticated Alpaca account. Risk admission, account gate, quote-trust, reconciliation and the
                kill switch stay enforced.
              </p>
            ) : (
              <p>
                Confirm to arm live placement for{' '}
                <strong className="text-amber-200">{Math.round(armTtlSeconds / 60)} minute(s)</strong>. The arm
                expires automatically and is never restored after a restart.
              </p>
            )}
            <p className="text-[10px] text-gray-400">
              Nothing else about SHADOW mode changes. You can return to SHADOW at any time, which disarms immediately.
            </p>
          </div>

          {error && (
            <div className="bg-rose-950/60 border border-rose-700/60 rounded p-2.5 text-[11px] text-rose-200 flex items-start space-x-2">
              <AlertOctagon className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}
        </div>

        <div className="p-3 bg-[#241109] border-t border-amber-900/60 flex items-center justify-end space-x-2">
          <button
            type="button"
            onClick={onClose}
            disabled={isBusy}
            className="px-4 py-2 bg-gray-800 hover:bg-gray-700 disabled:opacity-50 text-gray-300 font-bold rounded text-xs transition-colors"
          >
            Cancel
          </button>
          {step === 'ARM' ? (
            <button
              type="button"
              onClick={() => setStep('CONFIRM')}
              className="px-5 py-2 bg-gradient-to-r from-amber-600 to-amber-500 hover:from-amber-500 hover:to-amber-400 text-black font-black rounded text-xs shadow-xl border border-amber-300 uppercase tracking-wider active:scale-95"
            >
              ARM LIVE
            </button>
          ) : (
            <button
              type="button"
              onClick={handleConfirm}
              disabled={isBusy}
              aria-busy={isBusy}
              className="px-5 py-2 bg-gradient-to-r from-rose-700 via-red-600 to-rose-700 hover:from-rose-600 hover:to-red-500 disabled:from-gray-700 disabled:via-gray-700 disabled:to-gray-700 disabled:text-gray-400 disabled:cursor-wait text-white font-black rounded text-xs shadow-xl border border-rose-400 uppercase tracking-wider flex items-center space-x-1.5 active:scale-95"
            >
              {isBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <AlertOctagon className="w-4 h-4" />}
              <span>{isBusy ? 'ARMING…' : 'CONFIRM LIVE'}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
