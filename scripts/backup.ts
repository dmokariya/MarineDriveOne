// scripts/backup.ts — manual DR backup / verify / list. Uses the same backup
// manager as the running server (same folder, same exclusions, same manifests).
//   npm run backup                 # create a snapshot + verify
//   npm run backup -- --list       # list snapshots
//   npm run backup -- --verify     # verify the latest snapshot
//   npm run backup -- --verify <id>
import 'dotenv/config';
import { runBackup, verifySnapshot, listSnapshots, getBackupConfig, getBackupStatus } from '../server/backupManager.js';

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const cfg = getBackupConfig();
  console.log(`[backup] root=${cfg.root} keep=${cfg.keep}`);

  if (args.includes('--list')) {
    const snaps = await listSnapshots();
    if (snaps.length === 0) console.log('(no snapshots)');
    for (const s of snaps) console.log(`  ${s.snapshotId}  ${new Date(s.createdAtMs).toISOString()}  ${s.reason}`);
    return;
  }

  const verifyIdx = args.indexOf('--verify');
  if (verifyIdx !== -1) {
    let id = args[verifyIdx + 1] && !args[verifyIdx + 1].startsWith('--') ? args[verifyIdx + 1] : undefined;
    if (!id) id = (await listSnapshots())[0]?.snapshotId;
    if (!id) { console.error('[backup] no snapshot to verify'); process.exitCode = 1; return; }
    const v = await verifySnapshot(id);
    console.log(`[backup] verify ${id}: ${v.ok ? 'OK' : 'FAILED'} checked=${v.checked} mismatches=${v.mismatches.length} missing=${v.missing.length} sqlite=${v.sqliteIntegrity}`);
    if (!v.ok) { console.error(JSON.stringify(v, null, 2)); process.exitCode = 1; }
    return;
  }

  const result = await runBackup('manual');
  if (!result.ok) { console.error(`[backup] FAILED: ${result.error}`); process.exitCode = 1; return; }
  console.log(`[backup] OK snapshot=${result.snapshotId} files=${result.fileCount} bytes=${result.bytes} excluded=${result.excludedCount}`);
  const v = await verifySnapshot(result.snapshotId!);
  console.log(`[backup] verify: ${v.ok ? 'OK' : 'FAILED'} (mismatches=${v.mismatches.length} missing=${v.missing.length} sqlite=${v.sqliteIntegrity})`);
  console.log(`[backup] status: ${JSON.stringify(getBackupStatus())}`);
  if (!v.ok) process.exitCode = 1;
}

main().catch((e) => { console.error(e); process.exit(1); });
