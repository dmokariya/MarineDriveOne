import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { calibrateStrategyProbability, clearStoredEmpiricalOutcomes, recordEmpiricalOutcome } from '../src/utils/probabilityCalibrator.js';
import { isTrustedLearningOutcome } from '../src/utils/shadowEvidence.js';
import { isForwardLearningEligible } from '../src/utils/forwardEvidenceGuard.js';
import {
  DEFAULT_LEARNING_EPOCH_STARTED_AT_MS,
  LEARNING_EPOCH_ID,
  activeLearningEpochStartMs,
  resetLearningEpochForTests,
  setLearningEpochForTests
} from '../src/utils/learningEpoch.js';
import { isCompatibleSeedGeneration } from '../server/quantMemorySnapshot.js';
import { trustedCohortRows } from '../server/marineDriveBrainStore.js';
import { computeCohortEdgeGates } from '../src/utils/cohortEdgeGate.js';

const EPOCH = Date.parse('2030-01-01T00:00:00.000Z');

function liveOutcome(over: Record<string, unknown> = {}) {
  return {
    id: 'epoch-live-1',
    strategyVersion: 'EPOCH_TEST_V1',
    symbol: 'SPY',
    category: 'EQUITY_INTRADAY',
    marketRegime: 'BULLISH_TREND',
    timeBucket: 'OPENING_ORB',
    entryPrice: 100,
    exitPrice: 101,
    quantity: 1,
    grossPnlUSD: 1,
    netPnlUSD: 1,
    rMultiple: 1,
    costsUSD: 0,
    result: 'WIN',
    timestampMs: EPOCH + 1000,
    tradingMode: 'LIVE',
    isExecutionVerified: 1,
    executionQuality: 'VERIFIED_DEPTH',
    brokerOrderId: 'broker-entry-1',
    brokerExitId: 'broker-exit-1',
    origin: 'AUTO',
    quoteSource: 'ALPACA_LIVE',
    ...over
  } as any;
}

test('the epoch is a fixed durable constant, not derived from wall-clock time', () => {
  setLearningEpochForTests(null);
  assert.equal(activeLearningEpochStartMs(), DEFAULT_LEARNING_EPOCH_STARTED_AT_MS);
  assert.ok(Number.isFinite(DEFAULT_LEARNING_EPOCH_STARTED_AT_MS));
  assert.ok(DEFAULT_LEARNING_EPOCH_STARTED_AT_MS > 0);
  assert.match(LEARNING_EPOCH_ID, /^US_ALPACA_LEARNING_EPOCH_/);
  setLearningEpochForTests(EPOCH);
  assert.equal(activeLearningEpochStartMs(), EPOCH);
  resetLearningEpochForTests();
});

test('pre-epoch trusted evidence is excluded and post-epoch evidence is included', () => {
  setLearningEpochForTests(EPOCH);
  assert.equal(isTrustedLearningOutcome(liveOutcome()), true, 'post-epoch verified LIVE is trusted');
  assert.equal(isTrustedLearningOutcome(liveOutcome({ timestampMs: EPOCH })), true, 'epoch boundary is inclusive');
  assert.equal(isTrustedLearningOutcome(liveOutcome({ timestampMs: EPOCH - 1 })), false, 'pre-epoch evidence is excluded');
  assert.equal(isTrustedLearningOutcome(liveOutcome({ timestampMs: undefined })), false, 'missing timestamp fails closed');
  resetLearningEpochForTests();
});

test('epoch gating does not weaken verified/unverified separation', () => {
  setLearningEpochForTests(EPOCH);
  assert.equal(isTrustedLearningOutcome(liveOutcome({ isExecutionVerified: 0 })), false, 'unverified LIVE excluded');
  assert.equal(isTrustedLearningOutcome(liveOutcome({ executionQuality: 'UNVERIFIED' })), false, 'unverified quality excluded');
  assert.equal(isTrustedLearningOutcome(liveOutcome({ brokerExitId: undefined })), false, 'missing broker exit excluded');
  assert.equal(isTrustedLearningOutcome(liveOutcome({ marketRegime: 'UNKNOWN' })), false, 'unknown regime excluded');
  assert.equal(isTrustedLearningOutcome(liveOutcome({ tradingMode: 'SHADOW', executionQuality: 'VERIFIED_SHADOW' })), false, 'SHADOW still needs its full proof');
  resetLearningEpochForTests();
});

test('shared-account EXTERNAL fills are never trusted learning evidence', () => {
  setLearningEpochForTests(EPOCH);
  const external = liveOutcome({ ownership: 'EXTERNAL' });
  assert.equal(isTrustedLearningOutcome(external), false, 'the trust gate rejects external provenance');
  assert.equal(isForwardLearningEligible(external), false, 'forward eligibility rejects external provenance');
  resetLearningEpochForTests();
});

