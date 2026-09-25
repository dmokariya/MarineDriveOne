/**
 * src/services/firestoreDurableStore.ts
 * 
 * High-performance, quota-efficient Firestore persistence layer.
 * 
 * Architectural Guarantees:
 * 1. Zero Lag on Ticks: Live market quotes, high-frequency evaluations, and tick-by-tick PnL remain 100% local in memory/localStorage.
 * 2. Event-Driven Discrete Writes: Completed trade outcomes, journal records, and counterfactuals write only on actual trade close events.
 * 3. Batched Snapshotting: Aggregate Bayesian calibration matrices flush at quiet intervals (30m) or on unload, consuming <1% of daily free tier quotas.
 * 4. Durable Hydration: On app boot / reload, reads previous historical records from Firestore to permanently survive browser cache wipes and container cold-starts.
 */

import { getTerminalAuthHeaders } from '../utils/authSession';
import {
  collection,
  deleteDoc,
  doc,
  documentId,
  getDoc,
  getDocs,
  getDocFromServer,
  limit,
  orderBy,
  query,
  runTransaction,
  setDoc,
  startAfter
} from 'firebase/firestore';
import { auth, db, ensureFirebaseAuth, getCurrentFirebaseUser, FirebaseAuthRequiredError } from './firebase';
import appletConfig from '../../firebase-applet-config.json';
import { onAuthStateChanged } from 'firebase/auth';
import { isOutboxOwnedBy } from '../utils/outboxOwnership';
import { EmpiricalTradeOutcome } from '../utils/probabilityCalibrator';
import { QuantTradeRecord } from '../utils/quantMemory';
import type { SwingPredictionRecord } from '../swingLab/types';
import type { OpenPositionEvidenceCheckpoint } from '../utils/openPositionEvidenceCheckpoint';
import { OPEN_POSITION_EVIDENCE_CHECKPOINT_VERSION } from '../utils/openPositionEvidenceCheckpoint';
import { OpportunityReplayObservation, CounterfactualExitObservation } from '../utils/opportunityReplay';
import { isTrustedLearningOutcome } from '../utils/shadowEvidence';
import { LEARNING_EPOCH_ID } from '../utils/learningEpoch';
import { isSessionAuthenticated } from '../utils/authSession';
import { reportRegressionError } from '../utils/regressionLogger';
import { MAX_OUTBOX_ITEMS, MAX_HYDRATE_PER_COLLECTION, MAX_HYDRATE_GLOBAL, applyOutboxTrim } from '../utils/durableBounds';

// Firestore connection credentials and database identity from firebase-applet-config.json
export const firestoreAppletCredentials = {
  projectId: appletConfig.projectId,
  appId: appletConfig.appId,
  apiKey: appletConfig.apiKey,
  authDomain: appletConfig.authDomain,
  firestoreDatabaseId: appletConfig.firestoreDatabaseId || '(default)',
  storageBucket: appletConfig.storageBucket,
  messagingSenderId: appletConfig.messagingSenderId
};

export const activeFirestoreDatabaseId = appletConfig.firestoreDatabaseId || '(default)';
export const activeFirestoreProjectId = appletConfig.projectId;
export const activeFirestoreProjectDisplayName = 'MarineDrive Terminal';

// Firestore / Durable Store Collection Names
const COLL_EMPIRICAL_OUTCOMES = 'empirical_trade_outcomes';
const COLL_QUANT_JOURNAL = 'quant_trade_journal';
const COLL_OPPORTUNITY_REPLAYS = 'opportunity_replays';
const COLL_COUNTERFACTUALS = 'counterfactual_excursions';
const COLL_ORDER_LIFECYCLE_EVENTS = 'order_lifecycle_events';
const COLL_BAYESIAN_SNAPSHOT = 'bayesian_prior_snapshots';
const COLL_CUMULATIVE_SUMMARY = 'system_cumulative_metrics';
// SWING LAB (research-only) — its OWN collection, isolated from trading evidence.
const COLL_SWING_PREDICTIONS = 'swing_predictions';
// Open-position evidence checkpoint (durable in-flight evidence; single doc).
const COLL_OPEN_POSITION_EVIDENCE = 'open_position_evidence';

