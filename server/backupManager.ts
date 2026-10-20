// server/backupManager.ts
// MD-BACKUP-01: disaster-recovery backups of MarineDrive's durable LOCAL state
// into an external folder (default ~/Documents/TradingBackups/MarineDriveOne),
// so a total disk loss is recoverable together with a fresh GitHub clone.
//
// Guarantees:
//   - Secrets/auth material, ephemeral leases, logs, caches, temp files and
//     regenerable seeds are EXCLUDED (never copied to a synced backup folder).
//   - The SQLite evidence DB is snapshotted transactionally (sql.js export),
//     never by copying a live file.
//   - Snapshots are versioned, published ATOMICALLY (temp dir -> rename) with a
//     sha256 manifest, and pruned to a bounded retention.
//   - Backup never throws into and never blocks the trading loops: it runs on its
//     own unref'd timer and every failure is recorded in `getBackupStatus()`.
//
// Restore is implemented in `restoreSnapshot` and the manual scripts.

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { getMarineDriveDataDir } from './dataDir.js';
import { exportEvidenceDatabaseBuffer, verifyEvidenceDatabaseBuffer } from './tradeEvidenceStore.js';

export interface BackupFileEntry {
  path: string;
  bytes: number;
  sha256: string;
}

export interface BackupManifest {
  schemaVersion: 1;
  snapshotId: string;
  createdAtMs: number;
  reason: string;
  appCommit: string | null;
  files: BackupFileEntry[];
  excluded: string[];
  note: string;
}

export interface BackupStatus {
  enabled: boolean;
  root: string;
  snapshotRoot: string;
  keep: number;
  intervalMs: number;
  lastBackupAtMs: number | null;
  lastSnapshotId: string | null;
  lastStatus: 'OK' | 'FAILED' | 'SKIPPED' | 'NEVER';
  lastError: string | null;
  lastFileCount: number;
  lastBytes: number;
  snapshotCount: number;
}

export interface BackupResult {
  ok: boolean;
  snapshotId?: string;
  fileCount?: number;
  bytes?: number;
  excludedCount?: number;
  error?: string;
}

const DEFAULT_ROOT = path.join(os.homedir(), 'Documents', 'TradingBackups', 'MarineDriveOne');
const MANIFEST_NAME = 'manifest.json';
const LATEST_NAME = 'latest.json';
const SQLITE_NAME = 'trade_evidence.sqlite';
const ORPHAN_TMP_MAX_AGE_MS = 60 * 60_000; // clean interrupted temp dirs older than 1h

function envInt(name: string, fallback: number): number {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback;
}

export function getBackupConfig(): { root: string; snapshotRoot: string; keep: number; intervalMs: number; enabled: boolean } {
  const root = String(process.env.MARINEDRIVE_BACKUP_DIR || '').trim() || DEFAULT_ROOT;
  const enabled = String(process.env.MARINEDRIVE_BACKUP_DISABLE || '').toLowerCase() !== 'true';
  return {
    root,
    snapshotRoot: path.join(root, 'snapshots'),
    keep: Math.max(1, envInt('MARINEDRIVE_BACKUP_KEEP', 10)),
    intervalMs: Math.max(60_000, envInt('MARINEDRIVE_BACKUP_INTERVAL_MS', 15 * 60_000)),
    enabled
  };
}

/**
 * Files intentionally NOT backed up. Secrets/auth and ephemeral leases must never
 * leave the machine; logs/caches/temp and regenerable seeds need no DR copy.
 */
const EXCLUDED_EXACT = new Set([
  'alpaca_credentials.json',
  'marinedrive_alpaca_credential.json',
  'terminal_revocation.json',
  'price_feed_errors.json',
  'free_tier_quota_errors.json',
  'system_audit_logs.json',
  'signal_performance_telemetry.json',
  'regression_errors.jsonl',
  'runtime_crashes.jsonl',
  'trade_evidence_snapshot.json'
]);

export function isBackupExcluded(name: string): boolean {
  if (EXCLUDED_EXACT.has(name)) return true;
  if (name.startsWith('.')) return true;
  if (name.startsWith('terminal_owner_')) return true;
  if (name.startsWith('seed_')) return true;
  if (name.startsWith('eod_archive_')) return true;
  if (name.endsWith('.tmp') || name.endsWith('.lock') || name.endsWith('.log') ||
      name.endsWith('.jsonl') || name.endsWith('-journal') || name.endsWith('.DS_Store')) return true;
  if (name.includes('.corrupt-')) return true;
  if (name.includes('lease')) return true; // executor leases are ephemeral/rebuildable
  if (/credential|secret|token/i.test(name)) return true;
  return false;
}

