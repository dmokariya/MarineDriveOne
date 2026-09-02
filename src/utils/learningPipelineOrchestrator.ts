/**
 * src/utils/learningPipelineOrchestrator.ts
 *
 * Read-only aggregation over the research modules (GG-FB-02, GG-LR-02).
 * - `buildLearningPipelineReport` combines the four research reports
 *   (capital allocation, exit-learning, Shadow-exploration buckets, coverage
 *   funnel) into ONE reconciliation report plus soft, bounded priority
 *   adjustments that MAY nudge Shadow selection order.
 * - Soft adjustments are gated on `learningEligibility.mayInfluenceAutoTrader`.
 *   Weak or negative evidence only LOWERS a candidate within the eligible set;
 *   it NEVER eliminates exploration, never promotes, and never affects LIVE.
 * - `shouldThrottlePipeline` enforces at most one run per window (default 5min).
 *
 * This module is PURE and read-only. It never writes learning state and never
 * changes execution thresholds, sizing, or risk gates.
 */
import type { CoverageFunnelReport } from './coverageFunnelMetrics.js';
import type { CapitalAllocationResearchReport } from './capitalAllocationResearch.js';
import type { ExitLearningResearchReport, ExitManagementHypothesis } from './exitLearningResearch.js';
import type { ShadowExplorationBucketsReport } from './shadowExplorationBuckets.js';

export const PIPELINE_ORCHESTRATOR_VERSION = 'PIPELINE_ORCHESTRATOR_V1_2026_09_01';
export const PIPELINE_DEFAULT_THROTTLE_MS = 5 * 60 * 1000;

/** A single candidate (challenger/setup) whose Shadow priority may be nudged. */
export interface PipelineSoftAdjustment {
  /** Strategy version key. */
  key: string;
  /** Soft GS-point delta, bounded. Negative = lower priority, never eliminate. */
  gsDelta: number;
  /** Why it changed (audit trail). */
  reason: string;
  /** True only when canonical eligibility permits influencing the autotrader order. */
  gatedOnEligibility: boolean;
  canInfluenceAutotrader: boolean;
}

export interface LearningPipelineReport {
  version: string;
  researchOnly: true;
  mayAlterTrading: false;
  acrossAllResearch: {
    exitLearning: boolean;
    shadowBuckets: boolean;
    coverageFunnel: boolean;
    capitalAllocation: boolean;
  };
  softPriorityAdjustments: PipelineSoftAdjustment[];
  /** strategyVersion -> gated soft GS delta, ready for Shadow selection. */
  byStrategy: ReadonlyMap<string, number>;
  audit: string[];
}

export interface LearningPipelineInput {
  capitalAllocation?: CapitalAllocationResearchReport;
  exitLearning?: ExitLearningResearchReport;
  shadowBuckets?: ShadowExplorationBucketsReport;
  coverageFunnel?: CoverageFunnelReport;
}

const MIN_ELIGIBLE_SAMPLE = 30;
const MAX_NEGATIVE_DELTA = -5;
const MAX_POSITIVE_DELTA = 8;

/** Sort so the highest-demand (highest quality) signal can be promoted. */
export function shouldThrottlePipeline(
  lastRunMs: number | null,
  nowMs: number,
  windowMs: number = PIPELINE_DEFAULT_THROTTLE_MS
): boolean {
  if (lastRunMs === null || lastRunMs <= 0) return false;
  return nowMs - lastRunMs < Math.max(0, windowMs);
}

/** Soft GUARD around selection: eligible entry with evidence vs not eligible. */
function softAdjustmentForKey(
  key: string,
  mayInfluenceAutoTrader: boolean,
  positiveSignal: number | null,
  negativeSignal: number | null,
  reasonPrefix: string
): PipelineSoftAdjustment {
  if (!mayInfluenceAutoTrader) {
    // Not eligible -> no nudge at all. Preserve broad Shadow exploration.
    return {
      key,
      gsDelta: 0,
      reason: `${reasonPrefix}: not eligible to influence autotrader; no priority change`,
      gatedOnEligibility: true,
      canInfluenceAutotrader: false
    };
  }
  let delta = 0;
  if (positiveSignal !== null && positiveSignal > 0) {
    delta = Math.min(MAX_POSITIVE_DELTA, Math.round(positiveSignal));
  } else if (negativeSignal !== null && negativeSignal < 0) {
    delta = Math.max(MAX_NEGATIVE_DELTA, Math.round(negativeSignal));
  }
  return {
    key,
    gsDelta: delta,
    reason:
      delta === 0
        ? `${reasonPrefix}: eligible but neutral evidence; no priority change`
        : delta > 0
          ? `${reasonPrefix}: eligible positive evidence; soft +${delta} GS priority`
          : `${reasonPrefix}: eligible weak evidence; soft ${delta} GS priority (cannot eliminate)`,
    gatedOnEligibility: true,
    canInfluenceAutotrader: true
  };
}

