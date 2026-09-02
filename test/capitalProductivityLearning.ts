import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateCandidateCapitalProductivity, calculateCompletedTradeCapitalProductivity } from '../src/utils/capitalProductivityMetrics';
import { buildCapitalAllocationResearchReport } from '../src/utils/capitalAllocationResearch';
import { registerCandidateSelectionSetForReplay, getOpportunityReplays } from '../src/utils/opportunityReplay';
import type { ActivePosition, LiveTradeSignal } from '../src/types';
import type { EmpiricalTradeOutcome } from '../src/utils/probabilityCalibrator';

(globalThis as any).localStorage = (() => {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) || null,
    setItem: (key: string, value: string) => data.set(key, value),
    removeItem: (key: string) => data.delete(key),
    clear: () => data.clear()
  };
})();

function signal(symbol: string, ev: number, capital: number, risk: number): LiveTradeSignal {
  return {
    id: symbol,
    symbol,
    category: 'NIFTY_FNO',
    assetName: symbol,
    direction: 'BUY',
    timeframe: '5m',
    entryPrice: 100,
    targetPrice: 120,
    stopLossPrice: 90,
    winProbabilityPct: 55,
    riskRewardRatio: 2,
    confidenceLevel: 'MEDIUM',
    indicatorConfluence: [],
    timestamp: '10:00:00',
    source: 'ZERODHA_KITE_LIVE',
    dataTimestampMs: 1,
    spotPriceUsed: 24800,
    underlyingSymbol: symbol.startsWith('BANK') ? 'BANKNIFTY' : 'NIFTY',
    expectedTimeHorizon: '10 - 20 Mins',
    netExpectedValueINR: ev,
    capitalRequiredINR: capital,
    maxRiskINR: risk,
    likelihoodCalculation: { expectedValueINR: ev } as any,
    zerodhaPayload: { tradingsymbol: symbol, exchange: 'NFO', transaction_type: 'BUY', quantity: 65, order_type: 'LIMIT', product: 'MIS', price: 100 }
  };
}

test('capital productivity uses actual trade values and leaves unavailable measurements null', () => {
  const openedAtMs = Date.now() - 30 * 60_000;
  const pos = {
    id: 'p1',
    orderId: 'o1',
    symbol: 'NIFTY26SEP24800CE',
    tradingsymbol: 'NIFTY26SEP24800CE',
    exchange: 'NFO',
    direction: 'BUY',
    quantity: 65,
    entryPrice: 100,
    currentPrice: 110,
    stopLossPrice: 90,
    openedAtMs,
    unrealizedPnL: 650,
    unrealizedPnLPct: 10,
    timestamp: '10:00:00',
    status: 'OPEN',
    mfe: 900,
    mae: -260,
    mfePct: 13.85,
    maePct: -4,
    mfeR: 1.38,
    maeR: -0.4
  } as ActivePosition;

  const metrics = calculateCompletedTradeCapitalProductivity(pos, 600, 50);
  assert.equal(metrics.capitalDeployedINR, 6500);
  assert.equal(metrics.capitalAtRiskINR, 650);
  assert.equal(metrics.returnOnCapitalPct, 9.23);
  assert.equal(metrics.pnlPerRiskINR, 0.92);
  assert.equal(metrics.MFE_INR, 900);
  assert.equal(metrics.MAE_INR, -260);
  assert.equal(metrics.timeToMFESeconds, null);
  assert.equal(metrics.verificationStatus, 'VERIFIED');
});

test('sub-1-lot candidate capital metrics remain unverifiable and do not fabricate capital returns', () => {
  const metrics = calculateCandidateCapitalProductivity(signal('NIFTY26SEP24800CE', 100, 0, 0));
  assert.equal(metrics.expectedReturnOnCapitalPct, null);
  assert.equal(metrics.expectedProfitPerRiskINR, null);
  assert.equal(metrics.verificationStatus, 'UNVERIFIED');
});

test('AutoTrader choice set retains selected and eligible-but-not-selected candidates', () => {
  localStorage.clear();
  const selected = signal('BANKNIFTY26SEP52000CE', 900, 7500, 1500);
  const rejected = signal('NIFTY26SEP24800CE', 300, 6500, 650);
  const records = registerCandidateSelectionSetForReplay([selected], [selected, rejected]);
  assert.equal(records.length, 2);
  assert.equal(records[0].selectionRole, 'SELECTED');
  assert.equal(records[1].selectionRole, 'ELIGIBLE_NOT_SELECTED');
  assert.equal(records[1].selectedCandidateSymbol, selected.symbol);
  assert.equal(getOpportunityReplays().length, 2);
});

