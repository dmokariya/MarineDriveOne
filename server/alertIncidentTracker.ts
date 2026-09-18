// server/alertIncidentTracker.ts
// PURE incident lifecycle for the alerting layer. No I/O, no timers, fully testable.
//
// One internal AlertEvent in → one decision out. It prevents notification storms:
//   - the FIRST occurrence of a (component, eventCode) incident is sent once;
//   - repeats inside the cooldown are suppressed;
//   - a severity escalation (WARNING -> CRITICAL) is sent once immediately;
//   - a recovery resolves the incident and sends exactly one recovery message;
//   - after recovery, a fresh occurrence is a NEW incident.
// Telegram / ntfy / email all share the SAME incident identity (fingerprint).

export type AlertSeverity = 'CRITICAL' | 'WARNING' | 'INFO' | 'RECOVERY';

export interface AlertEvent {
  severity: AlertSeverity;
  /** A. BACKEND, ZERODHA_AUTH, ZERODHA_REST, KITE_WEBSOCKET, ... */
  component: string;
  /** Stable code for the failure, e.g. ZERODHA_AUTH_REJECTED. */
  eventCode: string;
  title: string;
  whatHappened: string;
  impact: string;
  automaticActionTaken: string;
  humanActionRequired: string;
  suggestedFix: string;
  occurredAtMs: number;
  diagnostics?: Record<string, unknown>;
}

export interface IncidentState {
  fingerprint: string;
  component: string;
  eventCode: string;
  severity: AlertSeverity;
  firstSeenAtMs: number;
  lastSeenAtMs: number;
  lastAlertAtMs: number;
  occurrences: number;
}

export type IncidentAction = 'NONE' | 'SEND' | 'ESCALATE' | 'RECOVER';

export interface IncidentDecision {
  action: IncidentAction;
  fingerprint: string;
  reason: string;
}

export interface IncidentTrackerOptions {
  /** Minimum gap between repeat notifications for the same incident. Default 15 min. */
  cooldownMs?: number;
}

const SEVERITY_RANK: Record<AlertSeverity, number> = { INFO: 0, WARNING: 1, CRITICAL: 2, RECOVERY: 0 };

export function incidentFingerprint(component: string, eventCode: string): string {
  return `${String(component || 'UNKNOWN').toUpperCase()}:${String(eventCode || 'UNKNOWN').toUpperCase()}`;
}

export class IncidentTracker {
  private readonly cooldownMs: number;
  private readonly incidents = new Map<string, IncidentState>();

  constructor(opts: IncidentTrackerOptions = {}) {
    this.cooldownMs = opts.cooldownMs ?? 15 * 60_000;
  }

  /**
   * Feed one event. Returns whether it should be delivered and why.
   * RECOVERY events resolve the matching incident.
   */
  onEvent(event: AlertEvent): IncidentDecision {
    const fingerprint = incidentFingerprint(event.component, event.eventCode);

    if (event.severity === 'RECOVERY') {
      const existing = this.incidents.get(fingerprint);
      if (!existing) return { action: 'NONE', fingerprint, reason: 'recovery with no active incident' };
      this.incidents.delete(fingerprint);
      return { action: 'RECOVER', fingerprint, reason: 'incident resolved' };
    }

    const existing = this.incidents.get(fingerprint);
    if (!existing) {
      this.incidents.set(fingerprint, {
        fingerprint,
        component: event.component,
        eventCode: event.eventCode,
        severity: event.severity,
        firstSeenAtMs: event.occurredAtMs,
        lastSeenAtMs: event.occurredAtMs,
        lastAlertAtMs: event.occurredAtMs,
        occurrences: 1
      });
      return { action: 'SEND', fingerprint, reason: 'new incident' };
    }

    existing.lastSeenAtMs = event.occurredAtMs;
    existing.occurrences += 1;

    const escalated = SEVERITY_RANK[event.severity] > SEVERITY_RANK[existing.severity];
    if (escalated) {
      existing.severity = event.severity;
      existing.lastAlertAtMs = event.occurredAtMs;
      return { action: 'ESCALATE', fingerprint, reason: `severity escalated to ${event.severity}` };
    }

    if (event.occurredAtMs - existing.lastAlertAtMs < this.cooldownMs) {
      return { action: 'NONE', fingerprint, reason: 'within cooldown' };
    }

    existing.lastAlertAtMs = event.occurredAtMs;
    return { action: 'SEND', fingerprint, reason: 'cooldown elapsed (repeat reminder)' };
  }

  /** Active incidents (newest first) — for the diagnostic surface. */
  getActiveIncidents(): IncidentState[] {
    return Array.from(this.incidents.values()).sort((a, b) => b.lastSeenAtMs - a.lastSeenAtMs);
  }

  /** Test/dev helper: forget all incidents. */
  reset(): void {
    this.incidents.clear();
  }
}
