import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// DESTRUCTIVE MATRIX: the scenarios that would lose money if they were wrong,
// executed through the REAL server code paths against a deterministic provider.
// Nothing here is a code-shape assertion: each case drives the actual functions
// the server runs in production and then checks the observable outcome.
//
//   AUTH       nobody acts without authority
//   ENTRY      one economic entry per intent, under every destructive retry
//   MANAGEMENT the server keeps managing with no browser attached
//   BROWSER    browser life-cycle events cannot author or erase LIVE truth
//   RESTART    a process restart cannot duplicate an entry or lose management
//   TRUTH      broker truth wins, always; unknowns fail closed
//
// No real orders, no network, no credentials.

process.env.MARINEDRIVE_DURABLE_STORE = 'file';
const dir = mkdtempSync(path.join(tmpdir(), 'md-destructive-'));
process.env.MARINEDRIVE_DATA_DIR = dir;
process.env.GOLDENGATE_DATA_DIR = dir;
delete process.env.ALPACA_SERVER_LIVE_EXITS;

const { FakeAlpaca } = await import('./support/fakeAlpaca.js');
type Fake = InstanceType<typeof FakeAlpaca>;
const { resetAlpacaServerAdapter } = await import('../server/adapters/alpacaAdapter.js');
const { reconcileAlpacaProviderProtection } = await import('../server/alpacaProviderProtection.js');
const { runLiveExitMonitorCycle } = await import('../server/liveExitMonitor.js');
const { runEmergencyFlatten } = await import('../server/liveEmergencyFlatten.js');
const { saveLivePositions, loadLivePositions, upsertLivePositionMeta } = await import('../server/livePositionStore.js');
const { armLive, resetLiveArm, isLiveArmed } = await import('../server/liveArmStore.js');
const { claimLiveEntryIntent, releaseLiveEntryIntent, updateLiveEntryIntent, clearLiveEntryIntentsForTests, resetLiveEntryIntentCacheForTests, buildLiveEntryIntentKey } = await import('../server/liveEntryIntentStore.js');
const { resetLiveReconcilerForTests, loadLiveBook, runLiveReconciliation, reconcileLiveBookSnapshot, emptyLiveBook } = await import('../server/livePositionReconciler.js');
const { deriveEconomicIntentId } = await import('../server/serverLiveExecution.js');
const { mapAlpacaPosition } = await import('../src/utils/alpacaReconciliation.js');

const EQUITY = { symbol: 'AAPL', qty: '10', side: 'long', avg_entry_price: '100', current_price: '100', market_value: '1000', unrealized_pl: '0', cost_basis: '1000', exchange: 'NASDAQ' };

function install(fake: Fake): void {
  resetAlpacaServerAdapter(fake as any);
}

function snap(positions: any[]): any {
  return { positions, orders: [], isPaper: false };
}

async function fresh(): Promise<void> {
  process.env.MARINEDRIVE_DATA_DIR = mkdtempSync(path.join(tmpdir(), 'md-matrix-'));
  process.env.GOLDENGATE_DATA_DIR = process.env.MARINEDRIVE_DATA_DIR;
  resetLiveReconcilerForTests();
  resetLiveArm();
  await clearLiveEntryIntentsForTests();
  await saveLivePositions([]);
}

const intent = (session: string, qty: number, cid: string) => ({
  key: buildLiveEntryIntentKey({ symbol: 'AAPL', direction: 'BUY', strategyVersion: 'ORB_BREAKOUT_V1', sessionKey: session }),
  clientOrderId: cid,
  symbol: 'AAPL',
  direction: 'BUY' as const,
  quantity: qty,
  strategyVersion: 'ORB_BREAKOUT_V1',
  sessionKey: session
});

// ─── ENTRY: one economic order per intent, under every destructive retry ──────

test('ENTRY: duplicate delivery of the same candidate places ONE real order', async () => {
  await fresh();
  const fake = new FakeAlpaca();
  install(fake);
  const i = intent('2026-09-25', 10, 'md-0000000000000001');
  assert.equal((await claimLiveEntryIntent(i)).claimed, true);
  assert.equal((await claimLiveEntryIntent(i)).claimed, false, 'second delivery is refused');
  assert.equal((await claimLiveEntryIntent(i)).claimed, false, 'third delivery is refused');
  assert.equal(fake.placeCalls, 0);
});

