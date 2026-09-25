import type { Express, RequestHandler } from 'express';
import { getLearningSyncHealth } from '../evidenceDurableMirror.js';

/**
 * Part 4: learning/evidence sync health (SYNCED / N PENDING / ERROR). Private
 * operational diagnostic, operator-gated. Never gates execution.
 */
export function registerLearningSyncRoutes(app: Express, requireOperatorAuth: RequestHandler): void {
  app.get('/api/evidence/sync-health', requireOperatorAuth, (_req, res) => {
    try {
      res.json({ success: true, ...getLearningSyncHealth(), mayAlterTrading: false });
    } catch (err: unknown) {
      res.status(500).json({ success: false, message: err instanceof Error ? err.message : String(err) });
    }
  });
}
