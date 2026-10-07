import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// S3: exercise the ACTUAL executor LIVE entry function (not just the core helper)
// with a deterministic fake Alpaca adapter. No real orders.

process.env.MARINEDRIVE_DURABLE_STORE = 'file';
const dir = mkdtempSync(path.join(tmpdir(), 'md-s3-exec-'));
process.env.MARINEDRIVE_DATA_DIR = dir;
process.env.GOLDENGATE_DATA_DIR = dir;

const {
  executeServerLiveEntry,
  setServerAlpacaAdapterForTests,
  resetServerExecutorForTests
} = await import('../server/autoTraderExecutor.js');
const { clearLiveEntryIntentsForTests } = await import('../server/liveEntryIntentStore.js');
const { loadLivePositions, saveLivePositions } = await import('../server/livePositionStore.js');
const { setDesiredState } = await import('../server/autoTraderState.js');
const { armLive: armLocalLive } = await import('../server/liveArmStore.js');
const { createLiveControlController, InMemoryLeaseStore, setLiveControlForTests, getLiveControl } = await import('../server/liveControlState.js');

/**
 * The executor's final pre-submission gate requires REAL distributed authority:
 * a claimed process epoch, a RUNNING AutoTrader (local + shared), and an arm
 * bound to this epoch. A test that omits any of these must be denied.
 *
 * The in-process arm is the mode selector (`effectiveMode`); the shared record
 * is the cross-instance authority. A real ARM request sets both, so a test must
 * too — and the shared record can never be satisfied by a local arm alone.
 */
async function armLiveAuthority() {
  const control = createLiveControlController({ store: new InMemoryLeaseStore(), instanceId: 's3-test-instance' });
  setLiveControlForTests(control);
  await control.claimEpoch();
  setDesiredState({ running: true, mode: 'LIVE', updatedBy: 'test' });
  await control.setDesiredRunning(true);
  const armed = await control.armLive({ armedBy: 'test-operator', ttlMs: 10 * 60 * 1000 });
  if (!armed?.liveArm) throw new Error('test authority could not be armed');
  armLocalLive({ armedBy: 'test-operator', ttlMs: 10 * 60 * 1000 });
}

type Behavior = 'normal' | 'timeoutAfterAccept' | 'timeoutBeforeAccept' | 'reject';
class FakeAlpaca {
  public readonly orders = new Map<string, any>();
  public placeCalls = 0;
  public behavior: Behavior = 'normal';
  public isPaper = false;
  public positions: any[] = [];
  public positionsError = false;
  private seq = 0;
  hasCredentials() { return true; }
  async placeOrder(order: any) {
    this.placeCalls += 1;
    const cid = String(order.client_order_id || '');
    if (this.orders.has(cid)) throw new Error(`client_order_id ${cid} is not unique`);
    if (this.behavior === 'timeoutBeforeAccept') throw new Error('network timeout');
    if (this.behavior === 'reject') throw new Error('Order placement rejected: HTTP 422');
    const rec = { id: `ord-${++this.seq}`, client_order_id: cid, symbol: order.symbol, qty: order.qty, side: order.side, status: 'accepted' };
    this.orders.set(cid, rec);
    if (this.behavior === 'timeoutAfterAccept') throw new Error('network timeout after accept');
    return rec;
  }
  async getOrderByClientOrderId(cid: string) { return this.orders.get(cid) ?? null; }
  async getPositions() { if (this.positionsError) throw new Error('provider positions unavailable'); return this.positions; }
}