// Persistence Health State & Retry Outbox
interface OutboxItem {
  ownerUid?: string | null;
  id: string;
  collectionName: string;
  data: any;
  retryCount: number;
  addedAt: number;
}

const OUTBOX_KEY = 'marinedrive_durable_write_outbox_v1';
// Bound the retry outbox so memory footprint and localStorage payload stay bounded
// during offline bursts and initial sync. When exceeded, the most recent documents
// win and the oldest pending retries are evicted (their payload is retained on disk).
const writeOutbox: OutboxItem[] = (() => {
  try { return JSON.parse(localStorage.getItem(OUTBOX_KEY) || '[]'); } catch { return []; }
})();
function persistOutbox() {
  try { localStorage.setItem(OUTBOX_KEY, JSON.stringify(writeOutbox)); } catch {}
}
function trimOutbox() {
  const trimmed = applyOutboxTrim(writeOutbox, MAX_OUTBOX_ITEMS);
  if (trimmed.length === writeOutbox.length) return;
  writeOutbox.length = 0;
  writeOutbox.push(...trimmed);
  persistOutbox();
}
async function userCollectionPath(collectionName: string, targetUid?: string) {
  const user = targetUid ? { uid: targetUid } : await ensureFirebaseAuth();
  return collection(db, 'users', user.uid, collectionName);
}

/**
 * Validates direct server connectivity to the provisioned Firestore database
 * using credentials from firebase-applet-config.json.
 */
export async function testFirestoreConnection(): Promise<{ connected: boolean; databaseId: string; error?: string }> {
  try {
    const user = await ensureFirebaseAuth();
    const probeRef = doc(db, 'users', user.uid, 'durability_diagnostics', 'connection-probe');
    try {
      await getDocFromServer(probeRef);
    } catch (probeErr: any) {
      if (probeErr?.message?.includes('the client is offline') || probeErr?.code === 'unavailable') {
        throw probeErr;
      }
    }
    return { connected: true, databaseId: activeFirestoreDatabaseId };
  } catch (err: any) {
    const errMsg = err?.message || String(err);
    if (errMsg.includes('the client is offline')) {
      console.error('[Firestore Connection] Client is offline. Please check your Firebase configuration.');
    }
    return { connected: false, databaseId: activeFirestoreDatabaseId, error: errMsg };
  }
}

let lastSyncSuccessMs = Date.now();
let lastSyncError: string | null = null;
let isFlushingOutbox = false;
let isSyncing = false;
let retryTimer: ReturnType<typeof setTimeout> | null = null;

export interface PersistenceHealth {
  status: 'HEALTHY' | 'SYNCING' | 'DEGRADED';
  pendingWritesCount: number;
  lastSuccessfulSyncMs: number;
  lastError: string | null;
  databaseId?: string;
  projectId?: string;
  projectDisplayName?: string;
  multiUserActive?: boolean;
}

export function getPersistenceHealth(): PersistenceHealth {
  return {
    status: writeOutbox.length > 0 ? (lastSyncError ? 'DEGRADED' : 'SYNCING') : 'HEALTHY',
    pendingWritesCount: writeOutbox.length,
    lastSuccessfulSyncMs: lastSyncSuccessMs,
    lastError: lastSyncError,
    databaseId: activeFirestoreDatabaseId,
    projectId: activeFirestoreProjectId,
    projectDisplayName: activeFirestoreProjectDisplayName,
    multiUserActive: true
  };
}

/**
 * Helper to log quota/offline errors to local server logbook
 */
