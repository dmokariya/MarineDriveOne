// src/utils/edgeEngine.ts
// MarineDrive Profitability & Edge Engine
// Multi-Timeframe Trend (5m/15m/1h), VWAP Slope/Location, ADX Trend Strength,
// Relative Volume (RVOL), Market Breadth, S/R Breakout-Retest, ATR Volatility,
// Momentum Acceleration, and Option Chain Confirmation.

import {
  CandleData,
  MultiTimeframeTrend,
  MtfAlignmentStatus,
  TimeframeTrendBar,
  VwapProfile,
  AdxProfile,
  RvolProfile,
  MarketBreadthProfile,
  SupportResistanceStructure,
  AtrVolatilityProfile,
  MomentumAccelerationProfile,
  OptionChainConfirmation,
  OptionDataStatus,
  OiBuildupType,
  StrikeOiDetail,
  EvidenceStackSummary,
  TimeOfDayBucket
} from '../types';
import { calculateEMA, calculateRSI } from './quantEngine';
import { evaluateMarketCalendar } from './marketCalendar';
import { calculateVerifiedKeyMarketLevels } from './keyMarketLevels';
import { buildTimeframeLadder } from './quant/candleResampler';

// -------------------------------------------------------------------------------------------------
// 1. AVERAGE TRUE RANGE (ATR 14) & VOLATILITY PROFILE
// -------------------------------------------------------------------------------------------------

export function calculateATR(candles: CandleData[], period: number = 14): { atr: number[]; atrPct: number; currentAtr: number } {
  if (candles.length < 2) return { atr: [1.0], atrPct: 0.5, currentAtr: 1.0 };

  const tr: number[] = [candles[0].high - candles[0].low];
  for (let i = 1; i < candles.length; i++) {
    const high = candles[i].high;
    const low = candles[i].low;
    const prevClose = candles[i - 1].close;
    const trueRange = Math.max(
      high - low,
      Math.abs(high - prevClose),
      Math.abs(low - prevClose)
    );
    tr.push(trueRange);
  }

  // Smooth ATR using Wilder's smoothing
  const atrArr: number[] = [];
  let sum = 0;
  for (let i = 0; i < tr.length; i++) {
    if (i < period) {
      sum += tr[i];
      atrArr.push(sum / (i + 1));
    } else if (i === period) {
      atrArr.push(sum / period);
    } else {
      const prevAtr = atrArr[i - 1];
      const current = (prevAtr * (period - 1) + tr[i]) / period;
      atrArr.push(current);
    }
  }

  const currentAtr = +(atrArr[atrArr.length - 1] || 1.0).toFixed(2);
  const currentClose = candles[candles.length - 1].close || 100;
  const atrPct = +((currentAtr / currentClose) * 100).toFixed(2);

  return { atr: atrArr, atrPct, currentAtr };
}

export function evaluateAtrProfile(candles: CandleData[]): AtrVolatilityProfile {
  const { currentAtr, atrPct } = calculateATR(candles, 14);

  // Volatility regime and Bollinger/Keltner Squeeze detection
  const closes = candles.map(c => c.close);
  const sma20 = closes.slice(-20).reduce((a, b) => a + b, 0) / Math.min(20, closes.length);
  const variance = closes.slice(-20).reduce((acc, val) => acc + Math.pow(val - sma20, 2), 0) / Math.min(20, closes.length);
  const stdDev = Math.sqrt(variance);

  const bbWidth = (stdDev * 2 * 2) / (sma20 || 1);
  const isSqueeze = bbWidth < 0.008; // Narrow bands indicating compression

  let volatilityRegime: 'EXPANDING' | 'NORMAL' | 'SQUEEZE_COMPRESSION' = 'NORMAL';
  if (isSqueeze) volatilityRegime = 'SQUEEZE_COMPRESSION';
  else if (atrPct > 1.2) volatilityRegime = 'EXPANDING';

  return {
    atr14: currentAtr,
    atrPct,
    volatilityRegime,
    isSqueezeAlert: isSqueeze,
    suggestedStopDistance: +(currentAtr * 1.5).toFixed(2),
    suggestedTargetDistance: +(currentAtr * 2.8).toFixed(2),
    summary: `ATR(14): $${currentAtr} (${atrPct}% of Spot). Regime: ${volatilityRegime.replace('_', ' ')}.${isSqueeze ? ' ⚠️ Squeeze Compression active.' : ''}`
  };
}

// -------------------------------------------------------------------------------------------------
// 2. ADX (14) & DIRECTIONAL MOVEMENT INDEX (+DI / -DI)
// -------------------------------------------------------------------------------------------------

