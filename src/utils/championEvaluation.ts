/**
 * src/utils/championEvaluation.ts
 *
 * Phase 7 (GG-053) Champion/Challenger evaluation.
 *
 * Formalizes Shadow-only challenger evaluation with multi-day / out-of-sample
 * promotion rules and an EXPLICIT approval step. This module is deliberately
 * research/decision-only: it can rank a challenger beside the Champion and
 * declare it "eligible for approval", but it can NEVER promote a challenger to
 * Live or replace the production Champion on its own. Replacing the Champion
 * requires an explicit user approval via applyExplicitApproval, and even then
 * promotion is reported as a pending approval, not an automatic switch.
 */

import {
  evaluateLearningEligibility,
  type LearningEligibility
} from './learningEligibility.js';

export const CHALLENGER_EVALUATION_VERSION = 'CHALLENGER_EVAL_V1_2026_09_01';

export type ChampionChallengerDecision =
  | 'RETAIN_CHAMPION'
  | 'CHALLENGER_ELIGIBLE_FOR_APPROVAL';

export type ApprovalState =
  | 'NOT_SUBMITTED'
  | 'PENDING_APPROVAL'
  | 'APPROVED'
  | 'REJECTED';

export interface ChallengerPromotionEvidence {
  modelId: string;
  name: string;
  sampleSizeN: number;
  uniqueTradingDays: number;
  calendarSpanDays: number;
  maxSingleDayContributionPct: number;
  netExpectancyR: number;
  netProfitUSD: number;
  hasOutOfSampleConfirmation: boolean;
  outOfSampleExpectancyR?: number;
  outOfSampleNetProfitUSD?: number;
  walkForwardEfficiencyPct?: number;
  maxDrawdownPct?: number;
  championNetExpectancyR: number;
  championMaxDrawdownPct?: number;
  /** R-distribution comparison fields (optional; used when supplied). */
  rDistribution?: RDistributionMetrics;
  championRDistribution?: RDistributionMetrics;
  /** Regime robustness comparison (optional). */
  regimeRobustness?: RegimeRobustnessMetrics;
  championRegimeRobustness?: RegimeRobustnessMetrics;
  /** Capital-efficiency comparison (optional). */
  capitalEfficiency?: CapitalEfficiencyMetrics;
  championCapitalEfficiency?: CapitalEfficiencyMetrics;
}

export interface ChallengerPromotionChecklist {
  minSampleSizePassed: boolean;
  positiveNetExpectancyPassed: boolean;
  multiDayEvidencePassed: boolean;
  outOfSampleConfirmedPassed: boolean;
  walkForwardPassed: boolean;
  outperformsChampion: boolean;
  drawdownAcceptable: boolean;
  /** R-distribution is not clearly inferior to the Champion when supplied. */
  rDistributionSuperior: boolean;
  /** Regime robustness is not clearly worse than the Champion when supplied. */
  regimeRobustnessPassed: boolean;
  /** Capital efficiency is not clearly worse than the Champion when supplied. */
  capitalEfficiencyPassed: boolean;
  overallEligibleForApproval: boolean;
}

export interface ChallengerPromotionDecision {
  decision: ChampionChallengerDecision;
  modelId: string;
  name: string;
  researchRank: number;
  reasons: string[];
  checklist: ChallengerPromotionChecklist;
  learningEligibility: LearningEligibility;
  approvalState: ApprovalState;
  explicitApprovalRequired: true;
  researchOnly: true;
  mayAlterTrading: false;
  wouldReplaceChampion: boolean;
  lifecycleStage: ChallengerLifecycleStage;
  version: string;
}

/**
 * Champion history / rollback (GG-053 Unit 1.2).
 * This module is decision-only; history is a pure, in-memory-by-caller list
 * that this module never writes to a sink. The caller owns storage.
 */
export interface ChampionSnapshot {
  modelId: string;
  name: string;
  capturedAtMs: number;
  evidence: ChallengerPromotionEvidence;
}

export interface ChampionHistoryEntry extends ChampionSnapshot {
  /** modelId that replaced this champion, set only when a successor is recorded. */
  replacedBy?: string;
}

/**
 * Formal challenger lifecycle (GG-053 Unit 1.3).
 * A challenger enters HYPOTHESIS once it clears initial evidence checks and
 * before multi-day / out-of-sample validation begins.
 */
