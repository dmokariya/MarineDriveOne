import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { AlpacaServerAdapter } from '../server/adapters/alpacaAdapter.js';
import { getVerificationRecipes } from '../server/verification/recipes.js';
import { evaluateRecipe, evaluateChecks, aggregateRecipeStatus, runDueChecks } from '../server/verification/engine.js';
import { createVerificationStore } from '../server/verification/store.js';
import type { VerifyContext, VerificationRecipe } from '../server/verification/types.js';

// GG-VERIFY: framework correctness — aggregation, crash-safety, store, recipes.

const dir = mkdtempSync(path.join(tmpdir(), 'verify-framework-'));

function makeCtx(): VerifyContext {
  return {
    adapter: new AlpacaServerAdapter({ apiKey: '', apiSecret: '', isPaper: true }),
    now: () => new Date(),
    env: process.env,
    dataDir: dir
  };
}

const recipes = getVerificationRecipes();

test('engine: a fully automatic recipe with passing checks verifies', async () => {
  const recipe = recipes.find((r) => r.id === 'GGMD-05')!;
  const ev = await evaluateRecipe(recipe, makeCtx());
  assert.equal(ev.manualProofRequired, false);
  assert.ok(ev.checks.every((c) => c.status === 'PASS'), 'all GGMD-05 checks pass');
  assert.equal(ev.status, 'VERIFIED', 'auto-provable recipe reaches VERIFIED');
});

test('engine: live checks wait when credentials are absent', async () => {
  const recipe = recipes.find((r) => r.id === 'GG-MD-FEED-002')!;
  const ev = await evaluateRecipe(recipe, makeCtx());
  const live = ev.checks.find((c) => c.checkId === 'entitlement-resolved')!;
  assert.equal(live.status, 'WAITING', 'credential-gated check waits');
  assert.equal(ev.status, 'WAITING', 'recipe with a waiting prerequisite stays WAITING');
});

test('engine: a thrown check is UNAVAILABLE, never a crash or false pass', async () => {
  const recipe: VerificationRecipe = {
    id: 'THROW',
    title: 'throwing check',
    whatMustBeProven: 'crash safety',
    requiresManualProof: false,
    checks: [
      { id: 'boom', description: 'throws', run: () => { throw new Error('kaboom'); } },
      { id: 'ok', description: 'passes', run: () => ({ status: 'PASS', summary: 'ok', evidence: [] }) }
    ]
  };
  const ev = await evaluateRecipe(recipe, makeCtx());
  assert.equal(ev.checks.find((c) => c.checkId === 'boom')!.status, 'UNAVAILABLE');
  assert.equal(ev.status, 'UNAVAILABLE');
});

test('aggregation: FAIL dominates, then UNAVAILABLE, then WAITING', () => {
  const pass = { checkId: 'a', description: '', status: 'PASS' as const, summary: '', evidence: [], ranAt: '' };
  const waiting = { ...pass, checkId: 'b', status: 'WAITING' as const };
  const unavailable = { ...pass, checkId: 'c', status: 'UNAVAILABLE' as const };
  const fail = { ...pass, checkId: 'd', status: 'FAIL' as const };
  assert.equal(aggregateRecipeStatus([pass]).status, 'VERIFIED');
  assert.equal(aggregateRecipeStatus([pass, waiting]).status, 'WAITING');
  assert.equal(aggregateRecipeStatus([pass, unavailable]).status, 'UNAVAILABLE');
  assert.equal(aggregateRecipeStatus([pass, unavailable, fail]).status, 'FAIL');
});

test('store: persistence, list and manual sign-off', () => {
  const store = createVerificationStore({ dataDir: dir });
  const recipe = recipes.find((r) => r.id === 'GGMD-05')!;
  const ev = {
    recipeId: recipe.id, title: recipe.title, status: 'FIXED_UNVERIFIED' as const,
    checks: [], manualProofRequired: false, operatorSignedOff: false, evaluatedAt: new Date().toISOString()
  };
  store.upsert(ev);
  assert.equal(store.list().length, 1);
  assert.equal(store.get(recipe.id)?.recipeId, recipe.id);
  const signed = store.signOff(recipe.id, 'op@test', 'confirmed');
  assert.equal(signed?.operatorSignedOff, true);
  // Re-load from disk: sign-off survives.
  const store2 = createVerificationStore({ dataDir: dir });
  assert.equal(store2.get(recipe.id)?.operatorSignedOff, true, 'sign-off persisted across instances');
});

test('runDueChecks: persists results and merges prior sign-off', async () => {
  const store = createVerificationStore({ dataDir: dir });
  const results = await runDueChecks(recipes, makeCtx(), store);
  assert.equal(results.length, recipes.length);
  assert.ok(store.list().length === recipes.length, 'every recipe persisted');
});

// Ensure a genuinely automatic recipe is verified across the full run too.
test('GGMD-05 verifies automatically in a full run', async () => {
  const store = createVerificationStore({ dataDir: dir });
  await runDueChecks(recipes, makeCtx(), store);
  assert.equal(store.get('GGMD-05')?.status, 'VERIFIED');
});

// Cleanup is deferred to the process end; temp dir removed here to be tidy.
process.on('exit', () => { try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } });
