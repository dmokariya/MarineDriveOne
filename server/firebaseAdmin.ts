// server/firebaseAdmin.ts
// Minimal Firebase Admin wiring for the SERVER-ONLY durable store.
//
// The server uses the Admin SDK (Application Default Credentials on Cloud Run)
// to reach Firestore. The collections it writes are browser-denied by the
// default-deny rule in firestore.rules. Credential material is AES-256-GCM
// encrypted before it is written, so even a rules mistake yields only
// ciphertext that is useless without the server-only key.

import fs from 'node:fs';
import path from 'node:path';
import { getApps, initializeApp, applicationDefault } from 'firebase-admin/app';

export const DEFAULT_PROJECT_ID = 'your-firebase-project';

function readAppletConfig(): Record<string, unknown> | null {
  try {
    const configPath = path.join(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(configPath)) return JSON.parse(fs.readFileSync(configPath, 'utf8'));
  } catch {
    /* ignore */
  }
  return null;
}

export function resolveFirebaseAdminProjectId(env: NodeJS.ProcessEnv = process.env): string {
  const applet = readAppletConfig();
  return String(
    env.MARINEDRIVE_FIREBASE_ADMIN_PROJECT_ID ||
    env.VITE_FIREBASE_PROJECT_ID ||
    env.GOOGLE_CLOUD_PROJECT ||
    applet?.projectId ||
    DEFAULT_PROJECT_ID
  ).trim();
}

export function resolveFirebaseAdminDatabaseId(env: NodeJS.ProcessEnv = process.env): string {
  const applet = readAppletConfig();
  return String(
    env.MARINEDRIVE_FIREBASE_FIRESTORE_DATABASE_ID ||
    env.VITE_FIREBASE_FIRESTORE_DATABASE_ID ||
    env.FIRESTORE_DATABASE_ID ||
    applet?.firestoreDatabaseId ||
    ''
  ).trim();
}

/**
 * Idempotently initialize the default Firebase Admin app. Returns false (never
 * throws) when the SDK cannot initialize; callers then fall back to the local
 * file store.
 */
export function ensureFirebaseAdminApp(env: NodeJS.ProcessEnv = process.env): boolean {
  try {
    if (getApps().length > 0) return true;
    const options: { projectId: string; credential?: ReturnType<typeof applicationDefault> } = {
      projectId: resolveFirebaseAdminProjectId(env)
    };
    if (env.GOOGLE_APPLICATION_CREDENTIALS) options.credential = applicationDefault();
    initializeApp(options);
    return true;
  } catch {
    return false;
  }
}
