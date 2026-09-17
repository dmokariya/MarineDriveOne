// src/utils/orderHistoryMerge.ts
// Non-destructive order-history reconciliation.
//
// Order history is written to the server (`/api/data-files/log-order`,
// `/update-order-status` → data/orders_shadow.json / orders_live.json) but was
// never read back, and the broker reconcile REPLACED the client list with the
// broker's current order book. A crash/relogin could therefore drop locally-known
// orders (e.g. SHADOW orders) before the list was hydrated, and the reduced list
// was persisted — permanently erasing them from the client.
//
// These helpers make reconciliation ADDITIVE: an order is never dropped, and a
// locally-finalized order is never downgraded by an older server/broker copy.
// Ported from GoldenGate (US/Alpaca-adapted; server `zerodhaOrderId` field kept).

import type { TradeOrder } from '../types.js';

/**
 * A TradeOrder plus the exit metadata the app sets on order objects at square-off
 * (not declared on the base type, which is why it is modelled here explicitly).
 */
export type OrderHistoryEntry = TradeOrder & {
  exitReason?: string;
  realizedPnL?: number;
  realizedPnLPct?: number;
  closedAtMs?: number;
  holdingTimeMins?: number;
};

/** Shape of a server-stored order record (server/dataFileLogger StoredOrderRecord). */
export interface ServerOrderRecord {
  id: string;
  tradingMode?: 'SHADOW' | 'LIVE';
  symbol?: string;
  tradingsymbol?: string;
  direction?: 'BUY' | 'SELL';
  orderType?: string;
  entryPrice?: number;
  exitPrice?: number;
  quantity?: number;
  lotSize?: number;
  status?: string;
  realizedPnL?: number;
  realizedPnLPct?: number;
  timestamp?: string;
  createdAtMs?: number;
  closedAtMs?: number;
  holdingTimeMins?: number;
  exitReason?: string;
  zerodhaOrderId?: string;
  latencyMs?: number;
  sourceSignalId?: string;
}

function normalizeStatus(status: unknown): TradeOrder['status'] {
  const s = String(status || '').toUpperCase();
  if (s === 'EXITED' || s === 'CLOSED') return 'EXITED';
  if (s === 'FILLED' || s === 'COMPLETE') return 'FILLED';
  if (s === 'REJECTED') return 'REJECTED';
  if (s === 'CANCELLED') return 'CANCELLED';
  if (s === 'EXPIRED') return 'EXPIRED';
  return 'PENDING';
}

function normalizeType(type: unknown): TradeOrder['type'] {
  const t = String(type || '').toUpperCase();
  if (t === 'SL' || t === 'SL-M' || t === 'SL_MARKET') return 'SL_MARKET';
  if (t === 'LIMIT') return 'LIMIT';
  return 'MARKET';
}

/** Convert a server-stored order record into a TradeOrder. Returns null if unusable. */
export function serverOrderToTradeOrder(record: ServerOrderRecord): TradeOrder | null {
  if (!record || !record.id || !record.symbol) return null;
  const order = {
    id: String(record.id),
    symbol: String(record.symbol),
    tradingsymbol: record.tradingsymbol || record.symbol,
    side: record.direction === 'SELL' ? 'SELL' : 'BUY',
    type: normalizeType(record.orderType),
    price: Number(record.entryPrice ?? 0),
    quantity: Number(record.quantity ?? 0),
    lotSizeAtEntry: record.lotSize,
    status: normalizeStatus(record.status),
    timestamp: record.timestamp || (record.createdAtMs ? new Date(record.createdAtMs).toLocaleTimeString() : ''),
    timestampMs: record.createdAtMs,
    latencyMs: Number(record.latencyMs ?? 0),
    origin: 'MANUAL' as TradeOrder['origin'],
    strategyVersion: 'UNKNOWN',
    signalId: record.sourceSignalId,
    verificationStatus: 'UNVERIFIED' as TradeOrder['verificationStatus'],
    mode: record.tradingMode === 'LIVE' ? 'LIVE' : 'SHADOW',
    realizedPnL: record.realizedPnL,
    realizedPnLPct: record.realizedPnLPct,
    exitReason: record.exitReason,
    closedAtMs: record.closedAtMs,
    holdingTimeMins: record.holdingTimeMins,
    brokerOrderId: record.zerodhaOrderId
  } as TradeOrder;
  return order;
}

/**
 * Union two TradeOrder lists by id; the LOCAL (`local`) copy always wins for a
 * duplicate id, so an older incoming copy can never downgrade a finalized order.
 */
export function mergeOrderHistory(local: readonly TradeOrder[], incoming: readonly TradeOrder[]): TradeOrder[] {
  const byId = new Map<string, TradeOrder>();
  for (const order of incoming) {
    const id = String(order?.id || '');
    if (id) byId.set(id, order);
  }
  for (const order of local) {
    const id = String(order?.id || '');
    if (id) byId.set(id, order);
  }
  return Array.from(byId.values());
}

/**
 * Merge server order records into the local list ADDITIVELY (union by id).
 * The LOCAL copy always wins for an id already known locally.
 */
export function mergeServerOrders(local: readonly TradeOrder[], server: readonly ServerOrderRecord[]): TradeOrder[] {
  const incoming = server
    .map(serverOrderToTradeOrder)
    .filter((order): order is TradeOrder => order !== null);
  return mergeOrderHistory(local, incoming);
}

/**
 * Merge the broker's current order book into the local order history WITHOUT
 * dropping anything. The broker is authoritative for the fields it reports, but:
 *  - orders already known locally are kept (never erased);
 *  - a locally-finalized order (EXITED) is never downgraded back to FILLED;
 *  - local exit metadata (exit reason, realized P&L, closed time) is preserved.
 */
export function mergeLiveOrders(local: readonly TradeOrder[], liveOrders: readonly TradeOrder[]): TradeOrder[] {
  const byId = new Map<string, OrderHistoryEntry>();
  for (const order of local) {
    const id = String(order?.id || '');
    if (id) byId.set(id, order as OrderHistoryEntry);
  }
  for (const live of liveOrders) {
    const id = String(live?.id || '');
    if (!id) continue;
    const existing = byId.get(id);
    if (!existing) { byId.set(id, live as OrderHistoryEntry); continue; }
    const incoming = live as OrderHistoryEntry;
    byId.set(id, {
      ...existing,
      ...incoming,
      status: existing.status === 'EXITED' ? 'EXITED' : incoming.status,
      exitReason: existing.exitReason ?? incoming.exitReason,
      realizedPnL: existing.realizedPnL ?? incoming.realizedPnL,
      realizedPnLPct: existing.realizedPnLPct ?? incoming.realizedPnLPct,
      closedAtMs: existing.closedAtMs ?? incoming.closedAtMs
    });
  }
  return Array.from(byId.values());
}