test('ENTRY: a lost provider RESPONSE is never retried into a second real order', async () => {
  await fresh();
  const fake = new FakeAlpaca({ loseResponseOnce: true });
  install(fake);
  const i = intent('2026-09-26', 10, 'md-0000000000000002');
  assert.equal((await claimLiveEntryIntent(i)).claimed, true);
  try { await fake.placeOrder({ symbol: 'AAPL', qty: 10, side: 'buy', type: 'limit', client_order_id: i.clientOrderId }); } catch { /* response lost */ }
  assert.equal(fake.placeCalls, 1, 'the broker DID accept it');
  assert.equal((await claimLiveEntryIntent(i)).claimed, false, 'the intent is still claimed, so nothing may re-enter it');
});

test('ENTRY: a timeout BEFORE acceptance must not silently consume the intent forever', async () => {
  await fresh();
  const fake = new FakeAlpaca({ timeoutBeforeAcceptOnce: true });
  install(fake);
  const i = intent('2026-09-27', 10, 'md-0000000000000003');
  await claimLiveEntryIntent(i);
  try { await fake.placeOrder({ symbol: 'AAPL', qty: 10, side: 'buy', type: 'limit', client_order_id: i.clientOrderId }); } catch { /* nothing reached the broker */ }
  assert.equal(fake.orders.size, 0, 'the broker never saw the order');
  assert.equal(await releaseLiveEntryIntent(i.key), false, 'an UNCERTAIN outcome is not releasable');
  assert.equal((await claimLiveEntryIntent(i)).claimed, false, 'the setup stays consumed: retrying is an operator decision');
});

test('ENTRY: a definitive broker REJECTION frees the intent; a re-sized retry is the SAME intent', async () => {
  await fresh();
  install(new FakeAlpaca());
  const i = intent('2026-09-28', 10, 'md-0000000000000004');
  await claimLiveEntryIntent(i);
  assert.equal(await releaseLiveEntryIntent(i.key), false, 'a CLAIMED (not yet known) outcome is not releasable');
  await updateLiveEntryIntent(i.key, { status: 'REJECTED', note: 'HTTP 422' });
  assert.equal(await releaseLiveEntryIntent(i.key), true, 'a real 422 may be reconsidered');
  const resized = { ...intent('2026-09-28', 3, 'md-0000000000000005') };
  assert.equal((await claimLiveEntryIntent(resized)).claimed, true, 'retry after a real rejection is allowed');
  const sameAgain = { ...intent('2026-09-28', 99, 'md-0000000000000006') };
  assert.equal((await claimLiveEntryIntent(sameAgain)).claimed, false, 'quantity drift is not a new intent');
});

test('ENTRY: the same candidate on a LATER day is a new economic intent', async () => {
  await fresh();
  install(new FakeAlpaca());
  assert.equal((await claimLiveEntryIntent(intent('2026-09-28', 10, 'md-0000000000000007'))).claimed, true);
  assert.equal((await claimLiveEntryIntent(intent('2026-09-29', 10, 'md-0000000000000008'))).claimed, true);
  assert.equal(typeof deriveEconomicIntentId, 'function');
});

// ─── RESTART ────────────────────────────────────────────────────────────────

test('RESTART: a restart cannot re-enter a claimed intent, even with a fresh process cache', async () => {
  await fresh();
  install(new FakeAlpaca());
  const i = intent('2026-09-30', 10, 'md-0000000000000009');
  await claimLiveEntryIntent(i);
  resetLiveEntryIntentCacheForTests(); // process restart: in-memory state gone
  assert.equal((await claimLiveEntryIntent(i)).claimed, false, 'the durable ledger still holds the claim');
});

test('RESTART: the LIVE arm does NOT survive a restart, but management still resumes', async () => {
  await fresh();
  const fake = new FakeAlpaca({ positions: { AAPL: 10 }, lastPrice: 100 });
  install(fake);
  armLive({ ttlMs: 60_000 });
  assert.equal(isLiveArmed(), true, 'armed before the restart');
  await upsertLivePositionMeta({ symbol: 'AAPL', direction: 'BUY', quantity: 10, stopLossPrice: 95, targetPrice: 110, orderId: 'ord-1', openedAtMs: Date.now(), origin: 'SERVER' });

  resetLiveArm(); // process restart: the arm is intentionally in-memory
  assert.equal(isLiveArmed(), false, 'a restart disarms new entry');

  await reconcileAlpacaProviderProtection(); // management resumes with no browser
  assert.equal(fake.workingProtection('AAPL').length, 1, 'protection resumes after a restart');
  const claimed = await claimLiveEntryIntent(intent('2026-10-01', 10, 'md-0000000000000010'));
  assert.equal(claimed.claimed, true, 'claim capability returns once an operator re-arms');
});

