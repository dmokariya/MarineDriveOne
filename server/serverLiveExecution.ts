// server/serverLiveExecution.ts
// S3/S4: server-owned LIVE economic actions at the Alpaca adapter boundary.
//
// DESIGN
//   - Deterministic economic intent: a stable `client_order_id` derived from the
//     economic meaning of the action (action + symbol + side + qty + strategy +
//     session key). It is stable across retries, refreshes, two browsers, two
//     server instances, restarts, delayed/lost HTTP responses and stale owners.
//   - Idempotent submission: before submitting, query the broker by the
//     deterministic id; after an uncertain submit, resolve by querying the SAME id.
//     A lost response is NEVER blindly resubmitted.
//   - Reduce-only management: exits are bounded by the broker's verified remaining
//     quantity, so an exit can never reverse into new exposure.
//
// SAFETY: this module never enables LIVE, never arms, never bypasses risk/account/
// session gates, and never places an order unless the caller has already verified
// those gates. It is the ORDER SUBMISSION BOUNDARY only.

import crypto from 'node:crypto';

export interface LiveOrderAdapter {
  placeOrder(order: {
    symbol: string;
    qty: number | string;
    side: 'buy' | 'sell';
    type: 'market' | 'limit' | 'stop' | 'stop_limit';
    time_in_force?: string;
    limit_price?: number | string;
    stop_price?: number | string;
    client_order_id?: string;
    extended_hours?: boolean;
  }): Promise<any>;
  getOrderByClientOrderId(clientOrderId: string): Promise<any | null>;
  getPositions(): Promise<any[]>;
}

export type LiveSubmitStatus = 'ACCEPTED' | 'ALREADY_SUBMITTED' | 'SUBMISSION_UNCERTAIN' | 'REJECTED';

export interface LiveSubmitResult {
  status: LiveSubmitStatus;
  clientOrderId: string;
  orderId?: string;
  order?: any;
  reason?: string;
}

export type EconomicAction = 'ENTRY' | 'EXIT' | 'FLATTEN' | 'PROTECT';

export interface EconomicIntent {
  action: EconomicAction;
  symbol: string;
  side: 'buy' | 'sell';
  quantity: number;
  strategyVersion?: string;
  /** Stable per-strategy-session key so a re-entry in a LATER session is a new intent. */
  sessionKey?: string;
}

/** Deterministic, stable economic identity (<=48 chars, broker-safe charset). */
export function deriveEconomicIntentId(intent: EconomicIntent): string {
  const basis = [
    intent.action,
    intent.symbol.toUpperCase(),
    intent.side.toLowerCase(),
    String(intent.quantity),
    intent.strategyVersion || '',
    intent.sessionKey || ''
  ].join('|');
  const hash = crypto.createHash('sha256').update(basis).digest('hex').slice(0, 16);
  return `md-${hash}`.slice(0, 48);
}

function isDuplicateClientIdError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return msg.includes('client_order_id') && (msg.includes('duplicate') || msg.includes('already') || msg.includes('unique'));
}

const FAILED_TERMINAL_ORDER_STATES = new Set(['canceled', 'cancelled', 'expired', 'rejected']);
const MAX_EXIT_REPLACEMENTS = 3;

function observedOrderResult(order: any, clientOrderId: string, status: 'ACCEPTED' | 'ALREADY_SUBMITTED'): LiveSubmitResult {
  const state = String(order?.status || '').toLowerCase();
  if (FAILED_TERMINAL_ORDER_STATES.has(state)) {
    return { status: 'REJECTED', clientOrderId, orderId: String(order?.id || ''), order, reason: `Broker order is ${state}` };
  }
  if (state === 'replaced') {
    return { status: 'SUBMISSION_UNCERTAIN', clientOrderId, order, reason: 'Broker replacement must be reconciled before another order' };
  }
  return { status, clientOrderId, orderId: String(order?.id || ''), order };
}

interface PlaceOrderBody {
  symbol: string;
  qty: number | string;
  side: 'buy' | 'sell';
  type: 'market' | 'limit' | 'stop' | 'stop_limit';
  time_in_force?: string;
  limit_price?: number | string;
  stop_price?: number | string;
  extended_hours?: boolean;
}

/**
 * Submit an economic action with deterministic identity. Idempotent and
 * uncertainty-safe: a lost/unknown HTTP response is resolved by querying the
 * broker for the SAME deterministic client_order_id; it is never blindly retried.
 */
export async function submitEconomicOrder(
  adapter: LiveOrderAdapter,
  intent: EconomicIntent,
  body: PlaceOrderBody
): Promise<LiveSubmitResult> {
  const clientOrderId = deriveEconomicIntentId(intent);

  // 1. Idempotency pre-check: an order for this exact intent may already exist.
  try {
    const existing = await adapter.getOrderByClientOrderId(clientOrderId);
    if (existing) {
      return observedOrderResult(existing, clientOrderId, 'ALREADY_SUBMITTED');
    }
  } catch {
    // Query failed: still safe to submit because the broker rejects a duplicate
    // client_order_id, so the deterministic identity prevents a double economic act.
  }

  // 2. Submit.
  try {
    const order = await adapter.placeOrder({ ...body, client_order_id: clientOrderId });
    return observedOrderResult(order, clientOrderId, 'ACCEPTED');
  } catch (err: unknown) {
    // 3. Uncertainty resolution. The broker may have accepted before the response
    //    was lost; establish truth by querying the deterministic id.
    if (isDuplicateClientIdError(err)) {
      try {
        const existing = await adapter.getOrderByClientOrderId(clientOrderId);
        if (existing) return observedOrderResult(existing, clientOrderId, 'ALREADY_SUBMITTED');
      } catch { /* fall through to uncertain */ }
    }
    try {
      const after = await adapter.getOrderByClientOrderId(clientOrderId);
      if (after) return observedOrderResult(after, clientOrderId, 'ACCEPTED');
    } catch { /* still uncertain */ }
    return { status: 'SUBMISSION_UNCERTAIN', clientOrderId, reason: err instanceof Error ? err.message : String(err) };
  }
}

