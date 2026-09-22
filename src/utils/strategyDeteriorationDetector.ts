/**
 * src/utils/strategyDeteriorationDetector.ts
 *
 * Research-only strategy edge-deterioration detection (US / Alpaca).
 *
 * Ported from GoldenGate/GreatWall. Compares each strategy's RECENT forward
 * performance against its longer-term baseline. Deterioration is flagged when
 * recent expectancy is materially worse than the baseline, with enough samples
 * on both sides.
 *
 * PURE and READ-ONLY: never alters ranking, selection, sizing, risk, or
 * learning eligibility. It only surfaces an actionable warning.
 */

import type { EmpiricalTradeOutcome } from './probabilityCalibrator.js';
import { isTrustedLearningOutcome } from './shadowEvidence.js';
import { computePerformanceMetrics, type PerformanceMetrics } from './strategyRegimePerformance.js';

export const STRATEGY_DETERIORATION_VERSION = 'STRATEGY_DETERIORATION_V1_2026_09_22';

export type DeteriorationStatus = 'STABLE' | 'IMPROVING' | 'DETERIORATING' | 'INSUFFICIENT_DATA';

export interface StrategyDeterioration {
  strategyVersion: string;
  status: DeteriorationStatus;
  recent: PerformanceMetrics;
  baseline: PerformanceMetrics;
  /** recent expectancy - baseline expectancy (R per trade). */
  expectancyDeltaR: number | null;
  /** recent win rate - baseline win rate (percentage points). */
  winRateDeltaPct: number | null;
  /** recent profit factor - baseline profit factor (null when either is unavailable). */
  profitFactorDelta: number | null;
  /** recent drawdown - baseline drawdown (R). */
  drawdownDeltaR: number | null;
  reasons: string[];
  actionable: string | null;
}

export interface DeteriorationReport {
  version: string;
  researchOnly: true;
  mayAlterTrading: false;
  recentWindowDays: number;
  totalTrustedCount: number;
  strategies: StrategyDeterioration[];
  deterioratingCount: number;
  summary: string;
}

const DEFAULT_RECENT_WINDOW_DAYS = 7;
const MIN_RECENT_TRADES = 5;
const MIN_BASELINE_TRADES = 10;
const DETERIORATION_EXPECTANCY_DROP_R = 0.15;
const IMPROVEMENT_EXPECTANCY_GAIN_R = 0.15;

/**
 * Split a strategy's trusted outcomes into recent vs baseline windows.
 * Baseline = everything older than the recent window (or all when no older
 * samples exist). The split uses genuine `timestampMs` only.
 */
export function splitRecentVsBaseline(
  outcomes: readonly EmpiricalTradeOutcome[],
  nowMs: number,
  recentWindowDays: number
): { recent: EmpiricalTradeOutcome[]; baseline: EmpiricalTradeOutcome[] } {
  const cutoff = nowMs - recentWindowDays * 86_400_000;
  const recent: EmpiricalTradeOutcome[] = [];
  const baseline: EmpiricalTradeOutcome[] = [];
  for (const o of outcomes) {
    const ts = Number(o.timestampMs) || 0;
    if (ts >= cutoff) recent.push(o);
    else baseline.push(o);
  }
  return { recent, baseline };
}

/**
 * Detect deterioration for one strategy given its trusted outcomes.
 */
