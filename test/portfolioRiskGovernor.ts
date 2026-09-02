import assert from 'node:assert/strict';
import { evaluatePortfolioRiskGovernor } from '../src/utils/portfolioRiskGovernor.js';
import type { ActivePosition } from '../src/types.js';

function position(overrides: Partial<ActivePosition>): ActivePosition {
  return {
    id: `p-${Math.random()}`,
    orderId: `o-${Math.random()}`,
    symbol: 'NIFTY26SEP24800CE',
    tradingsymbol: 'NIFTY26SEP24800CE',
    exchange: 'NFO',
    direction: 'BUY',
    quantity: 50,
    entryPrice: 100,
    currentPrice: 100,
    stopLossPrice: 90,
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
    symbol: 'NIFTY26SEP24900CE',
    underlying: 'NIFTY',
    direction: 'BUY' as const,
    optionStyle: 'CALL' as const,
    entryPrice: 100,
    stopLossPrice: 90,
    quantity: 50,
    lotSize: 50,
    strategyVersion: 'ORB_BREAKOUT_V1',
    spreadPct: 0.3,
    liquidityVerified: true,
    ...overrides
  };
}

function testCorrelatedPositionsTightenRisk() {
  const result = evaluatePortfolioRiskGovernor({
    mode: 'LIVE',
    accountEquityINR: 100000,
    activePositions: [
      position({ symbol: 'NIFTY26SEP24800CE', tradingsymbol: 'NIFTY26SEP24800CE' }),
      position({ symbol: 'NIFTY26SEP24900CE', tradingsymbol: 'NIFTY26SEP24900CE' })
    ],
    candidate: candidate()
  });
  assert.equal(result.approved, false);
  assert.ok(result.reasonCodes.includes('DUPLICATE_UNDERLYING_CONCENTRATION'));
}

function testExcessivePortfolioHeatBlocks() {
  const result = evaluatePortfolioRiskGovernor({
    mode: 'LIVE',
    accountEquityINR: 100000,
    activePositions: [
      position({ symbol: 'BANKNIFTY26SEP51000CE', tradingsymbol: 'BANKNIFTY26SEP51000CE', quantity: 75, stopLossPrice: 80 })
    ],
    candidate: candidate({ quantity: 100, stopLossPrice: 70 })
  });
  assert.equal(result.approved, false);
  assert.ok(result.reasonCodes.includes('PORTFOLIO_HEAT_LIMIT_EXCEEDED'));
}

function testDiversifiedExposureStillWorks() {
  const result = evaluatePortfolioRiskGovernor({
    mode: 'LIVE',
    accountEquityINR: 200000,
    activePositions: [
      position({ symbol: 'RELIANCE', tradingsymbol: 'RELIANCE', exchange: 'NSE', quantity: 10, stopLossPrice: 95, strategyVersion: 'VWAP_PULLBACK_V1' })
    ],
    candidate: candidate({ symbol: 'BANKNIFTY26SEP51000PE', underlying: 'BANKNIFTY', optionStyle: 'PUT', quantity: 15, lotSize: 15 })
  });
  assert.equal(result.approved, true);
  assert.equal(result.decision, 'ALLOW');
}

function testExistingDailyDrawdownSafeguardStillBlocks() {
  const result = evaluatePortfolioRiskGovernor({
    mode: 'LIVE',
    accountEquityINR: 100000,
    dailyRealizedPnlINR: -900,
    activePositions: [],
    candidate: candidate()
  });
  assert.equal(result.approved, false);
  assert.ok(result.reasonCodes.includes('DAILY_DRAWDOWN_ACTIVE'));
}

function testLearningCannotOverrideGovernor() {
  const result = evaluatePortfolioRiskGovernor({
    mode: 'LIVE',
    accountEquityINR: 100000,
    learningOverrideRequested: true,
    activePositions: [
      position({ symbol: 'NIFTY26SEP24800CE', tradingsymbol: 'NIFTY26SEP24800CE' }),
      position({ symbol: 'NIFTY26SEP24900CE', tradingsymbol: 'NIFTY26SEP24900CE' })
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
    accountEquityINR: 100000,
    activePositions: [
      position({ symbol: 'BANKNIFTY26SEP51000CE', tradingsymbol: 'BANKNIFTY26SEP51000CE' }),
      position({ symbol: 'BANKNIFTY26SEP51100CE', tradingsymbol: 'BANKNIFTY26SEP51100CE' }),
      position({ symbol: 'FINNIFTY26SEP23000CE', tradingsymbol: 'FINNIFTY26SEP23000CE' }),
      position({ symbol: 'FINNIFTY26SEP23100CE', tradingsymbol: 'FINNIFTY26SEP23100CE' }),
      position({ symbol: 'MIDCPNIFTY26SEP13000CE', tradingsymbol: 'MIDCPNIFTY26SEP13000CE' }),
      position({ symbol: 'SENSEX26SEP82000CE', tradingsymbol: 'SENSEX26SEP82000CE' })
    ],
    candidate: candidate({ symbol: 'NIFTY26SEP24900CE', underlying: 'NIFTY' })
  });
  assert.ok(result.portfolioGreeks, 'governor exposes measured portfolio greeks');
  assert.ok(
    Math.abs(result.portfolioGreeks.netDelta) > 3.0,
    `directional greeks exposure should accumulate > 3.0, got ${result.portfolioGreeks.netDelta}`
  );
  assert.ok(
    result.reasonCodes.includes('NET_GREEK_EXPOSURE_HIGH'),
    'high cumulative net delta emits greeks risk signal beyond position count'
  );
}

function testDiverseGreeksPortfolioStaysApproved() {
  const result = evaluatePortfolioRiskGovernor({
    mode: 'LIVE',
    accountEquityINR: 200000,
    activePositions: [
      position({ symbol: 'RELIANCE', tradingsymbol: 'RELIANCE', exchange: 'NSE', quantity: 10, stopLossPrice: 95, strategyVersion: 'VWAP_PULLBACK_V1' })
    ],
    candidate: candidate({ symbol: 'BANKNIFTY26SEP51000PE', underlying: 'BANKNIFTY', optionStyle: 'PUT', quantity: 15, lotSize: 15 })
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
