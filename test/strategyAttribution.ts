// Strategy attribution: every registered strategy is named and evaluated, and an
// unstrategized trade is NEVER attributed to a real strategy.

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  UNSTRATEGIZED_STRATEGY_VERSION,
  resolveStrategyVersion,
  isUnstrategizedStrategyVersion,
  buildStrategyAttributionReport
} from '../src/utils/strategyAttribution.js';
import { STRATEGY_COUNT, STRATEGY_REGISTRY } from '../src/utils/strategyRegistry.js';

test('the registry is fully wired: every strategy has a version and a name', () => {
  const versions = Object.keys(STRATEGY_REGISTRY);
  assert.equal(versions.length, STRATEGY_COUNT);
  assert.ok(STRATEGY_COUNT >= 30, `expected >= 30 strategies, got ${STRATEGY_COUNT}`);
  for (const v of versions) {
    assert.ok(v && v.trim().length > 0, 'version present');
    assert.ok(STRATEGY_REGISTRY[v].name && STRATEGY_REGISTRY[v].name.trim().length > 0, `${v} has a name`);
    assert.equal(typeof STRATEGY_REGISTRY[v].evaluateSignal, 'function', `${v} has an evaluator`);
  }
});

test('unstrategized attribution is canonical and never a real strategy', () => {
  assert.equal(resolveStrategyVersion(undefined), UNSTRATEGIZED_STRATEGY_VERSION);
  assert.equal(resolveStrategyVersion(''), UNSTRATEGIZED_STRATEGY_VERSION);
  assert.equal(resolveStrategyVersion('   '), UNSTRATEGIZED_STRATEGY_VERSION);
  assert.equal(resolveStrategyVersion('MEAN_REVERSION_V1'), 'MEAN_REVERSION_V1');
  assert.equal(isUnstrategizedStrategyVersion('SHADOW_EXPLORATION_V1'), true);
  assert.equal(isUnstrategizedStrategyVersion(undefined), true);
  assert.equal(isUnstrategizedStrategyVersion('VWAP_PULLBACK_V1'), false, 'a real strategy is not unstrategized');
});

test('attribution report evaluates every registered strategy', () => {
  const report = buildStrategyAttributionReport([], 100, 1.0, false);
  assert.equal(report.strategyCount, STRATEGY_COUNT);
  assert.equal(report.registeredVersions.length, STRATEGY_COUNT);
  assert.equal(report.rows.length, STRATEGY_COUNT, 'all strategies evaluated, none skipped');
  // No candles => nothing can qualify => the canonical unstrategized bucket.
  assert.equal(report.qualifiedVersions.length, 0);
  assert.equal(report.unstrategized, true);
});
