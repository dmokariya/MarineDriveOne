// src/swingLab/moveStage.ts
// SWING LAB — pure move-stage classification. Research only.
//
// Classifies how far a candidate's move has already progressed, normalized to the
// stock's OWN average true range so it is comparable across quiet and volatile names:
//   EARLY_EXPANSION  — the move has just begun; substantial movement may remain.
//   ACTIVE_EXPANSION — a meaningful move is in progress with room left.
//   EXTENDED         — most of the move is likely behind it.
//   UNKNOWN          — required inputs unavailable (fail closed; never guessed).

import { SWING_MOVE_STAGE } from './config.js';
import type { SwingFeatures, SwingMoveStage, SwingMoveStageResult } from './types.js';

const abs = (v: number): number => Math.abs(v);

/**
 * Classify the move stage from a symbol's own features. Returns UNKNOWN when the
 * 20-day return or ATR is unavailable — missing data is never fabricated.
 */
export function classifyMoveStage(f: SwingFeatures): SwingMoveStageResult {
  const atrPct = f.atrPct14;
  const ret20 = f.return20dPct;
  if (atrPct === null || atrPct <= 0 || ret20 === null) {
    return { stage: 'UNKNOWN', reasons: ['Insufficient ATR/20-day return for a move-stage read'] };
  }

  const atrMove = +(abs(ret20) / atrPct).toFixed(2);
  const long = ret20 >= 0;
  const reasons: string[] = [`Moved ${atrMove.toFixed(1)}× ATR over 20 days`];

  const rsi = f.rsi14;
  const rsiExtended = rsi !== null && (long ? rsi >= SWING_MOVE_STAGE.extendedRsiLong : rsi <= SWING_MOVE_STAGE.extendedRsiShort);
  if (rsiExtended) reasons.push(`RSI ${rsi!.toFixed(0)} is ${long ? 'overbought' : 'oversold'}`);

  if (atrMove > SWING_MOVE_STAGE.activeMaxAtrMultiple || rsiExtended) {
    return { stage: 'EXTENDED', reasons };
  }
  if (atrMove <= SWING_MOVE_STAGE.earlyMaxAtrMultiple) {
    return { stage: 'EARLY_EXPANSION', reasons };
  }
  return { stage: 'ACTIVE_EXPANSION', reasons };
}

/** Convenience: just the stage value. */
export function moveStageOf(f: SwingFeatures): SwingMoveStage {
  return classifyMoveStage(f).stage;
}
