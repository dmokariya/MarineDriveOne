// src/utils/serverReadiness.ts
// Server-readiness preflight + failure classification (US/Alpaca-adapted).
//
// A Cloud Run / preview environment cold start must never be mistaken for an authentication
// failure, and a non-idempotent auth operation must never be blindly retried.
// This module answers two questions:
//   1. awaitServerReady() — is the backend actually serving before we depend on it?
//   2. classifyFailure()  — if something failed, WHAT failed (and is a retry safe)?
//
// Pure aside from an injectable fetch/sleep so it is testable without a network.

export type FailureKind =
  | 'SERVER_NOT_READY'
  | 'AUTH_FAILED'
  | 'BROKER_FAILED'
  | 'NETWORK'
  | 'INVALID_TOKEN';

export interface ServerReadyResult {
  ready: boolean;
  status: number;
  attempts: number;
}

export interface FailureInput {
  status?: number;
  body?: any;
  error?: unknown;
}

const DEFAULT_ATTEMPTS = 8;
const DEFAULT_BASE_DELAY_MS = 400;
const DEFAULT_MAX_DELAY_MS = 4000;
const DEFAULT_TIMEOUT_MS = 3000;
const MAX_ATTEMPTS = 10;

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Bounded exponential backoff with symmetric jitter, capped at maxDelayMs. */
export function backoffDelayMs(
  attempt: number,
  baseDelayMs = DEFAULT_BASE_DELAY_MS,
  maxDelayMs = DEFAULT_MAX_DELAY_MS,
  jitterRatio = 0.25
): number {
  const exponent = Math.min(maxDelayMs, baseDelayMs * 2 ** Math.max(0, attempt - 1));
  const jitter = exponent * Math.min(1, Math.max(0, jitterRatio));
  const value = exponent - jitter + Math.random() * jitter * 2;
  return Math.max(0, Math.round(Math.min(maxDelayMs, value)));
}

/** Polls GET /api/health with bounded retries. Never throws; returns ready:false on hard failure. */
export async function awaitServerReady(options: {
  attempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  timeoutMs?: number;
  endpoint?: string;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
} = {}): Promise<ServerReadyResult> {
  const requested = Math.floor(options.attempts ?? DEFAULT_ATTEMPTS);
  const attempts = Math.min(MAX_ATTEMPTS, Math.max(1, Number.isFinite(requested) ? requested : DEFAULT_ATTEMPTS));
  const fetchImpl = options.fetchImpl ?? (typeof fetch !== 'undefined' ? fetch : undefined);
  const sleep = options.sleep ?? defaultSleep;
  const endpoint = options.endpoint ?? '/api/health';
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  if (!fetchImpl) return { ready: false, status: 0, attempts: 0 };

  let status = 0;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const res = await fetchImpl(endpoint, { signal: AbortSignal.timeout(timeoutMs) });
      status = res.status;
      if (res.ok) {
        const body = await res.json().catch(() => null);
        if (body && body.status === 'ok') return { ready: true, status, attempts: attempt };
      }
    } catch {
      status = 0;
    }
    if (attempt < attempts) {
      await sleep(backoffDelayMs(attempt, options.baseDelayMs, options.maxDelayMs));
    }
  }
  return { ready: false, status, attempts };
}

/** Classify a failed call so callers know whether a retry is safe. */
export function classifyFailure(input: FailureInput): FailureKind {
  const status = Number.isFinite(input.status) ? Number(input.status) : 0;
  const body = input.body;
  const error = input.error;

  if (error !== undefined && error !== null) {
    const name = String((error as any)?.name || '');
    if (name === 'AbortError' || name === 'TimeoutError') return 'SERVER_NOT_READY';
    return 'NETWORK';
  }
  if (status === 0) return 'NETWORK';

  const errorType = String(body?.errorType || body?.error_type || '').trim();
  const message = String(body?.message || body?.error || '');

  if (status === 502 || status === 503 || status === 504) return 'SERVER_NOT_READY';
  if (errorType === 'TERMINAL_AUTH_NOT_CONFIGURED' || errorType === 'OPERATOR_ALLOWLIST_NOT_CONFIGURED') {
    return 'SERVER_NOT_READY';
  }
  if (/tokenexception/i.test(message) || /session expired/i.test(message) || /invalid token/i.test(message)) {
    return 'INVALID_TOKEN';
  }
  if (/broker/i.test(errorType) || /broker/i.test(message)) return 'BROKER_FAILED';
  if (status === 401 || status === 403) return 'AUTH_FAILED';
  if (status >= 500) return 'SERVER_NOT_READY';
  if (status >= 400) return 'AUTH_FAILED';
  return 'SERVER_NOT_READY';
}

/** Only readiness and connectivity failures may be retried automatically. */
export function isRetryableFailure(kind: FailureKind): boolean {
  return kind === 'SERVER_NOT_READY' || kind === 'NETWORK';
}

/** Operator-facing message. Never leaks server configuration or secrets. */
export function describeFailureKind(kind: FailureKind): string {
  switch (kind) {
    case 'SERVER_NOT_READY':
      return 'Terminal backend is starting up or temporarily unavailable. Retrying automatically — you do not need to sign in again.';
    case 'NETWORK':
      return 'Network connection unavailable. Your session is preserved; MarineDrive will retry automatically.';
    case 'AUTH_FAILED':
      return 'Authentication was rejected. Sign in again only if you were signed out.';
    case 'INVALID_TOKEN':
      return 'The broker session token is invalid or expired. Re-authenticate with Alpaca.';
    case 'BROKER_FAILED':
      return 'The broker rejected the request. Verify the Alpaca session and account before retrying.';
    default:
      return 'An unexpected error occurred. Please retry.';
  }
}

/** Operator-facing message for a failed readiness preflight (actual probe outcome). */
export function describeReadinessFailure(result: ServerReadyResult): string {
  const tail = 'Retrying automatically — you do not need to sign in again.';
  if (result.attempts === 0) {
    return `Cannot reach the terminal backend from this browser (network fetch unavailable). ${tail}`;
  }
  if (result.status === 0) {
    return `Terminal backend did not respond after ${result.attempts} probes (connection refused or offline). ${tail}`;
  }
  if (result.status === 404) {
    return `Terminal backend API was not found (HTTP 404) — this deployment may be serving the frontend without the backend. ${tail}`;
  }
  if (result.status === 200) {
    return 'Terminal backend responded but reported it is not ready (HTTP 200). ' + tail;
  }
  return `Terminal backend is starting up or temporarily unavailable (HTTP ${result.status}). ${tail}`;
}
