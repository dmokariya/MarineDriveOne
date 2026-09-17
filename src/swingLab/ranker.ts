// src/swingLab/ranker.ts
// SWING LAB — pure swing-specific scoring & ranking. Research only.
// This is NOT the trading signal ranking: it scores 5–10 day swing potential.

import { SWING_LIMITS, SWING_SCORE_WEIGHTS } from './config.js';
import { evaluateSwingEligibility } from './scanner.js';
import type { SwingCandidate, SwingDirection, SwingFeatures } from './types.js';

const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));

/** Triangular 0..1 score peaking at `ideal`, decaying to 0 at `low`/`high`. */
function triangular(value: number, low: number, ideal: number, high: number): number {
  if (value <= low || value >= high) return 0;
  return value <= ideal ? (value - low) / (ideal - low) : (high - value) / (high - ideal);
}

export function universeMedianReturn20d(list: readonly SwingFeatures[]): number | null {
  const values = list.map((f) => f.return20dPct).filter((v): v is number => v !== null).sort((a, b) => a - b);
  if (values.length === 0) return null;
  const mid = Math.floor(values.length / 2);
  return values.length % 2 === 0 ? (values[mid - 1] + values[mid]) / 2 : values[mid];
}

function chooseDirection(f: SwingFeatures): { direction: SwingDirection; trendAligned: boolean } {
  const above20 = f.sma20 !== null && f.lastClose > f.sma20;
  const above50 = f.sma50 !== null && f.lastClose > f.sma50;
  const below20 = f.sma20 !== null && f.lastClose < f.sma20;
  const below50 = f.sma50 !== null && f.lastClose < f.sma50;
  if (above20 && above50) return { direction: 'LONG', trendAligned: true };
  if (below20 && below50) return { direction: 'SHORT', trendAligned: true };
  return { direction: (f.return20dPct ?? 0) >= 0 ? 'LONG' : 'SHORT', trendAligned: false };
}

/**
 * Score one symbol for SWING potential. Explainable, deterministic, no ML.
 * Returns null only when the symbol is ineligible.
 */
export function scoreSwingCandidate(f: SwingFeatures, universeMedianRet20: number | null): SwingCandidate | null {
  const eligibility = evaluateSwingEligibility(f);
  if (!eligibility.eligible) return null;

  const { direction, trendAligned } = chooseDirection(f);
  const long = direction === 'LONG';
  const reasons: string[] = [];

  // Trend (0..1)
  let trendHits = 0;
  if (f.sma20 !== null && (long ? f.lastClose > f.sma20 : f.lastClose < f.sma20)) trendHits++;
  if (f.sma50 !== null && (long ? f.lastClose > f.sma50 : f.lastClose < f.sma50)) trendHits++;
  if (f.sma20 !== null && f.sma50 !== null && (long ? f.sma20 > f.sma50 : f.sma20 < f.sma50)) trendHits++;
  if (f.ema20 !== null && (long ? f.lastClose > f.ema20 : f.lastClose < f.ema20)) trendHits++;
  const trendScore = clamp01(trendHits / 4);
  if (trendScore >= 0.75) reasons.push(`Aligned ${long ? 'up' : 'down'} trend across SMA20/SMA50/EMA20`);

  // Momentum (0..1): 20-day move, direction-aware.
  const ret20 = f.return20dPct ?? 0;
  const directionalRet20 = long ? ret20 : -ret20;
  const momentumScore = clamp01((directionalRet20 + 5) / 20);
  if (directionalRet20 >= 5) reasons.push(`20-day momentum ${directionalRet20.toFixed(1)}%`);

  // Relative strength vs the universe (0..1)
  let relativeStrengthScore = 0.5;
  if (universeMedianRet20 !== null && f.return20dPct !== null) {
    const rs = long ? f.return20dPct - universeMedianRet20 : universeMedianRet20 - f.return20dPct;
    relativeStrengthScore = clamp01(0.5 + rs / 20);
    if (rs >= 3) reasons.push(`Outperforming universe median by ${rs.toFixed(1)}%`);
  }

  // Volume expansion (0..1): healthy expansion, not a blow-off.
  const volumeScore = f.volumeRatio === null ? 0.3 : triangular(f.volumeRatio, 0.6, 1.3, 3.0);
  if (f.volumeRatio !== null && f.volumeRatio >= 1.2 && f.volumeRatio <= 2.2) {
    reasons.push(`Volume ${f.volumeRatio.toFixed(2)}× 20-day average`);
  }

  // Volatility sweet spot (0..1)
  const atr = f.atrPct14 ?? 0;
  const volatilityScore = triangular(atr, 0.8, 2.6, 8.0);
  if (atr >= 1.5 && atr <= 4.0) reasons.push(`ATR ${atr.toFixed(1)}% supports a swing range`);

  const raw =
    trendScore * SWING_SCORE_WEIGHTS.trend +
    momentumScore * SWING_SCORE_WEIGHTS.momentum +
    relativeStrengthScore * SWING_SCORE_WEIGHTS.relativeStrength +
    volumeScore * SWING_SCORE_WEIGHTS.volume +
    volatilityScore * SWING_SCORE_WEIGHTS.volatility;

  // A mixed trend is less reliable for a swing — cap it.
  const score = +(Math.min(raw, trendAligned ? 1 : 0.6) * 100).toFixed(2);

  const signalsAligned = trendHits + (directionalRet20 >= 5 ? 1 : 0) + (volumeScore >= 0.5 ? 1 : 0) + (volatilityScore >= 0.5 ? 1 : 0);
  const confidence = +clamp01((score / 100) * 0.7 + (signalsAligned / 6) * 0.3).toFixed(3);

  if (!trendAligned) reasons.push('Mixed trend — lower conviction');
  if (f.rsi14 !== null && ((long && f.rsi14 >= 70) || (!long && f.rsi14 <= 30))) {
    reasons.push(`RSI ${f.rsi14.toFixed(0)} extended`);
  }

  return { features: f, eligibility, direction, score, confidence, reasons };
}

/** Score + rank the whole universe (eligible only), strongest first. */
export function rankSwingCandidates(featuresList: readonly SwingFeatures[]): SwingCandidate[] {
  const median = universeMedianReturn20d(featuresList);
  return featuresList
    .map((f) => scoreSwingCandidate(f, median))
    .filter((c): c is SwingCandidate => c !== null)
    .sort((a, b) => b.score - a.score || b.confidence - a.confidence || a.features.symbol.localeCompare(b.features.symbol));
}

/**
 * Select the strongest opportunities. NEVER forces a selection: if nothing clears
 * the minimum score, the result is empty.
 */
export function selectDailySwingPredictions(
  ranked: readonly SwingCandidate[],
  limits: { maxSelections?: number; minScore?: number } = {}
): SwingCandidate[] {
  const maxSelections = limits.maxSelections ?? SWING_LIMITS.maxSelectionsPerDay;
  const minScore = limits.minScore ?? SWING_LIMITS.minScore;
  return ranked.filter((c) => c.score >= minScore).slice(0, maxSelections);
}
