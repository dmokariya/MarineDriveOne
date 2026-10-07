/**
 * src/utils/exitLearningResearch.ts
 *
 * Phase 8 (GG-054) exit-management learning research.
 *
 * Studies runners, time stops and partial exits from the non-destructive
 * Opportunity Replay and Counterfactual Exit path research BEFORE any exit
 * management change. This module is research-only by construction: it classifies
 * post-exit path behavior (premature exits / timely saves / near-optimal exits),
 * groups that learning by strategy, and always reports `mayChangeExits: false`.
 * Changing live exit management (runners, time stops, partial exits) requires
 * explicit user approval and is never performed here. With no sufficient
 * evidence, exit management stays in NORMAL_DEFENSIVE fallback.
 */

import type { CounterfactualExitObservation, OpportunityReplayObservation } from './opportunityReplay.js';
import type { EmpiricalTradeOutcome } from './probabilityCalibrator.js';
import { isTrustedLearningOutcome } from './shadowEvidence.js';
import { evaluateLearningEligibility, type LearningEligibility } from './learningEligibility.js';
import { buildEvidenceSummary, type EvidenceSummaryReport } from './evidenceSummary.js';
import { buildEntryEdgeResearch } from './entryEdgeResearch.js';
import {
  classifyOpportunity,
  type OpportunityClassificationInput
} from './exceptionalOpportunity.js';

export const EXIT_LEARNING_VERSION = 'EXIT_LEARNING_V1_2026_09_01';

export type ExitPathClassification = 'PREMATURE' | 'TIMELY_SAVE' | 'NEAR_OPTIMAL';
export type ExitEvidenceTier =
  | 'OBSERVATION_ONLY'
  | 'HYPOTHESIS_ONLY'
  | 'PROVISIONAL_SHADOW_ONLY'
  | 'ELIGIBLE_FOR_RESEARCH_INPUT';

export interface ExitPathStudy {
  id: string;
  tradeId: string;
  symbol: string;
  strategyVersion: string;
  direction: 'BUY' | 'SELL' | undefined;
  actualExitReason: string;
  classification: ExitPathClassification;
  mfeAfterActualExitPct: number;
  maeAfterActualExitPct: number;
  runnerCandidate: boolean;
  timeStopCandidate: boolean;
  partialExitCandidate: boolean;
}

export interface ExitManagementHypothesis {
  strategyVersion: string;
  sampleSize: number;
  prematureExits: number;
  timelySaves: number;
  nearOptimalExits: number;
  prematureExitRatePct: number;
  avgMfeAfterExitPct: number;
  avgMaeAfterExitPct: number;
  exitEfficiencyScorePct: number;
  runnerStudyCandidate: boolean;
  timeStopStudyCandidate: boolean;
  partialExitStudyCandidate: boolean;
  exceptionalManagementStudyAllowed: boolean;
  evidenceTier: ExitEvidenceTier;
  learningEligibility: LearningEligibility;
}

export interface ExitLearningResearchReport {
  exitPaths: ExitPathStudy[];
  hypotheses: ExitManagementHypothesis[];
  mayChangeExits: false;
  exitChangeRequiresExplicitApproval: true;
  wouldChangeLiveExits: false;
  fallbackMode: 'NORMAL_DEFENSIVE';
  researchOnly: true;
  mayAlterTrading: false;
  version: string;
  evidenceSummary: EvidenceSummaryReport;
  /** Entry quality measured independently of the actual exit. */
  entryEdge: ReturnType<typeof buildEntryEdgeResearch>;
  diagnosis: Array<{strategyVersion:string;entryVerdict:'GOOD'|'WEAK'|'UNKNOWN';exitVerdict:'GOOD'|'WEAK'|'UNKNOWN';summary:string}>;
}

const PREMATURE_MFE_PCT = 10;
const TIMELY_SAVE_MAE_PCT = -8;
const RUNNER_STUDY_MIN_RATE_PCT = 25;
const TIME_STOP_STUDY_MIN_RATE_PCT = 15;

function classifyExitPath(c: CounterfactualExitObservation): ExitPathClassification {
  if (c.mfeAfterActualExitPct > PREMATURE_MFE_PCT) return 'PREMATURE';
  if (c.maeAfterActualExitPct < TIMELY_SAVE_MAE_PCT) return 'TIMELY_SAVE';
  return 'NEAR_OPTIMAL';
}

