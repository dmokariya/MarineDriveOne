import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateLearningEligibility } from '../src/utils/learningEligibility';
import { buildCapitalAllocationResearchReport } from '../src/utils/capitalAllocationResearch';
import type { EmpiricalTradeOutcome } from '../src/utils/probabilityCalibrator';

function outcome(id: string, overrides: Partial<EmpiricalTradeOutcome> & Record<string, unknown> = {}): EmpiricalTradeOutcome {
  return {
    id,
    strategyVersion: 'FROZEN_CHAMPION',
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
    exitPrice: 108,
    quantity: 65,
    grossPnlINR: 520,
    netPnlINR: 470,
    rMultiple: 0.72,
    costsINR: 50,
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
    evidenceConfidencePct: 82,
    outOfSampleConfirmed: true,
    volatilityRegime: 'NORMAL',
    ...overrides
  } as EmpiricalTradeOutcome;
}

test('canonical eligibility blocks 100 trusted observations from one trading day', () => {
  const eligibility = evaluateLearningEligibility({
    sampleSize: 100,
    uniqueTradingDays: 1,
    calendarSpanDays: 1,
    maxSingleDayContributionPct: 100,
    regimes: ['BULLISH_TREND', 'CHOPPY_SIDEWAYS'],
    volatilityRegimes: ['NORMAL', 'EXPANDING'],
    hasOutOfSampleConfirmation: true,
    evidenceConfidencePct: 82
  });
  assert.equal(eligibility.mayInfluenceAutoTrader, false);
  assert.equal(eligibility.mayInfluenceLive, false);
  assert.match(eligibility.reasons.join(' '), /unique trading sessions < 10/i);
});

test('adequate multi-day trusted evidence can become eligible research input', () => {
  const eligibility = evaluateLearningEligibility({
    sampleSize: 120,
    uniqueTradingDays: 15,
    calendarSpanDays: 15,
    maxSingleDayContributionPct: 10,
    regimes: ['BULLISH_TREND', 'CHOPPY_SIDEWAYS'],
    volatilityRegimes: ['NORMAL', 'EXPANDING'],
    hasOutOfSampleConfirmation: true,
    evidenceConfidencePct: 82
  });
  assert.equal(eligibility.status, 'ELIGIBLE_RESEARCH_INPUT');
  assert.equal(eligibility.mayInfluenceAutoTrader, true);
});

test('missing out-of-sample confirmation is not eligible', () => {
  const eligibility = evaluateLearningEligibility({
    sampleSize: 120,
    uniqueTradingDays: 15,
    calendarSpanDays: 15,
    maxSingleDayContributionPct: 10,
    regimes: ['BULLISH_TREND', 'CHOPPY_SIDEWAYS'],
    hasOutOfSampleConfirmation: false,
    evidenceConfidencePct: 82
  });
  assert.equal(eligibility.mayInfluenceAutoTrader, false);
  assert.equal(eligibility.requiresOutOfSampleConfirmation, true);
});

test('regime-specific evidence remains context-restricted rather than globally generalized', () => {
  const eligibility = evaluateLearningEligibility({
    sampleSize: 120,
    uniqueTradingDays: 15,
    calendarSpanDays: 15,
    maxSingleDayContributionPct: 10,
    regimes: ['BULLISH_TREND'],
    volatilityRegimes: ['NORMAL'],
    hasOutOfSampleConfirmation: true,
    evidenceConfidencePct: 82
  });
  assert.equal(eligibility.status, 'ELIGIBLE_RESEARCH_INPUT');
  assert.equal(eligibility.restrictedToObservedRegime, true);
  assert.match(eligibility.reasons.join(' '), /regime-specific/i);
});

test('capital allocation research excludes untrusted evidence before canonical eligibility', () => {
  const trusted = Array.from({ length: 120 }, (_, idx) => outcome(`trusted-${idx}`, {
    timestampMs: new Date(`2026-08-${String((idx % 15) + 1).padStart(2, '0')}T10:00:00+05:30`).getTime(),
    marketRegime: idx % 2 === 0 ? 'BULLISH_TREND' : 'CHOPPY_SIDEWAYS',
    volatilityRegime: idx % 2 === 0 ? 'NORMAL' : 'EXPANDING'
  }));
  const untrusted = Array.from({ length: 200 }, (_, idx) => outcome(`untrusted-${idx}`, {
    tradingMode: 'SHADOW',
    executionQuality: 'ESTIMATED',
    quoteSource: 'SHADOW_SIMULATED',
    isExecutionVerified: false,
    brokerOrderId: undefined,
    brokerExitId: undefined
  }));

  const report = buildCapitalAllocationResearchReport([...trusted, ...untrusted]);
  const global = report.groups.find(group => group.hierarchyLevel === 'GLOBAL');
  assert.equal(global?.sampleSize, 120);
  assert.equal(global?.learningEligibility.mayInfluenceAutoTrader, true);
});
