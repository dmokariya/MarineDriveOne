// src/utils/strangle/strangleReconciliation.ts
// @deprecated (MD-EDGE-AUDIT-2026-10-08) UNWIRED — zero importers. Quarantined:
// see docs/DEAD_CODE_QUARANTINE.md. Do not delete or wire without a decision.
// Broker fill reconciliation for strangle positions

import { ActivePosition } from '../../types';

export interface StranglePositionPair {
  callPosition: ActivePosition | null;
  putPosition: ActivePosition | null;
  comboGroupId: string;
  underlying: string;
}

export interface ReconciliationResult {
  reconciled: boolean;
  callReconciled: boolean;
  putReconciled: boolean;
  discrepancies: string[];
  orphanLegs: ('CALL' | 'PUT')[];
}

export function reconcileStranglePair(
  positions: ActivePosition[],
  comboGroupId: string,
  brokerPositions: any[]
): ReconciliationResult {
  const discrepancies: string[] = [];
  const orphanLegs: ('CALL' | 'PUT')[] = [];

  const callPosition = positions.find(p => p.comboGroupId === comboGroupId && p.legRoleTag === 'STRANGLE_CALL_LEG');
  const putPosition = positions.find(p => p.comboGroupId === comboGroupId && p.legRoleTag === 'STRANGLE_PUT_LEG');

  const callBroker = brokerPositions.find(b => b.tradingsymbol === callPosition?.tradingsymbol);
  const putBroker = brokerPositions.find(b => b.tradingsymbol === putPosition?.tradingsymbol);

  let callReconciled = false;
  let putReconciled = false;

  // Reconcile call leg
  if (callPosition && callBroker) {
    const qtyMatch = Math.abs(Number(callBroker.quantity)) === callPosition.quantity;
    const priceMatch = Math.abs(Number(callBroker.avg_entry_price) - callPosition.entryPrice) < 0.01;

    if (qtyMatch && priceMatch) {
      callReconciled = true;
    } else {
      discrepancies.push(`CALL leg qty/price mismatch: local ${callPosition.quantity}@${callPosition.entryPrice} vs broker ${callBroker.quantity}@${callBroker.avg_entry_price}`);
      if (!qtyMatch) orphanLegs.push('CALL');
    }
  } else if (callPosition && !callBroker) {
    discrepancies.push(`CALL leg missing on broker: ${callPosition.tradingsymbol}`);
    orphanLegs.push('CALL');
  } else if (!callPosition && callBroker) {
    discrepancies.push(`CALL leg phantom on broker: ${callBroker.tradingsymbol}`);
    orphanLegs.push('CALL');
  }

  // Reconcile put leg
  if (putPosition && putBroker) {
    const qtyMatch = Math.abs(Number(putBroker.quantity)) === putPosition.quantity;
    const priceMatch = Math.abs(Number(putBroker.avg_entry_price) - putPosition.entryPrice) < 0.01;

    if (qtyMatch && priceMatch) {
      putReconciled = true;
    } else {
      discrepancies.push(`PUT leg qty/price mismatch: local ${putPosition.quantity}@${putPosition.entryPrice} vs broker ${putBroker.quantity}@${putBroker.avg_entry_price}`);
      if (!qtyMatch) orphanLegs.push('PUT');
    }
  } else if (putPosition && !putBroker) {
    discrepancies.push(`PUT leg missing on broker: ${putPosition.tradingsymbol}`);
    orphanLegs.push('PUT');
  } else if (!putPosition && putBroker) {
    discrepancies.push(`PUT leg phantom on broker: ${putBroker.tradingsymbol}`);
    orphanLegs.push('PUT');
  }

  return {
    reconciled: callReconciled && putReconciled && discrepancies.length === 0,
    callReconciled,
    putReconciled,
    discrepancies,
    orphanLegs
  };
}

export function calculateStranglePnL(
  callPosition: ActivePosition | null,
  putPosition: ActivePosition | null,
  callCurrentPrice: number,
  putCurrentPrice: number
): { combinedPnL: number; callPnL: number; putPnL: number } {
  let callPnL = 0;
  let putPnL = 0;

  if (callPosition) {
    // Short call: profit when price goes down
    callPnL = (callPosition.entryPrice - callCurrentPrice) * callPosition.quantity;
  }

  if (putPosition) {
    // Short put: profit when price goes up
    putPnL = (putPosition.entryPrice - putCurrentPrice) * putPosition.quantity;
  }

  return {
    combinedPnL: callPnL + putPnL,
    callPnL,
    putPnL
  };
}