// server/alpacaHeartbeat.ts
// Off-hours-aware Alpaca connectivity heartbeat.
//
// The US market being closed does not mean the broker is unreachable: Alpaca's
// trading REST host answers 24/7. This module runs a bounded, cached,
// authenticated REST probe so the terminal can prove "Alpaca is connected" at an
// interval even when no market-data ticks are flowing, and expose the exact
// reason + last-verified timestamp when it is not.
//
// Observability only: it never places orders, changes risk, or touches learning.

import { getAlpacaServerAdapter } from './adapters/alpacaAdapter.js';

export type AlpacaProbeResult = 'OK' | 'AUTH_REJECTED' | 'TRANSPORT_ERROR' | 'RATE_LIMITED' | 'NOT_RUN';

export interface AlpacaHeartbeatSnapshot {
  connected: boolean;
  probe: AlpacaProbeResult;
  accountStatus: string | null;
  environment: 'PAPER' | 'LIVE';
  baseUrl: string;
  lastAttemptAtMs: number | null;
  lastVerifiedAtMs: number | null;
  latencyMs: number | null;
  lastError: string | null;
}

/** Minimal structural adapter surface the heartbeat needs (keeps it testable). */
export interface AlpacaHeartbeatAdapter {
  hasCredentials(): boolean;
  getAccount(): Promise<unknown>;
  readonly isPaper: boolean;
  readonly baseUrl: string;
}

export interface AlpacaHeartbeatOptions {
  adapter?: AlpacaHeartbeatAdapter;
  ttlMs?: number;
  timeoutMs?: number;
  now?: () => number;
}

export const HEARTBEAT_TTL_MS = 10_000;
export const HEARTBEAT_TIMEOUT_MS = 8_000;

/** Extract an HTTP status from an adapter error message, if present. */
export function httpStatusFromError(error: unknown): number | null {
  const msg = error instanceof Error ? error.message : String(error);
  const match = /HTTP\s+(\d{3})/.exec(msg);
  if (!match) return null;
  const parsed = Number(match[1]);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Classify an HTTP status into a probe result. Only an authoritative auth
 * response is an auth rejection; a timeout/5xx/DNS/network error is transport.
 */
export function classifyProbeHttpStatus(status: number | null): AlpacaProbeResult {
  if (status === 401 || status === 403) return 'AUTH_REJECTED';
  if (status === 429) return 'RATE_LIMITED';
  return 'TRANSPORT_ERROR';
}

/** Sanitize a broker error into a short, secret-free description. */
export function sanitizeProbeError(error: unknown): string {
  const msg = error instanceof Error ? error.message : String(error);
  return msg
    .replace(/APCA-[A-Z-]+[^\s]*/gi, '[redacted]')
    .replace(/[A-Za-z0-9_-]{24,}/g, '[redacted]')
    .slice(0, 200);
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`request timed out after ${timeoutMs}ms`)), timeoutMs);
      })
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export class AlpacaHeartbeat {
  private readonly adapterOverride?: AlpacaHeartbeatAdapter;
  private readonly ttlMs: number;
  private readonly timeoutMs: number;
  private readonly now: () => number;
  private snapshot: AlpacaHeartbeatSnapshot | null = null;
  private inFlight: Promise<AlpacaHeartbeatSnapshot> | null = null;

  constructor(options: AlpacaHeartbeatOptions = {}) {
    // Tests may inject a fixed adapter. In production we resolve the process
    // singleton on every probe, so operator-saved credentials take effect
    // immediately instead of being shadowed by an adapter captured at startup.
    this.adapterOverride = options.adapter;
    this.ttlMs = options.ttlMs ?? HEARTBEAT_TTL_MS;
    this.timeoutMs = options.timeoutMs ?? HEARTBEAT_TIMEOUT_MS;
    this.now = options.now ?? (() => Date.now());
  }

  private get adapter(): AlpacaHeartbeatAdapter {
    return this.adapterOverride ?? getAlpacaServerAdapter();
  }

  /** Last known snapshot without performing I/O (for sync guardian reads). */
  getLastSnapshot(): AlpacaHeartbeatSnapshot | null {
    return this.snapshot;
  }

  /** Fresh cached snapshot, otherwise run one bounded probe (concurrent calls coalesce). */
  async probe(force = false): Promise<AlpacaHeartbeatSnapshot> {
    const now = this.now();
    if (!force && this.snapshot && now - (this.snapshot.lastAttemptAtMs ?? 0) < this.ttlMs) {
      return this.snapshot;
    }
    if (this.inFlight) return this.inFlight;
    this.inFlight = this.runProbe().finally(() => { this.inFlight = null; });
    return this.inFlight;
  }

  private async runProbe(): Promise<AlpacaHeartbeatSnapshot> {
    const startedAtMs = this.now();
    const base: AlpacaHeartbeatSnapshot = {
      connected: false,
      probe: 'TRANSPORT_ERROR',
      accountStatus: null,
      environment: this.adapter.isPaper ? 'PAPER' : 'LIVE',
      baseUrl: this.adapter.baseUrl,
      lastAttemptAtMs: startedAtMs,
      lastVerifiedAtMs: this.snapshot?.lastVerifiedAtMs ?? null,
      latencyMs: null,
      lastError: null
    };

    if (!this.adapter.hasCredentials()) {
      this.snapshot = {
        ...base,
        probe: 'NOT_RUN',
        lastError: 'Alpaca credentials not configured (server-side).'
      };
      return this.snapshot;
    }

    try {
      const account = await withTimeout(this.adapter.getAccount(), this.timeoutMs);
      const status = String((account as { status?: unknown } | null)?.status || 'UNKNOWN');
      const verifiedAtMs = this.now();
      this.snapshot = {
        ...base,
        connected: status === 'ACTIVE',
        probe: 'OK',
        accountStatus: status,
        latencyMs: verifiedAtMs - startedAtMs,
        lastVerifiedAtMs: verifiedAtMs,
        lastError: status === 'ACTIVE' ? null : `Account not active (status: ${status}).`
      };
      return this.snapshot;
    } catch (err) {
      this.snapshot = {
        ...base,
        probe: classifyProbeHttpStatus(httpStatusFromError(err)),
        lastError: sanitizeProbeError(err)
      };
      return this.snapshot;
    }
  }
}

/** Process-wide singleton shared by the heartbeat route and the Session Guardian. */
export const alpacaHeartbeat = new AlpacaHeartbeat();
