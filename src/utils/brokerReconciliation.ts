// src/utils/brokerReconciliation.ts
// Zerodha Kite as Authoritative Truth: Broker State Reconciliation Engine
// Periodically reconciles local positions, orders, fills, and margin with the broker.
// Disables trading if any reconciliation discrepancy is detected.

export interface BrokerPosition {
  tradingsymbol: string;
  exchange: string;
  quantity: number;
  buy_quantity: number;
  sell_quantity: number;
  average_price: number;
  pnl: number;
  product: string;
}

export interface BrokerOrder {
  order_id: string;
  tradingsymbol: string;
  exchange: string;
  transaction_type: 'BUY' | 'SELL';
  quantity: number;
  filled_quantity: number;
  pending_quantity: number;
  status: 'COMPLETE' | 'OPEN' | 'CANCELLED' | 'REJECTED' | 'TRIGGER_PENDING';
  price: number;
  average_price: number;
  order_timestamp: string;
}

export interface ReconciliationDiscrepancy {
  type: 'ORPHAN_BROKER_POSITION' | 'PHANTOM_LOCAL_POSITION' | 'QUANTITY_MISMATCH' | 'ORDER_STATE_MISMATCH' | 'ORPHAN_BROKER_ORDER' | 'UNCONFIRMED_BROKER_FILL';
  symbol: string;
  orderId?: string;
  description: string;
  severity: 'CRITICAL' | 'WARNING';
  detectedAtMs: number;
}

export interface ReconciliationReport {
  lastReconciledMs: number;
  isReconciliationClean: boolean;
  tradingAllowed: boolean;
  discrepancies: ReconciliationDiscrepancy[];
  brokerPositionsCount: number;
  localPositionsCount: number;
  brokerOpenOrdersCount: number;
  unconfirmedFillsCount: number;
  brokerAvailableCashUSD: number;
  summary: string;
}

/**
 * Reconciles local application positions and pending orders against authoritative broker state (positions + orderbook + tradebook).
 * Returns a strict report. If any critical discrepancy is found, trading is disabled.
 */
export function reconcileBrokerState(
  localPositions: { symbol: string; quantity: number; brokerOrderId?: string }[],
  brokerPositions: BrokerPosition[],
  brokerOrders: BrokerOrder[] = [],
  availableCashUSD: number = 100000,
  localPendingOrderIds: string[] = []
): ReconciliationReport {
  const discrepancies: ReconciliationDiscrepancy[] = [];
  const nowMs = Date.now();

  const localMap = new Map<string, number>();
  localPositions.forEach((p) => {
    localMap.set(p.symbol.toUpperCase(), (localMap.get(p.symbol.toUpperCase()) || 0) + p.quantity);
  });

  const brokerMap = new Map<string, number>();
  brokerPositions.forEach((bp) => {
    if (bp.quantity !== 0) {
      // Direction-aware signed quantity: prefer explicit buy/sell legs so a long is
      // matched only against a long and a short only against a short, never equal
      // magnitudes of opposite exposure.
      const signedQty = Number.isFinite(bp.buy_quantity) && Number.isFinite(bp.sell_quantity)
        ? (Number(bp.buy_quantity) - Number(bp.sell_quantity))
        : Number(bp.quantity);
      brokerMap.set(bp.tradingsymbol.toUpperCase(), (brokerMap.get(bp.tradingsymbol.toUpperCase()) || 0) + signedQty);
    }
  });

  // 1. Check for Orphan Broker Positions (in Zerodha but not tracked locally)
  brokerMap.forEach((qty, symbol) => {
    const localQty = localMap.get(symbol) || 0;
    if (localQty === 0) {
      discrepancies.push({
        type: 'ORPHAN_BROKER_POSITION',
        symbol,
        description: `CRITICAL: Broker holds ${qty} qty of ${symbol} which is NOT tracked in application state.`,
        severity: 'CRITICAL',
        detectedAtMs: nowMs
      });
    } else if (localQty !== qty) {
      discrepancies.push({
        type: 'QUANTITY_MISMATCH',
        symbol,
        description: `CRITICAL: Quantity mismatch for ${symbol} (Local: ${localQty}, Broker: ${qty}).`,
        severity: 'CRITICAL',
        detectedAtMs: nowMs
      });
    }
  });

  // 2. Check for Phantom Local Positions (tracked locally but closed on broker)
  localMap.forEach((qty, symbol) => {
    if (qty !== 0 && !brokerMap.has(symbol)) {
      discrepancies.push({
        type: 'PHANTOM_LOCAL_POSITION',
        symbol,
        description: `CRITICAL: Local state shows ${qty} qty of ${symbol} but position is CLOSED on Zerodha.`,
        severity: 'CRITICAL',
        detectedAtMs: nowMs
      });
    }
  });

  // 3. Check for Orphan and Mismatched Broker Orders (Point 22)
  const localOrderIds = new Set([
    ...localPendingOrderIds,
    ...localPositions.map(p => p.brokerOrderId).filter((id): id is string => Boolean(id))
  ]);

  const openBrokerOrders = brokerOrders.filter(
    o => o.status === 'OPEN' || o.status === 'TRIGGER_PENDING'
  );

  openBrokerOrders.forEach((bo) => {
    // If broker has an open/trigger_pending order not acknowledged in local active state or pending queue
    if (!localOrderIds.has(bo.order_id) && !localMap.has(bo.tradingsymbol.toUpperCase())) {
      discrepancies.push({
        type: 'ORPHAN_BROKER_ORDER',
        symbol: bo.tradingsymbol,
        orderId: bo.order_id,
        description: `WARNING: Broker order #${bo.order_id} (${bo.tradingsymbol} ${bo.transaction_type} ${bo.quantity} qty, Status: ${bo.status}) is active on Zerodha but unlinked locally.`,
        severity: 'WARNING',
        detectedAtMs: nowMs
      });
    }
  });

  // 4. Validate Fill Quality Integrity (Point 8: Zero Guessing Policy)
  brokerPositions.forEach((bp) => {
    if (Math.abs(bp.quantity) > 0 && (!bp.average_price || bp.average_price <= 0)) {
      discrepancies.push({
        type: 'UNCONFIRMED_BROKER_FILL',
        symbol: bp.tradingsymbol,
        description: `CRITICAL: Broker position for ${bp.tradingsymbol} (qty: ${bp.quantity}) is missing a valid average_price (received ${bp.average_price}). Requires Tradebook verification.`,
        severity: 'CRITICAL',
        detectedAtMs: nowMs
      });
    }
  });

  const completeOrders = brokerOrders.filter(o => o.status === 'COMPLETE');
  completeOrders.forEach((co) => {
    if (co.filled_quantity > 0 && (!co.average_price || co.average_price <= 0)) {
      discrepancies.push({
        type: 'UNCONFIRMED_BROKER_FILL',
        symbol: co.tradingsymbol,
        orderId: co.order_id,
        description: `CRITICAL: Order #${co.order_id} (${co.tradingsymbol}) marked COMPLETE on broker but missing average_price. Requires Tradebook reconciliation.`,
        severity: 'CRITICAL',
        detectedAtMs: nowMs
      });
    }
  });

  const unconfirmedFillsCount = discrepancies.filter(d => d.type === 'UNCONFIRMED_BROKER_FILL').length;

  // Critical discrepancies halt trading; warnings alert without locking
  const hasCritical = discrepancies.some(d => d.severity === 'CRITICAL');
  const isReconciliationClean = discrepancies.length === 0;
  const tradingAllowed = !hasCritical;

  const summary = isReconciliationClean
    ? `✅ RECONCILIATION CLEAN: Local state perfectly matches Zerodha broker records (${brokerPositions.length} positions, ${openBrokerOrders.length} active orders, Available Cash: $${availableCashUSD.toLocaleString('en-US')}).`
    : hasCritical
      ? `⛔ RECONCILIATION FAILED: ${discrepancies.length} discrepancy item(s) detected (Positions/Fills desynced). Trading is HALTED for capital safety.`
      : `⚠️ RECONCILIATION WARNING: ${discrepancies.length} unlinked broker order(s) detected. Review active orders.`;

  return {
    lastReconciledMs: nowMs,
    isReconciliationClean,
    tradingAllowed,
    discrepancies,
    brokerPositionsCount: brokerPositions.length,
    localPositionsCount: localPositions.length,
    brokerOpenOrdersCount: openBrokerOrders.length,
    unconfirmedFillsCount,
    brokerAvailableCashUSD: availableCashUSD,
    summary
  };
}

/**
 * Build a REAL reconciliation report comparing the local LIVE book against
 * broker truth. Clean only when every local position exists at the broker with
 * the same quantity and no broker position is unmanaged locally.
 */
export function buildReconciliationReport(
  local: ReadonlyArray<{ symbol: string; quantity: number }>,
  broker: ReadonlyArray<{ symbol: string; quantity: number }>,
  brokerOrders: ReadonlyArray<{ status?: string }> = []
): ReconciliationReport {
  const nowMs = Date.now();
  const discrepancies: ReconciliationDiscrepancy[] = [];
  const localMap = new Map<string, number>();
  for (const p of local) localMap.set(p.symbol.toUpperCase(), (localMap.get(p.symbol.toUpperCase()) || 0) + p.quantity);
  const brokerMap = new Map<string, number>();
  for (const p of broker) brokerMap.set(p.symbol.toUpperCase(), (brokerMap.get(p.symbol.toUpperCase()) || 0) + p.quantity);

  for (const [sym, qty] of brokerMap) {
    if (!localMap.has(sym)) {
      discrepancies.push({ type: 'ORPHAN_BROKER_POSITION', symbol: sym, description: `Broker holds ${qty} with no local position.`, severity: 'CRITICAL', detectedAtMs: nowMs });
    }
  }
  for (const [sym, qty] of localMap) {
    if (!brokerMap.has(sym)) {
      discrepancies.push({ type: 'PHANTOM_LOCAL_POSITION', symbol: sym, description: `Local position ${qty} is not held at the broker.`, severity: 'CRITICAL', detectedAtMs: nowMs });
    } else if (brokerMap.get(sym) !== qty) {
      discrepancies.push({ type: 'QUANTITY_MISMATCH', symbol: sym, description: `Local ${qty} vs broker ${brokerMap.get(sym)}.`, severity: 'CRITICAL', detectedAtMs: nowMs });
    }
  }

  const critical = discrepancies.filter((d) => d.severity === 'CRITICAL').length;
  return {
    lastReconciledMs: nowMs,
    isReconciliationClean: critical === 0,
    tradingAllowed: critical === 0,
    discrepancies,
    brokerPositionsCount: broker.length,
    localPositionsCount: local.length,
    brokerOpenOrdersCount: brokerOrders.filter((o) => o.status === 'PENDING').length,
    unconfirmedFillsCount: 0,
    brokerAvailableCashUSD: 0,
    summary: critical === 0
      ? 'Clean — local LIVE book matches broker truth.'
      : `${critical} critical discrepancy(ies): Live entries paused until reconciled.`
  };
}
