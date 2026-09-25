// src/utils/authSession.ts
// Canonical Master Authentication & Token Session Manager
// Consolidates authentication storage under a single unified key across all components and server requests.

import { auth, getCurrentFirebaseUser, signInWithGoogle, getCachedIdToken } from '../services/firebase';

export const TERMINAL_AUTH_STORAGE_KEY = 'marinedrive_terminal_auth_token';
export const TERMINAL_AUTH_EXPIRY_KEY = 'marinedrive_terminal_auth_expiry';
export const TERMINAL_AUTH_OWNER_KEY = 'marinedrive_terminal_auth_owner';
export const TERMINAL_AUTH_LOGOUT_MARKER_KEY = 'marinedrive_auth_logout_marker';

const USER_SCOPED_STORAGE_KEYS = [
  'marinedrive_positions',
  'marinedrive_order_history',
  'marinedrive_entry_intents',
  'marinedrive_recently_exited',
  'marinedrive_last_trade_time_ms'
];

function clearUserScopedStorage(): void {
  if (typeof window === 'undefined') return;
  for (const key of USER_SCOPED_STORAGE_KEYS) {
    localStorage.removeItem(key);
    sessionStorage.removeItem(key);
  }
}

function normalizeOwnerEmail(email: string): string {
  return email.trim().toLowerCase();
}

function clearTerminalAuthStorage(): void {
  if (typeof window === 'undefined') return;
  localStorage.removeItem(TERMINAL_AUTH_STORAGE_KEY);
  localStorage.removeItem(TERMINAL_AUTH_EXPIRY_KEY);
  localStorage.removeItem(TERMINAL_AUTH_OWNER_KEY);
  localStorage.removeItem('marinedrive_user_email');
  sessionStorage.removeItem('marinedrive_user_email');
  LEGACY_STORAGE_KEYS.forEach(k => {
    localStorage.removeItem(k);
    sessionStorage.removeItem(k);
  });
  clearUserScopedStorage();
}

// Sign-out must never leave the operator staring at a disabled button: the
// server-side cleanup calls are best-effort and bounded. A slow/unreachable
// backend must not block the local sign-out.
const SIGN_OUT_NETWORK_TIMEOUT_MS = 4000;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return Promise.race([
    promise,
    new Promise<null>((resolve) => setTimeout(() => resolve(null), ms))
  ]);
}

// Legacy fallback keys to ensure smooth migration if user previously logged in
const LEGACY_STORAGE_KEYS = [
  'marinedrive_auth_session_token',
  'terminal_auth_token'
];

/**
 * Retrieves the active master terminal authentication token
 */
export function getTerminalAuthToken(): string | null {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem(TERMINAL_AUTH_STORAGE_KEY);
}

export function getTerminalAuthOwner(): string | null {
  if (typeof window === 'undefined') return null;
  const owner = localStorage.getItem(TERMINAL_AUTH_OWNER_KEY);
  return owner && owner.trim() ? normalizeOwnerEmail(owner) : null;
}

/**
 * Stores the authenticated session token and expiration timestamp
 */
export function setTerminalAuthToken(token: string, expiresAt: number, ownerEmail: string): void {
  if (typeof window === 'undefined') return;
  const nextOwner = normalizeOwnerEmail(ownerEmail);
  const previousOwner = getTerminalAuthOwner();
  localStorage.setItem(TERMINAL_AUTH_STORAGE_KEY, token);
  localStorage.setItem(TERMINAL_AUTH_EXPIRY_KEY, expiresAt.toString());
  localStorage.setItem(TERMINAL_AUTH_OWNER_KEY, nextOwner);
  if (previousOwner && previousOwner !== nextOwner) clearUserScopedStorage();

  LEGACY_STORAGE_KEYS.forEach(k => {
    localStorage.removeItem(k);
    sessionStorage.removeItem(k);
  });
  window.dispatchEvent(new CustomEvent('marinedrive:authenticated'));
}

/**
 * Clears terminal authentication state
 */
export function clearTerminalAuthToken(): void {
  if (typeof window === 'undefined') return;
  const owner = getTerminalAuthOwner();
  clearTerminalAuthStorage();
  localStorage.setItem(TERMINAL_AUTH_LOGOUT_MARKER_KEY, `${Date.now()}:${owner ?? ''}`);
  window.dispatchEvent(new CustomEvent('marinedrive:locked'));
}