const NOW = Date.now();
function signal() {
  return {
    id: 'SIG_AAPL', symbol: 'AAPL', category: 'EQUITY_INTRADAY', assetName: 'AAPL', direction: 'BUY',
    timeframe: '5m', entryPrice: 100, targetPrice: 110, stopLossPrice: 95, winProbabilityPct: 55,
    riskRewardRatio: 2, confidenceLevel: 'MEDIUM', indicatorConfluence: [], timestamp: '10:00:00',
    source: 'ALPACA_LIVE', dataTimestampMs: NOW, spotPriceUsed: 100, underlyingSymbol: 'AAPL',
    goldenGateScore: 70, netExpectedValueUSD: 100, expectedTimeHorizon: '15m',
    strategyVersion: 'ORB_BREAKOUT_V1', status: 'ACTIVE', expiresAtMs: NOW + 600000,
    likelihoodCalculation: { expectedValueUSD: 100 },
    zerodhaPayload: { tradingsymbol: 'AAPL', exchange: 'NASDAQ', transaction_type: 'BUY', quantity: 1, order_type: 'LIMIT', product: 'MIS', price: 100 }
  } as any;
}
function quote(source = 'ALPACA_LIVE') {
  return { source, instrumentToken: 'AAPL', lotSize: 1, timestampMs: NOW, lastPrice: 100, volume: 1000, changePct: 1, oi: 0, isLtpAvailable: true, exchange: 'NASDAQ', depth: { buy: [{ price: 99.9, quantity: 10 }], sell: [{ price: 100.1, quantity: 10 }] } };
}

async function install(fake: FakeAlpaca) {
  resetServerExecutorForTests();
  setServerAlpacaAdapterForTests(() => fake as any);
  // Each case starts from a clean S3 durable intent ledger + management store so
  // one test's claim can never mask another test's first submission.
  await clearLiveEntryIntentsForTests();
  await saveLivePositions([]);
  await armLiveAuthority();
}

test('normal: candidate → one Alpaca order with deterministic client id', async () => {
  const fake = new FakeAlpaca();
  await install(fake);
  const res = await executeServerLiveEntry(signal(), { AAPL: quote() }, NOW);
  assert.equal(res.disposition, 'OPENED');
  assert.equal(fake.orders.size, 1, 'exactly one economic entry');
  const cid = [...fake.orders.keys()][0];
  assert.ok(/^md-[0-9a-f]{16}$/.test(cid), `deterministic client_order_id, got ${cid}`);
});

test('the final gate denies the order when the shared control state is STOPPED', async () => {
  const fake = new FakeAlpaca();
  await install(fake);
  // SERVER management rows are deliberately never erased by a browser-style
  // write, so count rather than assume an empty store.
  const before = (await loadLivePositions()).length;
  // Another instance stops the AutoTrader after this instance cached permission.
  await getLiveControl().setDesiredRunning(false, { actor: 'operator@other' });
  const res = await executeServerLiveEntry(signal(), { AAPL: quote() }, NOW);
  assert.equal(res.disposition, 'REJECTED_EXECUTION');
  assert.match(res.reason, /NEW_EXPOSURE_BLOCKED \[STOPPED\]/);
  assert.equal(fake.placeCalls, 0, 'no real order may reach the provider after a distributed STOP');
  assert.equal((await loadLivePositions()).length, before, 'no new management row for a denied order');
});

test('the final gate denies the order when this instance lost the arm', async () => {
  const fake = new FakeAlpaca();
  await install(fake);
  // Another instance revokes the arm; this instance's local mirror is still armed.
  await getLiveControl().disarmLive({ reason: 'revoked elsewhere' });
  const res = await executeServerLiveEntry(signal(), { AAPL: quote() }, NOW);
  assert.equal(res.disposition, 'REJECTED_EXECUTION');
  assert.match(res.reason, /NEW_EXPOSURE_BLOCKED \[LIVE_NOT_ARMED\]/);
  assert.equal(fake.placeCalls, 0, 'a local arm must not survive a shared revocation');
});

test('the final gate fails closed when the shared state is unreachable', async () => {
  const fake = new FakeAlpaca();
  await install(fake);
  // Take the shared backend down AFTER this instance was fully armed, so the only
  // thing standing between the candidate and a real order is the final gate.
  const store = new InMemoryLeaseStore();
  store.failWith = 'control state backend offline';
  setLiveControlForTests(createLiveControlController({ store, instanceId: 's3-offline-instance' }));
  const res = await executeServerLiveEntry(signal(), { AAPL: quote() }, NOW);
  assert.equal(res.disposition, 'REJECTED_EXECUTION');
  assert.match(res.reason, /NEW_EXPOSURE_BLOCKED \[CONTROL_STATE_UNAVAILABLE\]/);
  assert.equal(fake.placeCalls, 0, 'an unreachable control state must never fall back to a local allow');
});

