// server/sessionGuardian.ts
// Server-side Session Guardian (US/Alpaca-adapted). Request/cycle driven (no fake
// setInterval): run by /api/guardian/cycle (e.g. a free Cloud Scheduler job) and by
// /api/guardian/status.
//
// It maintains independent component health, derives one overall state, and emits ONE
// incident event per meaningful transition. Incident dedupe/cooldown/escalation/recovery
// is handled by the injected emitter.
//
// It NEVER places orders, changes risk, or touches trading rules. It only OBSERVES and
// ALERTS; recovery actions are limited to what the existing architecture already does.

import {
  CRITICAL_COMPONENTS,
  deriveOverallState,
  makeComponentState,
  classifyBrokerProbe,
  isMarketDataStale,
  operatorUiStatus,
  type ComponentState,
  type ComponentStatus,
  type GuardianComponent,
  type OverallState
} from './guardianState.js';
import type { AlertEvent } from './alertIncidentTracker.js';

export interface GuardianDeps {
  nowMs: () => number;
  marketOpen: boolean;
  backendHealthy: boolean;
  terminalAuthConfigured: boolean;
  alpacaSessionPresent: boolean;
  /** Result of the lightest authenticated REST probe, or NOT_RUN. */
  alpacaProbe: 'OK' | 'AUTH_REJECTED' | 'TRANSPORT_ERROR' | 'RATE_LIMITED' | 'NOT_RUN';
  /** `transportUp` is true when the socket is authenticated/subscribed even if quiet. */
  alpacaStream: { connected: boolean; lastTickAtMs: number | null; transportUp?: boolean };
  reconciliation: { lastAttemptAtMs: number | null; lastSuccessAtMs: number | null; tradingAllowed: boolean | null; discrepancies: number };
  livePositionCount: number;
  riskStateAvailable: boolean;
  killSwitchActive: boolean | null;
  persistence: { serverStorageMode: string; durabilityAtRisk: boolean };
  evidencePipelineOk: boolean;
  learningPipelineOk: boolean;
  /** Injected so tests can capture events instead of delivering them. */
  emitEvent: (event: AlertEvent) => void;
}

export interface GuardianReport {
  overall: OverallState;
  components: ComponentState[];
  lastCycleAtMs: number | null;
  operatorUi: { status: ComponentStatus; lastHeartbeatAtMs: number | null; identity: string | null };
}

const nowIso = (ms: number) => new Date(ms).toISOString();

export class SessionGuardian {
  private components = new Map<GuardianComponent, ComponentState>();
  private lastCycleAtMs: number | null = null;
  private heartbeatAtMs: number | null = null;
  private heartbeatIdentity: string | null = null;

  recordOperatorHeartbeat(identity: string, atMs: number): void {
    this.heartbeatAtMs = atMs;
    this.heartbeatIdentity = identity;
  }

  private set(component: GuardianComponent, status: ComponentStatus, opts: { ok?: boolean; error?: string | null; humanAction?: string | null; recovery?: ComponentState['recoveryState'] } = {}): ComponentState {
    const prev = this.components.get(component) ?? makeComponentState(component);
    const now = this.lastCycleAtMs ?? Date.now();
    const next: ComponentState = {
      ...prev,
      component,
      status,
      lastSuccessAtMs: opts.ok ? now : prev.lastSuccessAtMs,
      lastFailureAtMs: opts.ok ? prev.lastFailureAtMs : (status === 'HEALTHY' ? prev.lastFailureAtMs : now),
      lastError: opts.error ?? (status === 'HEALTHY' ? null : prev.lastError),
      consecutiveFailures: status === 'HEALTHY' ? 0 : prev.consecutiveFailures + 1,
      recoveryState: opts.recovery ?? (status === 'HEALTHY' ? (prev.consecutiveFailures > 0 ? 'RECOVERED' : 'IDLE') : 'ATTEMPTING'),
      humanActionRequired: opts.humanAction ?? (status === 'HEALTHY' ? null : prev.humanActionRequired)
    };
    this.components.set(component, next);
    return next;
  }

  private emitIfNotable(prev: ComponentState | undefined, next: ComponentState, deps: GuardianDeps, message: { title: string; whatHappened: string; impact: string; automatic: string; human: string; fix: string }): void {
    const wasHealthy = !prev || prev.status === 'HEALTHY';
    const isHealthy = next.status === 'HEALTHY';
    const now = deps.nowMs();

    if (!isHealthy) {
      const severity: AlertEvent['severity'] =
        next.status === 'AUTH_REQUIRED' || (CRITICAL_COMPONENTS.includes(next.component) && next.status === 'FAILED')
          ? 'CRITICAL'
          : 'WARNING';
      deps.emitEvent({
        severity,
        component: next.component,
        eventCode: next.status,
        title: message.title,
        whatHappened: message.whatHappened,
        impact: message.impact,
        automaticActionTaken: message.automatic,
        humanActionRequired: message.human,
        suggestedFix: message.fix,
        occurredAtMs: now
      });
      return;
    }
    if (!wasHealthy && prev) {
      deps.emitEvent({
        severity: 'RECOVERY',
        component: next.component,
        eventCode: prev.status,
        title: `${next.component} recovered`,
        whatHappened: `${next.component} is HEALTHY again`,
        impact: 'none',
        automaticActionTaken: 'recovery detected',
        humanActionRequired: 'none',
        suggestedFix: 'none',
        occurredAtMs: now
      });
    }
  }

  runCycle(deps: GuardianDeps): GuardianReport {
    const now = deps.nowMs();
    this.lastCycleAtMs = now;

    const probe = classifyBrokerProbe(deps.alpacaProbe === 'NOT_RUN' ? 'OK' : deps.alpacaProbe);

    const defs: Array<{ component: GuardianComponent; status: ComponentStatus; msg: { title: string; whatHappened: string; impact: string; automatic: string; human: string; fix: string } }> = [
      {
        component: 'BACKEND',
        status: deps.backendHealthy ? 'HEALTHY' : 'FAILED',
        msg: { title: 'Backend unhealthy', whatHappened: 'the server health check failed', impact: 'all server-side monitoring is impaired', automatic: 'serving continues; degraded', human: 'none', fix: 'check Cloud Run logs / readiness' }
      },
      {
        component: 'TERMINAL_AUTH',
        status: deps.terminalAuthConfigured ? 'HEALTHY' : 'FAILED',
        msg: { title: 'Terminal auth not configured', whatHappened: 'no terminal secret is configured', impact: 'protected routes fail closed', automatic: 'requests fail closed (503)', human: 'configure TERMINAL_MASTER_HASH or TERMINAL_PASSWORD', fix: 'set the terminal auth env var' }
      },
      {
        component: 'ALPACA_AUTH',
        status: deps.alpacaProbe === 'AUTH_REJECTED' ? 'AUTH_REQUIRED' : deps.alpacaSessionPresent ? 'HEALTHY' : 'UNKNOWN',
        msg: { title: 'Alpaca authentication required', whatHappened: 'Alpaca rejected the current API session as unauthorized', impact: 'new LIVE entries are disabled; broker reconciliation is unavailable', automatic: 'preserved last known position/risk/evidence state; new LIVE entries remain fail-closed', human: 'check Alpaca API key/secret configuration', fix: 'verify Alpaca credentials' }
      },
      {
        component: 'ALPACA_REST',
        status: deps.alpacaProbe === 'NOT_RUN' ? 'UNKNOWN' : probe.status,
        msg: { title: 'Alpaca REST degraded', whatHappened: 'authenticated REST verification is failing', impact: 'reconciliation and live order status may lag', automatic: 'bounded retry/backoff', human: 'none unless it persists', fix: 'wait for recovery; check network if persistent' }
      },
      {
        component: 'ALPACA_STREAM',
        status: (() => {
          const stream = deps.alpacaStream;
          if (deps.marketOpen) {
            if (!stream.connected) return 'RECONNECTING';
            return isMarketDataStale(stream.lastTickAtMs, now, deps.marketOpen) ? 'DEGRADED' : 'HEALTHY';
          }
          // Market closed: an authenticated but quiet transport is idle, not faulty.
          return (stream.transportUp === true || stream.connected) ? 'HEALTHY' : 'RECONNECTING';
        })(),
        msg: { title: 'Alpaca stream degraded', whatHappened: 'the market-data stream is disconnected or not receiving fresh ticks', impact: 'live prices may be stale', automatic: 'bounded reconnect/resubscribe (existing)', human: 'none unless it persists', fix: 'check network; the client reconnects automatically' }
      },
      {
        component: 'BROKER_RECONCILIATION',
        status: deps.reconciliation.tradingAllowed === false ? 'FAILED' : deps.reconciliation.lastSuccessAtMs === null ? 'UNKNOWN' : 'HEALTHY',
        msg: { title: 'Broker reconciliation failing', whatHappened: 'local state could not be reconciled with Alpaca', impact: deps.livePositionCount > 0 ? 'an existing LIVE position cannot be reconciled' : 'reconciliation is degraded', automatic: 'broker truth wins; evidence/history preserved', human: deps.livePositionCount > 0 ? 'verify positions in Alpaca' : 'none', fix: 'reconnect / retry reconciliation' }
      },
      {
        component: 'POSITION_GUARDIAN',
        status: deps.livePositionCount === 0 ? 'HEALTHY' : (deps.alpacaProbe === 'AUTH_REJECTED' || deps.reconciliation.tradingAllowed === false ? 'FAILED' : 'HEALTHY'),
        msg: { title: 'LIVE position protection unavailable', whatHappened: 'an existing LIVE position cannot be monitored/reconciled', impact: 'the position may be unprotected while no browser is open', automatic: 'state preserved; alerts raised', human: 'open MarineDrive / check Alpaca', fix: 'restore broker connectivity; consider a broker-side protective order' }
      },
      {
        component: 'RISK_STATE',
        status: deps.riskStateAvailable ? 'HEALTHY' : 'FAILED',
        msg: { title: 'Risk state unavailable', whatHappened: 'the server risk state could not be read', impact: 'daily-loss / kill-switch enforcement is impaired', automatic: 'fail-closed enforcement retained where possible', human: 'check the risk store', fix: 'restore the risk-state store' }
      },
      {
        component: 'PERSISTENCE',
        status: deps.persistence.durabilityAtRisk ? 'DEGRADED' : 'HEALTHY',
        msg: { title: 'Server persistence is ephemeral', whatHappened: `serverStorageMode=${deps.persistence.serverStorageMode}`, impact: 'server working copy will not survive instance replacement', automatic: 'Firestore archive remains the permanent store', human: 'configure a persistent volume', fix: 'set MARINEDRIVE_DATA_DIR to a mounted volume (infra)' }
      },
      {
        component: 'EVIDENCE_PIPELINE',
        status: deps.evidencePipelineOk ? 'HEALTHY' : (deps.livePositionCount > 0 ? 'FAILED' : 'DEGRADED'),
        msg: { title: 'Evidence pipeline degraded', whatHappened: 'journal/outcome persistence is unavailable', impact: 'a confirmed exit may not be durably recorded', automatic: 'records marked honestly; trusted learning protected', human: 'check Firestore/server store', fix: 'restore persistence' }
      },
      {
        component: 'LEARNING_PIPELINE',
        status: deps.learningPipelineOk ? 'HEALTHY' : 'DEGRADED',
        msg: { title: 'Learning pipeline degraded', whatHappened: 'the learning store is not readable/operational', impact: 'learning updates may pause (trading unaffected)', automatic: 'trading continues; learning pauses', human: 'none', fix: 'restore the learning store' }
      },
      {
        component: 'OPERATOR_UI',
        status: operatorUiStatus(this.heartbeatAtMs, now),
        msg: { title: 'Operator UI disconnected', whatHappened: 'no MarineDrive browser heartbeat is currently active', impact: deps.livePositionCount > 0 ? 'browser-owned protection (local SL/TSL/time-stop) is not running' : 'display only', automatic: 'server-side monitoring continues (as far as the runtime permits)', human: deps.livePositionCount > 0 ? 'keep a MarineDrive tab open, or rely on broker-side protection' : 'none', fix: 'reopen MarineDrive' }
      }
    ];

    for (const def of defs) {
      const prev = this.components.get(def.component);
      const next = this.set(def.component, def.status, {
        ok: def.status === 'HEALTHY',
        error: def.status === 'HEALTHY' ? null : def.msg.whatHappened,
        humanAction: def.status === 'HEALTHY' ? null : def.msg.human
      });
      this.emitIfNotable(prev, next, deps, def.msg);
    }

    const components = [...this.components.values()];
    return {
      overall: deriveOverallState(components),
      components,
      lastCycleAtMs: this.lastCycleAtMs,
      operatorUi: { status: operatorUiStatus(this.heartbeatAtMs, now), lastHeartbeatAtMs: this.heartbeatAtMs, identity: this.heartbeatIdentity }
    };
  }

  getReport(): GuardianReport {
    const components = [...this.components.values()];
    return {
      overall: deriveOverallState(components),
      components,
      lastCycleAtMs: this.lastCycleAtMs,
      operatorUi: { status: operatorUiStatus(this.heartbeatAtMs, Date.now()), lastHeartbeatAtMs: this.heartbeatAtMs, identity: this.heartbeatIdentity }
    };
  }
}

/** Process-wide singleton used by the routes. */
export const sessionGuardian = new SessionGuardian();

/** Helper for the acceptance procedure / docs. */
export function summarizeReport(report: GuardianReport): string {
  return `${report.overall} · ${report.components.filter((c) => c.status !== 'HEALTHY').map((c) => `${c.component}:${c.status}`).join(', ') || 'all healthy'} · lastCycle=${report.lastCycleAtMs ? nowIso(report.lastCycleAtMs) : 'never'}`;
}
