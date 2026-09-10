// src/utils/strangle/strangleRollExit.ts
// Sequential single-leg rolling and closing for strangle management

export interface RollOrder {
  legSymbol: string;
  legType: 'CALL' | 'PUT';
  action: 'BUY_TO_CLOSE' | 'SELL_TO_OPEN';
  quantity: number;
  limitPrice: number;
  orderId?: string;
  status: 'PENDING' | 'SUBMITTED' | 'FILLED' | 'REJECTED' | 'TIMEOUT';
  timestamp: number;
}

export interface StrangleRollState {
  callLeg: RollOrder | null;
  putLeg: RollOrder | null;
  phase: 'IDLE' | 'ROLLING_CALL' | 'ROLLING_PUT' | 'CLOSING_CALL' | 'CLOSING_PUT' | 'COMPLETE' | 'ORPHAN_RECOVERY';
  orphanLeg?: 'CALL' | 'PUT';
  orphanReason?: string;
}

const ROLL_LIVE_ARMED = false; // Fail-closed: live rolling disabled by default
const OPEN_ORPHAN_TIMEOUT_MS = 3000;

export function createRollOrders(
  currentCall: { symbol: string; quantity: number; currentPrice: number },
  currentPut: { symbol: string; quantity: number; currentPrice: number },
  newCallStrike: number,
  newPutStrike: number,
  callQuote: any,
  putQuote: any,
  tradingMode: 'SHADOW' | 'LIVE'
): StrangleRollState {
  // In live mode, rolling is disabled unless explicitly armed
  if (tradingMode === 'LIVE' && !ROLL_LIVE_ARMED) {
    return {
      callLeg: null,
      putLeg: null,
      phase: 'IDLE',
      orphanReason: 'Live rolling disabled (ROLL_LIVE_ARMED = false)'
    };
  }

  const callRoll: RollOrder = {
    legSymbol: currentCall.symbol,
    legType: 'CALL',
    action: 'BUY_TO_CLOSE',
    quantity: currentCall.quantity,
    limitPrice: currentCall.currentPrice,
    status: 'PENDING',
    timestamp: Date.now()
  };

  const putRoll: RollOrder = {
    legSymbol: currentPut.symbol,
    legType: 'PUT',
    action: 'BUY_TO_CLOSE',
    quantity: currentPut.quantity,
    limitPrice: currentPut.currentPrice,
    status: 'PENDING',
    timestamp: Date.now()
  };

  return {
    callLeg: callRoll,
    putLeg: putRoll,
    phase: 'ROLLING_CALL'
  };
}

export function processRollFill(
  state: StrangleRollState,
  filledLeg: 'CALL' | 'PUT',
  fillPrice: number
): StrangleRollState {
  const newState = { ...state };

  if (filledLeg === 'CALL' && newState.callLeg) {
    newState.callLeg = { ...newState.callLeg, status: 'FILLED', limitPrice: fillPrice };
    newState.phase = 'ROLLING_PUT';
  } else if (filledLeg === 'PUT' && newState.putLeg) {
    newState.putLeg = { ...newState.putLeg, status: 'FILLED', limitPrice: fillPrice };
    newState.phase = 'COMPLETE';
  }

  return newState;
}

export function checkRollOrphanTimeout(state: StrangleRollState): StrangleRollState {
  const now = Date.now();
  const newState = { ...state };

  // GGMD-06: a timeout NEVER fabricates a fill. A SUBMITTED leg whose deadline
  // elapsed is marked TIMEOUT and escalates to orphan recovery; only a later
  // confirmed broker state (fill/cancel/reject) advances it.
  if (newState.callLeg && newState.callLeg.status === 'SUBMITTED' && now - newState.callLeg.timestamp > OPEN_ORPHAN_TIMEOUT_MS) {
    newState.phase = 'ORPHAN_RECOVERY';
    newState.orphanLeg = 'CALL';
    newState.orphanReason = 'ORPHAN_TIMEOUT: Call leg submitted but unconfirmed at deadline — broker state must be probed.';
    newState.callLeg = { ...newState.callLeg, status: 'TIMEOUT' };
  }

  if (newState.putLeg && newState.putLeg.status === 'SUBMITTED' && now - newState.putLeg.timestamp > OPEN_ORPHAN_TIMEOUT_MS) {
    newState.phase = 'ORPHAN_RECOVERY';
    newState.orphanLeg = 'PUT';
    newState.orphanReason = 'ORPHAN_TIMEOUT: Put leg submitted but unconfirmed at deadline — broker state must be probed.';
    newState.putLeg = { ...newState.putLeg, status: 'TIMEOUT' };
  }

  return newState;
}

