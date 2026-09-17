// src/swingLab/tracker.ts
// SWING LAB — pure forward-observation tracking. Research only.
// Measures what actually happened after a prediction was frozen. It does NOT
// matter whether the user bought anything; this is measurement, not a position.

import type { DailyCandle, SwingObservation, SwingPrediction } from './types.js';

/** Direction-adjusted return in % (positive = favourable to the prediction). */
export function directionAdjustedReturnPct(prediction: SwingPrediction, price: number): number {
  const ref = prediction.referencePrice;
  if (!(ref > 0) || !(price > 0)) return 0;
  const raw = ((price - ref) / ref) * 100;
  return +(prediction.direction === 'LONG' ? raw : -raw).toFixed(4);
}

/** Direction-adjusted favourable/adverse excursion for a bar (%). */
export function directionAdjustedExcursions(prediction: SwingPrediction, candle: DailyCandle): { favourable: number; adverse: number } {
  const ref = prediction.referencePrice;
  if (!(ref > 0)) return { favourable: 0, adverse: 0 };
  if (prediction.direction === 'LONG') {
    return { favourable: +(((candle.high - ref) / ref) * 100).toFixed(4), adverse: +(((candle.low - ref) / ref) * 100).toFixed(4) };
  }
  return { favourable: +(((ref - candle.low) / ref) * 100).toFixed(4), adverse: +(((ref - candle.high) / ref) * 100).toFixed(4) };
}

/** Whether the prediction's target / invalidation was touched by this bar. */
export function candleTouches(prediction: SwingPrediction, candle: DailyCandle): { target: boolean; invalidation: boolean } {
  const long = prediction.direction === 'LONG';
  const target = prediction.targetPrice;
  const invalidation = prediction.invalidationPrice;
  return {
    target: target !== null && (long ? candle.high >= target : candle.low <= target),
    invalidation: invalidation !== null && (long ? candle.low <= invalidation : candle.high >= invalidation)
  };
}

function resolveFirstEvent(
  prior: SwingObservation['firstEvent'],
  touches: { target: boolean; invalidation: boolean },
  candle: DailyCandle,
  prediction: SwingPrediction
): SwingObservation['firstEvent'] {
  if (prior !== 'NEITHER') return prior;
  if (touches.target && !touches.invalidation) return 'TARGET';
  if (touches.invalidation && !touches.target) return 'INVALIDATION';
  if (touches.target && touches.invalidation) {
    // Same bar touched both: the nearer level to the bar open is assumed first.
    const target = prediction.targetPrice ?? candle.open;
    const invalidation = prediction.invalidationPrice ?? candle.open;
    return Math.abs(candle.open - target) <= Math.abs(candle.open - invalidation) ? 'TARGET' : 'INVALIDATION';
  }
  return 'NEITHER';
}

/**
 * Build the observation for one forward bar. `dayIndex` is the 1-based trading
 * day since selection (holidays are naturally skipped because only real trading
 * bars are passed in). Returns null when the bar predates/equals the last one.
 */
export function buildSwingObservation(
  prediction: SwingPrediction,
  priorObservations: readonly SwingObservation[],
  candle: DailyCandle,
  source: string
): SwingObservation | null {
  const last = priorObservations[priorObservations.length - 1];
  if (last && candle.date <= last.tradingDate) return null;

  const { favourable, adverse } = directionAdjustedExcursions(prediction, candle);
  const priorMfe = priorObservations.reduce((m, o) => Math.max(m, o.mfePct), 0);
  const priorMae = priorObservations.reduce((m, o) => Math.min(m, o.maePct), 0);
  const touches = candleTouches(prediction, candle);

  return {
    tradingDate: candle.date,
    dayIndex: priorObservations.length + 1,
    close: candle.close,
    high: candle.high,
    low: candle.low,
    returnPct: directionAdjustedReturnPct(prediction, candle.close),
    mfePct: +Math.max(priorMfe, favourable).toFixed(4),
    maePct: +Math.min(priorMae, adverse).toFixed(4),
    targetReached: touches.target || priorObservations.some((o) => o.targetReached),
    invalidationReached: touches.invalidation || priorObservations.some((o) => o.invalidationReached),
    firstEvent: resolveFirstEvent(last?.firstEvent ?? 'NEITHER', touches, candle, prediction),
    source
  };
}
