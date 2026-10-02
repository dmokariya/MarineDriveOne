// server/alpacaConnectionState.ts
// Canonical, single source of truth for "is Alpaca connected and what can it do".
//
// The header badge, the diagnostics panel and the AutoTrader readiness readout
// all consume this one state instead of each deriving their own truth. The
// derivation is a pure function so it is fully unit-testable, and it never
// labels the whole account "disconnected" merely because an optional data
// entitlement (e.g. OPRA options) is absent.
//
// Observability only: this module never places orders and never loosens a gate.

import { getAlpacaServerAdapter } from './adapters/alpacaAdapter.js';
import { alpacaHeartbeat } from './alpacaHeartbeat.js';
import { getAlpacaStreamHub } from './utils/alpacaStream.js';
import { getMarketSessionET } from './utils/usMarketSession.js';
import { isLiveArmed } from './liveArmStore.js';
import { getAlpacaCredentialStore } from './credentialStore.js';

export type AlpacaConnectionPhase =
  | 'NO_CREDENTIALS'
  | 'CREDENTIALS_SAVED'
  | 'CONNECTING'
  | 'REST_READY'
  | 'DATA_READY'
  | 'WS_CONNECTING'
  | 'READY'
  | 'DEGRADED'
  | 'AUTH_FAILED'
  | 'ENTITLEMENT_LIMITED'
  | 'RECONNECTING'
  | 'BLOCKED';

export interface AlpacaConnectionStateInput {
  nowMs: number;
  credentials: {
    configured: boolean;
    source: string;
    durable: boolean;
    isPaper: boolean;
    baseUrl: string;
    maskedKey: string;
  };
  account: {
    probe: string;
    status: string | null;
    lastVerifiedAtMs: number | null;
    lastError: string | null;
  };
  entitlements: {
    feed: string;
    feedTier: string;
    optionsEntitled: boolean | null;
  };
  stream: {
    status: string;
    transportUp: boolean;
    phase: string;
    lastDataAgeMs: number | null;
  };
  /** `status` is extended-session-aware ('OPEN' during pre/post); `state` is the
   *  authoritative bucket where only 'OPEN' means the regular 09:30–16:00 ET session. */
  market: { status: string; state?: string };
  liveArmed: boolean;
}

export interface AlpacaConnectionState {
  phase: AlpacaConnectionPhase;
  label: string;
  credentials: AlpacaConnectionStateInput['credentials'];
  account: {
    status: string | null;
    restReady: boolean;
    lastVerifiedAtMs: number | null;
    lastError: string | null;
  };
  data: {
    feed: string;
    feedTier: string;
    equityReady: boolean;
    optionsEntitled: boolean | null;
  };
  stream: AlpacaConnectionStateInput['stream'];
  market: { status: string; state?: string };
  /** REST + account are usable (sufficient for SHADOW/PAPER execution). */
  executionReady: boolean;
  /** Never true unless credentials are LIVE AND the operator explicitly armed. */
  liveTradingReady: boolean;
  reasons: string[];
  updatedAtMs: number;
}

const PHASE_LABELS: Record<AlpacaConnectionPhase, string> = {
  NO_CREDENTIALS: 'NO CREDENTIALS',
  CREDENTIALS_SAVED: 'CREDENTIALS SAVED',
  CONNECTING: 'CONNECTING',
  REST_READY: 'REST READY',
  DATA_READY: 'DATA READY',
  WS_CONNECTING: 'STREAM CONNECTING',
  READY: 'READY',
  DEGRADED: 'DEGRADED',
  AUTH_FAILED: 'AUTH FAILED',
  ENTITLEMENT_LIMITED: 'ENTITLEMENT LIMITED',
  RECONNECTING: 'RECONNECTING',
  BLOCKED: 'BLOCKED'
};