export type ChallengerLifecycleStage =
  | 'CANDIDATE'
  | 'HYPOTHESIS'
  | 'MULTI_DAY_VALIDATION'
  | 'ELIGIBLE_FOR_APPROVAL'
  | 'REJECTED';

/** R-distribution comparison (GG-053 Unit 1.4) — not just net expectancy. */
export interface RDistributionMetrics {
  rMean: number;
  rStdDev: number;
  rSkew: number;
  rPositiveRatioPct: number;
  rP25?: number;
  rP75?: number;
}

/** Regime robustness comparison (GG-053 Unit 1.4). */
export interface RegimeRobustnessMetrics {
  regimesTested: string[];
  regimesWithPositiveExpectancy: string[];
  robustnessScorePct: number;
}

/** Capital-efficiency comparison (GG-053 Unit 1.4). */
export interface CapitalEfficiencyMetrics {
  returnOnCapitalPct: number | null;
  returnOnCapitalPerDayPct: number | null;
  expectancyPerUnitRisk: number | null;
}

/** Pure research context handed to the auto-trader (GG-053 Unit 1.5). */
export interface ChallengerResearchContext {
  researchRankings: ReadonlyMap<string, number>;
  lifecycleStages: ReadonlyMap<string, ChallengerLifecycleStage>;
  activeResearchModelIds: ReadonlySet<string>;
}

const MIN_CHALLENGER_SAMPLE = 30;
const MIN_HYPOTHESIS_SAMPLE = 20;
const MIN_WALK_FORWARD_EFFICIENCY_PCT = 60;
const MAX_CHALLENGER_DRAWDOWN_PCT = 20;