test('post-epoch backtest/replay provenance cannot become forward-learning evidence', () => {
  setLearningEpochForTests(EPOCH);
  const backtest = liveOutcome({ provenance: 'BACKTEST', id: 'backtest-epoch-1' });
  assert.equal(isTrustedLearningOutcome(backtest), true, 'the trust gate alone does not know provenance');
  assert.equal(isForwardLearningEligible(backtest), false, 'forward eligibility rejects explicit backtest provenance');
  resetLearningEpochForTests();
});

test('incompatible seed generations are rejected; only the active epoch may hydrate', () => {
  assert.equal(isCompatibleSeedGeneration(LEARNING_EPOCH_ID), true);
  assert.equal(isCompatibleSeedGeneration('US_ALPACA_GEN_001'), false, 'old generation cannot seed the active epoch');
  assert.equal(isCompatibleSeedGeneration(undefined), false, 'missing generation cannot seed the active epoch');
});

test('duplicate replay of the same post-epoch evidence id counts once', () => {
  setLearningEpochForTests(EPOCH);
  clearStoredEmpiricalOutcomes();
  const first = liveOutcome({ id: 'epoch-dup-1', strategyVersion: 'EPOCH_DUP_V1' });
  const replay = liveOutcome({ id: 'epoch-dup-1', strategyVersion: 'EPOCH_DUP_V1', timestampMs: EPOCH + 2000 });
  recordEmpiricalOutcome(first);
  recordEmpiricalOutcome(replay);
  const calibration = calibrateStrategyProbability('EPOCH_DUP_V1', 'EQUITY_INTRADAY', 'BULLISH_TREND');
  assert.equal(calibration.sampleSize, 1, 'same id replaces, never duplicates');
  assert.equal(calibration.wins, 1);
  clearStoredEmpiricalOutcomes();
  resetLearningEpochForTests();
});

test('Brain derived state is epoch-scoped and resets on an epoch change', () => {
  const brain = fs.readFileSync(path.join(process.cwd(), 'server/marineDriveBrainStore.ts'), 'utf8');
  assert.match(brain, /learningEpochId: LEARNING_EPOCH_ID/, 'new Brain state is stamped with the epoch');
  assert.match(brain, /parsed\.learningEpochId !== LEARNING_EPOCH_ID/, 'a mismatched persisted Brain state is detected');
  assert.match(brain, /cache = \{ \.\.\.emptyBrainState\(\), events \};/, 'derived Brain statuses are reset while the audit event log is preserved');
  assert.match(brain, /void saveBrainState\(cache, true\)/, 'the epoch reset is persisted immediately, not only on a later evaluation');
  const server = fs.readFileSync(path.join(process.cwd(), 'server.ts'), 'utf8');
  assert.match(server, /loadBrainState\(\)/, 'boot normalizes derived Brain state so a restart cannot keep a pre-epoch snapshot');
});

test('Brain cohort edge gates are computed from trusted post-epoch rows only', () => {
  setLearningEpochForTests(EPOCH);
  const rows = (timestampMs: number) => Array.from({ length: 25 }, (_, i) => liveOutcome({
    id: `cohort-${timestampMs}-${i}`,
    timestampMs,
    rMultiple: -5,
    direction: 'BUY',
    instrumentType: 'EQUITY',
    category: 'EQUITY_INTRADAY',
    marketRegime: 'BULLISH_TREND'
  }));
  const preEpoch = trustedCohortRows(rows(EPOCH - 1000));
  assert.equal(preEpoch.length, 0, 'pre-epoch rows never reach the cohort gate');
  assert.equal(computeCohortEdgeGates(preEpoch).size, 0, 'no gate can be built from pre-epoch evidence');
  const postEpoch = trustedCohortRows(rows(EPOCH + 1000));
  assert.equal(postEpoch.length, 25, 'post-epoch trusted rows are admitted');
  assert.ok(computeCohortEdgeGates(postEpoch).size > 0, 'a confidently negative post-epoch cohort still gates');
  resetLearningEpochForTests();
});

test('the epoch boundary never touches execution or position management', () => {
  const executionOwners = [
    'server/autoTraderExecutor.ts',
    'server/autoTraderState.ts',
    'server/liveExitMonitor.ts',
    'server/liveEmergencyFlatten.ts',
    'server/livePositionReconciler.ts'
  ];
  for (const owner of executionOwners) {
    const src = fs.readFileSync(path.join(process.cwd(), owner), 'utf8');
    assert.doesNotMatch(src, /learningEpoch|isAfterLearningEpoch/, `${owner} must not import the learning epoch gate`);
  }
});
