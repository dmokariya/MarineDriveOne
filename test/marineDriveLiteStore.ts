import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// Keep LITE durable state out of the repository data directory.
if (!process.env.MARINEDRIVE_DATA_DIR) {
  process.env.MARINEDRIVE_DATA_DIR = mkdtempSync(path.join(tmpdir(), 'md-lite-store-'));
}

import {
  emptyLiteBookDoc,
  isLiteBookEnabled,
  liteMaxPositionsFromEnv,
  loadLiteBook,
  runLiteBookCycle,
  saveLiteBook
} from '../server/marineDriveLiteStore.js';
import { emptyDispositionFunnel } from '../src/utils/autoTraderDisposition.js';
import { LITE_MAX_POSITIONS } from '../src/utils/marineDriveLiteBook.js';

test('LITE book is opt-in (default OFF) and enabled only by MARINEDRIVE_LITE_BOOK=1', () => {
  assert.equal(isLiteBookEnabled({}), false, 'unset means OFF');
  assert.equal(isLiteBookEnabled({ MARINEDRIVE_LITE_BOOK: '1' }), true);
  assert.equal(isLiteBookEnabled({ MARINEDRIVE_LITE_BOOK: '0' }), false);
  assert.equal(isLiteBookEnabled({ MARINEDRIVE_LITE_BOOK: 'true' }), false);
});

test('empty LITE book is isolated and reports zero', async () => {
  const doc = await loadLiteBook();
  assert.equal(doc.state.positions.length, 0);
  assert.equal(doc.closed.length, 0);
  assert.equal(emptyLiteBookDoc().state.positions.length, 0);
});

test('a LITE cycle with no candidates is a no-op that persists cleanly', async () => {
  const summary = await runLiteBookCycle([], {}, Date.now());
  assert.equal(summary.opened, 0);
  assert.equal(summary.closed, 0);
  assert.equal(summary.openCount, 0);
  assert.equal(summary.liteCandidates, 0);
});

test('overlap buckets accumulate from the shared candidate set', async () => {
  await saveLiteBook(emptyLiteBookDoc());
  const candidates = [
    { strategyVersion: 'ORB_BREAKOUT_V1', symbol: 'AAA', direction: 'BUY' },
    { strategyVersion: 'MACD_SIGNAL_CROSS_V1', symbol: 'BBB', direction: 'BUY' }
  ] as any;
  await runLiteBookCycle(candidates, {}, Date.now(), ['ORB_BREAKOUT_V1|AAA|BUY']);
  const doc = await loadLiteBook();
  assert.ok(doc.buckets.fullOnly >= 1, 'AAA opened by FULL only');
  assert.ok(doc.buckets.bothRejected >= 1, 'BBB opened by neither');
});

test('LITE max positions is env-bounded to [1, cap]', () => {
  assert.equal(LITE_MAX_POSITIONS, 100, 'LITE capacity default raised to 100 for broad Shadow learning');
  assert.equal(liteMaxPositionsFromEnv({} as any), LITE_MAX_POSITIONS);
  assert.equal(liteMaxPositionsFromEnv({ MARINEDRIVE_LITE_MAX_POSITIONS: '2' } as any), 2);
  assert.equal(liteMaxPositionsFromEnv({ MARINEDRIVE_LITE_MAX_POSITIONS: '999' } as any), LITE_MAX_POSITIONS);
  assert.equal(liteMaxPositionsFromEnv({ MARINEDRIVE_LITE_MAX_POSITIONS: '0' } as any), LITE_MAX_POSITIONS);
});

test('LITE state round-trips through its own durable doc', async () => {
  await saveLiteBook({
    state: { positions: [{ id: 'POS_LITE_9' } as any], seq: 9 },
    closed: [{
      id: 'lite-1',
      book: 'LITE',
      decisionPolicy: 'LITE_V1',
      strategyVersion: 'ORB_BREAKOUT_V1',
      symbol: 'AAPL',
      direction: 'BUY',
      quantity: 1,
      entryPrice: 100,
      exitPrice: 101,
      grossPnlUSD: 1,
      netPnlUSD: 0.8,
      costsUSD: 0.2,
      rMultiple: 0.2,
      result: 'BREAKEVEN',
      openedAtMs: 1,
      closedAtMs: 2,
      exitReason: 'TARGET_HIT',
      quoteSource: 'ALPACA_LIVE',
      evidenceProof: {
        direction: 'BUY', openedAtMs: 1, instrumentToken: 1, exitInstrumentToken: 1, lotSizeAtEntry: 1,
        bidPriceAtEntry: 100, askPriceAtEntry: 100.1, executableDepthAtEntry: 10,
        bidPriceAtExit: 101, askPriceAtExit: 101.1, executableDepthAtExit: 10,
        entryQuoteTimestampMs: 1, exitQuoteTimestampMs: 2
      }
    }],
    rejections: [],
    buckets: { bothTraded: 0, fullOnly: 0, liteOnly: 0, bothRejected: 0 },
    disposition: { ...emptyDispositionFunnel(), scanned: 1, eligible: 1, selected: 1, attempted: 1, opened: 1 },
    updatedAtMs: 2
  });
  const loaded = await loadLiteBook();
  assert.equal(loaded.state.seq, 9);
  assert.equal(loaded.state.positions.length, 1);
  assert.equal(loaded.closed.length, 1);
  assert.equal(loaded.closed[0].decisionPolicy, 'LITE_V1');
});

test('expired LITE contracts are reaped outside the FULL entry/quota path', async () => {
  const now = Date.now();
  const base = emptyLiteBookDoc();
  const expired: any = { id: 'POS_LITE_EXP_A', symbol: 'SPY261002C00600000', tradingsymbol: 'SPY261002C00600000', status: 'OPEN', direction: 'BUY', quantity: 1, entryPrice: 1 };
  const live: any = { id: 'POS_LITE_LIVE_B', symbol: 'TEST', tradingsymbol: 'TEST', status: 'OPEN', direction: 'BUY', quantity: 1, entryPrice: 1 };
  await saveLiteBook({ ...base, state: { positions: [expired, live], seq: 2 }, updatedAtMs: now }, true);

  const { reapExpiredLiteBookPositions } = await import('../server/marineDriveLiteStore.js');
  const reaped = await reapExpiredLiteBookPositions(now);
  assert.equal(reaped, 1);
  const after = await loadLiteBook();
  assert.deepEqual(after.state.positions.map((p) => p.id), ['POS_LITE_LIVE_B']);
  assert.ok(after.rejections.some((r) => r.reason === 'EXPIRED_CONTRACT_REAPED'));
});
