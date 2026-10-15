// server/verification/engine.ts
// Crash-safe verification engine. Evaluates a recipe's checks, aggregates a
// recipe status from PASS/FAIL/WAITING/UNAVAILABLE, and never infers success
// from the absence of errors. Each check is isolated: a throw or a hang becomes
// a FAIL/UNAVAILABLE result, never a crash and never a false PASS.

import type {
  AttemptOutcome,
  CheckEvaluation,
  CheckResult,
  RecipeEvaluation,
  RequirementSummary,
  VerificationAttempt,
  VerificationRecipe,
  VerifyContext
} from './types.js';
import type { VerificationStore } from './store.js';
import { getServerBuildIdentity } from '../../src/buildIdentity.js';
import { etDateKey } from '../../src/utils/etClock.js';

const CHECK_TIMEOUT_MS = 8_000;

const EVIDENCE_ERROR: CheckResult = {
  status: 'UNAVAILABLE',
  summary: 'Check threw unexpectedly; treated as unavailable (never inferred as pass).',
  evidence: []
};

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

function withTimeout(run: () => Promise<CheckResult> | CheckResult): Promise<CheckResult> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (r: CheckResult) => {
      if (!settled) {
        settled = true;
        resolve(r);
      }
    };
    const timer = setTimeout(() => {
      finish({
        status: 'UNAVAILABLE',
        summary: `Check exceeded ${CHECK_TIMEOUT_MS}ms; treated as unavailable.`,
        evidence: []
      });
    }, CHECK_TIMEOUT_MS);
    Promise.resolve()
      .then(run)
      .then((r) => { clearTimeout(timer); finish(r); })
      .catch((err: unknown) => {
        clearTimeout(timer);
        finish({
          status: 'UNAVAILABLE',
          summary: `Check failed: ${err instanceof Error ? err.message : String(err)}`,
          evidence: [{ key: 'error', value: err instanceof Error ? err.message : String(err), kind: 'observed' }]
        });
      });
  });
}

export async function evaluateChecks(
  recipe: VerificationRecipe,
  ctx: VerifyContext
): Promise<CheckEvaluation[]> {
  const evaluations: CheckEvaluation[] = [];
  for (const check of recipe.checks) {
    const startedAt = ctx.now().getTime();
    if (check.prereq) {
      const prereq = check.prereq(ctx);
      if (!prereq.met) {
        evaluations.push({
          checkId: check.id,
          description: check.description,
          status: 'WAITING',
          summary: prereq.reason,
          evidence: [{ key: 'prereq', value: prereq.reason, kind: 'observed' }],
          ranAt: iso(startedAt)
        });
        continue;
      }
    }
    const result = await withTimeout(() => check.run(ctx));
    evaluations.push({
      checkId: check.id,
      description: check.description,
      status: result.status,
      summary: result.summary,
      evidence: result.evidence,
      ranAt: iso(startedAt)
    });
  }
  return evaluations;
}

export function aggregateRecipeStatus(evaluations: CheckEvaluation[]): {
  status: RecipeEvaluation['status'];
  summary: string;
} {
  const statuses = evaluations.map((e) => e.status);
  if (statuses.length === 0) return { status: 'UNAVAILABLE', summary: 'No checks defined for this recipe.' };
  if (statuses.includes('FAIL')) {
    return { status: 'FAIL', summary: 'At least one check failed.' };
  }
  if (statuses.includes('UNAVAILABLE')) {
    return { status: 'UNAVAILABLE', summary: 'A required check could not be evaluated.' };
  }
  if (statuses.includes('WAITING')) {
    return { status: 'WAITING', summary: 'A runtime prerequisite is not yet met.' };
  }
  return { status: 'VERIFIED', summary: 'All automatic checks passed.' };
}

