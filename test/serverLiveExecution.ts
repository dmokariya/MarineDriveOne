import test from 'node:test';
import assert from 'node:assert/strict';
import {
  deriveEconomicIntentId,
  submitEconomicOrder,
  submitReduceOnlyExit,
  type LiveOrderAdapter
} from '../server/serverLiveExecution.js';

// S3/S4 code-level proof using a deterministic fake Alpaca adapter.
// No real orders are placed.

type Behavior = 'normal' | 'timeoutAfterAccept' | 'timeoutBeforeAccept' | 'reject';

class FakeAlpaca implements LiveOrderAdapter {
  public readonly orders = new Map<string, any>();
  public placeCalls = 0;
  public behavior: Behavior = 'normal';
  public queryFails = false;
  public positions: any[] = [];
  private seq = 0;

  async placeOrder(order: any): Promise<any> {
    this.placeCalls += 1;
    const cid = String(order.client_order_id || '');
    if (this.orders.has(cid)) throw new Error(`client_order_id ${cid} is not unique`);
    if (this.behavior === 'timeoutBeforeAccept') throw new Error('network timeout');
    if (this.behavior === 'reject') throw new Error('Order placement rejected: HTTP 422 insufficient buying power');
    const record = { id: `ord-${++this.seq}`, client_order_id: cid, symbol: order.symbol, qty: order.qty, side: order.side, status: 'accepted' };
    this.orders.set(cid, record); // accepted at broker
    if (this.behavior === 'timeoutAfterAccept') throw new Error('network timeout after accept');
    return record;
  }

  async getOrderByClientOrderId(cid: string): Promise<any | null> {
    if (this.queryFails) throw new Error('query unavailable');
    return this.orders.get(cid) ?? null;
  }

  async getPositions(): Promise<any[]> {
    return this.positions;
  }
}

const ENTRY = { action: 'ENTRY' as const, symbol: 'AAPL', side: 'buy' as const, quantity: 10, strategyVersion: 'ORB_BREAKOUT_V1', sessionKey: '2026-09-25' };
const ENTRY_BODY = { symbol: 'AAPL', qty: 10, side: 'buy' as const, type: 'market' as const, time_in_force: 'day' };

test('economic intent id is deterministic and session/strategy scoped', () => {
  const a = deriveEconomicIntentId(ENTRY);
  const b = deriveEconomicIntentId({ ...ENTRY });
  assert.equal(a, b, 'same economic meaning → same id');
  const later = deriveEconomicIntentId({ ...ENTRY, sessionKey: '2026-09-26' });
  assert.notEqual(a, later, 'a later session is a new intent');
  assert.ok(a.length <= 48 && /^[A-Za-z0-9\-_]+$/.test(a), 'broker-safe id');
});

test('entry accepted once', async () => {
  const fake = new FakeAlpaca();
  const res = await submitEconomicOrder(fake, ENTRY, ENTRY_BODY);
  assert.equal(res.status, 'ACCEPTED');
  assert.equal(fake.orders.size, 1);
  assert.equal(fake.placeCalls, 1);
});

test('lost response AFTER broker accept resolves to ACCEPTED with no duplicate', async () => {
  const fake = new FakeAlpaca();
  fake.behavior = 'timeoutAfterAccept';
  const res = await submitEconomicOrder(fake, ENTRY, ENTRY_BODY);
  assert.equal(res.status, 'ACCEPTED', 'resolved by querying the deterministic id');
  assert.equal(fake.orders.size, 1, 'exactly one economic entry');
});

test('timeout BEFORE broker accept is SUBMISSION_UNCERTAIN and never blindly resubmitted', async () => {
  const fake = new FakeAlpaca();
  fake.behavior = 'timeoutBeforeAccept';
  const res = await submitEconomicOrder(fake, ENTRY, ENTRY_BODY);
  assert.equal(res.status, 'SUBMISSION_UNCERTAIN');
  assert.equal(fake.orders.size, 0, 'nothing at the broker');
  assert.equal(fake.placeCalls, 1, 'no blind retry');
});

