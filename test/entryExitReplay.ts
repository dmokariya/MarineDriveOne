// test/entryExitReplay.ts
// GGMD-23/046: sampled alternative-exit-policy replay (research-only) + keepalive.

import assert from 'node:assert/strict';
import {
  compareExitPolicies,
  replayExitPolicy,
  type ReplayTrade
} from '../src/utils/entryExitReplay.js';
import { createBenchmarkKeepalive } from '../src/utils/benchmarkKeepalive.js';

// A long trade: entry 100, risk 10 (stop 90), prices run to 118 then stay.
const trendingUp: ReplayTrade = {
  tradeId: 'T1',
  direction: 'BUY',
  entryPrice: 100,
  initialRisk: 10,
  samples: [101, 103, 105, 108, 110, 113, 116, 118].map((price, i) => ({ timestampMs: 1000 * (i + 1), price }))
};

const cmp = compareExitPolicies(trendingUp);
assert.equal(cmp.researchOnly, true);
assert.equal(cmp.mayAlterTrading, false);

// FIXED_1R exits at +10 (110) for +1R.
const fixed = cmp.results.FIXED_1R;
assert.equal(fixed.triggered, true);
assert.equal(fixed.realizedR, 1);
assert.equal(fixed.exitPrice, 110, 'fixed 1R exits at entry + 1R');

// A trend that reaches +1R then keeps running: TRAIL banks more than fixed.
const runningUp: ReplayTrade = {
  tradeId: 'T2', direction: 'BUY', entryPrice: 100, initialRisk: 10,
  samples: [102, 105, 108, 110, 115, 125, 135, 130, 125].map((price, i) => ({ timestampMs: 1000 * (i + 1), price }))
};
const trail = replayExitPolicy(runningUp, 'TRAIL_1R');
assert.equal(trail.triggered, true);
assert.ok((trail.realizedR ?? 0) > 1, 'trail banks more than 1R on a continued runner (peak 3.5R, trail 1R -> 2.5R)');

// A trade that never reaches +1R yields an untriggered FIXED_1R.
const chop: ReplayTrade = {
  tradeId: 'T3', direction: 'BUY', entryPrice: 100, initialRisk: 10,
  samples: [101, 99, 102, 98, 101].map((price, i) => ({ timestampMs: 1000 * (i + 1), price }))
};
const chopFixed = replayExitPolicy(chop, 'FIXED_1R');
assert.equal(chopFixed.triggered, false, 'no target/stop reached -> untriggered');
assert.equal(chopFixed.exitPrice, null, 'no fabricated exit price');

// Invalid risk fails closed.
const invalidRisk = replayExitPolicy({ tradeId: 'X', direction: 'BUY', entryPrice: 100, initialRisk: 0, samples: [] }, 'FIXED_1R');
assert.equal(invalidRisk.triggered, false);
assert.equal(invalidRisk.realizedR, null);

// ── benchmarkKeepalive: bounded queue + reload retention ──
const store = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k)
};

const keepalive = createBenchmarkKeepalive<string>('test', { maxQueue: 3 });
for (const id of ['a', 'b', 'c', 'd', 'e']) keepalive.enqueue(id);
assert.equal(keepalive.size(), 3, 'queue is bounded at 3');
assert.deepEqual(keepalive.list(), ['e', 'd', 'c'], 'newest-first, oldest evicted');

// Reload retention: a fresh instance over the same key restores the queue.
const keepalive2 = createBenchmarkKeepalive<string>('test', { maxQueue: 3 });
assert.deepEqual(keepalive2.list(), ['e', 'd', 'c'], 'queue survives reload via localStorage');

keepalive2.clear();
assert.equal(keepalive2.size(), 0, 'clear empties the queue');

console.log('entryExitReplay + benchmarkKeepalive (GGMD-23/046) tests passed');