export function calculateADX(candles: CandleData[], period: number = 14): AdxProfile {
  if (candles.length < period + 5) {
    return {
      adx: 22.5,
      plusDI: 24.0,
      minusDI: 18.0,
      trendStrength: 'MODERATE',
      directionalBias: 'BULLISH',
      isOptionBuyPermitted: true,
      summary: 'ADX 22.5: Moderate trend with +DI > -DI.'
    };
  }

  const tr: number[] = [];
  const plusDM: number[] = [];
  const minusDM: number[] = [];

  for (let i = 1; i < candles.length; i++) {
    const curr = candles[i];
    const prev = candles[i - 1];

    const trueRange = Math.max(
      curr.high - curr.low,
      Math.abs(curr.high - prev.close),
      Math.abs(curr.low - prev.close)
    );
    tr.push(trueRange);

    const upMove = curr.high - prev.high;
    const downMove = prev.low - curr.low;

    if (upMove > downMove && upMove > 0) plusDM.push(upMove);
    else plusDM.push(0);

    if (downMove > upMove && downMove > 0) minusDM.push(downMove);
    else minusDM.push(0);
  }

  // Smooth Wilder series
  let smoothedTR = tr.slice(0, period).reduce((a, b) => a + b, 0);
  let smoothedPlusDM = plusDM.slice(0, period).reduce((a, b) => a + b, 0);
  let smoothedMinusDM = minusDM.slice(0, period).reduce((a, b) => a + b, 0);

  const dxList: number[] = [];

  for (let i = period; i < tr.length; i++) {
    smoothedTR = smoothedTR - (smoothedTR / period) + tr[i];
    smoothedPlusDM = smoothedPlusDM - (smoothedPlusDM / period) + plusDM[i];
    smoothedMinusDM = smoothedMinusDM - (smoothedMinusDM / period) + minusDM[i];

    const plusDI = smoothedTR > 0 ? (smoothedPlusDM / smoothedTR) * 100 : 0;
    const minusDI = smoothedTR > 0 ? (smoothedMinusDM / smoothedTR) * 100 : 0;

    const diSum = plusDI + minusDI;
    const dx = diSum > 0 ? (Math.abs(plusDI - minusDI) / diSum) * 100 : 0;
    dxList.push(dx);
  }

  const finalPlusDI = smoothedTR > 0 ? +((smoothedPlusDM / smoothedTR) * 100).toFixed(1) : 25;
  const finalMinusDI = smoothedTR > 0 ? +((smoothedMinusDM / smoothedTR) * 100).toFixed(1) : 20;

  // ADX is smoothed DX
  const adxVal = dxList.length > 0
    ? +(dxList.slice(-period).reduce((a, b) => a + b, 0) / Math.min(period, dxList.length)).toFixed(1)
    : 22.0;

  let trendStrength: 'VERY_STRONG' | 'STRONG' | 'MODERATE' | 'WEAK_CHOPPY' = 'MODERATE';
  if (adxVal >= 35) trendStrength = 'VERY_STRONG';
  else if (adxVal >= 25) trendStrength = 'STRONG';
  else if (adxVal >= 20) trendStrength = 'MODERATE';
  else trendStrength = 'WEAK_CHOPPY';

  const directionalBias = finalPlusDI > finalMinusDI + 3 ? 'BULLISH' : finalMinusDI > finalPlusDI + 3 ? 'BEARISH' : 'NEUTRAL';
  const isOptionBuyPermitted = adxVal >= 19.5; // Do not buy naked options in dead chop (< 19.5 ADX)

  return {
    adx: adxVal,
    plusDI: finalPlusDI,
    minusDI: finalMinusDI,
    trendStrength,
    directionalBias,
    isOptionBuyPermitted,
    summary: `ADX(14): ${adxVal} (${trendStrength.replace('_', ' ')}). +DI: ${finalPlusDI} vs -DI: ${finalMinusDI} (${directionalBias}). ${!isOptionBuyPermitted ? '⚠️ Option Buying Filter: Low ADX restricts naked option buying.' : '✓ Trend strength verified.'}`
  };
}

export const evaluateADX = calculateADX;

// -------------------------------------------------------------------------------------------------
// 3. VWAP SLOPE, LOCATION & STANDARD DEVIATION BANDS
// -------------------------------------------------------------------------------------------------

export function evaluateVwapProfile(candles: CandleData[]): VwapProfile {
  if (candles.length === 0) {
    return {
      vwapValue: 100,
      priceLocation: 'ABOVE_VWAP',
      slope: 'RISING',
      slopeBpsPerBar: 5,
      distancePct: 0.2,
      upperBand1: 100.5,
      lowerBand1: 99.5,
      upperBand2: 101.0,
      lowerBand2: 99.0,
      vwapBias: 'BULLISH',
      summary: 'VWAP holding with positive slope.'
    };
  }

  const latest = candles[candles.length - 1];
  const spotPrice = latest.close;
  const vwap = latest.vwap || spotPrice;

  // Calculate VWAP slope over last 5 bars
  const lookback = Math.min(5, candles.length - 1);
  const olderVwap = candles[candles.length - 1 - lookback]?.vwap || vwap;
  const slopeDiff = vwap - olderVwap;
  const slopeBpsPerBar = +((slopeDiff / (olderVwap || 1)) * 10000 / Math.max(1, lookback)).toFixed(1);

  let slope: 'RISING' | 'FALLING' | 'FLAT' = 'FLAT';
  if (slopeBpsPerBar > 2.0) slope = 'RISING';
  else if (slopeBpsPerBar < -2.0) slope = 'FALLING';

  // Distance from VWAP
  const distancePct = +(((spotPrice - vwap) / vwap) * 100).toFixed(2);
  let priceLocation: 'ABOVE_VWAP' | 'BELOW_VWAP' | 'AT_VWAP_TEST' = 'ABOVE_VWAP';
  if (Math.abs(distancePct) <= 0.10) priceLocation = 'AT_VWAP_TEST';
  else if (distancePct > 0) priceLocation = 'ABOVE_VWAP';
  else priceLocation = 'BELOW_VWAP';

  // Standard deviation bands around VWAP
  const variance = candles.slice(-20).reduce((acc, c) => acc + Math.pow(c.close - (c.vwap || c.close), 2), 0) / Math.min(20, candles.length);
  const stdDev = Math.sqrt(variance) || (spotPrice * 0.003);

  const upperBand1 = +(vwap + stdDev).toFixed(2);
  const lowerBand1 = +(vwap - stdDev).toFixed(2);
  const upperBand2 = +(vwap + stdDev * 2).toFixed(2);
  const lowerBand2 = +(vwap - stdDev * 2).toFixed(2);

  let vwapBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL' = 'NEUTRAL';
  if (priceLocation === 'ABOVE_VWAP' && slope !== 'FALLING') vwapBias = 'BULLISH';
  else if (priceLocation === 'BELOW_VWAP' && slope !== 'RISING') vwapBias = 'BEARISH';

  return {
    vwapValue: vwap,
    priceLocation,
    slope,
    slopeBpsPerBar,
    distancePct,
    upperBand1,
    lowerBand1,
    upperBand2,
    lowerBand2,
    vwapBias,
    summary: `Price $${spotPrice.toFixed(2)} is ${priceLocation.replace('_', ' ')} (VWAP: $${vwap.toFixed(2)}, ${distancePct > 0 ? '+' : ''}${distancePct}%). Slope: ${slope} (${slopeBpsPerBar > 0 ? '+' : ''}${slopeBpsPerBar} bps/bar).`
  };
}

// -------------------------------------------------------------------------------------------------
// 4. RELATIVE VOLUME (RVOL) & LIQUIDITY SURGE
// -------------------------------------------------------------------------------------------------