function logQuotaErrorToServer(
  service: 'FIRESTORE_WRITE' | 'FIRESTORE_READ' | 'CONTAINER_RUNTIME' | 'KITE_RATE_LIMIT' | 'OFFLINE_FALLBACK' | 'OUTBOX_RETRY_DROP' | 'NETWORK_OFFLINE',
  actionAttempted: string,
  errorType: 'QUOTA_EXCEEDED' | 'RESOURCE_EXHAUSTED' | 'RATE_LIMITED' | 'REJECTED' | 'OFFLINE_STORED' | 'CONNECTION_TIMEOUT',
  errorMessage: string,
  recoveryAction: string,
  details?: Record<string, any>
) {
  try {
    fetch('/api/data-files/record-free-tier-quota-error', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getTerminalAuthHeaders() },
      body: JSON.stringify({
        timestamp: new Date().toLocaleTimeString(),
        service,
        actionAttempted,
        errorType,
        errorMessage,
        recoveryAction,
        bufferedLocally: true,
        impactLevel: errorType === 'RESOURCE_EXHAUSTED' || errorType === 'QUOTA_EXCEEDED' ? 'HIGH' : 'MEDIUM',
        details
      })
    }).then((res) => {
      if (!res.ok) {
        console.warn(`[DurableStore] Failed to record quota error (${res.status} ${res.statusText})`);
      }
    }).catch(() => {
      // ignore network fetch failures in offline mode
    });
  } catch {
    // safe fallback
  }
}

/**
 * Persists a document via the terminal-authenticated server proxy
 */

/**
 * GGMD-015: recursively normalize a value before a Firestore write. Firestore
 * rejects `undefined` values; convert them to `null` and omit undefined object
 * keys while preserving meaningful zero/false/empty-string values.
 */
export function sanitizeForFirestore(value: unknown): unknown {
  if (value === undefined) return null;
  if (Array.isArray(value)) return value.map(sanitizeForFirestore);
  if (value !== null && typeof value === 'object' && !(value instanceof Date)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === undefined) continue;
      out[k] = sanitizeForFirestore(v);
    }
    return out;
  }
  return value;
}

const CLIENT_QUOTA_STORAGE_KEY = 'marinedrive_client_quota_exhausted_until';
const CLIENT_QUOTA_COOLDOWN_MS = 60 * 60_000; // 1 hour cooldown when daily limit hit

function getPersistedQuotaUntil(): number {
  if (typeof localStorage === 'undefined') return 0;
  try {
    const val = localStorage.getItem(CLIENT_QUOTA_STORAGE_KEY);
    return val ? parseInt(val, 10) : 0;
  } catch {
    return 0;
  }
}

function setPersistedQuotaUntil(untilMs: number) {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(CLIENT_QUOTA_STORAGE_KEY, String(untilMs));
  } catch {}
}

let clientQuotaExhaustedUntilMs = getPersistedQuotaUntil();

export function isClientQuotaTripped(nowMs = Date.now()): boolean {
  const until = Math.max(clientQuotaExhaustedUntilMs, getPersistedQuotaUntil());
  return nowMs < until;
}

export function tripClientQuotaCircuitBreaker(cooldownMs = CLIENT_QUOTA_COOLDOWN_MS) {
  const until = Date.now() + cooldownMs;
  clientQuotaExhaustedUntilMs = until;
  setPersistedQuotaUntil(until);
  if (typeof window !== 'undefined') {
    import('./firebase').then(({ db }) => {
      import('firebase/firestore').then(({ disableNetwork }) => {
        disableNetwork(db).catch(() => {});
      });
    }).catch(() => {});
  }
}

if (typeof window !== 'undefined' && isClientQuotaTripped()) {
  import('./firebase').then(({ db }) => {
    import('firebase/firestore').then(({ disableNetwork }) => {
      disableNetwork(db).catch(() => {});
    });
  }).catch(() => {});
}

export function isQuotaError(err: any): boolean {
  const code = String(err?.code || '');
  const msg = String(err?.message || '');
  return (
    code === 'resource-exhausted' ||
    code.includes('resource-exhausted') ||
    msg.toLowerCase().includes('resource-exhausted') ||
    msg.toLowerCase().includes('quota limit exceeded') ||
    msg.toLowerCase().includes('quota exceeded') ||
    msg.toLowerCase().includes('free daily write units')
  );
}

