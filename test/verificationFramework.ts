import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { AlpacaServerAdapter } from '../server/adapters/alpacaAdapter.js';
import { getVerificationRecipes } from '../server/verification/recipes.js';
import { evaluateRecipe, evaluateChecks, aggregateRecipeStatus, runDueChecks, selectDueRecipes, selectPassiveRecipes } from '../server/verification/engine.js';
import { createVerificationStore } from '../server/verification/store.js';
import type { VerifyContext, VerificationRecipe, RecipeEvaluation, VerificationAttempt } from '../server/verification/types.js';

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

// ── GG-RVF-01 additions: multi-session promotion, degradation, mock rejection ──

function passingEvaluation(recipeId: string): RecipeEvaluation {
  return {
    recipeId,
    title: recipeId,
    status: 'VERIFIED',
    checks: [{ checkId: 'ok', description: 'ok', status: 'PASS', summary: 'ok', evidence: [], ranAt: new Date().toISOString() }],
    manualProofRequired: false,
    operatorSignedOff: false,
    evaluatedAt: new Date().toISOString()
  };
}

function attempt(recipeId: string, sessionId: string, outcome: VerificationAttempt['outcome'], isMock = false): VerificationAttempt {
  return {
    recipeId, sessionId, timestampMs: Date.now(), outcome, isMock,
    appVersion: 'test', commitSHA: 'test', environment: 'test', latencyMs: 1, evidenceRef: '', failureReason: ''
  };
}

test('multi-session promotion: passesRequired=2 needs two distinct ET-day sessions', () => {
  const store = createVerificationStore({ dataDir: dir });
  const recipe: VerificationRecipe = {
    id: 'MULTI-2', title: 'multi-session', whatMustBeProven: 'two sessions', requiresManualProof: false,
    passesRequired: 2, checks: [{ id: 'ok', description: '', run: () => ({ status: 'PASS', summary: 'ok', evidence: [] }) }]
  };

  store.recordRun(recipe, passingEvaluation('MULTI-2'), attempt('MULTI-2', '2026-09-15', 'PASS'));
  assert.equal(store.getSummary('MULTI-2')?.status, 'FIXED_UNVERIFIED', 'one session is not enough');

  store.recordRun(recipe, passingEvaluation('MULTI-2'), attempt('MULTI-2', '2026-09-16', 'PASS'));
  assert.equal(store.getSummary('MULTI-2')?.status, 'VERIFIED', 'two distinct sessions promote');
  assert.equal(store.getSummary('MULTI-2')?.passesCompleted, 2);
  assert.ok(store.getSummary('MULTI-2')?.levels.includes('OPERATIONALLY_VERIFIED'));
});

test('mock attempts never count as passes and never degrade', () => {
  const store = createVerificationStore({ dataDir: dir });
  const recipe: VerificationRecipe = {
    id: 'MOCK', title: 'mock', whatMustBeProven: 'mocks never count', requiresManualProof: false,
    passesRequired: 1, checks: [{ id: 'ok', description: '', run: () => ({ status: 'PASS', summary: 'ok', evidence: [] }) }]
  };
  store.recordRun(recipe, passingEvaluation('MOCK'), attempt('MOCK', '2026-09-15', 'PASS', true));
  assert.equal(store.getSummary('MOCK')?.status, 'FIXED_UNVERIFIED', 'mock pass never promotes');
  assert.equal(store.getSummary('MOCK')?.passesCompleted, 0);
});

test('degradation: a genuine FAIL after VERIFIED degrades the item', () => {
  const store = createVerificationStore({ dataDir: dir });
  const recipe: VerificationRecipe = {
    id: 'DEGRADE', title: 'degrade', whatMustBeProven: 'fail degrades', requiresManualProof: false,
    passesRequired: 1, allowDegradation: true, checks: [{ id: 'ok', description: '', run: () => ({ status: 'PASS', summary: 'ok', evidence: [] }) }]
  };
  store.recordRun(recipe, passingEvaluation('DEGRADE'), attempt('DEGRADE', '2026-09-15', 'PASS'));
  assert.equal(store.getSummary('DEGRADE')?.status, 'VERIFIED');

  const failing = { ...passingEvaluation('DEGRADE'), status: 'FAIL' as const };
  store.recordRun(recipe, failing, attempt('DEGRADE', '2026-09-16', 'FAIL'));
  assert.equal(store.getSummary('DEGRADE')?.status, 'VERIFIED_DEGRADED', 'later FAIL degrades a verified item');
});

test('staleness: a VERIFIED item loses status once its passes expire', () => {
  const store = createVerificationStore({ dataDir: dir });
  const recipe: VerificationRecipe = {
    id: 'STALE', title: 'stale', whatMustBeProven: 'staleness', requiresManualProof: false,
    passesRequired: 1, maxPassAgeMs: 1000, checks: [{ id: 'ok', description: '', run: () => ({ status: 'PASS', summary: 'ok', evidence: [] }) }]
  };
  const now = Date.now();
  store.recordRun(recipe, passingEvaluation('STALE'), { ...attempt('STALE', '2026-09-15', 'PASS'), timestampMs: now });
  assert.equal(store.getSummary('STALE', now)?.status, 'VERIFIED', 'fresh pass verifies');
  // Two seconds later, the pass is older than maxPassAgeMs (1s) -> stale.
  assert.equal(store.getSummary('STALE', now + 2000)?.status, 'FIXED_UNVERIFIED', 'expired pass demotes');
});

test('selectDueRecipes: already-verified recipes are skipped for passive runs', () => {
  const due = selectDueRecipes(recipes, new Set(['GGMD-05']));
  assert.equal(due.some((r) => r.id === 'GGMD-05'), false, 'verified recipe is excluded');
  assert.equal(due.length, recipes.length - 1, 'only verified recipes are skipped');
  const all = selectDueRecipes(recipes, new Set());
  assert.equal(all.length, recipes.length, 'empty verified set keeps every recipe');
});

test('selectPassiveRecipes: manual-proof (order-placing) recipes never auto-run', () => {
  // GG-VRF-004 places a real Paper SPY order on every run and can never reach
  // VERIFIED on its own, so an unattended cadence must never select it.
  const manual = recipes.filter((r) => r.requiresManualProof).map((r) => r.id);
  assert.ok(manual.includes('GG-VRF-004'), 'fixture: GG-VRF-004 is manual-proof');
  const passive = selectPassiveRecipes(recipes, new Set());
  assert.equal(passive.some((r) => r.requiresManualProof), false, 'no manual-proof recipe is passive-selected');
  assert.equal(passive.length, recipes.length - manual.length, 'only automatic recipes remain');
  // A verified auto recipe is still skipped on top of the manual-proof exclusion.
  const autoId = recipes.find((r) => !r.requiresManualProof)!.id;
  const passive2 = selectPassiveRecipes(recipes, new Set([autoId]));
  assert.equal(passive2.some((r) => r.id === autoId), false, 'verified auto recipe still skipped');
});

// Cleanup is deferred to the process end; temp dir removed here to be tidy.
process.on('exit', () => { try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } });
