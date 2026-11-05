// src/utils/closureLifecycle.ts
// Canonical one-exit → one-journal-record → one-execution-outcome helpers.
// Pure, trading-behavior-free: callers (position manager, broker reconciliation,
// force-remove) use these so a single logical closure never mints duplicate
// canonical records when it is retried, reconciled, or force-removed under a
// different exit reason or after a position-identity refresh.
// Ported from GoldenGate (US/Alpaca-adapted: no Zerodha assumptions).

import type { ActivePosition } from '../types.js';
import type { QuantTradeRecord } from './quantMemory.js';

function symbolKeyOf(value: string | undefined): string {
  return String(value || '').toUpperCase();
}

/**
 * Finds an already-committed canonical closure for the same logical position.
 * Matches on the stable entry-order lineage (entryOrderId → orderId) plus
 * symbol, across ANY exit reason: a MANUAL_SQUAREOFF already journaled must
 * not be re-minted as RECONCILIATION_CLOSED / MANUAL_CLOSED_ON_KITE_APP.
 * A broker exit id match is accepted as an additional anchor.
 *
 * IMPORTANT (partial exits): an entry-order match only counts as "already closed"
 * when the existing record closed the WHOLE position (`fullQuantity`). Otherwise a
 * PARTIAL exit closure would be mistaken for the final closure of the remaining
 * quantity, and the real final closure would never be recorded.
 *
 * Returns the newest matching record, or null.
 */
export function findExistingClosureRecord(
  journal: readonly QuantTradeRecord[],
  pos: Pick<ActivePosition, 'orderId' | 'symbol' | 'tradingsymbol' | 'brokerExitId'> & { brokerOrderId?: string; quantity?: number },
  opts: { fullQuantity?: number } = {}
): QuantTradeRecord | null {
  const entryOrderId = String(pos.orderId || '');
  const symbolKey = symbolKeyOf(pos.tradingsymbol || pos.symbol);
  if (!entryOrderId || !symbolKey) return null;
  const brokerExitId = String(pos.brokerExitId || '');
  const requiredQty = Number(opts.fullQuantity ?? pos.quantity);
  const requiresFullClose = Number.isFinite(requiredQty) && requiredQty > 0;
  let newest: QuantTradeRecord | null = null;
  for (const record of journal) {
    if (!record) continue;
    if (symbolKeyOf(record.symbol) !== symbolKey) continue;
    const sameEntry = String(record.entryOrderId || '') === entryOrderId;
    const sameBrokerExit =
      Boolean(brokerExitId) && String(record.brokerExitId || '') === brokerExitId;
    const closesWholePosition = requiresFullClose && Number(record.quantity || 0) >= requiredQty;
    if (!sameBrokerExit && !(sameEntry && closesWholePosition)) continue;
    if (!newest || Number(record.closedAtMs || 0) > Number(newest.closedAtMs || 0)) {
      newest = record;
    }
  }
  return newest;
}

/**
 * Merges a broker net-position snapshot into the tracked LIVE position WITHOUT
 * replacing its identity or entry/research lineage. The broker is authoritative
 * only for live market state (quantity, price, unrealized P&L, direction);
 * everything that links the position to its journal closure (id, orderId,
 * signalId, entry price/context, stops, targets, risk, research snapshot)
 * is preserved so the eventual exit journals under the ORIGINAL entryOrderId.
 */
export function mergeBrokerSnapshotIntoTracked(
  tracked: ActivePosition,
  broker: Pick<ActivePosition, 'quantity' | 'currentPrice' | 'unrealizedPnL' | 'unrealizedPnLPct' | 'direction' | 'timestamp' | 'ownership'>
): ActivePosition {
  return {
    ...tracked,
    // Broker lineage is authoritative. A missing ownership is EXTERNAL
    // (fail closed) so stale local state cannot re-enable desk actions.
    ownership: broker.ownership ?? 'EXTERNAL',
    quantity: broker.quantity,
    currentPrice: broker.currentPrice,
    unrealizedPnL: broker.unrealizedPnL,
    unrealizedPnLPct: broker.unrealizedPnLPct,
    direction: broker.direction,
    timestamp: broker.timestamp || tracked.timestamp,
    status: 'OPEN',
    mode: 'LIVE',
    isPaper: false
  };
}
