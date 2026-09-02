// src/utils/dualOrderHandler.ts
// Robust Execution and Partial-Fill Recovery for Dual Combos (Shadow & Live)
// Indian Markets F&O: CE + PE Strangles/Straddles

export interface DualLegExecutionResult {
  leg: 'CALL' | 'PUT';
  symbol: string;
  orderId?: string;
  status: 'FILLED' | 'REJECTED' | 'FAILED' | 'PENDING';
  fillPrice?: number;
  quantity?: number;
  message?: string;
}

export interface DualComboExecutionOutcome {
  success: boolean;
  comboStatus: 'COMPLETE' | 'FIRST_LEG_REJECTED' | 'PARTIAL_SECOND_LEG_FAILED' | 'UNAVAILABLE';
  callLeg: DualLegExecutionResult;
  putLeg: DualLegExecutionResult;
  userMessage: string;
  isPartial: boolean;
  unpairedLeg?: 'CALL' | 'PUT';
  unpairedSymbol?: string;
}

/**
 * Validates whether a dual combo execution succeeded, stopped on first leg, or resulted in a partial fill.
 */
export function evaluateDualShadowExecution(
  callSuccess: boolean,
  putSuccess: boolean,
  callSymbol: string,
  putSymbol: string
): DualComboExecutionOutcome {
  if (!callSuccess) {
    return {
      success: false,
      comboStatus: 'FIRST_LEG_REJECTED',
      callLeg: {
        leg: 'CALL',
        symbol: callSymbol,
        status: 'REJECTED',
        message: `Call leg ${callSymbol} was rejected or blocked by risk gates.`
      },
      putLeg: {
        leg: 'PUT',
        symbol: putSymbol,
        status: 'FAILED',
        message: `Put leg ${putSymbol} was NOT sent because first leg failed.`
      },
      userMessage: `⛔ Dual shadow combo stopped: call leg ${callSymbol} was not executed, so the put leg was not sent.`,
      isPartial: false
    };
  }

  if (!putSuccess) {
    return {
      success: false,
      comboStatus: 'PARTIAL_SECOND_LEG_FAILED',
      callLeg: {
        leg: 'CALL',
        symbol: callSymbol,
        status: 'FILLED',
        message: `Call leg ${callSymbol} filled.`
      },
      putLeg: {
        leg: 'PUT',
        symbol: putSymbol,
        status: 'REJECTED',
        message: `Put leg ${putSymbol} failed or was rejected.`
      },
      userMessage: `⚠️ PARTIAL SHADOW COMBO: call leg ${callSymbol} executed but put leg ${putSymbol} failed. Review/close the unpaired shadow call position.`,
      isPartial: true,
      unpairedLeg: 'CALL',
      unpairedSymbol: callSymbol
    };
  }

  return {
    success: true,
    comboStatus: 'COMPLETE',
    callLeg: {
      leg: 'CALL',
      symbol: callSymbol,
      status: 'FILLED'
    },
    putLeg: {
      leg: 'PUT',
      symbol: putSymbol,
      status: 'FILLED'
    },
    userMessage: `✓ Dual shadow combo executed and acknowledged: ${callSymbol} + ${putSymbol}.`,
    isPartial: false
  };
}

/**
 * Helper to determine live dual order execution sequence and recovery advice.
 */
export function evaluateDualLiveExecution(
  callOrder: { success: boolean; orderId?: string; message?: string },
  putOrder: { success: boolean; orderId?: string; message?: string },
  callSymbol: string,
  putSymbol: string
): DualComboExecutionOutcome {
  if (!callOrder.success) {
    return {
      success: false,
      comboStatus: 'FIRST_LEG_REJECTED',
      callLeg: {
        leg: 'CALL',
        symbol: callSymbol,
        status: 'REJECTED',
        message: callOrder.message || 'Call leg broker placement failed.'
      },
      putLeg: {
        leg: 'PUT',
        symbol: putSymbol,
        status: 'FAILED',
        message: 'Put leg withheld to prevent naked unhedged position.'
      },
      userMessage: `⛔ Live Dual Combo Aborted: First leg (${callSymbol}) was rejected by Zerodha (${callOrder.message || 'Error'}). Second leg (${putSymbol}) was withheld.`,
      isPartial: false
    };
  }

  if (!putOrder.success) {
    return {
      success: false,
      comboStatus: 'PARTIAL_SECOND_LEG_FAILED',
      callLeg: {
        leg: 'CALL',
        symbol: callSymbol,
        orderId: callOrder.orderId,
        status: 'PENDING',
        message: `Broker Order ID: ${callOrder.orderId} (submitted, fill confirmation pending)`
      },
      putLeg: {
        leg: 'PUT',
        symbol: putSymbol,
        status: 'REJECTED',
        message: putOrder.message || 'Put leg broker placement failed.'
      },
      userMessage: `⚠️ PARTIAL LIVE COMBO WARNING: Call leg ${callSymbol} sent to broker (ID: ${callOrder.orderId}) but Put leg ${putSymbol} failed (${putOrder.message || 'Rejected'}). Immediately manage or hedge the unpaired ${callSymbol} position!`,
      isPartial: true,
      unpairedLeg: 'CALL',
      unpairedSymbol: callSymbol
    };
  }

  return {
    success: true,
    comboStatus: 'COMPLETE',
    callLeg: {
      leg: 'CALL',
      symbol: callSymbol,
      orderId: callOrder.orderId,
      status: 'PENDING',
      message: `Broker Order ID: ${callOrder.orderId} (submitted, fill confirmation pending)`
    },
    putLeg: {
      leg: 'PUT',
      symbol: putSymbol,
      orderId: putOrder.orderId,
      status: 'PENDING',
      message: `Broker Order ID: ${putOrder.orderId} (submitted, fill confirmation pending)`
    },
    userMessage: `✓ Dual live combo acknowledged by Zerodha: ${callSymbol} (ID: ${callOrder.orderId}) + ${putSymbol} (ID: ${putOrder.orderId}). Confirming execution status.`,
    isPartial: false
  };
}
