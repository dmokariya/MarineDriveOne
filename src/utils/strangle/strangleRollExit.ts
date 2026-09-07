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

  if (newState.callLeg && newState.callLeg.status === 'SUBMITTED' && now - newState.callLeg.timestamp > OPEN_ORPHAN_TIMEOUT_MS) {
    if (!newState.putLeg || newState.putLeg.status !== 'FILLED') {
      newState.phase = 'ORPHAN_RECOVERY';
      newState.orphanLeg = 'CALL';
      newState.orphanReason = 'ORPHAN_UNWIND_TRIGGERED: Call leg filled, put leg timeout/reject';
      newState.callLeg = { ...newState.callLeg, status: 'FILLED' }; // Mark as filled to trigger unwind
    }
  }

  if (newState.putLeg && newState.putLeg.status === 'SUBMITTED' && now - newState.putLeg.timestamp > OPEN_ORPHAN_TIMEOUT_MS) {
    if (!newState.callLeg || newState.callLeg.status !== 'FILLED') {
      newState.phase = 'ORPHAN_RECOVERY';
      newState.orphanLeg = 'PUT';
      newState.orphanReason = 'ORPHAN_UNWIND_SIBLING_REJECTED: Put leg filled, call leg timeout/reject';
      newState.putLeg = { ...newState.putLeg, status: 'FILLED' };
    }
  }

  return newState;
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