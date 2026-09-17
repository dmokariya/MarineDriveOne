import assert from 'node:assert/strict';
import {
  createRollOrders,
  processRollFill,
  checkRollOrphanTimeout,
  createOrphanUnwindOrder,
  normalizeBrokerLegState,
  resolveRollRecoveryFromBrokerState,
  type StrangleRollState,
  type RollOrder
} from '../src/utils/strangle/strangleRollExit.js';

// GGMD-06: timeout never fabricates a fill; broker state is the only authority.

function submittedState(): StrangleRollState {
  const t = Date.now() - 60_000; // 60s ago -> beyond 3s deadline
  return {
    callLeg: { legSymbol: 'C', legType: 'CALL', action: 'BUY_TO_CLOSE', quantity: 1, limitPrice: 5, status: 'SUBMITTED', timestamp: t },
    putLeg: { legSymbol: 'P', legType: 'PUT', action: 'BUY_TO_CLOSE', quantity: 1, limitPrice: 4, status: 'SUBMITTED', timestamp: t },
    replacementCallLeg: null,
    replacementPutLeg: null,
    phase: 'ROLLING_CALL'
  };
}

// 1. Timeout marks TIMEOUT, never FILLED.
const timedOut = checkRollOrphanTimeout(submittedState());
assert.equal(timedOut.phase, 'ORPHAN_RECOVERY');
assert.equal(timedOut.callLeg?.status, 'TIMEOUT', 'a timeout is TIMEOUT, not FILLED');
assert.equal(timedOut.putLeg?.status, 'TIMEOUT');
assert.ok(timedOut.orphanReason?.includes('TIMEOUT'), 'reason reports timeout, not a fill');

// 2. Broker state normalization: unknown/partial is never a completed fill.
assert.equal(normalizeBrokerLegState('filled'), 'FILLED');
assert.equal(normalizeBrokerLegState('FILL'), 'FILLED');
assert.equal(normalizeBrokerLegState('canceled'), 'CANCELLED');
assert.equal(normalizeBrokerLegState('rejected'), 'REJECTED');
assert.equal(normalizeBrokerLegState('partially_filled'), 'PENDING');
assert.equal(normalizeBrokerLegState('accepted'), 'PENDING');
assert.equal(normalizeBrokerLegState('garbage'), 'UNKNOWN');
assert.equal(normalizeBrokerLegState(undefined), 'UNKNOWN');

// 3. Late sibling fill reconciles the pair (no unwind).
const lateFill = resolveRollRecoveryFromBrokerState(timedOut, 'FILLED');
assert.equal(lateFill.action, 'COMPLETE');

// 4. Confirmed sibling cancel/reject authorizes measured unwind.
assert.equal(resolveRollRecoveryFromBrokerState(timedOut, 'CANCELLED').action, 'UNWIND');
assert.equal(resolveRollRecoveryFromBrokerState(timedOut, 'REJECTED').action, 'UNWIND');

// 5. Unknown sibling state escalates — never acts on a guess.
assert.equal(resolveRollRecoveryFromBrokerState(timedOut, 'UNKNOWN').action, 'ESCALATE');
assert.equal(resolveRollRecoveryFromBrokerState(timedOut, 'PENDING').action, 'ESCALATE');

// 6. No orphan recovery in progress -> NONE.
const idle: StrangleRollState = { callLeg: null, putLeg: null, replacementCallLeg: null, replacementPutLeg: null, phase: 'IDLE' };
assert.equal(resolveRollRecoveryFromBrokerState(idle, 'CANCELLED').action, 'NONE');

// 7. Unwind order is only creatable in orphan recovery.
const unwind = createOrphanUnwindOrder(timedOut);
assert.ok(unwind, 'orphan recovery yields an unwind order');
assert.equal(unwind?.action, 'BUY_TO_CLOSE');
assert.equal(unwind?.status, 'PENDING');
assert.equal(createOrphanUnwindOrder(idle), null, 'idle state produces no unwind');

// 8. processRollFill still maps a real fill (not a timeout) to a phase advance.
const rolls = createRollOrders(
  { symbol: 'C', quantity: 1, currentPrice: 5 },
  { symbol: 'P', quantity: 1, currentPrice: 4 },
  600, 500, {}, {}, 'SHADOW'
);
const afterCallFill = processRollFill(rolls, 'CALL', 5.05);
assert.equal(afterCallFill.callLeg?.status, 'FILLED');
assert.equal(afterCallFill.phase, 'ROLLING_PUT');

// 9. Live rolling stays fail-closed (ROLL_LIVE_ARMED=false).
const liveRolls = createRollOrders(
  { symbol: 'C', quantity: 1, currentPrice: 5 },
  { symbol: 'P', quantity: 1, currentPrice: 4 },
  600, 500, {}, {}, 'LIVE'
);
assert.equal(liveRolls.phase, 'IDLE');
assert.equal(liveRolls.callLeg, null);
