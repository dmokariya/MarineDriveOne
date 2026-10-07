// scripts/restore.ts — list / verify / restore MarineDrive durable state from a
// DR snapshot. STOP the server first before a real restore.
//   npm run restore -- --list
//   npm run restore -- --verify <id>
//   npm run restore -- --restore <id> [--data-dir <path>]
//   npm run restore -- --restore-latest [--data-dir <path>]
//
// After restoring: restart the server, reconnect Alpaca, and RECONCILE — the
// broker (account/positions/orders) stays authoritative for LIVE state and new
// autonomous LIVE exposure is gated until reconciliation is clean.
import 'dotenv/config';
import path from 'node:path';
import { listSnapshots, verifySnapshot, restoreSnapshot, getBackupConfig } from '../server/backupManager.js';
import { getMarineDriveDataDir } from '../server/dataDir.js';

function argValue(args: string[], flag: string): string | undefined {
  const i = args.indexOf(flag);
  if (i === -1) return undefined;
  const v = args[i + 1];
  return v && !v.startsWith('--') ? v : undefined;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const dataDir = argValue(args, '--data-dir') || getMarineDriveDataDir();
  const cfg = getBackupConfig();

  if (args.includes('--list')) {
    const snaps = await listSnapshots();
    if (snaps.length === 0) console.log('(no snapshots)');
    for (const s of snaps) console.log(`  ${s.snapshotId}  ${new Date(s.createdAtMs).toISOString()}  ${s.reason}`);
    return;
  }

  const verifyId = argValue(args, '--verify');
  if (verifyId) {
    const v = await verifySnapshot(verifyId);
    console.log(`verify ${verifyId}: ${v.ok ? 'OK' : 'FAILED'} checked=${v.checked} mismatches=${v.mismatches} missing=${v.missing} sqliteIntegrity=${v.sqliteIntegrity}`);
    if (!v.ok) process.exitCode = 1;
    return;
  }

  let id = argValue(args, '--restore');
  if (args.includes('--restore-latest') && !id) id = (await listSnapshots())[0]?.snapshotId;
  if (!id) {
    console.error('usage: restore --list | --verify <id> | --restore <id> | --restore-latest [--data-dir <path>]');
    process.exitCode = 1;
    return;
  }

  console.log(`[restore] snapshotRoot=${cfg.snapshotRoot}`);
  console.log(`[restore] targetDataDir=${dataDir}`);
  const res = await restoreSnapshot(id, dataDir);
  if (!res.ok) { console.error(`[restore] FAILED: ${res.error}`); process.exitCode = 1; return; }
  console.log(`[restore] OK restored ${res.restored.length} file(s) from ${id}`);
  console.log('[restore] Next: start the server, reconnect Alpaca, and reconcile before new LIVE exposure.');
}

main().catch((e) => { console.error(e); process.exit(1); });