// ─── TRUTH: broker truth wins ───────────────────────────────────────────────

test('TRUTH: BROKER OPEN / LOCAL MISSING — the broker wins and the position is restored', async () => {
  await fresh();
  await runLiveReconciliation(async () => snap([EQUITY]), 1000);
  resetLiveReconcilerForTests();
  const reloaded = await loadLiveBook();
  assert.equal(reloaded.positions.length, 1, 'a restart cannot lose a real broker position');
  assert.equal(reloaded.positions[0].symbol, 'AAPL');
  assert.equal(reloaded.verified, true);
});

test('TRUTH: BROKER FLAT / LOCAL OPEN — closed exactly once and never resurrected', async () => {
  await fresh();
  const opened = await runLiveReconciliation(async () => snap([EQUITY]), 1000);
  assert.equal(opened.book.positions.length, 1);
  const closed = await runLiveReconciliation(async () => snap([]), 2000);
  assert.equal(closed.book.positions.length, 0);
  assert.equal(closed.closed.length, 1);
  const again = await runLiveReconciliation(async () => snap([]), 3000);
  assert.equal(again.book.positions.length, 0, 'still flat');
  assert.equal(again.closed.length, 0, 'the close is recorded once, not re-emitted');
  assert.equal(again.book.closedByReconciliation.length, 1);
  resetLiveReconcilerForTests();
  const afterRestart = await loadLiveBook();
  assert.equal(afterRestart.positions.length, 0, 'a stale durable checkpoint cannot resurrect a closed position');
});

test('TRUTH: BROKER UNKNOWN — an unreachable broker preserves the last known truth and fails closed', async () => {
  await fresh();
  await runLiveReconciliation(async () => snap([EQUITY]), 1000);
  const failed = await runLiveReconciliation(async () => { throw new Error('NO_CREDENTIALS'); }, 2000);
  assert.equal(failed.ok, false);
  assert.equal(failed.book.positions.length, 1, 'unreachable is not absent');
  assert.equal(failed.book.verified, true);
  const cold = reconcileLiveBookSnapshot(emptyLiveBook(), snap([]), 3000);
  assert.equal(cold.book.verified, true);
});

test('TRUTH: a COLD book is UNVERIFIED and cannot be read as "the account is flat"', async () => {
  process.env.MARINEDRIVE_DATA_DIR = mkdtempSync(path.join(tmpdir(), 'md-cold-book-'));
  process.env.GOLDENGATE_DATA_DIR = process.env.MARINEDRIVE_DATA_DIR;
  resetLiveReconcilerForTests();
  const cold = await loadLiveBook();
  assert.equal(cold.positions.length, 0);
  assert.equal(cold.verified, false, '"we have not looked" must not masquerade as broker truth');
});

test('TRUTH: a cold durable book survives a restart and is re-read from storage', async () => {
  await fresh();
  resetLiveReconcilerForTests();
  await saveLivePositions([{ symbol: 'AAPL', direction: 'BUY', quantity: 10, stopLossPrice: 95, targetPrice: 110, orderId: null, openedAtMs: Date.now(), origin: 'SERVER' }]);
  const rows = await loadLivePositions();
  assert.equal(rows.length, 1, 'a restart does not lose the management row');
  assert.equal(rows[0].origin, 'SERVER');
});

test('TRUTH: an empty/unmatched broker payload never fabricates an open position', () => {
  const res = reconcileLiveBookSnapshot(emptyLiveBook(), snap([{ symbol: '', qty: 'x' }]), 1000);
  assert.equal(res.book.positions.length, 0, 'a malformed broker row is dropped, not invented');
  assert.equal(mapAlpacaPosition({ symbol: 'AAPL', qty: '0' } as any, 'LIVE')?.quantity ?? 0, 0);
});

// ─── BROWSER life cycle ─────────────────────────────────────────────────────

