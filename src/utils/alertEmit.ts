// src/utils/alertEmit.ts
// Fire-and-forget client alert emission. Never blocks the caller. Dedup is server-side.

import { getTerminalAuthHeaders } from './authSession';

export type AlertSeverity = 'CRITICAL' | 'WARNING' | 'RECOVERY';

export interface AlertEmitInput {
  severity?: AlertSeverity;
  component: string;
  eventCode: string;
  title: string;
  whatHappened?: string;
  impact?: string;
  automaticActionTaken?: string;
  humanActionRequired?: string;
  suggestedFix?: string;
}

const EMIT_URL = '/api/alerts/emit';

let emitQueue: Array<() => void> = [];
let isProcessing = false;

async function processQueue(): Promise<void> {
  if (isProcessing || emitQueue.length === 0) return;
  isProcessing = true;
  while (emitQueue.length > 0) {
    const fn = emitQueue.shift();
    if (fn) fn();
  }
  isProcessing = false;
}

/**
 * Emit an alert to the server pipeline. Fire-and-forget: never throws, never awaits.
 * Server-side IncidentTracker handles dedup/cooldown.
 */
export function emitAlert(input: AlertEmitInput): void {
  const payload = {
    severity: input.severity || 'WARNING',
    component: input.component,
    eventCode: input.eventCode,
    title: input.title.slice(0, 160),
    whatHappened: (input.whatHappened || input.title).slice(0, 400),
    impact: (input.impact || 'Operational visibility.').slice(0, 300),
    automaticActionTaken: (input.automaticActionTaken || 'None.').slice(0, 300),
    humanActionRequired: (input.humanActionRequired || 'Informational.').slice(0, 300),
    suggestedFix: (input.suggestedFix || 'No action required.').slice(0, 300),
  };

  const doEmit = () => {
    fetch(EMIT_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getTerminalAuthHeaders() },
      body: JSON.stringify(payload),
      keepalive: true,
    }).catch(() => {
      // Fire-and-forget: swallow network errors; server dedup handles the rest.
    });
  };

  emitQueue.push(doEmit);
  void processQueue();
}

/** Convenience: reconciliation clean -> unclean transition. */
export function emitReconciliationMismatch(details: string): void {
  emitAlert({
    severity: 'CRITICAL',
    component: 'RECONCILIATION',
    eventCode: 'CLEAN_TO_DIRTY',
    title: 'Reconciliation mismatch detected',
    whatHappened: `Broker/local position mismatch: ${details}`,
    impact: 'LIVE entries are paused until reconciliation recovers.',
    automaticActionTaken: 'AutoTrader LIVE mode blocked; SHADOW continues.',
    humanActionRequired: 'Review positions in the Positions desk and reconcile manually if needed.',
    suggestedFix: 'Wait for automatic recovery or force a fresh sync.',
  });
}

/** Convenience: reconciliation recovered. */
export function emitReconciliationRecovered(): void {
  emitAlert({
    severity: 'RECOVERY',
    component: 'RECONCILIATION',
    eventCode: 'DIRTY_TO_CLEAN',
    title: 'Reconciliation recovered',
    whatHappened: 'Broker/local positions are now in sync.',
    impact: 'LIVE entries re-enabled.',
    automaticActionTaken: 'AutoTrader LIVE gate reopened.',
    humanActionRequired: 'Informational.',
    suggestedFix: 'No action required.',
  });
}

/** Convenience: position exit (SHADOW or LIVE). */
export function emitPositionExit(symbol: string, reason: string, pnl?: number, mode: 'SHADOW' | 'LIVE' = 'SHADOW'): void {
  const pnlStr = typeof pnl === 'number' ? ` (${pnl >= 0 ? '+' : ''}${pnl.toFixed(2)})` : '';
  emitAlert({
    severity: mode === 'LIVE' ? 'WARNING' : 'RECOVERY',
    component: 'POSITION',
    eventCode: 'EXIT',
    title: `${mode} position exited: ${symbol}${pnlStr}`,
    whatHappened: `Closed ${symbol} — ${reason}.`,
    impact: `${mode} position removed from active book.`,
    automaticActionTaken: 'Exit order dispatched and reconciled.',
    humanActionRequired: 'Verify fill in broker if LIVE.',
    suggestedFix: 'No action required.',
  });
}

