import assert from 'node:assert/strict';
import {
  MAX_OUTBOX_ITEMS,
  MAX_HYDRATE_PER_COLLECTION,
  MAX_HYDRATE_GLOBAL,
  applyOutboxTrim,
  computeHydrationStep
} from '../src/utils/durableBounds.js';

function testOutboxTrimRetainsNewest() {
  const items = Array.from({ length: MAX_OUTBOX_ITEMS + 50 }, (_, i) => `item-${i}`);
  const trimmed = applyOutboxTrim(items, MAX_OUTBOX_ITEMS);
  assert.equal(trimmed.length, MAX_OUTBOX_ITEMS, 'outbox trimmed to the cap');
  assert.equal(trimmed[0], `item-${50}`, 'oldest overflow entries evicted');
  assert.equal(trimmed[trimmed.length - 1], `item-${MAX_OUTBOX_ITEMS + 49}`, 'newest entries retained');
  assert.equal(items.length, MAX_OUTBOX_ITEMS + 50, 'input array untouched');
}

function testOutboxTrimUnderCapIsNoOp() {
  const items = Array.from({ length: 5 }, (_, i) => `item-${i}`);
  const trimmed = applyOutboxTrim(items, MAX_OUTBOX_ITEMS);
  assert.deepEqual(trimmed, items, 'under-cap outbox passes through unchanged');
}

function testHydrationStepRespectsPerCollectionCap() {
  const step = computeHydrationStep(500, MAX_HYDRATE_PER_COLLECTION - 100, 0);
  assert.equal(step.pageSize, 100, 'page reduced to remaining per-collection allowance');
}

function testHydrationStepRespectsGlobalCap() {
  const perRemaining = MAX_HYDRATE_PER_COLLECTION;
  const globalRemaining = 30;
  const step = computeHydrationStep(500, (MAX_HYDRATE_PER_COLLECTION - perRemaining), (MAX_HYDRATE_GLOBAL - globalRemaining));
  assert.equal(step.pageSize, globalRemaining, 'page reduced to remaining global allowance');
}

function testHydrationStepZeroWhenCapReached() {
  const step = computeHydrationStep(500, MAX_HYDRATE_PER_COLLECTION, 0);
  assert.equal(step.pageSize, 0, 'no further reads once per-collection cap is reached');
}

function testHydrationStepZeroWhenGlobalCapReached() {
  const step = computeHydrationStep(500, 0, MAX_HYDRATE_GLOBAL);
  assert.equal(step.pageSize, 0, 'no further reads once global cap is reached');
}

function testCapsAreSane() {
  assert.ok(MAX_OUTBOX_ITEMS > 0, 'outbox cap present');
  assert.ok(MAX_HYDRATE_PER_COLLECTION > 0 && MAX_HYDRATE_PER_COLLECTION < MAX_HYDRATE_GLOBAL, 'per-collection cap below global cap');
}

testOutboxTrimRetainsNewest();
testOutboxTrimUnderCapIsNoOp();
testHydrationStepRespectsPerCollectionCap();
testHydrationStepRespectsGlobalCap();
testHydrationStepZeroWhenCapReached();
testHydrationStepZeroWhenGlobalCapReached();
testCapsAreSane();

console.log('durableBounds tests passed');