export interface ReduceOnlyResult extends LiveSubmitResult {
  brokerQuantity: number;
  submittedQuantity: number;
}

/**
 * Submit a reduce-only exit bounded by the broker's verified remaining quantity.
 * If the broker is already flat, nothing is submitted. An exit can never exceed
 * the held quantity (never reverses into new exposure).
 */
export async function submitReduceOnlyExit(
  adapter: LiveOrderAdapter,
  input: {
    symbol: string;
    positionSide: 'BUY' | 'SELL';
    desiredQuantity?: number;
    strategyVersion?: string;
    sessionKey?: string;
    /** Compatibility hint only; submission still verifies the signed broker position. */
    knownBrokerQuantity?: number;
  }
): Promise<ReduceOnlyResult> {
  const symbolUp = input.symbol.toUpperCase();
  let brokerQty = 0;
  let signedQty = 0;
  try {
    const positions = await adapter.getPositions();
    if (!Array.isArray(positions)) throw new Error('Invalid broker positions');
    const held = positions.find((p) => String(p?.symbol ?? '').toUpperCase() === symbolUp);
    signedQty = Number(held?.qty ?? 0);
    brokerQty = Math.abs(signedQty);
  } catch {
    return { status: 'REJECTED', clientOrderId: '', reason: 'broker quantity unavailable', brokerQuantity: 0, submittedQuantity: 0 };
  }
  if (!Number.isFinite(brokerQty) || brokerQty <= 0) {
    return { status: 'REJECTED', clientOrderId: '', reason: 'broker flat', brokerQuantity: 0, submittedQuantity: 0 };
  }
  const desired = Number(input.desiredQuantity);
  let qty = Math.max(0, Math.min(Number.isFinite(desired) && desired > 0 ? desired : brokerQty, brokerQty));
  if (qty <= 0) {
    return { status: 'REJECTED', clientOrderId: '', reason: 'zero bounded quantity', brokerQuantity: brokerQty, submittedQuantity: 0 };
  }
  const side: 'buy' | 'sell' = signedQty > 0 ? 'sell' : 'buy';
  let sessionKey = input.sessionKey || '';
  for (let attempt = 0; attempt <= MAX_EXIT_REPLACEMENTS; attempt++) {
    // One identity per position/session lifecycle, independent of changing
    // remaining quantity. Partial fills must not create a second working exit.
    const intent: EconomicIntent = { action: 'EXIT', symbol: symbolUp, side, quantity: 0,
      strategyVersion: input.strategyVersion, sessionKey };
    const clientOrderId = deriveEconomicIntentId(intent);
    let previous: any;
    try { previous = await adapter.getOrderByClientOrderId(clientOrderId); }
    catch {
      return { status: 'SUBMISSION_UNCERTAIN', clientOrderId, reason: 'Exit order state unavailable; no replacement submitted', brokerQuantity: brokerQty, submittedQuantity: 0 };
    }
    if (!previous || !FAILED_TERMINAL_ORDER_STATES.has(String(previous.status || '').toLowerCase())) {
      const result = await submitEconomicOrder(adapter, intent, { symbol: symbolUp, qty, side, type: 'market', time_in_force: 'day' });
      return { ...result, brokerQuantity: brokerQty, submittedQuantity: qty };
    }
    if (attempt === MAX_EXIT_REPLACEMENTS) {
      return { status: 'REJECTED', clientOrderId, reason: 'Exit replacement limit reached; operator reconciliation required', brokerQuantity: brokerQty, submittedQuantity: 0 };
    }
    // A NEW identity is permitted only after a confirmed terminal failure AND a
    // fresh signed position read. Both processes derive the same replacement id.
    try {
      const positions = await adapter.getPositions();
      if (!Array.isArray(positions)) throw new Error('Invalid broker position response');
      const held = positions.find((p) => String(p?.symbol || '').toUpperCase() === symbolUp);
      const signed = Number(held?.qty ?? 0);
      if (!Number.isFinite(signed) || signed === 0 || (signed > 0) !== (side === 'sell')) {
        return { status: 'REJECTED', clientOrderId, reason: 'Broker flat or side changed; replacement withheld', brokerQuantity: Math.abs(signed) || 0, submittedQuantity: 0 };
      }
      brokerQty = Math.abs(signed);
      qty = Math.min(qty, brokerQty);
    } catch {
      return { status: 'SUBMISSION_UNCERTAIN', clientOrderId, reason: 'Remaining broker quantity unavailable; replacement withheld', brokerQuantity: brokerQty, submittedQuantity: 0 };
    }
    sessionKey = `retry-of:${clientOrderId}`;
  }
  throw new Error('Unreachable exit attempt bound');
}
