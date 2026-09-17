// test/strangleRecoveryCompletion.ts
// Phase 3 (GGMD-022/023/025/026): multi-leg recovery completion.
//   - GGMD-023: bounded RTT-aware orphan timeout (timeout is never a fill).
//   - GGMD-025: failed replacement -> recovery (never a successful roll).
//   - GGMD-026: partial exit residual -> recovery (never clean CLOSED).

import assert from 'node:assert/strict';
import {
  computeOrphanTimeoutMs,
  checkRollOrphanTimeout,
  processReplacementOutcome,
  evaluateBasketExitClosure,
  remainingRollQuantity,
  createRollOrders,
  processRollFill,
  type StrangleRollState,
  type RollOrder
} from '../src/utils/strangle/strangleRollExit.js';

// ── GGMD-023: bounded RTT-aware orphan timeout ──

assert.equal(computeOrphanTimeoutMs(undefined), 3000, 'missing RTT falls back to the 3s floor');
assert.equal(computeOrphanTimeoutMs(0), 3000, 'non-positive RTT falls back to the floor');
assert.equal(computeOrphanTimeoutMs(500), 3000, 'small RTT clamps up to the floor');
assert.equal(computeOrphanTimeoutMs(10_000), 20_000, '2x RTT within bounds');
assert.equal(computeOrphanTimeoutMs(60_000), 30_000, 'large RTT clamps down to the ceiling');

function submittedAt(ageMs: number): StrangleRollState {
  const t = Date.now() - ageMs;
  const leg = (symbol: string, legType: 'CALL' | 'PUT'): RollOrder => ({
    legSymbol: symbol, legType, action: 'BUY_TO_CLOSE', quantity: 2, limitPrice: 5, status: 'SUBMITTED', timestamp: t
  });
  return { callLeg: leg('C', 'CALL'), putLeg: leg('P', 'PUT'), replacementCallLeg: null, replacementPutLeg: null, phase: 'ROLLING_CALL' };
}

// A leg submitted 5s ago is past the 3s floor but within a 10s-RTT (20s) window.
const rttAware = checkRollOrphanTimeout(submittedAt(5000), { rttMs: 10_000 });
assert.equal(rttAware.phase, 'ROLLING_CALL', 'RTT-aware deadline does not false-escalate a healthy broker');

// The same 5s-old leg times out under the default floor (3s).
const floorTimedOut = checkRollOrphanTimeout(submittedAt(5000));
assert.equal(floorTimedOut.phase, 'ORPHAN_RECOVERY', 'floor deadline escalates a stale SUBMITTED leg');
assert.equal(floorTimedOut.callLeg?.status, 'TIMEOUT', 'timeout is TIMEOUT, never FILLED');

// ── GGMD-025: failed replacement -> recovery ──

const base = createRollOrders(
  { symbol: 'SPY500C', quantity: 2, currentPrice: 5 },
  { symbol: 'SPY490P', quantity: 2, currentPrice: 4 },
  510, 480, {}, {}, 'SHADOW'
);
const callClosed = processRollFill(base, 'CALL', 5, 2); // old call leg genuinely closed
assert.equal(callClosed.phase, 'ROLLING_PUT');
const replacement = callClosed; // then a replacement is opened via createReplacementOrder in production

// A rejected replacement must NOT roll back the old leg's close; it enters recovery.
const withReplacement: StrangleRollState = {
  ...callClosed,
  replacementCallLeg: { legSymbol: 'SPY510C', legType: 'CALL' as const, action: 'SELL_TO_OPEN' as const, quantity: 2, limitPrice: 3, status: 'PENDING' as const, timestamp: Date.now() }
};
const failedReplacement = processReplacementOutcome(withReplacement, 'CALL', 'REJECTED');
assert.equal(failedReplacement.phase, 'ORPHAN_RECOVERY', 'rejected replacement enters recovery, never a successful roll');
assert.equal(failedReplacement.orphanLeg, 'CALL');
assert.equal(failedReplacement.callLeg?.status, 'FILLED', 'the old close leg stays genuinely FILLED (history not rolled back)');
assert.ok(failedReplacement.orphanReason?.includes('REJECTED'), 'reason names the failure');

// A filled replacement advances; both legs replaced -> COMPLETE.
const bothReplaced: StrangleRollState = {
  ...withReplacement,
  replacementPutLeg: { legSymbol: 'SPY480P', legType: 'PUT' as const, action: 'SELL_TO_OPEN' as const, quantity: 2, limitPrice: 2, status: 'FILLED' as const, timestamp: Date.now() }
};
const completed = processReplacementOutcome(bothReplaced, 'CALL', 'FILLED');
assert.equal(completed.phase, 'COMPLETE', 'both replacements filled -> roll complete');
assert.equal(completed.replacementCallLeg?.status, 'FILLED');

// ── GGMD-026: partial exit residual -> recovery ──

assert.equal(remainingRollQuantity(null), 0, 'absent leg has zero residual');
assert.equal(remainingRollQuantity({ legSymbol: 'C', legType: 'CALL', action: 'BUY_TO_CLOSE', quantity: 2, limitPrice: 5, status: 'FILLED', filledQuantity: 1, timestamp: 1 }), 1, 'residual = requested - filled');

const fullyClosed = { callLeg: { legSymbol: 'C', legType: 'CALL', action: 'BUY_TO_CLOSE', quantity: 2, limitPrice: 5, status: 'FILLED', filledQuantity: 2, timestamp: 1 } as RollOrder, putLeg: { legSymbol: 'P', legType: 'PUT', action: 'BUY_TO_CLOSE', quantity: 2, limitPrice: 4, status: 'FILLED', filledQuantity: 2, timestamp: 1 } as RollOrder, replacementCallLeg: null, replacementPutLeg: null, phase: 'COMPLETE' as const };
const closedDecision = evaluateBasketExitClosure(fullyClosed);
assert.equal(closedDecision.status, 'CLOSED', 'both legs flat -> clean closure');

const partialExit = { ...fullyClosed, putLeg: { ...fullyClosed.putLeg, filledQuantity: 1 } };
const partialDecision = evaluateBasketExitClosure(partialExit);
assert.equal(partialDecision.status, 'PARTIAL_EXIT_RECOVERY', 'residual quantity -> recovery, never clean CLOSED');
assert.equal(partialDecision.remainingPut, 1, 'residual quantity is tracked per leg');
assert.equal(partialDecision.remainingCall, 0);

console.log('--- Strangle recovery completion (GGMD-023/025/026) PASSED ---');
