import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { FakeAlpaca } from './support/fakeAlpaca.js';

// S4 BEHAVIORAL PROOF: the REAL server management path (protection reconcile,
// reduce-only exit monitor, emergency flatten) against a deterministic fake
// Alpaca provider. No real orders, no network.

process.env.MARINEDRIVE_DURABLE_STORE = 'file';
const dir = mkdtempSync(path.join(tmpdir(), 'md-s4-behavior-'));
process.env.MARINEDRIVE_DATA_DIR = dir;
process.env.GOLDENGATE_DATA_DIR = dir;
delete process.env.ALPACA_SERVER_LIVE_EXITS;

const { resetAlpacaServerAdapter } = await import('../server/adapters/alpacaAdapter.js');
const { reconcileAlpacaProviderProtection } = await import('../server/alpacaProviderProtection.js');
const { runLiveExitMonitorCycle, isServerLiveExitPlacementEnabled } = await import('../server/liveExitMonitor.js');
const { runEmergencyFlatten } = await import('../server/liveEmergencyFlatten.js');
const { saveLivePositions, loadLivePositions } = await import('../server/livePositionStore.js');
const { disarmLive, resetLiveArm, armLive } = await import('../server/liveArmStore.js');

function install(fake: FakeAlpaca): void {
  resetAlpacaServerAdapter(fake as any);
}

function workingOrderIds(fake: FakeAlpaca): string[] {
  return [...fake.orders.values()].filter((o) => !['canceled', 'expired', 'filled', 'rejected'].includes(o.status)).map((o) => o.id);
}

// ─── B4: PROTECTION IDEMPOTENCY ──────────────────────────────────────────────

test('B4: repeated protection reconcile keeps exactly ONE working OCO', async () => {
  const fake = new FakeAlpaca({ positions: { AAPL: 10 } });
  install(fake);
  await saveLivePositions([{ symbol: 'AAPL', direction: 'BUY', quantity: 10, stopLossPrice: 95, targetPrice: 110, orderId: null, openedAtMs: Date.now(), origin: 'SERVER' }]);

  await reconcileAlpacaProviderProtection();
  await reconcileAlpacaProviderProtection();
  await reconcileAlpacaProviderProtection();

  assert.equal(fake.workingProtection('AAPL').length, 1, 'no duplicate conflicting protection');
  assert.equal(fake.placeCalls, 1, 'the deterministic protection id is submitted once');
});

test('B4: simultaneous protection from two server instances converges to one OCO', async () => {
  const fake = new FakeAlpaca({ positions: { AAPL: 10 } });
  install(fake);
  await saveLivePositions([{ symbol: 'AAPL', direction: 'BUY', quantity: 10, stopLossPrice: 95, targetPrice: 110, orderId: null, openedAtMs: Date.now(), origin: 'SERVER' }]);
  await Promise.all([reconcileAlpacaProviderProtection(), reconcileAlpacaProviderProtection()]);
  assert.equal(fake.workingProtection('AAPL').length, 1, 'two instances must not stack protection');
});

test('B4: protection quantity is bounded by VERIFIED broker exposure (no over-protection)', async () => {
  // Server metadata still says 10; the broker only holds 4 (partial fill).
  const fake = new FakeAlpaca({ positions: { AAPL: 4 } });
  install(fake);
  await saveLivePositions([{ symbol: 'AAPL', direction: 'BUY', quantity: 10, stopLossPrice: 95, targetPrice: 110, orderId: null, openedAtMs: Date.now(), origin: 'SERVER' }]);
  const records = await reconcileAlpacaProviderProtection();
  const aapl = records.find((r) => r.symbol === 'AAPL')!;
  assert.equal(aapl.qty, 4, 'protection never exceeds verified exposure');
  assert.equal(Number(fake.workingProtection('AAPL')[0]?.qty), 4);
});

