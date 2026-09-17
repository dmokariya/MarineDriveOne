// src/utils/strategyObservations.ts
// GG-EVID-04 — Canonical strategy-vs-execution observation accounting.
//
// One central TradeIntent = ONE strategy observation. A sibling account fill/exit is
// a separate EXECUTION observation (kept for fills, slippage, account P&L, exits,
// execution quality and account-specific exit-policy analysis) but must NEVER be
// counted again as independent strategy evidence (win-rate / expectancy / confidence
// / evidence gates).
//
// Deterministic: the canonical representative of a strategyObservationId is chosen
// by accountExecutionKey (asc) → earliest timestampMs → smallest id, so two browsers
// independently reach the same decision without sharing local state.
//
// SHADOW is unchanged: a shadow signal's strategyObservationId is its unique signal
// id, so every group has size 1 and these helpers are no-ops.

import type { EmpiricalTradeOutcome } from './probabilityCalibrator.js';

/** The grouping key. Absent => the outcome is its own single observation. */
export function strategyObservationKeyOf(outcome: EmpiricalTradeOutcome): string | null {
  const key = (outcome as { strategyObservationId?: unknown }).strategyObservationId;
  return typeof key === 'string' && key.trim().length > 0 ? key : null;
}

function compareCanonical(a: EmpiricalTradeOutcome, b: EmpiricalTradeOutcome): number {
  const ka = String((a as any).accountExecutionKey || '');
  const kb = String((b as any).accountExecutionKey || '');
  if (ka !== kb) return ka < kb ? -1 : 1;
  const ta = Number(a.timestampMs) || 0;
  const tb = Number(b.timestampMs) || 0;
  if (ta !== tb) return ta - tb;
  const ia = String(a.id || '');
  const ib = String(b.id || '');
  return ia < ib ? -1 : ia > ib ? 1 : 0;
}

/** The canonical PRIMARY outcome for each strategyObservationId (plus all ungrouped). */
export function dedupeStrategyObservations(
  outcomes: readonly EmpiricalTradeOutcome[]
): EmpiricalTradeOutcome[] {
  const byGroup = new Map<string, EmpiricalTradeOutcome>();
  const ungrouped: EmpiricalTradeOutcome[] = [];
  for (const o of outcomes) {
    const key = strategyObservationKeyOf(o);
    if (!key) { ungrouped.push(o); continue; }
    const current = byGroup.get(key);
    if (!current || compareCanonical(o, current) < 0) byGroup.set(key, o);
  }
  return [...ungrouped, ...byGroup.values()];
}

export interface StrategyExecutionCounts {
  strategyObservationCount: number;
  executionObservationCount: number;
}

/**
 * Strategy observations are counted ONCE per strategyObservationId; execution
 * observations count every account execution. One signal to two accounts => 1/2.
 */
export function countStrategyAndExecutionObservations(
  outcomes: readonly EmpiricalTradeOutcome[]
): StrategyExecutionCounts {
  const groupSizes = new Map<string, number>();
  let strategyObservationCount = 0;
  let executionObservationCount = 0;
  for (const o of outcomes) {
    const key = strategyObservationKeyOf(o);
    if (!key) { strategyObservationCount++; executionObservationCount++; continue; }
    groupSizes.set(key, (groupSizes.get(key) || 0) + 1);
  }
  for (const size of groupSizes.values()) {
    strategyObservationCount++;
    executionObservationCount += size;
  }
  return { strategyObservationCount, executionObservationCount };
}

/** Split the two evidence classes explicitly (strategy representative vs sibling executions). */
export function partitionStrategyObservations(
  outcomes: readonly EmpiricalTradeOutcome[]
): StrategyExecutionCounts & {
  strategyObservations: EmpiricalTradeOutcome[];
  executionObservations: EmpiricalTradeOutcome[];
} {
  const counts = countStrategyAndExecutionObservations(outcomes);
  const strategyObservations = dedupeStrategyObservations(outcomes);
  const primaryIds = new Set(strategyObservations.map(o => o.id));
  const executionObservations = outcomes.filter(o => !primaryIds.has(o.id));
  return { ...counts, strategyObservations, executionObservations };
}
