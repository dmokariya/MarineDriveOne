// test/occOptionParser.ts
// Tests for OCC Option Symbol Parser (GG-MD-OPT-001)

import assert from 'node:assert/strict';
import test from 'node:test';
import { parseOCCSymbol, buildOCCSymbol, isTradableOptionContract, US_OPTION_LOT_SIZE } from '../server/utils/occOptionParser.js';

test('parseOCCSymbol: valid call option', () => {
  const result = parseOCCSymbol('AAPL240920C00150000');
  assert.equal(result.isValid, true);
  assert.equal(result.rootSymbol, 'AAPL');
  assert.equal(result.optionType, 'call');
  assert.equal(result.strikePrice, 150.00);
  assert.equal(result.expirationDateStr, '2024-09-20');
  assert.ok(result.displaySymbol.includes('AAPL'));
  assert.ok(result.displaySymbol.includes('Call'));
  assert.ok(result.displaySymbol.includes('150'));
});

test('parseOCCSymbol: valid put option', () => {
  const result = parseOCCSymbol('SPY241220P00500000');
  assert.equal(result.isValid, true);
  assert.equal(result.rootSymbol, 'SPY');
  assert.equal(result.optionType, 'put');
  assert.equal(result.strikePrice, 500.00);
  assert.equal(result.expirationDateStr, '2024-12-20');
  assert.ok(result.displaySymbol.includes('Put'));
});

test('parseOCCSymbol: zero strike', () => {
  const result = parseOCCSymbol('TSLA240119C00000000');
  assert.equal(result.isValid, true);
  assert.equal(result.strikePrice, 0);
});

test('parseOCCSymbol: high strike', () => {
  const result = parseOCCSymbol('NVDA240621C01000000');
  assert.equal(result.isValid, true);
  assert.equal(result.strikePrice, 1000.00);
});

test('parseOCCSymbol: invalid format - missing strike', () => {
  const result = parseOCCSymbol('AAPL240920C');
  assert.equal(result.isValid, false);
  assert.ok(result.parseError?.includes('Invalid OCC format'));
});

test('parseOCCSymbol: invalid format - wrong length', () => {
  const result = parseOCCSymbol('AAPL240920C0015000'); // 7 digits instead of 8
  assert.equal(result.isValid, false);
});

test('parseOCCSymbol: invalid format - empty', () => {
  const result = parseOCCSymbol('');
  assert.equal(result.isValid, false);
  assert.ok(result.parseError?.includes('Empty'));
});

test('parseOCCSymbol: lowercase input normalized', () => {
  const result = parseOCCSymbol('aapl240920c00150000');
  assert.equal(result.isValid, true);
  assert.equal(result.rootSymbol, 'AAPL');
});

test('buildOCCSymbol: round-trip from parse', () => {
  const original = 'AAPL240920C00150000';
  const parsed = parseOCCSymbol(original);
  const rebuilt = buildOCCSymbol(parsed.rootSymbol, parsed.expirationDate, parsed.optionType, parsed.strikePrice);
  assert.equal(rebuilt, original);
});

test('buildOCCSymbol: put option', () => {
  const date = new Date('2024-12-20T16:00:00Z');
  const result = buildOCCSymbol('SPY', date, 'put', 500);
  assert.equal(result, 'SPY241220P00500000');
});

test('buildOCCSymbol: fractional strike', () => {
  const date = new Date('2024-09-20T16:00:00Z');
  const result = buildOCCSymbol('SPY', date, 'call', 500.50);
  assert.equal(result, 'SPY240920C00500500');
});

test('buildOCCSymbol: invalid root symbol too long', () => {
  const date = new Date('2024-09-20T16:00:00Z');
  assert.throws(() => buildOCCSymbol('TOOLONG', date, 'call', 100), /Invalid root symbol/);
});

test('buildOCCSymbol: invalid root symbol empty', () => {
  const date = new Date('2024-09-20T16:00:00Z');
  assert.throws(() => buildOCCSymbol('', date, 'call', 100), /Invalid root symbol/);
});

test('isTradableOptionContract: valid active contract', () => {
  const futureDate = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000); // 30 days out
  const result = isTradableOptionContract({
    expirationDate: futureDate,
    strikePrice: 150,
    optionType: 'call',
    rootSymbol: 'AAPL'
  });
  assert.equal(result.tradable, true);
  assert.equal(result.reasons.length, 0);
});

test('isTradableOptionContract: expired contract blocked', () => {
  const pastDate = new Date(Date.now() - 24 * 60 * 60 * 1000); // 1 day ago
  const result = isTradableOptionContract({
    expirationDate: pastDate,
    strikePrice: 150,
    optionType: 'call',
    rootSymbol: 'AAPL'
  });
  assert.equal(result.tradable, false);
  assert.ok(result.reasons.includes('EXPIRED'));
});

test('isTradableOptionContract: zero strike blocked', () => {
  const futureDate = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
  const result = isTradableOptionContract({
    expirationDate: futureDate,
    strikePrice: 0,
    optionType: 'call',
    rootSymbol: 'AAPL'
  });
  assert.equal(result.tradable, false);
  assert.ok(result.reasons.includes('INVALID_STRIKE'));
});