export function evaluateChallengerPromotion(
  evidence: ChallengerPromotionEvidence,
  researchRank: number
): ChallengerPromotionDecision {
  const reasons: string[] = [];

  const minSampleSizePassed = evidence.sampleSizeN >= MIN_CHALLENGER_SAMPLE;
  const positiveNetExpectancyPassed = evidence.netExpectancyR > 0;
  const multiDayEvidencePassed =
    evidence.uniqueTradingDays >= 10 &&
    evidence.calendarSpanDays >= 14 &&
    evidence.maxSingleDayContributionPct <= 35;
  const outOfSampleConfirmedPassed = evidence.hasOutOfSampleConfirmation === true;
  const walkForwardPassed =
    evidence.walkForwardEfficiencyPct === undefined ||
    evidence.walkForwardEfficiencyPct >= MIN_WALK_FORWARD_EFFICIENCY_PCT;
  const outperformsChampion = evidence.netExpectancyR > evidence.championNetExpectancyR;
  const challengerDD = evidence.maxDrawdownPct ?? Infinity;
  const championDD = evidence.championMaxDrawdownPct ?? 0;
  const drawdownAcceptable = challengerDD <= MAX_CHALLENGER_DRAWDOWN_PCT && challengerDD <= championDD + 5;

  // GG-053 Unit 1.4: compare using R distribution, regime robustness and capital
  // efficiency (not just net expectancy / win rate). Each check is a soft guard:
  // when the metric is absent it is treated as "not clearly inferior" so legacy
  // challengers are not silently rejected for missing optional telemetry.
  const rDistributionSuperior = rDistributionNotInferior(evidence);
  const regimeRobustnessPassed = regimeRobustnessNotInferior(evidence);
  const capitalEfficiencyPassed = capitalEfficiencyNotInferior(evidence);

  if (evidence.rDistribution && !rDistributionSuperior) {
    reasons.push(`Challenger R-distribution is not clearly superior to Champion (mean ${evidence.rDistribution.rMean}R)`);
  }
  if (evidence.regimeRobustness && !regimeRobustnessPassed) {
    reasons.push(`Challenger regime robustness ${evidence.regimeRobustness.robustnessScorePct}% is not clearly better than Champion`);
  }
  if (evidence.capitalEfficiency && !capitalEfficiencyPassed) {
    reasons.push('Challenger capital efficiency is not clearly better than Champion');
  }

  if (!minSampleSizePassed) reasons.push(`Sample N=${evidence.sampleSizeN} < ${MIN_CHALLENGER_SAMPLE}`);
  if (!positiveNetExpectancyPassed) reasons.push(`Net expectancy ${evidence.netExpectancyR}R is not positive`);
  if (!multiDayEvidencePassed) reasons.push('Insufficient multi-day evidence (needs >=10 sessions, >=14 calendar days, <=35% single-day contribution)');
  if (!outOfSampleConfirmedPassed) reasons.push('Prospective out-of-sample confirmation is missing');
  if (!walkForwardPassed) reasons.push(`Walk-forward efficiency below ${MIN_WALK_FORWARD_EFFICIENCY_PCT}%`);
  if (!outperformsChampion) reasons.push(`Does not outperform Champion (${evidence.netExpectancyR}R vs ${evidence.championNetExpectancyR}R)`);
  if (!drawdownAcceptable) reasons.push(`Challenger drawdown ${challengerDD}% is not acceptable versus Champion`);

  // Eligibility for approval requires every hard gate AND confirmed OOS edge AND a
  // multidimensional profile that is never clearly worse than the Champion.
  const overallEligibleForApproval =
    minSampleSizePassed &&
    positiveNetExpectancyPassed &&
    multiDayEvidencePassed &&
    outOfSampleConfirmedPassed &&
    walkForwardPassed &&
    outperformsChampion &&
    drawdownAcceptable &&
    rDistributionSuperior &&
    regimeRobustnessPassed &&
    capitalEfficiencyPassed;

  const learningEligibility = evaluateLearningEligibility({
    sampleSize: evidence.sampleSizeN,
    uniqueTradingDays: evidence.uniqueTradingDays,
    calendarSpanDays: evidence.calendarSpanDays,
    maxSingleDayContributionPct: evidence.maxSingleDayContributionPct,
    hasOutOfSampleConfirmation: evidence.hasOutOfSampleConfirmation
  });

  const decision: ChampionChallengerDecision = overallEligibleForApproval
    ? 'CHALLENGER_ELIGIBLE_FOR_APPROVAL'
    : 'RETAIN_CHAMPION';

  if (decision === 'CHALLENGER_ELIGIBLE_FOR_APPROVAL') {
    reasons.push('All promotion gates passed; challenger is eligible but requires explicit approval before any promotion');
  } else {
    reasons.push('Champion retained as active ranking');
  }

  return {
    decision,
    modelId: evidence.modelId,
    name: evidence.name,
    researchRank,
    reasons,
    checklist: {
      minSampleSizePassed,
      positiveNetExpectancyPassed,
      multiDayEvidencePassed,
      outOfSampleConfirmedPassed,
      walkForwardPassed,
      outperformsChampion,
      drawdownAcceptable,
      rDistributionSuperior,
      regimeRobustnessPassed,
      capitalEfficiencyPassed,
      overallEligibleForApproval
    },
    learningEligibility,
    approvalState: 'NOT_SUBMITTED',
    explicitApprovalRequired: true,
    researchOnly: true,
    mayAlterTrading: false,
    wouldReplaceChampion: false,
    lifecycleStage: stageChallenger(evidence, overallEligibleForApproval).stage,
    version: CHALLENGER_EVALUATION_VERSION
  };
}

function notInferiorChampion<T>(value: T | undefined, challengerValue: (v: NonNullable<T>) => number | null, championValue: (v: NonNullable<T>) => number | null): boolean {
  if (value === undefined) return true;
  const c = challengerValue(value);
  const m = championValue(value);
  if (c === null) return true;
  if (m === null) return true;
  return c >= m;
}

function rDistributionNotInferior(evidence: ChallengerPromotionEvidence): boolean {
  const r = evidence.rDistribution;
  const c = evidence.championRDistribution;
  if (!r) return true;
  return notInferiorChampion(r, (v) => v.rMean, (v) => (c ? c.rMean : null));
}

function regimeRobustnessNotInferior(evidence: ChallengerPromotionEvidence): boolean {
  const r = evidence.regimeRobustness;
  const c = evidence.championRegimeRobustness;
  if (!r) return true;
  return notInferiorChampion(r, (v) => v.robustnessScorePct, (v) => (c ? c.robustnessScorePct : null));
}

