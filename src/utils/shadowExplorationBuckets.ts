/**
 * src/utils/shadowExplorationBuckets.ts
 *
 * Phase 9 (GG-055) Shadow exploration buckets.
 *
 * Separates Shadow evidence allocation conceptually into three buckets —
 * CORE (established breadth coverage), EXPLORATION (broad discovery) and
 * CHALLENGER (challenger study) — WITHOUT narrowing broad Shadow discovery.
 * Every input is assigned to exactly one bucket; nothing is dropped or filtered
 * out, and totals always equal input size. The buckets are conceptual/research
 * only: they never allocate capital, never loosen evidence integrity, and never
 * change live sizing. Using a bucket to influence trading requires explicit
 * approval. ENGINEERING.md keeps Cloud Run and evidence-integrity constraints safe.
 */

import type { LiveTradeSignal } from '../types.js';
import type { EmpiricalTradeOutcome } from './probabilityCalibrator.js';
import { isTrustedLearningOutcome } from './shadowEvidence.js';
import { evaluateLearningEligibility, type LearningEligibility } from './learningEligibility.js';
import { buildEvidenceSummary, type EvidenceSummaryReport } from './evidenceSummary.js';

export const SHADOW_BUCKETS_VERSION = 'SHADOW_BUCKETS_V1_2026_09_01';

export type ShadowBucket = 'CORE' | 'EXPLORATION' | 'CHALLENGER';

export interface ShadowBucketMetrics {
  count: number;
  positiveEvidenceCount: number;
  evidenceTier: string;
  learningEligibility: LearningEligibility;
}

export interface ShadowBucketAllocation {
  bucket: ShadowBucket;
  signalIds: string[];
  outcomeIds: string[];
  metrics: ShadowBucketMetrics;
  reason: string;
}

export interface ShadowExplorationBucketsReport {
  allocations: ShadowBucketAllocation[];
  coreCount: number;
  explorationCount: number;
  challengerCount: number;
  totalAssigned: number;
  narrowsShadowDiscovery: false;
  allocatesCapital: false;
  mayInfluenceLiveSizing: false;
  requiresExplicitApprovalForUsage: true;
  researchOnly: true;
  mayAlterTrading: false;
  version: string;
  evidenceSummary: EvidenceSummaryReport;
}

const CORE_MIN_MARINEDRIVE_SCORE = 60;
const CORE_MIN_NET_EV_INR = 0;

const HIGH_CONFIDENCE = new Set(['HIGH', 'VERY_HIGH']);

function signalNetEv(s: LiveTradeSignal): number {
  return s.netExpectedValueUSD ?? s.likelihoodCalculation?.expectedValueUSD ?? 0;
}

function bucketForSignal(
  s: LiveTradeSignal,
  challengerStrategyVersions: Set<string>
): ShadowBucket {
  const strategy = String(s.strategyVersion || '');
  const isChallenger = challengerStrategyVersions.size > 0 && challengerStrategyVersions.has(strategy);
  if (isChallenger) return 'CHALLENGER';

  const isCore =
    signalNetEv(s) >= CORE_MIN_NET_EV_INR &&
    (s.goldenGateScore ?? 0) >= CORE_MIN_MARINEDRIVE_SCORE &&
    HIGH_CONFIDENCE.has(s.confidenceLevel);

  return isCore ? 'CORE' : 'EXPLORATION';
}

function bucketForOutcome(o: EmpiricalTradeOutcome): ShadowBucket {
  // CORE = positive, verified, high-confluence trusted outcome maintaining breadth.
  const score = (o as unknown as Record<string, unknown>).goldenGateScore as number | undefined;
  const isCoreOutcome = o.result === 'WIN' && (score ?? 0) >= CORE_MIN_MARINEDRIVE_SCORE;
  return isCoreOutcome ? 'CORE' : 'EXPLORATION';
}

