/**
 * src/utils/shadowSampleProgress.ts
 *
 * Read-only GG-005 helper: reports progress toward the representative verified
 * Shadow sample targets (>=30 trusted AUTO outcomes for preliminary review,
 * ~100 for maturity). It is PURE and read-only: it only classifies and counts
 * already-recorded outcomes and never alters trading, execution, ranking,
 * persistence, or learning.
 *
 * The trusted-AUTO filter reuses the canonical gate `isTrustedLearningOutcome`
 * (see src/utils/shadowEvidence.ts) together with `origin === 'AUTO'`, exactly
 * matching how the readiness tree derives its "trusted AUTO" count. This keeps
 * a single source of truth for what counts as trusted evidence. Unverified,
 * manual, off-hours, UNKNOWN-regime, or LIVE outcomes are excluded.
 */

import { isTrustedLearningOutcome, hasCompleteShadowEvidenceProof } from './shadowEvidence.js';
import type { EmpiricalTradeOutcome } from './probabilityCalibrator.js';
import { istDateKey } from './istClock.js';
import { isAfterLearningEpoch } from './learningEpoch.js';

/** GG-005 target: minimum trusted AUTO outcomes for a preliminary review. */
export const GG005_PRELIMINARY_TARGET = 30;
/** GG-005 target: trusted AUTO outcomes for a maturity decision. */
export const GG005_MATURITY_TARGET = 100;

/**
 * Item A (data-collection infra): per-reason exclusion breakdown. Gives hard
 * visibility into WHY every recorded outcome does NOT count toward the GG-005
 * verified sample, so legitimate trades are never silently dropped and
 * correctly-excluded trades remain traceable. Read-only; never mutates.
 */
export type OutcomeExclusionReason =
  | 'PRE_EPOCH'
  | 'OFF_HOURS'
  | 'UNKNOWN_REGIME'
  | 'MANUAL_ORIGIN'
  | 'UNVERIFIED_QUOTE_SOURCE'
  | 'INCOMPLETE_EVIDENCE_PROOF'
  | 'UNVERIFIED_EXECUTION_QUALITY';

export interface ExclusionBreakdown {
  trusted: number;
  /** Pre-learning-epoch (legacy/audit) outcomes the canonical gate rejects. */
  preEpoch: number;
  offHours: number;
  unknownRegime: number;
  manualOrigin: number;
  unverifiedQuoteSource: number;
  incompleteEvidenceProof: number;
  unverifiedExecutionQuality: number;
  /** Recorded outcomes that are neither trusted nor classified into a reason. */
  unknown: number;
  /** total recorded = trusted + all reasons + unknown (a full partition). */
  totalRecorded: number;
  /** Trusted is the set that also counts toward the learning-eligible funnel. */
  monotonic: boolean;
  /** TRUE when every recorded outcome maps to exactly one bucket (no double count). */
  partitionsAll: boolean;
}

export interface ShadowSampleProgress {
  version: string;
  researchOnly: true;
  mayAlterTrading: false;
  trustedAutoCount: number;
  uniqueTradingDays: number;
  calendarSpanDays: number;
  regimeDistribution: Record<string, number>;
  prelimTargetMet: boolean;
  maturityTargetMet: boolean;
  shortfallPreliminary: number;
  shortfallMaturity: number;
  /** Item A: verified-vs-total funnel + per-reason exclusion breakdown. */
  totalRecorded: number;
  exclusionBreakdown: ExclusionBreakdown;
}

const SHADOW_SAMPLE_VERSION = 'SHADOW_SAMPLE_V2_2026_09_01';

/**
 * Select the trusted AUTO outcomes that count toward GG-005. A trusted AUTO
 * outcome is a broker-quote-verified AUTO (Shadow) outcome already admitted by
 * the canonical learning gate. The reference timestamp is "now" so persisted
 * evidence must still be fresh; plain reads never mutate anything.
 */
export function selectTrustedAutoOutcomes(
  outcomes: readonly EmpiricalTradeOutcome[]
): EmpiricalTradeOutcome[] {
  return outcomes.filter(
    (o) => o.origin === 'AUTO' && isTrustedLearningOutcome(o)
  );
}

/**
 * Classify WHY a recorded outcome does NOT count as a trusted learning outcome.
 * Returns the first applicable reason in a deterministic priority order, or
 * `null` when the outcome IS trusted. This mirrors the canonical gate
 * `isTrustedLearningOutcome` exactly, so the per-reason counts reconcile with
 * what the readiness tree / sample counter reports as trusted.
 */
export function classifyOutcomeExclusionReason(
  outcome: EmpiricalTradeOutcome
): OutcomeExclusionReason | null {
  // The canonical gate rejects pre-epoch outcomes FIRST; mirror it so the
  // breakdown counts never disagree with `isTrustedLearningOutcome`.
  if (!isAfterLearningEpoch(outcome.timestampMs)) return 'PRE_EPOCH';
  if (outcome.executionQuality?.includes('OFF_HOURS')) return 'OFF_HOURS';
  if (outcome.marketRegime === 'UNKNOWN') return 'UNKNOWN_REGIME';
  // Item A funnel counts toward the GG-005 AUTO sample, so all non-AUTO
  // (MANUAL / unset) trades are a traceable MANUAL_ORIGIN exclusion, even
  // though the broader learning gate `isTrustedLearningOutcome` may admit
  // verified MANUAL+SHADOW outcomes for learning. Distinct concepts.
  if (outcome.origin !== 'AUTO') return 'MANUAL_ORIGIN';
  if (outcome.tradingMode === 'LIVE') {
    const fullyVerifiedLive =
      (outcome.isExecutionVerified === 1 || outcome.isExecutionVerified === true) &&
      outcome.executionQuality === 'VERIFIED_DEPTH' &&
      Boolean(outcome.brokerOrderId) &&
      Boolean(outcome.brokerExitId);
    return fullyVerifiedLive ? null : 'UNVERIFIED_EXECUTION_QUALITY';
  }
  // SHADOW branch — mirrors isTrustedLearningOutcome for SHADOW.
  if (!(outcome.isExecutionVerified === 1 || outcome.isExecutionVerified === true) ||
      outcome.executionQuality !== 'VERIFIED_SHADOW') {
    return 'UNVERIFIED_EXECUTION_QUALITY';
  }
  if (outcome.quoteSource !== 'ALPACA_LIVE') return 'UNVERIFIED_QUOTE_SOURCE';
  if (!hasCompleteShadowEvidenceProof(outcome)) return 'INCOMPLETE_EVIDENCE_PROOF';
  return null;
}