function capitalEfficiencyNotInferior(evidence: ChallengerPromotionEvidence): boolean {
  const r = evidence.capitalEfficiency;
  const c = evidence.championCapitalEfficiency;
  if (!r) return true;
  const own = r.returnOnCapitalPct;
  if (own === null) return true;
  const champ = c ? c.returnOnCapitalPct : null;
  if (champ === null) return true;
  return own >= champ;
}

/**
 * GG-053 Unit 1.3: determine the challenger lifecycle stage.
 * HYPOTHESIS is entered once the challenger clears initial evidence checks,
 * before multi-day / out-of-sample validation begins.
 */
export function stageChallenger(
  evidence: ChallengerPromotionEvidence,
  overallEligibleForApproval?: boolean
): { stage: ChallengerLifecycleStage; reasons: string[] } {
  const reasons: string[] = [];

  if (overallEligibleForApproval === true) {
    return { stage: 'ELIGIBLE_FOR_APPROVAL', reasons: ['All gates passed; awaiting explicit approval'] };
  }
  if (overallEligibleForApproval === false) {
    const atLeastOneHardFail =
      evidence.sampleSizeN < MIN_CHALLENGER_SAMPLE ||
      evidence.netExpectancyR <= 0 ||
      evidence.uniqueTradingDays < 10 ||
      evidence.calendarSpanDays < 14;
    if (atLeastOneHardFail) {
      const stage: ChallengerLifecycleStage = evidence.sampleSizeN >= MIN_HYPOTHESIS_SAMPLE && evidence.netExpectancyR > 0
        ? 'HYPOTHESIS'
        : 'CANDIDATE';
      reasons.push(stage === 'HYPOTHESIS' ? 'Initial checks passed; hypothesis formed before multi-day validation' : 'Not enough initial evidence to form a hypothesis');
      return { stage, reasons };
    }
    return { stage: 'MULTI_DAY_VALIDATION', reasons: ['Multi-day validation in progress; awaiting out-of-sample confirmation'] };
  }

  const initialChecksPassed = evidence.sampleSizeN >= MIN_HYPOTHESIS_SAMPLE && evidence.netExpectancyR > 0;
  if (initialChecksPassed) {
    const multiDayPassed =
      evidence.uniqueTradingDays >= 10 &&
      evidence.calendarSpanDays >= 14 &&
      evidence.maxSingleDayContributionPct <= 35;
    if (multiDayPassed && evidence.hasOutOfSampleConfirmation !== true) {
      return { stage: 'MULTI_DAY_VALIDATION', reasons: ['Multi-day validation in progress; awaiting out-of-sample confirmation'] };
    }
    return { stage: 'HYPOTHESIS', reasons: ['Initial evidence checks passed; hypothesis formed before multi-day validation'] };
  }
  return { stage: 'CANDIDATE', reasons: ['Not enough initial evidence to form a hypothesis'] };
}

/**
 * GG-053 Unit 1.2: record a champion snapshot into a caller-owned history list.
 * Pure and side-effect free; returns a NEW array (last-in retained at the front
 * for rollback convenience) and never mutates the input.
 */
export function recordChampionSnapshot(
  history: ChampionHistoryEntry[],
  snapshot: ChampionHistoryEntry
): ChampionHistoryEntry[] {
  const entry: ChampionHistoryEntry = { ...snapshot };
  const seen = history.some((h) => h.modelId === snapshot.modelId);
  if (seen) {
    return history.map((h) => (h.modelId === snapshot.modelId ? { ...h, ...snapshot } : h));
  }
  return [entry, ...history];
}

/**
 * GG-053 Unit 1.1/1.6: preserve the outgoing champion before a promotion is
 * applied. Returns a new history that keeps the current champion as a rollback
 * snapshot and records which challenger may replace it. Does NOT perform the
 * replacement itself — promotion still requires explicit approval.
 */
export function preserveChampionBeforePromotion(
  history: ChampionHistoryEntry[],
  currentChampion: ChampionSnapshot,
  upcomingChallenger: { modelId: string; name: string }
): { history: ChampionHistoryEntry[]; preserved: ChampionSnapshot } {
  const preserved: ChampionSnapshot = {
    modelId: currentChampion.modelId,
    name: currentChampion.name,
    capturedAtMs: Date.now(),
    evidence: currentChampion.evidence
  };
  let next = history;
  const already = history.find((h) => h.modelId === currentChampion.modelId);
  if (already) {
    next = history.map((h) => (h.modelId === currentChampion.modelId ? { ...h, replacedBy: upcomingChallenger.modelId } : h));
  } else {
    next = recordChampionSnapshot(history, { ...preserved, replacedBy: upcomingChallenger.modelId });
  }
  return { history: next, preserved };
}

