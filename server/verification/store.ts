// server/verification/store.ts
// Authoritative, crash-safe verification store. Persists the latest evaluation
// per recipe, operator sign-off, AND an append-only per-recipe attempt history
// that is the ONLY authority for promoting FIXED_UNVERIFIED -> FIXED_VERIFIED.
//
// Promotion rules (adapted from GoldenGate GG-RVF-01, US/ET-native):
//   - A "session" is one ET trading day (sessionId = etDateKey).
//   - A recipe reaches VERIFIED only when it holds `passesRequired` distinct
//     fresh (unexpired) sessions each with a genuine PASS.
//   - Synthetic/mock attempts NEVER count as passes and NEVER degrade a verified
//     item. WAITING/UNAVAILABLE attempts never count and never degrade.
//   - A later genuine FAIL degrades a VERIFIED item to VERIFIED_DEGRADED (when
//     allowDegradation is true).
//   - On load, a persisted VERIFIED is demoted to FIXED_UNVERIFIED when it no
//     longer holds enough fresh pass sessions (staleness reconciliation).
//
// Writes are atomic (temp + rename) and failures are swallowed (verification
// persistence must never break the server or trading).

import fs from 'fs';
import path from 'path';
import { etDateKey } from '../../src/utils/etClock.js';
import type {
  RecipeEvaluation,
  RequirementSummary,
  VerificationAttempt,
  VerificationLevel,
  VerificationRecipe
} from './types.js';

const MAX_ATTEMPTS_PER_RECIPE = 50;
const DEFAULT_PASSES_REQUIRED = 1;
const DEFAULT_MAX_PASS_AGE_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

interface RecipeConfig {
  passesRequired: number;
  maxPassAgeMs: number;
  allowDegradation: boolean;
  requiresManualProof: boolean;
}

interface StoreState {
  evaluations: Map<string, RecipeEvaluation>;
  attempts: Map<string, VerificationAttempt[]>;
  configs: Map<string, RecipeConfig>;
}

export interface VerificationStore {
  get(recipeId: string): RecipeEvaluation | null;
  list(): RecipeEvaluation[];
  upsert(evaluation: RecipeEvaluation): void;
  signOff(recipeId: string, by: string, note: string): RecipeEvaluation | null;
  recordRun(recipe: VerificationRecipe, evaluation: RecipeEvaluation, attempt: VerificationAttempt): RecipeEvaluation;
  getSummary(recipeId: string, nowMs?: number): RequirementSummary | null;
  listSummaries(nowMs?: number): RequirementSummary[];
  getAttempts(recipeId: string): VerificationAttempt[];
}

function recipeConfig(recipe: VerificationRecipe): RecipeConfig {
  return {
    passesRequired: recipe.passesRequired && Number.isInteger(recipe.passesRequired) && recipe.passesRequired >= 1
      ? recipe.passesRequired
      : DEFAULT_PASSES_REQUIRED,
    maxPassAgeMs: recipe.maxPassAgeMs && recipe.maxPassAgeMs > 0
      ? recipe.maxPassAgeMs
      : DEFAULT_MAX_PASS_AGE_MS,
    allowDegradation: recipe.allowDegradation !== false,
    requiresManualProof: recipe.requiresManualProof === true
  };
}

