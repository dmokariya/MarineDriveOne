// src/utils/marketRegimeClassifier.ts
// MarineDrive US/Alpaca — lightweight, explainable 6-way market-regime classifier.
// Ported from GoldenGate's honest-regime work (GG-LEARN-REGIME-01).
//
// Maps regime primitives (DirectionalRegime + VolatilityRegime) to the canonical
// 6-regime taxonomy:
//
//   TRENDING_UP, TRENDING_DOWN, RANGE_BOUND,
//   HIGH_VOLATILITY, LOW_VOLATILITY, UNCERTAIN
//
// This is a PURE, side-effect-free classification layer. It never alters
// trading, risk, or learning eligibility — it only provides a richer,
// more explainable regime label for evidence recording and analysis.
// It is a leaf module (imports only types + the hysteresis container) so it is
// circular-import-safe.

import type {
  DirectionalRegime,
  VolatilityRegime,
  MarketRegimeSnapshot,
  MarketRegime6Way,
  RegimeConfidence,
  DataFreshness
} from '../types/regimeTypes.js';
import { getHysteresisState } from './regimeHysteresis.js';

export type { MarketRegime6Way } from '../types/regimeTypes.js';

export const MARKET_REGIME_6WAY_LABELS: Record<MarketRegime6Way, string> = {
  TRENDING_UP: 'Trending Up',
  TRENDING_DOWN: 'Trending Down',
  RANGE_BOUND: 'Range Bound',
  HIGH_VOLATILITY: 'High Volatility',
  LOW_VOLATILITY: 'Low Volatility',
  UNCERTAIN: 'Uncertain'
};

export interface RegimeClassificationResult {
  regime6Way: MarketRegime6Way;
  directionalRegime: DirectionalRegime;
  volatilityRegime: VolatilityRegime;
  confidence: RegimeConfidence;
  reason: string;
  kaufmanER: number | null;
  adx: number;
  atrPct: number;
  dataFreshness: DataFreshness;
}

/**
 * Map the existing DirectionalRegime + VolatilityRegime combination to the
 * canonical 6-way market regime taxonomy.
 *
 * Rules (explainable):
 * 1. HIGH_VOLATILITY overrides direction — when volatility is HIGH, the
 *    market is by definition in a high-vol regime regardless of trend.
 * 2. LOW_VOLATILITY is its own regime — when volatility is LOW, the market
 *    is in a low-vol regime regardless of direction.
 * 3. TREND_UP + non-extreme volatility -> TRENDING_UP
 * 4. TREND_DOWN + non-extreme volatility -> TRENDING_DOWN
 * 5. RANGE -> RANGE_BOUND
 * 6. UNCERTAIN or insufficient data -> UNCERTAIN
 */
export function classifyMarketRegime6Way(
  directionalRegime: DirectionalRegime,
  volatilityRegime: VolatilityRegime,
  snapshot?: MarketRegimeSnapshot
): RegimeClassificationResult {
  const confidence = snapshot?.confidence ?? 'MEDIUM';
  const kaufmanER = snapshot?.kaufmanER ?? null;
  const adx = snapshot?.adx ?? 0;
  const atrPct = snapshot?.atrPct ?? 0;
  const dataFreshness = snapshot?.dataFreshness ?? 'LIVE';

  let regime6Way: MarketRegime6Way;
  let reason: string;

  if (volatilityRegime === 'HIGH') {
    regime6Way = 'HIGH_VOLATILITY';
    reason = `High volatility detected (ATR ${atrPct.toFixed(1)}%); overrides directional classification`;
  } else if (volatilityRegime === 'LOW' || volatilityRegime === 'COMPRESSION') {
    regime6Way = 'LOW_VOLATILITY';
    reason = 'Low volatility detected; market in compression or quiet phase';
  } else if (directionalRegime === 'TREND_UP') {
    regime6Way = 'TRENDING_UP';
    reason = `Directional trend UP confirmed (ER=${kaufmanER?.toFixed(2) ?? 'N/A'}, ADX=${adx.toFixed(1)})`;
  } else if (directionalRegime === 'TREND_DOWN') {
    regime6Way = 'TRENDING_DOWN';
    reason = `Directional trend DOWN confirmed (ER=${kaufmanER?.toFixed(2) ?? 'N/A'}, ADX=${adx.toFixed(1)})`;
  } else if (directionalRegime === 'RANGE') {
    regime6Way = 'RANGE_BOUND';
    reason = `Range-bound market detected (ER=${kaufmanER?.toFixed(2) ?? 'N/A'}, ADX=${adx.toFixed(1)})`;
  } else {
    regime6Way = 'UNCERTAIN';
    reason = `Insufficient data or UNCERTAIN directional regime (confidence=${confidence})`;
  }

  return {
    regime6Way,
    directionalRegime,
    volatilityRegime,
    confidence,
    reason,
    kaufmanER,
    adx,
    atrPct,
    dataFreshness
  };
}

/**
 * Classify using a MarketRegimeSnapshot.
 */
export function classifySnapshotRegime(snapshot: MarketRegimeSnapshot): RegimeClassificationResult {
  return classifyMarketRegime6Way(snapshot.directionalRegime, snapshot.volatilityRegime, snapshot);
}

/**
 * Normalize the legacy 4-way marketRegime string to DirectionalRegime.
 */
