// src/utils/clientAlertBridge.ts
// GGMD-30: bounded, non-blocking client alert bridge. Pure and transport-free:
// classifies actionable connection/execution/persistence failures, deduplicates
// bursts, rate-limits, and routes to an injectable sink. A sink failure is
// swallowed (alert delivery can NEVER break execution). Critical (error-class)
// events are never muted; informational events respect `muteInfo`.

export type AlertKind = 'CONNECTION' | 'EXECUTION' | 'PERSISTENCE' | 'OTHER';
export type AlertSeverity = 'ERROR' | 'WARNING' | 'INFO';

export interface AlertEvent {
  kind: AlertKind;
  severity: AlertSeverity;
  title: string;
  message: string;
  atMs?: number;
}

export interface AlertDeliveryDecision {
  deliver: boolean;
  reason: 'DELIVERED' | 'MUTED_INFO' | 'DUPLICATE' | 'RATE_LIMITED' | 'NO_SINK';
}

export type AlertSink = (event: AlertEvent) => void;

const DUPLICATE_WINDOW_MS = 30_000;   // identical (kind+severity+message) collapses
const RATE_LIMIT_MAX = 10;            // max alerts per window per kind
const RATE_LIMIT_WINDOW_MS = 60_000;

interface AlertBridgeOptions {
  sink?: AlertSink;
  muteInfo?: boolean;
  now?: () => number;
}

export interface AlertBridge {
  emit(event: AlertEvent): AlertDeliveryDecision;
  pendingCount(): number;
  reset(): void;
}

export function createClientAlertBridge(options: AlertBridgeOptions = {}): AlertBridge {
  const now = options.now || Date.now;
  const sink = options.sink;
  const muteInfo = options.muteInfo === true;

  const seen = new Map<string, number>();       // dedupe key -> last-emitted ms
  const recent = new Map<AlertKind, number[]>(); // kind -> emit timestamps

  function prune(): void {
    const cutoff = now() - Math.max(DUPLICATE_WINDOW_MS, RATE_LIMIT_WINDOW_MS);
    for (const [key, ts] of seen) {
      if (ts < cutoff) seen.delete(key);
    }
    for (const [kind, times] of recent) {
      const kept = times.filter((t) => t >= now() - RATE_LIMIT_WINDOW_MS);
      if (kept.length === 0) recent.delete(kind);
      else recent.set(kind, kept);
    }
  }

  function emit(event: AlertEvent): AlertDeliveryDecision {
    if (!event || typeof event.message !== 'string' || !event.message) {
      return { deliver: false, reason: 'NO_SINK' };
    }
    prune();
    if (!sink) return { deliver: false, reason: 'NO_SINK' };
    if (event.severity === 'INFO' && muteInfo) return { deliver: false, reason: 'MUTED_INFO' };

    const t = event.atMs || now();
    const dedupeKey = `${event.kind}|${event.severity}|${event.message}`;
    const last = seen.get(dedupeKey);
    if (last !== undefined && t - last < DUPLICATE_WINDOW_MS) {
      return { deliver: false, reason: 'DUPLICATE' };
    }
    seen.set(dedupeKey, t);

    const times = recent.get(event.kind) || [];
    if (times.length >= RATE_LIMIT_MAX) {
      return { deliver: false, reason: 'RATE_LIMITED' };
    }
    times.push(t);
    recent.set(event.kind, times);

    // Sink failure must never propagate to the caller (execution-independence).
    try {
      sink(event);
    } catch {
      return { deliver: false, reason: 'NO_SINK' };
    }
    return { deliver: true, reason: 'DELIVERED' };
  }

  function pendingCount(): number {
    prune();
    return seen.size;
  }

  function reset(): void {
    seen.clear();
    recent.clear();
  }

  return { emit, pendingCount, reset };
}

/**
 * Classify a transport status string into a connection alert kind. When the
 * WebSocket is down but REST quotes are still landing (`httpFallbackHealthy`),
 * a `DISCONNECTED` status is honestly an HTTP fallback, not an evidence outage —
 * so it is reported as such instead of a false ERROR.
 */
export function classifyTransportAlert(status: string, opts: { httpFallbackHealthy?: boolean } = {}): AlertEvent | null {
  if (status === 'DISCONNECTED' && opts.httpFallbackHealthy === true) {
    return classifyTransportAlert('HTTP_FALLBACK');
  }
  switch (status) {
    case 'WS_CONNECTED':
      return { kind: 'CONNECTION', severity: 'INFO', title: 'Stream Connected', message: 'Alpaca stream connected.' };
    case 'WS_DEGRADED':
      return { kind: 'CONNECTION', severity: 'WARNING', title: 'Stream Degraded', message: 'Alpaca stream degraded; verify symbol subscriptions and entitlement.' };
    case 'HTTP_FALLBACK':
      return { kind: 'CONNECTION', severity: 'WARNING', title: 'HTTP Fallback', message: 'Stream unavailable; quotes served via HTTP fallback.' };
    case 'DISCONNECTED':
      return { kind: 'CONNECTION', severity: 'ERROR', title: 'Stream Disconnected', message: 'Alpaca stream disconnected; live quote evidence unavailable.' };
    default:
      return null;
  }
}