function toExitPathStudy(c: CounterfactualExitObservation): ExitPathStudy {
  const classification = classifyExitPath(c);
  return {
    id: c.id,
    tradeId: c.tradeId,
    symbol: c.symbol,
    strategyVersion: c.strategyVersion,
    direction: c.direction,
    actualExitReason: c.actualExitReason,
    classification,
    mfeAfterActualExitPct: c.mfeAfterActualExitPct,
    maeAfterActualExitPct: c.maeAfterActualExitPct,
    runnerCandidate: classification === 'PREMATURE' && c.mfeAfterActualExitPct >= RUNNER_STUDY_MIN_RATE_PCT,
    timeStopCandidate: c.actualExitReason.toLowerCase().includes('time') && c.mfeAfterActualExitPct > 0,
    partialExitCandidate: classification === 'PREMATURE'
  };
}

/**
 * Determines whether exceptional runner management would even be studied for a
 * strategy, based on verified asymmetric evidence already visible in the stack.
 * This only reports study permission; it never activates runner management.
 */
function exceptionalStudyAllowed(classificationInput: OpportunityClassificationInput): boolean {
  const result = classifyOpportunity(classificationInput);
  return result.exceptionalManagementAllowed === true;
}

function evidenceTierFor(sampleSize: number, mayInfluenceAutoTrader: boolean): ExitEvidenceTier {
  if (mayInfluenceAutoTrader) return 'ELIGIBLE_FOR_RESEARCH_INPUT';
  if (sampleSize >= 50) return 'PROVISIONAL_SHADOW_ONLY';
  if (sampleSize >= 20) return 'HYPOTHESIS_ONLY';
  return 'OBSERVATION_ONLY';
}

function outcomeLearningEligibility(outcomes: EmpiricalTradeOutcome[]): LearningEligibility {
  const n = outcomes.length;
  const uniqueDays = new Set(outcomes.map(o => {
    const d = new Date(o.timestampMs || 0);
    return `${d.getUTCFullYear()}-${d.getUTCMonth()}-${d.getUTCDate()}`;
  })).size;
  const hasOos = outcomes.some(o => Boolean((o as any).outOfSampleConfirmed));
  return evaluateLearningEligibility({
    sampleSize: n,
    uniqueTradingDays: uniqueDays,
    calendarSpanDays: uniqueDays,
    maxSingleDayContributionPct: uniqueDays > 0 ? +(100 / Math.max(1, uniqueDays)).toFixed(2) : 100,
    hasOutOfSampleConfirmation: hasOos
  });
}

function buildHypothesis(
  strategyVersion: string,
  paths: ExitPathStudy[],
  trustedOutcomes: EmpiricalTradeOutcome[]
): ExitManagementHypothesis {
  const n = paths.length;
  const prematureExits = paths.filter(p => p.classification === 'PREMATURE').length;
  const timelySaves = paths.filter(p => p.classification === 'TIMELY_SAVE').length;
  const nearOptimalExits = paths.filter(p => p.classification === 'NEAR_OPTIMAL').length;
  const prematureExitRatePct = n > 0 ? +((prematureExits / n) * 100).toFixed(1) : 0;
  const avgMfeAfterExitPct = n > 0 ? +(paths.reduce((s, p) => s + p.mfeAfterActualExitPct, 0) / n).toFixed(2) : 0;
  const avgMaeAfterExitPct = n > 0 ? +(paths.reduce((s, p) => s + p.maeAfterActualExitPct, 0) / n).toFixed(2) : 0;
  const exitEfficiencyScorePct = n > 0 ? +((nearOptimalExits + timelySaves) / n * 100).toFixed(1) : 0;

  const learningEligibility = outcomeLearningEligibility(trustedOutcomes);

  const runnerStudyCandidate = prematureExitRatePct >= RUNNER_STUDY_MIN_RATE_PCT;
  const timeStopStudyCandidate = prematureExitRatePct >= TIME_STOP_STUDY_MIN_RATE_PCT && avgMfeAfterExitPct > 0;
  const partialExitStudyCandidate = runnerStudyCandidate;

  const exceptionalManagementStudyAllowed = trustedOutcomes.some(o =>
    exceptionalStudyAllowed({
      goldenGateScore: (o as any).goldenGateScore,
      rvol: (o as any).rvol,
      spreadPct: (o as any).spreadPct,
      marketRegime: o.marketRegime,
      isExecutionVerified: o.isExecutionVerified === true,
      liquidityVerified: (o as any).liquidityVerified === true
    })
  );

  return {
    strategyVersion,
    sampleSize: n,
    prematureExits,
    timelySaves,
    nearOptimalExits,
    prematureExitRatePct,
    avgMfeAfterExitPct,
    avgMaeAfterExitPct,
    exitEfficiencyScorePct,
    runnerStudyCandidate,
    timeStopStudyCandidate,
    partialExitStudyCandidate,
    exceptionalManagementStudyAllowed,
    evidenceTier: evidenceTierFor(n, learningEligibility.mayInfluenceAutoTrader),
    learningEligibility
  };
}

