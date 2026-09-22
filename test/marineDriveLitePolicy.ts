import assert from 'node:assert/strict';
import { test } from 'node:test';
import { STRATEGY_REGISTRY } from '../src/utils/strategyRegistry.js';
import {
  LITE_POLICY_VERSION,
  LITE_STRATEGY_VERSIONS,
  candidateThesisKey,
  classifyPolicyOverlap,
  emptyPolicyMetrics,
  isLiteStrategy,
  policyMetricsFromClosed,
  selectLiteCandidates,
  type PolicyClosedOutcome
} from '../src/utils/marineDriveLitePolicy.js';

function closed(net: number, gross = net, closedAtMs = 1000): PolicyClosedOutcome {
  return { strategyVersion: 'S', symbol: 'AAPL', direction: 'LONG', grossPnlUSD: gross, netPnlUSD: net, closedAtMs };
}

test('LITE_V1 uses exactly five wired families, frozen', () => {
  assert.equal(LITE_POLICY_VERSION, 'LITE_V1');
  assert.deepEqual([...LITE_STRATEGY_VERSIONS].sort(), [
    'EMA_CROSS_MOMENTUM_V1',
    'ORB_BREAKOUT_V1',
    'RSI_DIVERGENCE_V1',
    'VOLUME_SPIKE_BREAKOUT_V1',
    'VWAP_PULLBACK_V1'
  ].sort());
});

test('every LITE strategy is a registered MarineDrive strategy (never invented)', () => {
  for (const v of LITE_STRATEGY_VERSIONS) {
    assert.ok(STRATEGY_REGISTRY[v], `${v} must be a registered strategy`);
  }
});

test('selectLiteCandidates keeps only the Lite universe and never invents', () => {
  const input = [
    { strategyVersion: 'VWAP_PULLBACK_V1', id: 1 },
    { strategyVersion: 'EMA_CROSS_MOMENTUM_V1', id: 2 },
    { strategyVersion: 'RSI_DIVERGENCE_V1', id: 3 },
    { strategyVersion: 'DONCHIAN_BREAKOUT_V1', id: 4 },
    { strategyVersion: 'MACD_SIGNAL_CROSS_V1', id: 5 },
    { id: 6 }
  ];
  const out = selectLiteCandidates(input);
  assert.deepEqual(out.map((c) => c.id), [1, 2, 3]);
  assert.equal(isLiteStrategy('VOLUME_SPIKE_BREAKOUT_V1'), true);
  assert.equal(isLiteStrategy('DONCHIAN_BREAKOUT_V1'), false);
});

test('policy metrics prioritize NET and derive costs from gross - net', () => {
  const rows = [closed(10, 12), closed(-5, -4), closed(4, 6), closed(-3, -3)];
  const m = policyMetricsFromClosed(rows);
  assert.equal(m.trades, 4);
  assert.equal(m.wins, 2);
  assert.equal(m.netPnlUSD, 6);
  assert.equal(m.costsUSD, 5);
  assert.equal(m.netExpectancyUSD, 1.5);
  assert.ok(m.profitFactor !== null && m.profitFactor > 1);
});

test('profit factor and drawdown are honest on empty / all-loss books', () => {
  assert.equal(policyMetricsFromClosed([]).profitFactor, null);
  const allLoss = policyMetricsFromClosed([closed(-5), closed(-7)]);
  assert.equal(allLoss.profitFactor, 0);
  assert.equal(allLoss.netExpectancyUSD, -6);
  assert.ok(allLoss.maxDrawdownUSD > 0);
});

test('overlap classification separates both/full-only/lite-only/both-rejected', () => {
  assert.equal(classifyPolicyOverlap('T', new Set(['T']), new Set(['T'])), 'bothTraded');
  assert.equal(classifyPolicyOverlap('T', new Set(['T']), new Set()), 'fullOnly');
  assert.equal(classifyPolicyOverlap('T', new Set(), new Set(['T'])), 'liteOnly');
  assert.equal(classifyPolicyOverlap('T', new Set(), new Set()), 'bothRejected');
});

test('thesis key is stable and direction-cased', () => {
  assert.equal(candidateThesisKey({ strategyVersion: 'S', symbol: 'AAPL', direction: 'long' }), 'S|AAPL|LONG');
});

test('empty metrics never fabricate a result', () => {
  const m = emptyPolicyMetrics();
  assert.equal(m.trades, 0);
  assert.equal(m.netExpectancyUSD, null);
  assert.equal(m.profitFactor, null);
});
