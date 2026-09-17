// src/utils/coverageFunnelSource.ts
// GGMD-030: production source for the verified-only coverage funnel.
//
// Bridges real recorded outcomes into the pure coverage-funnel model, reusing
// the canonical trust gate (`isTrustedLearningOutcome`) and per-reason exclusion
// classifier (`classifyOutcomeExclusionReason`) from shadowSampleProgress so the
// funnel's reason counts reconcile with the GG-005 sample counter exactly.
//
// Read-only: this module only classifies and counts already-recorded evidence.
// It never alters trading, execution, ranking, persistence, or learning.

import { buildCoverageFunnel, type CoverageFunnelReport, type FunnelCandidate } from './coverageFunnelMetrics.js';
import { isTrustedLearningOutcome } from './shadowEvidence.js';
import { classifyOutcomeExclusionReason } from './shadowSampleProgress.js';
import type { EmpiricalTradeOutcome } from './probabilityCalibrator.js';

/**
 * Map one recorded outcome into the funnel candidate model. Every outcome is
 * "observed" and "executed" (it closed). It is "verified" only when it passes
 * the canonical trust gate, and "learning eligible" only when additionally
 * trusted AUTO. Excluded outcomes carry their first applicable reason.
 */
function toFunnelCandidate(outcome: EmpiricalTradeOutcome): FunnelCandidate {
  const trusted = isTrustedLearningOutcome(outcome);
  const learningEligible = trusted && outcome.origin === 'AUTO';
  const reason = classifyOutcomeExclusionReason(outcome);
  return {
    id: outcome.id,
    category: outcome.category || outcome.marketRegime || 'UNKNOWN',
    observed: true,
    executed: true,
    rejected: false,
    verified: trusted,
    learningEligible,
    exclusionReason: trusted ? undefined : (reason ?? 'UNCLASSIFIED_EXCLUSION')
  };
}

/**
 * Build the verified-only coverage funnel from recorded outcomes. Returns the
 * pure report plus the funnel candidates so callers can surface per-candidate
 * reasons. Never mutates the input and never affects trading.
 */
export function buildCoverageFunnelFromOutcomes(
  outcomes: readonly EmpiricalTradeOutcome[]
): { report: CoverageFunnelReport; candidates: FunnelCandidate[] } {
  const candidates = outcomes.map(toFunnelCandidate);
  return { report: buildCoverageFunnel(candidates), candidates };
}
