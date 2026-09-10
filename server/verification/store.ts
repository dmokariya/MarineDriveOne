// server/verification/store.ts
// Authoritative, crash-safe verification store. Persists the latest evaluation
// per recipe plus operator sign-off. Writes are atomic (temp + rename) and
// failures are swallowed (verification persistence must never break the server).

import fs from 'fs';
import path from 'path';
import type { RecipeEvaluation } from './types.js';

export interface VerificationStore {
  get(recipeId: string): RecipeEvaluation | null;
  list(): RecipeEvaluation[];
  upsert(evaluation: RecipeEvaluation): void;
  signOff(recipeId: string, by: string, note: string): RecipeEvaluation | null;
}

export function createVerificationStore(options: { dataDir: string }): VerificationStore {
  const filePath = path.join(options.dataDir, 'verification_store.json');
  const records = new Map<string, RecipeEvaluation>();

  function load(): void {
    try {
      if (!fs.existsSync(filePath)) return;
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      const entries: RecipeEvaluation[] = Array.isArray(parsed) ? parsed : (parsed && typeof parsed === 'object' ? Object.values(parsed) : []);
      for (const e of entries) {
        if (e && typeof e.recipeId === 'string') records.set(e.recipeId, e);
      }
    } catch {
      // Corrupt store: start empty, never crash the process.
    }
  }

  function persist(): void {
    try {
      fs.mkdirSync(options.dataDir, { recursive: true });
      const tmp = `${filePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(Array.from(records.values()), null, 2), 'utf8');
      fs.renameSync(tmp, filePath);
    } catch {
      // Non-fatal.
    }
  }

  load();

  return {
    get(recipeId: string): RecipeEvaluation | null {
      return records.get(recipeId) || null;
    },
    list(): RecipeEvaluation[] {
      return Array.from(records.values());
    },
    upsert(evaluation: RecipeEvaluation): void {
      if (!evaluation || typeof evaluation.recipeId !== 'string') return;
      records.set(evaluation.recipeId, evaluation);
      persist();
    },
    signOff(recipeId: string, by: string, note: string): RecipeEvaluation | null {
      const existing = records.get(recipeId);
      if (!existing) return null;
      const updated: RecipeEvaluation = {
        ...existing,
        operatorSignedOff: true,
        signedOffBy: by,
        signedOffAt: new Date().toISOString(),
        signOffNote: note,
        // Sign-off completes manual-proof items only when automatic checks already passed.
        status: existing.status === 'FIXED_UNVERIFIED' && existing.manualProofRequired && existing.checks.every((c) => c.status === 'PASS')
          ? 'VERIFIED'
          : existing.status
      };
      records.set(recipeId, updated);
      persist();
      return updated;
    }
  };
}
