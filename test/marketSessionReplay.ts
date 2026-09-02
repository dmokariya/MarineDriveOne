import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getMockBrokerSessionCandles,
  getMockBrokerDepthSnapshot
} from './fixtures/marketSessionFixtures';
import { calculateVerifiedKeyMarketLevels } from '../src/utils/keyMarketLevels';
import { evaluateExecutionQuoteEligibility, type ExecutionQuoteInput } from '../src/utils/executionEligibility';

test('derives key market levels correctly from verified broker session fixture', () => {
  const candles = getMockBrokerSessionCandles();
  const levels = calculateVerifiedKeyMarketLevels(candles);

  // Assert verification status
  assert.equal(levels.status, 'VERIFIED');
  assert.match(levels.reason, /Broker-backed levels/);

  // Prior Day Levels check (High = 24780, Low = 24450, Close = 24650)
  assert.equal(levels.pdh, 24780);
  assert.equal(levels.pdl, 24450);
  assert.equal(levels.pdc, 24650);

  // CPR Calculation: Pivot = (24780 + 24450 + 24650) / 3 = 24626.67
  // Bottom = (24780 + 24450) / 2 = 24615.00
  // Top = (2 * 24626.67) - 24615.00 = 24638.34
  assert.equal(levels.pivotPoint, 24626.67);
  assert.equal(levels.cprBottom, 24615);
  assert.equal(levels.cprTop, 24638.33);

  // 15-minute Opening Range (High = 24720, Low = 24620)
  assert.equal(levels.orb15mHigh, 24720);
  assert.equal(levels.orb15mLow, 24620);
});

test('verifies execution quote eligibility using market depth fixture', () => {
  const now = Date.now();
  const depth = getMockBrokerDepthSnapshot(145.0, 65);
  const quoteInput: ExecutionQuoteInput = {
    instrumentToken: 123456,
    lastPrice: 145.0,
    timestampMs: now - 200,
    volume: 50000,
    oi: 120000,
    source: 'ZERODHA_KITE_LIVE',
    lotSize: 65,
    depth
  };

  const eligibility = evaluateExecutionQuoteEligibility({
    quote: quoteInput,
    quantity: 65,
    direction: 'BUY',
    requireOpenInterest: true,
    nowMs: now
  });

  assert.equal(eligibility.approved, true);
  assert.equal(eligibility.verificationStatus, 'VERIFIED_REAL_DEPTH');
  assert.equal(eligibility.fillPrice, 145.1); // Best ask from sell side
  assert.ok(eligibility.executableDepth >= 65);
});

