import test from 'node:test';
import assert from 'node:assert/strict';
import { buildShadowExplorationBuckets, SHADOW_BUCKETS_VERSION, type ShadowBucket } from '../src/utils/shadowExplorationBuckets';
import type { LiveTradeSignal } from '../src/types';
import type { EmpiricalTradeOutcome } from '../src/utils/probabilityCalibrator';

function signal(id: string, overrides: Partial<LiveTradeSignal> = {}): LiveTradeSignal {
  const base = {
    id,
    symbol: `SYM-${id}`,
    category: 'INDEX_FNO',
    assetName: 'NIFTY',
    direction: 'BUY',
    timeframe: '5m',
    entryPrice: 100,
    targetPrice: 110,
    stopLossPrice: 95,
    winProbabilityPct: 55,
    riskRewardRatio: 2,
    confidenceLevel: 'MEDIUM',
    indicatorConfluence: [],
    timestamp: '10:00',
    expectedTimeHorizon: 'Intraday',
    source: 'AUTO',
    dataTimestampMs: Date.now(),
    spotPriceUsed: 100,
    underlyingSymbol: 'NIFTY',
    likelihoodCalculation: { expectedValueINR: 0 } as never,
    zerodhaPayload: {} as never,
    strategyVersion: 'ORB_BREAKOUT_V1',
    ...overrides
  } as unknown as LiveTradeSignal;
  return base;
}

test('every candidate is assigned to exactly one bucket (nothing narrowed)', () => {
  const signals = [
    signal('a', { confidenceLevel: 'HIGH', goldenGateScore: 80, netExpectedValueINR: 150 }),
    signal('b', { confidenceLevel: 'LOW', goldenGateScore: 30, netExpectedValueINR: -5 }),
    signal('c', { confidenceLevel: 'MEDIUM', goldenGateScore: 50, netExpectedValueINR: 20, strategyVersion: 'CHALLENGER_X' })
  ];
  const report = buildShadowExplorationBuckets({ signals, challengerStrategyVersions: ['CHALLENGER_X'] });
  assert.equal(report.totalAssigned, 3, 'all inputs assigned');
  assert.equal(report.narrowsShadowDiscovery, false);
  const assigned = report.allocations.reduce((s, a) => s + a.metrics.count, 0);
  assert.equal(assigned, 3);
  assert.equal(report.coreCount + report.explorationCount + report.challengerCount, 3);
});

test('high-confluence positive-EV signals land in CORE', () => {
  const signals = [
    signal('a', { confidenceLevel: 'HIGH', goldenGateScore: 75, netExpectedValueINR: 200 }),
    signal('b', { confidenceLevel: 'VERY_HIGH', goldenGateScore: 90, netExpectedValueINR: 300 })
  ];
  const report = buildShadowExplorationBuckets({ signals });
  const core = report.allocations.find(a => a.bucket === 'CORE')!;
  assert.equal(core.metrics.count, 2);
  assert.deepEqual(new Set(core.signalIds), new Set(['a', 'b']));
});

test('broad or lower-conviction signals land in EXPLORATION without being dropped', () => {
  const signals = [
    signal('a', { confidenceLevel: 'LOW', goldenGateScore: 30, netExpectedValueINR: -10 }),
    signal('b', { confidenceLevel: 'MEDIUM', goldenGateScore: 50, netExpectedValueINR: 40 })
  ];
  const report = buildShadowExplorationBuckets({ signals });
  const exploration = report.allocations.find(a => a.bucket === 'EXPLORATION')!;
  assert.equal(exploration.metrics.count, 2);
  assert.deepEqual(new Set(exploration.signalIds), new Set(['a', 'b']));
});

test('designated challenger strategies land in CHALLENGER', () => {
  const signals = [
    signal('c1', { strategyVersion: 'CHALLENGER_X', goldenGateScore: 95, confidenceLevel: 'VERY_HIGH', netExpectedValueINR: 500 }),
    signal('c2', { strategyVersion: 'CHALLENGER_Y', goldenGateScore: 70, confidenceLevel: 'HIGH', netExpectedValueINR: 100 })
  ];
  const report = buildShadowExplorationBuckets({ signals, challengerStrategyVersions: ['CHALLENGER_X', 'CHALLENGER_Y'] });
  const challenger = report.allocations.find(a => a.bucket === 'CHALLENGER')!;
  assert.equal(challenger.metrics.count, 2);
  assert.deepEqual(new Set(challenger.signalIds), new Set(['c1', 'c2']));
});

test('trusted outcomes bucket into CORE/EXPLORATION and untrusted are excluded', () => {
  function outcome(id: string, win: boolean, trusted: boolean): EmpiricalTradeOutcome {
    const base = {
      id,
      strategyVersion: 'ORB_BREAKOUT_V1',
      symbol: id,
      category: 'INDEX_FNO',
      marketRegime: 'BULLISH_TREND',
      timeBucket: 'OPENING_ORB',
      entryPrice: 100,
      exitPrice: win ? 110 : 95,
      quantity: 1,
      grossPnlINR: 0,
      netPnlINR: 0,
      rMultiple: 0,
      costsINR: 0,
      result: win ? 'WIN' as const : 'LOSS' as const,
      timestampMs: new Date('2026-08-01T10:00:00+05:30').getTime(),
      tradingMode: 'LIVE',
      isExecutionVerified: trusted,
      quoteSource: 'ZERODHA_KITE_LIVE',
      depthAvailable: true,
      executionQuality: trusted ? 'VERIFIED_DEPTH' : 'ESTIMATED',
      brokerOrderId: trusted ? 'BO1' : undefined,
      brokerExitId: trusted ? 'BX1' : undefined,
      origin: 'AUTO',
      goldenGateScore: win ? 80 : 40,
      evidenceConfidencePct: 82,
      outOfSampleConfirmed: true,
      volatilityRegime: 'NORMAL'
    } as unknown as EmpiricalTradeOutcome;
    return base;
  }
  const outcomes = [outcome('w1', true, true), outcome('l1', false, false)];
  const report = buildShadowExplorationBuckets({ outcomes });
  const total = report.allocations.reduce((s, a) => s + a.metrics.count, 0);
  assert.equal(total, 1, 'only the trusted, WIN outcome is assigned');
  const core = report.allocations.find(a => a.bucket === 'CORE')!;
  assert.deepEqual(core.outcomeIds, ['w1']);
});

test('buckets are research-only and never allocate capital or change live sizing', () => {
  const report = buildShadowExplorationBuckets({ signals: [signal('a', { confidenceLevel: 'LOW', goldenGateScore: 30 })] });
  assert.equal(report.allocatesCapital, false);
  assert.equal(report.mayInfluenceLiveSizing, false);
  assert.equal(report.narrowsShadowDiscovery, false);
  assert.equal(report.requiresExplicitApprovalForUsage, true);
  assert.equal(report.researchOnly, true);
  assert.equal(report.version, SHADOW_BUCKETS_VERSION);
});

test('empty input produces zero allocations without error', () => {
  const report = buildShadowExplorationBuckets({});
  assert.equal(report.totalAssigned, 0);
  assert.equal(report.coreCount + report.explorationCount + report.challengerCount, 0);
  assert.equal(report.narrowsShadowDiscovery, false);
});
