import { initializeApp, getApps, getApp } from 'firebase/app';
import { getFirestore, Firestore, setLogLevel, disableNetwork } from 'firebase/firestore';
import { setLogLevel as setFirebaseLogLevel } from '@firebase/logger';

try {
  setLogLevel('silent');
  setFirebaseLogLevel('silent');
} catch {}
import {
  getAuth,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  GoogleAuthProvider,
  signOut,
  Auth,
  User
} from 'firebase/auth';

import appletConfig from '../../firebase-applet-config.json';

// Newly provisioned project config for MarineDrive
let rawConfig: any = {
  projectId: appletConfig.projectId || "your-firebase-project",
  appId: appletConfig.appId || "1:0000000000:web:000000000000000000000000",
  apiKey: appletConfig.apiKey || "YOUR_FIREBASE_WEB_API_KEY",
  authDomain: appletConfig.authDomain || "your-firebase-project.firebaseapp.com",
  firestoreDatabaseId: appletConfig.firestoreDatabaseId || "your-firestore-database",
  storageBucket: appletConfig.storageBucket || "your-firebase-project.firebasestorage.app",
  messagingSenderId: appletConfig.messagingSenderId || "0000000000"
};

// Check environment variables first (Point 19)
const metaEnv = typeof import.meta !== 'undefined' ? (import.meta as any).env : undefined;
if (metaEnv && metaEnv.VITE_FIREBASE_PROJECT_ID) {
  rawConfig = {
    projectId: metaEnv.VITE_FIREBASE_PROJECT_ID,
    appId: metaEnv.VITE_FIREBASE_APP_ID || rawConfig.appId,
    apiKey: metaEnv.VITE_FIREBASE_API_KEY || rawConfig.apiKey,
    authDomain: metaEnv.VITE_FIREBASE_AUTH_DOMAIN || `${metaEnv.VITE_FIREBASE_PROJECT_ID}.firebaseapp.com`,
    firestoreDatabaseId: metaEnv.VITE_FIREBASE_FIRESTORE_DATABASE_ID || rawConfig.firestoreDatabaseId,
    storageBucket: metaEnv.VITE_FIREBASE_STORAGE_BUCKET || `${metaEnv.VITE_FIREBASE_PROJECT_ID}.firebasestorage.app`,
    messagingSenderId: metaEnv.VITE_FIREBASE_MESSAGING_SENDER_ID || rawConfig.messagingSenderId
  };
}

export const FIREBASE_PROJECT_DISPLAY_NAME = 'MarineDrive Terminal';
export const firebaseConfig = rawConfig;

// Initialize Firebase App safely
const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApp();

// Initialize Firestore using the configured database ID if provided
export const db: Firestore = firebaseConfig.firestoreDatabaseId && firebaseConfig.firestoreDatabaseId !== '(default)'
  ? getFirestore(app, firebaseConfig.firestoreDatabaseId)
  : getFirestore(app);

// If client quota was tripped, disable network immediately upon DB creation to stop persistent WebChannel retries
if (typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
  try {
    const until = parseInt(localStorage.getItem('marinedrive_client_quota_exhausted_until') || '0', 10);
    if (Date.now() < until) {
      disableNetwork(db).catch(() => {});
    }
  } catch {}
}

// Initialize Firebase Auth
export const auth: Auth = getAuth(app);

let currentUser: User | null = null;

// Job 1: cache the fresh Firebase ID token so every authenticated call can carry
// the verified-identity header. Refreshed automatically by onIdTokenChanged.
let cachedIdToken: string | null = null;

export function getCachedIdToken(): string | null {
  return cachedIdToken;
}

/** Best-effort prime of the cached ID token (e.g. right after sign-in). */
export async function primeCachedIdToken(): Promise<string | null> {
  const user = getCurrentFirebaseUser();
  if (!user || user.isAnonymous) { cachedIdToken = null; return null; }
  try {
    cachedIdToken = await user.getIdToken();
  } catch {
    /* keep the previous cached value */
  }
  return cachedIdToken;
}

// Track auth state changes & handle redirect outcomes
if (typeof window !== 'undefined') {
  onAuthStateChanged(auth, (user) => {
    currentUser = user;
    if (!user || user.isAnonymous) cachedIdToken = null;
  });

  // Keep the cached verified token fresh (refreshes automatically before expiry
  // and immediately after sign-in / token change).
  auth.onIdTokenChanged(async (user) => {
    if (!user || user.isAnonymous) { cachedIdToken = null; return; }
    try {
      cachedIdToken = await user.getIdToken();
    } catch {
      cachedIdToken = null;
    }
  });

  // Handle redirect sign-in if returning from a redirect flow
  getRedirectResult(auth)
    .then((result) => {
      if (result && result.user) {
        currentUser = result.user;
        console.log('[Firebase Auth] User authenticated via redirect:', result.user.email);
      }
    })
    .catch((err: any) => {
      if (err?.code && err.code !== 'auth/null-user') {
        console.warn('[Firebase Auth] Redirect auth notice:', err.code, err.message);
      }
    });
}

