// src/utils/marineDriveBrain.ts
// MD-BRAIN-01: canonical US/Alpaca Shadow strategy-lifecycle authority.
//
// Ported from GreatWall's GW-BRAIN-01 (crypto Brain) into the MarineDrive US
// context. Reuses existing evidence gates (the canonical `isTrustedLearningOutcome`
// gate, performance metrics, deterioration, effective N). Does NOT re-decide
// TRADE/SKIP/EXIT — those stay with admission/filter/lifecycle. Brain only:
//   1. derives strategy state from trusted Shadow/Paper evidence
//   2. emits the same next-transition conditions the evaluator uses
//   3. adjusts allocation multipliers (never drops Shadow candidates)
//   4. may block AutoTrader admission for DEMOTED (Shadow stays selective)
// Cannot enable LIVE, disable strategies, weaken risk/integrity, or invent strategies.

import { computePerformanceMetrics, type PerformanceMetrics } from './strategyRegimePerformance.js';
import { detectStrategyDeterioration, type DeteriorationStatus } from './strategyDeteriorationDetector.js';
import { computeEffectiveSampleSize } from './effectiveSampleSize.js';
import { isTrustedLearningOutcome } from './shadowEvidence.js';
import type { EmpiricalTradeOutcome } from './probabilityCalibrator.js';

export const MD_BRAIN_VERSION = 'MD_BRAIN_V1';

export type BrainLifecycleState =
  | 'EXPLORING'
  | 'PROBATION'
  | 'PROMOTED'
  | 'DETERIORATING'
  | 'DEMOTED'
  | 'DISABLED';

export const BRAIN_MIN_PROBATION_N = 20;
export const BRAIN_MIN_PROMOTE_N = 30;
export const BRAIN_MIN_DEMOTE_N = 30;
export const BRAIN_MIN_PROFIT_FACTOR = 1;
export const BRAIN_ALLOCATION: Readonly<Record<BrainLifecycleState, number>> = {
  EXPLORING: 1,
  PROBATION: 1,
  PROMOTED: 1.4,
  DETERIORATING: 0.7,
  DEMOTED: 0.5,
  DISABLED: 0
};

export const BRAIN_FORBIDDEN = Object.freeze({
  enableLive: false,
  changeCredentials: false,
  weakenRisk: false,
  weakenIntegrityGates: false,
  disableStrategies: false,
  inventStrategies: false,
  changeStrategySource: false
});

// Mirrors the canonical learning-eligibility bars in `src/utils/learningEligibility.ts`.
// Duplicated here as read-only constants so the protected eligibility module is
// never modified by the Brain; the numbers must stay in lockstep with that file.
const MIN_UNIQUE_TRADING_SESSIONS = 10;
const MIN_CALENDAR_SPAN_DAYS = 14;
const MAX_SINGLE_DAY_CONTRIBUTION_PCT = 35;

export type BrainHealth = 'HEALTHY' | 'DEGRADED' | 'PAUSED';

export type BrainEventKind =
  | 'TRADE'
  | 'SKIP'
  | 'EXIT'
  | 'PROMOTE'
  | 'DEMOTE'
  | 'ENTER_PROBATION'
  | 'ENTER_DETERIORATING'
  | 'RECOVERED'
  | 'NO_CHANGE'
  | 'LEARNING_BLOCKED';

export type BrainBook = 'SHADOW' | 'LIVE' | 'NONE';

export interface BrainTransitionCondition {
  to: BrainLifecycleState;
  when: string;
  satisfied: boolean;
}

export interface BrainEvidenceSnap {
  trades: number;
  effectiveN: number;
  uniqueTradingDays: number;
  calendarSpanDays: number;
  maxSingleDayContributionPct: number;
  winRatePct: number;
  netPnlUSD: number;
  expectancyR: number;
  expectancyUSD: number;
  profitFactor: number | null;
  maxDrawdownR: number;
  deterioration: DeteriorationStatus;
  recentExpectancyR: number;
  recentTrades: number;
  integrityOk: boolean;
}

export interface BrainStrategyEvaluation {
  strategyVersion: string;
  previous: BrainLifecycleState;
  state: BrainLifecycleState;
  action: BrainEventKind;
  reason: string;
  reasonCode: string;
  evidence: BrainEvidenceSnap;
  metrics: PerformanceMetrics;
  next: BrainTransitionCondition[];
  allocation: number;
  rulesEvaluated: Array<{ code: string; pass: boolean; detail: string }>;
}