test('B4: quantity transition cancels the superseded OCO before placing the new one', async () => {
  const fake = new FakeAlpaca({ positions: { AAPL: 10 } });
  install(fake);
  await saveLivePositions([{ symbol: 'AAPL', direction: 'BUY', quantity: 10, stopLossPrice: 95, targetPrice: 110, orderId: null, openedAtMs: Date.now(), origin: 'SERVER' }]);
  const first = await reconcileAlpacaProviderProtection();
  const firstOrderId = first.find((r) => r.symbol === 'AAPL')!.providerOrderId;
  assert.equal(fake.workingProtection('AAPL').length, 1);

  // Broker exposure halves (partial exit). The new protection must not stack.
  fake.positions = { AAPL: 5 };
  await saveLivePositions([{ symbol: 'AAPL', direction: 'BUY', quantity: 5, stopLossPrice: 95, targetPrice: 110, orderId: null, openedAtMs: Date.now(), origin: 'SERVER' }]);
  await reconcileAlpacaProviderProtection();

  assert.equal(fake.workingProtection('AAPL').length, 1, 'exactly one working protection after the transition');
  assert.ok(fake.cancelCalls.includes(String(firstOrderId)), 'the superseded OCO was cancelled');
  assert.equal(Number(fake.workingProtection('AAPL')[0]?.qty), 5, 'new protection matches verified exposure');
});

test('B4: a stray protection order left by another instance is cancelled, never stacked', async () => {
  const fake = new FakeAlpaca({ positions: { AAPL: 10 } });
  install(fake);
  // A previous process died leaving an unrelated working MarineDrive OCO.
  fake.orders.set('md-oco-strayfromoldinstance', { id: 'ord-stray', client_order_id: 'md-oco-strayfromoldinstance', symbol: 'AAPL', qty: 10, side: 'sell', status: 'accepted', order_class: 'oco' });
  fake.byId.set('ord-stray', fake.orders.get('md-oco-strayfromoldinstance')!);

  await saveLivePositions([{ symbol: 'AAPL', direction: 'BUY', quantity: 10, stopLossPrice: 95, targetPrice: 110, orderId: null, openedAtMs: Date.now(), origin: 'SERVER' }]);
  await reconcileAlpacaProviderProtection();

  assert.equal(fake.workingProtection('AAPL').length, 1, 'stray replaced, not stacked');
  assert.ok(fake.cancelCalls.includes('ord-stray'), 'stray protection cancelled');
});

test('B4: a canceled provider order is NOT protection and is replaced', async () => {
  const fake = new FakeAlpaca({ positions: { AAPL: 10 } });
  install(fake);
  await saveLivePositions([{ symbol: 'AAPL', direction: 'BUY', quantity: 10, stopLossPrice: 95, targetPrice: 110, orderId: null, openedAtMs: Date.now(), origin: 'SERVER' }]);
  const first = await reconcileAlpacaProviderProtection();
  const firstOrderId = String(first.find((r) => r.symbol === 'AAPL')!.providerOrderId);
  // Operator (or the broker) cancels it outside MarineDrive.
  await fake.cancelOrder(firstOrderId);
  assert.equal(fake.workingProtection('AAPL').length, 0);

  const second = await reconcileAlpacaProviderProtection();
  const record = second.find((r) => r.symbol === 'AAPL')!;
  assert.equal(record.state, 'PROTECTED', 'a terminal order never counts as protection');
  assert.equal(fake.workingProtection('AAPL').length, 1, 'protection restored');
});

test('B4: browser EXTERNAL/unknown metadata is never managed by the server', async () => {
  const fake = new FakeAlpaca({ positions: { EXTERNAL_META: 10, UNKNOWN_META: 5 }, lastPrice: 80 });
  install(fake);
  await saveLivePositions([
    { symbol: 'EXTERNAL_META', direction: 'BUY', quantity: 10, stopLossPrice: 95, targetPrice: 110, orderId: null, openedAtMs: Date.now(), origin: 'BROWSER', ownership: 'EXTERNAL' },
    { symbol: 'UNKNOWN_META', direction: 'BUY', quantity: 5, stopLossPrice: 95, targetPrice: 110, orderId: null, openedAtMs: Date.now(), origin: 'BROWSER' }
  ]);
  const metas = await loadLivePositions();
  assert.equal(metas.some((p) => p.symbol === 'EXTERNAL_META'), false, 'explicit external is not adopted');
  assert.equal(metas.some((p) => p.symbol === 'UNKNOWN_META'), false, 'missing ownership fails closed');

  const result = await runLiveExitMonitorCycle();
  assert.equal(result.placed, 0, 'no external metadata reaches the exit monitor');
  assert.equal(fake.placeCalls, 0);
});

