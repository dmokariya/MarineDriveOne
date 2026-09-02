import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  evaluateChallengerPromotion,
  applyExplicitApproval,
  CHALLENGER_EVALUATION_VERSION
} from '../src/utils/championEvaluation.js';

function fullEvidence(overrides: Record<string, unknown> = {}) {
  return {
    modelId: 'CHALLENGER_TEST_A',
    name: 'Test Challenger A',
    sampleSizeN: 45,
    uniqueTradingDays: 12,
    calendarSpanDays: 20,
    maxSingleDayContributionPct: 25,
    netExpectancyR: 0.35,
    netProfitINR: 15000,
    hasOutOfSampleConfirmation: true,
    outOfSampleExpectancyR: 0.3,
    outOfSampleNetProfitINR: 8000,
    walkForwardEfficiencyPct: 72,
    maxDrawdownPct: 8,
    championNetExpectancyR: 0.2,
    championMaxDrawdownPct: 6.5,
    ...overrides
  };
}

test('challenger meeting all gates is eligible for approval but never auto-promotes', () => {
  const decision = evaluateChallengerPromotion(fullEvidence(), 2);
  assert.equal(decision.decision, 'CHALLENGER_ELIGIBLE_FOR_APPROVAL');
  assert.equal(decision.checklist.overallEligibleForApproval, true);
  assert.equal(decision.wouldReplaceChampion, false, 'no implicit promotion before explicit approval');
  assert.equal(decision.approvalState, 'NOT_SUBMITTED');
  assert.equal(decision.explicitApprovalRequired, true);
  assert.equal(decision.version, CHALLENGER_EVALUATION_VERSION);
});

test('explicit approval is the only path to mark for replacement', () => {
  const base = evaluateChallengerPromotion(fullEvidence(), 2);
  const approved = applyExplicitApproval(base, true);
  assert.equal(approved.approvalState, 'APPROVED');
  assert.equal(approved.wouldReplaceChampion, true);
});

test('explicit rejection keeps champion as active ranking', () => {
  const base = evaluateChallengerPromotion(fullEvidence(), 2);
  const rejected = applyExplicitApproval(base, false);
  assert.equal(rejected.approvalState, 'REJECTED');
  assert.equal(rejected.wouldReplaceChampion, false);
});

test('a non-eligible challenger can never be approved', () => {
  const base = evaluateChallengerPromotion(fullEvidence({ hasOutOfSampleConfirmation: false }), 2);
  assert.equal(base.decision, 'RETAIN_CHAMPION');
  assert.equal(base.checklist.overallEligibleForApproval, false);
  const approved = applyExplicitApproval(base, true);
  assert.equal(approved.wouldReplaceChampion, false, 'approval cannot force a non-eligible promotion');
  assert.equal(approved.approvalState, 'REJECTED');
});

test('missing out-of-sample confirmation blocks eligibility', () => {
  const decision = evaluateChallengerPromotion(fullEvidence({ hasOutOfSampleConfirmation: false }), 2);
  assert.equal(decision.checklist.outOfSampleConfirmedPassed, false);
  assert.equal(decision.checklist.overallEligibleForApproval, false);
});

test('insufficient multi-day evidence blocks eligibility', () => {
  const decision = evaluateChallengerPromotion(
    fullEvidence({ uniqueTradingDays: 3, calendarSpanDays: 5, maxSingleDayContributionPct: 60 }),
    2
  );
  assert.equal(decision.checklist.multiDayEvidencePassed, false);
  assert.equal(decision.checklist.overallEligibleForApproval, false);
});

test('challenger that does not outperform the champion stays in shadow', () => {
  const decision = evaluateChallengerPromotion(fullEvidence({ netExpectancyR: 0.1, championNetExpectancyR: 0.3 }), 2);
  assert.equal(decision.checklist.outperformsChampion, false);
  assert.equal(decision.checklist.overallEligibleForApproval, false);
  assert.equal(decision.decision, 'RETAIN_CHAMPION');
});

test('excessive drawdown blocks eligibility', () => {
  const decision = evaluateChallengerPromotion(fullEvidence({ maxDrawdownPct: 35 }), 2);
  assert.equal(decision.checklist.drawdownAcceptable, false);
  assert.equal(decision.checklist.overallEligibleForApproval, false);
});

test('learning eligibility gate is surfaced on the decision', () => {
  const decision = evaluateChallengerPromotion(fullEvidence(), 2);
  assert.equal(decision.learningEligibility.mayInfluenceLive, false, 'learning never auto-promotes to live');
});
