// server/guardianState.ts
// PURE Session Guardian state model (US/Alpaca-adapted). No I/O. One health state per
// component plus an overall derived state. Used by the server guardian cycle and the
// diagnostics surface.

export const GUARDIAN_COMPONENTS = [
  'BACKEND',
  'TERMINAL_AUTH',
  'ALPACA_AUTH',
  'ALPACA_REST',
  'ALPACA_STREAM',
  'BROKER_RECONCILIATION',
  'POSITION_GUARDIAN',
  'RISK_STATE',
  'PERSISTENCE',
  'EVIDENCE_PIPELINE',
  'LEARNING_PIPELINE',
  'OPERATOR_UI'
] as const;
export type GuardianComponent = (typeof GUARDIAN_COMPONENTS)[number];

export type ComponentStatus = 'HEALTHY' | 'DEGRADED' | 'RECONNECTING' | 'FAILED' | 'AUTH_REQUIRED' | 'UNKNOWN';
export type OverallState = 'READY' | 'DEGRADED' | 'NOT_READY' | 'AUTH_REQUIRED';

/** Components whose failure blocks safe operation entirely. */
export const CRITICAL_COMPONENTS: readonly GuardianComponent[] = [
  'BACKEND', 'RISK_STATE', 'POSITION_GUARDIAN', 'PERSISTENCE', 'EVIDENCE_PIPELINE'
];

export interface ComponentState {
  component: GuardianComponent;
  status: ComponentStatus;
  lastSuccessAtMs: number | null;
  lastFailureAtMs: number | null;
  lastError: string | null;
  consecutiveFailures: number;
  recoveryState: 'IDLE' | 'ATTEMPTING' | 'RECOVERED' | 'EXHAUSTED';
  humanActionRequired: string | null;
}

export function makeComponentState(component: GuardianComponent, status: ComponentStatus = 'UNKNOWN'): ComponentState {
  return {
    component,
    status,
    lastSuccessAtMs: null,
    lastFailureAtMs: null,
    lastError: null,
    consecutiveFailures: 0,
    recoveryState: 'IDLE',
    humanActionRequired: null
  };
}

/**
 * Overall state. AUTH_REQUIRED dominates (a genuine broker auth rejection), then any
 * critical FAILED -> NOT_READY, then any non-healthy -> DEGRADED, else READY.
 */
export function deriveOverallState(states: readonly ComponentState[]): OverallState {
  const byComponent = new Map(states.map((s) => [s.component, s]));
  const alpacaAuth = byComponent.get('ALPACA_AUTH');
  if (alpacaAuth?.status === 'AUTH_REQUIRED') return 'AUTH_REQUIRED';

  for (const component of CRITICAL_COMPONENTS) {
    if (byComponent.get(component)?.status === 'FAILED') return 'NOT_READY';
  }
  if (states.some((s) => s.status !== 'HEALTHY')) return 'DEGRADED';
  return 'READY';
}

/**
 * Classify a broker REST/transport probe result. A timeout/5xx/DNS/network error is
 * NEVER an auth rejection — only an authoritative auth response is.
 */
export function classifyBrokerProbe(result: 'OK' | 'AUTH_REJECTED' | 'TRANSPORT_ERROR' | 'RATE_LIMITED'): {
  status: ComponentStatus;
  authRequired: boolean;
} {
  switch (result) {
    case 'OK': return { status: 'HEALTHY', authRequired: false };
    case 'AUTH_REJECTED': return { status: 'AUTH_REQUIRED', authRequired: true };
    case 'RATE_LIMITED': return { status: 'DEGRADED', authRequired: false };
    case 'TRANSPORT_ERROR': return { status: 'RECONNECTING', authRequired: false };
  }
}

/** Market-hours-aware staleness: a quiet socket when the market is closed is NOT stale. */
export function isMarketDataStale(lastTickAtMs: number | null, nowMs: number, marketOpen: boolean, staleAfterMs = 60_000): boolean {
  if (!marketOpen) return false;
  if (lastTickAtMs === null) return true;
  return nowMs - lastTickAtMs > staleAfterMs;
}

/** Operator UI is only DISCONNECTED when the last heartbeat is older than the threshold. */
export function operatorUiStatus(lastHeartbeatAtMs: number | null, nowMs: number, staleAfterMs = 30_000): ComponentStatus {
  if (lastHeartbeatAtMs === null) return 'DEGRADED';
  return nowMs - lastHeartbeatAtMs > staleAfterMs ? 'DEGRADED' : 'HEALTHY';
}
