// src/utils/regimeHysteresis.ts
// MarineDrive US/Alpaca — per-symbol regime hysteresis container.
// Ported from GoldenGate (GGMD-003): confirmation state must be keyed by
// canonical symbol so one underlying's regime never bleeds into another's.
// Pure state container; does not alter trading, risk, or learning eligibility.

import type { DirectionalRegime, VolatilityRegime } from '../types/regimeTypes.js';

export type HysteresisState = {
  directionalCandidate: DirectionalRegime | null;
  directionalConfirmationCount: number;
  lastConfirmedDirectionalRegime: DirectionalRegime | null;
  volatilityCandidate: VolatilityRegime | null;
  volatilityConfirmationCount: number;
  lastConfirmedVolatilityRegime: VolatilityRegime | null;
};

const regimeHysteresisStates = new Map<string, HysteresisState>();

/** Number of consecutive confirmations required before a regime switch is accepted. */
export const MIN_CONFIRMATIONS = 3;

/** Test/dev helper: clears all per-symbol hysteresis state. */
export function resetRegimeHysteresis(): void {
  regimeHysteresisStates.clear();
}

/** Returns (or lazily creates) the per-symbol hysteresis state. */
export function getHysteresisState(symbol: string): HysteresisState {
  const key = String(symbol || '').trim().toUpperCase();
  let state = regimeHysteresisStates.get(key);
  if (!state) {
    state = {
      directionalCandidate: null,
      directionalConfirmationCount: 0,
      lastConfirmedDirectionalRegime: null,
      volatilityCandidate: null,
      volatilityConfirmationCount: 0,
      lastConfirmedVolatilityRegime: null
    };
    regimeHysteresisStates.set(key, state);
  }
  return state;
}
