// test/alpacaHeartbeat.ts
// Off-hours Alpaca connectivity heartbeat + market-aware guardian stream status.
// Pure/observability only: no network, no broker, no trading path.

import assert from 'node:assert/strict';
import {
  AlpacaHeartbeat,
  classifyProbeHttpStatus,
  httpStatusFromError,
  sanitizeProbeError,
  type AlpacaHeartbeatAdapter
} from '../server/alpacaHeartbeat.js';
import { SessionGuardian, type GuardianDeps } from '../server/sessionGuardian.js';

// ---- pure classifiers ----

assert.equal(classifyProbeHttpStatus(401), 'AUTH_REJECTED');
assert.equal(classifyProbeHttpStatus(403), 'AUTH_REJECTED');
assert.equal(classifyProbeHttpStatus(429), 'RATE_LIMITED');
assert.equal(classifyProbeHttpStatus(500), 'TRANSPORT_ERROR');
assert.equal(classifyProbeHttpStatus(null), 'TRANSPORT_ERROR');

assert.equal(httpStatusFromError(new Error('Failed to fetch account: HTTP 401')), 401);
assert.equal(httpStatusFromError(new Error('network down')), null);

const redacted = sanitizeProbeError(new Error('key APCA-API-KEY-ID=ABCDEFGHIJKLMNOPQRSTUVWXYZ012345 rejected'));
assert.ok(!redacted.includes('ABCDEFGHIJKLMNOPQRSTUVWXYZ012345'), 'secret-like token is redacted');

// ---- heartbeat probe ----

function fakeAdapter(overrides: Partial<AlpacaHeartbeatAdapter> = {}): AlpacaHeartbeatAdapter {
  return {
    hasCredentials: () => true,
    getAccount: async () => ({ status: 'ACTIVE' }),
    isPaper: true,
    baseUrl: 'https://paper-api.alpaca.markets',
    ...overrides
  };
}

{
  // Missing credentials -> NOT_RUN, never connected.
  const hb = new AlpacaHeartbeat({ adapter: fakeAdapter({ hasCredentials: () => false }) });
  const snap = await hb.probe();
  assert.equal(snap.probe, 'NOT_RUN');
  assert.equal(snap.connected, false);
  assert.equal(snap.lastVerifiedAtMs, null);
}

{
  // Reachable ACTIVE account -> connected with a verified timestamp.
  let calls = 0;
  const hb = new AlpacaHeartbeat({
    adapter: fakeAdapter({ getAccount: async () => { calls += 1; return { status: 'ACTIVE' }; } })
  });
  const snap = await hb.probe();
  assert.equal(snap.probe, 'OK');
  assert.equal(snap.connected, true);
  assert.equal(snap.accountStatus, 'ACTIVE');
  assert.ok(typeof snap.lastVerifiedAtMs === 'number' && snap.lastVerifiedAtMs > 0, 'verified timestamp recorded');
  assert.equal(snap.environment, 'PAPER');
  assert.equal(snap.lastError, null);

  // Cached within TTL -> one call; force -> a second.
  await hb.probe();
  assert.equal(calls, 1, 'cached probe does not refetch within TTL');
  await hb.probe(true);
  assert.equal(calls, 2, 'forced probe refetches');
}

{
  // Reachable but not ACTIVE -> probe OK, not "connected".
  const hb = new AlpacaHeartbeat({ adapter: fakeAdapter({ getAccount: async () => ({ status: 'SUSPENDED' }) }) });
  const snap = await hb.probe();
  assert.equal(snap.probe, 'OK');
  assert.equal(snap.connected, false);
  assert.match(String(snap.lastError), /not active/i);
}

{
  // Auth rejection is classified distinctly from transport failure.
  const hb = new AlpacaHeartbeat({
    adapter: fakeAdapter({ getAccount: async () => { throw new Error('Failed to fetch account: HTTP 401'); } })
  });
  const snap = await hb.probe();
  assert.equal(snap.probe, 'AUTH_REJECTED');
  assert.equal(snap.connected, false);
}

{
  // A hanging request is bounded by the timeout and reported as transport error.
  const hb = new AlpacaHeartbeat({
    adapter: fakeAdapter({ getAccount: () => new Promise(() => {}) }),
    timeoutMs: 20
  });
  const snap = await hb.probe();
  assert.equal(snap.probe, 'TRANSPORT_ERROR');
  assert.equal(snap.connected, false);
}

// ---- market-aware guardian stream status ----

function guardianDeps(overrides: Partial<GuardianDeps> = {}): GuardianDeps {
  return {
    nowMs: () => 1_000_000,
    marketOpen: false,
    backendHealthy: true,
    terminalAuthConfigured: true,
    alpacaSessionPresent: true,
    alpacaProbe: 'OK',
    alpacaStream: { connected: false, lastTickAtMs: null, transportUp: true },
    reconciliation: { lastAttemptAtMs: null, lastSuccessAtMs: null, tradingAllowed: null, discrepancies: 0 },
    livePositionCount: 0,
    riskStateAvailable: true,
    killSwitchActive: null,
    persistence: { serverStorageMode: 'PERSISTENT_VOLUME_CONFIGURED', durabilityAtRisk: false },
    evidencePipelineOk: true,
    learningPipelineOk: true,
    emitEvent: () => {},
    ...overrides
  };
}

function streamStatus(deps: GuardianDeps): string {
  const report = new SessionGuardian().runCycle(deps);
  return report.components.find((c) => c.component === 'ALPACA_STREAM')?.status || 'MISSING';
}

// Off-hours, authenticated-but-quiet transport is HEALTHY, not RECONNECTING.
assert.equal(streamStatus(guardianDeps()), 'HEALTHY');
// Off-hours, transport genuinely down -> RECONNECTING.
assert.equal(streamStatus(guardianDeps({ alpacaStream: { connected: false, lastTickAtMs: null, transportUp: false } })), 'RECONNECTING');
// During open hours, a disconnected stream is still RECONNECTING.
assert.equal(streamStatus(guardianDeps({ marketOpen: true, alpacaStream: { connected: false, lastTickAtMs: null, transportUp: true } })), 'RECONNECTING');
// During open hours, fresh ticks -> HEALTHY; stale ticks -> DEGRADED.
assert.equal(streamStatus(guardianDeps({ marketOpen: true, alpacaStream: { connected: true, lastTickAtMs: 999_999, transportUp: true } })), 'HEALTHY');
assert.equal(streamStatus(guardianDeps({ marketOpen: true, alpacaStream: { connected: true, lastTickAtMs: 1, transportUp: true } })), 'DEGRADED');

// Off-hours with a healthy REST probe and quiet stream, overall is not degraded by the stream.
const offHours = new SessionGuardian().runCycle(guardianDeps());
assert.equal(offHours.components.find((c) => c.component === 'ALPACA_STREAM')?.status, 'HEALTHY');

console.log('alpacaHeartbeat: all assertions passed');
