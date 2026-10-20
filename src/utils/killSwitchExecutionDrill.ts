import type { ActivePosition, TradeOrder } from '../types';

export interface EmergencyStopExecutionPlan {
  cancelledOrderIds: string[];
  squareOffOrders: Array<{
    positionId: string;
    symbol: string;
    exchange: string;
    direction: 'BUY' | 'SELL';
    quantity: number;
    orderType: 'MARKET';
    mode: 'SHADOW' | 'LIVE';
  }>;
  autoTraderHalted: boolean;
  killSwitchEngaged: boolean;
  timestampMs: number;
  summary: string;
}

/**
 * Plans and verifies the emergency kill-switch execution:
 * 1. Halts autonomous scanner loops immediately.
 * 2. Cancels all pending/unfilled broker limit orders to prevent delayed fills.
 * 3. Dispatches market square-offs for all open positions.
 */
export function planEmergencyStopExecution(params: {
  openPositions: ActivePosition[];
  pendingOrders: TradeOrder[];
  nowMs?: number;
}): EmergencyStopExecutionPlan {
  const { openPositions, pendingOrders, nowMs = Date.now() } = params;

  // 1. Cancel all unfilled orders (PENDING, OPEN, TRIGGER_PENDING, or any non-terminal
  // in-flight state). Terminal orders (FILLED/REJECTED/CANCELLED/EXPIRED/EXITED) are
  // excluded so we never attempt to withdraw completed orders.
  const TERMINAL_STATUSES = new Set(['FILLED', 'REJECTED', 'CANCELLED', 'EXPIRED', 'EXITED']);
  const cancellableOrders = pendingOrders.filter(
    (o) => !TERMINAL_STATUSES.has(o.status)
  );
  const cancelledOrderIds = cancellableOrders.map((o) => o.id);

  // 2. Square off all open positions with opposite direction market orders
  const openLiveAndShadow = openPositions.filter((p) => p.status === 'OPEN');
  const squareOffOrders = openLiveAndShadow.map((p) => ({
    positionId: p.id,
    symbol: p.tradingsymbol || p.symbol,
    exchange: p.exchange || 'NASDAQ',
    direction: (p.direction === 'BUY' ? 'SELL' : 'BUY') as 'BUY' | 'SELL',
    quantity: Math.abs(p.quantity),
    orderType: 'MARKET' as const,
    mode: p.mode
  }));

  const summary = `EMERGENCY STOP EXECUTED: Halted auto-trader, cancelled ${cancelledOrderIds.length} pending orders, dispatched ${squareOffOrders.length} square-off orders.`;

  return {
    cancelledOrderIds,
    squareOffOrders,
    autoTraderHalted: true,
    killSwitchEngaged: true,
    timestampMs: nowMs,
    summary
  };
}

/** Evaluates whether new signal execution is blocked by the kill switch. */
export function isExecutionPermittedUnderKillSwitch(killSwitchEngaged: boolean): {
  permitted: boolean;
  reason?: string;
} {
  if (killSwitchEngaged) {
    return {
      permitted: false,
      reason: 'Execution blocked: Emergency kill-switch is engaged. All trading is halted.'
    };
  }
  return { permitted: true };
}
