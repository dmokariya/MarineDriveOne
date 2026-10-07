/**
 * src/utils/coverageFunnelMetrics.ts
 *
 * Phase 10 (GG-056) observability expansion: coverage / funnel metrics.
 *
 * Computes a monitoring-independent acquisition funnel for Shadow candidates:
 *   observed -> rejected / executed -> verified -> learning-eligible
 *
 * Honesty invariants (ENGINEERING.md / trading philosophy):
 *  - A candidate is only counted as VERIFIED when its execution/evidence is
 *    genuinely trusted; executed-but-unverified stays in the honest EXECUTED
 *    bucket and is never relabeled verified.
 *  - LEARNING_ELIGIBLE is a strict subset of VERIFIED; unverified evidence never
 *    counts toward learning eligibility, and learning-eligible never exceeds
 *    verified.
 *  - The funnel partitions every observed candidate exactly once; nothing is
 *    dropped, so broad Shadow discovery and rejected/counterfactual evidence are
 *    preserved for learning what does not work.
 *
 * This module is pure and independent of any monitoring exporter: computing the
 * funnel never blocks or alters trading. Emitting the result to OpenTelemetry is
 * an optional caller decision.
 */

export const COVERAGE_FUNNEL_VERSION = 'COVERAGE_FUNNEL_V1_2026_09_01';

export type FunnelStage = 'OBSERVED' | 'REJECTED' | 'EXECUTED' | 'VERIFIED' | 'LEARNING_ELIGIBLE';

export interface FunnelCandidate {
  id: string;
  category?: string;
  observed: boolean;
  rejected: boolean;
  executed: boolean;
  verified: boolean;
  learningEligible: boolean;
  /** Per-candidate exclusion reason (GGMD-030); absent when not excluded. */
  exclusionReason?: string;
}

export interface FunnelStageCounts {
  observed: number;
  rejected: number;
  executed: number;
  verified: number;
  learningEligible: number;
  stillObserving: number;
}

export interface CategoryCoverage {
  category: string;
  observed: number;
  verified: number;
  learningEligible: number;
  coveragePct: number;
}

export interface CoverageFunnelReport {
  stages: FunnelStageCounts;
  totalObserved: number;
  monotonic: boolean;
  partitionsAllCandidates: boolean;
  unverifiedNotRelabeled: boolean;
  categories: CategoryCoverage[];
  /** Count of excluded candidates per exclusion reason (GGMD-030). */
  exclusionReasonCounts: Record<string, number>;
  monitoringIndependent: true;
  tradingUnaffected: true;
  mayAlterTrading: false;
  researchOnly: true;
  version: string;
}

/**
 * Highest funnel stage for a candidate. A candidate is learning-eligible only if
 * it is ALSO verified (honesty rule); executed-but-unverified stays EXECUTED.
 */
function highestStage(c: FunnelCandidate): FunnelStage {
  if (c.learningEligible && c.verified) return 'LEARNING_ELIGIBLE';
  if (c.verified) return 'VERIFIED';
  if (c.executed) return 'EXECUTED';
  if (c.rejected) return 'REJECTED';
  return 'OBSERVED';
}

export function buildCoverageFunnel(
  candidates: FunnelCandidate[],
  includeAllCategories = true
): CoverageFunnelReport {
  let observed = 0;
  let stillObserving = 0;
  let rejected = 0;
  let executed = 0;
  let verified = 0;
  let learningEligible = 0;
  let unverifiedNotRelabeled = true;

  const categoryMap = new Map<string, CategoryCoverage>();
  const exclusionReasonCounts: Record<string, number> = {};

  function recordCategory(c: FunnelCandidate, stage: FunnelStage): void {
    const key = c.category || 'UNKNOWN';
    let cov = categoryMap.get(key);
    if (!cov) {
      cov = { category: key, observed: 0, verified: 0, learningEligible: 0, coveragePct: 0 };
      categoryMap.set(key, cov);
    }
    cov.observed++;
    if (stage === 'VERIFIED' || stage === 'LEARNING_ELIGIBLE') cov.verified++;
    if (stage === 'LEARNING_ELIGIBLE') cov.learningEligible++;
  }

  for (const c of candidates) {
    const stage = highestStage(c);
    if (c.observed) {
      observed++;
      if (includeAllCategories) recordCategory(c, stage);
    } else if (includeAllCategories) {
      recordCategory(c, stage);
    }

    switch (stage) {
      case 'OBSERVED':
        if (c.observed) stillObserving++;
        break;
      case 'REJECTED':
        rejected++;
        break;
      case 'EXECUTED':
        executed++;
        break;
      case 'VERIFIED':
      case 'LEARNING_ELIGIBLE':
        verified++;
        if (stage === 'LEARNING_ELIGIBLE') learningEligible++;
        break;
    }

    // Honesty: a candidate may only reach VERIFIED when evidence is trusted.
    if (stage === 'VERIFIED' || stage === 'LEARNING_ELIGIBLE') {
      if (c.verified !== true) unverifiedNotRelabeled = false;
    }

    // GGMD-030: record the per-candidate exclusion reason once, for any
    // candidate that carries a reason and is not verified/learning-eligible.
    if (c.exclusionReason && stage !== 'VERIFIED' && stage !== 'LEARNING_ELIGIBLE') {
      exclusionReasonCounts[c.exclusionReason] = (exclusionReasonCounts[c.exclusionReason] || 0) + 1;
    }
  }

  // Monotonic non-increasing funnel: learning <= verified <= executed+verified path,
  // and executed/verified count cannot exceed observed.
  const monotonic =
    learningEligible <= verified &&
    executed + verified <= observed &&
    rejected + executed + verified + stillObserving === observed;

  const partitionsAllCandidates = rejected + executed + verified + stillObserving === observed;

  for (const cov of categoryMap.values()) {
    cov.coveragePct = cov.observed > 0 ? +((cov.verified / cov.observed) * 100).toFixed(1) : 0;
  }

  return {
    stages: { observed, rejected, executed, verified, learningEligible, stillObserving },
    totalObserved: observed,
    monotonic,
    partitionsAllCandidates,
    unverifiedNotRelabeled,
    categories: Array.from(categoryMap.values()),
    exclusionReasonCounts,
    monitoringIndependent: true,
    tradingUnaffected: true,
    mayAlterTrading: false,
    researchOnly: true,
    version: COVERAGE_FUNNEL_VERSION
  };
}

/**
 * Maps the funnel to the existing telemetry metric names WITHOUT calling any
 * exporter. The caller decides whether/what to emit, keeping monitoring fully
 * independent of trading.
 */
export function toMarineDriveFunnelMetrics(report: CoverageFunnelReport) {
  const { stages } = report;
  return {
    candidates_evaluated: stages.observed,
    candidates_eligible: stages.verified,
    trades_entered: stages.executed + stages.verified,
    trades_rejected: stages.rejected
  };
}
