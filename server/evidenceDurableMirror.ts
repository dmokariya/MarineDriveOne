// server/evidenceDurableMirror.ts
// Automatic, bounded, server-side backup of the SQLite evidence store to the
// durable backend (Firestore). The browser-pushed Firestore archive stops when no
// tab is open; this mirror keeps verified Shadow/LIVE outcomes durable across a
// Cloud Run restart from the server process itself, free-tier safe (one throttled
// document write, capped at the most recent 1000 outcomes).

import { getAdminFirestore, saveDurableJson, loadDurableJson } from './durableServerState.js';
import { getOutcomesFromDb, hydrateOutcomesFromDurableList, type DbEmpiricalOutcome } from './tradeEvidenceStore.js';

const REF = {
  collection: 'marinedrive_server_state',
  docId: 'trade_evidence_snapshot',
  fileName: 'trade_evidence_snapshot.json'
} as const;

const MIN_MIRROR_INTERVAL_MS = 10 * 60 * 1000; // 10 minutes (free-tier safe)
let lastMirrorMs = 0;

/**
 * Mirror the current evidence store to the durable backend. Fire-and-forget,
 * throttled, and capped so it never blocks execution or exceeds the free tier.
 */
export function mirrorEvidenceToDurable(): void {
  if (!getAdminFirestore()) return;
  const now = Date.now();
  if (now - lastMirrorMs < MIN_MIRROR_INTERVAL_MS) return;
  lastMirrorMs = now;
  try {
    const outcomes = getOutcomesFromDb({ limit: 1000 });
    const snapshot = { mirroredAtMs: now, count: outcomes.length, outcomes };
    void saveDurableJson(REF, snapshot).catch(() => {});
  } catch (err: any) {
    console.warn('[EvidenceDurable] mirror failed:', err?.message || err);
  }
}

/**
 * On a fresh instance (empty SQLite store), restore outcomes from the durable
 * backend so evidence/learning provenance survives a Cloud Run redeploy.
 */
export async function hydrateEvidenceFromDurableIfEmpty(): Promise<number> {
  try {
    if (getOutcomesFromDb({ limit: 1 }).length > 0) return 0;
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