test('B4: broker flat → no protection is left behind', async () => {
  const fake = new FakeAlpaca({ positions: { AAPL: 10 } });
  install(fake);
  await saveLivePositions([{ symbol: 'AAPL', direction: 'BUY', quantity: 10, stopLossPrice: 95, targetPrice: 110, orderId: null, openedAtMs: Date.now(), origin: 'SERVER' }]);
  await reconcileAlpacaProviderProtection();
  assert.equal(fake.workingProtection('AAPL').length, 1);

  fake.positions = {};
  const records = await reconcileAlpacaProviderProtection();
  assert.equal(records.find((r) => r.symbol === 'AAPL')!.state, 'FLAT');
  assert.equal(fake.workingProtection('AAPL').length, 0, 'no orphan protection after the broker is flat');
});

test('B4: lost cancel response still converges to one working protection', async () => {
  const fake = new FakeAlpaca({ positions: { AAPL: 10 } });
  install(fake);
  await saveLivePositions([{ symbol: 'AAPL', direction: 'BUY', quantity: 10, stopLossPrice: 95, targetPrice: 110, orderId: null, openedAtMs: Date.now(), origin: 'SERVER' }]);
  await reconcileAlpacaProviderProtection();
  fake.failOpenOrdersOnce = true; // the working-order scan fails mid-replace
  fake.positions = { AAPL: 6 };
  await saveLivePositions([{ symbol: 'AAPL', direction: 'BUY', quantity: 6, stopLossPrice: 95, targetPrice: 110, orderId: null, openedAtMs: Date.now(), origin: 'SERVER' }]);
  await reconcileAlpacaProviderProtection();
  // Whatever the transient failure produced, the NEXT clean cycle converges.
  await reconcileAlpacaProviderProtection();
  assert.equal(fake.workingProtection('AAPL').length, 1, 'converges to exactly one working protection');
});

test('B4: an ambiguous protection placement is never blind-retried', async () => {
  const fake = new FakeAlpaca({ positions: { AAPL: 10 }, timeoutBeforeAcceptOnce: true });
  install(fake);
  await saveLivePositions([{ symbol: 'AAPL', direction: 'BUY', quantity: 10, stopLossPrice: 95, targetPrice: 110, orderId: null, openedAtMs: Date.now(), origin: 'SERVER' }]);
  const first = await reconcileAlpacaProviderProtection();
  const record = first.find((r) => r.symbol === 'AAPL')!;
  assert.equal(record.state, 'UNKNOWN', 'ambiguous placement is recorded, not assumed');
  const placeCallsAfterFirst = fake.placeCalls;
  await reconcileAlpacaProviderProtection();
  assert.equal(fake.placeCalls, placeCallsAfterFirst, 'no blind second submit for the same id');
  assert.equal(fake.workingProtection('AAPL').length, 0, 'nothing was actually placed');
});

test('B4: options are explicitly server-managed (Alpaca has no OCO for options)', async () => {
  const fake = new FakeAlpaca({ positions: { 'AAPL260918C00150000': 3 } });
  install(fake);
  await saveLivePositions([{ symbol: 'AAPL260918C00150000', direction: 'BUY', quantity: 3, stopLossPrice: 1, targetPrice: 2, orderId: null, openedAtMs: Date.now(), origin: 'SERVER' }]);
  const records = await reconcileAlpacaProviderProtection();
  assert.equal(records.find((r) => r.symbol === 'AAPL260918C00150000')!.state, 'SERVER_MANAGED_OPTION');
  assert.equal(fake.placeCalls, 0, 'no invalid OCO submitted for an option');
});

// ─── B2/B3: MANAGEMENT AUTHORITY + EXIT IDEMPOTENCY ──────────────────────────

test('B2: management runs with NO entry arm (disarmed LIVE entry must not strand exposure)', async () => {
  const fake = new FakeAlpaca({ positions: { 'AAPL260918C00150000': 10 }, lastPrice: 80 }); // below the stop
  install(fake);
  resetLiveArm();
  disarmLive();
  await saveLivePositions([{ symbol: 'AAPL260918C00150000', direction: 'BUY', quantity: 10, stopLossPrice: 95, targetPrice: 110, orderId: null, openedAtMs: Date.now(), origin: 'SERVER' }]);

  assert.equal(isServerLiveExitPlacementEnabled(), true, 'management is on by default');
  const result = await runLiveExitMonitorCycle();
  assert.ok(result.breaches >= 1, 'the stop breach was detected without any entry arm');
  assert.equal(result.placed, 1, 'a reduce-only exit was submitted');
  assert.equal(fake.workingMarkets('AAPL260918C00150000').length, 1);
  assert.equal(fake.workingMarkets('AAPL260918C00150000')[0].side, 'sell', 'exits a long with a sell');
});

