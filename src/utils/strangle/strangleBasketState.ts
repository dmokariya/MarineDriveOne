// src/utils/strangle/strangleBasketState.ts
// @deprecated (MD-EDGE-AUDIT-2026-10-08) UNWIRED — zero importers. Quarantined:
// see docs/DEAD_CODE_QUARANTINE.md. Do not delete or wire without a decision.
// Multi-leg order state machine for strangle/straddle deployment

export type BasketState =
  | 'PREFLIGHT'
  | 'SUBMITTING'
  | 'PENDING_FILL'
  | 'PARTIALLY_FILLED'
  | 'RECONCILED_ACTIVE'
  | 'EXITING'
  | 'CLOSED'
  | 'RECOVERY_REQUIRED';

export interface BasketLeg {
  symbol: string;
  legType: 'CALL' | 'PUT';
  side: 'BUY' | 'SELL';
  quantity: number;
  limitPrice: number;
  orderId?: string;
  filledQuantity: number;
  avgFillPrice: number;
  status: 'PENDING' | 'PARTIAL' | 'FILLED' | 'REJECTED' | 'CANCELLED';
}

export interface StrangleBasket {
  id: string;
  comboGroupId: string;
  underlying: string;
  state: BasketState;
  callLeg: BasketLeg;
  putLeg: BasketLeg;
  createdAt: number;
  updatedAt: number;
  submittedAt?: number;
  filledAt?: number;
  closedAt?: number;
  recoveryReason?: string;
}

export const OPEN_ORPHAN_TIMEOUT_MS = 3000;

export function createStrangleBasket(
  comboGroupId: string,
  underlying: string,
  callSymbol: string,
  putSymbol: string,
  callQuantity: number,
  putQuantity: number,
  callLimitPrice: number,
  putLimitPrice: number
): StrangleBasket {
  return {
    id: `BASKET_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`,
    comboGroupId,
    underlying,
    state: 'PREFLIGHT',
    callLeg: {
      symbol: callSymbol,
      legType: 'CALL',
      side: 'SELL',
      quantity: callQuantity,
      limitPrice: callLimitPrice,
      filledQuantity: 0,
      avgFillPrice: 0,
      status: 'PENDING'
    },
    putLeg: {
      symbol: putSymbol,
      legType: 'PUT',
      side: 'SELL',
      quantity: putQuantity,
      limitPrice: putLimitPrice,
      filledQuantity: 0,
      avgFillPrice: 0,
      status: 'PENDING'
    },
    createdAt: Date.now(),
    updatedAt: Date.now()
  };
}

export function transitionBasketState(
  basket: StrangleBasket,
  newState: BasketState,
  reason?: string
): StrangleBasket {
  const validTransitions: Record<BasketState, BasketState[]> = {
    PREFLIGHT: ['SUBMITTING', 'CLOSED'],
    SUBMITTING: ['PENDING_FILL', 'RECOVERY_REQUIRED', 'CLOSED'],
    PENDING_FILL: ['PARTIALLY_FILLED', 'RECONCILED_ACTIVE', 'RECOVERY_REQUIRED', 'CLOSED'],
    PARTIALLY_FILLED: ['RECONCILED_ACTIVE', 'RECOVERY_REQUIRED', 'CLOSED'],
    RECONCILED_ACTIVE: ['EXITING', 'RECOVERY_REQUIRED', 'CLOSED'],
    EXITING: ['CLOSED', 'RECOVERY_REQUIRED'],
    RECOVERY_REQUIRED: ['CLOSED'],
    CLOSED: []
  };

  if (!validTransitions[basket.state].includes(newState)) {
    throw new Error(`Invalid state transition: ${basket.state} -> ${newState}`);
  }

  return {
    ...basket,
    state: newState,
    updatedAt: Date.now(),
    recoveryReason: newState === 'RECOVERY_REQUIRED' ? reason : basket.recoveryReason,
    submittedAt: newState === 'SUBMITTING' ? Date.now() : basket.submittedAt,
    filledAt: newState === 'RECONCILED_ACTIVE' ? Date.now() : basket.filledAt,
    closedAt: newState === 'CLOSED' ? Date.now() : basket.closedAt
  };
}

export function updateLegFill(
  basket: StrangleBasket,
  legType: 'CALL' | 'PUT',
  fillQuantity: number,
  fillPrice: number,
  orderId: string
): StrangleBasket {
  const leg = legType === 'CALL' ? basket.callLeg : basket.putLeg;
  const newFilledQty = leg.filledQuantity + fillQuantity;
  const newAvgPrice = leg.filledQuantity === 0
    ? fillPrice
    : ((leg.avgFillPrice * leg.filledQuantity) + (fillPrice * fillQuantity)) / newFilledQty;

  const newLeg: BasketLeg = {
    ...leg,
    filledQuantity: newFilledQty,
    avgFillPrice: newAvgPrice,
    orderId,
    status: newFilledQty >= leg.quantity ? 'FILLED' : 'PARTIAL'
  };

  const bothFilled = basket.callLeg.filledQuantity >= basket.callLeg.quantity &&
    basket.putLeg.filledQuantity >= basket.putLeg.quantity;
  const oneFilled = basket.callLeg.filledQuantity >= basket.callLeg.quantity ||
    basket.putLeg.filledQuantity >= basket.putLeg.quantity;

  let newState = basket.state;
  if (bothFilled) {
    newState = 'RECONCILED_ACTIVE';
  } else if (oneFilled && basket.state === 'PENDING_FILL') {
    newState = 'PARTIALLY_FILLED';
  }

  return transitionBasketState({
    ...basket,
    callLeg: legType === 'CALL' ? newLeg : basket.callLeg,
    putLeg: legType === 'PUT' ? newLeg : basket.putLeg
  }, newState);
}

export function checkOrphanTimeout(basket: StrangleBasket): StrangleBasket {
  if (basket.state !== 'PARTIALLY_FILLED') return basket;

  const now = Date.now();
  const callStale = basket.callLeg.status === 'PARTIAL' && now - basket.updatedAt > OPEN_ORPHAN_TIMEOUT_MS;
  const putStale = basket.putLeg.status === 'PARTIAL' && now - basket.updatedAt > OPEN_ORPHAN_TIMEOUT_MS;

  if (callStale || putStale) {
    return transitionBasketState(basket, 'RECOVERY_REQUIRED', `Orphan timeout: ${callStale ? 'CALL' : ''} ${putStale ? 'PUT' : ''}`);
  }

  return basket;
}