function sha256(buf: Buffer | Uint8Array): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function utcStamp(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}-${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}`;
}

function sanitizeReason(reason: string): string {
  return String(reason || 'manual').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24) || 'manual';
}

function appCommit(): string | null {
  const fromEnv = String(process.env.MARINEDRIVE_BUILD_SHA || '').trim();
  if (fromEnv) return fromEnv;
  try {
    const head = fs.readFileSync(path.join(process.cwd(), '.git', 'HEAD'), 'utf8').trim();
    if (head.startsWith('ref: ')) {
      const ref = head.slice(5).trim();
      return fs.readFileSync(path.join(process.cwd(), '.git', ref), 'utf8').trim().slice(0, 12);
    }
    return head.slice(0, 12);
  } catch {
    return null;
  }
}

let snapshotSeq = 0;
let status: BackupStatus = {
  enabled: getBackupConfig().enabled,
  root: getBackupConfig().root,
  snapshotRoot: getBackupConfig().snapshotRoot,
  keep: getBackupConfig().keep,
  intervalMs: getBackupConfig().intervalMs,
  lastBackupAtMs: null,
  lastSnapshotId: null,
  lastStatus: 'NEVER',
  lastError: null,
  lastFileCount: 0,
  lastBytes: 0,
  snapshotCount: 0
};

export function getBackupStatus(): BackupStatus {
  return { ...status };
}

async function atomicWriteFile(target: string, data: Buffer | string): Promise<void> {
  const tmp = `${target}.tmp-${process.pid}`;
  await fsp.writeFile(tmp, data);
  await fsp.rename(tmp, target);
}

async function listSnapshotDirs(): Promise<string[]> {
  const cfg = getBackupConfig();
  try {
    const entries = await fsp.readdir(cfg.snapshotRoot, { withFileTypes: true });
    return entries.filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name).sort().reverse();
  } catch {
    return [];
  }
}

/** Remove interrupted temp dirs and prune snapshots beyond the retention bound. */
async function prune(): Promise<void> {
  const cfg = getBackupConfig();
  let entries: fs.Dirent[] = [];
  try {
    entries = await fsp.readdir(cfg.root, { withFileTypes: true });
  } catch {
    return;
  }
  const now = Date.now();
  for (const e of entries) {
    if (!e.isDirectory() || !e.name.startsWith('.tmp-')) continue;
    const p = path.join(cfg.root, e.name);
    try {
      const st = await fsp.stat(p);
      if (now - st.mtimeMs > ORPHAN_TMP_MAX_AGE_MS) await fsp.rm(p, { recursive: true, force: true });
    } catch { /* ignore */ }
  }
  const snapshots = await listSnapshotDirs();
  for (const id of snapshots.slice(cfg.keep)) {
    try { await fsp.rm(path.join(cfg.snapshotRoot, id), { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

function readSqliteFileFallback(): Buffer | null {
  try {
    const p = path.join(getMarineDriveDataDir(), SQLITE_NAME);
    return fs.existsSync(p) ? fs.readFileSync(p) : null;
  } catch {
    return null;
  }
}

/**
 * Create a versioned snapshot and publish it atomically. Never throws; every
 * failure is recorded in the status and returned. Safe to call while trading.
 */
export async function runBackup(reason = 'periodic'): Promise<BackupResult> {
  const cfg = getBackupConfig();
  status = { ...status, enabled: cfg.enabled, root: cfg.root, snapshotRoot: cfg.snapshotRoot, keep: cfg.keep, intervalMs: cfg.intervalMs };
  if (!cfg.enabled) {
    status = { ...status, lastStatus: 'SKIPPED' };
    return { ok: false, error: 'backup disabled' };
  }
  const startedAtMs = Date.now();
  snapshotSeq += 1;
  const snapshotId = `${utcStamp(startedAtMs)}-${snapshotSeq.toString(36)}-${sanitizeReason(reason)}`;
  const tmpDir = path.join(cfg.root, `.tmp-${snapshotId}`);
  const finalDir = path.join(cfg.snapshotRoot, snapshotId);
  try {
    await fsp.mkdir(cfg.snapshotRoot, { recursive: true });
    await fsp.rm(tmpDir, { recursive: true, force: true });
    await fsp.mkdir(tmpDir, { recursive: true });

    const dataDir = getMarineDriveDataDir();
    const files: BackupFileEntry[] = [];
    const excluded: string[] = [];
    let bytes = 0;

    let entries: fs.Dirent[] = [];
    try {
      entries = await fsp.readdir(dataDir, { withFileTypes: true });
    } catch {
      entries = [];
    }
    for (const ent of entries) {
      if (!ent.isFile()) continue;
      const name = ent.name;
      if (name === SQLITE_NAME) continue; // handled transactionally below
      if (isBackupExcluded(name)) { excluded.push(name); continue; }
      const buf = await fsp.readFile(path.join(dataDir, name));
      await fsp.writeFile(path.join(tmpDir, name), buf);
      files.push({ path: name, bytes: buf.length, sha256: sha256(buf) });
      bytes += buf.length;
    }

    // Transactional SQLite snapshot (in-memory export), else the on-disk file.
    const dbBuf = exportEvidenceDatabaseBuffer();
    const sqliteBuf = dbBuf ? Buffer.from(dbBuf) : readSqliteFileFallback();
    if (sqliteBuf) {
      await fsp.writeFile(path.join(tmpDir, SQLITE_NAME), sqliteBuf);
      files.push({ path: SQLITE_NAME, bytes: sqliteBuf.length, sha256: sha256(sqliteBuf) });
      bytes += sqliteBuf.length;
    }

    files.sort((a, b) => a.path.localeCompare(b.path));
    excluded.sort();
    const manifest: BackupManifest = {
      schemaVersion: 1,
      snapshotId,
      createdAtMs: startedAtMs,
      reason,
      appCommit: appCommit(),
      files,
      excluded,
      note: 'Secrets/auth, leases, logs, caches, temp and regenerable seeds intentionally excluded.'
    };
    await fsp.writeFile(path.join(tmpDir, MANIFEST_NAME), JSON.stringify(manifest, null, 2));

    await fsp.rename(tmpDir, finalDir); // atomic publish
    await atomicWriteFile(path.join(cfg.root, LATEST_NAME), JSON.stringify({ snapshotId, createdAtMs: startedAtMs, reason }, null, 2));
    await prune();

    status = {
      ...status,
      lastBackupAtMs: startedAtMs,
      lastSnapshotId: snapshotId,
      lastStatus: 'OK',
      lastError: null,
      lastFileCount: files.length,
      lastBytes: bytes,
      snapshotCount: (await listSnapshotDirs()).length
    };
    return { ok: true, snapshotId, fileCount: files.length, bytes, excludedCount: excluded.length };
  } catch (err: unknown) {
    try { await fsp.rm(tmpDir, { recursive: true, force: true }); } catch { /* ignore */ }
    const message = err instanceof Error ? err.message : String(err);
    status = { ...status, lastStatus: 'FAILED', lastError: message };
    console.warn(`[Backup] FAILED (${reason}): ${message}`);
    return { ok: false, error: message };
  }
}

export async function listSnapshots(): Promise<Array<{ snapshotId: string; createdAtMs: number; reason: string }>> {
  const cfg = getBackupConfig();
  const dirs = await listSnapshotDirs();
  const out: Array<{ snapshotId: string; createdAtMs: number; reason: string }> = [];
  for (const id of dirs) {
    try {
      const m = JSON.parse(await fsp.readFile(path.join(cfg.snapshotRoot, id, MANIFEST_NAME), 'utf8')) as BackupManifest;
      out.push({ snapshotId: m.snapshotId, createdAtMs: m.createdAtMs, reason: m.reason });
    } catch {
      out.push({ snapshotId: id, createdAtMs: 0, reason: 'unknown' });
    }
  }
  return out;
}

export async function readManifest(snapshotId: string): Promise<BackupManifest | null> {
  const cfg = getBackupConfig();
  try {
    return JSON.parse(await fsp.readFile(path.join(cfg.snapshotRoot, snapshotId, MANIFEST_NAME), 'utf8')) as BackupManifest;
  } catch {
    return null;
  }
}

export interface VerifyResult {
  ok: boolean;
  snapshotId: string;
  checked: number;
  mismatches: string[];
  missing: string[];
  sqliteIntegrity: boolean | null;
  error?: string;
}

/** Recompute every checksum and validate the SQLite snapshot's integrity. */
export async function verifySnapshot(snapshotId: string): Promise<VerifyResult> {
  const cfg = getBackupConfig();
  const dir = path.join(cfg.snapshotRoot, snapshotId);
  const manifest = await readManifest(snapshotId);
  if (!manifest) return { ok: false, snapshotId, checked: 0, mismatches: [], missing: [], sqliteIntegrity: null, error: 'manifest not found' };
  const mismatches: string[] = [];
  const missing: string[] = [];
  let sqliteIntegrity: boolean | null = null;
  for (const f of manifest.files) {
    const p = path.join(dir, f.path);
    try {
      const buf = await fsp.readFile(p);
      if (sha256(buf) !== f.sha256) mismatches.push(f.path);
      if (f.path === SQLITE_NAME) sqliteIntegrity = await verifyEvidenceDatabaseBuffer(new Uint8Array(buf));
    } catch {
      missing.push(f.path);
    }
  }
  return { ok: mismatches.length === 0 && missing.length === 0 && sqliteIntegrity !== false, snapshotId, checked: manifest.files.length, mismatches, missing, sqliteIntegrity };
}

/**
 * Restore a verified snapshot into the data directory (atomic per file). The
 * caller MUST stop the server first. Refuses an unverified/corrupt snapshot.
 */
export async function restoreSnapshot(snapshotId: string, targetDataDir = getMarineDriveDataDir()): Promise<{ ok: boolean; restored: string[]; error?: string }> {
  const verify = await verifySnapshot(snapshotId);
  if (!verify.ok) return { ok: false, restored: [], error: `snapshot failed verification (mismatches=${verify.mismatches.join(',')} missing=${verify.missing.join(',')} sqlite=${verify.sqliteIntegrity})` };
  const cfg = getBackupConfig();
  const dir = path.join(cfg.snapshotRoot, snapshotId);
  const manifest = await readManifest(snapshotId);
  if (!manifest) return { ok: false, restored: [], error: 'manifest not found' };
  const restored: string[] = [];
  try {
    await fsp.mkdir(targetDataDir, { recursive: true });
    for (const f of manifest.files) {
      const buf = await fsp.readFile(path.join(dir, f.path));
      await atomicWriteFile(path.join(targetDataDir, f.path), buf);
      restored.push(f.path);
    }
    return { ok: true, restored };
  } catch (err: unknown) {
    return { ok: false, restored, error: err instanceof Error ? err.message : String(err) };
  }
}

// ─── Scheduler ───────────────────────────────────────────────────────────────

let timer: ReturnType<typeof setInterval> | null = null;
let bootTimer: ReturnType<typeof setTimeout> | null = null;

export function startBackupScheduler(): void {
  const cfg = getBackupConfig();
  if (!cfg.enabled) {
    console.log('[Backup] Disabled (MARINEDRIVE_BACKUP_DISABLE=true).');
    return;
  }
  if (timer) return;
  timer = setInterval(() => { void runBackup('periodic'); }, cfg.intervalMs);
  if (typeof (timer as { unref?: () => void }).unref === 'function') (timer as { unref: () => void }).unref();
  bootTimer = setTimeout(() => { void runBackup('startup'); }, 30_000);
  if (typeof bootTimer.unref === 'function') bootTimer.unref();
  console.log(`[Backup] Started: every ${Math.round(cfg.intervalMs / 60000)}min -> ${cfg.snapshotRoot} (keep ${cfg.keep}).`);
}

export function stopBackupScheduler(): void {
  if (timer) { clearInterval(timer); timer = null; }
  if (bootTimer) { clearTimeout(bootTimer); bootTimer = null; }
}

/** Best-effort final snapshot on shutdown (bounded; never blocks exit forever). */
export async function runShutdownBackup(maxWaitMs = 4_000): Promise<void> {
  const startedAtMs = Date.now();
  let completed = false;
  try {
    await Promise.race([
      runBackup('shutdown').then(() => { completed = true; }),
      new Promise((resolve) => setTimeout(resolve, maxWaitMs))
    ]);
  } catch { /* never block shutdown */ }
  console.log(`[Backup] Shutdown snapshot ${completed ? 'completed' : 'timed out'} in ${Date.now() - startedAtMs}ms (cap ${maxWaitMs}ms); periodic/startup snapshots remain authoritative.`);
}

export function resetBackupStatusForTests(): void {
  status = {
    ...status,
    lastBackupAtMs: null, lastSnapshotId: null, lastStatus: 'NEVER', lastError: null, lastFileCount: 0, lastBytes: 0, snapshotCount: 0
  };
}