test('capital allocation research respects trusted evidence tiers and N<20 observation only', () => {
  const base: EmpiricalTradeOutcome = {
    id: 'o1',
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
    exitPrice: 110,
    quantity: 65,
    grossPnlINR: 650,
    netPnlINR: 600,
    rMultiple: 0.92,
    costsINR: 50,
    result: 'WIN',
    timestampMs: Date.now(),
    tradingMode: 'LIVE',
    isExecutionVerified: true,
    quoteSource: 'ZERODHA_KITE_LIVE',
    depthAvailable: true,
    executionQuality: 'VERIFIED_DEPTH',
    brokerOrderId: 'B1',
    brokerExitId: 'B2',
    origin: 'AUTO',
    capitalProductivityMetrics: {
      capitalDeployedINR: 6500,
      capitalAtRiskINR: 650,
      holdingTimeMinutes: 30,
      netPnlINR: 600,
      returnOnCapitalPct: 9.23,
      returnOnCapitalPerHourPct: 18.46,
      netExpectancyContributionINR: 600,
      pnlPerMinuteINR: 20,
      pnlPerRiskINR: 0.92,
      MFE_INR: 900,
      MFE_PCT: 13.85,
      MFE_R: 1.38,
      MAE_INR: -260,
      MAE_PCT: -4,
      MAE_R: -0.4,
      timeToMFESeconds: null,
      timeToMAESeconds: null,
      timeToTargetSeconds: null,
      realizedSlippageINR: 0,
      realizedSlippagePct: 0,
      totalFrictionINR: 50,
      capitalOccupancyMinutes: 30,
      verificationStatus: 'VERIFIED'
    }
  };
  const report = buildCapitalAllocationResearchReport([base, { ...base, id: 'bad', isExecutionVerified: false }]);
  const combo = report.groups.find(group => group.hierarchyLevel === 'COMBINATION');
  assert.equal(combo?.sampleSize, 1);
  assert.equal(combo?.evidenceTier, 'OBSERVATION_ONLY');
  assert.equal(report.comparisons.bestReturnOnCapital?.returnOnCapitalPct, 9.23);
});

test('100 verified trades from one day remain observation-only and cannot influence AutoTrader', () => {
  const sameDayMs = new Date('2026-08-31T10:00:00+05:30').getTime();
  const outcomes = Array.from({ length: 100 }, (_, idx): EmpiricalTradeOutcome => ({
    id: `same-day-${idx}`,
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
    exitPrice: 110,
    quantity: 65,
    grossPnlINR: 650,
    netPnlINR: 600,
    rMultiple: 0.92,
    costsINR: 50,
    result: 'WIN',
    timestampMs: sameDayMs + idx * 1000,
    tradingMode: 'LIVE',
    isExecutionVerified: true,
    quoteSource: 'ZERODHA_KITE_LIVE',
    depthAvailable: true,
    executionQuality: 'VERIFIED_DEPTH',
    brokerOrderId: `B${idx}`,
    brokerExitId: `X${idx}`,
    origin: 'AUTO'
  }));

  const report = buildCapitalAllocationResearchReport(outcomes);
  const global = report.groups.find(group => group.hierarchyLevel === 'GLOBAL');
  assert.equal(global?.sampleSize, 100);
  assert.equal(global?.uniqueTradingDays, 1);
  assert.equal(global?.evidenceTier, 'PROVISIONAL_SHADOW_ONLY');
  assert.equal(global?.learningEligibility.mayInfluenceAutoTrader, false);
  assert.match(global?.learningEligibility.reasons.join(' ') || '', /unique trading sessions < 10/i);
});

test('well-spread verified and out-of-sample evidence becomes eligible research input', () => {
  const startMs = new Date('2026-08-01T10:00:00+05:30').getTime();
  const outcomes = Array.from({ length: 120 }, (_, idx): EmpiricalTradeOutcome => {
    const dayOffset = idx % 15;
    return {
      id: `spread-${idx}`,
      strategyVersion: 'FROZEN_CHAMPION',
      symbol: idx % 2 === 0 ? 'NIFTY26SEP24800CE' : 'BANKNIFTY26SEP52000PE',
      category: 'INDEX_FNO',
      underlying: idx % 2 === 0 ? 'NIFTY' : 'BANKNIFTY',
      instrumentType: 'OPTION',
      optionType: idx % 2 === 0 ? 'CE' : 'PE',
      positionSide: 'LONG',
      expiryClass: idx % 3 === 0 ? 'MONTHLY' : 'WEEKLY',
      marketRegime: idx % 2 === 0 ? 'BULLISH_TREND' : 'CHOPPY_SIDEWAYS',
      timeBucket: idx % 2 === 0 ? 'OPENING_ORB' : 'AFTERNOON_TREND',
      entryPrice: 100,
      exitPrice: idx % 3 === 0 ? 96 : 112,
      quantity: 65,
      grossPnlINR: idx % 3 === 0 ? -260 : 780,
      netPnlINR: idx % 3 === 0 ? -300 : 730,
      rMultiple: idx % 3 === 0 ? -0.46 : 1.12,
      costsINR: 50,
      result: idx % 3 === 0 ? 'LOSS' : 'WIN',
      timestampMs: startMs + dayOffset * 86400000 + Math.floor(idx / 15) * 60000,
      tradingMode: 'LIVE',
      isExecutionVerified: true,
      quoteSource: 'ZERODHA_KITE_LIVE',
      depthAvailable: true,
      executionQuality: 'VERIFIED_DEPTH',
      brokerOrderId: `SB${idx}`,
      brokerExitId: `SX${idx}`,
      origin: 'AUTO',
      ...(idx === 119 ? { outOfSampleConfirmed: true, evidenceConfidencePct: 82, volatilityRegime: 'EXPANDING' } : { evidenceConfidencePct: 82, volatilityRegime: idx % 2 === 0 ? 'NORMAL' : 'EXPANDING' })
    } as EmpiricalTradeOutcome;
  });

  const report = buildCapitalAllocationResearchReport(outcomes);
  const global = report.groups.find(group => group.hierarchyLevel === 'GLOBAL');
  assert.equal(global?.sampleSize, 120);
  assert.equal(global?.uniqueTradingDays, 15);
  assert.equal(global?.calendarSpanDays, 15);
  assert.equal(global?.learningEligibility.mayInfluenceAutoTrader, true);
  assert.equal(global?.evidenceTier, 'ELIGIBLE_FOR_RESEARCH_INPUT');
  assert.ok(report.groups.some(group => group.hierarchyLevel === 'STRATEGY'));
  assert.ok(report.groups.some(group => group.hierarchyLevel === 'COMBINATION'));
});
