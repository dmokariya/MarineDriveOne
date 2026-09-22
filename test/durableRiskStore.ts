import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  initRiskStore,
  getRiskState,
  setServerKillSwitch,
  recordTradeResult,
  updateRiskParameters,
  isRiskStoreFailClosed,
  getRiskStoreRevision
} from '../server/riskStore.js';

test('Durable Risk Store: preserves kill switch and daily losses across simulated restart', () => {
  const dataDir = process.env.MARINEDRIVE_DATA_DIR || path.join(process.cwd(), 'data');
  fs.mkdirSync(dataDir, { recursive: true });

  // 1. Initial boot and setup
  initRiskStore();
  const user = 'trader_primary@marinedrive.io';

  setServerKillSwitch(true, 'Max drawdown limit hit', user);
  recordTradeResult(-1850, user);
  recordTradeResult(-1200, user);
  updateRiskParameters({ accountEquity: 500000, riskPerTradePct: 0.75 }, user);

  const preRestart = getRiskState(user);
  assert.equal(preRestart.isServerKillSwitchActive, true);
  assert.equal(preRestart.killSwitchReason, 'Max drawdown limit hit');
  assert.equal(preRestart.dailyRealizedPnlUSD, -3050);
  assert.equal(preRestart.consecutiveLossCount, 2);
  assert.equal(preRestart.accountEquity, 500000);
  assert.equal(preRestart.riskPerTradePct, 0.75);

  const preRevision = getRiskStoreRevision();
  assert.ok(preRevision > 0);

  // 2. Simulate complete container restart / crash by re-initializing risk store
  initRiskStore();

  const postRestart = getRiskState(user);
  assert.equal(postRestart.isServerKillSwitchActive, true, 'Kill switch MUST remain active after restart');
  assert.equal(postRestart.killSwitchReason, 'Max drawdown limit hit', 'Kill switch reason preserved');
  assert.equal(postRestart.dailyRealizedPnlUSD, -3050, 'Daily loss accumulated USD preserved');
  assert.equal(postRestart.consecutiveLossCount, 2, 'Loss streak preserved');
  assert.equal(postRestart.accountEquity, 500000, 'Custom risk params preserved');
  assert.equal(postRestart.riskPerTradePct, 0.75);
});

test('Durable Risk Store: backup mirror recovery when primary file is corrupted', () => {
  const dataDir = process.env.MARINEDRIVE_DATA_DIR || path.join(process.cwd(), 'data');
  const primaryFile = path.join(dataDir, 'server_risk_state.json');
  const backupFile = path.join(dataDir, 'server_risk_state.backup.json');

  initRiskStore();
  const user = 'trader_backup_test@marinedrive.io';
  setServerKillSwitch(true, 'Backup verification emergency stop', user);
  recordTradeResult(-2500, user);

  // Intentionally corrupt primary state file
  fs.writeFileSync(primaryFile, 'MALFORMED_CORRUPTED_JSON_DATA{{{{', 'utf-8');

  // Re-init; should recover from backup mirror
  initRiskStore();

  const recoveredState = getRiskState(user);
  assert.equal(recoveredState.isServerKillSwitchActive, true);
  assert.equal(recoveredState.dailyRealizedPnlUSD, -2500);
});

test('Durable Risk Store: fails closed when both primary and backup files are corrupt', () => {
  const dataDir = process.env.MARINEDRIVE_DATA_DIR || path.join(process.cwd(), 'data');
  const primaryFile = path.join(dataDir, 'server_risk_state.json');
  const backupFile = path.join(dataDir, 'server_risk_state.backup.json');

  // Corrupt both files
  fs.writeFileSync(primaryFile, 'CORRUPT_PRIMARY_GARBAGE', 'utf-8');
  fs.writeFileSync(backupFile, 'CORRUPT_BACKUP_GARBAGE', 'utf-8');

  initRiskStore();

  // Must fail closed with active kill switch
  assert.equal(isRiskStoreFailClosed(), true);
  const state = getRiskState();
  assert.equal(state.isServerKillSwitchActive, true, 'Fail closed must engage kill switch');
  assert.match(state.killSwitchReason, /FAIL_CLOSED/);
});