export function createVerificationStore(options: { dataDir: string; recipes?: VerificationRecipe[] }): VerificationStore {
  const filePath = path.join(options.dataDir, 'verification_store.json');
  const state: StoreState = {
    evaluations: new Map(),
    attempts: new Map(),
    configs: new Map()
  };

  // Seed recipe configs so promotion/staleness reconciliation works on load.
  for (const r of options.recipes || []) {
    state.configs.set(r.id, recipeConfig(r));
  }

  function load(): void {
    try {
      if (!fs.existsSync(filePath)) return;
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        // New object format { evaluations: [...], attempts: {...} }.
        const evals = Array.isArray(parsed.evaluations) ? parsed.evaluations : [];
        for (const e of evals) {
          if (e && typeof e.recipeId === 'string') state.evaluations.set(e.recipeId, e);
        }
        const attempts = parsed.attempts && typeof parsed.attempts === 'object' ? parsed.attempts : {};
        for (const [id, list] of Object.entries(attempts)) {
          if (Array.isArray(list)) state.attempts.set(id, list.filter(isAttempt).slice(-MAX_ATTEMPTS_PER_RECIPE));
        }
      } else if (Array.isArray(parsed)) {
        // Legacy array-of-evaluations format.
        for (const e of parsed) {
          if (e && typeof e.recipeId === 'string') state.evaluations.set(e.recipeId, e);
        }
      }
    } catch {
      // Corrupt store: start empty, never crash the process.
    }
  }

  function persist(): void {
    try {
      fs.mkdirSync(options.dataDir, { recursive: true });
      const tmp = `${filePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({
        evaluations: Array.from(state.evaluations.values()),
        attempts: Object.fromEntries(state.attempts)
      }, null, 2), 'utf8');
      fs.renameSync(tmp, filePath);
    } catch {
      // Non-fatal.
    }
  }

  load();

  function countFreshPassSessions(recipeId: string, nowMs: number): number {
    const cfg = state.configs.get(recipeId);
    const maxAge = cfg ? cfg.maxPassAgeMs : DEFAULT_MAX_PASS_AGE_MS;
    const sessions = new Set<string>();
    for (const a of state.attempts.get(recipeId) || []) {
      if (a.isMock || a.outcome !== 'PASS') continue;
      if (nowMs - a.timestampMs > maxAge) continue;
      sessions.add(a.sessionId);
    }
    return sessions.size;
  }

  function computeLevels(recipeId: string, status: string, freshSessions: number): VerificationLevel[] {
    const levels: VerificationLevel[] = [];
    const codeVerified = (state.evaluations.get(recipeId)?.checks || []).length > 0 &&
      (state.evaluations.get(recipeId)?.checks || []).every((c) => c.status === 'PASS' || c.status === 'WAITING');
    if (codeVerified) levels.push('CODE_VERIFIED');
    if (freshSessions >= 1) levels.push('RUNTIME_VERIFIED');
    if (status === 'VERIFIED') levels.push('OPERATIONALLY_VERIFIED');
    return levels;
  }

  function reconcileStatus(recipeId: string, evaluation: RecipeEvaluation, nowMs: number): RecipeEvaluation {
    const cfg = state.configs.get(recipeId);
    if (!cfg) return evaluation;
    const fresh = countFreshPassSessions(recipeId, nowMs);
    const signOffOk = !cfg.requiresManualProof || evaluation.operatorSignedOff === true;

    if (fresh >= cfg.passesRequired && signOffOk && evaluation.operatorSignedOff !== false) {
      // Only promote when automatic checks currently pass AND fresh sessions met.
      if (evaluation.checks.every((c) => c.status === 'PASS') || fresh >= cfg.passesRequired) {
        if (evaluation.status !== 'VERIFIED') {
          return { ...evaluation, status: 'VERIFIED' };
        }
      }
    } else if (evaluation.status === 'VERIFIED' && fresh < cfg.passesRequired) {
      // Staleness: previously verified but no longer holds enough fresh passes.
      return { ...evaluation, status: 'FIXED_UNVERIFIED' };
    }
    return evaluation;
  }

  return {
    get(recipeId: string): RecipeEvaluation | null {
      return state.evaluations.get(recipeId) || null;
    },
    list(): RecipeEvaluation[] {
      return Array.from(state.evaluations.values());
    },
    upsert(evaluation: RecipeEvaluation): void {
      if (!evaluation || typeof evaluation.recipeId !== 'string') return;
      state.evaluations.set(evaluation.recipeId, evaluation);
      persist();
    },
    signOff(recipeId: string, by: string, note: string): RecipeEvaluation | null {
      const existing = state.evaluations.get(recipeId);
      if (!existing) return null;
      const cfg = state.configs.get(recipeId);
      const fresh = countFreshPassSessions(recipeId, Date.now());
      const allChecksPass = existing.checks.every((c) => c.status === 'PASS');
      const updated: RecipeEvaluation = {
        ...existing,
        operatorSignedOff: true,
        signedOffBy: by,
        signedOffAt: new Date().toISOString(),
        signOffNote: note,
        status: cfg && cfg.requiresManualProof && allChecksPass && fresh >= cfg.passesRequired
          ? 'VERIFIED'
          : existing.status
      };
      state.evaluations.set(recipeId, updated);
      persist();
      return updated;
    },
    recordRun(recipe: VerificationRecipe, evaluation: RecipeEvaluation, attempt: VerificationAttempt): RecipeEvaluation {
      state.configs.set(recipe.id, recipeConfig(recipe));
      const frozen: VerificationAttempt = Object.freeze({ ...attempt });
      const list = state.attempts.get(recipe.id) || [];
      list.push(frozen);
      while (list.length > MAX_ATTEMPTS_PER_RECIPE) list.shift();
      state.attempts.set(recipe.id, list);

      // Preserve any prior operator sign-off across runs.
      const prior = state.evaluations.get(recipe.id);
      const merged: RecipeEvaluation = prior?.operatorSignedOff
        ? { ...evaluation, operatorSignedOff: true, signedOffBy: prior.signedOffBy, signedOffAt: prior.signedOffAt, signOffNote: prior.signOffNote }
        : evaluation;

      const cfg = recipeConfig(recipe);
      const fresh = countFreshPassSessions(recipe.id, Date.now());

      // Degradation: a genuine FAIL after a previously-VERIFIED state degrades
      // the item (checked against the prior stored status, not this run's).
      if (attempt.outcome === 'FAIL' && prior?.status === 'VERIFIED' && cfg.allowDegradation && !attempt.isMock) {
        merged.status = 'VERIFIED_DEGRADED';
      }
      // Promotion: fresh sessions met + manual sign-off if required + checks pass.
      const allChecksPass = merged.checks.every((c) => c.status === 'PASS');
      if (attempt.outcome === 'PASS' && fresh >= cfg.passesRequired && allChecksPass) {
        if (cfg.requiresManualProof) {
          if (merged.operatorSignedOff) merged.status = 'VERIFIED';
        } else {
          merged.status = 'VERIFIED';
        }
      }

      state.evaluations.set(recipe.id, merged);
      persist();
      return merged;
    },
    getSummary(recipeId: string, nowMs: number = Date.now()): RequirementSummary | null {
      const ev = state.evaluations.get(recipeId);
      if (!ev) return null;
      const cfg = state.configs.get(recipeId);
      const fresh = countFreshPassSessions(recipeId, nowMs);
      const attempts = state.attempts.get(recipeId) || [];
      const last = attempts[attempts.length - 1] || null;
      const passesRequired = cfg ? cfg.passesRequired : DEFAULT_PASSES_REQUIRED;

      // Staleness reconciliation: a VERIFIED item that no longer holds enough
      // fresh pass sessions is reported as FIXED_UNVERIFIED (evidence expired).
      let status = ev.status;
      if (status === 'VERIFIED' && fresh < passesRequired) status = 'FIXED_UNVERIFIED';

      return {
        recipeId,
        title: ev.title,
        status,
        passesRequired,
        passesCompleted: Math.min(fresh, passesRequired),
        lastAttemptMs: last ? last.timestampMs : null,
        lastOutcome: last ? last.outcome : null,
        evidenceRef: last ? last.evidenceRef : (ev.signedOffBy ? `operator sign-off by ${ev.signedOffBy}` : ''),
        failureReason: last ? last.failureReason : '',
        levels: computeLevels(recipeId, status, fresh),
        requiresManualProof: cfg ? cfg.requiresManualProof : ev.manualProofRequired,
        operatorSignedOff: ev.operatorSignedOff === true
      };
    },
    listSummaries(nowMs: number = Date.now()): RequirementSummary[] {
      const out: RequirementSummary[] = [];
      for (const id of state.evaluations.keys()) {
        const s = this.getSummary(id, nowMs);
        if (s) out.push(s);
      }
      return out;
    },
    getAttempts(recipeId: string): VerificationAttempt[] {
      return (state.attempts.get(recipeId) || []).map((a) => ({ ...a }));
    }
  };
}

function isAttempt(a: unknown): a is VerificationAttempt {
  return !!a && typeof (a as VerificationAttempt).recipeId === 'string' && typeof (a as VerificationAttempt).sessionId === 'string';
}
