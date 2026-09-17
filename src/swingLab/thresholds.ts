// src/swingLab/thresholds.ts
// SWING LAB — pure prospective threshold ladder + timing stats. Research only.
//
// Derived on read from the append-only observations; it NEVER rewrites the frozen
// prediction. Missing observations yield null — values are never fabricated.

import { SWING_THRESHOLD_PCTS } from './config.js';
import type {
  SwingObservation,
  SwingPrediction,
  SwingThresholdHit,
  SwingThresholdLadder
} from './types.js';

const round = (v: number, d = 4): number => +v.toFixed(d);

function firstDayAtOrAbove(observations: readonly SwingObservation[], threshold: number, field: 'mfePct' | 'maePct'): number | null {
  for (const o of observations) {
    if (field === 'mfePct' ? o.mfePct >= threshold : o.maePct <= -threshold) return o.dayIndex;
  }
  return null;
}

/**
 * Compute the symmetric +5..+30 / -5..-30 ladder and timing statistics.
 * `observations` must be ordered by ascending dayIndex.
 */
export function computeThresholdLadder(
  prediction: SwingPrediction,
  observations: readonly SwingObservation[]
): SwingThresholdLadder {
  const up: SwingThresholdHit[] = SWING_THRESHOLD_PCTS.map((pct) => {
    const dayIndex = firstDayAtOrAbove(observations, pct, 'mfePct');
    return { thresholdPct: pct, kind: 'UP', reached: dayIndex !== null, dayIndex };
  });
  const down: SwingThresholdHit[] = SWING_THRESHOLD_PCTS.map((pct) => {
    const dayIndex = firstDayAtOrAbove(observations, pct, 'maePct');
    return { thresholdPct: pct, kind: 'DOWN', reached: dayIndex !== null, dayIndex };
  });

  if (observations.length === 0) {
    return {
      up, down,
      timeToMfeDays: null, timeToMaeDays: null, maxAdverseGapPct: null,
      rMultiple: null, return10dPct: null, return20dPct: null,
      moveStageAtSelection: prediction.moveStage ?? 'UNKNOWN'
    };
  }

  const maxMfe = observations.reduce((m, o) => Math.max(m, o.mfePct), -Infinity);
  const minMae = observations.reduce((m, o) => Math.min(m, o.maePct), Infinity);
  const timeToMfeDays = observations.find((o) => o.mfePct === maxMfe)?.dayIndex ?? null;
  const timeToMaeDays = observations.find((o) => o.maePct === minMae)?.dayIndex ?? null;

  const last = observations[observations.length - 1];
  const ref = prediction.referencePrice;
  const invalidationDistancePct = prediction.invalidationPrice !== null && ref > 0
    ? Math.abs(ref - prediction.invalidationPrice) / ref * 100
    : null;
  const rMultiple = invalidationDistancePct !== null && invalidationDistancePct > 0
    ? round(last.returnPct / invalidationDistancePct, 3)
    : null;

  return {
    up, down,
    timeToMfeDays,
    timeToMaeDays,
    maxAdverseGapPct: round(minMae, 4),
    rMultiple,
    return10dPct: observations.find((o) => o.dayIndex === 10)?.returnPct ?? null,
    return20dPct: observations.find((o) => o.dayIndex === 20)?.returnPct ?? null,
    moveStageAtSelection: prediction.moveStage ?? 'UNKNOWN'
  };
}