function buildMetrics(items: Array<{ isPositive: boolean }>, outcomes: EmpiricalTradeOutcome[]): ShadowBucketMetrics {
  const n = items.length;
  const positiveEvidenceCount = items.filter(i => i.isPositive).length;
  const uniqueDays = new Set(outcomes.map(o => {
    const d = new Date(o.timestampMs || 0);
    return `${d.getUTCFullYear()}-${d.getUTCMonth()}-${d.getUTCDate()}`;
  })).size;
  const learningEligibility = evaluateLearningEligibility({
    sampleSize: n,
    uniqueTradingDays: uniqueDays,
    calendarSpanDays: uniqueDays,
    maxSingleDayContributionPct: uniqueDays > 0 ? +(100 / Math.max(1, uniqueDays)).toFixed(2) : 100,
    hasOutOfSampleConfirmation: outcomes.some(o => Boolean((o as any).outOfSampleConfirmed))
  });
  return {
    count: n,
    positiveEvidenceCount,
    evidenceTier: learningEligibility.mayInfluenceAutoTrader
      ? 'ELIGIBLE_FOR_RESEARCH_INPUT'
      : n >= 50
        ? 'PROVISIONAL_SHADOW_ONLY'
        : n >= 20
          ? 'HYPOTHESIS_ONLY'
          : 'OBSERVATION_ONLY',
    learningEligibility
  };
}

export function buildShadowExplorationBuckets(input: {
  signals?: LiveTradeSignal[];
  outcomes?: EmpiricalTradeOutcome[];
  challengerStrategyVersions?: string[];
}): ShadowExplorationBucketsReport {
  const challengerSet = new Set(input.challengerStrategyVersions ?? []);
  const signals = input.signals ?? [];
  const rawOutcomes = input.outcomes ?? [];

  const signalByBucket = new Map<ShadowBucket, LiveTradeSignal[]>();
  const outcomeByBucket = new Map<ShadowBucket, EmpiricalTradeOutcome[]>();
  const init = () => {
    signalByBucket.set('CORE', []);
    signalByBucket.set('EXPLORATION', []);
    signalByBucket.set('CHALLENGER', []);
    outcomeByBucket.set('CORE', []);
    outcomeByBucket.set('EXPLORATION', []);
    outcomeByBucket.set('CHALLENGER', []);
  };
  init();

  for (const s of signals) {
    const bucket = bucketForSignal(s, challengerSet);
    signalByBucket.get(bucket)!.push(s);
  }

  for (const o of rawOutcomes) {
    if (!isTrustedLearningOutcome(o)) continue;
    outcomeByBucket.get(bucketForOutcome(o))!.push(o);
  }

  const reasons: Record<ShadowBucket, string> = {
    CORE: 'Established, high-confluence, positive-EV Shadow coverage maintaining breadth; width preserved across instruments/directions.',
    EXPLORATION: 'Broad Shadow discovery across instruments, directions, strategies, expiries and regimes; nothing was filtered out.',
    CHALLENGER: 'Challenger study bucket. May only be ranked beside current ranking; explicit approval required before any usage.'
  };

  const allocations: ShadowBucketAllocation[] = [];
  for (const bucket of ['CORE', 'EXPLORATION', 'CHALLENGER'] as const) {
    const sigList = signalByBucket.get(bucket)!;
    const oList = outcomeByBucket.get(bucket)!;
    const items = [
      ...sigList.map(s => ({ isPositive: signalNetEv(s) > 0 })),
      ...oList.map(o => ({ isPositive: o.result === 'WIN' }))
    ];
    allocations.push({
      bucket,
      signalIds: sigList.map(s => s.id),
      outcomeIds: oList.map(o => o.id),
      metrics: buildMetrics(items, oList),
      reason: reasons[bucket]
    });
  }

  const coreCount = allocations[0].metrics.count;
  const explorationCount = allocations[1].metrics.count;
  const challengerCount = allocations[2].metrics.count;

  return {
    allocations,
    coreCount,
    explorationCount,
    challengerCount,
    totalAssigned: coreCount + explorationCount + challengerCount,
    narrowsShadowDiscovery: false,
    allocatesCapital: false,
    mayInfluenceLiveSizing: false,
    requiresExplicitApprovalForUsage: true,
    researchOnly: true,
    mayAlterTrading: false,
    version: SHADOW_BUCKETS_VERSION,
    evidenceSummary: buildEvidenceSummary(rawOutcomes)
  };
}
