import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// S2: server canonical LIVE reconciliation. Alpaca is truth; the server maps it
// into a durable canonical book. Reconciliation is read-only and never places
// orders.

process.env.MARINEDRIVE_DURABLE_STORE = 'file';

const {
  runLiveReconciliation,
  loadLiveBook,
  getCachedLiveBook,
  reconcileLiveBookSnapshot,
  emptyLiveBook,
  resetLiveReconcilerForTests
} = await import('../server/livePositionReconciler.js');
type LiveBrokerSnapshot = import('../server/livePositionReconciler.js').LiveBrokerSnapshot;

function freshStore(): void {
  process.env.MARINEDRIVE_DATA_DIR = mkdtempSync(path.join(tmpdir(), 'md-live-book-'));
  process.env.GOLDENGATE_DATA_DIR = process.env.MARINEDRIVE_DATA_DIR;
  resetLiveReconcilerForTests();
}

function snapshot(positions: any[], orders: any[] = [], isPaper = true): LiveBrokerSnapshot {
  return { positions, orders, isPaper };
}

const EQUITY = { symbol: 'AAPL', qty: '10', side: 'long', avg_entry_price: '100', current_price: '101', unrealized_pl: '10', exchange: 'NASDAQ' };
const OPTION = { symbol: 'AAPL240119C00150000', qty: '2', side: 'long', avg_entry_price: '5', current_price: '6', unrealized_pl: '200', exchange: 'CBOE' };

test('reconcile: maps broker positions deterministically into the canonical book', async () => {
  freshStore();
  const res = await runLiveReconciliation(async () => snapshot([EQUITY, OPTION]), 1000);
  assert.equal(res.ok, true);
  assert.equal(res.book.positions.length, 2);
  assert.equal(res.book.positions.find((p) => p.symbol === 'AAPL')?.id, 'pos-AAPL');
  // Option quantity is canonicalized contracts→shares (2 × 100).
  assert.equal(res.book.positions.find((p) => p.symbol.startsWith('AAPL2'))?.quantity, 200);
  assert.equal(getCachedLiveBook()?.positions.length, 2, 'cached book matches');
});

test('reconcile is idempotent for the same broker snapshot', async () => {
  freshStore();
  await runLiveReconciliation(async () => snapshot([EQUITY]), 1000);
  const second = await runLiveReconciliation(async () => snapshot([EQUITY]), 2000);
  assert.equal(second.book.positions.length, 1, 'no duplicate position');
  assert.equal(second.book.closedByReconciliation.length, 0, 'nothing closed');
  const third = await runLiveReconciliation(async () => snapshot([EQUITY]), 3000);
  assert.equal(third.structural, false, 'no structural change once the snapshot repeats');
  assert.equal(third.book.reconcileCount, 3, 'each cycle is still counted');
  assert.deepEqual(third.book.positions.map((p) => p.id), second.book.positions.map((p) => p.id));
});

test('broker flat closes a position and it is never resurrected', async () => {
  freshStore();
  await runLiveReconciliation(async () => snapshot([EQUITY]), 1000);
  const closed = await runLiveReconciliation(async () => snapshot([]), 2000);
  assert.equal(closed.book.positions.length, 0, 'position removed (broker truth)');
  assert.equal(closed.book.closedByReconciliation.length, 1, 'closure recorded');
  assert.equal(closed.book.closedByReconciliation[0].reason, 'BROKER_FLAT_RECONCILED');
  // A stale local snapshot must not bring it back.
  const again = await runLiveReconciliation(async () => snapshot([]), 3000);
  assert.equal(again.book.positions.length, 0, 'no resurrection');
  assert.equal(again.book.closedByReconciliation.length, 1, 'closure not duplicated');
});

test('an unknown/unmatched broker position is surfaced explicitly as unmanaged', async () => {
  freshStore();
  await runLiveReconciliation(async () => snapshot([]), 1000);
  const res = await runLiveReconciliation(async () => snapshot([EQUITY]), 2000);
  assert.equal(res.opened.length, 1, 'new broker position detected');
  assert.equal(res.book.unmanaged.length, 1, 'untracked broker position surfaced');
  assert.equal(res.book.unmanaged[0].symbol, 'AAPL');
  assert.equal(res.book.unmanaged[0].reason, 'BROKER_POSITION_WITHOUT_LOCAL_TRACKING');
});

test('fetch failure preserves the previous canonical book (unreachable ≠ absent)', async () => {
  freshStore();
  await runLiveReconciliation(async () => snapshot([EQUITY, OPTION]), 1000);
  const failed = await runLiveReconciliation(async () => { throw new Error('NO_CREDENTIALS'); }, 2000);
  assert.equal(failed.ok, false);
  assert.match(String(failed.reason), /NO_CREDENTIALS/);
  assert.equal(failed.book.positions.length, 2, 'open broker positions preserved on failure');
  assert.equal(failed.book.lastReconcileError, 'NO_CREDENTIALS');
});

test('arbitrary durable-state age does not erase a valid open broker position', async () => {
  freshStore();
  // Seed an ancient durable book with no positions.
  const ancient = { ...emptyLiveBook(), updatedAtMs: 0, lastReconcileAtMs: 0 };
  const { saveLiveBook } = await import('../server/livePositionReconciler.js');
  await saveLiveBook(ancient, true);
  resetLiveReconcilerForTests();
  const res = await runLiveReconciliation(async () => snapshot([EQUITY]), Date.now());
  assert.equal(res.book.positions.length, 1, 'broker-open position accepted despite ancient local state');
});

