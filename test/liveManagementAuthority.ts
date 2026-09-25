import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// S4: MANAGEMENT authority (protection/reduce-only exit of EXISTING exposure) is
// independent of the ENTRY arm. An expired/never-armed LIVE arm controls NEW
// exposure only and must never disable management of existing positions.

const monitor = fs.readFileSync(path.join(process.cwd(), 'server/liveExitMonitor.ts'), 'utf8');

test('server LIVE management does not require the entry arm', () => {
  assert.equal(/isLiveArmed/.test(monitor), false, 'management must not be gated by the entry arm');
  assert.ok(monitor.includes('INDEPENDENT of the'), 'management authority is explicit and documented');
});

test('server LIVE management runs by default and keeps an explicit opt-out', () => {
  assert.ok(monitor.includes('isServerLiveExitPlacementEnabled'), 'placement is explicitly controlled');
  assert.ok(monitor.includes("ALPACA_SERVER_LIVE_EXITS ?? 'true'"), 'management defaults ON (S4 required end state)');
  assert.ok(monitor.includes("!== 'false'"), 'observability-only remains available as an explicit opt-out');
});

test('exits derive side and bound from the SIGNED broker position, not metadata', () => {
  assert.ok(monitor.includes("positionSide: brokerQty > 0 ? 'BUY' : 'SELL'"), 'exit side comes from broker truth');
  assert.equal(/positionSide: p\.direction/.test(monitor), false, 'stale metadata direction must not choose the exit side');
});

test('server LIVE management uses the idempotent reduce-only submitter', () => {
  assert.ok(monitor.includes('submitReduceOnlyExit'), 'reduce-only bounded exit core is wired');
  assert.ok(!/client_order_id:\s*`md-srvexit-\$\{[^}]*nowMs/.test(monitor), 'no per-cycle random exit id');
});

test('emergency flatten is server-owned, reduce-only and arm-independent', () => {
  const flatten = fs.readFileSync(path.join(process.cwd(), 'server/liveEmergencyFlatten.ts'), 'utf8');
  assert.ok(flatten.includes('submitReduceOnlyExit'), 'flatten uses the reduce-only bounded core');
  assert.equal(/isLiveArmed/.test(flatten), false, 'flatten must not depend on the entry arm');
  assert.ok(flatten.includes('if (inFlight) return inFlight'), 'concurrent flattens join one run (idempotent)');
  assert.ok(flatten.includes("status: 'ALREADY_FLAT'"), 'an already-flat symbol submits nothing');
  const routes = fs.readFileSync(path.join(process.cwd(), 'server/routes/riskRoutes.ts'), 'utf8');
  assert.ok(routes.includes('/api/server/emergency-flatten'), 'flatten is reachable');
  assert.ok(
    /app\.post\('\/api\/server\/emergency-flatten',\s*createRequireTerminalAndOperatorAuth/.test(routes),
    'flatten requires terminal + allow-listed verified operator auth'
  );
});

test('protection replaces superseded/stray orders and never counts a terminal order as protection', () => {
  const protection = fs.readFileSync(path.join(process.cwd(), 'server/alpacaProviderProtection.ts'), 'utf8');
  assert.ok(protection.includes('TERMINAL_STATUSES'), 'terminal provider statuses are recognised');
  assert.ok(protection.includes('cancelSupersededProtection'), 'superseded protection is cancelled');
  assert.ok(protection.includes("await adapter.cancelOrder(id)"), 'stray working protection is actually cancelled');
  assert.ok(protection.includes('Math.min(p.quantity, brokerHeld?.qty ?? 0)'), 'protection qty is bounded by verified exposure');
});

test('reconciliation of existing exposure does not depend on the entry arm', () => {
  const reconciler = fs.readFileSync(path.join(process.cwd(), 'server/livePositionReconciler.ts'), 'utf8');
  assert.equal(/isLiveArmed/.test(reconciler), false, 'read-only reconciliation is arm-independent');
});

console.log('Live management authority (S4) assertions passed.');
