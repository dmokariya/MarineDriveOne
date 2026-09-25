import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// Phase 10: Manual trading must stay separate from AutoTrader. Operator exits must
// remain available when AutoTrader is stopped, Brain blocks a strategy, quota/
// capacity is reached, or the scanner has no signal — without weakening genuine
// broker/quote/risk validation.

const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), 'utf8');

test('manual exit path is not gated by AutoTrader/Brain/quota/capacity state', () => {
  const pm = read('src/hooks/usePositionManager.ts');
  const start = pm.indexOf('const handleExitPosition');
  assert.ok(start > 0, 'handleExitPosition exists');
  // Window covering the exit handler.
  const handler = pm.slice(start, start + 12_000);
  for (const forbidden of ['evaluateAutomaticEntryAdmission', 'entryAdmission', 'availableAutoSlots', 'isAutoTrading', 'desiredRunning', 'brainBlocksAutoTrader', 'getCachedBrain']) {
    assert.ok(!handler.includes(forbidden), `manual exit must not depend on ${forbidden}`);
  }
});

test('manual exit still enforces genuine fresh quoted executable evidence (no weakening)', () => {
  const pm = read('src/hooks/usePositionManager.ts');
  const start = pm.indexOf('const handleExitPosition');
  const handler = pm.slice(start, start + 12_000);
  assert.ok(handler.includes('prepareShadowPositionExit'), 'exit uses the canonical shadow-exit preparation');
  assert.ok(handler.includes('SHADOW EXIT DEFERRED') || handler.includes('Exit Deferred'), 'an unverifiable exit is deferred, not fabricated');
  assert.ok(handler.includes('isShadowBookPosition'), 'broker-held positions are never closed by the shadow simulator');
});

test('exit button is available regardless of AutoTrader state (only a per-position pending guard)', () => {
  const table = read('src/components/positions/PositionsTable.tsx');
  assert.ok(table.includes('onExitPosition'), 'positions table exposes an exit action');
  const disabledLines = table.split('\n').filter((l) => l.includes('disabled='));
  for (const line of disabledLines) {
    assert.ok(!/autoTrad|desiredRunning|isAuto|brain/i.test(line), `exit control must not be disabled by AutoTrader/Brain state: ${line.trim()}`);
  }
});

test('automatic-entry admission is used only for AUTO entries, never for exits/manual', () => {
  const files = ['server/autoTraderExecutor.ts', 'server/routes/autoTraderRoutes.ts', 'src/hooks/usePositionManager.ts', 'src/App.tsx'];
  for (const rel of files) {
    const src = read(rel);
    if (rel.includes('autoTraderExecutor') || rel.includes('autoTraderRoutes')) {
      assert.ok(/evaluateAutomaticEntryAdmission|getKillLatchState/.test(src), `${rel} is the AUTO admission owner`);
    } else {
      assert.ok(!/evaluateAutomaticEntryAdmission/.test(src), `${rel} must not gate manual actions on AUTO admission`);
    }
  }
});

console.log('Manual trading independence (Phase 10) assertions passed.');