export async function evaluateRecipe(
  recipe: VerificationRecipe,
  ctx: VerifyContext
): Promise<RecipeEvaluation> {
  const checks = await evaluateChecks(recipe, ctx);
  const aggregate = aggregateRecipeStatus(checks);
  const autoPassed = aggregate.status === 'VERIFIED';
  const status: RecipeEvaluation['status'] =
    !autoPassed
      ? aggregate.status
      : (recipe.requiresManualProof ? 'FIXED_UNVERIFIED' : 'VERIFIED');

  return {
    recipeId: recipe.id,
    title: recipe.title,
    status,
    checks,
    manualProofRequired: recipe.requiresManualProof,
    operatorSignedOff: false,
    evaluatedAt: new Date(ctx.now().getTime()).toISOString()
  };
}

/**
 * Distill an evaluation's checks into a machine-readable attempt outcome.
 * A synthetic/mock run (all checks WAITING for prereqs with no real observation)
 * is recorded as WAITING — never PASS.
 */
function outcomeFromChecks(evaluation: RecipeEvaluation): AttemptOutcome {
  const statuses = evaluation.checks.map((c) => c.status);
  if (statuses.includes('FAIL')) return 'FAIL';
  if (statuses.includes('UNAVAILABLE')) return 'UNAVAILABLE';
  if (statuses.includes('WAITING')) return 'WAITING';
  return 'PASS';
}

/**
 * Run all recipes, record an immutable attempt per recipe, and persist. The
 * store is the ONLY authority that promotes FIXED_UNVERIFIED -> FIXED_VERIFIED,
 * based on distinct fresh ET-day sessions with a genuine PASS (plus operator
 * sign-off for manual recipes). Prior sign-off survives re-runs; a later genuine
 * FAIL degrades a verified item (see store.recordRun).
 */
export async function runDueChecks(
  recipes: VerificationRecipe[],
  ctx: VerifyContext,
  store: VerificationStore
): Promise<RecipeEvaluation[]> {
  const identity = getServerBuildIdentity();
  const startedAt = ctx.now().getTime();
  const results: RecipeEvaluation[] = [];
  for (const recipe of recipes) {
    const fresh = await evaluateRecipe(recipe, ctx);
    const attempt: VerificationAttempt = {
      recipeId: recipe.id,
      sessionId: etDateKey(startedAt),
      timestampMs: startedAt,
      outcome: outcomeFromChecks(fresh),
      isMock: false,
      appVersion: identity.version,
      commitSHA: identity.gitShortSha,
      environment: identity.environment,
      latencyMs: Math.max(0, ctx.now().getTime() - startedAt),
      evidenceRef: '',
      failureReason: ''
    };
    const merged = store.recordRun(recipe, fresh, attempt);
    results.push(merged);
  }
  return results;
}

/** Convenience: summary read model for the UI. */
export function listVerificationSummaries(store: VerificationStore, nowMs?: number): RequirementSummary[] {
  return store.listSummaries(nowMs);
}

/**
 * Passive-observer helper: return only the recipes that still need runtime
 * proof (not yet FIXED_VERIFIED). Already-verified recipes are skipped so a
 * passive run never performs repeated expensive re-verification; the
 * operator-triggered "Run due checks" still re-runs everything.
 */
export function selectDueRecipes(
  recipes: VerificationRecipe[],
  verifiedRecipeIds: ReadonlySet<string>
): VerificationRecipe[] {
  return recipes.filter((r) => !verifiedRecipeIds.has(r.id));
}

/**
 * Passive-observer helper: recipes safe to run unattended.
 *
 * A `requiresManualProof` recipe can never be promoted to VERIFIED by a passive
 * run (evaluateRecipe holds it at FIXED_UNVERIFIED), so `selectDueRecipes` would
 * return it as "due" forever. Some manual-proof recipes have real side effects —
 * GG-VRF-004 places a Paper order — so an unattended cadence that re-fires them
 * every interval would repeatedly place live orders. Manual-proof recipes must
 * only run on an explicit operator action ("Run due checks"), so they are
 * excluded here.
 */
export function selectPassiveRecipes(
  recipes: VerificationRecipe[],
  verifiedRecipeIds: ReadonlySet<string>
): VerificationRecipe[] {
  return recipes.filter((r) => !verifiedRecipeIds.has(r.id) && !r.requiresManualProof);
}

export { EVIDENCE_ERROR };
