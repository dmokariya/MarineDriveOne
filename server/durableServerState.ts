// server/durableServerState.ts
// Durable server-state persistence for MarineDrive.
//
// Cloud Run replaces the instance filesystem on every revision, so state that
// only lives in `data/*.json` does not survive a redeploy. This module gives the
// server a permanent store:
//   - Firestore via the Firebase Admin SDK when the deployment provides
//     credentials (Cloud Run sets `K_SERVICE`; local GCP uses
//     `GOOGLE_APPLICATION_CREDENTIALS`).
//   - The existing atomic JSON file otherwise (local dev / tests).
//
// The backend is chosen once and never silently switched mid-run. Firestore is
// authoritative when selected: a missing document returns null (never a stale
// file). A transient read error degrades to the file mirror. Collections written
// here are browser-denied by the default-deny rule in firestore.rules.
// Set `MARINEDRIVE_DURABLE_STORE=file|firestore|auto` (default `auto`) to override.

import fs from 'node:fs';
import path from 'node:path';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { getMarineDriveDataDir } from './dataDir.js';
import { ensureFirebaseAdminApp, resolveFirebaseAdminDatabaseId } from './firebaseAdmin.js';

export type DurableBackend = 'firestore' | 'file';

export interface DurableDocRef {
  /** Firestore collection (server-only; browser-denied by rules). */
  collection: string;
  docId: string;
  /** JSON filename used by the local-file fallback. */
  fileName: string;
}

let cachedFirestore: Firestore | null | undefined;

export function isFirestoreUnavailableOrDenied(err: unknown): boolean {
  const code = (err as { code?: unknown })?.code;
  const msg = String((err as { message?: unknown })?.message || '');
  return (
    code === 5 || code === '5' || msg.includes('NOT_FOUND') ||
    code === 7 || code === '7' || msg.includes('PERMISSION_DENIED') || msg.includes('Missing or insufficient permissions') ||
    code === 14 || code === '14' || msg.includes('UNAVAILABLE') ||
    code === 16 || code === '16' || msg.includes('UNAUTHENTICATED')
  );
}

export function shouldUseFirestoreDurableStore(env: NodeJS.ProcessEnv = process.env): boolean {
  const pref = String(env.MARINEDRIVE_DURABLE_STORE || '').trim().toLowerCase();
  if (pref === 'file') return false;
  if (pref === 'firestore') return true;
  return Boolean(
    env.K_SERVICE ||
    env.FUNCTION_TARGET ||
    env.GAE_ENV ||
    env.GOOGLE_APPLICATION_CREDENTIALS ||
    env.FIREBASE_CONFIG ||
    env.GCLOUD_PROJECT
  );
}

/** Lazy, memoized Admin Firestore handle. Null when Firestore is not configured. */
export function getAdminFirestore(env: NodeJS.ProcessEnv = process.env): Firestore | null {
  if (cachedFirestore !== undefined) return cachedFirestore;
  if (!shouldUseFirestoreDurableStore(env) || !ensureFirebaseAdminApp(env)) {
    cachedFirestore = null;
    return null;
  }
  try {
    const dbId = resolveFirebaseAdminDatabaseId(env);
    cachedFirestore = dbId && dbId !== '(default)' ? getFirestore(dbId) : getFirestore();
    return cachedFirestore;
  } catch {
    cachedFirestore = null;
    return null;
  }
}

/** The backend that durable writes will actually use in this process. */
export function getDurableBackend(env: NodeJS.ProcessEnv = process.env): DurableBackend {
  return getAdminFirestore(env) ? 'firestore' : 'file';
}

export function resetDurableBackendCacheForTests(): void {
  cachedFirestore = undefined;
}

function filePathFor(fileName: string): string {
  return path.join(getMarineDriveDataDir(), fileName);
}

function readFileJson<T>(fileName: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(filePathFor(fileName), 'utf8')) as T;
  } catch {
    return null;
  }
}

function writeFileJson(fileName: string, value: unknown): boolean {
  try {
    const target = filePathFor(fileName);
    const tmp = `${target}.tmp`;
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify(value), 'utf8');
    fs.renameSync(tmp, target);
    return true;
  } catch {
    return false;
  }
}

/**
 * Load a durable document. Firestore is authoritative when selected: a missing
 * document returns null. A read error degrades to the file mirror.
 */
export async function loadDurableJson<T>(ref: DurableDocRef): Promise<T | null> {
  const db = getAdminFirestore();
  if (!db) return readFileJson<T>(ref.fileName);
  try {
    const snap = await db.collection(ref.collection).doc(ref.docId).get();
    if (!snap.exists) return null;
    const data = snap.data();
    return (data?.payload ?? null) as T | null;
  } catch {
    // Firestore is the configured authority: a read error must NOT fall back to
    // a possibly-stale local mirror (that could resurrect an old credential).
    // Fail closed — "unreachable" is not the same as "absent".
    return null;
  }
}

/** Save a durable document. Returns false (never throws) on failure. */
export async function saveDurableJson(ref: DurableDocRef, value: unknown): Promise<boolean> {
  const db = getAdminFirestore();
  if (!db) return writeFileJson(ref.fileName, value);
  try {
    await db.collection(ref.collection).doc(ref.docId).set(
      { payload: value, updatedAtMs: Date.now() },
      { merge: false }
    );
    writeFileJson(ref.fileName, value);
    return true;
  } catch {
    return writeFileJson(ref.fileName, value);
  }
}

/** Delete a durable document (and its local mirror). Never throws. */
export async function deleteDurableJson(ref: DurableDocRef): Promise<boolean> {
  try {
    const target = filePathFor(ref.fileName);
    if (fs.existsSync(target)) fs.rmSync(target, { force: true });
  } catch {
    /* best-effort */
  }
  const db = getAdminFirestore();
  if (!db) return true;
  try {
    await db.collection(ref.collection).doc(ref.docId).delete();
    return true;
  } catch {
    return false;
  }
}
