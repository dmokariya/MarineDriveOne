import assert from 'node:assert/strict';
import {
  buildOrderLifecycleEvent,
  computeOrderLifecycleEvents
} from '../src/utils/orderLifecycleEvents.js';
import type { TradeOrder } from '../src/types.js';

// GGMD-011: discrete, truthful order-lifecycle events (audit, never tick-level).

const order = (p: Partial<TradeOrder>): TradeOrder => ({
  id: 'o1',
  symbol: 'SPY',
  side: 'BUY',
  type: 'MARKET',
  price: 100,
  quantity: 100,
  status: 'PENDING',
  timestamp: '2026-09-16T00:00:00Z',
  latencyMs: 0,
  origin: 'AUTO',
  strategyVersion: 'V1',
  verificationStatus: 'UNVERIFIED',
  ...p
});

// 1. A brand-new order emits a single SUBMITTED event.
const submitted = computeOrderLifecycleEvents([], [order({})]);
assert.equal(submitted.length, 1);
assert.equal(submitted[0].eventType, 'SUBMITTED');
assert.equal(submitted[0].orderId, 'o1');

// 2. Status change PENDING -> FILLED emits FILLED.
const filled = computeOrderLifecycleEvents([order({})], [order({ status: 'FILLED', fillPrice: 101 })]);
assert.equal(filled.length, 1);
assert.equal(filled[0].eventType, 'FILLED');
assert.equal(filled[0].status, 'FILLED');

// 3. Same status but quantity change emits PARTIAL_FILL.
const partial = computeOrderLifecycleEvents([order({})], [order({ quantity: 60 })]);
assert.equal(partial.length, 1);
assert.equal(partial[0].eventType, 'PARTIAL_FILL');
assert.equal(partial[0].quantity, 60);

// 4. Partial-fill -> fill flow yields separate truthful events in order.
const prev = order({ quantity: 100, status: 'PENDING' });
const mid = order({ quantity: 60, status: 'PENDING' });
const final = order({ quantity: 60, status: 'FILLED', fillPrice: 102 });
const step1 = computeOrderLifecycleEvents([prev], [mid]);
const step2 = computeOrderLifecycleEvents([mid], [final]);
assert.equal(step1[0].eventType, 'PARTIAL_FILL');
assert.equal(step2[0].eventType, 'FILLED');

// 5. PENDING -> CANCELLED emits CANCELLED.
const cancelled = computeOrderLifecycleEvents([order({})], [order({ status: 'CANCELLED' })]);
assert.equal(cancelled[0].eventType, 'CANCELLED');

// 6. PENDING -> REJECTED emits REJECTED.
const rejected = computeOrderLifecycleEvents([order({})], [order({ status: 'REJECTED' })]);
assert.equal(rejected[0].eventType, 'REJECTED');

// 7. No change emits no event.
const unchanged = computeOrderLifecycleEvents([order({})], [order({})]);
assert.equal(unchanged.length, 0);

// 8. buildOrderLifecycleEvent carries side/status/mode/origin and uses order.price
//    (fillPrice is only a fallback for a nullish price, which the required field
//    never is — a faithful GoldenGate behavior).
const built = buildOrderLifecycleEvent(order({ fillPrice: 105, mode: 'SHADOW' }), 'FILLED', { message: 'x' });
assert.equal(built.side, 'BUY');
assert.equal(built.status, 'PENDING');
assert.equal(built.price, 100);
assert.equal(built.mode, 'SHADOW');
assert.equal(built.message, 'x');
assert.ok(built.id.startsWith('OLE_'));

console.log('orderLifecycleEvents: all assertions passed');
