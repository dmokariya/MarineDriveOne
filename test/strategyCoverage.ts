import test from 'node:test';
import assert from 'node:assert/strict';
import { LiveTradeSignal } from '../src/types';
import { rankAutoTraderCandidates } from '../src/utils/autoTraderShadowRotation';
import {
  strategyCoveragePriority,
  recordStrategyExecution,
  getExecutedTodayByStrategy,
  resetStrategyCoverage,
  underQuotaStrategyVersions,
  DAILY_STRATEGY_COVERAGE_QUOTA
} from '../src/utils/strategyCoverage';

function signal(overrides: Partial<LiveTradeSignal>): LiveTradeSignal {
  return {
    id: overrides.symbol || 'SIG',
    symbol: overrides.symbol || 'SPY260920C00580000',
    category: 'SPY_FNO',
    assetName: overrides.assetName || overrides.symbol || 'SPY260920C00580000',
    direction: 'BUY',
    timeframe: '5m',
    entryPrice: 100,
    targetPrice: 120,
    stopLossPrice: 90,
    winProbabilityPct: 50,
    riskRewardRatio: overrides.riskRewardRatio ?? 1,
    confidenceLevel: 'MEDIUM',
    indicatorConfluence: [],
    timestamp: '10:00:00',
    source: 'ALPACA_LIVE',
    dataTimestampMs: Date.now(),
    spotPriceUsed: 580,
    underlyingSymbol: overrides.underlyingSymbol || 'SPY',
    goldenGateScore: overrides.goldenGateScore ?? 50,
    netExpectedValueUSD: overrides.netExpectedValueUSD ?? 100,
    expectedTimeHorizon: '15m',
    likelihoodCalculation: { expectedValueUSD: overrides.netExpectedValueUSD ?? 100 } as any,
    zerodhaPayload: {
      tradingsymbol: overrides.symbol || 'SPY260920C00580000',
      exchange: 'CBOE',
      transaction_type: 'BUY',
      quantity: 100,
      order_type: 'LIMIT',
      product: 'MIS',
      price: 100
    },
    ...overrides
  };
}

test('strategyCoveragePriority orders under-quota > over-quota > unstrategized', () => {
  assert.equal(strategyCoveragePriority('ORB_BREAKOUT_V1', 0), 2);
  assert.equal(strategyCoveragePriority('ORB_BREAKOUT_V1', DAILY_STRATEGY_COVERAGE_QUOTA - 1), 2);
  assert.equal(strategyCoveragePriority('ORB_BREAKOUT_V1', DAILY_STRATEGY_COVERAGE_QUOTA), 1);
  assert.equal(strategyCoveragePriority('SHADOW_EXPLORATION_V1', 0), 0);
  assert.equal(strategyCoveragePriority(undefined, 0), 0);
  assert.equal(strategyCoveragePriority('', 0), 0);
});

test('recordStrategyExecution accumulates per-strategy counts for the ET day', () => {
  resetStrategyCoverage();
  recordStrategyExecution('ORB_BREAKOUT_V1');
  recordStrategyExecution('ORB_BREAKOUT_V1');
  recordStrategyExecution('VWAP_PULLBACK_V1');
  const counts = getExecutedTodayByStrategy();
  assert.equal(counts.get('ORB_BREAKOUT_V1'), 2);
  assert.equal(counts.get('VWAP_PULLBACK_V1'), 1);
  recordStrategyExecution(undefined);
  assert.equal(getExecutedTodayByStrategy().get('SHADOW_EXPLORATION_V1'), 1);
  resetStrategyCoverage();
  assert.equal(getExecutedTodayByStrategy().size, 0);
});

test('SHADOW ranking prioritizes an under-quota strategy over a higher-EV over-quota one', () => {
  const map = new Map<string, number>([
    ['ORB_BREAKOUT_V1', 0],       // under quota
    ['VWAP_PULLBACK_V1', DAILY_STRATEGY_COVERAGE_QUOTA] // over quota
  ]);
  const underQuota = signal({ symbol: 'SPY260920C00580000', strategyVersion: 'ORB_BREAKOUT_V1', netExpectedValueUSD: 50 });
  const overQuota = signal({ symbol: 'QQQ260920C00510000', strategyVersion: 'VWAP_PULLBACK_V1', netExpectedValueUSD: 500 });
  const ranked = rankAutoTraderCandidates([overQuota, underQuota], 'SHADOW', 1, { executedTodayByStrategy: map });
  assert.equal(ranked[0].strategyVersion, 'ORB_BREAKOUT_V1');
});

test('LIVE ranking ignores the coverage map (strict EV ranking)', () => {
  const map = new Map<string, number>([
    ['ORB_BREAKOUT_V1', 0],
    ['VWAP_PULLBACK_V1', DAILY_STRATEGY_COVERAGE_QUOTA]
  ]);
  const underQuota = signal({ symbol: 'SPY260920C00580000', strategyVersion: 'ORB_BREAKOUT_V1', netExpectedValueUSD: 50 });
  const overQuota = signal({ symbol: 'QQQ260920C00510000', strategyVersion: 'VWAP_PULLBACK_V1', netExpectedValueUSD: 500 });
  const ranked = rankAutoTraderCandidates([underQuota, overQuota], 'LIVE', 1, { executedTodayByStrategy: map });
  assert.equal(ranked[0].strategyVersion, 'VWAP_PULLBACK_V1');
});

test('SHADOW ranking prefers a named strategy over the unstrategized bucket at equal EV', () => {
  const named = signal({ symbol: 'SPY260920C00580000', strategyVersion: 'ORB_BREAKOUT_V1', netExpectedValueUSD: 100 });
  const fallback = signal({ symbol: 'QQQ260920C00510000', strategyVersion: 'SHADOW_EXPLORATION_V1', netExpectedValueUSD: 100 });
  const ranked = rankAutoTraderCandidates([fallback, named], 'SHADOW', 1, { executedTodayByStrategy: new Map() });
  assert.equal(ranked[0].strategyVersion, 'ORB_BREAKOUT_V1', 'named strategy ranks ahead of SHADOW_EXPLORATION_V1');
});

test('underQuotaStrategyVersions returns registered strategies under their daily quota', () => {
  resetStrategyCoverage();
  const counts = new Map<string, number>([
    ['ORB_BREAKOUT_V1', DAILY_STRATEGY_COVERAGE_QUOTA], // at quota -> excluded
    ['VWAP_PULLBACK_V1', DAILY_STRATEGY_COVERAGE_QUOTA - 1] // under quota -> included
  ]);
  const under = underQuotaStrategyVersions(counts);
  assert.equal(under.has('ORB_BREAKOUT_V1'), false);
  assert.equal(under.has('VWAP_PULLBACK_V1'), true);
  assert.equal(under.has('MEAN_REVERSION_V1'), true, 'absent strategy counts as 0 (under quota)');
  resetStrategyCoverage();
});

console.log('Strategy coverage: quota ordering, counting, and SHADOW rotation verified.');
