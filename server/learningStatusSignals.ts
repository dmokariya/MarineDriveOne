// server/learningStatusSignals.ts
// Closure section 3: the CHEAP, BOUNDED status source behind the LEARNING and
// BRAIN operator badges.
//
// WHY THIS EXISTS
//   The only existing learning endpoint, GET /api/evidence/learning-pipeline,
//   runs the full research report. Polling it for a status badge would burn CPU
//   and memory every few seconds and fight its own 5-minute throttle. A badge
//   needs a status, not a report.
//
// WHAT THIS IS (and is not)
//   This module composes FOUR already-cached, O(1) reads and nothing else:
//     1. the learning scheduler's in-memory last-run state
//     2. the evidence durable-mirror health (SYNCED / N PENDING / ERROR)
//     3. a bounded SQLite COUNT(*) of stored outcomes
//     4. the Brain's cached health record
//   It never runs a pipeline, never builds a report, never calibrates, and never
//   touches trading. It cannot be a lever on execution: the badge is
//   observability only and every value here is read AFTER the fact.
//
// COST BOUND
//   No query scans a table, no report is materialized, and no in-memory collection
//   is created. The only I/O is one indexed COUNT(*), so the endpoint is safe to
//   poll on the same cadence as the other operator status reads.

import { getLearningSchedulerStatus } from './learningScheduler.js';
import { getLearningSyncHealth, type LearningSyncStatus } from './evidenceDurableMirror.js';
import { getCachedBrainHealth } from './marineDriveBrainStore.js';
import { countOutcomesFromDb } from './tradeEvidenceStore.js';

export type LearningSignalState = 'HEALTHY' | 'DEGRADED' | 'IDLE' | 'UNKNOWN';
export type BrainSignalState = 'HEALTHY' | 'DEGRADED' | 'PAUSED' | 'IDLE' | 'UNKNOWN';

export interface LearningStatusSignals {
  /** One-word badge value. Never smoothed into a healthy state. */
  state: LearningSignalState;
  /** Short operator-facing line: counts and last-run age. */
  summary: string;
  detail: string;
  totalOutcomes: number;
  syncStatus: LearningSyncStatus | null;
  syncPending: number | null;
  lastRunAtMs: number | null;
  lastRunOk: boolean | null;
  lastRunError: string | null;
  /** Explicitly false: this module can never influence execution. */
  mayAlterTrading: false;
}

export interface BrainStatusSignals {
  state: BrainSignalState;
  summary: string;
  detail: string;
  trustedOutcomes: number | null;
  lastEvaluatedAtMs: number | null;
  healthReason: string | null;
  mayAlterTrading: false;
}

export interface StatusSignalsResponse {
  ok: true;
  generatedAtMs: number;
  learning: LearningStatusSignals;
  brain: BrainStatusSignals;
  mayAlterTrading: false;
}