async function enqueueAndFlushDoc(collectionName: string, docId: string, data: any): Promise<void> {
  let ownerUid = getCurrentFirebaseUser()?.uid || null;

  if (isClientQuotaTripped()) {
    lastSyncError = 'Firestore write quota exceeded; queued in browser outbox until quota resets.';
    const existingIndex = writeOutbox.findIndex(
      item => item.id === docId && item.collectionName === collectionName && item.ownerUid === ownerUid
    );
    if (existingIndex >= 0) {
      writeOutbox[existingIndex] = { ...writeOutbox[existingIndex], data };
    } else {
      writeOutbox.push({
        ownerUid,
        id: docId,
        collectionName,
        data,
        retryCount: 0,
        addedAt: Date.now()
      });
    }
    trimOutbox();
    persistOutbox();
    scheduleOutboxFlush(Math.max(60_000, clientQuotaExhaustedUntilMs - Date.now()));
    return;
  }

  try {
    const user = await ensureFirebaseAuth();
    ownerUid = ownerUid || user.uid;
    if (user.uid !== ownerUid) throw new Error('Account changed before durable write');
    const coll = collection(db, 'users', ownerUid, collectionName);
    await setDoc(doc(coll, docId), sanitizeForFirestore(data) as any, { merge: true });
    lastSyncSuccessMs = Date.now(); lastSyncError = null; return;
  } catch (err: any) {
    const errMsg = err?.message || String(err);
    // No verified Google operator: PRIVATE cloud data must not be buffered for an
    // unauthorized/anonymous writer. Fail closed (local-only state is unaffected).
    if (err instanceof FirebaseAuthRequiredError || err?.code === 'auth/required') {
      lastSyncError = 'Sign in with Google to persist private cloud data.';
      return;
    }
    console.warn(`[Durable Store] Direct write failed for ${collectionName}/${docId}. Enqueuing for retry. Error:`, errMsg);
    lastSyncError = errMsg;
    
    if (isQuotaError(err)) {
      tripClientQuotaCircuitBreaker(CLIENT_QUOTA_COOLDOWN_MS);
      console.warn('[Durable Store] Firestore write quota exhausted. Pausing direct sync for 1h; records safely buffered locally in outbox.');
    }

    logQuotaErrorToServer(
      'FIRESTORE_WRITE',
      `Write to ${collectionName}/${docId}`,
      'OFFLINE_STORED',
      errMsg,
      'Captured in local browser outbox with automatic exponential backoff retry',
      { collectionName, docId }
    );

    const existingIndex = writeOutbox.findIndex(
      item => item.id === docId && item.collectionName === collectionName && item.ownerUid === ownerUid
    );
    if (existingIndex >= 0) {
      // Keep retry history, but replace stale payload with the newest document state.
      writeOutbox[existingIndex] = {
        ...writeOutbox[existingIndex],
        data
      };
    } else {
      writeOutbox.push({
        ownerUid,
        id: docId,
        collectionName,
        data,
        retryCount: 0,
        addedAt: Date.now()
      });
    }
    trimOutbox();
    persistOutbox();
    if (isQuotaError(err)) {
      scheduleOutboxFlush(CLIENT_QUOTA_COOLDOWN_MS);
    } else {
      scheduleOutboxFlush();
    }
  }
}

/**
 * Flushes pending items in the retry outbox with exponential backoff
 */
async function flushOutboxQueue(): Promise<void> {
  if (isFlushingOutbox || writeOutbox.length === 0) return;
  if (isClientQuotaTripped()) {
    scheduleOutboxFlush(Math.max(60_000, clientQuotaExhaustedUntilMs - Date.now()));
    return;
  }
  isFlushingOutbox = true;

  try {
    while (writeOutbox.length > 0) {
      if (isClientQuotaTripped()) {
        scheduleOutboxFlush(Math.max(60_000, clientQuotaExhaustedUntilMs - Date.now()));
        break;
      }
      const user = await ensureFirebaseAuth();
      const item = writeOutbox.find(candidate => isOutboxOwnedBy(candidate, user.uid));
      if (!item) {
        lastSyncError = 'Pending records belong to another account or have no recorded owner; retained locally for reconciliation.';
        break;
      }
      try {
        const coll = collection(db, 'users', user.uid, item.collectionName);
        await setDoc(doc(coll, item.id), sanitizeForFirestore(item.data) as any, { merge: true });
        const index = writeOutbox.indexOf(item);
        if (index >= 0) writeOutbox.splice(index, 1);
        persistOutbox();
        lastSyncSuccessMs = Date.now(); lastSyncError = null;
      } catch (err: any) {
        item.retryCount += 1;
        const errMsg = err?.message || 'Retry failed';
        lastSyncError = errMsg;
        persistOutbox();
        if (isQuotaError(err)) {
          tripClientQuotaCircuitBreaker(CLIENT_QUOTA_COOLDOWN_MS);
          console.warn('[Durable Store Outbox] Firestore quota exhausted; backing off retry for 1h.');
          scheduleOutboxFlush(CLIENT_QUOTA_COOLDOWN_MS);
        } else {
          scheduleOutboxFlush(Math.min(5 * 60_000, 3_000 * (2 ** Math.min(item.retryCount, 7))));
        }
        break;
      }
    }
  } finally {
    isFlushingOutbox = false;
  }
}

