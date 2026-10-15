// server/routes/verificationRoutes.ts
// GG-VERIFY routes. Read-only list + operator-triggered "Run due checks" +
// operator sign-off. Read-only by default; never enables Live or places orders.

import type { Express, RequestHandler } from 'express';
import { getAlpacaServerAdapter } from '../adapters/alpacaAdapter.js';
import { getVerificationRecipes } from '../verification/recipes.js';
import { runDueChecks, selectPassiveRecipes } from '../verification/engine.js';
import { createVerificationStore } from '../verification/store.js';
import { createEvidenceLog } from '../verification/evidenceLog.js';
import { getMarketSessionET } from '../utils/usMarketSession.js';
import { notify } from '../alertPipeline.js';
import type { VerifyContext, RecipeEvaluation } from '../verification/types.js';

const DATA_DIR = process.env.MARINEDRIVE_DATA_DIR || process.env.GOLDENGATE_DATA_DIR || 'data';

export function registerVerificationRoutes(
  app: Express,
  requireTerminalAuth: RequestHandler,
  requireOperatorAuth: (req: unknown, res: unknown, next: () => void) => void
): void {
  const recipes = getVerificationRecipes();
  const store = createVerificationStore({ dataDir: DATA_DIR, recipes });
  const evidenceLog = createEvidenceLog({ dataDir: DATA_DIR });

  // Resolve the CURRENT process adapter at run time (never a captured startup
  // instance), so verification sees operator-saved/vault credentials.
  const makeContext = (): VerifyContext => ({
    adapter: getAlpacaServerAdapter(),
    now: () => new Date(),
    env: process.env,
    dataDir: DATA_DIR
  });

  let running: Promise<RecipeEvaluation[]> | null = null;

  // ── Passive runtime observer (GG-RVF-01 follow-up) ──
  // During regular US market hours the server naturally observes its own live
  // Alpaca state (entitlements, account, option contracts). Re-run the recipes
  // that are NOT yet FIXED_VERIFIED on a bounded cadence so genuine multi-day
  // PASS evidence accumulates WITHOUT operator clicks. Bounded + fire-and-forget:
  // a failure here never affects the server or trading. Already-VERIFIED recipes
  // are skipped (no repeated expensive re-verification); MANUAL-PROOF recipes are
  // also excluded because they can never auto-promote and may have real side
  // effects (GG-VRF-004 places a Paper order), so they must not re-fire on every
  // cadence. The operator-triggered "Run due checks" still re-runs everything.
  const PASSIVE_INTERVAL_MS = 30 * 60 * 1000; // 30 minutes
  let passiveTimer: ReturnType<typeof setInterval> | null = null;

  async function runPassiveDueChecks(): Promise<void> {
    try {
      if (running) return;
      if (!getAlpacaServerAdapter().hasCredentials()) return;
      if (getMarketSessionET(new Date()).bucket !== 'REGULAR') return;
      const verifiedIds = new Set(store.listSummaries().filter((s) => s.status === 'VERIFIED').map((s) => s.recipeId));
      const due = selectPassiveRecipes(recipes, verifiedIds);
      if (due.length === 0) return;
      running = runDueChecks(due, makeContext(), store).finally(() => { running = null; });
      const results = await running;
      for (const e of results) {
        evidenceLog.append(e.recipeId, { status: e.status, passive: true, observedChecks: e.checks.map((c) => ({ id: c.checkId, status: c.status })) });
        // Emit alert on recipe status change
        const prevStatus = store.listSummaries().find((s) => s.recipeId === e.recipeId)?.status;
        if (prevStatus && prevStatus !== e.status) {
          if (e.status === 'FAIL') {
            const failedCheck = e.checks.find((c) => c.status === 'FAIL');
            notify({
              severity: 'WARNING',
              component: 'VERIFICATION',
              eventCode: 'RECIPE_FAILED',
              title: `Runtime verification failed: ${e.recipeId}`,
              whatHappened: `Check "${failedCheck?.checkId || 'unknown'}" did not pass: ${failedCheck?.summary || 'unknown reason'}`,
              impact: 'Recipe remains FIXED_UNVERIFIED; cannot promote to VERIFIED.',
              automaticActionTaken: 'Passive observer will retry during next market session.',
              humanActionRequired: 'Review the verification panel for details and re-run if configuration changed.',
              suggestedFix: 'Ensure Alpaca credentials, feed entitlements, and market hours are correct.'
            });
          } else if (e.status === 'VERIFIED' || e.status === 'VERIFIED_DEGRADED') {
            notify({
              severity: 'RECOVERY',
              component: 'VERIFICATION',
              eventCode: 'RECIPE_PROMOTED',
              title: `Runtime verification promoted: ${e.recipeId}`,
              whatHappened: `Recipe achieved ${e.status} with genuine multi-session evidence.`,
              impact: 'Recipe is now VERIFIED in the deployed environment.',
              automaticActionTaken: 'Promotion recorded; no further runs required unless regression.',
              humanActionRequired: 'Informational.',
              suggestedFix: 'No action required.'
            });
          }
        }
      }
    } catch {
      // Passive verification must never affect the server or trading.
    }
  }

  passiveTimer = setInterval(() => { void runPassiveDueChecks(); }, PASSIVE_INTERVAL_MS);
  if (typeof passiveTimer.unref === 'function') passiveTimer.unref();
  // Kick once shortly after boot so a long-running server starts accumulating.
  const bootTimer = setTimeout(() => { void runPassiveDueChecks(); }, 60_000);
  if (typeof bootTimer.unref === 'function') bootTimer.unref();

  app.get('/api/verification', requireTerminalAuth, (_req, res) => {
    const summaries = store.listSummaries();
    const evaluations = store.list();
    res.json({
      ok: true,
      recipes: recipes.map((r) => {
        const s = summaries.find((x) => x.recipeId === r.id);
        const ev = evaluations.find((e) => e.recipeId === r.id);
        return {
          id: r.id,
          title: r.title,
          whatMustBeProven: r.whatMustBeProven,
          manualProofRequired: r.requiresManualProof,
          manualProofReason: r.manualProofReason,
          status: s?.status ?? ev?.status ?? 'FIXED_UNVERIFIED',
          passesRequired: s?.passesRequired ?? 1,
          passesCompleted: s?.passesCompleted ?? 0,
          levels: s?.levels ?? [],
          attempts: store.getAttempts(r.id),
          lastEvaluation: ev ?? null
        };
      }),
      evidence: evidenceLog.list()
    });
  });

  app.post('/api/verification/run', requireTerminalAuth, async (_req, res) => {
    if (running) {
      res.status(429).json({ ok: false, error: 'Verification already running.' });
      return;
    }
    running = (async () => {
      try {
        return await runDueChecks(recipes, makeContext(), store);
      } finally {
        running = null;
      }
    })();
try {
        const results = await running;
        // Passive evidence: append a sanitized observation per recipe so the log
        // accumulates runtime history (status + key observed values only).
        for (const e of results) {
          evidenceLog.append(e.recipeId, {
            status: e.status,
            manualProofRequired: e.manualProofRequired,
            observedChecks: e.checks.map((c) => ({ id: c.checkId, status: c.status }))
          });
          // Emit alert on recipe status change
          const prevStatus = store.listSummaries().find((s) => s.recipeId === e.recipeId)?.status;
          if (prevStatus && prevStatus !== e.status) {
            if (e.status === 'FAIL') {
              const failedCheck = e.checks.find((c) => c.status === 'FAIL');
              notify({
                severity: 'WARNING',
                component: 'VERIFICATION',
                eventCode: 'RECIPE_FAILED',
                title: `Runtime verification failed: ${e.recipeId}`,
                whatHappened: `Check "${failedCheck?.checkId || 'unknown'}" did not pass: ${failedCheck?.summary || 'unknown reason'}`,
                impact: 'Recipe remains FIXED_UNVERIFIED; cannot promote to VERIFIED.',
                automaticActionTaken: 'Passive observer will retry during next market session.',
                humanActionRequired: 'Review the verification panel for details and re-run if configuration changed.',
                suggestedFix: 'Ensure Alpaca credentials, feed entitlements, and market hours are correct.'
              });
            } else if (e.status === 'VERIFIED' || e.status === 'VERIFIED_DEGRADED') {
              notify({
                severity: 'RECOVERY',
                component: 'VERIFICATION',
                eventCode: 'RECIPE_PROMOTED',
                title: `Runtime verification promoted: ${e.recipeId}`,
                whatHappened: `Recipe achieved ${e.status} with genuine multi-session evidence.`,
                impact: 'Recipe is now VERIFIED in the deployed environment.',
                automaticActionTaken: 'Promotion recorded; no further runs required unless regression.',
                humanActionRequired: 'Informational.',
                suggestedFix: 'No action required.'
              });
            }
          }
        }
        res.json({
          ok: true,
          summary: results.reduce((acc, e) => ({ ...acc, [e.status]: (acc[e.status] ?? 0) + 1 }), {} as Record<string, number>),
          evaluations: results
        });
      } catch (err: unknown) {
        res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
      }
  });

  app.post('/api/verification/signoff', requireTerminalAuth, (req, res, next) => {
    requireOperatorAuth(req, res, next);
  }, (req, res) => {
    const recipeId = String(((req.body as Record<string, unknown>)?.recipeId as unknown) ?? '').trim();
    const note = String(((req.body as Record<string, unknown>)?.note as unknown) ?? '').trim();
    if (!recipeId) return res.status(400).json({ ok: false, error: 'recipeId required' });
    const updated = store.signOff(recipeId, 'operator', note);
    if (!updated) return res.status(404).json({ ok: false, error: 'Recipe not found or never evaluated' });
    res.json({ ok: true, evaluation: updated });
  });
}