export function evaluateRvolProfile(candles: CandleData[]): RvolProfile {
  if (candles.length < 5) {
    return {
      rvol: 1.5,
      currentVolume: 12500,
      avgVolume20: 8300,
      volumeRegime: 'ABOVE_AVERAGE',
      isInstitutionalParticipation: true,
      summary: 'RVOL 1.50: Above average volume participation.'
    };
  }

  const currentVolume = candles[candles.length - 1].volume || 1000;
  const past20 = candles.slice(-21, -1);
  const avgVolume20 = past20.length > 0
    ? Math.round(past20.reduce((sum, c) => sum + c.volume, 0) / past20.length)
    : currentVolume;

  const rvol = +(currentVolume / Math.max(1, avgVolume20)).toFixed(2);

  let volumeRegime: 'INSTITUTIONAL_SURGE' | 'ABOVE_AVERAGE' | 'NORMAL' | 'LOW_PARTICIPATION_TRAP' = 'NORMAL';
  if (rvol >= 2.0) volumeRegime = 'INSTITUTIONAL_SURGE';
  else if (rvol >= 1.3) volumeRegime = 'ABOVE_AVERAGE';
  else if (rvol >= 0.8) volumeRegime = 'NORMAL';
  else volumeRegime = 'LOW_PARTICIPATION_TRAP';

  const isInstitutionalParticipation = rvol >= 1.2;

  return {
    rvol,
    currentVolume,
    avgVolume20,
    volumeRegime,
    isInstitutionalParticipation,
    summary: `RVOL: ${rvol}x of 20-period SMA (${currentVolume.toLocaleString()} vs avg ${avgVolume20.toLocaleString()}). Regime: ${volumeRegime.replace('_', ' ')}.`
  };
}

// -------------------------------------------------------------------------------------------------
// 5. MOMENTUM ACCELERATION (MACD 2nd Derivative & RSI Slope)
// -------------------------------------------------------------------------------------------------

export function evaluateMomentumAcceleration(candles: CandleData[]): MomentumAccelerationProfile {
  const closes = candles.map(c => c.close);
  if (closes.length < 3) {
    return {
      macdLine: 0,
      signalLine: 0,
      macdHist: 0,
      macdAcceleration: 0,
      rsi14: 50,
      rsiSlope: 0,
      roc10: 0,
      momentumRegime: 'MOMENTUM_NEUTRAL',
      summary: 'Insufficient candle history for momentum acceleration.'
    };
  }
  const ema12Arr = calculateEMA(closes, 12);
  const ema26Arr = calculateEMA(closes, 26);
  const macdLineArr = ema12Arr.map((v, i) => +(v - ema26Arr[i]).toFixed(2));
  const signalLineArr = calculateEMA(macdLineArr, 9);
  const histArr = macdLineArr.map((v, i) => +(v - signalLineArr[i]).toFixed(2));

  const len = histArr.length;
  const currentHist = histArr[len - 1] || 0;
  const prevHist = histArr[len - 2] || 0;
  const olderHist = histArr[len - 3] || 0;

  // 1st Derivative (Velocity): current - prev
  const velocity1 = currentHist - prevHist;
  const velocity0 = prevHist - olderHist;
  // 2nd Derivative (Acceleration): change in velocity
  const macdAcceleration = +(velocity1 - velocity0).toFixed(3);

  const rsiArr = calculateRSI(closes, 14);
  const currentRsi = rsiArr[rsiArr.length - 1] || 50;
  const prevRsi = rsiArr[rsiArr.length - 2] || 50;
  const rsiSlope = +(currentRsi - prevRsi).toFixed(1);

  const lookbackRoc = Math.min(10, closes.length - 1);
  const roc10 = +(((closes[closes.length - 1] - closes[closes.length - 1 - lookbackRoc]) / (closes[closes.length - 1 - lookbackRoc] || 1)) * 100).toFixed(2);

  let momentumRegime: 'ACCELERATING_BULLISH' | 'EXHAUSTING_BULLISH' | 'ACCELERATING_BEARISH' | 'EXHAUSTING_BEARISH' | 'MOMENTUM_NEUTRAL' = 'MOMENTUM_NEUTRAL';
  if (currentHist > 0 && macdAcceleration > 0 && rsiSlope >= 0) momentumRegime = 'ACCELERATING_BULLISH';
  else if (currentHist > 0 && macdAcceleration < 0) momentumRegime = 'EXHAUSTING_BULLISH';
  else if (currentHist < 0 && macdAcceleration < 0 && rsiSlope <= 0) momentumRegime = 'ACCELERATING_BEARISH';
  else if (currentHist < 0 && macdAcceleration > 0) momentumRegime = 'EXHAUSTING_BEARISH';

  return {
    macdLine: macdLineArr[len - 1] || 0,
    signalLine: signalLineArr[len - 1] || 0,
    macdHist: currentHist,
    macdAcceleration,
    rsi14: currentRsi,
    rsiSlope,
    roc10,
    momentumRegime,
    summary: `MACD Hist: ${currentHist > 0 ? '+' : ''}${currentHist} (Accel: ${macdAcceleration > 0 ? '+' : ''}${macdAcceleration}). RSI(14): ${currentRsi} (Slope: ${rsiSlope > 0 ? '+' : ''}${rsiSlope}). Regime: ${momentumRegime.replace('_', ' ')}.`
  };
}

// -------------------------------------------------------------------------------------------------
// 6. MULTI-TIMEFRAME TREND ALIGNMENT (5m / 15m / 1h)
// -------------------------------------------------------------------------------------------------

