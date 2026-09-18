import { LiveTradeSignal } from '../types.js';
import { calibrateStrategyProbability } from '../utils/probabilityCalibrator.js';
import { strategyCoveragePriority } from './strategyCoverage.js';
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
}

function candidateRank(
  signal: LiveTradeSignal,
  shadowMode: boolean,
  research?: ShadowResearchContext
): [number, number, number, number, number] {
  const baseEv = signal.netExpectedValueINR ?? signal.likelihoodCalculation?.expectedValueINR ?? 0;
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
    // Look up historical performance for this strategy version
    const histOutcomes = calibrateStrategyProbability(
      signal.strategyVersion || 'VWAP_PULLBACK_V1',
      signal.category || 'INDEX_FNO',
      signal.marketRegime as any,
      false, // AUTO-origin only — never let MANUAL/mixed/unverified outcomes nudge ranking (M4)
      { underlying: signal.underlyingSymbol, instrumentType: 'OPTION', optionType: signal.optionStyle === 'PUT' ? 'PE' : signal.optionStyle === 'CALL' ? 'CE' : 'NA', positionSide: signal.direction === 'BUY' ? 'LONG' : 'SHORT', expiryClass: 'WEEKLY' }
    );

    const sampleSize = histOutcomes.sampleSize;
    const empWinRate = histOutcomes.empiricalWinRatePct;
    const hasValidated = histOutcomes.hasValidatedSample;

    // Adjustment factors - soft, bounded influence
    if (hasValidated && sampleSize >= 100) {
      // Well-validated strategy: modest boost if evidence supports the thesis
      const evidenceBoost = Math.min(10, (empWinRate - 50) * 0.2); // max +10 pts if win rate > 50%
      adjGS = baseGS + evidenceBoost;
    } else if (hasValidated && sampleSize >= 30) {
      // Preliminary evidence: smaller adjustment
      const evidenceBoost = Math.min(5, (empWinRate - 50) * 0.1); // max +5 pts
      adjGS = baseGS + evidenceBoost;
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

function inferUnderlying(signal: LiveTradeSignal): string {
  const explicit = signal.underlyingSymbol || signal.assetName || signal.symbol;
  const normalized = explicit.toUpperCase().replace(/[^A-Z0-9]/g, '');
  for (const root of ['BANKNIFTY', 'MIDCPNIFTY', 'FINNIFTY', 'SENSEX', 'BANKEX', 'NIFTY']) {
    if (normalized.includes(root)) return root;
  }
  return normalized.replace(/\d.*$/, '') || 'UNKNOWN';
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
