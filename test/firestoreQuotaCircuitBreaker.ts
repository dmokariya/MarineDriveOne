import assert from 'node:assert/strict';
import {
  isFirestoreQuotaExhausted,
  isQuotaCircuitBreakerActive,
  saveDurableJson,
  loadDurableJson,
  resetQuotaCircuitBreakerForTests,
  type DurableDocRef
} from '../server/durableServerState.js';
import { isQuotaError, isClientQuotaTripped } from '../src/services/firestoreDurableStore.js';

// 1. Server quota error detection
assert.equal(isFirestoreQuotaExhausted(new Error('Quota limit exceeded. Retry after quota limits are reset')), true);
assert.equal(isFirestoreQuotaExhausted({ code: 'resource-exhausted', message: 'Quota exceeded' }), true);
assert.equal(isFirestoreQuotaExhausted({ code: 8, message: 'Resource exhausted' }), true);
assert.equal(isFirestoreQuotaExhausted(new Error('Network error')), false);
assert.equal(isFirestoreQuotaExhausted(null), false);

// 2. Client quota error detection
assert.equal(isQuotaError({ code: 'resource-exhausted' }), true);
assert.equal(isQuotaError(new Error('Quota exceeded for quota metric Free daily write units')), true);
assert.equal(isQuotaError(new Error('Permission denied')), false);

// 3. Server durable state file mirror fallback & write interval throttling
resetQuotaCircuitBreakerForTests();
assert.equal(isQuotaCircuitBreakerActive(), false);

const testRef: DurableDocRef = {
  collection: 'test_state',
  docId: 'lite_book',
  fileName: 'test_lite_book_circuit_breaker.json'
};

const payload1 = { test: 'initial', atMs: Date.now() };
const saved1 = await saveDurableJson(testRef, payload1);
assert.equal(saved1, true);

const loaded1 = await loadDurableJson<typeof payload1>(testRef);
assert.deepEqual(loaded1, payload1);

// Rapid repeat save (throttled): persists to local file mirror without error
const payload2 = { test: 'second', atMs: Date.now() + 1000 };
const saved2 = await saveDurableJson(testRef, payload2);
assert.equal(saved2, true);

const loaded2 = await loadDurableJson<typeof payload2>(testRef);
assert.deepEqual(loaded2, payload2);

// Client quota tripped check works safely
assert.equal(typeof isClientQuotaTripped(), 'boolean');

console.log('firestoreQuotaCircuitBreaker: all assertions passed');