/**
 * Checks if the current terminal session is authenticated and unexpired
 */
export function isSessionAuthenticated(): boolean {
  if (typeof window === 'undefined') return true;
  const token = getTerminalAuthToken();
  if (!token) return false;

  const owner = getTerminalAuthOwner();
  if (!owner) {
    clearTerminalAuthStorage();
    return false;
  }

  let currentUser: { isAnonymous?: boolean; email?: string | null } | null = null;
  try {
    currentUser = getCurrentFirebaseUser();
  } catch {
    currentUser = null;
  }
  if (currentUser && !currentUser.isAnonymous && currentUser.email && normalizeOwnerEmail(currentUser.email) !== owner) {
    clearTerminalAuthStorage();
    return false;
  }

  const expiry = localStorage.getItem(TERMINAL_AUTH_EXPIRY_KEY);
  if (!expiry) {
    clearTerminalAuthStorage();
    return false;
  }

  const expiryMs = parseInt(expiry, 10);
  if (isNaN(expiryMs) || Date.now() >= expiryMs) {
    clearTerminalAuthStorage();
    return false;
  }

  return true;
}

/**
 * The two-layer identity breakdown used by the "signed in" indicators. A valid
 * terminal session (12h, localStorage) can outlive the Google/Firebase identity,
 * so operator-gated actions need BOTH — surfacing the gap in the UI prevents the
 * confusing "signed in but operator actions 401" state.
 */
export interface TerminalIdentityStatus {
  terminalSessionActive: boolean;
  googleIdentityActive: boolean;
  googleEmail: string | null;
}

export function getTerminalIdentityStatus(): TerminalIdentityStatus {
  if (typeof window === 'undefined') {
    return { terminalSessionActive: true, googleIdentityActive: false, googleEmail: null };
  }
  const terminalSessionActive = isSessionAuthenticated();
  const user = getCurrentFirebaseUser();
  const googleIdentityActive = !!user && !user.isAnonymous;
  const googleEmail = googleIdentityActive && user?.email ? user.email : null;
  return { terminalSessionActive, googleIdentityActive, googleEmail };
}

/**
 * Retrieves the current client user identity (Google Auth email/UID or local fallback)
 */
export function getClientUserId(): string {
  if (typeof window === 'undefined') return 'default_user';
  try {
    const fbUser = getCurrentFirebaseUser();
    if (fbUser?.email) return fbUser.email.toLowerCase().trim();
    if (fbUser?.uid) return fbUser.uid.trim();
  } catch {}

  const storedEmail = localStorage.getItem('marinedrive_user_email') || sessionStorage.getItem('marinedrive_user_email');
  if (storedEmail && storedEmail.trim().length > 0) {
    return storedEmail.toLowerCase().trim();
  }
  return 'default_user';
}

/**
 * Standardized HTTP Authorization Headers for API calls
 */
export function getTerminalAuthHeaders(): Record<string, string> {
  const token = getTerminalAuthToken();
  const userId = getClientUserId();
  const headers: Record<string, string> = {
    // `x-user-id` is retained ONLY as inert display/logging metadata; the server
    // never uses it for authority. The verified Firebase token below is the
    // single private-route authority.
    'x-user-id': userId
  };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
    headers['x-terminal-token'] = token;
  }
  const idToken = getCachedIdToken();
  if (idToken) headers['x-google-id-token'] = idToken;
  return headers;
}

/**
 * Perform a deliberate terminal sign-out: stop the AutoTrader (no new actions),
 * revoke all server terminal sessions (application access), then clear local auth
 * state. Never closes positions or touches the broker — accidental logout must not
 * liquidate. Best-effort: a network failure must not block the local sign-out.
 */