/**
 * GG-053 Unit 1.1: return the most recent snapshot for a champion (or null when
 * no rollback target exists). Callers restore the champion from this snapshot.
 */
export function rollbackChampion(
  history: ChampionHistoryEntry[],
  modelId: string
): ChampionSnapshot | null {
  const entry = history.find((h) => h.modelId === modelId);
  if (!entry) return null;
  return { modelId: entry.modelId, name: entry.name, capturedAtMs: entry.capturedAtMs, evidence: entry.evidence };
}

/**
 * GG-053 Unit 1.5: build a read-only research context the auto-trader may consume
 * to surface active challengers for Shadow exploration. A model is "active
 * research" only when it is an approved-or-null hypothesis or mid-validation
 * challenger that has NOT been approved for promotion. Approved/promoted or
 * rejected challengers are excluded.
 */
export function buildChallengerResearchContext(
  challengers: Array<{ modelId: string; researchRank: number; stage: ChallengerLifecycleStage }>
): ChallengerResearchContext {
  const researchRankings = new Map<string, number>();
  const lifecycleStages = new Map<string, ChallengerLifecycleStage>();
  const activeResearchModelIds = new Set<string>();
  for (const c of challengers) {
    if (c.stage === 'ELIGIBLE_FOR_APPROVAL' || c.stage === 'REJECTED') continue;
    researchRankings.set(c.modelId, c.researchRank);
    lifecycleStages.set(c.modelId, c.stage);
    activeResearchModelIds.add(c.modelId);
  }
  return { researchRankings, lifecycleStages, activeResearchModelIds };
}

/**
 * GG-053 Unit 1.5: small bounded Shadow-only visibility boost for a model that is
 * an active research challenger. Returns 0 for anything else, for the Champion,
 * or when the model is pending promotion. The boost is deliberately tiny and can
 * only surface a challenger for exploration — it can never cause auto-promotion.
 */
export function championResearchBoost(
  modelId: string,
  context: ChallengerResearchContext | undefined,
  stage: ChallengerLifecycleStage
): number {
  if (!context) return 0;
  if (!context.activeResearchModelIds.has(modelId)) return 0;
  if (stage === 'ELIGIBLE_FOR_APPROVAL' || stage === 'REJECTED') return 0;
  const rank = context.researchRankings.get(modelId) ?? Infinity;
  return Math.max(0, Math.min(3, 3 / rank));
}

/**
 * The ONLY path that can mark a challenger as "would replace the Champion".
 * It never auto-applies: it returns a new decision reflecting the submitted
 * approval outcome. A rejected or not-eligible challenger can never be approved,
 * and no Live execution change is made here.
 */
export function applyExplicitApproval(
  decision: ChallengerPromotionDecision,
  approved: boolean
): ChallengerPromotionDecision {
  if (decision.checklist.overallEligibleForApproval === false) {
    return {
      ...decision,
      reasons: [...decision.reasons, 'Approval rejected: challenger not eligible for approval'],
      approvalState: 'REJECTED',
      wouldReplaceChampion: false
    };
  }
  if (!approved) {
    return {
      ...decision,
      reasons: [...decision.reasons, 'Explicit approval withheld'],
      approvalState: 'REJECTED',
      wouldReplaceChampion: false
    };
  }
  return {
    ...decision,
    reasons: [...decision.reasons, 'Explicit approval granted; promotion pending supervised rollout'],
    approvalState: 'APPROVED',
    wouldReplaceChampion: true
  };
}

/**
 * Ranks challengers beside the Champion for transparent research display only.
 * Champions occupy rank 1; challengers follow and never displace it here.
 */
export function rankChallengersBesideChampion<T extends { researchRank: number }>(
  challengers: T[],
  includeChampion = true
): T[] {
  const ranked = [...challengers].sort((a, b) => a.researchRank - b.researchRank);
  if (includeChampion) {
    ranked.unshift({ researchRank: 1, ...(ranked[0] ?? {}) } as unknown as T);
  }
  return ranked;
}
