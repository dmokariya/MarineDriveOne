import test from 'node:test';
import assert from 'node:assert/strict';
import { submitReduceOnlyExit, submitEconomicOrder } from '../server/serverLiveExecution.js';
import { FakeAlpaca } from './support/fakeAlpaca.js';

class DelayedFillBroker extends FakeAlpaca {
  async placeOrder(order: any) {
    const record = await super.placeOrder({ ...order, type: 'limit' });
    record.type = order.type;
    return record;
  }
}
const input = { symbol: 'AAPL', positionSide: 'BUY' as const, desiredQuantity: 10, sessionKey: 'position-1' };

test('cancelled exit obtains one deterministic replacement, bounded by fresh remaining exposure', async () => {
  const fake = new DelayedFillBroker({ positions: { AAPL: 10 } });
  const first = await submitReduceOnlyExit(fake, input);
  await fake.cancelOrder(first.orderId!);
  fake.positions.AAPL = 6;
  const [a, b] = await Promise.all([submitReduceOnlyExit(fake, input), submitReduceOnlyExit(fake, input)]);
  assert.notEqual(a.clientOrderId, first.clientOrderId);
  assert.equal(a.clientOrderId, b.clientOrderId);
  assert.equal(fake.orders.size, 2, 'one original and one replacement across callers');
  assert.equal(a.submittedQuantity, 6);
});

test('partial fills retain the working order identity despite quantity changes', async () => {
  const fake = new DelayedFillBroker({ positions: { AAPL: 10 } });
  const first = await submitReduceOnlyExit(fake, input);
  fake.positions.AAPL = 4;
  first.order.status = 'partially_filled';
  const next = await submitReduceOnlyExit(fake, { ...input, desiredQuantity: 4 });
  assert.equal(next.clientOrderId, first.clientOrderId);
  assert.equal(next.status, 'ALREADY_SUBMITTED');
  assert.equal(fake.placeCalls, 1);
});

test('unknown order status or broker quantity cannot trigger a replacement', async () => {
  const fake = new DelayedFillBroker({ positions: { AAPL: 10 } });
  const first = await submitReduceOnlyExit(fake, input);
  await fake.cancelOrder(first.orderId!);
  fake.getOrderByClientOrderId = async () => { throw new Error('lookup offline'); };
  assert.equal((await submitReduceOnlyExit(fake, input)).status, 'SUBMISSION_UNCERTAIN');
  assert.equal(fake.placeCalls, 1);
  fake.getPositions = async () => { throw new Error('positions offline'); };
  assert.equal((await submitReduceOnlyExit(fake, input)).status, 'REJECTED');
  assert.equal(fake.placeCalls, 1);
});

test('terminal replacement attempts are bounded across repeated cycles', async () => {
  const fake = new DelayedFillBroker({ positions: { AAPL: 10 } });
  for (let i = 0; i < 4; i++) {
    const next = await submitReduceOnlyExit(fake, input);
    assert.equal(next.status, 'ACCEPTED');
    await fake.cancelOrder(next.orderId!);
  }
  const blocked = await submitReduceOnlyExit(fake, input);
  assert.equal(blocked.status, 'REJECTED');
  assert.match(blocked.reason || '', /replacement limit/);
  assert.equal(fake.placeCalls, 4);
});

test('terminal rejection is never reported as an accepted economic action', async () => {
  const fake = new DelayedFillBroker();
  fake.placeOrder = async () => ({ id: 'rejected-order', status: 'rejected' } as any);
  const result = await submitEconomicOrder(fake, { action: 'ENTRY', symbol: 'AAPL', side: 'buy', quantity: 1 },
    { symbol: 'AAPL', side: 'buy', qty: 1, type: 'market' });
  assert.equal(result.status, 'REJECTED');
});

test('stale metadata/hints cannot override signed broker exposure or its size', async () => {
  const fake = new DelayedFillBroker({ positions: { AAPL: -3 } });
  const result = await submitReduceOnlyExit(fake, { ...input, knownBrokerQuantity: 100 });
  assert.equal(result.submittedQuantity, 3);
  assert.equal(result.order.side, 'buy');
});