function scheduleOutboxFlush(delayMs = 3000) {
  if (retryTimer || isClientQuotaTripped()) return;
  retryTimer = setTimeout(() => {
    retryTimer = null;
    flushOutboxQueue().catch(err => console.warn('[Durable Store Outbox] Flush warning:', err));
  }, delayMs);
}

if (typeof window !== 'undefined') {
  onAuthStateChanged(auth, user => {
    if (!user) return;
    if (!isClientQuotaTripped()) {
      scheduleOutboxFlush(0);
      if (!user.isAnonymous) void verifyFirestoreContinuity();
    }
  });
  window.addEventListener('online', () => {
    if (!isClientQuotaTripped()) scheduleOutboxFlush(0);
  });
  if (writeOutbox.length > 0 && !isClientQuotaTripped()) scheduleOutboxFlush();
}

async function hydrateCollection<T>(collectionName: string, pageSize = 500): Promise<T[]> {
  const coll = await userCollectionPath(collectionName);
  const items: T[] = [];
  let cursor: any = null;
  let perCollection = 0;
  do {
    const remaining = Math.min(pageSize, MAX_HYDRATE_PER_COLLECTION - perCollection);
    if (remaining <= 0 || items.length >= MAX_HYDRATE_GLOBAL) break;
    const q = cursor
      ? query(coll, orderBy(documentId()), startAfter(cursor), limit(remaining))
      : query(coll, orderBy(documentId()), limit(remaining));
    const snap = await getDocs(q);
    snap.forEach(snapshot => items.push(snapshot.data() as T));
    perCollection += snap.docs.length;
    cursor = snap.docs.length === remaining ? snap.docs[snap.docs.length - 1] : null;
  } while (cursor && items.length < MAX_HYDRATE_GLOBAL && perCollection < MAX_HYDRATE_PER_COLLECTION);
  lastSyncSuccessMs = Date.now();
  return items.sort((a: any, b: any) =>
    Number(b.timestampMs || b.closedAtMs || 0) - Number(a.timestampMs || a.closedAtMs || 0)
  );
}

export async function verifyFirestoreDurabilityOnce(): Promise<boolean> {
  if (isClientQuotaTripped()) return false;
  try {
    const user = await ensureFirebaseAuth();
    const selfTestKey = `marinedrive_firestore_self_test_v1_${user.uid}`;
    if (typeof sessionStorage !== 'undefined' && sessionStorage.getItem(selfTestKey) === 'PASSED') return true;
    const testRef = doc(db, 'users', user.uid, 'durability_diagnostics', 'client-self-test');
    const nonce = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    await setDoc(testRef, { nonce, testedAtMs: Date.now() });
    const readback = await getDoc(testRef);
    const passed = readback.exists() && readback.data()?.nonce === nonce;
    await deleteDoc(testRef);
    if (!passed) throw new Error('Firestore write/read verification mismatch');
    if (typeof sessionStorage !== 'undefined') sessionStorage.setItem(selfTestKey, 'PASSED');
    lastSyncSuccessMs = Date.now(); lastSyncError = null;
    return true;
  } catch (error: any) {
    lastSyncError = error?.message || String(error);
    if (isQuotaError(error)) {
      tripClientQuotaCircuitBreaker(CLIENT_QUOTA_COOLDOWN_MS);
    }
    console.warn('[Durable Store] Firestore deployment self-test did not pass:', lastSyncError);
    return false;
  }
}

