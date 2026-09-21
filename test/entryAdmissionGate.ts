// Phase 1: the ONE authoritative automatic-entry admission gate.
// Proves the kill latch / stopped AutoTrader / mode mismatch block NEW automatic
// entries, that the latch is independent of the AutoTrader desired state, and
// that risk-reducing flattening is never blocked.

import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'marinedrive-entry-gate-'));
process.env.MARINEDRIVE_DATA_DIR = dataDir;
process.env.GOLDENGATE_DATA_DIR = dataDir;
delete process.env.TELEGRAM_BOT_TOKEN;
delete process.env.TELEGRAM_CHAT_ID;

const {
  evaluateAutomaticEntryAdmission,
  getKillLatchState
} = await import('../server/entryAdmissionGate.js');
const {
  initRiskStore,
  setServerKillSwitch,
  resetRiskStateToDayOne
} = await import('../server/riskStore.js');
const { evaluateServerRiskAdmission } = await import('../server/riskEnforcement.js');
const { resetAutoTraderState, setDesiredState } = await import('../server/autoTraderState.js');
const { armLive, disarmLive } = await import('../server/liveArmStore.js');

const USER = 'entry_gate_test@marinedrive.io';

initRiskStore();
resetRiskStateToDayOne(USER);

test('kill latch blocks AUTO_SHADOW and AUTO_LIVE; latch is reported; flattening allowed', () => {
  resetAutoTraderState();
  disarmLive();
  setDesiredState({ running: true, mode: 'SHADOW' });
  // Global master halt, exactly as the emergency stop flow sets it.
  setServerKillSwitch(true, 'emergency test halt', undefined, true);

  assert.equal(getKillLatchState().latched, true, 'latch reported');
  const shadow = evaluateAutomaticEntryAdmission({ scope: 'AUTO_SHADOW' });
  assert.equal(shadow.allowed, false);
  assert.equal(shadow.code, 'KILL_SWITCH_ACTIVE');

  const live = evaluateAutomaticEntryAdmission({ scope: 'AUTO_LIVE' });
  assert.equal(live.allowed, false);
  assert.equal(live.code, 'KILL_SWITCH_ACTIVE');

  // A halt must never make unwinding impossible.
  const close = evaluateServerRiskAdmission({ userId: USER, isRiskReducing: true });
  assert.equal(close.allowed, true, 'risk-reducing flattening allowed under halt');

  setServerKillSwitch(false, undefined, undefined, true);
});

test('the kill latch is independent of (and not cleared by) AutoTrader STOP', () => {
  resetAutoTraderState();
  disarmLive();
  setServerKillSwitch(true, 'independent latch', undefined, true);
  setDesiredState({ running: true, mode: 'SHADOW' });
  setDesiredState({ running: false });
  assert.equal(getKillLatchState().latched, true, 'STOP does not clear the emergency latch');
  assert.equal(evaluateAutomaticEntryAdmission({ scope: 'AUTO_SHADOW' }).code, 'KILL_SWITCH_ACTIVE');
  setServerKillSwitch(false, undefined, undefined, true);
});

test('stopped AutoTrader blocks automatic entries (direct-cycle bypass closed)', () => {
  resetAutoTraderState();
  disarmLive();
  setDesiredState({ running: false, mode: 'SHADOW' });
  const res = evaluateAutomaticEntryAdmission({ scope: 'AUTO_SHADOW' });
  assert.equal(res.allowed, false);
  assert.equal(res.code, 'AUTOTRADER_STOPPED');
});

test('mode mismatch blocks the wrong-scope automatic entry', () => {
  resetAutoTraderState();
  disarmLive();
  setDesiredState({ running: true, mode: 'SHADOW' });
  assert.equal(evaluateAutomaticEntryAdmission({ scope: 'AUTO_SHADOW' }).allowed, true);
  assert.equal(evaluateAutomaticEntryAdmission({ scope: 'AUTO_LIVE' }).code, 'MODE_MISMATCH');

  armLive({ ttlMs: 60_000 });
  setDesiredState({ running: true, mode: 'LIVE' });
  assert.equal(evaluateAutomaticEntryAdmission({ scope: 'AUTO_LIVE' }).allowed, true);
  assert.equal(evaluateAutomaticEntryAdmission({ scope: 'AUTO_SHADOW' }).code, 'MODE_MISMATCH');
  disarmLive();
});

fs.rmSync(dataDir, { recursive: true, force: true });
