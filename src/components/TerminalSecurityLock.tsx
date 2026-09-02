import React, { useState } from 'react';
import { ShieldCheck, Lock, AlertCircle, Eye, EyeOff, Scale } from 'lucide-react';
import { setTerminalAuthToken, isSessionAuthenticated } from '../utils/authSession';

const LegalComplianceModal = React.lazy(() =>
  import('./LegalComplianceModal.js').then((module) => ({ default: module.LegalComplianceModal }))
);

interface TerminalSecurityLockProps {
  onAuthenticated: () => void;
}

export function TerminalSecurityLock({ onAuthenticated }: TerminalSecurityLockProps) {
  const [pinInput, setPinInput] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showPin, setShowPin] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [showLegalModal, setShowLegalModal] = useState(false);

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!pinInput) {
      setErrorMsg('Please enter your Master Security Password.');
      return;
    }

    setIsLoading(true);
    try {
      // Authenticate directly with backend server (Fort Knox server-side validation)
      const res = await fetch('/api/auth/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: pinInput })
      });

      const data = await res.json();
      if (res.ok && data.success && data.token) {
        setTerminalAuthToken(data.token, data.expiresAt);
        onAuthenticated();
      } else {
        setErrorMsg(data.message || data.error || 'Incorrect Master Password. Access denied.');
        setPinInput('');
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Authentication error. Unable to verify master password with terminal server.');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <>
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/95 backdrop-blur-md p-4">
        <div className="w-full max-w-md bg-[#0B132B] border border-cyan-500/30 rounded-2xl p-6 md:p-8 shadow-2xl text-slate-100 relative">
          <div className="flex items-center justify-center mb-5">
            <div className="w-16 h-16 rounded-2xl bg-gradient-to-tr from-cyan-600 via-sky-500 to-teal-400 p-0.5 flex items-center justify-center shadow-lg shadow-cyan-500/20">
              <div className="w-full h-full bg-[#070D18] rounded-2xl flex items-center justify-center">
                <Lock className="w-8 h-8 text-cyan-400" />
              </div>
            </div>
          </div>

          <div className="text-center mb-5">
            <h2 className="text-2xl font-black tracking-tight text-white flex items-center justify-center gap-2">
              MarineDrive Terminal
            </h2>
            <p className="text-xs text-cyan-400 font-semibold tracking-wider uppercase mt-1">
              US Quantitative Trading System • Alpaca Execution
            </p>
            
            <div className="mt-3 p-3.5 bg-[#070D18]/90 border border-cyan-500/20 rounded-xl text-left">
              <p className="text-xs text-cyan-200/90 leading-relaxed font-medium">
                ⚠️ <span className="font-semibold text-cyan-300">Notice:</span> MarineDrive Terminal is proprietary US quantitative trading software. Access is restricted to authorized operators.
              </p>
              <p className="text-[11.5px] text-slate-300 mt-2 font-mono flex items-center gap-1.5">
                <span>✉️</span> Support: <span className="text-cyan-400 font-semibold">ops@marinedrive.trade</span>
              </p>
            </div>

            <p className="text-xs text-slate-400 mt-3">
              Authorized operators: Enter your Master Security Password below to unlock the quantitative desk.
            </p>
          </div>

          <form onSubmit={handleUnlock} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1.5">
                Master Security Password
              </label>
              <div className="relative">
                <input
                  type={showPin ? 'text' : 'password'}
                  value={pinInput}
                  onChange={(e) => setPinInput(e.target.value)}
                  placeholder="Enter Master Password"
                  className="w-full bg-[#070D18] border border-slate-700 rounded-xl px-4 py-3 text-center text-base sm:text-lg tracking-wider font-mono text-cyan-400 focus:outline-none focus:border-cyan-500 focus:ring-1 focus:ring-cyan-500"
                  autoFocus
                  disabled={isLoading}
                />
                <button
                  type="button"
                  onClick={() => setShowPin(!showPin)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300 p-1"
                >
                  {showPin ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {errorMsg && (
              <div className="p-3 bg-red-950/60 border border-red-500/40 rounded-xl flex items-center gap-2 text-xs text-red-300">
                <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={isLoading}
              className="w-full py-3.5 px-4 bg-gradient-to-r from-cyan-500 via-sky-500 to-teal-500 hover:from-cyan-400 hover:to-teal-400 text-slate-950 font-bold rounded-xl shadow-lg shadow-cyan-500/20 transition-all flex items-center justify-center gap-2 active:scale-[0.98] disabled:opacity-50"
            >
              <ShieldCheck className="w-5 h-5 text-slate-950" />
              <span>{isLoading ? 'Verifying with Server...' : 'Authenticate & Unlock MarineDrive'}</span>
            </button>
          </form>

          <div className="mt-5 pt-3.5 border-t border-slate-800 flex items-center justify-between text-[11px] text-slate-500">
            <button
              type="button"
              onClick={() => setShowLegalModal(true)}
              className="text-cyan-400/80 hover:text-cyan-300 flex items-center gap-1 underline underline-offset-2"
            >
              <Scale className="w-3.5 h-3.5" />
              <span>Legal Disclaimers & Terms</span>
            </button>
            <span className="flex items-center gap-1 text-slate-400">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500"></span> Server Secured
            </span>
          </div>
        </div>
      </div>

      <React.Suspense fallback={null}>
        {showLegalModal && (
          <LegalComplianceModal
            isOpen={showLegalModal}
            onClose={() => setShowLegalModal(false)}
          />
        )}
      </React.Suspense>
    </>
  );
}

export { isSessionAuthenticated } from '../utils/authSession';
