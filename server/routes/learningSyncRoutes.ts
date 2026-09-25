import type { Express, RequestHandler } from 'express';
import { getLearningSyncHealth } from '../evidenceDurableMirror.js';
import { getStatusSignals } from '../learningStatusSignals.js';

/**
 * Part 4: learning/evidence sync health (SYNCED / N PENDING / ERROR). Private
 * operational diagnostic, operator-gated. Never gates execution.
 */
export function registerLearningSyncRoutes(app: Express, requireOperatorAuth: RequestHandler, requireTerminalAuth: RequestHandler): void {
  app.get('/api/evidence/sync-health', requireOperatorAuth, (_req, res) => {
    try {
      res.json({ success: true, ...getLearningSyncHealth(), mayAlterTrading: false });
    } catch (err: unknown) {
      res.status(500).json({ success: false, message: err instanceof Error ? err.message : String(err) });
    }
  });

  /**
   * Cheap bounded status for the LEARNING / BRAIN operator badges. Composes four
   * already-cached O(1) reads — it does NOT run the learning pipeline or build a
   * report, so it is safe to poll on the status cadence (unlike
   * /api/evidence/learning-pipeline). Terminal-auth, read-only.
   */
  app.get('/api/evidence/status-signals', requireTerminalAuth, (_req, res) => {
    try {
      res.json(getStatusSignals());
    } catch (err: unknown) {
      res.status(500).json({ success: false, message: err instanceof Error ? err.message : String(err) });
    }
  });
}
