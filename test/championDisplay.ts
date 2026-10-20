import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  FALLBACK_STRATEGY_VERSION,
  isChampionEligible,
  isFallbackStrategyVersion
} from '../src/utils/championDisplay.js';

test('the unstrategized fallback bucket can never be champion', () => {
  assert.equal(isFallbackStrategyVersion('SHADOW_EXPLORATION_V1'), true);
  assert.equal(isFallbackStrategyVersion('shadow_exploration_v1'), true);
  assert.equal(FALLBACK_STRATEGY_VERSION, 'SHADOW_EXPLORATION_V1');
  assert.equal(isChampionEligible('SHADOW_EXPLORATION_V1', 'CONFIDENT'), false);
});

test('a strategy with insufficient evidence cannot be champion', () => {
  assert.equal(isChampionEligible('ANCHORED_VWAP_V1', 'INSUFFICIENT DATA'), false);
  assert.equal(isChampionEligible('ANCHORED_VWAP_V1', 'PROVISIONAL'), true);
  assert.equal(isChampionEligible('ANCHORED_VWAP_V1', 'CONFIDENT'), true);
});