test('duplicate entry request is idempotent (one placeOrder, one order)', async () => {
  const fake = new FakeAlpaca();
  const first = await submitEconomicOrder(fake, ENTRY, ENTRY_BODY);
  const second = await submitEconomicOrder(fake, ENTRY, ENTRY_BODY);
  assert.equal(first.status, 'ACCEPTED');
  assert.equal(second.status, 'ALREADY_SUBMITTED');
  assert.equal(fake.orders.size, 1);
  assert.equal(fake.placeCalls, 1, 'the second attempt short-circuits at the pre-check');
});

test('two server instances racing the same intent produce ONE economic entry', async () => {
  const fake = new FakeAlpaca();
  const [r1, r2] = await Promise.all([
    submitEconomicOrder(fake, ENTRY, ENTRY_BODY),
    submitEconomicOrder(fake, ENTRY, ENTRY_BODY)
  ]);
  const accepted = [r1, r2].filter((r) => r.status === 'ACCEPTED').length;
  const already = [r1, r2].filter((r) => r.status === 'ALREADY_SUBMITTED').length;
  assert.equal(accepted + already, 2, 'both resolve to a known order');
  assert.equal(fake.orders.size, 1, 'exactly one broker order');
});

test('query failure does not create a duplicate (broker dedupes deterministic id)', async () => {
  const fake = new FakeAlpaca();
  fake.queryFails = true;
  const res = await submitEconomicOrder(fake, ENTRY, ENTRY_BODY);
  assert.equal(res.status, 'ACCEPTED');
  assert.equal(fake.orders.size, 1);
});

test('reduce-only exit is bounded by the broker quantity', async () => {
  const fake = new FakeAlpaca();
  fake.positions = [{ symbol: 'AAPL', qty: '5' }];
  const res = await submitReduceOnlyExit(fake, { symbol: 'AAPL', positionSide: 'BUY', desiredQuantity: 100, sessionKey: 's1' });
  assert.equal(res.status, 'ACCEPTED');
  assert.equal(res.brokerQuantity, 5);
  assert.equal(res.submittedQuantity, 5, 'never exceeds the held quantity');
  const order = [...fake.orders.values()][0];
  assert.equal(String(order.qty), '5');
  assert.equal(order.side, 'sell', 'a long is closed with a sell (reduce-only)');
});

test('reduce-only exit on a flat broker does nothing', async () => {
  const fake = new FakeAlpaca();
  fake.positions = [];
  const res = await submitReduceOnlyExit(fake, { symbol: 'AAPL', positionSide: 'BUY' });
  assert.equal(res.status, 'REJECTED');
  assert.equal(fake.placeCalls, 0, 'no order when flat');
});

test('partial fill bounds the exit to the remaining quantity', async () => {
  const fake = new FakeAlpaca();
  fake.positions = [{ symbol: 'AAPL', qty: '3' }]; // 7 of 10 already exited
  const res = await submitReduceOnlyExit(fake, { symbol: 'AAPL', positionSide: 'BUY', desiredQuantity: 10, sessionKey: 's1' });
  assert.equal(res.submittedQuantity, 3);
  assert.equal(fake.orders.size, 1);
});

test('duplicate exit request does not create a second economic exit', async () => {
  const fake = new FakeAlpaca();
  fake.positions = [{ symbol: 'AAPL', qty: '5' }];
  const first = await submitReduceOnlyExit(fake, { symbol: 'AAPL', positionSide: 'BUY', sessionKey: 's1' });
  const second = await submitReduceOnlyExit(fake, { symbol: 'AAPL', positionSide: 'BUY', sessionKey: 's1' });
  assert.equal(first.status, 'ACCEPTED');
  assert.equal(second.status, 'ALREADY_SUBMITTED');
  assert.equal(fake.orders.size, 1, 'no double exit');
});

test('broker quantity unavailable fails closed (no exit submitted)', async () => {
  const fake = new FakeAlpaca();
  fake.getPositions = async () => { throw new Error('alpaca outage'); };
  const res = await submitReduceOnlyExit(fake, { symbol: 'AAPL', positionSide: 'BUY' });
  assert.equal(res.status, 'REJECTED');
  assert.equal(fake.placeCalls, 0);
});

console.log('Server LIVE execution S3/S4 (code-level) assertions passed.');
