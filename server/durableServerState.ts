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

export function isFirestoreQuotaExhausted(err: unknown): boolean {
  const code = (err as { code?: unknown })?.code;
  const msg = String((err as { message?: unknown })?.message || '');
  return (
    code === 8 || code === '8' || code === 'resource-exhausted' ||
    msg.toLowerCase().includes('resource-exhausted') ||
    msg.toLowerCase().includes('quota limit exceeded') ||
    msg.toLowerCase().includes('quota exceeded') ||
    msg.toLowerCase().includes('free daily write units')
  );
}

let quotaCircuitBreakerUntilMs = 0;
const QUOTA_COOLDOWN_MS = 60 * 60_000;

export function isQuotaCircuitBreakerActive(nowMs = Date.now()): boolean {
  return nowMs < quotaCircuitBreakerUntilMs;
}

export function resetQuotaCircuitBreakerForTests(): void {
  quotaCircuitBreakerUntilMs = 0;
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

export function readFileJson<T>(fileName: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(filePathFor(fileName), 'utf8')) as T;
  } catch {
    return null;
  }
}

export function writeFileJson(fileName: string, value: unknown): boolean {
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

const lastFirestoreDocWriteMs = new Map<string, number>();

function resolveDefaultWriteIntervalMs(docId: string): number {
  if (docId === 'lite_book') return 5 * 60_000;
  if (docId === 'selection_ledger') return 10 * 60_000;
  if (docId === 'brain_state') return 10 * 60_000;
  return 0;
}

/**
 * Load a durable document. Firestore is authoritative when selected: a missing
 * document returns null. When the Firestore quota circuit breaker is tripped or
 * an exhausted error occurs, degraded read safely uses the local mirror.
 */
export async function loadDurableJson<T>(ref: DurableDocRef): Promise<T | null> {
  const db = getAdminFirestore();
  if (!db || isQuotaCircuitBreakerActive()) return readFileJson<T>(ref.fileName);
  try {
    const snap = await db.collection(ref.collection).doc(ref.docId).get();
    if (!snap.exists) return null;
    const data = snap.data();
    return (data?.payload ?? null) as T | null;
  } catch (err: unknown) {
    if (isFirestoreQuotaExhausted(err)) {
      quotaCircuitBreakerUntilMs = Date.now() + QUOTA_COOLDOWN_MS;
      console.warn(`[DurableServerState] Firestore read quota exhausted on ${ref.collection}/${ref.docId}. Circuit breaker active for 1h; falling back to local file mirror.`);
      return readFileJson<T>(ref.fileName);
    }
    // Firestore is the configured authority: a non-quota read error must NOT fall back to
    // a possibly-stale local mirror (that could resurrect an old credential).
    // Fail closed — "unreachable" is not the same as "absent".
    return null;
  }
}

/**
 * True when an incoming snapshot's monotonic field is OLDER than the stored one,
 * so writing it would clobber newer shared state. Pure; used by the monotonic
 * compare-and-set in `saveDurableJson`.
 */
export function isStaleSnapshot(existingFieldValue: unknown, incomingFieldValue: unknown): boolean {
  const existing = Number(existingFieldValue);
  const incoming = Number(incomingFieldValue);
  return Number.isFinite(existing) && Number.isFinite(incoming) && existing > incoming;
}

/** Save a durable document. Returns false (never throws) on failure. */
export async function saveDurableJson(
  ref: DurableDocRef,
  value: unknown,
  opts?: { forceFirestore?: boolean; minIntervalMs?: number; onlyIfNewerField?: string }
): Promise<boolean> {
  const db = getAdminFirestore();
  if (!db || isQuotaCircuitBreakerActive()) return writeFileJson(ref.fileName, value);

  const docKey = `${ref.collection}/${ref.docId}`;
  const now = Date.now();
  const minInterval = opts?.minIntervalMs ?? resolveDefaultWriteIntervalMs(ref.docId);
  const lastWrite = lastFirestoreDocWriteMs.get(docKey) ?? 0;

  if (!opts?.forceFirestore && minInterval > 0 && now - lastWrite < minInterval) {
    // Throttled: persist to local file mirror without burning Firestore quota
    return writeFileJson(ref.fileName, value);
  }

  // Monotonic guard: when a document carries a monotonic timestamp field, never
  // overwrite a NEWER shared snapshot with an older one (e.g. a stale multi-instance
  // follower erasing the lease leader's executor book). Done in a transaction so the
  // compare-and-set is atomic across instances.
  const newerField = opts?.onlyIfNewerField;
  if (newerField) {
    const incoming = Number((value as Record<string, unknown> | null)?.[newerField]);
    try {
      const applied = await db.runTransaction(async (tx) => {
        const docRef = db.collection(ref.collection).doc(ref.docId);
        const snap = await tx.get(docRef);
        const existing = snap.exists
          ? (snap.data()?.payload as Record<string, unknown> | undefined)?.[newerField]
          : undefined;
        if (isStaleSnapshot(existing, incoming)) {
          return false;
        }
        tx.set(docRef, { payload: value, updatedAtMs: now }, { merge: false });
        return true;
      });
      if (applied) {
        lastFirestoreDocWriteMs.set(docKey, now);
        writeFileJson(ref.fileName, value);
      }
      // A skipped stale write is not a failure: the newer snapshot is intact.
      return true;
    } catch (err: unknown) {
      if (isFirestoreQuotaExhausted(err)) {
        quotaCircuitBreakerUntilMs = Date.now() + QUOTA_COOLDOWN_MS;
        console.warn(`[DurableServerState] Firestore write quota exhausted on ${ref.collection}/${ref.docId}. Circuit breaker active for 1h; falling back to local file mirror.`);
      }
      return writeFileJson(ref.fileName, value);
    }
  }

  try {
    await db.collection(ref.collection).doc(ref.docId).set(
      { payload: value, updatedAtMs: now },
      { merge: false }
    );
    lastFirestoreDocWriteMs.set(docKey, now);
    writeFileJson(ref.fileName, value);
    return true;
  } catch (err: unknown) {
    if (isFirestoreQuotaExhausted(err)) {
      quotaCircuitBreakerUntilMs = Date.now() + QUOTA_COOLDOWN_MS;
      console.warn(`[DurableServerState] Firestore write quota exhausted on ${ref.collection}/${ref.docId}. Circuit breaker active for 1h; falling back to local file mirror.`);
    }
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
