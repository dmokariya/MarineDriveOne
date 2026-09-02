import assert from 'node:assert/strict';
import {
  buildExceptionalManagementPolicy,
  buildExceptionalOutcomeProvenance,
  classifyOpportunity
} from '../src/utils/exceptionalOpportunity.js';

function testOrdinaryTradeRemainsNormal() {
  const result = classifyOpportunity({
    rvol: 1.1,
    goldenGateScore: 62,
    spreadPct: 0.4,
    marketRegime: 'UNKNOWN',
    isExecutionVerified: true,
    liquidityVerified: true
  });
  assert.equal(result.classification, 'NORMAL');
  assert.equal(result.exceptionalManagementAllowed, false);
  assert.equal(result.shouldHaltTrading, false);
}

function testStrongDoesNotAutomaticallyBecomeExceptional() {
  const result = classifyOpportunity({
    rvol: 2.2,
    goldenGateScore: 83,
    spreadPct: 0.35,
    marketRegime: 'BULLISH_TREND',
    isExecutionVerified: true,
    liquidityVerified: true
  });
  assert.equal(result.classification, 'STRONG');
  assert.equal(result.exceptionalManagementAllowed, false);
}

function testExceptionalRequiresMultipleVerifiedConditions() {
  const result = classifyOpportunity({
    rvol: 2.8,
    goldenGateScore: 91,
    spreadPct: 0.22,
    marketRegime: 'TREND_EXPANSION',
    breakoutStrengthPct: 1.4,
    relativeStrengthRatio: 1.08,
    breadthScore: 68,
    eventState: 'EVENT_ACTIVE',
    isExecutionVerified: true,
    liquidityVerified: true
  });
  assert.equal(result.classification, 'EXCEPTIONAL_CANDIDATE');
  assert.equal(result.exceptionalManagementAllowed, true);
  assert.ok(result.reasons.length >= 5);
}

function testEventActiveAloneDoesNotHaltOrPromote() {
  const result = classifyOpportunity({
    eventState: 'EVENT_ACTIVE',
    isExecutionVerified: true,
    liquidityVerified: true,
    spreadPct: 0.3
  });
  assert.equal(result.eventState, 'EVENT_ACTIVE');
  assert.equal(result.shouldHaltTrading, false);
  assert.notEqual(result.classification, 'EXCEPTIONAL_CANDIDATE');
}

function testBadExecutionDataBlocksExceptionalManagement() {
  const result = classifyOpportunity({
    rvol: 3,
    goldenGateScore: 95,
    spreadPct: 0.2,
    marketRegime: 'TREND_EXPANSION',
    breakoutStrengthPct: 1.5,
    eventState: 'EVENT_ACTIVE',
    isExecutionVerified: false,
    liquidityVerified: false
  });
  assert.notEqual(result.classification, 'EXCEPTIONAL_CANDIDATE');
  assert.equal(result.exceptionalManagementAllowed, false);
}

function testRunnerPolicyRequiresProtectiveStopAndIsBounded() {
  const withoutStop = buildExceptionalManagementPolicy({
    classification: 'EXCEPTIONAL_CANDIDATE',
    exceptionalManagementAllowed: true,
    stopLossPrice: 0,
    maxAllowedMins: 12
  });
  assert.equal(withoutStop.enabled, false);
  assert.equal(withoutStop.protectiveStopRequired, true);

  const withStop = buildExceptionalManagementPolicy({
    classification: 'EXCEPTIONAL_CANDIDATE',
    exceptionalManagementAllowed: true,
    stopLossPrice: 95,
    maxAllowedMins: 24
  });
  assert.equal(withStop.enabled, true);
  assert.equal(withStop.protectiveStopPresent, true);
  assert.ok(withStop.maxExtensionMins <= 30);
}

function testEvidenceProvenanceIsRecorded() {
  const classification = classifyOpportunity({
    rvol: 3,
    goldenGateScore: 92,
    spreadPct: 0.2,
    marketRegime: 'TREND_EXPANSION',
    breakoutStrengthPct: 1.5,
    breadthScore: 70,
    eventState: 'POST_EVENT',
    isExecutionVerified: true,
    liquidityVerified: true
  });
  const policy = buildExceptionalManagementPolicy({
    classification: classification.classification,
    exceptionalManagementAllowed: classification.exceptionalManagementAllowed,
    stopLossPrice: 100,
    maxAllowedMins: 12
  });
  const provenance = buildExceptionalOutcomeProvenance({ classification, policy });
  assert.equal(provenance.opportunityClassification, 'EXCEPTIONAL_CANDIDATE');
  assert.equal(provenance.eventState, 'POST_EVENT');
  assert.equal(provenance.exceptionalManagementActivated, true);
  assert.equal(provenance.exceptionalRunnerPolicy?.protectiveStopRequired, true);
}

testOrdinaryTradeRemainsNormal();
testStrongDoesNotAutomaticallyBecomeExceptional();
testExceptionalRequiresMultipleVerifiedConditions();
testEventActiveAloneDoesNotHaltOrPromote();
testBadExecutionDataBlocksExceptionalManagement();
testRunnerPolicyRequiresProtectiveStopAndIsBounded();
testEvidenceProvenanceIsRecorded();

console.log('exceptionalOpportunity tests passed');
