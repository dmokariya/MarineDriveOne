import assert from 'node:assert/strict';
import { evaluatePortfolioRiskGovernor } from '../src/utils/portfolioRiskGovernor.js';
import type { ActivePosition } from '../src/types.js';

function position(overrides: Partial<ActivePosition>): ActivePosition {
  return {
    id: `p-${Math.random()}`,
    orderId: `o-${Math.random()}`,
    symbol: 'SPY250306C00580000',
    tradingsymbol: 'SPY250306C00580000',
    exchange: 'CBOE',
    direction: 'BUY',
    quantity: 100,
    entryPrice: 5.80,
    currentPrice: 5.80,
    stopLossPrice: 5.20,
    unrealizedPnL: 0,
    unrealizedPnLPct: 0,
    timestamp: '09:30:00',
    status: 'OPEN',
    mode: 'LIVE',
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
    entryPrice: 5.80,
    stopLossPrice: 5.20,
    quantity: 100,
    lotSize: 100,
    strategyVersion: 'ORB_BREAKOUT_V1',
    spreadPct: 0.3,
    liquidityVerified: true,
    ...overrides
  };
}

function testCorrelatedPositionsTightenRisk() {
  const result = evaluatePortfolioRiskGovernor({
    mode: 'LIVE',
    accountEquityUSD: 100000,
    activePositions: [
      position({ symbol: 'SPY250306C00580000', tradingsymbol: 'SPY250306C00580000' }),
      position({ symbol: 'SPY250306C00590000', tradingsymbol: 'SPY250306C00590000' })
    ],
    candidate: candidate()
  });
  assert.equal(result.approved, false);
  assert.ok(result.reasonCodes.includes('DUPLICATE_UNDERLYING_CONCENTRATION'));
}

function testExcessivePortfolioHeatBlocks() {
  const result = evaluatePortfolioRiskGovernor({
    mode: 'LIVE',
    accountEquityUSD: 100000,
    activePositions: [
      position({ symbol: 'SPY250306C00580000', tradingsymbol: 'SPY250306C00580000', quantity: 100, entryPrice: 30, stopLossPrice: 25 })
    ],
    candidate: candidate({ quantity: 100, entryPrice: 30, stopLossPrice: 10 })
  });
  assert.equal(result.approved, false);
  assert.ok(result.reasonCodes.includes('PORTFOLIO_HEAT_LIMIT_EXCEEDED'));
}

function testDiversifiedExposureStillWorks() {
  const result = evaluatePortfolioRiskGovernor({
    mode: 'LIVE',
    accountEquityUSD: 200000,
    activePositions: [
      position({ symbol: 'SPY', tradingsymbol: 'SPY', exchange: 'NASDAQ', quantity: 100, entryPrice: 580, stopLossPrice: 570, strategyVersion: 'VWAP_PULLBACK_V1' })
    ],
    candidate: candidate({ symbol: 'QQQ260306P00530000', underlying: 'QQQ', optionStyle: 'PUT', entryPrice: 3.0, stopLossPrice: 2.6, quantity: 100, lotSize: 100 })
  });
  assert.equal(result.approved, true);
  assert.equal(result.decision, 'ALLOW');
}

function testExistingDailyDrawdownSafeguardStillBlocks() {
  const result = evaluatePortfolioRiskGovernor({
    mode: 'LIVE',
    accountEquityUSD: 100000,
    dailyRealizedPnlUSD: -900,
    activePositions: [],
    candidate: candidate()
  });
  assert.equal(result.approved, false);
  assert.ok(result.reasonCodes.includes('DAILY_DRAWDOWN_ACTIVE'));
}

function testLearningCannotOverrideGovernor() {
  const result = evaluatePortfolioRiskGovernor({
    mode: 'LIVE',
    accountEquityUSD: 100000,
    learningOverrideRequested: true,
    activePositions: [
      position({ symbol: 'SPY250306C00580000', tradingsymbol: 'SPY250306C00580000' }),
      position({ symbol: 'SPY250306C00590000', tradingsymbol: 'SPY250306C00590000' })
    ],
    candidate: candidate()
  });
  assert.equal(result.learningOverrideAllowed, false);
  assert.equal(result.approved, false);
  assert.ok(result.reasonCodes.includes('LEARNING_OVERRIDE_REJECTED'));
}

function testGreekDirectionalExposureIsMeasured() {
  const result = evaluatePortfolioRiskGovernor({
    mode: 'LIVE',
    accountEquityUSD: 100000,
    activePositions: [
      position({ symbol: 'SPY250306C00580000', tradingsymbol: 'SPY250306C00580000' }),
      position({ symbol: 'SPY250306C00600000', tradingsymbol: 'SPY250306C00600000' }),
      position({ symbol: 'SPY250306C00620000', tradingsymbol: 'SPY250306C00620000' }),
      position({ symbol: 'SPY250306C00640000', tradingsymbol: 'SPY250306C00640000' }),
      position({ symbol: 'SPY250306C00660000', tradingsymbol: 'SPY250306C00660000' }),
      position({ symbol: 'SPY250306C00680000', tradingsymbol: 'SPY250306C00680000' })
    ],
    candidate: candidate({ symbol: 'SPY250306C00700000' })
  });
  assert.ok(result.portfolioGreeks, 'governor exposes measured portfolio greeks');
  assert.ok(
    Math.abs(result.portfolioGreeks.netDelta) > 300.0,
    `directional greeks exposure should exceed threshold in share-equivalent delta, got ${result.portfolioGreeks.netDelta}`
  );
  assert.ok(
    result.reasonCodes.includes('NET_GREEK_EXPOSURE_HIGH'),
    'high cumulative net delta emits greeks risk signal beyond position count'
  );
}

function testDiverseGreeksPortfolioStaysApproved() {
  const result = evaluatePortfolioRiskGovernor({
    mode: 'LIVE',
    accountEquityUSD: 200000,
    activePositions: [
      position({ symbol: 'SPY', tradingsymbol: 'SPY', exchange: 'NASDAQ', quantity: 100, entryPrice: 580, stopLossPrice: 570, strategyVersion: 'VWAP_PULLBACK_V1' })
    ],
    candidate: candidate({ symbol: 'QQQ260306P00530000', underlying: 'QQQ', optionStyle: 'PUT', entryPrice: 3.0, stopLossPrice: 2.6, quantity: 100, lotSize: 100 })
  });
  assert.ok(result.portfolioGreeks, 'governor always exposes measured portfolio greeks');
  assert.equal(result.approved, true);
  assert.equal(result.decision, 'ALLOW');
}

testCorrelatedPositionsTightenRisk();
testExcessivePortfolioHeatBlocks();
testDiversifiedExposureStillWorks();
testExistingDailyDrawdownSafeguardStillBlocks();
testLearningCannotOverrideGovernor();
testGreekDirectionalExposureIsMeasured();
testDiverseGreeksPortfolioStaysApproved();

console.log('portfolioRiskGovernor tests passed');