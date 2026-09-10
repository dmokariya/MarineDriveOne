// server/verification/engine.ts
// Crash-safe verification engine. Evaluates a recipe's checks, aggregates a
// recipe status from PASS/FAIL/WAITING/UNAVAILABLE, and never infers success
// from the absence of errors. Each check is isolated: a throw or a hang becomes
// a FAIL/UNAVAILABLE result, never a crash and never a false PASS.

import type {
  CheckEvaluation,
  CheckResult,
  RecipeEvaluation,
  VerificationRecipe,
  VerifyContext
} from './types.js';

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
 * Run all recipes and persist, merging any prior operator sign-off (a sign-off
 * survives re-runs and completes a manual-proof item only when automatic
 * checks still pass).
 */
export async function runDueChecks(
  recipes: VerificationRecipe[],
  ctx: VerifyContext,
  store: { get: (id: string) => RecipeEvaluation | null; upsert: (e: RecipeEvaluation) => void }
): Promise<RecipeEvaluation[]> {
  const results: RecipeEvaluation[] = [];
  for (const recipe of recipes) {
    const fresh = await evaluateRecipe(recipe, ctx);
    const prior = store.get(recipe.id);
    if (prior?.operatorSignedOff) {
      fresh.operatorSignedOff = true;
      fresh.signedOffBy = prior.signedOffBy;
      fresh.signedOffAt = prior.signedOffAt;
      fresh.signOffNote = prior.signOffNote;
      if (fresh.checks.every((c) => c.status === 'PASS') && fresh.manualProofRequired) {
        fresh.status = 'VERIFIED';
      }
    }
    store.upsert(fresh);
    results.push(fresh);
  }
  return results;
}

export { EVIDENCE_ERROR };
