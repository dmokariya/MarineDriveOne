// src/utils/alpacaOrderApi.ts
// Thin typed wrapper over the terminal-authenticated Alpaca order endpoints.
// Keys live server-side only (see server/routes/alpacaRoutes.ts) — this client
// never touches broker secrets. Reuses the canonical authenticatedFetch.

import { authenticatedFetch } from './apiClient';
import { createInFlightGate } from './inFlightGate';

// GG-RELIABILITY-01 P4: a single-use order-placement attempt (keyed by its
// deterministic client_order_id / attemptKey) must never be dispatched twice
// concurrently. Concurrent callers with the same key share one HTTP call.
const orderDispatchGate = createInFlightGate<string>();

export type AlpacaOrderSide = 'buy' | 'sell';
export type AlpacaOrderType = 'market' | 'limit' | 'stop' | 'stop_limit';
export type AlpacaTimeInForce = 'day' | 'gtc' | 'ioc' | 'fok';

export interface AlpacaOrderRequest {
  symbol: string;
  qty: number;
  side: AlpacaOrderSide;
  type: AlpacaOrderType;
  time_in_force?: AlpacaTimeInForce;
  limit_price?: number;
  stop_price?: number;
  client_order_id?: string;
  /** F-07: stable per-logical-attempt nonce so re-entries get unique ids and
   * retries of the SAME attempt reuse one id. */
  attemptKey?: string;
  /**
   * GG-MD-EXEC-06: explicit broker intent tag. The server rejects any order that
   * is not tagged LIVE, so SHADOW can never leak to the broker. This wrapper is
   * the LIVE execution path and always sends `LIVE`.
   */
  tradingMode?: 'LIVE';
}

export type NormalizedOrderStatus =
  | 'COMPLETE'
  | 'OPEN'
  | 'REJECTED'
  | 'CANCELLED'
  | 'EXPIRED'
  | 'PENDING';

export interface NormalizedOrderState {
  status: NormalizedOrderStatus;
  filledQuantity: number;
  averagePrice: number;
  statusMessage: string;
  /** True only when the broker payload carried real fill quantity AND price (not fallback). */
  fillDetailsVerified: boolean;
}

const ALPACA_STATUS_MAP: Record<string, NormalizedOrderStatus> = {
  filled: 'COMPLETE',
  partially_filled: 'OPEN',
  canceled: 'CANCELLED',
  rejected: 'REJECTED',
  expired: 'EXPIRED',
  done_for_day: 'EXPIRED',
  stopped: 'REJECTED',
  suspended: 'REJECTED',
};

/** Map a MarineDrive side to an Alpaca side. */
export function toAlpacaSide(side: 'BUY' | 'SELL'): AlpacaOrderSide {
  return side === 'BUY' ? 'buy' : 'sell';
}

/** Map a MarineDrive order type to an Alpaca type. */
export function toAlpacaType(type: 'MARKET' | 'LIMIT' | 'SL_MARKET'): AlpacaOrderType {
  if (type === 'LIMIT') return 'limit';
  if (type === 'SL_MARKET') return 'stop';
  return 'market';
}

/**
 * Normalize an Alpaca order status payload into the canonical state the
 * execution loop already consumes (status === 'COMPLETE' means filled).
 * Non-terminal statuses collapse to 'OPEN' so callers keep polling.
 */
