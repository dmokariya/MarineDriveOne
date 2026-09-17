// src/utils/regimeSnapshot.ts
// MarineDrive US/Alpaca — honest market-regime snapshot producer.
// Ported from GoldenGate's honest-regime work (GGMD-002): separates regime
// *detection* from strategy *routing*. Produces a data-honest
// MarketRegimeSnapshot with explicit UNCERTAIN/UNKNOWN fail-closed states and
// per-symbol hysteresis (GGMD-003).
//
// PURE and side-effect-free apart from the per-symbol hysteresis container.
// Never alters trading, risk, or learning eligibility.

import {
  CandleData,
  AdxProfile,
  AtrVolatilityProfile,
  VwapProfile,
  TrendPersistenceProfile,
  TrapDetectionProfile
} from '../types';
import type {
  DirectionalRegime,
  VolatilityRegime,
  RegimeConfidence,
  MarketRegimeSnapshot
} from '../types/regimeTypes';
import { getHysteresisState, MIN_CONFIRMATIONS } from './regimeHysteresis';

/** Determine intended direction from VWAP slope (in bps per bar). */
function intendedDirectionFromVwap(spotPrice: number, vwap: VwapProfile): 'UP' | 'DOWN' | 'NEUTRAL' {
  void spotPrice;
  if (vwap.slopeBpsPerBar > 0.0001) return 'UP';
  if (vwap.slopeBpsPerBar < -0.0001) return 'DOWN';
  return 'NEUTRAL';
}

/**
 * Build an honest MarketRegimeSnapshot from genuinely measured inputs.
 * Missing/insufficient data fails closed to UNCERTAIN/UNKNOWN and LOW confidence.
 */
