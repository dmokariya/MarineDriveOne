// server/riskStoreDurable.ts
// Durable mirror for the server risk store (kill switch / daily loss / consecutive-loss).
// The in-memory + local-file risk store remains authoritative for fail-closed safety;
// this module mirrors it to the durable backend (Firestore) so a Cloud Run
// scale-to-zero / redeploy does not silently drop a kill switch or daily-loss state.

import { getAdminFirestore, saveDurableJson } from './durableServerState.js';

export const RISK_STATE_DURABLE_REF = {
  collection: 'marinedrive_server_state',
  docId: 'server_risk_state',
  fileName: 'server_risk_state.json'
} as const;

export type DurableRiskLoad =
  | { kind: 'present'; payload: unknown }
  | { kind: 'absent' }
  | { kind: 'unreachable' };

/** Fire-and-forget mirror. Never throws, never blocks the risk/execution path. */
export function mirrorRiskStateToDurable(payload: unknown): void {
  const db = getAdminFirestore();
  if (!db) return; // no durable backend — the local file is already authoritative
  void saveDurableJson(RISK_STATE_DURABLE_REF, payload)
    .then((ok) => {
      if (!ok) console.warn('[RiskStoreDurable] Durable mirror write failed; local file remains authoritative.');
    })
    .catch(() => {});
}

/**
 * Load the durable risk-state mirror, distinguishing "absent" (no prior state) from
 * "unreachable" (Firestore configured but not reachable) so the caller can fail
 * closed on the latter rather than silently starting a fresh kill-switch-disarmed state.
 */
export async function loadRiskStateFromDurable(): Promise<DurableRiskLoad> {
  const db = getAdminFirestore();
  if (!db) return { kind: 'absent' };
  try {
    const snap = await db.collection(RISK_STATE_DURABLE_REF.collection).doc(RISK_STATE_DURABLE_REF.docId).get();
    if (!snap.exists) return { kind: 'absent' };
    const data = snap.data();
    return data?.payload ? { kind: 'present', payload: data.payload } : { kind: 'absent' };
  } catch {
    return { kind: 'unreachable' };
  }
}
