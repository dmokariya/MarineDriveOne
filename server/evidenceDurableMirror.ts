// server/evidenceDurableMirror.ts
// Automatic, bounded, server-side backup of the SQLite evidence store to the
// durable backend (Firestore). The browser-pushed Firestore archive stops when no
// tab is open; this mirror keeps verified Shadow/LIVE outcomes durable across a
// Cloud Run restart from the server process itself, free-tier safe (one throttled
// document write, capped at the most recent 1000 outcomes).

import { saveDurableJson, loadDurableJson } from './durableServerState.js';
import {
  getOutcomesFromDb,
  countOutcomesFromDb,
  countForwardOutcomesFromDb,
  countArchivedOutcomesFromDb,
  hydrateOutcomesFromDurableList,
  EVIDENCE_MIRROR_LIMIT,
  type DbEmpiricalOutcome
} from './tradeEvidenceStore.js';

const REF = {
  collection: 'marinedrive_server_state',
  docId: 'trade_evidence_snapshot',
  fileName: 'trade_evidence_snapshot.json'
} as const;

const MIN_MIRROR_INTERVAL_MS = 10 * 60 * 1000; // 10 minutes (free-tier safe)
let lastMirrorMs = 0;

// ─── Learning/evidence sync health (SYNCED / N PENDING / ERROR) ────────────────
// Tracks whether newly recorded verified outcomes have been mirrored to the
// durable backend. Observability only; never gates execution.
export type LearningSyncStatus = 'SYNCED' | 'PENDING' | 'ERROR';
let lastMirroredCount = 0;
let lastMirrorAtMs = 0;
let lastMirrorError: string | null = null;
let lastMirrorAttemptedCount = 0;

export interface LearningSyncHealth {
  status: LearningSyncStatus;
  /** Newly recorded outcomes not yet included in a successful mirror. */
  pending: number;
  totalOutcomes: number;
  lastMirroredCount: number;
  lastMirrorAtMs: number;
  lastError: string | null;
  mirrorIntervalMs: number;
}

export function getLearningSyncHealth(): LearningSyncHealth {
  let total = 0;
  try { total = countOutcomesFromDb(); } catch { total = lastMirrorAttemptedCount; }
  const pending = Math.max(0, total - lastMirroredCount);
  const status: LearningSyncStatus = lastMirrorError ? 'ERROR' : pending > 0 ? 'PENDING' : 'SYNCED';
  return {
    status,
    pending,
    totalOutcomes: total,
    lastMirroredCount,
    lastMirrorAtMs,
    lastError: lastMirrorError,
    mirrorIntervalMs: MIN_MIRROR_INTERVAL_MS
  };
}

export function resetLearningSyncHealthForTests(): void {
  lastMirrorMs = 0;
  lastMirroredCount = 0;
  lastMirrorAtMs = 0;
  lastMirrorError = null;
  lastMirrorAttemptedCount = 0;
}

/**
 * Non-destructive mirror guard (E1 sequel): a snapshot must never be overwritten
 * with a store that has NO genuine forward (ALPACA_LIVE) evidence. Otherwise a
 * legacy-only or emptied local store can clobber a good durable snapshot.
 */
export function shouldMirrorEvidence(outcomes: Array<{ quoteSource?: string }>): boolean {
  return outcomes.some((o) => String(o.quoteSource ?? '').toUpperCase() === 'ALPACA_LIVE');
}

/**
 * Mirror the current evidence store to the durable backend. Fire-and-forget,
 * throttled, and capped so it never blocks execution or exceeds the free tier.
 */
export function mirrorEvidenceToDurable(): void {
  const now = Date.now();
  if (now - lastMirrorMs < MIN_MIRROR_INTERVAL_MS) return;
  lastMirrorMs = now;
  let outcomes: DbEmpiricalOutcome[] = [];
  try {
    outcomes = getOutcomesFromDb({ limit: EVIDENCE_MIRROR_LIMIT });
  } catch (err: any) {
    lastMirrorError = err?.message || String(err);
    console.warn('[EvidenceDurable] mirror read failed:', lastMirrorError);
    return;
  }
  lastMirrorAttemptedCount = outcomes.length;
  if (!shouldMirrorEvidence(outcomes)) {
    // Do NOT overwrite the durable snapshot with a forward-empty store.
    console.warn('[EvidenceDurable] mirror skipped: no genuine forward evidence in the local store (snapshot left intact).');
    return;
  }
  const snapshot = { mirroredAtMs: now, count: outcomes.length, outcomes };
  // The local file backend always succeeds; Firestore returns false on failure.
  void saveDurableJson(REF, snapshot)
    .then((ok) => {
      if (ok) {
        lastMirroredCount = outcomes.length;
        lastMirrorAtMs = Date.now();
        lastMirrorError = null;
      } else {
        lastMirrorError = 'durable mirror write failed';
      }
    })
    .catch((err: any) => {
      lastMirrorError = err?.message || String(err);
      console.warn('[EvidenceDurable] mirror failed:', lastMirrorError);
    });
}

/**
 * On a fresh instance (empty SQLite store), restore outcomes from the durable
 * backend so evidence/learning provenance survives a Cloud Run redeploy.
 */
export async function hydrateEvidenceFromDurableIfEmpty(): Promise<number> {
  try {
    // E1: hydrate when there is NO genuine forward evidence AND no reset history.
    // - Quarantined-legacy rows (quote_source != ALPACA_LIVE) must NOT block
    //   restoring genuine evidence (previously a single legacy row skipped hydration).
    // - If ANY archived row exists, a non-destructive reset has occurred, so do NOT
    //   re-hydrate (hydration uses INSERT OR REPLACE, which would un-archive it).
    if (countForwardOutcomesFromDb() > 0 || countArchivedOutcomesFromDb() > 0) return 0;
  } catch {
    return 0;
  }
  try {
    const snapshot = await loadDurableJson<{ outcomes?: DbEmpiricalOutcome[] }>(REF);
    if (!snapshot?.outcomes?.length) return 0;
    const res = hydrateOutcomesFromDurableList(snapshot.outcomes);
    return res.success ? res.inserted : 0;
  } catch (err: any) {
    console.warn('[EvidenceDurable] hydration failed:', err?.message || err);
    return 0;
  }
}