/** Convenience: meaningful realized P&L threshold crossed. */
export function emitRealizedPnLThreshold(pnl: number, threshold: number): void {
  const isLoss = pnl < 0;
  emitAlert({
    severity: isLoss ? 'WARNING' : 'RECOVERY',
    component: 'PNL',
    eventCode: isLoss ? 'LOSS_THRESHOLD' : 'GAIN_THRESHOLD',
    title: `Realized P&L ${isLoss ? 'loss' : 'gain'} threshold: ${pnl >= 0 ? '+' : ''}${pnl.toFixed(2)}`,
    whatHappened: `Session realized P&L crossed ${isLoss ? 'loss' : 'gain'} threshold of ${threshold >= 0 ? '+' : ''}${threshold.toFixed(2)}.`,
    impact: isLoss ? 'Approaching daily loss limit.' : 'Session profit target reached.',
    automaticActionTaken: isLoss ? 'Risk governor monitoring.' : 'None.',
    humanActionRequired: isLoss ? 'Review risk exposure and consider reducing size.' : 'Informational.',
    suggestedFix: isLoss ? 'Reduce position size or halt AutoTrader if limit nears.' : 'No action required.',
  });
}

/** Convenience: kill switch activation. */
export function emitKillSwitchActivated(positionCount: number): void {
  emitAlert({
    severity: 'CRITICAL',
    component: 'RISK',
    eventCode: 'KILL_SWITCH',
    title: 'Emergency kill-switch activated',
    whatHappened: `Operator triggered emergency stop for ${positionCount} position(s).`,
    impact: 'All automated and manual entries halted. Exit orders dispatched.',
    automaticActionTaken: 'AutoTrader stopped; market square-off orders sent for all open positions.',
    humanActionRequired: 'Confirm all positions are flat in broker. Do not resume until reviewed.',
    suggestedFix: 'Verify broker positions; resolve any orphan orders before re-enabling.',
  });
}

/** Convenience: auth/operator action required (e.g., session expired, re-arm needed). */
export function emitAuthActionRequired(context: string): void {
  emitAlert({
    severity: 'WARNING',
    component: 'AUTH',
    eventCode: 'OPERATOR_ACTION',
    title: 'Operator action required',
    whatHappened: context,
    impact: 'Automated trading may be paused or unable to place LIVE orders.',
    automaticActionTaken: 'None.',
    humanActionRequired: 'Sign in, re-arm LIVE, or complete the required step.',
    suggestedFix: 'Open the terminal and follow the on-screen prompt.',
  });
}

/** Convenience: runtime verification failure. */
export function emitRuntimeVerificationFailure(recipeId: string, checkId: string, reason: string): void {
  emitAlert({
    severity: 'WARNING',
    component: 'VERIFICATION',
    eventCode: 'RECIPE_FAILED',
    title: `Runtime verification failed: ${recipeId}`,
    whatHappened: `Check "${checkId}" did not pass: ${reason}`,
    impact: 'Recipe remains FIXED_UNVERIFIED; cannot promote to VERIFIED.',
    automaticActionTaken: 'Passive observer will retry during next market session.',
    humanActionRequired: 'Review the verification panel for details and re-run if configuration changed.',
    suggestedFix: 'Ensure Alpaca credentials, feed entitlements, and market hours are correct.',
  });
}

/** Convenience: runtime verification passed (promotion). */
export function emitRuntimeVerificationPromoted(recipeId: string, level: string): void {
  emitAlert({
    severity: 'RECOVERY',
    component: 'VERIFICATION',
    eventCode: 'RECIPE_PROMOTED',
    title: `Runtime verification promoted: ${recipeId}`,
    whatHappened: `Recipe achieved ${level} with genuine multi-session evidence.`,
    impact: 'Recipe is now VERIFIED in the deployed environment.',
    automaticActionTaken: 'Promotion recorded; no further runs required unless regression.',
    humanActionRequired: 'Informational.',
    suggestedFix: 'No action required.',
  });
}