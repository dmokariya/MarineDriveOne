import type { ActivePosition } from '../types.js';
import type { EmpiricalTradeOutcome } from './probabilityCalibrator.js';
import { isTrustedLearningOutcome } from './shadowEvidence.js';

export interface TargetFormula {
  version: 'OPTION_PREMIUM_MULTIPLIER_V1';
  multiplier: number;
  basisEntry: number;
  generatedTarget: number;
}
export interface TargetPlan {
  version: 'TARGET_PLAN_V1';
  source: 'SIGNAL_LEVELS_FORMULA_UNRECORDED' | 'OPTION_PREMIUM_MULTIPLIER_V1';
  formula: TargetFormula | null;
  entry: number | null;
  stop: number | null;
  target: number | null;
  direction: 'BUY' | 'SELL';
  intendedHoldingMinutes: number | null;
  targetInitialR: number | null;
}
const positive = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;
export function captureTargetPlan(entry: number, stop: number, target: number, direction: 'BUY' | 'SELL', minutes: number, formula?: TargetFormula): TargetPlan {
  const sign = direction === 'BUY' ? 1 : -1;
  const valid = positive(entry) && positive(stop) && positive(target) && sign * (entry - stop) > 0 && sign * (target - entry) > 0;
  const knownFormula = formula?.version === 'OPTION_PREMIUM_MULTIPLIER_V1' && positive(formula.multiplier) && positive(formula.basisEntry) && formula.generatedTarget === target;
  return {
    version: 'TARGET_PLAN_V1',
    source: knownFormula ? formula.version : 'SIGNAL_LEVELS_FORMULA_UNRECORDED',
    formula: knownFormula ? { ...formula } : null,
    entry: positive(entry) ? entry : null, stop: positive(stop) ? stop : null,
    target: positive(target) ? target : null, direction,
    intendedHoldingMinutes: positive(minutes) ? minutes : null,
    targetInitialR: valid ? +(Math.abs(target - entry) / Math.abs(entry - stop)).toFixed(4) : null
  };
}

// Local widened read surface: the US fork's protected EmpiricalTradeOutcome does
// not yet declare the (future) profitGivebackLearning metadata. Reading it via a
// structural cast keeps the report behavior identical without modifying the
// protected learning type.
type GivebackLearningOutcome = EmpiricalTradeOutcome & {
  profitGivebackLearning?: {
    targetReachability?: { observedTargetTouched?: boolean | null };
  };
};

export function measureTargetReachability(pos: ActivePosition, exitReason: string) {
  const plan = pos.entryTimeContext?.targetPlan;
  const peak = typeof pos.mfePct === 'number' && Number.isFinite(pos.mfePct) && pos.mfePct >= 0 ? pos.mfePct : null;
  const distancePct = plan && positive(plan.entry) && positive(plan.target) && positive(plan.targetInitialR)
    ? Math.abs(plan.target - plan.entry) / plan.entry * 100 : null;
  return {
    version: 'TARGET_REACHABILITY_V1' as const, researchOnly: true as const,
    plan: plan ?? null, exitReason,
    observationBasis: 'SAMPLED_LTP_DURING_ACTUAL_HOLD' as const,
    observedTargetTouched: peak !== null && distancePct !== null ? peak >= distancePct : null,
    // MFE alone cannot prove depth, fill, target/stop ordering or time of touch.
    executableTargetReached: null,
    targetReachedWithinIntendedHorizon: null,
    comparisonStatus: 'FULL_ENTRY_PATH_REQUIRED' as const
  };
}

/** Bounded, descriptive report only. No optimization or promotion decision. */
export function buildTargetReachabilityReport(outcomes: EmpiricalTradeOutcome[]) {
  const groups = new Map<string, { dimensions: string[]; total: number; trustedOutcomes: number; measured: number; touched: number; unknown: number }>();
  const rows = outcomes.slice(0, 5000);
  for (const o of rows) {
    const dimensions = [o.strategyVersion, o.underlying || o.symbol, o.expiryClass || 'UNKNOWN', o.marketRegime, o.tradingMode || 'UNKNOWN', isTrustedLearningOutcome(o) ? 'TRUSTED_OUTCOME_LTP_OBSERVATION' : 'UNTRUSTED_OBSERVATION'];
    const key = JSON.stringify(dimensions);
    const g = groups.get(key) || { dimensions, total: 0, trustedOutcomes: 0, measured: 0, touched: 0, unknown: 0 };
    g.total++;
    if (isTrustedLearningOutcome(o)) g.trustedOutcomes++;
    const touched = (o as GivebackLearningOutcome).profitGivebackLearning?.targetReachability?.observedTargetTouched;
    if (typeof touched !== 'boolean') g.unknown++;
    else { g.measured++; if (touched) g.touched++; }
    groups.set(key, g);
  }
  return {
    researchOnly: true as const, mayChangeExits: false as const,
    omittedRecords: Math.max(0, outcomes.length - rows.length),
    comparisonStatus: 'FULL_ENTRY_PATH_REQUIRED' as const,
    dimensionNames: ['strategy', 'instrument', 'expiry', 'regime', 'mode', 'outcomeEvidence'],
    groups: [...groups.values()].map(g => ({ ...g, observedTouchRatePct: g.measured ? 100 * g.touched / g.measured : null,
      evidenceTier: 'OBSERVATION_ONLY' as const }))
  };
}