export function buildRegimeSnapshot(
  candles: CandleData[],
  spotPrice: number,
  adx: AdxProfile,
  atr: AtrVolatilityProfile,
  vwap: VwapProfile,
  persistence: TrendPersistenceProfile,
  trap: TrapDetectionProfile,
  symbol: string
): MarketRegimeSnapshot {
  const nowMs = Date.now();
  const lastCandleTs = candles.length > 0 ? candles[candles.length - 1].timestamp : nowMs;
  const candleAgeMs = nowMs - lastCandleTs;
  const dataFreshness = candleAgeMs < 300000 ? 'LIVE' : candleAgeMs < 900000 ? 'STALE' : 'OLD';

  const insufficient = persistence.persistenceRegime === 'INSUFFICIENT_DATA';
  const kaufmanER = insufficient ? null : persistence.kaufmanEfficiencyRatio;
  // NOTE: MarineDrive's TrendPersistenceProfile stores the RSI slope in the
  // historically-mislabeled `adxSlope` field; read it as the RSI slope here.
  const rsiSlope = insufficient ? null : persistence.adxSlope;

  const hasSufficientCandles = candles.length >= 20;
  const hasValidIndicators = adx.adx > 0 && atr.atr14 > 0 && !insufficient;

  if (!hasSufficientCandles || !hasValidIndicators) {
    return {
      directionalRegime: 'UNCERTAIN',
      volatilityRegime: 'UNKNOWN',
      confidence: 'LOW',
      capturedAtMs: nowMs,
      reason: !hasSufficientCandles ? 'INSUFFICIENT_CANDLES' : 'INVALID_INDICATORS',
      dataFreshness,
      kaufmanER,
      adx: adx.adx,
      atrPct: atr.atrPct,
      rsiSlope,
      vwapSlopeBpsPerBar: vwap.slopeBpsPerBar,
      trapDetected: trap.trapDetected
    };
  }

  // --- DIRECTIONAL REGIME ---
  let directionalRegime: DirectionalRegime = 'UNCERTAIN';
  let directionalReason = '';

  if (trap.trapDetected) {
    directionalRegime = trap.trapType === 'BULL_TRAP_EXPANSION' ? 'TREND_DOWN' : 'TREND_UP';
    directionalReason = trap.explanation;
  } else if (adx.adx >= 25 && kaufmanER !== null && kaufmanER >= 0.45) {
    const vwapAligned = intendedDirectionFromVwap(spotPrice, vwap);
    const slope = rsiSlope ?? 0;
    if (vwapAligned === 'UP' && slope > 0) {
      directionalRegime = 'TREND_UP';
      directionalReason = `ADX ${adx.adx} ≥ 25, ER ${kaufmanER.toFixed(2)}, RSI slope ${slope.toFixed(1)}, VWAP aligned up`;
    } else if (vwapAligned === 'DOWN' && slope < 0) {
      directionalRegime = 'TREND_DOWN';
      directionalReason = `ADX ${adx.adx} ≥ 25, ER ${kaufmanER.toFixed(2)}, RSI slope ${slope.toFixed(1)}, VWAP aligned down`;
    } else {
      directionalRegime = 'UNCERTAIN';
      directionalReason = `ADX ${adx.adx} ≥ 25 but VWAP/RSI not aligned (VWAP: ${vwapAligned}, RSI slope: ${slope.toFixed(1)})`;
    }
  } else if (adx.adx < 20 || (kaufmanER !== null && kaufmanER < 0.35)) {
    directionalRegime = 'RANGE';
    directionalReason = `ADX ${adx.adx} < 20 or ER ${kaufmanER?.toFixed(2) ?? 'N/A'} < 0.35 — range-bound`;
  } else {
    directionalRegime = 'UNCERTAIN';
    directionalReason = `Borderline: ADX ${adx.adx}, ER ${kaufmanER?.toFixed(2) ?? 'N/A'}, VWAP slope ${vwap.slopeBpsPerBar}`;
  }

  // --- VOLATILITY REGIME ---
  let volatilityRegime: VolatilityRegime = 'UNKNOWN';
  let volatilityReason = '';

  if (atr.isSqueezeAlert || atr.volatilityRegime === 'SQUEEZE_COMPRESSION') {
    volatilityRegime = 'COMPRESSION';
    volatilityReason = 'Bollinger Bands inside Keltner Channels (squeeze)';
  } else if (atr.atrPct > 1.4) {
    volatilityRegime = 'HIGH';
    volatilityReason = `ATR ${atr.atrPct.toFixed(2)}% of spot > 1.4%`;
  } else if (atr.atrPct < 0.6) {
    volatilityRegime = 'LOW';
    volatilityReason = `ATR ${atr.atrPct.toFixed(2)}% of spot < 0.6%`;
  } else {
    volatilityRegime = 'NORMAL';
    volatilityReason = `ATR ${atr.atrPct.toFixed(2)}% of spot within normal range`;
  }

  // --- CONFIDENCE (LOW/MEDIUM/HIGH) via agreeing-factor ratio ---
  let agreeingFactors = 0;
  let totalFactors = 0;

  totalFactors++;
  if (adx.adx >= 25 || adx.adx < 20) agreeingFactors++;

  if (kaufmanER !== null) {
    totalFactors++;
    if (kaufmanER >= 0.5 || kaufmanER < 0.3) agreeingFactors++;
  }

  totalFactors++;
  const vwapAlign = intendedDirectionFromVwap(spotPrice, vwap);
  if (vwapAlign !== 'NEUTRAL') agreeingFactors++;

  if (rsiSlope !== null) {
    totalFactors++;
    if (directionalRegime === 'TREND_UP' && rsiSlope > 2) agreeingFactors++;
    else if (directionalRegime === 'TREND_DOWN' && rsiSlope < -2) agreeingFactors++;
    else if (directionalRegime === 'RANGE' && Math.abs(rsiSlope) < 2) agreeingFactors++;
  }

  totalFactors++;
  if (dataFreshness === 'LIVE') agreeingFactors++;

  const agreementRatio = totalFactors > 0 ? agreeingFactors / totalFactors : 0;
  let confidence: RegimeConfidence = 'LOW';
  if (agreementRatio >= 0.8) confidence = 'HIGH';
  else if (agreementRatio >= 0.5) confidence = 'MEDIUM';

  // --- HYSTERESIS: require repeated per-symbol confirmation before switching ---
  const h = getHysteresisState(symbol);

  if (h.directionalCandidate === null) {
    h.directionalCandidate = directionalRegime;
    h.directionalConfirmationCount = 1;
  } else if (h.directionalCandidate === directionalRegime) {
    h.directionalConfirmationCount++;
  } else {
    h.directionalCandidate = directionalRegime;
    h.directionalConfirmationCount = 1;
  }

  if (h.directionalConfirmationCount >= MIN_CONFIRMATIONS) {
    h.lastConfirmedDirectionalRegime = directionalRegime;
    h.directionalConfirmationCount = 0;
    h.directionalCandidate = null;
  } else if (h.lastConfirmedDirectionalRegime !== null) {
    directionalRegime = h.lastConfirmedDirectionalRegime;
    directionalReason += ` (hysteresis: ${h.directionalConfirmationCount}/${MIN_CONFIRMATIONS})`;
  }

  if (h.volatilityCandidate === null) {
    h.volatilityCandidate = volatilityRegime;
    h.volatilityConfirmationCount = 1;
  } else if (h.volatilityCandidate === volatilityRegime) {
    h.volatilityConfirmationCount++;
  } else {
    h.volatilityCandidate = volatilityRegime;
    h.volatilityConfirmationCount = 1;
  }

  if (h.volatilityConfirmationCount >= MIN_CONFIRMATIONS) {
    h.lastConfirmedVolatilityRegime = volatilityRegime;
    h.volatilityConfirmationCount = 0;
    h.volatilityCandidate = null;
  } else if (h.lastConfirmedVolatilityRegime !== null) {
    volatilityRegime = h.lastConfirmedVolatilityRegime;
    volatilityReason += ` (hysteresis: ${h.volatilityConfirmationCount}/${MIN_CONFIRMATIONS})`;
  }

  return {
    directionalRegime,
    volatilityRegime,
    confidence,
    capturedAtMs: nowMs,
    reason: `${directionalReason} | ${volatilityReason}`,
    dataFreshness,
    kaufmanER,
    adx: adx.adx,
    atrPct: atr.atrPct,
    rsiSlope,
    vwapSlopeBpsPerBar: vwap.slopeBpsPerBar,
    trapDetected: trap.trapDetected
  };
}