export interface GoogleAuthErrorInfo {
  code: string;
  rawMessage: string;
  friendlyMessage: string;
  suggestedAction: string;
  isUnauthorizedDomain: boolean;
  isIframeBlocked: boolean;
  isPopupBlocked: boolean;
  currentDomain: string;
  projectId: string;
  projectDisplayName: string;
}

export function parseFirebaseAuthError(err: any): GoogleAuthErrorInfo {
  const code = err?.code || 'auth/unknown';
  const rawMessage = err?.message || String(err);
  const currentDomain = typeof window !== 'undefined' ? window.location.hostname : '';
  const inIframe = typeof window !== 'undefined' && window.self !== window.top;
  const projectId = firebaseConfig.projectId || 'your-firebase-project';
  const projectDisplayName = FIREBASE_PROJECT_DISPLAY_NAME;

  let friendlyMessage = rawMessage;
  let suggestedAction = 'Please check your connection and try again.';
  let isUnauthorizedDomain = false;
  let isIframeBlocked = false;
  let isPopupBlocked = false;

  if (code === 'auth/unauthorized-domain') {
    isUnauthorizedDomain = true;
    friendlyMessage = `Domain "${currentDomain}" is not authorized in Firebase for ${projectDisplayName}.`;
    suggestedAction = `Add "${currentDomain}" in Firebase Console -> Authentication -> Settings -> Authorized Domains for ${projectDisplayName} (${projectId}).`;
  } else if (code === 'auth/popup-blocked') {
    isPopupBlocked = true;
    friendlyMessage = 'Sign-in popup was blocked by browser security.';
    suggestedAction = inIframe
      ? 'The embedded preview iframe blocks OAuth popups. Open MarineDrive in a new tab.'
      : 'Allow popups for this domain in your browser or try redirect mode.';
  } else if (code === 'auth/cancelled-popup-request') {
    friendlyMessage = 'Popup request was cancelled or replaced.';
    suggestedAction = 'Click Google Sign In again and complete the prompt.';
  } else if (code === 'auth/popup-closed-by-user') {
    friendlyMessage = 'The Google sign-in window was closed before finishing.';
    suggestedAction = 'Click Google Sign In again when you are ready.';
  } else if (code === 'auth/operation-not-allowed') {
    friendlyMessage = `Google Sign-in provider is not enabled in ${projectDisplayName} (${projectId}).`;
    suggestedAction = 'Enable Google under Firebase Console -> Authentication -> Sign-in method.';
  } else if (inIframe && (code.includes('popup') || code.includes('network') || code.includes('internal') || code.includes('cross-origin'))) {
    isIframeBlocked = true;
    friendlyMessage = `Browser iframe privacy policy prevented Google OAuth (${code}).`;
    suggestedAction = 'Open the terminal in a standalone browser tab to sign in.';
  }

  return {
    code,
    rawMessage,
    friendlyMessage,
    suggestedAction,
    isUnauthorizedDomain,
    isIframeBlocked,
    isPopupBlocked,
    currentDomain,
    projectId,
    projectDisplayName
  };
}

export function getCurrentFirebaseUser(): User | null {
  return currentUser || auth.currentUser;
}

export async function signInWithGoogle(): Promise<User> {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const result = await signInWithPopup(auth, provider);
  currentUser = result.user;
  return result.user;
}

export async function signInWithGoogleRedirect(): Promise<void> {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  await signInWithRedirect(auth, provider);
}

export async function signOutFirebaseUser(): Promise<void> {
  await signOut(auth);
  currentUser = null;
}

let authPromise: Promise<User> | null = null;

/** Typed failure when a private/cloud operation has no verified Google operator. */
export class FirebaseAuthRequiredError extends Error {
  code = 'auth/required';
  constructor(message = 'Sign in with Google to access private cloud data.') {
    super(message);
    this.name = 'FirebaseAuthRequiredError';
  }
}

/**
 * Returns the verified, NON-anonymous Google/Firebase user — or null.
 * NEVER creates an anonymous user: anonymous identity is not an authority for
 * private/cloud data, and must not silently become the owner of a private
 * collection. `auth.authStateReady()` is awaited so a restored session is not
 * misreported as missing.
 */
export async function getAuthorizedFirebaseUser(): Promise<User | null> {
  const existing = getCurrentFirebaseUser();
  if (existing && !existing.isAnonymous) return existing;
  try {
    await auth.authStateReady();
  } catch {
    /* fall through: no verified session */
  }
  const user = auth.currentUser ?? null;
  if (user && !user.isAnonymous) {
    currentUser = user;
    return user;
  }
  return null;
}

/**
 * Resolve the authorized Google operator or FAIL CLOSED. This previously fell
 * back to `signInAnonymously`, which let private trading persistence silently
 * create an anonymous owner. Anonymous authentication is no longer acceptable
 * as an authority for private application data.
 */
export function ensureFirebaseAuth(): Promise<User> {
  if (!authPromise) {
    authPromise = getAuthorizedFirebaseUser()
      .then((user) => {
        if (!user) throw new FirebaseAuthRequiredError();
        return user;
      })
      .finally(() => {
        authPromise = null;
      });
  }
  return authPromise;
}

export default app;
