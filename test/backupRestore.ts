import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'md-backup-data-'));
const backupRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'md-backup-root-'));
process.env.MARINEDRIVE_DATA_DIR = dataDir;
process.env.GOLDENGATE_DATA_DIR = dataDir;
process.env.MARINEDRIVE_LEARNING_EPOCH_MS = '0';
process.env.MARINEDRIVE_BACKUP_DIR = backupRoot;
process.env.MARINEDRIVE_BACKUP_KEEP = '3';

// Durable state, a secret, a log, a seed and an ephemeral lease.
fs.writeFileSync(path.join(dataDir, 'autotrader_state.json'), JSON.stringify({ desiredRunning: true, desiredMode: 'SHADOW' }));
fs.writeFileSync(path.join(dataDir, 'marinedrive_brain.json'), JSON.stringify({ health: 'HEALTHY' }));
fs.writeFileSync(path.join(dataDir, 'alpaca_credentials.json'), JSON.stringify({ apiKey: 'SECRET', apiSecret: 'SECRET' }));
fs.writeFileSync(path.join(dataDir, 'regression_errors.jsonl'), 'log line\n');
fs.writeFileSync(path.join(dataDir, 'seed_empirical_memory.json'), '[]');
fs.writeFileSync(path.join(dataDir, 'live_control.executor_lease.json'), '{"ownerId":"x"}');
fs.writeFileSync(path.join(dataDir, 'terminal_owner_abc.json'), 'auth');

const { initTradeEvidenceStore, recordOutcomeToDb, verifyEvidenceDatabaseBuffer } = await import('../server/tradeEvidenceStore.js');
await initTradeEvidenceStore();
recordOutcomeToDb({
  id: 'bk-1', strategyVersion: 'ORB_BREAKOUT_V1', symbol: 'SPY', category: 'EQUITY_INTRADAY',
  marketRegime: 'BULLISH_TREND', timeBucket: 'MIDDAY_CONSOLIDATION', entryPrice: 1, exitPrice: 1.1,
  quantity: 1, grossPnlUSD: 0.1, netPnlUSD: 0.1, rMultiple: 0.1, costsUSD: 0, result: 'WIN', timestampMs: Date.now()
} as unknown as import('../server/tradeEvidenceStore.js').DbEmpiricalOutcome);

const bm = await import('../server/backupManager.js');

// --- Exclusion policy ---
assert.equal(bm.isBackupExcluded('alpaca_credentials.json'), true, 'secret excluded');
assert.equal(bm.isBackupExcluded('regression_errors.jsonl'), true, 'log excluded');
assert.equal(bm.isBackupExcluded('seed_x.json'), true, 'seed excluded');
assert.equal(bm.isBackupExcluded('live_control.executor_lease.json'), true, 'ephemeral lease excluded');
assert.equal(bm.isBackupExcluded('terminal_owner_abc.json'), true, 'auth owner marker excluded');
assert.equal(bm.isBackupExcluded('.DS_Store'), true);
assert.equal(bm.isBackupExcluded('autotrader_state.json'), false, 'durable state included');
assert.equal(bm.isBackupExcluded('trade_evidence.sqlite'), false, 'evidence db included');

// --- Create a snapshot ---
const r1 = await bm.runBackup('test');
assert.equal(r1.ok, true, JSON.stringify(r1));
const snapDir = path.join(backupRoot, 'snapshots', r1.snapshotId as string);
assert.ok(fs.existsSync(path.join(snapDir, 'manifest.json')), 'manifest published');
assert.ok(fs.existsSync(path.join(snapDir, 'autotrader_state.json')), 'durable state backed up');
assert.ok(fs.existsSync(path.join(snapDir, 'trade_evidence.sqlite')), 'sqlite backed up');
assert.ok(!fs.existsSync(path.join(snapDir, 'alpaca_credentials.json')), 'secret NOT backed up');
assert.ok(!fs.existsSync(path.join(snapDir, 'regression_errors.jsonl')), 'log NOT backed up');
const manifest = JSON.parse(fs.readFileSync(path.join(snapDir, 'manifest.json'), 'utf8'));
assert.ok(manifest.excluded.includes('alpaca_credentials.json'));
assert.ok(manifest.files.some((f: { path: string; sha256: string }) => f.path === 'trade_evidence.sqlite' && f.sha256.length === 64));

// --- Verify (checksums + sqlite integrity) ---
const v1 = await bm.verifySnapshot(r1.snapshotId as string);
assert.equal(v1.ok, true, JSON.stringify(v1));
assert.equal(v1.sqliteIntegrity, true, 'snapshot sqlite passes integrity_check');

// --- Corruption detection ---
fs.appendFileSync(path.join(snapDir, 'autotrader_state.json'), 'TAMPER');
const v2 = await bm.verifySnapshot(r1.snapshotId as string);
assert.equal(v2.ok, false, 'tampered snapshot fails verification');
assert.ok(v2.mismatches.includes('autotrader_state.json'));

// --- Restore refuses a corrupt snapshot ---
const badTarget = fs.mkdtempSync(path.join(os.tmpdir(), 'md-restore-bad-'));
assert.equal((await bm.restoreSnapshot(r1.snapshotId as string, badTarget)).ok, false, 'corrupt snapshot not restored');

// --- Retention + interrupted-temp cleanup ---
const orphan = path.join(backupRoot, '.tmp-orphan');
fs.mkdirSync(orphan, { recursive: true });
const oldSecs = Date.now() / 1000 - 7200;
fs.utimesSync(orphan, oldSecs, oldSecs);
for (let i = 0; i < 5; i++) {
  const rr = await bm.runBackup('retention');
  assert.equal(rr.ok, true, JSON.stringify(rr));
}
const snaps = await bm.listSnapshots();
assert.equal(snaps.length, 3, 'bounded retention keeps exactly 3');
assert.ok(!fs.existsSync(orphan), 'interrupted temp dir pruned');

// --- Restore a good snapshot and prove the SQLite is valid ---
const goodId = snaps[0].snapshotId;
const goodTarget = fs.mkdtempSync(path.join(os.tmpdir(), 'md-restore-ok-'));
const res = await bm.restoreSnapshot(goodId, goodTarget);
assert.equal(res.ok, true, JSON.stringify(res));
assert.ok(fs.existsSync(path.join(goodTarget, 'trade_evidence.sqlite')));
const restored = fs.readFileSync(path.join(goodTarget, 'trade_evidence.sqlite'));
assert.equal(await verifyEvidenceDatabaseBuffer(new Uint8Array(restored)), true, 'restored SQLite passes integrity_check');

// --- Disabled profile: reports SKIPPED, never throws ---
process.env.MARINEDRIVE_BACKUP_DISABLE = 'true';
assert.equal(bm.getBackupConfig().enabled, false);
const rOff = await bm.runBackup('disabled');
assert.equal(rOff.ok, false);
delete process.env.MARINEDRIVE_BACKUP_DISABLE;

console.log('backupRestore tests passed');
