import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateAutoTraderCandidatePolicy, isAutoTraderSignalLifecycleEligible } from '../src/utils/autoTraderCandidatePolicy';

const weakCandidate = {
  executionQuoteApproved: true,
  signalExecutionApproved: false,
  strategyMatched: true,
  strategyQualified: false,
  isBadTradeWarning: true,
  isCounterTrend: true,
  netExpectedValueUSD: -500,
  delta: 0.05,
  goldenGateScore: 5,
  winProbabilityPct: 5
};

test('Shadow explores opening/closing regimes while LIVE timing and data gates remain enforced', () => {
  for (const etMinutes of [570, 580, 930, 945, 955, 959]) {
    const input = { ...weakCandidate, strategyVersion: 'CAS_CLOSE_FLOW_V1', etMinutes };
    assert.equal(evaluateAutoTraderCandidatePolicy({ ...input, mode: 'SHADOW' }).qualified, true);
    assert.equal(evaluateAutoTraderCandidatePolicy({ ...input, mode: 'LIVE' }).rejectionCategory, 'SESSION_TIMING');
    assert.equal(evaluateAutoTraderCandidatePolicy({ ...input, mode: 'SHADOW', executionQuoteApproved: false }).qualified, false);
  }
  for (const etMinutes of [569, 960]) {
    assert.equal(evaluateAutoTraderCandidatePolicy({ ...weakCandidate, mode: 'SHADOW', etMinutes }).qualified, false);
  }
});

test('Shadow explores low-score, low-delta, negative-EV candidates when execution evidence is valid', () => {
  assert.equal(evaluateAutoTraderCandidatePolicy({ ...weakCandidate, mode: 'SHADOW' }).qualified, true);
});

test('Shadow still rejects missing executable quote/depth evidence', () => {
  const result = evaluateAutoTraderCandidatePolicy({ ...weakCandidate, mode: 'SHADOW', executionQuoteApproved: false });
  assert.equal(result.qualified, false);
  assert.match(result.reason || '', /quote\/depth/i);
});

test('Shadow respects an explicit user-selected strategy filter', () => {
  assert.equal(evaluateAutoTraderCandidatePolicy({ ...weakCandidate, mode: 'SHADOW', strategyMatched: false }).qualified, false);
});

test('Live retains quality, EV, delta, and strategy qualification gates', () => {
  assert.equal(evaluateAutoTraderCandidatePolicy({ ...weakCandidate, mode: 'LIVE' }).qualified, false);
  assert.equal(evaluateAutoTraderCandidatePolicy({
    ...weakCandidate,
    mode: 'LIVE',
    signalExecutionApproved: true,
    strategyQualified: true,
    isBadTradeWarning: false,
    isCounterTrend: false,
    netExpectedValueUSD: 500,
    delta: 0.5,
    goldenGateScore: 60,
    winProbabilityPct: 55
  }).qualified, true);
});

test('discarded quality status remains observable in Shadow but not Live, while expiry blocks both', () => {
  const now = Date.now();
  assert.equal(isAutoTraderSignalLifecycleEligible('SHADOW', 'DISCARDED', now + 60_000, now), true);
  assert.equal(isAutoTraderSignalLifecycleEligible('LIVE', 'DISCARDED', now + 60_000, now), false);
  assert.equal(isAutoTraderSignalLifecycleEligible('SHADOW', 'ACTIVE', now - 1, now), false);
});
