import React, { useState } from 'react';
import { AlertOctagon, Loader2, ShieldAlert, ShieldOff, X } from 'lucide-react';
import { runEmergencyFlattenFlow, type EmergencyFlattenFlowResult } from '../utils/emergencyStop';

interface EmergencyStopModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirmKillSwitch: () => Promise<void> | void;
  activePositionsCount: number;
}

type LeaveSafeChoice = 'STOP_ONLY' | 'FLATTEN_THEN_STOP';

export const EmergencyStopModal: React.FC<EmergencyStopModalProps> = ({
  isOpen,
  onClose,
  onConfirmKillSwitch,
  activePositionsCount
}) => {
  // One guided "I'm leaving" decision instead of several peer buttons:
  //   STOP_ONLY           — halt new exposure, leave open positions at the broker
  //   FLATTEN_THEN_STOP   — close the LIVE book first, then halt new exposure
  // The modal stays open with an in-flight label until every server action is
  // acknowledged, so the operator never has to guess whether it happened.
  const [choice, setChoice] = useState<LeaveSafeChoice>('STOP_ONLY');
  const [isDispatching, setIsDispatching] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [flattenSummary, setFlattenSummary] = useState<string | null>(null);
  const [completed, setCompleted] = useState(false);

  if (!isOpen) return null;

  const hasOpenPositions = activePositionsCount > 0;
  const effectiveChoice: LeaveSafeChoice = hasOpenPositions ? choice : 'STOP_ONLY';

  const handleConfirm = async () => {
    if (isDispatching) return;
    setIsDispatching(true);
    setErrorMsg(null);
    setFlattenSummary(null);

    // Order matters: halt/cancel/unhook FIRST, then flatten. The stop flow
    // cancels working broker orders, so flattening first would let that same
    // step cancel the fresh reduce-only exits. Flatten is server-owned and
    // reduce-only, so it is always admitted while the kill switch is engaged.
    try {
      await Promise.resolve(onConfirmKillSwitch());
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error('[KillSwitch] dispatch failed:', err);
      setErrorMsg(msg || 'Emergency halt did not complete.');
      setIsDispatching(false);
      return;
    }

    let flatten: EmergencyFlattenFlowResult | null = null;
    let flattenError: string | null = null;

    if (effectiveChoice === 'FLATTEN_THEN_STOP') {
      try {
        flatten = await runEmergencyFlattenFlow('Operator leave-safe flatten');
        setFlattenSummary(
          `Flatten: ${flatten.submitted} submitted, ${flatten.alreadyFlat} already flat` +
            (flatten.failed > 0 ? `, ${flatten.failed} failed` : '')
        );
      } catch (err) {
        flattenError = err instanceof Error ? err.message : String(err);
      }
    }

    const residual =
      flattenError ||
      (flatten && !flatten.ok
        ? flatten.errors.join('; ') || `${flatten.failed} position(s) could not be flattened`
        : null);

    setIsDispatching(false);

    if (residual) {
      // Trading is halted, but exposure may remain: keep the modal open so the
      // operator sees the residual instead of assuming the book is flat.
      setErrorMsg(`Trading halted, but flattening did not fully complete: ${residual}`);
      return;
    }

    if (effectiveChoice === 'FLATTEN_THEN_STOP') {
      // Keep the modal open so the operator sees the actual flatten counts
      // instead of only the stop flow's "positions remain" message.
      setCompleted(true);
      return;
    }

    onClose();
  };

  const confirmLabel =
    effectiveChoice === 'FLATTEN_THEN_STOP'
      ? isDispatching
        ? 'FLATTENING & STOPPING…'
        : '🚨 FLATTEN & STOP'
      : isDispatching
      ? 'STOPPING TRADING…'
      : '🚨 STOP TRADING';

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
                🚨 Emergency / Leave Safe
              </h2>
              <p className="text-[10px] text-rose-400 font-bold mt-0.5">
                Decide what happens to open positions, then stop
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
        <div className="p-4 space-y-3">
          <p className="text-[11px] text-gray-300 leading-relaxed">
            Both choices <strong>Stop Trading</strong> and <strong>Disconnect Broker</strong>
            {': '}new entries are blocked, LIVE is disarmed, working orders are cancelled, and the
            broker API is unhooked. The only difference is whether open positions are also closed.
          </p>

          {/* Choice 1: stop only */}
          <button
            type="button"
            onClick={() => setChoice('STOP_ONLY')}
            disabled={isDispatching || completed}
            className={`w-full text-left rounded border p-3 transition-colors ${
              effectiveChoice === 'STOP_ONLY'
                ? 'border-amber-400/80 bg-amber-500/10'
                : 'border-gray-700 bg-[#0D0405] hover:border-gray-500'
            }`}
          >
            <div className="flex items-center space-x-2">
              <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0" />
              <span className="font-black text-[11px] uppercase tracking-wide text-amber-200">
                Stop trading, keep positions
              </span>
            </div>
            <p className="mt-1.5 text-[10px] text-gray-300 leading-relaxed">
              {activePositionsCount} open position(s) stay at the broker. No liquidation.
            </p>
          </button>

          {/* Choice 2: flatten then stop */}
          <button
            type="button"
            onClick={() => setChoice('FLATTEN_THEN_STOP')}
            disabled={isDispatching || completed || !hasOpenPositions}
            className={`w-full text-left rounded border p-3 transition-colors ${
              effectiveChoice === 'FLATTEN_THEN_STOP'
                ? 'border-rose-400/90 bg-rose-500/10'
                : 'border-gray-700 bg-[#0D0405] hover:border-gray-500'
            } ${!hasOpenPositions ? 'opacity-50 cursor-not-allowed' : ''}`}
          >
            <div className="flex items-center space-x-2">
              <ShieldOff className="w-4 h-4 text-rose-400 shrink-0" />
              <span className="font-black text-[11px] uppercase tracking-wide text-rose-200">
                Flatten everything &amp; stop
              </span>
            </div>
            <p className="mt-1.5 text-[10px] text-gray-300 leading-relaxed">
              {hasOpenPositions
                ? 'Halt, then submit a server-owned, reduce-only close of every LIVE position. This is irreversible.'
                : 'No open positions to flatten.'}
            </p>
          </button>

          {/* Honest limits of "keep positions" */}
          <div className="bg-[#0D0405] p-3 rounded border border-rose-900/80 space-y-1.5">
            <div className="font-extrabold text-rose-300 text-[10px] uppercase">
              Before choosing “keep positions”
            </div>
            <ul className="space-y-1 text-[10px] text-rose-200/90 font-sans">
              <li>• Trailing stop and time-stop are browser-owned and will NOT run after you close this tab.</li>
              <li>• The server keeps checking fixed stop/target only while its process is alive.</li>
              <li>• Options have no broker-side OCO protection; equities rely on Alpaca OCO.</li>
            </ul>
          </div>

          {flattenSummary && !errorMsg && (
            <div className="rounded border border-amber-500/50 bg-amber-950/40 p-2.5 text-[11px] text-amber-100">
              {flattenSummary}
            </div>
          )}

          {errorMsg && (
            <div className="rounded border border-rose-500/60 bg-rose-950/50 p-2.5 text-[11px] text-rose-200">
              <strong>NOT fully confirmed:</strong> {errorMsg}
              <div className="mt-1 text-[10px] text-rose-300/80">
                Check the broker directly before assuming the book is safe.
              </div>
            </div>
          )}

          <p className="text-[10px] text-gray-400 italic text-center">
            Verified manual actions are logged; no position is closed unless you choose flatten.
          </p>
        </div>

        {/* Footer */}
        <div className="p-3 bg-[#240A0D] border-t border-rose-900/60 flex items-center justify-end space-x-2">
          {completed ? (
            <button
              type="button"
              onClick={onClose}
              className="px-5 py-2 bg-gradient-to-r from-emerald-700 via-emerald-600 to-emerald-700 hover:from-emerald-600 hover:to-emerald-500 text-white font-black rounded text-xs shadow-xl border border-emerald-400 uppercase tracking-wider active:scale-95"
            >
              Done
            </button>
          ) : (
            <>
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
                className={`px-5 py-2 disabled:from-gray-700 disabled:via-gray-700 disabled:to-gray-700 disabled:text-gray-400 disabled:cursor-wait text-white font-black rounded text-xs shadow-xl border transition-all uppercase tracking-wider flex items-center space-x-1.5 active:scale-95 ${
                  effectiveChoice === 'FLATTEN_THEN_STOP'
                    ? 'bg-gradient-to-r from-rose-700 via-red-600 to-rose-700 hover:from-rose-600 hover:to-red-500 border-rose-400'
                    : 'bg-gradient-to-r from-amber-700 via-amber-600 to-amber-700 hover:from-amber-600 hover:to-amber-500 border-amber-400'
                }`}
              >
                {isDispatching ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <AlertOctagon className="w-4 h-4 text-white" />
                )}
                <span>{confirmLabel}</span>
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
