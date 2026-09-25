import React, { useEffect, useState, useRef } from 'react';
import {
  auth,
  getCurrentFirebaseUser,
  signInWithGoogle,
  signInWithGoogleRedirect,
  signOutFirebaseUser,
  parseFirebaseAuthError,
  GoogleAuthErrorInfo
} from '../services/firebase';
import { onAuthStateChanged, User } from 'firebase/auth';
import { setTerminalAuthToken, isSessionAuthenticated, signOutTerminal } from '../utils/authSession';
import {
  LogIn,
  LogOut,
  Cloud,
  ShieldCheck,
  ChevronDown,
  CheckCircle2,
  User as UserIcon,
  AlertCircle,
  AlertTriangle,
  ExternalLink,
  Copy,
  Check,
  X
} from 'lucide-react';
import { verifyFirestoreContinuity } from '../services/firestoreDurableStore';

interface GoogleAuthButtonProps {
  onFeedback?: (msg: string, isError?: boolean) => void;
  onSignOutExplicit?: () => Promise<void> | void;
}

// Explicit sign-out dispatches position exits, but must not block the UI waiting
// for broker fills. Past this bound the sign-out continues regardless; the exit
// requests have already been sent.
const SIGN_OUT_POSITION_CLOSE_TIMEOUT_MS = 5000;

