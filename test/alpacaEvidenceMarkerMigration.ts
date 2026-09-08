import assert from 'node:assert/strict';
import test from 'node:test';
import { isVerifiedShadowPosition, isEntryVerifiedShadowPosition, isTrustedLearningOutcome } from '../src/utils/shadowEvidence.js';
import type { ActivePosition } from '../src/types.js';
import type { EmpiricalTradeOutcome } from '../src/utils/probabilityCalibrator.js';

function pos(over: Partial<ActivePosition> = {}): ActivePosition {
  const now = Date.now();
  return {
    id: 'p1', orderId: 'o1', symbol: 'AAPL', tradingsymbol: 'AAPL', exchange: 'NASDAQ',
    direction: 'BUY', quantity: 10, entryPrice: 150, currentPrice: 151,
    highestPriceReached: 152, lowestPriceReached: 149,
    trailingStopLossPrice: 145, trailingDistancePct: 5, targetPrice: 160, stopLossPrice: 140,
    unrealizedPnL: 10, unrealizedPnLPct: 1, timestamp: new Date(now).toLocaleTimeString(),
    openedAtMs: now - 1000, status: 'OPEN', mode: 'SHADOW', isPaper: true, origin: 'AUTO',
    strategyVersion: 'VWAP_PULLBACK_V1',
    instrumentToken: 123, exitInstrumentToken: 123, lotSizeAtEntry: 1,
    bidPriceAtEntry: 149.9, askPriceAtEntry: 150.1, bidPriceAtExit: 150.9, askPriceAtExit: 151.1,
    executableDepthAtEntry: 100, executableDepthAtExit: 100,
    entryQuoteTimestampMs: now - 1000, exitQuoteTimestampMs: now - 500,
    quoteSource: 'ALPACA_LIVE',
    ...over,
  } as ActivePosition;
}

function outcome(over: Partial<EmpiricalTradeOutcome> = {}): EmpiricalTradeOutcome {
  const now = Date.now();
  return {
    id: 'out1', tradingMode: 'SHADOW', isExecutionVerified: 1 as const, quoteSource: 'ALPACA_LIVE',
    depthAvailable: 1 as const, executionQuality: 'VERIFIED_SHADOW', strategyVersion: 'VWAP_PULLBACK_V1',
    symbol: 'AAPL', category: 'EQUITY', marketRegime: 'BULLISH_TREND', timeBucket: 'REGULAR',
    entryPrice: 150.1, exitPrice: 150.9, quantity: 10, grossPnlINR: 8, netPnlINR: 6, rMultiple: 0.5,
    costsINR: 2, result: 'WIN', timestampMs: now, origin: 'AUTO', evidenceProof: {
      direction: 'BUY', openedAtMs: now - 5000, instrumentToken: 123, exitInstrumentToken: 123,
      lotSizeAtEntry: 1, bidPriceAtEntry: 149.9, askPriceAtEntry: 150.1, bidPriceAtExit: 150.9, askPriceAtExit: 151.1,
      executableDepthAtEntry: 100, executableDepthAtExit: 100,
      entryQuoteTimestampMs: now - 5000, exitQuoteTimestampMs: now - 1000,
      entryDepth: [{ price: 150.1, quantity: 100 }], exitDepth: [{ price: 150.9, quantity: 100 }],
    },
    ...over,
  } as unknown as EmpiricalTradeOutcome;
}

test('Issue12: ALPACA_LIVE passes isVerifiedShadowPosition', () => {
  assert.equal(isVerifiedShadowPosition(pos()), true);
});

test('Issue12: ZERODHA_KITE_LIVE is rejected (quarantined)', () => {
  assert.equal(isVerifiedShadowPosition(pos({ quoteSource: 'ZERODHA_KITE_LIVE' } as unknown as ActivePosition)), false);
});

test('Issue12: ALPACA_LIVE passes isEntryVerifiedShadowPosition', () => {
  assert.equal(isEntryVerifiedShadowPosition(pos()), true);
});

test('Issue12: ALPACA_LIVE passes isTrustedLearningOutcome', () => {
  assert.equal(isTrustedLearningOutcome(outcome()), true);
});

test('Issue12: legacy ZERODHA quote cannot enter trusted learning', () => {
  assert.equal(isTrustedLearningOutcome(outcome({ quoteSource: 'ZERODHA_KITE_LIVE' as unknown as EmpiricalTradeOutcome['quoteSource'] })), false);
});

test('Issue11: ESTIMATED_TICK cannot enter trusted learning', () => {
  assert.equal(isTrustedLearningOutcome(outcome({ quoteSource: 'ESTIMATED_TICK' as unknown as EmpiricalTradeOutcome['quoteSource'] })), false);
});
