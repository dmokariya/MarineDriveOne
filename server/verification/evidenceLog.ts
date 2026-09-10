// server/verification/evidenceLog.ts
// GG-VERIFY passive evidence log. Appends timestamped runtime observations
// (sanitized — never secrets) so the panel shows a bounded history of observed
// live state over time, not just the latest pass/fail. Crash-safe and bounded.

import fs from 'fs';
import path from 'path';

export interface EvidenceLogEntry {
  at: string;
  recipeId: string;
  observation: Record<string, unknown>;
}

export interface EvidenceLog {
  append(recipeId: string, observation: Record<string, unknown>): void;
  list(): EvidenceLogEntry[];
  size(): number;
}

const DEFAULT_MAX = 500;

export function createEvidenceLog(options: { dataDir: string; maxEntries?: number }): EvidenceLog {
  const maxEntries = options.maxEntries ?? DEFAULT_MAX;
  const filePath = path.join(options.dataDir, 'verification_evidence.json');
  let entries: EvidenceLogEntry[] = [];

  function load(): void {
    try {
      if (!fs.existsSync(filePath)) return;
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (Array.isArray(parsed)) entries = parsed.filter((e) => e && typeof e.recipeId === 'string');
    } catch {
      entries = [];
    }
  }

  function persist(): void {
    try {
      fs.mkdirSync(options.dataDir, { recursive: true });
      const tmp = `${filePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(entries, null, 2), 'utf8');
      fs.renameSync(tmp, filePath);
    } catch {
      // Non-fatal.
    }
  }

  load();

  return {
    append(recipeId: string, observation: Record<string, unknown>): void {
      entries.push({ at: new Date().toISOString(), recipeId, observation });
      if (entries.length > maxEntries) entries = entries.slice(-maxEntries);
      persist();
    },
    list(): EvidenceLogEntry[] {
      return entries.slice();
    },
    size(): number {
      return entries.length;
    }
  };
}