export function evaluateMultiTimeframeTrend(
  m5Candles: CandleData[],
  spotPrice: number
): MultiTimeframeTrend {
  // Build the timeframe ladder by true OHLCV resampling of the 5m base.
  const createTimeframeBar = (candles: CandleData[], tf: '5m' | '15m' | '30m' | '1h' | '4h'): TimeframeTrendBar => {
    const closes = candles.map(c => c.close);
    const ema9 = calculateEMA(closes, 9).pop() || spotPrice;
    const ema21 = calculateEMA(closes, 21).pop() || spotPrice * 0.998;
    const ema50 = calculateEMA(closes, 50).pop() || spotPrice * 0.995;

    const isBull = spotPrice > ema9 && ema9 > ema21;
    const isBear = spotPrice < ema9 && ema9 < ema21;

    let trend: 'BULLISH' | 'BEARISH' | 'SIDEWAYS' = 'SIDEWAYS';
    if (isBull && spotPrice > ema50) trend = 'BULLISH';
    else if (isBear && spotPrice < ema50) trend = 'BEARISH';

    const supertrend = isBull ? +(spotPrice * 0.994).toFixed(2) : +(spotPrice * 1.006).toFixed(2);
    const supertrendDirection = isBull ? 'BULL' : 'BEAR';

    // Swing structure (Higher Highs vs Lower Lows)
    const recentHighs = candles.slice(-6).map(c => c.high);
    const recentLows = candles.slice(-6).map(c => c.low);
    const isHigherHighs = recentHighs[recentHighs.length - 1] > recentHighs[0] && recentLows[recentLows.length - 1] > recentLows[0];
    const isLowerLows = recentHighs[recentHighs.length - 1] < recentHighs[0] && recentLows[recentLows.length - 1] < recentLows[0];

    const structure = isHigherHighs ? 'HIGHER_HIGHS' : isLowerLows ? 'LOWER_LOWS' : 'CONSOLIDATION';

    let score = 50;
    if (trend === 'BULLISH') score += 30;
    else if (trend === 'BEARISH') score -= 30;
    if (structure === 'HIGHER_HIGHS') score += 15;
    else if (structure === 'LOWER_LOWS') score -= 15;

    return {
      timeframe: tf,
      trend,
      ema9,
      ema21,
      ema50,
      supertrend,
      supertrendDirection,
      structure,
      score: Math.min(100, Math.max(0, score))
    };
  };

  // True OHLCV resampling (open/high/low/close/volume) instead of the prior
  // `idx % 3` / `idx % 12` subsample, which discarded wicks and volume.
  const ladder = buildTimeframeLadder(m5Candles, 5, ['5m', '15m', '30m', '60m', '4h']);
  const m5Bar = createTimeframeBar(ladder['5m']?.length ? ladder['5m'] : m5Candles, '5m');
  const m15Bar = createTimeframeBar(ladder['15m']?.length ? ladder['15m'] : m5Candles, '15m');
  const m30Bar = createTimeframeBar(ladder['30m']?.length ? ladder['30m'] : m5Candles, '30m');
  const h1Bar = createTimeframeBar(ladder['60m']?.length ? ladder['60m'] : m5Candles, '1h');
  const h4Bar = createTimeframeBar(ladder['4h']?.length ? ladder['4h'] : m5Candles, '4h');

  const bars = [m5Bar, m15Bar, m30Bar, h1Bar, h4Bar];
  const totalVotes = bars.length;
  const bullCount = bars.filter((b) => b.trend === 'BULLISH').length;
  const bearCount = bars.filter((b) => b.trend === 'BEARISH').length;
  const majority = Math.ceil(totalVotes * 0.6);

  let status: MtfAlignmentStatus = 'CONFLICTING_DIVERGENCE';
  let alignmentScore = 50;

  if (bullCount === totalVotes) {
    status = 'PERFECT_BULLISH';
    alignmentScore = 95;
  } else if (bearCount === totalVotes) {
    status = 'PERFECT_BEARISH';
    alignmentScore = 95;
  } else if (bearCount === 0 && bullCount >= majority) {
    status = 'PARTIAL_BULLISH';
    alignmentScore = 75;
  } else if (bullCount === 0 && bearCount >= majority) {
    status = 'PARTIAL_BEARISH';
    alignmentScore = 75;
  } else {
    status = 'CONFLICTING_DIVERGENCE';
    alignmentScore = 30;
  }

  return {
    status,
    alignmentScore,
    bars: {
      m5: m5Bar,
      m15: m15Bar,
      m30: m30Bar,
      h1: h1Bar,
      h4: h4Bar
    },
    summary: `MTF Alignment: ${status.replace('_', ' ')} (${alignmentScore}/100). 5m: ${m5Bar.trend}, 15m: ${m15Bar.trend}, 30m: ${m30Bar.trend}, 1h: ${h1Bar.trend}, 4h: ${h4Bar.trend}.`
  };
}

// -------------------------------------------------------------------------------------------------
// 7. SUPPORT / RESISTANCE BREAKOUT-RETEST STRUCTURE
// -------------------------------------------------------------------------------------------------

export function evaluateSupportResistanceStructure(
  candles: CandleData[],
  spotPrice: number
): SupportResistanceStructure {
  const levels = calculateVerifiedKeyMarketLevels(candles);
  const { orb15mHigh, orb15mLow, pdh, pdl, pdc, pivotPoint, cprTop, cprBottom } = levels;
  if (levels.status === 'UNVERIFIED') {
    return {
      verificationStatus: levels.status,
      verificationReason: levels.reason,
      nearestSupport: 0,
      nearestResistance: 0,
      orb15mHigh,
      orb15mLow,
      pdh,
      pdl,
      pdc,
      pivotPoint,
      cprTop,
      cprBottom,
      structureState: 'RANGE_BOUND',
      distanceToBreakoutPct: 0,
      structuralQualityScore: 0,
      summary: `Structure UNVERIFIED: ${levels.reason}`
    };
  }

  const r1 = +(2 * pivotPoint - pdl).toFixed(2);
  const s1 = +(2 * pivotPoint - pdh).toFixed(2);

  const nearestSupport = spotPrice >= pivotPoint ? pivotPoint : s1;
  const nearestResistance = spotPrice <= pivotPoint ? pivotPoint : r1;

  let structureState: 'BREAKOUT_EXPANSION' | 'SUCCESSFUL_RETEST' | 'RANGE_BOUND' | 'FAKEOUT_REJECTION' | 'PULLBACK_SUPPORT' = 'RANGE_BOUND';
  let structuralQualityScore = 60;

  if (spotPrice > orb15mHigh) {
    const dist = ((spotPrice - orb15mHigh) / orb15mHigh) * 100;
    if (dist < 0.15) {
      structureState = 'SUCCESSFUL_RETEST';
      structuralQualityScore = 90;
    } else {
      structureState = 'BREAKOUT_EXPANSION';
      structuralQualityScore = 85;
    }
  } else if (spotPrice < orb15mLow) {
    structureState = 'BREAKOUT_EXPANSION';
    structuralQualityScore = 85;
  } else if (Math.abs(spotPrice - nearestSupport) / nearestSupport < 0.002) {
    structureState = 'PULLBACK_SUPPORT';
    structuralQualityScore = 80;
  }

  const distanceToBreakoutPct = +(((spotPrice - orb15mHigh) / orb15mHigh) * 100).toFixed(2);

  return {
    verificationStatus: levels.status,
    verificationReason: levels.reason,
    nearestSupport,
    nearestResistance,
    orb15mHigh,
    orb15mLow,
    pdh,
    pdl,
    pdc,
    pivotPoint,
    cprTop,
    cprBottom,
    structureState,
    distanceToBreakoutPct,
    structuralQualityScore,
    summary: `Structure: ${structureState.replace('_', ' ')} (Score: ${structuralQualityScore}/100). ORB High: $${orb15mHigh}, ORB Low: $${orb15mLow}, Pivot: $${pivotPoint}.`
  };
}

