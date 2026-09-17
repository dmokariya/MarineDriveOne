// src/utils/orderLifecycleEvents.ts
// MarineDrive US/Alpaca — durable, meaningful order-lifecycle event recording
// (audit, never tick-level). Ported from GoldenGate (GGMD-011).
// Order lifecycle events (submitted, filled, cancelled, rejected, exited, …) are
// captured as discrete events and written to the permanent Firestore archive.
// Fire-and-forget and non-blocking: recording never affects the trading path.

import type { TradeOrder } from '../types';
import { saveOrderLifecycleEventToFirestore } from '../services/firestoreDurableStore';
import { getCurrentFirebaseUser } from '../services/firebase';

export type OrderLifecycleEventType =
  | 'SUBMITTED'
  | 'ACKNOWLEDGED'
  | 'PARTIAL_FILL'
  | 'FILLED'
  | 'MODIFIED'
  | 'CANCELLED'
  | 'REJECTED'
  | 'EXPIRED'
  | 'EXITED'
  | 'RECONCILED';

export interface OrderLifecycleEvent {
  id: string;
  orderId: string;
  symbol: string;
  tradingsymbol?: string;
  side: TradeOrder['side'];
  status: TradeOrder['status'];
  eventType: OrderLifecycleEventType;
  timestampMs: number;
  mode?: TradeOrder['mode'];
  origin?: TradeOrder['origin'];
  quantity: number;
  price?: number;
  message?: string;
}

const EVENT_TYPE_BY_STATUS: Record<TradeOrder['status'], OrderLifecycleEventType> = {
  PENDING: 'SUBMITTED',
  FILLED: 'FILLED',
  REJECTED: 'REJECTED',
  CANCELLED: 'CANCELLED',
  EXPIRED: 'EXPIRED',
  EXITED: 'EXITED'
};

export function buildOrderLifecycleEvent(
  order: TradeOrder,
  eventType: OrderLifecycleEventType,
  extra?: Partial<OrderLifecycleEvent>
): OrderLifecycleEvent {
  return {
    id: `OLE_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    orderId: order.id,
    symbol: order.symbol,
    tradingsymbol: order.tradingsymbol,
    side: order.side,
    status: order.status,
    eventType,
    timestampMs: Date.now(),
    mode: order.mode,
    origin: order.origin,
    quantity: order.quantity,
    price: order.price ?? order.fillPrice,
    ...extra
  };
}

/**
 * Pure diff: compares a previous order-history snapshot with the next, returning
 * discrete lifecycle events for NEW orders (submitted) and for existing orders
 * whose STATUS (or quantity => partial fill) changed. Never throws; side-effect free.
 */
export function computeOrderLifecycleEvents(
  prevOrders: readonly TradeOrder[],
  nextOrders: readonly TradeOrder[]
): OrderLifecycleEvent[] {
  const events: OrderLifecycleEvent[] = [];
  const prevById = new Map<string, TradeOrder>();
  prevOrders.forEach((o) => prevById.set(o.id, o));
  for (const order of nextOrders) {
    const prev = prevById.get(order.id);
    if (!prev) {
      events.push(buildOrderLifecycleEvent(order, 'SUBMITTED'));
    } else if (prev.status !== order.status) {
      events.push(buildOrderLifecycleEvent(order, EVENT_TYPE_BY_STATUS[order.status]));
    } else if (prev.quantity !== order.quantity) {
      events.push(buildOrderLifecycleEvent(order, 'PARTIAL_FILL'));
    }
  }
  return events;
}

function fire(event: OrderLifecycleEvent): void {
  try {
    if (typeof window === 'undefined') return;
    if (!getCurrentFirebaseUser()?.uid) return;
    void saveOrderLifecycleEventToFirestore(event).catch(() => { /* never into trading */ });
  } catch {
    /* never into trading */
  }
}

export function recordOrderLifecycleEvents(events: readonly OrderLifecycleEvent[]): void {
  for (const event of events) fire(event);
}

export function recordOrderLifecycleDiff(prevOrders: readonly TradeOrder[], nextOrders: readonly TradeOrder[]): void {
  if (typeof window === 'undefined') return;
  recordOrderLifecycleEvents(computeOrderLifecycleEvents(prevOrders, nextOrders));
}
