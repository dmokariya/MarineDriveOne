import { LiveTradeSignal } from '../types.js';
import type { BrainLifecycleState } from './marineDriveBrain.js';
import { calibrateStrategyProbability } from '../utils/probabilityCalibrator.js';
import { strategyCoveragePriority } from './strategyCoverage.js';
import { resolveStrategyVersion } from './strategyAttribution.js';
import { isOptionSymbol } from './occOptionParser.js';
import { signalCohortEdgeKey } from './cohortEdgeGate.js';
import { shadowProbeBucketKey, SHADOW_PROBE_RANK_BOOST } from './shadowProbeCohort.js';
import {
  championResearchBoost,
  type ChallengerResearchContext,
  type ChallengerLifecycleStage
} from '../utils/championEvaluation.js';

export type AutoTraderMode = 'SHADOW' | 'LIVE';

export interface ShadowResearchContext {
  /** Read-only challenger rankings produced by championEvaluation (GG-053). */
  challengers?: ChallengerResearchContext;
  /** Strategy version -> challenger lifecycle stage, used to gate the boost. */
  lifecycleByStrategy?: ReadonlyMap<string, ChallengerLifecycleStage>;
  /**
   * Read-only soft GS-point deltas keyed by strategyVersion from the learning
   * pipeline orchestrator (GG-LR-02). Eligibility-gated upstream; applied only
   * in SHADOW mode and only on top of the challenger boost. When absent
   * (default), ranking is byte-identical to today — LIVE is never affected.
   */
  priorityAdjustments?: ReadonlyMap<string, number>;
  /** Read-only audit trail from the orchestrator, for logging only. */
  pipelineAudit?: readonly string[];
  /**
   * Read-only per-strategy ET-day executed counts (broad-exploration coverage).
   * When present in SHADOW mode, under-quota strategies rank ahead so every
   * strategy gets exercised; LIVE and the no-context path are byte-identical.
   */
  executedTodayByStrategy?: ReadonlyMap<string, number>;
  /**
   * Read-only Brain lifecycle state keyed by strategyVersion (MD-BRAIN-01).
   * Applied only in SHADOW mode as a small, bounded GS nudge. It never
   * eliminates a candidate (coverage ordering still dominates) and never
   * affects LIVE ranking.
   */
  brainStatuses?: ReadonlyMap<string, BrainLifecycleState>;
  /**
   * Read-only Brain Q3 (bad-condition cohort) penalty keyed by strategyVersion.
   * A negative GS delta for strategies with a mature negative-expectancy
   * condition cohort. Applied only in SHADOW mode, bounded to ≤0, and can only
   * break ties within the same coverage/EV/RR tier — it never eliminates a
   * candidate and never affects LIVE ranking.
   */
  brainCohortDeltas?: ReadonlyMap<string, number>;
  /**
   * Read-only Q4 gate (0.5 or 1). Multiplied onto the Brain rank nudges when the
   * filter is confidently NOT improving. SHADOW-only; never affects LIVE.
   */
  brainFilterDamping?: number;
  /**
   * Read-only evidence-gated cohort penalty keyed by `INSTRUMENT|DIRECTION|REGIME`,
   * from the measured expectancy-R CI (only confidently-negative cohorts qualify).
   * Bounded to <=0, SHADOW-only, never blocks a candidate and never affects LIVE.
   */
  cohortEdgeGates?: ReadonlyMap<string, number>;
  /**
   * Read-only count of entries made today per underlying. A bounded SHADOW
   * diversification penalty discourages piling many entries into one underlying
   * (e.g. SPY/QQQ/IWM). It never eliminates a candidate and never affects LIVE.
   */
  entriesTodayByUnderlying?: ReadonlyMap<string, number>;
  /**
   * MD-XSECT-RESEARCH-01: genuine forward/OOS cross-sectional verdict. Only
   * `SUPPORTED_OOS` unlocks any priority change; in-sample/insufficient/
   * deteriorating verdicts are byte-identical to today. SHADOW-only.
   */
  crossSectionalVerdict?: import('./crossSectionalResearch.js').CrossSectionalOosVerdict;
  /**
   * Read-only bounded per-symbol priority nudges for the current decision cycle
   * (`buildCrossSectionalPriority`). Applied only when the verdict is
   * `SUPPORTED_OOS`. Never eliminates a candidate, never rescues an ineligible
   * one (this function only receives already-eligible candidates), LIVE
   * unaffected.
   */
  crossSectionalPriority?: ReadonlyMap<string, number>;
  /**
   * Pace/evidence concentration: strategies that held up out-of-sample in the
   * historical walk-forward. A small, bounded, SHADOW-only GS bump so scarce
   * thesis-bearing slots accrue to pre-screened strategies faster. Rank-only —
   * it never eliminates a candidate and never affects LIVE.
   */
  focusStrategies?: ReadonlySet<string>;
  /**
   * Operator-directed SHADOW probe: `${STRATEGY}:${REGIME}` buckets that get a
   * bounded rank boost so a pre-declared set accrues evidence faster. Rank-only
   * and SHADOW-only; it never eliminates a candidate and never affects LIVE.
   */
  probeBuckets?: ReadonlySet<string>;
}

