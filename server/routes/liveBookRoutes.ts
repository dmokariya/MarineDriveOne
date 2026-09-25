import type { Express, RequestHandler } from 'express';
import { getCachedLiveBook, loadLiveBook, runLiveReconciliation } from '../livePositionReconciler.js';

/**
 * S2: read-only canonical LIVE book endpoint. Serves the server-reconciled Alpaca
 * LIVE positions/orders so the UI reads canonical truth instead of reconstructing
 * it from the browser. Reconciliation here never places orders. Terminal-auth.
 */
export function registerLiveBookRoutes(app: Express, requireTerminalAuth: RequestHandler): void {
  app.get('/api/alpaca/live-book', requireTerminalAuth, async (_req, res) => {
    try {
      const book = getCachedLiveBook() ?? await loadLiveBook();
      res.json({
        success: true,
        book,
        verified: book.verified,
        hasOpenPositions: book.positions.length > 0,
        unmanagedCount: book.unmanaged.length,
        lastReconcileError: book.lastReconcileError,
        mayAlterTrading: false
      });
    } catch (err: unknown) {
      res.status(500).json({ success: false, message: err instanceof Error ? err.message : String(err) });
    }
  });

  // Operator-triggered reconciliation (read-only against Alpaca; never places orders).
  app.post('/api/alpaca/live-book/reconcile', requireTerminalAuth, async (_req, res) => {
    try {
      const result = await runLiveReconciliation();
      res.json({ success: result.ok, reason: result.reason ?? null, structural: result.structural, book: result.book, mayAlterTrading: false });
    } catch (err: unknown) {
      res.status(500).json({ success: false, message: err instanceof Error ? err.message : String(err) });
    }
  });
}