export function buildExitLearningResearch(input: {
  counterfactualExits: CounterfactualExitObservation[];
  replays?: OpportunityReplayObservation[];
  trustedOutcomes?: EmpiricalTradeOutcome[];
}): ExitLearningResearchReport {
  const exitPaths = input.counterfactualExits
    .filter(c => c.status === 'COMPLETED')
    .map(toExitPathStudy);

  const byStrategy = new Map<string, ExitPathStudy[]>();
  for (const path of exitPaths) {
    const arr = byStrategy.get(path.strategyVersion) ?? [];
    arr.push(path);
    byStrategy.set(path.strategyVersion, arr);
  }

  const trustedOutcomes = (input.trustedOutcomes ?? []).filter(isTrustedLearningOutcome);

  const hypotheses: ExitManagementHypothesis[] = [];
  for (const [strategyVersion, paths] of byStrategy) {
    const outcomes = trustedOutcomes.filter(o => o.strategyVersion === strategyVersion);
    hypotheses.push(buildHypothesis(strategyVersion, paths, outcomes));
  }
  hypotheses.sort((a, b) => b.prematureExitRatePct - a.prematureExitRatePct);

  const entryEdge = buildEntryEdgeResearch(input.replays ?? []);
  const diagnosis = [...new Set([...hypotheses.map(h=>h.strategyVersion), ...entryEdge.byStrategy.map(e=>e.strategyVersion)])].map(strategyVersion => {
    const e = entryEdge.byStrategy.find(x=>x.strategyVersion===strategyVersion);
    const h = hypotheses.find(x=>x.strategyVersion===strategyVersion);
    const entryVerdict:'GOOD'|'WEAK'|'UNKNOWN' = !e || e.sampleSize < 5 ? 'UNKNOWN' : (e.avgMfePct > Math.abs(e.avgMaePct) ? 'GOOD' : 'WEAK');
    const exitVerdict:'GOOD'|'WEAK'|'UNKNOWN' = !h || h.sampleSize < 5 ? 'UNKNOWN' : (h.exitEfficiencyScorePct >= 60 ? 'GOOD' : 'WEAK');
    const summary = entryVerdict==='UNKNOWN'||exitVerdict==='UNKNOWN' ? 'Insufficient independent entry/exit evidence.' : entryVerdict==='WEAK'&&exitVerdict==='GOOD' ? 'Entry edge is weak; exits are comparatively efficient.' : entryVerdict==='GOOD'&&exitVerdict==='WEAK' ? 'Entry edge is positive; exit management is leaking edge.' : entryVerdict==='GOOD' ? 'Entry and exit evidence are both constructive.' : 'Both entry and exit evidence need improvement.';
    return {strategyVersion,entryVerdict,exitVerdict,summary};
  });

  return {
    exitPaths,
    hypotheses,
    mayChangeExits: false,
    exitChangeRequiresExplicitApproval: true,
    wouldChangeLiveExits: false,
    fallbackMode: 'NORMAL_DEFENSIVE',
    researchOnly: true,
    mayAlterTrading: false,
    version: EXIT_LEARNING_VERSION,
    evidenceSummary: buildEvidenceSummary(trustedOutcomes),
    entryEdge,
    diagnosis
  };
}