/**
 * Bounded SHADOW-only ranking nudge by Brain lifecycle state. Deliberately
 * small (<=5 GS points) so it only breaks ties within the same coverage/EV/RR
 * tier; it can never silence a candidate or a DEMOTED strategy's exploration.
 */
export const BRAIN_SHADOW_RANK_DELTA: Readonly<Record<BrainLifecycleState, number>> = {
  EXPLORING: 0,
  PROBATION: 0,
  PROMOTED: 4,
  DETERIORATING: -3,
  DEMOTED: -5,
  DISABLED: -5
};

function candidateRank(
  signal: LiveTradeSignal,
  shadowMode: boolean,
  research?: ShadowResearchContext
): [number, number, number, number, number] {
  const baseEv = signal.netExpectedValueUSD ?? signal.likelihoodCalculation?.expectedValueUSD ?? 0;
  const baseRR = signal.riskRewardRatio ?? 0;
  const baseGS = signal.goldenGateScore ?? 0;

  // Canonical eligible evidence: only AUTO (Kite live) sources, non-discarded, valid regime
  const isTrusted = signal.source === 'ALPACA_LIVE' &&
    signal.status !== 'DISCARDED' &&
    !['UNKNOWN', 'OFF_HOURS_SIMULATION'].includes(signal.marketRegime || '');

  let adjEV = baseEv;
  let adjRR = baseRR;
  let adjGS = baseGS;

  if (isTrusted && shadowMode) {
    // Soft evidence adjustment: only adjust when we have canonical eligible evidence
    // Look up historical performance for this strategy version.
    // The evidence dimensions MUST match how outcomes are stamped at record time
    // (`deriveEvidenceDimensions`): an equity outcome is stored as
    // `EQUITY / NA / NA`. Passing `OPTION` unconditionally made equity lookups
    // never match, silently disabling the equity evidence boost. The option branch
    // keeps the exact prior context so option ranking is byte-identical.
    const isOptionSignal = signal.optionStyle === 'CALL' || signal.optionStyle === 'PUT' || isOptionSymbol(signal.symbol);
    const evidenceContext = isOptionSignal
      ? { underlying: signal.underlyingSymbol, instrumentType: 'OPTION' as const, optionType: signal.optionStyle === 'PUT' ? 'PE' as const : signal.optionStyle === 'CALL' ? 'CE' as const : 'NA' as const, positionSide: signal.direction === 'BUY' ? 'LONG' as const : 'SHORT' as const, expiryClass: 'WEEKLY' as const }
      : { underlying: signal.underlyingSymbol, instrumentType: 'EQUITY' as const, optionType: 'NA' as const, positionSide: signal.direction === 'BUY' ? 'LONG' as const : 'SHORT' as const, expiryClass: 'NA' as const };
    const histOutcomes = calibrateStrategyProbability(
      resolveStrategyVersion(signal.strategyVersion),
      signal.category || 'INDEX_FNO',
      signal.marketRegime as any,
      false, // AUTO-origin only — never let MANUAL/mixed/unverified outcomes nudge ranking (M4)
      evidenceContext
    );

    const sampleSize = histOutcomes.sampleSize;
    const empWinRate = histOutcomes.empiricalWinRatePct;
    const netExpectancy = histOutcomes.netExpectancyUSD;

    // Continuous, bounded, confidence-scaled evidence adjustment. A strategy with
    // a validated win rate above/below 50% gets a soft GS delta that grows with
    // sample size (full confidence at >=100 trusted outcomes). Bounded to
    // [-10, +12] GS points, SHADOW-only, and can only nudge order within the
    // eligible set — it never eliminates a candidate and never affects LIVE.
    const confidence = Math.max(0, Math.min(1, (sampleSize - 20) / 80));
    if (confidence > 0) {
      const winEdge = Math.max(-10, Math.min(12, (empWinRate - 50) * 0.3));
      let evidenceBoost = winEdge * confidence;
      // A profitable per-trade expectancy adds a small, bounded tilt so a strategy
      // that actually makes money is preferred over a break-even one.
      if (Number.isFinite(netExpectancy) && netExpectancy !== 0) {
        evidenceBoost += Math.sign(netExpectancy) * 2 * confidence;
      }
      adjGS = baseGS + Math.max(-10, Math.min(12, evidenceBoost));
    }
    // If NOT trusted (mixed origin, LIVE mode, unknown regime), no adjustment - preserve originals
  }

  // GG-053 Unit 1.5: Shadow-only, read-only challenger visibility. The boost is
  // tiny (<=3 GS points), applies only in SHADOW mode, is gated on the challenger
  // lifecycle stage, and can only surface a candidate for exploration — it can
  // never promote and is ignored entirely in LIVE mode.
  if (shadowMode && research) {
    const strategyKey = signal.strategyVersion || '';
    const stage = research.lifecycleByStrategy?.get(strategyKey);
    if (stage && research.challengers) {
      adjGS += championResearchBoost(strategyKey, research.challengers, stage);
    }
    // GG-LR-02: soft learning-driven priority. Upstream gated on
    // `mayInfluenceAutoTrader`, bounded [-5, +8], and only in SHADOW mode.
    // It can nudge order within the eligible set; it never eliminates a
    // candidate and never affects LIVE ranking.
    const learningDelta = research.priorityAdjustments?.get(strategyKey) ?? 0;
    if (learningDelta !== 0) {
      adjGS += Math.max(-5, Math.min(8, learningDelta));
    }
    // MD-BRAIN-01: bounded, SHADOW-only lifecycle nudge. It never eliminates a
    // candidate; under-quota coverage still ranks first, so every strategy is
    // exercised regardless of Brain state. LIVE never reaches this block.
    const brainState = research.brainStatuses?.get(strategyKey);
    const damping = research.brainFilterDamping ?? 1;
    if (brainState) {
      adjGS += Math.max(-5, Math.min(5, (BRAIN_SHADOW_RANK_DELTA[brainState] ?? 0) * damping));
    }
    // MD-BRAIN-01 Q1/Q2/Q3: bounded, SHADOW-only bad-entry/giveback/condition
    // cohort penalty. Same contract as the lifecycle nudge — never eliminates a
    // candidate, never affects LIVE ranking, and only nudges order within the
    // eligible set. Damped by Q4 when the filter is not improving.
    const cohortDelta = research.brainCohortDeltas?.get(strategyKey) ?? 0;
    if (cohortDelta !== 0) {
      adjGS += Math.max(-5, Math.min(0, cohortDelta * damping));
    }
    // Evidence-gated cohort penalty (instrument x direction x regime) from the
    // measured expectancy-R CI. Bounded, SHADOW-only, never blocks a candidate.
    // Option rows are also keyed by side (CE/PE) when that cohort has enough
    // evidence; otherwise the legacy OPTION-level gate is the fallback.
    const isOptionCohort = isOptionSymbol(signal.symbol) || signal.optionStyle === 'CALL' || signal.optionStyle === 'PUT';
    const optionSide = signal.optionStyle === 'PUT' ? 'PE' : signal.optionStyle === 'CALL' ? 'CE' : undefined;
    const cohortInstrument = isOptionCohort ? 'OPTION' : 'EQUITY';
    const cohortEdge = research.cohortEdgeGates?.get(
      signalCohortEdgeKey(cohortInstrument, signal.direction, signal.marketRegime, optionSide)
    ) ?? research.cohortEdgeGates?.get(
      signalCohortEdgeKey(cohortInstrument, signal.direction, signal.marketRegime)
    ) ?? 0;
    if (cohortEdge !== 0) {
      adjGS += Math.max(-5, Math.min(0, cohortEdge * damping));
    }
    // Anti-concentration: bounded SHADOW-only diversification penalty. The more
    // entries already made today on this underlying, the lower it ranks, so
    // entries spread across the universe instead of piling into SPY/QQQ/IWM.
    // Bounded to [-14, 0] with a steeper slope so it bites at the high counts seen
    // in practice (e.g. 20+ SPY entries in a session) instead of saturating after
    // 4; it only breaks ties within the same coverage/EV/RR tier and can never
    // silence a candidate; LIVE never reaches this block.
    const entriesToday = research.entriesTodayByUnderlying?.get(inferUnderlying(signal)) ?? 0;
    if (entriesToday > 0) {
      adjGS += Math.max(-14, -3 * entriesToday);
    }
    // MD-XSECT-RESEARCH-01: OOS-qualified cross-sectional priority. Strictly
    // gated on SUPPORTED_OOS; bounded to ±3 GS so it only breaks ties within the
    // eligible set. It can neither eliminate a candidate nor create one.
    if (research.crossSectionalVerdict === 'SUPPORTED_OOS' && research.crossSectionalPriority) {
      const nudge = research.crossSectionalPriority.get(signal.symbol) ?? 0;
      if (nudge !== 0) adjGS += Math.max(-3, Math.min(3, nudge));
    }
    // Pace/evidence concentration: bounded +2 GS for strategies that held up in
    // the historical walk-forward. Rank-only; a scarce thesis slot goes to a
    // pre-screened strategy first, without silencing any other candidate.
    if (research.focusStrategies && research.focusStrategies.size > 0 && research.focusStrategies.has(signal.strategyVersion || '')) {
      adjGS += 2;
    }
    // Operator-directed SHADOW probe: bounded +8 GS for pre-declared
    // strategy x regime buckets. Rank-only; the coverage quota above remains the
    // first sort key, so broad exploration is preserved and no candidate is
    // eliminated. LIVE never reaches this block.
    if (research.probeBuckets && research.probeBuckets.size > 0) {
      const probeKey = shadowProbeBucketKey(signal.strategyVersion, signal.marketRegime);
      if (probeKey !== '' && research.probeBuckets.has(probeKey)) {
        adjGS += SHADOW_PROBE_RANK_BOOST;
      }
    }
  }

  // Broad-exploration strategy coverage: in SHADOW mode with a coverage map,
  // under-quota strategies rank first (0) so every strategy gets exercised at
  // least DAILY_STRATEGY_COVERAGE_QUOTA times; over-quota (1) and unstrategized
  // (2) follow. Absent a map (LIVE/tests), neutral priority = 1.
  const coverage = shadowMode && research?.executedTodayByStrategy
    ? strategyCoveragePriority(signal.strategyVersion, research.executedTodayByStrategy.get(signal.strategyVersion || '') ?? 0)
    : 1;

  return [coverage, adjEV, adjRR, adjGS, isTrusted ? 1 : 0];
}

