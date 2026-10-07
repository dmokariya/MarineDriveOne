import type { Express, RequestHandler } from 'express';
import { getLearningEvidenceWindow } from '../tradeEvidenceStore.js';
import { buildCapitalAllocationResearchReport } from '../../src/utils/capitalAllocationResearch.js';
import { buildExitLearningResearch } from '../../src/utils/exitLearningResearch.js';
import { buildShadowExplorationBuckets } from '../../src/utils/shadowExplorationBuckets.js';
import { buildLearningPipelineReport } from '../../src/utils/learningPipelineOrchestrator.js';
import { getExitPathRecords } from '../exitPathStore.js';
import { buildExitResearchInputs } from '../exitResearchInputs.js';
import { readEvidenceWindowDiagnostics, readRepresentativeWindowDiagnostics } from '../evidenceWindowDiagnostics.js';

let lastRunMs: number | null = null;
const THROTTLE_MS = 5 * 60 * 1000;

/**
 * Read-only GG-FB-02/GG-LR-02 pipeline-observability endpoint. Aggregates the
 * four research reports into ONE `LearningPipelineReport` (reconciliation +
 * eligibility-gated soft priority guidance + audit trail). Throttled to at
 * most once per 5 minutes. It is read-only, `mayAlterTrading:false`, and never
 * changes execution, sizing, risk gates, or learning persistence. The soft
 * priority adjustments it exposes are only consumed (SHADOW-only, bounded) by
 * an optional `ShadowResearchContext`; LIVE ranking is never affected.
 * Requires terminal authentication, mirroring the regime-matrix evidence route.
 */
export function registerLearningPipelineRoutes(app: Express, requireTerminalAuth: RequestHandler): void {
  app.get('/api/evidence/exit-research-inputs', requireTerminalAuth, (_req, res) => {
    try {
      const inputs = buildExitResearchInputs(getLearningEvidenceWindow().rows as any, getExitPathRecords().slice(-20));
      res.json({ success: true, ...inputs, evidenceWindow: readEvidenceWindowDiagnostics(), representativeWindow: readRepresentativeWindowDiagnostics() });
    } catch { res.status(500).json({ success: false, message: 'Exit research inputs unavailable.' }); }
  });
  app.get('/api/evidence/learning-pipeline', requireTerminalAuth, (_req, res) => {
    try {
      const nowMs = Date.now();
      if (lastRunMs !== null && nowMs - lastRunMs < THROTTLE_MS) {
        res.status(429).json({
          success: false,
          throttled: true,
          message: 'Learning pipeline is throttled (max once per 5 minutes).',
          nextAvailableMs: lastRunMs + THROTTLE_MS
        });
        return;
      }
      const outcomes = getLearningEvidenceWindow().rows as any;
      const pathInputs = buildExitResearchInputs(outcomes, getExitPathRecords());
      const pipelines = {
        capitalAllocation: buildCapitalAllocationResearchReport(outcomes),
        exitLearning: buildExitLearningResearch({
          counterfactualExits: pathInputs.counterfactualExits,
          replays: pathInputs.replays,
          trustedOutcomes: outcomes
        }),
        shadowBuckets: buildShadowExplorationBuckets({
          outcomes
        })
      };
      const report = buildLearningPipelineReport(pipelines);
      lastRunMs = nowMs;
      res.json({
        success: true,
        report,
        pathEvidence: { status: pathInputs.status, usable: pathInputs.counterfactualExits.length, excluded: pathInputs.excludedPaths },
        recordedOutcomesTotal: outcomes.length
      });
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });
}