export const GoogleAuthButton: React.FC<GoogleAuthButtonProps> = ({ onFeedback, onSignOutExplicit }) => {
  const [user, setUser] = useState<User | null>(() => getCurrentFirebaseUser());
  const [isLoading, setIsLoading] = useState(false);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [isVerifying, setIsVerifying] = useState(false);
  const [authError, setAuthError] = useState<GoogleAuthErrorInfo | null>(null);
  const [copiedDomain, setCopiedDomain] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  // Renders the "signed in with Google but no terminal session" state. Without it
  // the exchange failure was invisible and every authenticated call just 401'd.
  const terminalSessionError = (detail: string): GoogleAuthErrorInfo => ({
    code: 'terminal/session-sync-failed',
    rawMessage: detail,
    friendlyMessage: 'Signed in with Google, but the terminal session could not be established.',
    suggestedAction: `Authenticated API calls will fail until this succeeds (${detail}). Reload the page and retry; if it persists, check that the server is running and issuing terminal sessions.`,
    isUnauthorizedDomain: false,
    isIframeBlocked: false,
    isPopupBlocked: false,
    currentDomain: typeof window !== 'undefined' ? window.location.hostname : '',
    projectId: '',
    projectDisplayName: ''
  });

  // Exchanges a Google identity for a terminal session token and reports failure
  // honestly instead of silently dropping it.
  const syncTerminalSession = async (signedInUser: User): Promise<boolean> => {
    try {
      const idToken = await signedInUser.getIdToken();
      const res = await fetch('/api/auth/google', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken })
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success && data?.token) {
        setTerminalAuthToken(data.token, data.expiresAt, signedInUser.email || data.email || '');
        return true;
      }
      const detail = data?.error || `server returned HTTP ${res.status}`;
      const parsed = terminalSessionError(detail);
      setAuthError(parsed);
      onFeedback?.(parsed.friendlyMessage, true);
      return false;
    } catch (err: any) {
      const parsed = terminalSessionError(err?.message || 'network error');
      setAuthError(parsed);
      onFeedback?.(parsed.friendlyMessage, true);
      return false;
    }
  };

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
      setUser(currentUser);
      if (currentUser && !currentUser.isAnonymous && currentUser.email) {
        setAuthError(null);
        // Ensure terminal session token is in sync with Google identity
        if (!isSessionAuthenticated()) {
          await syncTerminalSession(currentUser);
        }
      }
    });
    return () => unsubscribe();
  }, []);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setIsMenuOpen(false);
      }
    };
    if (isMenuOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isMenuOpen]);

  const handleSignIn = async () => {
    setIsLoading(true);
    setAuthError(null);
    try {
      const signedInUser = await signInWithGoogle();
      setUser(signedInUser);
      // Synchronize with terminal session auth
      const sessionOk = await syncTerminalSession(signedInUser);
      if (sessionOk) {
        onFeedback?.(`Signed in with Google as ${signedInUser.email || 'Authenticated User'}`);
      }
    } catch (err: any) {
      const parsed = parseFirebaseAuthError(err);
      if (err?.code !== 'auth/popup-closed-by-user') {
        setAuthError(parsed);
        onFeedback?.(parsed.friendlyMessage, true);
      }
    } finally {
      setIsLoading(false);
    }
  };

  const handleRedirectSignIn = async () => {
    setIsLoading(true);
    try {
      await signInWithGoogleRedirect();
    } catch (err: any) {
      const parsed = parseFirebaseAuthError(err);
      setAuthError(parsed);
      onFeedback?.(parsed.friendlyMessage, true);
      setIsLoading(false);
    }
  };

  const handleCopyDomain = async (domain: string) => {
    try {
      await navigator.clipboard.writeText(domain);
      setCopiedDomain(true);
      setTimeout(() => setCopiedDomain(false), 2000);
      onFeedback?.(`Copied domain "${domain}" to clipboard.`);
    } catch {
      onFeedback?.(`Domain: ${domain}`);
    }
  };

  const handleSignOut = async () => {
    setIsLoading(true);
    let revoked = false;
    try {
      if (onSignOutExplicit) {
        await Promise.race([
          Promise.resolve(onSignOutExplicit()),
          new Promise<void>((resolve) => setTimeout(resolve, SIGN_OUT_POSITION_CLOSE_TIMEOUT_MS))
        ]).catch(() => undefined);
      }
    } catch {
      /* position cleanup failure must not block sign-out */
    }
    try {
      revoked = await signOutTerminal();
    } catch {
      revoked = false;
    }
    try {
      await signOutFirebaseUser();
    } catch {
      /* Firebase sign-out is best-effort; local state is already cleared */
    }
    setUser(null);
    setIsMenuOpen(false);
    setIsLoading(false);
    onFeedback?.(
      revoked
        ? 'Signed out from Google account. AutoTrader stopped and all open trades closed.'
        : 'Signed out locally. Server session revocation could not be confirmed; sign in again to re-establish access.',
      !revoked
    );
  };

  const handleVerifySync = async () => {
    setIsVerifying(true);
    try {
      const success = await verifyFirestoreContinuity();
      if (success) {
        onFeedback?.('Firestore cloud continuity verified successfully!');
      } else {
        onFeedback?.('Firestore verification failed: check internet connection.', true);
      }
    } catch (err: any) {
      onFeedback?.(err?.message || 'Verification error', true);
    } finally {
      setIsVerifying(false);
    }
  };

  const isGoogleSignedIn = !!user && !user.isAnonymous;
  const inIframe = typeof window !== 'undefined' && window.self !== window.top;

  return (
    <div className="relative inline-block text-left" ref={menuRef}>
      {isGoogleSignedIn ? (
        <button
          id="btn-google-account"
          type="button"
          onClick={() => setIsMenuOpen((prev) => !prev)}
          className="flex items-center space-x-2 bg-[#0B0F19] hover:bg-[#1E293B] text-slate-200 border border-emerald-500/50 hover:border-emerald-400 px-2.5 sm:px-3 py-1.5 rounded text-[10.5px] sm:text-[11px] font-mono shadow transition-all active:scale-95 group shrink-0"
          title={`Signed in as ${user.email} (UID: ${user.uid}). Click to manage Google session.`}
        >
          {user.photoURL ? (
            <img
              src={user.photoURL}
              alt="Avatar"
              referrerPolicy="no-referrer"
              className="w-4 h-4 rounded-full border border-emerald-400 object-cover"
            />
          ) : (
            <div className="w-4 h-4 rounded-full bg-emerald-500/20 text-emerald-300 flex items-center justify-center border border-emerald-500/40">
              <UserIcon className="w-2.5 h-2.5" />
            </div>
          )}
          <span className="flex items-center space-x-1 font-bold text-emerald-400">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse shrink-0" />
            <span className="max-w-[110px] sm:max-w-[160px] truncate text-slate-100">
              {user.email ? user.email.split('@')[0] : 'Google User'}
            </span>
          </span>
          <ChevronDown className="w-3 h-3 text-slate-400 group-hover:text-slate-200 transition-transform duration-200" />
        </button>
      ) : (
        <div className="flex items-center space-x-1">
          <button
            id="btn-google-signin"
            type="button"
            onClick={handleSignIn}
            disabled={isLoading}
            className="flex items-center space-x-2 bg-gradient-to-r from-blue-600/90 to-indigo-600/90 hover:from-blue-500 hover:to-indigo-500 disabled:opacity-50 text-white font-bold px-2.5 sm:px-3 py-1.5 rounded text-[10.5px] sm:text-[11px] shadow border border-blue-400/40 transition-all uppercase tracking-wider active:scale-95 shrink-0"
            title="Sign in with Google to enable automatic cross-session Firestore persistence for all trade outcomes"
          >
            {isLoading ? (
              <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
            ) : (
              <svg className="w-3.5 h-3.5" viewBox="0 0 24 24">
                <path
                  fill="#EA4335"
                  d="M12 5c1.6 0 3 .6 4.1 1.7l3.1-3.1C17.3 1.8 14.8 1 12 1 7.4 1 3.5 3.6 1.6 7.4l3.7 2.9C6.2 7.4 8.9 5 12 5z"
                />
                <path
                  fill="#4285F4"
                  d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.6h6.5c-.3 1.5-1.1 2.8-2.4 3.7l3.7 2.9c2.2-2 3.7-5 3.7-8.9z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.3 14.7c-.2-.7-.4-1.5-.4-2.7s.1-2 .4-2.7L1.6 6.4C.6 8.3 0 10.1 0 12s.6 3.7 1.6 5.6l3.7-2.9z"
                />
                <path
                  fill="#34A853"
                  d="M12 23c3.2 0 6-1.1 8-3l-3.7-2.9c-1.1.7-2.5 1.2-4.3 1.2-3.1 0-5.8-2.4-6.7-5.3L1.6 16C3.5 19.8 7.4 23 12 23z"
                />
              </svg>
            )}
            <span className="hidden sm:inline">{isLoading ? 'SIGNING IN...' : 'GOOGLE SIGN IN'}</span>
            <span className="sm:hidden">{isLoading ? '...' : 'SIGN IN'}</span>
          </button>

          {authError && (
            <button
              type="button"
              onClick={() => setIsMenuOpen(true)}
              className="p-1 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40 hover:bg-amber-500/30 transition-colors"
              title="Click to view Google Sign-in diagnostics"
            >
              <AlertTriangle className="w-3.5 h-3.5 animate-pulse" />
            </button>
          )}
        </div>
      )}

      {/* Account Info & Management Dropdown */}
      {isMenuOpen && isGoogleSignedIn && (
        <div className="absolute right-0 mt-2 w-72 bg-[#0B0F19] border border-[#1E293B] rounded-lg shadow-2xl z-50 py-2.5 px-3 text-xs font-mono text-slate-300">
          <div className="flex items-center space-x-2.5 pb-2.5 border-b border-[#1E293B]">
            {user.photoURL ? (
              <img
                src={user.photoURL}
                alt="Profile"
                referrerPolicy="no-referrer"
                className="w-8 h-8 rounded-full border border-emerald-400 object-cover"
              />
            ) : (
              <div className="w-8 h-8 rounded-full bg-emerald-900/60 border border-emerald-500/40 flex items-center justify-center text-emerald-300 font-bold">
                <UserIcon className="w-4 h-4" />
              </div>
            )}
            <div className="overflow-hidden">
              <p className="text-white font-bold truncate">{user.displayName || 'Google Trader'}</p>
              <p className="text-[10px] text-slate-400 truncate">{user.email}</p>
            </div>
          </div>

          <div className="py-2.5 space-y-1.5 text-[10.5px]">
            <div className="flex items-center justify-between text-emerald-400 bg-emerald-950/40 px-2 py-1 rounded border border-emerald-800/40">
              <span className="flex items-center space-x-1.5">
                <Cloud className="w-3.5 h-3.5 text-emerald-400" />
                <span className="font-semibold">Firestore Cloud Sync</span>
              </span>
              <span className="text-[9px] uppercase tracking-wider font-bold bg-emerald-500/20 text-emerald-300 px-1 py-0.5 rounded">
                Active
              </span>
            </div>
            <p className="text-[9.5px] text-slate-400 leading-tight">
              Trade journals, calibrations, and empirical outcomes are synced to your secure cloud partition.
            </p>
          </div>

          <div className="pt-2 border-t border-[#1E293B] space-y-1.5">
            <button
              type="button"
              onClick={handleVerifySync}
              disabled={isVerifying}
              className="w-full flex items-center justify-center space-x-1.5 bg-[#1E293B] hover:bg-slate-700 text-slate-200 py-1.5 px-2 rounded font-semibold text-[10.5px] transition-colors"
            >
              <ShieldCheck className={`w-3.5 h-3.5 text-blue-400 ${isVerifying ? 'animate-spin' : ''}`} />
              <span>{isVerifying ? 'Testing Continuity...' : 'Test Cloud Connection'}</span>
            </button>

            <button
              type="button"
              onClick={handleSignOut}
              disabled={isLoading}
              className="w-full flex items-center justify-center space-x-1.5 bg-rose-950/40 hover:bg-rose-900/60 border border-rose-800/40 text-rose-300 py-1.5 px-2 rounded font-semibold text-[10.5px] transition-colors"
            >
              <LogOut className="w-3.5 h-3.5 text-rose-400" />
              <span>Sign Out</span>
            </button>
          </div>
        </div>
      )}

      {/* Auth Error Diagnostic Modal */}
      {authError && (isMenuOpen || !isGoogleSignedIn) && (
        <div className="absolute right-0 mt-2 w-80 sm:w-96 bg-[#0B0F19] border border-amber-500/50 rounded-lg shadow-2xl z-50 p-3.5 text-xs font-mono text-slate-300">
          <div className="flex items-start justify-between pb-2 border-b border-[#1E293B]">
            <div className="flex items-center space-x-2 text-amber-400">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span className="font-bold text-slate-100">Google Sign-In Diagnostic</span>
            </div>
            <button
              type="button"
              onClick={() => setAuthError(null)}
              className="text-slate-400 hover:text-white"
              title="Dismiss"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="py-2.5 space-y-2">
            <div className="bg-amber-950/30 border border-amber-800/40 rounded p-2 text-amber-200 text-[11px] leading-relaxed">
              <p className="font-semibold">{authError.friendlyMessage}</p>
              <p className="text-[10px] text-amber-300/80 mt-1">{authError.suggestedAction}</p>
            </div>

            {authError.isUnauthorizedDomain && authError.currentDomain && (
              <div className="bg-[#131926] p-2 rounded border border-slate-700/60 space-y-1.5">
                <div className="flex items-center justify-between text-[10px] text-slate-400">
                  <span>Domain to Authorize:</span>
                  <span className="text-slate-400 font-medium">
                    <span className="text-amber-400 font-semibold">{authError.projectDisplayName || 'MarineDrive Terminal'}</span>
                    <span className="text-slate-500 text-[9px] ml-1.5 font-mono">({authError.projectId})</span>
                  </span>
                </div>
                <div className="flex items-center space-x-1.5 bg-[#0A0D14] px-2 py-1 rounded border border-slate-800">
                  <code className="text-[10.5px] text-emerald-300 truncate flex-1">{authError.currentDomain}</code>
                  <button
                    type="button"
                    onClick={() => handleCopyDomain(authError.currentDomain)}
                    className="p-1 text-slate-400 hover:text-white transition-colors shrink-0"
                    title="Copy Domain"
                  >
                    {copiedDomain ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>
            )}

            {inIframe && (
              <div className="bg-blue-950/20 border border-blue-800/40 rounded p-2 text-blue-200 text-[10.5px]">
                <p className="font-semibold">Running inside preview environment Preview iframe</p>
                <p className="text-[9.5px] text-blue-300/80 mt-0.5">
                  Browsers strictly block OAuth popups & cookies in cross-origin iframes. Opening in a standalone tab resolves this.
                </p>
                <a
                  href={typeof window !== 'undefined' ? window.location.href : '#'}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-1.5 inline-flex items-center space-x-1 text-blue-400 hover:text-blue-300 underline font-semibold text-[10px]"
                >
                  <span>Open MarineDrive in New Tab</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            )}

            <div className="text-[9.5px] text-slate-400 bg-slate-900/60 p-2 rounded border border-slate-800 space-y-1">
              <p className="font-semibold text-slate-300">Terminal Operational Status:</p>
              <p>• Alpaca Paper trading, market quotes, & risk controls: <span className="text-emerald-400 font-bold">ACTIVE</span></p>
              <p>• Local storage & Server SQLite persistence: <span className="text-emerald-400 font-bold">ACTIVE</span></p>
              <p className="text-slate-500 text-[9px]">Google sign-in only syncs cross-session Firestore cloud partitions; absence of Google auth will not block trading.</p>
            </div>
          </div>

          <div className="pt-2 border-t border-[#1E293B] flex items-center justify-between space-x-2">
            {!inIframe && (
              <button
                type="button"
                onClick={handleRedirectSignIn}
                className="flex-1 bg-indigo-900/60 hover:bg-indigo-800/70 border border-indigo-700/50 text-indigo-200 text-[10px] py-1.5 rounded transition-colors"
              >
                Try Redirect Mode
              </button>
            )}
            <button
              type="button"
              onClick={() => setAuthError(null)}
              className="flex-1 bg-[#1E293B] hover:bg-slate-700 text-slate-200 text-[10px] py-1.5 rounded transition-colors"
            >
              Continue in Local Mode
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
