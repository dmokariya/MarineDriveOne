import assert from 'node:assert/strict';
import { evaluatePortfolioRiskGovernor } from '../src/utils/portfolioRiskGovernor.js';
import { calculatePortfolioGreeks } from '../src/utils/optionEngine.js';
import { isOptionSymbol, occOptionChar } from '../src/utils/occOptionParser.js';
import type { ActivePosition } from '../src/types.js';

// Canonical quantity unit is SHARES. US options are normalized to 100 shares per
// contract at entry/reconciliation, so risk and greeks operate directly on
// share-quantity (no implicit 100x contract multiplier anywhere in the stack).

function position(overrides: Partial<ActivePosition>): ActivePosition {
  return {
    id: `p-${Math.random()}`,
    orderId: `o-${Math.random()}`,
    symbol: 'SPY250306C00580000',
    tradingsymbol: 'SPY250306C00580000',
    exchange: 'CBOE',
    direction: 'BUY',
    quantity: 200,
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
    quantity: 100,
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

function testCandidateRiskIsShareEquivalent() {
  // |5.8 - 5.2| = 0.6 per share; 300 shares = 300 * 0.6 = 180 risk.
  const res = evaluatePortfolioRiskGovernor({
    mode: 'SHADOW',
    accountEquityINR: 100000,
    activePositions: [],
    candidate: candidate({ quantity: 300 })
  });
  assert.equal(res.candidateRiskINR, 180, `option candidate risk is share-quantity, got ${res.candidateRiskINR}`);
  assert.equal(res.portfolioHeatPctAfter, 0.18, 'heat reflects share-quantity risk');
}

function testOpenPositionRiskIsShareEquivalent() {
  // Existing position 200 shares at 0.6 spread -> 120. Candidate elsewhere is tiny.
  const res = evaluatePortfolioRiskGovernor({
    mode: 'SHADOW',
    accountEquityINR: 100000,
    activePositions: [position({ quantity: 200 })],
    candidate: candidate({ underlying: 'QQQ', symbol: 'QQQ260306P00530000', optionStyle: 'PUT', quantity: 100, entryPrice: 3.0, stopLossPrice: 2.9 })
  });
  // existing risk = 200 * 0.6 = 120; candidate = 100 * 0.1 = 10; total 130 -> 0.13%
  assert.equal(res.portfolioHeatPctAfter, 0.13, `open option risk must be share-quantity, got heat ${res.portfolioHeatPctAfter}`);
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

function testReduceReturnsWholeContractsInShares() {
  // 10000 shares pushes heat > soft (5%) but < max (8%): 0.6*10000 = 6000 -> 6%.
  // Reduce to fit soft limit 5000 -> floor(5000 / 0.6) = 8333 -> snap to 100 = 8300.
  const res = evaluatePortfolioRiskGovernor({
    mode: 'SHADOW',
    accountEquityINR: 100000,
    activePositions: [],
    candidate: candidate({ quantity: 10000 })
  });
  assert.equal(res.decision, 'REDUCE');
  assert.equal(res.approved, true);
  assert.equal(res.adjustedQuantity, 8300, `reduced quantity must be whole contracts in shares, got ${res.adjustedQuantity}`);
  assert.equal(res.candidateRiskINR, 4980, 'reduced risk = 0.6 * 8300');
}

function testGreeksAreShareEquivalent() {
  const g = calculatePortfolioGreeks([
    { tradingsymbol: 'SPY250306C00580000', quantity: 100, delta: 0.5 },
    { tradingsymbol: 'SPY250306P00580000', quantity: 100, delta: -0.5 }
  ]);
  // 0.5*100 - 0.5*100 = 0 net delta; total exposure = 100 * price(default 100) = 10000 each.
  assert.equal(g.netDelta, 0, `net delta must be share-equivalent, got ${g.netDelta}`);
  assert.ok(g.totalExposureINR >= 10000, `option exposure must be shares x price, got ${g.totalExposureINR}`);

  const withEquity = calculatePortfolioGreeks([{ tradingsymbol: 'SPY', quantity: 100, currentPrice: 580 }]);
  assert.equal(withEquity.netDelta, 100, '100 shares of stock = delta 100');
  assert.equal(withEquity.totalExposureINR, 58000, 'equity exposure stays qty*price');
}

testOCCDetectionHelpers();
testCandidateRiskIsShareEquivalent();
testOpenPositionRiskIsShareEquivalent();
testEquityRiskIsNotScaled();
testReduceReturnsWholeContractsInShares();
testGreeksAreShareEquivalent();

console.log('optionMultiplierRisk tests passed');
