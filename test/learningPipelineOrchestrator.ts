import assert from 'node:assert/strict';
import {
  buildLearningPipelineReport,
  shouldThrottlePipeline,
  pipelineRunDue,
  PIPELINE_DEFAULT_THROTTLE_MS
} from '../src/utils/learningPipelineOrchestrator';
import type { CapitalAllocationResearchReport, CapitalEfficiencyGroup } from '../src/utils/capitalAllocationResearch';
import type { LearningEligibility } from '../src/utils/learningEligibility';

const nowMs = Date.now();

// Throttle: at most one run per 5-minute window.
assert.equal(shouldThrottlePipeline(null, nowMs), false, 'no prior run is never throttled');
assert.equal(shouldThrottlePipeline(nowMs - 1000, nowMs), true, 'recent run is throttled');
assert.equal(shouldThrottlePipeline(nowMs - PIPELINE_DEFAULT_THROTTLE_MS - 1, nowMs), false, 'stale run is not throttled');
assert.equal(pipelineRunDue(nowMs - 1000, nowMs), false, 'pipelineRunDue inverts throttle');
assert.equal(pipelineRunDue(nowMs - PIPELINE_DEFAULT_THROTTLE_MS - 1, nowMs), true, 'pipelineRunDue allows stale run');

// Empty input is safe and read-only.
const empty = buildLearningPipelineReport({});
assert.equal(empty.researchOnly, true);
assert.equal(empty.mayAlterTrading, false);
assert.equal(empty.softPriorityAdjustments.length, 0);
assert.equal(empty.byStrategy.size, 0);
assert.deepEqual(empty.acrossAllResearch, {
  exitLearning: false,
  shadowBuckets: false,
  coverageFunnel: false,
  capitalAllocation: false
});

// Build a controllable STRATEGY group for gating/bounding tests.
function eligibility(mayInfluenceAutoTrader: boolean): LearningEligibility {
  return {
    mayInfluenceAutoTrader,
    mayInfluenceLive: false,
    status: mayInfluenceAutoTrader ? 'ELIGIBLE_RESEARCH_INPUT' : 'PROVISIONAL_SHADOW_ONLY',
    reasons: [],
    restrictedToObservedRegime: false,
    requiresOutOfSampleConfirmation: false
  };
}

function strategyGroup(key: string, mayInfluence: boolean, winRatePct: number): CapitalEfficiencyGroup {
  return {
    key,
    sampleSize: mayInfluence ? 120 : 40,
    evidenceTier: mayInfluence ? 'ELIGIBLE_FOR_RESEARCH_INPUT' : 'PROVISIONAL_SHADOW_ONLY',
    learningEligibility: eligibility(mayInfluence),
    hierarchyLevel: 'STRATEGY',
    uniqueTradingDays: 12,
    firstObservationDate: '2026-08-01',
    lastObservationDate: '2026-08-16',
    calendarSpanDays: 16,
    observationsByDay: {},
    observationsByRegime: {},
    observationsByVolatilityRegime: {},
    observationsByTimeBucket: {},
    observationsByExpiryContext: {},
    observationsByEventContext: {},
    maxSingleDayContributionPct: 8,
    unusualSessionTags: [],
    winRatePct,
    netExpectancyUSD: 100,
    expectancyPctOfCapital: 2,
    profitFactor: 1.4,
    avgR: 1,
    avgHoldingTimeMinutes: 30,
    returnOnCapitalPct: 5,
    returnOnCapitalPerHourPct: 10,
    expectancyPerRiskUSD: 1,
    avgMFE_INR: 100,
    avgMAE_INR: 40,
    drawdownContributionUSD: -20,
    slippageCostDragUSD: 2,
    capitalOccupancyMinutes: 30,
    mandateAnalysis: {
      strategyMandate: 'RESEARCH',
      mandateVersion: 'MANDATE_V1',
      researchRankWithinMandate: null,
      verdict: 'POSITIVE_RESEARCH',
      liveEligibleFromMandate: false,
      primaryEvidence: []
    },
    evidenceSummary: {
      version: 'x',
      researchOnly: true,
      mayAlterTrading: false,
      totalTrustedCount: 120,
      uniqueTradingDays: 12,
      calendarSpanDays: 16,
      maxSingleDayContributionPct: 8,
      regimeDistribution: {},
      volatilityDistribution: {},
      hasOutOfSampleConfirmation: true
    }
  } as CapitalEfficiencyGroup;
}

const fakeReport: CapitalAllocationResearchReport = {
  generatedAtMs: nowMs,
  groups: [
    strategyGroup('S1', true, 65),
    strategyGroup('S2', false, 80),
    strategyGroup('S3', true, 20)
  ],
  comparisons: {},
  mandateRankings: {},
  researchOnly: true,
  mayAlterTrading: false,
  evidenceSummary: {
    version: 'x',
    researchOnly: true,
    mayAlterTrading: false,
    totalTrustedCount: 0,
    uniqueTradingDays: 0,
    calendarSpanDays: 0,
    maxSingleDayContributionPct: 0,
    regimeDistribution: {},
    volatilityDistribution: {},
    hasOutOfSampleConfirmation: false
  }
};

const report = buildLearningPipelineReport({ capitalAllocation: fakeReport });
const byKey = new Map(report.softPriorityAdjustments.map(a => [a.key, a]));

// S1: eligible + strong win rate -> positive bounded nudge.
const s1 = byKey.get('alloc:S1')!;
assert.equal(s1.canInfluenceAutotrader, true);
assert.ok(s1.gsDelta > 0 && s1.gsDelta <= 8, `S1 delta within +bound, got ${s1.gsDelta}`);

// S2: NOT eligible -> NEVER nudged (soft selection never rewards ineligible).
const s2 = byKey.get('alloc:S2')!;
assert.equal(s2.canInfluenceAutotrader, false);
assert.equal(s2.gsDelta, 0, 'ineligible strategy gets no priority change');

// S3: eligible but weak -> negative bounded nudge (never eliminated).
const s3 = byKey.get('alloc:S3')!;
assert.equal(s3.canInfluenceAutotrader, true);
assert.ok(s3.gsDelta < 0 && s3.gsDelta >= -5, `S3 delta within -bound, got ${s3.gsDelta}`);

// Cross-check each bounded adjustment stays fully within [-5, +8].
for (const a of report.softPriorityAdjustments) {
  assert.ok(a.gsDelta >= -5 && a.gsDelta <= 8, `${a.key} delta bounded within [-5,+8]`);
}

// `mayAlterTrading` invariant is global.
assert.equal(report.mayAlterTrading, false);
assert.ok(report.version.length > 0);

console.log('Learning pipeline orchestrator (GG-FB-02/GG-LR-02): ' + report.softPriorityAdjustments.length + ' adjustments, 16 assertions passed.');
