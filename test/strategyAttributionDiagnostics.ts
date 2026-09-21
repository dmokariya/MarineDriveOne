// Strategy-attribution diagnostic: separates a candle DATA GAP from STRICT RULES.

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildStrategyAttributionSummary,
  classifyAttributionGap
} from '../src/utils/strategyAttributionDiagnostics.js';

test('summarizes candidates, valid candles and named vs fallback', () => {
  const s = buildStrategyAttributionSummary([
    { candleStatus: 'VALID', strategyVersion: 'MEAN_REVERSION_V1' },
    { candleStatus: 'VALID', strategyVersion: 'SHADOW_EXPLORATION_V1' },
    { candleStatus: 'DERIVED', strategyVersion: 'SHADOW_EXPLORATION_V1' },
    { candleStatus: 'MISSING_DATA', strategyVersion: undefined }
  ]);
  assert.equal(s.candidates, 4);
  assert.equal(s.validCandleCandidates, 2);
  assert.equal(s.strategizedCandidates, 1);
  assert.equal(s.unstrategizedCandidates, 3);
  assert.equal(s.unstrategizedWithValidCandles, 1);
  assert.equal(s.unstrategizedWithoutCandles, 2);
  assert.deepEqual(s.selectedByStrategy, { MEAN_REVERSION_V1: 1 });
});

test('classifies data gap vs strict rules vs mixed vs none', () => {
  assert.equal(classifyAttributionGap(buildStrategyAttributionSummary([])), 'NONE');
  assert.equal(classifyAttributionGap(buildStrategyAttributionSummary([
    { candleStatus: 'VALID', strategyVersion: 'X_V1' }
  ])), 'NONE');
  assert.equal(classifyAttributionGap(buildStrategyAttributionSummary([
    { candleStatus: 'DERIVED', strategyVersion: undefined },
    { candleStatus: 'MISSING_DATA', strategyVersion: undefined }
  ])), 'DATA_GAP');
  assert.equal(classifyAttributionGap(buildStrategyAttributionSummary([
    { candleStatus: 'VALID', strategyVersion: undefined },
    { candleStatus: 'VALID', strategyVersion: 'SHADOW_EXPLORATION_V1' }
  ])), 'STRICT_RULES');
  assert.equal(classifyAttributionGap(buildStrategyAttributionSummary([
    { candleStatus: 'VALID', strategyVersion: undefined },
    { candleStatus: 'DERIVED', strategyVersion: undefined }
  ])), 'MIXED');
});
