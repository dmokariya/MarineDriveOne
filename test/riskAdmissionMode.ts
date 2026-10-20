import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'md-risk-mode-'));
process.env.MARINEDRIVE_DATA_DIR = dataDir;
process.env.GOLDENGATE_DATA_DIR = dataDir;

const { evaluateServerRiskAdmission } = await import('../server/riskEnforcement.js');
const { recordTradeResult, setServerKillSwitch, resetRiskStateToDayOne } = await import('../server/riskStore.js');
const { resetAutoTraderState, setDesiredState } = await import('../server/autoTraderState.js');
const { evaluateAutomaticEntryAdmission } = await import('../server/entryAdmissionGate.js');

const uid = `risk_mode_${Date.now()}`;

test('loss latches block LIVE but not SHADOW; kill switch blocks both', () => {
  for (let i = 0; i < 3; i += 1) recordTradeResult(-100_000, uid);

  const shadow = evaluateServerRiskAdmission({ userId: uid, isRiskReducing: false, mode: 'SHADOW' });
  assert.equal(shadow.allowed, true, 'SHADOW is paper research: daily/consecutive latches are LIVE-only');
  assert.equal(shadow.code, 'ADMITTED');

  const live = evaluateServerRiskAdmission({ userId: uid, isRiskReducing: false, mode: 'LIVE' });
  assert.equal(live.allowed, false, 'LIVE keeps the daily/consecutive halt');
  assert.ok(live.code === 'DAILY_LOSS' || live.code === 'CONSECUTIVE_LOSS');

  const defaultMode = evaluateServerRiskAdmission({ userId: uid, isRiskReducing: false });
  assert.equal(defaultMode.allowed, false, 'omitted mode fails closed to LIVE');

  const reducing = evaluateServerRiskAdmission({ userId: uid, isRiskReducing: true, mode: 'LIVE' });
  assert.equal(reducing.allowed, true, 'risk-reducing management is never blocked');

  setServerKillSwitch(true, 'test kill', uid);
  const shadowKill = evaluateServerRiskAdmission({ userId: uid, isRiskReducing: false, mode: 'SHADOW' });
  assert.equal(shadowKill.allowed, false, 'kill switch is universal');
  assert.equal(shadowKill.code, 'KILL_SWITCH');
  setServerKillSwitch(false, 'test reset', uid);
});

test('automatic SHADOW entry admission ignores tripped LIVE loss counters', () => {
  resetAutoTraderState();
  setDesiredState({ running: true, mode: 'SHADOW' });
  for (let i = 0; i < 3; i += 1) recordTradeResult(-100_000, uid);

  const shadow = evaluateAutomaticEntryAdmission({ scope: 'AUTO_SHADOW', userId: uid });
  assert.equal(shadow.allowed, true, 'AUTO_SHADOW is not halted by LIVE loss counters');

  const live = evaluateAutomaticEntryAdmission({ scope: 'AUTO_LIVE', userId: uid });
  assert.equal(live.allowed, false, 'AUTO_LIVE still sees the loss halt');
});

test('cleanup', () => {
  resetRiskStateToDayOne(uid);
  resetAutoTraderState();
});