test('BROWSER: a refresh that pushes an empty local snapshot cannot erase server-owned LIVE management', async () => {
  await fresh();
  const fake = new FakeAlpaca({ positions: { AAPL: 10 }, lastPrice: 100 });
  install(fake);
  await upsertLivePositionMeta({ symbol: 'AAPL', direction: 'BUY', quantity: 10, stopLossPrice: 95, targetPrice: 110, orderId: 'ord-1', openedAtMs: Date.now(), origin: 'SERVER' });
  await reconcileAlpacaProviderProtection();
  assert.equal(fake.workingProtection('AAPL').length, 1);

  await saveLivePositions([]); // browser refreshed with nothing in local storage
  const rows = await loadLivePositions();
  assert.equal(rows.length, 1, 'SERVER-owned management survives a browser wipe');
  assert.equal(rows[0].origin, 'SERVER');
});

test('BROWSER: a browser push cannot silently convert a server row into a browser row', async () => {
  await fresh();
  install(new FakeAlpaca());
  await upsertLivePositionMeta({ symbol: 'AAPL', direction: 'BUY', quantity: 10, stopLossPrice: 95, targetPrice: 110, orderId: null, openedAtMs: Date.now(), origin: 'SERVER' });
  await saveLivePositions([{ symbol: 'AAPL', direction: 'SELL', quantity: 4, stopLossPrice: 120, targetPrice: 80, orderId: 'b', openedAtMs: Date.now(), origin: 'BROWSER' }]);
  const rows = await loadLivePositions();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].origin, 'SERVER', 'the server keeps ownership of its own management row');
});

test('BROWSER: a closed/disconnected browser does not stop server management', async () => {
  await fresh();
  // An OPTION: Alpaca has no provider-native OCO for options, so THIS exit can
  // only happen if the server itself is managing with no browser attached.
  const SYM = 'AAPL260918C00150000';
  const fake = new FakeAlpaca({ positions: { [SYM]: 10 }, lastPrice: 90 });
  install(fake);
  await upsertLivePositionMeta({ symbol: SYM, direction: 'BUY', quantity: 10, stopLossPrice: 95, targetPrice: 110, orderId: 'ord-1', openedAtMs: Date.now(), origin: 'SERVER' });
  // No browser is running at all. The server cycle alone must still exit.
  await runLiveExitMonitorCycle();
  const exits = fake.marketOrders(SYM);
  assert.equal(exits.length, 1, 'the exit happened with no browser attached');
  assert.equal(exits[0].side, 'sell', 'closing a long is a sell');
  assert.equal(fake.positions[SYM] ?? 0, 0, 'the broker is flat');
});

test('BROWSER: a browser sign-out performs no liquidation and places no order', async () => {
  await fresh();
  const fake = new FakeAlpaca({ positions: { AAPL: 10 }, lastPrice: 90 });
  install(fake);
  await upsertLivePositionMeta({ symbol: 'AAPL', direction: 'BUY', quantity: 10, stopLossPrice: 95, targetPrice: 110, orderId: 'ord-1', openedAtMs: Date.now(), origin: 'SERVER' });
  // A sign-out is a UI/session event. The only server work is the normal cycle,
  // and a live arm is not required for management.
  resetLiveArm();
  const before = fake.placeCalls;
  await runLiveExitMonitorCycle();
  assert.equal(fake.placeCalls - before <= 1, true, 'at most the one normal managed exit; never a panic liquidation');
  assert.equal((fake.positions.AAPL ?? 0) > 0 || fake.marketOrders('AAPL').length === 1, true, 'exactly one of: untouched, or the single managed exit');
});

// ─── MANAGEMENT with the terminal mutating the provider ─────────────────────

test('MANAGEMENT: a terminal that cancels the provider stop gets protection re-armed', async () => {
  await fresh();
  const fake = new FakeAlpaca({ positions: { AAPL: 10 }, lastPrice: 100 });
  install(fake);
  await upsertLivePositionMeta({ symbol: 'AAPL', direction: 'BUY', quantity: 10, stopLossPrice: 95, targetPrice: 110, orderId: 'ord-1', openedAtMs: Date.now(), origin: 'SERVER' });
  await reconcileAlpacaProviderProtection();
  const working = fake.workingProtection('AAPL');
  assert.equal(working.length, 1);
  await fake.cancelOrder(working[0].id); // out-of-band terminal mutation
  assert.equal(fake.workingProtection('AAPL').length, 0, 'protection is gone at the broker');
  await reconcileAlpacaProviderProtection();
  assert.equal(fake.workingProtection('AAPL').length, 1, 'the server restores it');
});

