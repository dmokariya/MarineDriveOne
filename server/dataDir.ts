// server/dataDir.ts
// Canonical MarineDrive server data directory (local-file fallback only).
// Cloud Run replaces the instance filesystem on every revision, so this is used
// only for local development/tests and as a best-effort mirror.

import path from 'node:path';

export function getMarineDriveDataDir(): string {
  const configured = String(process.env.MARINEDRIVE_DATA_DIR || process.env.GOLDENGATE_DATA_DIR || '').trim();
  return configured || path.join(process.cwd(), 'data');
}