export function deriveAlpacaConnectionState(input: AlpacaConnectionStateInput): AlpacaConnectionState {
  const { credentials, account, entitlements, stream } = input;
  const reasons: string[] = [];

  const restReady = account.probe === 'OK';
  const accountActive = account.status === 'ACTIVE';
  const streamConnected = stream.status === 'WS_CONNECTED';
  const streamDegraded = stream.status === 'WS_DEGRADED';

  let phase: AlpacaConnectionPhase;
  if (!credentials.configured) {
    phase = 'NO_CREDENTIALS';
    reasons.push('No Alpaca credentials are configured on the server.');
  } else if (account.probe === 'AUTH_REJECTED') {
    phase = 'AUTH_FAILED';
    reasons.push(account.lastError || 'Alpaca rejected the credentials.');
  } else if (account.probe === 'RATE_LIMITED') {
    phase = 'RECONNECTING';
    reasons.push('Alpaca rate-limited the request; backing off.');
  } else if (account.probe === 'NOT_RUN') {
    phase = 'CONNECTING';
    reasons.push('Credentials present; awaiting the first account probe.');
  } else if (!restReady) {
    phase = 'RECONNECTING';
    reasons.push(account.lastError || 'Alpaca REST is temporarily unreachable.');
  } else if (!accountActive) {
    phase = 'BLOCKED';
    reasons.push(`Account status is ${account.status || 'UNKNOWN'}; trading is blocked.`);
  } else if (!stream.transportUp) {
    phase = 'REST_READY';
    reasons.push('Account REST is ready; market-data stream is not connected.');
  } else if (streamDegraded) {
    phase = 'DEGRADED';
    reasons.push('Market-data stream is degraded (no fresh data).');
  } else if (!streamConnected) {
    phase = 'WS_CONNECTING';
    reasons.push('Market-data stream is connecting.');
  } else if (entitlements.optionsEntitled === false) {
    phase = 'ENTITLEMENT_LIMITED';
    reasons.push('Options (OPRA) entitlement is not active; option quotes are indicative/absent.');
  } else {
    phase = 'READY';
  }

  if (entitlements.optionsEntitled === null && phase === 'READY') {
    reasons.push('Options (OPRA) entitlement is unknown.');
  }
  if (credentials.isPaper) reasons.push('Bound to the PAPER account.');

  const executionReady = credentials.configured && restReady && accountActive;
  const liveTradingReady = executionReady && !credentials.isPaper && input.liveArmed;

  return {
    phase,
    label: PHASE_LABELS[phase],
    credentials,
    account: {
      status: account.status,
      restReady,
      lastVerifiedAtMs: account.lastVerifiedAtMs,
      lastError: account.lastError
    },
    data: {
      feed: entitlements.feed,
      feedTier: entitlements.feedTier,
      equityReady: executionReady,
      optionsEntitled: entitlements.optionsEntitled
    },
    stream,
    market: input.market,
    executionReady,
    liveTradingReady,
    reasons,
    updatedAtMs: input.nowMs
  };
}

export interface AlpacaConnectionStateAdapter {
  hasCredentials(): boolean;
  readonly isPaper: boolean;
  readonly baseUrl: string;
  readonly maskedKey: string;
  readonly credentialSource: string;
  readonly dataFeed: string;
  readonly feedTier: string;
  getEntitlements(): Promise<{ options?: boolean } | null>;
}

export interface AlpacaConnectionStateHeartbeat {
  probe: string;
  accountStatus: string | null;
  lastVerifiedAtMs: number | null;
  lastError: string | null;
}

export interface BuildAlpacaConnectionStateDeps {
  adapter: AlpacaConnectionStateAdapter;
  heartbeat: AlpacaConnectionStateHeartbeat;
  stream: AlpacaConnectionStateInput['stream'];
  market: { status: string; state?: string };
  liveArmed: boolean;
  durable: boolean;
  nowMs?: number;
}

/** Assemble the canonical state from the live adapter/heartbeat/stream. */
export async function buildAlpacaConnectionState(
  deps: BuildAlpacaConnectionStateDeps
): Promise<AlpacaConnectionState> {
  const { adapter } = deps;
  let optionsEntitled: boolean | null = null;
  if (adapter.hasCredentials()) {
    try {
      const ent = await adapter.getEntitlements();
      if (ent && typeof ent.options === 'boolean') optionsEntitled = ent.options;
    } catch {
      optionsEntitled = null;
    }
  }

  return deriveAlpacaConnectionState({
    nowMs: deps.nowMs ?? Date.now(),
    credentials: {
      configured: adapter.hasCredentials(),
      source: adapter.credentialSource,
      durable: deps.durable,
      isPaper: adapter.isPaper,
      baseUrl: adapter.baseUrl,
      maskedKey: adapter.maskedKey
    },
    account: {
      probe: deps.heartbeat.probe,
      status: deps.heartbeat.accountStatus,
      lastVerifiedAtMs: deps.heartbeat.lastVerifiedAtMs,
      lastError: deps.heartbeat.lastError
    },
    entitlements: {
      feed: adapter.dataFeed,
      feedTier: adapter.feedTier,
      optionsEntitled
    },
    stream: deps.stream,
    market: deps.market,
    liveArmed: deps.liveArmed
  });
}

/**
 * Assemble the canonical state from the process singletons. This is the one
 * function the connection-state endpoint, the AutoTrader readiness readout and
 * any future consumer should use.
 */
export async function assembleAlpacaConnectionState(): Promise<AlpacaConnectionState> {
  const adapter = getAlpacaServerAdapter();
  const hub = getAlpacaStreamHub();
  const heartbeat = await alpacaHeartbeat.probe();
  const session = getMarketSessionET();
  const snap = hub?.getStatusSnapshot();
  const transportUp = snap ? (snap.phase === 'AUTH_OK' || snap.phase === 'STREAMING') : false;
  return buildAlpacaConnectionState({
    adapter,
    heartbeat,
    stream: {
      status: snap?.status ?? 'DISCONNECTED',
      transportUp,
      phase: snap?.phase ?? 'CLOSED',
      lastDataAgeMs: snap?.lastDataAgeMs ?? null
    },
    market: { status: session.status, state: session.state },
    liveArmed: isLiveArmed(),
    durable: getAlpacaCredentialStore().durable
  });
}