test('a fresh authority check runs between the intent claim and provider submission', () => {
  const src = readFileSync(path.join(process.cwd(), 'server/autoTraderExecutor.ts'), 'utf8');
  const claimIdx = src.indexOf('claimLiveEntryIntent({');
  const submitIdx = src.indexOf('submitEconomicOrder(adapter, intent');
  assert.ok(claimIdx > 0 && submitIdx > claimIdx, 'claim precedes the provider call');
  const gateIndexes = [...src.matchAll(/revalidateNewExposureAuthority\('AUTO_LIVE'\)/g)].map((m) => m.index ?? -1);
  assert.ok(gateIndexes.length >= 2, `expected a cycle gate and a final gate, found ${gateIndexes.length}`);
  const finalGateIdx = Math.max(...gateIndexes);
  assert.ok(finalGateIdx > claimIdx && finalGateIdx < submitIdx, 'the last fresh STOP/arm/risk/S1 read happens immediately before submitEconomicOrder');
});

test('accepted S3 entry registers SERVER-owned management metadata (S4 can manage it)', async () => {
  const fake = new FakeAlpaca();
  await install(fake);
  await executeServerLiveEntry(signal(), { AAPL: quote() }, NOW);
  const metas = await loadLivePositions();
  assert.equal(metas.length, 1, 'server owns the management row with no browser');
  assert.equal(metas[0].origin, 'SERVER');
  assert.equal(metas[0].symbol, 'AAPL');
  assert.equal(metas[0].stopLossPrice, 95);
  assert.equal(metas[0].targetPrice, 110);
});

test('a browser snapshot push cannot erase SERVER-owned management metadata', async () => {
  const fake = new FakeAlpaca();
  await install(fake);
  await executeServerLiveEntry(signal(), { AAPL: quote() }, NOW);
  // Browser refresh pushes its own (empty) view of LIVE positions.
  await saveLivePositions([]);
  const metas = await loadLivePositions();
  assert.equal(metas.length, 1, 'server-owned row survives a browser-authoritative replace');
  assert.equal(metas[0].origin, 'SERVER');
});

test('duplicate candidate → one economic order (server intent claim)', async () => {
  const fake = new FakeAlpaca();
  await install(fake);
  await executeServerLiveEntry(signal(), { AAPL: quote() }, NOW);
  const second = await executeServerLiveEntry(signal(), { AAPL: quote() }, NOW);
  assert.equal(second.disposition, 'DUPLICATE_EXISTING_POSITION');
  assert.match(second.reason, /DUPLICATE_ENTRY_INTENT/);
  assert.equal(fake.orders.size, 1);
  assert.equal(fake.placeCalls, 1, 'second attempt never reaches the provider');
});

test('a DIFFERENT quantity for the same economic intent cannot create a second order', async () => {
  const fake = new FakeAlpaca();
  await install(fake);
  await executeServerLiveEntry(signal(), { AAPL: quote() }, NOW);
  // Sizing drift / re-size on a later cycle: quantity is NOT part of the intent key.
  const resized = { ...signal(), id: 'SIG_AAPL_RESIZED' } as any;
  resized.zerodhaPayload = { ...resized.zerodhaPayload, quantity: 7 };
  const second = await executeServerLiveEntry(resized, { AAPL: quote() }, NOW);
  assert.equal(second.disposition, 'DUPLICATE_EXISTING_POSITION');
  assert.equal(fake.orders.size, 1, 'one economic entry despite a different order size');
  assert.equal(fake.placeCalls, 1);
});

test('broker already holds the symbol → no second economic entry', async () => {
  const fake = new FakeAlpaca();
  await install(fake);
  fake.positions = [{ symbol: 'AAPL', qty: '10' }];
  const res = await executeServerLiveEntry(signal(), { AAPL: quote() }, NOW);
  assert.equal(res.disposition, 'DUPLICATE_EXISTING_POSITION');
  assert.equal(fake.placeCalls, 0, 'never submits on top of verified broker exposure');
});

test('broker position check unavailable → fail closed for new exposure', async () => {
  const fake = new FakeAlpaca();
  await install(fake);
  fake.positionsError = true;
  const res = await executeServerLiveEntry(signal(), { AAPL: quote() }, NOW);
  assert.notEqual(res.disposition, 'OPENED');
  assert.equal(fake.placeCalls, 0);
});

