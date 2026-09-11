import test from 'node:test';
import assert from 'node:assert/strict';

import { selectExitRoutinePolicy } from '../src/utils/exitRoutinePolicy';
import { buildExitLearningResearch } from '../src/utils/exitLearningResearch';
import type { CounterfactualExitObservation } from '../src/utils/opportunityReplay';
import type { EmpiricalTradeOutcome } from '../src/utils/probabilityCalibrator';

test('trending or asymmetric context selects a research-only runner routine', () => {
  const policy = selectExitRoutinePolicy({
    marketRegime: 'BULLISH_TREND',
    strategyMandate: 'ASYMMETRIC',
    liquidityQuality: 'GOOD'
  });

  assert.equal(policy.routineName, 'TREND_RUNNER');
  assert.equal(policy.runnerAllowed, true);
  assert.equal(policy.researchOnly, true);
  assert.equal(policy.mayChangeLiveExits, false);
});

test('volatile context banks faster without granting live exit authority', () => {
  const policy = selectExitRoutinePolicy({
    marketRegime: 'HIGH_VOLATILITY',
    strategyMandate: 'ASYMMETRIC',
    liquidityQuality: 'ACCEPTABLE'
  });

  assert.equal(policy.routineName, 'VOLATILITY_BANK_AND_RATCHET');
  assert.ok((policy.partialAtR ?? 99) < 1.5);
  assert.equal(policy.trailMode, 'PEAK_RATCHET');
  assert.equal(policy.mayChangeLiveExits, false);
});

test('choppy and poor-liquidity contexts stay defensive', () => {
  const choppy = selectExitRoutinePolicy({
    marketRegime: 'CHOPPY_SIDEWAYS',
    strategyMandate: 'COMPOUNDER'
  });
  const poorLiquidity = selectExitRoutinePolicy({
    marketRegime: 'BULLISH_TREND',
    strategyMandate: 'ASYMMETRIC',
    liquidityQuality: 'POOR'
  });

  assert.equal(choppy.routineName, 'CHOP_QUICK_CAPTURE');
  assert.equal(choppy.runnerAllowed, false);
  assert.equal(poorLiquidity.routineName, 'NORMAL_DEFENSIVE');
  assert.equal(poorLiquidity.runnerAllowed, false);
});

function counterfactual(id: string): CounterfactualExitObservation {
  return {
    id,
    tradeId: `T-${id}`,
    symbol: 'SPY',
    strategyVersion: 'ORB_BREAKOUT_V1',
    direction: 'BUY',
    quantity: 100,
    actualEntryPrice: 100,
    actualExitPrice: 106,
    actualExitReason: 'TARGET',
    actualExitPnL: 600,
    actualExitTimestampMs: Date.now(),
    postExitPrices: [],
    mfeAfterActualExitPct: 18,
    maeAfterActualExitPct: -2,
    tighterSlSimulatedPnL: 540,
    widerTargetSimulatedPnL: 940,
    optimalExitAssessment: 'Research fixture',
    status: 'COMPLETED'
  };
}

function trustedOutcome(id: string): EmpiricalTradeOutcome {
  return {
    id,
    strategyVersion: 'ORB_BREAKOUT_V1',
    symbol: 'SPY',
    category: 'INDEX_FNO',
    timeBucket: 'MIDDAY_CONSOLIDATION',
    entryPrice: 100,
    exitPrice: 106,
    quantity: 100,
    grossPnlINR: 600,
    netPnlINR: 500,
    rMultiple: 1.2,
    costsINR: 100,
    result: 'WIN',
    timestampMs: Date.now(),
    tradingMode: 'SHADOW',
    isExecutionVerified: true,
    quoteSource: 'ALPACA_LIVE',
    depthAvailable: true,
    executionQuality: 'VERIFIED_SHADOW',
    origin: 'AUTO',
    marketRegime: 'BULLISH_TREND',
    brokerOrderId: `O-${id}`,
    brokerExitId: `X-${id}`
  } as unknown as EmpiricalTradeOutcome;
}

test('exit-learning report exposes research-only invariants', () => {
  const report = buildExitLearningResearch({
    counterfactualExits: [counterfactual('1')],
    trustedOutcomes: [trustedOutcome('1')]
  });

  assert.equal(report.researchOnly, true);
  assert.equal(report.mayChangeExits, false);
  assert.equal(report.hypotheses[0]?.strategyVersion, 'ORB_BREAKOUT_V1');
});