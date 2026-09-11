import assert from 'node:assert/strict';
import { evaluatePortfolioRiskGovernor } from '../src/utils/portfolioRiskGovernor.js';
import { calculatePortfolioGreeks } from '../src/utils/optionEngine.js';
import { isOptionSymbol, occOptionChar, US_OPTION_LOT_SIZE } from '../src/utils/occOptionParser.js';
import type { ActivePosition } from '../src/types.js';

// The 100x contract-multiplier guard: US options are quoted in contracts
// (1 contract = 100 shares). Risk and greeks must treat quantity as shares.

function position(overrides: Partial<ActivePosition>): ActivePosition {
  return {
    id: `p-${Math.random()}`,
    orderId: `o-${Math.random()}`,
    symbol: 'SPY250306C00580000',
    tradingsymbol: 'SPY250306C00580000',
    exchange: 'CBOE',
    direction: 'BUY',
    quantity: 2,
    entryPrice: 5.8,
    currentPrice: 5.8,
    stopLossPrice: 5.2,
    unrealizedPnL: 0,
    unrealizedPnLPct: 0,
    timestamp: '09:30:00',
    status: 'OPEN',
    mode: 'SHADOW',
    strategyVersion: 'ORB_BREAKOUT_V1',
    ...overrides
  };
}

function candidate(overrides: Record<string, unknown> = {}) {
  return {
    symbol: 'SPY250306C00590000',
    underlying: 'SPY',
    direction: 'BUY' as const,
    optionStyle: 'CALL' as const,
    entryPrice: 5.8,
    stopLossPrice: 5.2,
    quantity: 1,
    lotSize: 100,
    strategyVersion: 'ORB_BREAKOUT_V1',
    spreadPct: 0.3,
    liquidityVerified: true,
    ...overrides
  };
}

function testOCCDetectionHelpers() {
  assert.equal(isOptionSymbol('SPY250306C00580000'), true, 'OCC call detected as option');
  assert.equal(isOptionSymbol('SPY250306P00580000'), true, 'OCC put detected as option');
  assert.equal(isOptionSymbol('SPY'), false, 'equity is not an option');
  assert.equal(isOptionSymbol('NIFTY26SEP24800CE'), true, 'legacy CE-suffixed symbol still detected');
  assert.equal(occOptionChar('SPY250306C00580000'), 'C');
  assert.equal(occOptionChar('SPY250306P00580000'), 'P');
  assert.equal(occOptionChar('SPY'), undefined);
}

function testCandidateRiskIsPremiumTimesContractsTimes100() {
  // |5.8 - 5.2| = 0.6 per share; 3 contracts = 300 shares -> 180 risk.
  const res = evaluatePortfolioRiskGovernor({
    mode: 'SHADOW',
    accountEquityINR: 100000,
    activePositions: [],
    candidate: candidate({ quantity: 3 })
  });
  assert.equal(res.candidateRiskINR, 180, `option candidate risk must scale x100, got ${res.candidateRiskINR}`);
  assert.equal(res.portfolioHeatPctAfter, 0.18, 'heat reflects the 100x-understated risk now corrected');
}

function testOpenPositionRiskIsPremiumTimesContractsTimes100() {
  // Existing position 2 contracts at 0.6 spread -> 120. Candidate elsewhere is tiny.
  const res = evaluatePortfolioRiskGovernor({
    mode: 'SHADOW',
    accountEquityINR: 100000,
    activePositions: [position({ quantity: 2 })],
    candidate: candidate({ underlying: 'QQQ', symbol: 'QQQ260306P00530000', optionStyle: 'PUT', quantity: 1, entryPrice: 3.0, stopLossPrice: 2.9 })
  });
  // existing risk = 2 contracts * 0.6 * 100 = 120; candidate = 0.1 * 100 = 10; total 130 -> 0.13%
  assert.equal(res.portfolioHeatPctAfter, 0.13, `open option risk must scale x100, got heat ${res.portfolioHeatPctAfter}`);
}

function testEquityRiskIsNotScaled() {
  // 100 shares at |580-570| = 10 -> risk 1000 (1.0%), NOT 100000 (100%).
  const res = evaluatePortfolioRiskGovernor({
    mode: 'SHADOW',
    accountEquityINR: 100000,
    activePositions: [],
    candidate: { symbol: 'SPY', underlying: 'SPY', direction: 'BUY', optionStyle: 'EQUITY', entryPrice: 580, stopLossPrice: 570, quantity: 100, lotSize: 1, strategyVersion: 'ORB_BREAKOUT_V1' }
  });
  assert.equal(res.candidateRiskINR, 1000, `equity risk must NOT be multiplied, got ${res.candidateRiskINR}`);
}

function testReduceReturnsWholeContractsInContracts() {
  // 100 contracts pushes heat > soft (5%) but < max (8%): 0.6*100*100 = 6000 -> 6%.
  // Reduce to fit soft limit 5000 -> floor(5000 / (0.6*100)) = 83 contracts.
  const res = evaluatePortfolioRiskGovernor({
    mode: 'SHADOW',
    accountEquityINR: 100000,
    activePositions: [],
    candidate: candidate({ quantity: 100 })
  });
  assert.equal(res.decision, 'REDUCE');
  assert.equal(res.approved, true);
  assert.equal(res.adjustedQuantity, 83, `reduced option quantity must be whole contracts, got ${res.adjustedQuantity}`);
  assert.equal(res.candidateRiskINR, 4980, 'reduced risk = 0.6 * 83 * 100');
}

function testGreeksAreShareEquivalent() {
  const g = calculatePortfolioGreeks([
    { tradingsymbol: 'SPY250306C00580000', quantity: 1, delta: 0.5 },
    { tradingsymbol: 'SPY250306P00580000', quantity: 1, delta: -0.5 }
  ]);
  // 0.5*100 - 0.5*100 = 0 net delta; total exposure = 100 * 5.8 (currentPrice default 100 fallback).
  assert.equal(g.netDelta, 0, `net delta must be share-equivalent, got ${g.netDelta}`);
  assert.ok(g.totalExposureINR >= 10000, `option exposure must be x100 shares, got ${g.totalExposureINR}`);

  const withEquity = calculatePortfolioGreeks([{ tradingsymbol: 'SPY', quantity: 100, currentPrice: 580 }]);
  assert.equal(withEquity.netDelta, 100, '100 shares of stock = delta 100');
  assert.equal(withEquity.totalExposureINR, 58000, 'equity exposure stays qty*price');
}

testOCCDetectionHelpers();
testCandidateRiskIsPremiumTimesContractsTimes100();
testOpenPositionRiskIsPremiumTimesContractsTimes100();
testEquityRiskIsNotScaled();
testReduceReturnsWholeContractsInContracts();
testGreeksAreShareEquivalent();

console.log('optionMultiplierRisk tests passed');