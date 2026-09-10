import test from 'node:test';
import assert from 'node:assert/strict';
import {
  initRiskStore,
  setServerKillSwitch,
  recordTradeResult,
  resetRiskStateToDayOne,
  updateRiskParameters
} from '../server/riskStore.js';
import { evaluateServerRiskAdmission } from '../server/riskEnforcement.js';

// GGMD-03: server-side risk admission blocks new exposure with zero broker calls
// and never blocks risk-reducing flattening.

const USER = 'risk_enforcement_test@marinedrive.io';

initRiskStore();
resetRiskStateToDayOne(USER);

test('server risk admission: new exposure blocked under kill switch; flattening allowed', () => {
  setServerKillSwitch(true, 'test halt', USER);
  const open = evaluateServerRiskAdmission({ userId: USER, isRiskReducing: false });
  assert.equal(open.allowed, false, 'new exposure blocked under kill switch');
  assert.ok(open.reason.includes('kill switch'));

  const close = evaluateServerRiskAdmission({ userId: USER, isRiskReducing: true });
  assert.equal(close.allowed, true, 'risk-reducing close allowed under halt');

  setServerKillSwitch(false, undefined, USER);
});

test('server risk admission: daily loss limit blocks new exposure', () => {
  updateRiskParameters({ accountEquity: 100000, dailyLossLimitPct: 1.0 }, USER);
  recordTradeResult(-1500, USER); // -1.5% of 100k
  const open = evaluateServerRiskAdmission({ userId: USER, isRiskReducing: false });
  assert.equal(open.allowed, false, 'daily loss limit blocks new exposure');
  assert.ok(open.reason.includes('Daily loss limit'));
  resetRiskStateToDayOne(USER);
});

test('server risk admission: consecutive loss limit blocks new exposure', () => {
  resetRiskStateToDayOne(USER);
  recordTradeResult(-10, USER);
  recordTradeResult(-10, USER);
  recordTradeResult(-10, USER); // 3 consecutive = maxConsecutiveLosses
  const open = evaluateServerRiskAdmission({ userId: USER, isRiskReducing: false });
  assert.equal(open.allowed, false, 'consecutive loss limit blocks new exposure');
  assert.ok(open.reason.includes('Consecutive loss'));
  resetRiskStateToDayOne(USER);
});

test('server risk admission: clean state admits; per-user isolation holds', () => {
  resetRiskStateToDayOne(USER);
  assert.equal(evaluateServerRiskAdmission({ userId: USER, isRiskReducing: false }).allowed, true);
  // Another user's halt must not leak into this user's admission.
  setServerKillSwitch(true, 'other halt', 'other_user@marinedrive.io');
  assert.equal(evaluateServerRiskAdmission({ userId: USER, isRiskReducing: false }).allowed, true, 'per-user isolation');
  assert.equal(evaluateServerRiskAdmission({ userId: 'other_user@marinedrive.io', isRiskReducing: false }).allowed, false);
  setServerKillSwitch(false, undefined, 'other_user@marinedrive.io');
});