export interface BrainEvent {
  id: string;
  atMs: number;
  kind: BrainEventKind;
  symbol: string | null;
  strategyVersion: string | null;
  decision: string;
  reason: string;
  reasonCode: string;
  usedInDecision: Record<string, unknown>;
  researchOnly: Record<string, unknown>;
  next: BrainTransitionCondition[];
  brainVersion: string;
  book: BrainBook;
}

export interface BrainEvaluateInput {
  outcomes: readonly EmpiricalTradeOutcome[];
  previous: Record<string, BrainLifecycleState>;
  humanDisabled: readonly string[];
  strategyVersions: readonly string[];
  nowMs: number;
  integrityOk: boolean;
  applyTransitions?: boolean;
}

export interface BrainEvaluateResult {
  health: BrainHealth;
  healthReason: string | null;
  evaluations: BrainStrategyEvaluation[];
  events: BrainEvent[];
  statuses: Record<string, BrainLifecycleState>;
  liveAutonomous: false;
  forbidden: typeof BRAIN_FORBIDDEN;
  brainVersion: string;
}

export interface BrainAdmitResult {
  outcomes: EmpiricalTradeOutcome[];
  foreignExcluded: number;
  corruptedExcluded: number;
  excludedOutcomes: number;
  integrityOk: boolean;
}

function utcDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function diversity(outcomes: readonly EmpiricalTradeOutcome[]): {
  uniqueTradingDays: number;
  calendarSpanDays: number;
  maxSingleDayContributionPct: number;
} {
  if (outcomes.length === 0) return { uniqueTradingDays: 0, calendarSpanDays: 0, maxSingleDayContributionPct: 0 };
  const days = new Map<string, number>();
  let minMs = Infinity;
  let maxMs = -Infinity;
  for (const o of outcomes) {
    const ts = Number(o.timestampMs) || 0;
    const day = utcDay(ts);
    days.set(day, (days.get(day) ?? 0) + 1);
    if (ts < minMs) minMs = ts;
    if (ts > maxMs) maxMs = ts;
  }
  const maxDay = Math.max(...days.values());
  return {
    uniqueTradingDays: days.size,
    calendarSpanDays: Math.floor((maxMs - minMs) / 86_400_000) + 1,
    maxSingleDayContributionPct: +((maxDay / outcomes.length) * 100).toFixed(1)
  };
}

/**
 * Admit only trusted MarineDrive evidence into the Brain. Reuses the canonical
 * `isTrustedLearningOutcome` gate — it never invents a parallel trust system.
 * Foreign-app rows and duplicate ids are counted as integrity failures so the
 * Brain fails closed on corrupted input.
 */
export function admitBrainEvidence(records: readonly unknown[]): BrainAdmitResult {
  let foreignExcluded = 0;
  let corruptedExcluded = 0;
  let excludedOutcomes = 0;
  const seen = new Set<string>();
  const outcomes: EmpiricalTradeOutcome[] = [];
  for (const item of records || []) {
    if (!item || typeof item !== 'object') { excludedOutcomes += 1; continue; }
    const record = item as EmpiricalTradeOutcome & { appName?: string; market?: string };
    const app = record.appName;
    const market = record.market;
    // Treat a PRESENT-but-wrong app OR market as foreign independently. The old
    // `app && market && (...)` form let a row carrying only one of the two fields
    // (or a mislabeled foreign row missing the other) slip through to the trust gate.
    const foreignApp = app !== undefined && app !== null && app !== '' && app !== 'MARINEDRIVE';
    const foreignMarket = market !== undefined && market !== null && market !== '' && market !== 'US_EQUITY';
    if (foreignApp || foreignMarket) {
      foreignExcluded += 1;
      continue;
    }
    const id = typeof record.id === 'string' ? record.id : '';
    if (id && seen.has(id)) {
      corruptedExcluded += 1;
      continue;
    }
    if (!isTrustedLearningOutcome(record)) {
      excludedOutcomes += 1;
      continue;
    }
    if (id) seen.add(id);
    outcomes.push(record);
  }
  return {
    outcomes,
    foreignExcluded,
    corruptedExcluded,
    excludedOutcomes,
    integrityOk: foreignExcluded === 0 && corruptedExcluded === 0
  };
}

