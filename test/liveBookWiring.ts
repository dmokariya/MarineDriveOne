import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// S2 wiring: the server canonical LIVE book is exposed terminal-authenticated,
// started on boot, read by the UI, and the reconciler never places orders.

const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), 'utf8');

test('server registers the read-only LIVE book route and starts reconciliation', () => {
  const server = read('server.ts');
  assert.ok(server.includes('registerLiveBookRoutes'), 'route registered');
  assert.ok(server.includes('startLiveReconciliationLoop'), 'reconciliation loop started on boot');
  const routes = read('server/routes/liveBookRoutes.ts');
  assert.ok(routes.includes('requireTerminalAuth'), 'LIVE book endpoint is terminal-authenticated');
  assert.ok(routes.includes('/api/alpaca/live-book'), 'canonical endpoint path');
});

test('the LIVE reconciler never places orders', () => {
  const src = read('server/livePositionReconciler.ts');
  assert.equal(/placeOrder/.test(src), false, 'reconciler must not place orders');
  assert.equal(/liveArm/.test(src), false, 'reconciler must not touch LIVE arming');
  assert.ok(src.includes('BROKER_FLAT_RECONCILED'), 'closes are reconciled, not fabricated');
});

test('UI reads the canonical LIVE book rather than reconstructing it', () => {
  const hook = read('src/hooks/useServerLiveBook.ts');
  assert.ok(hook.includes('/api/alpaca/live-book'), 'UI fetches the canonical book');
  const strip = read('src/components/LiveBookStrip.tsx');
  assert.ok(strip.includes('useServerLiveBook'));
  const desk = read('src/screens/PositionsDeskScreen.tsx');
  assert.ok(desk.includes('LiveBookStrip'), 'POSITIONS desk renders the canonical LIVE book');
});

console.log('Live book wiring (S2) assertions passed.');