function ageLabel(atMs: number | null, nowMs: number): string {
  if (atMs === null) return 'never';
  const s = Math.max(0, Math.round((nowMs - atMs) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  return `${Math.round(s / 3600)}h ago`;
}

/**
 * Build the badge signals. Every branch degrades to an explicit UNKNOWN/IDLE with
 * a reason — a missing signal is never rendered as healthy.
 */
export function getStatusSignals(nowMs: number = Date.now()): StatusSignalsResponse {
  // 1 + 2. Scheduler last run and durable-mirror health (both in-memory).
  let scheduler: ReturnType<typeof getLearningSchedulerStatus> | null = null;
  let sync: ReturnType<typeof getLearningSyncHealth> | null = null;
  try { scheduler = getLearningSchedulerStatus(); } catch { scheduler = null; }
  try { sync = getLearningSyncHealth(); } catch { sync = null; }

  // 3. Bounded COUNT(*). A failure yields null, never a fabricated 0.
  let totalOutcomes: number | null = null;
  try { totalOutcomes = countOutcomesFromDb(); } catch { totalOutcomes = null; }

  const lastRunAtMs = scheduler?.lastRunMs ?? null;
  const lastRunOk = scheduler?.lastRunResult?.success ?? null;
  const lastRunError = scheduler?.lastRunResult?.error ?? sync?.lastError ?? null;
  const syncStatus = sync?.status ?? null;
  const syncPending = sync?.pending ?? null;

  let learning: LearningStatusSignals;
  if (syncStatus === 'ERROR') {
    learning = {
      state: 'DEGRADED',
      summary: `SYNC ERROR${totalOutcomes !== null ? ` · ${totalOutcomes} stored` : ''}`,
      detail: `Evidence mirror is failing: ${lastRunError || 'unknown mirror error'}. Outcomes stay local until it recovers.`,
      totalOutcomes: totalOutcomes ?? 0,
      syncStatus,
      syncPending,
      lastRunAtMs,
      lastRunOk,
      lastRunError,
      mayAlterTrading: false
    };
  } else if (lastRunOk === false) {
    learning = {
      state: 'DEGRADED',
      summary: `LAST RUN FAILED${totalOutcomes !== null ? ` · ${totalOutcomes} stored` : ''}`,
      detail: `Learning pipeline last failed: ${lastRunError || 'unknown error'}.`,
      totalOutcomes: totalOutcomes ?? 0,
      syncStatus,
      syncPending,
      lastRunAtMs,
      lastRunOk,
      lastRunError,
      mayAlterTrading: false
    };
  } else if (lastRunOk === true && totalOutcomes !== null) {
    const pendingNote = syncPending && syncPending > 0 ? `, ${syncPending} awaiting durable mirror` : '';
    learning = {
      state: 'HEALTHY',
      summary: `${totalOutcomes} OUTCOMES${syncStatus === 'PENDING' ? ' · SYNCING' : ' · SYNCED'}`,
      detail: `Pipeline ran ${ageLabel(lastRunAtMs, nowMs)} over ${totalOutcomes} stored outcomes${pendingNote}.`,
      totalOutcomes,
      syncStatus,
      syncPending,
      lastRunAtMs,
      lastRunOk,
      lastRunError,
      mayAlterTrading: false
    };
  } else {
    // Never run and no store: an honest IDLE, never a green "HEALTHY".
    learning = {
      state: 'IDLE',
      summary: 'NOT RUNNING',
      detail: scheduler
        ? 'The learning scheduler has not completed a run yet. This is not an error and not approval.'
        : 'Learning scheduler state is unavailable on this instance.',
      totalOutcomes: totalOutcomes ?? 0,
      syncStatus,
      syncPending,
      lastRunAtMs,
      lastRunOk,
      lastRunError,
      mayAlterTrading: false
    };
  }

  // 4. Brain cached health. An empty cache is IDLE, never an implied pass.
  const brainCache = (() => { try { return getCachedBrainHealth(); } catch { return null; } })();
  let brain: BrainStatusSignals;
  if (!brainCache) {
    brain = {
      state: 'IDLE',
      summary: 'NO EVAL',
      detail: 'The Brain has not evaluated yet. An empty Brain is not a recommendation for or against any strategy.',
      trustedOutcomes: null,
      lastEvaluatedAtMs: null,
      healthReason: null,
      mayAlterTrading: false
    };
  } else {
    const state: BrainSignalState = brainCache.health === 'HEALTHY' ? 'HEALTHY' : brainCache.health === 'PAUSED' ? 'PAUSED' : 'DEGRADED';
    brain = {
      state,
      summary: `${brainCache.health} · ${brainCache.trustedOutcomes} TRUSTED`,
      detail: `Brain evaluated ${ageLabel(brainCache.lastEvaluatedAtMs, nowMs)} over ${brainCache.trustedOutcomes} trusted outcomes.${brainCache.healthReason ? ` ${brainCache.healthReason}` : ''} Advisory ranking only — it never gates entries.`,
      trustedOutcomes: brainCache.trustedOutcomes,
      lastEvaluatedAtMs: brainCache.lastEvaluatedAtMs,
      healthReason: brainCache.healthReason,
      mayAlterTrading: false
    };
  }

  return { ok: true, generatedAtMs: nowMs, learning, brain, mayAlterTrading: false };
}
