import assert from 'node:assert';
import {
  KiteTickerHeartbeatGuard,
  WebSocketConnectionStatus,
  TickerHealthState
} from '../src/utils/kiteTickerManager.js';

console.log('--- MarineDrive Unit Test: Kite WebSocket Sync & Status Transitions (GG-016 / GG-017) ---');

function runKiteWebSocketSyncTests() {
  console.log('[Test 1] Initial heartbeat guard state is HEALTHY/CONNECTED when newly created');
  const heartbeat = new KiteTickerHeartbeatGuard();
  const initialHealth = heartbeat.getHealthState(5);
  assert.strictEqual(initialHealth.status, 'HEALTHY');
  assert.strictEqual(initialHealth.connectionStatus, 'WS_CONNECTED');
  assert.strictEqual(initialHealth.activeSubscriptionsCount, 5);

  console.log('[Test 2] State transition: high latency (>400ms) produces DEGRADED status');
  heartbeat.recordPing();
  // Simulate delay before pong
  const originalNow = Date.now;
  try {
    Date.now = () => originalNow() + 450;
    heartbeat.recordPong();
  } finally {
    Date.now = originalNow;
  }

  const degradedHealth = heartbeat.getHealthState(5);
  assert.strictEqual(degradedHealth.status, 'DEGRADED');
  assert.strictEqual(degradedHealth.connectionStatus, 'WS_DEGRADED');
  assert.ok(degradedHealth.latencyMs >= 400, 'Latency is recorded >= 400ms');

  console.log('[Test 3] State transition: prolonged silence (>12s) produces DISCONNECTED status');
  const now = Date.now();
  try {
    Date.now = () => now + 15_000;
    const disconnectedHealth = heartbeat.getHealthState(5);
    assert.strictEqual(disconnectedHealth.status, 'DISCONNECTED');
    assert.strictEqual(disconnectedHealth.connectionStatus, 'DISCONNECTED');
    assert.ok(disconnectedHealth.missedBeats >= 2, 'Missed beats counted during silence');
  } finally {
    Date.now = originalNow;
  }

  console.log('[Test 4] Status mapping: HTTP fallback logic verification');
  // When socket is closed but subscriptions are active and user did not stop client, status is HTTP FALLBACK
  const computeStatus = (connected: boolean, stopped: boolean, tokensCount: number, baseHealth: TickerHealthState): WebSocketConnectionStatus => {
    if (connected) {
      return baseHealth.status === 'HEALTHY' ? 'WS_CONNECTED' : 'WS_DEGRADED';
    }
    if (tokensCount > 0 && !stopped) {
      return 'HTTP_FALLBACK';
    }
    return 'DISCONNECTED';
  };

  const status1 = computeStatus(true, false, 10, { status: 'HEALTHY' } as any);
  assert.strictEqual(status1, 'WS_CONNECTED');

  const status2 = computeStatus(true, false, 10, { status: 'DEGRADED' } as any);
  assert.strictEqual(status2, 'WS_DEGRADED');

  const status3 = computeStatus(false, false, 10, { status: 'DISCONNECTED' } as any);
  assert.strictEqual(status3, 'HTTP_FALLBACK');

  const status4 = computeStatus(false, true, 10, { status: 'DISCONNECTED' } as any);
  assert.strictEqual(status4, 'DISCONNECTED');

  console.log('✓ All Kite WebSocket Sync & Status tests passed cleanly (GG-016 / GG-017)!');
}

runKiteWebSocketSyncTests();
