export interface BrokerOrderRecord {
  orderId: string;
  tag?: string;
  tradingsymbol: string;
  transactionType: 'BUY' | 'SELL';
  quantity: number;
  status: 'PENDING' | 'OPEN' | 'COMPLETE' | 'REJECTED' | 'CANCELLED';
  statusMessage?: string;
  orderTimestamp: number;
}

export interface ReconcileTimeoutResult {
  outcome: 'MATCHED_EXISTING_ORDER' | 'NO_MATCH_FOUND' | 'UNRESOLVED_AMBIGUITY';
  matchedOrder?: BrokerOrderRecord;
  shouldRetryOrder: boolean;
  reason: string;
}

/** Generates an alphanumeric Zerodha-compliant order tag (max 20 chars). */
export function generateClientOrderTag(prefix = 'GG', seed = Date.now()): string {
  const cleanPrefix = prefix.replace(/[^A-Za-z0-9]/g, '').slice(0, 4).toUpperCase();
  const timeHex = seed.toString(36).toUpperCase();
  const randomSuffix = Math.floor(Math.random() * 1296).toString(36).toUpperCase().padStart(2, '0');
  return `${cleanPrefix}_${timeHex}_${randomSuffix}`.slice(0, 20);
}

/**
 * Reconciles an ambiguous HTTP order timeout against broker order book before any retry is allowed.
 * Prevents phantom duplicate executions when a network timeout occurs after Zerodha OMS has accepted the order.
 */
export function reconcileAmbiguousOrderTimeout(params: {
  clientTag: string;
  tradingsymbol: string;
  transactionType: 'BUY' | 'SELL';
  quantity: number;
  submittedAtMs: number;
  brokerOrders: BrokerOrderRecord[];
  maxLookupWindowMs?: number;
}): ReconcileTimeoutResult {
  const {
    clientTag,
    tradingsymbol,
    transactionType,
    quantity,
    submittedAtMs,
    brokerOrders,
    maxLookupWindowMs = 60_000
  } = params;

  // 1. Direct tag match (authoritative)
  if (clientTag) {
    const directTagMatch = brokerOrders.find(
      (order) => order.tag && order.tag.toUpperCase() === clientTag.toUpperCase()
    );
    if (directTagMatch) {
      return {
        outcome: 'MATCHED_EXISTING_ORDER',
        matchedOrder: directTagMatch,
        shouldRetryOrder: false,
        reason: `Order found on broker with tag ${clientTag} (Status: ${directTagMatch.status}, ID: ${directTagMatch.orderId}). Duplicate placement blocked.`
      };
    }
  }

  // 2. Correlation match within submitted time window
  const correlatedMatch = brokerOrders.find((order) => {
    const isSymbolMatch = order.tradingsymbol.toUpperCase() === tradingsymbol.toUpperCase();
    const isDirectionMatch = order.transactionType === transactionType;
    const isQuantityMatch = order.quantity === quantity;
    const isTimeWindowMatch = Math.abs(order.orderTimestamp - submittedAtMs) <= maxLookupWindowMs;
    return isSymbolMatch && isDirectionMatch && isQuantityMatch && isTimeWindowMatch;
  });

  if (correlatedMatch) {
    return {
      outcome: 'MATCHED_EXISTING_ORDER',
      matchedOrder: correlatedMatch,
      shouldRetryOrder: false,
      reason: `Correlated order found on broker for ${tradingsymbol} ${transactionType} ${quantity} within ${maxLookupWindowMs / 1000}s window (Status: ${correlatedMatch.status}, ID: ${correlatedMatch.orderId}). Duplicate placement blocked.`
    };
  }

  // 3. No match found on broker orders
  return {
    outcome: 'NO_MATCH_FOUND',
    shouldRetryOrder: false, // In live mode, fails closed; operator review required before manual retry
    reason: `No matching order found on broker for tag ${clientTag || 'N/A'} or symbol ${tradingsymbol} within ${maxLookupWindowMs / 1000}s. Safe fail-closed.`
  };
}