export function directionalRegimeFromLegacy(marketRegime?: string): DirectionalRegime {
  if (!marketRegime) return 'UNCERTAIN';
  const reg = marketRegime.toUpperCase();
  if (reg === 'BULLISH_TREND' || reg === 'TRENDING_UP') return 'TREND_UP';
  if (reg === 'BEARISH_TREND' || reg === 'TRENDING_DOWN') return 'TREND_DOWN';
  if (reg === 'CHOPPY_SIDEWAYS' || reg === 'RANGE_BOUND') return 'RANGE';
  return 'UNCERTAIN';
}

/**
 * Normalize a volatilityRegime string to VolatilityRegime.
 */
export function volatilityRegimeFromLegacy(volatilityRegime?: string): VolatilityRegime {
  if (!volatilityRegime) return 'UNKNOWN';
  const reg = volatilityRegime.toUpperCase();
  if (reg === 'EXPANDING' || reg === 'HIGH') return 'HIGH';
  if (reg === 'NORMAL') return 'NORMAL';
  if (reg === 'SQUEEZE_COMPRESSION' || reg === 'COMPRESSION' || reg === 'LOW') return 'LOW';
  return 'UNKNOWN';
}

/**
 * Classify directly from a legacy marketRegime + volatilityRegime pair.
 * Never throws; missing/unknown inputs fail closed to UNCERTAIN.
 */
export function classifyLegacyRegime(
  marketRegime?: string,
  volatilityRegime?: string
): RegimeClassificationResult {
  return classifyMarketRegime6Way(
    directionalRegimeFromLegacy(marketRegime),
    volatilityRegimeFromLegacy(volatilityRegime)
  );
}

/**
 * Derive a 6-way regime from a signal's market/volatility strings, preferring
 * the per-symbol hysteresis-confirmed regimes when available.
 */
export function classifySignalRegime(
  signalMarketRegime?: string,
  signalVolatilityRegime?: string,
  symbol?: string
): RegimeClassificationResult {
  const state = symbol ? getHysteresisState(symbol) : null;
  const directional = state?.lastConfirmedDirectionalRegime ?? directionalRegimeFromLegacy(signalMarketRegime);
  const volatility = state?.lastConfirmedVolatilityRegime ?? volatilityRegimeFromLegacy(signalVolatilityRegime);
  return classifyMarketRegime6Way(directional, volatility);
}

/** Expose the per-symbol hysteresis state (test/integration helper). */
export function getRegimeHysteresisState(symbol: string) {
  return getHysteresisState(symbol);
}

export function isTrendingRegime(regime: MarketRegime6Way): boolean {
  return regime === 'TRENDING_UP' || regime === 'TRENDING_DOWN';
}

export function isRangeRegime(regime: MarketRegime6Way): boolean {
  return regime === 'RANGE_BOUND';
}

export function isHighVolatilityRegime(regime: MarketRegime6Way): boolean {
  return regime === 'HIGH_VOLATILITY';
}

export function isLowVolatilityRegime(regime: MarketRegime6Way): boolean {
  return regime === 'LOW_VOLATILITY';
}

export function isUncertainRegime(regime: MarketRegime6Way): boolean {
  return regime === 'UNCERTAIN';
}

/** A regime is learnable only when it is not UNCERTAIN. */
export function isLearnableRegime(regime: MarketRegime6Way): boolean {
  return regime !== 'UNCERTAIN';
}

/**
 * Determine if a trade setup is trend-aligned.
 * - BUY in TRENDING_UP, SELL in TRENDING_DOWN -> aligned.
 * - Mean-reversion setups in RANGE_BOUND -> aligned.
 * Everything else -> not aligned (treated as counter-trend/neutral).
 */
export function isTrendAligned(
  direction: 'BUY' | 'SELL',
  regime6Way: MarketRegime6Way,
  isMeanReversionSetup: boolean = false
): boolean {
  if (regime6Way === 'TRENDING_UP' && direction === 'BUY') return true;
  if (regime6Way === 'TRENDING_DOWN' && direction === 'SELL') return true;
  if (regime6Way === 'RANGE_BOUND' && isMeanReversionSetup) return true;
  return false;
}

/**
 * Determine if a trade is counter-trend.
 * - Mean-reversion setups in a trending regime are counter-trend.
 * - BUY in TRENDING_DOWN / SELL in TRENDING_UP (non-mean-reversion) are counter-trend.
 */
export function isCounterTrend(
  direction: 'BUY' | 'SELL',
  regime6Way: MarketRegime6Way,
  isMeanReversionSetup: boolean = false
): boolean {
  if (isTrendingRegime(regime6Way) && isMeanReversionSetup) return true;
  if (regime6Way === 'TRENDING_UP' && direction === 'SELL' && !isMeanReversionSetup) return true;
  if (regime6Way === 'TRENDING_DOWN' && direction === 'BUY' && !isMeanReversionSetup) return true;
  return false;
}

/**
 * Resolve trend alignment label for reporting.
 */
export function trendAlignmentLabel(
  direction: 'BUY' | 'SELL',
  regime6Way: MarketRegime6Way,
  isMeanReversionSetup: boolean = false
): 'ALIGNED' | 'COUNTER_TREND' | 'NEUTRAL' {
  if (isTrendAligned(direction, regime6Way, isMeanReversionSetup)) return 'ALIGNED';
  if (isCounterTrend(direction, regime6Way, isMeanReversionSetup)) return 'COUNTER_TREND';
  return 'NEUTRAL';
}