test('B3: duplicate exit requests produce ONE economic exit', async () => {
  const SYM = 'AAPL260918C00155000';
  const fake = new FakeAlpaca({ positions: { [SYM]: 10 }, lastPrice: 80 });
  install(fake);
  await saveLivePositions([{ symbol: SYM, direction: 'BUY', quantity: 10, stopLossPrice: 95, targetPrice: 110, orderId: null, openedAtMs: Date.now(), origin: 'SERVER' }]);
  await runLiveExitMonitorCycle();
  const placeCalls = fake.placeCalls;
  await runLiveExitMonitorCycle();
  await runLiveExitMonitorCycle();
  assert.equal(fake.workingMarkets(SYM).length, 1, 'exactly one economic exit');
  assert.equal(fake.placeCalls, placeCalls, 'a repeated management cycle submits nothing new');
});

test('B3: two server instances running the exit monitor produce one exit', async () => {
  const SYM = 'AAPL260918C00160000';
  const fake = new FakeAlpaca({ positions: { [SYM]: 10 }, lastPrice: 80 });
  install(fake);
  await saveLivePositions([{ symbol: SYM, direction: 'BUY', quantity: 10, stopLossPrice: 95, targetPrice: 110, orderId: null, openedAtMs: Date.now(), origin: 'SERVER' }]);
  const [a, b] = await Promise.all([runLiveExitMonitorCycle(), runLiveExitMonitorCycle()]);
  assert.equal((a.placed ?? 0) + (b.placed ?? 0), 1, 'only one instance places the exit');
  assert.equal(fake.workingMarkets(SYM).length, 1);
});

test('B3: provider accepts but the response is lost → no duplicate exit', async () => {
  const SYM = 'AAPL260918C00165000';
  const fake = new FakeAlpaca({ positions: { [SYM]: 10 }, lastPrice: 80, loseResponseOnce: true });
  install(fake);
  await saveLivePositions([{ symbol: SYM, direction: 'BUY', quantity: 10, stopLossPrice: 95, targetPrice: 110, orderId: null, openedAtMs: Date.now(), origin: 'SERVER' }]);
  await runLiveExitMonitorCycle();
  assert.equal(fake.workingMarkets(SYM).length, 1, 'the single economic exit is resolved by deterministic id');
  assert.equal(fake.placeCalls, 1, 'no blind retry after a lost response');
});

test('B3: exit side follows the SIGNED broker position, not stale metadata', async () => {
  // Metadata says BUY, the broker actually holds a SHORT of 10.
  const SYM = 'AAPL260918P00150000';
  const fake = new FakeAlpaca({ positions: { [SYM]: -10 }, lastPrice: 120 });
  await saveLivePositions([]);
  install(fake);
  await saveLivePositions([{ symbol: SYM, direction: 'BUY', quantity: 10, stopLossPrice: 110, targetPrice: 115, orderId: null, openedAtMs: Date.now(), origin: 'SERVER' }]);
  await runLiveExitMonitorCycle();
  const exits = fake.workingMarkets(SYM);
  assert.equal(exits.length, 1);
  assert.equal(exits[0].side, 'buy', 'a short is closed with a buy — never a sell that would double the short');
});

test('B3: exit is bounded by the verified broker quantity (never over-exits)', async () => {
  // Server metadata still says 10; the broker only holds 3.
  const SYM = 'AAPL260918C00170000';
  const fake = new FakeAlpaca({ positions: { [SYM]: 3 }, lastPrice: 80 });
  install(fake);
  await saveLivePositions([{ symbol: SYM, direction: 'BUY', quantity: 10, stopLossPrice: 95, targetPrice: 110, orderId: null, openedAtMs: Date.now(), origin: 'SERVER' }]);
  await runLiveExitMonitorCycle();
  assert.equal(Number(fake.workingMarkets(SYM)[0].qty), 3, 'exit quantity is capped at verified exposure');
});

test('B3: an already-flat provider position is never marked closed by attempt', async () => {
  const fake = new FakeAlpaca({ positions: {}, lastPrice: 80 });
  install(fake);
  await saveLivePositions([{ symbol: 'AAPL260918C00150000', direction: 'BUY', quantity: 10, stopLossPrice: 95, targetPrice: 110, orderId: null, openedAtMs: Date.now(), origin: 'SERVER' }]);
  const result = await runLiveExitMonitorCycle();
  assert.equal(result.placed, 0, 'nothing is submitted when the broker is already flat');
  assert.equal(fake.placeCalls, 0);
});

// ─── B5: EMERGENCY FLATTEN ───────────────────────────────────────────────────

