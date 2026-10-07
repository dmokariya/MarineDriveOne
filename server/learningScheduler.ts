// server/learningScheduler.ts
// Server-side learning pipeline scheduler. Runs the learning pipeline on a
// bounded cadence during market hours so evidence observation continues
// without a browser tab open. Free-tier safe: unref'd timer, bounded work.

import { getMarketSessionET } from './utils/usMarketSession.js';
import { buildCapitalAllocationResearchReport } from '../src/utils/capitalAllocationResearch.js';
import { buildExitLearningResearch } from '../src/utils/exitLearningResearch.js';
import { buildShadowExplorationBuckets } from '../src/utils/shadowExplorationBuckets.js';
import { buildLearningPipelineReport } from '../src/utils/learningPipelineOrchestrator.js';
import { getLearningEvidenceWindow } from './tradeEvidenceStore.js';
import { mirrorEvidenceToDurable } from './evidenceDurableMirror.js';
import { notify } from './alertPipeline.js';
import { getExitPathRecords } from './exitPathStore.js';
import { buildExitResearchInputs } from './exitResearchInputs.js';

const LEARNING_SCHEDULE_INTERVAL_MS = 15 * 60 * 1000; // 15 minutes
const MARKET_HOURS_ONLY = true;

let learningTimer: ReturnType<typeof setInterval> | null = null;
let lastRunMs: number | null = null;
let lastRunResult: { success: boolean; outcomesCount: number; error?: string; timestamp: number } | null = null;

export function runLearningPipelineOnce(): { success: boolean; outcomesCount: number; error?: string } {
  try {
    const now = new Date();
    if (MARKET_HOURS_ONLY) {
      const session = getMarketSessionET(now);
      // Only run during regular or pre/post market hours. A holiday is CLOSED too,
      // so a bare status check covers both (the previous `&& !isHoliday` ran on
      // holidays because a holiday has status CLOSED AND isHoliday true).
      if (session.status === 'CLOSED') {
        return { success: true, outcomesCount: 0, error: 'Market closed; skipped.' };
      }
    }

    // W8: representative window rather than latest-1000 so older trusted evidence
    // is not crowded out by recent unverified rows.
    const outcomes = getLearningEvidenceWindow().rows as any;
    const pathInputs = buildExitResearchInputs(outcomes, getExitPathRecords());
    const pipelines = {
      capitalAllocation: buildCapitalAllocationResearchReport(outcomes),
      exitLearning: buildExitLearningResearch({
        counterfactualExits: pathInputs.counterfactualExits,
        replays: pathInputs.replays,
        trustedOutcomes: outcomes
      }),
      shadowBuckets: buildShadowExplorationBuckets({ outcomes })
    };
    const report = buildLearningPipelineReport(pipelines);
    console.log(`[LearningScheduler] Exit research: paths=${pathInputs.counterfactualExits.length}, excluded=${pathInputs.excludedPaths}, status=${pathInputs.status}`);
    lastRunMs = Date.now();
    lastRunResult = { success: true, outcomesCount: outcomes.length, timestamp: lastRunMs };
    // Backup the evidence store to the durable backend (throttled, capped) so
    // verified outcomes survive a Cloud Run restart without a browser tab open.
    mirrorEvidenceToDurable();
    console.log(`[LearningScheduler] Pipeline completed: ${outcomes.length} outcomes, ${report.softPriorityAdjustments?.length || 0} soft adjustments.`);
    return { success: true, outcomesCount: outcomes.length };
  } catch (err: any) {
    const error = err?.message || 'unknown';
    lastRunResult = { success: false, outcomesCount: 0, error, timestamp: Date.now() };
    console.error('[LearningScheduler] Pipeline failed:', error);
    // Alert on failure but don't spam
    notify({
      severity: 'WARNING',
      component: 'LEARNING',
      eventCode: 'PIPELINE_FAILED',
      title: 'Learning pipeline execution failed',
      whatHappened: `Server-side learning pipeline error: ${error}`,
      impact: 'Learning report not updated this cycle.',
      automaticActionTaken: 'Will retry on next scheduled run.',
      humanActionRequired: 'Check server logs for details.',
      suggestedFix: 'Verify database connectivity and evidence store integrity.'
    });
    return { success: false, outcomesCount: 0, error };
  }
}

export function startLearningScheduler(): void {
  if (learningTimer) return;
  learningTimer = setInterval(() => {
    try {
      runLearningPipelineOnce();
    } catch {
      // Never let scheduler crash the server
    }
  }, LEARNING_SCHEDULE_INTERVAL_MS);
  if (typeof (learningTimer as { unref?: () => void }).unref === 'function') {
    (learningTimer as { unref: () => void }).unref();
  }
  // Run once shortly after boot
  const bootTimer = setTimeout(() => { void runLearningPipelineOnce(); }, 30_000);
  if (typeof bootTimer.unref === 'function') bootTimer.unref();
  console.log('[LearningScheduler] Started (15-min interval, market-hours gated).');
}

export function stopLearningScheduler(): void {
  if (learningTimer) {
    clearInterval(learningTimer);
    learningTimer = null;
  }
}

export function getLearningSchedulerStatus(): {
  running: boolean;
  lastRunMs: number | null;
  lastRunResult: { success: boolean; outcomesCount: number; error?: string; timestamp: number } | null;
  nextRunMs: number | null;
} {
  return {
    running: learningTimer !== null,
    lastRunMs,
    lastRunResult,
    nextRunMs: learningTimer ? (lastRunMs ? lastRunMs + LEARNING_SCHEDULE_INTERVAL_MS : Date.now() + LEARNING_SCHEDULE_INTERVAL_MS) : null
  };
}
