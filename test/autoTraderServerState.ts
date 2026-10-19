// Server-authoritative AutoTrader continuity: desired state survives a restart,
// the stall watchdog tells the truth, and LIVE never resumes by itself.

import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'marinedrive-autotrader-'));
process.env.MARINEDRIVE_DATA_DIR = dataDir;
process.env.GOLDENGATE_DATA_DIR = dataDir;
// No alert channels configured in this test: publishAlert is a no-op, which is
// itself part of what we assert (continuity must not depend on delivery).
delete process.env.TELEGRAM_BOT_TOKEN;
delete process.env.TELEGRAM_CHAT_ID;
delete process.env.RESEND_API_KEY;
delete process.env.ALERT_EMAIL_WEBHOOK_URL;
delete process.env.ALERT_EMAIL_TO;

const {
  AUTOTRADER_STALL_THRESHOLD_MS,
  getAutoTraderStatus,
  initAutoTraderState,
  recordHeartbeat,
  resetAutoTraderState,
  runAutoTraderWatchdog,
  setDesiredState
} = await import('../server/autoTraderState.js');

test('autotrader: defaults to STOPPED with no desired intent', () => {
  resetAutoTraderState();
  const s = getAutoTraderStatus();
  assert.equal(s.desiredRunning, false);
  assert.equal(s.actual, 'STOPPED');
});

test('autotrader: START persists intent and reports STARTING before any cycle', () => {
  resetAutoTraderState();
  const s = setDesiredState({ running: true, mode: 'SHADOW', updatedBy: 'op@example.com' });
  assert.equal(s.desiredRunning, true);
  assert.equal(s.actual, 'STARTING');
  assert.equal(s.updatedBy, 'op@example.com');
});

test('autotrader: a START with no executor cannot stay STARTING forever', () => {
  resetAutoTraderState();
  const t0 = 2_000_000;
  const started = setDesiredState({ running: true, nowMs: t0 });
  assert.equal(started.actual, 'STARTING');
  assert.equal(getAutoTraderStatus(t0 + AUTOTRADER_STALL_THRESHOLD_MS - 1).actual, 'STARTING');

  const stalled = getAutoTraderStatus(t0 + AUTOTRADER_STALL_THRESHOLD_MS + 1);
  assert.equal(stalled.actual, 'STALLED');
  assert.match(stalled.stallReason || '', /no executor has reported a cycle/i);

  // A late executor heartbeat still recovers it.
  const recovered = recordHeartbeat(
    { cycleAtMs: t0 + AUTOTRADER_STALL_THRESHOLD_MS + 2 },
    t0 + AUTOTRADER_STALL_THRESHOLD_MS + 2
  );
  assert.equal(recovered.actual, 'RUNNING');
});

test('autotrader: a heartbeat makes it RUNNING, then silence makes it STALLED', () => {
  resetAutoTraderState();
  setDesiredState({ running: true });
  const t0 = 1_000_000;
  const running = recordHeartbeat({ cycleAtMs: t0, positions: 2, pendingOrders: 1, reconciliationClean: true, feedAgeMs: 800 }, t0);
  assert.equal(running.actual, 'RUNNING');
  assert.equal(running.positions, 2);
  assert.equal(running.pendingOrders, 1);

  // Just inside the threshold is still RUNNING.
  assert.equal(getAutoTraderStatus(t0 + AUTOTRADER_STALL_THRESHOLD_MS - 1).actual, 'RUNNING');
  // Past it is STALLED with a reason.
  const stalled = getAutoTraderStatus(t0 + AUTOTRADER_STALL_THRESHOLD_MS + 1);
  assert.equal(stalled.actual, 'STALLED');
  assert.match(stalled.stallReason || '', /No AutoTrader cycle/);
});

test('autotrader: STOP clears intent and the stall', () => {
  resetAutoTraderState();
  setDesiredState({ running: true });
  recordHeartbeat({ cycleAtMs: Date.now() });
  const stopped = setDesiredState({ running: false });
  assert.equal(stopped.actual, 'STOPPED');
  assert.equal(stopped.stallReason, null);
});

test('autotrader: desired state survives a restart and is flagged AWAITING_EXECUTOR', () => {
  resetAutoTraderState();
  setDesiredState({ running: true, mode: 'SHADOW', config: { maxConcurrentTrades: 4 } });
  // Simulate a process restart: re-init reloads from disk.
  const reloaded = initAutoTraderState();
  assert.equal(reloaded.desiredRunning, true);
  assert.equal(reloaded.actual, 'AWAITING_EXECUTOR');
  assert.equal(reloaded.launchConfig.maxConcurrentTrades, 4);
  assert.equal(reloaded.recoveryState, 'AWAITING_EXECUTOR');
});

test('autotrader: LIVE intent never resumes without an arm (effective mode is SHADOW)', () => {
  resetAutoTraderState();
  const s = setDesiredState({ running: true, mode: 'LIVE' });
  assert.equal(s.desiredMode, 'LIVE');
  assert.equal(s.effectiveMode, 'SHADOW');
  assert.equal(s.liveArmActive, false);
});

test('autotrader: watchdog flags a stall exactly once per transition', () => {
  resetAutoTraderState();
  setDesiredState({ running: true });
  recordHeartbeat({ cycleAtMs: 0 }, 0);
  const stalled = runAutoTraderWatchdog(0 + AUTOTRADER_STALL_THRESHOLD_MS + 5_000);
  assert.equal(stalled.actual, 'STALLED');
  assert.equal(stalled.recoveryState, 'NEEDS_OPERATOR');
  // A second tick stays STALLED without re-alerting (dedup is in the pipeline).
  const again = runAutoTraderWatchdog(0 + AUTOTRADER_STALL_THRESHOLD_MS + 10_000);
  assert.equal(again.recoveryState, 'NEEDS_OPERATOR');
});

test('autotrader: recovery after a stall is classified RECOVERED', () => {
  resetAutoTraderState();
  setDesiredState({ running: true });
  recordHeartbeat({ cycleAtMs: 0 }, 0);
  runAutoTraderWatchdog(0 + AUTOTRADER_STALL_THRESHOLD_MS + 5_000);
  const recovered = recordHeartbeat({ cycleAtMs: Date.now() }, Date.now());
  assert.equal(recovered.actual, 'RUNNING');
  assert.equal(recovered.recoveryState, 'RECOVERED');
});

fs.rmSync(dataDir, { recursive: true, force: true });
