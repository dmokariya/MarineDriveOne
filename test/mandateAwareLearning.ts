import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCapitalAllocationResearchReport } from '../src/utils/capitalAllocationResearch';
import type { EmpiricalTradeOutcome } from '../src/utils/probabilityCalibrator';

function trade(id: string, overrides: Partial<EmpiricalTradeOutcome> & Record<string, unknown>): EmpiricalTradeOutcome {
  return {
    id,
    strategyVersion: 'TEST_STRATEGY',
    symbol: 'NIFTY26SEP24800CE',
    category: 'INDEX_FNO',
    underlying: 'NIFTY',
    instrumentType: 'OPTION',
    optionType: 'CE',
    positionSide: 'LONG',
    expiryClass: 'WEEKLY',
    marketRegime: 'BULLISH_TREND',
    timeBucket: 'OPENING_ORB',
    entryPrice: 100,
    exitPrice: 101,
    quantity: 65,
    grossPnlINR: 10,
    netPnlINR: 10,
    rMultiple: 0.1,
    costsINR: 0,
    result: 'WIN',
    timestampMs: new Date('2026-08-01T10:00:00+05:30').getTime(),
    tradingMode: 'LIVE',
    isExecutionVerified: true,
    quoteSource: 'ZERODHA_KITE_LIVE',
    depthAvailable: true,
    executionQuality: 'VERIFIED_DEPTH',
    brokerOrderId: `B-${id}`,
    brokerExitId: `X-${id}`,
    origin: 'AUTO',
    ...overrides
  } as EmpiricalTradeOutcome;
}

test('profitable low-win-rate ASYMMETRIC evidence is not judged bad solely due to win rate', () => {
  const trades = [
    ...Array.from({ length: 2 }, (_, idx) => trade(`asym-win-${idx}`, {
      strategyVersion: 'BREAKOUT_MOMENTUM_V1',
      strategyMandate: 'ASYMMETRIC',
      netPnlINR: 100,
      grossPnlINR: 100,
      rMultiple: 5,
      result: 'WIN'
    })),
    ...Array.from({ length: 8 }, (_, idx) => trade(`asym-loss-${idx}`, {
      strategyVersion: 'BREAKOUT_MOMENTUM_V1',
      strategyMandate: 'ASYMMETRIC',
      netPnlINR: -10,
      grossPnlINR: -10,
      rMultiple: -0.5,
      result: 'LOSS'
    }))
  ];

  const strategy = buildCapitalAllocationResearchReport(trades).groups.find(group => group.key === 'STRATEGY|BREAKOUT_MOMENTUM_V1');
  assert.equal(strategy?.winRatePct, 20);
  assert.equal(strategy?.netExpectancyINR, 12);
  assert.equal(strategy?.mandateAnalysis.strategyMandate, 'ASYMMETRIC');
  assert.equal(strategy?.mandateAnalysis.verdict, 'POSITIVE_RESEARCH');
  assert.equal(strategy?.learningEligibility.mayInfluenceAutoTrader, false);
});

test('high-win-rate COMPOUNDER with negative expectancy is not judged good', () => {
  const trades = [
    ...Array.from({ length: 8 }, (_, idx) => trade(`comp-win-${idx}`, {
      strategyVersion: 'VWAP_REBOUND_V1',
      strategyMandate: 'COMPOUNDER',
      netPnlINR: 5,
      grossPnlINR: 5,
      rMultiple: 0.1,
      result: 'WIN'
    })),
    ...Array.from({ length: 2 }, (_, idx) => trade(`comp-loss-${idx}`, {
      strategyVersion: 'VWAP_REBOUND_V1',
      strategyMandate: 'COMPOUNDER',
      netPnlINR: -50,
      grossPnlINR: -50,
      rMultiple: -1,
      result: 'LOSS'
    }))
  ];

  const strategy = buildCapitalAllocationResearchReport(trades).groups.find(group => group.key === 'STRATEGY|VWAP_REBOUND_V1');
  assert.equal(strategy?.winRatePct, 80);
  assert.equal(strategy?.netExpectancyINR, -6);
  assert.equal(strategy?.mandateAnalysis.strategyMandate, 'COMPOUNDER');
  assert.equal(strategy?.mandateAnalysis.verdict, 'NEGATIVE_OR_WEAK_RESEARCH');
});

test('RESEARCH mandate remains non-Live even when analytics look strong', () => {
  const trades = Array.from({ length: 10 }, (_, idx) => trade(`research-${idx}`, {
    strategyVersion: 'NEW_RESEARCH_IDEA_V1',
    strategyMandate: 'RESEARCH',
    netPnlINR: 100,
    grossPnlINR: 100,
    rMultiple: 2,
    result: 'WIN'
  }));

  const strategy = buildCapitalAllocationResearchReport(trades).groups.find(group => group.key === 'STRATEGY|NEW_RESEARCH_IDEA_V1');
  assert.equal(strategy?.mandateAnalysis.strategyMandate, 'RESEARCH');
  assert.equal(strategy?.mandateAnalysis.verdict, 'RESEARCH_ONLY');
  assert.equal(strategy?.mandateAnalysis.liveEligibleFromMandate, false);
});

test('legacy or unknown mandate evidence is restricted safely', () => {
  const trades = Array.from({ length: 10 }, (_, idx) => trade(`legacy-${idx}`, {
    strategyVersion: 'LEGACY_V1',
    strategyMandate: 'LEGACY',
    strategyMandateVersion: 'LEGACY'
  }));

  const strategy = buildCapitalAllocationResearchReport(trades).groups.find(group => group.key === 'STRATEGY|LEGACY_V1');
  assert.equal(strategy?.mandateAnalysis.strategyMandate, 'LEGACY');
  assert.equal(strategy?.mandateAnalysis.verdict, 'LEGACY_OR_UNKNOWN_RESTRICTED');
  assert.equal(strategy?.mandateAnalysis.liveEligibleFromMandate, false);
});
