// src/types/regimeTypes.ts
// MarineDrive US/Alpaca — canonical market-regime taxonomy.
// Ported from GoldenGate's honest-regime work (GG-LEARN-REGIME-01); US-only.
// These are PURE type definitions; no trading/risk/learning logic lives here.

export type MarketRegime6Way =
  | 'TRENDING_UP'
  | 'TRENDING_DOWN'
  | 'RANGE_BOUND'
  | 'HIGH_VOLATILITY'
  | 'LOW_VOLATILITY'
  | 'UNCERTAIN';

export type MarketRegimeLabel = {
  [K in MarketRegime6Way]: string;
};

export type DirectionalRegime = 'TREND_UP' | 'TREND_DOWN' | 'RANGE' | 'UNCERTAIN';
export type VolatilityRegime = 'LOW' | 'NORMAL' | 'HIGH' | 'COMPRESSION' | 'UNKNOWN';
export type RegimeConfidence = 'LOW' | 'MEDIUM' | 'HIGH';
export type DataFreshness = 'LIVE' | 'STALE' | 'OLD';

/**
 * Honest, decision-time regime snapshot. Produced from genuinely measured
 * indicators; missing/insufficient inputs fail closed to UNCERTAIN/UNKNOWN.
 */
export interface MarketRegimeSnapshot {
  directionalRegime: DirectionalRegime;
  volatilityRegime: VolatilityRegime;
  confidence: RegimeConfidence;
  capturedAtMs: number;
  reason: string;
  dataFreshness: DataFreshness;
  kaufmanER: number | null;
  adx: number;
  atrPct: number;
  rsiSlope: number | null;
  vwapSlopeBpsPerBar: number;
  trapDetected: boolean;
}
