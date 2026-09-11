import type { StrategyMandateMetadata } from '../config/strategyMandates.js';

export type ExitRoutineName =
  | 'TREND_RUNNER'
  | 'VOLATILITY_BANK_AND_RATCHET'
  | 'CHOP_QUICK_CAPTURE'
  | 'DEAD_MARKET_TIME_DECAY_DEFENSE'
  | 'NORMAL_DEFENSIVE';

export interface ExitRoutinePolicyInput {
  marketRegime?: string | null;
  volatilityRegime?: string | null;
  strategyMandate?: StrategyMandateMetadata | string | null;
  currentR?: number | null;
  peakR?: number | null;
  liquidityQuality?: 'GOOD' | 'ACCEPTABLE' | 'POOR' | 'UNKNOWN';
}

export interface ExitRoutinePolicy {
  routineName: ExitRoutineName;
  partialExitPct: number;
  partialAtR: number | null;
  breakevenAtR: number;
  trailMode: 'NONE' | 'LOOSE_RUNNER' | 'PEAK_RATCHET' | 'TIGHT_CAPTURE' | 'TIME_DECAY_DEFENSE';
  trailDistanceStyle: 'WIDE' | 'NORMAL' | 'TIGHT';
  runnerAllowed: boolean;
  maxExtensionMinutes: number;
  reasonCodes: string[];
  researchOnly: true;
  mayChangeLiveExits: false;
}

function normalized(value: unknown): string {
  return String(value || '').trim().toUpperCase();
}

/**
 * Research-only bridge between the existing regime/mandate stack and future
 * exit-management experiments. This function is intentionally pure and small:
 * it does not read storage, mutate positions, place orders, or alter live exits.
 */
export function selectExitRoutinePolicy(input: ExitRoutinePolicyInput): ExitRoutinePolicy {
  const regime = normalized(input.marketRegime);
  const volatility = normalized(input.volatilityRegime);
  const mandate = normalized(input.strategyMandate);
  const liquidity = normalized(input.liquidityQuality || 'UNKNOWN');
  const reasonCodes: string[] = [];

  if (liquidity === 'POOR') {
    return {
      routineName: 'NORMAL_DEFENSIVE',
      partialExitPct: 0,
      partialAtR: null,
      breakevenAtR: 1.0,
      trailMode: 'PEAK_RATCHET',
      trailDistanceStyle: 'NORMAL',
      runnerAllowed: false,
      maxExtensionMinutes: 0,
      reasonCodes: ['POOR_LIQUIDITY_DEFENSIVE_ONLY'],
      researchOnly: true,
      mayChangeLiveExits: false
    };
  }

  if (regime.includes('HIGH_VOLATILITY') || volatility.includes('HIGH') || volatility.includes('EXPANSION')) {
    reasonCodes.push('VOLATILITY_REQUIRES_FAST_BANKING');
    return {
      routineName: 'VOLATILITY_BANK_AND_RATCHET',
      partialExitPct: 50,
      partialAtR: 1.25,
      breakevenAtR: 0.9,
      trailMode: 'PEAK_RATCHET',
      trailDistanceStyle: 'NORMAL',
      runnerAllowed: mandate !== 'COMPOUNDER',
      maxExtensionMinutes: 8,
      reasonCodes,
      researchOnly: true,
      mayChangeLiveExits: false
    };
  }

  if (regime.includes('CHOPPY') || regime.includes('SIDEWAYS')) {
    reasonCodes.push('CHOPPY_MARKET_CAPTURE_QUICKLY');
    return {
      routineName: 'CHOP_QUICK_CAPTURE',
      partialExitPct: 60,
      partialAtR: 1.0,
      breakevenAtR: 0.75,
      trailMode: 'TIGHT_CAPTURE',
      trailDistanceStyle: 'TIGHT',
      runnerAllowed: false,
      maxExtensionMinutes: 0,
      reasonCodes,
      researchOnly: true,
      mayChangeLiveExits: false
    };
  }

  if (regime.includes('LOW_VOL') || volatility.includes('LOW') || volatility.includes('DEAD')) {
    reasonCodes.push('LOW_VOLATILITY_TIME_DECAY_DEFENSE');
    return {
      routineName: 'DEAD_MARKET_TIME_DECAY_DEFENSE',
      partialExitPct: 50,
      partialAtR: 0.9,
      breakevenAtR: 0.75,
      trailMode: 'TIME_DECAY_DEFENSE',
      trailDistanceStyle: 'TIGHT',
      runnerAllowed: false,
      maxExtensionMinutes: 0,
      reasonCodes,
      researchOnly: true,
      mayChangeLiveExits: false
    };
  }

  if (regime.includes('BULLISH_TREND') || regime.includes('BEARISH_TREND') || mandate === 'ASYMMETRIC' || mandate === 'EXCEPTIONAL') {
    reasonCodes.push('TREND_OR_ASYMMETRIC_RUNNER_ALLOWED');
    return {
      routineName: 'TREND_RUNNER',
      partialExitPct: 50,
      partialAtR: 1.5,
      breakevenAtR: 1.0,
      trailMode: 'LOOSE_RUNNER',
      trailDistanceStyle: 'WIDE',
      runnerAllowed: true,
      maxExtensionMinutes: 15,
      reasonCodes,
      researchOnly: true,
      mayChangeLiveExits: false
    };
  }

  return {
    routineName: 'NORMAL_DEFENSIVE',
    partialExitPct: 50,
    partialAtR: 1.5,
    breakevenAtR: 1.0,
    trailMode: 'PEAK_RATCHET',
    trailDistanceStyle: 'NORMAL',
    runnerAllowed: false,
    maxExtensionMinutes: 0,
    reasonCodes: ['UNKNOWN_CONTEXT_KEEP_CURRENT_EXIT_RESEARCH_ONLY'],
    researchOnly: true,
    mayChangeLiveExits: false
  };
}