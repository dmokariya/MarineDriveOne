import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCoverageFunnel,
  toMarineDriveFunnelMetrics,
  COVERAGE_FUNNEL_VERSION,
  type FunnelCandidate
} from '../src/utils/coverageFunnelMetrics';

function c(id: string, overrides: Partial<FunnelCandidate> = {}): FunnelCandidate {
  return {
    id,
    category: 'OPTIONS',
    observed: true,
    rejected: false,
    executed: false,
    verified: false,
    learningEligible: false,
    ...overrides
  };
}

test('funnel counts observed/rejected/executed/verified/learning-eligible', () => {
  const candidates = [
    c('a', { rejected: true }),                    // REJECTED
    c('b', { executed: true }),                    // EXECUTED (honest, not verified)
    c('c', { verified: true }),                    // VERIFIED
    c('d', { verified: true, learningEligible: true }), // LEARNING_ELIGIBLE
    c('e')                                         // still observing
  ];
  const report = buildCoverageFunnel(candidates);
  assert.equal(report.stages.observed, 5);
  assert.equal(report.stages.rejected, 1);
  assert.equal(report.stages.executed, 1);
  assert.equal(report.stages.verified, 2);
  assert.equal(report.stages.learningEligible, 1);
  assert.equal(report.stages.stillObserving, 1);
  assert.equal(report.partitionsAllCandidates, true);
  assert.equal(report.monotonic, true);
});

test('every observed candidate is partitioned exactly once', () => {
  const candidates = [
    c('a', { rejected: true }),
    c('b', { executed: true }),
    c('c', { verified: true }),
    c('d', { verified: true, learningEligible: true }),
    c('e')
  ];
  const report = buildCoverageFunnel(candidates);
  const sum = report.stages.rejected + report.stages.executed + report.stages.verified + report.stages.stillObserving;
  assert.equal(sum, report.totalObserved);
  assert.equal(report.partitionsAllCandidates, true);
});

test('executed-but-unverified stays honest and is never counted as verified', () => {
  const candidates = [
    c('ex1', { executed: true, verified: false }),
    c('v1', { executed: true, verified: true }),
    c('le1', { executed: true, verified: true, learningEligible: true })
  ];
  const report = buildCoverageFunnel(candidates);
  assert.equal(report.stages.executed, 1, 'one executed-but-unverified bucket');
  assert.equal(report.stages.verified, 2);
  assert.equal(report.stages.learningEligible, 1);
  assert.equal(report.unverifiedNotRelabeled, true);
});

test('learning-eligible is a strict subset of verified (honesty)', () => {
  // A candidate that claims learningEligible but is NOT verified must not count
  // as learning-eligible; verified must remain the ceiling.
  const candidates = [
    c('bad', { executed: true, verified: false, learningEligible: true }),
    c('good', { executed: true, verified: true, learningEligible: true })
  ];
  const report = buildCoverageFunnel(candidates);
  assert.equal(report.stages.learningEligible, 1, 'only the verified one counts');
  assert.equal(report.stages.verified, 1);
  assert.ok(report.stages.learningEligible <= report.stages.verified);
});

test('per-category coverage is computed', () => {
  const candidates = [
    c('a', { category: 'NIFTY_OPTIONS', verified: true, learningEligible: true }),
    c('b', { category: 'NIFTY_OPTIONS' }),
    c('c', { category: 'STOCK_FUTURES', rejected: true })
  ];
  const report = buildCoverageFunnel(candidates);
  const nifty = report.categories.find(k => k.category === 'NIFTY_OPTIONS');
  assert.ok(nifty);
  assert.equal(nifty.observed, 2);
  assert.equal(nifty.verified, 1);
  assert.equal(nifty.coveragePct, 50);
  const futures = report.categories.find(k => k.category === 'STOCK_FUTURES');
  assert.equal(futures?.observed, 1);
  assert.equal(futures?.coveragePct, 0);
});

test('funnel metrics are monitoring-independent and never alter trading', () => {
  const report = buildCoverageFunnel([c('a', { executed: true }), c('b', { verified: true })]);
  assert.equal(report.monitoringIndependent, true);
  assert.equal(report.tradingUnaffected, true);
  assert.equal(report.mayAlterTrading, false);
  assert.equal(report.version, COVERAGE_FUNNEL_VERSION);
});

test('empty input produces a zero funnel without error', () => {
  const report = buildCoverageFunnel([]);
  assert.equal(report.totalObserved, 0);
  assert.equal(report.stages.observed, 0);
  assert.equal(report.partitionsAllCandidates, true);
  assert.equal(report.monotonic, true);
});

test('toMarineDriveFunnelMetrics maps counts to telemetry metric names', () => {
  const candidates = [
    c('a', { rejected: true }),
    c('b', { executed: true }),
    c('c', { verified: true, learningEligible: true })
  ];
  const report = buildCoverageFunnel(candidates);
  const metrics = toMarineDriveFunnelMetrics(report);
  assert.equal(metrics.candidates_evaluated, 3);
  assert.equal(metrics.candidates_eligible, 1);
  assert.equal(metrics.trades_entered, 2);
  assert.equal(metrics.trades_rejected, 1);
});
