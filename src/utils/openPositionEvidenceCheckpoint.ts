// src/utils/openPositionEvidenceCheckpoint.ts
// Durable in-flight open-position evidence checkpoint (US/Alpaca-adapted port).
//
// Open-position MFE/MAE/identity evidence otherwise lives only in browser
// localStorage. This module builds a compact checkpoint (via the EXISTING Firestore
// durable store) and merges it back after refresh / crash / reconnect / restart /
// reopen, and can RECREATE an OPEN SHADOW position after a browser-storage wipe
// (LIVE is broker-recoverable, so its body is never carried).
//
// Rules:
//  - Recovery MERGES; it never duplicates evidence.
//  - A closed trade must never resurrect (entry-order closure guard).
//  - Pure logic only here (no I/O); the Firestore store + hook own persistence.

import type { ActivePosition } from '../types.js';

export const OPEN_POSITION_EVIDENCE_CHECKPOINT_VERSION = 'MD-OPEN-POS-EVIDENCE-V1';
export const CHECKPOINT_INTERVAL_MS = 60_000;
/** A checkpoint older than this at recovery means an unobserved interval occurred. */
export const CHECKPOINT_STALE_MS = 3 * 60_000;
/** Bound on full SHADOW positions carried for recovery (stays under Firestore 1 MiB). */
export const MAX_RECOVERABLE_SHADOW_POSITIONS = 25;

export interface OpenPositionEvidenceSnapshot {
  id: string;
  orderId?: string;
  signalId?: string;
  symbol: string;
  direction: 'BUY' | 'SELL';
  mode?: string;
  openedAtMs?: number;
  entryPrice: number;
  mfe?: number;
  mae?: number;
  mfePct?: number;
  maePct?: number;
  /** Full SHADOW position body, carried so an OPEN SHADOW trade can be RECREATED. */
  shadowPosition?: ActivePosition;
}

export interface OpenPositionEvidenceCheckpoint {
  version: string;
  frozenAtMs: number;
  positions: OpenPositionEvidenceSnapshot[];
}

const finite = (v: unknown): number | undefined => typeof v === 'number' && Number.isFinite(v) ? v : undefined;
const maxDefined = (a?: number, b?: number): number | undefined => {
  const av = finite(a); const bv = finite(b);
  if (av === undefined) return bv;
  if (bv === undefined) return av;
  return Math.max(av, bv);
};
const minDefined = (a?: number, b?: number): number | undefined => {
  const av = finite(a); const bv = finite(b);
  if (av === undefined) return bv;
  if (bv === undefined) return av;
  return Math.min(av, bv);
};

export function buildOpenPositionEvidenceCheckpoint(
  positions: ActivePosition[],
  nowMs: number = Date.now()
): OpenPositionEvidenceCheckpoint {
  const open = positions.filter((p) => p.status === 'OPEN');
  const recoverableShadowIds = new Set(
    open
      .filter((p) => p.mode === 'SHADOW')
      .sort((a, b) => (Number(b.openedAtMs) || 0) - (Number(a.openedAtMs) || 0))
      .slice(0, MAX_RECOVERABLE_SHADOW_POSITIONS)
      .map((p) => p.id)
  );
  return {
    version: OPEN_POSITION_EVIDENCE_CHECKPOINT_VERSION,
    frozenAtMs: nowMs,
    positions: open.map((p) => ({
      id: p.id,
      orderId: p.orderId,
      signalId: p.signalId,
      symbol: p.symbol,
      direction: p.direction,
      mode: p.mode,
      openedAtMs: p.openedAtMs,
      entryPrice: p.entryPrice,
      mfe: p.mfe,
      mae: p.mae,
      mfePct: p.mfePct,
      maePct: p.maePct,
      shadowPosition: recoverableShadowIds.has(p.id) ? p : undefined
    }))
  };
}

/** Merge a checkpointed snapshot back into a live position (no duplication). */
export function mergePositionEvidence(
  local: ActivePosition,
  cp: OpenPositionEvidenceSnapshot
): ActivePosition {
  return {
    ...local,
    mfe: maxDefined(local.mfe, cp.mfe),
    mae: minDefined(local.mae, cp.mae),
    mfePct: maxDefined(local.mfePct, cp.mfePct),
    maePct: minDefined(local.maePct, cp.maePct)
  };
}

/** Merge a whole checkpoint into restored positions (match by id; unknown untouched). */
export function mergeCheckpointIntoPositions(
  positions: ActivePosition[],
  checkpoint: OpenPositionEvidenceCheckpoint
): ActivePosition[] {
  const byId = new Map(checkpoint.positions.map((p) => [p.id, p]));
  return positions.map((p) => {
    const cp = byId.get(p.id);
    if (!cp || p.status !== 'OPEN') return p;
    return mergePositionEvidence(p, cp);
  });
}

/**
 * RECREATE OPEN SHADOW positions that exist ONLY in the durable checkpoint (e.g.
 * after a browser-storage wipe / origin change). LIVE is never recreated here.
 * A position whose entry order already has a canonical journal closure is SKIPPED
 * (a closed trade must never resurrect).
 */
export function restoreShadowPositionsFromCheckpoint(
  positions: ActivePosition[],
  checkpoint: OpenPositionEvidenceCheckpoint,
  closedEntryOrderIds: ReadonlySet<string>,
  nowMs?: number
): ActivePosition[] {
  // Staleness bound (CHECKPOINT_STALE_MS): a checkpoint older than the bound
  // means an unobserved interval occurred, so an entry may have closed with no
  // surviving closure record. Recovery must never resurrect a phantom trade —
  // refuse to restore from a stale checkpoint. Callers that pass `nowMs` opt in;
  // pure callers/tests without a clock keep the historical merge behavior.
  if (typeof nowMs === 'number' && Number.isFinite(nowMs)) {
    const frozen = Number(checkpoint?.frozenAtMs);
    if (!Number.isFinite(frozen) || nowMs - frozen > CHECKPOINT_STALE_MS) {
      return positions;
    }
  }
  const existingIds = new Set(positions.map((p) => p.id));
  const restored: ActivePosition[] = [];
  for (const cp of checkpoint.positions) {
    const sp = cp.shadowPosition;
    if (!sp || sp.mode !== 'SHADOW') continue;
    if (existingIds.has(sp.id)) continue;
    const entryOrderId = String(sp.orderId || '');
    if (entryOrderId && closedEntryOrderIds.has(entryOrderId)) continue;
    restored.push(mergePositionEvidence({ ...sp, status: 'OPEN', mode: 'SHADOW' }, cp));
  }
  return restored.length > 0 ? [...positions, ...restored] : positions;
}