export function normalizeAlpacaOrderStatus(
  raw: unknown,
  fallbackQuantity: number,
  fallbackPrice: number,
  fallbackStatus: NormalizedOrderStatus = 'PENDING'
): NormalizedOrderState {
  const d = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const statusStr = String(d.status ?? fallbackStatus).toLowerCase();
  const status = ALPACA_STATUS_MAP[statusStr] ?? 'OPEN';
  const filledQuantity = Number(d.filled_qty ?? d.filledQuantity ?? fallbackQuantity);
  const averagePrice = Number(d.filled_avg_price ?? d.averagePrice ?? fallbackPrice);
  // Alpaca returns numeric fields as JSON strings (e.g. filled_qty "1",
  // filled_avg_price "759.67"), so a strict typeof === 'number' check wrongly
  // reported every genuine fill as unverified and the entry path refused to book
  // the position. Coerce instead, but still require a real positive quantity and
  // price so absent/blank fields remain unverified (fail closed).
  const rawFilledQty = d.filled_qty ?? d.filledQuantity;
  const rawAvgPrice = d.filled_avg_price ?? d.averagePrice;
  const parsedQty = rawFilledQty === undefined || rawFilledQty === null ? NaN : Number(rawFilledQty);
  const parsedAvgPrice = rawAvgPrice === undefined || rawAvgPrice === null ? NaN : Number(rawAvgPrice);
  const fillDetailsVerified =
    Number.isFinite(parsedQty) && parsedQty > 0 &&
    Number.isFinite(parsedAvgPrice) && parsedAvgPrice > 0;
  return {
    status,
    filledQuantity: Number.isFinite(filledQuantity) ? filledQuantity : fallbackQuantity,
    averagePrice: Number.isFinite(averagePrice) && averagePrice > 0 ? averagePrice : fallbackPrice,
    statusMessage: String(d.status ?? d.statusMessage ?? ''),
    fillDetailsVerified
  };
}

export interface AlpacaOrderApiResult {
  ok: boolean;
  orderId?: string;
  order?: Record<string, unknown>;
  error?: string;
}

/** Place a Paper order via the server (server-env keys, terminal auth). */
export async function placeAlpacaOrder(req: AlpacaOrderRequest): Promise<AlpacaOrderApiResult> {
  const dispatch = async (): Promise<AlpacaOrderApiResult> => {
    const result = await authenticatedFetch<{ ok: boolean; order?: Record<string, unknown>; error?: string }>(
      '/api/alpaca/order',
      {
        method: 'POST',
        body: JSON.stringify({ ...req, tradingMode: 'LIVE' }),
        timeoutMs: 15000,
        operatorAuth: true,
      }
    );
    if (!result.ok || !result.data?.ok) {
      return { ok: false, error: result.error || result.data?.error || 'Alpaca order rejected' };
    }
    const order = result.data.order ?? {};
    return { ok: true, orderId: String(order.id ?? ''), order };
  };

  const key = req.client_order_id || req.attemptKey;
  // Only dedupe when a stable single-use key exists; unkeyed calls are unchanged.
  return key ? orderDispatchGate.run(key, dispatch) : dispatch();
}

/** Fetch recent Alpaca orders (bounded). */
export async function listAlpacaOrders(status = 'all', limit = 50): Promise<Record<string, unknown>[]> {
  const bounded = Math.max(1, Math.min(500, limit));
  const result = await authenticatedFetch<{ ok: boolean; orders?: Record<string, unknown>[] }>(
    `/api/alpaca/orders?status=${encodeURIComponent(status)}&limit=${bounded}`,
    { method: 'GET', timeoutMs: 15000 }
  );
  return result.ok && Array.isArray(result.data?.orders) ? result.data!.orders! : [];
}

export interface AlpacaPositionsResult {
  positions: Record<string, unknown>[];
  environment: 'PAPER' | 'LIVE';
  /** true only when the broker responded authoritatively (transport-level ok). */
  ok: boolean;
}

/** Fetch current Alpaca positions (bounded) with the broker environment. */
export async function listAlpacaPositions(): Promise<AlpacaPositionsResult> {
  const result = await authenticatedFetch<{ ok: boolean; positions?: Record<string, unknown>[]; environment?: 'PAPER' | 'LIVE' }>(
    '/api/alpaca/positions',
    { method: 'GET', timeoutMs: 15000 }
  );
  const positions = result.ok && Array.isArray(result.data?.positions) ? result.data!.positions! : [];
  return { positions, environment: result.data?.environment === 'LIVE' ? 'LIVE' : 'PAPER', ok: Boolean(result.ok) };
}

/** Cancel a single Alpaca order. */
export async function cancelAlpacaOrder(orderId: string): Promise<boolean> {
  const result = await authenticatedFetch<{ ok: boolean; cancelled?: boolean }>('/api/alpaca/cancel', {
    method: 'POST',
    body: JSON.stringify({ orderId }),
    timeoutMs: 15000,
    operatorAuth: true,
  });
  return Boolean(result.ok && (result.data?.cancelled === true || result.data?.ok === true));
}
