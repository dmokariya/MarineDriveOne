// test/spreadGate.ts
// GGMD-14: canonical ask-denominator spread with finite/crossed/missing checks.

import assert from 'node:assert/strict';
import {
  evaluateSpread,
  evaluateCombinedSpread,
  isSpreadWithinLimit
} from '../src/utils/quant/spreadGate.js';

// 1. Canonical ask-denominator spread.
const ok = evaluateSpread(99, 101);
assert.equal(ok.status, 'OK');
assert.equal(ok.spreadAbs, 2);
assert.equal(ok.spreadPct, +(2 / 101 * 100).toFixed(4));

// 2. Missing (non-positive) bid/ask -> UNAVAILABLE, never a fabricated number.
assert.equal(evaluateSpread(0, 101).status, 'UNAVAILABLE');
assert.equal(evaluateSpread(99, 0).status, 'UNAVAILABLE');
assert.equal(evaluateSpread(undefined, 101).status, 'UNAVAILABLE');
assert.equal(evaluateSpread(99, undefined).status, 'UNAVAILABLE');
assert.equal(evaluateSpread(NaN, 101).status, 'UNAVAILABLE');

// 3. Crossed book -> UNAVAILABLE.
assert.equal(evaluateSpread(101, 100).status, 'UNAVAILABLE');

// 4. Within-limit gate.
assert.equal(isSpreadWithinLimit(evaluateSpread(99, 101), 5.0), true, '2% spread within 5% limit');
assert.equal(isSpreadWithinLimit(evaluateSpread(95, 105), 5.0), false, '~9.5% spread exceeds 5% limit');
assert.equal(isSpreadWithinLimit(evaluateSpread(0, 101), 5.0), false, 'unavailable spread never passes');

// 5. Combined spread across legs is ask-denominator and fail-closed per leg.
const combined = evaluateCombinedSpread([
  { bestBid: 99, bestAsk: 101 },
  { bestBid: 49, bestAsk: 51 }
]);
assert.equal(combined.status, 'OK');
assert.equal(combined.spreadAbs, 4); // (2 + 2)
assert.equal(combined.spreadPct, +(4 / 152 * 100).toFixed(4));

// A wide/missing leg is never masked by the aggregate.
const masked = evaluateCombinedSpread([
  { bestBid: 99, bestAsk: 101 },
  { bestBid: 0, bestAsk: 0 }
]);
assert.equal(masked.status, 'UNAVAILABLE', 'a missing leg fails the combined gate');

console.log('spread gate (GGMD-14) tests passed');
