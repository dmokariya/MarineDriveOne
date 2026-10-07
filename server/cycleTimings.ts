// server/cycleTimings.ts
// Bounded, in-memory performance diagnostics for the single-instance local
// runtime. Records the last N execution cycles' stage durations and exposes
// p50/p95/max so the operator can see whether latency is market-data, scan,
// exit, or persistence dominated. Purely local observability — never persisted,
// never affects trading.

export type CycleStage = 'quotes' | 'scan' | 'admissions' | 'exits' | 'persistence' | 'total';

export interface StageStats {
  p50: number;
  p95: number;
  max: number;
}

export interface CycleTimingSnapshot {
  count: number;
  /** Milliseconds. */
  stages: Record<CycleStage, StageStats>;
}

const MAX_SAMPLES = 200;
const buffer: Array<Partial<Record<CycleStage, number>>> = [];

export function recordCycleTiming(t: Partial<Record<CycleStage, number>>): void {
  buffer.push(t);
  if (buffer.length > MAX_SAMPLES) buffer.shift();
}

function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor(p * sorted.length)));
  return sorted[idx];
}

export function getCycleTimingSnapshot(): CycleTimingSnapshot {
  const keys: CycleStage[] = ['quotes', 'scan', 'admissions', 'exits', 'persistence', 'total'];
  const stages = {} as Record<CycleStage, StageStats>;
  for (const key of keys) {
    const values = buffer.map((b) => b[key] ?? 0);
    stages[key] = {
      p50: percentile(values, 0.5),
      p95: percentile(values, 0.95),
      max: values.length ? Math.max(...values) : 0
    };
  }
  return { count: buffer.length, stages };
}

export function resetCycleTimingsForTests(): void {
  buffer.length = 0;
}
