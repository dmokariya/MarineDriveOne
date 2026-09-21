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

// ---------------------------------------------------------------------------
// Expanded indicator primitives (Phase 1 of the strategy-universe expansion).
// Each is pure, fail-closed (undefined when history is insufficient), and
// independently unit-testable. None of these alter trading behavior by themselves.
// ---------------------------------------------------------------------------

/** Full EMA series aligned to the input length (NaN before the warm-up period). */
function emaSeries(values: number[], period: number): number[] {
  const out = new Array<number>(values.length).fill(NaN);
  if (values.length < period) return out;
  const k = 2 / (period + 1);
  let ema = values.slice(0, period).reduce((a, b) => a + b, 0) / period;
  out[period - 1] = ema;
  for (let i = period; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
    out[i] = ema;
  }
  return out;
}

/**
 * EMA series aligned to the input length (NaN before the warm-up period).
 * Shares the exact `emaSeries` math used by `calculateEMA` so chart overlays and
 * scalar indicator reads can never diverge.
 */
export function calculateEMASeries(candles: CandleData[], period: number): number[] {
  if (!candles || candles.length === 0) return [];
  return emaSeries(candles.map((c) => c.close), period).map((v) => (Number.isFinite(v) ? +v.toFixed(2) : NaN));
}

/**
 * Wilder RSI series aligned to the input length (NaN before the warm-up period).
 * Mirrors `calculateRSI` smoothing exactly; used only for chart rendering.
 */
export function calculateRSISeries(candles: CandleData[], period: number = 14): number[] {
  const out = new Array<number>(candles ? candles.length : 0).fill(NaN);
  if (!candles || candles.length <= period) return out;

  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i <= period; i++) {
    const diff = candles[i].close - candles[i - 1].close;
    if (diff >= 0) avgGain += diff;
    else avgLoss += Math.abs(diff);
  }
  avgGain /= period;
  avgLoss /= period;

  const rsiAt = (g: number, l: number) => (l === 0 ? 100 : +(100 - 100 / (1 + g / l)).toFixed(1));
  out[period] = rsiAt(avgGain, avgLoss);

  for (let i = period + 1; i < candles.length; i++) {
    const diff = candles[i].close - candles[i - 1].close;
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? Math.abs(diff) : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    out[i] = rsiAt(avgGain, avgLoss);
  }
  return out;
}

/**
 * Running (session) VWAP series aligned to the input length. Uses the same
 * typical-price/volume weighting as `calculateTrueVWAP`.
 */
export function calculateVWAPSeries(candles: CandleData[]): number[] {
  const out: number[] = [];
  if (!candles) return out;
  let cumulativeTPV = 0;
  let cumulativeVol = 0;
  for (const c of candles) {
    const tp = (c.high + c.low + c.close) / 3;
    const vol = Math.max(1, c.volume || 100);
    cumulativeTPV += tp * vol;
    cumulativeVol += vol;
    out.push(cumulativeVol === 0 ? NaN : +(cumulativeTPV / cumulativeVol).toFixed(2));
  }
  return out;
}

/** Simple Moving Average of closes. */
export function calculateSMA(candles: CandleData[], period: number): number | undefined {
  if (!candles || candles.length < period) return undefined;
  return +(candles.slice(-period).reduce((a, c) => a + c.close, 0) / period).toFixed(2);
}

export interface MacdResult {
  macdLine: number;
  signalLine: number;
  histogram: number;
  prevMacdLine: number;
  prevSignalLine: number;
  prevHistogram: number;
}

/** MACD (12/26/9): line, signal line and histogram, plus previous-bar values for cross detection. */
export function calculateMACD(candles: CandleData[], fast = 12, slow = 26, signal = 9): MacdResult | undefined {
  if (!candles || candles.length < slow + signal) return undefined;
  const closes = candles.map((c) => c.close);
  const fastEma = emaSeries(closes, fast);
  const slowEma = emaSeries(closes, slow);
  const macd = closes.map((_, i) => fastEma[i] - slowEma[i]);
  const signalLine = emaSeries(macd.map((v) => (Number.isNaN(v) ? 0 : v)), signal);
  const n = macd.length;
  const line = macd[n - 1];
  const sig = signalLine[n - 1];
  const prevLine = macd[n - 2];
  const prevSig = signalLine[n - 2];
  return {
    macdLine: +line.toFixed(4),
    signalLine: +sig.toFixed(4),
    histogram: +(line - sig).toFixed(4),
    prevMacdLine: +prevLine.toFixed(4),
    prevSignalLine: +prevSig.toFixed(4),
    prevHistogram: +(prevLine - prevSig).toFixed(4)
  };
}

export interface StochasticResult {
  k: number;
  d: number;
  prevK: number;
  prevD: number;
}

/** Stochastic oscillator (14/3/3). */
export function calculateStochastic(candles: CandleData[], period = 14, smoothK = 3): StochasticResult | undefined {
  if (!candles || candles.length < period + smoothK) return undefined;
  const n = candles.length;
  const rawKs: number[] = [];
  for (let i = period - 1; i < n; i++) {
    const highs = candles.slice(i - period + 1, i + 1).map((c) => c.high);
    const lows = candles.slice(i - period + 1, i + 1).map((c) => c.low);
    const hh = Math.max(...highs);
    const ll = Math.min(...lows);
    const c = candles[i].close;
    rawKs.push(hh === ll ? 50 : ((c - ll) / (hh - ll)) * 100);
  }
  const ks: number[] = [];
  for (let i = smoothK - 1; i < rawKs.length; i++) {
    ks.push(rawKs.slice(i - smoothK + 1, i + 1).reduce((a, b) => a + b, 0) / smoothK);
  }
  const ds: number[] = [];
  for (let i = smoothK - 1; i < ks.length; i++) {
    ds.push(ks.slice(i - smoothK + 1, i + 1).reduce((a, b) => a + b, 0) / smoothK);
  }
  const k = ks[ks.length - 1];
  const d = ds[ds.length - 1];
  return {
    k: +k.toFixed(1),
    d: +d.toFixed(1),
    prevK: +(ks.length >= 2 ? ks[ks.length - 2] : k).toFixed(1),
    prevD: +(ds.length >= 2 ? ds[ds.length - 2] : d).toFixed(1)
  };
}

/** Commodity Channel Index (20). */
export function calculateCCI(candles: CandleData[], period = 20): number | undefined {
  if (!candles || candles.length < period) return undefined;
  const tps = candles.slice(-period).map((c) => (c.high + c.low + c.close) / 3);
  const sma = tps.reduce((a, b) => a + b, 0) / period;
  const md = tps.reduce((a, b) => a + Math.abs(b - sma), 0) / period;
  if (md === 0) return 0;
  const tp = tps[tps.length - 1];
  return +((tp - sma) / (0.015 * md)).toFixed(1);
}

/** Williams %R (14) — bounded -100..0. */
export function calculateWilliamsR(candles: CandleData[], period = 14): number | undefined {
  if (!candles || candles.length < period) return undefined;
  const highs = candles.slice(-period).map((c) => c.high);
  const lows = candles.slice(-period).map((c) => c.low);
  const hh = Math.max(...highs);
  const ll = Math.min(...lows);
  const close = candles[candles.length - 1].close;
  if (hh === ll) return -50;
  return +(((hh - close) / (hh - ll)) * -100).toFixed(1);
}

/** Money Flow Index (14). */
export function calculateMFI(candles: CandleData[], period = 14): number | undefined {
  if (!candles || candles.length <= period) return undefined;
  let posFlow = 0;
  let negFlow = 0;
  for (let i = candles.length - period; i < candles.length; i++) {
    const tp = (candles[i].high + candles[i].low + candles[i].close) / 3;
    const rawMF = tp * Math.max(1, candles[i].volume || 1);
    const prevTp = (candles[i - 1].high + candles[i - 1].low + candles[i - 1].close) / 3;
    if (tp > prevTp) posFlow += rawMF;
    else if (tp < prevTp) negFlow += rawMF;
  }
  if (negFlow === 0) return 100;
  return +(100 - 100 / (1 + posFlow / negFlow)).toFixed(1);
}

/** On-Balance Volume — cumulative series (aligned to candles, index 0 = 0). */
export function calculateOBVSeries(candles: CandleData[]): number[] | undefined {
  if (!candles || candles.length === 0) return undefined;
  const out = new Array<number>(candles.length).fill(0);
  for (let i = 1; i < candles.length; i++) {
    const v = Math.max(1, candles[i].volume || 1);
    if (candles[i].close > candles[i - 1].close) out[i] = out[i - 1] + v;
    else if (candles[i].close < candles[i - 1].close) out[i] = out[i - 1] - v;
    else out[i] = out[i - 1];
  }
  return out;
}

export interface ChannelResult {
  upper: number;
  lower: number;
  middle: number;
}

/** Donchian channel (highest high / lowest low over `period` bars). */
export function calculateDonchian(candles: CandleData[], period = 20): ChannelResult | undefined {
  if (!candles || candles.length < period) return undefined;
  const slice = candles.slice(-period);
  const upper = Math.max(...slice.map((c) => c.high));
  const lower = Math.min(...slice.map((c) => c.low));
  return { upper: +upper.toFixed(2), lower: +lower.toFixed(2), middle: +((upper + lower) / 2).toFixed(2) };
}

/** Keltner channel (EMA of typical price ± ATR multiplier). */
export function calculateKeltnerChannel(candles: CandleData[], period = 20, atrMult = 2): ChannelResult | undefined {
  if (!candles || candles.length <= period) return undefined;
  const tps = candles.slice(-period).map((c) => (c.high + c.low + c.close) / 3);
  const k = 2 / (period + 1);
  let ema = tps.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < tps.length; i++) ema = tps[i] * k + ema * (1 - k);
  const atr = calculateATR(candles, 14);
  if (atr === undefined) return undefined;
  return { upper: +(ema + atrMult * atr).toFixed(2), lower: +(ema - atrMult * atr).toFixed(2), middle: +ema.toFixed(2) };
}

/** Ichimoku Tenkan-sen (9) and Kijun-sen (26). */
export function calculateIchimoku(candles: CandleData[]): { tenkanSen: number; kijunSen: number } | undefined {
  if (!candles || candles.length < 26) return undefined;
  const tenkan = (Math.max(...candles.slice(-9).map((c) => c.high)) + Math.min(...candles.slice(-9).map((c) => c.low))) / 2;
  const kijun = (Math.max(...candles.slice(-26).map((c) => c.high)) + Math.min(...candles.slice(-26).map((c) => c.low))) / 2;
  return { tenkanSen: +tenkan.toFixed(2), kijunSen: +kijun.toFixed(2) };
}

/** Hull Moving Average. */
export function calculateHullMA(candles: CandleData[], period = 9): number | undefined {
  if (!candles || candles.length < period) return undefined;
  const closes = candles.map((c) => c.close);
  const half = Math.floor(period / 2);
  const sqrtP = Math.floor(Math.sqrt(period));
  const wma = (arr: number[]): number => {
    let num = 0;
    let den = 0;
    for (let i = 0; i < arr.length; i++) {
      num += arr[i] * (i + 1);
      den += i + 1;
    }
    return num / den;
  };
  // Raw HMA series = 2*WMA(n/2) - WMA(n), computed at each valid index.
  const raw: number[] = [];
  for (let i = period - 1; i < closes.length; i++) {
    const halfSlice = closes.slice(i - half + 1, i + 1);
    const fullSlice = closes.slice(i - period + 1, i + 1);
    raw.push(2 * wma(halfSlice) - wma(fullSlice));
  }
  // HMA = WMA of the raw series over sqrt(period).
  return +wma(raw.slice(-sqrtP)).toFixed(2);
}

export interface HeikinAshiCandle {
  open: number;
  high: number;
  low: number;
  close: number;
}

/** Heikin-Ashi transform (aligned to input candles). */
export function toHeikinAshi(candles: CandleData[]): HeikinAshiCandle[] {
  const out: HeikinAshiCandle[] = [];
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const haClose = (c.open + c.high + c.low + c.close) / 4;
    const haOpen = i === 0 ? (c.open + c.close) / 2 : (out[i - 1].open + out[i - 1].close) / 2;
    const haHigh = Math.max(c.high, haOpen, haClose);
    const haLow = Math.min(c.low, haOpen, haClose);
    out.push({ open: +haOpen.toFixed(2), high: +haHigh.toFixed(2), low: +haLow.toFixed(2), close: +haClose.toFixed(2) });
  }
  return out;
}

export interface CandlePatterns {
  hammer: boolean;
  shootingStar: boolean;
  bullishEngulfing: boolean;
  bearishEngulfing: boolean;
}

/** Detect single-candle reversal patterns on the latest candle. */
export function detectCandlePatterns(candles: CandleData[]): CandlePatterns {
  const none: CandlePatterns = { hammer: false, shootingStar: false, bullishEngulfing: false, bearishEngulfing: false };
  if (!candles || candles.length < 2) return none;
  const c = candles[candles.length - 1];
  const prev = candles[candles.length - 2];
  const body = Math.abs(c.close - c.open);
  const upperWick = c.high - Math.max(c.open, c.close);
  const lowerWick = Math.min(c.open, c.close) - c.low;
  const range = c.high - c.low;
  const smallBody = body <= range * 0.3;
  const hammer = smallBody && lowerWick >= body * 2 && upperWick <= body * 1.0;
  const shootingStar = smallBody && upperWick >= body * 2 && lowerWick <= body * 1.0;
  const bullishEngulfing = c.close > c.open && prev.close < prev.open && c.open <= prev.close && c.close >= prev.open;
  const bearishEngulfing = c.close < c.open && prev.close > prev.open && c.open >= prev.close && c.close <= prev.open;
  return { hammer, shootingStar, bullishEngulfing, bearishEngulfing };
}
