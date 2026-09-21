// src/utils/strategyAttribution.ts
// Canonical strategy attribution. ONE unstrategized bucket, ONE resolver.
//
// Every trade must carry exactly one strategy name. When no registered strategy
// qualified, the trade is UNSTRATEGIZED (`SHADOW_EXPLORATION_V1`) — it must NEVER
// be attributed to a real strategy (`VWAP_PULLBACK_V1`, `ORB_BREAKOUT_V1`, ...),
// or learning would credit a strategy for trades it never generated. Different
// call sites previously used different fallback literals for the same trade, so
// the order record, position and journal could disagree.
//
// The report helper (`buildStrategyAttributionReport`) makes it easy to see that
// every registered strategy is wired and which ones qualified for a context.

import { STRATEGY_REGISTRY, STRATEGY_COUNT, evaluateAllStrategies } from './strategyRegistry.js';
import type { CandleData } from '../types.js';

export const UNSTRATEGIZED_STRATEGY_VERSION = 'SHADOW_EXPLORATION_V1';

/** Return the trade's real strategy name, or the canonical unstrategized bucket. */
export function resolveStrategyVersion(version: string | null | undefined): string {
  const v = typeof version === 'string' ? version.trim() : '';
  return v.length > 0 ? v : UNSTRATEGIZED_STRATEGY_VERSION;
}

/** True when a version is missing or the unstrategized bucket (never a real strategy). */
export function isUnstrategizedStrategyVersion(version: string | null | undefined): boolean {
  const v = typeof version === 'string' ? version.trim() : '';
  return v.length === 0 || v === UNSTRATEGIZED_STRATEGY_VERSION;
}

export interface StrategyQualificationRow {
  version: string;
  name: string;
  isQualified: boolean;
  direction: 'BUY' | 'SELL';
  modelScore: number;
}

export interface StrategyAttributionReport {
  strategyCount: number;
  registeredVersions: string[];
  rows: StrategyQualificationRow[];
  qualifiedVersions: string[];
  unstrategized: boolean;
}

/**
 * Evaluate every registered strategy against one candle/quote context and report
 * which are wired and which qualified. Pure, read-only, no side effects.
 */
export function buildStrategyAttributionReport(
  candles: CandleData[],
  currentLtp: number,
  rvol: number,
  isOption: boolean
): StrategyAttributionReport {
  const evaluated = evaluateAllStrategies(candles, currentLtp, rvol, isOption);
  const rows: StrategyQualificationRow[] = evaluated.map(({ version, signal }) => ({
    version,
    name: STRATEGY_REGISTRY[version]?.name || version,
    isQualified: signal.isQualified === true,
    direction: signal.direction,
    modelScore: signal.modelScore
  }));
  const qualifiedVersions = rows.filter((r) => r.isQualified).map((r) => r.version);
  return {
    strategyCount: STRATEGY_COUNT,
    registeredVersions: Object.keys(STRATEGY_REGISTRY),
    rows,
    qualifiedVersions,
    unstrategized: qualifiedVersions.length === 0
  };
}
