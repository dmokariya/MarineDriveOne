// src/swingLab/metrics.ts
// SWING LAB — pure aggregate performance metrics. Research only.
// Small samples are labelled; no predictive-accuracy claim is made.

import type { SwingHorizon, SwingOutcome, SwingPredictionRecord } from './types.js';

export const SWING_MIN_SAMPLE_FOR_RATE = 20;

export interface SwingHorizonMetrics {
  n: number;
  positiveRatePct: number | null;
  negativeRatePct: number | null;
  targetBeforeDownsideRatePct: number | null;
  avgReturnPct: number | null;
  medianReturnPct: number | null;
  avgMfePct: number | null;
  avgMaePct: number | null;
  insufficientSample: boolean;
}

export interface SwingBucketMetrics {
  key: string;
  n: number;
  positiveRatePct: number | null;
  avgReturnPct: number | null;
  insufficientSample: boolean;
}

export interface SwingMetrics {
  totalPredictions: number;
  completedPredictions: number;
  trackingPredictions: number;
  horizons: Record<'5' | '10' | '20', SwingHorizonMetrics>;
  byConfidence: SwingBucketMetrics[];
  byScore: SwingBucketMetrics[];
  byRegime: SwingBucketMetrics[];
  byModelVersion: SwingBucketMetrics[];
  byMoveStage: SwingBucketMetrics[];
}

const avg = (values: number[]): number | null =>
  values.length === 0 ? null : +(values.reduce((a, b) => a + b, 0) / values.length).toFixed(4);

const median = (values: number[]): number | null => {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return +(sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid]).toFixed(4);
};

const ratePct = (num: number, den: number): number | null => (den === 0 ? null : +((num / den) * 100).toFixed(2));

export function summarizeOutcomes(outcomes: readonly SwingOutcome[]): SwingHorizonMetrics {
  const completed = outcomes.filter((o) => o.status === 'COMPLETED' && o.returnPct !== null);
  const returns = completed.map((o) => o.returnPct as number);
  const n = completed.length;
  return {
    n,
    positiveRatePct: ratePct(completed.filter((o) => o.result === 'POSITIVE').length, n),
    negativeRatePct: ratePct(completed.filter((o) => o.result === 'NEGATIVE').length, n),
    targetBeforeDownsideRatePct: ratePct(completed.filter((o) => o.firstEvent === 'TARGET').length, n),
    avgReturnPct: avg(returns),
    medianReturnPct: median(returns),
    avgMfePct: avg(completed.map((o) => o.mfePct ?? 0)),
    avgMaePct: avg(completed.map((o) => o.maePct ?? 0)),
    insufficientSample: n < SWING_MIN_SAMPLE_FOR_RATE
  };
}

function bucket(records: readonly SwingPredictionRecord[], keyOf: (r: SwingPredictionRecord) => string | null): SwingBucketMetrics[] {
  const groups = new Map<string, SwingOutcome[]>();
  for (const record of records) {
    const key = keyOf(record);
    if (!key) continue;
    const primary = record.outcomes.find((o) => o.horizon === 5 && o.status === 'COMPLETED')
      ?? record.outcomes.find((o) => o.status === 'COMPLETED');
    if (!primary) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(primary);
  }
  return [...groups.entries()]
    .map(([key, outcomes]) => {
      const completed = outcomes.filter((o) => o.returnPct !== null);
      return {
        key,
        n: completed.length,
        positiveRatePct: ratePct(completed.filter((o) => o.result === 'POSITIVE').length, completed.length),
        avgReturnPct: avg(completed.map((o) => o.returnPct as number)),
        insufficientSample: completed.length < SWING_MIN_SAMPLE_FOR_RATE
      };
    })
    .sort((a, b) => b.n - a.n);
}

function confidenceKey(c: number): string {
  if (c >= 0.75) return 'HIGH (≥0.75)';
  if (c >= 0.55) return 'MEDIUM (0.55–0.75)';
  return 'LOW (<0.55)';
}

function scoreKey(s: number): string {
  if (s >= 75) return 'SCORE ≥75';
  if (s >= 65) return 'SCORE 65–75';
  return 'SCORE <65';
}

/**
 * Classify records for the three UI states. A prediction moves
 * TODAY → TRACKING (next trading day) → HISTORY (once a horizon completes), and
 * is never dropped merely because a new trading day begins.
 */
export function classifySwingRecords(
  records: readonly SwingPredictionRecord[],
  sessionDate: string
): { today: SwingPredictionRecord[]; tracking: SwingPredictionRecord[]; history: SwingPredictionRecord[] } {
  const today: SwingPredictionRecord[] = [];
  const tracking: SwingPredictionRecord[] = [];
  const history: SwingPredictionRecord[] = [];
  for (const r of records) {
    if (r.outcomes.some((o) => o.status === 'COMPLETED')) history.push(r);
    else if (r.prediction.sessionDate === sessionDate) today.push(r);
    else tracking.push(r);
  }
  return { today, tracking, history };
}

/** Aggregate prospective performance across all prediction records. */
export function computeSwingMetrics(records: readonly SwingPredictionRecord[]): SwingMetrics {
  const horizonOutcomes = (h: SwingHorizon) => records.flatMap((r) => r.outcomes.filter((o) => o.horizon === h));
  const completedPredictions = records.filter((r) =>
    r.outcomes.some((o) => o.horizon === 20 && o.status === 'COMPLETED')
  ).length;

  return {
    totalPredictions: records.length,
    completedPredictions,
    trackingPredictions: records.length - completedPredictions,
    horizons: {
      '5': summarizeOutcomes(horizonOutcomes(5)),
      '10': summarizeOutcomes(horizonOutcomes(10)),
      '20': summarizeOutcomes(horizonOutcomes(20))
    },
    byConfidence: bucket(records, (r) => confidenceKey(r.prediction.confidence)),
    byScore: bucket(records, (r) => scoreKey(r.prediction.swingScore)),
    byRegime: bucket(records, (r) => r.prediction.marketContext.regime || 'UNKNOWN'),
    byModelVersion: bucket(records, (r) => r.prediction.modelVersion || 'UNKNOWN'),
    byMoveStage: bucket(records, (r) => r.prediction.moveStage || 'UNKNOWN')
  };
}