export function detectStrategyDeterioration(
  strategyVersion: string,
  outcomes: readonly EmpiricalTradeOutcome[],
  nowMs: number = Date.now(),
  recentWindowDays: number = DEFAULT_RECENT_WINDOW_DAYS
): StrategyDeterioration {
  const { recent, baseline } = splitRecentVsBaseline(outcomes, nowMs, recentWindowDays);
  const recentMetrics = computePerformanceMetrics(recent);
  const baselineMetrics = computePerformanceMetrics(baseline);

  const reasons: string[] = [];

  const hasEnough = recent.length >= MIN_RECENT_TRADES && baseline.length >= MIN_BASELINE_TRADES;
  if (!hasEnough) {
    reasons.push(`Insufficient samples (recent=${recent.length}, baseline=${baseline.length}).`);
    return {
      strategyVersion,
      status: 'INSUFFICIENT_DATA',
      recent: recentMetrics,
      baseline: baselineMetrics,
      expectancyDeltaR: null,
      winRateDeltaPct: null,
      profitFactorDelta: null,
      drawdownDeltaR: null,
      reasons,
      actionable: null
    };
  }

  const expectancyDeltaR = +(recentMetrics.expectancyR - baselineMetrics.expectancyR).toFixed(3);
  const winRateDeltaPct = +(recentMetrics.winRatePct - baselineMetrics.winRatePct).toFixed(1);
  const profitFactorDelta = recentMetrics.profitFactor !== null && baselineMetrics.profitFactor !== null
    ? +(recentMetrics.profitFactor - baselineMetrics.profitFactor).toFixed(2)
    : null;
  const drawdownDeltaR = +(recentMetrics.maxDrawdownR - baselineMetrics.maxDrawdownR).toFixed(2);

  let status: DeteriorationStatus;
  if (expectancyDeltaR <= -DETERIORATION_EXPECTANCY_DROP_R) {
    status = 'DETERIORATING';
    reasons.push(`Recent expectancy ${recentMetrics.expectancyR}R is ${Math.abs(expectancyDeltaR)}R below baseline ${baselineMetrics.expectancyR}R.`);
  } else if (expectancyDeltaR >= IMPROVEMENT_EXPECTANCY_GAIN_R) {
    status = 'IMPROVING';
    reasons.push(`Recent expectancy ${recentMetrics.expectancyR}R is ${expectancyDeltaR}R above baseline ${baselineMetrics.expectancyR}R.`);
  } else {
    status = 'STABLE';
    reasons.push(`Recent expectancy ${recentMetrics.expectancyR}R is stable versus baseline ${baselineMetrics.expectancyR}R.`);
  }

  let actionable: string | null = null;
  if (status === 'DETERIORATING') {
    if (recentMetrics.expectancyR < 0) {
      actionable = `Recent edge is negative — review whether ${strategyVersion} still deserves exploration priority.`;
    } else {
      actionable = `Recent edge is still positive but shrinking — monitor ${strategyVersion} closely before increasing size.`;
    }
  } else if (status === 'IMPROVING') {
    actionable = `Recent edge is improving — continue collecting forward evidence for ${strategyVersion}.`;
  }

  return {
    strategyVersion,
    status,
    recent: recentMetrics,
    baseline: baselineMetrics,
    expectancyDeltaR,
    winRateDeltaPct,
    profitFactorDelta,
    drawdownDeltaR,
    reasons,
    actionable
  };
}

/**
 * Build a deterioration report across all strategies with trusted evidence.
 */
export function computeDeteriorationReport(
  outcomes: readonly EmpiricalTradeOutcome[],
  nowMs: number = Date.now(),
  recentWindowDays: number = DEFAULT_RECENT_WINDOW_DAYS
): DeteriorationReport {
  const trusted = outcomes.filter(isTrustedLearningOutcome);
  const byStrategy = new Map<string, EmpiricalTradeOutcome[]>();
  for (const o of trusted) {
    const key = o.strategyVersion || 'UNKNOWN';
    if (!byStrategy.has(key)) byStrategy.set(key, []);
    byStrategy.get(key)!.push(o);
  }

  const strategies: StrategyDeterioration[] = [];
  for (const [strategy, list] of byStrategy) {
    strategies.push(detectStrategyDeterioration(strategy, list, nowMs, recentWindowDays));
  }

  const deterioratingCount = strategies.filter(s => s.status === 'DETERIORATING').length;
  const summary = strategies.length === 0
    ? 'No trusted strategies to evaluate for deterioration yet.'
    : deterioratingCount === 0
      ? 'No strategy shows material recent deterioration.'
      : `${deterioratingCount} strategy(ies) show recent performance deterioration.`;

  return {
    version: STRATEGY_DETERIORATION_VERSION,
    researchOnly: true,
    mayAlterTrading: false,
    recentWindowDays,
    totalTrustedCount: trusted.length,
    strategies: strategies.sort((a, b) => {
      const order: Record<DeteriorationStatus, number> = { DETERIORATING: 0, STABLE: 1, IMPROVING: 2, INSUFFICIENT_DATA: 3 };
      return order[a.status] - order[b.status];
    }),
    deterioratingCount,
    summary
  };
}
