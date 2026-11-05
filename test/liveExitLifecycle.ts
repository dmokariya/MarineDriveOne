import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { FakeAlpaca } from './support/fakeAlpaca.js';

const dir = mkdtempSync(path.join(tmpdir(), 'md-exit-lifecycle-'));
process.env.MARINEDRIVE_DATA_DIR = dir;
process.env.GOLDENGATE_DATA_DIR = dir;
process.env.MARINEDRIVE_DURABLE_STORE = 'file';
process.env.ALPACA_SERVER_LIVE_EXITS = 'true';
for (const key of ['TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID', 'RESEND_API_KEY', 'ALERT_EMAIL_WEBHOOK_URL', 'ALERT_EMAIL_TO']) delete process.env[key];
const { resetAlpacaServerAdapter } = await import('../server/adapters/alpacaAdapter.js');
const { runLiveExitMonitorCycle } = await import('../server/liveExitMonitor.js');
const { runEmergencyFlatten } = await import('../server/liveEmergencyFlatten.js');
const { saveLivePositions, loadLivePositions, upsertLivePositionMeta } = await import('../server/livePositionStore.js');

// Unlike the normal test fake, acceptance does not imply a market fill.
class DelayedFillBroker extends FakeAlpaca {
  async placeOrder(order: any) {
    const record = await super.placeOrder({ ...order, type: order.order_class ? order.type : 'limit' });
    record.type = order.type;
    return record;
  }
}
let sequence = 0;
async function fixture(server = false) {
  const symbol = `SPY270115C${String(500000 + ++sequence * 1000).padStart(8, '0')}`;
  const fake = new DelayedFillBroker({ positions: { [symbol]: 10 }, lastPrice: 94 });
  resetAlpacaServerAdapter(fake as any);
  const meta = { symbol, direction: 'BUY' as const, quantity: 10, stopLossPrice: 95, targetPrice: 110,
    orderId: null, openedAtMs: Date.now(), origin: server ? 'SERVER' as const : 'BROWSER' as const,
    ownership: 'MD' as const };
  if (server) await upsertLivePositionMeta(meta);
  else await saveLivePositions([meta]);
  return { fake, symbol, held: async () => (await loadLivePositions()).some((p) => p.symbol === symbol) };
}

test('accepted/unfilled browser exit remains monitored; a working order prevents a duplicate', async () => {
  const { fake, symbol, held } = await fixture();
  const result = await runLiveExitMonitorCycle();
  assert.equal(result.placed, 1);
  assert.equal(fake.positions[symbol], 10);
  assert.equal(await held(), true);
  await runLiveExitMonitorCycle(Date.now() + 120_000);
  assert.equal(fake.placeCalls, 1);
  fake.positions[symbol] = 6;
  [...fake.orders.values()][0].status = 'partially_filled';
  await runLiveExitMonitorCycle(Date.now() + 240_000);
  assert.equal(await held(), true, 'partial exposure retains management');
  assert.equal(fake.placeCalls, 1);
});

test('confirmed broker flatness removes SERVER metadata even when the quote is unavailable', async () => {
  const { fake, symbol, held } = await fixture(true);
  fake.positions = {};
  fake.getOptionSnapshots = async () => ({});
  await runLiveExitMonitorCycle();
  assert.equal(await held(), false);
  assert.equal(fake.placeCalls, 0);
});

test('failed position read retains metadata and cannot masquerade as flat', async () => {
  const { fake, held } = await fixture();
  fake.getPositions = async () => { throw new Error('broker offline'); };
  const result = await runLiveExitMonitorCycle();
  assert.equal(await held(), true);
  assert.equal(fake.placeCalls, 0);
  assert.match(result.errors?.join(' ') || '', /closure unknown/);
});

test('failed open-order read cannot masquerade as no working exit', async () => {
  const { fake, held } = await fixture();
  fake.getOrders = async () => { throw new Error('orders offline'); };
  const result = await runLiveExitMonitorCycle();
  assert.equal(await held(), true);
  assert.equal(fake.placeCalls, 0);
  assert.match(result.errors?.join(' ') || '', /orders offline/);
});

test('emergency acceptance retains management until a later confirmed flat snapshot', async () => {
  const { fake, symbol, held } = await fixture();
  const result = await runEmergencyFlatten({ symbols: [symbol] });
  assert.equal(result.submitted, 1);
  assert.equal(fake.positions[symbol], 10);
  assert.equal(await held(), true);
  delete fake.positions[symbol];
  await runLiveExitMonitorCycle();
  assert.equal(await held(), false);
});
