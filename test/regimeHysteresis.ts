import assert from 'node:assert/strict';
import {
  getHysteresisState,
  resetRegimeHysteresis,
  MIN_CONFIRMATIONS
} from '../src/utils/regimeHysteresis.js';

// GGMD-003: per-symbol hysteresis — one underlying's confirmation state must
// never bleed into another's. Interleaved SPY/QQQ proves independence.

resetRegimeHysteresis();

const spy = getHysteresisState('SPY');
const qqq = getHysteresisState('QQQ');

// 1. Fresh states are independent and start empty.
assert.notEqual(spy, qqq);
assert.equal(spy.lastConfirmedDirectionalRegime, null);
assert.equal(qqq.lastConfirmedDirectionalRegime, null);

// 2. Mutating SPY state does not touch QQQ.
spy.directionalCandidate = 'TREND_UP';
spy.directionalConfirmationCount = 2;
assert.equal(qqq.directionalCandidate, null);
assert.equal(qqq.directionalConfirmationCount, 0);

// 3. Same symbol returns the same state object (idempotent lookup).
assert.equal(getHysteresisState('SPY'), spy);

// 4. Lookup is case/whitespace-insensitive on the canonical key.
assert.equal(getHysteresisState('spy'), spy);
assert.equal(getHysteresisState(' qqq '), qqq);

// 5. MIN_CONFIRMATIONS is stable.
assert.equal(MIN_CONFIRMATIONS, 3);

// 6. Interleaved confirmation counters stay on their own symbol.
spy.directionalCandidate = 'TREND_DOWN';
spy.directionalConfirmationCount = 1;
qqq.volatilityCandidate = 'HIGH';
qqq.volatilityConfirmationCount = 3;
assert.equal(spy.directionalCandidate, 'TREND_DOWN');
assert.equal(spy.volatilityCandidate, null);
assert.equal(qqq.volatilityCandidate, 'HIGH');
assert.equal(qqq.directionalCandidate, null);

// 7. reset clears everything.
resetRegimeHysteresis();
const spyAfter = getHysteresisState('SPY');
assert.equal(spyAfter.lastConfirmedDirectionalRegime, null);
assert.equal(spyAfter.directionalConfirmationCount, 0);
assert.notEqual(spyAfter, spy, 'reset must drop the prior state object');

console.log('regimeHysteresis: all assertions passed');