test('restart: durable book survives cache reset and reconciles against Alpaca', async () => {
  freshStore();
  await runLiveReconciliation(async () => snapshot([EQUITY]), 1000);
  resetLiveReconcilerForTests(); // simulate process restart (in-memory cache gone)
  const loaded = await loadLiveBook();
  assert.equal(loaded.positions.length, 1, 'durable book restored after restart');
  const res = await runLiveReconciliation(async () => snapshot([EQUITY, OPTION]), 2000);
  assert.equal(res.book.positions.length, 2, 'reconciled with Alpaca truth after restart');
});

test('pure reconcile: closing then re-opening a broker position is handled as new exposure', async () => {
  const prev = emptyLiveBook();
  const first = reconcileLiveBookSnapshot(prev, snapshot([EQUITY]), 1000);
  const flat = reconcileLiveBookSnapshot(first.book, snapshot([]), 2000);
  assert.equal(flat.closed.length, 1);
  const reopen = reconcileLiveBookSnapshot(flat.book, snapshot([EQUITY]), 3000);
  assert.equal(reopen.book.positions.length, 1, 're-opened broker exposure is canonical open again');
  assert.equal(reopen.opened.length, 1);
});

test('a COLD, never-reconciled book is explicitly UNVERIFIED (not "flat")', async () => {
  freshStore();
  resetLiveReconcilerForTests();
  const cold = await loadLiveBook();
  assert.equal(cold.positions.length, 0);
  assert.equal(cold.verified, false, 'no broker read has happened yet');
  assert.equal(cold.reconcileCount, 0);
});

test('one successful reconcile verifies the book, and verification survives a restart', async () => {
  freshStore();
  const first = await runLiveReconciliation(async () => snapshot([EQUITY]), 1000);
  assert.equal(first.book.verified, true);
  assert.equal(first.book.verifiedAtMs, 1000);
  resetLiveReconcilerForTests();
  const afterRestart = await loadLiveBook();
  assert.equal(afterRestart.verified, true, 'a previously reconciled book stays authority after a restart');
});

test('an unreachable broker never downgrades a verified book', async () => {
  freshStore();
  await runLiveReconciliation(async () => snapshot([EQUITY]), 1000);
  const failed = await runLiveReconciliation(async () => { throw new Error('NO_CREDENTIALS'); }, 2000);
  assert.equal(failed.ok, false);
  assert.equal(failed.book.positions.length, 1, 'unreachable != absent');
  assert.equal(failed.book.verified, true, 'previous verified truth is preserved');
});

test('concurrent reconciles JOIN one cycle instead of racing two writers', async () => {
  freshStore();
  let fetches = 0;
  const slow = async () => { fetches += 1; await new Promise((r) => setTimeout(r, 20)); return snapshot([EQUITY]); };
  const [a, b] = await Promise.all([runLiveReconciliation(slow, 1000), runLiveReconciliation(slow, 1000)]);
  assert.equal(fetches, 1, 'the broker was read once for two concurrent callers');
  assert.equal(a.book.reconcileCount, b.book.reconcileCount);
  assert.equal((await loadLiveBook()).reconcileCount, 1);
});

test('unmanaged is the CURRENT exception set, not an accumulating history', async () => {
  freshStore();
  const first = await runLiveReconciliation(async () => snapshot([EQUITY]), 1000);
  assert.equal(first.book.unmanaged.length, 1, 'untracked broker position is an exception');
  const second = await runLiveReconciliation(async () => snapshot([]), 2000);
  assert.equal(second.book.unmanaged.length, 0, 'a closed broker position stops being an exception');
  const third = await runLiveReconciliation(async () => snapshot([EQUITY]), 3000);
  assert.equal(third.book.unmanaged.length, 1, 'a position that reappears after a close is new exposure with no server tracking');
  const fourth = await runLiveReconciliation(async () => snapshot([EQUITY]), 4000);
  assert.equal(fourth.book.unmanaged.length, 0, 'once it is in the book it stops being an exception');
});

test('broker positions carry order-lineage ownership (shared-account guard)', async () => {
  freshStore();
  const prev = emptyLiveBook();
  const foreign = reconcileLiveBookSnapshot(
    prev,
    snapshot([{ ...EQUITY, symbol: 'XOM' }], [{ symbol: 'XOM', client_order_id: 'OptionFlow:abc', status: 'filled' }]),
    1000
  );
  assert.equal(foreign.book.positions[0].ownership, 'EXTERNAL', 'another app’s position is not ours');

  const owned = reconcileLiveBookSnapshot(
    prev,
    snapshot([EQUITY], [{ symbol: 'AAPL', client_order_id: 'md-0123456789ab', position_intent: 'buy_to_open', status: 'filled' }]),
    1000
  );
  assert.equal(owned.book.positions[0].ownership, 'MD', 'our own opening order proves ownership');
  // Stickiness: the entry order scrolling out of the bounded window must not demote it.
  const sticky = reconcileLiveBookSnapshot(owned.book, snapshot([EQUITY]), 2000);
  assert.equal(sticky.book.positions[0].ownership, 'MD');
});

console.log('Live position reconciler (S2) assertions passed.');
