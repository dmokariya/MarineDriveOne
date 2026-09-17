// test/sessionGuardian.ts
// GGMD Session Guardian: pure state model + incident tracker + cycle (US/Alpaca).

import assert from 'node:assert/strict';
import { deriveOverallState, makeComponentState, classifyBrokerProbe, isMarketDataStale, CRITICAL_COMPONENTS } from '../server/guardianState.js';
import { IncidentTracker } from '../server/alertIncidentTracker.js';
import { SessionGuardian, type GuardianDeps } from '../server/sessionGuardian.js';

// ---- guardianState ----

// AUTH_REQUIRED dominates.
assert.equal(
  deriveOverallState([
    makeComponentState('BACKEND', 'HEALTHY'),
    makeComponentState('ALPACA_AUTH', 'AUTH_REQUIRED')
  ]),
  'AUTH_REQUIRED'
);
// Critical FAILED -> NOT_READY.
assert.equal(
  deriveOverallState([
    makeComponentState('BACKEND', 'HEALTHY'),
    makeComponentState('RISK_STATE', 'FAILED')
  ]),
  'NOT_READY'
);
// Any non-healthy -> DEGRADED; all healthy -> READY.
assert.equal(deriveOverallState([makeComponentState('BACKEND', 'HEALTHY'), makeComponentState('ALPACA_STREAM', 'DEGRADED')]), 'DEGRADED');
assert.equal(deriveOverallState([makeComponentState('BACKEND', 'HEALTHY')]), 'READY');
assert.ok(CRITICAL_COMPONENTS.includes('RISK_STATE'));

// classifyBrokerProbe: transport error is never an auth rejection.
assert.deepEqual(classifyBrokerProbe('TRANSPORT_ERROR'), { status: 'RECONNECTING', authRequired: false });
assert.deepEqual(classifyBrokerProbe('AUTH_REJECTED'), { status: 'AUTH_REQUIRED', authRequired: true });
assert.deepEqual(classifyBrokerProbe('OK'), { status: 'HEALTHY', authRequired: false });

// isMarketDataStale: a quiet socket while the market is CLOSED is never stale.
assert.equal(isMarketDataStale(null, 1000, false), false);
assert.equal(isMarketDataStale(null, 1000, true), true);
assert.equal(isMarketDataStale(500, 1000, true), false);
assert.equal(isMarketDataStale(500, 100_000, true), true);

// ---- alertIncidentTracker ----
{
  const tracker = new IncidentTracker({ cooldownMs: 60_000 });
  const ev = (severity: 'CRITICAL' | 'WARNING' | 'RECOVERY', occurredAtMs: number) => ({
    severity, component: 'ALPACA_AUTH', eventCode: 'AUTH_REJECTED',
    title: 't', whatHappened: 'w', impact: 'i', automaticActionTaken: 'a', humanActionRequired: 'h', suggestedFix: 'f', occurredAtMs
  });
  assert.equal(tracker.onEvent(ev('WARNING', 1000)).action, 'SEND', 'first occurrence sends');
  assert.equal(tracker.onEvent(ev('WARNING', 2000)).action, 'NONE', 'within cooldown suppressed');
  assert.equal(tracker.onEvent(ev('CRITICAL', 3000)).action, 'ESCALATE', 'escalation sends immediately');
  assert.equal(tracker.onEvent(ev('RECOVERY', 4000)).action, 'RECOVER', 'recovery resolves');
  assert.equal(tracker.getActiveIncidents().length, 0, 'resolved incident removed');
}

// ---- sessionGuardian cycle ----
{
  const emitted: any[] = [];
  const deps: GuardianDeps = {
    nowMs: () => Date.now(),
    marketOpen: true,
    backendHealthy: true,
    terminalAuthConfigured: true,
    alpacaSessionPresent: true,
    alpacaProbe: 'OK',
    alpacaStream: { connected: true, lastTickAtMs: Date.now() },
    reconciliation: { lastAttemptAtMs: 1000, lastSuccessAtMs: 1000, tradingAllowed: true, discrepancies: 0 },
    livePositionCount: 0,
    riskStateAvailable: true,
    killSwitchActive: null,
    persistence: { serverStorageMode: 'PERSISTENT_VOLUME_CONFIGURED', durabilityAtRisk: false },
    evidencePipelineOk: true,
    learningPipelineOk: true,
    emitEvent: (e) => emitted.push(e)
  };
  const guardian = new SessionGuardian();
  guardian.recordOperatorHeartbeat('operator', Date.now());
  const report = guardian.runCycle(deps);
  assert.equal(report.overall, 'READY', 'all healthy -> READY');
  assert.ok(report.components.every((c) => c.status === 'HEALTHY'), 'every component healthy');

  // A broker auth rejection flips to AUTH_REQUIRED and emits a CRITICAL event.
  const authRejected: GuardianDeps = { ...deps, alpacaProbe: 'AUTH_REJECTED', alpacaSessionPresent: false, emitEvent: (e) => emitted.push(e) };
  const report2 = guardian.runCycle(authRejected);
  assert.equal(report2.overall, 'AUTH_REQUIRED');
  assert.ok(emitted.some((e) => e.severity === 'CRITICAL' && e.component === 'ALPACA_AUTH'));

  // Recovery emits exactly one RECOVERY.
  const report3 = guardian.runCycle(deps);
  assert.equal(report3.overall, 'READY');
  assert.ok(emitted.some((e) => e.severity === 'RECOVERY' && e.component === 'ALPACA_AUTH'));
}

console.log('sessionGuardian: all assertions passed');
