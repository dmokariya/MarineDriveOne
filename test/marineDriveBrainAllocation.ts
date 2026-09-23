import test from 'node:test';
import assert from 'node:assert/strict';
import { LiveTradeSignal } from '../src/types';
import { rankAutoTraderCandidates } from '../src/utils/autoTraderShadowRotation';
import { DAILY_STRATEGY_COVERAGE_QUOTA } from '../src/utils/strategyCoverage';
import type { BrainLifecycleState } from '../src/utils/marineDriveBrain.js';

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
    // UNKNOWN regime keeps the evidence block inert so this test isolates the
    // bounded Brain lifecycle nudge.
    marketRegime: 'UNKNOWN',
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

const brain = (entries: Array<[string, BrainLifecycleState]>) => new Map(entries);
const coverage = (entries: Array<[string, number]>) => new Map(entries);

test('Brain nudge only breaks ties within the same coverage tier (SHADOW)', () => {
  const demoted = signal({ symbol: 'AAA260920C00580000', strategyVersion: 'ORB_BREAKOUT_V1' });
  const promoted = signal({ symbol: 'ZZZ260920C00580000', strategyVersion: 'VWAP_PULLBACK_V1' });
  const exec = coverage([['ORB_BREAKOUT_V1', 0], ['VWAP_PULLBACK_V1', 0]]);

  const withoutBrain = rankAutoTraderCandidates([demoted, promoted], 'SHADOW', 1, { executedTodayByStrategy: exec });
  assert.equal(withoutBrain[0].strategyVersion, 'ORB_BREAKOUT_V1', 'equal rank falls back to symbol order');

  const withBrain = rankAutoTraderCandidates([demoted, promoted], 'SHADOW', 1, {
    executedTodayByStrategy: exec,
    brainStatuses: brain([['ORB_BREAKOUT_V1', 'DEMOTED'], ['VWAP_PULLBACK_V1', 'PROMOTED']])
  });
  assert.equal(withBrain[0].strategyVersion, 'VWAP_PULLBACK_V1', 'PROMOTED outranks DEMOTED at equal coverage/EV/RR');
});

test('coverage still dominates the Brain nudge so DEMOTED strategies keep exploring', () => {
  const demotedUnderQuota = signal({ symbol: 'SPY260920C00580000', strategyVersion: 'ORB_BREAKOUT_V1', netExpectedValueUSD: 50 });
  const promotedOverQuota = signal({ symbol: 'QQQ260920C00510000', strategyVersion: 'VWAP_PULLBACK_V1', netExpectedValueUSD: 500 });
  const exec = coverage([
    ['ORB_BREAKOUT_V1', 0],
    ['VWAP_PULLBACK_V1', DAILY_STRATEGY_COVERAGE_QUOTA]
  ]);
  const ranked = rankAutoTraderCandidates([promotedOverQuota, demotedUnderQuota], 'SHADOW', 1, {
    executedTodayByStrategy: exec,
    brainStatuses: brain([['ORB_BREAKOUT_V1', 'DEMOTED'], ['VWAP_PULLBACK_V1', 'PROMOTED']])
  });
  assert.equal(ranked[0].strategyVersion, 'ORB_BREAKOUT_V1', 'under-quota DEMOTED is still exercised ahead of an over-quota PROMOTED strategy');
});

test('LIVE ranking is byte-identical and ignores Brain statuses', () => {
  const demotedHighEv = signal({ symbol: 'SPY260920C00580000', strategyVersion: 'ORB_BREAKOUT_V1', netExpectedValueUSD: 500 });
  const promotedLowEv = signal({ symbol: 'QQQ260920C00510000', strategyVersion: 'VWAP_PULLBACK_V1', netExpectedValueUSD: 50 });
  const ranked = rankAutoTraderCandidates([promotedLowEv, demotedHighEv], 'LIVE', 1, {
    brainStatuses: brain([['ORB_BREAKOUT_V1', 'DEMOTED'], ['VWAP_PULLBACK_V1', 'PROMOTED']])
  });
  assert.equal(ranked[0].strategyVersion, 'ORB_BREAKOUT_V1', 'LIVE stays strict EV ranking; Brain never affects LIVE');
});

test('Q3 cohort delta only breaks ties within the same coverage tier (SHADOW)', () => {
  const flagged = signal({ symbol: 'AAA260920C00580000', strategyVersion: 'ORB_BREAKOUT_V1' });
  const clean = signal({ symbol: 'ZZZ260920C00580000', strategyVersion: 'VWAP_PULLBACK_V1' });
  const exec = coverage([['ORB_BREAKOUT_V1', 0], ['VWAP_PULLBACK_V1', 0]]);

  const withoutDelta = rankAutoTraderCandidates([flagged, clean], 'SHADOW', 1, { executedTodayByStrategy: exec });
  assert.equal(withoutDelta[0].strategyVersion, 'ORB_BREAKOUT_V1', 'equal rank falls back to symbol order');

  const withDelta = rankAutoTraderCandidates([flagged, clean], 'SHADOW', 1, {
    executedTodayByStrategy: exec,
    brainCohortDeltas: new Map([['ORB_BREAKOUT_V1', -4]])
  });
  assert.equal(withDelta[0].strategyVersion, 'VWAP_PULLBACK_V1', 'cohort-flagged strategy ranks behind a clean equal-tier strategy');
});

test('coverage still dominates the Q3 cohort delta (SHADOW)', () => {
  const flaggedUnderQuota = signal({ symbol: 'SPY260920C00580000', strategyVersion: 'ORB_BREAKOUT_V1', netExpectedValueUSD: 50 });
  const cleanOverQuota = signal({ symbol: 'QQQ260920C00510000', strategyVersion: 'VWAP_PULLBACK_V1', netExpectedValueUSD: 500 });
  const exec = coverage([
    ['ORB_BREAKOUT_V1', 0],
    ['VWAP_PULLBACK_V1', DAILY_STRATEGY_COVERAGE_QUOTA]
  ]);
  const ranked = rankAutoTraderCandidates([cleanOverQuota, flaggedUnderQuota], 'SHADOW', 1, {
    executedTodayByStrategy: exec,
    brainCohortDeltas: new Map([['ORB_BREAKOUT_V1', -4]])
  });
  assert.equal(ranked[0].strategyVersion, 'ORB_BREAKOUT_V1', 'under-quota flagged strategy still explores ahead of an over-quota clean strategy');
});

test('LIVE ranking ignores Q3 cohort deltas', () => {
  const flaggedHighEv = signal({ symbol: 'SPY260920C00580000', strategyVersion: 'ORB_BREAKOUT_V1', netExpectedValueUSD: 500 });
  const cleanLowEv = signal({ symbol: 'QQQ260920C00510000', strategyVersion: 'VWAP_PULLBACK_V1', netExpectedValueUSD: 50 });
  const ranked = rankAutoTraderCandidates([cleanLowEv, flaggedHighEv], 'LIVE', 1, {
    brainCohortDeltas: new Map([['ORB_BREAKOUT_V1', -4]])
  });
  assert.equal(ranked[0].strategyVersion, 'ORB_BREAKOUT_V1', 'LIVE stays strict EV ranking; cohort delta never affects LIVE');
});
