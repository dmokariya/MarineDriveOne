import test from 'node:test';
import assert from 'node:assert/strict';

import { reconcileExitReasonForFill } from '../src/utils/exitReasonCoherence.js';

// A trigger evaluated on the mark can fill on the executable side at the opposite
// sign; the recorded reason is annotated so the label stays honest.

test('a target that filled at a loss is annotated _SLIPPED_PRICE', () => {
  assert.equal(reconcileExitReasonForFill('TARGET_HIT', -41.84), 'TARGET_HIT_SLIPPED_PRICE');
  assert.equal(reconcileExitReasonForFill('TARGET_HIT', 12), 'TARGET_HIT', 'a profitable target is untouched');
});

test('a fixed stop that filled at a gain is annotated; trailing stops are not', () => {
  assert.equal(reconcileExitReasonForFill('STOP_LOSS_HIT', 3), 'STOP_LOSS_HIT_SLIPPED_PRICE');
  assert.equal(reconcileExitReasonForFill('STOP_LOSS_HIT', -3), 'STOP_LOSS_HIT', 'a losing stop is normal');
  assert.equal(reconcileExitReasonForFill('TRAILING_STOP_HIT', 120), 'TRAILING_STOP_HIT', 'trailing stops legitimately lock gains');
});

test('other reasons and non-finite P&L are untouched', () => {
  assert.equal(reconcileExitReasonForFill('TIME_STOP_EXPIRED', -5), 'TIME_STOP_EXPIRED');
  assert.equal(reconcileExitReasonForFill('TARGET_HIT', NaN), 'TARGET_HIT');
  assert.equal(reconcileExitReasonForFill('', 5), '');
});

console.log('✓ Exit-reason / fill coherence verified.');