function promoteBar(e: BrainEvidenceSnap): boolean {
  const pf = e.profitFactor;
  return (
    e.integrityOk &&
    e.trades >= BRAIN_MIN_PROMOTE_N &&
    e.uniqueTradingDays >= MIN_UNIQUE_TRADING_SESSIONS &&
    e.calendarSpanDays >= MIN_CALENDAR_SPAN_DAYS &&
    e.maxSingleDayContributionPct <= MAX_SINGLE_DAY_CONTRIBUTION_PCT &&
    e.expectancyR > 0 &&
    pf !== null &&
    pf > BRAIN_MIN_PROFIT_FACTOR &&
    e.deterioration !== 'DETERIORATING'
  );
}

function demoteBar(e: BrainEvidenceSnap): boolean {
  if (!e.integrityOk || e.trades < BRAIN_MIN_DEMOTE_N) return false;
  const pf = e.profitFactor;
  const negativePf = pf !== null && pf < BRAIN_MIN_PROFIT_FACTOR;
  return e.expectancyR <= 0 && (negativePf || pf === null);
}

function recoverBar(e: BrainEvidenceSnap): boolean {
  return e.integrityOk && e.recentTrades >= 5 && e.recentExpectancyR > 0 && (e.deterioration === 'IMPROVING' || e.deterioration === 'STABLE');
}

export function nextTransitionConditions(state: BrainLifecycleState, e: BrainEvidenceSnap): BrainTransitionCondition[] {
  const promoteWhen = `N>=${BRAIN_MIN_PROMOTE_N}, days>=${MIN_UNIQUE_TRADING_SESSIONS}, span>=${MIN_CALENDAR_SPAN_DAYS}d, max-day<=${MAX_SINGLE_DAY_CONTRIBUTION_PCT}%, expectancyR>0, PF>${BRAIN_MIN_PROFIT_FACTOR}, not deteriorating`;
  const demoteWhen = `N>=${BRAIN_MIN_DEMOTE_N}, expectancyR<=0, and PF<${BRAIN_MIN_PROFIT_FACTOR} (short losing streaks cannot demote)`;
  const recoverWhen = 'recent N>=5, recent expectancyR>0, deterioration IMPROVING or STABLE';
  const probationWhen = `N>=${BRAIN_MIN_PROBATION_N}`;
  const detWhen = 'detectStrategyDeterioration === DETERIORATING (recent vs baseline, min recent 5 / baseline 10)';
  if (state === 'DISABLED') return [];
  if (state === 'EXPLORING') return [{ to: 'PROBATION', when: probationWhen, satisfied: e.trades >= BRAIN_MIN_PROBATION_N && e.integrityOk }];
  if (state === 'PROBATION') {
    return [
      { to: 'PROMOTED', when: promoteWhen, satisfied: promoteBar(e) },
      { to: 'DEMOTED', when: demoteWhen, satisfied: demoteBar(e) }
    ];
  }
  if (state === 'PROMOTED') {
    return [
      { to: 'DETERIORATING', when: detWhen, satisfied: e.deterioration === 'DETERIORATING' },
      { to: 'DEMOTED', when: demoteWhen, satisfied: demoteBar(e) }
    ];
  }
  if (state === 'DETERIORATING') {
    return [
      { to: 'DEMOTED', when: demoteWhen, satisfied: demoteBar(e) || (e.deterioration === 'DETERIORATING' && e.recentTrades >= 5 && e.recentExpectancyR <= 0) },
      { to: 'PROBATION', when: recoverWhen, satisfied: recoverBar(e) }
    ];
  }
  return [{ to: 'PROBATION', when: recoverWhen, satisfied: recoverBar(e) }];
}

function pickTransition(state: BrainLifecycleState, next: BrainTransitionCondition[]): BrainLifecycleState {
  const hit = next.find((c) => c.satisfied);
  return hit ? hit.to : state;
}

function actionFor(from: BrainLifecycleState, to: BrainLifecycleState): BrainEventKind {
  if (from === to) return 'NO_CHANGE';
  if (to === 'PROMOTED') return 'PROMOTE';
  if (to === 'DEMOTED') return 'DEMOTE';
  if (to === 'PROBATION' && (from === 'EXPLORING' || from === 'DEMOTED' || from === 'DETERIORATING')) {
    return from === 'EXPLORING' ? 'ENTER_PROBATION' : 'RECOVERED';
  }
  if (to === 'DETERIORATING') return 'ENTER_DETERIORATING';
  return 'NO_CHANGE';
}

