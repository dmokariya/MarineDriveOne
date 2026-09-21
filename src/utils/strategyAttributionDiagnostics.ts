// src/utils/strategyAttributionDiagnostics.ts
// READ-ONLY strategy-attribution diagnostic. Answers one question per scan:
// are strategies not trading because the CANDLE DATA is missing, or because the
// strategies' own conditions did not qualify? It never affects trading.
//
//   validCandleCandidates low               -> DATA GAP (fix the candle path)
//   validCandleCandidates high, strategized ~0 -> STRICT RULES / possible bug
//
// Single-slot, bounded store (same pattern as autoTraderDiagnostics).

import { isUnstrategizedStrategyVersion, UNSTRATEGIZED_STRATEGY_VERSION } from './strategyAttribution.js';

export interface StrategyAttributionInputRow {
  candleStatus?: string;
  strategyVersion?: string;
}

export interface StrategyAttributionSummary {
  candidates: number;
  /** Candidates whose candle stack was genuinely VALID (>=25 real bars). */
  validCandleCandidates: number;
  /** Candidates attributed to a real strategy. */
  strategizedCandidates: number;
  /** Candidates left in the canonical unstrategized bucket. */
  unstrategizedCandidates: number;
  /** Unstrategized DESPITE valid candles => the strategy rules did not qualify. */
  unstrategizedWithValidCandles: number;
  /** Unstrategized with no valid candles => data gap, not a strategy failure. */
  unstrategizedWithoutCandles: number;
  /** Counts per attributed strategy version (excludes the unstrategized bucket). */
  selectedByStrategy: Record<string, number>;
}

export function buildStrategyAttributionSummary(rows: readonly StrategyAttributionInputRow[]): StrategyAttributionSummary {
  const selectedByStrategy: Record<string, number> = {};
  let candidates = 0;
  let validCandleCandidates = 0;
  let strategizedCandidates = 0;
  let unstrategizedCandidates = 0;
  let unstrategizedWithValidCandles = 0;
  let unstrategizedWithoutCandles = 0;

  for (const row of rows) {
    candidates += 1;
    const hasValidCandles = String(row.candleStatus || '').toUpperCase() === 'VALID';
    if (hasValidCandles) validCandleCandidates += 1;

    if (isUnstrategizedStrategyVersion(row.strategyVersion)) {
      unstrategizedCandidates += 1;
      if (hasValidCandles) unstrategizedWithValidCandles += 1;
      else unstrategizedWithoutCandles += 1;
    } else {
      strategizedCandidates += 1;
      const v = String(row.strategyVersion);
      selectedByStrategy[v] = (selectedByStrategy[v] || 0) + 1;
    }
  }

  return {
    candidates,
    validCandleCandidates,
    strategizedCandidates,
    unstrategizedCandidates,
    unstrategizedWithValidCandles,
    unstrategizedWithoutCandles,
    selectedByStrategy
  };
}

/** Dominant reason most candidates are unstrategized (read-only label). */
export function classifyAttributionGap(summary: StrategyAttributionSummary): 'DATA_GAP' | 'STRICT_RULES' | 'MIXED' | 'NONE' {
  if (summary.unstrategizedCandidates === 0) return 'NONE';
  if (summary.unstrategizedWithValidCandles === 0 && summary.unstrategizedWithoutCandles > 0) return 'DATA_GAP';
  if (summary.unstrategizedWithoutCandles === 0 && summary.unstrategizedWithValidCandles > 0) return 'STRICT_RULES';
  return 'MIXED';
}

let latest: StrategyAttributionSummary | null = null;

export function publishStrategyAttributionSummary(summary: StrategyAttributionSummary): void {
  latest = summary;
}

export function getStrategyAttributionSummary(): StrategyAttributionSummary | null {
  return latest;
}

export { UNSTRATEGIZED_STRATEGY_VERSION };
