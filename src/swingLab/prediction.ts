// src/swingLab/prediction.ts
// SWING LAB — freeze a ranked candidate into an immutable prediction. Research only.

import { SWING_HORIZONS, SWING_INVALIDATION_ATR_MULT, SWING_TARGET_ATR_MULT, SWING_MODEL_VERSION } from './config.js';
import { classifyMoveStage } from './moveStage.js';
import type { SwingCandidate, SwingDiscoverySource, SwingPrediction } from './types.js';

export function buildSwingPredictionId(sessionDate: string, symbol: string): string {
  return `SWING_${sessionDate}_${String(symbol).toUpperCase()}`;
}

export interface FreezeSwingPredictionInput {
  candidate: SwingCandidate;
  sessionDate: string;
  timestampMs: number;
  referencePrice: number;
  referencePriceSource: string;
  rank: number;
  regime: string;
  volatilityRegime: string | null;
  universeMedianReturn20dPct: number | null;
  candidatesConsidered: number;
  modelVersion?: string;
  /** Discovery provenance carried from the cheap pre-filter (optional). */
  discovery?: {
    sources: SwingDiscoverySource[];
    discoveryScore: number | null;
  };
}

/**
 * Build the frozen prediction. The caller persists it EXACTLY ONCE — a prediction
 * for a (sessionDate, symbol) pair is immutable and is never rewritten.
 */
export function freezeSwingPrediction(input: FreezeSwingPredictionInput): SwingPrediction {
  const { candidate, sessionDate, timestampMs, referencePrice, referencePriceSource, rank } = input;
  const f = candidate.features;
  const long = candidate.direction === 'LONG';
  const atrPct = f.atrPct14;
  const expectedMovePct = atrPct !== null ? +(atrPct * SWING_TARGET_ATR_MULT).toFixed(3) : null;
  const targetPrice = expectedMovePct !== null
    ? +(referencePrice * (1 + (long ? expectedMovePct : -expectedMovePct) / 100)).toFixed(2)
    : null;
  const invalidationPrice = atrPct !== null
    ? +(referencePrice * (1 + (long ? -1 : 1) * (atrPct * SWING_INVALIDATION_ATR_MULT) / 100)).toFixed(2)
    : null;

  return {
    id: buildSwingPredictionId(sessionDate, f.symbol),
    modelVersion: input.modelVersion ?? SWING_MODEL_VERSION,
    sessionDate,
    symbol: f.symbol,
    name: f.name,
    sector: f.sector,
    selectionTimestampMs: timestampMs,
    referencePrice: +referencePrice.toFixed(4),
    referencePriceSource,
    direction: candidate.direction,
    rank,
    swingScore: candidate.score,
    confidence: candidate.confidence,
    selectionReasons: [...candidate.reasons],
    marketContext: {
      regime: input.regime,
      volatilityRegime: input.volatilityRegime,
      universeMedianReturn20dPct: input.universeMedianReturn20dPct,
      candidatesConsidered: input.candidatesConsidered
    },
    horizons: [...SWING_HORIZONS],
    moveStage: classifyMoveStage(f).stage,
    expectedMovePct,
    targetPrice,
    invalidationPrice,
    discovery: input.discovery,
    inputs: {
      lastClose: f.lastClose,
      sma20: f.sma20,
      sma50: f.sma50,
      ema20: f.ema20,
      rsi14: f.rsi14,
      atrPct14: f.atrPct14,
      return5dPct: f.return5dPct,
      return20dPct: f.return20dPct,
      distanceFrom20dHighPct: f.distanceFrom20dHighPct,
      volumeRatio: f.volumeRatio,
      avgTradedValue20d: f.avgTradedValue20d,
      candlesUsed: f.candlesUsed
    }
  };
}
