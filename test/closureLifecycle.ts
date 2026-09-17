// test/closureLifecycle.ts
// GGMD closure lifecycle + order-history merge: exactly-once closure and additive,
// non-destructive order-history reconciliation.

import assert from 'node:assert/strict';
import { findExistingClosureRecord, mergeBrokerSnapshotIntoTracked } from '../src/utils/closureLifecycle.js';
import { mergeLiveOrders, mergeServerOrders, serverOrderToTradeOrder, type ServerOrderRecord } from '../src/utils/orderHistoryMerge.js';
import type { QuantTradeRecord } from '../src/utils/quantMemory.js';
import type { ActivePosition, TradeOrder } from '../src/types.js';

function record(id: string, symbol: string, entryOrderId: string, quantity: number, closedAtMs: number): QuantTradeRecord {
  return {
    id, symbol, entryOrderId, quantity,
    strategyVersion: 'V1', entryPrice: 100, exitPrice: 105, grossPnL: 50, transactionCosts: 0,
    slippageIncurred: 0, realizedPnL: 50, realizedPnLPct: 5, result: 'WIN',
    exitReason: 'TARGET_HIT', openedAtTime: '', closedAtTime: '', closedAtMs,
    holdingTimeMins: 1, winProbabilityPctAtEntry: 60, lessonLearned: '', verificationStatus: 'UNVERIFIED',
    category: 'EQUITY_INTRADAY', direction: 'BUY', netPnLInR: 0
  } as QuantTradeRecord;
}

const pos = (symbol: string, orderId: string, quantity: number): ActivePosition => ({
  id: `POS-${symbol}`, orderId, symbol, tradingsymbol: symbol, quantity,
  direction: 'BUY', entryPrice: 100, currentPrice: 105, unrealizedPnL: 5, unrealizedPnLPct: 5,
  timestamp: '', status: 'OPEN', mode: 'SHADOW'
} as ActivePosition);

// ---- findExistingClosureRecord: exactly-once ----

const journal = [
  record('R1', 'AAPL', 'SHD_1', 10, 1000),
  record('R2', 'MSFT', 'SHD_2', 5, 2000)
];

// 1. Matches the same logical position (entryOrderId + symbol + full quantity).
const found = findExistingClosureRecord(journal, pos('AAPL', 'SHD_1', 10), { fullQuantity: 10 });
assert.equal(found?.id, 'R1', 'reuses the existing closure for the same logical position');

// 2. No match when the entry-order id differs.
assert.equal(findExistingClosureRecord(journal, pos('AAPL', 'SHD_X', 10), { fullQuantity: 10 }), null);

// 3. Partial-exit correctness: an existing record that closed LESS than the full
//    quantity is NOT the final closure.
const partialJournal = [record('R3', 'AAPL', 'SHD_1', 3, 1000)];
assert.equal(findExistingClosureRecord(partialJournal, pos('AAPL', 'SHD_1', 10), { fullQuantity: 10 }), null, 'partial exit is not mistaken for full closure');
assert.equal(findExistingClosureRecord(partialJournal, pos('AAPL', 'SHD_1', 3), { fullQuantity: 3 })?.id, 'R3', 'exact full quantity matches');

// 4. Broker-exit-id anchor works even with a different entry order id.
const exitAnchored = [record('R4', 'AAPL', 'OTHER', 10, 1000)] as any[];
exitAnchored[0].brokerExitId = 'EXIT-9';
const posWithExit = { ...pos('AAPL', 'SHD_1', 10), brokerExitId: 'EXIT-9' };
assert.equal(findExistingClosureRecord(exitAnchored as QuantTradeRecord[], posWithExit, { fullQuantity: 10 })?.id, 'R4', 'broker exit id is a valid anchor');

// ---- mergeBrokerSnapshotIntoTracked: lineage preserved ----

