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
import { getOutcomesFromDb } from './tradeEvidenceStore.js';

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
  notes: string[];
}

export function getPersistenceHealthSnapshot(): PersistenceHealthSnapshot {
  const notes: string[] = [];
  let workingStoreOk = false;
  let outcomesCount = 0;
  let lastOutcomeAtMs: number | null = null;

  try {
    const outcomes = getOutcomesFromDb({ includeArchived: true });
    outcomesCount = outcomes.length;
    workingStoreOk = true;
    for (const o of outcomes) {
      const ts = Number(o.timestampMs);
      if (ts && (!lastOutcomeAtMs || ts > lastOutcomeAtMs)) lastOutcomeAtMs = ts;
    }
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
  if (!explicitDataDirConfigured) {
    notes.push('ephemeral-data-dir: MARINEDRIVE_DATA_DIR unset; server working stores are on the ephemeral container filesystem and will not survive instance replacement');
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
    notes
  };
}
