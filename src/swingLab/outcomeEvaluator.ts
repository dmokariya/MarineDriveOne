// src/swingLab/outcomeEvaluator.ts
// SWING LAB — pure horizon outcome evaluation. Research only.
// The frozen prediction is never modified; outcomes are separate appended facts.

import { SWING_RESULT_FLAT_BAND_PCT } from './config.js';
import type { SwingHorizon, SwingObservation, SwingOutcome, SwingPrediction } from './types.js';

/** True once enough forward trading days exist to finalize the horizon. */
export function horizonComplete(observations: readonly SwingObservation[], horizon: SwingHorizon): boolean {
  return observations.length >= horizon;
}

/**
 * Freeze the outcome for one horizon. Returns an INSUFFICIENT_DATA outcome until the
 * horizon's trading days are actually observed — missing data is never fabricated.
 */
export function evaluateSwingOutcome(
  prediction: SwingPrediction,
  observations: readonly SwingObservation[],
  horizon: SwingHorizon,
  nowMs: number = Date.now()
): SwingOutcome {
  const observed = observations.slice(0, horizon);
  const base = {
    horizon,
    evaluatedAtMs: nowMs,
    tradingDaysObserved: observed.length
  };

  if (observed.length < horizon) {
    return {
      ...base,
      status: 'INSUFFICIENT_DATA',
      returnPct: null,
      mfePct: null,
      maePct: null,
      highestPrice: null,
      lowestPrice: null,
      targetReached: observed.some((o) => o.targetReached),
      invalidationReached: observed.some((o) => o.invalidationReached),
      firstEvent: observed[observed.length - 1]?.firstEvent ?? 'NEITHER',
      timeToTargetDays: null,
      result: 'UNKNOWN',
      rMultiple: null,
      timeToMfeDays: null,
      timeToMaeDays: null,
      maxAdverseGapPct: null
    };
  }

  const last = observed[observed.length - 1];
  const returnPct = last.returnPct;
  const targetHit = observed.find((o) => o.targetReached);
  const result: SwingOutcome['result'] =
    returnPct > SWING_RESULT_FLAT_BAND_PCT ? 'POSITIVE'
      : returnPct < -SWING_RESULT_FLAT_BAND_PCT ? 'NEGATIVE'
        : 'FLAT';

  const maxMfe = observed.reduce((m, o) => Math.max(m, o.mfePct), -Infinity);
  const minMae = observed.reduce((m, o) => Math.min(m, o.maePct), Infinity);
  const ref = prediction.referencePrice;
  const invalidationDistancePct = prediction.invalidationPrice !== null && ref > 0
    ? Math.abs(ref - prediction.invalidationPrice) / ref * 100
    : null;

  return {
    ...base,
    status: 'COMPLETED',
    returnPct,
    mfePct: +observed.reduce((m, o) => Math.max(m, o.mfePct), 0).toFixed(4),
    maePct: +observed.reduce((m, o) => Math.min(m, o.maePct), 0).toFixed(4),
    highestPrice: +Math.max(...observed.map((o) => o.high)).toFixed(4),
    lowestPrice: +Math.min(...observed.map((o) => o.low)).toFixed(4),
    targetReached: observed.some((o) => o.targetReached),
    invalidationReached: observed.some((o) => o.invalidationReached),
    firstEvent: last.firstEvent,
    timeToTargetDays: targetHit ? targetHit.dayIndex : null,
    result,
    rMultiple: invalidationDistancePct !== null && invalidationDistancePct > 0
      ? +(returnPct / invalidationDistancePct).toFixed(3)
      : null,
    timeToMfeDays: observed.find((o) => o.mfePct === maxMfe)?.dayIndex ?? null,
    timeToMaeDays: observed.find((o) => o.maePct === minMae)?.dayIndex ?? null,
    maxAdverseGapPct: +minMae.toFixed(4)
  };
}
