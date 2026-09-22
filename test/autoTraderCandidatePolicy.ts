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
