import test from 'node:test';
import assert from 'node:assert/strict';
import { reconcileBrowserWithServerAuthority, type ServerLiveAuthorityView } from '../src/utils/liveAuthorityReconciliation.js';
import type { ActivePosition } from '../src/types.js';

// S2/Part 9: the server canonical LIVE book wins; the browser cannot become truth.

function live(symbol: string, id = `pos-${symbol}`): ActivePosition {
  return { id, symbol, tradingsymbol: symbol, mode: 'LIVE', direction: 'BUY', quantity: 1, status: 'OPEN' } as unknown as ActivePosition;
}
function shadow(symbol: string): ActivePosition {
  return { id: `shd-${symbol}`, symbol, tradingsymbol: symbol, mode: 'SHADOW', direction: 'BUY', quantity: 1, status: 'OPEN' } as unknown as ActivePosition;
}

const serverBook = (positions: ServerLiveAuthorityView['positions'], closed: ServerLiveAuthorityView['closedByReconciliation'] = []): ServerLiveAuthorityView => ({ positions, closedByReconciliation: closed });

test('server unreachable → browser display is unchanged and not marked authoritative', () => {
  const local = [live('AAPL')];
  const res = reconcileBrowserWithServerAuthority(local, null);
  assert.equal(res.applied, false);
  assert.deepEqual(res.positions, local);
});

test('browser cannot resurrect or keep a LIVE position the server does not report open', () => {
  const local = [live('AAPL')];
  const res = reconcileBrowserWithServerAuthority(local, serverBook([]));
  assert.equal(res.applied, true);
  assert.equal(res.positions.length, 0, 'server truth wins');
  assert.deepEqual(res.removedIds, ['pos-AAPL']);
});

test('a server-closed LIVE position is removed from the browser', () => {
  const local = [live('TSLA')];
  const res = reconcileBrowserWithServerAuthority(local, serverBook([], [{ id: 'pos-TSLA', symbol: 'TSLA' }]));
  assert.equal(res.positions.length, 0);
});

test('a server-open LIVE position missing locally is added (no valid position disappears)', () => {
  const local: ActivePosition[] = [];
  const res = reconcileBrowserWithServerAuthority(local, serverBook([{ id: 'pos-MSFT', symbol: 'MSFT', direction: 'BUY', quantity: 2, entryPrice: 100, currentPrice: 101 }]));
  assert.equal(res.positions.length, 1);
  assert.equal(res.positions[0].symbol, 'MSFT');
  assert.deepEqual(res.addedSymbols, ['MSFT']);
});

test('server-open LIVE position already local is preserved once', () => {
  const local = [live('AAPL')];
  const res = reconcileBrowserWithServerAuthority(local, serverBook([{ id: 'pos-AAPL', symbol: 'AAPL', quantity: 1 }]));
  assert.equal(res.positions.filter((p) => p.symbol === 'AAPL').length, 1, 'no duplicate');
  assert.equal(res.removedIds.length, 0);
});

test('local SHADOW positions are never touched by LIVE server authority', () => {
  const local = [shadow('AAPL'), live('TSLA')];
  const res = reconcileBrowserWithServerAuthority(local, serverBook([]));
  assert.ok(res.positions.some((p) => p.mode === 'SHADOW' && p.symbol === 'AAPL'), 'SHADOW preserved');
  assert.ok(!res.positions.some((p) => p.mode === 'LIVE'), 'non-canonical LIVE removed');
});

console.log('Live authority reconciliation (S2/Part 9) assertions passed.');
