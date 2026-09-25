import React, { useState, useEffect, useRef } from 'react';
import { ShieldCheck, Lock, AlertCircle, Scale } from 'lucide-react';
import { setTerminalAuthToken, isSessionAuthenticated } from '../utils/authSession';
import { awaitServerReady, describeReadinessFailure } from '../utils/serverReadiness';
import { auth, signInWithGoogle } from '../services/firebase';
import { onAuthStateChanged } from 'firebase/auth';

const LegalComplianceModal = React.lazy(() =>
  import('./LegalComplianceModal.js').then((module) => ({ default: module.LegalComplianceModal }))
);

interface TerminalSecurityLockProps {
  onAuthenticated: () => void;
}

export function TerminalSecurityLock({ onAuthenticated }: TerminalSecurityLockProps) {
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [showLegalModal, setShowLegalModal] = useState(false);
  const [authStatus, setAuthStatus] = useState<{ configured: boolean; operatorAllowlistConfigured: boolean; operatorAllowlistCount?: number; message: string } | null>(null);

  const parseJson = async (res: Response): Promise<any> => {
    const text = await res.text();
    try { return JSON.parse(text); } catch { return null; }
  };

  // GG-029 runbook: surface the fail-closed barrier BEFORE sign-in so an offline/
  // misconfigured environment shows the exact fix instead of a generic error.
  // GGMD reliability: distinguish a cold-starting backend from an auth-config issue.
  // A cold start / restart can keep the port closed for several seconds, so probe
  // patiently (awaitServerReady retries internally) and, if still not ready, run a
  // bounded number of follow-up rounds instead of declaring failure after ~1s.
  useEffect(() => {
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    const MAX_ROUNDS = 3;
    const RETRY_DELAY_MS = 5000;

    const runReadinessCheck = async (round: number): Promise<void> => {
      try {
        const ready = await awaitServerReady();
        if (cancelled) return;
        if (!ready.ready) {
          if (round < MAX_ROUNDS) {
            retryTimer = setTimeout(() => { void runReadinessCheck(round + 1); }, RETRY_DELAY_MS);
            return;
          }
          setAuthStatus({ configured: false, operatorAllowlistConfigured: false, message: describeReadinessFailure(ready) });
          return;
        }
        const res = await fetch('/api/auth/status');
        const json = await res.json();
        if (!cancelled && json && typeof json === 'object') setAuthStatus(json);
      } catch {
        if (cancelled) return;
        if (round < MAX_ROUNDS) {
          retryTimer = setTimeout(() => { void runReadinessCheck(round + 1); }, RETRY_DELAY_MS);
          return;
        }
        setAuthStatus({ configured: false, operatorAllowlistConfigured: false, message: 'Could not reach /api/auth/status — is the latest server build running?' });
      }
    };

    void runReadinessCheck(1);
    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, []);

  // Unified Auth Bridge: If the user is already authenticated with Google via Firebase
  // (e.g. from the main screen or a persistent Firebase session), automatically exchange
  // the ID token for a terminal session without asking for redundant interaction.
  //
  // The latest callback is held in a ref so this subscription is NOT torn down and
  // re-created every render. `onAuthenticated` is an inline arrow from App, so its
  // identity changes on every App render (positions/toasts churn constantly). With the
  // unstable function in the dependency array, every re-render re-subscribed
  // onAuthStateChanged, which fired immediately and called onAuthenticated again,
  // which added another toast and re-rendered — an infinite loop that made the lock
  // screen blink back and forth and never settle into the main screen.
  const onAuthenticatedRef = useRef(onAuthenticated);
  useEffect(() => {
    onAuthenticatedRef.current = onAuthenticated;
  }, [onAuthenticated]);

  useEffect(() => {
    let cancelled = false;
    const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
      if (cancelled || !fbUser || fbUser.isAnonymous || !fbUser.email) return;
      if (isSessionAuthenticated()) {
        onAuthenticatedRef.current();
        return;
      }
      try {
        setIsLoading(true);
        const idToken = await fbUser.getIdToken();
        const res = await fetch('/api/auth/google', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ idToken })
        });
        const data = await parseJson(res);
        if (!cancelled && res.ok && data?.success && data?.token) {
          setTerminalAuthToken(data.token, data.expiresAt, fbUser.email || '');
          onAuthenticatedRef.current();
          return;
        }
      } catch {
        // Fall back to manual sign-in button
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    });

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  const handleGoogleSignIn = async () => {
    setErrorMsg(null);
    setIsLoading(true);
    try {
      // Google is the unified terminal & main screen identity: sign in with Google,
      // then exchange the Google-signed ID token for a terminal session.
      const user = await signInWithGoogle();
      const idToken = await user.getIdToken();
      const res = await fetch('/api/auth/google', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken })
      });

      const data = await parseJson(res);
      if (!data) {
        if (res.status >= 500) {
          setErrorMsg(`Server returned status ${res.status}. If the server is restarting, please retry in a moment.`);
        } else {
          setErrorMsg('Server returned a non-JSON response. Please retry Google sign-in.');
        }
        return;
      }
      if (res.ok && data.success && data.token) {
        setTerminalAuthToken(data.token, data.expiresAt, user.email || data.email || '');
        onAuthenticated();
      } else {
        setErrorMsg(data.error || data.message || 'Google sign-in was not authorized for this terminal.');
      }
    } catch (err: any) {
      const code = err?.code || '';
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        setErrorMsg('Google sign-in was cancelled. Try again when ready.');
      } else {
        setErrorMsg(err?.message || 'Authentication error. Unable to verify Google sign-in with the terminal server.');
      }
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
                <span>✉️</span> Support: <span className="text-cyan-400 font-semibold">hello@swarnimcapital.com</span>
              </p>
            </div>

            <p className="text-xs text-slate-400 mt-3">
              Authorized operators: sign in with your authorized Google account to unlock the quantitative desk.
            </p>
          </div>

          {errorMsg && (
            <div className="p-3 mb-4 bg-red-950/60 border border-red-500/40 rounded-xl flex items-center gap-2 text-xs text-red-300">
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {authStatus && !authStatus.configured && (
            <div className="p-3 mb-4 bg-amber-500/10 border border-amber-500/30 rounded-xl text-xs text-amber-300">
              {authStatus.message || 'Terminal credentials are not configured.'}
            </div>
          )}
          {authStatus && authStatus.configured && !authStatus.operatorAllowlistConfigured && (
            <div className="p-3 mb-4 bg-amber-500/10 border border-amber-500/30 rounded-xl text-xs text-amber-300">
              MARINEDRIVE_OPERATOR_ALLOWLIST is empty — no Google account can sign in.
            </div>
          )}

          <button
            type="button"
            onClick={handleGoogleSignIn}
            disabled={isLoading}
            className="w-full py-3.5 px-4 bg-gradient-to-r from-cyan-500 via-sky-500 to-teal-500 hover:from-cyan-400 hover:to-teal-400 text-slate-950 font-bold rounded-xl shadow-lg shadow-cyan-500/20 transition-all flex items-center justify-center gap-2 active:scale-[0.98] disabled:opacity-50"
          >
            <ShieldCheck className="w-5 h-5 text-slate-950" />
            <span>{isLoading ? 'Verifying with Server...' : 'Sign in with Google & Unlock'}</span>
          </button>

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
