import assert from 'node:assert';
import { buildShadowCapacityReport } from '../src/utils/autoTraderCapacityReport';

// Phase 5 prove: capacity/portfolio clarity distinguishes a *wrongly*-blocked
// valid Shadow candidate (blocked only by a full book) from a genuinely invalid
// candidate (quota exhausted / heat at guard). It must NOT weaken any risk limit.

const heatPct = 3.0; // below Shadow soft heat (5.0) and max heat (8.0)
const openShadow = (mode: 'SHADOW', origin = 'AUTO') =>
  ({ mode, origin, status: 'OPEN' });

// 1. Valid Shadow candidate wrongly blocked because the combined book is full
//    (manual exploration consumed the 120-slot book, not the automatic allowance).
const bookFill = [
  ...Array.from({ length: 100 }, () => openShadow('SHADOW', 'MANUAL')),
  ...Array.from({ length: 20 }, () => openShadow('SHADOW', 'AUTO'))
];
const fullBook = buildShadowCapacityReport({
  mode: 'SHADOW',
  openPositions: bookFill,
  configuredCapacity: 100,
  sessionTradesCount: 1,
  targetSessionTrades: 20,
  heatPct,
  softHeatPct: 5.0,
  maxHeatPct: 8.0
});
assert.strictEqual(fullBook.openAutomatedShadow, 20, '20 automated Shadow positions');
assert.strictEqual(fullBook.openShadowTotal, 120, 'combined book is full at 120');
assert.strictEqual(fullBook.capacityEligible, false, 'full Shadow book is not capacity-eligible');
assert.ok((fullBook.capacityReason || '').includes('Shadow book is full'), 'reason names the full book');

// 2. The SAME candidate becomes eligible when the book frees a slot (manual close).
const freedSlot = buildShadowCapacityReport({
  mode: 'SHADOW',
  openPositions: bookFill.slice(0, 119),
  configuredCapacity: 100,
  sessionTradesCount: 1,
  targetSessionTrades: 20,
  heatPct,
  softHeatPct: 5.0,
  maxHeatPct: 8.0
});
assert.strictEqual(freedSlot.capacityEligible, true, 'wrongly-blocked valid candidate becomes eligible once the book frees');
assert.strictEqual(freedSlot.remainingAutoSlots, 1, 'one slot opens up');
assert.strictEqual(freedSlot.capacityReason, null, 'no capacity reason when eligible');

// 3. Invalid candidate: session quota exhausted stays blocked even with free capacity.
const quotaExhausted = buildShadowCapacityReport({
  mode: 'SHADOW',
  openPositions: [],
  configuredCapacity: 100,
  sessionTradesCount: 20,
  targetSessionTrades: 20,
  heatPct,
  softHeatPct: 5.0,
  maxHeatPct: 8.0
});
assert.strictEqual(quotaExhausted.capacityEligible, false, 'quota-exhausted candidate stays blocked');
assert.ok((quotaExhausted.capacityReason || '').includes('quota'), 'reason names quota');

// 4. Invalid candidate: portfolio heat at/over the Shadow maximum guard stays blocked.
const heatAtGuard = buildShadowCapacityReport({
  mode: 'SHADOW',
  openPositions: [],
  configuredCapacity: 100,
  sessionTradesCount: 0,
  targetSessionTrades: 20,
  heatPct: 8.0,
  softHeatPct: 5.0,
  maxHeatPct: 8.0
});
assert.strictEqual(heatAtGuard.capacityEligible, false, 'candidate at heat guard stays blocked');

// 5. Manual positions consume combined book but not automated allowance.
const manualPresence = buildShadowCapacityReport({
  mode: 'SHADOW',
  openPositions: [
    openShadow('SHADOW', 'MANUAL'),
    openShadow('SHADOW', 'MANUAL'),
    openShadow('SHADOW', 'AUTO')
  ],
  configuredCapacity: 5,
  sessionTradesCount: 0,
  targetSessionTrades: null,
  heatPct,
  softHeatPct: 5.0,
  maxHeatPct: 8.0
});
assert.strictEqual(manualPresence.openShadowTotal, 3, 'three open Shadow positions');
assert.strictEqual(manualPresence.openAutomatedShadow, 1, 'one automated Shadow position');
assert.strictEqual(manualPresence.remainingAutoSlots, 4, 'manual positions do not consume automatic allowance');

// 6. Heat before/after clarity: the report surfaces heatPct without changing it.
assert.strictEqual(manualPresence.heatPct, heatPct, 'heat is surfaced read-only');
assert.strictEqual(freedSlot.remainingQuota, 19, 'remaining quota is surfaced');

console.log('Shadow capacity / portfolio clarity (Phase 5) assertions passed.');
