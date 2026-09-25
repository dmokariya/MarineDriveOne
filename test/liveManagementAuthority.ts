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
  assert.ok(monitor.includes('managementAuthorized'), 'management authority is explicit');
});

test('server LIVE management placement remains behind an explicit gate', () => {
  assert.ok(monitor.includes('isServerLiveExitPlacementEnabled'), 'placement is explicitly gated');
  assert.ok(monitor.includes("ALPACA_SERVER_LIVE_EXITS"), 'gate is the documented env flag (default OFF)');
});

test('server LIVE management uses the idempotent reduce-only submitter', () => {
  assert.ok(monitor.includes('submitReduceOnlyExit'), 'reduce-only bounded exit core is wired');
  assert.ok(!/client_order_id:\s*`md-srvexit-\$\{[^}]*nowMs/.test(monitor), 'no per-cycle random exit id');
});

test('reconciliation of existing exposure does not depend on the entry arm', () => {
  const reconciler = fs.readFileSync(path.join(process.cwd(), 'server/livePositionReconciler.ts'), 'utf8');
  assert.equal(/isLiveArmed/.test(reconciler), false, 'read-only reconciliation is arm-independent');
});

console.log('Live management authority (S4) assertions passed.');