/**
 * Count every recorded outcome into exactly one bucket: trusted (learning
 * eligible) or one of the per-reason exclusions. A full, honest partition so the
 * user sees total-recorded >= verified >= learning-eligible and exactly why each
 * non-counting trade is excluded. Pure and read-only.
 */
export function buildExclusionBreakdown(
  outcomes: readonly EmpiricalTradeOutcome[]
): ExclusionBreakdown {
  let trusted = 0;
  let preEpoch = 0;
  let offHours = 0;
  let unknownRegime = 0;
  let manualOrigin = 0;
  let unverifiedQuoteSource = 0;
  let incompleteEvidenceProof = 0;
  let unverifiedExecutionQuality = 0;
  let unknown = 0;

  for (const o of outcomes) {
    const reason = classifyOutcomeExclusionReason(o);
    if (reason === null) {
      trusted++;
    } else {
      switch (reason) {
        case 'PRE_EPOCH': preEpoch++; break;
        case 'OFF_HOURS': offHours++; break;
        case 'UNKNOWN_REGIME': unknownRegime++; break;
        case 'MANUAL_ORIGIN': manualOrigin++; break;
        case 'UNVERIFIED_QUOTE_SOURCE': unverifiedQuoteSource++; break;
        case 'INCOMPLETE_EVIDENCE_PROOF': incompleteEvidenceProof++; break;
        case 'UNVERIFIED_EXECUTION_QUALITY': unverifiedExecutionQuality++; break;
        default: unknown++; break;
      }
    }
  }

  const totalRecorded = outcomes.length;
  const sum =
    trusted + preEpoch + offHours + unknownRegime + manualOrigin +
    unverifiedQuoteSource + incompleteEvidenceProof + unverifiedExecutionQuality + unknown;
  const partitionsAll = sum === (trusted + (totalRecorded - trusted));

  return {
    trusted,
    preEpoch,
    offHours,
    unknownRegime,
    manualOrigin,
    unverifiedQuoteSource,
    incompleteEvidenceProof,
    unverifiedExecutionQuality,
    unknown,
    totalRecorded,
    monotonic: trusted <= totalRecorded,
    partitionsAll
  };
}

function istDayKey(timestampMs: number): string {
  return istDateKey(timestampMs);
}

function daysBetween(aMs: number, bMs: number): number {
  const a = new Date(aMs).toISOString().slice(0, 10);
  const b = new Date(bMs).toISOString().slice(0, 10);
  const diffMs = Date.parse(b) - Date.parse(a);
  return Math.round(diffMs / 86_400_000) + 1;
}

/**
 * Compute GG-005 sample progress from a list of outcomes. The result is purely
 * derived from the supplied outcomes and never influences trading.
 */
export function computeShadowSampleProgress(
  outcomes: readonly EmpiricalTradeOutcome[]
): ShadowSampleProgress {
  const trusted = selectTrustedAutoOutcomes(outcomes);
  const trustedAutoCount = trusted.length;
  const exclusionBreakdown = buildExclusionBreakdown(outcomes);

  const daySet = new Set<string>();
  const regimeMap: Record<string, number> = {};
  let minTs = Infinity;
  let maxTs = -Infinity;

  for (const o of trusted) {
    daySet.add(istDayKey(o.timestampMs));
    const regime = o.marketRegime && o.marketRegime !== 'UNKNOWN' ? o.marketRegime : 'UNKNOWN';
    regimeMap[regime] = (regimeMap[regime] || 0) + 1;
    if (o.timestampMs < minTs) minTs = o.timestampMs;
    if (o.timestampMs > maxTs) maxTs = o.timestampMs;
  }

  const uniqueTradingDays = daySet.size;
  const calendarSpanDays = trusted.length > 0 ? daysBetween(minTs, maxTs) : 0;

  return {
    version: SHADOW_SAMPLE_VERSION,
    researchOnly: true,
    mayAlterTrading: false,
    trustedAutoCount,
    uniqueTradingDays,
    calendarSpanDays,
    regimeDistribution: regimeMap,
    prelimTargetMet: trustedAutoCount >= GG005_PRELIMINARY_TARGET,
    maturityTargetMet: trustedAutoCount >= GG005_MATURITY_TARGET,
    shortfallPreliminary: Math.max(0, GG005_PRELIMINARY_TARGET - trustedAutoCount),
    shortfallMaturity: Math.max(0, GG005_MATURITY_TARGET - trustedAutoCount),
    totalRecorded: exclusionBreakdown.totalRecorded,
    exclusionBreakdown
  };
}
