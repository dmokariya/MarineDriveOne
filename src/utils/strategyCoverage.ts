// src/utils/strategyCoverage.ts
// Broad-exploration coverage: ensures every registered strategy gets exercised at
// least `DAILY_STRATEGY_COVERAGE_QUOTA` times per ET trading day (when signals are
// available) so each strategy's performance is learnable. It is a SOFT priority —
// under-quota strategies rank ahead, but an over-quota strategy is never blocked
// outright (broad exploration continues). Persisted to localStorage in the browser;
// in the server executor it is process-local (resets on restart, which is fine).

import { etDateKey } from './etClock';
import { STRATEGY_REGISTRY } from './strategyRegistry';

// Broad-exploration coverage quota per strategy per ET day. Raised 2 -> 4 so
// under-covered strategies stay "under quota" longer and therefore keep ranking
// ahead of the few permissive strategies (VWAP/ORB) that otherwise dominate the
// sample. Still a soft priority: an over-quota strategy is never blocked.
export const DAILY_STRATEGY_COVERAGE_QUOTA = 4;

const STORAGE_KEY = 'marinedrive_strategy_coverage_v1';
const UNSTRATEGIZED = new Set(['', 'SHADOW_EXPLORATION_V1']);

let executedByStrategy = new Map<string, number>();
let dateKey = '';

function loadPersisted(today: string): Map<string, number> {
  if (typeof window === 'undefined') return new Map();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return new Map();
    const parsed = JSON.parse(raw) as { date?: string; counts?: Record<string, number> };
    if (parsed.date !== today) return new Map();
    return new Map(Object.entries(parsed.counts || {}));
  } catch {
    return new Map();
  }
}

function persist(): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ date: dateKey, counts: Object.fromEntries(executedByStrategy) }));
  } catch {
    /* non-fatal */
  }
}

function ensureRollover(now: number = Date.now()): void {
  const today = etDateKey(now);
  if (dateKey !== today) {
    dateKey = today;
    executedByStrategy = loadPersisted(today);
  }
}

/** Record one executed SHADOW trade against its strategy's daily coverage count. */
export function recordStrategyExecution(strategyVersion: string | undefined): void {
  ensureRollover();
  const v = strategyVersion || 'SHADOW_EXPLORATION_V1';
  executedByStrategy.set(v, (executedByStrategy.get(v) || 0) + 1);
  persist();
}

/** Current ET-day per-strategy executed counts (read-only). */
export function getExecutedTodayByStrategy(): ReadonlyMap<string, number> {
  ensureRollover();
  return executedByStrategy;
}

export function resetStrategyCoverage(): void {
  executedByStrategy = new Map();
  dateKey = etDateKey();
  persist();
}

/**
 * Coverage sort priority (higher = rank first, matching the rank tuple convention):
 * 2 = real strategy under quota, 1 = real strategy at/over quota,
 * 0 = unstrategized (SHADOW_EXPLORATION_V1/empty).
 */
export function strategyCoveragePriority(version: string | undefined, executed: number): number {
  if (!version || UNSTRATEGIZED.has(version)) return 0;
  return executed < DAILY_STRATEGY_COVERAGE_QUOTA ? 2 : 1;
}

/**
 * Set of registered strategy versions still under their ET-day coverage quota.
 * Used as a soft preference in `selectBestQualifiedStrategy` so broad Shadow
 * exploration rotates which qualified strategy gets attributed, instead of the
 * highest-scoring strategy monopolizing every contract. Never affects the
 * strategy's own math, eligibility, or LIVE ranking.
 */
export function underQuotaStrategyVersions(
  counts: ReadonlyMap<string, number> = getExecutedTodayByStrategy()
): Set<string> {
  const under = new Set<string>();
  for (const version of Object.keys(STRATEGY_REGISTRY)) {
    if ((counts.get(version) ?? 0) < DAILY_STRATEGY_COVERAGE_QUOTA) under.add(version);
  }
  return under;
}