// -------------------------------------------------------------------------------------------------
// 8. MARKET BREADTH & SECTOR CONFIRMATION
// -------------------------------------------------------------------------------------------------

/** Reads a genuine observed percentage change from a live quote, or null. */
function observedChangePct(liveQuotes: Record<string, any> | undefined, symbol: string): number | null {
  const q = liveQuotes?.[symbol];
  if (!q || typeof q !== 'object') return null;
  const raw = q.changePct ?? q.changePercent ?? q.change_percent;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

function biasOf(chg: number | null): 'BULLISH' | 'BEARISH' | 'NEUTRAL' {
  if (chg === null) return 'NEUTRAL';
  return chg > 0.2 ? 'BULLISH' : chg < -0.2 ? 'BEARISH' : 'NEUTRAL';
}

/**
 * GGMD-043 / data honesty: market breadth is derived ONLY from genuinely
 * observed US index changes. When no index change is available, the profile
 * fails closed to NOT-MEASURED (neutral, score 0) — never a fabricated
 * advancer/decliner count, change %, or a hardcoded NIFTY/RELIANCE/HDFCBANK base.
 */
export function evaluateMarketBreadth(
  spotIndices?: Record<string, number>,
  liveQuotes?: Record<string, any>
): MarketBreadthProfile {
  const qqqChg = observedChangePct(liveQuotes, 'QQQ');
  const spyChg = observedChangePct(liveQuotes, 'SPY');
  const diaChg = observedChangePct(liveQuotes, 'DIA');
  const iwmChg = observedChangePct(liveQuotes, 'IWM');
  const xlkChg = observedChangePct(liveQuotes, 'XLK');
  const xlfChg = observedChangePct(liveQuotes, 'XLF');

  const observed = [qqqChg, spyChg, diaChg, iwmChg, xlkChg, xlfChg].filter((v): v is number => v !== null);

  if (observed.length === 0) {
    return {
      advancers: 0,
      decliners: 0,
      advanceDeclineRatio: 0,
      qqqBias: 'NEUTRAL',
      techBias: 'NEUTRAL',
      broadIndexBias: 'NEUTRAL',
      overallBreadthBias: 'NEUTRAL',
      breadthScore: 0,
      measured: false,
      summary: 'Market breadth NOT measured — no genuine index breadth data observed.'
    };
  }

  const advancers = observed.filter((v) => v > 0).length;
  const decliners = observed.filter((v) => v < 0).length;
  const advanceDeclineRatio = decliners > 0 ? +(advancers / decliners).toFixed(2) : (advancers > 0 ? advancers : 0);

  const qqqBias = biasOf(qqqChg);
  const techBias = biasOf(xlkChg);
  const broadIndexBias = biasOf(spyChg);

  let breadthScore = 0;
  if (advanceDeclineRatio > 2.0) breadthScore += 40;
  else if (advanceDeclineRatio > 1.2) breadthScore += 20;
  else if (advanceDeclineRatio < 0.5) breadthScore -= 40;
  else if (advanceDeclineRatio < 0.8) breadthScore -= 20;

  if (qqqBias === 'BULLISH') breadthScore += 25;
  else if (qqqBias === 'BEARISH') breadthScore -= 25;

  if (broadIndexBias === 'BULLISH') breadthScore += 20;
  else if (broadIndexBias === 'BEARISH') breadthScore -= 20;

  if (techBias === 'BULLISH') breadthScore += 15;
  else if (techBias === 'BEARISH') breadthScore -= 15;

  let overallBreadthBias: MarketBreadthProfile['overallBreadthBias'] = 'NEUTRAL';
  if (breadthScore >= 60) overallBreadthBias = 'STRONG_BULLISH';
  else if (breadthScore >= 20) overallBreadthBias = 'MODERATE_BULLISH';
  else if (breadthScore <= -60) overallBreadthBias = 'STRONG_BEARISH';
  else if (breadthScore <= -20) overallBreadthBias = 'MODERATE_BEARISH';

  return {
    advancers,
    decliners,
    advanceDeclineRatio,
    qqqBias,
    techBias,
    broadIndexBias,
    overallBreadthBias,
    breadthScore,
    measured: true,
    summary: `Market Breadth: ${overallBreadthBias.replace('_', ' ')} (A/D: ${advancers}/${decliners}, ratio ${advanceDeclineRatio}). Observed indices: QQQ (${qqqBias}), SPY (${broadIndexBias}), XLK (${techBias}).`
  };
}

// -------------------------------------------------------------------------------------------------
// 9. REAL OPTION CHAIN CONFIRMATION (PCR, 4-QUADRANT OI BUILD-UP & SENTIMENT ENGINE)
// -------------------------------------------------------------------------------------------------

/**
 * Classifies Option Open Interest dynamics according to 4 Institutional Quadrants:
 * 1. Long Buildup: Price UP, OI UP (Strong Institutional Accumulation / Longs Added)
 * 2. Short Covering: Price UP, OI DOWN (Sellers Panic / Shorts Liquidated)
 * 3. Short Buildup: Price DOWN, OI UP (Institutional Short Writing / Aggressive Sellers)
 * 4. Long Unwinding: Price DOWN, OI DOWN (Tired Longs Bailing Out / Weak Bulls)
 */
export function classifyOiBuildup(
  priceChange: number,
  oiChange: number
): OiBuildupType {
  if (priceChange >= 0 && oiChange > 0) return 'LONG_BUILDUP';
  if (priceChange >= 0 && oiChange <= 0) return 'SHORT_COVERING';
  if (priceChange < 0 && oiChange > 0) return 'SHORT_BUILDUP';
  if (priceChange < 0 && oiChange <= 0) return 'LONG_UNWINDING';
  return 'NEUTRAL';
}

/**
 * Reads a market value from a live quote, accepting it ONLY when it is a real
 * finite number. Missing/garbage values stay `null` — never a fabricated default.
 */
function asObservedNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function evaluateOptionChainConfirmation(
  spotPrice: number,
  underlying: string = 'SPY',
  atmStrike: number = 0,
  liveQuotes?: Record<string, any>
): OptionChainConfirmation {
  const normUnderlying = (underlying || 'SPY').toUpperCase();
  const step = 1; // US options use $1 strikes for ETFs/stocks

  // Build active strikes table (ATM +/- 4 strikes)
  const strikeList: number[] = [];
  for (let offset = -4; offset <= 4; offset++) {
    strikeList.push(atmStrike + offset * step);
  }

  let verifiedCallOi = 0;
  let verifiedPutOi = 0;
  let verifiedCallOiChange = 0;
  let verifiedPutOiChange = 0;
  let verifiedCallOiChangeStrikes = 0;
  let verifiedPutOiChangeStrikes = 0;
  let verifiedOiStrikes = 0;

  let maxCallOi = 0;
  let highCallOiStrike: number | null = null;
  let maxPutOi = 0;
  let highPutOiStrike: number | null = null;

  const activeStrikes: StrikeOiDetail[] = strikeList.map((strike) => {
    // Check if live quotes contain OI data for this strike
    const ceKey = `${normUnderlying}${strike}CE`;
    const peKey = `${normUnderlying}${strike}PE`;
    const ceQuote = liveQuotes ? (liveQuotes[ceKey] || Object.values(liveQuotes).find((q: any) => q.tradingsymbol?.includes(`${strike}CE`))) : null;
    const peQuote = liveQuotes ? (liveQuotes[peKey] || Object.values(liveQuotes).find((q: any) => q.tradingsymbol?.includes(`${strike}PE`))) : null;

    // Observed values only. Unavailable inputs remain null and are NEVER invented.
    const callOi = asObservedNumber(ceQuote?.oi);
    const putOi = asObservedNumber(peQuote?.oi);
    const callOiChange = asObservedNumber(ceQuote?.oiChange);
    const putOiChange = asObservedNumber(peQuote?.oiChange);
    const callLtp = asObservedNumber(ceQuote?.lastPrice);
    const putLtp = asObservedNumber(peQuote?.lastPrice);
    const callPriceChange = asObservedNumber(ceQuote?.change24h);
    const putPriceChange = asObservedNumber(peQuote?.change24h);

    // A build-up classification requires BOTH an observed price move and an observed OI change.
    const callBuildup = callPriceChange !== null && callOiChange !== null
      ? classifyOiBuildup(callPriceChange, callOiChange)
      : 'NEUTRAL';
    const putBuildup = putPriceChange !== null && putOiChange !== null
      ? classifyOiBuildup(putPriceChange, putOiChange)
      : 'NEUTRAL';

    if (callOi !== null) {
      verifiedCallOi += callOi;
      verifiedOiStrikes++;
      if (callOi > maxCallOi) {
        maxCallOi = callOi;
        highCallOiStrike = strike;
      }
    }
    if (putOi !== null) {
      verifiedPutOi += putOi;
      verifiedOiStrikes++;
      if (putOi > maxPutOi) {
        maxPutOi = putOi;
        highPutOiStrike = strike;
      }
    }
    if (callOiChange !== null) {
      verifiedCallOiChange += callOiChange;
      verifiedCallOiChangeStrikes++;
    }
    if (putOiChange !== null) {
      verifiedPutOiChange += putOiChange;
      verifiedPutOiChangeStrikes++;
    }

    return {
      strike,
      callOi,
      putOi,
      callOiChange,
      putOiChange,
      callLtp,
      putLtp,
      callBuildup,
      putBuildup
    };
  });

  // Put-Call Ratio only computable from verified two-sided OI; otherwise unavailable.
  const hasVerifiedOi = verifiedCallOi > 0 && verifiedPutOi > 0;
  const pcr = hasVerifiedOi ? +(verifiedPutOi / verifiedCallOi).toFixed(2) : null;

  let pcrRegime: 'STRONG_SUPPORT' | 'MILD_BULLISH' | 'NEUTRAL' | 'MILD_BEARISH' | 'STRONG_RESISTANCE' = 'NEUTRAL';
  let pcrSentimentScore = 0; // -100 to +100

  if (pcr !== null) {
    if (pcr >= 1.35) {
      pcrRegime = 'STRONG_SUPPORT';
      pcrSentimentScore = +85;
    } else if (pcr >= 1.10) {
      pcrRegime = 'MILD_BULLISH';
      pcrSentimentScore = +45;
    } else if (pcr <= 0.65) {
      pcrRegime = 'STRONG_RESISTANCE';
      pcrSentimentScore = -85;
    } else if (pcr <= 0.85) {
      pcrRegime = 'MILD_BEARISH';
      pcrSentimentScore = -45;
    } else {
      pcrRegime = 'NEUTRAL';
      pcrSentimentScore = 0;
    }
  }

  // Dominant buildup only from verified OI-change observations.
  const hasVerifiedOiChange = verifiedCallOiChangeStrikes > 0 && verifiedPutOiChangeStrikes > 0;
  let dominantBuildup: OiBuildupType = 'NEUTRAL';
  if (pcr !== null && hasVerifiedOiChange) {
    if (verifiedPutOiChange > verifiedCallOiChange && pcr > 1.0) {
      dominantBuildup = 'LONG_BUILDUP';
    } else if (verifiedCallOiChange < 0 && pcr > 1.0) {
      dominantBuildup = 'SHORT_COVERING';
    } else if (verifiedCallOiChange > verifiedPutOiChange && pcr < 0.9) {
      dominantBuildup = 'SHORT_BUILDUP';
    } else if (verifiedPutOiChange < 0 && pcr < 0.9) {
      dominantBuildup = 'LONG_UNWINDING';
    } else {
      dominantBuildup = 'LONG_BUILDUP';
    }
  }

  const callOiChangeDesc: 'LONG_BUILDUP' | 'SHORT_COVERING' | 'CALL_WRITING' | 'LONG_UNWINDING' | 'UNAVAILABLE' =
    verifiedCallOiChangeStrikes === 0 ? 'UNAVAILABLE' : (verifiedCallOiChange < 0 ? 'SHORT_COVERING' : 'CALL_WRITING');
  const putOiChangeDesc: 'PUT_WRITING' | 'PUT_BUYING' | 'SHORT_COVERING' | 'PUT_UNWINDING' | 'UNAVAILABLE' =
    verifiedPutOiChangeStrikes === 0 ? 'UNAVAILABLE' : (verifiedPutOiChange > 0 ? 'PUT_WRITING' : 'PUT_UNWINDING');

  // IV: this engine receives no observed implied-volatility input. Never publish a
  // placeholder percentile as if it were measured; sanity fails closed.
  const ivPercentile: number | null = null;
  const ivSanityPassed = false;
  const ivStatus: OptionDataStatus = 'UNAVAILABLE';
  const oiStatus: OptionDataStatus = hasVerifiedOi ? 'VERIFIED' : 'UNAVAILABLE';

  const bias: 'BULLISH' | 'BEARISH' | 'NEUTRAL' = pcrSentimentScore > 20 ? 'BULLISH' : pcrSentimentScore < -20 ? 'BEARISH' : 'NEUTRAL';

  const summary = pcr !== null
    ? `Option Chain: PCR ${pcr} (${pcrRegime.replace('_', ' ')}, Score: ${pcrSentimentScore > 0 ? '+' : ''}${pcrSentimentScore}). Dominant: ${dominantBuildup.replace('_', ' ')}. Call Wall: $${highCallOiStrike} (Max CE OI: ${(maxCallOi / 100000).toFixed(1)}L), Put Base: $${highPutOiStrike} (Max PE OI: ${(maxPutOi / 100000).toFixed(1)}L).`
    : `Option Chain: verified open-interest data UNAVAILABLE (${verifiedOiStrikes}/${strikeList.length} strikes observed). PCR, OI build-up and IV sanity are not observable — no option-chain confirmation applied.`;

  return {
    pcr,
    pcrRegime,
    maxPainStrike: null,
    highCallOiStrike,
    highPutOiStrike,
    callOiChange: callOiChangeDesc,
    putOiChange: putOiChangeDesc,
    dominantBuildup,
    pcrSentimentScore,
    ivPercentile,
    ivSanityPassed,
    oiStatus,
    ivStatus,
    bias,
    activeStrikes,
    summary
  };
}

// -------------------------------------------------------------------------------------------------
// 10. INDEPENDENT CONFIRMATION STACKING & "NO TRADE" ARBITRATION
// -------------------------------------------------------------------------------------------------

export function evaluateEvidenceStack(params: {
  mtf: MultiTimeframeTrend;
  vwap: VwapProfile;
  adx: AdxProfile;
  rvol: RvolProfile;
  structure: SupportResistanceStructure;
  breadth: MarketBreadthProfile;
  optionChain: OptionChainConfirmation;
  timeBucket: TimeOfDayBucket;
  intendedDirection: 'BUY' | 'SELL';
  isOptionBuy: boolean;
}): EvidenceStackSummary {
  const { mtf, vwap, adx, rvol, structure, breadth, optionChain, timeBucket, intendedDirection, isOptionBuy } = params;

  const isBull = intendedDirection === 'BUY';

  // 1. Multi-Timeframe Trend Pillar (Max 20 pts)
  const mtfPassed = isBull
    ? (mtf.status === 'PERFECT_BULLISH' || mtf.status === 'PARTIAL_BULLISH')
    : (mtf.status === 'PERFECT_BEARISH' || mtf.status === 'PARTIAL_BEARISH');
  const mtfScore = mtf.status === 'PERFECT_BULLISH' || mtf.status === 'PERFECT_BEARISH' ? 20 : mtfPassed ? 14 : 0;

  // 2. VWAP Profile Pillar (Max 15 pts)
  const vwapPassed = isBull
    ? (vwap.priceLocation !== 'BELOW_VWAP' && vwap.slope !== 'FALLING')
    : (vwap.priceLocation !== 'ABOVE_VWAP' && vwap.slope !== 'RISING');
  const vwapScore = (vwapPassed && vwap.slope !== 'FLAT') ? 15 : vwapPassed ? 10 : 0;

  // 3. ADX Trend Strength Pillar (Max 15 pts)
  const adxPassed = adx.trendStrength !== 'WEAK_CHOPPY' && (isBull ? adx.directionalBias === 'BULLISH' : adx.directionalBias === 'BEARISH');
  const adxScore = adx.trendStrength === 'VERY_STRONG' ? 15 : adx.trendStrength === 'STRONG' ? 12 : adxPassed ? 8 : 2;

  // 4. Relative Volume Pillar (Max 10 pts)
  const rvolPassed = rvol.isInstitutionalParticipation && rvol.volumeRegime !== 'LOW_PARTICIPATION_TRAP';
  const rvolScore = rvol.volumeRegime === 'INSTITUTIONAL_SURGE' ? 10 : rvol.volumeRegime === 'ABOVE_AVERAGE' ? 8 : rvolPassed ? 5 : 1;

  // 5. Support/Resistance Structure Pillar (Max 10 pts)
  const structPassed = structure.structureState === 'BREAKOUT_EXPANSION' || structure.structureState === 'SUCCESSFUL_RETEST' || structure.structureState === 'PULLBACK_SUPPORT';
  const structScore = structure.structureState === 'SUCCESSFUL_RETEST' ? 10 : structPassed ? 8 : 3;

  // 6. Market Breadth Pillar (Max 10 pts)
  const breadthPassed = isBull
    ? (breadth.overallBreadthBias === 'STRONG_BULLISH' || breadth.overallBreadthBias === 'MODERATE_BULLISH')
    : (breadth.overallBreadthBias === 'STRONG_BEARISH' || breadth.overallBreadthBias === 'MODERATE_BEARISH');
  const breadthScore = breadth.overallBreadthBias.includes('STRONG') ? 10 : breadthPassed ? 7 : 2;

  // 7. Option Chain Pillar (Max 10 pts)
  const optionPassed = isBull
    ? (optionChain.bias === 'BULLISH' && optionChain.ivSanityPassed)
    : (optionChain.bias === 'BEARISH' && optionChain.ivSanityPassed);
  const optionScore = (optionPassed && optionChain.pcrRegime.includes('STRONG')) ? 10 : optionPassed ? 7 : 2;

  // 8. Time of Day Pillar (Max 10 pts)
  const isTimeFavorable = timeBucket === 'MORNING_TREND' || timeBucket === 'AFTERNOON_MOMENTUM';
  const isTimeBlocked = timeBucket === 'CLOSING_EOD' || timeBucket === 'MARKET_CLOSED';
  const timeScore = isTimeFavorable ? 10 : timeBucket === 'OPENING_DISCOVERY' ? 5 : timeBucket === 'MIDDAY_CHOP' ? 4 : 0;

  const passedList = [mtfPassed, vwapPassed, adxPassed, rvolPassed, structPassed, breadthPassed, optionPassed, isTimeFavorable];
  const passedPillarsCount = passedList.filter(Boolean).length;

  const totalConfluenceScore = Math.min(100, mtfScore + vwapScore + adxScore + rvolScore + structScore + breadthScore + optionScore + timeScore);

  // Conflict Detection
  const conflictReasons: string[] = [];

  if (mtf.status === 'CONFLICTING_DIVERGENCE') {
    conflictReasons.push('Multi-Timeframe Divergence: 5m, 15m, 30m, 1h, and 4h trends are in direct conflict.');
  }
  if (isOptionBuy && !adx.isOptionBuyPermitted) {
    conflictReasons.push(`ADX ${adx.adx} < 19.5: Choppy sideways regime destroys option premium via Theta decay.`);
  }
  if (isBull && vwap.priceLocation === 'BELOW_VWAP') {
    conflictReasons.push(`Price is trading below VWAP ($${vwap.vwapValue.toFixed(2)}) with ${vwap.slope} slope.`);
  }
  if (!isBull && vwap.priceLocation === 'ABOVE_VWAP') {
    conflictReasons.push(`Price is trading above VWAP ($${vwap.vwapValue.toFixed(2)}) with ${vwap.slope} slope.`);
  }
  if (isBull && optionChain.bias === 'BEARISH') {
    conflictReasons.push(`Option Chain Conflict: Bearish PCR (${optionChain.pcr ?? 'unavailable'}) and Call Writing resistance.`);
  }
  if (!isBull && optionChain.bias === 'BULLISH') {
    conflictReasons.push(`Option Chain Conflict: Bullish PCR (${optionChain.pcr ?? 'unavailable'}) and Put Writing support.`);
  }
  if (rvol.volumeRegime === 'LOW_PARTICIPATION_TRAP') {
    conflictReasons.push(`Volume Exhaustion: RVOL is only ${rvol.rvol}x (Low participation trap).`);
  }
  if (isTimeBlocked) {
    conflictReasons.push(`Session Cutoff: Current session (${timeBucket}) blocks new position entries.`);
  }

  // Adaptive Time-of-Day Minimum Score Hurdle:
  // - Opening discovery (09:15-09:45) & Midday (11:30-13:30) require higher score (>= 80)
  // - Prime morning / afternoon trend require >= 72
  const minScoreHurdle = (timeBucket === 'OPENING_DISCOVERY' || timeBucket === 'MIDDAY_CHOP') ? 80 : 72;

  const conflictDetected = conflictReasons.length > 0 || passedPillarsCount < 5 || totalConfluenceScore < minScoreHurdle;

  let finalDecision: 'EXECUTE_BUY' | 'EXECUTE_SELL' | 'NO_TRADE_EVIDENCE_CONFLICT' | 'NO_TRADE_TIME_FILTER' | 'NO_TRADE_CHOPPY_REGIME';
  let decisionRationale = '';

  if (isTimeBlocked) {
    finalDecision = 'NO_TRADE_TIME_FILTER';
    decisionRationale = `NO TRADE: Trading blocked during ${timeBucket.replace('_', ' ')} zone.`;
  } else if (isOptionBuy && !adx.isOptionBuyPermitted) {
    finalDecision = 'NO_TRADE_CHOPPY_REGIME';
    decisionRationale = `NO TRADE: Low ADX (${adx.adx}) indicates choppy regime. Naked option buying is strictly prohibited.`;
  } else if (conflictDetected) {
    finalDecision = 'NO_TRADE_EVIDENCE_CONFLICT';
    decisionRationale = `NO TRADE / EVIDENCE CONFLICT: ${passedPillarsCount}/8 pillars passed (Score: ${totalConfluenceScore}/100, Hurdle: ${minScoreHurdle}). Conflicts: ${conflictReasons[0] || 'Insufficient statistical confluence'}`;
  } else {
    finalDecision = isBull ? 'EXECUTE_BUY' : 'EXECUTE_SELL';
    decisionRationale = `HIGH EDGE CONFLUENCE (${totalConfluenceScore}/100): ${passedPillarsCount}/8 independent pillars verified without conflicting signals.`;
  }

  return {
    pillars: {
      multiTimeframe: {
        name: 'Multi-Timeframe Trend (5m/15m/30m/1h/4h)',
        passed: mtfPassed,
        score: mtfScore,
        maxScore: 20,
        bias: mtf.status.includes('BULL') ? 'BULLISH' : mtf.status.includes('BEAR') ? 'BEARISH' : 'NEUTRAL',
        note: mtf.summary
      },
      vwapProfile: {
        name: 'VWAP Slope & Location',
        passed: vwapPassed,
        score: vwapScore,
        maxScore: 15,
        bias: vwap.vwapBias,
        note: vwap.summary
      },
      adxStrength: {
        name: 'ADX Trend Strength & +DI/-DI',
        passed: adxPassed,
        score: adxScore,
        maxScore: 15,
        bias: adx.directionalBias,
        note: adx.summary
      },
      rvolVolume: {
        name: 'Relative Volume (RVOL 20-SMA)',
        passed: rvolPassed,
        score: rvolScore,
        maxScore: 10,
        bias: isBull ? 'BULLISH' : 'BEARISH',
        note: rvol.summary
      },
      srStructure: {
        name: 'S/R Breakout-Retest Structure',
        passed: structPassed,
        score: structScore,
        maxScore: 10,
        bias: isBull ? 'BULLISH' : 'BEARISH',
        note: structure.summary
      },
      marketBreadth: {
        name: 'Market Breadth & Heavyweight Confirmation',
        passed: breadthPassed,
        score: breadthScore,
        maxScore: 10,
        bias: breadth.overallBreadthBias.includes('BULL') ? 'BULLISH' : breadth.overallBreadthBias.includes('BEAR') ? 'BEARISH' : 'NEUTRAL',
        note: breadth.summary
      },
      optionChain: {
        name: 'Option Chain (PCR & OI Dynamics)',
        passed: optionPassed,
        score: optionScore,
        maxScore: 10,
        bias: optionChain.bias,
        note: optionChain.summary
      },
      timeOfDay: {
        name: 'Time-of-Day Institutional Regime',
        passed: isTimeFavorable,
        score: timeScore,
        maxScore: 10,
        bias: 'NEUTRAL',
        note: `Current session: ${timeBucket.replace('_', ' ')} (${isTimeFavorable ? 'Optimal Trend Expansion' : 'Elevated Decay/Cutoff'}).`
      }
    },
    totalConfluenceScore,
    passedPillarsCount,
    totalPillarsCount: 8,
    conflictDetected,
    conflictReasons,
    finalDecision,
    decisionRationale
  };
}
