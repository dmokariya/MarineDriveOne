// test/strangleActionLockAndSequentialRoll.ts
// GGMD-021 (basket action lock) + GGMD-024 (sequential close->reconcile->open roll).

import assert from 'node:assert/strict';
import {
  createBasketActionLock,
  requestAction,
  releaseAction,
  escalateLock,
  clearRecovery,
  canStartAction
} from '../src/utils/strangle/strangleActionLock.js';
import {
  createRollOrders,
  processRollFill,
  createReplacementOrder,
  checkRollOrphanTimeout,
  type StrangleRollState
} from '../src/utils/strangle/strangleRollExit.js';

// ---- GGMD-021: basket action lock ----

const lock0 = createBasketActionLock();
assert.equal(lock0.state, 'IDLE');

const roll = requestAction(lock0, 'ROLL');
assert.equal(roll.allowed, true);
assert.equal(roll.lock.state, 'ROLL_IN_FLIGHT');

// A concurrent exit while a roll is in flight must be rejected without mutation.
const conflict = requestAction(roll.lock, 'EXIT');
assert.equal(conflict.allowed, false, 'exit is rejected while roll is in flight');
assert.equal(conflict.lock.state, 'ROLL_IN_FLIGHT', 'rejected request does not mutate lock state');
assert.ok(conflict.reason?.includes('ROLL_IN_FLIGHT'), 'rejection carries a reason');

// Clean completion returns to IDLE.
const released = releaseAction(roll.lock);
assert.equal(released.state, 'IDLE');

// Exit path is symmetric.
const exit = requestAction(released, 'EXIT');
assert.equal(exit.allowed, true);
assert.equal(exit.lock.state, 'EXIT_IN_FLIGHT');
assert.equal(requestAction(exit.lock, 'ROLL').allowed, false, 'roll is rejected while exit is in flight');

// Recovery blocks everything until cleared.
const escalated = escalateLock(exit.lock, 'orphan timeout');
assert.equal(escalated.state, 'RECOVERY_REQUIRED');
assert.equal(canStartAction(escalated), false);
assert.equal(requestAction(escalated, 'ROLL').allowed, false);
assert.equal(requestAction(escalated, 'EXIT').allowed, false);
assert.equal(clearRecovery(escalated).state, 'IDLE');

// ---- GGMD-024: sequential roll ----

const base = createRollOrders(
  { symbol: 'SPY500C', quantity: 2, currentPrice: 5 },
  { symbol: 'SPY490P', quantity: 2, currentPrice: 4 },
  510, 480, {}, {}, 'SHADOW'
);
assert.equal(base.phase, 'ROLLING_CALL');
assert.equal(base.callLeg?.action, 'BUY_TO_CLOSE');
assert.equal(base.putLeg?.action, 'BUY_TO_CLOSE');
assert.equal(base.replacementCallLeg, null, 'no replacement is created up front');
assert.equal(base.replacementPutLeg, null, 'no replacement is created up front');

// Replacement is refused before the close leg is a confirmed fill.
const refused = createReplacementOrder(base, 'CALL', 'SPY510C', 3, 2);
assert.equal(refused.replacementCallLeg, null, 'replacement cannot open before close fill');
assert.ok(refused.orphanReason?.includes('before its close leg is FILLED'), 'refusal is fail-closed with a reason');

// Partial close fill does NOT advance the roll to a clean terminal state.
const partial = processRollFill(base, 'CALL', 5, 1);
assert.equal(partial.callLeg?.status, 'PARTIAL', 'partial fill is PARTIAL, never FILLED');
assert.equal(partial.callLeg?.filledQuantity, 1);
assert.equal(partial.phase, 'ROLLING_CALL', 'partial fill does not advance the phase');

// Full close fill advances; only then is a replacement allowed.
const callClosed = processRollFill(base, 'CALL', 5, 2);
assert.equal(callClosed.callLeg?.status, 'FILLED');
assert.equal(callClosed.phase, 'ROLLING_PUT');

const replacement = createReplacementOrder(callClosed, 'CALL', 'SPY510C', 3, 2);
assert.ok(replacement.replacementCallLeg, 'replacement opens only after close fill');
assert.equal(replacement.replacementCallLeg?.action, 'SELL_TO_OPEN');
assert.equal(replacement.callLeg?.limitPrice, 5, 'close fill price is preserved, never replaced by the entry');
assert.equal(replacement.replacementCallLeg?.limitPrice, 3);

// The close fill price survives the replacement order untouched.
assert.notEqual(callClosed.callLeg?.limitPrice, replacement.replacementCallLeg?.limitPrice);

console.log('--- Strangle action lock + sequential roll (GGMD-021/024) PASSED ---');