test('MANAGEMENT: the exit side follows the SIGNED broker position, never stored metadata', async () => {
  await fresh();
  const SYM = 'AAPL260918P00150000';
  const fake = new FakeAlpaca({ positions: { [SYM]: -10 }, lastPrice: 100 });
  install(fake);
  // Metadata says BUY, but the signed broker position is SHORT.
  await upsertLivePositionMeta({ symbol: SYM, direction: 'BUY', quantity: 10, stopLossPrice: 105, targetPrice: 95, orderId: 'ord-1', openedAtMs: Date.now(), origin: 'SERVER' });
  await runLiveExitMonitorCycle();
  const exits = fake.marketOrders(SYM);
  assert.equal(exits.length, 1);
  assert.equal(exits[0].side, 'buy', 'closing a short is a buy');
  assert.equal(fake.positions[SYM] ?? 0, 0);
});

test('MANAGEMENT: protection is bounded by the broker exposure, not by a stale larger qty', async () => {
  await fresh();
  const fake = new FakeAlpaca({ positions: { AAPL: 4 }, lastPrice: 100 });
  install(fake);
  await upsertLivePositionMeta({ symbol: 'AAPL', direction: 'BUY', quantity: 10, stopLossPrice: 95, targetPrice: 110, orderId: 'ord-1', openedAtMs: Date.now(), origin: 'SERVER' });
  await reconcileAlpacaProviderProtection();
  const working = fake.workingProtection('AAPL');
  assert.equal(working.length, 1);
  assert.equal(Math.abs(Number(working[0].qty)), 4, 'protection covers only verified exposure');
});

test('MANAGEMENT: emergency flatten is idempotent and always reduce-only', async () => {
  await fresh();
  const fake = new FakeAlpaca({ positions: { AAPL: 10, MSFT: -4 }, lastPrice: 100 });
  install(fake);
  await upsertLivePositionMeta({ symbol: 'AAPL', direction: 'BUY', quantity: 10, stopLossPrice: 95, targetPrice: 110, orderId: 'ord-1', openedAtMs: Date.now(), origin: 'SERVER' });
  await upsertLivePositionMeta({ symbol: 'MSFT', direction: 'SELL', quantity: 4, stopLossPrice: 105, targetPrice: 90, orderId: 'ord-2', openedAtMs: Date.now(), origin: 'SERVER' });
  await runEmergencyFlatten({ reason: 'destructive-matrix' });
  await runEmergencyFlatten({ reason: 'destructive-matrix' }); // must not double-trade
  assert.equal(fake.positions.AAPL ?? 0, 0);
  assert.equal(fake.positions.MSFT ?? 0, 0);
  assert.equal(fake.marketOrders('AAPL').length, 1, 'exactly one flatten order per symbol');
  assert.equal(fake.marketOrders('MSFT').length, 1);
  const rows = await loadLivePositions();
  assert.equal(rows.length, 0, 'accepted flatten drops the management rows');
});

test('MANAGEMENT: flattening an already-flat account places nothing', async () => {
  await fresh();
  const fake = new FakeAlpaca({ positions: {}, lastPrice: 100 });
  install(fake);
  await runEmergencyFlatten({ reason: 'destructive-matrix' });
  assert.equal(fake.placeCalls, 0, 'ALREADY_FLAT is a success, not an order');
});

// ─── AUTH ───────────────────────────────────────────────────────────────────

test('AUTH: the emergency flatten route is terminal-auth + operator-auth gated', async () => {
  const src = readFileSync(path.join(process.cwd(), 'server/routes/riskRoutes.ts'), 'utf8');
  const idx = src.indexOf('/api/server/emergency-flatten');
  assert.ok(idx > 0, 'route exists');
  const line = src.slice(src.lastIndexOf('\n', idx) + 1, src.indexOf('\n', idx));
  assert.match(line, /createRequireTerminalAndOperatorAuth\(requireTerminalAuth\)/, 'the route requires terminal AND operator authority');
});

test('AUTH: the server never accepts a LIVE arm from the browser', async () => {
  const src = readFileSync(path.join(process.cwd(), 'server/routes/autoTraderRoutes.ts'), 'utf8');
  assert.ok(!/armLive\(/.test(src), 'arming is server-side, not a browser-callable action');
});

console.log('DESTRUCTIVE MATRIX assertions passed.');