function snapFor(strategyVersion: string, list: EmpiricalTradeOutcome[], nowMs: number, integrityOk: boolean): { snap: BrainEvidenceSnap; metrics: PerformanceMetrics } {
  const metrics = computePerformanceMetrics(list);
  const div = diversity(list);
  const det = detectStrategyDeterioration(strategyVersion, list, nowMs);
  const eff = computeEffectiveSampleSize(list);
  return {
    metrics,
    snap: {
      trades: metrics.trades,
      effectiveN: eff.effectiveClusters,
      uniqueTradingDays: div.uniqueTradingDays,
      calendarSpanDays: div.calendarSpanDays,
      maxSingleDayContributionPct: div.maxSingleDayContributionPct,
      winRatePct: metrics.winRatePct,
      netPnlUSD: metrics.realizedPnlUSD,
      expectancyR: metrics.expectancyR,
      expectancyUSD: metrics.expectancyUSD,
      profitFactor: metrics.profitFactor,
      maxDrawdownR: metrics.maxDrawdownR,
      deterioration: det.status,
      recentExpectancyR: det.recent.expectancyR,
      recentTrades: det.recent.trades,
      integrityOk
    }
  };
}

function ruleList(e: BrainEvidenceSnap): BrainStrategyEvaluation['rulesEvaluated'] {
  const pf = e.profitFactor;
  return [
    { code: 'INTEGRITY', pass: e.integrityOk, detail: e.integrityOk ? 'PASS' : 'FAIL' },
    { code: 'PROBATION_N', pass: e.trades >= BRAIN_MIN_PROBATION_N, detail: `N=${e.trades}` },
    { code: 'PROMOTE_N', pass: e.trades >= BRAIN_MIN_PROMOTE_N, detail: `N=${e.trades}` },
    { code: 'DAYS', pass: e.uniqueTradingDays >= MIN_UNIQUE_TRADING_SESSIONS, detail: `days=${e.uniqueTradingDays}` },
    { code: 'SPAN', pass: e.calendarSpanDays >= MIN_CALENDAR_SPAN_DAYS, detail: `span=${e.calendarSpanDays}` },
    { code: 'CONCENTRATION', pass: e.maxSingleDayContributionPct <= MAX_SINGLE_DAY_CONTRIBUTION_PCT, detail: `maxDay=${e.maxSingleDayContributionPct}%` },
    { code: 'EXPECTANCY', pass: e.expectancyR > 0, detail: `E=${e.expectancyR}R` },
    { code: 'PROFIT_FACTOR', pass: pf !== null && pf > BRAIN_MIN_PROFIT_FACTOR, detail: `PF=${pf ?? 'null'}` },
    { code: 'DETERIORATION', pass: e.deterioration !== 'DETERIORATING', detail: e.deterioration }
  ];
}

