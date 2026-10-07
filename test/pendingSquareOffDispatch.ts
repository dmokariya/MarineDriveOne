import test from 'node:test';
import assert from 'node:assert/strict';

import { dispatchPendingSquareOffs } from '../src/utils/pendingSquareOffDispatch.js';
import type { ActivePosition } from '../src/types.js';

// A US OCC option symbol contains neither "CE" nor "PE". The old entry-path
// implementation misdetected it as EQUITY and opened the underlying stock. The
// fixed implementation must route the close through the reduce-only EXIT path
// using the actual tracked position.

const OCC = 'SPY260918C00580000';
const entries = [
  {
    symbol: OCC, tradingsymbol: OCC, quantity: 1, side: 'buy', entryPrice: 5,
    stopLossPrice: 4, targetPrice: 6, positionId: 'p1', mode: 'LIVE',
    timestampMs: 1, reason: 'DISCONNECT'
  }
];

(globalThis as any).fetch = async (url: string, init?: any) => {
  const u = String(url);
  if (u.includes('/api/pending-squareoff') && (!init?.method || init.method === 'GET')) {
    return { ok: true, json: async () => ({ entries }) } as any;
  }
  if (u.includes('/api/pending-squareoff') && init?.method === 'DELETE') {
    return { ok: true } as any;
  }
  return { ok: false, json: async () => ({}) } as any;
};

function occPosition(): ActivePosition {
  return {
    id: 'p1',
    symbol: OCC,
    tradingsymbol: OCC,
    direction: 'BUY',
    quantity: 1,
    mode: 'LIVE',
    status: 'OPEN',
    entryPrice: 5,
    currentPrice: 5,
    stopLossPrice: 4,
    targetPrice: 6,
    exchange: 'CBOE',
    lotSizeAtEntry: 100
  } as unknown as ActivePosition;
}

const logs: string[] = [];
const log = (_type: string, message: string) => logs.push(message);
const toast = () => {};

test('pending square-off routes through the reduce-only EXIT path with the OCC position', async () => {
  const calls: Array<{ symbol: string; reason: string }> = [];
  const exitFn = async (pos: ActivePosition, reason?: string) => {
    calls.push({ symbol: pos.symbol, reason: reason || '' });
  };
  const result = await dispatchPendingSquareOffs(exitFn, [occPosition()], log, toast);
  assert.equal(result.dispatched, 1);
  assert.equal(result.failed, 0);
  assert.deepEqual(calls, [{ symbol: OCC, reason: 'PENDING_SQUAREOFF_DISCONNECT' }]);
});

test('pending square-off with no tracked open position is skipped, never opened as an entry', async () => {
  const calls: string[] = [];
  const exitFn = async (pos: ActivePosition) => { calls.push(pos.symbol); };
  const result = await dispatchPendingSquareOffs(exitFn, [], log, toast);
  assert.equal(result.dispatched, 0);
  assert.equal(calls.length, 0, 'no exit attempted without a tracked position');
  assert.ok(logs.some((m) => m.includes('SKIPPED')), 'skip is logged');
});

console.log('Pending square-off dispatch assertions passed.');
