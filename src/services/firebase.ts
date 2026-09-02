import { initializeApp, getApps, getApp } from 'firebase/app';
import { getFirestore, Firestore } from 'firebase/firestore';
import { getAuth, onAuthStateChanged, signInAnonymously, signInWithPopup, GoogleAuthProvider, signOut, Auth, User } from 'firebase/auth';

// Default config fallback for high-reliability builds
let rawConfig: any = {
  projectId: "emerald-cosine-n1ttq",
  appId: "1:0000000000:web:000000000000000000000000",
  apiKey: "YOUR_FIREBASE_WEB_API_KEY",
  authDomain: "emerald-cosine-n1ttq.firebaseapp.com",
  firestoreDatabaseId: "your-firestore-database",
  storageBucket: "emerald-cosine-n1ttq.firebasestorage.app",
  messagingSenderId: "331234544010"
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

export const firebaseConfig = rawConfig;

// Initialize Firebase App safely
const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApp();

// Initialize Firestore using the configured database ID if provided
export const db: Firestore = firebaseConfig.firestoreDatabaseId && firebaseConfig.firestoreDatabaseId !== '(default)'
  ? getFirestore(app, firebaseConfig.firestoreDatabaseId)
  : getFirestore(app);

// Initialize Firebase Auth
export const auth: Auth = getAuth(app);

let currentUser: User | null = null;

// Track auth state changes
if (typeof window !== 'undefined') {
  onAuthStateChanged(auth, (user) => {
    currentUser = user;
  });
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

export async function signOutFirebaseUser(): Promise<void> {
  await signOut(auth);
  currentUser = null;
}

let authPromise: Promise<User> | null = null;
export function ensureFirebaseAuth(): Promise<User> {
  const existing = getCurrentFirebaseUser();
  if (existing) return Promise.resolve(existing);
  if (!authPromise) {
    authPromise = auth.authStateReady().then(() => {
      if (auth.currentUser) return { user: auth.currentUser };
      return signInAnonymously(auth);
    })
      .then(result => {
        currentUser = result.user;
        return result.user;
      })
      .catch((err: any) => {
        const code = err?.code || 'auth/unknown';
        const msg = err?.message || String(err);
        if (code === 'auth/admin-restricted-operation') {
          console.warn(`[Firebase Auth] Anonymous Authentication is disabled for project '${firebaseConfig.projectId}'. Use Google Sign-in for cloud persistence.`);
        } else {
          console.warn(`[Firebase Auth] Authentication sign-in error (${code}):`, msg);
        }
        throw err;
      })
      .finally(() => {
        authPromise = null;
      });
  }
  return authPromise;
}

export default app;
