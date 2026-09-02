import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calculateBlackScholes } from '../src/utils/quant/blackScholes.js';

test('expired calls and puts return intrinsic value without remaining decay', () => {
  for (const timeToExpiryYears of [0, -1]) for (const isCall of [true, false]) {
    const result = calculateBlackScholes({ spot: 101, strike: 100, timeToExpiryYears, riskFreeRate: .06, iv: .2, isCall });
    assert.equal(result.theoreticalPrice, isCall ? 1 : 0);
    assert.equal(result.gamma, 0);
    assert.equal(result.thetaPerDay, 0);
    assert.equal(result.vegaPer1Pct, 0);
  }
});
test('one-second-to-expiry Greeks remain finite without fabricating 52 minutes', () => {
  const result = calculateBlackScholes({ spot: 100, strike: 100, timeToExpiryYears: 1 / (365.25 * 86400), riskFreeRate: .06, iv: .2, isCall: true });
  assert.ok(Object.values(result).every(Number.isFinite));
  assert.ok(result.theoreticalPrice <= .05);
});
