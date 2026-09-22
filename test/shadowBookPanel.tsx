import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), 'utf8');

test('the Shadow book panel exists and is rendered by the cockpit', () => {
  const panel = read('src/components/ShadowBookPanel.tsx');
  assert.ok(panel.includes('Shadow — Paper Exploration'));
  assert.ok(panel.includes('SIMULATED'));
  assert.ok(panel.includes("fetch('/api/trade-evidence/outcomes"));
  assert.ok(panel.includes('Current Shadow positions'));
  assert.ok(panel.includes('Exited Shadow trades'));
  assert.ok(panel.includes('Server decisions'));
  assert.ok(panel.includes('Last cycle funnel'));
  const desk = read('src/screens/PositionsDeskScreen.tsx');
  assert.ok(desk.includes('ShadowBookPanel'));
  assert.ok(desk.includes('selectionLedger={selectionLedger}'));
  assert.ok(desk.includes('<ShadowBookPanel serverExecutor={serverExecutor} selectionLedger={selectionLedger} />'));
});

test('the server exposes its decision trail on the status route', () => {
  const route = read('server/routes/autoTraderRoutes.ts');
  assert.ok(route.includes('getSelectionLedgerSnapshot'));
  assert.ok(route.includes('selectionLedger'));
  const hook = read('src/hooks/useAutoTraderServerState.ts');
  assert.ok(hook.includes('selectionLedger'));
  assert.ok(hook.includes('ServerSelectionLedger'));
});

test('the cockpit labels the two books separately and never conflates them', () => {
  const desk = read('src/screens/PositionsDeskScreen.tsx');
  assert.ok(desk.includes('SHADOW OPEN'));
  assert.ok(desk.includes('BROKER/BROWSER OPEN'));
});

test('the Shadow book panel is read-only (cannot place or arm orders)', () => {
  const panel = read('src/components/ShadowBookPanel.tsx');
  assert.equal(panel.includes('placeOrder'), false);
  assert.equal(panel.includes('live-arm'), false);
  assert.equal(panel.includes('POST'), false);
});
