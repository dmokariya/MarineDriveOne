import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// S3: the durable server-side entry-intent ledger. This is what makes
// "at most one intended economic LIVE entry" hold across duplicate candidates,
// duplicate deliveries, sizing drift, restarts and a second server instance.

process.env.MARINEDRIVE_DURABLE_STORE = 'file';
const dir = mkdtempSync(path.join(tmpdir(), 'md-s3-intents-'));
process.env.MARINEDRIVE_DATA_DIR = dir;
process.env.GOLDENGATE_DATA_DIR = dir;

const {
  buildLiveEntryIntentKey,
  claimLiveEntryIntent,
  updateLiveEntryIntent,
  releaseLiveEntryIntent,
  getLiveEntryIntents,
  hasClaimedLiveEntryIntent,
  clearLiveEntryIntentsForTests,
  resetLiveEntryIntentCacheForTests,
  MAX_LIVE_ENTRY_INTENTS
} = await import('../server/liveEntryIntentStore.js');

const base = {
  clientOrderId: 'md-0123456789abcdef',
  symbol: 'AAPL',
  direction: 'BUY' as const,
  quantity: 10,
  strategyVersion: 'ORB_BREAKOUT_V1',
  sessionKey: '2026-09-25'
};

test('the intent key is stable and deliberately excludes the order quantity', () => {
  const a = buildLiveEntryIntentKey({ symbol: 'aapl', direction: 'buy', strategyVersion: 'orb_breakout_v1', sessionKey: '2026-09-25' });
  const b = buildLiveEntryIntentKey({ symbol: ' AAPL ', direction: 'BUY', strategyVersion: 'ORB_BREAKOUT_V1', sessionKey: '2026-09-25' });
  assert.equal(a, b, 'case/whitespace insensitive');
  assert.equal(a, 'LIVE|AAPL|BUY|ORB_BREAKOUT_V1|2026-09-25');
  const nextSession = buildLiveEntryIntentKey({ symbol: 'AAPL', direction: 'BUY', strategyVersion: 'ORB_BREAKOUT_V1', sessionKey: '2026-09-26' });
  assert.notEqual(a, nextSession, 'a later session is a NEW economic intent');
});

test('the first claim wins; every later claim for the same intent is refused', async () => {
  await clearLiveEntryIntentsForTests();
  const key = buildLiveEntryIntentKey(base);
  const first = await claimLiveEntryIntent({ ...base, key });
  assert.equal(first.claimed, true);

  const second = await claimLiveEntryIntent({ ...base, key, quantity: 7, clientOrderId: 'md-differentquantity' });
  assert.equal(second.claimed, false, 'a resized retry is still the SAME economic intent');
  assert.match(second.reason, /DUPLICATE_ENTRY_INTENT/);
  assert.equal((await getLiveEntryIntents()).length, 1);
});

test('concurrent claims inside one process produce exactly one winner', async () => {
  await clearLiveEntryIntentsForTests();
  const key = buildLiveEntryIntentKey(base);
  const results = await Promise.all(
    Array.from({ length: 5 }, () => claimLiveEntryIntent({ ...base, key }))
  );
  assert.equal(results.filter((r) => r.claimed).length, 1, 'exactly one claim wins');
  assert.equal((await getLiveEntryIntents()).length, 1);
});

test('a different session is a legitimate new intent', async () => {
  await clearLiveEntryIntentsForTests();
  const d1 = buildLiveEntryIntentKey(base);
  const d2 = buildLiveEntryIntentKey({ ...base, sessionKey: '2026-09-26' });
  assert.equal((await claimLiveEntryIntent({ ...base, key: d1 })).claimed, true);
  assert.equal((await claimLiveEntryIntent({ ...base, key: d2 })).claimed, true);
});

test('an UNCERTAIN outcome keeps the claim (a blind release would allow a second real order)', async () => {
  await clearLiveEntryIntentsForTests();
  const key = buildLiveEntryIntentKey(base);
  await claimLiveEntryIntent({ ...base, key });
  await updateLiveEntryIntent(key, { status: 'UNCERTAIN', note: 'response lost' });
  assert.equal(await hasClaimedLiveEntryIntent(key), true);
  assert.equal((await releaseLiveEntryIntent(key)), false, 'only a REJECTED claim may be released');
  assert.equal((await claimLiveEntryIntent({ ...base, key })).claimed, false);
});

test('a definitive REJECTION may be released so the setup can be reconsidered', async () => {
  await clearLiveEntryIntentsForTests();
  const key = buildLiveEntryIntentKey(base);
  await claimLiveEntryIntent({ ...base, key });
  await updateLiveEntryIntent(key, { status: 'REJECTED', note: '422 insufficient buying power' });
  assert.equal(await releaseLiveEntryIntent(key), true);
  assert.equal(await hasClaimedLiveEntryIntent(key), false);
  assert.equal((await claimLiveEntryIntent({ ...base, key })).claimed, true, 're-claimable after a real rejection');
});

test('a server restart still remembers the claim (the ledger is durable, not in-memory)', async () => {
  await clearLiveEntryIntentsForTests();
  const key = buildLiveEntryIntentKey(base);
  await claimLiveEntryIntent({ ...base, key });
  await updateLiveEntryIntent(key, { status: 'ACCEPTED', providerOrderId: 'ord-1' });
  // Simulate a process restart: drop every in-process cache and re-read.
  resetLiveEntryIntentCacheForTests();
  assert.equal(await hasClaimedLiveEntryIntent(key), true, 'a restart cannot re-enter the same economic intent');
  assert.equal((await claimLiveEntryIntent({ ...base, key })).claimed, false);
  const records = await getLiveEntryIntents();
  assert.equal(records[0].status, 'ACCEPTED');
  assert.equal(records[0].providerOrderId, 'ord-1');
});

test('the ledger is bounded', async () => {
  await clearLiveEntryIntentsForTests();
  for (let i = 0; i < MAX_LIVE_ENTRY_INTENTS + 25; i += 1) {
    const key = buildLiveEntryIntentKey({ ...base, symbol: `SYM${i}`, sessionKey: '2026-09-25' });
    await claimLiveEntryIntent({ ...base, key, symbol: `SYM${i}`, nowMs: 1_000 + i });
  }
  const records = await getLiveEntryIntents();
  assert.ok(records.length <= MAX_LIVE_ENTRY_INTENTS, `bounded at ${MAX_LIVE_ENTRY_INTENTS}, got ${records.length}`);
  await clearLiveEntryIntentsForTests();
});

console.log('S3 live entry intent store assertions passed.');
