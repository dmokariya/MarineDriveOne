// server/persistenceHealth.ts
// GGMD-014: small, READ-ONLY persistence health check. Surfaces whether the
// server-side WORKING copy (SQLite index + its durable mirror + EOD archive) is
// healthy, and whether historical continuity is intact.
//
// IMPORTANT: the server has no Firestore admin, so it can NEVER verify the
// permanent Firestore archive from here. `permanentStoreStatus` is therefore
// always 'UNVERIFIED' — a readable SQLite working store alone must NOT be reported
// as permanent HEALTHY. Permanent durability is verified client-side.

import fs from 'node:fs';
import path from 'node:path';
import { getOutcomesFromDb, countOutcomesFromDb } from './tradeEvidenceStore.js';

const DATA_DIR = process.env.MARINEDRIVE_DATA_DIR || process.env.GOLDENGATE_DATA_DIR || path.join(process.cwd(), 'data');

export interface PersistenceHealthSnapshot {
  workingStoreOk: boolean;
  workingStoreWriteHealth: 'OK' | 'UNKNOWN';
  workingContinuityOk: boolean;
  outcomesCount: number;
  lastOutcomeAtMs: number | null;
  mirrorBackupOk: boolean;
  eodReportsCount: number;
  eodRevisionCount: number;
  permanentStoreStatus: 'UNVERIFIED';
  explicitDataDirConfigured: boolean;
  /** Truthful server storage mode (ephemeral container disk vs configured volume). */
  serverStorageMode: 'PERSISTENT_VOLUME_CONFIGURED' | 'EPHEMERAL_SERVER_STORAGE';
  /** True when a critical write cannot be shown to have reached durable storage. */
  durabilityAtRisk: boolean;
  /** Best-effort recovery surfaces (read-only). */
  riskStatePresent: boolean;
  journalEntriesPresent: number;
  notes: string[];
}

export function getPersistenceHealthSnapshot(): PersistenceHealthSnapshot {
  const notes: string[] = [];
  let workingStoreOk = false;
  let outcomesCount = 0;
  let lastOutcomeAtMs: number | null = null;

  try {
    // SRV-001: count via COUNT(*) rather than materializing every row; the row
    // fetch is capped, so `.length` would under-report a large store. The newest
    // row still comes from a limit-1 ordered fetch.
    outcomesCount = countOutcomesFromDb({ includeArchived: true });
    const newest = getOutcomesFromDb({ includeArchived: true, limit: 1 });
    if (newest.length > 0) {
      const ts = Number(newest[0].timestampMs);
      if (ts) lastOutcomeAtMs = ts;
    }
    workingStoreOk = true;
  } catch (e: any) {
    notes.push(`store-error:${e?.message || String(e)}`);
    workingStoreOk = false;
  }

  const mirrorPath = path.join(DATA_DIR, 'empirical_outcomes_durable_mirror.json');
  let mirrorBackupOk = false;
  try {
    if (fs.existsSync(mirrorPath) && fs.statSync(mirrorPath).size > 0) {
      JSON.parse(fs.readFileSync(mirrorPath, 'utf8'));
      mirrorBackupOk = true;
    }
  } catch {
    mirrorBackupOk = false;
  }
  if (outcomesCount > 0 && !mirrorBackupOk) {
    notes.push('mirror-backup-missing-for-existing-history');
  }

  let eodReportsCount = 0;
  let eodRevisionCount = 0;
  try {
    if (fs.existsSync(DATA_DIR)) {
      eodReportsCount = fs.readdirSync(DATA_DIR).filter((f) => /^eod_archive_.*\.json$/.test(f)).length;
    }
    const revDir = path.join(DATA_DIR, 'revisions');
    if (fs.existsSync(revDir)) {
      eodRevisionCount = fs.readdirSync(revDir).filter((f) => f.endsWith('.json')).length;
    }
  } catch {
    /* read-only best effort */
  }

  const workingContinuityOk = workingStoreOk && (outcomesCount === 0 || mirrorBackupOk || eodRevisionCount > 0);
  if (workingStoreOk && outcomesCount > 0) {
    notes.push('working-store-verified; permanent Firestore durability is NOT verifiable from this server check');
  }
  const explicitDataDirConfigured = Boolean(process.env.MARINEDRIVE_DATA_DIR || process.env.GOLDENGATE_DATA_DIR);
  const serverStorageMode: PersistenceHealthSnapshot['serverStorageMode'] =
    explicitDataDirConfigured ? 'PERSISTENT_VOLUME_CONFIGURED' : 'EPHEMERAL_SERVER_STORAGE';
  if (!explicitDataDirConfigured) {
    notes.push('ephemeral-data-dir: MARINEDRIVE_DATA_DIR unset; server working stores are on the ephemeral container filesystem and will not survive instance replacement');
  }

  // Read-only recovery surfaces: is risk state / journal history present on disk?
  let riskStatePresent = false;
  let journalEntriesPresent = 0;
  try {
    riskStatePresent = fs.existsSync(path.join(DATA_DIR, 'server_risk_state.json'));
  } catch { /* best effort */ }
  try {
    const journalPath = path.join(DATA_DIR, 'trade_journal.json');
    if (fs.existsSync(journalPath)) {
      const parsed = JSON.parse(fs.readFileSync(journalPath, 'utf8'));
      journalEntriesPresent = Array.isArray(parsed) ? parsed.length : 0;
    }
  } catch { /* best effort */ }

  // Durability is at risk whenever the server working copy is ephemeral AND this
  // server cannot itself prove the permanent archive exists (no Firestore admin).
  const durabilityAtRisk = serverStorageMode === 'EPHEMERAL_SERVER_STORAGE';
  if (durabilityAtRisk) {
    notes.push('durability-at-risk: server storage is ephemeral; permanent durability depends on the client-side Firestore archive and a browser being open to push');
  }

  return {
    workingStoreOk,
    workingStoreWriteHealth: workingStoreOk ? 'OK' : 'UNKNOWN',
    workingContinuityOk,
    outcomesCount,
    lastOutcomeAtMs,
    mirrorBackupOk,
    eodReportsCount,
    eodRevisionCount,
    permanentStoreStatus: 'UNVERIFIED',
    explicitDataDirConfigured,
    serverStorageMode,
    durabilityAtRisk,
    riskStatePresent,
    journalEntriesPresent,
    notes
  };
}
