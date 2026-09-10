import assert from 'node:assert/strict';
import { evaluateCombinedStranglePortfolio } from '../src/utils/quoteLookup.js';

// GGMD-28: strangle net P&L uses per-leg US statutory costs, never a fixed stub.

const leg = (over: Record<string, unknown> = {}) => ({
  id: 'p1',
  comboGroupId: 'G1',
  legRoleTag: 'STRANGLE_CALL_LEG',
  symbol: 'SPY260116C00600000',
  entryPrice: 5.0,
  currentPrice: 5.5,
  quantity: 1,
  status: 'OPEN',
  direction: 'BUY' as const,
  ...over
});

// 1. Per-leg costs replace the fixed stub: net = gross - measured US costs.
const twoLegs = evaluateCombinedStranglePortfolio([
  leg({}),
  leg({ id: 'p2', legRoleTag: 'STRANGLE_PUT_LEG', symbol: 'SPY260116P00600000', entryPrice: 4.0, currentPrice: 4.2 })
]);
assert.equal(twoLegs.G1.combinedGrossPnL, 0.7);
assert.ok(twoLegs.G1.combinedNetPnL < twoLegs.G1.combinedGrossPnL, 'costs reduce gross');
assert.ok(twoLegs.G1.combinedNetPnL > twoLegs.G1.combinedGrossPnL - 5, 'costs are per-leg scale, never a $100 stub');
assert.equal(twoLegs.G1.isAtomicBothLegsFilled, true);

// 2. Tiny gross gain becomes a net loss after real costs.
const dust = evaluateCombinedStranglePortfolio([
  leg({ entryPrice: 5.0, currentPrice: 5.05 })
]);
assert.equal(dust.G1.combinedGrossPnL, 0.05);
assert.ok(dust.G1.combinedNetPnL < 0, 'gross gain flips to net loss once OCC/TAF/SEC apply');

// 3. Unequal quantities price each leg on its own size.
const unequal = evaluateCombinedStranglePortfolio([
  leg({ quantity: 1, entryPrice: 5.0, currentPrice: 6.0 }),
  leg({ id: 'p2', legRoleTag: 'STRANGLE_PUT_LEG', symbol: 'SPY260116P00600000', quantity: 3, entryPrice: 4.0, currentPrice: 4.5 })
]);
assert.equal(unequal.G1.combinedGrossPnL, 2.5, '1x$1.00 + 3x$0.50');
assert.ok(Number.isFinite(unequal.G1.combinedNetPnL));

// 4. Single-leg group: no crash, honest partial state.
const single = evaluateCombinedStranglePortfolio([leg({ comboGroupId: 'G2' })]);
assert.equal(single.G2.isAtomicBothLegsFilled, false);
assert.ok(single.G2.putLeg === undefined);
assert.ok(Number.isFinite(single.G2.combinedNetPnL));
assert.ok(Number.isFinite(single.G2.combinedPnLPct));

// 5. CALL display symbols classify as the call leg (US labels, not CE-only).
const callLabel = evaluateCombinedStranglePortfolio([
  { ...leg({ comboGroupId: 'G3' }), legRoleTag: undefined, symbol: 'SPY $600 Call Jan 16 2026' }
]);
assert.ok(callLabel.G3.callLeg !== undefined, 'CALL display symbol maps to call leg');

// 6. Empty input yields no groups, never NaN.
assert.deepEqual(evaluateCombinedStranglePortfolio([]), {});
