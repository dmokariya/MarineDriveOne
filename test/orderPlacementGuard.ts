// test/orderPlacementGuard.ts
// GG-MD-EXEC-06: SHADOW must never reach the broker. Proves the guard counter and
// asserts the two wiring invariants: the server rejects non-LIVE orders and the
// client order wrapper always tags LIVE intent.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  recordShadowOrderRejection,
  getShadowOrderRejectionCount,
  getLastShadowOrderRejection,
  resetOrderPlacementGuardForTests
} from '../server/orderPlacementGuard.js';

resetOrderPlacementGuardForTests();
assert.equal(getShadowOrderRejectionCount(), 0);
assert.equal(getLastShadowOrderRejection(), null);

recordShadowOrderRejection('SPY');
assert.equal(getShadowOrderRejectionCount(), 1);
assert.equal(getLastShadowOrderRejection()?.symbol, 'SPY');

recordShadowOrderRejection('X'.repeat(100));
assert.equal(getShadowOrderRejectionCount(), 2);
assert.equal(getLastShadowOrderRejection()?.symbol.length, 32, 'recorded symbol is bounded');

resetOrderPlacementGuardForTests();
assert.equal(getShadowOrderRejectionCount(), 0);

const routeSource = readFileSync(new URL('../server/routes/alpacaRoutes.ts', import.meta.url), 'utf8');
assert.match(routeSource, /SHADOW_ORDER_REJECTED/, 'server order route rejects non-LIVE intent');
assert.match(routeSource, /recordShadowOrderRejection/, 'rejection is recorded');

const apiSource = readFileSync(new URL('../src/utils/alpacaOrderApi.ts', import.meta.url), 'utf8');
assert.match(apiSource, /tradingMode: 'LIVE'/, 'client order wrapper tags LIVE intent');

const positionSource = readFileSync(new URL('../src/hooks/usePositionManager.ts', import.meta.url), 'utf8');
assert.match(positionSource, /if \(isShadowBookPosition\(pos\)\)/, 'only simulation positions are shadow-exited');

console.log('orderPlacementGuard tests passed.');