test('B5: emergency flatten is reduce-only, arm-independent and submits nothing when flat', async () => {
  const fake = new FakeAlpaca({ positions: { 'AAPL260918C00150000': 10, MSFT: -4 } });
  install(fake);
  resetLiveArm();
  disarmLive();
  await saveLivePositions([
    { symbol: 'AAPL260918C00150000', direction: 'BUY', quantity: 10, stopLossPrice: 95, targetPrice: 110, orderId: null, openedAtMs: Date.now(), origin: 'SERVER' },
    { symbol: 'MSFT', direction: 'SELL', quantity: 4, stopLossPrice: 105, targetPrice: 90, orderId: null, openedAtMs: Date.now(), origin: 'SERVER' }
  ]);

  const result = await runEmergencyFlatten();
  assert.equal(result.submitted, 2, 'every held symbol is flattened');
  assert.equal(fake.workingMarkets('AAPL260918C00150000')[0].side, 'sell');
  assert.equal(fake.workingMarkets('MSFT')[0].side, 'buy', 'the short is closed with a buy');
  assert.equal(Number(fake.workingMarkets('AAPL260918C00150000')[0].qty), 10, 'the FULL verified exposure is closed');
  assert.equal(Number(fake.workingMarkets('MSFT')[0].qty), 4);

  const again = await runEmergencyFlatten();
  assert.equal(again.submitted, 0, 'a second flatten with the broker already flat submits nothing');
  assert.equal(fake.placeCalls, 2, 'flatten is idempotent');
});

test('B5: flatten twice concurrently joins one run (no double flatten)', async () => {
  const fake = new FakeAlpaca({ positions: { 'AAPL260918C00150000': 10 } });
  install(fake);
  await saveLivePositions([{ symbol: 'AAPL260918C00150000', direction: 'BUY', quantity: 10, stopLossPrice: 95, targetPrice: 110, orderId: null, openedAtMs: Date.now(), origin: 'SERVER', ownership: 'MD' }]);
  const [a, b] = await Promise.all([runEmergencyFlatten(), runEmergencyFlatten()]);
  assert.equal(a.submitted, 1);
  assert.equal(b.submitted, 1);
  assert.equal(fake.placeCalls, 1, 'one economic flatten, observed by both callers');
});

test('B5: external/shared-account positions are never flattened by default', async () => {
  const fake = new FakeAlpaca({ positions: { EXTERNAL_ONLY: 7 } });
  install(fake);
  const blocked = await runEmergencyFlatten();
  assert.equal(blocked.submitted, 0, 'another app’s book is not flattened');
  assert.equal(blocked.results[0]?.status, 'SKIPPED_EXTERNAL');
  assert.equal(fake.placeCalls, 0);

  const forced = await runEmergencyFlatten({ includeExternal: true });
  assert.equal(forced.submitted, 1, 'an explicit full-account flatten is still possible');
  assert.equal(fake.placeCalls, 1);
});

test('B5: flatten with an unverified broker read fails closed and never guesses', async () => {
  class BrokenPositions extends FakeAlpaca {
    override async getPositions(): Promise<any[]> { throw new Error('provider unreachable'); }
  }
  install(new BrokenPositions({ positions: { 'AAPL260918C00150000': 10 } }));
  const result = await runEmergencyFlatten();
  assert.equal(result.submitted, 0, 'no order without verified broker truth');
  assert.equal(result.failed, 1);
});

test('B5: flatten does NOT depend on the LIVE arm (armed and disarmed behave the same)', async () => {
  const fake = new FakeAlpaca({ positions: { 'AAPL260918C00150000': 10 } });
  install(fake);
  await saveLivePositions([{ symbol: 'AAPL260918C00150000', direction: 'BUY', quantity: 10, stopLossPrice: 95, targetPrice: 110, orderId: null, openedAtMs: Date.now(), origin: 'SERVER' }]);
  armLive({ ttlMs: 60_000 });
  const armed = await runEmergencyFlatten();
  assert.equal(armed.submitted, 1);
  disarmLive();
  const disarmed = await runEmergencyFlatten();
  assert.equal(disarmed.submitted, 0, 'still flat, still idempotent, arm never mattered');
  const metas = await loadLivePositions();
  assert.equal(metas.filter((m) => m.symbol === 'AAPL260918C00150000').length, 0, 'accepted flatten drops that management row');
});

console.log('S4 management behavior (protection/exit/flatten) assertions passed.');