export async function signOutTerminal(): Promise<boolean> {
  // 1. Stop AutoTrader while the terminal session is still valid.
  try {
    const headers = { 'Content-Type': 'application/json', ...(await getOperatorAuthHeaders()) };
    await fetch('/api/autotrader/state', {
      method: 'POST',
      headers,
      body: JSON.stringify({ running: false }),
      signal: AbortSignal.timeout(SIGN_OUT_NETWORK_TIMEOUT_MS)
    });
  } catch {
    /* non-fatal: local sign-out must still proceed */
  }
  // 2. Revoke all server sessions (operator-gated logout-all). The Firebase ID
  // token is minted per call and can itself stall, so the whole step is bounded.
  let revoked = false;
  try {
    const operatorHeaders = await withTimeout(getOperatorAuthHeaders(), SIGN_OUT_NETWORK_TIMEOUT_MS);
    const opHeaders = { 'Content-Type': 'application/json', ...(operatorHeaders ?? {}) };
    const response = await fetch('/api/auth/logout-all', {
      method: 'POST',
      headers: opHeaders,
      signal: AbortSignal.timeout(SIGN_OUT_NETWORK_TIMEOUT_MS)
    });
    revoked = response.ok;
  } catch {
    /* non-fatal */
  }
  // 3. Clear local auth state (locks the terminal).
  clearTerminalAuthToken();
  return revoked;
}

/**
 * Ensure a verified (non-anonymous) Google identity exists before an
 * operator-gated action. If the Firebase Google session was lost (common inside
 * the preview environment preview iframe, which blocks Google cookies), this triggers an
 * interactive Google sign-in once. Returns true when an operator identity is
 * available. Never throws — a blocked popup simply returns false so the caller
 * can show actionable guidance.
 */
export async function ensureOperatorIdentity(): Promise<boolean> {
  try {
    await auth.authStateReady();
  } catch {
    /* fall through to an interactive sign-in attempt */
  }
  const existing = auth.currentUser ?? getCurrentFirebaseUser();
  if (existing && !existing.isAnonymous) return true;
  try {
    const user = await signInWithGoogle();
    return !!user && !user.isAnonymous;
  } catch (err: any) {
    console.warn('[auth] ensureOperatorIdentity: Google sign-in unavailable:', err?.message || err);
    return false;
  }
}

/**
 * Terminal headers PLUS a fresh Firebase Google ID token for operator-gated
 * endpoints (kill switch, verification sign-off). The token is minted per call
 * so it is always current; if no Firebase user is present the request proceeds
 * without it and the server fails closed with a clear 401.
 */
export async function getOperatorAuthHeaders(): Promise<Record<string, string>> {
  const headers = getTerminalAuthHeaders();
  try {
    // Await Firebase auth state so a just-restored session isn't misreported as
    // missing: reading `auth.currentUser` before persistence has resolved returns
    // null and silently omits the operator token, so the server 401s with
    // "Missing Google ID token". Only a verified (non-anonymous) identity can pass
    // operator auth anyway, so skip anonymous users rather than minting a token
    // the server will reject.
    await auth.authStateReady();
    const user = auth.currentUser ?? getCurrentFirebaseUser();
    if (!user) {
      console.warn('[auth] getOperatorAuthHeaders: no Firebase user present — operator-gated calls will 401 (sign in with Google).');
      return headers;
    }
    if (user.isAnonymous) {
      console.warn('[auth] getOperatorAuthHeaders: Firebase user is anonymous — operator-gated calls will 401 (sign in with Google).');
      return headers;
    }
    try {
      const idToken = await user.getIdToken();
      if (idToken) headers['x-google-id-token'] = idToken;
    } catch (refreshErr: any) {
      // A stale/expired refresh token can fail a lazy getIdToken; force one refresh.
      console.warn('[auth] getOperatorAuthHeaders: getIdToken failed, forcing refresh:', refreshErr?.message || refreshErr);
      const idToken = await user.getIdToken(true);
      if (idToken) headers['x-google-id-token'] = idToken;
    }
  } catch (err: any) {
    console.warn('[auth] getOperatorAuthHeaders: operator token unavailable:', err?.message || err);
  }
  return headers;
}

if (typeof window !== 'undefined' && !(window as any).__marinedriveAuthStorageSync) {
  (window as any).__marinedriveAuthStorageSync = true;
  window.addEventListener('storage', (event) => {
    if (event.key === TERMINAL_AUTH_LOGOUT_MARKER_KEY && event.newValue) {
      clearTerminalAuthStorage();
      window.dispatchEvent(new CustomEvent('marinedrive:locked'));
    }
  });
}
