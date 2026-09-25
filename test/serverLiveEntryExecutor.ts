import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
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

type Behavior = 'normal' | 'timeoutAfterAccept' | 'timeoutBeforeAccept' | 'reject';
class FakeAlpaca {
  public readonly orders = new Map<string, any>();
  public placeCalls = 0;
  public behavior: Behavior = 'normal';
  public isPaper = false;
  public positions: any[] = [];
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
  async getPositions() { return this.positions; }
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

function install(fake: FakeAlpaca) {
  resetServerExecutorForTests();
  setServerAlpacaAdapterForTests(() => fake as any);
}

test('normal: candidate → one Alpaca order with deterministic client id', async () => {
  const fake = new FakeAlpaca();
  install(fake);
  const res = await executeServerLiveEntry(signal(), { AAPL: quote() }, NOW);
  assert.equal(res.disposition, 'OPENED');
  assert.equal(fake.orders.size, 1, 'exactly one economic entry');
  const cid = [...fake.orders.keys()][0];
  assert.ok(/^md-[0-9a-f]{16}$/.test(cid), `deterministic client_order_id, got ${cid}`);
});

test('duplicate candidate → one economic order (deterministic id dedupe)', async () => {
  const fake = new FakeAlpaca();
  install(fake);
  await executeServerLiveEntry(signal(), { AAPL: quote() }, NOW);
  await executeServerLiveEntry(signal(), { AAPL: quote() }, NOW);
  assert.equal(fake.orders.size, 1);
  assert.equal(fake.placeCalls, 1, 'second attempt short-circuits at the pre-query');
});

test('two instances racing the same candidate → one economic order', async () => {
  const fake = new FakeAlpaca();
  install(fake);
  await Promise.all([
    executeServerLiveEntry(signal(), { AAPL: quote() }, NOW),
    executeServerLiveEntry(signal(), { AAPL: quote() }, NOW)
  ]);
  assert.equal(fake.orders.size, 1);
});

test('Alpaca accepted but response lost → resolved via deterministic id, no duplicate', async () => {
  const fake = new FakeAlpaca();
  fake.behavior = 'timeoutAfterAccept';
  install(fake);
  const res = await executeServerLiveEntry(signal(), { AAPL: quote() }, NOW);
  assert.equal(res.disposition, 'OPENED', 'broker acceptance discovered by query');
  assert.equal(fake.orders.size, 1, 'no duplicate order');
});

test('timeout before acceptance → SUBMISSION_UNCERTAIN, no order, no blind retry', async () => {
  const fake = new FakeAlpaca();
  fake.behavior = 'timeoutBeforeAccept';
  install(fake);
  const res = await executeServerLiveEntry(signal(), { AAPL: quote() }, NOW);
  assert.notEqual(res.disposition, 'OPENED');
  assert.match(res.reason, /SUBMISSION_UNCERTAIN/);
  assert.equal(fake.orders.size, 0);
  assert.equal(fake.placeCalls, 1, 'no blind resubmit');
});

test('rejected order → no position, no order', async () => {
  const fake = new FakeAlpaca();
  fake.behavior = 'reject';
  install(fake);
  const res = await executeServerLiveEntry(signal(), { AAPL: quote() }, NOW);
  assert.notEqual(res.disposition, 'OPENED');
  assert.equal(fake.orders.size, 0);
});

test('PAPER host → no LIVE order', async () => {
  const fake = new FakeAlpaca();
  fake.isPaper = true;
  install(fake);
  const res = await executeServerLiveEntry(signal(), { AAPL: quote() }, NOW);
  assert.notEqual(res.disposition, 'OPENED');
  assert.equal(fake.placeCalls, 0);
});

test('untrusted quote → no order', async () => {
  const fake = new FakeAlpaca();
  install(fake);
  const res = await executeServerLiveEntry(signal(), { AAPL: quote('INDICATIVE') }, NOW);
  assert.notEqual(res.disposition, 'OPENED');
  assert.equal(fake.placeCalls, 0);
});

console.log('S3 executor LIVE entry assertions passed.');