export interface FirestoreContinuityResult {
  status: 'BASELINE_CREATED' | 'PREVIOUS_SESSION_VERIFIED' | 'FAILED';
  previousCheckpointAtMs?: number;
  error?: string;
}

/**
 * Leaves one tiny user-scoped checkpoint behind so a later browser/deployment
 * session can prove that Firestore retained state across restarts.
 */
export async function verifyFirestoreContinuity(): Promise<FirestoreContinuityResult> {
  if (isClientQuotaTripped()) {
    return { status: 'FAILED', error: 'Firestore write quota exhausted' };
  }
  try {
    const user = await ensureFirebaseAuth();
    const sessionKey = 'marinedrive_firestore_continuity_session_id';
    let sessionId = sessionStorage.getItem(sessionKey);
    if (!sessionId) {
      sessionId = `SESSION_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      sessionStorage.setItem(sessionKey, sessionId);
    }

    const checkpointRef = doc(db, 'users', user.uid, 'durability_diagnostics', 'continuity-checkpoint');
    const prior = await getDoc(checkpointRef);
    const priorData = prior.exists() ? prior.data() : null;
    const previousSessionVerified = !!(
      priorData?.sessionId &&
      priorData.sessionId !== sessionId &&
      Number(priorData.checkedAtMs) > 0
    );

    await setDoc(checkpointRef, {
      sessionId,
      checkedAtMs: Date.now(),
      appVersion: 'marinedrive-two'
    });

    lastSyncSuccessMs = Date.now();
    lastSyncError = null;
    return previousSessionVerified
      ? { status: 'PREVIOUS_SESSION_VERIFIED', previousCheckpointAtMs: Number(priorData?.checkedAtMs) }
      : { status: 'BASELINE_CREATED' };
  } catch (error: any) {
    const message = error?.message || String(error);
    lastSyncError = message;
    if (isQuotaError(error)) {
      tripClientQuotaCircuitBreaker(CLIENT_QUOTA_COOLDOWN_MS);
    }
    return { status: 'FAILED', error: message };
  }
}

/**
 * Hydrates all empirical trade outcomes with pagination support
 */
export async function hydrateEmpiricalOutcomesFromFirestore(): Promise<EmpiricalTradeOutcome[]> {
  try {
    return await hydrateCollection<EmpiricalTradeOutcome>(COLL_EMPIRICAL_OUTCOMES);
  } catch (err: any) {
    console.warn('[Durable Store] Note: Could not hydrate empirical outcomes (will use local fallback):', err?.message || err);
    return [];
  }
}

/**
 * SWING LAB (research-only) — persists/reads back one immutable swing prediction
 * record (prediction + appended observations/outcomes) in its OWN collection.
 * Fire-and-forget; never throws into the caller. Isolated from trading evidence.
 */
export async function saveSwingPredictionRecordToFirestore(record: SwingPredictionRecord): Promise<void> {
  await enqueueAndFlushDoc(COLL_SWING_PREDICTIONS, record.id, record);
}

export async function hydrateSwingPredictionsFromFirestore(): Promise<SwingPredictionRecord[]> {
  try {
    return await hydrateCollection<SwingPredictionRecord>(COLL_SWING_PREDICTIONS);
  } catch (err: any) {
    console.warn('[Durable Store] Note: Could not hydrate swing predictions:', err?.message || err);
    return [];
  }
}

/**
 * Open-position evidence checkpoint (durable in-flight evidence). Single-document
 * snapshot keyed under the current user; versioned so an incompatible shape is
 * ignored at recovery. Fire-and-forget on save; load never throws.
 */
export async function saveOpenPositionEvidenceCheckpoint(checkpoint: OpenPositionEvidenceCheckpoint): Promise<void> {
  await enqueueAndFlushDoc(COLL_OPEN_POSITION_EVIDENCE, 'checkpoint', checkpoint);
}

export async function loadOpenPositionEvidenceCheckpoint(): Promise<OpenPositionEvidenceCheckpoint | null> {
  try {
    const user = await ensureFirebaseAuth();
    const ref = doc(db, 'users', user.uid, COLL_OPEN_POSITION_EVIDENCE, 'checkpoint');
    const snap = await getDoc(ref);
    if (!snap.exists()) return null;
    const data = snap.data() as OpenPositionEvidenceCheckpoint;
    if (!data || data.version !== OPEN_POSITION_EVIDENCE_CHECKPOINT_VERSION) return null;
    return data;
  } catch (err: any) {
    console.warn('[Durable Store] Note: Could not load open-position evidence checkpoint:', err?.message || err);
    return null;
  }
}

/**
 * Persists an empirical trade outcome with outbox protection
 */
export async function saveEmpiricalOutcomeToFirestore(outcome: EmpiricalTradeOutcome): Promise<void> {
  await enqueueAndFlushDoc(COLL_EMPIRICAL_OUTCOMES, outcome.id, outcome);
  if (isTrustedLearningOutcome(outcome)) {
    updateCumulativeSummary(outcome).catch(err => console.warn('[Durable Summary] Warning:', err));
  }
}

/**
 * Updates pre-aggregated summary so lifetime metrics never get lost on query truncation
 */
async function updateCumulativeSummary(outcome: EmpiricalTradeOutcome): Promise<void> {
  if (isClientQuotaTripped()) return;
  try {
    const user = await ensureFirebaseAuth();
    const summaryRef = doc(db, 'users', user.uid, COLL_CUMULATIVE_SUMMARY, 'lifetime');
    const markerRef = doc(db, 'users', user.uid, 'processed_outcomes', outcome.id);
    await runTransaction(db, async tx => {
      if ((await tx.get(markerRef)).exists()) return;
      const snap = await tx.get(summaryRef); const prev: any = snap.exists() ? snap.data() : {};
      const base = prev.learningEpochId === LEARNING_EPOCH_ID ? prev : {};
      tx.set(summaryRef, {
        totalTrades: (base.totalTrades || 0) + 1,
        totalNetPnL: +((base.totalNetPnL || 0) + outcome.netPnlUSD).toFixed(2),
        winningTrades: (base.winningTrades || 0) + (outcome.result === 'WIN' ? 1 : 0),
        losingTrades: (base.losingTrades || 0) + (outcome.result === 'LOSS' ? 1 : 0),
        learningEpochId: LEARNING_EPOCH_ID,
        updatedAt: new Date().toISOString()
      }, { merge: true });
      tx.set(markerRef, { outcomeId: outcome.id, processedAtMs: Date.now() });
    });
  } catch (e: any) {
    if (isQuotaError(e)) {
      tripClientQuotaCircuitBreaker(CLIENT_QUOTA_COOLDOWN_MS);
    }
    console.warn('[Durable Store] Could not update lifetime summary document:', e?.message || e);
  }
}

/**
 * Hydrates closed trade journal records
 */
export async function hydrateTradeJournalFromFirestore(): Promise<QuantTradeRecord[]> {
  try {
    return await hydrateCollection<QuantTradeRecord>(COLL_QUANT_JOURNAL);
  } catch (err: any) {
    console.warn('[Durable Store] Note: Could not hydrate trade journal:', err?.message || err);
    return [];
  }
}

/**
 * Persists a completed trade journal record
 */
export async function saveTradeJournalRecordToFirestore(record: QuantTradeRecord): Promise<void> {
  await enqueueAndFlushDoc(COLL_QUANT_JOURNAL, record.id, record);
}

/**
 * Hydrates opportunity replay observations
 */
export async function hydrateOpportunityReplaysFromFirestore(): Promise<OpportunityReplayObservation[]> {
  try {
    return await hydrateCollection<OpportunityReplayObservation>(COLL_OPPORTUNITY_REPLAYS);
  } catch (err: any) {
    console.warn('[Durable Store] Note: Could not hydrate opportunity replays:', err?.message || err);
    return [];
  }
}

/**
 * Persists an opportunity replay observation
 */
export async function saveOpportunityReplayToFirestore(obs: OpportunityReplayObservation): Promise<void> {
  await enqueueAndFlushDoc(COLL_OPPORTUNITY_REPLAYS, obs.id, obs);
}

/**
 * Hydrates counterfactual exit observations
 */
export async function hydrateCounterfactualsFromFirestore(): Promise<CounterfactualExitObservation[]> {
  try {
    return await hydrateCollection<CounterfactualExitObservation>(COLL_COUNTERFACTUALS);
  } catch (err: any) {
    console.warn('[Durable Store] Note: Could not hydrate counterfactuals:', err?.message || err);
    return [];
  }
}

/**
 * Persists a counterfactual exit observation
 */
export async function saveCounterfactualToFirestore(obs: CounterfactualExitObservation): Promise<void> {
  await enqueueAndFlushDoc(COLL_COUNTERFACTUALS, obs.id, obs);
}

/**
 * Persists one meaningful order-lifecycle event (submitted/filled/cancelled/
 * rejected/exited/…). Fire-and-forget and non-blocking; recording never affects
 * the trading path.
 */
export async function saveOrderLifecycleEventToFirestore(event: { id: string; orderId: string; eventType: string }): Promise<void> {
  await enqueueAndFlushDoc(COLL_ORDER_LIFECYCLE_EVENTS, event.id, event);
}

/**
 * Periodic / Shutdown Snapshot Flusher:
 * Batches and saves current learning priors and matrices into 1 consolidated document.
 */
export async function saveBayesianPriorSnapshotToFirestore(snapshotData: {
  timestampMs: number;
  dateStr: string;
  strategyMatrices: Record<string, any>;
  sampleSize: number;
}): Promise<void> {
  await enqueueAndFlushDoc(COLL_BAYESIAN_SNAPSHOT, 'latest_prior_matrix', snapshotData);
}

/**
 * Full master sync and hydration at boot
 */
export async function performInitialFirestoreHydration(callbacks: {
  onOutcomesHydrated: (outcomes: EmpiricalTradeOutcome[]) => void;
  onJournalHydrated: (journal: QuantTradeRecord[]) => void;
  onReplaysHydrated: (replays: OpportunityReplayObservation[]) => void;
  onCounterfactualsHydrated: (counterfactuals: CounterfactualExitObservation[]) => void;
  onHealthChecked?: (passed: boolean, error: string | null) => void;
  onContinuityChecked?: (result: FirestoreContinuityResult) => void;
}) {
  if (isSyncing) return;
  isSyncing = true;

  try {
    const durabilityVerified = await verifyFirestoreDurabilityOnce();
    callbacks.onHealthChecked?.(durabilityVerified, lastSyncError);
    if (!durabilityVerified) {
      await reportRegressionError({
        source: 'API',
        severity: 'ERROR',
        message: 'Firestore durability self-test failed',
        context: lastSyncError || 'Firestore write/read/delete verification failed.'
      });
      return;
    }
    const continuity = await verifyFirestoreContinuity();
    callbacks.onContinuityChecked?.(continuity);
    if (continuity.status === 'FAILED') {
      await reportRegressionError({
        source: 'API',
        severity: 'ERROR',
        message: 'Firestore cross-session continuity check failed',
        context: continuity.error
      });
      return;
    }
    const [outcomes, journal, replays, counterfactuals] = await Promise.all([
      hydrateEmpiricalOutcomesFromFirestore(),
      hydrateTradeJournalFromFirestore(),
      hydrateOpportunityReplaysFromFirestore(),
      hydrateCounterfactualsFromFirestore()
    ]);

    if (outcomes.length > 0) {
      callbacks.onOutcomesHydrated(outcomes);
      // Sync durable outcomes to backend SQLite store
      if (isSessionAuthenticated()) fetch('/api/trade-evidence/hydrate-from-firestore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getTerminalAuthHeaders() },
        body: JSON.stringify({ outcomes })
      }).then((res) => {
        if (!res.ok) {
          console.warn(`[Durable Store] SQLite outcome bridge sync returned HTTP ${res.status} ${res.statusText}`);
        }
      }).catch((e) => console.warn('[Durable Store] SQLite outcome bridge sync error:', e?.message));
    }
    if (journal.length > 0) callbacks.onJournalHydrated(journal);
    if (replays.length > 0) callbacks.onReplaysHydrated(replays);
    if (counterfactuals.length > 0) callbacks.onCounterfactualsHydrated(counterfactuals);
    lastSyncSuccessMs = Date.now();
  } catch (err) {
    console.warn('[Durable Store] Master hydration completed with fallback:', err);
  } finally {
    isSyncing = false;
  }
}