test('isTradableOptionContract: negative strike blocked', () => {
  const futureDate = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
  const result = isTradableOptionContract({
    expirationDate: futureDate,
    strikePrice: -10,
    optionType: 'call',
    rootSymbol: 'AAPL'
  });
  assert.equal(result.tradable, false);
  assert.ok(result.reasons.includes('INVALID_STRIKE'));
});

test('isTradableOptionContract: strike too high blocked', () => {
  const futureDate = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
  const result = isTradableOptionContract({
    expirationDate: futureDate,
    strikePrice: 15000,
    optionType: 'call',
    rootSymbol: 'AAPL'
  });
  assert.equal(result.tradable, false);
  assert.ok(result.reasons.includes('STRIKE_TOO_HIGH'));
});

test('isTradableOptionContract: SPY strike increment validation', () => {
  const futureDate = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
  
  // SPY < $50: 0.5 increments
  let result = isTradableOptionContract({
    expirationDate: futureDate,
    strikePrice: 49.5,
    optionType: 'call',
    rootSymbol: 'SPY'
  });
  assert.equal(result.tradable, true);
  
  result = isTradableOptionContract({
    expirationDate: futureDate,
    strikePrice: 49.25,
    optionType: 'call',
    rootSymbol: 'SPY'
  });
  assert.equal(result.tradable, false);
  assert.ok(result.reasons.some(r => r.includes('STRIKE_INCREMENT')));
  
  // SPY $50-$200: $1 increments
  result = isTradableOptionContract({
    expirationDate: futureDate,
    strikePrice: 150,
    optionType: 'call',
    rootSymbol: 'SPY'
  });
  assert.equal(result.tradable, true);
  
  result = isTradableOptionContract({
    expirationDate: futureDate,
    strikePrice: 150.5,
    optionType: 'call',
    rootSymbol: 'SPY'
  });
  assert.equal(result.tradable, false);
  
  // SPY > $200: $5 increments
  result = isTradableOptionContract({
    expirationDate: futureDate,
    strikePrice: 250,
    optionType: 'call',
    rootSymbol: 'SPY'
  });
  assert.equal(result.tradable, true);
  
  result = isTradableOptionContract({
    expirationDate: futureDate,
    strikePrice: 252,
    optionType: 'call',
    rootSymbol: 'SPY'
  });
  assert.equal(result.tradable, false);
});

test('isTradableOptionContract: AAPL strike increment validation', () => {
  const futureDate = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
  
  // AAPL < $50: 0.5
  let result = isTradableOptionContract({
    expirationDate: futureDate,
    strikePrice: 145.5,
    optionType: 'call',
    rootSymbol: 'AAPL'
  });
  assert.equal(result.tradable, true);
  
  result = isTradableOptionContract({
    expirationDate: futureDate,
    strikePrice: 145.25,
    optionType: 'call',
    rootSymbol: 'AAPL'
  });
  assert.equal(result.tradable, false);
  
  // AAPL $50-$200: $1
  result = isTradableOptionContract({
    expirationDate: futureDate,
    strikePrice: 150,
    optionType: 'call',
    rootSymbol: 'AAPL'
  });
  assert.equal(result.tradable, true);
  
  result = isTradableOptionContract({
    expirationDate: futureDate,
    strikePrice: 150.5,
    optionType: 'call',
    rootSymbol: 'AAPL'
  });
  assert.equal(result.tradable, false);
  
  // AAPL $200-$500: $2.5
  result = isTradableOptionContract({
    expirationDate: futureDate,
    strikePrice: 300,
    optionType: 'call',
    rootSymbol: 'AAPL'
  });
  assert.equal(result.tradable, true);
  
  result = isTradableOptionContract({
    expirationDate: futureDate,
    strikePrice: 301,
    optionType: 'call',
    rootSymbol: 'AAPL'
  });
  assert.equal(result.tradable, false);
  
  // AAPL > $500: $5
  result = isTradableOptionContract({
    expirationDate: futureDate,
    strikePrice: 500,
    optionType: 'call',
    rootSymbol: 'AAPL'
  });
  assert.equal(result.tradable, true);
  
  result = isTradableOptionContract({
    expirationDate: futureDate,
    strikePrice: 502,
    optionType: 'call',
    rootSymbol: 'AAPL'
  });
  assert.equal(result.tradable, false);
});

test('isTradableOptionContract: expiry too far blocked', () => {
  const farFuture = new Date(Date.now() + 4 * 365 * 24 * 60 * 60 * 1000); // 4 years
  const result = isTradableOptionContract({
    expirationDate: farFuture,
    strikePrice: 150,
    optionType: 'call',
    rootSymbol: 'AAPL'
  });
  assert.equal(result.tradable, false);
  assert.ok(result.reasons.includes('EXPIRY_TOO_FAR'));
});

test('US_OPTION_LOT_SIZE constant', () => {
  assert.equal(US_OPTION_LOT_SIZE, 100);
});

console.log('OCC Option Parser tests passed.');