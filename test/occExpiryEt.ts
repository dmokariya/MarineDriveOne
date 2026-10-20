import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseOCCSymbol, buildOCCSymbol, isTradableOptionContract } from '../src/utils/occOptionParser.js';
import { etWallTimeToUtcMs } from '../src/utils/etClock.js';

test('OCC expiry resolves to 16:00 ET in winter (EST) and summer (EDT)', () => {
  const winter = parseOCCSymbol('SPY260220C00580000');
  assert.equal(winter.isValid, true);
  assert.equal(winter.expirationDate.toISOString(), '2026-02-20T21:00:00.000Z');
  assert.equal(winter.expirationDateStr, '2026-02-20');

  const summer = parseOCCSymbol('SPY260717C00580000');
  assert.equal(summer.expirationDate.toISOString(), '2026-07-17T20:00:00.000Z');
});

test('contract remains tradable until 16:00 ET on expiry day', () => {
  const contract = parseOCCSymbol('SPY260220C00580000');
  const expiryMs = contract.expirationDate.getTime();

  assert.equal(isTradableOptionContract(contract, expiryMs - 1000).tradable, true);
  const afterExpiry = isTradableOptionContract(contract, expiryMs + 1000);
  assert.equal(afterExpiry.tradable, false);
  assert.ok(afterExpiry.reasons.includes('EXPIRED'));
});

test('buildOCCSymbol round-trips the parsed expiry date in UTC', () => {
  const parsed = parseOCCSymbol('AAPL260918C00150000');
  assert.equal(
    buildOCCSymbol(parsed.rootSymbol, parsed.expirationDate, parsed.optionType, parsed.strikePrice),
    'AAPL260918C00150000'
  );
});

test('etWallTimeToUtcMs handles both DST regimes', () => {
  assert.equal(etWallTimeToUtcMs(2026, 0, 15, 16, 0), Date.UTC(2026, 0, 15, 21, 0));
  assert.equal(etWallTimeToUtcMs(2026, 6, 15, 16, 0), Date.UTC(2026, 6, 15, 20, 0));
});