const tracked = pos('AAPL', 'SHD_ORIGINAL', 10);
(tracked as any).signalId = 'SIG-1';
(tracked as any).entryTimeContext = { predictionVersion: 'v1' };
const merged = mergeBrokerSnapshotIntoTracked(tracked, {
  quantity: 4, currentPrice: 120, unrealizedPnL: 200, unrealizedPnLPct: 20, direction: 'BUY', timestamp: 'now'
});
assert.equal(merged.orderId, 'SHD_ORIGINAL', 'broker snapshot does not replace the entry-order lineage');
assert.equal((merged as any).signalId, 'SIG-1', 'research lineage preserved');
assert.equal(merged.quantity, 4, 'broker quantity is authoritative');
assert.equal(merged.currentPrice, 120, 'broker price is authoritative');

// ---- orderHistoryMerge: additive, local-wins, EXITED never downgraded ----

const local: TradeOrder[] = [
  { id: 'SHADOW-1', symbol: 'AAPL', side: 'BUY', type: 'MARKET', price: 100, quantity: 5, status: 'EXITED', timestamp: '', latencyMs: 0, origin: 'AUTO', strategyVersion: 'V1', verificationStatus: 'VERIFIED_SHADOW', mode: 'SHADOW', realizedPnL: 40, exitReason: 'TARGET_HIT', closedAtMs: 1111 } as TradeOrder,
  { id: 'LIVE-1', symbol: 'MSFT', side: 'BUY', type: 'MARKET', price: 200, quantity: 2, status: 'FILLED', timestamp: '', latencyMs: 0, origin: 'MANUAL', strategyVersion: 'V1', verificationStatus: 'UNVERIFIED', mode: 'LIVE' } as TradeOrder
];
const live: TradeOrder[] = [
  { id: 'LIVE-1', symbol: 'MSFT', side: 'BUY', type: 'MARKET', price: 200, quantity: 2, status: 'FILLED', timestamp: '', latencyMs: 0, origin: 'MANUAL', strategyVersion: 'V1', verificationStatus: 'UNVERIFIED', mode: 'LIVE' } as TradeOrder,
  { id: 'LIVE-2', symbol: 'NVDA', side: 'BUY', type: 'MARKET', price: 130, quantity: 1, status: 'FILLED', timestamp: '', latencyMs: 0, origin: 'MANUAL', strategyVersion: 'V1', verificationStatus: 'UNVERIFIED', mode: 'LIVE' } as TradeOrder
];

const mergedOrders = mergeLiveOrders(local, live);
assert.equal(mergedOrders.length, 3, 'union keeps all orders (local SHADOW-1 never dropped)');
const shadowOrder = mergedOrders.find((o) => o.id === 'SHADOW-1');
assert.equal(shadowOrder?.status, 'EXITED', 'a locally-finalized EXITED order is preserved');
const live1 = mergedOrders.find((o) => o.id === 'LIVE-1');
assert.equal(live1?.status, 'FILLED', 'existing live order kept');

// A broker copy downgrading EXITED -> FILLED must not win.
const downgrade: TradeOrder[] = [{ id: 'SHADOW-1', symbol: 'AAPL', side: 'BUY', type: 'MARKET', price: 100, quantity: 5, status: 'FILLED', timestamp: '', latencyMs: 0, origin: 'AUTO', strategyVersion: 'V1', verificationStatus: 'VERIFIED_SHADOW', mode: 'SHADOW' } as TradeOrder];
const kept = mergeLiveOrders(local, downgrade).find((o) => o.id === 'SHADOW-1');
assert.equal(kept?.status, 'EXITED', 'broker copy cannot downgrade an EXITED order back to FILLED');

// serverOrderToTradeOrder + mergeServerOrders
const serverRecord: ServerOrderRecord = { id: 'SRV-1', symbol: 'TSLA', direction: 'BUY', orderType: 'LIMIT', entryPrice: 250, quantity: 3, status: 'EXITED', realizedPnL: 30, exitReason: 'MANUAL_SQUAREOFF', createdAtMs: 5000, zerodhaOrderId: 'BROKER-1' };
const converted = serverOrderToTradeOrder(serverRecord);
assert.equal(converted?.id, 'SRV-1');
assert.equal(converted?.status, 'EXITED');
assert.equal((converted as any).brokerOrderId, 'BROKER-1');
assert.equal(mergeServerOrders(local, [serverRecord]).length, 3, 'server orders merge additively');

console.log('closureLifecycle + orderHistoryMerge: all assertions passed');