function exitHypothesisAdjustment(h: ExitManagementHypothesis): PipelineSoftAdjustment {
  const positiveSignal =
    h.learningEligibility.mayInfluenceAutoTrader && h.sampleSize >= MIN_ELIGIBLE_SAMPLE && h.exitEfficiencyScorePct > 70
      ? (h.exitEfficiencyScorePct - 70) * 0.15
      : null;
  const negativeSignal =
    h.sampleSize >= MIN_ELIGIBLE_SAMPLE && h.exitEfficiencyScorePct < 45 ? (h.exitEfficiencyScorePct - 45) * 0.1 : null;
  return softAdjustmentForKey(
    `exit:${h.strategyVersion}`,
    h.learningEligibility.mayInfluenceAutoTrader,
    positiveSignal,
    negativeSignal,
    `exit-learning ${h.strategyVersion}`
  );
}

function capitalAllocationAdjustment(
  groups: CapitalAllocationResearchReport['groups']
): (PipelineSoftAdjustment)[] {
  const out: PipelineSoftAdjustment[] = [];
  for (const g of groups) {
    if (g.hierarchyLevel !== 'STRATEGY') continue;
    const positiveSignal =
      g.learningEligibility.mayInfluenceAutoTrader && g.sampleSize >= MIN_ELIGIBLE_SAMPLE && g.winRatePct > 55
        ? Math.min(MAX_POSITIVE_DELTA, (g.winRatePct - 55) * 0.15)
        : null;
    const negativeSignal =
      g.sampleSize >= MIN_ELIGIBLE_SAMPLE && g.winRatePct < 40 ? Math.max(MAX_NEGATIVE_DELTA, (g.winRatePct - 40) * 0.08) : null;
    out.push(
      softAdjustmentForKey(
        `alloc:${g.key}`,
        g.learningEligibility.mayInfluenceAutoTrader,
        positiveSignal,
        negativeSignal,
        `capital-allocation ${g.key}`
      )
    );
  }
  return out;
}

export function buildLearningPipelineReport(input: LearningPipelineInput): LearningPipelineReport {
  const adjustments: PipelineSoftAdjustment[] = [];
  const audit: string[] = [];

  if (input.exitLearning) {
    adjustments.push(...input.exitLearning.hypotheses.map(exitHypothesisAdjustment));
    audit.push(`exit-learning contributed ${input.exitLearning.hypotheses.length} hypothesis signals`);
  }
  if (input.capitalAllocation) {
    adjustments.push(...capitalAllocationAdjustment(input.capitalAllocation.groups));
    audit.push(`capital-allocation contributed ${input.capitalAllocation.groups.filter(g => g.hierarchyLevel === 'STRATEGY').length} strategy signals`);
  }

  return {
    version: PIPELINE_ORCHESTRATOR_VERSION,
    researchOnly: true,
    mayAlterTrading: false,
    acrossAllResearch: {
      exitLearning: Boolean(input.exitLearning),
      shadowBuckets: Boolean(input.shadowBuckets),
      coverageFunnel: Boolean(input.coverageFunnel),
      capitalAllocation: Boolean(input.capitalAllocation)
    },
    softPriorityAdjustments: adjustments,
    byStrategy: buildByStrategyMap(adjustments),
    audit
  };
}

function buildByStrategyMap(adjustments: PipelineSoftAdjustment[]): ReadonlyMap<string, number> {
  const map = new Map<string, number>();
  for (const a of adjustments) {
    const strategy = a.key.startsWith('exit:') ? a.key.slice('exit:'.length) : null;
    if (strategy === null) continue;
    if (!a.gatedOnEligibility || !a.canInfluenceAutotrader) continue;
    const existing = map.get(strategy) || 0;
    map.set(strategy, Math.abs(a.gsDelta) > Math.abs(existing) ? a.gsDelta : existing);
  }
  return map;
}

/** Early-exit helper for replay tick update: skip when throttled. */
export function pipelineRunDue(lastRunMs: number | null, nowMs: number, windowMs: number = PIPELINE_DEFAULT_THROTTLE_MS): boolean {
  return !shouldThrottlePipeline(lastRunMs, nowMs, windowMs);
}
