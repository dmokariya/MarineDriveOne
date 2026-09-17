// server/routes/verificationRoutes.ts
// GG-VERIFY routes. Read-only list + operator-triggered "Run due checks" +
// operator sign-off. Read-only by default; never enables Live or places orders.

import type { Express, RequestHandler } from 'express';
import { AlpacaServerAdapter } from '../adapters/alpacaAdapter.js';
import { getVerificationRecipes } from '../verification/recipes.js';
import { runDueChecks } from '../verification/engine.js';
import { createVerificationStore } from '../verification/store.js';
import { createEvidenceLog } from '../verification/evidenceLog.js';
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
  const adapter = new AlpacaServerAdapter();

  const makeContext = (): VerifyContext => ({
    adapter,
    now: () => new Date(),
    env: process.env,
    dataDir: DATA_DIR
  });

  let running: Promise<RecipeEvaluation[]> | null = null;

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
