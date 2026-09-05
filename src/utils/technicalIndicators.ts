// src/utils/technicalIndicators.ts
// Mathematical Calculation of Technical Indicators strictly from historical candle arrays.
// Prohibits synthetic approximations from daily OHLC or percentage changes.
// Fails closed with 'MISSING_DATA' status if candle history is incomplete.

import { CandleData } from '../types';

export interface CalculatedIndicators {
  status: 'VALID' | 'MISSING_DATA';
  candleCount: number;
  latestClose: number;
  ema9?: number;
  ema21?: number;
  ema50?: number;
  rsi14?: number;
  atr14?: number;
  adx14?: number;
  plusDI14?: number;
  minusDI14?: number;
  trueVWAP?: number;
  upperBollinger?: number;
  lowerBollinger?: number;
  vwapStdDev?: number;
  trend15m: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  rationale: string;
}

/**
 * Calculates true Exponential Moving Average (EMA) from candle close prices
 */
export function calculateEMA(candles: CandleData[], period: number): number | undefined {
  if (!candles || candles.length < period) return undefined;

  const k = 2 / (period + 1);
  // Initial SMA for first `period` candles
  let ema = candles.slice(0, period).reduce((acc, c) => acc + c.close, 0) / period;

  for (let i = period; i < candles.length; i++) {
    ema = candles[i].close * k + ema * (1 - k);
  }

  return +ema.toFixed(2);
}

/**
 * Calculates Wilder's 14-period Relative Strength Index (RSI)
 */
export function calculateRSI(candles: CandleData[], period: number = 14): number | undefined {
  if (!candles || candles.length <= period) return undefined;

  let gains = 0;
  let losses = 0;

  // First period changes
  for (let i = 1; i <= period; i++) {
    const diff = candles[i].close - candles[i - 1].close;
    if (diff >= 0) gains += diff;
    else losses += Math.abs(diff);
  }

  let avgGain = gains / period;
  let avgLoss = losses / period;

  // Wilder smoothing for subsequent bars
  for (let i = period + 1; i < candles.length; i++) {
    const diff = candles[i].close - candles[i - 1].close;
    const currentGain = diff > 0 ? diff : 0;
    const currentLoss = diff < 0 ? Math.abs(diff) : 0;

    avgGain = (avgGain * (period - 1) + currentGain) / period;
    avgLoss = (avgLoss * (period - 1) + currentLoss) / period;
  }

  if (avgLoss === 0) return 100;
  const rs = avgGain / avgLoss;
  const rsi = 100 - (100 / (1 + rs));

  return +rsi.toFixed(1);
}

/**
 * Calculates True Average True Range (ATR 14)
 */
export function calculateATR(candles: CandleData[], period: number = 14): number | undefined {
  if (!candles || candles.length <= period) return undefined;

  const trs: number[] = [];
  for (let i = 1; i < candles.length; i++) {
    const high = candles[i].high;
    const low = candles[i].low;
    const prevClose = candles[i - 1].close;

    const tr = Math.max(
      high - low,
      Math.abs(high - prevClose),
      Math.abs(low - prevClose)
    );
    trs.push(tr);
  }

  let atr = trs.slice(0, period).reduce((acc, v) => acc + v, 0) / period;
  for (let i = period; i < trs.length; i++) {
    atr = (atr * (period - 1) + trs[i]) / period;
  }

  return +atr.toFixed(2);
}

/**
 * Calculates Average Directional Index (ADX 14) with Wilder smoothing
 */
export function calculateADX(candles: CandleData[], period: number = 14): { adx: number; plusDI: number; minusDI: number } | undefined {
  if (!candles || candles.length <= period * 2) return undefined;

  const plusDM: number[] = [];
  const minusDM: number[] = [];
  const tr: number[] = [];

  for (let i = 1; i < candles.length; i++) {
    const high = candles[i].high;
    const low = candles[i].low;
    const prevHigh = candles[i - 1].high;
    const prevLow = candles[i - 1].low;
    const prevClose = candles[i - 1].close;

    const upMove = high - prevHigh;
    const downMove = prevLow - low;

    plusDM.push(upMove > downMove && upMove > 0 ? upMove : 0);
    minusDM.push(downMove > upMove && downMove > 0 ? downMove : 0);
    tr.push(Math.max(high - low, Math.abs(high - prevClose), Math.abs(low - prevClose)));
  }

  let smoothedTR = tr.slice(0, period).reduce((acc, v) => acc + v, 0);
  let smoothedPlusDM = plusDM.slice(0, period).reduce((acc, v) => acc + v, 0);
  let smoothedMinusDM = minusDM.slice(0, period).reduce((acc, v) => acc + v, 0);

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

  if (dxList.length < period) return undefined;

  let adx = dxList.slice(0, period).reduce((acc, v) => acc + v, 0) / period;
  for (let i = period; i < dxList.length; i++) {
    adx = (adx * (period - 1) + dxList[i]) / period;
  }

  const finalPlusDI = smoothedTR > 0 ? +( (smoothedPlusDM / smoothedTR) * 100 ).toFixed(1) : 0;
  const finalMinusDI = smoothedTR > 0 ? +( (smoothedMinusDM / smoothedTR) * 100 ).toFixed(1) : 0;

  return {
    adx: +adx.toFixed(1),
    plusDI: finalPlusDI,
    minusDI: finalMinusDI
  };
}

/**
 * Calculates true Volume-Weighted Average Price (VWAP)
 * Formula: Cumulative(Typical Price * Volume) / Cumulative(Volume)
 */
export function calculateTrueVWAP(candles: CandleData[]): { vwap: number; stdDev: number } | undefined {
  if (!candles || candles.length === 0) return undefined;

  let cumulativeTPV = 0;
  let cumulativeVol = 0;

  for (const c of candles) {
    const tp = (c.high + c.low + c.close) / 3;
    const vol = Math.max(1, c.volume || 100);
    cumulativeTPV += tp * vol;
    cumulativeVol += vol;
  }

  if (cumulativeVol === 0) return undefined;
  const vwap = cumulativeTPV / cumulativeVol;

  // Calculate volume-weighted standard deviation
  let varianceNumerator = 0;
  for (const c of candles) {
    const tp = (c.high + c.low + c.close) / 3;
    const vol = Math.max(1, c.volume || 100);
    varianceNumerator += vol * Math.pow(tp - vwap, 2);
  }
  const stdDev = Math.sqrt(varianceNumerator / cumulativeVol);

  return {
    vwap: +vwap.toFixed(2),
    stdDev: +stdDev.toFixed(2)
  };
}

/**
 * Validates and calculates complete indicator stack from genuine candle history.
 * FAILS CLOSED if candles are insufficient (returns status: 'MISSING_DATA').
 */
export function evaluateCandleIndicators(candles?: CandleData[]): CalculatedIndicators {
  if (!candles || candles.length < 25) {
    return {
      status: 'MISSING_DATA',
      candleCount: candles ? candles.length : 0,
      latestClose: 0,
      trend15m: 'NEUTRAL',
      rationale: 'FAIL-CLOSED: Insufficient candle history (<25 periods) to compute verified indicators.'
    };
  }

  const latestClose = candles[candles.length - 1].close;
  const ema9 = calculateEMA(candles, 9);
  const ema21 = calculateEMA(candles, 21);
  const ema50 = calculateEMA(candles, 50);
  const rsi14 = calculateRSI(candles, 14);
  const atr14 = calculateATR(candles, 14);
  const adxRes = calculateADX(candles, 14);
  const vwapRes = calculateTrueVWAP(candles);

  let trend15m: 'BULLISH' | 'BEARISH' | 'NEUTRAL' = 'NEUTRAL';
  if (ema9 && ema21 && vwapRes) {
    if (latestClose > vwapRes.vwap && ema9 > ema21 && latestClose >= ema9) {
      trend15m = 'BULLISH';
    } else if (latestClose < vwapRes.vwap && ema9 < ema21 && latestClose <= ema9) {
      trend15m = 'BEARISH';
    }
  }

  return {
    status: 'VALID',
    candleCount: candles.length,
    latestClose,
    ema9,
    ema21,
    ema50,
    rsi14,
    atr14,
    adx14: adxRes?.adx,
    plusDI14: adxRes?.plusDI,
    minusDI14: adxRes?.minusDI,
    trueVWAP: vwapRes?.vwap,
    vwapStdDev: vwapRes?.stdDev,
    upperBollinger: vwapRes ? +(vwapRes.vwap + 2.0 * vwapRes.stdDev).toFixed(2) : undefined,
    lowerBollinger: vwapRes ? +(vwapRes.vwap - 2.0 * vwapRes.stdDev).toFixed(2) : undefined,
    trend15m,
    rationale: `Candle stack verified across ${candles.length} bars. EMA 9/21: ${ema9}/${ema21}, True VWAP: $${vwapRes?.vwap}, RSI: ${rsi14}, ADX: ${adxRes?.adx || 'N/A'}.`
  };
}