test('two instances racing the same candidate → one economic order', async () => {
  const fake = new FakeAlpaca();
  await install(fake);
  await Promise.all([
    executeServerLiveEntry(signal(), { AAPL: quote() }, NOW),
    executeServerLiveEntry(signal(), { AAPL: quote() }, NOW)
  ]);
  assert.equal(fake.orders.size, 1);
});

test('Alpaca accepted but response lost → resolved via deterministic id, no duplicate', async () => {
  const fake = new FakeAlpaca();
  fake.behavior = 'timeoutAfterAccept';
  await install(fake);
  const res = await executeServerLiveEntry(signal(), { AAPL: quote() }, NOW);
  assert.equal(res.disposition, 'OPENED', 'broker acceptance discovered by query');
  assert.equal(fake.orders.size, 1, 'no duplicate order');
});

test('timeout before acceptance → SUBMISSION_UNCERTAIN, no order, no blind retry', async () => {
  const fake = new FakeAlpaca();
  fake.behavior = 'timeoutBeforeAccept';
  await install(fake);
  const res = await executeServerLiveEntry(signal(), { AAPL: quote() }, NOW);
  assert.notEqual(res.disposition, 'OPENED');
  assert.match(res.reason, /SUBMISSION_UNCERTAIN/);
  assert.equal(fake.orders.size, 0);
  assert.equal(fake.placeCalls, 1, 'no blind resubmit');
});

test('rejected order → no position, no order', async () => {
  const fake = new FakeAlpaca();
  fake.behavior = 'reject';
  await install(fake);
  const res = await executeServerLiveEntry(signal(), { AAPL: quote() }, NOW);
  assert.notEqual(res.disposition, 'OPENED');
  assert.equal(fake.orders.size, 0);
});

test('PAPER host → no LIVE order', async () => {
  const fake = new FakeAlpaca();
  fake.isPaper = true;
  await install(fake);
  const res = await executeServerLiveEntry(signal(), { AAPL: quote() }, NOW);
  assert.notEqual(res.disposition, 'OPENED');
  assert.equal(fake.placeCalls, 0);
});

test('untrusted quote → no order', async () => {
  const fake = new FakeAlpaca();
  await install(fake);
  const res = await executeServerLiveEntry(signal(), { AAPL: quote('INDICATIVE') }, NOW);
  assert.notEqual(res.disposition, 'OPENED');
  assert.equal(fake.placeCalls, 0);
});

test('US option LIVE entry submits broker-native CONTRACTS, not canonical shares (100x fix)', async () => {
  const fake = new FakeAlpaca();
  await install(fake);
  const occ = 'AAPL260116C00150000';
  const sig = {
    ...signal(),
    id: 'SIG_AAPL_OPT',
    symbol: occ,
    optionStyle: 'CALL',
    entryPrice: 5,
    stopLossPrice: 4.5,
    targetPrice: 6,
    zerodhaPayload: { tradingsymbol: occ, exchange: 'CBOE', transaction_type: 'BUY', quantity: 100, order_type: 'LIMIT', product: 'MIS', price: 5 }
  } as any;
  const q = {
    source: 'ALPACA_LIVE', instrumentToken: occ, lotSize: 100, timestampMs: NOW, lastPrice: 5,
    volume: 100, changePct: 1, oi: 500, isLtpAvailable: true, exchange: 'CBOE',
    depth: { buy: [{ price: 4.95, quantity: 200 }], sell: [{ price: 5.05, quantity: 200 }] }
  };
  const res = await executeServerLiveEntry(sig, { [occ]: q }, NOW);
  assert.equal(res.disposition, 'OPENED');
  assert.equal(fake.orders.size, 1, 'exactly one option order');
  const rec = [...fake.orders.values()][0];
  assert.equal(String(rec.qty), '1', 'Alpaca option qty must be CONTRACTS, not 100 shares');
  const meta = (await loadLivePositions()).find((m) => m.symbol.toUpperCase() === occ);
  assert.ok(meta, 'management metadata recorded');
  assert.equal(meta!.quantity, 1, 'management metadata uses broker-native contracts');
});

console.log('S3 executor LIVE entry assertions passed.');
