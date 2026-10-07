import type { Express, RequestHandler } from 'express';
import { getLearningEvidenceWindow, getEvidenceStorageCounts } from '../tradeEvidenceStore.js';
import { computeShadowSampleProgress } from '../../src/utils/shadowSampleProgress.js';
import { buildCoverageFunnelFromOutcomes } from '../../src/utils/coverageFunnelSource.js';
import { buildForwardEvidenceReport } from '../../src/utils/forwardEvidence.js';

/**
 * Read-only GG-005 helper endpoint. Reports progress toward the representative
 * verified Shadow sample (>=30 trusted AUTO outcomes preliminary, ~100
 * maturity). It only classifies and counts already-recorded verified outcomes
 * and never alters trading, execution, ranking, persistence, or learning.
 * Requires terminal authentication, mirroring the regime-matrix evidence route.
 */
export function registerShadowSampleRoutes(app: Express, requireTerminalAuth: RequestHandler): void {
  app.get('/api/evidence/shadow-sample-progress', requireTerminalAuth, (_req, res) => {
    try {
      // W8: representative window (newest + older canonically-trusted) so the
      // GG-005 trusted sample is not understated once the store exceeds 1000 rows.
      const window = getLearningEvidenceWindow();
      const allOutcomes = window.rows;
      const progress = computeShadowSampleProgress(allOutcomes as any);
      res.json({
        success: true,
        ...progress,
        recordedOutcomesTotal: allOutcomes.length,
        storedRowsTotal: getEvidenceStorageCounts()?.totalRows ?? null,
        windowed: window.pagesScanned > 0
      });
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });

  // GGMD-030: verified-only coverage funnel with per-candidate exclusion reasons.
  app.get('/api/evidence/coverage-funnel', requireTerminalAuth, (_req, res) => {
    try {
      const allOutcomes = getLearningEvidenceWindow().rows;
      const { report } = buildCoverageFunnelFromOutcomes(allOutcomes as any);
      res.json({ success: true, ...report, mayAlterTrading: false });
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });

  // GGMD-045: forward-evidence research report (research-only, verified-only).
  app.get('/api/evidence/forward-evidence', requireTerminalAuth, (_req, res) => {
    try {
      const allOutcomes = getLearningEvidenceWindow().rows;
      const report = buildForwardEvidenceReport(allOutcomes as any);
      res.json({ success: true, ...report });
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });
}