function compareSignals(a: LiveTradeSignal, b: LiveTradeSignal, shadowMode: boolean, research?: ShadowResearchContext): number {
  const rankA = candidateRank(a, shadowMode, research);
  const rankB = candidateRank(b, shadowMode, research);
  for (let i = 0; i < rankA.length; i++) {
    if (rankB[i] !== rankA[i]) return rankB[i] - rankA[i];
  }
  return a.symbol.localeCompare(b.symbol);
}

/** Shared underlying key so open-position counts and candidates never disagree. */
export function underlyingKey(symbol: string, underlyingSymbol?: string): string {
  const explicit = underlyingSymbol || symbol;
  const normalized = explicit.toUpperCase().replace(/[^A-Z0-9]/g, '');
  for (const root of ['BANKNIFTY', 'MIDCPNIFTY', 'FINNIFTY', 'SENSEX', 'BANKEX', 'NIFTY']) {
    if (normalized.includes(root)) return root;
  }
  return normalized.replace(/\d.*$/, '') || 'UNKNOWN';
}

function inferUnderlying(signal: LiveTradeSignal): string {
  return underlyingKey(signal.symbol, signal.underlyingSymbol || signal.assetName);
}

function inferExpiryBucket(signal: LiveTradeSignal): string {
  const marker = `${signal.expiryOrStrike || ''} ${signal.identificationMarker || ''}`.toUpperCase();
  if (marker.includes('MONTH')) return 'MONTHLY';
  if (marker.includes('WEEK')) return 'WEEKLY';
  if (signal.timeToExpiryYears !== undefined) {
    return signal.timeToExpiryYears > 14 / 365 ? 'MONTHLY' : 'WEEKLY';
  }
  return 'UNKNOWN';
}

function rotationKey(signal: LiveTradeSignal): string {
  return `${inferUnderlying(signal)}:${inferExpiryBucket(signal)}`;
}

export function rankAutoTraderCandidates(
  candidates: LiveTradeSignal[],
  mode: AutoTraderMode,
  limit: number,
  research?: ShadowResearchContext
): LiveTradeSignal[] {
  const cleanLimit = Math.max(0, Math.floor(limit));
  if (cleanLimit === 0) return [];
  const sorted = [...candidates].sort((a, b) => compareSignals(a, b, mode === 'SHADOW', research));
  if (mode !== 'SHADOW') return sorted.slice(0, cleanLimit);

  const selected: LiveTradeSignal[] = [];
  const buckets = new Map<string, LiveTradeSignal[]>();
  for (const candidate of sorted) {
    const key = rotationKey(candidate);
    buckets.set(key, [...(buckets.get(key) || []), candidate]);
  }

  for (const bucket of buckets.values()) {
    const next = bucket.shift();
    if (next) selected.push(next);
    if (selected.length >= cleanLimit) return selected;
  }

  for (const candidate of sorted) {
    if (!selected.includes(candidate)) selected.push(candidate);
    if (selected.length >= cleanLimit) break;
  }
  return selected;
}