export function evaluateBrain(input: BrainEvaluateInput): BrainEvaluateResult {
  const disabled = new Set(input.humanDisabled || []);
  const versions = new Set([...(input.strategyVersions || []), ...Object.keys(input.previous || {}), ...input.outcomes.map((o) => o.strategyVersion)]);
  const byStrategy = new Map<string, EmpiricalTradeOutcome[]>();
  for (const o of input.outcomes) {
    const list = byStrategy.get(o.strategyVersion) ?? [];
    list.push(o);
    byStrategy.set(o.strategyVersion, list);
  }
  const health: BrainHealth = input.integrityOk ? 'HEALTHY' : 'PAUSED';
  const healthReason = input.integrityOk ? null : 'AUTONOMOUS STRATEGY CHANGES PAUSED — corrupted or untrusted evidence present';
  const evaluations: BrainStrategyEvaluation[] = [];
  const events: BrainEvent[] = [];
  const statuses: Record<string, BrainLifecycleState> = {};

  for (const version of versions) {
    if (!version) continue;
    const previous: BrainLifecycleState = disabled.has(version) ? 'DISABLED' : (input.previous[version] ?? 'EXPLORING');
    const list = byStrategy.get(version) ?? [];
    const { snap, metrics } = snapFor(version, list, input.nowMs, input.integrityOk);
    const fromNext = previous === 'DISABLED' ? [] : nextTransitionConditions(previous, snap);
    let state = previous;
    let action: BrainEventKind = 'NO_CHANGE';
    let reason = 'No lifecycle change.';
    let reasonCode = 'NO_CHANGE';
    if (previous === 'DISABLED') {
      state = 'DISABLED';
      reason = 'Human DISABLED veto — Brain cannot change this strategy.';
      reasonCode = 'HUMAN_DISABLED';
    } else if (!input.integrityOk) {
      action = 'LEARNING_BLOCKED';
      reason = healthReason as string;
      reasonCode = 'LEARNING_BLOCKED';
    } else if (input.applyTransitions === false) {
      state = previous;
      reason = `${previous} retained (display).`;
      reasonCode = 'NO_CHANGE';
    } else {
      const proposed = pickTransition(previous, fromNext);
      action = actionFor(previous, proposed);
      state = proposed;
      if (action === 'NO_CHANGE') {
        reason = previous === 'EXPLORING' && snap.trades < BRAIN_MIN_PROBATION_N
          ? `EVIDENCE INSUFFICIENT — NO CHANGE (N=${snap.trades} < ${BRAIN_MIN_PROBATION_N}).`
          : `NO CHANGE — ${previous} retained (N=${snap.trades}, E=${snap.expectancyR}R, PF=${snap.profitFactor ?? 'n/a'}).`;
        reasonCode = snap.trades < BRAIN_MIN_PROBATION_N ? 'EVIDENCE_INSUFFICIENT' : 'NO_CHANGE';
      } else {
        reason = `${previous} → ${state}. N=${snap.trades} effectiveN=${snap.effectiveN} E=${snap.expectancyR}R PF=${snap.profitFactor ?? 'n/a'} deterioration=${snap.deterioration} integrity=${snap.integrityOk ? 'PASS' : 'FAIL'}`;
        reasonCode = action;
      }
    }
    statuses[version] = state;
    const evaluation: BrainStrategyEvaluation = {
      strategyVersion: version,
      previous,
      state,
      action,
      reason,
      reasonCode,
      evidence: snap,
      metrics,
      next: state === 'DISABLED' ? [] : nextTransitionConditions(state, snap),
      allocation: BRAIN_ALLOCATION[state],
      rulesEvaluated: ruleList(snap)
    };
    evaluations.push(evaluation);
    if (action !== 'NO_CHANGE') events.push(lifecycleEvent(evaluation, input.nowMs));
  }

  evaluations.sort((a, b) => a.strategyVersion.localeCompare(b.strategyVersion));
  if (!input.integrityOk) {
    events.unshift({
      id: `BRAIN_LEARNING_BLOCKED_${input.nowMs}`,
      atMs: input.nowMs,
      kind: 'LEARNING_BLOCKED',
      symbol: null,
      strategyVersion: null,
      decision: 'LEARNING BLOCKED — EVIDENCE INTEGRITY FAILURE',
      reason: healthReason || 'PAUSED',
      reasonCode: 'LEARNING_BLOCKED',
      usedInDecision: { integrityOk: false },
      researchOnly: {},
      next: [],
      brainVersion: MD_BRAIN_VERSION,
      book: 'NONE'
    });
  }
  return {
    health,
    healthReason,
    evaluations,
    events,
    statuses,
    liveAutonomous: false,
    forbidden: BRAIN_FORBIDDEN,
    brainVersion: MD_BRAIN_VERSION
  };
}

function lifecycleEvent(evaluation: BrainStrategyEvaluation, atMs: number): BrainEvent {
  return {
    id: `BRAIN_${evaluation.action}_${evaluation.strategyVersion}_${atMs}`,
    atMs,
    kind: evaluation.action,
    symbol: null,
    strategyVersion: evaluation.strategyVersion,
    decision: `${evaluation.previous} → ${evaluation.state}`,
    reason: evaluation.reason,
    reasonCode: evaluation.reasonCode,
    usedInDecision: {
      trades: evaluation.evidence.trades,
      effectiveN: evaluation.evidence.effectiveN,
      expectancyR: evaluation.evidence.expectancyR,
      profitFactor: evaluation.evidence.profitFactor,
      deterioration: evaluation.evidence.deterioration,
      uniqueTradingDays: evaluation.evidence.uniqueTradingDays,
      calendarSpanDays: evaluation.evidence.calendarSpanDays,
      maxSingleDayContributionPct: evaluation.evidence.maxSingleDayContributionPct,
      integrityOk: evaluation.evidence.integrityOk,
      rulesEvaluated: evaluation.rulesEvaluated
    },
    researchOnly: { winRatePct: evaluation.evidence.winRatePct, maxDrawdownR: evaluation.evidence.maxDrawdownR },
    next: evaluation.next,
    brainVersion: MD_BRAIN_VERSION,
    book: 'NONE'
  };
}