/**
 * GGMD-06: normalize a raw Alpaca order status into a typed broker leg state.
 * Unknown or partial status is NOT a completed fill.
 */
export type BrokerLegState = 'UNKNOWN' | 'PENDING' | 'FILLED' | 'CANCELLED' | 'REJECTED';

export function normalizeBrokerLegState(raw: unknown): BrokerLegState {
  if (typeof raw !== 'string') return 'UNKNOWN';
  const s = raw.trim().toUpperCase();
  if (s === 'FILLED' || s === 'FILL' || s === 'EXECUTED') return 'FILLED';
  if (s === 'CANCELED' || s === 'CANCELLED') return 'CANCELLED';
  if (s === 'REJECTED' || s === 'REJECT') return 'REJECTED';
  if (['NEW', 'ACCEPTED', 'ACCEPTED_FOR_BIDDING', 'PENDING_NEW', 'PARTIALLY_FILLED', 'SUBMITTED', 'PENDING', 'HELD'].includes(s)) return 'PENDING';
  return 'UNKNOWN';
}

export interface RollRecoveryDecision {
  action: 'COMPLETE' | 'UNWIND' | 'ESCALATE' | 'NONE';
  reason: string;
}

/**
 * GGMD-06: resolve an orphaned leg against CONFIRMED sibling broker state.
 *  - sibling FILLED  -> the pair reconciled; no unwind.
 *  - sibling CANCELLED/REJECTED -> safe to unwind the (actually filled) orphan leg.
 *  - sibling PENDING/UNKNOWN -> escalate; never act on a guessed state.
 */
export function resolveRollRecoveryFromBrokerState(
  state: StrangleRollState,
  siblingState: BrokerLegState
): RollRecoveryDecision {
  if (state.phase !== 'ORPHAN_RECOVERY') return { action: 'NONE', reason: 'No orphan recovery in progress.' };
  if (siblingState === 'FILLED') {
    return { action: 'COMPLETE', reason: 'Sibling fill confirmed — pair reconciled, no unwind required.' };
  }
  if (siblingState === 'CANCELLED' || siblingState === 'REJECTED') {
    return { action: 'UNWIND', reason: 'Sibling confirmed cancelled/rejected — safe to flatten the filled orphan leg.' };
  }
  return { action: 'ESCALATE', reason: 'Sibling state unconfirmed — escalate for manual review, do not fabricate a fill.' };
}

export function createOrphanUnwindOrder(state: StrangleRollState): RollOrder | null {
  if (state.phase !== 'ORPHAN_RECOVERY' || !state.orphanLeg) return null;

  const orphanLeg = state.orphanLeg === 'CALL' ? state.callLeg : state.putLeg;
  if (!orphanLeg) return null;

  return {
    ...orphanLeg,
    action: 'BUY_TO_CLOSE', // Unwind the filled leg
    status: 'PENDING',
    timestamp: Date.now()
  };
}

export function allowSingleLegCloseWithOverride(
  state: StrangleRollState,
  legToClose: 'CALL' | 'PUT',
  operatorConfirmed: boolean
): RollOrder | null {
  if (!operatorConfirmed) return null;

  const leg = legToClose === 'CALL' ? state.callLeg : state.putLeg;
  if (!leg) return null;

  return {
    ...leg,
    action: 'BUY_TO_CLOSE',
    status: 'PENDING',
    timestamp: Date.now()
  };
}