export function applyBrainAllocation(
  baseWeights: Record<string, number>,
  statuses: Record<string, BrainLifecycleState>
): Record<string, number> {
  const out: Record<string, number> = { ...baseWeights };
  for (const [version, state] of Object.entries(statuses || {})) {
    const m = BRAIN_ALLOCATION[state] ?? 1;
    out[version] = +((out[version] ?? 1) * m).toFixed(4);
  }
  return out;
}

export function brainBlocksAutoTrader(state: BrainLifecycleState | undefined): boolean {
  return state === 'DEMOTED' || state === 'DISABLED';
}

export function explainBrainEvent(event: BrainEvent): string {
  return `${event.decision} — ${event.reason}`;
}

export interface BrainSnapshot {
  version: string;
  health: BrainHealth;
  healthReason: string | null;
  generatedAtMs: number;
  lastEvaluatedAtMs: number;
  observedStrategies: number;
  counts: Record<BrainLifecycleState, number>;
  trustedOutcomes: number;
  decisionsToday: number;
  tradesAcceptedToday: number;
  tradesRejectedToday: number;
  lastDecision: BrainEvent | null;
  nextEvaluation: string;
  evidenceStoreHealth: string;
  strategies: BrainStrategyEvaluation[];
  events: BrainEvent[];
  liveAutonomous: false;
  forbidden: typeof BRAIN_FORBIDDEN;
  diagnostics?: import('./marineDriveBrainDiagnostics.js').BrainDiagnostics;
  liteComparison?: import('./marineDriveLiteComparison.js').LiteComparison;
  /** FULL vs LITE book run-state for the "FULL ● RUNNING | LITE ● RUNNING" strip. */
  books?: {
    full: { running: boolean; mode: 'SHADOW' | 'LIVE' };
    lite: { enabled: boolean; running: boolean };
  };
  /**
   * Read-only cross-sectional peer-ranking research (CROSS_SECTIONAL_RESEARCH_V1).
   * Advisory only: `observation.mayAlterTrading` is always false. Brain OBSERVES
   * this; it never feeds LIVE admission, ranking, or sizing.
   */
  crossSectional?: {
    trusted: import('./crossSectionalResearch.js').CrossSectionalResearchSection | null;
    counterfactual: import('./crossSectionalResearch.js').CrossSectionalResearchSection | null;
    oos: import('./crossSectionalResearch.js').CrossSectionalOosResult | null;
    observation: import('./crossSectionalResearch.js').CrossSectionalBrainObservation;
    summary: {
      trustedObserved: number;
      trustedLegacyUnranked: number;
      counterfactualObserved: number;
      counterfactualResolved: number;
      windowMs: number;
      asOfMs: number;
    };
  };
  liteBook?: {
    enabled: boolean;
    running: boolean;
    openCount: number;
    closedCount: number;
    lastCycleAtMs: number;
    metrics: import('./marineDriveLitePolicy.js').PolicyMetrics;
    fullMetrics: import('./marineDriveLitePolicy.js').PolicyMetrics;
    byStrategy: Array<{ strategyVersion: string; metrics: import('./marineDriveLitePolicy.js').PolicyMetrics }>;
    positions: Array<{
      id: string;
      symbol: string;
      strategyVersion: string;
      direction: string;
      entryPrice: number;
      currentPrice: number;
      quantity: number;
      openedAtMs: number;
      stopLossPrice: number;
      targetPrice: number;
      mfePct: number;
      mfeR: number;
      maePct: number;
      maeR: number;
      quoteSource: string;
    }>;
    closed: Array<{
      id: string;
      book: string;
      symbol: string;
      strategyVersion: string;
      direction: string;
      entryPrice: number;
      exitPrice: number;
      quantity: number;
      rMultiple: number;
      netPnlUSD: number;
      grossPnlUSD: number;
      costsUSD: number;
      result: string;
      closedAtMs: number;
      openedAtMs: number;
      exitReason: string;
      quoteSource: string;
    }>;
    rejections: Array<{ symbol: string; reason: string }>;
    buckets: import('./marineDriveLitePolicy.js').PolicyCompareBuckets;
    /** Phase 1: normalized LITE-book disposition funnel (observability only). */
    disposition?: import('./autoTraderDisposition.js').DispositionFunnel;
  };
}
